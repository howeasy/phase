import { audioManager } from "../../audio/AudioManager.ts";
import {
  applyCombatKnockback,
  applyCombatSlam,
  travellingCard,
  applyCardKnockback,
  applyCardSlam,
} from "../../components/animation/CardSlamAnimation.tsx";
import {
  CARD_SLAM_FLIGHT_MS,
} from "../types.ts";
import type { Choreography } from "../presenters/types.ts";
import { showsDamageNumber } from "../lifePop.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";
import { FIXED_SLAM } from "../combatStrike.ts";

/** Combat copies use the measured, already advanced card in either renderer.
 * Non-combat damage keeps its existing cause-specific presentation below. */
const presentCombatDamage: Choreography = (effect, context) => {
  if (effect.event.type !== "DamageDealt") return;
  const { source_id, target, amount } = effect.event.data;
  const { classic, landings, presentationLifetime: signal, pace, stepEffects } = context;
  const band = effect.strikeBand ?? FIXED_SLAM;
  const pos = classic.damageTargetPosition(target, true);
  // The returning half of an exchange follows its lead's landing and does not swing (the lead's blow is the exchange).
  const lead = landings.pairLead(effect, () => false);
  const paired = lead !== undefined;
  const still = context.reduceMotion === true || !(pace > 0);
  const cue = () => {
    audioManager.playSfx("DamageDealt");
    if (showsDamageNumber(stepEffects, target)) classic.spawnFloat(classic.damageTargetPosition(target, true), -amount, "#ef4444");
  };
  const targetNode = "Object" in target
    ? classic.cardElement(target.Object)
    : document.querySelector<HTMLElement>(`[data-player-hud="${target.Player}"]`);
  const objectRecoil = "Object" in target && context.cardVfx.available;
  const candidate = paired || still || context.vfxQuality === "minimal" ? null : classic.cardElement(source_id);
  const rect = candidate?.getBoundingClientRect();
  const source = rect && rect.width > 0 && rect.height > 0 && candidate?.isConnected ? candidate : null;
  const sourceAt = rect && source ? classic.center(rect) : classic.objectPosition(source_id);
  let knockBack = () => {
    if (signal?.aborted || !targetNode?.isConnected || still || paired
        || context.vfxQuality === "minimal" || ("Object" in target && travellingCard(target.Object))) return;
    // Object recoil belongs to the New presenter; Classic keeps its impact burst.
    if ("Object" in target && !objectRecoil) return;
    const at = classic.damageTargetPosition(target, true);
    applyCombatKnockback(targetNode, at.x - (sourceAt?.x ?? at.x), at.y - (sourceAt?.y ?? at.y), band, pace, signal);
  };
  // Every presentation reports through the step's once-only landing, so changes waiting on this hit are released.
  const land = landings.registerHit(effect, () => {
    if (signal?.aborted || (targetNode && !targetNode.isConnected)) return;
    if (paired) { cue(); return; }
    knockBack();
    const at = classic.damageTargetPosition(target, true);
    classic.landDamageHit(at, amount, "Player" in target, showsDamageNumber(stepEffects, target), landings.exchangeAmount(effect));
  });
  if (lead) { landings.whenHit(lead, land); return; }
  // Minimal quality retains the immediate numeric-only combat presentation.
  if (context.vfxQuality === "minimal" && !still) {
    landings.registerHit(effect, () => {
      audioManager.playSfx("DamageDealt");
      if (showsDamageNumber(stepEffects, target)) classic.spawnFloat(pos, -amount, "#ef4444");
    })();
    return;
  }
  if (!source) {
    // A card that is on the page but has no measurable box has nothing to copy; it swings in place, on the frame clock,
    // and lands even if it leaves the page or the swing is called off before contact.
    if (candidate?.isConnected && !signal?.aborted) {
      const blowAt = () => {
        if ("Player" in target) classic.particles.playerDamage(pos.x, pos.y, amount);
        else classic.particles.slamImpact(pos.x, pos.y, amount);
        land();
      };
      if (applyCardSlam(candidate, pos.x, pos.y, pace, blowAt, performance.now(), band, land)) return;
    }
    // No card to swing: the hit lands at once. Only reduced motion keeps the contact beat, as a still cue.
    if (!still) { land(); return; }
    const delay = Math.max(0, band.flightMs * pace);
    if (delay > 0) classic.scheduleStepTimeout(land, delay);
    else land();
    return;
  }
  let blow = () => {
    if ("Player" in target) classic.particles.playerDamage(pos.x, pos.y, amount);
    else classic.particles.slamImpact(pos.x, pos.y, amount);
  };
  const slam = { amount, pace, startMs: performance.now(), impactDelayMs: band.flightMs * pace };
  const swing = applyCombatSlam(source, source_id, pos.x, pos.y, pace, band, () => { blow(); land(); }, signal);
  if (!swing) {
    // The card could not be lifted after all: the hit lands on the same clock without a swing.
    classic.scheduleStepTimeout(land, Math.max(0, band.flightMs * pace));
    return;
  }
  blow = context.cardVfx.presentBlow(
    { kind: "blow", sourceId: source_id, target, ...slam },
    blow,
  );
  if ("Object" in target && targetNode && context.cardVfx.available) {
    knockBack = context.cardVfx.presentBlow(
      {
        kind: "knockback",
        objectId: target.Object,
        face: visiblePreEventSnapshot(target.Object),
        sourceId: source_id,
        owningStepMs: context.owningStepMs,
        ...slam,
      },
      knockBack,
    );
  }
};

export const presentDamageDealt: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "DamageDealt") return;
  const { classic, cardVfx, landings, owningStepMs, pace, reduceMotion, stepEffects, vfxQuality } = context;
  if (event.data.is_combat) { presentCombatDamage(effect, context); return; }

  const { source_id, target, amount } = event.data;
  const pos = classic.damageTargetPosition(target);
  // Reduced motion keeps the hit's non-motion feedback — its sound, number and
  // (for a player) vignette — and drops the swing, knockback, impact particles
  // and screen shake, as the forge does.
  const still = reduceMotion === true;
  // A hit on a player whose life readout pops the amount draws no second number.
  const showNumber = () => showsDamageNumber(stepEffects, target);

  // A still cue owns its actual timer; dependent totals do not predict it.
  const landStillHit = () => {
    const land = landings.registerHit(effect, () =>
      classic.landDamageHit(pos, amount, "Player" in target, showNumber(), landings.exchangeAmount(effect)));
    const keepsContactBeat = "Player" in target || stepEffects.some((e) => e.event.type === "LifeChanged");
    const delayMs = (effect.strikeBand?.flightMs ?? (keepsContactBeat ? CARD_SLAM_FLIGHT_MS : 0)) * pace;
    if (delayMs > 0) classic.scheduleStepTimeout(land, delayMs);
    else land();
  };

  // Creature-on-creature: slam the actual card element (Arena-style)
  if ("Object" in target && vfxQuality !== "minimal") {
    if (still) {
      landStillHit();
      return;
    }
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
    if (still) {
      landStillHit();
      return;
    }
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
          land,
        )
      : false;
    if (slammed) {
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
      landings.registerHit(effect, () => {
        audioManager.playSfx("DamageDealt");
        if (showNumber()) classic.spawnFloat(pos, -amount, "#ef4444");
      })();
    }
  }
};
