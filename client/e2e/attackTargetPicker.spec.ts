// The page callbacks below run in the browser; the Node project this spec is
// type-checked in has no DOM types of its own.
/// <reference lib="dom" />
import * as fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

// The Choose Attack Target dialog is opened from the action rail, which a player can drag or resize (Flex Layout). Wherever the
// rail is, the dialog stays inside the window, scrolls inside itself, and every button can be reached.
//
// State: the shipped Load Game State UI and the real WASM adapter. Names, costs, types and stats are the printed ones; abilities and
// Oracle text are dropped (this spec asserts layout).
function contract(name: string): Record<string, unknown> {
  const value: unknown = JSON.parse(fs.readFileSync(new URL(`../../fixtures/adapter-contract/${name}`, import.meta.url), "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} is not an object`);
  return Object.fromEntries(Object.entries(value));
}
const nativeDefaults = (contract("state_update.json").data as { state: Record<string, unknown> }).state;
const nativeObjectDefaults = contract("game_object.json");
const nativePlayerDefaults = (nativeDefaults.players as Record<string, unknown>[])[0];

const noAbilities = { abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [] };
const card = (name: string, core: string, generic: number, shards: string[], stats: [number, number] | null = null) => ({
  name,
  mana_cost: { type: "Cost", generic, shards },
  card_type: { supertypes: [], core_types: [core], subtypes: [] },
  power: stats ? { type: "Fixed", value: stats[0] } : null,
  toughness: stats ? { type: "Fixed", value: stats[1] } : null,
  loyalty: null, defense: null, oracle_text: null, ...noAbilities,
});
const database = {
  "serra angel": card("Serra Angel", "Creature", 3, ["White", "White"], [4, 4]),
  "grizzly bears": card("Grizzly Bears", "Creature", 1, ["Green"], [2, 2]),
  "jace beleren": card("Jace Beleren", "Planeswalker", 1, ["Blue", "Blue"]),
  "liliana vess": card("Liliana Vess", "Planeswalker", 3, ["Black", "Black"]),
  "chandra nalaar": card("Chandra Nalaar", "Planeswalker", 3, ["Red", "Red"]),
};

function boardObject(key: keyof typeof database, id: number, owner: number, overrides: Record<string, unknown> = {}) {
  const { name, card_type, mana_cost, power, toughness } = database[key];
  return {
    ...nativeObjectDefaults, id, card_id: id, owner, controller: owner, zone: "Battlefield", name, base_name: name,
    card_types: card_type, base_card_types: card_type, mana_cost, base_mana_cost: mana_cost,
    power: power?.value ?? null, base_power: power?.value ?? null, toughness: toughness?.value ?? null,
    base_toughness: toughness?.value ?? null, loyalty: null, base_loyalty: null, color: [], base_color: [], keywords: [],
    base_keywords: [], abilities: [], base_abilities: [], trigger_definitions: [], base_trigger_definitions: [],
    static_definitions: [], base_static_definitions: [], replacement_definitions: [], base_replacement_definitions: [],
    counters: {}, timestamp: 1, entered_battlefield_turn: 0, ...overrides,
  };
}

/** Seat 0 declares three attackers; every opponent is a target, with `walkers` planeswalkers each. */
function attackState(seats: number, walkers: number) {
  const objects = [boardObject("serra angel", 100, 0), boardObject("grizzly bears", 101, 0), boardObject("grizzly bears", 102, 0)];
  const attackers = objects.map((object) => object.id);
  const targets: { type: string; data: number }[] = [];
  const walkerKeys = ["jace beleren", "liliana vess", "chandra nalaar"] as const;
  let nextId = 103;
  for (let seat = 1; seat < seats; seat++) {
    targets.push({ type: "Player", data: seat });
    for (let index = 0; index < walkers; index++) {
      objects.push(boardObject(walkerKeys[index], nextId, seat, { loyalty: 3, base_loyalty: 3, counters: { loyalty: 3 } }));
      targets.push({ type: "Planeswalker", data: nextId++ });
    }
  }
  return {
    ...nativeDefaults,
    rng_seed: 1, turn_number: 3, active_player: 0, phase: "DeclareAttackers",
    players: Array.from({ length: seats }, (_, id) => ({ ...nativePlayerDefaults, id, life: 40, library: [], hand: [], graveyard: [] })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    objects: Object.fromEntries(objects.map((object) => [object.id, object])),
    battlefield: objects.map((object) => object.id),
    stack: [], exile: [], command_zone: [], next_object_id: 5000, priority_player: 0, priority_passes: [],
    waiting_for: { type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: attackers, valid_attack_targets: targets } },
    priority_passing_modes: { 0: "FullControl" },
  };
}

/** Where the player has put the action rail: docked, resized, or dragged. */
type Rail = "docked" | "resized" | "dragged";
const RAIL_LAYOUT = {
  docked: undefined,
  resized: { scales: { actionRail: 1.2 } },
  dragged: { widgets: { actionRail: { dx: -120, dy: -60 } } },
};

async function openPicker(page: Page, seats: number, walkers: number, rail: Rail, log: "open" | "closed" = "closed"): Promise<Locator> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.route("https://api.scryfall.com/**", (route) => route.fulfill({ json: { object: "list", total_cards: 0, has_more: false, data: [] } }));
  await page.addInitScript(([flexLayout, log]) => {
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", animationSpeedMultiplier: 0, masterVolume: 0, sfxVolume: 0, musicVolume: 0, boardBackground: "none",
        nativeEngineEnabled: false, logPanelLastChoice: log, multiplayerSplitLayoutNudgeDismissed: true,
        priorityPassingMode: "FullControl", ...(flexLayout ? { flexLayout } : {}),
      },
    }));
  }, [RAIL_LAYOUT[rail], log] as const);
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(attackState(seats, walkers)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await page.getByRole("button", { name: "Attack with All", exact: true }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Confirm Attackers (3)", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose Attack Target" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The dialog's box lies inside the window. */
async function expectOnScreen(page: Page, dialog: Locator) {
  const { width, height } = page.viewportSize()!;
  await expect.poll(async () => {
    const box = (await dialog.boundingBox())!;
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 0.5 && box.y + box.height <= height + 0.5;
  }).toBe(true);
}

/** A click at the button's centre lands on it. */
const hittable = (button: Locator) => button.evaluate((element) => {
  const box = element.getBoundingClientRect();
  return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
});

const SIZES: [width: number, height: number, touch: boolean][] = [
  [390, 740, true], [844, 390, true], [1024, 1366, true], [1366, 1024, true], [1440, 900, false], [2560, 1440, false],
  [568, 320, true],
];

for (const [width, height, touch] of SIZES) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    for (const rail of ["docked", "resized", "dragged"] as const) {
      test(`the attack dialog stays on screen and reaches its last row with the rail ${rail}`, async ({ page }) => {
        const dialog = await openPicker(page, 4, 3, rail);
        await expectOnScreen(page, dialog);
        const rows = dialog.getByRole("button", { name: /^Attack .+ with 3 creatures$/ });
        await expect(rows).toHaveCount(12);
        const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
        await rows.last().scrollIntoViewIfNeeded();
        expect(await hittable(rows.last())).toBe(true);
        expect(await hittable(cancel)).toBe(true);
        if (touch) {
          for (const button of [rows.last(), cancel]) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        }
        await expectOnScreen(page, dialog);
      });
    }
  });
}

