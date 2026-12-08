import { audioManager } from "../../audio/AudioManager.ts";
import {
  applyCardKnockback,
  applyCardSlam,
} from "../../components/animation/CardSlamAnimation.tsx";
import {
  CARD_SLAM_FLIGHT_MS,
} from "../types.ts";
import { FIXED_SLAM } from "../combatStrike.ts";
import type { Choreography } from "../presenters/types.ts";
import { showsDamageNumber } from "../lifePop.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";

export const presentDamageDealt: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "DamageDealt") return;
  const { classic, cardVfx, landings, owningStepMs, pace, reduceMotion, stepEffects, vfxQuality } = context;

  const { source_id, target, amount } = event.data;
  const pos = classic.damageTargetPosition(target);
  // Reduced motion keeps the hit's non-motion feedback — its sound, number and
  // (for a player) vignette — and drops the swing, knockback, impact particles
  // and screen shake, as the forge does.
  const still = reduceMotion === true;
  // A hit on a player whose life readout pops the amount draws no second number.
  const showNumber = () => showsDamageNumber(stepEffects, target);

  // A hit without travel still owns its contact timer. If the beat is too
  // short (e.g. very fast non-combat pacing), report contact immediately.
  const scheduleHit = (land: () => void) => {
    const keepsContactBeat = "Player" in target || stepEffects.some((e) => e.event.type === "LifeChanged");
    const delayMs = (effect.strikeBand?.flightMs ?? (keepsContactBeat ? CARD_SLAM_FLIGHT_MS : 0)) * pace;
    if (delayMs > 0 && delayMs < owningStepMs) classic.scheduleStepTimeout(land, delayMs);
    else land();
  };
  if (still) {
    scheduleHit(landings.registerHit(effect, () =>
      classic.landDamageHit(pos, amount, "Player" in target, showNumber(), landings.exchangeAmount(effect))));
    return;
  }

  // Creature-on-creature: slam the actual card element (Arena-style)
  if ("Object" in target && vfxQuality !== "minimal") {
    // Resolve via the group representative when this attacker is a
    // non-rendered member of a collapsed swarm (findCardElement).
    const sourceEl = classic.cardElement(source_id);
    const sourceAt = sourceEl && classic.center(sourceEl.getBoundingClientRect());
    // Under the New style the struck card rocks back from the blow.
    const struckEl = cardVfx.available ? classic.cardElement(target.Object) : null;
    let landBlow = () => classic.particles.slamImpact(pos.x, pos.y, amount);
    let knockBack = () => {
      if (struckEl && sourceAt) {
        applyCardKnockback(
          struckEl,
          pos.x - sourceAt.x,
          pos.y - sourceAt.y,
          amount,
          pace,
        );
      }
    };
    const land = landings.registerHit(effect, () => {
      landBlow();
      knockBack();
      classic.landDamageHit(pos, amount, false, true, landings.exchangeAmount(effect));
    });
    // One start for the slam and its blow, so both land on one frame.
    const slamStartMs = performance.now();
    const slammed = sourceEl
      ? applyCardSlam(
          sourceEl,
          pos.x,
          pos.y,
          pace,
          land,
          slamStartMs,
          effect.strikeBand,
          land,
        )
      : false;
    if (slammed) {
      const impactDelayMs = (effect.strikeBand?.flightMs ?? CARD_SLAM_FLIGHT_MS) * pace;
      const slam = { amount, pace, startMs: slamStartMs, impactDelayMs };
      landBlow = cardVfx.presentBlow(
        { kind: "blow", sourceId: source_id, target, ...slam },
        landBlow,
      );
      if (struckEl) {
        knockBack = cardVfx.presentBlow(
          {
            kind: "knockback",
            objectId: target.Object,
            face: visiblePreEventSnapshot(target.Object),
            sourceId: source_id,
            owningStepMs,
            ...slam,
          },
          knockBack,
        );
      }
    }

    if (!slammed) {
      // Missing source element, or a representative already mid-slam.
      landings.registerHit(effect, () => {
        audioManager.playSfx("DamageDealt");
        classic.spawnFloat(pos, -amount, "#ef4444");
      })();
    }
    return;
  }

  // Creature-to-player: card slam at the player HUD
  {
    // A fallback hit shares its contact clock only with a life cue for its target.
    const sharesLifeCue = "Player" in target && stepEffects.some(({ event: other }) =>
      other.type === "LifeChanged" && other.data.player_id === target.Player);
    const band = effect.strikeBand ?? FIXED_SLAM;
    const swingEndMs = (band.flightMs + band.returnMs) * pace;
    const settleMissedContact = sharesLifeCue && swingEndMs > 0 && swingEndMs < owningStepMs;
    // Resolve via the group representative for a collapsed swarm member.
    const sourceEl = vfxQuality !== "minimal" ? classic.cardElement(source_id) : null;
    let landBlow = () => classic.particles.playerDamage(pos.x, pos.y, amount);
    const land = landings.registerHit(effect, () => {
      landBlow();
      classic.landDamageHit(pos, amount, "Player" in target, showNumber());
    });
    const slamStartMs = performance.now();
    const slammed = sourceEl
      ? applyCardSlam(
          sourceEl,
          pos.x,
          pos.y,
          pace,
          land,
          slamStartMs,
          effect.strikeBand,
          settleMissedContact ? undefined : land,
        )
      : false;
    if (slammed) {
      // The same report handles real contact and a swing that ends without it.
      if (settleMissedContact) classic.scheduleStepTimeout(land, swingEndMs);
      landBlow = cardVfx.presentBlow(
        {
          kind: "blow",
          sourceId: source_id,
          target,
          amount,
          pace,
          startMs: slamStartMs,
          impactDelayMs: (effect.strikeBand?.flightMs ?? CARD_SLAM_FLIGHT_MS) * pace,
        },
        landBlow,
      );
    }

    if (!slammed) {
      const showHit = landings.registerHit(effect, () => {
        audioManager.playSfx("DamageDealt");
        if (showNumber()) classic.spawnFloat(pos, -amount, "#ef4444");
      });
      if (sharesLifeCue) scheduleHit(showHit);
      else showHit();
    }
  }
};
