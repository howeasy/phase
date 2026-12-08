/// <reference lib="dom" />
/// <reference lib="es2024.promise" />
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

// Real WASM exports immediately before and during Lightning Bolt's target choice.
// Other positions retain these runtime fields and replace only the necessary cards/decision.
import type { GameObject, GameState, WaitingFor } from "../src/adapter/types";

type Save = { state: GameState };
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as Save;
const targetSave = fixture("gameChromeTargetSave");
const idleSave = fixture("gameChromeHostIdleSave");

type PrintedCard = {
  name: string;
  mana_cost: GameObject["mana_cost"];
  card_type: GameObject["card_types"];
  power: { value: number } | null;
  toughness: { value: number } | null;
  abilities: GameObject["abilities"];
  static_abilities: GameObject["static_definitions"];
  triggers: GameObject["trigger_definitions"];
  replacements: GameObject["replacement_definitions"];
  keywords: GameObject["keywords"];
  color_identity: GameObject["color"];
  oracle_text: string | null;
};

const names = [
  "lightning bolt", "grizzly bears", "forest", "pithing needle", "fireball",
  "mountain", "swamp", "island", "pixie guide", "box of free-range goblins", "shared trauma", "opt",
  "snow-covered plains", "snow-covered island", "snow-covered swamp", "snow-covered mountain", "snow-covered forest",
] as const;
const cards = new Map<string, PrintedCard>();
for (const initial of new Set(names.map((name) => name[0]))) {
  const rows = readFileSync(new URL(`../../crates/engine/tests/fixtures/integration_cards/${initial}.jsonl`, import.meta.url), "utf8");
  for (const line of rows.trim().split("\n")) {
    const { key, card } = JSON.parse(line) as { key: typeof names[number]; card: PrintedCard };
    if (names.includes(key)) cards.set(key, card);
  }
}
const database = Object.fromEntries(names.map((name) => {
  const card = cards.get(name)!;
  return [name, { ...card, power: card.power?.value.toString() ?? null, toughness: card.toughness?.value.toString() ?? null }];
}));

type Seats = 2 | 4;
const boardColumn = "[data-game-board-column]";
const logLabel = "Game log panel";
const viewports = [
  { width: 1024, height: 768 }, { width: 1024, height: 1366 }, { width: 1366, height: 1024 },
  { width: 1920, height: 1080 }, { width: 3840, height: 2160 },
];

test.use({ launchOptions: { args: ["--mute-audio"] } });

function withSeats(source: Save, seats: Seats): Save {
  const save = structuredClone(source);
  const state = save.state;
  state.players = state.players.slice(0, seats);
  state.seat_order = state.seat_order.slice(0, seats);
  for (const object of Object.values(state.objects)) {
    if (object.owner >= seats) delete state.objects[object.id];
  }
  state.battlefield = state.battlefield.filter((id) => id in state.objects);
  if (state.waiting_for.type === "TargetSelection") {
    const selection = state.waiting_for.data.selection;
    // The save predates the client's normalized TargetRef wire representation.
    // Two seats have no objects or player targets belonging to seats 2 and 3.
    const refs = selection.current_legal_targets as unknown as ({ Player: number } | { Object: number })[];
    selection.current_legal_targets = refs.filter((ref) => "Player" in ref ? ref.Player < seats : ref.Object in state.objects) as unknown as typeof selection.current_legal_targets;
  }
  return save;
}

function withSpell(seats: Seats, spell: typeof names[number], {
  mana = "mountain",
  copiesOfPixieGuide = 0,
}: { mana?: "mountain" | "swamp" | "island"; copiesOfPixieGuide?: number } = {}): Save {
  const save = withSeats(idleSave, seats);
  const state = save.state;
  const [handId] = state.players[0].hand;
  const land = Object.values(state.objects).find((object) => object.name === "Forest" && object.owner === 0)!;
  const put = (name: typeof names[number], template: GameObject, id: number, zone: "Hand" | "Battlefield") => {
    const card = cards.get(name)!;
    const color = card.card_type.core_types.includes("Land") ? [] : card.color_identity;
    const object = {
      ...template, id, card_id: id, zone, owner: 0, controller: 0, name: card.name, base_name: card.name,
      card_types: card.card_type, base_card_types: card.card_type, mana_cost: card.mana_cost, base_mana_cost: card.mana_cost,
      color, base_color: color, power: card.power?.value ?? null, base_power: card.power?.value ?? null,
      toughness: card.toughness?.value ?? null, base_toughness: card.toughness?.value ?? null,
      abilities: card.abilities, base_abilities: card.abilities, keywords: card.keywords, base_keywords: card.keywords,
      static_definitions: card.static_abilities, base_static_definitions: card.static_abilities,
      trigger_definitions: card.triggers, base_trigger_definitions: card.triggers,
      replacement_definitions: card.replacements, base_replacement_definitions: card.replacements,
      tapped: false, entered_battlefield_turn: zone === "Battlefield" ? 0 : null, timestamp: id,
    };
    state.objects[id] = object;
    if (zone === "Battlefield") state.battlefield.push(id);
  };
  put(spell, state.objects[handId], handId, "Hand");
  for (let i = 0; i < 6; i++) put(mana, land, state.next_object_id++, "Battlefield");
  for (let i = 0; i < copiesOfPixieGuide; i++) put("pixie guide", land, state.next_object_id++, "Battlefield");
  state.next_timestamp = Math.max(state.next_timestamp, state.next_object_id);
  return save;
}

