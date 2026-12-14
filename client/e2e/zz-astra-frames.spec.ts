// @ts-nocheck: scratch capture spec, never pushed.
// Live board zoom: the clipping/overlap matrix at several sizes, plus wheel, key and pinch input
// against the real built client and WASM adapter. The page callbacks run in the browser.
/// <reference lib="dom" />
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Browser, type CDPSession, type Page } from "@playwright/test";

const FRAMES = "/tmp/hs-frames-after";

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



// Real card art: the test build ships no scryfall-data.json, so build a small one here.
const ART_NAMES = ["Harmonize", "Blossoming Bogbeast", "Path to Exile", "Crested Sunmare", "Forest", "Island", "Swamp", "Mountain", "Plains", "Grizzly Bears", "Think Twice", "Brazen Borrower"];
let art: Record<string, unknown> | null = null;
async function artData() {
  if (art) return art;
  const out: Record<string, unknown> = {};
  for (const name of ART_NAMES) {
    const card = await (await fetch(`https://api.scryfall.com/cards/named?exact=${encodeURIComponent(name)}`, { headers: { "User-Agent": "test-capture/1.0", Accept: "application/json" } })).json();
    const images = card.image_uris ?? card.card_faces[0].image_uris;
    const entry = {
      oracle_id: card.oracle_id, name: card.name, mana_cost: card.mana_cost ?? "", cmc: card.cmc, type_line: card.type_line,
      face_names: card.card_faces ? card.card_faces.map((face: { name: string }) => face.name) : [card.name],
      colors: card.colors ?? [], color_identity: card.color_identity ?? [], keywords: card.keywords ?? [], layout: card.layout,
      faces: [{ normal: images.normal, art_crop: images.art_crop }],
    };
    for (const key of [card.oracle_id, name, card.name]) out[key.toLowerCase()] = entry;
    await new Promise((done) => setTimeout(done, 150));
  }
  art = out;
  return out;
}

const VIEWS = [
  { name: "ipad-landscape", width: 1366, height: 1024, touch: true },
  { name: "ipad-portrait", width: 1024, height: 1366, touch: true },
  { name: "phone", width: 390, height: 844, touch: true },
  { name: "desktop", width: 1920, height: 1080, touch: false },
];

// The same board with castable wings: two flashback cards in the graveyard, one adventurer
// in exile, and Islands that can pay for them.
function wingState(seats: number) {
  const state = handState(seats);
  const objects = state.objects as Record<number, any>;
  let next = state.next_object_id as number;
  const make = (name: string, types: string[], generic: number, shards: string[], zone: string, extra: object) => {
    const id = next++;
    const card_types = { supertypes: [], core_types: types, subtypes: [] };
    const mana_cost = { type: "Cost", generic, shards };
    objects[id] = { ...object("forest", id, 0, "Hand"), zone, name, base_name: name, card_types, base_card_types: card_types, mana_cost, base_mana_cost: mana_cost, card_id: 300 + id, ...extra };
    return id;
  };
  const tapForBlue = [{ kind: "Activated", effect: { type: "Mana", produced: { type: "Fixed", colors: ["Blue"] } }, cost: { type: "Tap" }, is_mana_ability: true }];
  const islands = [0, 1, 2].map(() => make("Island", ["Land"], 0, [], "Battlefield", { abilities: tapForBlue, base_abilities: tapForBlue }));
  const flashback = [{ Flashback: { type: "Mana", data: { type: "Cost", generic: 2, shards: ["Blue"] } } }];
  const graveyard = [0, 1].map(() => make("Think Twice", ["Instant"], 1, ["Blue"], "Graveyard", { keywords: flashback, base_keywords: flashback }));
  const exiled = make("Brazen Borrower", ["Creature"], 1, ["Blue", "Blue"], "Exile", { keywords: ["Flash", "Flying"], base_keywords: ["Flash", "Flying"], casting_permissions: [{ type: "AdventureCreature" }] });
  state.players[0].graveyard = graveyard;
  return { ...state, battlefield: [...state.battlefield, ...islands], exile: [exiled], next_object_id: next };
}

for (const view of VIEWS) {
  for (const [label, count, wings] of [["7", 7, false], ["14", 14, false], ["wings", 7, true], ["empty-wings", 0, true]] as const) {
    test(`frames ${view.name} ${label}`, async ({ browser }) => {
      mkdirSync(FRAMES, { recursive: true });
      const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, hasTouch: view.touch, isMobile: view.touch && Math.min(view.width, view.height) < 600, serviceWorkers: "block" });
      const data = await artData();
      await context.route("**/scryfall-data.json", (route) => route.fulfill({ json: data }));
      const page = await context.newPage();
      try {
        handCount = count;
        await loadBoard(page, { seats: 2, creatures: 3, lands: 3 });
        await page.goto("/");
        await page.getByRole("button", { name: "Load Game State", exact: true }).click();
        await page.getByRole("textbox").fill(JSON.stringify(wings ? wingState(2) : handState(2)));
        await page.getByRole("button", { name: "Load", exact: true }).click();
        if (count) await expect(page.locator("[data-hand-card]").first()).toBeVisible();
        else await expect(page.getByTestId("player-area-0")).toBeVisible();
        await page.waitForTimeout(4000);
        await dismissTips(page);
        const shot = (state: string) => page.screenshot({ path: `${FRAMES}/${view.name}-${label}-${state}.png` });
        await page.mouse.move(view.width / 2, view.height / 3);
        await page.waitForTimeout(500);
        await shot("rest");
        if (wings) {
          const badge = page.getByRole("button", { name: /View full hand/ }).first();
          if (!(await badge.isVisible())) return;
          await badge.click();
          await page.waitForTimeout(1500);
          await shot("drawer");
          return;
        }
        if (count !== 7) return;
        const aim = await page.evaluate(() => {
          const card = document.querySelectorAll<HTMLElement>("[data-hand-card]")[2];
          const r = card.getBoundingClientRect();
          const y = Math.round(Math.min(r.y + 30, innerHeight - 10));
          const hits: number[] = [];
          for (let px = Math.ceil(r.left); px < r.right; px++) {
            if (document.elementFromPoint(px, y)?.closest("[data-hand-card]") === card) hits.push(px);
          }
          return { x: hits[Math.floor(hits.length / 2)] ?? Math.round(r.x + 6), y };
        });
        if (view.touch) {
          const touch = await context.newCDPSession(page);
          await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [aim] });
          await page.waitForTimeout(1500);
          await shot("touch-hold");
          await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } else {
          await page.mouse.move(aim.x, aim.y, { steps: 6 });
          await page.waitForTimeout(150);
          await shot("hover-150ms");
          await page.waitForTimeout(1500);
          await shot("hover-preview");
        }
      } finally {
        await context.close();
      }
    });
  }
}
