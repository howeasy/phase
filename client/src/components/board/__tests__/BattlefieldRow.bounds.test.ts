import { describe, expect, it } from "vitest";

import { creatureCardHeightBounds } from "../BattlefieldRow.tsx";

/**
 * Owner-scoped creature caps (mock-up `size: 'small'`): 104px on the local
 * board, 76px on an opponent's, and compact height keeps the smaller of 90 and
 * the cap. The readable minimum must never exceed the cap.
 */
describe("creatureCardHeightBounds", () => {
  it("caps the local board at 104 and an opponent's at 76", () => {
    expect(creatureCardHeightBounds("local", false, false)).toEqual({ min: 80, max: 104 });
    expect(creatureCardHeightBounds("opponent", false, false)).toEqual({ min: 76, max: 76 });
  });

  it("keeps the smaller of 90 and the owner cap on compact height", () => {
    expect(creatureCardHeightBounds("local", true, false).max).toBe(90);
    expect(creatureCardHeightBounds("opponent", true, false).max).toBe(76);
  });

  it("never lets the readable minimum exceed the max", () => {
    for (const side of ["local", "opponent"] as const) {
      for (const compact of [false, true]) {
        for (const split of [false, true]) {
          const { min, max } = creatureCardHeightBounds(side, compact, split);
          expect(min).toBeLessThanOrEqual(max);
        }
      }
    }
  });

  it("keeps the split-pane floor below the cap", () => {
    expect(creatureCardHeightBounds("opponent", false, true)).toEqual({ min: 44, max: 76 });
  });
});
