// ─── Quiet removal veil ───
// The Classic box is a nameplate drawn where the card lay, so the card hides
// when that box starts, not when the commit lands. A staggered box renders
// nothing until its turn, so its card stays on the battlefield until then. The
// veil then stays until the box has finished *and* the presented snapshot has
// committed, matching the mock-up's count, which rises when the card arrives. A
// veil that outlives its box would hide the card's graveyard face; one released
// before the commit would flash the card back onto the battlefield.

import { useAnimationStore } from "../../stores/animationStore.ts";
import { releaseFlightVeilOnCommit } from "./flightVeilHold.ts";

/** Hide the removed card's surfaces when its box starts to play. */
export function veilQuietRemoval(objectId: number): void {
  useAnimationStore.getState().veilFlight(objectId);
}

/** Release the veil once the box has finished and the snapshot its step
 *  animates has committed — or once that snapshot can never commit. See
 *  `releaseFlightVeilOnCommit` for the wait and its cancel. */
export function releaseQuietRemovalVeil(
  objectId: number,
  snapshotSeq: number,
  onReleased?: () => void,
): () => void {
  return releaseFlightVeilOnCommit(objectId, snapshotSeq, onReleased);
}
