// The board and the way to it for every row of client/src/animation/momentTable.ts, in one module a film spec can
// import too. Every scene starts from real printed cards (whole, from the engine's committed export) and reaches its
// event by casting a spell, activating an ability or resolving a spell through the shipped UI in the real engine.
import { readFileSync } from "node:fs";

import { BIG_MOMENT_BOARDS, boardState, type BoardScene, type Json } from "./bigMomentsState";
import type { SaveArt } from "./phoneLayoutState";

export type MomentLanding = "glide" | "fade" | "glow";

/** One row's scene: the staged board, how to load it, and what the row promises. */
export interface MomentScene {
  /** The row in client/src/animation/momentTable.ts this scene reaches. */
  kind: string;
  /** The film spec's name for the scene. */
  name: string;
  /** Whose cue it is: a seat's plate, or the table. */
  slot: number | "table";
  /** The board staged for the event, in the film spec's scene shape. */
  board: BoardScene;
  /** The serialized engine state loaded through Load Game State. */
  state: Json;
  /** The Ring's level the word and badge show; only the Ring has one. */
  level?: number;
  /** The speed the badge shows after the cue; only the speed rows have one. */
  badgeValue?: number;
  /** The row's home badge is new to its seat, so the cue keeps it hidden until the emblem lands. */
  badgeNew: boolean;
  /** The scene transfers a designation from another seat. */
  incomingFlight?: boolean;
  /** Accessible name of the trigger to resolve after the spell. */
  followUp?: RegExp;
}

function staged(kind: string, name: string, slot: number | "table", board: BoardScene, extra: Partial<MomentScene> = {}): MomentScene {
  return { kind, name, slot, board, state: boardState(board), badgeNew: false, ...extra };
}

// The film's scenes the row tests reuse: each reaches its row's event on a Resolve press or an activation.
const MONARCH_YOU: BoardScene = { seats: 2, stack: [0, "court of cunning"] };
// Cast Birthday Escape so the stack carries its draw and temptation instructions. With no creatures, there is no
// Ring-bearer prompt after it resolves.
const RING_TEMPTED: BoardScene = { seats: 2, play: "birthday escape", battlefield: ["island"], creatures: [] };
// A step that is neither the first nor the last: seat 0 at speed 1, Bolt deals 3 to seat 1, the trigger raises speed to
// 2. The target keeps its 20 life: a lethal Bolt would end the 2-player game before the trigger resolves.
const SPEED_STEP: BoardScene = { seats: 2, play: "lightning bolt", target: "Ajani", speed: 1 };
// Endrider Catalyzer enters with Start your engines!, so the state-based action sets seat 0's speed to 1.
const SPEED_STARTED: BoardScene = { seats: 2, stack: [0, "endrider catalyzer"] };
// Seat 0 starts at speed 3. Seat 1 survives Bolt at 17 life, so there's still a game in which to resolve the speed trigger.
const SPEED_MAX: BoardScene = { seats: 2, play: "lightning bolt", target: "Ajani", speed: 3 };
// Two legendary Storied creatures are on the battlefield; The Celestus enters as the third historic permanent.
const ENDURING_STORY: BoardScene = {
  seats: 2, stack: [0, "the celestus"], battlefield: ["thorin oakenshield", "bifur, melodic rider"],
  extra: { day_night: "Day" },
};
// Seat 0's venture marker is on Undercity's bottommost room; resolving a creature runs the CR 704.5t state-based action.
const DUNGEON_COMPLETED: BoardScene = {
  seats: 2, stack: [0, "grizzly bears"],
  extra: { dungeon_progress: { "0": { current_dungeon: "Undercity", current_room: 8, completed: [] } } },
};

