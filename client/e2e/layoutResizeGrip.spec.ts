/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

// No app imports: this spec is also checked by the DOM-less Node TS project.
// A Flex Layout resize grip changes only the widget's size. The widget around it
// is draggable, and Framer starts that drag from a native pointerdown listener,
// so a grip that stops only React's synthetic event moves the widget too.
type NativeState = Record<string, unknown> & { players: Array<Record<string, unknown> & { id: number }> };
const contract = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8")) as { data: { state: NativeState } };
const objectContract = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/game_object.json", import.meta.url), "utf8")) as Record<string, unknown>;

// One Forest in hand and a one-card database, as priorityControlTargets.spec.ts
// loads a board: the engine needs a card database to restore a game.
const forest = {
  name: "Forest", mana_cost: { type: "NoCost" }, card_type: { supertypes: ["Basic"], core_types: ["Land"], subtypes: ["Forest"] },
  power: null, toughness: null, loyalty: null, defense: null, oracle_text: "({T}: Add {G}.)",
  abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
};
const handForest = {
  ...objectContract,
  id: 1, card_id: 1, owner: 0, controller: 0, zone: "Hand",
  name: "Forest", base_name: "Forest",
  card_types: forest.card_type, base_card_types: forest.card_type,
  mana_cost: forest.mana_cost, base_mana_cost: forest.mana_cost,
  power: null, base_power: null, toughness: null, base_toughness: null, loyalty: null, base_loyalty: null,
  color: [], base_color: [], keywords: [], base_keywords: [], abilities: [], base_abilities: [],
  trigger_definitions: [], base_trigger_definitions: [], static_definitions: [], base_static_definitions: [],
  replacement_definitions: [], base_replacement_definitions: [], counters: {}, timestamp: 1,
};

