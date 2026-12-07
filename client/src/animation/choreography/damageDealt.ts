import { audioManager } from "../../audio/AudioManager.ts";
import {
  applyCombatKnockback,
  applyCombatSlam,
  travellingCard,
  applyCardKnockback,
  applyCardSlam,
} from "../../components/animation/CardSlamAnimation.tsx";
import { damageCauseState } from "../../components/animation/cardVfx/cardVfxSpecs.ts";
import {
  CARD_SLAM_FLIGHT_MS,
  impactDelayMsForAnimationEvent,
  lifeChangeImpactDelayMs,
  type StepEffect,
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
  const { classic, presentationLifetime: signal, pace, stepEffects } = context;
  const band = effect.strikeBand ?? FIXED_SLAM;
  const pos = classic.damageTargetPosition(target, true);
  const index = stepEffects.indexOf(effect);
  const paired = stepEffects.slice(0, index).some(other =>
    other.event.type === "DamageDealt"
    && "Object" in other.event.data.target && "Object" in target
    && other.event.data.source_id === target.Object
    && other.event.data.target.Object === source_id);
  const still = context.reduceMotion === true || !(pace > 0);
  // Minimal quality retains the immediate numeric-only combat presentation.
  if (context.vfxQuality === "minimal" && !still) {
    audioManager.playSfx("DamageDealt");
    if (showsDamageNumber(stepEffects, target)) classic.spawnFloat(pos, -amount, "#ef4444");
    return;
  }
  const candidate = paired || still || context.vfxQuality === "minimal" ? null : classic.cardElement(source_id);
  const rect = candidate?.getBoundingClientRect();
  const source = rect && rect.width > 0 && rect.height > 0 && candidate?.isConnected ? candidate : null;
  const sourceAt = rect && source ? classic.center(rect) : classic.objectPosition(source_id);
  const targetNode = "Object" in target
    ? classic.cardElement(target.Object)
    : document.querySelector<HTMLElement>(`[data-player-hud="${target.Player}"]`);
  const objectRecoil = "Object" in target && context.cardVfx.available;
  let knockBack = () => {
    if (signal?.aborted || !targetNode?.isConnected || still || paired
        || context.vfxQuality === "minimal" || ("Object" in target && travellingCard(target.Object))) return;
    // Object recoil belongs to the New presenter; Classic keeps its impact burst.
    if ("Object" in target && !objectRecoil) return;
    const at = classic.damageTargetPosition(target, true);
    applyCombatKnockback(targetNode, at.x - (sourceAt?.x ?? at.x), at.y - (sourceAt?.y ?? at.y), band, pace, signal);
  };
  const hit = () => {
    if (signal?.aborted || (targetNode && !targetNode.isConnected)) return;
    knockBack();
    const at = classic.damageTargetPosition(target, true);
    classic.landDamageHit(at, amount, "Player" in target, showsDamageNumber(stepEffects, target));
  };
  if (!source) {
    const delay = Math.max(0, band.flightMs * pace);
    if (delay > 0) classic.scheduleStepTimeout(hit, delay);
    else hit();
    return;
  }
  let blow = () => {
    if ("Player" in target) classic.particles.playerDamage(pos.x, pos.y, amount);
    else classic.particles.slamImpact(pos.x, pos.y, amount);
  };
  const slam = { amount, pace, startMs: performance.now(), impactDelayMs: band.flightMs * pace };
  applyCombatSlam(source, source_id, pos.x, pos.y, pace, band, () => { blow(); hit(); }, signal);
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

/** Hits whose card slam actually started, so a pair's return can follow it. */
const slammedHits = new WeakSet<StepEffect>();

export const presentDamageDealt: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "DamageDealt") return;
  if (event.data.is_combat) { presentCombatDamage(effect, context); return; }
  const { classic, cardVfx, owningStepMs, pace, reduceMotion, stepEffects, vfxQuality } = context;

  const { source_id, target, amount } = event.data;
  const pos = classic.damageTargetPosition(target);
  // Reduced motion keeps the hit's non-motion feedback — its sound, number and
  // (for a player) vignette — and drops the swing, knockback, impact particles
  // and screen shake, as the forge does.
  const still = reduceMotion === true;
  // A hit on a player whose life readout pops the amount draws no second number.
  const showNumber = () => showsDamageNumber(stepEffects, target);

  /**
   * The reduced-motion hit. There is no travel to show, but the hit keeps its
   * landing clock: the life total and its flash wait
   * `lifeChangeImpactDelayMs` for this same step, so the number, sound and
   * vignette land on that frame instead of jumping ahead of them.
   */
  const landStillHit = () => {
    const delayMs =
      ("Player" in target
        ? lifeChangeImpactDelayMs(effect, stepEffects, target.Player, damageCauseState())
        : impactDelayMsForAnimationEvent(event, damageCauseState(), effect.strikeBand)) * pace;
    const isPlayerTarget = "Player" in target;
    if (delayMs > 0) {
      classic.scheduleStepTimeout(
        () => classic.landDamageHit(pos, amount, isPlayerTarget, showNumber()),
        delayMs,
      );
    } else {
      classic.landDamageHit(pos, amount, isPlayerTarget, showNumber());
    }
  };

  // Creature-on-creature: slam the actual card element (Arena-style)
  if ("Object" in target && vfxQuality !== "minimal") {
    if (still) {
      landStillHit();
      return;
    }
    // For bidirectional pairs (combat or fight), only slam the first direction.
    // The second direction still gets its floating damage number below.
    const effectIndex = stepEffects.indexOf(effect);
    const pairedWith = stepEffects.slice(0, effectIndex).find((e) => {
      if (e.event.type !== "DamageDealt") return false;
      const other = e.event.data.target;
      if (!("Object" in other)) return false;
      return e.event.data.source_id === target.Object && other.Object === source_id;
    });

    const isPairedReturn = pairedWith !== undefined;

    // Resolve via the group representative when this attacker is a
    // non-rendered member of a collapsed swarm (findCardElement).
    const sourceEl = isPairedReturn ? null : classic.cardElement(source_id);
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
    // One start for the slam and its blow, so both land on one frame.
    const slamStartMs = performance.now();
    const slammed = sourceEl
      ? applyCardSlam(
          sourceEl,
          pos.x,
          pos.y,
          pace,
          () => {
            // Impact effects: SFX, shockwave, floating number, screen shake
            landBlow();
            knockBack();
            classic.landDamageHit(pos, amount, false);
          },
          slamStartMs,
          effect.strikeBand,
        )
      : false;
    if (slammed) {
      slammedHits.add(effect);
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
      // Paired return, missing source element, or representative already
      // mid-slam: show the floating damage number (+ SFX) without a slam.
      const showHit = () => {
        audioManager.playSfx("DamageDealt");
        classic.spawnFloat(pos, -amount, "#ef4444");
      };
      // A combat pair is one exchange: its return lands when the slam does. With
      // no slam to wait for, both numbers show at once.
      if (pairedWith && effect.strikeBand && slammedHits.has(pairedWith)) {
        classic.scheduleStepTimeout(showHit, effect.strikeBand.flightMs * pace);
      } else {
        showHit();
      }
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
    const slamStartMs = performance.now();
    const slammed = sourceEl
      ? applyCardSlam(
          sourceEl,
          pos.x,
          pos.y,
          pace,
          () => {
            landBlow();
            classic.landDamageHit(pos, amount, "Player" in target, showNumber());
          },
          slamStartMs,
          effect.strikeBand,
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
      audioManager.playSfx("DamageDealt");
      if (showNumber()) classic.spawnFloat(pos, -amount, "#ef4444");
    }
  }
};
