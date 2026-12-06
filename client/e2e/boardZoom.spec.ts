// Live board zoom: the clipping/overlap matrix at several sizes, plus wheel, key and pinch input
// against the real built client and WASM adapter. The page callbacks run in the browser.
/// <reference lib="dom" />
import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Browser, type CDPSession, type Page } from "@playwright/test";

const FRAMES = process.env.BOARD_ZOOM_FRAMES ?? "test-results/board-zoom-frames";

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
  const hand = Array.from({ length: 5 }, () => object("forest", next++, 0, "Hand"));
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
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript((initial) => {
    if (localStorage.getItem("phase-preferences") !== null) return;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", cardSize: "medium", multiplayerBoardLayout: "focused",
        multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 0,
        battlefieldCardDisplay: "full_card", cardPreviewMode: "side", boardBackground: "none",
        nativeEngineEnabled: false, priorityPassingMode: "FullControl",
        boardZoomBySeat: initial === 1 ? {} : { "0": initial },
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

interface Geometry {
  cards: number;
  clipped: string[];
  overlaps: string[];
  creatureHeight: number;
  landHeight: number;
  handCardWidth: number;
}

// Every permanent of the local seat must be fully visible inside every clipping ancestor and
// the window, and no two same-row creature faces may overlap. Tapped cards are measured by
// their painted (rotated) bounding box, so tilt cannot hide a collision.
async function measure(page: Page): Promise<Geometry> {
  return page.getByTestId("player-area-0").evaluate((area) => {
    const cards = [...area.querySelectorAll<HTMLElement>("[data-permanent-card]")];
    const clipped: string[] = [];
    const rects = cards.map((card) => {
      const face = card.querySelector<HTMLElement>('[class*="h-[var(--card-h)]"]') ?? card;
      const r = face.getBoundingClientRect();
      let bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      for (let el = card.parentElement; el && el !== document.body; el = el.parentElement) {
        const css = getComputedStyle(el);
        if (css.overflowX === "visible" && css.overflowY === "visible") continue;
        const b = el.getBoundingClientRect();
        bounds = {
          left: css.overflowX === "visible" ? bounds.left : Math.max(bounds.left, b.left),
          right: css.overflowX === "visible" ? bounds.right : Math.min(bounds.right, b.right),
          top: css.overflowY === "visible" ? bounds.top : Math.max(bounds.top, b.top),
          bottom: css.overflowY === "visible" ? bounds.bottom : Math.min(bounds.bottom, b.bottom),
        };
      }
      const tol = 1.5;
      if (r.left < bounds.left - tol || r.right > bounds.right + tol || r.top < bounds.top - tol || r.bottom > bounds.bottom + tol) {
        clipped.push(`${card.getAttribute("data-permanent-card")}: ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} in ${Math.round(bounds.left)},${Math.round(bounds.top)},${Math.round(bounds.right)},${Math.round(bounds.bottom)}`);
      }
      return { id: card.getAttribute("data-permanent-card") ?? "", r };
    });
    const overlaps: string[] = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r;
        const b = rects[j].r;
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 3 && h > 3) overlaps.push(`${rects[i].id}x${rects[j].id}`);
      }
    }
    const height = (selector: string) => {
      const el = area.querySelector<HTMLElement>(selector);
      return el ? el.getBoundingClientRect().height : 0;
    };
    const hand = document.querySelector<HTMLElement>("[data-hand-card]");
    return {
      cards: cards.length, clipped, overlaps,
      creatureHeight: height('[data-permanent-card="1000"] [class*="h-[var(--card-h)]"]'),
      landHeight: height('[data-permanent-card="1008"] [class*="h-[var(--card-h)]"]'),
      handCardWidth: hand ? hand.getBoundingClientRect().width : 0,
    };
  });
}

const VIEWPORTS = [
  { name: "phone-portrait", width: 390, height: 740 },
  { name: "phone-landscape", width: 844, height: 390 },
  { name: "tablet-portrait", width: 1024, height: 1366 },
  { name: "tablet-landscape", width: 1366, height: 1024 },
  { name: "desktop", width: 1440, height: 900 },
  { name: "wide", width: 2560, height: 1440 },
];

mkdirSync(FRAMES, { recursive: true });

