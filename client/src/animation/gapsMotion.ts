/**
 * Missing-moment motion: the approved animations' timing and geometry.
 *
 * Ported from `design/animation-gaps/gaps-mockup.html` (options 1A, 2A, 3A,
 * 4A, 5B). Every value is the mock-up's script value at the default speed; the
 * presenter multiplies it by the presentation pace. Pure functions only —
 * nothing here touches the DOM — so the numbers are unit-testable.
 */

/** One card turn's first half (mock-up `130`). */
export const TRANSFORM_EDGE_MS = 130;
/** One card turn's second half (mock-up `130`). */
export const TRANSFORM_RETURN_MS = 130;
/** A whole turn in place: edge-on, face change, back (mock-up `260`). */
export const TRANSFORM_TOTAL_MS = TRANSFORM_EDGE_MS + TRANSFORM_RETURN_MS;
/** The mock-up's `perspective(500px)` on the turning card. */
export const TRANSFORM_PERSPECTIVE_PX = 500;
/** The mock-up's thin light edge at the halfway point (`0 0 0 1px #fff`). */
export const TRANSFORM_EDGE_SHADOW = "0 0 0 1px #ffffff";

/** An equipment or Aura tucking under its host (mock-up `220`). */
export const ATTACH_TUCK_MS = 220;
/** A creature sliding to the board of its new controller (mock-up `240`). */
export const CONTROL_SLIDE_MS = 240;
/** The new board's single rose edge, from the mock-up's 420 ms delay+fade. */
export const CONTROL_EDGE_MS = 420;
export const CONTROL_EDGE_DELAY_MS = 180;
/** The whole control-change beat: the slide, then the board's rose show. */
export const CONTROL_MOMENT_MS = CONTROL_EDGE_DELAY_MS + CONTROL_EDGE_MS;
/** Rose, the same language as an unplayable card's edge. */
export const MOMENT_ROSE = "#e8a0a8";
export const CONTROL_EDGE_SHADOW =
  `inset 0 0 0 2px ${MOMENT_ROSE}, 0 0 18px 2px ${MOMENT_ROSE}55`;

/** A leaving seat's board grey and dim (mock-up `120`). */
export const SEAT_DIM_MS = 120;
/** One board card lifting away (mock-up `120`). */
export const SEAT_LIFT_MS = 120;
/** The first card's lift delay (mock-up `80 + i * 40`). */
export const SEAT_LIFT_FIRST_MS = 80;
/** The mock-up's per-card lift stagger, kept at every board width. */
export const SEAT_LIFT_STAGGER_MS = 40;
/** How far a card rises while it fades (mock-up `-12px`). */
export const SEAT_LIFT_PX = 12;
/** The seat starts narrowing after the board dims (mock-up `220`). */
export const SEAT_REFLOW_DELAY_MS = 220;
/** The seat's narrowing and the neighbours' reflow (mock-up `160`). */
export const SEAT_REFLOW_MS = 160;
/** "Their board dims, cards lift away and the seat narrows. 380 ms." */
export const SEAT_CLOSE_TOTAL_MS = 380;
/** The eliminated tab's committed width (`max-w-[3.25rem]`), kept in the same
 *  unit as that class so a larger root font scales both together. */
export const SEAT_OUT_MARKER_WIDTH = "3.25rem";

/** An activated ability's card-sized copy travelling from its source to the
 *  stack, and the source's own dip on the same clock (mock-up `220`). */
export const ACTIVATED_ABILITY_COPY_MS = 220;
/** How far the source dips while the copy leaves (mock-up `-5px`). */
export const ACTIVATED_ABILITY_DIP_PX = 5;
/** The copy's opacity while it flies (mock-up `copy.style.opacity = .9`). */
export const ACTIVATED_ABILITY_COPY_OPACITY = 0.9;

/** A library riffle's split-and-rejoin (mock-up `260`). */
export const SHUFFLE_RIFFLE_MS = 260;
/** Each card after the first starts this much later (mock-up `12`). */
export const SHUFFLE_STAGGER_MS = 12;
/** The mock-up's split distance (`26px`) and tilt (`6deg`). */
export const SHUFFLE_RIFT_PX = 26;
export const SHUFFLE_RIFT_DEG = 6;
/** The mock-up's five-card pile. */
export const SHUFFLE_PILE_CARDS = 5;

/** The shared ease-out of the mock-up's `out` curve. */
export const MOMENT_EASE_OUT = "cubic-bezier(.22,.8,.3,1)";

export interface PhaseTiming {
  edgeMs: number;
  returnMs: number;
  totalMs: number;
}

/** A card turn's two halves at `scale` (presentation pace × category pacing). */
export function transformTiming(scale: number): PhaseTiming {
  const edgeMs = pacedMs(TRANSFORM_EDGE_MS, scale);
  const returnMs = pacedMs(TRANSFORM_RETURN_MS, scale);
  return { edgeMs, returnMs, totalMs: edgeMs + returnMs };
}

