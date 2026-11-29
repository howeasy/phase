import { describe, expect, it } from "vitest";

import {
  CARD_CARRY_LIFT,
  CARD_CARRY_TILT_LIMIT_DEG,
  CARD_CARRY_TRAIL_WEIGHT,
  CARRY_REST_POSE,
  CARRY_REST_STYLE,
  advanceCarry,
  beginCarry,
  cardCarryEnabled,
  carryFollowAlpha,
  carryIsAtRest,
  carryLook,
  carryPoseOf,
  carryRollFromVelocity,
  carryScale,
  carryShadow,
  carryStyle,
  carryTiltFromVelocity,
  carryTransform,
  createCarrySimulation,
  releaseCarry,
  resetCarrySimulation,
  sampleCarry,
  type CarrySimulation,
} from "../cardCarry.ts";

const FRAME = 1 / 60;

function settle(sim: CarrySimulation, frames = 240): void {
  for (let i = 0; i < frames; i += 1) advanceCarry(sim, FRAME);
}

describe("carry math (ported from the mock-up at 70 / 20 / 15)", () => {
  it("keeps the approved controls", () => {
    expect(CARD_CARRY_LIFT).toBe(0.7);
    expect(CARD_CARRY_TRAIL_WEIGHT).toBe(0.2);
    expect(CARD_CARRY_TILT_LIMIT_DEG).toBe(15);
  });

  it("grows the card by 30% of the lifted height", () => {
    expect(carryScale(0)).toBe(1);
    expect(carryScale(0.7)).toBeCloseTo(1.21, 6);
  });

  it("lifts a separate shadow by 24h and 40h with a 5 + 7h blur", () => {
    expect(carryShadow(0)).toEqual({ x: 0, y: 0, blur: 5, opacity: 0, scale: 1 });

    const shadow = carryShadow(0.7);
    expect(shadow.x).toBeCloseTo(16.8, 6);
    expect(shadow.y).toBeCloseTo(28, 6);
    expect(shadow.blur).toBeCloseTo(9.9, 6);
    expect(shadow.opacity).toBeCloseTo(0.56, 6);
    expect(shadow.scale).toBeCloseTo(1.21, 6);
  });

  it("casts no shadow at all until the lift passes 3%", () => {
    // The mock-up draws the shadow only when `h > .03` (`:429`); below that
    // the card is still on the table and must not smear.
    expect(carryShadow(0.01).opacity).toBe(0);
    expect(carryShadow(0.03).opacity).toBe(0);
    expect(carryShadow(0.031).opacity).toBeCloseTo(0.0248, 6);
  });

  it("clamps tilt at 15 degrees, saturating at 300 px/s", () => {
    const small = carryTiltFromVelocity(100, -200);
    expect(small.rotateX).toBeCloseTo(10, 6);
    expect(small.rotateY).toBeCloseTo(5, 6);

    const saturated = carryTiltFromVelocity(300, -300);
    expect(saturated.rotateX).toBeCloseTo(CARD_CARRY_TILT_LIMIT_DEG, 9);
    expect(saturated.rotateY).toBeCloseTo(CARD_CARRY_TILT_LIMIT_DEG, 9);

    const reversed = carryTiltFromVelocity(-400, 400);
    expect(reversed.rotateX).toBeCloseTo(-CARD_CARRY_TILT_LIMIT_DEG, 9);
    expect(reversed.rotateY).toBeCloseTo(-CARD_CARRY_TILT_LIMIT_DEG, 9);
  });

  it("hangs the swing from the grip side, off centre", () => {
    expect(carryRollFromVelocity(100, { x: 10, y: -10 })).toBeCloseTo(-2.6, 6);
    // Caught below its centre the grip sign flips, but a -10 px grab still adds
    // its +0.8° hang to the -1.8° swing: the mock-up's formula gives -1.0.
    expect(carryRollFromVelocity(-100, { x: -10, y: 10 })).toBeCloseTo(-1.0, 6);
  });

  it("is a one-pole follow with no spring and no overshoot", () => {
    expect(carryFollowAlpha(0.01, FRAME)).toBeCloseTo(0.811124, 5);

    const sim = createCarrySimulation();
    beginCarry(sim, { centerX: 0, centerY: 0 });
    sampleCarry(sim, { x: 0, y: 0 }, { x: 0, y: 0 });
    sampleCarry(sim, { x: 100, y: 0 }, { x: 100, y: 0 });
    advanceCarry(sim, FRAME);

    const pose = carryPoseOf(sim);
    expect(pose.trailX).toBeLessThan(0);
    expect(pose.trailX).toBeGreaterThan(-100);
  });

  it("derives the grip from the first sample's pointer, not the centre", () => {
    const sim = createCarrySimulation();
    beginCarry(sim, { centerX: 100, centerY: 50 });
    sampleCarry(sim, { x: 0, y: 0 }, { x: 130, y: 30 });
    expect(sim.grab).toEqual({ x: 30, y: -20 });
    // Caught above its centre, so the swing hangs the other way.
    expect(carryRollFromVelocity(100, sim.grab)).toBeCloseTo(-1.8 - 2.4, 6);
  });

  it("re-grabbing a returning card keeps the pose springs where they are", () => {
    const sim = createCarrySimulation({ restRotation: 6 });
    beginCarry(sim, { centerX: 0, centerY: 0 });
    sampleCarry(sim, { x: 0, y: 0 }, { x: 0, y: 0 });
    sampleCarry(sim, { x: 120, y: -40 }, { x: 120, y: -40 });
    settle(sim, 6);
    expect(carryPoseOf(sim).rotateY).toBeGreaterThan(0.5);

    releaseCarry(sim);
    settle(sim, 6);
    const held = {
      lift: sim.lift.value,
      liftVelocity: sim.lift.velocity,
      roll: sim.roll.value,
      rollVelocity: sim.roll.velocity,
      rotateY: sim.rotateY.value,
      rotateYVelocity: sim.rotateY.velocity,
    };
    expect(held.lift).toBeGreaterThan(0.2);

    // As the mock-up's `down()` does: the springs continue from where the
    // return had reached, and only the movement velocity filter starts over.
    beginCarry(sim, { centerX: 0, centerY: 0 });
    expect(sim.lift.value).toBe(held.lift);
    expect(sim.lift.velocity).toBe(held.liftVelocity);
    expect(sim.roll.value).toBe(held.roll);
    expect(sim.roll.velocity).toBe(held.rollVelocity);
    expect(sim.rotateY.value).toBe(held.rotateY);
    expect(sim.rotateY.velocity).toBe(held.rotateYVelocity);
    expect(sim.velocity).toEqual({ x: 0, y: 0 });
    expect(sim.target).toEqual({ x: 0, y: 0 });
    expect(sim.smooth).toEqual({ x: 0, y: 0 });
  });

  it("drops an abandoned pose when motion is disabled mid-return", () => {
    const sim = createCarrySimulation({ restRotation: 6 });
    beginCarry(sim, { centerX: 0, centerY: 0 });
    sampleCarry(sim, { x: 0, y: 0 }, { x: 0, y: 0 });
    sampleCarry(sim, { x: 120, y: -40 }, { x: 120, y: -40 });
    settle(sim, 6);
    releaseCarry(sim);
    settle(sim, 6);
    expect(Math.abs(carryPoseOf(sim).lift)).toBeGreaterThan(0.2);

    // Reduced motion / speed 0 stops the frame loop: the frozen springs must
    // not resurrect on the next enabled drag.
    resetCarrySimulation(sim, 6);
    expect(carryPoseOf(sim)).toEqual({
      trailX: 0,
      trailY: 0,
      lift: 0,
      rotateX: 0,
      rotateY: 0,
      roll: 0,
    });
    expect(sim.lift.velocity).toBe(0);
    expect(sim.roll.velocity).toBe(0);
    expect(sim.held).toBe(false);
    expect(carryIsAtRest(sim)).toBe(true);
    expect(sim.restRotation).toBe(6);
  });

  it("eases the resting fan angle upright while held and restores it", () => {
    const sim = createCarrySimulation({ restRotation: 6 });
    beginCarry(sim, { centerX: 0, centerY: 0 });
    sampleCarry(sim, { x: 0, y: 0 }, { x: 0, y: 0 });
    settle(sim, 120);
    expect(carryPoseOf(sim).roll).toBeCloseTo(-6, 1);

    releaseCarry(sim);
    settle(sim, 300);
    expect(Math.abs(carryPoseOf(sim).roll)).toBeLessThan(0.01);
  });

  it("settles the trail to zero when the pointer rests", () => {
    const sim = createCarrySimulation();
    beginCarry(sim, { centerX: 0, centerY: 0 });
    sampleCarry(sim, { x: 0, y: 0 }, { x: 0, y: 0 });
    sampleCarry(sim, { x: 50, y: -30 }, { x: 50, y: -30 });
    settle(sim, 120);

    const pose = carryPoseOf(sim);
    expect(Math.abs(pose.trailX)).toBeLessThan(0.01);
    expect(Math.abs(pose.trailY)).toBeLessThan(0.01);
    expect(pose.rotateX).toBeCloseTo(0, 1);
    expect(pose.rotateY).toBeCloseTo(0, 1);
    expect(pose.lift).toBeCloseTo(0.7, 3);
  });

  it("returns every inner value to zero after release", () => {
    const sim = createCarrySimulation();
    beginCarry(sim, { centerX: 0, centerY: 0 });
    sampleCarry(sim, { x: 40, y: -80 }, { x: 40, y: -80 });
    settle(sim, 30);
    releaseCarry(sim);
    settle(sim, 300);

    expect(carryIsAtRest(sim)).toBe(true);
    const pose = carryPoseOf(sim);
    expect(Math.abs(pose.trailX)).toBeLessThan(0.01);
    expect(Math.abs(pose.trailY)).toBeLessThan(0.01);
    expect(Math.abs(pose.lift)).toBeLessThan(0.001);
    expect(Math.abs(pose.rotateX)).toBeLessThan(0.01);
    expect(Math.abs(pose.rotateY)).toBeLessThan(0.01);
    expect(Math.abs(pose.roll)).toBeLessThan(0.01);
  });
});

