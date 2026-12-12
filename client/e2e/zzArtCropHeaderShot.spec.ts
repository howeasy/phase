/// <reference lib="dom" />
// Throwaway screenshot probe for ledger L221 (never pushed).
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

interface SavedCard {
  id: number; name: string; zone: string; mana_cost: unknown; card_types: unknown;
  power: number | null; toughness: number | null; loyalty: number | null;
}

const { state: saved } = JSON.parse(readFileSync(new URL("./fixtures/gameChromeDockSave.json", import.meta.url), "utf8")) as {
  state: { objects: Record<string, SavedCard>; format_config: object };
};
const { data: { state: defaults } } = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8")) as {
  data: { state: { players: object[] } };
};
const cards = [saved.objects[1], saved.objects[102], saved.objects[121], saved.objects[195], saved.objects[197]];
const database = Object.fromEntries(cards.map((card) => [card.name.toLowerCase(), {
  name: card.name, mana_cost: card.mana_cost, card_type: card.card_types,
  power: card.power === null ? null : String(card.power),
  toughness: card.toughness === null ? null : String(card.toughness),
  loyalty: card.loyalty === null ? null : String(card.loyalty), defense: null, oracle_text: null,
  abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
}]));

function boardState() {
  let id = 1;
  const objects: (SavedCard & { owner: number; controller: number })[] = [];
  const add = (card: SavedCard, owner: number, zone: string) => {
    const object = { ...card, id: id++, owner, controller: owner, zone };
    objects.push(object);
    return object.id;
  };
  const [forest, bears, needle, sorin, commander] = cards;
  const seatOrder = [0, 1];
  const players = seatOrder.map((seat) => {
    for (let i = 0; i < 3; i++) add(bears, seat, "Battlefield");
    add(commander, seat, "Battlefield");
    add(forest, seat, "Battlefield");
    add(forest, seat, "Battlefield");
    add(needle, seat, "Battlefield");
    if (seat === 0) add(sorin, seat, "Battlefield");
    return {
      ...defaults.players[0], id: seat, life: 40,
      library: Array.from({ length: 10 }, () => add(forest, seat, "Library")),
      hand: Array.from({ length: 7 }, () => add(forest, seat, "Hand")),
    };
  });
  return {
    ...defaults,
    format_config: { ...saved.format_config, max_players: 2 },
    players, seat_order: seatOrder, next_object_id: id, turn_number: 2,
    priority_passing_modes: { 0: "FullControl" },
    objects: Object.fromEntries(objects.map((object) => [object.id, object])),
    battlefield: objects.filter((object) => object.zone === "Battlefield").map((object) => object.id),
    command_zone: [],
  };
}

async function loadBoard(page: Page) {
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(() => {
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 41,
      state: {
        language: "en", nativeEngineEnabled: false, animationSpeedMultiplier: 0,
        boardBackground: "none", battlefieldCardDisplay: "art_crop", cardSize: "large",
        commandZoneDisplay: "inline", multiplayerBoardLayout: "focused",
        multiplayerSplitLayoutNudgeDismissed: true, priorityPassingMode: "FullControl",
        logPanelLastChoice: "closed", dismissedFlowHelpNudge: true,
        dismissedSandboxToolsNudge: true, dismissedReportCardNudge: true,
      },
    }));
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(boardState()));
  await page.getByRole("button", { name: "Load", exact: true }).click();
}

for (const [width, height] of [[2560, 1440], [3840, 2160]] as const) {
  test(`L221 shot ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await loadBoard(page);
    const area = page.getByTestId("player-area-0");
    await expect(area.locator("[data-permanent-card]").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(2500);
    const headers = await page.evaluate(() => Array.from(document.querySelectorAll("[data-testid='player-area-0'] [data-permanent-card] div.shrink-0.z-10"))
      .map((h) => Math.round(h.getBoundingClientRect().height * 10) / 10));
    console.log(`L221 ${width}x${height} headers=${JSON.stringify(headers)}`);
    await page.screenshot({ path: testInfo.outputPath(`full-${width}.png`) });
    await area.screenshot({ path: testInfo.outputPath(`player-${width}.png`) });
  });
}
