import { describe, expect, it } from "vitest";

import { MOMENT_KINDS, MOMENTS } from "../momentTable.ts";

describe("the moment table", () => {
  it("gives every moment art, a word, a colour and an explicit home-badge choice", () => {
    expect(Object.keys(MOMENTS).sort()).toEqual([...MOMENT_KINDS].sort());
    for (const kind of MOMENT_KINDS) {
      const spec = MOMENTS[kind];
      expect(spec, `${kind} is missing`).toBeDefined();
      expect(spec.art?.glyph, `${kind} has no art`).toBeTruthy();
      expect(spec.word, `${kind} has no word`).toBeTruthy();
      expect(spec.color, `${kind} has no colour`).toBeTruthy();
      expect(spec, `${kind} chooses no home badge`).toHaveProperty("home");
      expect(spec.home === null || typeof spec.home?.designation === "string", `${kind} home badge`).toBe(true);
    }
  });
});
