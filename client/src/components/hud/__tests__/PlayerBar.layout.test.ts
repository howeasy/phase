import { describe, expect, it } from "vitest";

import {
  nextBarLayout,
  type PlayerBarLayout,
} from "../PlayerBar.tsx";

/**
 * The bar's descent is one step per measurement pass. The order is the brief's:
 * give the ten tiles' room back first, and only hide the plate's content when
 * the narrower row still does not fit.
 */
describe("PlayerBar measured layout ladder", () => {
  it("keeps the arrangement it is in while its measured row fits", () => {
    const arrangements: PlayerBarLayout[] = ["full", "snug", "compact", "collapsed"];
    for (const arrangement of arrangements) {
      expect(nextBarLayout(arrangement, false)).toBe(arrangement);
    }
  });

  it("degrades one arrangement at a time and stays at the floor", () => {
    expect(nextBarLayout("full", true)).toBe("snug");
    expect(nextBarLayout("snug", true)).toBe("compact");
    expect(nextBarLayout("compact", true)).toBe("collapsed");
    expect(nextBarLayout("collapsed", true)).toBe("collapsed");
  });

  it("re-enters the widest arrangement when the content shrinks", () => {
    // Spending mana or losing a badge must let the wider row come back; the
    // next measurement pass degrades it again if it still does not fit.
    expect(nextBarLayout("collapsed", false, true)).toBe("full");
    expect(nextBarLayout("compact", true, true)).toBe("full");
    expect(nextBarLayout("full", false, true)).toBe("full");
  });
});
