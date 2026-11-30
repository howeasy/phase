import { describe, expect, it } from "vitest";

import { batchDelayMs, batchGapMs, batchRunMs } from "../batchTiming.ts";

describe("batch timing", () => {
  it("keeps the base stagger however large the batch is", () => {
    expect(batchGapMs(80, 1)).toBe(80);
    expect(batchDelayMs(80, { index: 2 }, 1)).toBe(160);
    expect(batchDelayMs(80, { index: 23 }, 1)).toBe(1840);
  });

  it("scales the gap with the presentation pace and never compresses it", () => {
    expect(batchGapMs(80, 0.5)).toBe(40);
    expect(batchDelayMs(80, { index: 23 }, 0.5)).toBeCloseTo(920, 6);
    expect(batchDelayMs(80, { index: 23 }, 2)).toBeCloseTo(3680, 6);
  });

  it("collapses at speed 0", () => {
    expect(batchGapMs(80, 0)).toBe(0);
    expect(batchDelayMs(80, { index: 23 }, 0)).toBe(0);
  });

  it("leaves a batch's first movement at once and covers its last in full", () => {
    expect(batchDelayMs(80, { index: 0 }, 1)).toBe(0);
    // 24 cards: the last leaves at 23 gaps, then flies its whole duration.
    expect(batchRunMs(80, 24, 350)).toBe(23 * 80 + 350);
    expect(batchRunMs(80, 1, 350)).toBe(350);
  });
});
