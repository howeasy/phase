import {
  applyCombatKnockback,
  applyCombatSlam,
  travellingCard,
  scheduleCombatContact,
  applyCardKnockback,
  applyCardSlam,
} from "../../components/animation/CardSlamAnimation.tsx";
import { CARD_SLAM_FLIGHT_MS, impactDelayMsForAnimationEvent, type StepEffect } from "../types.ts";
import type { Choreography } from "../presenters/types.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";
import { FIXED_SLAM } from "../combatStrike.ts";

/** Combat owns motion and contact in both renderers. Non-combat stays on the
 * existing presentation below, including its damage-cause effects. */
const presentCombatDamage: Choreography = (effect, context) => {
  if (effect.event.type !== "DamageDealt") return;
  const { source_id, target, amount } = effect.event.data;
  const { classic, presentationLifetime: signal } = context;
  const pace = context.pace * (effect.pacing ?? 1);
  const band = effect.strikeBand ?? FIXED_SLAM;
  const pos = classic.damageTargetPosition(target, true);
  const index = context.stepEffects.indexOf(effect);
  const paired = context.stepEffects.slice(0, index).some(other =>
    other.event.type === "DamageDealt"
    && "Object" in other.event.data.target && "Object" in target
    && other.event.data.source_id === target.Object
    && other.event.data.target.Object === source_id);
  const candidate = paired ? null : classic.cardElement(source_id);
  const sourceRect = candidate?.getBoundingClientRect();
  const source = sourceRect && sourceRect.width > 0 && sourceRect.height > 0 ? candidate : null;
  const sourceAt = sourceRect && source ? classic.center(sourceRect) : classic.objectPosition(source_id);
  const hit = () => {
    if (signal?.aborted) return;
    const at = classic.damageTargetPosition(target, true);
    const still = context.reduceMotion === true || !(pace > 0);
    if (!still && !paired) {
      const struck = "Object" in target
        ? classic.cardElement(target.Object)
        : document.querySelector<HTMLElement>(`[data-player-hud="${target.Player}"]`);
      // A returning attacker already owns its flight; keep its number/sound.
      if (struck && !("Object" in target && travellingCard(target.Object))) {
        applyCombatKnockback(struck, at.x - (sourceAt?.x ?? at.x), at.y - (sourceAt?.y ?? at.y), band, pace, signal);
      }
    }
    classic.landDamageHit(at, amount, target, still, pace, true);
  };
  if (!source || context.reduceMotion || !(pace > 0)) {
    scheduleCombatContact(hit, band.flightMs * pace, signal);
    return;
  }
  const impactDelayMs = band.flightMs * pace;
  let blow = () => {
    if ("Player" in target) classic.particles.playerDamage(pos.x, pos.y, amount, pace);
    else classic.particles.slamImpact(pos.x, pos.y, amount, pace);
  };
  applyCombatSlam(source, source_id, pos.x, pos.y, pace, band, () => { blow(); hit(); }, signal);
  // Start the blow after the complete member copy is prepared, rather than
  // spending part of its flight clock on DOM/style capture.
  const startMs = performance.now();
  if (context.vfxQuality !== "minimal") {
    blow = context.cardVfx.presentBlow(
      { kind: "blow", sourceId: source_id, target, amount, pace, startMs, impactDelayMs },
      blow,
    );
  } else blow = () => {};
};

/** Hits whose card slam actually started, so a pair's return can follow it. */
const slammedHits = new WeakSet<StepEffect>();

export const presentDamageDealt: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "DamageDealt") return;
  if (event.data.is_combat) { presentCombatDamage(effect, context); return; }
  const { classic, cardVfx, owningStepMs, stepEffects, vfxQuality } = context;
  const pace = context.pace * (effect.pacing ?? 1);

  const { source_id, target, amount } = event.data;
  const pos = classic.damageTargetPosition(target);
  const hit = () => classic.landDamageHit(pos, amount, target, context.reduceMotion === true, pace);
  if (context.reduceMotion) {
    // No slam or knockback. The number and sound still land on the same
    // frame as the HUD's engine-reported life total.
    classic.scheduleStepTimeout(hit, impactDelayMsForAnimationEvent(event, null, effect.strikeBand) * pace);
    return;
  }

  // Creature-on-creature: slam the actual card element (Arena-style)
  if ("Object" in target && vfxQuality !== "minimal") {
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
            hit();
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
      // A combat pair is one exchange: its return lands when the slam does. With
      // no slam to wait for, both numbers show at once.
      if (pairedWith && effect.strikeBand && slammedHits.has(pairedWith)) {
        classic.scheduleStepTimeout(hit, effect.strikeBand.flightMs * pace);
      } else {
        hit();
      }
    }
    return;
  }

  // Creature-to-player: card slam at the player HUD
  {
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
            hit();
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
      hit();
    }
  }
};
