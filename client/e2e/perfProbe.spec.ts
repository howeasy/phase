// @ts-nocheck
// The page callbacks below run in the browser; the Node project this spec is
// type-checked in has no DOM types of its own.
/// <reference lib="dom" />
/// <reference lib="es2024.promise" />
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectBandsFillPanel, expectCleanPanel, labelled, measureCornerPanel } from "./cornerPanelAudit.ts";

// The saved-preference shapes this spec writes. Importing them from the store
// would pull the whole app graph into the Node project's type check.
type CardSizePreference = "small" | "medium" | "large";
type CappedTrack = { pct: number; pxCap: number };
type GridBands = { top: CappedTrack; bottom: CappedTrack };

// Restore layout fixtures and the review's printed-card snapshots through the
// shipped Load Game State UI and real WASM adapter. Keep the native runtime
// defaults; do not replace GamePage, GameBoard, or the arrow components.
const envelope: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8"));
if (!envelope || typeof envelope !== "object" || !("data" in envelope)
  || !envelope.data || typeof envelope.data !== "object" || !("state" in envelope.data)
  || !envelope.data.state || typeof envelope.data.state !== "object") {
  throw new Error("StateUpdate contract fixture has no state");
}
const nativeDefaults = envelope.data.state;
// Both the restored object and database carry the printed keyword. The real
// WASM projection, not an injected derived map, must publish the Enchant badge.
const enchantLand = { Enchant: { type: "Typed", type_filters: ["Land"], controller: null, properties: [] } };
const enchantOpponentArtifact = { Enchant: { type: "Typed", type_filters: ["Artifact"], controller: "Opponent", properties: [] } };
const enchantCreature = { Enchant: { type: "Typed", type_filters: ["Creature"], controller: null, properties: [] } };
// "stack-creature": the same Invasion trigger on the stack, targeting the last
// opponent's Grizzly Bears instead of a Pithing Needle. "lands-only": each
// opponent controls only its Forest. "commanders": each opponent has only its
// commander, Isamaru, Hound of Konda, in the command zone. "planeswalker": each
// opponent controls Jace Beleren, with its printed loyalty, and its Forest.
// "pair": "tapped" with a second Grizzly Bears for each opponent (170 + seat),
// so its two bears group, drawn staggered.
type ReviewScene = "stack" | "stack-creature" | "held-response" | "attackers" | "combat" | "access" | "tapped" | "pair" | "tap-animation" | "citadel" | "empty" | "lands-only" | "commanders" | "planeswalker" | "zone-counts" | "linked-exile" | "dock-badges" | "opponent-hands" | "bolt" | "crowded";

// Invasion's printed ETB instruction, with the already-chosen legal target.
// Native-only ability fields stay here rather than importing the app graph.
const invasionTrigger = {
  effect: {
    type: "SetTapState", state: { type: "Tap" }, scope: { type: "Single" },
    target: {
      type: "Or",
      filters: ["Artifact", "Creature"].map((type) => ({
        type: "Typed", type_filters: [type], controller: "Opponent", properties: [],
      })),
    },
  },
  source_id: 140, controller: 0, targets: [{ Object: 121 }],
  description: "When this Siege enters, tap target artifact or creature an opponent controls and put a stun counter on it.",
  sub_ability: {
    effect: { type: "PutCounter", counter_type: "Stun", count: { type: "Fixed", value: 1 }, target: { type: "ParentTarget" } },
    source_id: 140, controller: 0, targets: [],
  },
};

