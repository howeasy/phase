import { describe, expect, it } from "vitest";

import { ratioFromPointerX, resizeBand } from "../gridBandMath.ts";

const VH = 1000; // round viewport height for easy arithmetic

describe("resizeBand", () => {
  it("converts a drag at the current grid height, not the saved monitor height", () => {
    expect(resizeBand(12, 50, VH)).toBe(17);
    expect(resizeBand(18, -50, VH * 2)).toBe(15.5);
  });

  it("preserves the battlefield and the hand at the drag endpoints", () => {
    expect(resizeBand(12, -500, VH)).toBe(6);
    expect(resizeBand(18, 5000, VH)).toBe(35);
  });

  it("snaps near home but ignores an unmeasurable grid", () => {
    expect(resizeBand(20, -12, VH, 18)).toBe(18);
    expect(resizeBand(20, -42, VH, 18)).toBe(15.8);
    expect(resizeBand(20, -42, 0)).toBe(20);
    expect(resizeBand(20, -42, NaN)).toBe(20);
  });
});

describe("ratioFromPointerX", () => {
  it("returns lands' share from the pointer position in the region", () => {
    // Region [200, 1000]: a pointer at 600 is exactly halfway.
    expect(ratioFromPointerX(600, 200, 1000)).toBeCloseTo(0.5, 5);
    // Three-quarters across ⇒ lands take 0.75 (support 0.25).
    expect(ratioFromPointerX(800, 200, 1000)).toBeCloseTo(0.75, 5);
  });

  it("is drift-free (depends only on absolute position, not a delta)", () => {
    // Same pointer X always yields the same ratio regardless of call history.
    expect(ratioFromPointerX(450, 200, 1000)).toEqual(ratioFromPointerX(450, 200, 1000));
  });

  it("falls back to an even split for a degenerate region", () => {
    expect(ratioFromPointerX(500, 600, 600)).toBe(0.5);
    expect(ratioFromPointerX(500, 700, 600)).toBe(0.5);
  });
});
