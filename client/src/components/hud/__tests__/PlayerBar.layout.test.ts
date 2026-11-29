import { describe, expect, it } from "vitest";

import { nextBarLayout, type PlayerBarLayout } from "../PlayerBar.tsx";

/**
 * The bar's descent is one step per measurement pass. The order is the brief's:
 * give the ten tiles' room back first, and only hide the plate's content when
 * the narrower row still does not fit.
 */
describe("PlayerBar measured layout ladder", () => {
  it("keeps the arrangement it is in while its measured row fits", () => {
    const arrangements: PlayerBarLayout[] = ["full", "compact", "collapsed"];
    for (const arrangement of arrangements) {
      expect(nextBarLayout(arrangement, false)).toBe(arrangement);
    }
  });

  it("degrades one arrangement at a time and never comes back without a resize", () => {
    expect(nextBarLayout("full", true)).toBe("compact");
    expect(nextBarLayout("compact", true)).toBe("collapsed");
    expect(nextBarLayout("collapsed", true)).toBe("collapsed");
  });
});
