import { describe, expect, it } from "vitest";

import { keepHeldOutsets } from "../BattlefieldRow.tsx";

const rest = { left: 0, right: 2, top: 4, bottom: 0 };
const lifted = { left: 6, right: 14, top: 22, bottom: 8 };

describe("keepHeldOutsets", () => {
  it("keeps a hovered group's resting outsets while others follow the measurement", () => {
    const settled = keepHeldOutsets(new Map([[1, rest], [2, rest]]), new Map([[1, lifted], [2, lifted]]), new Set([1]));
    expect(settled.get(1)).toEqual(rest);
    expect(settled.get(2)).toEqual(lifted);
  });

  it("adds nothing for a hovered group that had no outsets at rest", () => {
    const settled = keepHeldOutsets(new Map(), new Map([[1, lifted]]), new Set([1]));
    expect(settled.has(1)).toBe(false);
  });

  it("follows the measurement again once the pointer leaves", () => {
    const settled = keepHeldOutsets(new Map([[1, rest]]), new Map([[1, lifted]]), new Set());
    expect(settled.get(1)).toEqual(lifted);
  });
});
