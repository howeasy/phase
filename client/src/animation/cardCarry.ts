/**
 * Pick-up and carry motion for a card under the pointer.
 *
 * The approved mock-up is `card-motion-mockup.html`'s second table
 * (`Table(el, true)`, its `:337-483`), at the approved controls 70% lift, 20%
 * trail and 15 degrees of tilt (`:113-115`). Every constant and spring below is
 * ported from that code; where the plan's table rounds a number, the mock-up's
 * expression is the authority:
 *
 * - follow is a one-pole smoothing with `tau = weight * 50 ms` and no spring
 *   (`:401-403`), so a resting pointer settles the trail back to zero;
 * - tilt reads the smoothed velocity (`:411-412`, `clamp(v * .05)`);
 * - the swing reads the same velocity and the grab point (`:414`);
 * - lift, tilt and swing are separate springs (`:410`, `:413-414`);
 * - scale is `1 + .3 * lift` (`:424`);
 * - the shadow is a sibling at `+24h/+40h`, blur `5 + 7h`, opacity `.8h`
 *   capped at `.65`, same scale (`:431`, `:434-436`), and it is not drawn at
 *   all until the lift passes 3%;
 * - the sheen is `(|tx| + |ty|) / 18` capped at `.8` and tracks the tilt
 *   (`:431-433`);
 * - the return uses the mock-up's 180 ms lift/tilt/swing springs (`:416-419`),
 *   and a re-grab keeps those springs where the return left them (`down()`).
 *
 * The landing squash and the play flight are later slices and are not here.
 * Reduced motion or animation speed 0 disables the whole carry (no trail, tilt,
 * scale, shadow or sheen); the surface keeps its old `whileDrag` scale, which is
 * why the components still read {@link cardCarryEnabled}.
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { animate, useMotionValue, useReducedMotion, type MotionValue } from "framer-motion";

import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { newCardGestureHoldOwner, useUiStore } from "../stores/uiStore.ts";

/** The approved lift control: 70%. */
export const CARD_CARRY_LIFT = 0.7;
/** The approved trail control: 20%, giving a 10 ms one-pole time constant. */
export const CARD_CARRY_TRAIL_WEIGHT = 0.2;
/** The approved swing control: 15 degrees. */
export const CARD_CARRY_TILT_LIMIT_DEG = 15;
/** Scale gain: `1 + .3 * lift`. */
export const CARD_CARRY_SCALE_GAIN = 0.3;
/** Tilt per unit of smoothed velocity: `v * .05`, clamped by the limit. */
export const CARD_CARRY_TILT_PER_PX_PER_S = 0.05;
/** Swing per unit of smoothed velocity, before the grip sign. */
export const CARD_CARRY_ROLL_PER_PX_PER_S = 0.018;
/** Held off centre, the card hangs: `-grab.x * .08` degrees. */
export const CARD_CARRY_ROLL_GRIP_GAIN = 0.08;
/** The mock-up's velocity low-pass time constant. */
export const CARD_CARRY_VELOCITY_SMOOTHING_S = 0.045;
/** The hand fan's own re-fan tween (`PlayerHand`'s 250 ms), restored for the
 *  resting fan angle now that it lives in the composed transform. */
export const CARD_CARRY_REFAN_DURATION_S = 0.25;
/** The card's own perspective, `perspective(520px)` in the mock-up. */
export const CARD_CARRY_PERSPECTIVE_PX = 520;
/** Sheen normalization and cap. */
export const CARD_CARRY_SHEEN_DIVISOR = 18;
export const CARD_CARRY_SHEEN_MAX = 0.8;
/** The mock-up only draws the shadow once the card is off the table
 *  (`if (rich && h > .03 …)`), so a barely lifted card casts none. */
export const CARD_CARRY_SHADOW_MIN_LIFT = 0.03;
/** Shadow geometry: `24h`, `40h`, `5 + 7h` blur, `.8h` opacity capped at `.65`. */
export const CARD_CARRY_SHADOW_X = 24;
export const CARD_CARRY_SHADOW_Y = 40;
export const CARD_CARRY_SHADOW_BLUR_BASE = 5;
export const CARD_CARRY_SHADOW_BLUR_GAIN = 7;
export const CARD_CARRY_SHADOW_OPACITY_GAIN = 0.8;
export const CARD_CARRY_SHADOW_OPACITY_MAX = 0.65;

