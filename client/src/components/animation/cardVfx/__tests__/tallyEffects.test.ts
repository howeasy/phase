import { type InstancedBufferGeometry, Mesh, type Object3D, Scene, type ShaderMaterial, Texture } from "three";
import { describe, expect, it } from "vitest";

import type { EffectHost } from "../cardVfxScene.ts";
import {
  createLifeChange,
  LIFE_CHANGE_S,
} from "../tallyEffects.ts";

function host(): EffectHost {
  return {
    scene: new Scene(),
    backTexture: null,
    placeholderTexture: new Texture(),
    canvasOrigin: () => new DOMRectReadOnly(0, 0, 800, 600),
  };
}

const HUD = { x: 400, y: 40, w: 220, h: 48, angleDeg: 0 };

function meshes(scene: Scene): Mesh[] {
  const found: Mesh[] = [];
  scene.traverse((object: Object3D) => {
    if (object instanceof Mesh) found.push(object);
  });
  return found;
}

const programs = (scene: Scene) =>
  meshes(scene)
    .map((mesh) => Object.keys((mesh.material as ShaderMaterial).defines ?? {}).join() || "GLOW")
    .sort();

const particleCount = (scene: Scene) =>
  meshes(scene).reduce((sum, mesh) => {
    const geometry = mesh.geometry as InstancedBufferGeometry;
    return sum + (geometry.isInstancedBufferGeometry ? geometry.instanceCount : 0);
  }, 0);

describe("life change", () => {
  it("V13-1: life gained rises as warm motes in a soft light; life lost sinks as dark wisps with none", () => {
    const gain = host();
    createLifeChange(gain, { at: HUD, amount: 3, tier: "full", pace: 1 });
    expect(programs(gain.scene)).toEqual(["FLAME", "GLOW"]);

    const loss = host();
    createLifeChange(loss, { at: HUD, amount: -3, tier: "full", pace: 1 });
    expect(programs(loss.scene)).toEqual(["SMOKE"]);
    const velocity = (meshes(loss.scene)[0].geometry as InstancedBufferGeometry).getAttribute("aVel");
    for (let i = 0; i < velocity.count; i += 1) expect(velocity.getY(i)).toBeLessThan(0);
  });

  it("V13-1: a bigger change throws more motes, a reduced tier fewer, and it ends after its span scaled by pace", () => {
    const [small, big, reduced] = [host(), host(), host()];
    createLifeChange(small, { at: HUD, amount: 1, tier: "full", pace: 1 });
    createLifeChange(big, { at: HUD, amount: 8, tier: "full", pace: 1 });
    createLifeChange(reduced, { at: HUD, amount: 8, tier: "reduced", pace: 1 });
    expect(particleCount(big.scene)).toBeGreaterThan(particleCount(small.scene));
    expect(particleCount(reduced.scene)).toBeLessThan(particleCount(big.scene) * 0.6);

    const effect = createLifeChange(host(), { at: HUD, amount: 2, tier: "full", pace: 2 });
    expect(effect.update(1000)).toBe(true);
    expect(effect.update(1000 + LIFE_CHANGE_S * 2000 - 10)).toBe(true);
    expect(effect.update(1000 + LIFE_CHANGE_S * 2000)).toBe(false);
  });
});
