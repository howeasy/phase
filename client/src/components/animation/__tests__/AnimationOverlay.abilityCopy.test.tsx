import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent } from "../../../adapter/types";
import { abandonPendingDispatches } from "../../../game/dispatch";
import { useAnimationStore } from "../../../stores/animationStore";
import { useGameStore } from "../../../stores/gameStore";
import { usePreferencesStore } from "../../../stores/preferencesStore";
import { AnimationOverlay } from "../AnimationOverlay.tsx";

vi.mock("../ParticleCanvas.tsx", async () => {
  // Hoisted above this file's imports, so React is only reachable dynamically.
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

// The copy's face comes from the image service, not from this test.
vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "card.png", isLoading: false, advanceFailedSource: () => {} }),
  useCardBackImage: () => ({ src: "card-back.png", isLoading: false }),
}));

// Reduced motion comes from framer-motion's media query, which has no answer in
// happy-dom; the presenter reads the same hook the overlay reads.
const motionPreference = vi.hoisted(() => ({ reduced: false }));
vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useReducedMotion: () => motionPreference.reduced };
});

/**
 * Framer Motion captures `requestAnimationFrame` when its frame-loop module is
 * evaluated, before any test can install fake timers, so the queue is installed
 * before this file's imports and driven from the same fake clock as the
 * Director — the same harness the hand-draw flights use.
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
  // happy-dom's own WAAPI never finishes on this fake clock; the source dip is
  // not what these tests measure.
  Reflect.deleteProperty(Element.prototype, "animate");
  return {
    paint(timestamp: number): void {
      const due = [...scheduled.values()];
      scheduled.clear();
      for (const callback of due) callback(timestamp);
    },
  };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const SOURCE = 50;
const ENTRY = 60;
const FRAME_MS = 16;

function rectNode(attr: string, value: number | string, rect: DOMRect): void {
  const el = document.createElement("div");
  el.setAttribute(attr, String(value));
  el.getBoundingClientRect = () => rect;
  document.body.appendChild(el);
}

function activated(sourceId: number, stackEntry?: number): GameEvent {
  return {
    type: "AbilityActivated",
    data: {
      player_id: 0,
      source_id: sourceId,
      ...(stackEntry === undefined ? {} : { stack_entry: stackEntry }),
    },
  };
}

/** Queue one activation's step, exactly as the dispatch would; the source and
 *  the existing stack entry have their on-screen surfaces. */
function seed(event: GameEvent = activated(SOURCE, ENTRY), duration = 220): void {
  rectNode("data-object-id", SOURCE, new DOMRect(100, 100, 80, 112));
  rectNode("data-stack-entry", ENTRY, new DOMRect(700, 300, 80, 112));
  act(() => {
    useAnimationStore.getState().clearQueue();
    useAnimationStore.setState({ abandonedSnapshotSeq: 0, presentationSnapshotSeq: 0 });
    useGameStore.setState({ lastCommittedSeq: 0 });
    useAnimationStore.getState().enqueueSteps(
      [{ effects: [{ event, duration }], duration }],
      1,
    );
  });
}

function copies(): number {
  return document.querySelectorAll("[data-ability-copy]").length;
}

/** Advance the fake clock a painted frame at a time, as the browser would.
 *  Awaited per frame: Framer Motion caches "now" until a microtask runs. */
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
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  abandonPendingDispatches();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("AnimationOverlay activated-ability copies", () => {
  it("holds the arriving stack entry's veil until the commit mounts it", async () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(copies()).toBe(1);
    expect(veiled(ENTRY)).toBe(true);
    // The source stays visible and keeps its own tap.
    expect(veiled(SOURCE)).toBe(false);

    await advancePainted(300);
    // The copy has landed, but the entry it becomes has not committed: it must
    // not appear before the state that places it.
    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(true);

    // The measurement anchor is not the committed entry; the real one mounts
    // only with the commit's render.
    document.querySelector(`[data-stack-entry="${ENTRY}"]`)?.remove();
    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    expect(veiled(ENTRY)).toBe(true);

    const entry = document.createElement("div");
    entry.setAttribute("data-stack-entry", String(ENTRY));
    document.body.appendChild(entry);
    await advancePainted(32);

    expect(veiled(ENTRY)).toBe(false);
  });

  it("releases a landed copy's held veil on unmount", async () => {
    seed();
    const { unmount } = render(<AnimationOverlay containerRef={containerRef} />);

    await advancePainted(300);
    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(true);

    unmount();

    expect(veiled(ENTRY)).toBe(false);
  });

  it("releases a landed copy's held veil when the dispatch is abandoned", async () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    await advancePainted(300);
    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(true);

    act(() => abandonPendingDispatches());

    expect(veiled(ENTRY)).toBe(false);
  });

  it("releases a landed copy's held veil on a session change", async () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    await advancePainted(300);
    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(true);

    act(() => {
      useGameStore.setState({
        gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
      });
    });

    expect(veiled(ENTRY)).toBe(false);
  });

  it.each(["abandonment", "session change", "unmount"] as const)(
    "releases a post-commit mount wait on %s without touching a newer veil",
    async (reason) => {
      seed();
      const view = render(<AnimationOverlay containerRef={containerRef} />);
      await advancePainted(300);
      expect(copies()).toBe(0);
      document.querySelector(`[data-stack-entry="${ENTRY}"]`)?.remove();
      act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
      await advancePainted(32);
      expect(veiled(ENTRY)).toBe(true);

      act(() => {
        if (reason === "abandonment") abandonPendingDispatches();
        else if (reason === "session change") {
          useGameStore.setState({
            gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
          });
        } else view.unmount();
      });
      expect(veiled(ENTRY)).toBe(false);

      act(() => useAnimationStore.getState().veilFlight(ENTRY));
      await advancePainted(5200);
      expect(veiled(ENTRY)).toBe(true);
    },
  );

  it("releases the veil and drops the copy on unmount", () => {
    seed();
    const { unmount } = render(<AnimationOverlay containerRef={containerRef} />);
    expect(copies()).toBe(1);
    expect(veiled(ENTRY)).toBe(true);

    unmount();

    expect(veiled(ENTRY)).toBe(false);
  });

  it("releases the veil and drops the copy when the dispatch is abandoned", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(ENTRY)).toBe(true);

    act(() => abandonPendingDispatches());

    expect(veiled(ENTRY)).toBe(false);
    expect(copies()).toBe(0);
  });

  it("releases the veil and drops the copy on a session change", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled(ENTRY)).toBe(true);

    act(() => {
      useGameStore.setState({
        gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
      });
    });

    expect(veiled(ENTRY)).toBe(false);
    expect(copies()).toBe(0);
  });

  it("shows the committed entry at once under reduced motion", () => {
    motionPreference.reduced = true;
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(false);
  });

  it("shows the committed entry at once at speed 0", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(false);
  });

  it("shows the committed entry at once when the engine names no stack entry", () => {
    seed(activated(SOURCE));
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(copies()).toBe(0);
    expect(veiled(ENTRY)).toBe(false);
  });
});