/** The mock-up's springs, as (stiffness, damping). */
export const CARD_CARRY_SPRINGS = {
  /** Held lift (`spring(c.lift, lift, 900, 52)`). */
  lift: { stiffness: 900, damping: 52 },
  /** Tilt while held (`spring(c.tx/ty, ..., 520, 38)`). */
  tilt: { stiffness: 520, damping: 38 },
  /** Swing while held (`spring(c.roll, ..., 380, 28)`). */
  roll: { stiffness: 380, damping: 28 },
  /** The fan angle eases upright while held (`spring(c.r, 0, 700, 48)`). */
  straighten: { stiffness: 700, damping: 48 },
  /** Return: lift 180/22, tilt 180/20, swing 180/18, fan angle 340/31. */
  returnLift: { stiffness: 180, damping: 22 },
  returnTilt: { stiffness: 180, damping: 20 },
  returnRoll: { stiffness: 180, damping: 18 },
  returnStraighten: { stiffness: 340, damping: 31 },
} as const;

/** The integration step cap from the mock-up (`Math.min(.05, …)` and 4 ms substeps). */
const MAX_FRAME_S = 0.05;
const SUBSTEP_S = 0.004;

export interface CarrySpring {
  value: number;
  velocity: number;
}

export interface CarryPoint {
  x: number;
  y: number;
}

/** The grabbed card's centre in viewport coordinates at lift. */
export interface CarryAnchor {
  centerX: number;
  centerY: number;
}

export interface CarryPose {
  /** Offset of the visually smoothed card from the pointer. */
  readonly trailX: number;
  readonly trailY: number;
  readonly lift: number;
  readonly rotateX: number;
  readonly rotateY: number;
  readonly roll: number;
}

export interface CarryLook extends CarryPose {
  readonly scale: number;
  readonly shadowX: number;
  readonly shadowY: number;
  readonly shadowBlur: number;
  readonly shadowOpacity: number;
  readonly shadowScale: number;
  readonly sheenOpacity: number;
  readonly sheenPosition: string;
}

/** Everything a surface must set for one carry frame. */
export interface CarryStyle {
  readonly transform: string;
  readonly shadowTransform: string;
  readonly shadowFilter: string;
  readonly shadowOpacity: number;
  readonly sheenOpacity: number;
  readonly sheenPosition: string;
}

export const CARRY_REST_POSE: CarryPose = Object.freeze({
  trailX: 0,
  trailY: 0,
  lift: 0,
  rotateX: 0,
  rotateY: 0,
  roll: 0,
});

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** `1 + .3 * lift`, with the mock-up's `max(0, lift)`. */
export function carryScale(lift: number): number {
  return 1 + CARD_CARRY_SCALE_GAIN * Math.max(0, lift);
}

/** The separate shadow's geometry at a given lift (`:429-431`). */
export function carryShadow(lift: number): {
  x: number;
  y: number;
  blur: number;
  opacity: number;
  scale: number;
} {
  const h = Math.max(0, lift);
  return {
    x: CARD_CARRY_SHADOW_X * h,
    y: CARD_CARRY_SHADOW_Y * h,
    blur: CARD_CARRY_SHADOW_BLUR_BASE + CARD_CARRY_SHADOW_BLUR_GAIN * h,
    // The mock-up draws no shadow at all below 3% lift (`:431`).
    opacity: h > CARD_CARRY_SHADOW_MIN_LIFT
      ? clamp(CARD_CARRY_SHADOW_OPACITY_GAIN * h, 0, CARD_CARRY_SHADOW_OPACITY_MAX)
      : 0,
    scale: carryScale(lift),
  };
}

/** `rotateX = clamp(-vy * .05)`, `rotateY = clamp(vx * .05)` (`:411-412`). */
export function carryTiltFromVelocity(
  velocityX: number,
  velocityY: number,
  limit = CARD_CARRY_TILT_LIMIT_DEG,
): { rotateX: number; rotateY: number } {
  return {
    rotateX: clamp(-velocityY * CARD_CARRY_TILT_PER_PX_PER_S, -limit, limit),
    rotateY: clamp(velocityX * CARD_CARRY_TILT_PER_PX_PER_S, -limit, limit),
  };
}

