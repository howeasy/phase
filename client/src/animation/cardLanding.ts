import type { ObjectId } from "../adapter/types.ts";
import { BOARD_LAND_PRESS_MS, BOARD_LAND_PRESS_SCALE_X, BOARD_LAND_PRESS_SCALE_Y } from "./boardMotion.ts";

interface Landing {
  readonly incarnation: number;
  readonly generation: number;
  readonly snapshotSeq: number;
  readyAt: number | null;
  arrive?: (surface: HTMLElement) => void;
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

/** Preserve the launch point until the matching permanent supplies a real
 * destination. Never mistake its outgoing hand or stack node for the slot. */
export function deferLandingFlight(objectId: ObjectId, seq: number, arrive: (surface: HTMLElement) => void) {
  const landing = landings.get(objectId);
  if (landing?.snapshotSeq === seq) landing.arrive = arrive;
}

/** The airborne card supplies the press. Don't replay it when the real
 * surface is unveiled, or consume a newer incarnation's arrival. */
export function flightOwnsLanding(objectId: ObjectId, snapshotSeq: number): void {
  if (landings.get(objectId)?.snapshotSeq === snapshotSeq) landings.delete(objectId);
}

/** Start the expiry clock at the final board commit, not at the earlier
 * presentation: a long action queue must not expire an entry before it mounts. */
export function commitCardLandings(committedSeq: number, generation: number, now = performance.now()): void {
  for (const landing of landings.values()) {
    if (landing.generation === generation && landing.snapshotSeq <= committedSeq && landing.readyAt === null) landing.readyAt = now;
  }
}

export function takeCardLanding(objectId: ObjectId, incarnation: number | undefined, generation: number, committedSeq: number, now = performance.now(), surface?: HTMLElement | null): boolean {
  const landing = landings.get(objectId);
  if (!landing) return false;
  if (landing.generation === generation && landing.snapshotSeq > committedSeq) return false;
  landings.delete(objectId);
  if (landing.generation !== generation || landing.incarnation !== incarnation ||
      (landing.readyAt !== null && now - landing.readyAt > LANDING_TTL_MS)) return false;
  if (surface && landing.arrive && surface.getBoundingClientRect().width > 0) {
    landing.arrive(surface);
    return false; // The arriving arc owns its press.
  }
  return true;
}

export function clearCardLandings(): void {
  landings.clear();
}

/** Independent CSS scale/translate compose with Framer's tap and combat
 * transforms. No flash, dust or extra flight: this is only the set-down. */
export function playCardLanding(element: HTMLElement, pace: number): Animation | null {
  if (!(pace > 0) || typeof element.animate !== "function") return null;
  return element.animate([
    { scale: "1 1" },
    { scale: `${BOARD_LAND_PRESS_SCALE_X} ${BOARD_LAND_PRESS_SCALE_Y}`, offset: 0.5 },
    { scale: "1 1" },
  ], { duration: BOARD_LAND_PRESS_MS * pace, easing: "linear" });
}
