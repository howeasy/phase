/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

type Json = Record<string, unknown>;
type Card = Json & { name: string; scryfall_oracle_id: string; power: unknown; toughness: unknown };
const contract = (name: string): Json => JSON.parse(readFileSync(new URL(`../../fixtures/adapter-contract/${name}`, import.meta.url), "utf8"));
// These are checked-in adapter contract fixtures, not a network response.
const update = contract("state_update.json").data as { state: Json & { players: Json[]; format_config: Json } };
const native = update.state;
const defaults = contract("game_object.json");
const cards: Record<string, Card> = {};
for (const key of ["gemrazer", "grizzly bears", "forest", "bonesplitter"]) {
  const file = new URL(`../../crates/engine/tests/fixtures/integration_cards/${key[0]}.jsonl`, import.meta.url);
  const line = readFileSync(file, "utf8").split("\n").find(row => row.startsWith(`{"key":${JSON.stringify(key)},`));
  if (!line) throw new Error(`Missing fixture ${key}`);
  cards[key] = JSON.parse(line).card;
}
function object(key: string, id: number, owner: number, zone: string): Json & { id: number; owner: number; zone: string } {
  const card = cards[key];
  const fixed = (v: unknown) => v == null ? null : typeof v === "object" && "value" in v ? v.value : Number(v);
  return {
    ...defaults, id, card_id: id, owner, controller: owner, zone, name: card.name, base_name: card.name,
    card_types: card.card_type, base_card_types: card.card_type, mana_cost: card.mana_cost, base_mana_cost: card.mana_cost,
    power: fixed(card.power), base_power: fixed(card.power), toughness: fixed(card.toughness), base_toughness: fixed(card.toughness),
    loyalty: null, base_loyalty: null, color: card.color_identity ?? [], base_color: card.color_identity ?? [],
    keywords: card.keywords ?? [], base_keywords: card.keywords ?? [], abilities: card.abilities ?? [], base_abilities: card.abilities ?? [],
    trigger_definitions: card.triggers ?? [], base_trigger_definitions: card.triggers ?? [],
    static_definitions: card.static_abilities ?? [], base_static_definitions: card.static_abilities ?? [],
    replacement_definitions: card.replacements ?? [], base_replacement_definitions: card.replacements ?? [],
    counters: {}, timestamp: 1, entered_battlefield_turn: 0,
    printed_ref: { oracle_id: card.scryfall_oracle_id, face_name: card.name },
    base_printed_ref: { oracle_id: card.scryfall_oracle_id, face_name: card.name },
  };
}
function board(equipped: boolean): Json {
  const objects: (Json & { id: number; owner: number; zone: string })[] = [object("gemrazer", 10, 0, "Hand"), object("grizzly bears", 101, 0, "Battlefield"),
    ...[120, 121, 122].map(id => object("forest", id, 0, "Battlefield")),
    ...[0, 1].flatMap(seat => Array.from({ length: 6 }, (_, i) => object("forest", 300 + seat * 10 + i, seat, "Library")))];
  if (equipped) {
    objects[1].attachments = [140];
    objects.push({ ...object("bonesplitter", 140, 0, "Battlefield"), attached_to: { type: "Object", data: 101 } });
  }
  const zone = (name: string, seat: number) => objects.filter(o => o.zone === name && o.owner === seat).map(o => o.id);
  return { ...native, ability_onset_record: "Recorded", rng_seed: 1, turn_number: 3, active_player: 0, phase: "PreCombatMain",
    format_config: { ...native.format_config, min_players: 2, max_players: 2 },
    players: [0, 1].map(id => ({ ...native.players[0], id, hand: zone("Hand", id), library: zone("Library", id), graveyard: [] })),
    seat_order: [0, 1], objects: Object.fromEntries(objects.map(o => [o.id, o])),
    battlefield: objects.filter(o => o.zone === "Battlefield").map(o => o.id), stack: [], exile: [], command_zone: [], next_object_id: 900,
    priority_player: 0, priority_passes: [], priority_passing_modes: { 0: "FullControl" }, waiting_for: { type: "Priority", data: { player: 0 } } };
}
async function setup(page: Page, equipped: boolean, reduced: boolean) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });
  await page.route("**/card-data.json", route => route.fulfill({ json: cards }));
  await page.route("**/scryfall-*.json", route => route.fulfill({ json: {} }));
  await page.addInitScript(() => {
    Object.defineProperty(window, "showSaveFilePicker", { value: undefined });
    localStorage.setItem("phase-preferences", JSON.stringify({ version: 43, state: {
      language: "en", nativeEngineEnabled: false, animationSpeedMultiplier: 1, priorityPassingMode: "FullControl",
      dismissedFlowHelpNudge: true, dismissedSandboxToolsNudge: true, dismissedReportCardNudge: true,
      multiplayerSplitLayoutNudgeDismissed: true,
    } }));
  });
  await page.clock.install();
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(board(equipped)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible({ timeout: 60_000 });
  const card = page.locator('[data-hand-card][data-object-id="10"]');
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(720, 378, { steps: 12 });
  await page.mouse.up();
  // Grizzly Bears is the only legal mutate target, so the engine selects it.
  await page.mouse.move(2, 2);
  await expect(page.locator("[data-card-preview]")).toHaveCount(0);
  const pay = page.getByRole("button", { name: "Pay", exact: true });
  const stack = page.locator("[data-stack-entry]:not([data-stack-departing])");
  await expect.poll(async () => (await stack.isVisible()) || (await pay.isVisible()), { timeout: 30_000 }).toBe(true);
  if (!(await stack.isVisible())) await pay.click();
  await expect(stack).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(page.getByRole("button", { name: /^On top/ })).toBeVisible({ timeout: 30_000 });
}
const HOST = '[data-permanent-card="101"]';
const EQUIPMENT = '[data-permanent-card="140"]';
const FLIGHT = ".card-mutate-layer";