describe("carry style", () => {
  it("composes one transform in the mock-up's order with the fan angle inside it", () => {
    expect(
      carryTransform(
        { trailX: 1, trailY: -2, lift: 0.5, rotateX: 3, rotateY: -6, roll: 2 },
        6,
      ),
    ).toBe(
      "perspective(520px) translate3d(1px, -2px, 0) rotateX(3deg) rotateY(-6deg) rotate(8deg) scale(1.15)",
    );
  });

  it("matches the approved 70 / 20 / 15 look", () => {
    expect(
      carryStyle({
        trailX: 0.012,
        trailY: -0.004,
        lift: 0.7,
        rotateX: 3,
        rotateY: -6.25,
        roll: 2.5,
      }),
    ).toEqual({
      transform:
        "perspective(520px) translate3d(0.012px, -0.004px, 0) rotateX(3deg) rotateY(-6.25deg) rotate(2.5deg) scale(1.21)",
      shadowTransform: "translate3d(16.812px, 27.996px, 0) scale(1.21)",
      shadowFilter: "blur(9.9px)",
      shadowOpacity: 0.56,
      sheenOpacity: 0.514,
      sheenPosition: "62.75% 0",
    });
  });

  it("is identity under reduced motion or animation speed 0", () => {
    expect(CARRY_REST_STYLE).toEqual({
      transform:
        "perspective(520px) translate3d(0px, 0px, 0) rotateX(0deg) rotateY(0deg) rotate(0deg) scale(1)",
      shadowTransform: "translate3d(0px, 0px, 0) scale(1)",
      shadowFilter: "blur(5px)",
      shadowOpacity: 0,
      sheenOpacity: 0,
      sheenPosition: "50% 0",
    });
    expect(carryLook(CARRY_REST_POSE)).toMatchObject({
      scale: 1,
      shadowOpacity: 0,
      sheenOpacity: 0,
    });
    expect(cardCarryEnabled(true, 1)).toBe(false);
    expect(cardCarryEnabled(false, 0)).toBe(false);
    expect(cardCarryEnabled(false, 1)).toBe(true);
  });
});
