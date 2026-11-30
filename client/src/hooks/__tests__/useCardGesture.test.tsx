import { act, cleanup, renderHook } from "@testing-library/react";
import type { PanInfo } from "framer-motion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const animation = vi.hoisted(() => ({
  animate: vi.fn(async () => undefined),
  scope: { current: null as HTMLElement | null },
}));

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useAnimate: () => [animation.scope, animation.animate],
}));

import { useCardGesture } from "../useCardGesture";
import { clearReleaseOrigins, takeReleaseOrigin } from "../../animation/releaseOrigin";
import { decideCardRelease } from "../../game/cardGesture/release";
import type { DispatchOutcome } from "../../game/dispatch";
import { useGameStore } from "../../stores/gameStore";
import { isCardGestureHeld, useUiStore } from "../../stores/uiStore";

type DragEvent = MouseEvent | TouchEvent | PointerEvent;

const pointerEvent = (type: string, pointerId = 1): DragEvent =>
  ({ type, pointerId }) as unknown as PointerEvent;

const pan = (offset: { x: number; y: number }): PanInfo => ({
  point: { x: 400 + offset.x, y: 400 + offset.y },
  offset,
  delta: { x: 0, y: 0 },
  velocity: { x: 0, y: 0 },
}) as unknown as PanInfo;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Let the hook's settled promises and their `.then` continuations run. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

function setup(overrides: {
  disabled?: boolean;
  eligible?: boolean;
  objectId?: number;
  outcome?: (call: number) => Promise<DispatchOutcome>;
} = {}) {
  let call = 0;
  const commitPlay = vi.fn(async (): Promise<DispatchOutcome | null> => {
    call += 1;
    return overrides.outcome ? overrides.outcome(call) : { status: "applied" };
  });
  const commitReorder = vi.fn();
  const onCancel = vi.fn();
  const onRelease = vi.fn();
  const onRefuseGlide = vi.fn();
  const onGestureEnd = vi.fn();
  const { result, rerender } = renderHook(
    ({ disabled }: { disabled: boolean }) => useCardGesture({
      source: "hand",
      objectId: overrides.objectId,
      draggable: true,
      disabled,
      restY: () => 0,
      decide: ({ offset }) => decideCardRelease({
        source: "hand",
        offset,
        insideHand: false,
        reorderAllowed: true,
        eligible: overrides.eligible ?? true,
        disabled,
        livePrompt: false,
      }),
      commitPlay,
      commitReorder,
      onCancel,
      onRelease,
      onRefuseGlide,
      onGestureEnd,
    }),
    { initialProps: { disabled: overrides.disabled ?? false } },
  );
  return { result, rerender, commitPlay, commitReorder, onCancel, onRelease, onRefuseGlide, onGestureEnd };
}

beforeEach(() => {
  animation.animate.mockReset();
  animation.animate.mockImplementation(async () => undefined);
  animation.scope.current = document.createElement("div");
  useUiStore.setState({
    isDragging: false,
    cardGestureHoldOwners: new Set(),
    cardCarrySettleOwners: new Set(),
    draggingGestureOwners: new Set(),
    boardChoiceLayerActive: false,
  });
  useGameStore.setState({ pendingUndoId: null, waitingFor: null });
});

afterEach(() => {
  cleanup();
  clearReleaseOrigins();
});

