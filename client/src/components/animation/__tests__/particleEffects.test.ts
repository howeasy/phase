import { describe, expect, it } from "vitest";

import type { ActiveEffect, ParticleSystem } from "../particleSystem";
import { emitExplosion } from "../particleEffects";

describe("particleEffects", () => {
  it("emits an explosion's particles and its timed flash", () => {
    let emittedParticles = 0;
    const effects: ActiveEffect[] = [];
    const system = {
      emit(partials: unknown[]) {
        emittedParticles += partials.length;
      },
      addEffect(effect: ActiveEffect) {
        effects.push(effect);
      },
    } as unknown as ParticleSystem;

    emitExplosion(system, 10, 20, { r: 255, g: 70, b: 50 });

    expect(emittedParticles).toBeGreaterThan(0);
    expect(effects).toHaveLength(1);
    expect(effects[0].duration).toBe(600);
  });
});
