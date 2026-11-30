import type { MillCard } from "../../components/animation/MillRevealAnimation.tsx";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { resolvePileSeat } from "../../viewmodel/gameStateView.ts";
import { planCardDrawFlights } from "../cardDrawFlights.ts";
import { deferLandingFlight } from "../cardLanding.ts";
import {
  isQuietGraveyardMove,
  isUncoveredExileMove,
  quietRemovalDelayMs,
} from "../quietRemoval.ts";
import { CARD_DRAW_FLIGHT_STAGGER_MS, type AnimationEvent } from "../types.ts";
import { clearCounterFizzle, isCounterFizzleMove } from "../counterFizzle.ts";
import { takeReleaseOrigin } from "../releaseOrigin.ts";
import { stackDeparturePoint } from "../stackAnchor.ts";
import { getCardColors } from "../wubrgColors.ts";
import type { CardRect, Choreography, Point } from "../presenters/types.ts";
import { visiblePostEventSnapshot, visiblePreEventSnapshot } from "./snapshots.ts";
import { faceImages, measureSurface, posedRect, sourceElement, type CardPose } from "../../components/animation/cardVfx/cardAnchors.ts";

/** A card-sized box standing in for a card at `point`. */
function cardBoxAt(point: Point): CardRect {
  return { x: point.x - 40, y: point.y - 56, width: 80, height: 112 };
}

/** The centre of `objectId`'s own battlefield surface, when one is mounted
 *  (a collapsed pile's representative stands in for each member it covers).
 *  A hand card or stack entry carrying the same object id is where the card
 *  is leaving, never where it lands, so only a permanent counts. */
function incomingBattlefieldPoint(objectId: number): CardPose | null {
  const surface =
    document.querySelector<HTMLElement>(`[data-permanent-card="${objectId}"]`)
    ?? document.querySelector<HTMLElement>(`[data-permanent-card][data-grouped-ids~="${objectId}"]`);
  return surface && surface.getBoundingClientRect().width > 0
    ? measureSurface(surface, { left: 0, top: 0 } as DOMRectReadOnly).pose
    : null;
}

/** The Classic box's clock at presentation time. A card VFX layer may hand the
 *  effect back later, after part of the box's pause was already spent; that
 *  elapsed time still counts, so the box does not wait its whole stagger
 *  again. It still plays at the full paced scale: the step was lengthened to
 *  cover the deferred fallback, rather than the box being sped up. */
function quietRemovalClock(
  event: AnimationEvent,
  stepEvents: readonly AnimationEvent[],
  quietPace: number,
  elapsedMs: number | undefined,
): { delayMs: number; timeScale: number } {
  const nominalDelayMs = quietRemovalDelayMs(event, stepEvents, quietPace);
  const elapsed = Math.max(0, elapsedMs ?? 0);
  return {
    delayMs: Math.max(0, nominalDelayMs - elapsed),
    timeScale: quietPace,
  };
}

