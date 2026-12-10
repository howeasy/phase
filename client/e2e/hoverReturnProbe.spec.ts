// The page callbacks below run in the browser; the Node project this spec is
// type-checked in has no DOM types of its own.
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// The hand zoom grows out of the hovered (or held) hand card, so that one card
// must not draw a second copy behind it, while the rest of the fan stays put.
// Real WASM adapter and the shipped Load Game State UI; printed card text only.

const contract: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8"));
const native = (contract as { data: { state: { players: Record<string, unknown>[] } & Record<string, unknown> } }).data.state;
const playerDefaults = native.players[0];

const cost = (generic: number, shards: string[]) => ({ type: "Cost", generic, shards });
const noCost = { type: "NoCost" };
const printed = (name: string, mana_cost: unknown, core_types: string[], subtypes: string[], supertypes: string[],
  oracle_text: string | null, pt: [number, number] | null = null) => ({
  name, mana_cost, card_type: { supertypes, core_types, subtypes },
  power: pt ? { type: "Fixed", value: pt[0] } : null, toughness: pt ? { type: "Fixed", value: pt[1] } : null,
  loyalty: null, defense: null, oracle_text, abilities: [], triggers: [], static_abilities: [], replacements: [], keywords: [],
});
const database: Record<string, ReturnType<typeof printed>> = {
  "toxic deluge": printed("Toxic Deluge", cost(2, ["Black"]), ["Sorcery"], [], [], "As an additional cost to cast this spell, pay X life.\nAll creatures get -X/-X until end of turn."),
  "lightning bolt": printed("Lightning Bolt", cost(0, ["Red"]), ["Instant"], [], [], "Lightning Bolt deals 3 damage to any target."),
  counterspell: printed("Counterspell", cost(0, ["Blue", "Blue"]), ["Instant"], [], [], "Counter target spell."),
  "giant growth": printed("Giant Growth", cost(0, ["Green"]), ["Instant"], [], [], "Target creature gets +3/+3 until end of turn."),
  "serra angel": printed("Serra Angel", cost(3, ["White", "White"]), ["Creature"], ["Angel"], [], "Flying\nVigilance (Attacking doesn't cause this creature to tap.)", [4, 4]),
  island: printed("Island", noCost, ["Land"], ["Island"], ["Basic"], "({T}: Add {U}.)"),
  forest: printed("Forest", noCost, ["Land"], ["Forest"], ["Basic"], "({T}: Add {G}.)"),
};
const HAND = ["toxic deluge", "lightning bolt", "counterspell", "giant growth", "serra angel", "island", "forest"];

function handObject(id: number, owner: number, key: string) {
  const c = database[key];
  const p = c.power?.value ?? null, t = c.toughness?.value ?? null;
  return {
    id, card_id: id, owner, controller: owner, zone: "Hand", tapped: false, face_down: false, flipped: false, transformed: false,
    damage_marked: 0, dealt_deathtouch_damage: false, attached_to: null, attachments: [], counters: {},
    name: c.name, base_name: c.name, power: p, toughness: t, base_power: p, base_toughness: t, loyalty: null,
    card_types: c.card_type, base_card_types: c.card_type, mana_cost: c.mana_cost, base_mana_cost: c.mana_cost,
    keywords: [], abilities: [], trigger_definitions: [], replacement_definitions: [], static_definitions: [], color: [],
    base_keywords: [], base_color: [], base_abilities: [], base_trigger_definitions: [], base_replacement_definitions: [],
    base_static_definitions: [], timestamp: id, entered_battlefield_turn: null,
  };
}