// The base layout already has cut-off and touching permanents at some sizes (rotated tapped cards,
// wrapped scroll regions); that is not this feature's to fix. The zoom must not ADD any: at each
// viewport and seat count, a zoomed board may not show more cut-off or overlapping permanents
// than the same board at 100%. The 100% numbers are attached to the report.
async function capture(browser: Browser, viewport: { width: number; height: number }, seats: number, zoom: number, frame: string, creatures = 8) {
  const context = await browser.newContext({ viewport, serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await loadBoard(page, { seats, zoom, creatures });
    await expect.poll(() => page.evaluate(() => document.querySelector('[data-flex-zone="battlefield"]')!.getAttribute("data-board-zoom"))).toBe(String(zoom));
    await page.waitForTimeout(400);
    const geometry = await measure(page);
    await page.screenshot({ path: `${FRAMES}/${frame}.png` });
    return geometry;
  } finally {
    await context.close();
  }
}

/** Failures present now and not at the baseline, compared by card id (or id pair), not by count. */
function added(now: string[], before: string[]): string[] {
  const key = (entry: string) => entry.split(":")[0];
  const known = new Set(before.map(key));
  return now.filter((entry) => !known.has(key(entry)));
}

for (const viewport of VIEWPORTS) {
  for (const seats of [2, 4]) {
    test(`${viewport.name} ${seats} seats: zoom 0.6 and 1.5 add no cut-off or overlapping permanents versus 100%`, async ({ browser }, testInfo) => {
      const size = { width: viewport.width, height: viewport.height };
      const base = await capture(browser, size, seats, 1, `${viewport.name}-${seats}p-z1`);
      expect(base.cards).toBeGreaterThan(0);
      testInfo.annotations.push({ type: "baseline", description: `clipped=${base.clipped.length} overlaps=${base.overlaps.length}` });
      for (const zoom of [0.6, 1.5]) {
        const zoomed = await capture(browser, size, seats, zoom, `${viewport.name}-${seats}p-z${zoom}`);
        expect(zoomed.cards).toBe(base.cards);
        expect(added(zoomed.clipped, base.clipped), `newly cut off at ${zoom}`).toEqual([]);
        expect(added(zoomed.overlaps, base.overlaps), `new overlapping pairs at ${zoom}`).toEqual([]);
      }
    });
  }
}

test("Ctrl+wheel zooms the board, shows the pill, does not scroll the page, and plain wheel does nothing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadBoard(page);
  const zoom = () => page.evaluate(() => Number(document.querySelector('[data-flex-zone="battlefield"]')!.getAttribute("data-board-zoom")));
  const before = (await measure(page)).creatureHeight;
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -300);
  expect(await zoom()).toBe(1);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await expect.poll(zoom).toBeGreaterThan(1);
  await expect(page.getByTestId("board-zoom-pill")).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  await page.waitForTimeout(300);
  expect((await measure(page)).creatureHeight).toBeGreaterThanOrEqual(before);
  await page.screenshot({ path: `${FRAMES}/interaction-wheel-in.png` });
  await page.getByTestId("board-zoom-pill").click();
  await expect.poll(zoom).toBe(1);
  await expect(page.getByTestId("board-zoom-pill")).toBeHidden({ timeout: 4000 });
});

test("+ - 0 keys give keyboard parity and persist across a reload; the hand keeps its size", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadBoard(page);
  const handBefore = (await measure(page)).handCardWidth;
  const zoom = () => page.evaluate(() => Number(document.querySelector('[data-flex-zone="battlefield"]')!.getAttribute("data-board-zoom")));
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect.poll(zoom).toBe(1.2);
  expect(Math.abs((await measure(page)).handCardWidth - handBefore)).toBeLessThan(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("phase-preferences") ?? "{}").state.boardZoomBySeat);
  expect(stored).toEqual({ "0": 1.2 });
  await page.goto("/");
  await openState(page, 2, 8, 8);
  await expect.poll(zoom).toBe(1.2);
  await page.keyboard.press("-");
  await expect.poll(zoom).toBe(1.1);
  await page.keyboard.press("0");
  await expect.poll(zoom).toBe(1);
});

test("browser page zoom still works outside the board (Ctrl+wheel on the hand row is not captured)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadBoard(page);
  const handBox = await page.locator("[data-hand-card]").first().boundingBox();
  expect(handBox).not.toBeNull();
  await page.evaluate(() => { window.addEventListener("wheel", (e) => { (window as unknown as { __prevented: boolean }).__prevented = e.defaultPrevented; }); });
  // The hand hangs below the viewport, so aim at its visible top edge, and prove the point is
  // really outside the battlefield surface.
  const point = { x: handBox!.x + handBox!.width / 2, y: Math.min(handBox!.y + 20, 900 - 8) };
  expect(await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return hit !== null && hit.closest('[data-flex-zone="battlefield"]') === null;
  }, point)).toBe(true);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  const zoom = await page.evaluate(() => Number(document.querySelector('[data-flex-zone="battlefield"]')!.getAttribute("data-board-zoom")));
  expect(zoom).toBe(1);
  // Polls until the wheel has arrived (undefined before that), then requires it was left alone.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __prevented?: boolean }).__prevented)).toBe(false);
});

