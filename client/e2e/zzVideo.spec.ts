// The page callbacks below run in the browser; the Node project this spec is
// type-checked in has no DOM types of its own.
/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// One release contract for a card dragged from the hand: past the play line it
// is played, inside the fan it is reordered, without an engine offer it is
// refused and comes home, and a double-click does what the flick does.
// Real WASM adapter and the shipped Load Game State UI; printed card text only.

const contract: unknown = JSON.parse(readFileSync(new URL("../../fixtures/adapter-contract/state_update.json", import.meta.url), "utf8"));
const native = (contract as { data: { state: { players: Record<string, unknown>[] } & Record<string, unknown> } }).data.state;
const playerDefaults = native.players[0];

const printed = (name: string, mana_cost: unknown, core_types: string[], subtypes: string[], supertypes: string[], oracle_text: string) => ({
  name, mana_cost, card_type: { supertypes, core_types, subtypes }, power: null, toughness: null,
  loyalty: null, defense: null, oracle_text, abilities: [] as unknown[], triggers: [], static_abilities: [], replacements: [],
  keywords: [] as unknown[],
});
const database: Record<string, ReturnType<typeof printed>> = {
  forest: printed("Forest", { type: "NoCost" }, ["Land"], ["Forest"], ["Basic"], "({T}: Add {G}.)"),
  counterspell: printed("Counterspell", { type: "Cost", generic: 0, shards: ["Blue", "Blue"] }, ["Instant"], [], [], "Counter target spell."),
  isamaru: printed("Isamaru, Hound of Konda", { type: "Cost", generic: 0, shards: ["White"] }, ["Creature"], ["Dog"], ["Legendary"], ""),
  island: printed("Island", { type: "NoCost" }, ["Land"], ["Island"], ["Basic"], "({T}: Add {U}.)"),
  "street wraith": {
    ...printed("Street Wraith", { type: "Cost", generic: 3, shards: ["Black", "Black"] }, ["Creature"], ["Wraith"], [],
      "Swampwalk (This creature can't be blocked as long as defending player controls a Swamp.)\nCycling\u2014Pay 2 life. (Pay 2 life, Discard this card: Draw a card.)"),
    keywords: [{ Landwalk: "Swamp" }, { Cycling: { type: "NonMana", data: { type: "PayLife", amount: { type: "Fixed", value: 2 } } } }],
    abilities: [{
      kind: "Activated", effect: { type: "Draw", count: { type: "Fixed", value: 1 }, target: { type: "Controller" } },
      cost: { type: "Composite", costs: [
        { type: "PayLife", amount: { type: "Fixed", value: 2 } },
        { type: "Discard", count: { type: "Fixed", value: 1 }, filter: null, random: false, self_ref: true },
      ] },
      sub_ability: null, duration: null, description: null, target_prompt: null, activation_zone: "Hand",
      ability_tag: { type: "Cycling" }, condition: null, optional_targeting: false, optional: false,
      forward_result: false, consumes_source: true,
    }],
  },
};
// With no mana and an empty stack the engine offers the lands and not Counterspell.
const HAND = ["counterspell", "forest", "counterspell", "island", "counterspell"];

function handObject(id: number, owner: number, key: string) {
  const c = database[key];
  return {
    id, card_id: id, owner, controller: owner, zone: "Hand", tapped: false, face_down: false, flipped: false, transformed: false,
    damage_marked: 0, dealt_deathtouch_damage: false, attached_to: null, attachments: [], counters: {},
    name: c.name, base_name: c.name, power: null, toughness: null, base_power: null, base_toughness: null, loyalty: null,
    card_types: c.card_type, base_card_types: c.card_type, mana_cost: c.mana_cost, base_mana_cost: c.mana_cost,
    keywords: c.keywords, abilities: c.abilities, trigger_definitions: [], replacement_definitions: [], static_definitions: [], color: [],
    base_keywords: c.keywords, base_color: [], base_abilities: c.abilities, base_trigger_definitions: [], base_replacement_definitions: [],
    base_static_definitions: [], timestamp: id, entered_battlefield_turn: null,
  };
}

