import type { Zone } from "../../adapter/types.ts";
import { holdFlightVeil, releaseFlightVeilOnCommit } from "./flightVeilHold.ts";
import type { QuietRemovalLook } from "../quietRemoval.ts";

function departureSurface(from: Zone | undefined, id: number): string | undefined {
  switch (from) {
    case "Battlefield": return `[data-permanent-card="${id}"]`;
    case "Graveyard": return `[data-zone-fan-card="Graveyard"][data-object-id="${id}"]`;
    case "Hand": return `[data-hand-card][data-object-id="${id}"], [data-opponent-hand-card="${id}"]`;
    case "Stack": return `[data-stack-entry="${id}"]`;
    default: return undefined;
  }
}

export interface QuietRemovalVeilOptions {
  signal?: AbortSignal;
  departingZone?: Zone;
  waitForGraveyardSurface?: boolean;
}

/** A quiet removal starts veiling when its own presentation starts, not when
 * its step starts. The presenter may cancel the hold before or after landing. */
export function veilQuietRemoval(objectId: number): () => void {
  return holdFlightVeil(objectId);
}

export function releaseQuietRemovalVeil(
  objectId: number,
  look: QuietRemovalLook,
  snapshotSeq: number,
  release: () => void,
  options: QuietRemovalVeilOptions = {},
): () => void {
  const grouped = `[data-grouped-ids~="${objectId}"]`;
  return releaseFlightVeilOnCommit(snapshotSeq, release, {
    signal: options.signal,
    // The old card must start its exit while still veiled. A graveyard can
    // be empty until commit; its pile's group includes even buried cards.
    removedSelector: departureSurface(options.departingZone, objectId),
    mountedSelector: look === "graveyard" && options.waitForGraveyardSurface
      ? `[data-graveyard-pile]${grouped}, [data-zone-fan-card="Graveyard"][data-object-id="${objectId}"]`
      : undefined,
  });
}
