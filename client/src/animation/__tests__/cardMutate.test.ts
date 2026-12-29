import { describe, expect, it } from "vitest";

import { mutateCardSize, mutateFlightFrame } from "../cardMutate.ts";

const stack = { x: 760, y: 120, w: 80, h: 112, angleDeg: 0 };
const tapped = { x: 180, y: 346, w: 128, h: 88, angleDeg: 90 };
const { width, height } = mutateCardSize(stack);

function pose(transform: string) {
  const [left, top, angle, scale] = transform.match(/-?[\d.]+/g)!.map(Number);
  return { x: left + width / 2, y: top + height / 2, angle, scale };
}

describe("mutate flight", () => {
  it("centres on the stack at takeoff and crops to the tapped tile when landing over it", () => {
    const takeoff = mutateFlightFrame(stack, tapped, 0, true, []);
    expect(pose(takeoff.transform)).toEqual({ x: stack.x, y: stack.y, angle: 0, scale: 1 });
    expect(takeoff.cardClip).toBe("");
    const landing = mutateFlightFrame(stack, tapped, 1, true, []);
    const { x, y, angle, scale } = pose(landing.transform);
    expect(x).toBeCloseTo(tapped.x);
    expect(y).toBeCloseTo(tapped.y);
    expect(angle).toBe(90);
    const cut = Number.parseFloat(landing.cardClip.slice("inset(".length));
    expect(cut).toBeGreaterThan(0);
    expect((height - 2 * cut) * scale).toBeCloseTo(tapped.h * 1.08);
  });

  it("fades the shadow and fits all of a card underneath its creature", () => {
    const cover = [{ ...tapped, radius: 6 }];
    const approach = mutateFlightFrame(stack, tapped, 0.6, false, cover);
    const halfwayIn = mutateFlightFrame(stack, tapped, 0.85, false, cover);
    const inside = mutateFlightFrame(stack, tapped, 1, false, cover);
    expect(approach.shadow).toBe(""); // use the flight's full-strength CSS shadow
    const alpha = Number(halfwayIn.shadow.split("/ ")[1].slice(0, -1));
    expect(alpha).toBeCloseTo(0.275);
    expect(inside.shadow).toMatch(/\/ 0\)$/);
    expect(inside.cardClip).toBe("");
    const { x, y, angle, scale } = pose(inside.transform);
    expect(x).toBeCloseTo(tapped.x);
    expect(y).toBeCloseTo(tapped.y);
    expect(angle).toBe(tapped.angleDeg);
    expect(width * scale).toBeLessThan(tapped.w);
    expect(height * scale).toBeCloseTo(tapped.h);
  });
});