interface SceneOptions {
  animationSpeedMultiplier?: number;
  docked?: boolean;
  motion?: "reduce" | "no-preference";
}

async function configure(page: Page, { animationSpeedMultiplier = 0, docked = false, motion = "reduce" }: SceneOptions = {}) {
  await page.emulateMedia({ reducedMotion: motion });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(({ animationSpeedMultiplier, docked }) => {
    localStorage.setItem("phase-preferences", JSON.stringify({ version: 42, state: {
      language: "en", nativeEngineEnabled: false, boardBackground: "none", animationSpeedMultiplier,
      masterVolume: 0, musicVolume: 0, sfxVolume: 0, logPanelLastChoice: docked ? "open" : "closed",
      multiplayerSplitLayoutNudgeDismissed: true, priorityPassingMode: "FullControl",
    } }));
  }, { animationSpeedMultiplier, docked });
}

async function load(page: Page, save: Save, options?: SceneOptions) {
  await configure(page, options);
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(save));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.locator(boardColumn)).toBeVisible();
}

async function toggleLog(page: Page, open: boolean, keyboard = false) {
  const log = page.getByRole("region", { name: logLabel, exact: true });
  // A choice host can cover the pointer target. Space is native button
  // activation during a non-priority choice; Enter is the pass-turn shortcut.
  const activate = (button: Locator) => keyboard ? button.press("Space") : button.click();
  if (open) {
    await activate(page.getByRole("button", { name: "Game menu", exact: true }));
    await activate(page.getByRole("button", { name: "Open Game Log", exact: true }));
    await expect(log).toBeVisible();
  } else {
    await activate(log.getByRole("button", { name: "Close game log", exact: true }));
    await expect(log).toBeHidden();
  }
}

async function assertDock(page: Page, docked: boolean) {
  const log = page.getByRole("region", { name: logLabel, exact: true });
  const { width } = page.viewportSize()!;
  await expect.poll(async () => {
    const board = await page.locator(boardColumn).boundingBox();
    if (!board) return Infinity;
    if (!docked) return Math.abs(board.x) + Math.abs(board.x + board.width - width);
    const dock = await log.boundingBox();
    return dock && dock.width > 0 ? Math.abs(board.x + board.width - dock.x) + Math.abs(dock.x + dock.width - width) : Infinity;
  }).toBeLessThanOrEqual(1);
}

interface Placement { offsetPx: number; fits: boolean }

async function placement(subject: Locator) {
  return subject.evaluateAll((elements, column) => {
    const board = document.querySelector(column)!.getBoundingClientRect();
    const rects = elements.map((element) => element.getBoundingClientRect());
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    return {
      offsetPx: (left + right - board.left - board.right) / 2,
      fits: rects.length > 0 && rects.every((rect) => rect.width > 0 && rect.height > 0 &&
        rect.top >= -1 && rect.bottom <= innerHeight + 1 && rect.left >= board.left - 1 && rect.right <= board.right + 1),
    };
  }, boardColumn);
}

type Surface = Record<string, Locator>;
async function check(page: Page, name: string, surfaces: Surface, docked: boolean, info: TestInfo, frame = false) {
  const { width, height } = page.viewportSize()!;
  await assertDock(page, docked);
  // ResizeObserver publishes after layout; read the new foreground on the next paint.
  await page.evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    return promise;
  });
  const report: Record<string, Placement> = {};
  for (const [surface, subject] of Object.entries(surfaces)) {
    await expect(subject.first()).toBeVisible();
    const value = await placement(subject);
    const label = `${name}/${surface}/${width}x${height}/${docked ? "docked" : "closed"}`;
    expect.soft({ label, fits: value.fits, centerWithinTwoPixels: Math.abs(value.offsetPx) <= 2 })
      .toEqual({ label, fits: true, centerWithinTwoPixels: true });
    report[surface] = value;
  }
  if (frame && docked && (width === 1920 || width === 3840)) {
    const stem = `${name}-${width}x${height}`;
    writeFileSync(info.outputPath(`${stem}.json`), JSON.stringify(report, null, 2));
    await page.screenshot({ path: info.outputPath(`${stem}.png`) });
  }
}

