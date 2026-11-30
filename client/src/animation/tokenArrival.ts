/**
 * A new token's entrance, registered by its `TokenCreated` presentation and
 * read when the token's battlefield card mounts. The card fades in from 92%
 * and grows to full size over 200 ms, each token 70 ms after the last.
 *
 * The engine commits the token's state before its card mounts, and it commits
 * only after every step of the action has played. The entrance therefore
 * starts at the mount, not at the presentation: the registration carries the
 * batch's relative schedule, and the mount reads the clock. Its grace starts
 * at the producing snapshot's commit, so a token whose seat was never on
 * screen cannot replay its entrance minutes later when a viewer first opens
 * that seat; a duplicate (split/tabbed) surface mounting with the same commit
 * still shares it.
 */

import type { ObjectId } from "../adapter/types.ts";
import { trackMountedAnimation } from "./presentationTail.ts";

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
  readonly collapsedDelayMs: number;
  /** The snapshot whose commit produces the cards. */
  readonly snapshotSeq: number;
  /** When that snapshot committed; `null` until then. The mount grace starts
   *  here, not at an arbitrary later first mount. */
  committedAt: number | null;
}

const arrivals = new Map<ObjectId, TokenArrivalRecord>();
const claimedGlows = new Set<string>();
/** Highest committed snapshot seen by {@link noteTokenArrivalCommit}. */
let committedSeq = 0;
let lastCommitTime = 0;

/** A mounted surface reads the entrance at once. A duplicate surface may do so
 *  too, but only inside this grace; after it, a later remount must not replay
 *  the entrance. The grace starts at the producing snapshot's commit, never at
 *  a later first read: a token created while its seat was not on screen must
 *  not play its entrance minutes later. */
export const TOKEN_ARRIVAL_TTL_MS = 2_000;

/** Register `objectId`'s fade-in against the snapshot that will produce it,
 *  replacing an earlier one. */
export function registerTokenArrival(
  objectId: ObjectId,
  delayMs: number,
  fadeMs: number,
  snapshotSeq: number,
  glow?: TokenArrivalGlow,
  collapsedDelayMs = delayMs,
): void {
  if (snapshotSeq > 0 && snapshotSeq < committedSeq) return;
  const arrival: TokenArrival = glow ? { delayMs, fadeMs, glow } : { delayMs, fadeMs };
  arrivals.set(objectId, {
    arrival,
    collapsedDelayMs,
    snapshotSeq,
    committedAt: snapshotSeq === 0 ? performance.now() : snapshotSeq === committedSeq ? lastCommitTime : null,
  });
}

/** Commit handoff: the engine accepted `committedSeq`'s snapshot, so every
 *  registered entrance whose snapshot it covers starts its grace now. */
export function noteTokenArrivalCommit(
  committed: number,
  now = performance.now(),
): void {
  if (committed > committedSeq) {
    committedSeq = committed;
    lastCommitTime = now;
  }
  for (const [id, record] of arrivals) {
    if (record.committedAt === null && committed >= record.snapshotSeq) record.committedAt = now;
    if (record.committedAt !== null && now - record.committedAt > TOKEN_ARRIVAL_TTL_MS) {
      arrivals.delete(id);
      if (record.arrival.glow) claimedGlows.delete(record.arrival.glow.key);
    }
  }
}

/** `objectId`'s entrance, if a surface still mounts within its grace.
 *  The first read does not consume the entry, so a duplicate surface mounting
 *  with the same commit may animate too. Before the commit the entrance is
 *  always available: the cards it belongs to do not exist yet. */
export function peekTokenArrival(
  objectId: ObjectId,
  now = performance.now(),
  collapsed = false,
): TokenArrival | null {
  const record = arrivals.get(objectId);
  if (!record) return null;
  if (record.committedAt !== null && now - record.committedAt > TOKEN_ARRIVAL_TTL_MS) {
    arrivals.delete(objectId);
    if (record.arrival.glow) claimedGlows.delete(record.arrival.glow.key);
    return null;
  }
  return collapsed && record.collapsedDelayMs !== record.arrival.delayMs
    ? { ...record.arrival, delayMs: record.collapsedDelayMs }
    : record.arrival;
}

/** Remaining time before a committed token contributes to a pile badge.
 * An unrelated render/remount cannot restart the count. */
export function tokenBadgeDelay(id: ObjectId, seq: number, now: number, collapsed: boolean): number {
  const record = arrivals.get(id);
  if (!record || record.snapshotSeq !== seq) return 0;
  return Math.max(0, (collapsed ? record.collapsedDelayMs : record.arrival.delayMs) - (record.committedAt === null ? 0 : now - record.committedAt));
}

/** A surface which actually mounted holds its snapshot through the WAAPI
 * fade. Unmount cancellation settles the same promise. */
export function trackTokenMount(id: ObjectId, animation: Animation | undefined): void {
  const seq = arrivals.get(id)?.snapshotSeq;
  if (seq) trackMountedAnimation(seq, animation);
}

/** Claim the batch's one source glow for the first surface that mounts. A
 *  collapsed group's representative passes every id it covers, so a batch
 *  whose own id is not the visible one still glows. An entrance whose grace
 *  has expired cannot replay its glow. */
export function claimTokenArrivalGlow(
  objectIds: readonly ObjectId[],
  now = performance.now(),
): TokenArrivalGlow | null {
  for (const objectId of objectIds) {
    const record = arrivals.get(objectId);
    const glow = record?.arrival.glow;
    if (!record || !glow || claimedGlows.has(glow.key)) continue;
    if (record.committedAt !== null && now - record.committedAt > TOKEN_ARRIVAL_TTL_MS) {
      continue;
    }
    claimedGlows.add(glow.key);
    return glow;
  }
  return null;
}

/** Test/session teardown. */
export function clearTokenArrivals(): void {
  arrivals.clear();
  claimedGlows.clear();
  committedSeq = 0;
  lastCommitTime = 0;
}
