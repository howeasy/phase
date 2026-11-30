import { CARD_DRAW_FLIGHT_STAGGER_MS } from "./types.ts";
import type { AnimationEvent, StepEffect } from "./types.ts";

/** One drawn card's place in the drawing player's final fan. */
export interface CardDrawSlot {
  /** The hand this card joins: the drawn object's owner. */
  ownerId: number;
  /** How many cards this step draws into this owner's hand. */
  drawCount: number;
  /** This card's index among them, in step order. */
  slotIndex: number;
}

export interface CardDrawFlight extends CardDrawSlot {
  delayMs: number;
}

/** Shared slot plan for Classic and WebGL; each player's draws start at zero. */
export function planCardDrawSlots(
  events: readonly AnimationEvent[],
  ownerOf: (objectId: number) => number,
): Map<AnimationEvent, CardDrawSlot> {
  const slots = new Map<AnimationEvent, CardDrawSlot>();
  const counts = new Map<number, number>();
  for (const event of events) {
    if (event.type !== "ZoneChanged" || event.data.from !== "Library" || event.data.to !== "Hand") {
      continue;
    }
    const ownerId = ownerOf(event.data.object_id);
    const slotIndex = counts.get(ownerId) ?? 0;
    counts.set(ownerId, slotIndex + 1);
    slots.set(event, { ownerId, slotIndex, drawCount: 0 });
  }
  for (const slot of slots.values()) slot.drawCount = counts.get(slot.ownerId) ?? 0;
  return slots;
}

/** Classic timing and step coverage use the same slots as the WebGL flights. */
export function planCardDrawFlights(
  stepEffects: readonly StepEffect[],
  ownerOf: (objectId: number) => number,
): Map<StepEffect, CardDrawFlight> {
  const slots = planCardDrawSlots(stepEffects.map(({ event }) => event), ownerOf);
  const flights = new Map<StepEffect, CardDrawFlight>();
  for (const effect of stepEffects) {
    const slot = slots.get(effect.event);
    if (!slot) continue;
    flights.set(effect, {
      ...slot,
      delayMs: slot.slotIndex * (effect.drawStaggerMs ?? CARD_DRAW_FLIGHT_STAGGER_MS),
    });
  }
  return flights;
}