/**
 * `clamp(vx * .018 * gripSign, ±limit * .7) - grab.x * .08` (`:413-414`).
 * The grip sign is negative when the card was caught above its centre.
 */
export function carryRollFromVelocity(
  velocityX: number,
  grab: CarryPoint,
  limit = CARD_CARRY_TILT_LIMIT_DEG,
): number {
  const gripSign = grab.y < 0 ? -1 : 1;
  return (
    clamp(
      velocityX * CARD_CARRY_ROLL_PER_PX_PER_S * gripSign,
      -limit * 0.7,
      limit * 0.7,
    ) - grab.x * CARD_CARRY_ROLL_GRIP_GAIN
  );
}

/** `min((|tx| + |ty|) / 18, .8)` (`:431-433`). */
export function carrySheenOpacity(rotateX: number, rotateY: number): number {
  return clamp(
    (Math.abs(rotateX) + Math.abs(rotateY)) / CARD_CARRY_SHEEN_DIVISOR,
    0,
    CARD_CARRY_SHEEN_MAX,
  );
}

/** The gradient follows the tilt: `50 - ty * 3 - tx * 2` percent (`:433`). */
export function carrySheenPosition(rotateX: number, rotateY: number): string {
  return `${round3(50 - rotateY * 3 - rotateX * 2)}% 0`;
}

/** The one-pole follow weight for a frame, `1 - exp(-dt / tau)`. */
export function carryFollowAlpha(tauSeconds: number, dtSeconds: number): number {
  return tauSeconds > 0 ? 1 - Math.exp(-dtSeconds / tauSeconds) : 1;
}

/** The mock-up's velocity low-pass weight, `1 - exp(-dt / .045)`. */
export function carryVelocityAlpha(dtSeconds: number): number {
  return carryFollowAlpha(CARD_CARRY_VELOCITY_SMOOTHING_S, dtSeconds);
}

/**
 * Integrate one damped spring (`:343`): stiffness pulls toward the target,
 * damping drains the velocity. Mutates `spring` to keep the frame loop
 * allocation-free.
 */
export function advanceCarrySpring(
  spring: CarrySpring,
  target: number,
  stiffness: number,
  damping: number,
  dtSeconds: number,
): void {
  spring.velocity += ((target - spring.value) * stiffness - spring.velocity * damping) * dtSeconds;
  spring.value += spring.velocity * dtSeconds;
}

/** The complete carry simulation for one held card. */
export interface CarrySimulation {
  held: boolean;
  seeded: boolean;
  center: CarryAnchor | null;
  grab: CarryPoint;
  target: CarryPoint;
  smooth: CarryPoint;
  velocity: CarryPoint;
  lift: CarrySpring;
  rotateX: CarrySpring;
  rotateY: CarrySpring;
  roll: CarrySpring;
  /** Inner rotation that cancels the card's resting fan angle while held. */
  base: CarrySpring;
  limit: number;
  liftTarget: number;
  trailWeight: number;
  restRotation: number;
}

export function createCarrySimulation(options: {
  limit?: number;
  lift?: number;
  trailWeight?: number;
  restRotation?: number;
} = {}): CarrySimulation {
  return {
    held: false,
    seeded: false,
    center: null,
    grab: { x: 0, y: 0 },
    target: { x: 0, y: 0 },
    smooth: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    lift: { value: 0, velocity: 0 },
    rotateX: { value: 0, velocity: 0 },
    rotateY: { value: 0, velocity: 0 },
    roll: { value: 0, velocity: 0 },
    base: { value: 0, velocity: 0 },
    limit: options.limit ?? CARD_CARRY_TILT_LIMIT_DEG,
    liftTarget: options.lift ?? CARD_CARRY_LIFT,
    trailWeight: options.trailWeight ?? CARD_CARRY_TRAIL_WEIGHT,
    restRotation: options.restRotation ?? 0,
  };
}

