/**
 * Board motion: the stack, landing and spell flights from the owner-approved
 * mock-up (`phase/docs/proposals/animation-system/board-motion-mockup.html`,
 * approved 2026-11-29). Every number here is the mock-up's script: a cast
 * glides to the stack in 260 ms, a landed permanent takes 280 ms and a
 * 1.012 × 0.98 press for 110 ms, and a resolving spell fades away in 260 ms.
 *
 * The module is pure so the timings can be tested without a browser. Callers
 * scale them by the Director's pace, exactly like every other animation.
 */
import type { StepEffect } from "./types.ts";

/** A card's glide from its surface to the stack (mock-up `arc(c, …, 260)`). */
export const BOARD_CAST_MS = 260;
/** Cards already on the stack slide down to make room (mock-up `move(…, 180)`). */
export const BOARD_STACK_SLIDE_MS = 180;

/** Start reflow during the flight, not when the engine finally replaces the
 * stack. Countered includes the wait for its initial 220 ms flicker. */
export function stackSlideCue(effects: readonly StepEffect[]) {
  for (const { event, pacing = 1 } of effects) {
    if (event.type === "SpellCountered") return { delta: -1, delay: 440, pacing };
  }
  for (const { event, pacing = 1 } of effects) {
    if (event.type === "SpellCast") return { delta: 1, delay: 160, pacing };
    if (event.type === "AbilityActivated" && event.data.stack_entry != null) return { delta: 1, delay: 0, pacing };
    if (event.type === "ZoneChanged" && event.data.from === "Stack") return { delta: -1, delay: event.data.to === "Battlefield" ? 120 : 220, pacing };
  }
  // A bare push has no cast/ability cue; never let its generic lead override
  // the immediate reflow of an activated ability in the same step.
  const push = effects.find(e => e.event.type === "StackPushed");
  return push ? { delta: 1, delay: 160, pacing: push.pacing ?? 1 } : null;
}
/** A permanent's glide from the stack to its place (mock-up `arc(…, 280)`). */
export const BOARD_LAND_MS = 280;
/** Gaps: the fetched card travels for 240 ms and rests for 260 before the riffle. */
export const FETCH_TRAVEL_MS = 240;
export const FETCH_READ_MS = 260;
/** The barely visible press after a permanent lands (mock-up `move(…, 110)`). */
export const BOARD_LAND_PRESS_MS = 110;
/** The press's widest frame: `scale(1.012, .98)`. */
export const BOARD_LAND_PRESS_SCALE_X = 1.012;
export const BOARD_LAND_PRESS_SCALE_Y = 0.98;
/** A resolving spell fades away on its way to the graveyard (mock-up 260 ms). */
export const BOARD_SPELL_FADE_MS = 260;
/** The mock-up's final scale for the fading spell (`scale(.7)`). */
export const BOARD_SPELL_FADE_SCALE = 0.7;

/** A cast arc's lift, tilt and mid-flight growth (mock-up `lift=22, tilt=2`). */
export const BOARD_CAST_ARC_LIFT_PX = 22;
export const BOARD_CAST_ARC_TILT_DEG = 2;
/** A landing arc's lift and tilt (mock-up `lift=16, tilt=-2`). */
export const BOARD_LAND_ARC_LIFT_PX = 16;
export const BOARD_LAND_ARC_TILT_DEG = -2;
/** The arc's scale gain at mid-flight (`1 + .04 * sin(πk)`). */
export const BOARD_ARC_SCALE_GAIN = 0.04;

/** Token arrival: each new token fades in with a slight grow, 200 ms. */
export const TOKEN_FADE_MS = 200;
/** The source starts glowing before the first token appears. */
export const TOKEN_LEAD_MS = 120;
export function tokenArrivalDelayMs(index: number, swarm: boolean): number {
  return TOKEN_LEAD_MS + index * (swarm ? 45 : 70);
}
/** The first frame's scale (mock-up `scale(.92)` → `scale(1)`). */
export const TOKEN_ENTER_SCALE = 0.92;
/** The source's soft glow as the tokens arrive (`brightness(1.25)`, 360 ms). */
export const TOKEN_SOURCE_GLOW_MS = 360;
export const TOKEN_SOURCE_GLOW_BRIGHTNESS = 1.25;

