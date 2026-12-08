// ─── Choreography registry ───
// One module per event kind, dispatched by event type. The host never switches
// on an event itself; it calls `presentEffect`, which offers the event to the
// card VFX layer first and otherwise runs the event's Classic choreography.

import { cardVfxSpecFor } from "../../components/animation/cardVfx/cardVfxSpecs.ts";
import { cardFlightSpecFor } from "../../components/animation/cardVfx/cardFlightSpecs.ts";
import { drawAnchors, type CardPose } from "../../components/animation/cardVfx/cardAnchors.ts";
import { cardDrawFlight, drawOwner, isCardDrawMove, planCardDrawSlots } from "../cardDrawFlights.ts";
import { isBoardFlightEvent } from "../boardMotion.ts";
import { skipsDrawMotion } from "../cardFlightTiming.ts";
import type { DrawPresentation } from "../presenters/types.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { libraryBack, objectBack } from "../../services/sleeves.ts";
import { resolvePileSeat } from "../../viewmodel/gameStateView.ts";
import { visibleAnimationImageSnapshot } from "../../components/animation/ResolvedAnimationImage.tsx";
import type { AnimationEvent, StepEffect } from "../types.ts";
import type { Choreography, ChoreographyContext } from "../presenters/types.ts";
import { showsDamageNumber } from "../lifePop.ts";
import { stepLandings } from "../stepLandings.ts";
import { classifyQuietRemovals } from "../quietRemoval.ts";
import { presentCardsRevealed } from "./cardsRevealed.ts";
import { presentDamageDealt } from "./damageDealt.ts";
import { presentDestruction } from "./destruction.ts";
import { presentGroupedDamageFlurry } from "./groupedDamageFlurry.ts";
import { presentLifeChanged } from "./lifeChanged.ts";
import { presentMelded } from "./melded.ts";
import { presentPowerToughnessChanged } from "./powerToughnessChanged.ts";
import { presentBoardFlight } from "./spellCast.ts";
import { presentTokenCreated } from "./tokenCreated.ts";
import { presentTurnStarted } from "./turnStarted.ts";
import { presentZoneChanged } from "./zoneChanged.ts";

const CHOREOGRAPHIES: Partial<Record<AnimationEvent["type"], Choreography>> = {
  GroupedDamageFlurry: presentGroupedDamageFlurry,
  DamageDealt: presentDamageDealt,
  LifeChanged: presentLifeChanged,
  PowerToughnessChanged: presentPowerToughnessChanged,
  CreatureDestroyed: presentDestruction,
  PermanentSacrificed: presentDestruction,
  TurnStarted: presentTurnStarted,
  ZoneChanged: presentZoneChanged,
  Melded: presentMelded,
  TokenCreated: presentTokenCreated,
  CardsRevealed: presentCardsRevealed,
};

function presentClassicEffect(effect: StepEffect, context: Parameters<Choreography>[1]): void {
  CHOREOGRAPHIES[effect.event.type]?.(effect, context);
}

/** One step's events, built once per step: a 2,000-effect mass pump would otherwise copy the list for every effect. */
const stepEventsByStep = new WeakMap<readonly StepEffect[], AnimationEvent[]>();
function stepEventsOf(stepEffects: readonly StepEffect[]): AnimationEvent[] {
  let events = stepEventsByStep.get(stepEffects);
  if (!events) stepEventsByStep.set(stepEffects, events = stepEffects.map((stepEffect) => stepEffect.event));
  return events;
}

const drawHandsByStep = new WeakMap<readonly StepEffect[], Map<number, ReadonlyMap<number, CardPose>>>();

function drawPresentation(effect: StepEffect, context: ChoreographyContext): DrawPresentation | undefined {
  const { event } = effect;
  if (!isCardDrawMove(event) || context.reduceMotion || skipsDrawMotion() || context.pace <= 0
      || usePreferencesStore.getState().animationSpeedMultiplier <= 0) return;
  const id = event.data.object_id;
  const pre = useGameStore.getState().gameState;
  const post = useAnimationStore.getState().animationNewState;
  const ownerId = effect.drawFlight?.ownerId ?? drawOwner(post, pre, id);
  if (ownerId === undefined) return;
  const timing = effect.drawFlight ?? (() => {
    const slot = planCardDrawSlots(stepEventsOf(context.stepEffects), (object) => drawOwner(post, pre, object)).get(event);
    return slot && cardDrawFlight(slot, 1);
  })();
  if (!timing || timing.pace <= 0) return;
  let hands = drawHandsByStep.get(context.stepEffects);
  if (!hands) drawHandsByStep.set(context.stepEffects, hands = new Map());
  let poses = hands.get(ownerId);
  if (!poses) hands.set(ownerId, poses = context.classic.measureDrawHand(ownerId));
  const to = poses.get(id);
  if (!to) return;
  const libraryPileSeat = event.data.record?.library_pile_seat ?? resolvePileSeat(pre, "library", ownerId);
  const snapshot = visibleAnimationImageSnapshot(post?.objects[id]);
  return {
    anchors: drawAnchors({
      from: "Library", to: "Hand", ownerId, libraryPileSeat,
    }, id, to),
    timing,
    snapshot,
    startsFaceUp: snapshot !== null && visibleAnimationImageSnapshot(pre?.objects[id]) !== null,
    startBack: libraryBack(pre, libraryPileSeat),
    endBack: objectBack(post, id),
    signal: context.presentationLifetime,
  };
}

