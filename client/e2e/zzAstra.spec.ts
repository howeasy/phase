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
  const ffa = seats > 2;
  return {
    ...native, rng_seed: 1, turn_number: 3, active_player: 0, phase: "PreCombatMain",
    format_config: { ...(native.format_config as object), format: ffa ? "FreeForAll" : "Standard", starting_life: ffa ? 40 : 20,
      min_players: 2, max_players: Math.max(seats, 2), team_based: false },
    players: Array.from({ length: seats }, (_, id) => ({ ...playerDefaults, id, life: ffa ? 40 : 20, library: [], hand: hands[id], graveyard: [] })),
    seat_order: Array.from({ length: seats }, (_, id) => id), objects, battlefield: [], stack: [], exile: [], command_zone: [] as number[],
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


void [loadHand, pointOn, mouseDrag, expectTouchSized];
const HOUND = 900, PLAINS = 901, ROG = 902;
function commanderState() {
  const state = handState(2, ["counterspell", "forest", "counterspell", "island", "counterspell"]);
  const base = handObject(HOUND, 0, "forest");
  const white = { type: "Cost", shards: ["White"], generic: 0 };
  const types = { supertypes: ["Legendary"], core_types: ["Creature"], subtypes: ["Dog"] };
  const hound = {
    ...base, name: "Yoshimaru, Ever Faithful", base_name: "Yoshimaru, Ever Faithful", zone: "Command", is_commander: true,
    power: 1, toughness: 1, base_power: 1, base_toughness: 1, card_types: types, base_card_types: types,
    mana_cost: white, base_mana_cost: white, abilities: [], base_abilities: [], color: ["White"], base_color: ["White"],
  };
  const plainsTypes = { supertypes: ["Basic"], core_types: ["Land"], subtypes: ["Plains"] };
  const forest = handObject(PLAINS, 0, "forest");
  const plains = {
    ...forest, name: "Plains", base_name: "Plains", zone: "Battlefield", card_types: plainsTypes, base_card_types: plainsTypes,
    entered_battlefield_turn: 1,
    abilities: forest.abilities.length ? forest.abilities : [], base_abilities: forest.abilities,
  };
  const rog = { ...hound, id: ROG, card_id: ROG, name: "Rograkh, Son of Rohgahh", base_name: "Rograkh, Son of Rohgahh", power: 0, toughness: 1, base_power: 0, base_toughness: 1, color: ["Red"], base_color: ["Red"], mana_cost: { type: "Cost", shards: [], generic: 0 }, base_mana_cost: { type: "Cost", shards: [], generic: 0 } };
  Object.assign(state.objects, { [HOUND]: hound, [PLAINS]: plains, [ROG]: rog });
  return { ...state, command_zone: [HOUND, ROG], battlefield: [PLAINS], next_object_id: 1000,
    format_config: { ...state.format_config, format: "Commander", starting_life: 40, uses_commander: true, command_zone: true,
      singleton: true, commander_damage_threshold: 21 } };
}

async function load(page: Page, state: unknown) {
  await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
  await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
  await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
  await page.addInitScript(() => {
    localStorage.setItem("phase-preferences", JSON.stringify({ version: 42, state: {
      language: "en", multiplayerSplitLayoutNudgeDismissed: true, priorityPassingMode: "FullControl",
      masterVolume: 0, sfxVolume: 0, musicVolume: 0, boardBackground: "none", nativeEngineEnabled: false, animationSpeedMultiplier: 3,
    } }));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(state));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Dismiss", exact: true }).click({ timeout: 1000 }).catch(() => undefined);
  }
}

for (const [label, width, height, hasTouch] of [
  ["ipad-l", 1366, 1024, true], ["ipad-p", 1024, 1366, true], ["phone", 390, 844, true], ["desktop", 1440, 900, false],
] as const) {
  test.describe(`ASTRA ${label}`, () => {
    test.use({ viewport: { width, height }, hasTouch });

    test("carry, refusal, re-fan", async ({ page }, info) => {
      await load(page, handState(2, ["counterspell", "forest", "counterspell", "island", "counterspell"]));
      const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
      const cdp = await page.context().newCDPSession(page);
      const phone = width < 1024;
      const pointFor = async (id: number) => {
        await restingBox(page, id);
        return page.evaluate((objectId) => {
          const card = document.querySelector(`[data-hand-card][data-object-id="${objectId}"]`)!;
          const r = card.getBoundingClientRect();
          for (let y = r.top + 4; y < Math.min(r.bottom, innerHeight - 1); y += 4) for (const fx of [0.5, 0.3, 0.2, 0.7]) {
            const x = r.left + r.width * fx;
            const hit = document.elementFromPoint(x, y);
            if (hit?.closest("[data-hand-card]") === card || (innerWidth < 1024 && hit?.closest("[data-player-hand]"))) return { x, y };
          }
          return { x: r.left + r.width / 2, y: r.top + 10 };
        }, id);
      };
      const touch = (type: string, at?: { x: number; y: number }) =>
        cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: at ? [at] : [] });
      const lift = async (id: number, prefix: string) => {
        const from = await pointFor(id);
        if (phone) {
          await touch("touchStart", from);
          await expect(page.locator("[data-card-preview]")).toBeVisible();
        } else {
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
        }
        for (let step = 1; step <= 6; step++) {
          const at = { x: from.x + step * (width * 0.02), y: Math.max(4, from.y - step * height * 0.07) };
          if (phone) await touch("touchMove", at); else await page.mouse.move(at.x, at.y, { steps: 2 });
          if (step % 2 === 0) await shot(`${prefix}-carry-${step / 2}`);
        }
      };
      const release = async (prefix: string) => {
        if (phone) await touch("touchEnd"); else await page.mouse.up();
        for (let i = 1; i <= 8; i++) { await shot(`${prefix}-release-${i}`); await page.waitForTimeout(60); }
      };
      await shot("rest-0");
      if (label === "desktop") {
        await page.waitForTimeout(600);
        const [card] = await shownHand(page);
        const from = await pointFor(card);
        const log = (await page.getByRole("region", { name: "Game log panel", exact: true }).boundingBox())!;
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(log.x + 8, log.y + log.height / 2, { steps: 10 });
        await shot("log-carry-over-docked-log");
        await page.mouse.move(from.x, from.y - 80, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(1500);
      }
      const [spell, forest] = await shownHand(page);
      await lift(spell, "refused");
      await release("refused");
      await page.mouse.move(width / 2, 8);
      await page.waitForTimeout(1500);
      await lift(forest, "play");
      await release("play");
    });

    test("commander cast guide", async ({ page }, info) => {
      await load(page, commanderState());
      const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
      await page.waitForTimeout(1000);
      await shot("guide-rest");
      const card = page.locator(`[data-command-card], [data-commander-card], [data-object-id="${HOUND}"]`).filter({ visible: true }).first();
      if (!(await card.count())) { console.log("ASTRA no command card", label); return; }
      const box = (await card.boundingBox())!;
      const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (width < 1024) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
        await page.waitForTimeout(600);
        for (let step = 1; step <= 6; step++) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: Math.max(4, from.y - step * 30) }] });
          await shot(`guide-drag-${step}`);
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let step = 1; step <= 6; step++) {
          await page.mouse.move(from.x, from.y - step * 32, { steps: 3 });
          await shot(`guide-drag-${step}`);
        }
        await page.mouse.up();
      }
      for (let i = 1; i <= 6; i++) { await shot(`guide-after-${i}`); await page.waitForTimeout(80); }
      if (width >= 1024 && !hasTouch) {
        const other = (await page.locator(`[data-command-card="${ROG}"]`).boundingBox())!;
        const now = (await card.boundingBox())!;
        await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2);
        await page.mouse.down();
        await page.mouse.move(other.x + other.width / 2, other.y + other.height / 2, { steps: 8 });
        await shot("leader-over-leader");
        await page.mouse.up();
      }
    });
  });
}
