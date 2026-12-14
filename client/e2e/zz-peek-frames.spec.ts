// @ts-nocheck: scratch capture spec, never pushed.
// Live board zoom: the clipping/overlap matrix at several sizes, plus wheel, key and pinch input
// against the real built client and WASM adapter. The page callbacks run in the browser.
/// <reference lib="dom" />
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Browser, type CDPSession, type Page } from "@playwright/test";

const FRAMES = "/tmp/hs-peek-main";

const envelope: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8"));
const objectContract: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/game_object.json", import.meta.url), "utf8"));
function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} is not an object`);
  return Object.fromEntries(Object.entries(value));
}
const nativeDefaults = asRecord(asRecord(asRecord(envelope, "envelope").data, "data").state, "state");
const nativeObject = asRecord(objectContract, "game object");
const playersContract = nativeDefaults.players;
if (!Array.isArray(playersContract)) throw new Error("no players in contract");
const nativePlayer = asRecord(playersContract[0], "player");

// Identical permanents stack into one group by design, so the lands use five basic names and
// the creatures differ in power: every card below is its own group (or one of few), and an
// overlap between two of them is a real collision rather than a stagger.
let handCount = 5;
const BASICS = ["forest", "island", "swamp", "mountain", "plains"] as const;
const landEntry = (name: string, type: string) => ({
  name, mana_cost: { type: "NoCost" },
  card_type: { supertypes: ["Basic"], core_types: ["Land"], subtypes: [type] },
  power: null, toughness: null, loyalty: null, defense: null, oracle_text: `({T}: Add {${type[0]}}.)`,
  abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
});
const battle = {
  name: "Invasion of Kamigawa", mana_cost: { type: "Cost", generic: 3, shards: ["Blue"] },
  card_type: { supertypes: [], core_types: ["Battle"], subtypes: ["Siege"] },
  power: null, toughness: null, loyalty: null, defense: "4",
  oracle_text: "(As a Siege enters, choose an opponent to protect it. You and others can attack it. When it's defeated, exile it, then cast it transformed.)\nWhen this Siege enters, tap target artifact or creature an opponent controls and put a stun counter on it. (If a permanent with a stun counter would become untapped, remove one from it instead.)",
  abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
};
const database = {
  "invasion of kamigawa": battle,
  forest: landEntry("Forest", "Forest"),
  island: landEntry("Island", "Island"),
  swamp: landEntry("Swamp", "Swamp"),
  mountain: landEntry("Mountain", "Mountain"),
  plains: landEntry("Plains", "Plains"),
  "grizzly bears": {
    name: "Grizzly Bears", mana_cost: { type: "Cost", generic: 1, shards: ["Green"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Bear"] },
    power: "2", toughness: "2", loyalty: null, defense: null, oracle_text: null,
    abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
  },
};

function object(key: keyof typeof database, id: number, owner: number, zone: "Battlefield" | "Hand" | "Library", tapped = false, variant = 0) {
  const card = database[key];
  const power = card.power === null ? null : Number(card.power) + variant;
  const toughness = card.toughness === null ? null : Number(card.toughness);
  const color = key === "grizzly bears" ? ["Green"] : [];
  return {
    ...nativeObject,
    id, card_id: key === "grizzly bears" ? 2 : 10 + BASICS.indexOf(key as (typeof BASICS)[number]), owner, controller: owner, zone, tapped,
    name: card.name, base_name: card.name,
    card_types: card.card_type, base_card_types: card.card_type,
    mana_cost: card.mana_cost, base_mana_cost: card.mana_cost,
    power, base_power: power, toughness, base_toughness: toughness,
    loyalty: null, base_loyalty: null, color, base_color: color,
    keywords: [], base_keywords: [], abilities: [], base_abilities: [],
    trigger_definitions: [], base_trigger_definitions: [], static_definitions: [], base_static_definitions: [],
    replacement_definitions: [], base_replacement_definitions: [], counters: {}, timestamp: 1,
    entered_battlefield_turn: 0,
  };
}

function boardState(seats: number, creatures: number, lands: number) {
  let next = 1000;
  const objects: ReturnType<typeof object>[] = [];
  const library: number[][] = [];
  for (let seat = 0; seat < seats; seat++) {
    for (let i = 0; i < creatures; i++) objects.push(object("grizzly bears", next++, seat, "Battlefield", i % 3 === 1, i));
    for (let i = 0; i < lands; i++) objects.push(object(BASICS[i % BASICS.length], next++, seat, "Battlefield", i % 4 === 2));
    library.push([]);
    for (let i = 0; i < 6; i++) { const card = object("forest", next++, seat, "Library"); library[seat].push(card.id); objects.push(card); }
  }
  const hand = Array.from({ length: handCount }, () => object("forest", next++, 0, "Hand"));
  objects.push(...hand);
  return {
    ...nativeDefaults,
    rng_seed: 1,
    players: library.map((lib, id) => ({ ...nativePlayer, id, library: lib, hand: id === 0 ? hand.map((card) => card.id) : [] })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    objects: Object.fromEntries(objects.map((o) => [o.id, o])),
    battlefield: objects.filter((o) => o.zone === "Battlefield").map((o) => o.id),
    next_object_id: next,
    stack: [],
    waiting_for: { type: "Priority", data: { player: 0 } },
    turn_number: 2, priority_passing_modes: { 0: "FullControl" },
  };
}

async function loadBoard(page: Page, { seats = 2, creatures = 8, lands = 8, zoom = 1, motion = "reduced" as "reduced" | "normal" } = {}) {
  await page.emulateMedia({ reducedMotion: motion === "normal" ? "no-preference" : "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
      await page.addInitScript((initial) => {
    if (localStorage.getItem("phase-preferences") !== null) return;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 43,
      state: {
        language: "en", cardSize: "medium", multiplayerBoardLayout: "focused",
        multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 0,
        battlefieldCardDisplay: "full_card", cardPreviewMode: "follow", boardBackground: "none",
        nativeEngineEnabled: false, priorityPassingMode: "FullControl",
        
      },
    }));
  }, zoom);
  await page.goto("/");
  await openState(page, seats, creatures, lands);
}

async function openState(page: Page, seats: number, creatures: number, lands: number) {
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(boardState(seats, creatures, lands)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
  await expect(page.getByTestId("player-area-0").locator("[data-permanent-card]").first()).toBeVisible();
}



const SPELLS = [
  ["harmonize", "Harmonize", 2, ["Green", "Green"], "Sorcery", null],
  ["blossoming bogbeast", "Blossoming Bogbeast", 4, ["Green"], "Creature", "3/3"],
  ["path to exile", "Path to Exile", 0, ["White"], "Instant", null],
  ["crested sunmare", "Crested Sunmare", 3, ["White", "White"], "Creature", "5/5"],
] as const;

function handState(seats: number) {
  const state = boardState(seats, 3, 3);
  const objects = state.objects as Record<number, any>;
  state.players[0].hand.forEach((id: number, i: number) => {
    const spell = i === handCount - 1 ? undefined : SPELLS[i % SPELLS.length];
    if (!spell) return;
    const [, name, generic, shards, type, pt] = spell;
    const types = { supertypes: [], core_types: [type], subtypes: [] };
    const cost = { type: "Cost", generic, shards };
    const [power, toughness] = pt ? pt.split("/").map(Number) : [null, null];
    Object.assign(objects[id], { name, base_name: name, card_types: types, base_card_types: types, mana_cost: cost, base_mana_cost: cost, power, base_power: power, toughness, base_toughness: toughness, card_id: 20 + i });
  });
  return state;
}

async function dismissTips(page: Page) {
  for (let i = 0; i < 4; i++) {
    await page.getByRole("button", { name: "Dismiss", exact: true }).first().click({ timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(600);
  }
}



const ART = {"7eff84f1-f772-497a-b350-bbc93d0230f7": {"oracle_id": "7eff84f1-f772-497a-b350-bbc93d0230f7", "face_names": ["harmonize"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/4/e/4e9c9e24-7f41-402c-b346-e553cee90c58.jpg?1793281397", "art_crop": "https://cards.scryfall.io/art_crop/front/4/e/4e9c9e24-7f41-402c-b346-e553cee90c58.jpg?1793281397", "orientation": "portrait"}], "layout": "normal", "name": "Harmonize", "mana_cost": "{2}{G}{G}", "cmc": 4.0, "type_line": "Sorcery", "colors": ["G"], "color_identity": ["G"], "keywords": []}, "harmonize": {"oracle_id": "7eff84f1-f772-497a-b350-bbc93d0230f7", "face_names": ["harmonize"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/4/e/4e9c9e24-7f41-402c-b346-e553cee90c58.jpg?1793281397", "art_crop": "https://cards.scryfall.io/art_crop/front/4/e/4e9c9e24-7f41-402c-b346-e553cee90c58.jpg?1793281397", "orientation": "portrait"}], "layout": "normal", "name": "Harmonize", "mana_cost": "{2}{G}{G}", "cmc": 4.0, "type_line": "Sorcery", "colors": ["G"], "color_identity": ["G"], "keywords": []}, "30f3c3be-0fe9-463d-a245-e44701aec7f2": {"oracle_id": "30f3c3be-0fe9-463d-a245-e44701aec7f2", "face_names": ["blossoming bogbeast"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/7/6/764054f1-e848-4cee-b623-4861ce15c370.jpg?1783903768", "art_crop": "https://cards.scryfall.io/art_crop/front/7/6/764054f1-e848-4cee-b623-4861ce15c370.jpg?1783903768", "orientation": "portrait"}], "layout": "normal", "name": "Blossoming Bogbeast", "mana_cost": "{4}{G}", "cmc": 5.0, "type_line": "Creature \u2014 Beast", "colors": ["G"], "color_identity": ["G"], "keywords": []}, "blossoming bogbeast": {"oracle_id": "30f3c3be-0fe9-463d-a245-e44701aec7f2", "face_names": ["blossoming bogbeast"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/7/6/764054f1-e848-4cee-b623-4861ce15c370.jpg?1783903768", "art_crop": "https://cards.scryfall.io/art_crop/front/7/6/764054f1-e848-4cee-b623-4861ce15c370.jpg?1783903768", "orientation": "portrait"}], "layout": "normal", "name": "Blossoming Bogbeast", "mana_cost": "{4}{G}", "cmc": 5.0, "type_line": "Creature \u2014 Beast", "colors": ["G"], "color_identity": ["G"], "keywords": []}, "d683d985-9888-4d21-8b5f-69e69ce4a03b": {"oracle_id": "d683d985-9888-4d21-8b5f-69e69ce4a03b", "face_names": ["path to exile"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/c/b/cba7cf86-a9e7-4022-bb46-d9b0f136f3ca.jpg?1793197463", "art_crop": "https://cards.scryfall.io/art_crop/front/c/b/cba7cf86-a9e7-4022-bb46-d9b0f136f3ca.jpg?1793197463", "orientation": "portrait"}], "layout": "normal", "name": "Path to Exile", "mana_cost": "{W}", "cmc": 1.0, "type_line": "Instant", "colors": ["W"], "color_identity": ["W"], "keywords": []}, "path to exile": {"oracle_id": "d683d985-9888-4d21-8b5f-69e69ce4a03b", "face_names": ["path to exile"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/c/b/cba7cf86-a9e7-4022-bb46-d9b0f136f3ca.jpg?1793197463", "art_crop": "https://cards.scryfall.io/art_crop/front/c/b/cba7cf86-a9e7-4022-bb46-d9b0f136f3ca.jpg?1793197463", "orientation": "portrait"}], "layout": "normal", "name": "Path to Exile", "mana_cost": "{W}", "cmc": 1.0, "type_line": "Instant", "colors": ["W"], "color_identity": ["W"], "keywords": []}, "054fedbb-062e-491e-9a94-594fda33094f": {"oracle_id": "054fedbb-062e-491e-9a94-594fda33094f", "face_names": ["crested sunmare"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/7/3/732fa4c9-11da-4bdb-96af-aa37c74be25f.jpg?1783936066", "art_crop": "https://cards.scryfall.io/art_crop/front/7/3/732fa4c9-11da-4bdb-96af-aa37c74be25f.jpg?1783936066", "orientation": "portrait"}], "layout": "normal", "name": "Crested Sunmare", "mana_cost": "{3}{W}{W}", "cmc": 5.0, "type_line": "Creature \u2014 Horse", "colors": ["W"], "color_identity": ["W"], "keywords": []}, "crested sunmare": {"oracle_id": "054fedbb-062e-491e-9a94-594fda33094f", "face_names": ["crested sunmare"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/7/3/732fa4c9-11da-4bdb-96af-aa37c74be25f.jpg?1783936066", "art_crop": "https://cards.scryfall.io/art_crop/front/7/3/732fa4c9-11da-4bdb-96af-aa37c74be25f.jpg?1783936066", "orientation": "portrait"}], "layout": "normal", "name": "Crested Sunmare", "mana_cost": "{3}{W}{W}", "cmc": 5.0, "type_line": "Creature \u2014 Horse", "colors": ["W"], "color_identity": ["W"], "keywords": []}, "b34bb2dc-c1af-4d77-b0b3-a0fb342a5fc6": {"oracle_id": "b34bb2dc-c1af-4d77-b0b3-a0fb342a5fc6", "face_names": ["forest"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg?1791578317", "art_crop": "https://cards.scryfall.io/art_crop/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg?1791578317", "orientation": "portrait"}], "layout": "normal", "name": "Forest", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Forest", "colors": [], "color_identity": ["G"], "keywords": []}, "forest": {"oracle_id": "b34bb2dc-c1af-4d77-b0b3-a0fb342a5fc6", "face_names": ["forest"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg?1791578317", "art_crop": "https://cards.scryfall.io/art_crop/front/2/e/2e781bfd-f8cb-4d20-b977-4359f3a21311.jpg?1791578317", "orientation": "portrait"}], "layout": "normal", "name": "Forest", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Forest", "colors": [], "color_identity": ["G"], "keywords": []}, "b2c6aa39-2d2a-459c-a555-fb48ba993373": {"oracle_id": "b2c6aa39-2d2a-459c-a555-fb48ba993373", "face_names": ["island"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg?1791578424", "art_crop": "https://cards.scryfall.io/art_crop/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg?1791578424", "orientation": "portrait"}], "layout": "normal", "name": "Island", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Island", "colors": [], "color_identity": ["U"], "keywords": []}, "island": {"oracle_id": "b2c6aa39-2d2a-459c-a555-fb48ba993373", "face_names": ["island"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg?1791578424", "art_crop": "https://cards.scryfall.io/art_crop/front/1/3/1335d293-3dd2-4f13-bd2c-22181f4528ee.jpg?1791578424", "orientation": "portrait"}], "layout": "normal", "name": "Island", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Island", "colors": [], "color_identity": ["U"], "keywords": []}, "56719f6a-1a6c-4c0a-8d21-18f7d7350b68": {"oracle_id": "56719f6a-1a6c-4c0a-8d21-18f7d7350b68", "face_names": ["swamp"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg?1791578437", "art_crop": "https://cards.scryfall.io/art_crop/front/b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg?1791578437", "orientation": "portrait"}], "layout": "normal", "name": "Swamp", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Swamp", "colors": [], "color_identity": ["B"], "keywords": []}, "swamp": {"oracle_id": "56719f6a-1a6c-4c0a-8d21-18f7d7350b68", "face_names": ["swamp"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg?1791578437", "art_crop": "https://cards.scryfall.io/art_crop/front/b/2/b233b117-9369-45c1-80c5-cc857386b6be.jpg?1791578437", "orientation": "portrait"}], "layout": "normal", "name": "Swamp", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Swamp", "colors": [], "color_identity": ["B"], "keywords": []}, "a3fb7228-e76b-4e96-a40e-20b5fed75685": {"oracle_id": "a3fb7228-e76b-4e96-a40e-20b5fed75685", "face_names": ["mountain"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg?1791578439", "art_crop": "https://cards.scryfall.io/art_crop/front/8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg?1791578439", "orientation": "portrait"}], "layout": "normal", "name": "Mountain", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Mountain", "colors": [], "color_identity": ["R"], "keywords": []}, "mountain": {"oracle_id": "a3fb7228-e76b-4e96-a40e-20b5fed75685", "face_names": ["mountain"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg?1791578439", "art_crop": "https://cards.scryfall.io/art_crop/front/8/5/85177bd7-6c50-48da-b692-ae5fe7bd357c.jpg?1791578439", "orientation": "portrait"}], "layout": "normal", "name": "Mountain", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Mountain", "colors": [], "color_identity": ["R"], "keywords": []}, "bc71ebf6-2056-41f7-be35-b2e5c34afa99": {"oracle_id": "bc71ebf6-2056-41f7-be35-b2e5c34afa99", "face_names": ["plains"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg?1791578423", "art_crop": "https://cards.scryfall.io/art_crop/front/0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg?1791578423", "orientation": "portrait"}], "layout": "normal", "name": "Plains", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Plains", "colors": [], "color_identity": ["W"], "keywords": []}, "plains": {"oracle_id": "bc71ebf6-2056-41f7-be35-b2e5c34afa99", "face_names": ["plains"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg?1791578423", "art_crop": "https://cards.scryfall.io/art_crop/front/0/9/09ac862f-0a51-44dd-b86f-9412b8218b13.jpg?1791578423", "orientation": "portrait"}], "layout": "normal", "name": "Plains", "mana_cost": "", "cmc": 0.0, "type_line": "Basic Land \u2014 Plains", "colors": [], "color_identity": ["W"], "keywords": []}, "14c8f55d-d177-4c25-a931-ebeb9e6062a0": {"oracle_id": "14c8f55d-d177-4c25-a931-ebeb9e6062a0", "face_names": ["grizzly bears"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg?1783943001", "art_crop": "https://cards.scryfall.io/art_crop/front/4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg?1783943001", "orientation": "portrait"}], "layout": "normal", "name": "Grizzly Bears", "mana_cost": "{1}{G}", "cmc": 2.0, "type_line": "Creature \u2014 Bear", "colors": ["G"], "color_identity": ["G"], "keywords": []}, "grizzly bears": {"oracle_id": "14c8f55d-d177-4c25-a931-ebeb9e6062a0", "face_names": ["grizzly bears"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg?1783943001", "art_crop": "https://cards.scryfall.io/art_crop/front/4/0/409f9b88-f03e-40b6-9883-68c14c37c0de.jpg?1783943001", "orientation": "portrait"}], "layout": "normal", "name": "Grizzly Bears", "mana_cost": "{1}{G}", "cmc": 2.0, "type_line": "Creature \u2014 Bear", "colors": ["G"], "color_identity": ["G"], "keywords": []}, "fa85c5a2-8e83-4624-a35a-a0bbf17ecbb4": {"oracle_id": "fa85c5a2-8e83-4624-a35a-a0bbf17ecbb4", "face_names": ["think twice"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/8/5/85835de4-66ea-4ba1-87ca-6bcec2a8660a.jpg?1783903015", "art_crop": "https://cards.scryfall.io/art_crop/front/8/5/85835de4-66ea-4ba1-87ca-6bcec2a8660a.jpg?1783903015", "orientation": "portrait"}], "layout": "normal", "name": "Think Twice", "mana_cost": "{1}{U}", "cmc": 2.0, "type_line": "Instant", "colors": ["U"], "color_identity": ["U"], "keywords": ["Flashback"]}, "think twice": {"oracle_id": "fa85c5a2-8e83-4624-a35a-a0bbf17ecbb4", "face_names": ["think twice"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/8/5/85835de4-66ea-4ba1-87ca-6bcec2a8660a.jpg?1783903015", "art_crop": "https://cards.scryfall.io/art_crop/front/8/5/85835de4-66ea-4ba1-87ca-6bcec2a8660a.jpg?1783903015", "orientation": "portrait"}], "layout": "normal", "name": "Think Twice", "mana_cost": "{1}{U}", "cmc": 2.0, "type_line": "Instant", "colors": ["U"], "color_identity": ["U"], "keywords": ["Flashback"]}, "c7b044c3-3cfa-407e-bf20-2875e8e04b7b": {"oracle_id": "c7b044c3-3cfa-407e-bf20-2875e8e04b7b", "face_names": ["brazen borrower", "petty theft"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "art_crop": "https://cards.scryfall.io/art_crop/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "orientation": "portrait"}, {"normal": "https://cards.scryfall.io/normal/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "art_crop": "https://cards.scryfall.io/art_crop/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "orientation": "portrait"}], "layout": "adventure", "name": "Brazen Borrower // Petty Theft", "mana_cost": "{1}{U}{U} // {1}{U}", "cmc": 3.0, "type_line": "Creature \u2014 Faerie Rogue // Instant \u2014 Adventure", "colors": ["U"], "color_identity": ["U"], "keywords": ["Flying", "Flash"]}, "brazen borrower": {"oracle_id": "c7b044c3-3cfa-407e-bf20-2875e8e04b7b", "face_names": ["brazen borrower", "petty theft"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "art_crop": "https://cards.scryfall.io/art_crop/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "orientation": "portrait"}, {"normal": "https://cards.scryfall.io/normal/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "art_crop": "https://cards.scryfall.io/art_crop/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "orientation": "portrait"}], "layout": "adventure", "name": "Brazen Borrower // Petty Theft", "mana_cost": "{1}{U}{U} // {1}{U}", "cmc": 3.0, "type_line": "Creature \u2014 Faerie Rogue // Instant \u2014 Adventure", "colors": ["U"], "color_identity": ["U"], "keywords": ["Flying", "Flash"]}, "brazen borrower // petty theft": {"oracle_id": "c7b044c3-3cfa-407e-bf20-2875e8e04b7b", "face_names": ["brazen borrower", "petty theft"], "faces": [{"normal": "https://cards.scryfall.io/normal/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "art_crop": "https://cards.scryfall.io/art_crop/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "orientation": "portrait"}, {"normal": "https://cards.scryfall.io/normal/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "art_crop": "https://cards.scryfall.io/art_crop/front/2/5/25d309d6-9e56-441e-bd29-5c903d5221bf.jpg?1783903792", "orientation": "portrait"}], "layout": "adventure", "name": "Brazen Borrower // Petty Theft", "mana_cost": "{1}{U}{U} // {1}{U}", "cmc": 3.0, "type_line": "Creature \u2014 Faerie Rogue // Instant \u2014 Adventure", "colors": ["U"], "color_identity": ["U"], "keywords": ["Flying", "Flash"]}};
const artData = async () => ART;

const PREFS = { version: 43, state: { language: "en", cardSize: "medium", multiplayerBoardLayout: "focused", multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 1, battlefieldCardDisplay: "art_crop", cardPreviewMode: "follow", boardBackground: "none", nativeEngineEnabled: false, priorityPassingMode: "FullControl", masterVolume: 0, sfxVolume: 0, musicVolume: 0 } };

const CASES = [
  { name: "01-rest-7-1920x1080", width: 1920, height: 1080, touch: false, count: 7, act: "rest" },
  { name: "02-rest-14-1920x1080", width: 1920, height: 1080, touch: false, count: 14, act: "rest" },
  { name: "03a-hover-lifted-1920x1080", width: 1920, height: 1080, touch: false, count: 7, act: "lift", preview: "shift" },
  { name: "03b-hover-default-preview-1920x1080", width: 1920, height: 1080, touch: false, count: 7, act: "hover" },
  { name: "04a-rest-7-1366x1024-touch", width: 1366, height: 1024, touch: true, count: 7, act: "rest" },
  { name: "04b-rest-7-1024x768-touch", width: 1024, height: 768, touch: true, count: 7, act: "rest" },
  { name: "05-rest-7-3840x2160", width: 3840, height: 2160, touch: false, count: 7, act: "rest" },
  { name: "06-hold-1366x1024-touch", width: 1366, height: 1024, touch: true, count: 7, act: "hold" },
  { name: "06b-hold-1024x1366-touch", width: 1024, height: 1366, touch: true, count: 7, act: "hold" },
  { name: "07-sweep-1920x1080", width: 1920, height: 1080, touch: false, count: 7, act: "sweep", preview: "shift" },
] as const;

/** A point where hand card `index` really takes the pointer. */
const aimAt = (page: Page, index: number) => page.evaluate((i) => {
  const card = document.querySelectorAll<HTMLElement>("[data-hand-card]")[i];
  const r = card.getBoundingClientRect();
  const y = Math.round(Math.min(r.y + 30, innerHeight - 10));
  const hits: number[] = [];
  for (let px = Math.ceil(r.left); px < r.right; px++) {
    if (document.elementFromPoint(px, y)?.closest("[data-hand-card]") === card) hits.push(px);
  }
  return { x: hits[Math.floor(hits.length / 2)] ?? Math.round(r.x + 6), y };
}, index);

for (const c of CASES) {
  test(`peek ${c.name}`, async ({ browser }) => {
    mkdirSync(FRAMES, { recursive: true });
    const context = await browser.newContext({ viewport: { width: c.width, height: c.height }, hasTouch: c.touch, serviceWorkers: "block" });
    const data = await artData();
    await context.route("**/scryfall-data.json", (route) => route.fulfill({ json: data }));
    await context.addInitScript((prefs) => localStorage.setItem("phase-preferences", JSON.stringify(prefs)), { ...PREFS, state: { ...PREFS.state, cardPreviewMode: c.preview ?? "follow" } });
    const page = await context.newPage();
    try {
      handCount = c.count;
      await loadBoard(page, { seats: 2, creatures: 3, lands: 3, motion: "normal" });
      await page.goto("/");
      await page.getByRole("button", { name: "Load Game State", exact: true }).click();
      await page.getByRole("textbox").fill(JSON.stringify(handState(2)));
      await page.getByRole("button", { name: "Load", exact: true }).click();
      await expect(page.locator("[data-hand-card]").first()).toBeVisible();
      await page.waitForTimeout(4000);
      await dismissTips(page);
      const park = () => page.mouse.move(c.width * 0.2, 12);
      // A touch screen has no resting pointer to park.
      if (!c.touch) await park();
      await page.waitForTimeout(800);
      const shot = (suffix = "") => page.screenshot({ path: `${FRAMES}/${c.name}${suffix}.png` });
      if (c.act === "rest") await shot();
      if (c.act === "rest") appendFileSync(`${FRAMES}/geom.jsonl`, JSON.stringify({ name: c.name, ...(await page.evaluate(() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
        const cards = Array.from(document.querySelectorAll("[data-hand-card]"));
        const bar = document.querySelector("[data-player-bar-slot] [data-player-bar-layout]");
        const hand = document.querySelector("[data-player-hand]");
        const faces = cards.map((e) => box(e));
        return { w: cards[0].offsetWidth, h: cards[0].offsetHeight, top: Math.min(...faces.map((f) => f[1])), midTop: faces[Math.floor(faces.length / 2)][1], left: Math.min(...faces.map((f) => f[0])), right: Math.max(...faces.map((f) => f[2])), bar: bar && box(bar), hand: box(hand), vh: innerHeight };
      })) }) + "\n");
      if (c.act === "hover") {
        const aim = await aimAt(page, 2);
        await page.mouse.move(aim.x, aim.y, { steps: 6 });
        await page.waitForTimeout(1700);
        await shot();
      }
      if (c.act === "lift") {
        const aim = await aimAt(page, 2);
        await page.mouse.move(aim.x, aim.y, { steps: 6 });
        await page.waitForTimeout(900);
        await shot();
      }
      if (c.act === "hold") {
        const aim = await aimAt(page, 2);
        const touch = await context.newCDPSession(page);
        await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [aim] });
        await page.waitForTimeout(1500);
        await shot();
        appendFileSync(`${FRAMES}/hold.jsonl`, JSON.stringify({ name: c.name, box: await page.locator("[data-card-preview]").last().evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }) }) + "\n");
        await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      }
      if (c.act === "sweep") {
        const aims = [];
        for (let i = 0; i < c.count; i++) aims.push(await aimAt(page, i));
        let frame = 0;
        const step = async () => page.screenshot({ path: `${FRAMES}/sweep-${String(frame++).padStart(2, "0")}.png` });
        await step();
        for (const aim of aims) {
          await page.mouse.move(aim.x, aim.y, { steps: 4 });
          await page.waitForTimeout(120);
          await step();
          await page.waitForTimeout(200);
          await step();
        }
        await park();
        await page.waitForTimeout(600);
        await step();
      }
    } finally {
      await context.close();
    }
  });
}