/** One scene per row of the moment table, keyed by the row's name. */
export const MOMENT_SCENES: Record<string, MomentScene> = {
  // monarch-you: seat 0 resolves Court of Cunning and becomes the monarch.
  monarch: staged("monarch", "monarch-you", 0, MONARCH_YOU, { badgeNew: true, followUp: /^Court of Cunning,/ }),
  // initiative-you: seat 3 holds the initiative; seat 0 resolves Seasoned Dungeoneer and takes it.
  initiative: staged("initiative", "initiative-you", 0, BIG_MOMENT_BOARDS.initiative, {
    badgeNew: true, incomingFlight: true, followUp: /^Seasoned Dungeoneer,/,
  }),
  // city-blessing: Twilight Prophet enters as seat 0's tenth permanent with Ascend.
  cityBlessing: staged("cityBlessing", "city-blessing", 0, BIG_MOMENT_BOARDS.blessingStack, { badgeNew: true }),
  // day-breaks: seat 0 activates The Celestus's ability while it is night.
  day: staged("day", "day-breaks", "table", { seats: 2, celestus: true, extra: { day_night: "Night" } }),
  // nightfall: seat 0 casts Into the Night while it is day.
  night: staged("night", "nightfall", "table", BIG_MOMENT_BOARDS.night),
  // ring: Birthday Escape resolves with no creature on the board, so no Ring-bearer is chosen.
  ringTemptsYou: staged("ringTemptsYou", "ring", 0, RING_TEMPTED, { level: 1, badgeNew: true }),
  // speed: a speed step below max only glows the badge the player already has.
  speed: staged("speed", "speed-step", 0, SPEED_STEP, { badgeValue: 2, followUp: /Start your engines!/i }),
  // speed-started: Endrider Catalyzer enters with Start your engines!, setting seat 0's speed to 1.
  speedStarted: staged("speedStarted", "speed-started", 0, SPEED_STARTED, { badgeValue: 1, badgeNew: true }),
  // speed-max: seat 0 starts at speed 3 and a Bolt's life loss raises it to max speed 4.
  speedMax: staged("speedMax", "speed-max", 0, SPEED_MAX, { badgeValue: 4, followUp: /Start your engines!/i }),
  // enduring-story: The Celestus enters as the third historic permanent beside two Storied legendaries.
  enduringStory: staged("enduringStory", "enduring-story", 0, ENDURING_STORY, { badgeNew: true }),
  // dungeon-completed: Grizzly Bears resolves while the venture marker rests on Undercity's last room.
  dungeonCompleted: staged("dungeonCompleted", "dungeon-completed", 0, DUNGEON_COMPLETED),
};

/** The same rows reached by an opponent resolving their spell on the viewer's turn. */
export const PHONE_OPPONENT_SCENES = [
  staged("initiative", "two-seat initiative", 1, {
    seats: 2, stack: [1, "seasoned dungeoneer"], extra: { initiative: 0 },
  }, { badgeNew: true, incomingFlight: true, followUp: /^Seasoned Dungeoneer,/ }),
  staged("initiative", "four-seat initiative", 3, {
    seats: 4, stack: [3, "seasoned dungeoneer"], extra: { initiative: 0 },
  }, { badgeNew: true, incomingFlight: true, followUp: /^Seasoned Dungeoneer,/ }),
  staged("monarch", "four-seat monarch", 3, { seats: 4, stack: [3, "court of cunning"] }, {
    badgeNew: true, followUp: /^Court of Cunning,/,
  }),
];

/** One row of the moment table, read from the table's own source. */
export interface TableRow {
  kind: string;
  /** Translation key under the game namespace. */
  wordKey: string;
  glyph: string;
  token?: string;
  /** The home badge's data-designation, or null when the row has no badge. */
  designation: string | null;
}

const TABLE_SOURCE = readFileSync(new URL("../src/animation/momentTable.ts", import.meta.url), "utf8");

/**
 * Reads the rows of `MOMENTS` from client/src/animation/momentTable.ts. Importing the table itself would pull the
 * browser game's modules into the e2e program, so the guard test reads the rows the table declares instead.
 */
export function readMomentTable(): TableRow[] {
  const body = /export const MOMENTS: Record<Moment, MomentSpec> = \{([\s\S]*?)\n\};/.exec(TABLE_SOURCE)?.[1];
  if (!body) throw new Error("could not read MOMENTS from client/src/animation/momentTable.ts");
  const rows: TableRow[] = [];
  for (const block of body.split(/\n {2}(?=[A-Za-z]+: defineMoment<)/).slice(1)) {
    const kind = /^([A-Za-z]+): defineMoment</.exec(block)?.[1];
    const wordKey = /word: "([^"]+)"/.exec(block)?.[1];
    const glyph = /glyph: "([^"]+)"/.exec(block)?.[1];
    const token = /token: "([^"]+)"/.exec(block)?.[1];
    const designation = /home: \{ designation: "([^"]+)" \}/.exec(block)?.[1]
      ?? (/home: null/.test(block) ? null : undefined);
    if (!kind || !wordKey || !glyph || designation === undefined) {
      throw new Error(`could not read a moment row from momentTable.ts: ${block.slice(0, 80)}`);
    }
    rows.push({ kind, wordKey, glyph, ...(token ? { token } : {}), designation });
  }
  // A row written any other way would be skipped silently; fail instead.
  const declared = (body.match(/: defineMoment</g) ?? []).length;
  if (rows.length !== declared) throw new Error(`read ${rows.length} of ${declared} moment rows from momentTable.ts`);
  return rows;
}