describe("useCardGesture", () => {
  it("sends nothing for a drag that never passed the pan start", async () => {
    const { result, commitPlay } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: 0 })));
    expect(commitPlay).not.toHaveBeenCalled();
    expect(animation.animate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ x: 0, y: 0 }),
      expect.anything(),
    );
    expect(useUiStore.getState().isDragging).toBe(false);
  });

  it("returns a sideways drag without submitting", () => {
    const { result, commitPlay } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 90, y: -10 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 90, y: -10 })));
    expect(commitPlay).not.toHaveBeenCalled();
    expect(useUiStore.getState().isDragging).toBe(false);
  });

  it("submits exactly one action on a flick and holds the pose until it settles", async () => {
    const settlement = deferred<{ status: "applied" }>();
    const { result, commitPlay } = setup({ outcome: () => settlement.promise });
    expect(result.current.armed).toBe(false);

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -90 })));
    expect(result.current.armed).toBe(true);
    expect(result.current.phase).toBe("Armed");

    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe("Releasing");
    // Still held while the outcome is outstanding: auto-pass must not fire.
    expect(useUiStore.getState().isDragging).toBe(true);

    await act(async () => {
      settlement.resolve({ status: "applied" });
      await settlement.promise;
    });
    await vi.waitFor(() => expect(result.current.phase).toBe("Idle"));
    expect(useUiStore.getState().isDragging).toBe(false);
    // A successful cast does not spring the card home; its destination owns it.
    expect(animation.animate).not.toHaveBeenCalled();
  });

  it("runs the owned return for a refused submission", async () => {
    const { result, commitPlay } = setup({
      outcome: async () => ({ status: "refused", error: new Error("nope") }),
    });
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(animation.animate).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(useUiStore.getState().isDragging).toBe(false));
  });

  it("drops the gameplay hold at once on a refusal while the shake still runs", async () => {
    const shake = deferred<void>();
    const cancel = vi.fn();
    const originalAnimate = Object.prototype.hasOwnProperty.call(Element.prototype, "animate")
      ? Element.prototype.animate
      : undefined;
    const shakeAnimate = vi.fn(() => ({
      finished: shake.promise,
      cancel,
    }) as unknown as Animation);
    Object.defineProperty(Element.prototype, "animate", {
      configurable: true,
      value: shakeAnimate,
    });
    try {
      const { result, onRefuseGlide } = setup({ eligible: false });
      act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
      act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -90 })));
      expect(isCardGestureHeld(useUiStore.getState())).toBe(true);

      act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -90 })));
      // The refusal has started its shake, and the gameplay hold is gone: an
      // automatic pass is never delayed by the refusal nudge.
      expect(shakeAnimate).toHaveBeenCalledTimes(1);
      expect(isCardGestureHeld(useUiStore.getState())).toBe(false);
      // The carry-settle claim keeps the board column unclipped through it.
      expect(useUiStore.getState().cardCarrySettleOwners.size).toBe(1);
      expect(onRefuseGlide).not.toHaveBeenCalled();
      expect(animation.animate).not.toHaveBeenCalled();

      await act(async () => {
        shake.resolve();
        await shake.promise;
      });
      await vi.waitFor(() => expect(animation.animate).toHaveBeenCalledTimes(1));
      expect(onRefuseGlide).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(result.current.phase).toBe("Idle"));
      await flush();
      expect(useUiStore.getState().cardCarrySettleOwners.size).toBe(0);
    } finally {
      Object.defineProperty(Element.prototype, "animate", {
        configurable: true,
        value: originalAnimate,
      });
    }
  });

  it("saves a dragged play's release point, and starts a click from the hand slot", () => {
    const { result } = setup({ objectId: 7 });
    const element = animation.scope.current;
    expect(element).not.toBeNull();
    element!.style.transform = "translate3d(0, -90px, 0) rotate(-4deg)";
    element!.getBoundingClientRect = () => ({
      left: 100,
      top: 200,
      width: 80,
      height: 112,
      right: 180,
      bottom: 312,
      x: 100,
      y: 200,
      toJSON: () => ({}),
    }) as DOMRect;

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -90 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -90 })));

    expect(takeReleaseOrigin(7)).toMatchObject({
      centerX: 140,
      centerY: 256,
      width: 80,
      height: 112,
      angleDeg: -4,
    });

    // A click (no moved drag) records nothing: its flight measures the hand
    // slot, which is still where the card rests.
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: 0 })));
    expect(takeReleaseOrigin(7)).toBeNull();
  });

  it("never acts on pointercancel", () => {
    const { result, commitPlay } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointercancel"), pan({ x: 0, y: -200 })));
    expect(commitPlay).not.toHaveBeenCalled();
    expect(useUiStore.getState().isDragging).toBe(false);
  });

  it("cancels a live drag on the second pointerdown itself, which Framer never forwards", async () => {
    const { result, commitPlay } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -90 })));
    expect(useUiStore.getState().isDragging).toBe(true);

    // The second finger never reaches `onDrag`: Framer tracks the primary
    // pointer's pan only. It must still take the gesture away.
    act(() => {
      window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, isPrimary: false }));
    });
    await vi.waitFor(() => expect(result.current.phase).toBe("Idle"));
    expect(animation.animate).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().isDragging).toBe(false);

    // The first pointer's release acts on nothing.
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -90 })));
    expect(commitPlay).not.toHaveBeenCalled();
  });

  it("returns the card and releases the auto-pass hold when the tab hides mid-drag", async () => {
    const { result, commitPlay, onCancel, onRelease } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -90 })));
    expect(useUiStore.getState().isDragging).toBe(true);

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    Object.defineProperty(document, "hidden", { configurable: true, value: false });

    await vi.waitFor(() => expect(result.current.phase).toBe("Idle"));
    expect(animation.animate).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().isDragging).toBe(false);
    // The lift's own work (previews, markers) is torn down by the cancel, not
    // left waiting for a release that may never come.
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onRelease).not.toHaveBeenCalled();
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -90 })));
    expect(commitPlay).not.toHaveBeenCalled();
  });

  it("does not release a hold that another surface owns when it unmounts", () => {
    setup();
    // Another card's gesture owns the shared hold.
    act(() => useUiStore.getState().acquireCardGestureHold("neighbour", { hidesPreview: true }));
    cleanup();
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);
    expect(useUiStore.getState().isDragging).toBe(true);
    act(() => useUiStore.getState().releaseCardGestureHold("neighbour"));
  });

  it("keeps a neighbour's live hold when a refused submission settles", async () => {
    const settlement = deferred<{ status: "refused"; error: unknown }>();
    const first = setup({ outcome: () => settlement.promise });
    const second = setup();
    act(() => first.result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => first.result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -90 })));
    act(() => first.result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -90 })));
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);

    act(() => second.result.current.surface.onDragStart(pointerEvent("pointerdown", 2), pan({ x: 0, y: 0 })));
    act(() => second.result.current.surface.onDrag(pointerEvent("pointermove", 2), pan({ x: 0, y: -90 })));
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);

    await act(async () => {
      settlement.resolve({ status: "refused", error: new Error("nope") });
      await settlement.promise;
    });
    await vi.waitFor(() => expect(first.result.current.phase).toBe("Idle"));
    // The first card's return released only its own hold; the second card is
    // still lifted and still keeps auto-pass from firing.
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);
    expect(useUiStore.getState().isDragging).toBe(true);

    act(() => second.result.current.surface.onDragEnd(pointerEvent("pointerup", 2), pan({ x: 0, y: -90 })));
    await vi.waitFor(() => expect(isCardGestureHeld(useUiStore.getState())).toBe(false));
  });

  it("keeps the first surface's hold when a second surface ends", () => {
    const first = setup();
    const second = setup();
    act(() => first.result.current.surface.onDragStart(pointerEvent("pointerdown", 3), pan({ x: 0, y: 0 })));
    act(() => first.result.current.surface.onDrag(pointerEvent("pointermove", 3), pan({ x: 0, y: -90 })));
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);

    act(() => second.result.current.surface.onDragStart(pointerEvent("pointerdown", 4), pan({ x: 0, y: 0 })));
    act(() => second.result.current.surface.onDrag(pointerEvent("pointermove", 4), pan({ x: 90, y: -10 })));
    act(() => second.result.current.surface.onDragEnd(pointerEvent("pointerup", 4), pan({ x: 90, y: -10 })));

    // The second card returned to rest; the first card's lift still owns the
    // auto-pass hold and the preview suppression.
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);
    expect(useUiStore.getState().isDragging).toBe(true);
  });

  it("cancels a lift when an overlay appears, and the release sends nothing", () => {
    const { result, rerender, commitPlay } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    rerender({ disabled: true });
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -200 })));
    expect(commitPlay).not.toHaveBeenCalled();
  });

  it("cancels a lift when an undo begins", () => {
    const { result, commitPlay } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => useGameStore.setState({ pendingUndoId: 7 }));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -200 })));
    expect(commitPlay).not.toHaveBeenCalled();
  });

  it("swallows exactly one click after a moved drag", () => {
    const { result } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -10 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -10 })));
    expect(result.current.consumeClick()).toBe(true);
    expect(result.current.consumeClick()).toBe(false);
  });

  it("does not swallow the next real click after a pointercancel", () => {
    const { result } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -80 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointercancel"), pan({ x: 0, y: -80 })));
    // No compatibility click follows a cancel, so the guard must not stay armed.
    expect(result.current.consumeClick()).toBe(false);
  });

  it("does not re-arm the guard when the click beats Framer's deferred drag end", () => {
    const { result } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove"), pan({ x: 0, y: -80 })));
    // The browser's click lands before Framer dispatches `onDragEnd`.
    expect(result.current.consumeClick()).toBe(true);
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup"), pan({ x: 0, y: -80 })));
    // The next deliberate click must reach the card, not be eaten by a re-arm.
    expect(result.current.consumeClick()).toBe(false);
  });

  it("clears an unconsumed guard on a fresh pointerdown", () => {
    const { result } = setup();
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -80 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointercancel", 1), pan({ x: 0, y: -80 })));
    act(() => {
      window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 9, isPrimary: true }));
    });
    expect(result.current.consumeClick()).toBe(false);
  });

  // The same hook instance: one card dragged again while its earlier gesture is
  // still in flight. Only the newest pointer may own the phase, the pose, the
  // callbacks and the cancel state.

  it("keeps a newer drag when the older submission is refused late", async () => {
    const first = deferred<DispatchOutcome>();
    const { result, commitPlay, onGestureEnd } = setup({ outcome: () => first.promise });

    // Gesture one submits and parks in Releasing.
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -90 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe("Releasing");

    // The same card lifts again while that submission is still in flight.
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 2), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 2), pan({ x: 0, y: -90 })));
    expect(result.current.phase).toBe("Armed");

    // The older refusal arrives: it may not pull this card home or end it.
    await act(async () => {
      first.resolve({ status: "refused", error: new Error("nope") });
      await first.promise;
    });
    await flush();
    expect(result.current.phase).toBe("Armed");
    expect(animation.animate).not.toHaveBeenCalled();
    expect(onGestureEnd).not.toHaveBeenCalled();
    expect(useUiStore.getState().isDragging).toBe(true);

    // The newer gesture still owns its own return.
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 2), pan({ x: 0, y: -10 })));
    expect(animation.animate).toHaveBeenCalledTimes(1);
    await flush();
    expect(result.current.phase).toBe("Idle");
    expect(onGestureEnd).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().isDragging).toBe(false);
    expect(commitPlay).toHaveBeenCalledTimes(1);
  });

  it("keeps a newer drag when an older return animation completes", async () => {
    const settled = deferred<void>();
    const stop = vi.fn();
    animation.animate.mockImplementationOnce(
      () => Object.assign(settled.promise, { stop }) as unknown as Promise<undefined>,
    );
    const { result, commitPlay, onGestureEnd } = setup();

    // Gesture one returns home; its spring is still running.
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -10 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -10 })));
    expect(animation.animate).toHaveBeenCalledTimes(1);

    // A newer drag takes the card while that return is mid-flight.
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 2), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 2), pan({ x: 0, y: -90 })));
    expect(result.current.phase).toBe("Armed");
    // The old spring is stopped, not left to drag the new pose home.
    expect(stop).toHaveBeenCalledTimes(1);

    // The old spring finishing must not settle or end the newer gesture.
    await act(async () => {
      settled.resolve();
      await settled.promise;
    });
    await flush();
    expect(result.current.phase).toBe("Armed");
    expect(onGestureEnd).not.toHaveBeenCalled();
    expect(useUiStore.getState().isDragging).toBe(true);

    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 2), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);
    await flush();
    expect(result.current.phase).toBe("Idle");
    expect(onGestureEnd).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().isDragging).toBe(false);
  });

  it("cancels a newer drag when its prompt is replaced during an older submission", async () => {
    const first = deferred<DispatchOutcome>();
    const { result, commitPlay, onCancel } = setup({ outcome: () => first.promise });

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -90 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -90 })));

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 2), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 2), pan({ x: 0, y: -90 })));
    expect(result.current.phase).toBe("Armed");

    // Any update may replace the prompt while the older submission is pending.
    act(() => useGameStore.setState({ waitingFor: { type: "GameOver", data: { winner: 0 } } }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Releasing above the boundary sends nothing against the new prompt.
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 2), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve({ status: "applied" });
      await first.promise;
    });
    await flush();
    expect(result.current.phase).toBe("Idle");
    expect(useUiStore.getState().isDragging).toBe(false);
  });

  it("lets a second finger cancel a newer drag while the older submission is pending", async () => {
    const first = deferred<DispatchOutcome>();
    const { result, commitPlay, onCancel } = setup({ outcome: () => first.promise });

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -90 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 2), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 2), pan({ x: 0, y: -90 })));
    expect(result.current.phase).toBe("Armed");

    // The second contact never reaches Framer's pan; it still takes the drag.
    act(() => {
      window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 3, isPrimary: false }));
    });
    await vi.waitFor(() => expect(result.current.phase).toBe("Idle"));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(animation.animate).toHaveBeenCalledTimes(1);
    // The older submission still holds auto-pass until its outcome arrives.
    expect(useUiStore.getState().isDragging).toBe(true);

    // The cancelled drag's release sends nothing.
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 2), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve({ status: "applied" });
      await first.promise;
    });
    await flush();
    expect(useUiStore.getState().isDragging).toBe(false);
  });

  it("settles a second release of the same card on its own submission", async () => {
    const first = deferred<DispatchOutcome>();
    const { result, commitPlay, onGestureEnd } = setup({
      // `dispatch.ts` refuses a repeat of the same action against the same
      // prompt while a submission is in flight (`DispatchSupersededCause`
      // "duplicate"), so the second release gets `superseded` and comes home.
      outcome: (call) => (call === 1
        ? first.promise
        : Promise.resolve({ status: "superseded", cause: "duplicate" } as const)),
    });

    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 1), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 1), pan({ x: 0, y: -90 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 1), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(1);

    // A second release of the same card while the first is still deciding.
    act(() => result.current.surface.onDragStart(pointerEvent("pointerdown", 2), pan({ x: 0, y: 0 })));
    act(() => result.current.surface.onDrag(pointerEvent("pointermove", 2), pan({ x: 0, y: -90 })));
    act(() => result.current.surface.onDragEnd(pointerEvent("pointerup", 2), pan({ x: 0, y: -90 })));
    expect(commitPlay).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(result.current.phase).toBe("Idle"));
    // The duplicate never played, so only its own return ran.
    expect(animation.animate).toHaveBeenCalledTimes(1);
    // The first submission still holds auto-pass until its outcome arrives.
    expect(useUiStore.getState().isDragging).toBe(true);

    await act(async () => {
      first.resolve({ status: "applied" });
      await first.promise;
    });
    await flush();
    expect(useUiStore.getState().isDragging).toBe(false);
    expect(onGestureEnd).toHaveBeenCalledTimes(1);
  });
});
