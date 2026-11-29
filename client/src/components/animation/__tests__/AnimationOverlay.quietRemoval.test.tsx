import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { abandonPendingDispatches } from "../../../game/dispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { AnimationOverlay } from "../AnimationOverlay.tsx";

// `vi.mock` factories are hoisted above the imports, so `forwardRef` cannot be
// a static import here; the dynamic one resolves at factory call time.
vi.mock("../ParticleCanvas.tsx", async () => {
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const FIRST = 60;
const SECOND = 61;

/** The removed permanent's battlefield surface, so the box has a place. */
function rectNode(objectId: number): void {
  const el = document.createElement("div");
  el.setAttribute("data-object-id", String(objectId));
  el.getBoundingClientRect = () => new DOMRect(100, 200, 63, 88);
  document.body.appendChild(el);
}

/** Quiet graveyard moves as the engine reports them, queued on one step. */
function seed(ids: number[]): void {
  act(() => {
    useAnimationStore.getState().clearQueue();
    useAnimationStore.setState({ abandonedSnapshotSeq: 0, presentationSnapshotSeq: 0 });
    useGameStore.setState({ lastCommittedSeq: 0 });
    useAnimationStore.getState().enqueueSteps(
      [
        {
          effects: ids.map((objectId) => ({
            event: {
              type: "ZoneChanged" as const,
              data: { object_id: objectId, from: "Battlefield" as const, to: "Graveyard" as const },
            },
            duration: 400,
          })),
          duration: 2000,
        },
      ],
      1,
    );
  });
}

function veiled(id: number): boolean {
  return useAnimationStore.getState().flightVeiledObjectIds.has(id);
}

const boxes = () => document.querySelectorAll("[data-quiet-removal]").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  usePreferencesStore.setState({
    vfxQuality: "full",
    cardAnimationStyle: "classic",
    animationSpeedMultiplier: 1,
  });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  abandonPendingDispatches();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  vi.useRealTimers();
});

describe("AnimationOverlay Classic quiet removal veils", () => {
  it("V18-32: keeps a delayed box's card visible until that box starts", () => {
    rectNode(FIRST);
    rectNode(SECOND);
    seed([FIRST, SECOND]);
    render(<AnimationOverlay containerRef={containerRef} />);

    // Only the first box has a surface; the second's card stays on the table.
    expect(boxes()).toBe(1);
    expect(veiled(FIRST)).toBe(true);
    expect(veiled(SECOND)).toBe(false);

    act(() => vi.advanceTimersByTime(89));
    expect(veiled(SECOND)).toBe(false);

    act(() => vi.advanceTimersByTime(1));
    expect(boxes()).toBe(2);
    expect(veiled(SECOND)).toBe(true);
  });

  it("V18-33: releases a playing box's veil on unmount", () => {
    rectNode(FIRST);
    seed([FIRST]);
    const { unmount } = render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(FIRST)).toBe(true);

    unmount();

    expect(veiled(FIRST)).toBe(false);
  });

  it("V18-34: releases the veil when the dispatch is abandoned mid-box", () => {
    rectNode(FIRST);
    seed([FIRST]);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(FIRST)).toBe(true);

    act(() => abandonPendingDispatches());

    expect(veiled(FIRST)).toBe(false);
    expect(boxes()).toBe(0);
  });

  it("V18-35: releases the veil on a session change", () => {
    rectNode(FIRST);
    seed([FIRST]);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(FIRST)).toBe(true);

    act(() => {
      useGameStore.setState({
        gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
      });
    });

    expect(veiled(FIRST)).toBe(false);
    expect(boxes()).toBe(0);
  });
});