const CDN = "https://cards.scryfall.io/moments/art_crop/";

/** The picture each designation token resolves to in the art mocks below. */
export const MOMENT_ART_URLS: Record<string, string> = {
  monarch: `${CDN}monarch.png`,
  cityBlessing: `${CDN}city-blessing.png`,
  initiative: `${CDN}initiative.png`,
  ring: `${CDN}ring.png`,
  day: `${CDN}day.png`,
  night: `${CDN}night.png`,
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
    "token:city's blessing": tokenEntry("blessing", "City's Blessing", [["city's blessing", MOMENT_ART_URLS.cityBlessing]]),
  },
  tokenImages: {
    "scryfall:2c65185b-6cf0-451d-985e-56aa45d9a57d": tokenEntry("undercity", "Undercity // The Initiative", [
      ["undercity", MOMENT_ART_URLS.initiative], ["the initiative", MOMENT_ART_URLS.initiative],
    ]),
    "scryfall:7215460e-8c06-47d0-94e5-d1832d0218af": tokenEntry("ring", "The Ring // The Ring Tempts You", [
      ["the ring", MOMENT_ART_URLS.ring], ["the ring tempts you", MOMENT_ART_URLS.ring],
    ]),
    "scryfall:9c0f7843-4cbb-4d0f-8887-ec823a9238da": tokenEntry("daynight", "Day // Night", [
      ["day", MOMENT_ART_URLS.day], ["night", MOMENT_ART_URLS.night],
    ]),
  },
};

const GAME_STRINGS = JSON.parse(
  readFileSync(new URL("../src/i18n/locales/en/game.json", import.meta.url), "utf8"),
) as { badges: Record<string, string | undefined> };

function fill(template: string, values: Record<string, string | number | undefined>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values[key] ?? ""));
}

function badgeString(key: string): string {
  const value = GAME_STRINGS.badges[key.replace(/^badges\./, "")];
  if (typeof value !== "string") throw new Error(`no game string "${key}"`);
  return value;
}

/** What one row's cue must show, and what its home badge must be after it. */
export interface MomentExpectation {
  word: string;
  picture: { kind: "image"; src: string } | { kind: "glyph"; glyph: string };
  designation: string | null;
  badgeAriaLabel: string | null;
  landing: MomentLanding;
  badgeNew: boolean;
}

function tokenUrl(token: string): string {
  const src = MOMENT_ART_URLS[token];
  if (!src) throw new Error(`no token art mock for "${token}"`);
  return src;
}

function badgeLabel(row: TableRow, scene: MomentScene, word: string): string | null {
  if (row.designation === null) return null;
  if (row.kind === "ringTemptsYou") {
    return fill(badgeString("ringAriaLabel"), { level: scene.level ?? 0, bearer: badgeString("noRingBearer") });
  }
  if (row.designation === "speed") return fill(badgeString("speedAriaLabel"), { value: scene.badgeValue ?? 0 });
  return word;
}

/** Derives the proof for `scene` from the row the moment table declares. */
export function expectationOf(scene: MomentScene, row: TableRow): MomentExpectation {
  const word = fill(badgeString(row.wordKey), { level: scene.level ?? 0 });
  const picture: MomentExpectation["picture"] = row.token
    ? { kind: "image", src: tokenUrl(row.token) }
    : { kind: "glyph", glyph: row.glyph };
  // The plain speed step is the one row that only lights up its badge.
  const landing: MomentLanding = row.kind === "speed" ? "glow" : row.designation === null ? "fade" : "glide";
  return {
    word, picture, designation: row.designation, badgeAriaLabel: badgeLabel(row, scene, word), landing,
    badgeNew: scene.badgeNew,
  };
}
