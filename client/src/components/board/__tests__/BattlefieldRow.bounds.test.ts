import { describe, expect, it } from "vitest";

import { creatureCardHeightBounds } from "../BattlefieldRow.tsx";

/**
 * Upstream creature sizing (owner review 2026-11-29 reversed the slim bar's
 * 104/76 owner caps): every board uses the same readable floor and the same
 * 150px (90px compact-height) ceiling.
 */
describe("creatureCardHeightBounds", () => {
  it("keeps upstream's desktop bounds on every board", () => {
    expect(creatureCardHeightBounds(false, false)).toEqual({ min: 80, max: 150 });
  });

  it("keeps compact height at its 56/90 bounds", () => {
    expect(creatureCardHeightBounds(true, false)).toEqual({ min: 56, max: 90 });
  });

  it("drops only the split-pane floor, never the ceiling", () => {
    expect(creatureCardHeightBounds(false, true)).toEqual({ min: 44, max: 150 });
    expect(creatureCardHeightBounds(true, true)).toEqual({ min: 44, max: 90 });
  });

  it("never lets the readable minimum exceed the max", () => {
    for (const compact of [false, true]) {
      for (const split of [false, true]) {
        const { min, max } = creatureCardHeightBounds(compact, split);
        expect(min).toBeLessThanOrEqual(max);
      }
    }
  });
});
