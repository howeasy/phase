import { describe, expect, it } from "vitest";

import { ZONE_THEME } from "../zoneAffordance.ts";

describe("ZONE_THEME", () => {
  it("uses the shared cyan actionability ring for every zone's castable card", () => {
    for (const theme of Object.values(ZONE_THEME)) {
      expect(theme.ring).toContain("ring-cyan-400");
      expect(theme.ring).not.toContain("ring-purple");
      expect(theme.ring).not.toContain("ring-emerald");
    }
  });

  it("keeps the zone's identity in the badge and label", () => {
    expect(ZONE_THEME.exile.badge).toContain("bg-purple-900");
    expect(ZONE_THEME.exile.label).toContain("bg-purple-700");
    expect(ZONE_THEME.graveyard.badge).toContain("bg-emerald-900");
    expect(ZONE_THEME.graveyard.label).toContain("bg-emerald-700");
    expect(ZONE_THEME.companion.badge).toContain("bg-purple-900");
  });
});
