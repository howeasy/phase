import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { createClassicPresenter } from "../classic.ts";
import type { QuietRemoval } from "../types.ts";

const OBJECT = 7;

function presenterFactory() {
  const setQuietRemovals = vi.fn();
  const presenter = createClassicPresenter({
    containerRef: { current: null },
    particleRef: { current: null },
    pace: 1,
    vfxQuality: "full",
    getPosition: () => undefined,
    setFloats: vi.fn(),
    setDeathClones: vi.fn(),
    setQuietRemovals,
    setReveals: vi.fn(),
    setCastArcs: vi.fn(),
    setMillReveals: vi.fn(),
    setHandDraws: vi.fn(),
    setRippleReveals: vi.fn(),
    setFizzles: vi.fn(),
    setAllTargetsFizzles: vi.fn(),
    setCardTurns: vi.fn(),
    setAbilityCopies: vi.fn(),
    setMeldForges: vi.fn(),
    setVignette: vi.fn(),
    addPendingDeath: vi.fn(),
    scheduleStepTimeout: vi.fn(),
  });
  return { presenter, setQuietRemovals };
}

const box: Omit<QuietRemoval, "id"> = {
  objectId: OBJECT,
  look: "graveyard",
  position: { x: 100, y: 200, width: 63, height: 88 },
  cardName: "Grizzly Bears",
  timeScale: 1,
  reduceMotion: false,
  delayMs: 0,
  snapshotSeq: 5,
};

beforeEach(() => {
  useAnimationStore.setState({ flightVeiledObjectIds: new Set<number>(), abandonedSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
});

afterEach(() => {
  useAnimationStore.setState({ flightVeiledObjectIds: new Set<number>(), abandonedSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
});

describe("a Classic quiet removal", () => {
  it("V18-22: spawns the box without hiding a card that has not started", () => {
    const { presenter, setQuietRemovals } = presenterFactory();

    presenter.spawnQuietRemoval(box);

    expect(setQuietRemovals).toHaveBeenCalledTimes(1);
    // The overlay veils from the box's own start, so a staggered box leaves
    // its card on the battlefield until its turn.
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(OBJECT)).toBe(false);
  });
});
