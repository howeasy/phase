import { damageCauseState } from "../../components/animation/cardVfx/cardVfxSpecs.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import {
  isPlayerDamageAnimationEvent,
  lifeChangeImpactDelayMs,
} from "../types.ts";
import type { Choreography } from "../presenters/types.ts";

export const presentLifeChanged: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "LifeChanged") return;
  const { classic, cardVfx, pace, stepEffects, vfxQuality } = context;
  const { player_id, amount, new_total } = event.data;

  // Tick every life readout the moment this hit lands, rather than
  // leaving them on the pre-action snapshot until the whole step queue
  // has drained. The engine supplies the resulting total, so nothing is
  // derived here; an event from a peer that predates the field has none,
  // and those readouts keep their snapshot value as before.
  if (new_total !== undefined) {
    const impactEpoch = useGameStore.getState().engineCommitEpoch;
    // CR 810.9a: the engine reports one shared-side total for a pooled seat.
    // Every member's plate reads that same number, so tick them all together;
    // `members` is engine-published, never derived here.
    const members = useGameStore.getState().gameState?.derived?.shared_life
      ?.find((side) => side.members.includes(player_id))?.members;
    const seats = members && members.length > 0 ? members : [player_id];
    classic.scheduleStepTimeout(
      () => {
        if (useGameStore.getState().engineCommitEpoch !== impactEpoch) return;
        useAnimationStore.getState().recordDisplayedLife(seats, new_total, impactEpoch);
      },
      lifeChangeImpactDelayMs(stepEffects, player_id, damageCauseState()) * pace,
    );
  }

  // Skip floating number when DamageDealt already covers this player
  // in the same step (avoids duplicate floating numbers)
  const hasDamageDealt = stepEffects.some(
    (e) => isPlayerDamageAnimationEvent(e.event, player_id),
  );
  const showLifeChange = () => {
    const { x, y } = classic.playerHudPosition(player_id);
    if (!hasDamageDealt) {
      classic.spawnFloat({ x, y }, amount, amount > 0 ? "#22c55e" : "#ef4444", pace * (effect.pacing ?? 1));
    }

    const heal = () => {
      if (amount > 0 && vfxQuality !== "minimal") classic.particles.healEffect(x, y, amount);
    };
    // Under the New style the layer shows the change, unless damage
    // this step already shows the loss it causes (CR 120.3a: damage
    // to a player makes them lose that much life). A gain is never
    // damage's, so it always shows.
    const lossShownByDamage = amount < 0 && hasDamageDealt;
    if (cardVfx.available && !lossShownByDamage) {
      cardVfx.present({ kind: "life", playerId: player_id, amount, pace: pace * (effect.pacing ?? 1) }, heal);
    } else {
      heal();
    }
  };

  showLifeChange();
};