function handState(seats: number, localHand: readonly string[]) {
  const objects: Record<number, ReturnType<typeof handObject>> = {};
  const hands: number[][] = [];
  let next = 1;
  for (let seat = 0; seat < seats; seat++) {
    hands[seat] = [];
    for (const key of seat === 0 ? localHand : ["island", "forest", "island"]) {
      objects[next] = handObject(next, seat, key);
      hands[seat].push(next++);
    }
  }
  const commander = { ...handObject(next, 0, "isamaru"), zone: "Command", is_commander: true,
    power: 2, toughness: 2, base_power: 2, base_toughness: 2, color: ["White"], base_color: ["White"] };
  objects[next] = commander as never;
  const commanderId = next++;
  const ffa = seats > 2;
  return {
    ...native, rng_seed: 1, turn_number: 3, active_player: 0, phase: "PreCombatMain",
    format_config: { ...(native.format_config as object), format: ffa ? "FreeForAll" : "Standard", starting_life: ffa ? 40 : 20,
      min_players: 2, max_players: Math.max(seats, 2), team_based: false },
    players: Array.from({ length: seats }, (_, id) => ({ ...playerDefaults, id, life: ffa ? 40 : 20, library: [], hand: hands[id], graveyard: [] })),
    seat_order: Array.from({ length: seats }, (_, id) => id), objects, battlefield: [], stack: [], exile: [], command_zone: [commanderId],
    next_object_id: next, priority_player: 0, waiting_for: { type: "Priority", data: { player: 0 } },
  };
}

async function loadHand(page: Page, seats: number, localHand = HAND) {
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(() => {
    if (localStorage.getItem("phase-preferences") !== null) return;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", multiplayerSplitLayoutNudgeDismissed: true, priorityPassingMode: "FullControl",
        masterVolume: 0, sfxVolume: 0, musicVolume: 0, boardBackground: "none", nativeEngineEnabled: false,
        animationSpeedMultiplier: 1,
      },
    }));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(handState(seats, localHand)));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
  // Sandbox tooltips can sit over the hand; they appear one after another.
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Dismiss", exact: true }).click({ timeout: 1000 }).catch(() => undefined);
  }
  await expect(page.locator("[data-hand-card]")).toHaveCount(localHand.length);
}

/** Hand object ids, left to right, as shown. */
const shownHand = (page: Page) =>
  page.locator("[data-hand-card]").evaluateAll((cards) => cards.map((c) => Number(c.getAttribute("data-object-id"))));

/** A point that really lands on the given card (the fan overlaps and bars cover its lower edge). */
async function pointOn(page: Page, id: number, from = 0.15) {
  const at = () => page.evaluate(({ objectId, from }) => {
    const card = document.querySelector(`[data-hand-card][data-object-id="${objectId}"]`);
    if (!card) return null;
    const r = card.getBoundingClientRect();
    for (let fy = from; fy <= 0.9; fy += 0.05) for (let fx = 0.1; fx <= 0.9; fx += 0.05) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      if (x < 0 || y < 0 || x > innerWidth - 1 || y > innerHeight - 1) continue;
      if (document.elementFromPoint(x, y)?.closest("[data-hand-card]") === card) return { x, y };
    }
    return null;
  }, { objectId: id, from });
  await expect.poll(at).not.toBeNull();
  return (await at())!;
}

async function mouseDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 16 });
  await page.mouse.up();
}

/** The card's box once its return has stopped moving. */
async function restingBox(page: Page, id: number) {
  const card = page.locator(`[data-hand-card][data-object-id="${id}"]`);
  let last = "";
  await expect.poll(async () => {
    const box = JSON.stringify(await card.boundingBox());
    const still = box === last;
    last = box;
    return still;
  }, { intervals: [250] }).toBe(true);
  return (await card.boundingBox())!;
}