/**
 * Drop an abandoned pose. Reduced motion or speed 0 stops the frame loop
 * mid-lift/mid-return; the reused card must come back at rest rather than
 * resurrect the frozen springs on the next drag. A *live* re-grab keeps its
 * springs (the mock-up's `down()`); this reset is only for a disabled interval.
 */
export function resetCarrySimulation(sim: CarrySimulation, restRotation = 0): void {
  Object.assign(sim, createCarrySimulation({ restRotation }));
}

/** Start a carry at a card whose centre is `anchor` (viewport coordinates).
 *
 *  The mock-up's `down()` (`:348`) does not reset the pose springs: grabbing a
 *  card that is still springing home keeps its lift, tilt and swing values and
 *  velocities, so the new drag continues the motion. Only the movement velocity
 *  filter starts again at zero. */
export function beginCarry(sim: CarrySimulation, anchor: CarryAnchor | null): void {
  sim.held = true;
  sim.seeded = false;
  sim.center = anchor;
  sim.grab.x = 0;
  sim.grab.y = 0;
  sim.target.x = 0;
  sim.target.y = 0;
  sim.smooth.x = 0;
  sim.smooth.y = 0;
  sim.velocity.x = 0;
  sim.velocity.y = 0;
}

/**
 * Feed one pointer sample. `offset` is the card's raw displacement from the
 * grab point (Framer's `info.offset`); `point` is the pointer in viewport
 * coordinates, used once to derive the grab relative to the card's centre.
 */
export function sampleCarry(
  sim: CarrySimulation,
  offset: CarryPoint,
  point?: CarryPoint,
): void {
  if (!sim.held) return;
  sim.target.x = offset.x;
  sim.target.y = offset.y;
  if (!sim.seeded) {
    // The first sample is where the gesture starts: no trail yet, and the
    // pointer's grab offset relative to the card's centre is now known.
    sim.smooth.x = offset.x;
    sim.smooth.y = offset.y;
    if (point !== undefined && sim.center !== null) {
      sim.grab.x = point.x - offset.x - sim.center.centerX;
      sim.grab.y = point.y - offset.y - sim.center.centerY;
    }
    sim.seeded = true;
  }
}

/** Release the card; the inner pose winds back to zero while the outer surface returns. */
export function releaseCarry(sim: CarrySimulation): void {
  sim.held = false;
}

/** One frame of the simulation. Mutates `sim`. */
export function advanceCarry(sim: CarrySimulation, dtSeconds: number): void {
  if (dtSeconds <= 0) return;
  const follow = carryFollowAlpha(sim.trailWeight * 0.05, dtSeconds);
  const previousX = sim.smooth.x;
  const previousY = sim.smooth.y;
  sim.smooth.x += (sim.target.x - previousX) * follow;
  sim.smooth.y += (sim.target.y - previousY) * follow;

  if (sim.held) {
    // Weight shows in the tilt and swing, which read the smoothed speed.
    const ease = carryVelocityAlpha(dtSeconds);
    sim.velocity.x += ((sim.smooth.x - previousX) / dtSeconds - sim.velocity.x) * ease;
    sim.velocity.y += ((sim.smooth.y - previousY) / dtSeconds - sim.velocity.y) * ease;

    const tilt = carryTiltFromVelocity(sim.velocity.x, sim.velocity.y, sim.limit);
    advanceCarrySpring(
      sim.lift,
      sim.liftTarget,
      CARD_CARRY_SPRINGS.lift.stiffness,
      CARD_CARRY_SPRINGS.lift.damping,
      dtSeconds,
    );
    advanceCarrySpring(
      sim.rotateY,
      tilt.rotateY,
      CARD_CARRY_SPRINGS.tilt.stiffness,
      CARD_CARRY_SPRINGS.tilt.damping,
      dtSeconds,
    );
    advanceCarrySpring(
      sim.rotateX,
      tilt.rotateX,
      CARD_CARRY_SPRINGS.tilt.stiffness,
      CARD_CARRY_SPRINGS.tilt.damping,
      dtSeconds,
    );
    advanceCarrySpring(
      sim.roll,
      carryRollFromVelocity(sim.velocity.x, sim.grab, sim.limit),
      CARD_CARRY_SPRINGS.roll.stiffness,
      CARD_CARRY_SPRINGS.roll.damping,
      dtSeconds,
    );
    // The mock-up eases the card's fan angle upright (`spring(c.r, 0, 700, 48)`).
    // The outer element keeps the fan angle, so the inner wrapper cancels it.
    advanceCarrySpring(
      sim.base,
      -sim.restRotation,
      CARD_CARRY_SPRINGS.straighten.stiffness,
      CARD_CARRY_SPRINGS.straighten.damping,
      dtSeconds,
    );
    return;
  }

  // Released: no new velocity, and the inner pose settles to zero with the
  // mock-up's return springs. The outer surface owns the position return.
  advanceCarrySpring(
    sim.lift,
    0,
    CARD_CARRY_SPRINGS.returnLift.stiffness,
    CARD_CARRY_SPRINGS.returnLift.damping,
    dtSeconds,
  );
  advanceCarrySpring(
    sim.rotateX,
    0,
    CARD_CARRY_SPRINGS.returnTilt.stiffness,
    CARD_CARRY_SPRINGS.returnTilt.damping,
    dtSeconds,
  );
  advanceCarrySpring(
    sim.rotateY,
    0,
    CARD_CARRY_SPRINGS.returnTilt.stiffness,
    CARD_CARRY_SPRINGS.returnTilt.damping,
    dtSeconds,
  );
  advanceCarrySpring(
    sim.roll,
    0,
    CARD_CARRY_SPRINGS.returnRoll.stiffness,
    CARD_CARRY_SPRINGS.returnRoll.damping,
    dtSeconds,
  );
  advanceCarrySpring(
    sim.base,
    0,
    CARD_CARRY_SPRINGS.returnStraighten.stiffness,
    CARD_CARRY_SPRINGS.returnStraighten.damping,
    dtSeconds,
  );
}

