// The page callbacks below run in the browser; the Node project this spec is
// type-checked in has no DOM types of its own.
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Keyword markers and status pills on the battlefield, through the shipped
// Load Game State UI and the real WASM adapter. Names, costs, types, stats and
// Oracle text are the printed ones. The keyword projection that draws the
// markers (`derived.battlefield_keyword_badges`) is the engine's, not injected.
//
// Viewer (seat 0) controls Serra Angel (printed Flying and Vigilance), Wall of
// Omens (printed Defender, nothing granted) and Akroma's Memorial, which grants
// flying, first strike, vigilance, trample, haste and protection from black and
// from red. So Serra Angel mixes printed and granted keywords, the Wall's
// granted list is the Memorial's whole list, and the Memorial's own source name
// reaches the details list through `state.attribution`.
// Every opponent controls a Grizzly Bears that Disrupt Decorum goaded for seat 0.
const envelope: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8"));
if (!envelope || typeof envelope !== "object" || !("data" in envelope)
  || !envelope.data || typeof envelope.data !== "object" || !("state" in envelope.data)
  || !envelope.data.state || typeof envelope.data.state !== "object") {
  throw new Error("StateUpdate contract fixture has no state");
}
const nativeDefaults = envelope.data.state;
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

const GRANTED = [
  "Flying", "FirstStrike", "Vigilance", "Trample", "Haste",
  { Protection: { Color: "Black" } }, { Protection: { Color: "Red" } },
];
const noAbilities = { abilities: [], triggers: [], replacements: [] };
const database = {
  forest: {
    name: "Forest", mana_cost: { type: "NoCost" },
    card_type: { supertypes: ["Basic"], core_types: ["Land"], subtypes: ["Forest"] },
    power: null, toughness: null, loyalty: null, defense: null, oracle_text: "({T}: Add {G}.)",
    ...noAbilities, static_abilities: [], keywords: [],
  },
  "serra angel": {
    name: "Serra Angel", mana_cost: { type: "Cost", generic: 3, shards: ["White", "White"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Angel"] },
    power: "4", toughness: "4", loyalty: null, defense: null, oracle_text: "Flying, vigilance",
    ...noAbilities, static_abilities: [], keywords: ["Flying", "Vigilance"],
  },
  "wall of omens": {
    name: "Wall of Omens", mana_cost: { type: "Cost", generic: 1, shards: ["White"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Wall"] },
    power: "0", toughness: "4", loyalty: null, defense: null,
    oracle_text: "Defender\nWhen this creature enters, draw a card.",
    ...noAbilities, static_abilities: [], keywords: ["Defender"],
  },
  "grizzly bears": {
    name: "Grizzly Bears", mana_cost: { type: "Cost", generic: 1, shards: ["Green"] },
    card_type: { supertypes: [], core_types: ["Creature"], subtypes: ["Bear"] },
    power: "2", toughness: "2", loyalty: null, defense: null, oracle_text: null,
    ...noAbilities, static_abilities: [], keywords: [],
  },
  "akroma's memorial": {
    name: "Akroma's Memorial", mana_cost: { type: "Cost", generic: 7, shards: [] },
    card_type: { supertypes: ["Legendary"], core_types: ["Artifact"], subtypes: [] },
    power: null, toughness: null, loyalty: null, defense: null,
    oracle_text: "Creatures you control have flying, first strike, vigilance, trample, haste, and protection from black and from red.",
    ...noAbilities,
    static_abilities: [{
      mode: "Continuous",
      affected: { type: "Typed", type_filters: ["Creature"], controller: "You", properties: [] },
      modifications: GRANTED.map((keyword) => ({ type: "AddKeyword", keyword })),
      condition: null, affected_zone: null, effect_zone: null, active_zones: [], characteristic_defining: false,
      description: "Creatures you control have flying, first strike, vigilance, trample, haste, and protection from black and from red.",
    }],
    keywords: [],
  },
} as const;
type CardKey = keyof typeof database;
const identities: Record<CardKey, { cardId: number; color: string[] }> = {
  forest: { cardId: 1, color: [] },
  "serra angel": { cardId: 2, color: ["White"] },
  "wall of omens": { cardId: 3, color: ["White"] },
  "grizzly bears": { cardId: 4, color: ["Green"] },
  "akroma's memorial": { cardId: 5, color: [] },
};

const SERRA = 101;
const WALL = 102;
const MEMORIAL = 103;
const bearOf = (seat: number) => 110 + seat;

function boardObject(key: CardKey, id: number, owner: number, zone: "Battlefield" | "Library", overrides: Record<string, unknown> = {}) {
  const card = database[key];
  const identity = identities[key];
  const power = card.power === null ? null : Number(card.power);
  const toughness = card.toughness === null ? null : Number(card.toughness);
  return {
    ...nativeObjectDefaults,
    id, card_id: identity.cardId, owner, controller: owner, zone,
    name: card.name, base_name: card.name,
    card_types: card.card_type, base_card_types: card.card_type,
    mana_cost: card.mana_cost, base_mana_cost: card.mana_cost,
    power, base_power: power, toughness, base_toughness: toughness,
    loyalty: card.loyalty, base_loyalty: card.loyalty,
    color: identity.color, base_color: identity.color,
    keywords: card.keywords, base_keywords: card.keywords,
    abilities: card.abilities, base_abilities: card.abilities,
    trigger_definitions: card.triggers, base_trigger_definitions: card.triggers,
    static_definitions: card.static_abilities, base_static_definitions: card.static_abilities,
    replacement_definitions: card.replacements, base_replacement_definitions: card.replacements,
    counters: {},
    timestamp: 1,
    entered_battlefield_turn: 0,
    ...overrides,
  };
}

const libraries = [0, 1, 2, 3].map((seat) => Array.from({ length: 20 }, (_, index) =>
  boardObject("forest", 200 + seat * 20 + index, seat, "Library")));

/** The viewer's creatures hold Memorial's keywords on top of their printed ones. */
function granted(printed: readonly unknown[]) {
  return { keywords: [...printed, ...GRANTED.filter((keyword) => !printed.includes(keyword))] };
}

function boardState(seats: 2 | 4, tapSerra = false) {
  const opponents = Array.from({ length: seats - 1 }, (_, index) => index + 1);
  const objects = [
    boardObject("serra angel", SERRA, 0, "Battlefield", { ...granted(database["serra angel"].keywords), tapped: tapSerra }),
    boardObject("wall of omens", WALL, 0, "Battlefield", granted(database["wall of omens"].keywords)),
    boardObject("akroma's memorial", MEMORIAL, 0, "Battlefield"),
    ...opponents.map((seat) => boardObject("grizzly bears", bearOf(seat), seat, "Battlefield", { goaded_by: [0] })),
    ...libraries.slice(0, seats).flat(),
  ];
  // The engine records one reference per granting modification. A printed
  // keyword's row never reads its reference: only a granted instance does.
  const memorialRefs = GRANTED.map((_keyword, index) => ({ type: "Static", data: { source: MEMORIAL, def_index: 0, mod_index: index } }));
  return {
    ...nativeDefaults,
    rng_seed: 1,
    players: libraries.slice(0, seats).map((library, id) => ({
      ...nativePlayerDefaults, id, library: library.map((object) => object.id), hand: [],
    })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    objects: Object.fromEntries(objects.map((object) => [object.id, object])),
    battlefield: objects.filter((object) => object.zone === "Battlefield").map((object) => object.id),
    next_object_id: 500,
    stack: [],
    waiting_for: { type: "Priority", data: { player: 0 } },
    turn_number: 2,
    priority_passing_modes: { 0: "FullControl" },
    ring_bearer: { 0: SERRA },
    attribution: {
      [SERRA]: { by_layer: { Ability: memorialRefs } },
      [WALL]: { by_layer: { Ability: memorialRefs } },
    },
  };
}

async function loadBoard(page: Page, seats: 2 | 4, { display = "full_card", tapRotation = "mtga", tapSerra = false }: {
  display?: "art_crop" | "full_card"; tapRotation?: "mtga" | "classic"; tapSerra?: boolean;
} = {}) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(({ display, tapRotation }) => {
    if (localStorage.getItem("phase-preferences") !== null) return;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 41,
      state: {
        language: "en", cardSize: "medium", multiplayerBoardLayout: "focused",
        multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 0,
        battlefieldCardDisplay: display, tapRotation,
        cardPreviewMode: "side", boardBackground: "none", nativeEngineEnabled: false,
        priorityPassingMode: "FullControl",
      },
    }));
  }, { display, tapRotation });
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(boardState(seats, tapSerra)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
}

const card = (page: Page, id: number): Locator => page.locator(`[data-permanent-card="${id}"]`);
const keywordTrigger = (page: Page, id: number): Locator => card(page, id).locator("[data-keyword-badge]").first();
const statusTrigger = (page: Page, id: number): Locator => card(page, id).locator("[data-status-badge]").first();

const SIZES = [
  { name: "desktop 1920x1080", width: 1920, height: 1080, seats: 2 },
  { name: "four seats 1440x900", width: 1440, height: 900, seats: 4 },
  { name: "iPad landscape 1024x768", width: 1024, height: 768, seats: 4 },
] as const;

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await loadBoard(page, size.seats);
    });

    test("a card with printed and granted keywords shows two markers and the rest as +N, in engine order", async ({ page }) => {
      const trigger = keywordTrigger(page, SERRA);
      await expect(trigger).toBeVisible();
      // Seven keywords on one card: Flying and Vigilance printed, five granted.
      await expect(trigger.locator("[data-marker-shape]")).toHaveCount(2);
      await expect(trigger.locator("[data-marker-shape]").first()).toHaveAttribute("data-marker-shape", "circle");
      await expect(trigger).toContainText("+5");
      const box = (await trigger.boundingBox())!;
      const face = (await card(page, SERRA).boundingBox())!;
      // Straddles the left edge, stays within three cells of the face's height.
      expect(box.x).toBeLessThan(face.x);
      expect(box.x + box.width).toBeGreaterThan(face.x);
      expect(box.y).toBeGreaterThanOrEqual(face.y);
      expect(box.y + box.height).toBeLessThanOrEqual(face.y + face.height);
      expect(box.width).toBeGreaterThanOrEqual(10.5);
    });

    test("hover lists every keyword as printed or granted, with the granting source", async ({ page }) => {
      const trigger = keywordTrigger(page, SERRA);
      await trigger.hover();
      const tooltip = page.getByRole("tooltip", { name: "Keywords" });
      await expect(tooltip).toBeVisible();
      const rows = tooltip.getByRole("listitem");
      await expect(rows).toHaveCount(7);
      await expect(rows.nth(0)).toContainText("Flying");
      await expect(rows.nth(0)).toContainText("Printed");
      await expect(rows.nth(1)).toContainText("Vigilance");
      await expect(rows.nth(1)).toContainText("Printed");
      await expect(rows.nth(2)).toContainText("First Strike");
      await expect(rows.nth(2)).toContainText("Granted");
      await expect(rows.nth(2)).toContainText("Akroma's Memorial");
      // Two different protection qualities stay two rows with their own text.
      await expect(rows.nth(5)).toContainText("from black");
      await expect(rows.nth(6)).toContainText("from red");
      const panel = (await tooltip.boundingBox())!;
      expect(panel.x).toBeGreaterThanOrEqual(0);
      expect(panel.y).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width).toBeLessThanOrEqual(size.width);
      expect(panel.y + panel.height).toBeLessThanOrEqual(size.height);
    });

    test("a granted-only card draws diamonds, names the source, and the panel pins, then closes with Escape", async ({ page }) => {
      const trigger = keywordTrigger(page, WALL);
      await expect(trigger.locator("[data-marker-shape]").first()).toHaveAttribute("data-marker-shape", "circle");
      await expect(trigger.locator("[data-marker-shape]").nth(1)).toHaveAttribute("data-marker-shape", "diamond");
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Keywords" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toBeFocused();
      await expect(dialog.getByRole("listitem").first()).toContainText("Defender");
      await expect(dialog.getByRole("listitem").first()).toContainText("Printed");
      await expect(dialog.getByRole("listitem").nth(1)).toContainText("Granted");
      await expect(dialog.getByRole("listitem").nth(1)).toContainText("Akroma's Memorial");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });

    test("an opponent's goaded creature shows its status pill and lists who goaded it", async ({ page }) => {
      const trigger = statusTrigger(page, bearOf(1));
      await expect(trigger).toBeVisible();
      await expect(trigger).toContainText("Goaded");
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "Statuses" });
      // Seat 0 is the viewer: named "You", not by its engine id.
      await expect(dialog).toContainText("Goaded by You");
      await expect(dialog).not.toContainText("players 0");
      const pill = (await trigger.boundingBox())!;
      const face = (await card(page, bearOf(1)).boundingBox())!;
      expect(pill.y).toBeGreaterThanOrEqual(face.y + face.height - 1);
      expect(pill.y + pill.height).toBeLessThanOrEqual(size.height);
    });

    test("the Ring-bearer is a status pill, not a second badge on the card face", async ({ page }) => {
      await expect(statusTrigger(page, SERRA)).toContainText("Ring-bearer");
      // One element on the card names the Ring at all: the pill. The old corner
      // badge (text "Ring", title = its tooltip) would make it two.
      await expect(card(page, SERRA).getByText(/ring/i)).toHaveCount(1);
      await expect(card(page, SERRA).locator("[title]").filter({ hasText: /ring/i })).toHaveCount(0);
    });

    // Real hit-testing, not bounding boxes: a row that clips a pill, a card or
    // sibling painted over a marker, or a trigger switched to pointer-events:none
    // all show up as another element answering at the pill's own points.
    test("every marker and pill answers a pointer at its centre and edges, not the row or a neighbour", async ({ page }) => {
      const pairs = [
        { trigger: keywordTrigger(page, SERRA), attribute: "data-keyword-badge" },
        { trigger: keywordTrigger(page, WALL), attribute: "data-keyword-badge" },
        { trigger: statusTrigger(page, SERRA), attribute: "data-status-badge" },
        { trigger: statusTrigger(page, bearOf(1)), attribute: "data-status-badge" },
      ];
      for (const { trigger, attribute } of pairs) {
        await expect(trigger).toBeVisible();
        const answers = await trigger.evaluate((element, attr) => {
          const box = element.getBoundingClientRect();
          const inset = 2;
          const cx = box.left + box.width / 2;
          const cy = box.top + box.height / 2;
          // Centre and the middle of each edge: pills are rounded, so their corners are not theirs.
          const points = [
            [cx, cy], [box.left + inset, cy], [box.right - inset, cy], [cx, box.top + inset], [cx, box.bottom - inset],
          ];
          return points.map(([x, y]) => document.elementFromPoint(x, y)?.closest(`[${attr}]`) === element);
        }, attribute);
        expect(answers).toEqual([true, true, true, true, true]);
      }
    });
  });
}

