import { describe, expect, it } from "vitest";

import { creatureCardHeightBounds } from "../BattlefieldRow.tsx";
import { fitBattlefieldLines } from "../boardSizing.ts";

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

describe("fitBattlefieldLines", () => {
  it("breaks before two tall groups instead of averaging them across two lines", () => {
    const items = [0.25, 1, 1].map(heightFactor => ({
      heightFactor, widthFactor: 1, extraHeight: 0, extraWidth: 0,
    }));
    expect(fitBattlefieldLines(items, 168, 112, 80, 80, 8, 12))
      .toEqual({ height: 80, paintedHeight: 112, ends: [1, 3] });
  });

  it("does not fit a stagger or a badge by shrinking through the opponent floor", () => {
    const pile = [{ widthFactor: 1, heightFactor: 1, extraWidth: 20, extraHeight: 8 }];
    expect(fitBattlefieldLines(pile, 99, 88, 100, 80, 8, 12)).toBeNull();
    expect(fitBattlefieldLines(pile, 100, 87, 100, 80, 8, 12)).toBeNull();
    expect(fitBattlefieldLines(pile, 100, 88, 100, 80, 8, 12)?.height).toBe(80);
  });
});