export const presentZoneChanged: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "ZoneChanged") return;
  const {
    classic,
    elapsedMs,
    pace,
    reduceMotion,
    stepEffects,
    vfxQuality,
  } = context;

  const { object_id, from: fromZone, to: toZone } = event.data;
  const stepEvents = stepEffects.map((stepEffect) => stepEffect.event);
  // A countered spell has already fizzled where it sat; its move must not be
  // presented again anywhere.
  if (fromZone === "Stack" && isCounterFizzleMove(object_id, stepEvents)) {
    clearCounterFizzle(object_id);
    return;
  }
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
  // A flight runs on its beat's own paced clock (the presentation pace times
  // this effect's category multiplier), so slowing animations slows the
  // movement itself, not only the wait after it. Disabled category pacing
  // skips a flight; global speed 0 still presents it at zero duration.
  const flightPace = pace * effectPacing;
  if (toZone === "Battlefield") {
    // The landing may be skipped (reduced motion, minimal VFX, or no measured
    // destination); consume the drag's release point either way so it cannot
    // start some later, unrelated flight.
    const landingRelease = takeReleaseOrigin(object_id);
    // The destination is the permanent's own board surface. The pre-action
    // snapshot (`objectPosition`) holds only where the card was leaving from,
    // its hand slot or stack entry, so it can never name the landing; with no
    // incoming surface to measure there is nothing to fly to.
    const pos = incomingBattlefieldPoint(object_id);
    // Minimal quality flies nothing and keeps the reveal cue, even with no
    // mounted destination. Other tiers present the set-down itself.
    const revealPos = vfxQuality === "minimal" ? pos ?? classic.objectPosition(object_id) : null;
    if (revealPos) {
      const gameState = useGameStore.getState().gameState;
      const colors = gameState?.objects[object_id]?.color ?? [];
      classic.spawnReveal(revealPos, getCardColors(colors));
    }

    if (vfxQuality !== "minimal" && effectPacing > 0 &&
        (fromZone === "Stack" || (!reduceMotion && (fromZone === "Hand" || fromZone === "Graveyard" || fromZone === "Exile" || fromZone === "Library")))) {
      const pile = fromZone === "Library" ? classic.pileRect("library", resolvePileSeat(state, "library", moveOwnerId)) : null;
      const from = fromZone === "Stack" ? stackDeparturePoint(object_id)
        : landingRelease ? { x: landingRelease.centerX, y: landingRelease.centerY }
        : pile ? classic.center(pile) : classic.objectPosition(object_id);
      if (from) {
        const face = visiblePreEventSnapshot(object_id) ?? visiblePostEventSnapshot(object_id);
        const fly = (to: CardPose) => classic.spawnCastArc(from, { x: to.x, y: to.y }, face,
          fromZone === "Library" ? "fetch" : "resolve-permanent", flightPace, object_id, context.snapshotSeq, to);
        if (pos) fly(pos);
        else if (!reduceMotion && flightPace > 0 && context.snapshotSeq > 0 && event.data.record?.entered_incarnation != null) {
          deferLandingFlight(object_id, context.snapshotSeq, surface => fly(measureSurface(surface, { left: 0, top: 0 } as DOMRectReadOnly).pose));
        }
      }
    }
  } else if (fromZone === "Stack" && toZone === "Graveyard") {
    if (vfxQuality !== "minimal" && effectPacing > 0) {
      const snapshot = visiblePreEventSnapshot(object_id);
      const stackPos = stackDeparturePoint(object_id);
      // The spell fades on its way to its owner's graveyard pile (the board
      // motion's 260 ms fade-and-move), or from where it sits when the pile is
      // not on screen.
      const pile = classic.pileRect(
        "graveyard",
        resolvePileSeat(state, "graveyard", moveOwnerId),
      );
      classic.spawnCastArc(
        stackPos,
        pile ? classic.center(pile) : stackPos,
        snapshot,
        effect.leavesAfterTokens && !reduceMotion ? "token-source" : "resolve-spell",
        flightPace,
        object_id,
        context.snapshotSeq,
      );
    }
  } else if (fromZone === "Stack" && toZone === "Exile") {
    if (vfxQuality !== "minimal" && reduceMotion !== true && effectPacing > 0) {
      // A spell the engine sends to exile fades the same way, toward its
      // owner's exile pile (or in place when that pile is not on screen).
      const snapshot = visiblePreEventSnapshot(object_id);
      const stackPos = stackDeparturePoint(object_id);
      const pile = classic.exilePileRect(moveOwnerId);
      classic.spawnCastArc(
        stackPos,
        pile ? classic.center(pile) : stackPos,
        snapshot,
        "resolve-spell",
        flightPace,
        object_id,
        context.snapshotSeq,
      );
    }
  } else if (fromZone === "Stack" && (toZone === "Hand" || toZone === "Library")) {
    if (vfxQuality !== "minimal" && reduceMotion !== true && effectPacing > 0) {
      // A spell returned from the stack fades to its owner's hand slot or
      // library pile (the board motion's 260 ms fade-and-move).
      const snapshot = visiblePreEventSnapshot(object_id);
      const stackPos = stackDeparturePoint(object_id);
      const hand = toZone === "Hand"
        ? classic.handSlotRect(moveOwnerId, 0, 1, object_id)
        : null;
      const pile = toZone === "Library"
        ? classic.pileRect("library", resolvePileSeat(state, "library", moveOwnerId))
        : null;
      const target = hand ? classic.center(hand) : pile ? classic.center(pile) : stackPos;
      classic.spawnCastArc(
        stackPos,
        target,
        snapshot,
        "resolve-spell",
        flightPace,
        object_id,
        context.snapshotSeq,
      );
    }
  } else if (fromZone === "Hand" && toZone === "Library") {
    if (!(effectPacing > 0)) return;
    const surface = sourceElement({ from: "Hand", to: "Library", ownerId: moveOwnerId }, object_id);
    const pile = classic.pileRect("library", resolvePileSeat(state, "library", moveOwnerId));
    if (!surface || !pile) return;
    const from = measureSurface(surface, { left: 0, top: 0 } as DOMRectReadOnly).pose;
    const to = posedRect(pile,
      sourceElement({ from: "Library", to: "Hand", ownerId: moveOwnerId }, object_id));
    const returns = stepEffects.filter(({ event: other }) => other.type === "ZoneChanged"
      && other.data.from === "Hand" && other.data.to === "Library");
    const snapshot = visiblePreEventSnapshot(object_id);
    const sourceImage = snapshot ? faceImages(surface)[0] : null;
    classic.spawnHandDraw({
      objectId: object_id,
      ownerId: moveOwnerId,
      from: { x: from.x, y: from.y },
      fromPose: { x: from.x - from.w / 2, y: from.y - from.h / 2,
        width: from.w, height: from.h, angleDeg: from.angleDeg,
        facingDeg: surface.hasAttribute("data-opponent-hand-card") ? 180 : 0 },
      to,
      destination: "Library",
      snapshot,
      sourceImage: sourceImage ? sourceImage.currentSrc || sourceImage.src : undefined,
      showBack: snapshot === null,
      timeScale: flightPace,
      delayMs: returns.indexOf(effect) * CARD_DRAW_FLIGHT_STAGGER_MS,
      reduceMotion: reduceMotion === true,
      snapshotSeq: context.snapshotSeq,
    });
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
    // The flight runs at its own paced clock (presentation pace times the
    // effect's category multiplier). The step was lengthened to cover the last
    // flight, so the flight is never squeezed into a shorter remainder.
    const timeScale = drawPace;
    const libRect = classic.pileRect(
      "library",
      resolvePileSeat(useGameStore.getState().gameState, "library", drawOwnerId),
    );
    const library = libRect ? posedRect(libRect,
      sourceElement({ from: "Library", to: "Hand", ownerId: drawOwnerId }, object_id)) : undefined;
    const to = classic.handSlotRect(drawOwnerId, flight.slotIndex, flight.drawCount, object_id);
    // An offscreen seat has no card surface to animate. Never substitute its life plate.
    if (!to) return;
    const from = libRect ? classic.center(libRect) : classic.center(to);
    classic.spawnHandDraw({
      objectId: object_id,
      ownerId: drawOwnerId,
      from,
      fromPose: library,
      to,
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
    // twice and one that falls back is never dropped. Every card keeps the
    // mock-up's 80 ms gap; the step lasts until the last one lands.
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
          elapsedMs,
        },
        libRect ? classic.center(libRect) : hudFallback,
        gyRect ? classic.center(gyRect) : hudFallback,
        flightPace,
        context.snapshotSeq,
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
      ? posedRect(source, classic.cardElement(object_id))
      : pile
        ? cardBoxAt(classic.center(pile))
        : hud
          ? cardBoxAt(classic.center(hud))
          : null;
    if (box) {
      const clock = quietRemovalClock(event, stepEvents, quietPace, elapsedMs);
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
    const box = source
      ? posedRect(source, classic.cardElement(object_id))
      : origin
        ? cardBoxAt(classic.center(origin))
        : fromZone === "Stack"
          ? cardBoxAt(stackDeparturePoint(object_id))
          : exilePile
            ? cardBoxAt(classic.center(exilePile))
            : hud
              ? cardBoxAt(classic.center(hud))
              : null;
    if (box) {
      const clock = quietRemovalClock(event, stepEvents, quietPace, elapsedMs);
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