function boardState(seats: number) {
  const native = contract.data.state;
  const template = native.players[0];
  return {
    ...native,
    turn_number: 2, active_player: 0, phase: "PreCombatMain",
    players: Array.from({ length: seats }, (_, id) => ({ ...template, id, library: [2 + id], hand: id === 0 ? [1] : [], graveyard: [] })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    objects: Object.fromEntries([handForest, ...Array.from({ length: seats }, (_, seat) =>
      ({ ...handForest, id: 2 + seat, owner: seat, controller: seat, zone: "Library" }))].map((object) => [object.id, object])),
    battlefield: [], stack: [], exile: [], command_zone: [], next_object_id: 100,
    priority_player: 0, priority_passing_modes: { 0: "FullControl" },
    waiting_for: { type: "Priority", data: { player: 0 } },
  };
}

async function editLayout(page: Page, seats: number, scale = 1, split = false) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: { forest } }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(({ scale, split }) => {
    localStorage.setItem("phase-preferences", JSON.stringify({ version: 43, state: {
      language: "en", multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier: 0,
      masterVolume: 0, sfxVolume: 0, musicVolume: 0, boardBackground: "none", nativeEngineEnabled: false,
      priorityPassingMode: "FullControl", logPanelLastChoice: "closed",
      ...(split ? { multiplayerBoardLayout: "split" } : {}),
      ...(scale === 1 ? {} : { flexLayout: {
        activePreset: "custom", overrides: { actionRail: { scale }, playerPiles: { scale } },
      } }),
    } }));
  }, { scale, split });
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(boardState(seats)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
  await page.getByRole("button", { name: "Game menu", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Visual", exact: true })
    .or(page.getByRole("button", { name: "Visual", exact: true })).click();
  await page.getByRole("button", { name: "Customize layout…", exact: true }).click();
  await expect(page.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  // Allow the toolbar's first paint and the frame ResizeObserver update before
  // measuring the grip. A short frame intentionally scrolls a taller grid.
  await page.evaluate(() => {
    const { promise, resolve } = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    return promise;
  });
  await expect.poll(() => page.locator("[data-board-grid]").evaluate((grid) => {
    const frame = grid.parentElement!;
    const height = grid.getBoundingClientRect().height;
    return frame.classList.contains("overflow-y-auto")
      ? height > frame.clientHeight
      : Math.abs(height - frame.getBoundingClientRect().height) < 1;
  })).toBe(true);
}

/** The widget's rendered translation, its box, and what the player has saved for it. */
async function placement(widget: Locator, key: "actionRail" | "playerPiles") {
  return widget.evaluate((element, key) => {
    const transform = getComputedStyle(element).transform;
    const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
    const box = element.getBoundingClientRect();
    const layout = JSON.parse(localStorage.getItem("phase-preferences")!).state.flexLayout;
    return {
      x: Math.round(matrix.e), y: Math.round(matrix.f),
      left: box.left, right: box.right, centre: box.left + box.width / 2, bottom: box.bottom, width: box.width, height: box.height,
      offset: (layout?.overrides?.[key]?.placement?.offset ?? { dx: 0, dy: 0 }) as { dx: number; dy: number },
      scale: (layout?.overrides?.[key]?.scale ?? 1) as number,
    };
  }, key);
}

async function centre(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error("No bounding box");
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Premise: the press really lands on this element.
  expect(await control.evaluate((element, point) => {
    const hit = document.elementFromPoint(point.x, point.y);
    return hit !== null && element.contains(hit);
  }, point), "the press lands on the control").toBe(true);
  return point;
}

async function mouseDrag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Several moves: past Framer's start threshold and far past its snap-home distance.
  for (let step = 1; step <= 10; step++) {
    await page.mouse.move(from.x + (dx * step) / 10, from.y + (dy * step) / 10);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(300);
}

async function touchDrag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x?: number, y?: number) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
  await touch("touchStart", from.x, from.y);
  for (let step = 1; step <= 10; step++) {
    await touch("touchMove", from.x + (dx * step) / 10, from.y + (dy * step) / 10);
    await page.waitForTimeout(16);
  }
  await touch("touchEnd");
  await page.waitForTimeout(300);
}

const WIDGETS = [
  // The rail docks bottom right and grips bottom left; the piles are the mirror.
  { key: "actionRail", name: "action rail", outward: -90, corner: "right" },
  { key: "playerPiles", name: "player piles", outward: 90, corner: "left" },
] as const;

const SCREENS = [
  { width: 1024, height: 768, seats: 2, input: "touch" },
  { width: 768, height: 1024, seats: 2, input: "touch" },
  { width: 1180, height: 820, seats: 2, input: "touch" },
  { width: 820, height: 1180, seats: 2, input: "touch" },
  { width: 1440, height: 900, seats: 2, input: "mouse" },
  { width: 1440, height: 900, seats: 4, input: "mouse" },
  { width: 3840, height: 2160, seats: 2, input: "mouse" },
] as const;

// Held upright, the action rail spans the screen and lies over the piles' grip
// (as on main), so only the rail's grip can be pressed there.
function widgetsOn(width: number, height: number) {
  return WIDGETS.filter((widget) => width > height || widget.key === "actionRail");
}

for (const { width, height, seats, input } of SCREENS) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: input === "touch" });
    for (const { key, name, outward, corner } of widgetsOn(width, height)) {
      test(`the ${name} grip resizes without moving, ${width}x${height}, ${seats} players, ${input}`, async ({ page }) => {
        await editLayout(page, seats);
        const widget = page.locator(`[data-flex-zone="${key}"]`);
        const grip = widget.getByRole("slider", { name: "Resize", exact: true });
        await expect(grip).toBeVisible();
        const before = await placement(widget, key);
        const drag = input === "touch" ? touchDrag : mouseDrag;
        // Held upright the rail's grip is at the screen's edge, so drag it inward
        // there: the widget shrinks instead of growing.
        const grow = width > height;
        const from = await centre(grip);
        await drag(page, from, grow ? outward : -outward, 0);
        const after = await placement(widget, key);
        // The grip resized the widget, saved no offset and did not translate it.
        expect((after.scale - before.scale) * (grow ? 1 : -1)).toBeGreaterThan(0.2);
        expect(after.offset).toEqual(before.offset);
        expect({ x: after.x, y: after.y }).toEqual({ x: before.x, y: before.y });
        // Both orientations use the same dock corner, even on the full-width rail.
        expect(Math.abs(after[corner] - before[corner])).toBeLessThan(1);
        expect(Math.abs(after.bottom - before.bottom)).toBeLessThan(1);
      });
    }
  });
}

