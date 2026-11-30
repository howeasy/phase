/**
 * The countered spell's fizzle (owner-approved board motion): two weak
 * flickers while it greys for 220 ms, then it thins out upward for 300 ms
 * while a few embers and smoke drift up. The card then shows in its
 * destination. The mock-up's `counter` scene has the numbers.
 *
 * The fizzle replaces the counter's wash on the stack entry. Its own ripple was
 * removed with it: the fizzle is the counter's whole presentation, so nothing
 * plays on top of it.
 *
 * A countered spell's move arrives in the same step or a step later; the short
 * registry below lets the move's presentation stand down after the fizzle has
 * taken the card, so the card is never shown twice.
 */

import type { ObjectId } from "../adapter/types.ts";
import type { AnimationEvent } from "./types.ts";

/** The greying flicker, before pace. */
export const COUNTER_FLICKER_MS = 220;
/** The upward thin-out, before pace. */
export const COUNTER_THIN_MS = 300;
export const COUNTER_MOTE_COUNT = 14;
export const COUNTER_MOTE_MS = 420;
export const COUNTER_MOTE_STAGGER_MS = 8;
/** The card vanishes at 520 ms; the last ember finishes at 744 ms. */
export const COUNTER_FIZZLE_MS =
  COUNTER_FLICKER_MS + (COUNTER_MOTE_COUNT - 1) * COUNTER_MOTE_STAGGER_MS + COUNTER_MOTE_MS;
/** How long a fizzled object's later zone move keeps standing down. */
export const COUNTER_FIZZLE_RECENT_MS = 2000;

const fizzled = new Map<ObjectId, number>();

/** Mark `objectId` as being fizzled now, so its move does not fly. */
export function markCounterFizzle(objectId: ObjectId, now = performance.now()): void {
  fizzled.set(objectId, now);
}

/** Whether `objectId` was fizzled recently enough for its move to stand down. */
export function isCounterFizzleRecent(objectId: ObjectId, now = performance.now()): boolean {
  const at = fizzled.get(objectId);
  if (at === undefined) return false;
  if (now - at > COUNTER_FIZZLE_RECENT_MS) {
    fizzled.delete(objectId);
    return false;
  }
  return true;
}

/** The `SpellCountered` event in `stepEvents` that names `objectId`, if any. */
export function counteredInStep(
  objectId: ObjectId,
  stepEvents: readonly AnimationEvent[],
): boolean {
  return stepEvents.some(
    (event) => event.type === "SpellCountered" && event.data.object_id === objectId,
  );
}

/** Whether `objectId`'s move from the stack is the countered spell's own. */
export function isCounterFizzleMove(
  objectId: ObjectId,
  stepEvents: readonly AnimationEvent[],
  now = performance.now(),
): boolean {
  return counteredInStep(objectId, stepEvents) || isCounterFizzleRecent(objectId, now);
}

/** Test/session teardown. */
export function clearCounterFizzles(): void {
  fizzled.clear();
}

/** Forget one object's fizzle, once its move has been stood down. */
export function clearCounterFizzle(objectId: ObjectId): void {
  fizzled.delete(objectId);
}
