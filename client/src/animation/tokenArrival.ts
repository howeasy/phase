/**
 * A new token's entrance, registered by its `TokenCreated` presentation and
 * read when the token's battlefield card mounts. The card fades in from 92%
 * and grows to full size over 200 ms, each token 70 ms after the last (45 ms
 * for a batch of eight or more), as the board-motion mock-up shows.
 *
 * The engine commits the token's state before its card mounts, and it commits
 * only after every step of the action has played. The entrance therefore
 * starts at the mount, not at the presentation: the registration carries the
 * batch's relative schedule, and the mount reads the clock. The entry lives
 * for a short grace after the first mount so a duplicate (split/tabbed) surface
 * can share the entrance; it is not expired by how long the presentation took.
 */

import type { ObjectId } from "../adapter/types.ts";

export interface TokenArrivalGlow {
  /** One key per token batch, so the source glows once however many surfaces
   *  mount (a collapsed group's representative included). */
  readonly key: string;
  readonly sourceId: ObjectId;
  /** The glow's length, already paced. */
  readonly durationMs: number;
}

export interface TokenArrival {
  /** Delay before the card's fade-in, measured from this mount, already paced. */
  readonly delayMs: number;
  /** The fade-in's length, already paced (200 ms at pace 1). */
  readonly fadeMs: number;
  /** The batch's source glow, claimed once by the first surface to mount. */
  readonly glow?: TokenArrivalGlow;
}

interface TokenArrivalRecord {
  readonly arrival: TokenArrival;
  /** When a surface first read this entry; `null` until then. */
  firstPeekAt: number | null;
}

const arrivals = new Map<ObjectId, TokenArrivalRecord>();
const claimedGlows = new Set<string>();

/** A mounted surface reads the entrance at once. A duplicate surface may do so
 *  too, but only inside this grace; after it, a later remount must not replay
 *  the entrance. Measured from the first mount, never from the presentation. */
export const TOKEN_ARRIVAL_TTL_MS = 2_000;

/** Register `objectId`'s fade-in, replacing an earlier one. */
export function registerTokenArrival(
  objectId: ObjectId,
  delayMs: number,
  fadeMs: number,
  glow?: TokenArrivalGlow,
): void {
  const arrival: TokenArrival = glow ? { delayMs, fadeMs, glow } : { delayMs, fadeMs };
  arrivals.set(objectId, { arrival, firstPeekAt: null });
}

/** `objectId`'s entrance, if a surface still mounts within its grace.
 *  The first read starts the grace and does not consume the entry, so a
 *  duplicate surface mounting with the same commit may animate too. */
export function peekTokenArrival(
  objectId: ObjectId,
  now = performance.now(),
): TokenArrival | null {
  const record = arrivals.get(objectId);
  if (!record) return null;
  if (record.firstPeekAt === null) {
    record.firstPeekAt = now;
    return record.arrival;
  }
  if (now - record.firstPeekAt > TOKEN_ARRIVAL_TTL_MS) {
    arrivals.delete(objectId);
    return null;
  }
  return record.arrival;
}

/** Claim the batch's one source glow for the first surface that mounts. A
 *  collapsed group's representative passes every id it covers, so a batch
 *  whose own id is not the visible one still glows. */
export function claimTokenArrivalGlow(
  objectIds: readonly ObjectId[],
): TokenArrivalGlow | null {
  for (const objectId of objectIds) {
    const glow = arrivals.get(objectId)?.arrival.glow;
    if (!glow || claimedGlows.has(glow.key)) continue;
    claimedGlows.add(glow.key);
    return glow;
  }
  return null;
}

/** Test/session teardown. */
export function clearTokenArrivals(): void {
  arrivals.clear();
  claimedGlows.clear();
}