/** The grip's rendered box and where the visible mark sits. */
async function gripGeometry(widget: Locator, corner: "left" | "right") {
  return widget.evaluate((element, corner) => {
    const grip = element.querySelector<HTMLElement>('[role="slider"][aria-label="Resize"]')!;
    const box = grip.getBoundingClientRect();
    const mark = grip.querySelector<HTMLElement>(":scope > span[aria-hidden]")!.getBoundingClientRect();
    const host = element.getBoundingClientRect();
    const x = mark.left + mark.width / 2;
    return {
      width: box.width, height: box.height,
      // The grip is on the side opposite the widget's docked corner.
      markIn: corner === "right" ? x - host.left : host.right - x,
      markUp: host.bottom - (mark.top + mark.height / 2),
    };
  }, corner);
}

// The grip lies over the widget's own controls, so its box stays the size it was.
for (const { width, height, input } of SCREENS.filter((screen) => screen.seats === 2)) {
  test.describe(`${width}x${height} grip size`, () => {
    test.use({ viewport: { width, height }, hasTouch: input === "touch" });
    for (const { key, name, corner } of widgetsOn(width, height)) {
      for (const scale of [0.5, 1]) {
        test(`the ${name} grip keeps its size at scale ${scale}, ${width}x${height}`, async ({ page }) => {
          await editLayout(page, 2, scale);
          const widget = page.locator(`[data-flex-zone="${key}"]`);
          await expect(widget.getByRole("slider", { name: "Resize", exact: true })).toBeVisible();
          const grip = await gripGeometry(widget, corner);
          expect(Math.abs(grip.width - 36 * scale)).toBeLessThan(0.5);
          expect(Math.abs(grip.height - 36 * scale)).toBeLessThan(0.5);
          expect(Math.abs(grip.markIn - 10 * scale)).toBeLessThan(1);
          expect(Math.abs(grip.markUp - 10 * scale)).toBeLessThan(1);
        });
      }
    }
  });
}

test("the compact rail's resize hitbox stays inside the widget during a drag", async ({ page }) => {
  await page.setViewportSize({ width: 812, height: 375 });
  await editLayout(page, 2);
  const widget = page.locator('[data-flex-zone="actionRail"]');
  const grip = widget.getByRole("slider", { name: "Resize", exact: true });
  // Pull from the actual bottom-left grip, not the draggable rail. The grip
  // previews the requested scale in its readout and applies it on release.
  const from = await centre(grip);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 90, from.y, { steps: 12 });
  await expect(grip.getByText("150%", { exact: true })).toBeVisible();
  const held = (await widget.boundingBox())!;
  const hit = (await grip.boundingBox())!;
  expect(hit.x).toBeGreaterThanOrEqual(held.x);
  expect(hit.x + hit.width).toBeLessThanOrEqual(held.x + held.width);
  expect(hit.y).toBeGreaterThanOrEqual(held.y);
  expect(hit.y + hit.height).toBeLessThanOrEqual(held.y + held.height);
  await page.mouse.up();
  await expect.poll(async () => (await placement(widget, "actionRail")).scale).toBeGreaterThan(1.4);
});

test("dragging the action rail itself still moves it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await editLayout(page, 2);
  const widget = page.locator('[data-flex-zone="actionRail"]');
  const before = await placement(widget, "actionRail");
  // Grab the rail itself: the middle of the widget, or the nearest point to it that the rail owns
  // (the taller two-row panel puts its middle under the hand's full-width resize handle).
  const grab = async ({ centre: x, bottom, height }: { centre: number; bottom: number; height: number }) => {
    const y = await widget.evaluate((node, { x, ys }) =>
      ys.find((y) => node.contains(document.elementFromPoint(x, y))) ?? null,
    { x, ys: [0.5, 0.35, 0.65, 0.2, 0.8].map((f) => bottom - height * f) });
    expect(y, "some point of the rail is the rail's own").not.toBeNull();
    return { x, y: y! };
  };
  await mouseDrag(page, await grab(before), -200, -100);
  const after = await placement(widget, "actionRail");
  expect(after.offset.dx).toBeLessThan(before.offset.dx - 150);
  expect(after.offset.dy).toBeLessThan(before.offset.dy - 50);
  expect(after.scale).toBe(before.scale);

  // The docked surface cannot follow the pointer off its placement area.
  const from = await grab(after);
  const leftGap = () => widget.evaluate((el) =>
    Math.abs(el.getBoundingClientRect().left - el.closest("[data-widget-viewport]")!.getBoundingClientRect().left));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(1, from.y, { steps: 12 });
  await expect.poll(leftGap).toBeLessThan(1);
  expect((await placement(widget, "actionRail")).offset).toEqual(after.offset);
  await page.mouse.up();
  await expect.poll(async () => (await placement(widget, "actionRail")).offset.dx).toBeLessThan(after.offset.dx);
  await expect.poll(leftGap).toBeLessThan(1);

  // A narrower viewport refits the saved offset without replacing it.
  const saved = await placement(widget, "actionRail");
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect.poll(async () => (await placement(widget, "actionRail")).x).toBeGreaterThan(saved.x);
  await expect.poll(leftGap).toBeLessThan(1);
  expect((await placement(widget, "actionRail")).offset).toEqual(saved.offset);
});

