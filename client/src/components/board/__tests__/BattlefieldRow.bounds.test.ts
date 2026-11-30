import { describe, expect, it } from "vitest";

import { creatureCardHeightBounds } from "../BattlefieldRow.tsx";
import { creatureHeightDemand, fitBattlefieldLines, getStackCardSize } from "../boardSizing.ts";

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

describe("creatureHeightDemand", () => {
  it("never lets a larger preference shrink an opponent's request", () => {
    const focused = [0.8, 1, 1.25].map(p =>
      creatureHeightDemand(289, p, { opponent: true, splitOverview: false }));
    expect(focused).toEqual([289, 289, 361.25]);
    expect(focused[0]).toBeLessThanOrEqual(focused[1]);
    expect(focused[1]).toBeLessThanOrEqual(focused[2]);

    const split = [0.8, 1, 1.25].map(p =>
      creatureHeightDemand(289, p, { opponent: true, splitOverview: true }));
    expect(split[0]).toBeCloseTo(289);
    expect(split[1]).toBeCloseTo(361.25);
    expect(split[2]).toBeCloseTo(451.5625);
  });

  it("keeps the owner's board proportional to the preference", () => {
    expect(creatureHeightDemand(150, 0.8, { opponent: false, splitOverview: false })).toBeCloseTo(120);
    expect(creatureHeightDemand(150, 1, { opponent: false, splitOverview: false })).toBe(150);
    expect(creatureHeightDemand(150, 1.25, { opponent: false, splitOverview: false })).toBe(187.5);
  });
});

describe("getStackCardSize", () => {
  it("scales the shipped 240×335 face instead of plateauing past 1080p", () => {
    expect(getStackCardSize(1)).toMatchObject({ width: 240, height: 335 });
    expect(getStackCardSize(1, 1400 / 1080)).toMatchObject({ width: 311, height: 434 });
    expect(getStackCardSize(1, 2080 / 1080)).toMatchObject({ width: 462, height: 645 });
    expect(getStackCardSize(1, 2)).toMatchObject({ width: 480, height: 670 });
  });

  it("keeps the shipped deep-stack shrink at widget scale 1", () => {
    expect(getStackCardSize(2)).toMatchObject({ width: 204, height: 285 });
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
