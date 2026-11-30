import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent } from "../../../adapter/types";
import { normalizeEvents } from "../../../animation/eventNormalizer";
import { CARD_DRAW_FADE_MS, CARD_DRAW_FLIGHT_MS } from "../../../animation/types";
import { abandonPendingDispatches } from "../../../game/dispatch";
import { useAnimationStore } from "../../../stores/animationStore";
import { useGameStore } from "../../../stores/gameStore";
import { usePreferencesStore } from "../../../stores/preferencesStore";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory";
import { AnimationOverlay } from "../AnimationOverlay.tsx";
import { CARD_IMAGE_REVEAL_MAX_MS } from "../../card/DecodedCardImage.tsx";

vi.mock("../ParticleCanvas.tsx", async () => {
  // Hoisted above this file's imports, so React is only reachable dynamically.
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

// The flight's faces come from the image service, not from this test.
vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "card.png", isLoading: false, advanceFailedSource: () => {} }),
  useCardBackImage: () => ({ src: "card-back.png", isLoading: false }),
}));

// Reduced motion comes from framer-motion's media query, which has no answer in
// happy-dom; the fade case drives the same hook the overlay reads.
const motionPreference = vi.hoisted(() => ({ reduced: false }));
vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useReducedMotion: () => motionPreference.reduced };
});

/**
 * Framer Motion captures `requestAnimationFrame` when its frame-loop module is
 * evaluated — `motion-dom`'s `frameloop/frame.mjs` passes the global function
 * to `createRenderBatcher` at import time — which is before any test can
 * install fake timers. The captured happy-dom implementation schedules through
 * Node's real `setImmediate`, so `vi.advanceTimersByTime` alone never paints a
 * frame and a flight would sit at its initial keyframe forever.
 *
 * Install the queue before this file's imports so the captured scheduler is
 * one the pacing test can drive from the same fake clock as the Director.
 */
const frames = vi.hoisted(() => {
  const scheduled = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextId++;
    scheduled.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    scheduled.delete(id);
  };
  // Framer hands opacity to the Web Animations API where the element has it,
  // and happy-dom's animation never finishes on the fake clock. Without it the
  // reduced-motion fade runs on the same driven frames as the flight.
  delete (Element.prototype as { animate?: unknown }).animate;
  return {
    /** Run the callbacks queued for the next paint, as the browser would. */
    paint(timestamp: number): void {
      const due = [...scheduled.values()];
      scheduled.clear();
      for (const callback of due) callback(timestamp);
    },
  };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const DRAWN = 50;
const FRAME_MS = 16;

function rectNode(attr: string, value: number | string, x: number, y: number): void {
  const el = document.createElement("div");
  el.setAttribute(attr, String(value));
  el.getBoundingClientRect = () =>
    ({ x, y, width: 80, height: 112, top: y, left: x, right: x + 80, bottom: y + 112 }) as DOMRect;
  document.body.appendChild(el);
}

/** A draw as the engine reports it: the dropped `CardDrawn` still arrives
 *  beside the Library-to-hand move. */
function drawEvents(ids: number[], owners = ids.map(() => 0)): GameEvent[] {
  return ids.flatMap((id, index) => [
    { type: "CardDrawn" as const, data: { player_id: owners[index], object_id: id, nth_in_turn: 1, nth_in_step: 1 } },
    { type: "ZoneChanged" as const, data: { object_id: id, from: "Library" as const, to: "Hand" as const } },
  ]);
}

/** Normalize and queue the draw, exactly as the dispatch would, then mount the
 *  drawn card's hand surface so its veil has somewhere to release. */
function seedDraws(
  ids: number[],
  effectsPacing = 1,
  options: {
    committed?: boolean;
    presentation?: "new" | "flight" | "fade";
    owners?: number[];
  } = {},
) {
  const { committed = true, presentation = "flight", owners = ids.map(() => 0) } = options;
  const objects = ids.map((id, index) =>
    buildGameObject({
      id,
      owner: owners[index],
      zone: "Hand",
      display_visible_to_viewer: true,
    }),
  );
  const players = buildPlayers([...new Set([0, 1, ...owners])]);
  const state = buildGameState({ objects: buildObjectMap(...objects), players });
  const steps = normalizeEvents(drawEvents(ids, owners), {
    pacingMultipliers: { effects: effectsPacing, combat: 1, banners: 1 },
    cardDrawPresentation: presentation,
    postEventState: state,
  });
  act(() => {
    useGameStore.setState({ gameState: state, lastCommittedSeq: committed ? 1 : 0 });
    useAnimationStore.getState().setAnimationNewState(state);
    useAnimationStore.getState().enqueueSteps(steps, 1);
  });
  // The committed card's hand surface: the veil waits for this node.
  for (const [index, id] of ids.entries()) {
    const el = document.createElement("div");
    if (owners[index] === 0) {
      el.setAttribute("data-hand-card", "");
      el.setAttribute("data-object-id", String(id));
    } else {
      el.setAttribute("data-opponent-hand-card", String(id));
    }
    el.getBoundingClientRect = () => new DOMRect(100, 700, 80, 112);
    Object.defineProperty(el, "offsetWidth", { configurable: true, value: 80 });
    Object.defineProperty(el, "offsetHeight", { configurable: true, value: 112 });
    document.body.appendChild(el);
  }
  return steps;
}

function flights(): number {
  return document.querySelectorAll("[data-hand-draw-flight]").length;
}

/** Advance the fake clock a painted frame at a time, as the browser would.
 *  Awaited per frame: Framer Motion caches "now" until a microtask runs, so a
 *  synchronous loop would leave its animation clock stuck. */
async function advancePainted(ms: number): Promise<void> {
  for (let remaining = ms; remaining > 0; remaining -= FRAME_MS) {
    await act(async () => {
      vi.advanceTimersByTime(Math.min(FRAME_MS, remaining));
      frames.paint(performance.now());
    });
  }
}

function veiled(id: number): boolean {
  return useAnimationStore.getState().flightVeiledObjectIds.has(id);
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"],
  });
  motionPreference.reduced = false;
  usePreferencesStore.setState({
    vfxQuality: "full",
    cardAnimationStyle: "classic",
    animationSpeedMultiplier: 1,
  });
  useAnimationStore.getState().clearQueue();
  useAnimationStore.setState({ abandonedSnapshotSeq: 0, presentationSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
  rectNode("data-library-pile", 0, 10, 20);
  rectNode("data-player-hud", 0, 500, 600);
});

