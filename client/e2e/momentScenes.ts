// The board and the way to it for every row of client/src/animation/momentTable.ts, in one module a film spec can
// import too. Every scene starts from real printed cards (whole, from the engine's committed export) and reaches its
// event by resolving a spell and its trigger through the shipped UI in the real engine.
import { readFileSync } from "node:fs";

import { MOMENT_KINDS, MOMENTS } from "../src/animation/momentTable";
import { boardState, type BoardScene, type Json } from "./bigMomentsState";
import type { SaveArt } from "./phoneLayoutState";

/** One row's scene: the staged board, how to load it, and what the row promises. */
export interface MomentScene {
  /** The row in client/src/animation/momentTable.ts this scene reaches. */
  kind: string;
  /** The film spec's name for the scene. */
  name: string;
  /** The seat whose badge the cue lands in. */
  slot: number;
  /** The board staged for the event, in the film spec's scene shape. */
  board: BoardScene;
  /** The serialized engine state loaded through Load Game State. */
  state: Json;
  /** The scene transfers a designation from another seat. */
  incomingFlight?: boolean;
  /** Accessible name of the trigger to resolve after the spell. */
  followUp?: RegExp;
}

function staged(kind: string, name: string, slot: number, board: BoardScene, extra: Partial<MomentScene> = {}): MomentScene {
  return { kind, name, slot, board, state: boardState(board), ...extra };
}

/** One scene per row of the moment table, keyed by the row's name. */
export const MOMENT_SCENES: Record<string, MomentScene> = {
  // monarch-you: seat 0 resolves Court of Cunning and becomes the monarch.
  monarch: staged("monarch", "monarch-you", 0, { seats: 2, stack: [0, "court of cunning"] }, { followUp: /^Court of Cunning,/ }),
  // initiative-you: seat 3 holds the initiative; seat 0 resolves Seasoned Dungeoneer and takes it.
  initiative: staged("initiative", "initiative-you", 0, {
    seats: 4, stack: [0, "seasoned dungeoneer"], extra: { initiative: 3 },
  }, { incomingFlight: true, followUp: /^Seasoned Dungeoneer,/ }),
};

/** The same rows reached by an opponent resolving their spell on the viewer's turn. */
export const PHONE_OPPONENT_SCENES = [
  staged("initiative", "two-seat initiative", 1, {
    seats: 2, stack: [1, "seasoned dungeoneer"], extra: { initiative: 0 },
  }, { incomingFlight: true, followUp: /^Seasoned Dungeoneer,/ }),
  staged("monarch", "three-seat monarch", 2, { seats: 3, stack: [2, "court of cunning"] }, {
    followUp: /^Court of Cunning,/,
  }),
  staged("initiative", "four-seat initiative", 3, {
    seats: 4, stack: [3, "seasoned dungeoneer"], extra: { initiative: 0 },
  }, { incomingFlight: true, followUp: /^Seasoned Dungeoneer,/ }),
  staged("monarch", "four-seat monarch", 3, { seats: 4, stack: [3, "court of cunning"] }, {
    followUp: /^Court of Cunning,/,
  }),
];

export interface TableRow {
  kind: string;
  wordKey: string;
  token: string;
  designation: string;
}

export const MOMENT_ROWS: TableRow[] = MOMENT_KINDS.map((kind) => {
  const { word, art, home } = MOMENTS[kind];
  return { kind, wordKey: word, token: art.token, designation: home.designation };
});

const CDN = "https://cards.scryfall.io/moments/art_crop/";

/** The picture each designation token resolves to in the art mocks below. */
export const MOMENT_ART_URLS: Record<string, string> = {
  monarch: `${CDN}monarch.png`,
  initiative: `${CDN}initiative.png`,
};

function tokenEntry(id: string, name: string, faces: [faceName: string, url: string][]) {
  return {
    oracle_id: id, name, mana_cost: "", cmc: 0, type_line: "",
    layout: faces.length > 1 ? "double_faced_token" : "normal",
    face_names: faces.map(([faceName]) => faceName.toLowerCase()), colors: [], color_identity: [], keywords: [],
    faces: faces.map(([, url]) => ({ normal: url, art_crop: url })),
  };
}

/**
 * The designation token lookups the game resolves through, served with the board: single-face tokens by name in
 * scryfall-data.json, double-faced tokens by printing id and face in scryfall-token-images.json.
 */
export const MOMENT_ART: SaveArt = {
  scryfallData: {
    "token:the monarch": tokenEntry("monarch", "The Monarch", [["the monarch", MOMENT_ART_URLS.monarch]]),
  },
  tokenImages: {
    "scryfall:2c65185b-6cf0-451d-985e-56aa45d9a57d": tokenEntry("undercity", "Undercity // The Initiative", [
      ["undercity", MOMENT_ART_URLS.initiative], ["the initiative", MOMENT_ART_URLS.initiative],
    ]),
  },
};

const GAME_STRINGS = JSON.parse(
  readFileSync(new URL("../src/i18n/locales/en/game.json", import.meta.url), "utf8"),
) as { badges: Record<string, string | undefined> };

export interface MomentExpectation {
  word: string;
  picture: string;
  designation: string;
}

export function expectationOf(row: TableRow): MomentExpectation {
  const word = GAME_STRINGS.badges[row.wordKey.replace(/^badges\./, "")];
  if (typeof word !== "string") throw new Error(`no game string "${row.wordKey}"`);
  const picture = MOMENT_ART_URLS[row.token];
  if (!picture) throw new Error(`no token art mock for "${row.token}"`);
  return { word, picture, designation: row.designation };
}