async function advanceUntil(page: Page, ready: () => Promise<boolean>) {
  await expect.poll(async () => {
    if (await ready()) return true;
    await page.clock.runFor(16);
    return false;
  }, { intervals: [10], timeout: 15_000 }).toBe(true);
}

async function overlapOrder(surface: Locator, scenario: "under" | "equipment" | "dialog") {
  return surface.evaluate((target, { scenario, hostSelector, flightSelector }) => {
    const dialog = scenario === "dialog";
    const layer = document.querySelector<HTMLElement>(flightSelector)!;
    const card = layer.firstElementChild as HTMLElement;
    if (getComputedStyle(target).opacity === "0") return null;

    const face = card.getBoundingClientRect();
    const other = target.getBoundingClientRect();
    // For equipment, sample the exposed strip beyond the lifted host face,
    // not a point that the host's own clip could protect.
    let left = Math.max(face.left, other.left, 0);
    if (scenario === "equipment") {
      const host = document.querySelector(hostSelector)!;
      const copy = host.querySelector(".card-turn-copy")!;
      const liftedEdge = Math.max(host.getBoundingClientRect().right, copy.getBoundingClientRect().right);
      left = Math.max(left, liftedEdge + 3);
    }
    const right = Math.min(face.right, other.right, innerWidth);
    const top = Math.max(face.top, other.top, 0);
    const bottom = Math.min(face.bottom, other.bottom, innerHeight);
    if (right - left < 4 || bottom - top < 4) return null;

    // Temporarily opt the flyer into hit testing. For an under-flight, first
    // prove that without the clip it would actually hit the point.
    const pointer = card.style.pointerEvents;
    const clip = layer.style.clipPath;
    card.style.pointerEvents = "auto";
    if (!dialog) layer.style.clipPath = "none";
    try {
      for (let x = right - 2; x >= left + 2; x -= 4) {
        for (let y = top + 2; y <= bottom - 2; y += 4) {
          const stack = document.elementsFromPoint(x, y);
          const flying = stack.findIndex((el) => card.contains(el));
          const standing = stack.findIndex((el) => target.contains(el));
          if (flying < 0 || standing < 0) continue;
          if (dialog) return standing < flying;
          layer.style.clipPath = clip;
          return !document.elementsFromPoint(x, y).some((el) => card.contains(el));
        }
      }
      return null;
    } finally {
      card.style.pointerEvents = pointer;
      layer.style.clipPath = clip;
    }
  }, { scenario, hostSelector: HOST, flightSelector: FLIGHT });
}

async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, { body: await page.screenshot({ animations: "allow" }), contentType: "image/png" });
}
for (const scenario of ["top", "under", "equipment", "dialog", "reduced"] as const) {
  test(`mutate lands: ${scenario}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await setup(page, scenario === "equipment", scenario === "reduced");
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 10_000);
    const underneath = scenario === "under" || scenario === "equipment";
    const choice = page.getByRole("button", { name: underneath ? /^On bottom/ : /^On top/ });
    await choice.click({ force: true });
    const flight = page.locator(FLIGHT);
    if (scenario === "reduced") {
      await advanceUntil(page, () => page.locator(HOST).getByText("Gemrazer", { exact: true }).first().isVisible());
      await expect(flight).toHaveCount(0);
    } else {
      await advanceUntil(page, () => flight.isVisible());
      await expect(page.locator(`${HOST} .card-turn-copy`)).toBeVisible();
      await shot(page, info, `${scenario}-flight`);

      if (scenario === "dialog" || scenario === "under" || scenario === "equipment") {
        const surface = scenario === "dialog" ? page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Help & Shortcuts" }) })
          : page.locator(scenario === "equipment" ? EQUIPMENT : HOST);
        if (scenario === "dialog") await page.keyboard.press("?");
        let ordered: boolean | null = null;
        await advanceUntil(page, async () => {
          if (!(await flight.isVisible())) return true;
          if (!(await surface.isVisible())) return false;
          ordered = await overlapOrder(surface, scenario);
          return ordered !== null;
        });
        expect(ordered, `${scenario}: the flyer must cross the surface and paint behind it`).toBe(true);
        await shot(page, info, `${scenario}-overlap`);
      }
    }
    const effects = page.locator(`${FLIGHT}, .card-mutate-glow, [data-card-mutating]`);
    await advanceUntil(page, async () => (await effects.count()) === 0);
    await expect(page.locator(HOST)).toContainText(underneath ? "Grizzly Bears" : "Gemrazer");
    if (scenario === "equipment") await expect(page.locator(EQUIPMENT)).toBeVisible();
    await shot(page, info, `${scenario}-landed`);
  });
}