function handState(seats: number) {
  const objects: Record<number, ReturnType<typeof handObject>> = {};
  const hands: number[][] = [];
  let next = 1;
  for (let seat = 0; seat < seats; seat++) {
    hands[seat] = [];
    for (const key of seat === 0 ? HAND : ["island", "forest", "island"]) {
      objects[next] = handObject(next, seat, key);
      hands[seat].push(next++);
    }
  }
  const ffa = seats > 2;
  return {
    ...native, rng_seed: 1, turn_number: 3, active_player: 0, phase: "PreCombatMain",
    format_config: { ...(native.format_config as object), format: ffa ? "FreeForAll" : "Standard", starting_life: ffa ? 40 : 20,
      min_players: 2, max_players: Math.max(seats, 2), team_based: false },
    players: Array.from({ length: seats }, (_, id) => ({ ...playerDefaults, id, life: ffa ? 40 : 20, library: [], hand: hands[id], graveyard: [] })),
    seat_order: Array.from({ length: seats }, (_, id) => id), objects, battlefield: [], stack: [], exile: [], command_zone: [],
    next_object_id: next, priority_player: 0, waiting_for: { type: "Priority", data: { player: 0 } },
  };
}

async function loadHand(page: Page, seats: number, motion: "normal" | "reduced", speed = 1) {
  await page.emulateMedia({ reducedMotion: motion === "reduced" ? "reduce" : "no-preference" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript((animationSpeedMultiplier) => {
    if (localStorage.getItem("phase-preferences") !== null) return;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", multiplayerSplitLayoutNudgeDismissed: true, animationSpeedMultiplier,
        masterVolume: 0, sfxVolume: 0, musicVolume: 0, cardPreviewMode: "follow", boardBackground: "none", nativeEngineEnabled: false,
      },
    }));
  }, speed);
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(handState(seats)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
  // Sandbox tooltips can sit over the hand; dismiss whatever is there.
  // They appear one after another, so give each a moment to show before looking for the next.
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Dismiss", exact: true }).click({ timeout: 1000 }).catch(() => undefined);
  }
  await expect(page.locator("[data-hand-card]")).toHaveCount(HAND.length);
}

/** Effective opacity of the zoom, as the product up the ancestor chain; null when none is shown. */
function zoomOpacity(page: Page) {
  return page.evaluate(() => {
    const z = document.querySelector("[data-card-preview]");
    if (!z) return null;
    let o = 1;
    for (let n: Element | null = z; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
    return o;
  });
}

/** Centres of every hand card, from the DOM, for hover targets that sit on a card. */
function handCentres(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-hand-card]")).map((c) => {
      const r = c.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height * 0.45, left: r.left, right: r.right, width: r.width };
    }),
  );
}

// Leave a fanned hand card and come back to it after a short gap: its zoom must show again.
// Seven cards in hand, 2 players, normal motion, 1920x1080. Leaves: up into empty space, onto
// the neighbour's middle, and into the strip where two cards meet. Returns: a jump, a fast
// move (3 steps) and a slow touchpad-style drag (30 steps).
test.describe("hover return probe", () => {
  test.use({ viewport: { width: 1920, height: 1080 } });
  const leaves = ["space", "neighbour", "seam"] as const;
  const returns = [{ name: "jump", steps: 1 }, { name: "fast", steps: 3 }, { name: "slow", steps: 30 }];
  for (const leave of leaves) for (const ret of returns) for (const gap of [0, 50, 100, 150, 200, 300]) {
    test(`${leave} then ${ret.name} after ${gap} ms`, async ({ page }) => {
      await loadHand(page, 2, "normal");
      const centres = await handCentres(page);
      const idx = 3;
      const me = centres[idx];
      await page.mouse.move(me.x, me.y);
      await expect.poll(() => zoomOpacity(page), { timeout: 5_000 }).toBe(1);

      const away = leave === "space" ? { x: me.x, y: me.y - 400 }
        : leave === "neighbour" ? { x: centres[idx + 1].x, y: centres[idx + 1].y }
        : { x: (me.right + centres[idx + 1].left) / 2 + 2, y: me.y };
      await page.mouse.move(away.x, away.y, { steps: 3 });
      await page.waitForTimeout(gap);
      await page.mouse.move(me.x, me.y, { steps: ret.steps });

      await expect.poll(() => zoomOpacity(page), { timeout: 5_000 }).toBe(1);
    });
  }
});
