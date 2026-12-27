// Boards for the big-moments e2e specs. Every card comes whole from the engine's committed card export (printed
// mana cost, types, subtypes, stats and abilities), and the state is loaded through the shipped "Load Game State"
// UI into the real WASM engine. The scenes are the film spec's own "you" scenes: seat 0 owns the spell or play, so
// the board's Resolve control is the local player's.
import { readFileSync } from "node:fs";

export type Json = Record<string, unknown>;

const FIXTURES = new URL("../../crates/engine/tests/fixtures/integration_cards/", import.meta.url);
const contract = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../fixtures/adapter-contract/${name}`, import.meta.url), "utf8")) as Json;
const native = (contract("state_update.json").data as Json).state as Json;
const playerTemplate = (native.players as Json[])[0];
const objectDefaults = contract("game_object.json");

const CARDS = [
  "court of cunning", "seasoned dungeoneer", "grizzly bears", "serra angel",
  "hill giant", "savannah lions", "mountain", "forest",
] as const;
export type Card = (typeof CARDS)[number];

const database: Record<string, Json> = {};
for (const key of CARDS) {
  const line = readFileSync(new URL(`${key[0]}.jsonl`, FIXTURES), "utf8").split("\n")
    .find((row) => row.startsWith(`{"key":${JSON.stringify(key)},`));
  if (!line) throw new Error(`no fixture card ${key}`);
  database[key] = (JSON.parse(line) as { card: Json }).card;
}

/** The card database the client looks names up in while it renders the loaded board. */
export const bigMomentCards = database;

/** A card's colours are those of its mana cost, so a land has none. */
function printedColors(card: Json): string[] {
  const shards = (card.mana_cost as { shards?: string[] } | undefined)?.shards ?? [];
  return ["White", "Blue", "Black", "Red", "Green"].filter((color) => shards.some((shard) => shard.includes(color)));
}

function cardObject(key: Card, id: number, owner: number, zone: string): Json {
  const card = database[key];
  const stat = (value: unknown) => (value == null ? null : typeof value === "object" ? (value as { value: number }).value : Number(value));
  const both = (name: string, value: unknown) => ({ [name]: value, [`base_${name}`]: value });
  return {
    ...objectDefaults, id, card_id: id, owner, controller: owner, zone,
    ...both("name", card.name), ...both("card_types", card.card_type), ...both("mana_cost", card.mana_cost),
    ...both("power", stat(card.power)), ...both("toughness", stat(card.toughness)), ...both("loyalty", null),
    ...both("color", printedColors(card)), ...both("keywords", card.keywords ?? []), ...both("abilities", card.abilities ?? []),
    ...both("trigger_definitions", card.triggers ?? []), ...both("static_definitions", card.static_abilities ?? []),
    ...both("replacement_definitions", card.replacements ?? []), counters: {}, timestamp: 1, entered_battlefield_turn: 0,
  };
}

const HAND_ID = 10;
const STACK = 20;

const BOARD_CREATURES: readonly Card[] = ["grizzly bears", "serra angel", "hill giant", "savannah lions", "grizzly bears"];

/** A staged board with real printed cards and an optional spell ready to resolve. */
export interface BoardScene {
  seats: number;
  /** A permanent spell already on the stack: its controller, and the card. */
  stack?: [seat: number, card: Card];
  /** Each seat's battlefield creatures; the default five when omitted. */
  creatures?: readonly Card[];
  extra?: Json;
}

/** The serialized engine state for a staged board, loaded through the shipped Load Game State screen. */
export function boardState(scene: BoardScene): Json {
  const { seats, stack, creatures = BOARD_CREATURES, extra } = scene;
  const lands: Card[] = ["mountain", "mountain", "mountain", "mountain"];
  const objects = [
    cardObject("forest", HAND_ID + 1, 0, "Hand"), cardObject("serra angel", HAND_ID + 2, 0, "Hand"),
    ...(stack ? [cardObject(stack[1], STACK, stack[0], "Stack")] : []),
    ...Array.from({ length: seats }, (_, seat) => [...lands, ...creatures].map((key, i) => cardObject(key, 100 + seat * 50 + i, seat, "Battlefield"))).flat(),
    ...Array.from({ length: seats }, (_, seat) => Array.from({ length: 6 }, (__, i) => cardObject("forest", 400 + seat * 10 + i, seat, "Library"))).flat(),
  ];
  const zone = (name: string, seat: number) => objects.filter((o) => o.zone === name && o.owner === seat).map((o) => o.id as number);
  return {
    ...native, rng_seed: 1, turn_number: 3, active_player: 0, phase: "PreCombatMain", ability_onset_record: "Recorded",
    format_config: { ...(native.format_config as Json), ...(seats > 2 ? { format: "FreeForAll" } : {}), min_players: 2, max_players: seats },
    players: Array.from({ length: seats }, (_, id) => ({
      ...playerTemplate, id, life: 20, hand: zone("Hand", id), library: zone("Library", id), graveyard: [],
    })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    objects: Object.fromEntries(objects.map((o) => [o.id as number, o])),
    battlefield: objects.filter((o) => o.zone === "Battlefield").map((o) => o.id as number),
    stack: stack
      ? [{ id: STACK, source_id: STACK, controller: stack[0], kind: { type: "Spell", data: { card_id: STACK, actual_mana_spent: 4, casting_variant: "Normal" } } }]
      : [],
    exile: [], command_zone: [], next_object_id: 900,
    priority_player: 0, priority_passes: [], priority_passing_modes: { 0: "FullControl" },
    waiting_for: { type: "Priority", data: { player: 0 } },
    ...extra,
  };
}

