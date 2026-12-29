/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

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
  await page.getByRole("button", { name: /^(?:Auto|Pay)$/ }).first().click({ timeout: 1200 }).catch(() => undefined);
  await expect(page.locator("[data-targeting-prompt]")).toBeVisible();
  await page.mouse.move(2, 2);
  await expect(page.locator("[data-card-preview]")).toHaveCount(0);
  await page.locator('[data-permanent-card="101"]').first().click();
  await page.mouse.move(2, 2);
  await page.getByRole("button", { name: /^(?:Auto|Pay)$/ }).first().click({ timeout: 1200 }).catch(() => undefined);
  await expect(page.locator("[data-stack-entry]")).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: /^On top/ })).toBeVisible({ timeout: 30_000 });
}
async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, { body: await page.screenshot({ animations: "allow" }), contentType: "image/png" });
}
for (const scenario of ["top", "under", "equipment", "dialog", "reduced"] as const) {
  test(`mutate lands: ${scenario}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await setup(page, scenario === "equipment", scenario === "reduced");
    await page.clock.pauseAt(await page.evaluate(() => Date.now()));
    await page.getByRole("button", { name: scenario === "under" || scenario === "equipment" ? /^On bottom/ : /^On top/ }).click({ force: true });
    // The merge, image fallback and first painted frame precede the 300ms flight.
    for (let i = 0; i < 120 && !(await page.locator("[data-card-mutating]").count()); i++) await page.clock.runFor(16);
    if (scenario !== "reduced") await expect(page.locator("[data-card-mutating]")).toHaveCount(1);
    if (scenario === "dialog") {
      await page.keyboard.press("?");
      await page.clock.runFor(32);
      await expect(page.getByRole("dialog").first()).toBeVisible();
    }
    for (const [name, ms] of [["30", 90], ["60", 90], ["90", 90]] as const) {
      await page.clock.runFor(ms);
      if (scenario === "reduced") await expect(page.locator(".card-mutate-layer")).toHaveCount(0);
      else await expect(page.locator(".card-mutate-layer")).toBeVisible();
      if ((scenario === "under" || scenario === "equipment") && name === "90") {
        const covered = await page.locator(".card-mutate-layer").evaluate(el => {
          const clip = getComputedStyle(el).clipPath;
          const path = clip.match(/^path\(evenodd,\s*"(.+)"\)$/)?.[1];
          const tile = document.querySelector('[data-permanent-card="101"]')!.getBoundingClientRect();
          const flyer = el.firstElementChild!.getBoundingClientRect();
          const x = tile.x + tile.width / 2, y = tile.y + tile.height / 2;
          const canvas = document.createElement("canvas").getContext("2d")!;
          return !!path && x >= flyer.left && x <= flyer.right && y >= flyer.top && y <= flyer.bottom
            && !canvas.isPointInPath(new Path2D(path), x, y, "evenodd");
        });
        expect(covered).toBe(true);
        await expect(page.locator('[data-permanent-card="101"] .card-turn-copy')).toBeVisible();
      }
      if (scenario === "dialog") {
        const above = await page.getByRole("dialog").first().evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        expect(above).toBe(true);
      }
      await shot(page, info, `${scenario}-${name}`);
    }
    await page.clock.runFor(2000);
    await expect(page.locator(".card-mutate-layer, .card-mutate-glow, [data-card-mutating]")).toHaveCount(0);
    await expect(page.locator('[data-permanent-card="101"]')).toContainText(scenario === "under" || scenario === "equipment" ? "Grizzly Bears" : "Gemrazer");
    if (scenario === "equipment") await expect(page.locator('[data-permanent-card="140"]')).toBeAttached();
    await shot(page, info, `${scenario}-landed`);
  });
}