export function carryPoseOf(sim: CarrySimulation): CarryPose {
  return {
    trailX: sim.smooth.x - sim.target.x,
    trailY: sim.smooth.y - sim.target.y,
    lift: sim.lift.value,
    rotateX: sim.rotateX.value,
    rotateY: sim.rotateY.value,
    // The inner z rotation is the upright base plus the movement swing.
    roll: sim.base.value + sim.roll.value,
  };
}

export function carryIsAtRest(sim: CarrySimulation): boolean {
  if (sim.held) return false;
  return Math.abs(sim.smooth.x - sim.target.x) < 0.01
    && Math.abs(sim.smooth.y - sim.target.y) < 0.01
    && Math.abs(sim.lift.value) < 0.001
    && Math.abs(sim.lift.velocity) < 0.001
    && Math.abs(sim.rotateX.value) < 0.01
    && Math.abs(sim.rotateX.velocity) < 0.01
    && Math.abs(sim.rotateY.value) < 0.01
    && Math.abs(sim.rotateY.velocity) < 0.01
    && Math.abs(sim.roll.value) < 0.01
    && Math.abs(sim.roll.velocity) < 0.01
    && Math.abs(sim.base.value) < 0.01
    && Math.abs(sim.base.velocity) < 0.01;
}

/** Resolve an element or an explicit anchor to the card's centre. */
export function carryAnchorOf(target: Element | CarryAnchor | null): CarryAnchor | null {
  if (target === null) return null;
  if (typeof (target as Element).getBoundingClientRect === "function") {
    const rect = (target as Element).getBoundingClientRect();
    return { centerX: rect.left + rect.width / 2, centerY: rect.top + rect.height / 2 };
  }
  const anchor = target as CarryAnchor;
  return { centerX: anchor.centerX, centerY: anchor.centerY };
}

/** The full derived look for a pose. */
export function carryLook(pose: CarryPose): CarryLook {
  const shadow = carryShadow(pose.lift);
  return {
    ...pose,
    scale: carryScale(pose.lift),
    shadowX: pose.trailX + shadow.x,
    shadowY: pose.trailY + shadow.y,
    shadowBlur: shadow.blur,
    shadowOpacity: shadow.opacity,
    shadowScale: shadow.scale,
    sheenOpacity: carrySheenOpacity(pose.rotateX, pose.rotateY),
    sheenPosition: carrySheenPosition(pose.rotateX, pose.rotateY),
  };
}