/** The size of the square, centred on the control, in which every probed point
 *  still hits it: what a finger can actually press, pseudo-elements included. */
const pressable = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const hits = (x: number, y: number) => {
      const at = document.elementFromPoint(x, y);
      return at !== null && el.contains(at);
    };
    const span = (dx: number, dy: number) => {
      let n = 0;
      while (n < 60 && hits(cx + dx * (n + 0.5), cy + dy * (n + 0.5))) n++;
      return n;
    };
    return { width: span(-1, 0) + span(1, 0), height: span(0, -1) + span(0, 1) };
  });

async function expectTouchSized(page: Page, selector: string) {
  const size = await pressable(page, selector);
  expect(size.width).toBeGreaterThanOrEqual(44);
  expect(size.height).toBeGreaterThanOrEqual(44);
}

void expectTouchSized;

const SIZES = [
  ["phone-390x844", 390, 844, true, "touch"],
  ["ipadpro-1366x1024", 1366, 1024, true, "mouse"],
  ["ipadpro-portrait-1024x1366", 1024, 1366, true, "touch"],
  ["desktop-1440x900", 1440, 900, false, "mouse"],
  ["desktop-1920x1080", 1920, 1080, false, "mouse"],
  ["desktop-3840x2160", 3840, 2160, false, "mouse"],
] as const;

// One recording size for every viewport: smaller ones are padded, larger ones scaled to fit.
test.use({ video: { mode: "on", size: { width: 1920, height: 1440 } } });

for (const [name, width, height, hasTouch, input] of SIZES) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, hasTouch });

    test(`video ${name}`, async ({ page }, info) => {
      test.setTimeout(180000);
      const born = Date.now();
      const marks: [string, number][] = [];
      const mark = (tag: string) => marks.push([tag, Date.now() - born]);
      await loadHand(page, 4);
      const [spell, forest] = await shownHand(page);
      await restingBox(page, spell);
      const commander = page.locator("[data-command-card]").first();
      const hasCommander = await commander.isVisible().catch(() => false);
      const cdp = await page.context().newCDPSession(page);
      const centre = async (locator: ReturnType<Page["locator"]>) => {
        const box = (await locator.boundingBox())!;
        return { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, height - box.y - 4) };
      };
      const gesture = async (tag: string, from: { x: number; y: number }) => {
        const dy = height * 0.45;
        const at = (i: number) => ({ x: from.x + (width * 0.04 * i) / 24, y: from.y - (dy * i) / 24 });
        mark(`${tag}-press`);
        if (input === "touch") {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
          await page.waitForTimeout(600);
          for (let i = 1; i <= 24; i += 1) {
            await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [at(i)] });
            await page.waitForTimeout(20);
          }
        } else {
          await page.mouse.move(from.x, from.y);
          await page.waitForTimeout(700);
          await page.mouse.down();
          for (let i = 1; i <= 24; i += 1) {
            await page.mouse.move(at(i).x, at(i).y);
            await page.waitForTimeout(20);
          }
        }
        await page.waitForTimeout(600);
        mark(`${tag}-release`);
        if (input === "touch") await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        else {
          await page.mouse.up();
          await page.mouse.move(width / 2, 8);
        }
        await page.waitForTimeout(1600);
        mark(`${tag}-done`);
      };
      const handPoint = async (id: number) => input === "touch"
        ? centre(page.locator(`[data-hand-card][data-object-id="${id}"]`))
        : pointOn(page, id);

      await gesture("refusal", await handPoint(spell));
      await restingBox(page, forest);
      await gesture("play", await handPoint(forest));
      if (hasCommander) await gesture("commander", await centre(commander));
      const fs = await import("node:fs");
      fs.writeFileSync(info.outputPath("marks.json"), JSON.stringify({ marks, hasCommander }));
    });
  });
}

void mouseDrag;
void HAND;