export interface BoardRoute {
  readonly from: string;
  readonly to: string;
}

/**
 * The flight duration the board motion gives `route`, before the pace; `null`
 * keeps the destination profile's own (a quiet removal, a draw, a mill).
 */
export function boardFlightMs(route: BoardRoute): number | null {
  // CR 601.2a: everything cast or played to the stack glides there.
  if (route.to === "Stack") return BOARD_CAST_MS;
  // CR 305.1 / CR 608.3: a permanent put onto the battlefield sets down, from
  // the stack or straight from the hand.
  if (route.from === "Library" && route.to === "Battlefield") return FETCH_TRAVEL_MS;
  if (route.to === "Battlefield") return BOARD_LAND_MS;
  // CR 608.2n: a resolving spell leaves the stack for its zone.
  if (route.from === "Stack") return BOARD_SPELL_FADE_MS;
  return null;
}

/** Whether a spell's flight fades away as it leaves the stack (the mock-up's
 *  spell resolution). A countered spell keeps its own wash until the fizzle
 *  replaces it, so it is not faded here. */
export function boardFlightFades(route: BoardRoute): boolean {
  return route.from === "Stack" && (route.to === "Graveyard" || route.to === "Exile");
}

/** The arc's height for `route`: the mock-up's nearly flat cast and set-down.
 *  A resolving spell travels flat (it fades instead); other routes keep the
 *  destination profile's own arc. */
export function boardFlightLiftPx(route: BoardRoute): number | null {
  if (route.to === "Stack") return BOARD_CAST_ARC_LIFT_PX;
  if (route.to === "Battlefield") return BOARD_LAND_ARC_LIFT_PX;
  if (route.from === "Stack") return 0;
  return null;
}

/** The landing press: widest at half of its 110 ms, at the mock-up's
 *  `scale(1.012, .98)`. */
export function landPressFrame(progress: number): { scaleX: number; scaleY: number } {
  const peak = 1 - Math.abs(2 * clamp01(progress) - 1);
  return {
    scaleX: 1 + (BOARD_LAND_PRESS_SCALE_X - 1) * peak,
    scaleY: 1 - (1 - BOARD_LAND_PRESS_SCALE_Y) * peak,
  };
}

export interface BoardArcSample {
  /** Absolute viewport position of the card's centre. */
  readonly x: number;
  readonly y: number;
  /** In-plane rotation in degrees. */
  readonly rotateDeg: number;
  readonly scale: number;
}

export interface BoardPoint {
  readonly x: number;
  readonly y: number;
}

/** One sample of the approved 2D arc, shared by the DOM and WebGL paths. */
export function boardArcFrame(from: BoardPoint, to: BoardPoint, k: number, lift: number, tilt: number): BoardArcSample {
  const eased = k * k * (3 - 2 * k);
  const swell = Math.sin(Math.PI * k);
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased - swell * lift,
    rotateDeg: swell * tilt,
    scale: 1 + BOARD_ARC_SCALE_GAIN * swell,
  };
}

/**
 * The mock-up's `arc()`: a straight glide with a lift that peaks in the middle,
 * a slight tilt and a 4% grow, sampled `count + 1` times. The cast uses
 * `{ lift: 22, tilt: 2 }` and the landing `{ lift: 16, tilt: -2 }`.
 */
export function boardArcSamples(
  from: BoardPoint,
  to: BoardPoint,
  { lift, tilt, count = 12 }: { lift: number; tilt: number; count?: number },
): BoardArcSample[] {
  const samples: BoardArcSample[] = [];
  for (let index = 0; index <= count; index += 1) {
    samples.push(boardArcFrame(from, to, index / count, lift, tilt));
  }
  return samples;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