afterEach(() => {
  cleanup();
  abandonPendingDispatches();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("AnimationOverlay Classic hand draw teardown", () => {
  it("releases the veil and drops the flight on unmount", () => {
    seedDraws([DRAWN]);
    const { unmount } = render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(DRAWN)).toBe(true);
    expect(flights()).toBe(1);

    unmount();

    expect(veiled(DRAWN)).toBe(false);
  });

  it("releases the veil and drops the flight when the dispatch is abandoned", () => {
    seedDraws([DRAWN]);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(DRAWN)).toBe(true);

    // Undo and restore both abandon the in-flight dispatch this way.
    act(() => abandonPendingDispatches());

    expect(veiled(DRAWN)).toBe(false);
    expect(flights()).toBe(0);
  });

  it("releases the veil and drops the flight on a session change", () => {
    seedDraws([DRAWN]);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(DRAWN)).toBe(true);

    act(() => {
      useGameStore.setState({
        gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
      });
    });

    expect(veiled(DRAWN)).toBe(false);
    expect(flights()).toBe(0);
  });
});

describe("AnimationOverlay Classic hand draw pacing", () => {
  it("flies at the effects-paced clock its step was built at", async () => {
    const steps = seedDraws([DRAWN], 2);
    expect(steps[0].duration).toBe(900);
    render(<AnimationOverlay containerRef={containerRef} />);

    await advancePainted(600);
    // One unpaced flight would already have landed and been retired.
    expect(flights()).toBe(1);

    await advancePainted(400);
    expect(flights()).toBe(0);
  });

  it("stages two paced draws by the step's own stagger", async () => {
    const second = DRAWN + 1;
    seedDraws([DRAWN, second], 2);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(flights()).toBe(2);

    await advancePainted(960);
    // The first flight (900 ms) has landed; the second left at the paced
    // 240 ms stagger and is still in the air.
    expect(flights()).toBe(1);

    await advancePainted(240);
    expect(flights()).toBe(0);
  });
});

describe("AnimationOverlay Classic hand draw reduced motion", () => {
  it("fades the drawn card for 250 ms instead of flying it", async () => {
    motionPreference.reduced = true;
    const steps = seedDraws([DRAWN], 1, { presentation: "fade" });
    expect(steps[0].duration).toBe(250);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(flights()).toBe(1);

    await advancePainted(CARD_DRAW_FADE_MS + 4 * FRAME_MS);
    // A 450 ms flight would still be in the air here.
    expect(flights()).toBe(0);
  });
});

describe("AnimationOverlay Classic hand draw across the table", () => {
  it("flies one card per hand at once and lands them inside the step", async () => {
    const ids = [DRAWN, DRAWN + 1, DRAWN + 2];
    // Offscreen opponents intentionally get no flight. Give both seats visible
    // library surfaces, as on the board, instead of relying on the removed
    // fallback to a nonexistent life plate.
    rectNode("data-library-pile", 1, 210, 20);
    rectNode("data-library-pile", 2, 410, 20);
    const steps = seedDraws(ids, 1, { owners: [0, 1, 2] });
    // Three hands, one card each: every flight leaves at once, so the step is
    // one flight long, not the table-wide queue the old timing built.
    expect(steps[0].duration).toBe(CARD_DRAW_FLIGHT_MS);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(flights()).toBe(3);
    for (const id of ids) expect(veiled(id)).toBe(true);

    await advancePainted(CARD_DRAW_FLIGHT_MS + 70);
    expect(flights()).toBe(0);
    for (const id of ids) expect(veiled(id)).toBe(false);
  });
});

