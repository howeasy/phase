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

/** A card's glide from its surface to the stack (mock-up `arc(c, …, 260)`). */
export const BOARD_CAST_MS = 260;
/** Cards already on the stack slide down to make room (mock-up `move(…, 180)`). */
export const BOARD_STACK_SLIDE_MS = 180;
/** A permanent's glide from the stack to its place (mock-up `arc(…, 280)`). */
export const BOARD_LAND_MS = 280;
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
/** The gap between tokens of a small batch (mock-up 70 ms)… */
export const TOKEN_STAGGER_MS = 70;
/** …and of a large one (mock-up 45 ms for eight Warriors). */
export const TOKEN_STAGGER_LARGE_MS = 45;
/** From this many tokens in one batch the tighter gap applies (the mock-up's
 *  "many" scene makes eight). */
export const TOKEN_LARGE_GROUP = 8;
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
  const peak = Math.sin(Math.PI * clamp01(progress));
  return {
    scaleX: 1 + (BOARD_LAND_PRESS_SCALE_X - 1) * peak,
    scaleY: 1 - (1 - BOARD_LAND_PRESS_SCALE_Y) * peak,
  };
}

/** The gap between the arrivals of one token batch. */
export function tokenStaggerGapMs(count: number): number {
  return count >= TOKEN_LARGE_GROUP ? TOKEN_STAGGER_LARGE_MS : TOKEN_STAGGER_MS;
}

/** When the token at `index` of a batch of `count` begins its 200 ms fade-in. */
export function tokenEntryDelayMs(index: number, count: number): number {
  return Math.max(0, index) * tokenStaggerGapMs(count);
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
    const k = index / count;
    const eased = k * k * (3 - 2 * k);
    const swell = Math.sin(Math.PI * k);
    samples.push({
      x: from.x + (to.x - from.x) * eased,
      y: from.y + (to.y - from.y) * eased - swell * lift,
      rotateDeg: swell * tilt,
      scale: 1 + BOARD_ARC_SCALE_GAIN * swell,
    });
  }
  return samples;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
