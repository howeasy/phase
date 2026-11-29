// ─── Quiet removal veil ───
// The Classic box is a nameplate drawn where the card lay, so the card hides
// when that box starts (the approved mock-up), not when the commit lands. A
// staggered box renders nothing until its turn, so its card stays on the
// battlefield until then. The veil then stays until the box has finished
// *and* the presented snapshot has committed, matching the mock-up's count,
// which rises when the card arrives. A veil that outlives its box would hide
// the card's graveyard face; one released before the commit would flash the
// card back onto the battlefield.

import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";

/** Hide the removed card's surfaces when its box starts to play. */
export function veilQuietRemoval(objectId: number): void {
  useAnimationStore.getState().veilFlight(objectId);
}

/** Release the veil once the box has finished and the snapshot its step
 *  animates has committed — or once that snapshot can never commit. A direct
 *  enqueue with no snapshot marker has nothing to wait for.
 *
 *  The wait settles from the state as it is now, so a box that finishes after
 *  its snapshot was already abandoned (or committed) releases immediately
 *  instead of waiting for a notification that will never come. Returns a
 *  cancel for the owner that retires the box instead — the owner unveils the
 *  card itself. `onReleased` fires once, however the wait ends. */
export function releaseQuietRemovalVeil(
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
