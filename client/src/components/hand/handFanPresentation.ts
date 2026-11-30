import type { CSSProperties } from "react";

import { fanGeometry, spreadFactor } from "../card/fanGeometry.ts";
import type { FanGeometry } from "../card/fanGeometry.ts";

/** The fan's available content width, also copied to draw-slot probes. */
const HAND_FAN_WIDTH_BUDGET = "var(--hand-fan-width-budget, 92vw)";

/** Resting cards sit mostly below the viewport edge, matching Arena's shallow
 *  bottom ribbon while leaving the battlefield vertically unobstructed. */
export const HAND_FAN_RESTING_Y = 48;
export const HAND_FAN_HOVER_Y = 38;
export const HAND_CARD_HEIGHT_SCALE = 1.4;
export const OPPONENT_CARD_SCALE = 9 * 7 / 75;
const COMPACT_HEIGHT_VERTICAL_SCALE = 0.5;
/** Keep the mirrored ribbon proportional to the opponent/local width ratio. */
export const OPPONENT_HAND_VERTICAL_SCALE = 9 / 16;

export interface HandFanVerticalMetrics {
  arcScale: number;
  hoverY: number;
  restingY: number;
}

/** Short landscape viewports shrink cards to 75% of their normal size. Scale
 *  the fan's vertical offsets with them so the same proportional amount of each
 *  card remains visible instead of fixed pixel offsets swallowing the card. */
export function handFanVerticalMetrics(
  isCompactHeight: boolean,
  cardScale = 1,
): HandFanVerticalMetrics {
  const viewportScale = isCompactHeight ? COMPACT_HEIGHT_VERTICAL_SCALE : 1;
  const scale = viewportScale * cardScale;
  return {
    arcScale: scale,
    hoverY: HAND_FAN_HOVER_Y * scale,
    restingY: HAND_FAN_RESTING_Y * scale,
  };
}

/** One authoritative wide, shallow geometry profile for both player and
 *  opponent hands on every viewport. Mobile still uses its drawer for the
 *  local player's interaction surface. */
export function handFanGeometry(
  totalCards: number,
  cardWidthVar = "--hand-card-w",
  verticalScale = 1,
) {
  const geometry = fanGeometry(totalCards, cardWidthVar, "wide");
  // The same overlap profile determines both the painted row and its width cap.
  return {
    ...geometry,
    arc: (index: number) => geometry.arc(index) * verticalScale,
  };
}

/** Each wing/companion starts with one un-overlapped card. Budget those
 * seams as well as the ordinary fan steps. */
export function playerHandFanSizingStyle(totalCards: number, sections = 1): CSSProperties {
  const spread = spreadFactor(totalCards, "wide");
  const step = totalCards > 1 ? (spread - 1) / (totalCards - 1) : 1;
  const slots = spread + Math.max(0, sections - 1) * (1 - step);
  const widthCap = `calc(${HAND_FAN_WIDTH_BUDGET} / ${slots.toFixed(4)})`;
  return {
    "--hand-card-w": `min(calc(var(--card-w) * var(--hand-card-scale)), ${widthCap})`,
    "--hand-card-h": `calc(var(--hand-card-w) * ${HAND_CARD_HEIGHT_SCALE})`,
  } as CSSProperties;
}

/** The mirrored opponent surface's card size, in the same custom properties
 *  its fan measures with. Sized by the base card, not the hand's responsive
 *  budget. */
export function opponentHandFanSizingStyle(cards: number): CSSProperties {
  return {
    "--opponent-hand-card-w": `min(calc(var(--card-w) * ${OPPONENT_CARD_SCALE}), calc(var(--opponent-fan-budget, 92vw) / ${spreadFactor(cards, "wide")}))`,
    "--opponent-hand-card-h": `calc(var(--opponent-hand-card-w) * ${HAND_CARD_HEIGHT_SCALE})`,
  } as CSSProperties;
}

/** The inline `margin-left` for the hand's card at `handIndex`: the first card
 *  of the hand section keeps a seam, every later card tucks under its
 *  predecessor by the fan's overlap. One rule for the rendered cards and for
 *  the probes that measure a draw's committed slot. */
export function handCardMarginLeft(handIndex: number, fan: FanGeometry): string | number {
  return handIndex === 0 ? 0 : fan.overlap;
}
