// ─── Quiet removals ───
// A permanent the engine moves from the battlefield to its owner's graveyard
// without destroying or sacrificing it. CR 704.5f (zero toughness), CR 704.5j
// (the legend rule), CR 704.5i (a planeswalker at zero loyalty) and CR 704.5m
// (an Aura that fell off) all deliver a bare ZoneChange: only a destruction
// (CR 701.8a, lethal damage or a Destroy effect) and a sacrifice (CR 701.21a)
// also report `CreatureDestroyed` / `PermanentSacrificed` for the object.
//
// The client presents the move, never a cause: the two event shapes above are
// the whole signal, and every quiet removal looks the same. A move the engine
// reports in a destruction's batch keeps that destruction's effect and must
// not also fly.
//
// Known engine gap (do not fix here): a destruction whose *inner* zone change
// pauses on a replacement choice emits no `CreatureDestroyed` at all, so its
// move reaches this module exactly like a quiet removal and is presented as
// one. `game/effects/destroy.rs` skips the event when delivery returns false,
// and the resume path in `game/engine_replacement.rs` has no destruction
// provenance to emit it later. Fixing that is an engine change.

import type { ObjectId } from "../adapter/types.ts";
import type { AnimationEvent } from "./types.ts";

/** The colour drain runs for this long from the flight's first drawn frame,
 *  before pace. */
export const QUIET_REMOVAL_DRAIN_MS = 170;
/** The card waits on its surface this long, before pace, then flies; with the
 *  graveyard flight's 420ms panel leg the whole effect ends at
 *  `QUIET_REMOVAL_FLIGHT_MS`. */
export const QUIET_REMOVAL_LEAD_MS = 140;
/** The whole New-style effect, before pace: the lead plus the Graveyard panel
 *  flight. `cardFlight.test` pins it to the flight profile. */
export const QUIET_REMOVAL_FLIGHT_MS = 560;
/** The Classic box's whole life at pace 1, before the pace multiplier. Both a
 *  graveyard and an exile removal present this box in the Classic presentation,
 *  and a New-style exile still uses it where the card VFX layer has no effect. */
export const QUIET_REMOVAL_BOX_MS = 400;
/** How far apart simultaneous quiet removals set off, before pace. The whole
 *  effect waits by its card's place — the mock-up's `STAGGER`, which no step
 *  budget squeezes. */
export const QUIET_REMOVAL_STAGGER_MS = 90;
/** From the drain's first frame to the top of the pre-travel lift, before
 *  pace (the mock-up's `local / 280`). */
export const QUIET_REMOVAL_LIFT_MS = 280;
/** How far the card rises at the top of the lift, in px. */
export const QUIET_REMOVAL_LIFT_PX = 10;
/** How much the card grows at the top of the lift. */
export const QUIET_REMOVAL_GROW = 0.05;

/** Every object the step destroys or sacrifices. */
function destroyedInStep(stepEvents: readonly AnimationEvent[]): ReadonlySet<ObjectId> {
  const destroyed = new Set<ObjectId>();
  for (const event of stepEvents) {
    if (event.type === "CreatureDestroyed" || event.type === "PermanentSacrificed") {
      destroyed.add(event.data.object_id);
    }
  }
  return destroyed;
}

/** Where `objectId` is destroyed or sacrificed in this step. */
export function destructionInStep(
  objectId: ObjectId,
  stepEvents: readonly AnimationEvent[],
): boolean {
  return destroyedInStep(stepEvents).has(objectId);
}

type ZoneChangedEvent = Extract<AnimationEvent, { type: "ZoneChanged" }>;

/** CR 704.5f/j/i/m: the permanent leaves the battlefield for its owner's
 *  graveyard with no destruction or sacrifice for it anywhere in the step. */
export function isQuietGraveyardMove(
  event: AnimationEvent,
  stepEvents: readonly AnimationEvent[],
): event is ZoneChangedEvent {
  return isQuietGraveyardMoveOf(event, destroyedInStep(stepEvents));
}

function isQuietGraveyardMoveOf(
  event: AnimationEvent,
  destroyed: ReadonlySet<ObjectId>,
): event is ZoneChangedEvent {
  return event.type === "ZoneChanged"
    && event.data.from === "Battlefield"
    && event.data.to === "Graveyard"
    && !destroyed.has(event.data.object_id);
}

/** The origins whose exile move the Classic box presents. */
const EXILE_ORIGINS: Record<string, true> = {
  Battlefield: true,
  Graveyard: true,
  Hand: true,
  Library: true,
  Stack: true,
};

/** CR 701.13a: a card moves to exile from one of the zones the Classic box
 *  presents, with no destruction or sacrifice presenting the move (a
 *  redirected destruction keeps its own effect). Exile stays per-seat, unlike
 *  the graveyard's possibly shared pile. */
export function isUncoveredExileMove(
  event: AnimationEvent,
  stepEvents: readonly AnimationEvent[],
): event is ZoneChangedEvent {
  return isUncoveredExileMoveOf(event, destroyedInStep(stepEvents));
}

function isUncoveredExileMoveOf(
  event: AnimationEvent,
  destroyed: ReadonlySet<ObjectId>,
): event is ZoneChangedEvent {
  return event.type === "ZoneChanged"
    && event.data.from !== null
    && EXILE_ORIGINS[event.data.from] === true
    && event.data.to === "Exile"
    && !destroyed.has(event.data.object_id);
}

/**
 * One step's quiet removals, classified in a single pass. The place of each
 * removal among the ones that leave together orders its stagger. This is the
 * one authority for membership and place: `quietRemovalPlace`,
 * `quietRemovalDelayMs` and the step's duration all read it, so a step with a
 * large board wipe costs one linear scan rather than a rescan per effect.
 */
export interface QuietRemovalClassification {
  /** Quiet graveyard removals in step order, mapped to their stagger place. */
  readonly graveyard: ReadonlyMap<AnimationEvent, number>;
  /** Quiet exile removals in step order, mapped to their stagger place. */
  readonly exile: ReadonlyMap<AnimationEvent, number>;
}

export function classifyQuietRemovals(
  stepEvents: readonly AnimationEvent[],
): QuietRemovalClassification {
  const destroyed = destroyedInStep(stepEvents);
  const graveyard = new Map<AnimationEvent, number>();
  const exile = new Map<AnimationEvent, number>();
  for (const event of stepEvents) {
    if (isQuietGraveyardMoveOf(event, destroyed)) {
      graveyard.set(event, graveyard.size);
    } else if (isUncoveredExileMoveOf(event, destroyed)) {
      exile.set(event, exile.size);
    }
  }
  return { graveyard, exile };
}

/** `event`'s place among its step's quiet removals of the same kind, 0 when it
 *  is not one: the mock-up's `i`, which orders the stagger. */
export function quietRemovalPlace(
  event: AnimationEvent,
  stepEvents: readonly AnimationEvent[],
): number {
  const quiet = classifyQuietRemovals(stepEvents);
  return quiet.graveyard.get(event) ?? quiet.exile.get(event) ?? 0;
}

/** How long after its step starts `event`'s effect waits, already paced: its
 *  place among the step's quiet removals of the same kind, 90 ms apart, as the
 *  mock-up shows cards leaving together. */
export function quietRemovalDelayMs(
  event: AnimationEvent,
  stepEvents: readonly AnimationEvent[],
  pace: number,
): number {
  return quietRemovalPlace(event, stepEvents) * QUIET_REMOVAL_STAGGER_MS * pace;
}