test("the attack dialog's last row and Cancel are reachable by keyboard with the rail resized", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dialog = await openPicker(page, 4, 3, "resized");
  const rows = dialog.getByRole("button", { name: /^Attack .+ with 3 creatures$/ });
  // Opening puts focus on the dialog itself, so Tab has to walk to the rows.
  expect(await dialog.evaluate((element) => element === document.activeElement)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Attack All", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Distribute", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rows.first()).toBeFocused();
  for (let press = 0; press < 11; press++) await page.keyboard.press("Tab");
  await expect(rows.last()).toBeFocused();
  await expect(rows.last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  // Closing gives focus back to the button that opened the dialog.
  await expect(page.getByRole("button", { name: "Confirm Attackers (3)", exact: true })).toBeFocused();
});

test("two players: the dialog opens over the whole window with the rail dragged", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dialog = await openPicker(page, 2, 2, "dragged");
  await expectOnScreen(page, dialog);
  const box = (await dialog.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.y + box.height / 2 - 450)).toBeLessThanOrEqual(2);
});

for (const [width, height] of [[375, 812], [390, 844], [812, 375], [568, 320], [1366, 1024]]) {
  test.describe(`touch ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });
    test("Distribute keeps its actions reachable and its controls 44px", async ({ page }) => {
      const dialog = await openPicker(page, 4, 3, "resized");
      await dialog.getByRole("button", { name: "Distribute", exact: true }).tap();
      const stack = dialog.locator("button[aria-expanded]").first();
      if (await stack.isVisible()) await stack.tap();
      await expectOnScreen(page, dialog);
      const short = await dialog.locator("button:visible").evaluateAll((buttons) =>
        buttons.filter((button) => button.getBoundingClientRect().height < 43.5).map((button) => button.textContent));
      expect(short).toEqual([]);
      for (const name of [/^Assign 3 more$/, /^Cancel$/]) {
        const button = dialog.getByRole("button", { name });
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeInViewport({ ratio: 1 });
      }
      await dialog.getByRole("button", { name: "Cancel", exact: true }).tap();
      await expect(dialog).toHaveCount(0);
    });
  });
}

for (const [width, height] of [[2560, 1440], [3840, 2160]]) {
  test(`peek moves the dialog aside and restores it on screen at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const dialog = await openPicker(page, 4, 3, "resized");
    await dialog.getByRole("button", { name: "Move dialog out of the way", exact: true }).click();
    const restore = page.getByRole("button", { name: "Restore dialog", exact: true });
    await expect(restore).toBeInViewport({ ratio: 1 });
    // Peeked, the dialog has slid past the board's right edge.
    expect((await dialog.boundingBox())!.x).toBeGreaterThanOrEqual(width - 40);
    const tab = (await restore.boundingBox())!;
    expect(Math.abs(tab.y + tab.height / 2 - height / 2)).toBeLessThanOrEqual(2);
    await restore.click();
    await expectOnScreen(page, dialog);
  });
}

test("the dialog overlay leaves the board column's top strip uncovered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPicker(page, 4, 3, "docked");
  const column = page.locator("[data-game-board-column]");
  await expect(column).toHaveCount(1);
  // A z-40 probe in the column's top 40px (where the reconnect banner lives) must stay on top of
  // the dialog's overlay, so the "Return to Menu" button there stays clickable.
  const hit = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;right:0;height:40px;z-index:40";
    const host = document.querySelector("[data-game-board-column]")!;
    host.prepend(probe);
    const box = probe.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    probe.remove();
    return top === probe;
  });
  expect(hit).toBe(true);
});

test("with the game log docked, the dialog is centred in the play area beside it", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 1024 });
  const dialog = await openPicker(page, 4, 3, "resized", "open");
  const board = (await page.locator("[data-game-board-column]").boundingBox())!;
  expect(board.width).toBeLessThan(1366);
  await expect.poll(async () => {
    const box = (await dialog.boundingBox())!;
    return Math.abs(box.x + box.width / 2 - (board.x + board.width / 2));
  }).toBeLessThanOrEqual(2);
});