function boardState(seats: 2 | 4 | 8 = 4, withBattle = false, scene?: ReviewScene, auraCount = 0, attachmentZone: "lands" | "support" = "lands") {
  const opponents = Array.from({ length: scene === "empty" ? 0 : seats - 1 }, (_, index) => index + 1);
  const onStack = scene === "stack" || scene === "stack-creature" || scene === "held-response";
  const trigger = scene === "held-response"
    ? { ...invasionTrigger, controller: 1, targets: [{ Object: 101 }], sub_ability: { ...invasionTrigger.sub_ability, controller: 1 } }
    : scene === "stack-creature" ? { ...invasionTrigger, targets: [{ Object: 100 + seats }] } : invasionTrigger;
  const objects = [
    boardObject(scene === "bolt" ? "lightning bolt" : "forest", 1, 0, "Hand"),
    ...(scene === "planeswalker" ? opponents.map((seat) => boardObject("jace beleren", 101 + seat, seat, "Battlefield", {
      loyalty: 3, base_loyalty: 3, counters: { loyalty: 3 }, entered_battlefield_turn: 0,
    })) : []),
    ...Array.from({ length: scene === "empty" || scene === "lands-only" || scene === "commanders" || scene === "planeswalker" || scene === "linked-exile" ? 1 : seats }, (_, seat) =>
      boardObject("grizzly bears", 101 + seat, seat, "Battlefield", {
        ...(scene ? { entered_battlefield_turn: 0 } : {}),
        ...(scene && scene !== "attackers" && seat === 0 ? { tapped: true, counters: { Stun: 1 } } : {}),
        ...(scene === "combat" && seat === 1 ? { tapped: true } : {}),
      })),
    ...(scene === "pair" ? opponents.map((seat) => boardObject("grizzly bears", 170 + seat, seat, "Battlefield", {
      entered_battlefield_turn: 0,
    })) : []),
    ...(scene === "crowded" ? opponents.flatMap((seat) => Array.from({ length: 7 }, (_, index) =>
      boardObject("grizzly bears", 500 + seat * 20 + index, seat, "Battlefield", {
        entered_battlefield_turn: 0, counters: { P1P1: index + 1 },
      }))) : []),
    ...(attachmentZone === "support" || scene === "commanders" ? [] : opponents.map((seat) => boardObject(scene === "citadel" ? "darksteel citadel" : "forest", 110 + seat, seat, "Battlefield", {
      ...(scene === "tapped" || scene === "pair" ? { tapped: true } : {}),
      attachments: attachmentZone === "lands" ? Array.from({ length: auraCount }, (_, index) => 150 + seat * 10 + index) : [],
    }))),
    ...(scene === "crowded" ? opponents.flatMap((seat) => Array.from({ length: 7 }, (_, index) =>
      boardObject("forest", 700 + seat * 20 + index, seat, "Battlefield", {
        counters: { P1P1: index + 1 },
      }))) : []),
    ...opponents.flatMap((seat) => Array.from({ length: auraCount }, (_, index) =>
      boardObject(attachmentZone === "lands" ? "wild growth" : "relic bind", 150 + seat * 10 + index, attachmentZone === "lands" ? seat : 0, "Battlefield", {
        attached_to: { type: "Object", data: (attachmentZone === "lands" ? 110 : 120) + seat },
      }))),
    ...(scene === "linked-exile" || ((scene === "tapped" || scene === "pair" || scene === "tap-animation" || scene === "citadel" || scene === "lands-only" || scene === "commanders" || scene === "planeswalker") && !withBattle) ? [] :
      opponents.map((seat) => boardObject("pithing needle", 120 + seat, seat, "Battlefield", {
        ...(scene ? { chosen_attributes: [{ type: "CardName", value: "Forest" }] } : {}),
        attachments: attachmentZone === "support" ? Array.from({ length: auraCount }, (_, index) => 150 + seat * 10 + index) : [],
      }))),
    ...(withBattle ? opponents.map((seat) => boardObject("invasion of kamigawa", 130 + seat, seat, "Battlefield", {
      ...(scene ? { chosen_attributes: [{ type: "Player", value: 0 }] } : {}),
    })) : []),
    ...(onStack ? [boardObject("invasion of kamigawa", 140, scene === "held-response" ? 1 : 0, "Battlefield", {
      chosen_attributes: [{ type: "Player", value: scene === "held-response" ? 0 : 1 }],
    })] : []),
    ...(scene === "commanders" ? opponents.map((seat) => boardObject("isamaru, hound of konda", 160 + seat, seat, "Command", {
      is_commander: true,
    })) : []),
    ...(scene === "linked-exile" ? [
      boardObject("nightveil specter", 121, 1, "Battlefield", {
        entered_battlefield_turn: 0, attachments: [198],
      }),
      boardObject("song of the dryads", 198, 0, "Battlefield", { attached_to: { type: "Object", data: 121 } }),
    ] : []),
    ...(scene === "dock-badges" ? [
      boardObject("sorin, lord of innistrad", 195, 0, "Battlefield", { loyalty: 3, base_loyalty: 3 }),
      boardObject("progenitus", 197, 1, "Battlefield", { is_commander: true, entered_battlefield_turn: 0 }),
    ] : []),
    // Ten face-down cards in every opponent's hand, for the dense split fans.
    ...(scene === "opponent-hands" ? opponents.flatMap((seat) =>
      Array.from({ length: 10 }, (_, index) => boardObject("forest", 600 + seat * 10 + index, seat, "Hand"))) : []),
    ...(scene === "zone-counts" || scene === "linked-exile" ? opponents.flatMap((seat) => [
      boardObject("forest", 180 + seat, scene === "linked-exile" ? 0 : seat, "Exile"),
      boardObject("forest", 190 + seat, scene === "linked-exile" ? 0 : seat, scene === "linked-exile" ? "Exile" : "Graveyard"),
    ]) : []),
    ...(scene === "zone-counts" ? [boardObject("lantern of insight", 400, 0)] : []),
    ...libraries.slice(0, seats).flat(),
  ];
  return {
    ...nativeDefaults,
    rng_seed: 1,
    ...(seats === 8 || scene === "dock-badges" ? { format_config: {
      ...("format_config" in nativeDefaults ? nativeDefaults.format_config as object : {}),
      format: seats === 8 ? "CommanderDraft" : "Commander",
      starting_life: 40, deck_size: seats === 8 ? { type: "Minimum", data: 60 } : { type: "Exactly", data: 100 },
      min_players: seats === 8 ? 3 : 2, max_players: seats,
      uses_commander: true, command_zone: true, singleton: seats !== 8, commander_damage_threshold: 21,
    } } : {}),
    players: libraries.slice(0, seats).map((library, id) => ({
      ...nativePlayerDefaults, id, library: library.map((object) => object.id),
      hand: id === 0 ? [1] : scene === "opponent-hands" ? Array.from({ length: 10 }, (_, index) => 600 + id * 10 + index) : [],
      graveyard: scene === "zone-counts" && id > 0 ? [190 + id] : [],
      ...(scene === "linked-exile" && id === 0 ? { life: 16 } : {}),
    })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    objects: Object.fromEntries(objects.map((object) => [object.id, object])),
    battlefield: objects.filter((object) => object.zone === "Battlefield").map((object) => object.id),
    command_zone: objects.filter((object) => object.zone === "Command").map((object) => object.id),
    exile: objects.filter((object) => object.zone === "Exile").map((object) => object.id),
    // Nightveil connects twice, then Song of the Dryads makes it a Forest:
    // the source and its linked ghosts now belong in the scrollable land row.
    exile_links: scene === "linked-exile" ? opponents.flatMap((seat) => [180 + seat, 190 + seat].map((id) => ({
      exiled_id: id, source_id: 120 + seat, kind: "TrackedBySource",
    }))) : [],
    ...(scene === "dock-badges" ? { commander_damage: [{ player: 0, commander: 197, damage: 10 }] } : {}),
    next_object_id: onStack ? 401 : Math.max(...objects.map((object) => object.id)) + 1,
    stack: onStack ? [{
      id: 400, source_id: 140, controller: scene === "held-response" ? 1 : 0,
      kind: { type: "TriggeredAbility", data: { source_id: 140, ability: trigger, source_name: "Invasion of Kamigawa" } },
    }] : [],
    waiting_for: { type: "Priority", data: { player: 0 } },
    // Hold the restored review snapshot even when only PassPriority is legal.
    ...(scene ? { turn_number: 2, priority_passing_modes: { 0: "FullControl" } } : {}),
    ...(scene === "attackers" ? {
      active_player: 0, phase: "DeclareAttackers",
      waiting_for: { type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [101] } },
    } : {}),
    // A response window retained after preparing mana: the engine keeps this
    // stack entry held even when the mana preparation leaves no further answer.
    ...(scene === "held-response" ? {
      priority_passing_modes: { 0: "SkipLowUseWindows" },
      auto_pass: { 0: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" } },
      pass_turn_shortcuts: { 0: {
        installer: 0,
        mode: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" },
        held_for: { object_id: 400, incarnation: 0 },
      } },
    } : {}),
    ...(scene === "combat" ? {
      active_player: 1, phase: "DeclareBlockers",
      combat: {
        attackers: [{ object_id: 102, defending_player: 0, attack_target: { type: "Battle", data: 131 } }],
        blocker_assignments: {}, blocker_to_attacker: {}, blockers_declared_by: [0],
        pending_blocker_declaration_events: [], damage_assignments: {},
        first_strike_done: false, damage_step_index: null, pending_damage: [], regular_damage_done: false,
        // Native restore pins; omitted GameObject.incarnation decodes as zero.
        attacked_permanents: { 102: { object_id: 131, incarnation: 0 } },
        attacked_permanent_kinds: { 102: "Battle" },
      },
    } : {}),
  };
}

// Committed engine exports, not the generated runtime database: CI collects
// this spec before card-data exists.
type PrintedCard = {
  name: string; mana_cost: unknown; card_type: unknown;
  power: { value: number } | null; toughness: { value: number } | null;
  loyalty: string | null; defense: string | null; oracle_text: string;
  abilities: unknown[]; triggers: unknown[]; static_abilities: unknown[]; replacements: unknown[]; keywords: unknown[];
};
// Printed MTGJSON exports not yet present in the integration-card shards.
const extraCards = JSON.parse(readFileSync(new URL("./fixtures/gameChromeCards.json", import.meta.url), "utf8")) as Record<string, PrintedCard>;
const cardShards = new Map<string, Map<string, PrintedCard>>();
function printedCard(key: string) {
  const shard = key[0];
  if (!cardShards.has(shard)) {
    const rows = readFileSync(new URL(`../../crates/engine/tests/fixtures/integration_cards/${shard}.jsonl`, import.meta.url), "utf8");
    cardShards.set(shard, new Map(rows.trim().split("\n").map((line) => {
      const entry = JSON.parse(line) as { key: string; card: PrintedCard };
      return [entry.key, entry.card];
    })));
  }
  const card = cardShards.get(shard)!.get(key) ?? extraCards[key];
  if (!card) throw new Error(`Missing printed review card: ${key}`);
  return { ...card, power: card.power === null ? null : String(card.power.value), toughness: card.toughness === null ? null : String(card.toughness.value) };
}

// Real WASM persistence exports: Nightveil connected twice before Song resolved;
// Sorin resolved his -2 emblem; four-seat Free-for-All Bolt is choosing its target.
const linkedSave = JSON.parse(readFileSync(new URL("./fixtures/gameChromeLinkedSave.json", import.meta.url), "utf8")) as object;
const dockSave = JSON.parse(readFileSync(new URL("./fixtures/gameChromeDockSave.json", import.meta.url), "utf8")) as object;
const targetSave = JSON.parse(readFileSync(new URL("./fixtures/gameChromeTargetSave.json", import.meta.url), "utf8")) as object;
const idleHostSave = JSON.parse(readFileSync(new URL("./fixtures/gameChromeHostIdleSave.json", import.meta.url), "utf8")) as object;
// Presentation-only snapshots match the measurement fixture: retain printed
// characteristics/keywords without executable entry or activation definitions.
function printedLayoutCard(key: string) {
  const card = printedCard(key);
  return { ...card, abilities: [], triggers: [], static_abilities: [], replacements: [] };
}
const database = {
  "nightveil specter": printedCard("nightveil specter"),
  "sorin, lord of innistrad": printedCard("sorin, lord of innistrad"),
  progenitus: printedCard("progenitus"),
  "lightning bolt": printedCard("lightning bolt"),
  "song of the dryads": printedCard("song of the dryads"),
  island: printedLayoutCard("island"),
  swamp: printedLayoutCard("swamp"),
  plains: printedLayoutCard("plains"),
  mountain: printedLayoutCard("mountain"),
  "restless reef": printedLayoutCard("restless reef"),
  "multiversal passage": printedLayoutCard("multiversal passage"),
  "serra angel": printedLayoutCard("serra angel"),
  "llanowar elves": printedLayoutCard("llanowar elves"),
  "wurmcoil engine": printedLayoutCard("wurmcoil engine"),
  "birds of paradise": printedLayoutCard("birds of paradise"),
  "sol ring": printedLayoutCard("sol ring"),
  pacifism: printedLayoutCard("pacifism"),
  "baylen, the haymaker": printedLayoutCard("baylen, the haymaker"),
  forest: {
    name: "Forest", mana_cost: { type: "NoCost" },
    card_type: { supertypes: ["Basic"], core_types: ["Land"], subtypes: ["Forest"] },
    power: null, toughness: null, loyalty: null, defense: null, oracle_text: "({T}: Add {G}.)",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "wild growth": {
    name: "Wild Growth", mana_cost: { type: "Cost", generic: 0, shards: ["Green"] },
    card_type: { supertypes: [], core_types: ["Enchantment"], subtypes: ["Aura"] },
    power: null, toughness: null, loyalty: null, defense: null,
    oracle_text: "Enchant land\nWhenever enchanted land is tapped for mana, its controller adds an additional {G}.",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [enchantLand],
  },
  "relic bind": {
    name: "Relic Bind", mana_cost: { type: "Cost", generic: 2, shards: ["Blue"] },
    card_type: { supertypes: [], core_types: ["Enchantment"], subtypes: ["Aura"] },
    power: null, toughness: null, loyalty: null, defense: null,
    oracle_text: "Enchant artifact an opponent controls\nWhenever enchanted artifact becomes tapped, choose one —\n• This Aura deals 1 damage to target player or planeswalker.\n• Target player gains 1 life.",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [enchantOpponentArtifact],
  },
  "darksteel citadel": {
    name: "Darksteel Citadel", mana_cost: { type: "NoCost" },
    card_type: { supertypes: [], core_types: ["Artifact", "Land"], subtypes: [] },
    power: null, toughness: null, loyalty: null, defense: null,
    oracle_text: "Indestructible\n{T}: Add {C}.",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: ["Indestructible"],
  },
  "grizzly bears": {
    name: "Grizzly Bears", mana_cost: { type: "Cost", generic: 1, shards: ["Green"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Bear"] },
    power: "2", toughness: "2", loyalty: null, defense: null, oracle_text: null,
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "pithing needle": {
    name: "Pithing Needle", mana_cost: { type: "Cost", generic: 1, shards: [] },
    card_type: { supertypes: [], core_types: ["Artifact"], subtypes: [] },
    power: null, toughness: null, loyalty: null, defense: null,
    oracle_text: "As this artifact enters, choose a card name.\nActivated abilities of sources with the chosen name can't be activated unless they're mana abilities.",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "lantern of insight": {
    name: "Lantern of Insight", mana_cost: { type: "Cost", generic: 1, shards: [] },
    card_type: { supertypes: [], core_types: ["Artifact"], subtypes: [] },
    power: null, toughness: null, loyalty: null, defense: null,
    // Scryfall e4d9c9c9-90e4-4397-9a88-9457fc6854fa; the continuous
    // reveal survives action boundaries, unlike a restored revealed_cards set.
    oracle_text: "Players play with the top card of their libraries revealed.\n{T}, Sacrifice this artifact: Target player shuffles.",
    abilities: [{
      kind: "Activated", effect: { type: "Shuffle", target: { type: "Player" } },
      cost: { type: "Composite", costs: [{ type: "Tap" }, { type: "Sacrifice", target: { type: "SelfRef" }, count: 1 }] },
      sub_ability: null, duration: null, description: "{T}, Sacrifice ~: Target player shuffles.",
      target_prompt: null, condition: null, optional_targeting: false, optional: false, forward_result: false,
    }],
    triggers: [], replacements: [], keywords: [],
    static_abilities: [{
      mode: { RevealTopOfLibrary: { all_players: true } },
      affected: { type: "SelfRef" }, modifications: [],
      description: "Players play with the top card of their libraries revealed.",
    }],
  },
  "isamaru, hound of konda": {
    name: "Isamaru, Hound of Konda", mana_cost: { type: "Cost", generic: 0, shards: ["White"] },
    card_type: { supertypes: ["Legendary"], core_types: ["Creature"], subtypes: ["Dog"] },
    power: "2", toughness: "2", loyalty: null, defense: null, oracle_text: null,
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "jace beleren": {
    name: "Jace Beleren", mana_cost: { type: "Cost", generic: 1, shards: ["Blue", "Blue"] },
    card_type: { supertypes: ["Legendary"], core_types: ["Planeswalker"], subtypes: ["Jace"] },
    power: null, toughness: null, loyalty: "3", defense: null,
    oracle_text: "+2: Each player draws a card.\n−1: Target player draws a card.\n−10: Target player mills twenty cards.",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "calming licid": {
    name: "Calming Licid", mana_cost: { type: "Cost", generic: 2, shards: ["White"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Licid"] },
    power: "2", toughness: "2", loyalty: null, defense: null, oracle_text: null,
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "convulsing licid": {
    name: "Convulsing Licid", mana_cost: { type: "Cost", generic: 2, shards: ["Red"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Licid"] },
    power: "2", toughness: "2", loyalty: null, defense: null, oracle_text: null,
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
  "invasion of kamigawa": {
    name: "Invasion of Kamigawa", mana_cost: { type: "Cost", generic: 3, shards: ["Blue"] },
    card_type: { supertypes: [], core_types: ["Battle"], subtypes: ["Siege"] },
    power: null, toughness: null, loyalty: null, defense: "4",
    oracle_text: "(As a Siege enters, choose an opponent to protect it. You and others can attack it. When it's defeated, exile it, then cast it transformed.)\nWhen this Siege enters, tap target artifact or creature an opponent controls and put a stun counter on it. (If a permanent with a stun counter would become untapped, remove one from it instead.)",
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
};

// Use the serialized adapter contracts, not app imports, for native defaults.
// Card characteristics below come from the same printed-card database served
// to WASM. In particular, no fixture can silently drop a keyword projection.
const objectContract: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/game_object.json", import.meta.url), "utf8"));
if (!objectContract || typeof objectContract !== "object" || Array.isArray(objectContract)) {
  throw new Error("GameObject contract fixture is not an object");
}
const nativeObjectDefaults = objectContract;
if (!("players" in nativeDefaults) || !Array.isArray(nativeDefaults.players)) {
  throw new Error("StateUpdate contract fixture has no players");
}
const playerContract: unknown = nativeDefaults.players[0];
if (!playerContract || typeof playerContract !== "object" || Array.isArray(playerContract)) {
  throw new Error("StateUpdate contract fixture has no player defaults");
}
const nativePlayerDefaults = playerContract;
const cardIdentities: Record<keyof typeof database, { cardId: number; color: string[] }> = {
  forest: { cardId: 1, color: [] },
  "grizzly bears": { cardId: 2, color: ["Green"] },
  "pithing needle": { cardId: 3, color: [] },
  "invasion of kamigawa": { cardId: 4, color: ["Blue"] },
  "wild growth": { cardId: 5, color: ["Green"] },
  "darksteel citadel": { cardId: 6, color: [] },
  "relic bind": { cardId: 7, color: ["Blue"] },
  "isamaru, hound of konda": { cardId: 8, color: ["White"] },
  "jace beleren": { cardId: 9, color: ["Blue"] },
  "lantern of insight": { cardId: 10, color: [] },
  "nightveil specter": { cardId: 11, color: ["Blue", "Black"] },
  "sorin, lord of innistrad": { cardId: 12, color: ["White", "Black"] },
  progenitus: { cardId: 13, color: ["White", "Blue", "Black", "Red", "Green"] },
  "lightning bolt": { cardId: 14, color: ["Red"] },
  "song of the dryads": { cardId: 15, color: ["Green"] },
  island: { cardId: 16, color: [] },
  swamp: { cardId: 17, color: [] },
  plains: { cardId: 18, color: [] },
  mountain: { cardId: 19, color: [] },
  "restless reef": { cardId: 20, color: ["Blue", "Black"] },
  "multiversal passage": { cardId: 21, color: [] },
  "serra angel": { cardId: 22, color: ["White"] },
  "llanowar elves": { cardId: 23, color: ["Green"] },
  "wurmcoil engine": { cardId: 24, color: [] },
  "birds of paradise": { cardId: 25, color: ["Green"] },
  "sol ring": { cardId: 26, color: [] },
  pacifism: { cardId: 27, color: ["White"] },
  "baylen, the haymaker": { cardId: 28, color: ["Red", "Green", "White"] },
  "calming licid": { cardId: 29, color: ["White"] },
  "convulsing licid": { cardId: 30, color: ["Red"] },
};

function boardObject(
  key: keyof typeof database, id: number, owner: number,
  zone: "Battlefield" | "Hand" | "Library" | "Command" | "Exile" | "Graveyard" = "Battlefield",
  overrides: Record<string, unknown> = {},
) {
  const card = database[key];
  const identity = cardIdentities[key];
  const power = card.power === null ? null : Number(card.power);
  const toughness = card.toughness === null ? null : Number(card.toughness);
  return {
    ...nativeObjectDefaults,
    id, card_id: identity.cardId, owner, controller: owner, zone,
    name: card.name, base_name: card.name,
    card_types: card.card_type, base_card_types: card.card_type,
    mana_cost: card.mana_cost, base_mana_cost: card.mana_cost,
    power, base_power: power, toughness, base_toughness: toughness,
    defense: card.defense === null ? null : Number(card.defense),
    base_defense: card.defense === null ? null : Number(card.defense),
    loyalty: card.loyalty, base_loyalty: card.loyalty,
    color: identity.color, base_color: identity.color,
    keywords: card.keywords, base_keywords: card.keywords,
    abilities: card.abilities, base_abilities: card.abilities,
    trigger_definitions: card.triggers, base_trigger_definitions: card.triggers,
    static_definitions: card.static_abilities, base_static_definitions: card.static_abilities,
    replacement_definitions: card.replacements, base_replacement_definitions: card.replacements,
    counters: key === "invasion of kamigawa" ? { Defense: 4 } : {},
    timestamp: 1,
    ...overrides,
  };
}
const libraries = Array.from({ length: 8 }, (_, seat) => Array.from({ length: 20 }, (_, index) =>
  boardObject("forest", 200 + seat * 20 + index, seat, "Library")));

// Post-resolution Licids with payable termination costs, with or without
// the Invasion trigger on the stack. WASM projects the offers on restore.
function withLicids(state: ReturnType<typeof boardState>, count: number) {
  const licids = ([
    { key: "calming licid", color: "White" },
    { key: "convulsing licid", color: "Red" },
    { key: "calming licid", color: "White" },
    { key: "convulsing licid", color: "Red" },
    { key: "calming licid", color: "White" },
    { key: "convulsing licid", color: "Red" },
  ] as const).slice(0, count);
  const effects = licids.map(({ key, color }, index) => {
    const targetId = 102 + (index % 3);
    const source = boardObject(key, 141 + index, 0, "Battlefield", {
      tapped: true,
      attached_to: { type: "Object", data: targetId },
    });
    state.objects[source.id] = source;
    const target = { ...state.objects[targetId], attachments: [source.id] };
    state.objects[targetId] = target;
    state.battlefield.push(source.id);
    return {
      id: index + 1, source_id: source.id, source_name: source.name, controller: 0,
      timestamp: source.timestamp, duration: "UntilHostLeavesPlay",
      affected: { type: "SpecificObject", id: source.id },
      affected_recipient: { object_id: source.id, incarnation: 0 },
      modifications: [
        { type: "SetCardTypes", core_types: ["Enchantment"] },
        { type: "AddSubtype", subtype: "Aura" },
        { type: "AddKeyword", keyword: enchantCreature },
      ],
      end_permission: { group: index + 1, cost: { type: "Cost", generic: 0, shards: [color] } },
    };
  });
  return {
    ...state,
    players: state.players.map((player) => player.id === 0 ? {
      ...player,
      mana_pool: { mana: licids.map(({ color }, index) => ({
        color, source_id: 0, pip_id: index + 1, snow: false, restrictions: [],
      })) },
    } : player),
    transient_continuous_effects: effects,
    next_continuous_effect_id: count + 1,
    next_end_effect_group_id: count + 1,
  };
}

// Gyruda, Doom of Depths: a printed companion (CR 702.139), as the engine's CardFace.
const gyruda = {
  name: "Gyruda, Doom of Depths", mana_cost: { type: "Cost", generic: 4, shards: ["Blue", "Black"] },
  card_type: { supertypes: ["Legendary"], core_types: ["Creature"], subtypes: ["Demon"] },
  power: "6", toughness: "6", loyalty: null, defense: null,
  oracle_text: "Companion — Your starting deck contains only cards with even mana values. (If this card is your chosen companion, you may put it into your hand from outside the game for {3} any time you could cast a sorcery.)\nWhen Gyruda enters, each player mills four cards. Put a creature card with an even mana value from among the milled cards onto the battlefield under your control.",
  abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
};

// A declared companion outside the game and {3} in the pool: CR 702.139a's
// special action is offered at sorcery speed, in the same lane as the other offers.
function withCompanion(state: ReturnType<typeof boardState>) {
  return {
    ...state,
    players: state.players.map((player) => player.id === 0 ? {
      ...player,
      companion: { card: { card: gyruda, count: 1 }, used: false },
      mana_pool: { mana: ["White", "White", "Black"].map((color, index) => ({
        color, source_id: 0, pip_id: 90 + index, snow: false, restrictions: [],
      })) },
    } : player),
  };
}

// The measured floor board: seven distinct land groups, two support groups,
// commander, seven creature groups (one staggered pair), and one attached Aura.
// Use the shipped restore path and printed characteristics, not derived state.
function splitFloorBoard() {
  const state = boardState(8, false, "empty");
  const objects = libraries.flat();
  const creatureIds: number[][] = [];
  let id = 1000;
  const add = (key: keyof typeof database, owner: number, zone: "Battlefield" | "Hand" | "Graveyard" | "Exile" | "Command" = "Battlefield", overrides: Record<string, unknown> = {}) => {
    const object = boardObject(key, id++, owner, zone, { entered_battlefield_turn: 0, ...overrides });
    objects.push(object);
    return object;
  };
  for (let seat = 0; seat < 8; seat++) {
    for (const [key, tapped] of [
      ["island", true], ["swamp", false], ["forest", true], ["restless reef", false],
      ["multiversal passage", true], ["plains", false], ["mountain", false],
    ] as const) add(key, seat, "Battlefield", { tapped });
    const bears = add("grizzly bears", seat);
    const creatures = [
      bears, add("serra angel", seat), add("llanowar elves", seat, "Battlefield", { tapped: true }),
      add("wurmcoil engine", seat), add("birds of paradise", seat),
    ];
    for (let token = 0; token < 3; token++) {
      const cardTypes = { supertypes: [], core_types: ["Creature"], subtypes: ["Soldier"] };
      creatures.push(add("grizzly bears", seat, "Battlefield", {
        name: "Soldier", base_name: "Soldier", is_token: true, display_source: "Token",
        card_types: cardTypes, base_card_types: cardTypes,
        mana_cost: { type: "NoCost" }, base_mana_cost: { type: "NoCost" },
        color: ["White"], base_color: ["White"], power: token === 0 ? 3 : 1, base_power: 1,
        toughness: token === 0 ? 3 : 1, base_toughness: 1, counters: token === 0 ? { P1P1: 2 } : {},
      }));
    }
    add("sol ring", seat);
    add("pithing needle", seat);
    const aura = add("pacifism", seat, "Battlefield", { attached_to: { type: "Object", data: bears.id } });
    Object.assign(bears, { attachments: [aura.id] });
    creatureIds.push([...creatures.map(object => object.id), aura.id]);
    const hand = (seat === 0
      ? ["lightning bolt", "forest", "swamp", "island", "mountain", "plains", "serra angel"] as const
      : ["forest", "swamp", "island", "mountain", "grizzly bears"] as const).map(key => add(key, seat, "Hand").id);
    const graveyard = (["lightning bolt", "grizzly bears", "island"] as const).map(key => add(key, seat, "Graveyard").id);
    if (seat < 2) add("forest", seat, "Exile");
    add("baylen, the haymaker", seat, "Command", { is_commander: true });
    Object.assign(state.players[seat], { hand, graveyard, turns_taken: 3, life: [40, 33, 17, 5, 28, 21, 12, 9][seat] });
  }
  Object.assign(state, {
    objects: Object.fromEntries(objects.map(object => [object.id, object])),
    battlefield: objects.filter(object => object.zone === "Battlefield").map(object => object.id),
    exile: objects.filter(object => object.zone === "Exile").map(object => object.id),
    command_zone: objects.filter(object => object.zone === "Command").map(object => object.id),
    next_object_id: id, turn_number: 5,
  });
  return { state, creatureIds };
}

async function loadBoard(page: Page, {
  layout = "focused", cardSize = "medium", seats = 4, bands, withBattle = false, scene,
  display = "full_card", tapRotation = "mtga", motion = "reduced", auraCount = 0,
  attachmentZone = "lands", collapsedZone, summaryScale, railScale, dismissedHints = [], commandZoneDisplay, restoredState, startAt = "board",
  logPanelLastChoice, licidCount, companion = false, language = "en",
}: {
  layout?: "focused" | "split"; cardSize?: CardSizePreference; seats?: 2 | 4 | 8; bands?: GridBands; withBattle?: boolean;
  scene?: ReviewScene;
  display?: "art_crop" | "full_card"; tapRotation?: "mtga" | "classic";
  motion?: "normal" | "reduced";
  auraCount?: number;
  attachmentZone?: "lands" | "support"; collapsedZone?: "lands" | "support"; summaryScale?: number;
  railScale?: number;
  /** First-run rail hints already dismissed, so a later hint in the chain is wanted. */
  dismissedHints?: ReadonlyArray<"flow" | "sandbox" | "report">;
  commandZoneDisplay?: "inline" | "compact";
  logPanelLastChoice?: "open" | "closed";
  licidCount?: number;
  /** Seat 0 has a declared companion and three mana, so the engine offers "Companion to Hand". */
  companion?: boolean;
  language?: "en" | "de";
  restoredState?: object;
  startAt?: "menu" | "board";
} = {}) {
  await page.emulateMedia({ reducedMotion: motion === "normal" ? "no-preference" : "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(({ layout, cardSize, bands, scene, display, tapRotation, motion, collapsedZone, summaryScale, railScale, dismissedHints, commandZoneDisplay, logPanelLastChoice, language }) => {
    if (localStorage.getItem("phase-preferences") !== null) return;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 41,
      state: {
        language, cardSize, multiplayerBoardLayout: layout,
        multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: motion === "normal" ? 1 : 0,
        battlefieldCardDisplay: display, tapRotation,
        cardPreviewMode: "side", boardBackground: "none", nativeEngineEnabled: false,
        ...(scene ? { priorityPassingMode: scene === "held-response" ? "SkipLowUseWindows" : "FullControl" } : {}),
        ...(dismissedHints.includes("flow") ? { dismissedFlowHelpNudge: true } : {}),
        ...(dismissedHints.includes("sandbox") ? { dismissedSandboxToolsNudge: true } : {}),
        ...(dismissedHints.includes("report") ? { dismissedReportCardNudge: true } : {}),
        ...(collapsedZone ? { [collapsedZone === "lands" ? "collapseLands" : "collapseSupport"]: "on" } : {}),
        ...(commandZoneDisplay ? { commandZoneDisplay } : {}),
        ...(logPanelLastChoice ? { logPanelLastChoice } : {}),
        ...(bands || summaryScale !== undefined || railScale !== undefined ? { flexLayout: {
          ...(bands ? { gridBands: bands } : {}),
          ...(summaryScale !== undefined || railScale !== undefined ? { scales: {
            ...(summaryScale !== undefined ? { summaryTile: summaryScale } : {}),
            ...(railScale !== undefined ? { actionRail: railScale } : {}),
          } } : {}),
        } } : {}),
      },
    }));
  }, { layout, cardSize, bands, scene, display, tapRotation, motion, collapsedZone, summaryScale, railScale, dismissedHints, commandZoneDisplay, logPanelLastChoice, language });
  await page.goto("/");
  if (startAt === "menu") return;
  await page.getByRole("button", { name: language === "de" ? "Spielzustand laden" : "Load Game State", exact: true }).click();
  const restored = restoredState ?? (scene === "linked-exile" ? linkedSave : scene === "dock-badges" ? dockSave : null);
  const state = boardState(seats, withBattle, scene, auraCount, attachmentZone);
  const loaded = licidCount ? withLicids(state, licidCount) : state;
  await page.getByRole("textbox").fill(JSON.stringify(restored ?? (companion ? withCompanion(loaded) : loaded)));
  await page.getByRole("button", { name: language === "de" ? "Laden" : "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
}

async function changeCardSize(page: Page, cardSize: CardSizePreference) {
  await page.evaluate((cardSize) => {
    const value: unknown = JSON.parse(localStorage.getItem("phase-preferences") ?? "null");
    if (!value || typeof value !== "object" || !("state" in value)
      || !value.state || typeof value.state !== "object") throw new Error("No saved preferences");
    Object.assign(value.state, { cardSize });
    localStorage.setItem("phase-preferences", JSON.stringify(value));
  }, cardSize);
  await page.reload();
  await expect.poll(() => page.evaluate(() =>
    Number(document.documentElement.style.getPropertyValue("--card-size-scale")),
  )).toBe(cardSize === "small" ? 0.8 : cardSize === "large" ? 1.25 : 1);
}


// ---- PERF PROBE (throwaway, not for commit) ----
const PROBE_CARDS = [
  "wurmcoil engine", "serra angel", "nightveil specter",
  "llanowar elves", "birds of paradise", "sol ring",
  "lightning bolt", "grizzly bears", "pithing needle", "wild growth", "progenitus", "song of the dryads",
  "forest", "island", "swamp", "plains", "mountain",
] as const;

function bigCommanderState(perLibrary: number, perBattlefield: number) {
  const base = boardState(4) as Record<string, unknown> & { objects: Record<string, unknown>; players: Record<string, unknown>[]; battlefield: number[] };
  const objects: Record<string, unknown> = { ...base.objects };
  const battlefield = [...base.battlefield];
  const players = base.players.map((player, seat) => {
    const library: number[] = [];
    for (let index = 0; index < perLibrary; index++) {
      const id = 10000 + seat * 1000 + index;
      const key = PROBE_CARDS[(seat * 7 + index) % PROBE_CARDS.length] as keyof typeof database;
      objects[id] = boardObject(key, id, seat, "Library");
      library.push(id);
    }
    for (let index = 0; index < perBattlefield; index++) {
      const id = 20000 + seat * 1000 + index;
      const key = PROBE_CARDS[(seat * 5 + index) % PROBE_CARDS.length] as keyof typeof database;
      objects[id] = boardObject(key, id, seat, "Battlefield", { entered_battlefield_turn: 0 });
      battlefield.push(id);
    }
    return { ...player, library, life: 40 };
  });
  const ids = Object.keys(objects).map(Number);
  return {
    ...base,
    format_config: {
      ...("format_config" in nativeDefaults ? nativeDefaults.format_config as object : {}),
      format: "Commander", starting_life: 40, deck_size: { type: "Exactly", data: 100 },
      min_players: 2, max_players: 4, uses_commander: true, command_zone: true, singleton: true, commander_damage_threshold: 21,
    },
    players, objects, battlefield, next_object_id: Math.max(...ids) + 1,
  };
}

test("PERF PROBE: 4-seat commander checkpoint and vfx geometry cost", async ({ page }) => {
  test.setTimeout(600_000);
  const perLibrary = Number(process.env.PROBE_LIBRARY ?? 620);
  const perBattlefield = Number(process.env.PROBE_BATTLEFIELD ?? 25);
  const state = bigCommanderState(perLibrary, perBattlefield);
  console.log(`PROBE input-state-bytes ${JSON.stringify(state).length}`);
  page.on("console", (message) => { if (message.text().startsWith("PROBE")) console.log(message.text()); });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const stats = { on: false, parse: [] as number[][], put: [] as number[][], data: [] as number[][], rect: [] as number[], rectCanvas: [] as number[], longtasks: [] as number[], clicks: [] as string[] };
    w.__probe = stats;
    const parse = JSON.parse;
    JSON.parse = function (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) {
      if (!stats.on || typeof text !== "string" || text.length < 200_000) return parse.call(JSON, text, reviver);
      const t = performance.now();
      const value = parse.call(JSON, text, reviver);
      stats.parse.push([performance.now() - t, text.length]);
      return value;
    } as typeof JSON.parse;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (!stats.on) return put.call(this, value, key);
      const t = performance.now();
      const request = put.call(this, value, key);
      stats.put.push([performance.now() - t, String(key).length]);
      return request;
    };
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (!stats.on) return rect.call(this);
      const t = performance.now();
      const value = rect.call(this);
      const dt = performance.now() - t;
      if (this instanceof HTMLCanvasElement) stats.rectCanvas.push(dt); else stats.rect.push(dt);
      return value;
    };
    const wrap = (listener: unknown) => typeof listener !== "function" ? listener : function (this: unknown, event: MessageEvent) {
      if (stats.on) {
        const t = performance.now();
        void event.data;
        const dt = performance.now() - t;
        if (dt > 0.5) stats.data.push([dt]);
      }
      return (listener as (event: MessageEvent) => unknown).call(this, event);
    };
    const add = Worker.prototype.addEventListener;
    Worker.prototype.addEventListener = function (this: Worker, type: string, listener: unknown, options?: unknown) {
      return add.call(this, type, (type === "message" ? wrap(listener) : listener) as EventListener, options as AddEventListenerOptions);
    } as typeof Worker.prototype.addEventListener;
    const descriptor = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage")!;
    Object.defineProperty(Worker.prototype, "onmessage", {
      ...descriptor,
      set(this: Worker, listener: unknown) { descriptor.set!.call(this, wrap(listener)); },
    });
    try {
      new PerformanceObserver((list) => {
        if (stats.on) for (const entry of list.getEntries()) stats.longtasks.push(entry.duration);
      }).observe({ type: "longtask", buffered: false });
    } catch { /* no longtask */ }
  });
  await loadBoard(page, { seats: 4, motion: "normal", restoredState: state });
  await page.waitForTimeout(3000);
  await page.evaluate(() => { (window as unknown as { __probe: { on: boolean } }).__probe.on = true; });
  const pass = page.getByRole("button", { name: /^(Pass|Pass priority|Pass turn|OK|Done|No blocks|Skip|Resolve|Confirm|Continue|Keep)$/ });
  const started = Date.now();
  const durationMs = Number(process.env.PROBE_MS ?? 60_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Debugger.enable");
  const heartbeat = async () => {
    const ok = await Promise.race([
      page.evaluate(() => performance.now()).then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 15_000)),
    ]);
    if (ok) return true;
    const paused = new Promise<unknown>((resolve) => cdp.once("Debugger.paused", resolve));
    await cdp.send("Debugger.pause");
    const event = await Promise.race([paused, new Promise((resolve) => setTimeout(() => resolve(null), 15_000))]) as { callFrames?: { functionName: string; url: string; location: { lineNumber: number; columnNumber: number } }[]; asyncStackTrace?: unknown } | null;
    console.log(`PROBE BLOCKED t=${Date.now() - started} frames=${JSON.stringify((event?.callFrames ?? []).slice(0, 25).map((f) => `${f.functionName}@${f.url.split("/").pop()}:${f.location.lineNumber}:${f.location.columnNumber}`))}`);
    return false;
  };
  let lastProgress = Date.now();
  let fired = false;
  const watchdog = setInterval(() => {
    if (fired || Date.now() - lastProgress < 20_000) return;
    fired = true;
    const paused = new Promise<unknown>((resolve) => cdp.once("Debugger.paused", resolve));
    void cdp.send("Debugger.pause").catch((error) => console.log(`PROBE pause-failed ${String(error)}`));
    void paused.then((event) => {
      const frames = (event as { callFrames?: { functionName: string; url: string; location: { lineNumber: number; columnNumber: number } }[] }).callFrames ?? [];
      console.log(`PROBE STUCK t=${Date.now() - started} frames=${JSON.stringify(frames.slice(0, 40).map((f) => `${f.functionName}@${f.url.split("/").pop()}:${f.location.lineNumber}:${f.location.columnNumber}`))}`);
      return cdp.send("Debugger.resume");
    });
  }, 2_000);
  while (Date.now() - started < durationMs) {
    lastProgress = Date.now();
    if (!(await heartbeat())) break;
    const count = await pass.count();
    let clicked = false;
    for (let index = 0; index < count; index++) {
      const button = pass.nth(index);
      if (await button.isVisible().catch(() => false) && await button.isEnabled().catch(() => false)) {
        const label = (await button.textContent().catch(() => "")) ?? "";
        await button.click({ timeout: 2000 }).catch(() => {});
        await page.evaluate((label) => { (window as unknown as { __probe: { clicks: string[] } }).__probe.clicks.push(label); }, label);
        clicked = true;
        break;
      }
    }
    await page.waitForTimeout(clicked ? 300 : 500);
  }
  clearInterval(watchdog);
  const stats = await page.evaluate(() => {
    const s = (window as unknown as { __probe: Record<string, unknown> }).__probe;
    s.on = false;
    return JSON.parse(JSON.stringify(s));
  }) as { parse: number[][]; put: number[][]; data: number[][]; rect: number[]; rectCanvas: number[]; longtasks: number[]; clicks: string[] };
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const pct = (values: number[], p: number) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0; };
  const summary = {
    windowMs: durationMs,
    clicks: stats.clicks.length, clickLabels: [...new Set(stats.clicks)],
    parse: { n: stats.parse.length, totalMs: sum(stats.parse.map((x) => x[0])), p50: pct(stats.parse.map((x) => x[0]), 0.5), max: pct(stats.parse.map((x) => x[0]), 1), bytesMax: Math.max(0, ...stats.parse.map((x) => x[1])), bytesMin: Math.min(...stats.parse.map((x) => x[1])) },
    put: { n: stats.put.length, totalMs: sum(stats.put.map((x) => x[0])), p50: pct(stats.put.map((x) => x[0]), 0.5), max: pct(stats.put.map((x) => x[0]), 1) },
    workerMessageDecode: { nOver0_5ms: stats.data.length, totalMs: sum(stats.data.map((x) => x[0])), max: pct(stats.data.map((x) => x[0]), 1) },
    rectCanvas: { n: stats.rectCanvas.length, totalMs: sum(stats.rectCanvas), p50: pct(stats.rectCanvas, 0.5), p99: pct(stats.rectCanvas, 0.99), max: pct(stats.rectCanvas, 1) },
    rectOther: { n: stats.rect.length, totalMs: sum(stats.rect) },
    longtasks: { n: stats.longtasks.length, totalMs: sum(stats.longtasks), max: pct(stats.longtasks, 1) },
  };
  console.log(`PROBE summary ${JSON.stringify(summary)}`);
  console.log(`PROBE raw-parse ${JSON.stringify(stats.parse.slice(0, 80))}`);
  console.log(`PROBE raw-put ${JSON.stringify(stats.put.slice(0, 80))}`);
});
