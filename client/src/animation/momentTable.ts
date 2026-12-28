import type { ParseKeys } from "i18next";

import type { GameEvent, GameState, PlayerId } from "../adapter/types.ts";

export const MOMENT_KINDS = ["monarch", "initiative"] as const;
export type Moment = (typeof MOMENT_KINDS)[number];

/** Designation provenance for a board read ahead of its queued publication.
 * The publication still owns the original delivery and general presentation. */
export interface AdvancedMomentReceipt {
  events: readonly GameEvent[];
  presented: ReadonlySet<GameEvent>;
  announced: readonly GameEvent[];
}

interface MomentSpec {
  event: "MonarchChanged" | "InitiativeTaken";
  art: { glyph: string; token: Moment };
  word: ParseKeys<"game">;
  color: string;
  home: { designation: Moment };
  holder(state: GameState): PlayerId | null;
}

export const MOMENTS: Record<Moment, MomentSpec> = {
  monarch: {
    event: "MonarchChanged",
    art: { glyph: "👑", token: "monarch" },
    word: "badges.monarch",
    color: "#fbbf24",
    home: { designation: "monarch" },
    holder: (state) => state.monarch ?? null,
  },
  initiative: {
    event: "InitiativeTaken",
    art: { glyph: "🛡", token: "initiative" },
    word: "badges.initiative",
    color: "#22d3ee",
    home: { designation: "initiative" },
    holder: (state) => state.initiative ?? null,
  },
};
