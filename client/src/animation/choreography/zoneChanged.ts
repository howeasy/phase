import type { MillCard } from "../../components/animation/MillRevealAnimation.tsx";
import { hexToRgb } from "../../components/animation/particleEffects.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { resolvePileSeat } from "../../viewmodel/gameStateView.ts";
import { planCardDrawFlights } from "../cardDrawFlights.ts";
import { CARD_DRAW_FADE_MS, CARD_DRAW_FLIGHT_MS } from "../types.ts";
import { getCardColors } from "../wubrgColors.ts";
import type { Choreography } from "../presenters/types.ts";
import { visiblePostEventSnapshot, visiblePreEventSnapshot } from "./snapshots.ts";

export const presentZoneChanged: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "ZoneChanged") return;
  const { classic, pace, reduceMotion, stepEffects, vfxQuality, remainingStepMs } = context;

  const { object_id, from: fromZone, to: toZone } = event.data;
  if (toZone === "Battlefield") {
    const pos = classic.objectPosition(object_id);
    if (pos) {
      const gameState = useGameStore.getState().gameState;
      const colors = gameState?.objects[object_id]?.color ?? [];
      classic.spawnReveal(pos, getCardColors(colors));

      if (vfxQuality !== "minimal") {
        const summonColor = colors.length > 0 ? hexToRgb(getCardColors(colors)[0]) : undefined;
        classic.particles.summonBurst(pos.x, pos.y, summonColor);

        if (fromZone === "Stack") {
          const snapshot = visiblePreEventSnapshot(object_id);
          const stackPos = { x: window.innerWidth * 0.75, y: window.innerHeight * 0.4 };
          classic.spawnCastArc(stackPos, pos, snapshot, "resolve-permanent", Math.min(1, pace));
        }
      }
    }
  } else if (fromZone === "Stack" && toZone === "Graveyard") {
    if (vfxQuality !== "minimal") {
      const snapshot = visiblePreEventSnapshot(object_id);
      const stackPos = { x: window.innerWidth * 0.75, y: window.innerHeight * 0.4 };
      classic.spawnCastArc(stackPos, stackPos, snapshot, "resolve-spell", Math.min(1, pace));
    }
  } else if (fromZone === "Library" && toZone === "Hand") {
    // CR 121.1: the drawn card travels from its owner's library to their hand.
    // The step is already long enough for the last card of the batch to land
    // (eventNormalizer's stepDuration), so this adds no extra timed step.
    // The flight runs at the same paced clock as its step: the presentation's
    // pace times this effect's category multiplier. Zero effects pacing leaves
    // nothing to present (the step itself is already over).
    const effectPacing = effect.pacing ?? 1;
    if (!(effectPacing > 0)) return;
    const drawPace = pace * effectPacing;
    const drawnObject = (id: number) =>
      useAnimationStore.getState().animationNewState?.objects[id] ??
      useGameStore.getState().gameState?.objects[id];
    const object = drawnObject(object_id);
    const ownerId = object?.owner ?? 0;
    const snapshot = visiblePostEventSnapshot(object_id);
    // Each hand is its own committed fan, so the slot, the fan's final size and
    // the flight's delay are per hand: a step where several players draw one
    // card each launches every flight at once. The same plan times the step
    // (eventNormalizer's stepDuration), so the beat ends when the last flight
    // lands, at every pacing and presentation.
    const flight = planCardDrawFlights(
      stepEffects,
      (id) => drawnObject(id)?.owner ?? 0,
    ).get(effect) ?? { ownerId, slotIndex: 0, drawCount: 1, delayMs: 0 };
    const drawOwnerId = flight.ownerId;
    // The Classic flight may run inside a New-style step, whose duration covers
    // the layer's own (shorter) flight instead of this one. Fit the Classic
    // clock — delay included — into what is left of the step so the card still
    // lands before the beat ends.
    const flightMs = reduceMotion === true ? CARD_DRAW_FADE_MS : CARD_DRAW_FLIGHT_MS;
    const fittedScale = remainingStepMs / (flightMs + flight.delayMs);
    const timeScale = Math.max(0, Math.min(drawPace, fittedScale));
    const libRect = classic.pileRect(
      "library",
      resolvePileSeat(useGameStore.getState().gameState, "library", drawOwnerId),
    );
    const from = libRect ? classic.center(libRect) : classic.playerHudPosition(drawOwnerId);
    classic.spawnHandDraw({
      objectId: object_id,
      from,
      to: classic.handSlotRect(drawOwnerId, flight.slotIndex, flight.drawCount, object_id),
      snapshot,
      // What is face up is the engine's call: a card it has not revealed to
      // this viewer (`display_visible_to_viewer`) flies face down, whatever
      // seat the viewer is watching or piloting.
      showBack: snapshot === null,
      timeScale,
      delayMs: flight.delayMs,
      reduceMotion: reduceMotion === true,
      snapshotSeq: context.snapshotSeq,
    });
  } else if (fromZone === "Library" && toZone === "Graveyard") {
    // CR 701.17a: each milled card goes from its owner's library to
    // their graveyard. Every event presents its own card, leaving in
    // its place in the step's order, so a card whose flight presents
    // it is never shown twice and one that falls back is never dropped.
    if (vfxQuality !== "minimal") {
      const object = useAnimationStore.getState().animationNewState?.objects[object_id];
      const snapshot = visiblePostEventSnapshot(object_id);
      const card: MillCard = {
        objectId: object_id,
        snapshot,
        colors: snapshot ? getCardColors(object?.color ?? []) : [],
      };
      const startIndex = stepEffects
        .filter(
          ({ event: other }) =>
            other.type === "ZoneChanged" &&
            other.data.from === "Library" &&
            other.data.to === "Graveyard",
        )
        .indexOf(effect);
      const ownerId = object?.owner ?? 0;
      const pileState = useGameStore.getState().gameState;
      const libSeat = resolvePileSeat(pileState, "library", ownerId);
      const gySeat = resolvePileSeat(pileState, "graveyard", ownerId);
      const libRect = classic.pileRect("library", libSeat);
      const gyRect = classic.pileRect("graveyard", gySeat);
      const hudFallback = classic.playerHudPosition(ownerId);
      classic.spawnMillReveal(
        [card],
        Math.max(startIndex, 0),
        libRect ? classic.center(libRect) : hudFallback,
        gyRect ? classic.center(gyRect) : hudFallback,
        Math.min(1, pace),
      );
    }
  }
};