/**
 * The composed transform the mock-up's own `transform` string produces
 * (`:426`): perspective, then the trail translate, then rotateX, rotateY, the
 * combined z rotation and the lift scale — in that CSS order, so the translate
 * is applied in screen axes and is never turned by the card's rotation.
 *
 * Framer composes independent props as translate, scale, rotateZ, rotateX,
 * rotateY, which puts the lift scale before every rotation; publishing this one
 * string instead keeps the mock-up's order exactly. `restRotation` is the card's
 * resting fan angle, which the mock-up carries in the same `rotate()` term
 * (`c.r + c.roll`); while held it springs out of that term.
 */
export function carryTransform(pose: CarryPose, restRotation = 0): string {
  const look = carryLook(pose);
  return `perspective(${CARD_CARRY_PERSPECTIVE_PX}px) translate3d(${round3(look.trailX)}px, ${round3(look.trailY)}px, 0) rotateX(${round3(look.rotateX)}deg) rotateY(${round3(look.rotateY)}deg) rotate(${round3(look.roll + restRotation)}deg) scale(${round3(look.scale)})`;
}

/**
 * The style the mock-up's own `transform` string produces, for tests and for
 * any surface that prefers one string over Framer's component props.
 */
export function carryStyle(pose: CarryPose, restRotation = 0): CarryStyle {
  const look = carryLook(pose);
  return {
    transform: carryTransform(pose, restRotation),
    shadowTransform: `translate3d(${round3(look.shadowX)}px, ${round3(look.shadowY)}px, 0) scale(${round3(look.shadowScale)})`,
    shadowFilter: `blur(${round3(look.shadowBlur)}px)`,
    shadowOpacity: round3(look.shadowOpacity),
    sheenOpacity: round3(look.sheenOpacity),
    sheenPosition: look.sheenPosition,
  };
}

export const CARRY_REST_STYLE: CarryStyle = carryStyle(CARRY_REST_POSE);

/**
 * Whether the carry replaces today's drag. Reduced motion and animation speed 0
 * keep today's gesture exactly, including each surface's own `whileDrag` scale.
 */
export function cardCarryEnabled(reduceMotion: boolean, speedMultiplier: number): boolean {
  return !reduceMotion && speedMultiplier > 0;
}

export interface CardCarry {
  /** False under reduced motion / speed 0: the surface keeps its old drag look. */
  readonly enabled: boolean;
  /** Start at the lifted card: an element (measured now) or an explicit centre. */
  readonly begin: (target: Element | CarryAnchor | null) => void;
  /** Feed Framer's `info.offset` and `info.point`; the latter fixes the grab. */
  readonly sample: (offset: CarryPoint, point?: CarryPoint) => void;
  /** The pointer released (play, reorder or a return): wind the inner pose back. */
  readonly release: () => void;
  /**
   * The one composed transform for the carried card, in the mock-up's order
   * (perspective, translate, rotateX, rotateY, rotateZ, scale) and including
   * the card's resting fan angle. Bind it as `style.transform` on an element
   * whose ancestors do not rotate, so the trail and the shadow are never turned
   * by the fan.
   */
  readonly transform: MotionValue<string>;
  readonly shadowX: MotionValue<number>;
  readonly shadowY: MotionValue<number>;
  readonly shadowScale: MotionValue<number>;
  readonly shadowOpacity: MotionValue<number>;
  readonly shadowFilter: MotionValue<string>;
  readonly sheenOpacity: MotionValue<number>;
  readonly sheenPosition: MotionValue<string>;
}

function round3(value: number): number {
  return Number(value.toFixed(3));
}

/**
 * The carry motion for one card surface. Pure math above; this hook only owns
 * the frame loop and the motion values the surface binds. It runs no frames
 * until a drag begins, and stops once the released pose is at rest.
 */