async function matrix(page: Page, name: string, surfaces: Surface, info: TestInfo, keyboard = false) {
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await check(page, name, surfaces, false, info);
    await toggleLog(page, true, keyboard);
    await check(page, name, surfaces, true, info, true);
    await toggleLog(page, false, keyboard);
    await check(page, name, surfaces, false, info);
  }
}

async function castFromHand(page: Page, save: Save) {
  await page.locator(`[data-hand-card][data-object-id="${save.state.players[0].hand[0]}"]`).dblclick();
  await page.mouse.move(0, 0);
}

async function resolveSpell(page: Page) {
  await expect(page.locator("[data-stack-entry]")).toHaveCount(1);
  const resolve = page.getByRole("button", { name: "Resolve", exact: true });
  await expect(resolve).toBeEnabled();
  await resolve.click();
}

for (const seats of [2, 4] as const) {
  test(`${seats} seats: targeting title, caption and action row follow the live dock`, async ({ page }, info) => {
    await load(page, withSeats(targetSave, seats));
    const prompt = page.locator("[data-targeting-prompt] > div").first();
    const actions = page.locator("[data-board-choice-actions]");
    const choosePlayer = actions.getByRole("button", { name: /^Choose: / });
    await expect(prompt.getByText("Lightning Bolt", { exact: true })).toBeVisible();
    await expect(choosePlayer).toHaveCount(seats);
    await matrix(page, `targeting-${seats}p`, {
      prompt, title: prompt.locator(":scope > div").first(), caption: prompt.locator(":scope > div").last(),
      actions: actions.getByRole("button"),
    }, info);
    await actions.getByRole("button", { name: "Choose: You", exact: true }).click();
    await expect(actions).toBeHidden();
  });

  test(`${seats} seats: choosing X follows the live dock`, async ({ page }, info) => {
    const save = withSpell(seats, "fireball");
    await page.setViewportSize(viewports[3]);
    await load(page, save);
    await castFromHand(page, save);
    const title = page.getByRole("heading", { name: /^Choose a value for X/ });
    await expect(title).toContainText("Fireball");
    await matrix(page, `choose-x-${seats}p`, { panel: title.locator("..") }, info, true);
  });

  test(`${seats} seats: manual mana payment follows the live dock`, async ({ page }, info) => {
    await page.setViewportSize(viewports[3]);
    const save = withSpell(seats, "lightning bolt");
    await load(page, save);
    await page.getByRole("button", { name: "Manual", exact: true }).click();
    await castFromHand(page, save);
    await page.locator("[data-board-choice-actions]").getByRole("button", { name: "Choose: You" }).click();
    const heading = page.getByRole("heading", { name: /^Pay Mana Cost/ });
    await expect(heading).toBeVisible();
    await matrix(page, `mana-payment-${seats}p`, { panel: heading.locator("..") }, info, true);
  });

  test(`${seats} seats: the Shared Trauma payment amount follows the live dock`, async ({ page }, info) => {
    await page.setViewportSize(viewports[3]);
    const save = withSpell(seats, "shared trauma", { mana: "swamp" });
    await load(page, save);
    await castFromHand(page, save);
    await resolveSpell(page);
    const heading = page.getByRole("heading", { name: /^Choose amount to pay/ });
    await expect(heading).toBeVisible();
    await matrix(page, `pay-amount-${seats}p`, { panel: heading.locator("..") }, info, true);
  });

  test(`${seats} seats: the saved-game resume notice follows the live dock`, async ({ page }, info) => {
    await load(page, withSeats(idleSave, seats));
    const title = page.getByRole("heading", { name: "Saved game loaded", exact: true });
    await matrix(page, `resume-${seats}p`, { notice: title.locator("xpath=ancestor::section") }, info);
  });

  test(`${seats} seats: Review Board follows the live dock but Results stays viewport-centered`, async ({ page }, info) => {
    const save = withSeats(idleSave, seats);
    const gameOver: WaitingFor = { type: "GameOver", data: { winner: 0 } };
    save.state.waiting_for = gameOver;
    await load(page, save);
    const viewBoard = page.getByRole("button", { name: "View Board", exact: true });
    await viewBoard.click();
    // GameOver opens the log automatically. Close it for the first matrix column.
    await toggleLog(page, false);
    const review = page.getByRole("region", { name: "Game over: reviewing the board" });
    await matrix(page, `review-board-${seats}p`, { review }, info);
    await toggleLog(page, true);
    await review.getByRole("button", { name: "Show Results", exact: true }).click();
    const result = page.getByText("VICTORY", { exact: true });
    await expect(result).toBeVisible();
    const box = (await result.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - page.viewportSize()!.width / 2)).toBeLessThanOrEqual(2);
  });

  for (const viewport of viewports) {
    for (const docked of [false, true]) {
      const geometry = `${viewport.width}x${viewport.height} ${docked ? "docked" : "closed"}`;
      test(`${seats} seats: six dice fit at ${geometry}`, async ({ page }, info) => {
        // Five Pixie Guides add a die each to the spell's printed single d6.
        const save = withSpell(seats, "box of free-range goblins", { copiesOfPixieGuide: 5 });
        await page.setViewportSize(viewport);
        await load(page, save, { animationSpeedMultiplier: 2, docked });
        await castFromHand(page, save);
        const dismiss = page.getByRole("button", { name: "Click to skip", exact: true });
        const roll = page.getByRole("status").filter({ has: dismiss });
        // Read the actual badges and their face groups, not the centered container.
        const badges = roll.locator(".tabular-nums");
        await resolveSpell(page);
        await expect(badges).toHaveCount(6);
        await check(page, `six-dice-${seats}p`, { dice: badges.locator(".."), hint: roll.getByText("Click to skip", { exact: true }) }, docked, info, true);
        if (docked) {
          // The dismiss scrim still covers the neighboring log.
          const log = page.getByRole("region", { name: logLabel, exact: true });
          const logBox = (await log.boundingBox())!;
          await page.mouse.click(logBox.x + logBox.width / 2, logBox.y + logBox.height / 2);
          await expect(log).toBeVisible();
        } else {
          await page.keyboard.press("Escape");
        }
        await expect(dismiss).toBeHidden();
      });

      test(`${seats} seats: Opt's scry outcome fits at ${geometry}`, async ({ page }, info) => {
        const save = withSpell(seats, "opt", { mana: "island" });
        await page.setViewportSize(viewport);
        await load(page, save, { docked });
        await castFromHand(page, save);
        await resolveSpell(page);
        await expect(page.getByRole("heading", { name: "Scry", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Confirm", exact: true }).click();
        await check(page, `scry-${seats}p`, { chip: page.getByTestId("scry-outcome").locator("..") }, docked, info, true);
      });

      for (const motion of ["reduce", "no-preference"] as const) {
        test(`${seats} seats: turn announcement with ${motion} fits at ${geometry}`, async ({ page }, info) => {
          const save = withSeats(idleSave, seats);
          save.state.phase = "End";
          await page.setViewportSize(viewport);
          await load(page, save, { animationSpeedMultiplier: 2, docked, motion });
          const banner = page.getByRole("status").filter({ has: page.getByText(/^Turn \d+$/i) });
          const title = banner.getByText(/^(?:Your|.+['’]s) turn$/i);
          const number = banner.getByText(/^Turn \d+$/i);
          // Pass at the end step so the engine reaches the next turn boundary.
          await page.keyboard.press("Space");
          await check(page, `turn-${motion}-${seats}p`, { title, number }, docked, info, true);
        });
      }
    }
  }
}

test("starting-player dice track the board and release the opening-hand prompt", async ({ page }, info) => {
  await page.setViewportSize(viewports[3]);
  // Momir supplies both decks; the ordinary setup path rolls for the play.
  await configure(page, { animationSpeedMultiplier: 1 });
  await page.goto("/setup?format=Momir");
  await page.getByRole("button", { name: "Start Match", exact: true }).click();
  const dismiss = page.getByRole("button", { name: "Click to continue", exact: true });
  const roll = page.getByRole("status").filter({ has: dismiss });
  const badges = roll.locator(".tabular-nums");
  await expect(badges).toHaveCount(2);
  await matrix(page, "starting-dice-2p", { dice: badges.locator(".."), hint: roll.getByText("Click to continue", { exact: true }) }, info, true);
  await page.keyboard.press("Escape");
  await expect(dismiss).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Review your opening hand", exact: true })).toBeVisible();
});