test("the docked battlefield move grip is reachable below the top band separator", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await editLayout(page, 2);
  const battlefield = page.locator('[data-widget-id="battlefield"]');
  const grip = battlefield.getByRole("button", { name: "Move Battlefield freely" });
  const from = await centre(grip);
  await mouseDrag(page, from, 122, 60);
  await expect(battlefield).toHaveAttribute("data-widget-floating");
  await battlefield.getByRole("button", { name: "Dock Battlefield", exact: true }).click();
  await expect(battlefield).not.toHaveAttribute("data-widget-floating");
});

test("split seats start scrolling during a corner preview, before release", async ({ page }) => {
  test.skip(process.env.VITE_LAYOUT_FREE_RESIZE !== "1", "requires the opt-in resize build");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await editLayout(page, 4, 1, true);
  const seats = page.locator("[data-split-seats]");
  await expect(seats).not.toHaveClass(/overflow-auto/);
  const battlefield = page.locator('[data-widget-id="battlefield"]');
  const from = await centre(battlefield.getByRole("button", { name: "Resize Battlefield (se)" }));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const before = (await battlefield.boundingBox())!;
  await page.mouse.move(from.x - before.width + 320, from.y, { steps: 10 });
  await expect(battlefield).toHaveAttribute("data-widget-floating");
  await expect(seats).toHaveClass(/overflow-auto/);
  await page.keyboard.press("Escape");
  await expect(battlefield).not.toHaveAttribute("data-widget-floating");
  await expect(seats).not.toHaveClass(/overflow-auto/);
  await page.mouse.up();
});

test("a free rail drag leaves the board clip before saving, then docks again", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await editLayout(page, 2);
  const rail = page.locator('[data-widget-id="actionRail"]');
  const host = page.locator("[data-floating-widget-host]").first();
  const grip = rail.getByRole("button", { name: "Move Action rail freely" });
  const hand = page.locator('[data-widget-id="hand"]');
  const column = page.locator("[data-game-board-column]");
  expect(await hand.locator("[data-widget-gesture]").count()).toBe(0);
  await expect(rail.getByRole("button", { name: "Resize Action rail (nw)" })).toHaveCount(0);
  const before = await rail.boundingBox();
  if (!before) throw new Error("Cannot locate the docked action rail");
  const from = await centre(grip);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const toX = from.x - before.x - 30;
  const toY = from.y - before.y + 120;
  await page.mouse.move(toX, toY, { steps: 24 });
  await expect(host.locator('[data-widget-id="actionRail"]')).toBeVisible();
  await expect.poll(async () => (await rail.boundingBox())!.x).toBeCloseTo(-30, 0);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("phase-preferences") ?? "{}")
    .state?.flexLayout?.overrides?.actionRail?.placement);
  expect(await saved()).toBeUndefined();
  expect(await column.evaluate((node) => getComputedStyle(node).overflow)).toBe("hidden");
  expect(await hand.evaluate((node) => Number(getComputedStyle(node.closest('[data-flex-zone="player-row"]')!).zIndex)))
    .toBeGreaterThan(await host.evaluate((node) => Number(getComputedStyle(node).zIndex)));
  await page.mouse.up();
  await expect.poll(async () => (await saved())?.kind).toBe("floating");
  const placement = await saved();
  expect(placement.anchor.x * 1440).toBeCloseTo(-30, 0);
  expect(placement.anchor.y * 900).toBeCloseTo(120, 0);
  await rail.getByRole("button", { name: "Dock Action rail", exact: true }).click();
  await expect(column.locator('[data-widget-id="actionRail"]')).toBeVisible();
  expect(await saved()).toEqual({ kind: "docked" });
});
