// Life gained: warm motes rising from the HUD. Life lost other than to
// damage: dark wisps drawn down out of it.

import type { CardPose } from "./cardAnchors.ts";
import type { CardVfxTier } from "./cardFlight.ts";
import type { EffectHost, SceneEffect } from "./cardVfxScene.ts";
import {
  clamp01,
  count,
  type EffectFrame,
  type EffectParts,
  PARTICLE_SHARE,
  type Particle,
  particleLayer,
  place,
  rand,
  sprite,
  TimedEffect,
  type Vec3,
} from "./vfxParticles.ts";

/** How long a life change plays, before pace. */
export const LIFE_CHANGE_S = 1.4;

/** Life lost other than to damage: the dark red of drawn blood. */
const DRAWN: Vec3 = [0.24, 0.03, 0.05];

/** World coordinates of a pose's centre (world y runs up the screen). */
const centre = (pose: CardPose): [number, number] => [pose.x, -pose.y];

export interface LifeChangeParams {
  /** The player's HUD. */
  at: CardPose;
  /** Life gained (positive) or lost (negative). */
  amount: number;
  tier: CardVfxTier;
  pace: number;
}

export function createLifeChange(host: EffectHost, { at, amount, tier, pace }: LifeChangeParams): SceneEffect {
  const [x, y] = centre(at);
  const share = PARTICLE_SHARE[tier];
  const size = Math.min(Math.abs(amount), 10);
  const timing = { endS: LIFE_CHANGE_S, pace, impact: null, startMs: null };
  const look = ({ group, unit, clock }: EffectParts): EffectFrame => {
    const motes: Particle[] = [];
    if (amount > 0) {
      for (let i = 0; i < count(18 + 3 * size, share); i++) {
        motes.push({ pos: [x + rand(-0.45, 0.45) * at.w, y + rand(-0.4, 0.3) * at.h, 6], vel: [rand(-18, 18), rand(45, 115), 0], spawn: rand(0, 0.35), life: rand(0.7, 1.05), drag: 0.8, s0: rand(3, 5), s1: rand(6, 10), heat: rand(0.75, 1) });
      }
      group.add(particleLayer(motes, "FLAME", clock, { accZ: 0, gain: 0.7, cool: 0.9, palette: "life", order: 5 }));
      const halo = sprite(unit, "GLOW", [1, 0.84, 0.55], 4);
      group.add(halo);
      return (t) => place(halo, x, y, 0, Math.max(at.w, at.h) * 1.6, 0.32 * clamp01(t / 0.1) * Math.exp(-Math.max(t - 0.1, 0) / 0.45));
    }
    for (let i = 0; i < count(14 + 2 * size, share); i++) {
      motes.push({ pos: [x + rand(-0.4, 0.4) * at.w, y + rand(-0.2, 0.3) * at.h, 6], vel: [rand(-12, 12), -rand(35, 80), 0], spawn: rand(0, 0.3), life: rand(0.8, 1.1), drag: 1.2, s0: rand(6, 10), s1: rand(24, 38) });
    }
    group.add(particleLayer(motes, "SMOKE", clock, { accZ: 0, gain: 0.55, tint: DRAWN, order: 3 }));
    return () => {};
  };
  return new TimedEffect(host, "life-change", timing, look);
}
