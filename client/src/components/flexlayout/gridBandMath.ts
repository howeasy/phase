/** Leave a usable hand band and a positive battlefield remainder. */
const MIN_PCT = 6;
const MAX_PCT = 35;
/** Within this many px of the default band height, a resize snaps back to it. */
const SNAP_BAND_PX = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Convert the drag delta from CSS pixels into a share of the current grid. */
export function resizeBand(
  current: number, deltaPx: number, gridHeight: number, snapToDefault?: number,
): number {
  if (!(gridHeight > 0)) return current;
  const next = clamp(current + deltaPx * 100 / gridHeight, MIN_PCT, MAX_PCT);
  if (snapToDefault !== undefined && Math.abs(next - snapToDefault) * gridHeight / 100 < SNAP_BAND_PX) {
    return snapToDefault;
  }
  return Math.round(next * 10) / 10;
}

/**
 * Pure lands↔support split math: given the absolute pointer X and the left/right
 * viewport bounds of the combined two-column region, return lands' share (0..1).
 * Drift-free — derived from the pointer's absolute position rather than an
 * accumulated delta. The store applies the safety clamp; a degenerate region
 * (right ≤ left) falls back to an even split.
 */
export function ratioFromPointerX(pointerX: number, left: number, right: number): number {
  if (right <= left) return 0.5;
  return (pointerX - left) / (right - left);
}
