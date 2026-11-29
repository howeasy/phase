import { CARD_DRAW_FLIGHT_STAGGER_MS } from "./types.ts";
import type { StepEffect } from "./types.ts";

/** One drawn card's place among its step's flights: which slot of its owner's
 *  hand it lands in, and how long after the step starts it leaves. */
export interface CardDrawFlight {
  /** The hand this card joins: the drawn object's owner. */
  ownerId: number;
  /** How many cards this step draws into this owner's hand. */
  drawCount: number;
  /** This card's index among them, in step order. */
  slotIndex: number;
  /** Start delay after the step starts, before pacing. */
  delayMs: number;
}

/**
 * The one authority for a drawn card's flight, shared by the step's duration
 * (`normalizeEvents`) and its Classic presentation (`presentZoneChanged`), so
 * the step ends when the last flight lands at every pacing and presentation.
 *
 * Each hand is its own committed fan, so the slot and the fan's final size are
 * per owner: every player drawing in a step starts at slot 0 of their own
 * hand. A mixed step therefore launches one flight per player at once instead
 * of queueing the whole table behind one global index.
 */
export function planCardDrawFlights(
  stepEffects: readonly StepEffect[],
  ownerOf: (objectId: number) => number,
): Map<StepEffect, CardDrawFlight> {
  const draws: {
    effect: StepEffect;
    ownerId: number;
    slotIndex: number;
    staggerMs: number;
  }[] = [];
  const nextSlot = new Map<number, number>();
  for (const effect of stepEffects) {
    const { event } = effect;
    if (event.type !== "ZoneChanged" || event.data.from !== "Library" || event.data.to !== "Hand") {
      continue;
    }
    const ownerId = ownerOf(event.data.object_id);
    const slotIndex = nextSlot.get(ownerId) ?? 0;
    nextSlot.set(ownerId, slotIndex + 1);
    draws.push({
      effect,
      ownerId,
      slotIndex,
      // The resolved presentation decides whether its draw staggers at all
      // (the New style times its own flights inside today's beat). A caller
      // that built the effect by hand gets the Classic gap.
      staggerMs: effect.drawStaggerMs ?? CARD_DRAW_FLIGHT_STAGGER_MS,
    });
  }

  const flights = new Map<StepEffect, CardDrawFlight>();
  for (const { effect, ownerId, slotIndex, staggerMs } of draws) {
    flights.set(effect, {
      ownerId,
      drawCount: nextSlot.get(ownerId) ?? 0,
      slotIndex,
      delayMs: slotIndex * staggerMs,
    });
  }
  return flights;
}
