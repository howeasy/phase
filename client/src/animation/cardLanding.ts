import type { ObjectId } from "../adapter/types.ts";

interface Landing {
  readonly incarnation: number;
  readonly generation: number;
  readonly snapshotSeq: number;
  readyAt: number | null;
}
const landings = new Map<ObjectId, Landing>();
const LANDING_TTL_MS = 12_000;

/** Only an engine-stamped entry can authorize a landing. No incarnation guess
 * from a final snapshot: a card may have left and re-entered in one batch. */
export function rememberCardLanding(objectId: ObjectId, incarnation: number | null | undefined, generation: number, snapshotSeq: number, now = performance.now()): void {
  for (const [id, landing] of landings) {
    if (landing.generation !== generation || (landing.readyAt !== null && now - landing.readyAt > LANDING_TTL_MS)) landings.delete(id);
  }
  if (incarnation == null) {
    landings.delete(objectId);
    return;
  }
  landings.set(objectId, { incarnation, generation, snapshotSeq, readyAt: null });
}

/** Start the expiry clock at the final board commit, not at the earlier
 * presentation: a long action queue must not expire an entry before it mounts. */
export function commitCardLandings(committedSeq: number, generation: number, now = performance.now()): void {
  for (const landing of landings.values()) {
    if (landing.generation === generation && landing.snapshotSeq <= committedSeq && landing.readyAt === null) landing.readyAt = now;
  }
}

export function takeCardLanding(objectId: ObjectId, incarnation: number | undefined, generation: number, committedSeq: number, now = performance.now()): boolean {
  const landing = landings.get(objectId);
  if (!landing) return false;
  if (landing.generation === generation && landing.snapshotSeq > committedSeq) return false;
  landings.delete(objectId);
  return landing.generation === generation && landing.incarnation === incarnation
    && (landing.readyAt === null || now - landing.readyAt <= LANDING_TTL_MS);
}

export function clearCardLandings(): void {
  landings.clear();
}

/** Independent CSS scale/translate compose with Framer's tap and combat
 * transforms. No flash, dust or extra flight: this is only the set-down. */
export function playCardLanding(element: HTMLElement, pace: number): Animation | null {
  if (!(pace > 0) || typeof element.animate !== "function") return null;
  return element.animate([
    { scale: "1.04 .96", translate: "0 -4px" },
    { scale: "1.07 .93", translate: "0 1px", offset: 0.3 },
    { scale: ".99 1.02", translate: "0 0", offset: 0.65 },
    { scale: "1 1", translate: "0 0" },
  ], { duration: 240 * pace, easing: "ease-out" });
}