/** Present one step effect: the card VFX layer's spec, or its Classic
 *  choreography. The layer runs the Classic effect itself when it declines, so
 *  each effect is shown exactly once. */
export function presentEffect(effect: StepEffect, context: ChoreographyContext): void {
  const { event } = effect;
  const landings = stepLandings(context.stepEffects);
  // Combat owns its contact clock and reports to the same landing registry.
  // Do not offer it as a spell/ability hit or gate it on a fight's return.
  if (event.type === "DamageDealt" && event.data.is_combat) {
    if (!context.presentationLifetime?.aborted && landings.isPending(effect)) {
      presentDamageDealt(effect, { ...context, landings });
    }
    return;
  }
  if (isBoardFlightEvent(event)) {
    const pre = useGameStore.getState().gameState;
    const post = useAnimationStore.getState().animationNewState;
    const boardFlight = cardFlightSpecFor(event, {
      pre, post,
      pace: context.pace * (effect.boardFlightPacing ?? 1),
      snapshotSeq: context.snapshotSeq,
      owningStepMs: context.owningStepMs,
      stepEvents: stepEventsOf(context.stepEffects),
    });
    if (boardFlight) {
      presentBoardFlight(effect, { ...context, landings, boardFlight });
    }
    return;
  }
  const offeredAtMs = performance.now();
  const draw = drawPresentation(effect, context);
  const stepEvents = stepEventsOf(context.stepEffects);
  const removal = event.type === "ZoneChanged" ? classifyQuietRemovals(stepEvents).get(event) : undefined;
  const removalPace = context.pace * (effect.quietRemovalPacing ?? 1);
  if (removal && (context.reduceMotion || skipsDrawMotion() || removalPace <= 0
    || usePreferencesStore.getState().animationSpeedMultiplier <= 0)) return;
  const quietRemoval = removal && { ...removal, pace: removalPace };
  const onQuietRemovalLanded = removal?.look === "graveyard" ? landings.registerRemoval(effect) : undefined;
  if (isCardDrawMove(event) && !draw) return;
  const classic = () => {
    if (context.presentationLifetime?.aborted) return;
    if (draw && (skipsDrawMotion() || usePreferencesStore.getState().animationSpeedMultiplier <= 0)) return;
    if (event.type === "DamageDealt" && !landings.isPending(effect)) return;
    presentClassicEffect(effect, {
      ...context, draw, landings, quietRemoval, onQuietRemovalLanded,
      elapsedMs: performance.now() - offeredAtMs,
    });
  };
  const onImpact = event.type === "DamageDealt"
    ? landings.registerHit(effect, () => context.classic.landDamageHit(
        context.classic.damageTargetPosition(event.data.target),
        event.data.amount,
        "Player" in event.data.target,
        showsDamageNumber(context.stepEffects, event.data.target),
      ))
    : undefined;
  // A pair is one exchange, regardless of which presenter takes its outgoing
  // hit. Never launch a second flight or guess when the first one will land.
  const paired = landings.pairedHit(effect);
  if (paired && onImpact) {
    landings.whenHit(paired, onImpact);
    return;
  }
  const spec = context.cardVfx.available
    ? cardVfxSpecFor(event, {
        pre: useGameStore.getState().gameState,
        post: useAnimationStore.getState().animationNewState,
        pace: context.pace,
        owningStepMs: context.owningStepMs,
        snapshotSeq: context.snapshotSeq,
        stepEvents,
        draw,
        quietRemovalPacing: effect.quietRemovalPacing,
        removalSignal: context.presentationLifetime,
        onQuietRemovalLanded,
      })
    : null;
  // Every damage presenter reports through the same once-only landing.
  if (spec) context.cardVfx.present(spec, classic, onImpact);
  else classic();
}