export function useCardCarry(
  restRotation = 0,
  restRotationDelaySeconds = 0,
  restRotationDurationSeconds = CARD_CARRY_REFAN_DURATION_S,
): CardCarry {
  const reduceMotion = useReducedMotion();
  const animationSpeedMultiplier = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const enabled = cardCarryEnabled(reduceMotion === true, animationSpeedMultiplier);
  // The card's resting z rotation (its fan angle). Held, the inner wrapper eases
  // it to zero and restores it on release, as the mock-up's `c.r` spring does.
  const restRotationRef = useRef(restRotation);
  restRotationRef.current = restRotation;
  // The fan transition's per-card stagger, in seconds (the outer motion
  // transition's `delay: index * 0.03` before the transform moved here).
  const restRotationDelayRef = useRef(restRotationDelaySeconds);
  restRotationDelayRef.current = restRotationDelaySeconds;

  const shadowX = useMotionValue(0);
  const shadowY = useMotionValue(0);
  const shadowScale = useMotionValue(carryScale(CARRY_REST_POSE.lift));
  const shadowOpacity = useMotionValue(0);
  const shadowFilter = useMotionValue(CARRY_REST_STYLE.shadowFilter);
  const sheenOpacity = useMotionValue(0);
  const sheenPosition = useMotionValue(CARRY_REST_STYLE.sheenPosition);
  // The one composed transform (mock-up order, fan angle included). Read it
  // rather than Framer's independent props: their order is translate, scale,
  // rotateZ, rotateX, rotateY, and the scale must follow every rotation.
  const transform = useMotionValue(carryTransform(CARRY_REST_POSE, restRotation));

  const simulationRef = useRef<CarrySimulation | null>(null);
  if (simulationRef.current === null) simulationRef.current = createCarrySimulation();
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const frameRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  // The in-flight re-fan tween, if any, and the board-clip settle claim this
  // card holds while its released pose returns.
  const refanTweenRef = useRef<{ stop: () => void } | null>(null);
  const settleOwnerRef = useRef<string | null>(null);

  const stopRefanTween = useCallback(() => {
    refanTweenRef.current?.stop();
    refanTweenRef.current = null;
  }, []);

  const endSettling = useCallback(() => {
    const owner = settleOwnerRef.current;
    if (owner === null) return;
    settleOwnerRef.current = null;
    useUiStore.getState().releaseCardCarrySettle(owner);
  }, []);

  const markSettling = useCallback(() => {
    if (settleOwnerRef.current !== null) return;
    const owner = newCardGestureHoldOwner();
    settleOwnerRef.current = owner;
    useUiStore.getState().acquireCardCarrySettle(owner);
  }, []);

  const publish = useCallback(
    (sim: CarrySimulation) => {
      const pose = carryPoseOf(sim);
      const look = carryLook(pose);
      shadowX.set(look.shadowX);
      shadowY.set(look.shadowY);
      shadowScale.set(look.shadowScale);
      shadowOpacity.set(look.shadowOpacity);
      shadowFilter.set(`blur(${round3(look.shadowBlur)}px)`);
      sheenOpacity.set(look.sheenOpacity);
      sheenPosition.set(look.sheenPosition);
      transform.set(carryTransform(pose, restRotationRef.current));
    },
    [
      shadowFilter,
      shadowOpacity,
      shadowScale,
      shadowX,
      shadowY,
      sheenOpacity,
      sheenPosition,
      transform,
    ],
  );

  const publishRest = useCallback(() => {
    shadowX.set(0);
    shadowY.set(0);
    shadowScale.set(1);
    shadowOpacity.set(0);
    shadowFilter.set(CARRY_REST_STYLE.shadowFilter);
    sheenOpacity.set(0);
    sheenPosition.set(CARRY_REST_STYLE.sheenPosition);
    transform.set(carryTransform(CARRY_REST_POSE, restRotationRef.current));
  }, [
    shadowFilter,
    shadowOpacity,
    shadowScale,
    shadowX,
    shadowY,
    sheenOpacity,
    sheenPosition,
    transform,
  ]);

  const tick = useCallback(
    (now: number) => {
      const sim = simulationRef.current;
      if (sim === null) return;
      const previous = lastFrameRef.current;
      lastFrameRef.current = now;
      const total = previous === null ? 0 : Math.min(MAX_FRAME_S, (now - previous) / 1000);
      // Small fixed steps keep the springs stable when the browser drops frames.
      const steps = Math.max(1, Math.ceil(total / SUBSTEP_S));
      const dt = total / steps;
      for (let i = 0; i < steps; i += 1) advanceCarry(sim, dt);
      publish(sim);
      if (sim.held || !carryIsAtRest(sim)) {
        frameRef.current = requestAnimationFrame(tick);
        return;
      }
      frameRef.current = null;
      lastFrameRef.current = null;
      publishRest();
      endSettling();
    },
    [publish, publishRest, endSettling],
  );

  const startFrames = useCallback(() => {
    if (!enabledRef.current) return;
    if (typeof requestAnimationFrame !== "function") {
      // A test or SSR surface with no frame clock still gets the analytic pose
      // from the next explicit publish (none here); the visual simply stays at
      // rest, never at a stale half-pose.
      return;
    }
    if (frameRef.current !== null) return;
    lastFrameRef.current = null;
    frameRef.current = requestAnimationFrame(tick);
  }, [tick]);

  const stopFrames = useCallback(() => {
    if (frameRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameRef.current);
    }
    frameRef.current = null;
    lastFrameRef.current = null;
  }, []);

  const begin = useCallback(
    (target: Element | CarryAnchor | null) => {
      if (!enabledRef.current) return;
      const sim = simulationRef.current;
      if (sim === null) return;
      // A new grab owns the pose: the old return's tween and clip claim end
      // here, while the pose springs themselves are preserved (the mock-up's
      // `down()`).
      stopRefanTween();
      endSettling();
      beginCarry(sim, carryAnchorOf(target));
      sim.restRotation = restRotationRef.current;
      startFrames();
    },
    [endSettling, startFrames, stopRefanTween],
  );

  const sample = useCallback(
    (offset: CarryPoint, point?: CarryPoint) => {
      if (!enabledRef.current) return;
      const sim = simulationRef.current;
      if (sim === null || !sim.held) return;
      sampleCarry(sim, offset, point);
      startFrames();
    },
    [startFrames],
  );

  const release = useCallback(() => {
    const sim = simulationRef.current;
    if (sim === null || !sim.held) return;
    releaseCarry(sim);
    // Frames below carry the pose home; the board column must stay unclipped
    // (and above the log) until the last spring rests, not just until release.
    if (enabledRef.current && typeof requestAnimationFrame === "function") markSettling();
    startFrames();
  }, [markSettling, startFrames]);

  useEffect(() => {
    if (enabled) return;
    stopFrames();
    stopRefanTween();
    endSettling();
    const sim = simulationRef.current;
    if (sim !== null) {
      // Motion was switched off mid-lift or mid-return: drop the frozen pose
      // rather than resurrecting its springs on the next enabled drag.
      resetCarrySimulation(sim, restRotationRef.current);
      publishRest();
    }
  }, [enabled, endSettling, publishRest, stopFrames, stopRefanTween]);

  // The fan angle is part of the composed transform now, so a resting card
  // follows a hand that re-fans (a card played, drawn or reordered) even though
  // no frames are running. A fresh angle tweens over the hand's own 250 ms (with
  // its per-card stagger), inside the one composed transform string.
  useLayoutEffect(() => {
    if (!enabled) return;
    const sim = simulationRef.current;
    if (sim === null || sim.held || !carryIsAtRest(sim)) return;
    const target = carryTransform(CARRY_REST_POSE, restRotation);
    if (target === transform.get()) return;
    if (restRotationDurationSeconds === 0) {
      transform.set(target);
      return;
    }
    const controls = animate(transform, target, {
      duration: restRotationDurationSeconds * animationSpeedMultiplier,
      delay: restRotationDelayRef.current * animationSpeedMultiplier,
      ease: "easeInOut",
    });
    const handle = { stop: () => controls.stop() };
    refanTweenRef.current = handle;
    return () => {
      handle.stop();
      if (refanTweenRef.current === handle) refanTweenRef.current = null;
    };
  }, [enabled, restRotation, transform, animationSpeedMultiplier, restRotationDurationSeconds]);

  useEffect(
    () => () => {
      stopFrames();
      stopRefanTween();
      endSettling();
    },
    [endSettling, stopFrames, stopRefanTween],
  );

  return {
    enabled,
    begin,
    sample,
    release,
    transform,
    shadowX,
    shadowY,
    shadowScale,
    shadowOpacity,
    shadowFilter,
    sheenOpacity,
    sheenPosition,
  };
}
