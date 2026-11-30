import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { releaseQuietRemovalVeil, veilQuietRemoval } from "../quietRemovalVeil.ts";

const OBJECT = 7;
const SEQ = 5;

const veiled = () => useAnimationStore.getState().flightVeiledObjectIds.has(OBJECT);

beforeEach(() => {
  useAnimationStore.setState({ flightVeiledObjectIds: new Set<number>(), abandonedSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
});

afterEach(() => {
  useAnimationStore.setState({ flightVeiledObjectIds: new Set<number>(), abandonedSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
});

describe("a quiet removal's veil", () => {
  it("V18-23: a finished box waits for the commit, then releases", () => {
    veilQuietRemoval(OBJECT);
    releaseQuietRemovalVeil(OBJECT, SEQ);

    expect(veiled()).toBe(true);
    useGameStore.setState({ lastCommittedSeq: SEQ });
    expect(veiled()).toBe(false);
  });

  it("V18-24: releases at once when the commit already landed", () => {
    useGameStore.setState({ lastCommittedSeq: SEQ });
    veilQuietRemoval(OBJECT);

    releaseQuietRemovalVeil(OBJECT, SEQ);

    expect(veiled()).toBe(false);
  });

  it("V18-25: releases when the presented snapshot can never commit", () => {
    veilQuietRemoval(OBJECT);
    releaseQuietRemovalVeil(OBJECT, SEQ);

    useAnimationStore.setState({ abandonedSnapshotSeq: SEQ });

    expect(veiled()).toBe(false);
  });

  it("V18-26: a direct enqueue with no marker has nothing to wait for", () => {
    veilQuietRemoval(OBJECT);
    releaseQuietRemovalVeil(OBJECT, 0);

    expect(veiled()).toBe(false);
  });

  it("V18-30: releases when the box finishes after its snapshot was abandoned", () => {
    veilQuietRemoval(OBJECT);
    useAnimationStore.setState({ abandonedSnapshotSeq: SEQ });

    // No notification follows: the abort happened before the box ended.
    releaseQuietRemovalVeil(OBJECT, SEQ);

    expect(veiled()).toBe(false);
  });

  it("V18-31: a cancelled wait leaves the veil for its owner to release", () => {
    veilQuietRemoval(OBJECT);
    const cancel = releaseQuietRemovalVeil(OBJECT, SEQ);

    cancel();
    useGameStore.setState({ lastCommittedSeq: SEQ });

    expect(veiled()).toBe(true);
  });
});