async function touchPinch(cdp: CDPSession, cx: number, cy: number, from: number, to: number, steps = 6) {
  const points = (gap: number) => [
    { x: cx - gap / 2, y: cy, id: 1 },
    { x: cx + gap / 2, y: cy, id: 2 },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(from + ((to - from) * i) / steps) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

for (const viewport of [{ width: 390, height: 740 }, { width: 844, height: 390 }, { width: 1024, height: 1366 }, { width: 1366, height: 1024 }]) {
  test(`two-finger pinch at ${viewport.width}x${viewport.height} zooms the board only, keeps the hand size, and taps still work after`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, serviceWorkers: "block" });
    const page = await context.newPage();
    await loadBoard(page);
    const zoom = () => page.evaluate(() => Number(document.querySelector('[data-flex-zone="battlefield"]')!.getAttribute("data-board-zoom")));
    // Let the rows settle first: an early measurement reads a pre-layout board and hides what
    // main already cuts off at this size.
    await page.waitForTimeout(600);
    const before = await measure(page);
    const handBefore = before.handCardWidth;
    const cdp = await context.newCDPSession(page);
    const cx = viewport.width / 2;
    const cy = viewport.height * 0.4;
    await touchPinch(cdp, cx, cy, 80, 200);
    await expect.poll(zoom).toBeGreaterThan(1);
    await page.screenshot({ path: `${FRAMES}/pinch-out-${viewport.width}x${viewport.height}.png` });
    expect(Math.abs((await measure(page)).handCardWidth - handBefore)).toBeLessThan(1);
    expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
    await page.waitForTimeout(600);
    const geometry = await measure(page);
    expect(added(geometry.clipped, before.clipped), `heights ${before.creatureHeight} -> ${geometry.creatureHeight}`).toEqual([]);
    expect(added(geometry.overlaps, before.overlaps)).toEqual([]);
    await touchPinch(cdp, cx, cy, 200, 40);
    await expect.poll(zoom).toBeLessThan(1);
    await page.waitForTimeout(500);
    await page.getByTestId("board-zoom-pill").tap();
    await expect.poll(zoom).toBe(1);
    await context.close();
  });
}

// A board past the crowding threshold (13 distinct creature groups on desktop, 7 on a phone) drops
// to the fixed-size scrolling grid. Its cards shrink with the zoom and hold at 100% when zoomed in
// (its gaps are fixed, so growing would make tapped neighbours collide).
for (const viewport of [{ name: "desktop", width: 1440, height: 900, creatures: 13 }, { name: "phone-portrait", width: 390, height: 740, creatures: 8 }]) {
  test(`${viewport.name}: a crowded creature grid shrinks with the zoom and does not grow past 100%`, async ({ browser }) => {
    const size = { width: viewport.width, height: viewport.height };
    const small = await capture(browser, size, 2, 0.6, `crowded-${viewport.name}-z0.6`, viewport.creatures);
    const base = await capture(browser, size, 2, 1, `crowded-${viewport.name}-z1`, viewport.creatures);
    const large = await capture(browser, size, 2, 1.5, `crowded-${viewport.name}-z1.5`, viewport.creatures);
    expect(small.creatureHeight).toBeGreaterThan(0);
    expect(small.creatureHeight).toBeLessThan(base.creatureHeight);
    expect(large.creatureHeight).toBeCloseTo(base.creatureHeight, 0);
  });
}

