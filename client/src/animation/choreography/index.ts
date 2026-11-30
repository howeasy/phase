// ─── Choreography registry ───
// One module per event kind, dispatched by event type. The host never switches
// on an event itself; it calls `presentEffect`, which offers the event to the
// card VFX layer first and otherwise runs the event's Classic choreography.

import { cardVfxSpecFor } from "../../components/animation/cardVfx/cardVfxSpecs.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { rememberCardLanding } from "../cardLanding.ts";
import { eventCategory } from "../types.ts";
import type { AnimationEvent, StepEffect } from "../types.ts";
import type { Choreography, ChoreographyContext } from "../presenters/types.ts";
import { presentAttached } from "./attached.ts";
import { presentActivatedAbility } from "./activatedAbility.ts";
import { presentCardsRevealed } from "./cardsRevealed.ts";
import { presentControllerChanged } from "./controllerChanged.ts";
import { presentDamageDealt } from "./damageDealt.ts";
import { presentLibraryShuffle } from "./libraryShuffle.ts";
import { presentPlayerLost } from "./playerLost.ts";
import { presentTransformed } from "./transformed.ts";
import { presentDestruction } from "./destruction.ts";
import { presentGroupedDamageFlurry } from "./groupedDamageFlurry.ts";
import { presentLifeChanged } from "./lifeChanged.ts";
import { presentMelded } from "./melded.ts";
import { presentPowerToughnessChanged } from "./powerToughnessChanged.ts";
import { presentSpellCast } from "./spellCast.ts";
import { presentSpellCountered } from "./spellCountered.ts";
import { presentStackResolved } from "./stackResolved.ts";
import { presentTokenCreated } from "./tokenCreated.ts";
import { presentTurnStarted } from "./turnStarted.ts";
import { presentZoneChanged } from "./zoneChanged.ts";

const CHOREOGRAPHIES: Partial<Record<AnimationEvent["type"], Choreography>> = {
  GroupedDamageFlurry: presentGroupedDamageFlurry,
  DamageDealt: presentDamageDealt,
  LifeChanged: presentLifeChanged,
  CreatureDestroyed: presentDestruction,
  PermanentSacrificed: presentDestruction,
  SpellCast: presentSpellCast,
  SpellCountered: presentSpellCountered,
  StackResolved: presentStackResolved,
  TurnStarted: presentTurnStarted,
  ZoneChanged: presentZoneChanged,
  Melded: presentMelded,
  TokenCreated: presentTokenCreated,
  CardsRevealed: presentCardsRevealed,
  PowerToughnessChanged: presentPowerToughnessChanged,
  Transformed: presentTransformed,
  TurnedFaceUp: presentTransformed,
  TurnedFaceDown: presentTransformed,
  Attached: presentAttached,
  AbilityActivated: presentActivatedAbility,
  ControllerChanged: presentControllerChanged,
  PlayerLost: presentPlayerLost,
  PlayerPerformedAction: presentLibraryShuffle,
};

function presentClassicEffect(effect: StepEffect, context: ChoreographyContext): void {
  CHOREOGRAPHIES[effect.event.type]?.(effect, context);
}

/** Present one step effect: the card VFX layer's spec, or its Classic
 *  choreography. The layer runs the Classic effect itself when it declines, so
 *  each effect is shown exactly once. */
export function presentEffect(effect: StepEffect, context: ChoreographyContext): void {
  const { event } = effect;
  // The effect's own paced clock: the presentation's pace times the category
  // multiplier normalization baked into its duration. A zero effects-pacing
  // leaves nothing on screen, so a draw does not fly; combat keeps its slam
  // because a strike's step still covers the blow (see combatStrike). The
  // presentation pace itself (speed 0) is the Director's to skip; a direct
  // enqueue still presents, at pace 0.
  const effectPacing = effect.pacing ?? 1;
  if (!(effectPacing > 0) && eventCategory(event.type) === "effects") return;
  // Register before either presenter consumes the flight. The permanent's
  // committed surface owns the final set-down, in both animation styles.
  if (event.type === "ZoneChanged" && event.data.to === "Battlefield" && event.data.from !== null) {
    rememberCardLanding(
      event.data.object_id,
      event.data.record?.entered_incarnation,
      useGameStore.getState().gameSessionGeneration,
      context.snapshotSeq,
    );
  }
  // The Classic fallback can run later (the card VFX layer gives up on a face),
  // so its context carries how long ago the effect was offered and what is left
  // of the step at that moment, not the step's original duration. Step durations
  // are whole milliseconds, so a same-beat presentation rounds up to the whole
  // one it was given and Classic keeps its own exact timing.
  const offeredAtMs = performance.now();
  const classic = () => {
    const elapsedMs = performance.now() - offeredAtMs;
    return presentClassicEffect(effect, {
      ...context,
      elapsedMs,
      remainingStepMs: Math.max(0, Math.ceil(context.owningStepMs - elapsedMs)),
    });
  };
  const spec = context.cardVfx.available
    ? cardVfxSpecFor(event, {
        pre: useGameStore.getState().gameState,
        post: useAnimationStore.getState().animationNewState,
        pace: context.pace,
        effectPacing,
        owningStepMs: context.owningStepMs,
        snapshotSeq: context.snapshotSeq,
        stepEvents: context.stepEffects.map((stepEffect) => stepEffect.event),
      })
    : null;
  const onImpact =
    event.type === "DamageDealt"
      ? () => context.classic.landDamageHit(
          context.classic.damageTargetPosition(event.data.target),
          event.data.amount,
          "Player" in event.data.target,
        )
      : undefined;
  if (spec) context.cardVfx.present(spec, classic, onImpact);
  else classic();
}
