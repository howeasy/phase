import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { KEYWORD_ICONS, keywordIcon, keywordQualifier } from "../keywordIcons";

const rust = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../crates/phase-ast/src/types/keywords.rs"), "utf8");
const body = rust.split("pub enum Keyword {")[1].split("\n}")[0];
const variants = [...body.matchAll(/^ {4}([A-Z][A-Za-z0-9_]*)(?:,|\(| \{)/gm)].map((match) => match[1]);
const require = createRequire(import.meta.url);
const manaCss = readFileSync(require.resolve("mana-font/css/mana.css"), "utf8");

describe("keyword icon wire coverage", () => {
  it("has an explicit icon for every engine Keyword variant, including payload variants", () => {
    // Deliberately reads the authority, not a duplicated snapshot of its names.
    expect(Object.keys(KEYWORD_ICONS).sort()).toEqual(variants.sort());
    for (const variant of variants) {
      if (variant !== "Unknown") expect(keywordIcon(variant), variant).not.toBe(KEYWORD_ICONS.Unknown);
    }
  });

  it("gives each wire variant its own silhouette or a marked family glyph", () => {
    const seen = new Map<string, string>();
    for (const [variant, spec] of Object.entries(KEYWORD_ICONS)) {
      const signature = JSON.stringify([spec.font, spec.path, spec.mark]);
      expect(seen.get(signature), `${variant} shares an unmarked icon with ${seen.get(signature)}`).toBeUndefined();
      seen.set(signature, variant);
      expect(Boolean(spec.font) !== Boolean(spec.path), variant).toBe(true);
      if (spec.font) expect(manaCss, variant).toMatch(new RegExp(`\\.${spec.font}(?![\\w-])`));
      if (spec.path) expect(spec.path, variant).toMatch(/^M|^m/);
    }
  });

  it("distinguishes landwalk and protection qualities without relying on color", () => {
    const lands = ["Plains", "Island", "Swamp", "Mountain", "Forest", "Snow"];
    expect(new Set(lands.map((land) => keywordQualifier({ Landwalk: land }).path)).size).toBe(lands.length);
    const colors = ["White", "Blue", "Black", "Red", "Green"];
    expect(new Set(colors.map((color) => keywordQualifier({ Protection: { Color: color } }).path)).size).toBe(colors.length);
    expect(keywordQualifier({ HexproofFrom: { type: "Color", data: "Red" } })).toEqual(keywordQualifier({ Protection: { Color: "Red" } }));
    expect(keywordQualifier({ Protection: "Everything" }).path).not.toBe(keywordQualifier({ Protection: "ChosenPlayer" }).path);
  });

  it("keeps the family base but marks numeric and cost parameters", () => {
    expect(keywordIcon({ Crew: { power: 2 } })).toBe(keywordIcon({ Crew: { power: 3 } }));
    expect(keywordQualifier({ Crew: { power: 2 } }).text).toBe("2");
    expect(keywordQualifier({ Crew: { power: 3 } }).text).toBe("3");
    const ward = (color: string) => ({ Ward: { type: "Mana", data: { type: "Cost", generic: 0, shards: [color] } } });
    expect(keywordQualifier(ward("Red"))).not.toEqual(keywordQualifier(ward("Green")));
  });
});
