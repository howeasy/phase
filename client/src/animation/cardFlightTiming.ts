import type { Zone } from "../adapter/types.ts";
import { boardFlightMs } from "./boardMotion.ts";

/** The zones a card flight can land in. Every per-destination table is keyed
 *  by this, so a new destination is a compile error until each has its entry. */
export type FlightDestination = Extract<Zone, "Stack" | "Battlefield" | "Graveyard" | "Hand" | "Library" | "Exile">;

/** The zone changes a card flight presents, by origin. A move between zones
 *  that already have surfaces needs only its entry here. Casting is not a zone
 *  change event: `castOf` routes it. A permanent leaving the battlefield for a
 *  graveyard is not here: the quiet-removal path owns it, and a battlefield
 *  exile dissolves instead. */
export const FLIGHT_ZONE_CHANGES: { readonly [From in Zone]?: readonly FlightDestination[] } = {
  // CR 608.2n / CR 608.3: a resolving spell goes to the battlefield or its
  // owner's graveyard; a countered or bounced one to its hand, library or exile.
  Stack: ["Battlefield", "Graveyard", "Hand", "Library", "Exile"],
  // CR 121.1: a drawn card moves from the library to the hand; CR 701.17a: a
  // milled one to the graveyard. Effects also exile or put cards onto the battlefield.
  Library: ["Hand", "Graveyard", "Exile", "Battlefield"],
  // CR 305.1: a played land (or a card an effect puts onto the battlefield)
  // moves from the hand to the battlefield; CR 701.9a: a discarded card to the graveyard.
  Hand: ["Battlefield", "Graveyard", "Library", "Exile"],
  // CR 305.1: a card can leave the graveyard for the hand, battlefield, library or exile.
  Graveyard: ["Hand", "Battlefield", "Library", "Exile"],
  // CR 400.7: a card can leave exile the same ways.
  Exile: ["Hand", "Battlefield", "Graveyard", "Library"],
  // CR 701.9a / CR 701.20b: a permanent can return to its owner's hand or library.
  Battlefield: ["Hand", "Library"],
};

/** Whether a card flight presents a move from `from` to `to`. */
export function flightPresents(from: Zone, to: Zone): boolean {
  return FLIGHT_ZONE_CHANGES[from]?.some((destination) => destination === to) ?? false;
}

/** The gap between consecutive flights of one zone change in a step, before pace. */
export const FLIGHT_STAGGER_MS = 90;

/** The destination profile's own flight length, before pace, when the board
 *  motion has no override (the flight mock-up's cast, resolve and draw). */
export const CAST_FLIGHT_MS = 440;
export const RESOLVE_FLIGHT_MS = 420;
export const DRAW_FLIGHT_MS = 340;

/**
 * The New style's flight length for `from` → `to`, before pace: the board
 * motion's override when it has one, else the destination profile's own. `null`
 * when no card flight presents the move.
 */
export function cardFlightMs(from: Zone, to: Zone): number | null {
  if (!flightPresents(from, to)) return null;
  return boardFlightMs({ from, to })
    ?? (to === "Hand" ? DRAW_FLIGHT_MS : to === "Stack" ? CAST_FLIGHT_MS : RESOLVE_FLIGHT_MS);
}
