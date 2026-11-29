import { describe, expect, it } from "vitest";
import { getArcPath, trimArrowEndpoints } from "../arcPath";

describe("getArcPath", () => {
  it("draws a quadratic arc between two distinct points with a finite control point", () => {
    const d = getArcPath({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(d.startsWith("M 0 0 Q ")).toBe(true);
    expect(d.endsWith("100 0")).toBe(true);
    // Every coordinate in the path must be a finite number (no NaN/Infinity).
    for (const n of d.match(/-?\d+(?:\.\d+)?|NaN|Infinity/g) ?? []) {
      expect(Number.isFinite(Number(n))).toBe(true);
    }
  });

  it("does not emit NaN when the endpoints are coincident (dist === 0)", () => {
    // A self-target or two anchors overlapping mid-layout gives from === to. The
    // perpendicular unit vector -dy/dist is 0/0 = NaN without a guard, which would
    // produce an invalid SVG `d` like "M 100 100 Q NaN NaN 100 100".
    const d = getArcPath({ x: 100, y: 100 }, { x: 100, y: 100 });
    expect(d).not.toContain("NaN");
    expect(d).toBe("M 100 100 L 100 100");
  });
});

describe("trimArrowEndpoints", () => {
  const gap = 6;

  it("connects the facing edges of two separated boxes, a gap short of each", () => {
    // Side by side: the line leaves the source's right edge and stops `gap`
    // before the target's left edge, so the notched head stays in front.
    const endpoints = trimArrowEndpoints(
      { left: 0, top: 0, width: 20, height: 20 },
      { left: 100, top: 0, width: 20, height: 20 },
    );
    expect(endpoints.from).toEqual({ x: 10 + 10 + gap, y: 10 });
    expect(endpoints.to).toEqual({ x: 110 - 10 - gap, y: 10 });
  });

  it("shrinks the gap instead of letting the ends cross on nearly touching boxes", () => {
    // Only 3px separate the facing edges; two full gaps would invert the arc.
    const endpoints = trimArrowEndpoints(
      { left: 0, top: 0, width: 20, height: 20 },
      { left: 23, top: 0, width: 20, height: 20 },
    );
    expect(endpoints.from.x).toBeCloseTo(20.5, 6);
    expect(endpoints.to.x).toBeCloseTo(22.5, 6);
    expect(endpoints.from.x).toBeLessThan(endpoints.to.x);
  });

  it("keeps the centres when the boxes overlap, rather than swapping the ends", () => {
    const endpoints = trimArrowEndpoints(
      { left: 0, top: 0, width: 100, height: 100 },
      { left: 20, top: 20, width: 100, height: 100 },
    );
    expect(endpoints.from).toEqual({ x: 50, y: 50 });
    expect(endpoints.to).toEqual({ x: 70, y: 70 });
  });

  it("keeps a coincident pair at its centre instead of emitting a reversed span", () => {
    const box = { left: 10, top: 20, width: 40, height: 60 };
    expect(trimArrowEndpoints(box, box)).toEqual({
      from: { x: 30, y: 50 },
      to: { x: 30, y: 50 },
    });
  });
});
