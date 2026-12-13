import type { GameObject, Zone } from "../../adapter/types.ts";
import { holdFlightVeil, releaseFlightVeilOnCommit } from "./flightVeilHold.ts";
import type { QuietRemovalLook } from "../quietRemoval.ts";

function departureSurface(from: Zone | undefined, id: number, incarnation?: number): string | undefined {
  switch (from) {
    case "Battlefield": return `[data-permanent-card="${id}"]`
      + (incarnation === undefined ? "" : `[data-object-incarnation="${incarnation}"]`);
    case "Graveyard": return `[data-zone-fan-card="Graveyard"][data-object-id="${id}"]`;
    case "Hand": return `[data-hand-card][data-object-id="${id}"], [data-opponent-hand-card="${id}"]`;
    case "Stack": return `[data-stack-entry="${id}"]`;
    default: return undefined;
  }
}

export interface QuietRemovalVeilOptions {
  signal?: AbortSignal;
  departingZone?: Zone;
  departingIncarnation?: number;
  waitForGraveyardSurface?: boolean;
}

export function quietRemovalSurfaces(from: Zone, before: GameObject | undefined, after: GameObject | undefined) {
  return {
    // If the batch returned the object, unveil it on commit rather than
    // waiting for an old exit (which may coexist with the new permanent).
    departingZone: after?.zone === from ? undefined : from,
    departingIncarnation: from === "Battlefield" && before?.zone === from ? before.incarnation ?? 0 : undefined,
    waitForGraveyardSurface: after?.zone === "Graveyard",
  };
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
  const waitForPile = look === "graveyard" && options.waitForGraveyardSurface;
  return releaseFlightVeilOnCommit(snapshotSeq, release, {
    signal: options.signal,
    // The old card must start its exit while still veiled. A graveyard can
    // be empty until commit; its pile's group includes even buried cards.
    removedSelector: departureSurface(options.departingZone, objectId, options.departingIncarnation),
    mountedSelector: waitForPile
      ? `[data-graveyard-pile]${grouped}, [data-zone-fan-card="Graveyard"][data-object-id="${objectId}"]`
      : undefined,
    shouldRelease: waitForPile ? (state) => {
      const object = state?.objects[objectId];
      // A later commit can reanimate the card before the pile ever mounts.
      return object !== undefined && object.zone !== "Graveyard";
    } : undefined,
  });
}
