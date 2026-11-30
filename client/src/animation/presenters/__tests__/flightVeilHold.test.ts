import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { releaseFlightVeilOnCommit } from "../flightVeilHold.ts";

const OBJECT = 7;
const SEQ = 5;
const SELECTOR = `[data-stack-entry="${OBJECT}"]`;

const veiled = () => useAnimationStore.getState().flightVeiledObjectIds.has(OBJECT);

beforeEach(() => {
  vi.useFakeTimers();
  useAnimationStore.setState({ flightVeiledObjectIds: new Set<number>(), abandonedSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  useAnimationStore.setState({ flightVeiledObjectIds: new Set<number>(), abandonedSnapshotSeq: 0 });
  useGameStore.setState({ lastCommittedSeq: 0 });
});

describe("a flight veil held for a mounting destination", () => {
  it("stays veiled through the commit's own update and releases once the surface mounts", () => {
    useAnimationStore.getState().veilFlight(OBJECT);
    releaseFlightVeilOnCommit(OBJECT, SEQ, undefined, { mountedSelector: SELECTOR });

    useGameStore.setState({ lastCommittedSeq: SEQ });
    // The commit update has not mounted the new entry yet; releasing inside
    // it would make the entry mount unveiled and replay its entrance.
    expect(veiled()).toBe(true);

    const entry = document.createElement("div");
    entry.setAttribute("data-stack-entry", String(OBJECT));
    document.body.appendChild(entry);

    vi.advanceTimersByTime(16);
    expect(veiled()).toBe(false);
  });

  it("does not hide the object past the mount deadline when no surface appears", () => {
    useAnimationStore.getState().veilFlight(OBJECT);
    releaseFlightVeilOnCommit(OBJECT, SEQ, undefined, { mountedSelector: SELECTOR });

    useGameStore.setState({ lastCommittedSeq: SEQ });
    vi.advanceTimersByTime(5200);

    expect(veiled()).toBe(false);
  });

  it("releases at once when abandoned during the wait", () => {
    useAnimationStore.getState().veilFlight(OBJECT);
    releaseFlightVeilOnCommit(OBJECT, SEQ, undefined, { mountedSelector: SELECTOR });

    useAnimationStore.setState({ abandonedSnapshotSeq: SEQ });

    expect(veiled()).toBe(false);
  });

  it("releases an abandoned hold after commit has begun waiting for the mount", () => {
    const released = vi.fn();
    useAnimationStore.getState().veilFlight(OBJECT);
    releaseFlightVeilOnCommit(OBJECT, SEQ, released, { mountedSelector: SELECTOR });
    useGameStore.setState({ lastCommittedSeq: SEQ });
    vi.advanceTimersByTime(32);
    expect(veiled()).toBe(true);

    useAnimationStore.setState({ abandonedSnapshotSeq: SEQ });
    expect(veiled()).toBe(false);
    expect(released).toHaveBeenCalledOnce();

    useAnimationStore.getState().veilFlight(OBJECT);
    vi.advanceTimersByTime(5200);
    expect(veiled()).toBe(true);
    expect(released).toHaveBeenCalledOnce();
  });

  it("releases on a session change during the post-commit mount wait", () => {
    useAnimationStore.getState().veilFlight(OBJECT);
    releaseFlightVeilOnCommit(OBJECT, SEQ, undefined, { mountedSelector: SELECTOR });
    useGameStore.setState({ lastCommittedSeq: SEQ });
    expect(veiled()).toBe(true);

    useGameStore.setState({ gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1 });
    expect(veiled()).toBe(false);
    useAnimationStore.getState().veilFlight(OBJECT);
    vi.advanceTimersByTime(5200);
    expect(veiled()).toBe(true);
  });

  it("cancels every post-commit timer before its owner releases the veil", () => {
    useAnimationStore.getState().veilFlight(OBJECT);
    const cancel = releaseFlightVeilOnCommit(OBJECT, SEQ, undefined, { mountedSelector: SELECTOR });
    useGameStore.setState({ lastCommittedSeq: SEQ });
    expect(veiled()).toBe(true);

    cancel();
    useAnimationStore.getState().unveilFlight(OBJECT);
    useAnimationStore.getState().veilFlight(OBJECT);
    useAnimationStore.setState({ abandonedSnapshotSeq: SEQ });
    vi.advanceTimersByTime(5200);
    expect(veiled()).toBe(true);
  });

  it("leaves the veil to its owner when the wait is cancelled", () => {
    useAnimationStore.getState().veilFlight(OBJECT);
    const cancel = releaseFlightVeilOnCommit(OBJECT, SEQ, undefined, { mountedSelector: SELECTOR });

    cancel();
    useGameStore.setState({ lastCommittedSeq: SEQ });
    vi.advanceTimersByTime(5000);

    expect(veiled()).toBe(true);
  });
});
