/** One movement's place in the step's batch of movements. */
export interface BatchTiming {
  /** This movement's place in its step's batch, from 0. */
  index: number;
  /** How far into its step this movement was presented, when later than the
   *  step's start: a fallback that first waited for something else. Its
   *  schedule still counts from the step's start. */
  elapsedMs?: number;
}

/** The gap between consecutive movements of one batch: always the base
 *  stagger at this presentation scale. The step is lengthened to cover the last
 *  movement, so a large batch never shortens the gap. A batch of one leaves at
 *  once. */
export function batchGapMs(baseStaggerMs: number, timeScale: number): number {
  return Math.max(0, baseStaggerMs * timeScale);
}

/** When a movement leaves after its step starts, at `timeScale`. One batch's
 *  movements are the only thing that staggers them, so this is the single
 *  authority for their delays, whichever presenter shows them. */
export function batchDelayMs(
  baseStaggerMs: number,
  timing: BatchTiming,
  timeScale: number,
): number {
  return Math.max(0, timing.index) * batchGapMs(baseStaggerMs, timeScale);
}

/** How long a batch of `size` movements occupies from the step's start: every
 *  movement keeps the base gap, and the last one runs its whole duration. The
 *  step still uses this so nothing is cut off at commit. */
export function batchRunMs(baseStaggerMs: number, size: number, movementMs: number): number {
  return Math.max(0, size - 1) * Math.max(0, baseStaggerMs) + Math.max(0, movementMs);
}