export interface SeatCloseTiming {
  dimMs: number;
  liftMs: number;
  /** Each board card's start delay, in document order. */
  liftDelaysMs: number[];
  reflowDelayMs: number;
  reflowMs: number;
  totalMs: number;
}

/**
 * The seat-close clock. Every card keeps the mock-up's 40 ms stagger; when the
 * last lift ends after the mock-up's 380 ms, the reflow waits for it and the
 * total grows, rather than shortening the stagger.
 */
export function seatCloseTiming(scale: number, cardCount: number): SeatCloseTiming {
  const count = Math.max(0, Math.floor(cardCount));
  const liftMs = pacedMs(SEAT_LIFT_MS, scale);
  const liftDelaysMs = Array.from(
    { length: count },
    (_, index) => pacedMs(SEAT_LIFT_FIRST_MS + index * SEAT_LIFT_STAGGER_MS, scale),
  );
  const lastLiftEndMs = (liftDelaysMs[liftDelaysMs.length - 1] ?? 0) + liftMs;
  const mockupTotalMs = pacedMs(SEAT_CLOSE_TOTAL_MS, scale);
  const reflowMs = pacedMs(SEAT_REFLOW_MS, scale);
  // The mock-up's own seat can overlap its last lift (three cards end at
  // 280 ms, inside the 380 ms close). Only a board whose last lift outlasts
  // that total makes the reflow and the close wait for it.
  const reflowDelayMs = Math.max(
    pacedMs(SEAT_REFLOW_DELAY_MS, scale),
    lastLiftEndMs > mockupTotalMs ? lastLiftEndMs : 0,
  );
  return {
    dimMs: pacedMs(SEAT_DIM_MS, scale),
    liftMs,
    liftDelaysMs,
    reflowDelayMs,
    reflowMs,
    totalMs: Math.max(mockupTotalMs, lastLiftEndMs, reflowDelayMs + reflowMs),
  };
}

export interface ShuffleTiming {
  durationMs: number;
  delaysMs: number[];
  totalMs: number;
}

/** The riffle's per-card starts and the beat that covers the last one. */
export function shuffleRiffleTiming(
  scale: number,
  cardCount: number = SHUFFLE_PILE_CARDS,
): ShuffleTiming {
  const count = Math.max(1, Math.floor(cardCount));
  const durationMs = pacedMs(SHUFFLE_RIFFLE_MS, scale);
  const delaysMs = Array.from(
    { length: count },
    (_, index) => pacedMs(index * SHUFFLE_STAGGER_MS, scale),
  );
  return {
    durationMs,
    delaysMs,
    totalMs: durationMs + (delaysMs[delaysMs.length - 1] ?? 0),
  };
}

/** One pile card's split: alternating sides, tilted away from the pile. */
export function shuffleRiffleOffset(index: number): { x: number; rotate: number } {
  return index % 2 === 0
    ? { x: -SHUFFLE_RIFT_PX, rotate: -SHUFFLE_RIFT_DEG }
    : { x: SHUFFLE_RIFT_PX, rotate: SHUFFLE_RIFT_DEG };
}

/** The rounded milliseconds one base duration plays at `scale`. */
export function pacedMs(baseMs: number, scale: number): number {
  return Math.max(0, Math.round(baseMs * Math.max(0, scale)));
}

/** The slice of a presentation context a moment's clock needs. */
export interface MomentClock {
  /** The Director's presentation pace (the speed preference). */
  pace: number;
  /** The whole step, already multiplied by this effect's category pacing. */
  owningStepMs: number;
}

/**
 * A moment's own clock: the presentation pace times the effect's category
 * pacing (which the step's duration already carries), never longer than the
 * step the Director owns. Zero pacing or zero pace leaves nothing to present.
 */
export function momentScale(
  clock: MomentClock,
  effectPacing: number,
  nominalMs: number,
): number {
  const scale = clock.pace * effectPacing;
  if (!(scale > 0) || nominalMs <= 0) return 0;
  if (clock.owningStepMs <= 0) return scale;
  return Math.min(scale, clock.owningStepMs / nominalMs);
}

/** The source's dip while its ability's copy sets out: still, 5 px up, still,
 *  with no fill so the committed card's own tap owns its final pose. */
export function activatedAbilityDipKeyframes(): Keyframe[] {
  return [
    { translate: "0 0" },
    { translate: `0 -${ACTIVATED_ABILITY_DIP_PX}px` },
    { translate: "0 0" },
  ];
}

/** A board edge's single rose show (mock-up `[opacity 0, 1, 0]`, 420 ms). */
export function controlEdgeKeyframes(): Keyframe[] {
  const clear = "inset 0 0 0 0 rgba(232,160,168,0)";
  return [
    { boxShadow: clear },
    { boxShadow: CONTROL_EDGE_SHADOW, offset: 0.5 },
    { boxShadow: clear },
  ];
}

