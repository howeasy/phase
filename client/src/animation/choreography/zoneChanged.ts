import type { MillCard } from "../../components/animation/MillRevealAnimation.tsx";
import { hexToRgb } from "../../components/animation/particleEffects.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { resolvePileSeat } from "../../viewmodel/gameStateView.ts";
import { planCardDrawFlights } from "../cardDrawFlights.ts";
import {
  QUIET_REMOVAL_BOX_MS,
  isQuietGraveyardMove,
  isUncoveredExileMove,
  quietRemovalDelayMs,
} from "../quietRemoval.ts";
import { CARD_DRAW_FADE_MS, CARD_DRAW_FLIGHT_MS, type AnimationEvent } from "../types.ts";
import { getCardColors } from "../wubrgColors.ts";
import type { CardRect, Choreography, Point } from "../presenters/types.ts";
import { visiblePostEventSnapshot, visiblePreEventSnapshot } from "./snapshots.ts";

/** A card-sized box standing in for a card at `point`. */
function cardBoxAt(point: Point): CardRect {
  return { x: point.x - 40, y: point.y - 56, width: 80, height: 112 };
}

/** The Classic box's clock at presentation time. A card VFX layer may hand the
 *  effect back later, after part of the box's pause was already spent; that
 *  elapsed time still counts, and the rest of the box is squeezed into what is
 *  left of the step, the way the draw branch fits its flight. Without the
 *  squeeze a deferred fallback adds its whole stagger again and ends after its
 *  step. */
function quietRemovalClock(
  event: AnimationEvent,
  stepEvents: readonly AnimationEvent[],
  quietPace: number,
  elapsedMs: number | undefined,
  remainingStepMs: number,
): { delayMs: number; timeScale: number } {
  const nominalDelayMs = quietRemovalDelayMs(event, stepEvents, quietPace);
  const elapsed = Math.max(0, elapsedMs ?? 0);
  const delayMs = Math.min(
    Math.max(0, nominalDelayMs - elapsed),
    Math.max(0, remainingStepMs),
  );
  const fitted = Math.max(0, remainingStepMs - delayMs) / QUIET_REMOVAL_BOX_MS;
  return { delayMs, timeScale: Math.max(0, Math.min(quietPace, fitted)) };
}

