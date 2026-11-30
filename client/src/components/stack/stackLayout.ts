import { screenScale } from "../../utils/screenScale.ts";

// ─── Stack fan geometry ───
// The controller tag sits under the printed title, clear of the card's count,
// X and Next badges above it, and the whole tag must show on a covered card:
// the next card starts at the fan step, so the step is the tag's bottom edge
// plus clearance. At large card sizes the tag's percentage top grows with the
// card; a fixed step would let the next card cover its lower half.

/** The tag's top edge, under the printed title and below the cost pips. */
export const STACK_NAME_TAG_TOP = "max(26px, 10.5%)";

/** The tag's line box (`leading-4` at `text-[10px]`). */
export const STACK_NAME_TAG_HEIGHT_PX = 16;

/** Air between the tag's bottom edge and the next card. */
export const STACK_NAME_TAG_CLEARANCE_PX = 2;

/**
 * The vertical step between covered stack cards. It follows the card's own
 * height, because the tag's `10.5%` top does; at the 112x156 card floor the
 * tag ends at 42px, so every card steps at least 44px.
 */
export function stackFanStepPx(cardHeight: number): number {
  // The tag and its clearance are inside zoomed chrome; the percentage
  // offset is relative to the unzoomed card. StackDisplay tracks live resize.
  const scale = screenScale();
  const tagTop = Math.max(26 * scale, cardHeight * 0.105);
  return Math.ceil(tagTop + (STACK_NAME_TAG_HEIGHT_PX + STACK_NAME_TAG_CLEARANCE_PX) * scale);
}