// The reconnect gate (GamePage) sets --tap-through-events:none on the board grid so
// nothing the tap-through rule re-enables takes input while the page is not live.
test("while the board is gated, markers and pills take nothing; they work again after", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await loadBoard(page, 2);
  const grid = page.locator("[data-board-grid]");
  const centres = async () => {
    const result: Record<string, boolean> = {};
    for (const [name, trigger, attribute] of [
      ["keywords", keywordTrigger(page, SERRA), "data-keyword-badge"],
      ["statuses", statusTrigger(page, bearOf(1)), "data-status-badge"],
    ] as const) {
      result[name] = await trigger.evaluate((element, attr) => {
        const box = element.getBoundingClientRect();
        return Boolean(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest(`[${attr}]`));
      }, attribute);
    }
    return result;
  };
  // Precondition: both take input before the gate goes up.
  expect(await centres()).toEqual({ keywords: true, statuses: true });
  await grid.evaluate((element) => element.classList.add("pointer-events-none", "[--tap-through-events:none]"));
  expect(await centres()).toEqual({ keywords: false, statuses: false });
  await grid.evaluate((element) => element.classList.remove("pointer-events-none", "[--tap-through-events:none]"));
  expect(await centres()).toEqual({ keywords: true, statuses: true });
});

test("a tapped card keeps its markers on the card and inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await loadBoard(page, 2, { tapRotation: "classic", tapSerra: true });
  const trigger = keywordTrigger(page, SERRA);
  await expect(card(page, SERRA)).toHaveAttribute("data-tap-angle", "90");
  await expect(trigger).toBeVisible();
  // The column is a child of the turned card, so it turns with it: the left-edge
  // column lies along a long edge of the landscape face as a row, straddling that
  // edge, and never leaves the face's span.
  const box = (await trigger.boundingBox())!;
  const face = (await card(page, SERRA).boundingBox())!;
  expect(face.width).toBeGreaterThan(face.height);
  expect(box.width).toBeGreaterThan(box.height);
  expect(box.x).toBeGreaterThanOrEqual(face.x);
  expect(box.x + box.width).toBeLessThanOrEqual(face.x + face.width);
  const straddlesTop = box.y < face.y && box.y + box.height > face.y;
  const straddlesBottom = box.y < face.y + face.height && box.y + box.height > face.y + face.height;
  expect(straddlesTop !== straddlesBottom).toBe(true);
  expect(box.y).toBeGreaterThanOrEqual(0);
  await trigger.hover();
  await expect(page.getByRole("tooltip", { name: "Keywords" })).toBeVisible();
});