export const presentZoneChanged: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "ZoneChanged") return;
  const {
    classic,
    elapsedMs,
    owningStepMs,
    pace,
    reduceMotion,
    remainingStepMs,
    stepEffects,
    vfxQuality,
  } = context;

  const { object_id, from: fromZone, to: toZone } = event.data;
  const stepEvents = stepEffects.map((stepEffect) => stepEffect.event);
  // The effect's own paced clock: the presentation's pace times this category
  // multiplier. Zero effects pacing leaves nothing to present.
  const effectPacing = effect.pacing ?? 1;
  const state = useGameStore.getState().gameState;
  // The move's owner, read from before it for a token that has ceased to exist
  // (CR 111.7), and only for the boxes this move may present.
  const moveOwnerId =
    state?.objects[object_id]?.owner
    ?? useAnimationStore.getState().animationNewState?.objects[object_id]?.owner
    ?? 0;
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
    // their graveyard. Every event presents its own card, in its place in
    // the step's batch, so a card whose flight presents it is never shown
    // twice and one that falls back is never dropped. The batch's gap
    // compresses so even a table-wide mill's last card leaves inside the
    // step's first half.
    if (vfxQuality !== "minimal") {
      const object = useAnimationStore.getState().animationNewState?.objects[object_id];
      const snapshot = visiblePostEventSnapshot(object_id);
      const card: MillCard = {
        objectId: object_id,
        snapshot,
        colors: snapshot ? getCardColors(object?.color ?? []) : [],
      };
      const millBatch = stepEffects.filter(
        ({ event: other }) =>
          other.type === "ZoneChanged" &&
          other.data.from === "Library" &&
          other.data.to === "Graveyard",
      );
      const ownerId = object?.owner ?? 0;
      const pileState = useGameStore.getState().gameState;
      const libSeat = resolvePileSeat(pileState, "library", ownerId);
      const gySeat = resolvePileSeat(pileState, "graveyard", ownerId);
      const libRect = classic.pileRect("library", libSeat);
      const gyRect = classic.pileRect("graveyard", gySeat);
      const hudFallback = classic.playerHudPosition(ownerId);
      classic.spawnMillReveal(
        [card],
        {
          index: Math.max(millBatch.indexOf(effect), 0),
          size: millBatch.length,
          stepMs: owningStepMs,
          elapsedMs,
        },
        libRect ? classic.center(libRect) : hudFallback,
        gyRect ? classic.center(gyRect) : hudFallback,
        Math.min(1, pace),
      );
    }
  } else if (isQuietGraveyardMove(event, stepEvents)) {
    // CR 704.5f/j/i/m: no destruction or sacrifice presents this move, so the
    // box stands where the card lay — or at its owner's pile, then at that
    // seat's HUD, and shows nothing when neither end is on screen.
    if (!(effectPacing > 0)) return;
    const quietPace = pace * effectPacing;
    const source = classic.objectRect(object_id);
    const pile = classic.pileRect(
      "graveyard",
      resolvePileSeat(state, "graveyard", moveOwnerId),
    );
    const hud = classic.playerHudRect(moveOwnerId);
    const box = source
      ? { x: source.x, y: source.y, width: source.width, height: source.height }
      : pile
        ? cardBoxAt(classic.center(pile))
        : hud
          ? cardBoxAt(classic.center(hud))
          : null;
    if (box) {
      const clock = quietRemovalClock(event, stepEvents, quietPace, elapsedMs, remainingStepMs);
      classic.spawnQuietRemoval({
        objectId: object_id,
        look: "graveyard",
        position: box,
        // A card the engine has not shown to this viewer keeps its name out.
        cardName: visiblePreEventSnapshot(object_id)?.cardName ?? null,
        timeScale: clock.timeScale,
        reduceMotion: reduceMotion === true,
        delayMs: clock.delayMs,
        snapshotSeq: context.snapshotSeq,
      });
    }
  } else if (isUncoveredExileMove(event, stepEvents)) {
    // CR 701.13a: the pale box rises from the card's place, or from the pile
    // it left, the stack, its owner's exile pile, or that seat's HUD.
    if (!(effectPacing > 0)) return;
    const quietPace = pace * effectPacing;
    const source = classic.objectRect(object_id);
    const origin = fromZone === "Graveyard"
      ? classic.pileRect("graveyard", resolvePileSeat(state, "graveyard", moveOwnerId))
      : fromZone === "Library"
        ? classic.pileRect("library", resolvePileSeat(state, "library", moveOwnerId))
        : null;
    const exilePile = classic.exilePileRect(moveOwnerId);
    const hud = classic.playerHudRect(moveOwnerId);
    const stackPoint = { x: window.innerWidth * 0.75, y: window.innerHeight * 0.4 };
    const box = source
      ? { x: source.x, y: source.y, width: source.width, height: source.height }
      : origin
        ? cardBoxAt(classic.center(origin))
        : fromZone === "Stack"
          ? cardBoxAt(stackPoint)
          : exilePile
            ? cardBoxAt(classic.center(exilePile))
            : hud
              ? cardBoxAt(classic.center(hud))
              : null;
    if (box) {
      const clock = quietRemovalClock(event, stepEvents, quietPace, elapsedMs, remainingStepMs);
      classic.spawnQuietRemoval({
        objectId: object_id,
        look: "exile",
        position: box,
        cardName: visiblePreEventSnapshot(object_id)?.cardName ?? null,
        timeScale: clock.timeScale,
        reduceMotion: reduceMotion === true,
        delayMs: clock.delayMs,
        snapshotSeq: context.snapshotSeq,
      });
    }
  }
};
