// ─── Flight veil hold ───
// A flight can land before the state it presents has committed. Its object's
// committed surface then mounts while the flight's work is done, and releasing
// the veil at that moment would make the surface arrive a second time — or,
// for a quiet removal, show the card back on the battlefield. The hold keeps
// the object hidden until the presented snapshot commits, and releases at once
// when that snapshot can never commit (an abandoned dispatch).

import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";

/**
 * Release a flight veil once the snapshot the flight animates has committed —
 * or once that snapshot can never commit. A direct enqueue with no snapshot
 * marker has nothing to wait for.
 *
 * The wait settles from the state as it is now, so a flight that finishes after
 * its snapshot was already abandoned (or committed) releases immediately
 * instead of waiting for a notification that will never come. Returns a cancel
 * for the owner that retires the flight instead — the owner unveils the object
 * itself. `onReleased` fires once, however the wait ends.
 */
export function releaseFlightVeilOnCommit(
  objectId: number,
  snapshotSeq: number,
  onReleased?: () => void,
): () => void {
  let settled = false;
  let stopGame: (() => void) | null = null;
  let stopAnimation: (() => void) | null = null;
  const stopWatching = () => {
    stopGame?.();
    stopAnimation?.();
    stopGame = null;
    stopAnimation = null;
  };
  const finish = () => {
    if (settled) return;
    settled = true;
    stopWatching();
    useAnimationStore.getState().unveilFlight(objectId);
    onReleased?.();
  };
  const settle = () => {
    if (settled) return;
    if (useGameStore.getState().lastCommittedSeq >= snapshotSeq) {
      finish();
      return;
    }
    if (useAnimationStore.getState().abandonedSnapshotSeq >= snapshotSeq) finish();
  };
  if (snapshotSeq <= 0) {
    finish();
    return () => {};
  }
  stopGame = useGameStore.subscribe(settle);
  stopAnimation = useAnimationStore.subscribe(settle);
  settle();
  return () => {
    if (settled) return;
    settled = true;
    stopWatching();
  };
}