describe("AnimationOverlay Classic hand draw awaiting the commit", () => {
  it.each([
    ["classic", false], ["classic", true], ["webgl", true],
  ] as const)("keeps the landed copy through destination decode (%s; reduced: %s)", async (style, reduced) => {
    motionPreference.reduced = reduced;
    usePreferencesStore.setState({ cardAnimationStyle: style });
    seedDraws([DRAWN]);
    const node = document.querySelector<HTMLElement>(`[data-hand-card][data-object-id="${DRAWN}"]`)!;
    const img = document.createElement("img");
    let loaded = false;
    // This client's ES2020 library predates Promise.withResolvers.
    let finishDecode!: () => void;
    const decoded = new Promise<void>((resolve) => { finishDecode = resolve; });
    img.src = "/uncached-hand-rung.png";
    img.decode = vi.fn(() => decoded);
    Object.defineProperties(img, {
      offsetWidth: { value: 80 }, offsetHeight: { value: 112 },
      naturalWidth: { get: () => loaded ? 80 : 0 },
      complete: { get: () => loaded },
    });
    node.append(img);
    render(<AnimationOverlay containerRef={containerRef} />);
    await advancePainted(520);
    expect(veiled(DRAWN)).toBe(true);
    expect(flights()).toBe(1);
    loaded = true;
    await advancePainted(800);
    // complete is not decode; the old 400 ms deadline must not expose it.
    expect(veiled(DRAWN)).toBe(true);
    expect(flights()).toBe(1);
    await act(async () => finishDecode());
    await advancePainted(32);
    expect(veiled(DRAWN)).toBe(false);
    expect(flights()).toBe(0);
  });

  it.each(["pending", "rejected", "broken"] as const)("bounds a %s destination without stranding the veil", async (failure) => {
    seedDraws([DRAWN]);
    const node = document.querySelector<HTMLElement>(`[data-hand-card][data-object-id="${DRAWN}"]`)!;
    const img = document.createElement("img");
    img.src = "/failed-hand.png";
    Object.defineProperties(img, {
      offsetWidth: { value: 80 }, offsetHeight: { value: 112 },
      complete: { value: true },
      naturalWidth: { value: failure === "broken" ? 0 : 80 },
    });
    img.decode = vi.fn(() => failure === "rejected"
      ? Promise.reject(new Error("decode failed"))
      : new Promise<void>(() => {}));
    node.append(img);
    render(<AnimationOverlay containerRef={containerRef} />);
    await advancePainted(1000);
    expect(veiled(DRAWN)).toBe(true);
    expect(flights()).toBe(1);
    await advancePainted(CARD_IMAGE_REVEAL_MAX_MS);
    expect(veiled(DRAWN)).toBe(false);
    expect(flights()).toBe(0);
  });

  it("does not let a returned card's commit unveil its in-flight redraw of the same id", async () => {
    seedDraws([DRAWN], 1, { committed: false });
    const state = useGameStore.getState().gameState!;
    const events: GameEvent[] = [
      { type: "ZoneChanged", data: { object_id: DRAWN, from: "Hand", to: "Library" } },
      ...drawEvents([DRAWN]),
    ];
    act(() => {
      useAnimationStore.getState().clearQueue();
      useAnimationStore.getState().setAnimationNewState(state);
      useAnimationStore.getState().enqueueSteps(normalizeEvents(events), 1);
    });
    render(<AnimationOverlay containerRef={containerRef} />);
    await advancePainted(600);
    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    await advancePainted(32);
    expect(veiled(DRAWN)).toBe(true);
    await advancePainted(500);
    expect(veiled(DRAWN)).toBe(false);
    expect(flights()).toBe(0);
  });

  it("keeps a landed draw veiled while its commit is still pending past 5 s", async () => {
    const ids = Array.from({ length: 50 }, (_, index) => DRAWN + index);
    seedDraws(ids, 1, { committed: false });
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(ids[0])).toBe(true);

    await advancePainted(520);
    expect(veiled(ids[0])).toBe(true);
    expect(flights()).toBe(ids.length);

    // A 50-card step takes 6.3 s to commit and its first card lands at 450 ms.
    // Past the old 5 s fallback it must still be held for the hand it joins.
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(veiled(ids[0])).toBe(true);
    expect(flights()).toBe(ids.length);

    act(() => {
      useGameStore.setState({ lastCommittedSeq: 1 });
    });
    await advancePainted(4 * FRAME_MS);
    expect(veiled(ids[0])).toBe(false);
    expect(flights()).toBe(0);
  });

  it("releases a landed draw's veil on unmount while its commit is pending", async () => {
    seedDraws([DRAWN], 1, { committed: false });
    const { unmount } = render(<AnimationOverlay containerRef={containerRef} />);

    await advancePainted(520);
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(veiled(DRAWN)).toBe(true);

    unmount();

    expect(veiled(DRAWN)).toBe(false);
    expect(flights()).toBe(0);
  });
});

