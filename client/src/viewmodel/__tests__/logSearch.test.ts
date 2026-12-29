import { describe, expect, it } from "vitest";

import type { GameLogEntry } from "../../adapter/types";
import { filterLogEntries, segmentsToPlainText, uniqueTurns } from "../logSearch";

function entry(
  category: GameLogEntry["category"],
  text: string,
  turn = 1,
): GameLogEntry {
  return {
    seq: turn,
    turn,
    phase: "PreCombatMain",
    category,
    segments: [{ type: "Text", value: text }],
  };
}

describe("logSearch", () => {
  it("filters by query and category", () => {
    const entries = [
      entry("Combat", "deals damage"),
      entry("Life", "gains life"),
    ];
    const result = filterLogEntries(entries, {
      query: "damage",
      categories: new Set(["Combat"]),
      turn: null,
    });
    expect(result).toHaveLength(1);
    expect(segmentsToPlainText(result[0].segments)).toContain("damage");
  });

  it("finds names with double spaces or tabs as displayed in the log", () => {
    const boardNames = new Map([[0, "Alice  Bob"], [1, "Alice\tBob"], [2, "Alice Bob"]]);
    const entries: GameLogEntry[] = [0, 1, 2, 3].map((player_id) => ({
      ...entry("Stack", ""),
      seq: player_id,
      segments: [{ type: "PlayerName", value: { player_id, name: "Engine name" } }],
    }));

    for (const query of ["Alice Bob", "Alice  Bob", "Alice\tBob"]) {
      expect(filterLogEntries(entries, { query, categories: null, turn: null, boardNames }))
        .toEqual(entries.slice(0, 3));
    }
  });

  it("keeps preceding engine-authored turn context beside a search result", () => {
    const turn = {
      ...entry("Turn", "Turn 4 — Chandra", 4),
      presentation: { importance: "Context" as const, tone: "Neutral" as const, boundary: "Turn" as const, visibility: "Public" as const },
    };
    const match = entry("Combat", "Balduvian Bears attacks Chandra", 4);

    expect(filterLogEntries([turn, match], { query: "Balduvian", categories: null, turn: null })).toEqual([
      turn,
      match,
    ]);
  });

  it("does not expose pregame turn zero as a turn filter", () => {
    const turns = uniqueTurns([entry("Game", "setup", 0), entry("Stack", "cast", 1)]);
    expect(turns).toEqual([1]);
  });
});