test.describe("coarse pointer", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1024, height: 768 } });

  test("the marker's hit area is at least 44px wide and tall without changing what is drawn", async ({ page }) => {
    await loadBoard(page, 4);
    const trigger = keywordTrigger(page, SERRA);
    await expect(trigger).toBeVisible();
    await expect.poll(() => page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const hit = await trigger.evaluate((element) => {
      const slop = getComputedStyle(element, "::before");
      return { width: parseFloat(slop.width), height: parseFloat(slop.height) };
    });
    expect(hit.width).toBeGreaterThanOrEqual(44);
    expect(hit.height).toBeGreaterThanOrEqual(44);
    const drawn = (await trigger.boundingBox())!;
    expect(drawn.width).toBeLessThan(44);
    // The pseudo-element is only half the claim: a finger 21px either side of the
    // drawn centre, and above and below it, must land on the trigger.
    const reached = await trigger.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      return [[cx - 21, cy], [cx + 21, cy], [cx, cy - 21], [cx, cy + 21]]
        .map(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-keyword-badge]") === element);
    });
    expect(reached).toEqual([true, true, true, true]);
    // A seat or row zoomed to fit must not shrink the target: record the zoom this run covered.
    const zoom = await trigger.evaluate((element) => {
      const style = getComputedStyle(element);
      return { seat: style.getPropertyValue("--seat-zoom").trim() || "1", row: style.getPropertyValue("--row-zoom").trim() || "1" };
    });
    test.info().annotations.push({ type: "fit zoom", description: `seat ${zoom.seat}, row ${zoom.row}` });
    // And the Close button of the pinned list is a 44px target too.
    await trigger.tap();
    const close = page.getByRole("dialog", { name: "Keywords" }).getByRole("button", { name: "Close" });
    await expect(close).toBeVisible();
    const closeBox = (await close.boundingBox())!;
    expect(closeBox.width).toBeGreaterThanOrEqual(44);
    expect(closeBox.height).toBeGreaterThanOrEqual(44);
  });
});
