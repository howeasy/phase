/**
 * A new token's entrance, registered by its `TokenCreated` presentation and
 * read when the token's battlefield card mounts. The card fades in from 92%
 * and grows to full size over 200 ms, each token 70 ms after the last (45 ms
 * for a batch of eight or more), as the board-motion mock-up shows.
 *
 * The engine commits the token's state before its card mounts, so the registry
 * carries only the timing from the presentation to that mount. It is not game
 * state and expires quickly.
 */

import type { ObjectId } from "../adapter/types.ts";

export interface TokenArrival {
  /** Delay before the card's fade-in, already paced. */
  readonly delayMs: number;
  /** The fade-in's length, already paced (200 ms at pace 1). */
  readonly fadeMs: number;
  readonly atMs: number;
}

const arrivals = new Map<ObjectId, TokenArrival>();

/** A registered arrival older than this no longer describes a mounting card. */
export const TOKEN_ARRIVAL_TTL_MS = 2_000;

/** Register `objectId`'s fade-in, replacing an earlier one. */
export function registerTokenArrival(
  objectId: ObjectId,
  delayMs: number,
  fadeMs: number,
  now = performance.now(),
): void {
  arrivals.set(objectId, { delayMs, fadeMs, atMs: now });
}

/** `objectId`'s entrance if it is still fresh; the mount reads it without
 *  consuming it, so a tabbed duplicate may animate too. */
export function peekTokenArrival(
  objectId: ObjectId,
  now = performance.now(),
): TokenArrival | null {
  const arrival = arrivals.get(objectId);
  if (!arrival) return null;
  if (now - arrival.atMs > TOKEN_ARRIVAL_TTL_MS) {
    arrivals.delete(objectId);
    return null;
  }
  return arrival;
}

/** Test/session teardown. */
export function clearTokenArrivals(): void {
  arrivals.clear();
}
