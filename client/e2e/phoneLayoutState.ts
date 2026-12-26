/// <reference lib="dom" />
// Game states for the phone-layout spec, built from the serialized adapter contracts and loaded through the
// shipped "Load Game State" UI into the real WASM engine. Names, costs, types, stats and Oracle text are the
// printed ones; the typed ability arrays are left empty because these states exist to be laid out, not played.
// The fixtures that need typed abilities use the engine's committed card export.
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import { type GameState, type PersistedGameState, persistedGameStateView } from "../src/adapter/types";
import { FORMAT_REGISTRY } from "../src/data/formatRegistry";

function readJson(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path} is not an object`);
  return Object.fromEntries(Object.entries(value));
}
const envelope = readJson("../../fixtures/adapter-contract/state_update.json");
const nativeDefaults = Object.fromEntries(Object.entries((envelope.data as { state: object }).state));
const nativeObjectDefaults = readJson("../../fixtures/adapter-contract/game_object.json");
const nativePlayerDefaults = Object.fromEntries(Object.entries((nativeDefaults.players as object[])[0]));
const targetSave = readJson("./fixtures/gameChromeTargetSave.json") as {
  state: {
    objects: Record<number, object>; stack: object[];
    waiting_for: { data: { pending_cast: { object_id: number } } };
  };
};
// Two saves the engine wrote (see each .provenance), loaded as they are where a case checks what the engine does with
// a tap: a four-seat Free-for-All choosing Lightning Bolt's target, and a Planechase game paused on Susan Foreman's
// planar-deck choice.
export const BOLT_SAVE = readFileSync(new URL("./fixtures/phoneTargetSave.json", import.meta.url), "utf8");
export const PLANAR_SAVE = readFileSync(new URL("./fixtures/phonePlanarSave.json", import.meta.url), "utf8");
const pendingCast = targetSave.state.waiting_for.data.pending_cast;

const exportedCards = (letter: string) => readFileSync(new URL(`../../crates/engine/tests/fixtures/integration_cards/${letter}.jsonl`, import.meta.url), "utf8").split("\n");
const exported = exportedCards("c");
const courser = (JSON.parse(exported.find((line) => line.startsWith('{"key":"courser of kruphix",'))!) as {
  card: {
    name: string; mana_cost: object; card_type: { core_types: string[] }; power: { type: string; value: number }; toughness: { type: string; value: number };
    oracle_text: string; static_abilities: object[];
  };
}).card;

/** An Island that taps for mana. */
const island = (JSON.parse(exportedCards("i").find((line) => line.startsWith('{"key":"island",'))!) as { card: { abilities: object[] } }).card;

/** "When this enchantment enters, you become the monarch." */
const court = (JSON.parse(exported.find((line) => line.startsWith('{"key":"court of cunning",'))!) as {
  card: { name: string; mana_cost: object; card_type: { core_types: string[] }; oracle_text: string; triggers: object[] };
}).card;

const curse = (JSON.parse(exported.find((line) => line.startsWith('{"key":"curse of bloodletting",'))!) as {
  card: { name: string; mana_cost: object; card_type: { core_types: string[] }; oracle_text: string; keywords: object[]; replacements: object[] };
}).card;

const copyEnchantment = (JSON.parse(exported.find((line) => line.startsWith('{"key":"copy enchantment",'))!) as {
  card: { name: string; mana_cost: object; card_type: { supertypes: string[]; core_types: string[]; subtypes: string[] }; oracle_text: string; keywords: object[]; replacements: object[] };
}).card;

const platinumAngel = (JSON.parse(exportedCards("p").find((line) => line.startsWith('{"key":"platinum angel",'))!) as {
  card: typeof courser & { keywords: object[] };
}).card;

const noAbilities = { abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [] };
const land = (name: string, subtypes: string[], oracle_text: string) => ({
  name, mana_cost: { type: "NoCost" }, card_type: { supertypes: ["Basic"], core_types: ["Land"], subtypes },
  power: null, toughness: null, loyalty: null, defense: null, oracle_text, ...noAbilities,
});
const creature = (name: string, generic: number, shards: string[], subtypes: string[], power: number, toughness: number, oracle_text: string | null) => ({
  name, mana_cost: { type: "Cost", generic, shards }, card_type: { supertypes: [], core_types: ["Creature"], subtypes },
  power: { type: "Fixed", value: power }, toughness: { type: "Fixed", value: toughness }, loyalty: null, defense: null, oracle_text, ...noAbilities,
});
const spell = (name: string, core: string, generic: number, shards: string[], oracle_text: string) => ({
  name, mana_cost: { type: "Cost", generic, shards }, card_type: { supertypes: [], core_types: [core], subtypes: [] },
  power: null, toughness: null, loyalty: null, defense: null, oracle_text, ...noAbilities,
});
export const database = {
  island: land("Island", ["Island"], "({T}: Add {U}.)"),
  forest: land("Forest", ["Forest"], "({T}: Add {G}.)"),
  mountain: land("Mountain", ["Mountain"], "({T}: Add {R}.)"),
  "grizzly bears": creature("Grizzly Bears", 1, ["Green"], ["Bear"], 2, 2, null),
  "llanowar elves": creature("Llanowar Elves", 0, ["Green"], ["Elf", "Druid"], 1, 1, "{T}: Add {G}."),
  "serra angel": creature("Serra Angel", 3, ["White", "White"], ["Angel"], 4, 4, "Flying, vigilance"),
  "savannah lions": creature("Savannah Lions", 0, ["White"], ["Cat"], 2, 1, null),
  "mother of runes": creature("Mother of Runes", 0, ["White"], ["Human", "Cleric"], 1, 1, "{T}: Target creature you control gains protection from the color of your choice until end of turn."),
  "birds of paradise": creature("Birds of Paradise", 0, ["Green"], ["Bird"], 0, 1, "Flying\n{T}: Add one mana of any color."),
  "lightning bolt": spell("Lightning Bolt", "Instant", 0, ["Red"], "Lightning Bolt deals 3 damage to any target."),
  "giant growth": spell("Giant Growth", "Instant", 0, ["Green"], "Target creature gets +3/+3 until end of turn."),
  counterspell: spell("Counterspell", "Instant", 0, ["Blue", "Blue"], "Counter target spell."),
  "cryptic command": spell("Cryptic Command", "Instant", 1, ["Blue", "Blue", "Blue"], "Choose two —\n• Counter target spell.\n• Return target permanent to its owner's hand.\n• Tap all creatures your opponents control.\n• Draw a card."),
  "sol ring": spell("Sol Ring", "Artifact", 1, [], "{T}: Add {C}{C}."),
  "courser of kruphix": courser,
  "court of cunning": court,
  "copy enchantment": copyEnchantment,
  "curse of bloodletting": curse,
  "platinum angel": platinumAngel,
};
type Key = keyof typeof database;
const BOARD_CREATURES: Key[] = ["serra angel", "grizzly bears", "llanowar elves", "savannah lions", "mother of runes", "birds of paradise"];
const BOARD_LANDS: Key[] = ["island", "forest", "mountain"];
const HAND: Key[] = ["lightning bolt", "giant growth", "counterspell", "cryptic command", "island", "forest", "serra angel"];
const FIRST_HAND_ID = 900;
const LIBRARY: Key[] = ["forest", "island", "mountain"];

function objectFor(key: Key, id: number, owner: number, zone: string, overrides: Record<string, unknown> = {}) {
  const card = database[key];
  const power = "power" in card && card.power ? card.power.value : null;
  const toughness = "toughness" in card && card.toughness ? card.toughness.value : null;
  return {
    ...nativeObjectDefaults, id, card_id: id, owner, controller: owner, zone,
    name: card.name, base_name: card.name, card_types: card.card_type, base_card_types: card.card_type,
    mana_cost: card.mana_cost, base_mana_cost: card.mana_cost, power, base_power: power, toughness, base_toughness: toughness,
    loyalty: null, base_loyalty: null, color: [], base_color: [], keywords: [], base_keywords: [], abilities: [], base_abilities: [],
    trigger_definitions: [], base_trigger_definitions: [], static_definitions: [], base_static_definitions: [],
    replacement_definitions: [], base_replacement_definitions: [], counters: {}, timestamp: 1, entered_battlefield_turn: 0, ...overrides,
  };
}

/** Every seat has three lands, a Sol Ring and six creatures; seat 0 holds the opening seven and a three-card library. */
function buildState(seats: number) {
  const objects: ReturnType<typeof objectFor>[] = [];
  let nextId = 100;
  for (let seat = 0; seat < seats; seat++) {
    BOARD_LANDS.forEach((key, index) => objects.push(objectFor(key, nextId++, seat, "Battlefield", { tapped: index === 0 })));
    objects.push(objectFor("sol ring", nextId++, seat, "Battlefield"));
    BOARD_CREATURES.forEach((key, index) => objects.push(objectFor(key, nextId++, seat, "Battlefield", { tapped: index === 3 })));
  }
  const handIds = HAND.map((key, index) => {
    const id = FIRST_HAND_ID + index;
    objects.push(objectFor(key, id, 0, "Hand"));
    return id;
  });
  const libraryIds = LIBRARY.map((key, index) => { objects.push(objectFor(key, 950 + index, 0, "Library")); return 950 + index; });
  return {
    handIds, libraryIds,
    state: {
      ...nativeDefaults,
      // Free-for-All seats six at most; a bigger table is a Commander Draft pod, which the engine seats to eight.
      format_config: seats > 6 ? FORMAT_REGISTRY.find((entry) => entry.format === "CommanderDraft")!.default_config
        : seats > 2 ? { ...(nativeDefaults.format_config as object), format: "FreeForAll", starting_life: 40, min_players: 2, max_players: seats, team_based: false } : nativeDefaults.format_config,
      rng_seed: 1, turn_number: 3, active_player: 0, phase: "PreCombatMain",
      players: Array.from({ length: seats }, (_, id) => ({
        ...nativePlayerDefaults, id, life: seats > 2 ? 40 : 20, library: id === 0 ? libraryIds : [], hand: id === 0 ? handIds : [], graveyard: [],
      })),
      seat_order: Array.from({ length: seats }, (_, id) => id),
      objects: Object.fromEntries(objects.map((o) => [o.id, o])),
      battlefield: objects.filter((o) => o.zone === "Battlefield").map((o) => o.id),
      stack: [], exile: [], command_zone: [], priority_player: 0, priority_passes: [],
      waiting_for: { type: "Priority", data: { player: 0 } }, priority_passing_modes: { 0: "FullControl" },
    } as Record<string, unknown>,
  };
}

const waiting = (state: Record<string, unknown>, type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ ...state, waiting_for: { type, data }, ...extra });

export type PhoneScene = "board" | "yields" | "library" | "mulligan" | "bottom" | "gameover" | "mode" | "stack" | "scry" | "surveil" | "attackers" | "blockers" | "target" | "cost";

/** Cryptic Command's mode picker. */
function modeChoice(state: Record<string, unknown>) {
  const modal = { min_choices: 2, max_choices: 2, mode_count: 4, allow_repeat_modes: false, mode_descriptions: ["Counter target spell.", "Return target permanent to its owner's hand.", "Tap all creatures your opponents control.", "Draw a card."] };
  return waiting(state, "ModeChoice", { player: 0, modal, pending_cast: pendingCast });
}

export function sceneState(scene: PhoneScene, seats: number): Record<string, unknown> {
  const { state, libraryIds } = buildState(seats);
  switch (scene) {
    case "board":
      // Seat 1 is the monarch: its tab carries a badge with a tap of its own.
      return { ...state, monarch: 1 };
    case "yields":
      // Seat 0 passes on every copy of one trigger, so the rail shows its summary chip.
      return { ...state, priority_yields: [{ player: 0, target: { AllCopies: { card_id: 1, trigger_description: null } } }] };
    case "library": {
      // Seat 0's Courser of Kruphix plays with the top card of its library revealed, so the engine shows that card and
      // the pile opens the library viewer. Seat 0 has no lands: on a phone held upright they can lie over the piles.
      const objects = state.objects as Record<number, ReturnType<typeof objectFor> & { card_types: { core_types: string[] } }>;
      const revealer = { static_definitions: courser.static_abilities, base_static_definitions: courser.static_abilities };
      objects[945] = objectFor("courser of kruphix", 945, 0, "Battlefield", revealer);
      const battlefield = (state.battlefield as number[])
        .filter((id) => !(objects[id].controller === 0 && objects[id].card_types.core_types.includes("Land")));
      return { ...state, objects, battlefield: [...battlefield, 945] };
    }
    case "mulligan":
      return waiting(state, "MulliganDecision", { pending: [{ player: 0, mulligan_count: 0, phase: { type: "Declare" } }], free_first_mulligan: seats > 2 }, { turn_number: 1, phase: "Untap" });
    case "bottom":
      // One card is owed: with more than two players the first mulligan is free, so that takes two.
      return waiting(state, "MulliganDecision", { pending: [{ player: 0, mulligan_count: seats > 2 ? 2 : 1, phase: { type: "BottomCards", count: 1, then: { type: "Keep" } } }], free_first_mulligan: seats > 2 }, { turn_number: 1, phase: "Untap" });
    case "gameover":
      return waiting(state, "GameOver", { winner: 0 });
    case "mode":
      return modeChoice(state);
    case "stack": {
      // The mode picker with an opponent's Lightning Bolt already on the stack, so the stack panel and its tab show.
      const objects = state.objects as Record<number, ReturnType<typeof objectFor>>;
      objects[940] = objectFor("lightning bolt", 940, 1, "Stack");
      const stack = [{ id: 940, source_id: 940, controller: 1, kind: { type: "Spell", data: { card_id: 940, actual_mana_spent: 1, casting_variant: "Normal" } } }];
      return modeChoice({ ...state, objects, stack });
    }
    case "cost": {
      // An optional kicker-style cost: a dialog that has both a Close button and the move-out-of-the-way tab.
      const cost = { type: "Optional", data: { cost: { type: "Mana", cost: { type: "Cost", shards: ["Red"], generic: 1 } } } };
      return waiting(state, "OptionalCostChoice", { player: 0, cost, times_kicked: 0, pending_cast: pendingCast });
    }
    case "scry":
      return waiting(state, "ScryChoice", { player: 0, cards: libraryIds });
    case "surveil":
      return waiting(state, "SurveilChoice", { player: 0, cards: libraryIds });
    case "attackers": {
      // Seat 0's untapped creatures may attack seat 1.
      const objects = state.objects as Record<number, ReturnType<typeof objectFor> & { tapped?: boolean }>;
      const attackers = (state.battlefield as number[]).filter((id) =>
        objects[id].controller === 0 && !objects[id].tapped && objects[id].card_types.core_types.includes("Creature"));
      return waiting(state, "DeclareAttackers", { player: 0, valid_attacker_ids: attackers, valid_attack_targets: [{ type: "Player", data: 1 }] }, { phase: "DeclareAttackers" });
    }
    case "blockers": {
      // Seat 1's creatures attack, and seat 0's untapped creatures may block them.
      const objects = state.objects as Record<number, ReturnType<typeof objectFor> & { tapped?: boolean }>;
      const creatures = (state.battlefield as number[]).filter((id) => objects[id].card_types.core_types.includes("Creature"));
      const blockers = creatures.filter((id) => objects[id].controller === 0 && !objects[id].tapped);
      const attackers = creatures.filter((id) => objects[id].controller === 1);
      // The prompt as the engine publishes it (one block each), with the combat it belongs to.
      return waiting(state, "DeclareBlockers", {
        player: 0, valid_blocker_ids: blockers,
        valid_block_targets: Object.fromEntries(blockers.map((id) => [id, attackers])),
        block_capacities: Object.fromEntries(blockers.map((id) => [id, 1])),
        block_draft_rooms: Object.fromEntries(blockers.map((id) => [id, [1]])),
      }, {
        phase: "DeclareBlockers", active_player: 1,
        combat: {
          attackers: attackers.map((id) => ({ object_id: id, defending_player: 0, attack_target: { type: "Player", data: 0 }, band_id: null })),
          blocker_assignments: {}, blocker_to_attacker: {}, blockers_declared_by: [], pending_blocker_declaration_events: [],
          damage_assignments: {}, first_strike_done: false, damage_step_index: null, pending_damage: [], regular_damage_done: false,
        },
      });
    }
    case "target": {
      const legal = [...Array.from({ length: seats }, (_, p) => ({ Player: p })), ...[100, 101, 102].map((id) => ({ Object: id }))];
      const slot = { effect_detail: { type: "None" }, effect_kind: "DealDamage", legal_targets: legal, optional: false };
      return waiting(state, "TargetSelection", { player: 0, pending_cast: pendingCast, target_slots: [slot], selection: { current_legal_targets: legal, current_slot: 0 } });
    }
  }
}

const FIRST_CURSE_AURA_ID = 946;
const COPY_ENCHANTMENT_ID = 945;

/** Seat 0's copies of Curse of Bloodletting on `player`: the engine lists a player's Auras from their attachments. */
export function withCurseOn(state: Record<string, unknown>, player: number, count = 1): Record<string, unknown> {
  const auras = Array.from({ length: count }, (_, index) => objectFor("curse of bloodletting", FIRST_CURSE_AURA_ID + 1000 * player + index, 0, "Battlefield", {
    attached_to: { type: "Player", data: player }, keywords: curse.keywords, base_keywords: curse.keywords,
    replacement_definitions: curse.replacements, base_replacement_definitions: curse.replacements,
  }));
  return {
    ...state, objects: { ...(state.objects as object), ...Object.fromEntries(auras.map((aura) => [aura.id, aura])) },
    battlefield: [...(state.battlefield as number[]), ...auras.map((aura) => aura.id)],
  };
}

export function withLifeTotal(state: Record<string, unknown>, playerId: number, life: number): Record<string, unknown> {
  return {
    ...state,
    players: (state.players as Array<{ id: number }>).map((player) =>
      player.id === playerId ? { ...player, life } : player),
  };
}

/** CR 101.2 and 704.5c: Platinum Angel keeps its controller in play even at ten poison. */
export function withPlatinumAngel(state: Record<string, unknown>, player: number): Record<string, unknown> {
  const angel = objectFor("platinum angel", 944, player, "Battlefield", {
    keywords: platinumAngel.keywords, base_keywords: platinumAngel.keywords,
    static_definitions: platinumAngel.static_abilities, base_static_definitions: platinumAngel.static_abilities,
  });
  return {
    ...state, objects: { ...(state.objects as object), [angel.id]: angel },
    battlefield: [...(state.battlefield as number[]), angel.id],
  };
}

/** Seat 0's Copy Enchantment asking which enchantment to copy as it enters (CR 707.5): `count` Curse of Bloodletting Auras
 *  on `player` are the engine's legal copy sources, and the Copy Enchantment itself is on the battlefield. */
export function withCopyEnchantmentChoice(state: Record<string, unknown>, player: number, count = 2): Record<string, unknown> {
  const withAuras = withCurseOn(state, player, count);
  const copy = objectFor("copy enchantment", COPY_ENCHANTMENT_ID, 0, "Battlefield", {
    replacement_definitions: copyEnchantment.replacements, base_replacement_definitions: copyEnchantment.replacements,
  });
  return waiting({
    ...withAuras,
    objects: { ...(withAuras.objects as object), [COPY_ENCHANTMENT_ID]: copy },
    battlefield: [...(withAuras.battlefield as number[]), COPY_ENCHANTMENT_ID],
    active_player: 0, priority_player: 0, turn_decision_controller: 0,
  }, "CopyTargetChoice", {
    player: 0, source_id: COPY_ENCHANTMENT_ID,
    valid_targets: Array.from({ length: count }, (_, index) => FIRST_CURSE_AURA_ID + 1000 * player + index),
    purpose: { type: "BecomeCopy" },
  });
}

/** Give the target scene the Bolt and provisional stack entry its pending cast refers to. */
export function withPlayableBolt(state: Record<string, unknown>): Record<string, unknown> {
  const bolt = pendingCast.object_id;
  const { [FIRST_HAND_ID]: _bolt, ...objects } = state.objects as Record<number, object>;
  return {
    ...state, objects: { ...objects, [bolt]: targetSave.state.objects[bolt] }, stack: targetSave.state.stack,
    players: (state.players as Array<{ id: number; hand: number[] }>).map((player) =>
      player.id === 0 ? { ...player, hand: player.hand.map((id) => id === FIRST_HAND_ID ? bolt : id) } : player),
  };
}

/** Seat badges for `seats`. The first of them is the monarch, and with `many` also has the initiative: a game has one
 *  holder of each. `many` gives every seat the City's Blessing, a Ring level and five kinds of counter. */
export function withBadges(state: Record<string, unknown>, seats: number[], load: "one" | "many", poison = 3): Record<string, unknown> {
  if (load === "one") return { ...state, monarch: seats[0] };
  const counters = { poison_counters: poison, energy: 4, speed: 2, player_counters: { Rad: 2, Experience: 3 } };
  return {
    ...state, monarch: seats[0], initiative: seats[0], city_blessing: seats, ring_level: Object.fromEntries(seats.map((seat) => [seat, 2])),
    players: (state.players as Array<{ id: number }>).map((player) => (seats.includes(player.id) ? { ...player, ...counters } : player)),
  };
}

/** Seat 0 can cast Court of Cunning and take the crown from seat 1. It is already night. */
export function courtState(seats: number): Record<string, unknown> {
  const { state } = buildState(seats);
  const objects = state.objects as Record<number, ReturnType<typeof objectFor>>;
  const triggers = { trigger_definitions: court.triggers, base_trigger_definitions: court.triggers };
  objects[960] = objectFor("court of cunning", 960, 0, "Hand", {
    ...triggers, color: ["Blue"], base_color: ["Blue"],
  });
  const islands = [961, 962, 963];
  for (const id of islands) objects[id] = objectFor("island", id, 0, "Battlefield", { abilities: island.abilities, base_abilities: island.abilities });
  const players = (state.players as Array<{ id: number; hand: number[] }>)
    .map((player) => (player.id === 0 ? { ...player, hand: [...player.hand, 960] } : player));
  return { ...state, objects, players, battlefield: [...(state.battlefield as number[]), ...islands], monarch: 1, day_night: "Night" };
}

type Preferences = { animationSpeedMultiplier?: number; [key: string]: unknown };

/** Token art sidecars a spec can serve with the board: the designation token lookups, and one blank bitmap for every CDN URL. */
export interface SaveArt {
  scryfallData: Record<string, unknown>;
  tokenImages?: Record<string, unknown>;
}

/** Load a scene through the shipped Load Game State UI and wait for the board. */
export async function openScene(page: Page, scene: PhoneScene, seats: number, layout: "auto" | "split" = "auto", preferences: Preferences = {}): Promise<void> {
  await openSave(page, JSON.stringify(sceneState(scene, seats)), layout, preferences);
}

/** Load a saved game through the same UI. Nothing moves, unless `preferences` sets an animation speed. */
export async function openSave(
  page: Page, save: string, layout: "auto" | "split" = "auto", preferences: Preferences = {}, cardData: Record<string, unknown> = database,
  art?: SaveArt,
): Promise<void> {
  await page.emulateMedia({ reducedMotion: (preferences.animationSpeedMultiplier ?? 0) > 0 ? "no-preference" : "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: cardData }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: art?.scryfallData ?? {} }));
  await page.route("**/scryfall-token-images.json", (route) => route.fulfill({ json: art?.tokenImages ?? {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.route("https://api.scryfall.com/**", (route) => route.fulfill({ json: { object: "list", total_cards: 0, has_more: false, data: [] } }));
  if (art) {
    // Every designation picture is the same tiny bitmap: the client needs it decoded, not its art.
    const bitmap = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await page.route("https://cards.scryfall.io/**", (route) => route.fulfill({ contentType: "image/png", body: bitmap }));
  }
  await page.addInitScript(([multiplayerBoardLayout, preferences]) => {
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", multiplayerSplitLayoutNudgeDismissed: true, dismissedFlowHelpNudge: true, dismissedSandboxToolsNudge: true, dismissedReportCardNudge: true,
        animationSpeedMultiplier: 0, masterVolume: 0, sfxVolume: 0, musicVolume: 0, boardBackground: "none", nativeEngineEnabled: false,
        priorityPassingMode: "FullControl", logPanelLastChoice: "closed", cardPreviewMode: "side", multiplayerBoardLayout,
        ...preferences,
      },
    }));
  }, [layout, preferences] as const);
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(save);
  // The loaded game's id seeds the opponent names, and they decide how the target buttons wrap. With this one they
  // are short (Ajani, Karn, Jace), so on a phone on its side Cancel joins their row. Only the load's own id is fixed:
  // the app needs its other ids to differ.
  await page.evaluate(() => {
    const random = crypto.randomUUID.bind(crypto);
    crypto.randomUUID = () => {
      crypto.randomUUID = random;
      return "00000000-0000-4000-8000-000000000008";
    };
  });
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.locator("[data-testid=player-area-0]")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: "Dismiss", exact: true }).click({ timeout: 1500 }).catch(() => undefined);
}

/** The loaded game as the app's autosave holds it, which is the engine's own state after each action. */
export async function savedGame(page: Page): Promise<GameState> {
  const saved = await page.evaluate(async (): Promise<PersistedGameState | undefined> => {
    const meta = JSON.parse(localStorage.getItem("phase-active-game") ?? "null") as { id: string } | null;
    if (!meta) return undefined;
    const { promise, resolve, reject } = Promise.withResolvers<PersistedGameState | undefined>();
    const request = indexedDB.open("phase-game-state");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("phase-game-state", "readonly");
      const record = transaction.objectStore("phase-game-state").get(`phase-game:${meta.id}`);
      transaction.oncomplete = () => { db.close(); resolve(record.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error); };
    };
    return promise;
  });
  if (!saved) throw new Error("the loaded game has no autosave");
  return persistedGameStateView(saved);
}