// Narrow split-board panes: one tapped creature per seat, every seat measured. Zooming in may not
// add any card that leaves the window or collides with another seat's card.
async function splitCollisions(browser: Browser, zoom: number, tapRotation: "mtga" | "classic") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 2200 }, serviceWorkers: "block" });
  const page = await context.newPage();
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
    await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
    await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
    await page.addInitScript(({ zoom, tapRotation }) => {
      localStorage.setItem("phase-preferences", JSON.stringify({
        version: 43,
        state: {
          language: "en", cardSize: "medium", multiplayerBoardLayout: "split",
          multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 0,
          battlefieldCardDisplay: "full_card", cardPreviewMode: "side", boardBackground: "none",
          nativeEngineEnabled: false, priorityPassingMode: "FullControl", tapRotation,
          boardZoomBySeat: zoom === 1 ? {} : { "0": zoom },
        },
      }));
    }, { zoom, tapRotation });
    await page.goto("/");
    const state = boardState(8, 1, 0);
    for (const object of Object.values(state.objects)) if (object.zone === "Battlefield") object.tapped = true;
    await page.getByRole("button", { name: "Load Game State", exact: true }).click();
    await page.getByRole("textbox").fill(JSON.stringify(state));
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await expect(page.locator("[data-permanent-card]").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${FRAMES}/split-8p-${tapRotation}-z${zoom}.png` });
    return await page.evaluate(() => {
      const rects = [...document.querySelectorAll<HTMLElement>("[data-permanent-card]")].map((card) =>
        (card.querySelector<HTMLElement>('[class*="h-[var(--card-h)]"]') ?? card).getBoundingClientRect());
      let bad = rects.filter((r) => r.left < -1 || r.right > window.innerWidth + 1).length;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const w = Math.min(rects[i].right, rects[j].right) - Math.max(rects[i].left, rects[j].left);
          const h = Math.min(rects[i].bottom, rects[j].bottom) - Math.max(rects[i].top, rects[j].top);
          if (w > 3 && h > 3) bad++;
        }
      }
      return { cards: rects.length, bad, tallest: Math.max(...rects.map((r) => r.height)) };
    });
  } finally {
    await context.close();
  }
}

for (const tapRotation of ["mtga", "classic"] as const) {
  test(`split board, 8 seats, ${tapRotation} tapping: zooming in adds no collision in any pane`, async ({ browser }) => {
    const base = await splitCollisions(browser, 1, tapRotation);
    const zoomed = await splitCollisions(browser, 1.5, tapRotation);
    expect(base.cards).toBe(8);
    expect(zoomed.cards).toBe(8);
    expect(zoomed.bad, `tallest ${base.tallest} -> ${zoomed.tallest}`).toBeLessThanOrEqual(base.bad);
  });
}

// A battle sits in the row that only inherits card sizes; it must shrink with the rest of the board.
test("a battle in the other row shrinks with the zoom", async ({ browser }) => {
  const heightAt = async (zoom: number) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await loadBoard(page, { zoom, creatures: 2, lands: 2 });
      const state = boardState(2, 2, 2);
      const siege = {
        ...object("forest", state.next_object_id, 0, "Battlefield"),
        card_id: 4, name: battle.name, base_name: battle.name, card_types: battle.card_type, base_card_types: battle.card_type,
        mana_cost: battle.mana_cost, base_mana_cost: battle.mana_cost, color: ["Blue"], base_color: ["Blue"],
        counters: { Defense: 4 }, chosen_attributes: [{ type: "Player", value: 1 }],
      };
      await page.goto("/");
      await page.getByRole("button", { name: "Load Game State", exact: true }).click();
      await page.getByRole("textbox").fill(JSON.stringify({
        ...state,
        objects: { ...state.objects, [siege.id]: siege },
        battlefield: [...state.battlefield, siege.id],
        next_object_id: siege.id + 1,
      }));
      await page.getByRole("button", { name: "Load", exact: true }).click();
      const face = page.locator(`[data-permanent-card="${siege.id}"] [class*="h-[var(--card-h)]"]`).first();
      await expect(face).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${FRAMES}/battle-z${zoom}.png` });
      return (await face.boundingBox())!.height;
    } finally {
      await context.close();
    }
  };
  const base = await heightAt(1);
  expect(await heightAt(0.6)).toBeLessThan(base * 0.75);
});

// A split-board seat pane fixes its own card size; an opponent's battle there must shrink too.
test("split board: an opponent's battle shrinks with the zoom", async ({ browser }) => {
  const heightAt = async (zoom: number) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1600 }, serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
      await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
      await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
      await page.addInitScript((initial) => {
        localStorage.setItem("phase-preferences", JSON.stringify({
          version: 43,
          state: {
            language: "en", cardSize: "medium", multiplayerBoardLayout: "split",
            multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 0,
            battlefieldCardDisplay: "full_card", cardPreviewMode: "side", boardBackground: "none",
            nativeEngineEnabled: false, priorityPassingMode: "FullControl",
            boardZoomBySeat: initial === 1 ? {} : { "0": initial },
          },
        }));
      }, zoom);
      await page.goto("/");
      const state = boardState(4, 1, 1);
      const siege = {
        ...object("forest", state.next_object_id, 1, "Battlefield"),
        card_id: 4, name: battle.name, base_name: battle.name, card_types: battle.card_type, base_card_types: battle.card_type,
        mana_cost: battle.mana_cost, base_mana_cost: battle.mana_cost, color: ["Blue"], base_color: ["Blue"],
        counters: { Defense: 4 }, chosen_attributes: [{ type: "Player", value: 0 }],
      };
      await page.getByRole("button", { name: "Load Game State", exact: true }).click();
      await page.getByRole("textbox").fill(JSON.stringify({
        ...state,
        objects: { ...state.objects, [siege.id]: siege },
        battlefield: [...state.battlefield, siege.id],
        next_object_id: siege.id + 1,
      }));
      await page.getByRole("button", { name: "Load", exact: true }).click();
      const face = page.locator(`[data-seat-card-size] [data-permanent-card="${siege.id}"] [class*="h-[var(--card-h)]"]`).first();
      await expect(face).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${FRAMES}/split-battle-z${zoom}.png` });
      return (await face.boundingBox())!.height;
    } finally {
      await context.close();
    }
  };
  const base = await heightAt(1);
  expect(await heightAt(0.6)).toBeLessThan(base * 0.75);
});
