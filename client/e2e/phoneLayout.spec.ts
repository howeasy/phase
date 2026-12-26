/// <reference lib="dom" />
import { readFileSync } from "node:fs";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { expectReach44 } from "./hitTargetReach";
import { BOLT_SAVE, courtState, openSave, openScene, PLANAR_SAVE, savedGame, sceneState, withBadges, withCopyEnchantmentChoice, withCurseOn, withLifeTotal, withPlatinumAngel, withPlayableBolt } from "./phoneLayoutState";

// Phone layout at the four phone gate sizes, touch, real WASM engine and real layout. Two things are checked:
// - what a phone player must reach is on screen and is at least 44x44 to a finger (a control's hit area may reach past
//   its drawn box, so the drawn size is asserted unchanged where only the hit area grows);
// - tablets and desktops are untouched: none of the phone-only rules applies to them.

const PHONES = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 812, height: 375 },
  { width: 568, height: 320 },
];
const SEATS = [2, 4];

// Momir supplies both decks, so the match only needs the five snow basics.
const MOMIR_BASICS = Object.fromEntries(["Plains", "Island", "Swamp", "Mountain", "Forest"].map((subtype) => {
  const name = `Snow-Covered ${subtype}`;
  return [name.toLowerCase(), {
    name,
    mana_cost: { type: "NoCost" },
    card_type: { supertypes: ["Basic", "Snow"], core_types: ["Land"], subtypes: [subtype] },
    keywords: [], abilities: [], triggers: [], static_abilities: [], replacements: [],
  }];
}));

/** The opening-hand card's size beside a clone of itself without the phone rule's classes, in the same panel and zoom. */
async function mulliganCardAgainstMain(page: Page): Promise<{ same: boolean; card: string[]; main: string[] }> {
  return page.locator(".mulligan-card").first().evaluate((card) => {
    const probe = card.cloneNode(false) as HTMLElement;
    probe.classList.remove("mulligan-card", "mulligan-card-bottom");
    card.parentElement!.append(probe);
    const own = getComputedStyle(card), main = getComputedStyle(probe);
    const result = { card: [own.width, own.height], main: [main.width, main.height] };
    probe.remove();
    return { same: result.card.join() === result.main.join(), ...result };
  });
}

const committedCard = (name: string): object => {
  const key = name.toLowerCase();
  const line = readFileSync(new URL(`../../crates/engine/tests/fixtures/integration_cards/${key[0]}.jsonl`, import.meta.url), "utf8")
    .split("\n").find((entry) => entry.startsWith(`{"key":"${key}",`))!;
  return (JSON.parse(line) as { card: object }).card;
};
/** A commander whose one-word name is the seat's name, and a legal deck for it. */
const LONG_COMMANDER = "Asmoranomardicadaistinaculdacar";
const COMMANDER_CARDS = Object.fromEntries([LONG_COMMANDER, "Snow-Covered Swamp", "Snow-Covered Mountain"]
  .map((name) => [name.toLowerCase(), committedCard(name)]));

/** Start a Commander match in which every opponent is named after LONG_COMMANDER. */
async function startCommanderRoll(page: Page, seats: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: COMMANDER_CARDS }));
  await page.addInitScript(({ playerCount, commander }) => {
    Math.random = () => 0.5;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", nativeEngineEnabled: false, boardBackground: "none", logPanelLastChoice: "closed",
        lastFormat: "Commander", lastPlayerCount: playerCount, lastMatchType: "Bo1",
        aiSeats: Array.from({ length: playerCount - 1 }, () => ({ difficulty: "VeryEasy", deckId: "saved:Asmor" })),
      },
    }));
    localStorage.setItem("phase-deck:Asmor", JSON.stringify({
      main: [{ count: 50, name: "Snow-Covered Swamp" }, { count: 49, name: "Snow-Covered Mountain" }], sideboard: [], commander: [commander],
    }));
    localStorage.setItem("phase-active-deck", "Asmor");
  }, { playerCount: seats, commander: LONG_COMMANDER });
  await page.goto("/setup");
  await page.getByRole("main").getByRole("button", { name: /^Start Match/ }).click();
}

/** Start a real match and leave the starting-player roll on screen. Momir is a two-seat format; more seats roll in a
 *  free-for-all, where every seat plays sixty basic lands. */
async function startRoll(page: Page, seats: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/card-data.json", (route) => route.fulfill({ json: MOMIR_BASICS }));
  await page.addInitScript((playerCount) => {
    // The match seed is drawn from Math.random, as are the menu's particles: one constant pins the seed however many
    // draws come before it, and this one rolls no tie at these seat counts, so every seat's die is shown.
    Math.random = () => 0.5;
    localStorage.setItem("phase-preferences", JSON.stringify({
      version: 42,
      state: {
        language: "en", nativeEngineEnabled: false, boardBackground: "none", logPanelLastChoice: "closed",
        lastFormat: "FreeForAll", lastPlayerCount: playerCount, lastMatchType: "Bo1",
        aiSeats: Array.from({ length: playerCount - 1 }, () => ({ difficulty: "VeryEasy", deckId: "saved:Basics" })),
      },
    }));
    localStorage.setItem("phase-deck:Basics", JSON.stringify({ main: [{ count: 60, name: "Snow-Covered Mountain" }], sideboard: [] }));
    localStorage.setItem("phase-active-deck", "Basics");
  }, seats);
  await page.goto(seats === 2 ? "/setup?format=Momir" : "/setup");
  await page.getByRole("main").getByRole("button", { name: /^Start Match/ }).click();
}

type Box = { x: number; y: number; width: number; height: number };

/** Waits until no control or card has moved for half a second. The neighbour checks accept the first empty answer, so
 *  they must not read the screen while a prompt is still animating in. */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const now = JSON.stringify(Array.from(document.querySelectorAll("button, [data-object-id]"), (element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }));
    const state = window as unknown as { still?: { boxes: string; since: number } };
    if (state.still?.boxes !== now) state.still = { boxes: now, since: performance.now() };
    return performance.now() - state.still.since >= 500;
  }, undefined, { polling: 100, timeout: 20_000 });
}

/** The controls whose drawn face loses taps to another control's added tap area: a point of the face that lands on the
 *  other control, outside that control's own box, and would land on this one without it. A battlefield or hand card
 *  may lose a strip to one: a card that loses more than a fifth of its bounding box, or more than a third of what a
 *  finger could otherwise reach (chips already lie over some cards), is listed too. */
async function stolenTaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const controls = 'button, a[href], [role="button"], [role="tab"], [role="switch"], [data-player-hud]';
    const name = (el: Element) => (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40);
    const stolen = new Set<string>();
    for (const control of Array.from(document.querySelectorAll(`${controls}, [data-object-id]`))) {
      const face = control.getBoundingClientRect();
      const card = !control.matches(controls);
      let points = 0, taken = 0, all = 0;
      for (let y = face.top + 1; y <= face.bottom - 1; y += 2) {
        for (let x = face.left + 1; x <= face.right - 1; x += 2) {
          const landing = document.elementFromPoint(x, y);
          all += 1;
          if (card && landing && control.contains(landing)) points += 1;
          // Lift every added area lying over this point, topmost first: one can hide another.
          let under = landing, thief: HTMLElement | undefined;
          const lifted: Array<[HTMLElement, string]> = [];
          for (;;) {
            const other = under?.closest<HTMLElement>(controls);
            if (!other || other === control || other.contains(control) || control.contains(other)) break;
            const own = other.getBoundingClientRect();
            if (x >= own.left - 1 && x <= own.right + 1 && y >= own.top - 1 && y <= own.bottom + 1) break;
            thief ??= other;
            lifted.push([other, other.style.pointerEvents]);
            other.style.pointerEvents = "none";
            const next = document.elementFromPoint(x, y);
            if (next === under) break;
            under = next;
          }
          for (const [element, before] of lifted) element.style.pointerEvents = before;
          if (!thief || !under || !control.contains(under)) continue;
          // Of a card only what a finger could otherwise reach counts: what is on it now, and what an added area took.
          if (card) { points += 1; taken += 1; }
          else stolen.add(`${name(thief)} takes taps from ${name(control)}`);
        }
      }
      if (taken > all / 5 || taken > points / 3) stolen.add(`added tap areas take too much of ${name(control)}`);
    }
    return [...stolen];
  });
}

/** The locator's box, which must exist and lie wholly inside the viewport. */
async function expectOnScreen(page: Page, target: Locator, what: string): Promise<Box> {
  await expect(target, `${what} is shown`).toBeVisible();
  const box = await target.boundingBox();
  const view = page.viewportSize()!;
  expect(box, `${what} has a box`).not.toBeNull();
  const { x, y, width, height } = box!;
  expect({ what, left: x >= 0, top: y >= 0, right: x + width <= view.width, bottom: y + height <= view.height })
    .toEqual({ what, left: true, top: true, right: true, bottom: true });
  return box!;
}

/** What is wrong with the badges a seat draws, and which ones they are. A badge must lie inside every box that clips it and
 *  on the screen, with nothing over its middle; where `withLife` says so, the life total must be whole and clear of them. */
async function seatBadges(page: Page, seat: number, withLife = true) {
  return page.locator(`[data-player-hud="${seat}"]`).filter({ visible: true }).first().evaluate((hud, withLife) => {
    const wrong: string[] = [];
    const view = new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const within = (inner: DOMRect, outer: DOMRect) =>
      inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
    const check = (name: string, element: Element) => {
      const box = element.getBoundingClientRect();
      if (!within(box, view)) wrong.push(`${name} is off the screen`);
      for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
        if (getComputedStyle(node).overflowX !== "visible" && !within(box, node.getBoundingClientRect())) wrong.push(`${name} is cut`);
      }
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      // An inert "+N" lets a tap through to the tab or seat under it, so the point lands on one of its own parents.
      const through = getComputedStyle(element).pointerEvents === "none" && !!hit && hud.contains(hit) && hit.contains(element);
      if (!hit || (!element.contains(hit) && !through)) wrong.push(`${name} is covered`);
      return box;
    };
    const label = (element: Element) => (element.getAttribute("aria-label") ?? "").split(/[,.]/)[0];
    const drawn = Array.from(hud.querySelectorAll('[role="img"], [role="button"][aria-label^="More badges"]'))
      .filter((element) => element.getBoundingClientRect().width > 0);
    const boxes = drawn.map((element) => check(label(element), element));
    boxes.forEach((box, index) => boxes.slice(index + 1).forEach((next, offset) => {
      if (box.left < next.right - 0.5 && box.right > next.left + 0.5) wrong.push(`${label(drawn[index])} overlaps ${label(drawn[index + 1 + offset])}`);
    }));
    // The digits fill the middle of the life total's line box; above and below them is leading.
    const life = withLife ? check("life", hud.querySelector("[data-life-total]")!) : null;
    if (life) for (const box of boxes) {
      const digits = { top: life.top + life.height * 0.3, bottom: life.bottom - life.height * 0.3 };
      if (box.left < life.right - 0.5 && box.right > life.left + 0.5 && box.top < digits.bottom && box.bottom > digits.top) wrong.push("a badge lies over the life total");
    }
    return { wrong: [...new Set(wrong)], badges: drawn.map(label), height: hud.getBoundingClientRect().height };
  }, withLife);
}

/** The badges of an opponent tab that lie over its portrait tile. */
async function badgesOverTile(page: Page, seat: number) {
  const tab = page.locator(`[data-player-hud="${seat}"]`).filter({ has: page.locator("[data-opponent-tab-tile]") });
  await expect(tab).toBeVisible();
  await expect(tab.getByRole("img", { name: /^3 poison counters/ })).toBeVisible();
  return tab.evaluate((tab) => {
    const tile = tab.querySelector("[data-opponent-tab-tile]")!.getBoundingClientRect();
    return Array.from(tab.querySelectorAll('[role="img"], [role="button"][aria-label^="More badges"]')).filter((badge) => {
      const box = badge.getBoundingClientRect();
      return box.width > 0 && box.left < tile.right - 0.5 && box.right > tile.left + 0.5 && box.top < tile.bottom - 0.5 && box.bottom > tile.top + 0.5;
    }).map((badge) => badge.getAttribute("aria-label"));
  });
}

/** How far a split header's badges reach below it, where the seat's hand is drawn over them. */
function badgesBelowHeader(page: Page, seat: number) {
  return page.getByTestId(`opponent-seat-header-${seat}`).evaluate((header) => {
    const bottom = header.getBoundingClientRect().bottom;
    const boxes = Array.from(header.querySelectorAll('[role="img"], [role="button"][aria-label^="More badges"]'), (badge) => badge.getBoundingClientRect());
    return Math.max(0, ...boxes.filter((box) => box.width > 0).map((box) => box.bottom - bottom));
  });
}

/** Whether the "Next up" pill lies over a split header's name. */
async function nameUnderNextUp(page: Page, seat: number) {
  const header = page.getByTestId(`opponent-seat-header-${seat}`);
  await expect(header.locator("[data-next-up]")).toBeVisible();
  return header.evaluate((header) => {
    const pill = header.querySelector("[data-next-up]")!.getBoundingClientRect();
    const name = header.querySelector("[data-seat-name]")!;
    const box = name.getBoundingClientRect();
    if (box.top >= name.parentElement!.getBoundingClientRect().bottom - 1) return false;
    // The capitals fill the middle of the line box; the rest is leading.
    const top = box.top + box.height * 0.2;
    return pill.left < box.right - 0.5 && pill.right > box.left + 0.5 && pill.bottom > top + 0.5;
  });
}

/** The settled roll with commander names: how the long names end, whether every part is on screen, and its rows. */
async function longNameRoll(page: Page) {
  const snapshot = await (await page.waitForFunction((commander) => {
    const row = document.querySelector("[data-testid=dice-row]");
    const leaf = (pattern: RegExp) =>
      Array.from(document.querySelectorAll("body *")).find((element) => element.children.length === 0 && pattern.test(element.textContent ?? ""));
    const [heading, caption, hint] = [/^(Rolling for first player|Tie — reroll!)$/i, /won the roll/i, /^Tap to continue$/i].map(leaf);
    if (!row || !heading || !caption || !hint) return null;
    // Whole pixels, so a part that sits on the screen's edge counts as inside it.
    const inside = (element: Element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return Math.round(left) >= 0 && Math.round(right) <= window.innerWidth && Math.round(top) >= 0 && Math.round(bottom) <= window.innerHeight;
    };
    const dice = Array.from(row.children);
    // The dice and the caption are still moving for a moment: take the reading once two polls agree.
    const placed = [heading, caption, ...dice].map((element) => Object.values(element.getBoundingClientRect().toJSON() as Record<string, number>).map(Math.round)).join();
    const seen = window as Window & { rollPlaced?: string };
    if (seen.rollPlaced !== placed) {
      seen.rollPlaced = placed;
      return null;
    }
    const names = dice.map((die) => die.querySelector("span")!);
    return {
      long: names.filter((name) => name.textContent === commander).map((name) => getComputedStyle(name).textOverflow),
      inside: [heading, hint, caption, ...dice, ...names].map(inside),
      // Dice of one row share their middle to within the winner's scale-up.
      rows: new Set(dice.map((die) => {
        const { top, bottom } = die.getBoundingClientRect();
        return Math.round((top + bottom) / 2 / 40);
      })).size,
      caption: caption.textContent ?? "",
    };
  }, LONG_COMMANDER, { timeout: 60_000, polling: 250 })).jsonValue();
  if (!snapshot) throw new Error("the roll never showed its parts at once");
  return snapshot;
}

for (const { width, height } of PHONES) {
  test.describe(`phone ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    for (const seats of SEATS) {
      test(`${seats} seats: board controls are 44px to a finger`, async ({ page }) => {
        await openScene(page, "board", seats);
        const menu = page.getByRole("button", { name: "Game menu", exact: true });
        const phase = page.getByRole("button", { name: /^Current phase:/ });
        const hand = page.getByRole("button", { name: /^View full hand/ });
        // The drawn menu button stays 28px: only the area around it is added.
        const drawn = (await menu.boundingBox())!;
        expect({ width: drawn.width, height: drawn.height }).toEqual({ width: 28, height: 28 });
        await expectReach44(menu);
        // A tap in the screen's corner dismisses things: the added area leaves it alone. A real tap, because
        // the browser snaps one to a control nearby. The area has to reach up, so only the nearest points hold.
        for (const [x, y] of [[0, 0], [1, 1], [3, 3]]) {
          await page.touchscreen.tap(x, y);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          await expect(page.locator(".game-menu-scroll"), `a tap at ${x},${y} leaves the menu closed`).toHaveCount(0);
        }
        // The phase chip keeps main's size: an added area would cover more of the card it lies over.
        expect(await phase.evaluate((chip) => getComputedStyle(chip, "::before").content)).toBe("none");
        await expectReach44(hand);
        if (seats > 2) {
          await expectReach44(page.getByRole("button", { name: /active opponent/ }));
          await expectReach44(page.locator("button:has([data-opponent-tab-name])"));
        }
        // The pass controls grow to 44px high on a phone (36px in portrait and 28px in landscape before).
        for (const name of [/^Go to Combat/, /^End turn/]) {
          const button = page.getByRole("button", { name }).first();
          await expect(button).toBeVisible();
          expect((await button.boundingBox())!.height, `${name} is 44px high`).toBeGreaterThanOrEqual(44);
        }
        // A badge inside an opponent's tab keeps its own taps: the tab's added area lies under it.
        const monarch = page.getByRole("img", { name: "Monarch" }).first();
        await expect(monarch).toBeVisible();
        const centre = await monarch.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        });
        expect(await page.evaluate(({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return !!hit && hit.closest("[role=img]")?.getAttribute("aria-label") === "Monarch";
        }, centre)).toBe(true);
      });
    }

    test("becoming the monarch shows a label that covers no life total and no button, then only the badge", async ({ page }) => {
      // The slowest animation speed leaves the most time to look at the label.
      const state = courtState(4);
      expect(state.objects).toMatchObject({ 960: { color: ["Blue"], base_color: ["Blue"] } });
      await openSave(page, JSON.stringify(state), "auto", { animationSpeedMultiplier: 2 });
      // It was night when the game was loaded: the board is dark, and nothing announces it.
      await expect(page.getByTestId("night-tint")).toHaveCSS("opacity", "0.5");
      await expect(page.locator("[data-moment-cue]")).toHaveCount(0);

      await page.getByRole("button", { name: /^View full hand/ }).filter({ visible: true }).first().tap();
      await page.locator('[data-drawer-card="960"]').tap();
      await page.getByRole("button", { name: /^(?:Auto|Pay)$/ }).first().tap({ timeout: 1500 }).catch(() => undefined);
      const label = page.locator('[data-moment-cue="monarch"][data-form]');
      const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
      // A flight element mounts hidden until its path is measured, so record a drawn crown, not just the node.
      await page.evaluate(() => {
        const seen = { existed: false, shown: false };
        const state = window as unknown as { monarchFlight?: typeof seen };
        state.monarchFlight = seen;
        const record = () => {
          const node = document.querySelector<HTMLElement>('[data-moment-flight="monarch"]');
          if (!node) return;
          seen.existed = true;
          if (getComputedStyle(node).visibility !== "hidden") seen.shown = true;
        };
        new MutationObserver(record).observe(document.body, {
          childList: true, subtree: true, attributes: true, attributeFilter: ["style"],
        });
        record();
      });
      // Court of Cunning resolves, then its trigger.
      await expect(async () => {
        if (await label.count() === 0) await resolve.tap({ timeout: 500 });
        await expect(label).toBeVisible({ timeout: 1000 });
      }).toPass({ timeout: 30_000 });
      expect(await page.evaluate(() => (window as unknown as { monarchFlight?: { shown: boolean } }).monarchFlight?.shown)).toBe(true);

      const seen = await label.evaluate((node) => {
        const box = node.firstElementChild!.getBoundingClientRect();
        const covered = Array.from(document.querySelectorAll("[data-life-total], [data-testid=action-column] button"))
          .filter((other) => {
            const { left, right, top, bottom, width } = other.getBoundingClientRect();
            return width > 0 && left < box.right - 1 && right > box.left + 1 && top < box.bottom - 1 && bottom > box.top + 1;
          }).map((other) => other.outerHTML.slice(0, 120));
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return {
          covered, text: node.textContent, takesTaps: node.contains(hit),
          onScreen: box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
        };
      });
      expect(seen).toEqual({ covered: [], text: expect.stringContaining("Monarch"), takesTaps: false, onScreen: true });
      await expect(label).toHaveCount(0);
      await expect(page.locator('[data-player-hud="0"]').getByRole("img", { name: "Monarch" }).filter({ visible: true })).toHaveCount(1);
      await expect(page.locator('[data-player-hud="1"]').getByRole("img", { name: "Monarch" })).toHaveCount(0);
    });

    // The four places that show a player on a phone: the own plate, one opponent's plate, the tabs, the split headers.
    for (const { place, seats, layout, seen } of [
      { place: "both two-player plates", seats: 2, layout: "auto", seen: [0, 1] },
      { place: "the opponent tabs", seats: 4, layout: "auto", seen: [1, 2] },
      { place: "the split headers", seats: 4, layout: "split", seen: [1, 2] },
      // The menu button lies over the first header, so its badge row starts beside the button.
      { place: "the first of four split headers", seats: 5, layout: "split", seen: [1] },
      // Not seat 1: with seven headers the first is hardly wider than the menu button, which lies over most of it.
      { place: "eight seats' split headers", seats: 8, layout: "split", seen: [2, 7] },
    ] as const) for (const load of ["one", "many"] as const) {
      test(`${place} draw every badge whole with ${load}`, async ({ page }) => {
        // One monarch at a time, so a single badge is checked on the last seat listed.
        const badged = load === "one" ? [seen[seen.length - 1]] : [...seen];
        await openSave(page, JSON.stringify(withBadges(sceneState("board", seats), badged, load)), layout);
        await settled(page);
        // Seven headers on an upright phone are narrower than a portrait and a life total, badges or not.
        for (const seat of badged) {
          const { wrong, badges, height } = await seatBadges(page, seat, seats < 8);
          expect(wrong, `seat ${seat}`).toEqual([]);
          // A split header's name is either wide enough to read or not there at all, never a sliver.
          if (layout === "split") {
            const sliver = await page.getByTestId(`opponent-seat-header-${seat}`).locator("[data-seat-name]").evaluate((name) => {
              const box = name.getBoundingClientRect();
              return box.top < name.parentElement!.getBoundingClientRect().bottom - 1 && box.width < 2 * parseFloat(getComputedStyle(name).fontSize);
            });
            expect(sliver, `seat ${seat}'s name`).toBe(false);
          }
          if (layout === "split") {
            if (seat === 1) expect(await nameUnderNextUp(page, seat), `seat ${seat}'s name`).toBe(false);
            expect(await badgesBelowHeader(page, seat), `seat ${seat}'s badges`).toBeLessThanOrEqual(0.5);
          }
          if (place === "the opponent tabs" && load === "many") {
            expect(await badgesOverTile(page, seat), `seat ${seat}'s portrait`).toEqual([]);
          }
          if (load === "one") {
            expect(badges).toEqual(["Monarch"]);
            continue;
          }
          expect(badges).toContain("3 poison counters");
          const total = seat === badged[0] ? 9 : 7;
          const more = badges.find((name) => name.startsWith("More badges"));
          // Every badge is in the row or counted on the chip.
          const shown = badges.length - (more ? 1 : 0);
          expect(shown + Number(more?.match(/\d+/)?.[0] ?? 0)).toBe(total);
          // The badges add no height: seat 3 has none.
          if (seats === 4) expect(height).toBeCloseTo((await seatBadges(page, 3)).height, 0);
        }
      });
    }

    test("a cursed opponent's tab keeps its badges off the portrait, and an out player's tab draws none", async ({ page }) => {
      const state = withCurseOn(withBadges(sceneState("board", 8), [1, 2, 3], "many"), 2);
      const out = (state.players as Array<{ id: number; is_eliminated?: boolean }>).find((player) => player.id === 3)!;
      out.is_eliminated = true;
      // A player who has left the game takes their permanents with them.
      const objects = state.objects as Record<string, { owner: number }>;
      const battlefield = (state.battlefield as number[]).filter((id) => objects[id].owner !== 3);
      const remaining = Object.fromEntries(Object.entries(objects).filter(([, object]) => object.owner !== 3));
      await openSave(page, JSON.stringify({ ...state, objects: remaining, battlefield, eliminated_players: [3] }), "auto");
      await settled(page);
      await expect(page.getByTestId("opponent-aura-badge-2")).toBeVisible();
      for (const seat of [1, 2]) expect(await badgesOverTile(page, seat), `seat ${seat}'s portrait`).toEqual([]);
      const outTab = page.locator('button[data-player-hud="3"]').filter({ has: page.locator("[data-opponent-tab-tile]") });
      await expect(outTab).toBeVisible();
      await expect(outTab).toBeDisabled();
      await expect(outTab.getByRole("img", { name: /^3 poison counters/ })).toHaveCount(0);
    });

    if (width === 375) for (const { seats, count } of [{ seats: 4, count: 2 }, { seats: 8, count: 1 }]) test(`${seats}-player tabs leave room for ${count} Aura and two-digit poison`, async ({ page }) => {
      const badged = withBadges(withBadges(sceneState("board", seats), [1], "many"), [2], "many", 10);
      const state = withPlatinumAngel(withCurseOn(withCurseOn(badged, 1, count), 2, count), 2);
      await openSave(page, JSON.stringify(state));
      await settled(page);
      const tabs = page.locator("[data-opponent-strip] > button[data-player-hud]");
      await expect(tabs).toHaveCount(seats - 1);
      if (seats === 4) {
        for (const opponent of await tabs.all()) await expectOnScreen(page, opponent, "opponent tab");
        await expectOnScreen(page, page.locator("[data-opponent-strip] > button").last(), "last strip control");
      }
      const tab = page.locator('[data-player-hud="2"]').filter({ has: page.getByTestId("opponent-aura-badge-2") });
      const aura = tab.getByTestId("opponent-aura-badge-2");
      await expect(aura).toBeVisible();
      await expect(aura).toHaveAccessibleName(`${count} enchantment${count === 1 ? "" : "s"} on this player`);
      await expect(tab.getByRole("img", { name: /^10 poison counters/ })).toBeVisible();
      await expect(tab.locator("[data-hud-more] [role='button']")).toBeVisible();
      expect(await aura.evaluate((control) => {
        const face = control.getBoundingClientRect();
        return Array.from(control.closest("[data-player-hud]")!.querySelectorAll('[data-hud-badges] [role="img"], [data-hud-more] [role="button"]'))
          .filter((badge) => {
            const box = badge.getBoundingClientRect();
            return box.width > 0 && box.height > 0 && box.left < face.right && box.right > face.left
              && box.top < face.bottom && box.bottom > face.top;
          }).map((badge) => badge.getAttribute("aria-label"));
      })).toEqual([]);
    });

    test("+N on a split header opens the badges behind it, each with its explanation", async ({ page }) => {
      await openSave(page, JSON.stringify(withBadges(sceneState("board", 8), [2], "many")), "split");
      const header = page.getByTestId("opponent-seat-header-2");
      const more = header.getByRole("button", { name: /^More badges/ });
      await more.tap();
      const list = page.getByRole("dialog", { name: /^More badges/ });
      await expectOnScreen(page, list, "the list");
      await expect(list.getByRole("img")).toHaveCount(Number((await more.textContent())!.replace("+", "")));
      await list.getByRole("img").first().tap();
      await expect(page.getByRole("tooltip").filter({ visible: true })).toHaveCount(1);
    });

    // At 568x320 the prompt can cover this header. Exercise the header hit at the other gate sizes.
    if (height > 320) test("a tap on +N picks the seat while the seat is a target", async ({ page }) => {
      await openSave(page, JSON.stringify(withPlayableBolt(withBadges(sceneState("target", 8), [2], "many"))), "split");
      await settled(page);
      const header = page.getByTestId("opponent-seat-header-2");
      const more = header.locator("[aria-label^='More badges']");
      await expect(more).toBeVisible();
      const { x, y, landsOnSeat } = await more.evaluate((chip) => {
        const { left, top, width, height } = chip.getBoundingClientRect();
        const x = left + width / 2, y = top + height / 2;
        const hit = document.elementFromPoint(x, y)?.closest("button");
        return {
          x, y,
          landsOnSeat: !!hit && hit === chip.closest("[data-player-hud]")?.querySelector("[data-hud-target]"),
        };
      });
      expect(landsOnSeat).toBe(true);
      await page.touchscreen.tap(x, y);
      // Lightning Bolt leaves the target prompt and goes on the stack naming this seat.
      await expect(header.locator("button[data-hud-target]")).toHaveCount(0);
      await expect.poll(async () => (await savedGame(page)).stack.map((entry) =>
        entry.kind.type === "Spell" ? entry.kind.data.ability?.targets : undefined))
        .toEqual([[{ Player: 2 }]]);
    });

    test("a revealed library is 44px to a finger, and a tap beside its face opens the viewer", async ({ page }) => {
      await openScene(page, "library", 2);
      const library = page.locator("button[data-library-top-cast]");
      await expect(library).toHaveCount(1);
      // The engine shows the revealed top card, so the pile is enabled.
      await expect(library).toBeEnabled();
      await expectReach44(library);
      // A finger 2px past the drawn face lands in the area only the phone rule adds.
      const face = (await library.boundingBox())!;
      expect(face.width).toBeLessThan(44);
      await page.touchscreen.tap(face.x + face.width + 2, face.y + face.height / 2);
      await expect(page.getByRole("dialog", { name: /^Library/ })).toBeVisible();
    });

    for (const seats of SEATS) test(`the ${seats}-seat starting-player roll fits the screen, with its heading, dice, winner and hint`, async ({ page }) => {
      await startRoll(page, seats);
      // One snapshot of every part of the roll, taken together: the overlay goes away on its own after a while.
      const snapshot = await (await page.waitForFunction(() => {
        const leaf = (pattern: RegExp) => Array.from(document.querySelectorAll("body *"))
          .find((element) => element.children.length === 0 && pattern.test(element.textContent ?? ""));
        const box = (element: Element) => {
          const { left, top, right, bottom } = element.getBoundingClientRect();
          return { left, top, right, bottom };
        };
        const heading = leaf(/^(Rolling for first player|Tie — reroll!)$/i), hint = leaf(/^Tap to continue$/i), caption = leaf(/won the roll/i);
        const row = document.querySelector("[data-testid=dice-row]");
        if (!heading || !hint || !caption || !row) return null;
        return {
          width: window.innerWidth, height: window.innerHeight,
          parts: [
            { what: "heading", ...box(heading) }, { what: "continue hint", ...box(hint) }, { what: "winner caption", ...box(caption) },
            ...Array.from(row.children).map((die, index) => ({ what: `die ${index + 1}`, ...box(die) })),
          ],
          faces: Array.from(row.children).map((die) => {
            const face = Array.from(die.querySelectorAll<HTMLElement>("*")).find((element) => element.style.width !== "")!;
            const { left, top, width, height } = face.getBoundingClientRect();
            return { x: left + width / 2, y: top + height / 2, size: face.offsetWidth };
          }),
        };
      }, undefined, { timeout: 60_000 })).jsonValue();
      if (!snapshot) throw new Error("the roll never showed all its parts at once");
      // The heading, the hint, the winner caption and one die for each seat.
      expect(snapshot.parts).toHaveLength(3 + seats);
      // A die pulses past 1.14x (about 1.155x at the peak) as it lands: neighbours in a row stay apart even so.
      for (const [index, face] of snapshot.faces.entries()) {
        const next = snapshot.faces[index + 1];
        if (next && Math.abs(next.y - face.y) < face.size / 2) expect(next.x - face.x).toBeGreaterThanOrEqual(face.size * 1.155);
      }
      for (const part of snapshot.parts) {
        expect({ what: part.what, left: part.left >= 0, top: part.top >= 0, right: part.right <= snapshot.width, bottom: part.bottom <= snapshot.height })
          .toEqual({ what: part.what, left: true, top: true, right: true, bottom: true });
      }
      // Player names run to 20 characters. Give every die the widest one: all stay on screen, and on a short screen
      // they stay on one row.
      const dice = await page.getByTestId("dice-row").evaluate((row) => {
        const items = Array.from(row.children);
        for (const die of items) die.querySelector("span")!.textContent = "W".repeat(20);
        return items.map((die) => {
          const { left, right, top, bottom } = die.getBoundingClientRect();
          const name = die.querySelector("span")!;
          return {
            inside: left >= 0 && right <= window.innerWidth && top >= 0 && bottom <= window.innerHeight,
            middle: (top + bottom) / 2,
            overflow: getComputedStyle(name).textOverflow,
            cut: name.scrollWidth > name.clientWidth,
          };
        });
      });
      expect(dice.every((die) => die.inside)).toBe(true);
      // Whatever the platform's font makes of the name, a phone ends it in an ellipsis rather than leave the screen.
      for (const die of dice) expect(die.overflow).toBe("ellipsis");
      if (height < 500) for (const die of dice) {
        expect(Math.abs(die.middle - dice[0].middle)).toBeLessThan(2);
        // Four shares are narrower than the name, so it ends in the ellipsis.
        if (seats === 4) expect(die.cut).toBe(true);
      }
    });

    for (const seats of SEATS) test(`${seats} seats: the opening-hand prompt keeps its buttons on screen at 44px`, async ({ page }) => {
      await openScene(page, "mulligan", seats);
      // The play or draw line (turn position with more players) is part of the height to fit.
      await expect(page.locator(".mulligan-turn-position")).toBeVisible();
      const keep = page.getByRole("button", { name: "Keep Hand", exact: true });
      // With more than two players the first mulligan is free, and the button says so.
      const mulligan = page.getByRole("button", { name: seats > 2 ? "Free Mulligan" : /^Mulligan to / });
      await expectOnScreen(page, keep, "Keep Hand");
      await expectOnScreen(page, mulligan, "Mulligan");
      expect((await keep.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect((await mulligan.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      // Of these sizes only the 320px-tall one is too short for main's cards and 44px buttons; on the others they keep
      // (to a pixel) the size main gave them.
      const cards = await mulliganCardAgainstMain(page);
      const [mainHeight, cardHeight] = [parseFloat(cards.main[1]), parseFloat(cards.card[1])];
      if (height === 320) expect(cardHeight).toBeLessThan(mainHeight);
      else expect(Math.abs(cardHeight - mainHeight)).toBeLessThanOrEqual(1);
    });

    for (const seats of SEATS) test(`${seats} seats: the bottom-cards prompt keeps its confirm button on screen, and a card can be bottomed`, async ({ page }) => {
      await openScene(page, "bottom", seats);
      await expect(page.locator(".mulligan-turn-position")).toBeVisible();
      const confirm = page.getByRole("button", { name: "Confirm Selection", exact: true });
      await expectOnScreen(page, confirm, "Confirm Selection");
      // At 812x375 main's cards already leave room, and keep their size.
      if (width === 812) expect((await mulliganCardAgainstMain(page)).same).toBe(true);
      // By touch: the card tapped is the one picked (the small cards overlap), then confirm.
      const picked = page.locator("button:has(.mulligan-card-bottom)").nth(2);
      await picked.tap();
      await expect(picked).toHaveClass(/ring-cyan-300/);
      await expect(page.locator("button.ring-cyan-300:has(.mulligan-card-bottom)")).toHaveCount(1);
      await expect(confirm).toBeEnabled();
      const { players: [before] } = await savedGame(page);
      await confirm.tap();
      await expect(confirm).toBeHidden();
      // The engine put that card, the third of the hand, on the bottom of the library.
      const bottomed = before.hand[2];
      await expect.poll(async () => {
        const { players: [after] } = await savedGame(page);
        return { hand: after.hand, library: after.library };
      }).toEqual({ hand: before.hand.filter((id) => id !== bottomed), library: [...before.library, bottomed] });
    });

    for (const seats of SEATS) test(`long commander names stay on screen in the ${seats}-seat starting-player roll`, async ({ page }) => {
      await startCommanderRoll(page, seats);
      const snapshot = await longNameRoll(page);
      expect(snapshot.long).toEqual(Array(seats - 1).fill("ellipsis"));
      expect(snapshot.inside.every(Boolean)).toBe(true);
      // Two names to a row, where the row wraps.
      expect(snapshot.rows).toBeLessThanOrEqual(2);
      // With this seed an opponent wins the two-seat roll, so the caption carries the long name too.
      if (seats === 2) expect(snapshot.caption).toContain(LONG_COMMANDER);
    });

    // Split view starts at three seats.
    for (const seats of [3, 4]) test(`on a ${seats}-seat split board the menu takes no taps from the first seat's header`, async ({ page }) => {
      await openScene(page, "target", seats, "split");
      const menu = page.getByRole("button", { name: "Game menu", exact: true });
      // The first seat's header is a target of the spell being cast. Around the menu's face, where its larger tap
      // area lies on other boards, the header keeps its taps: above the face and beside it.
      const seat = page.locator("button[data-hud-target]").first();
      for (const point of [{ x: 24, y: 8 }, { x: 48, y: 30 }]) {
        expect(await seat.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), point)).toBe(true);
      }
      // The menu's own face still opens it.
      await menu.tap();
      await expect(page.locator(".game-menu-scroll")).toHaveCount(1);
    });

    test("on a four-seat split board a tap beside the menu targets the first opponent", async ({ page }) => {
      await openSave(page, BOLT_SAVE, "split");
      const seat = page.getByTestId("opponent-seat-header-1").locator("button[data-hud-target]");
      // Above the menu's face, inside the area it takes on other boards.
      expect(await seat.evaluate((element) => element.contains(document.elementFromPoint(24, 8)))).toBe(true);
      await page.touchscreen.tap(24, 8);
      // Lightning Bolt is on the stack and names that player.
      await expect.poll(async () => (await savedGame(page)).stack.map((entry) =>
        entry.kind.type === "Spell" ? entry.kind.data.ability?.targets : undefined))
        .toEqual([[{ Player: 1 }]]);
      await expect(page.locator(".game-menu-scroll")).toHaveCount(0);
      await page.getByRole("button", { name: "Game menu", exact: true }).tap();
      await expect(page.locator(".game-menu-scroll")).toHaveCount(1);
    });

    test("keeping one plane of two: Confirm planeswalks to the plane left on top", async ({ page }) => {
      await openSave(page, PLANAR_SAVE);
      const dialog = page.getByRole("dialog", { name: /^Scry/ });
      const confirm = dialog.getByRole("button", { name: /^Confirm/ });
      await expectOnScreen(page, confirm, "Confirm");
      // Only one stays on top, so there is nothing to reorder: every move arrow is off.
      const arrows = dialog.getByRole("button", { name: /^Move .* (earlier|later)$/ });
      await expect(arrows.and(page.locator("button:not([disabled])"))).toHaveCount(0);
      // On a screen under 375px tall the confirm is in the header, above the cards; on a taller one it is below them.
      const cards = (await dialog.locator('[role="group"][aria-label]').first().boundingBox())!;
      const button = (await confirm.boundingBox())!;
      if (height < 375) expect(button.y + button.height).toBeLessThanOrEqual(cards.y);
      else expect(button.y).toBeGreaterThanOrEqual(cards.y + cards.height);
      // With both kept, Confirm does nothing; with one sent to the bottom the game planeswalks to the other.
      await confirm.tap();
      await expect(dialog).toBeVisible();
      const top = dialog.getByRole("button", { name: "Top", exact: true });
      await top.nth(1).tap();
      await expect(top).toHaveCount(1);
      await expect(dialog.getByRole("button", { name: "Bottom", exact: true })).toHaveCount(1);
      // The dialog names both cards "Hidden Card", so the one marked Top is told by its place among the prompt's cards.
      const groups = dialog.getByRole("group");
      const place = await groups.evaluateAll((cards) => cards.findIndex((card) =>
        Array.from(card.querySelectorAll("button")).some((button) => button.textContent === "Top")));
      const { objects, waiting_for: prompt } = await savedGame(page);
      if (prompt.type !== "ArrangePlanarDeckTopChoice") throw new Error(`waiting on ${prompt.type}`);
      const kept = objects[prompt.data.cards[place]].name;
      expect(kept).toBe("Akoum");
      await confirm.tap();
      await expect(dialog).toBeHidden();
      await expect.poll(async () => {
        const game = await savedGame(page);
        return (game.command_zone ?? []).map((id) => game.objects[id])
          .filter((card) => card.card_types.core_types.includes("Plane") && !card.face_down).map((card) => card.name);
      }).toEqual([kept]);
    });

    test("the game-over screen keeps its title and all three buttons on screen", async ({ page }) => {
      await openScene(page, "gameover", 2);
      await expectOnScreen(page, page.getByRole("heading", { name: "VICTORY" }), "title");
      for (const name of ["Return to Menu", "Rematch", "View Board"]) {
        await expectOnScreen(page, page.getByRole("button", { name, exact: true }), name);
      }
    });

    test("the mode picker shows its footer and at least two modes without scrolling", async ({ page }) => {
      await openScene(page, "mode", 2);
      const dialog = page.getByRole("dialog", { name: /^Choose 2/ });
      await expect(dialog).toBeVisible();
      const confirm = dialog.getByRole("button", { name: /^Confirm/ });
      await expectOnScreen(page, confirm, "Confirm");
      await expectOnScreen(page, dialog.getByRole("button", { name: "Cancel", exact: true }), "Cancel");
      // Mode rows count only inside the dialog's scroll body: a row scrolled out of
      // that body is not reachable, whatever box it still has.
      const body = dialog.locator("div.overflow-y-auto.min-h-11");
      await expect(body).toHaveCount(1);
      const bodyBox = (await body.boundingBox())!;
      const rows = await dialog.getByRole("button", { name: /target|permanent|creatures|card/i }).all();
      let whole = 0;
      for (const row of rows) {
        const box = await row.boundingBox();
        if (!box) continue;
        const inside = box.x >= bodyBox.x && box.x + box.width <= bodyBox.x + bodyBox.width
          && box.y >= bodyBox.y && box.y + box.height <= bodyBox.y + bodyBox.height;
        if (inside) whole += 1;
      }
      expect(whole).toBeGreaterThanOrEqual(2);
      if (height > 500) return;
      // On a short screen the footer is one row. Below 40rem its buttons share the whole width; from 40rem it was a row
      // already, so its buttons keep their own width at the right edge.
      const footer = await dialog.locator(".dialog-footer > .dialog-actions").evaluate((group) => {
        const row = group.getBoundingClientRect();
        const boxes = Array.from(group.children).map((button) => button.getBoundingClientRect());
        return { oneRow: boxes.every((box) => Math.abs(box.top - boxes[0].top) < 1), leftGap: boxes[0].left - row.left };
      });
      expect(footer.oneRow).toBe(true);
      if (width < 640) expect(footer.leftGap).toBeLessThan(1);
      else expect(footer.leftGap).toBeGreaterThan(100);
    });

    for (const [scene, title] of [["scry", /^Scry/], ["surveil", /^Surveil/]] as const) test(`the ${scene} reorder arrows are fully reachable`, async ({ page }) => {
      await openScene(page, scene, 2);
      const dialog = page.getByRole("dialog", { name: title });
      const arrows = dialog.getByRole("button", { name: /^Move .* (earlier|later)$/ });
      await expect(arrows).toHaveCount(6);
      // At an endpoint the arrow is disabled, so its box is not a reachable control.
      const enabled = arrows.and(page.locator("button:not([disabled])"));
      await expect(enabled).toHaveCount(4);
      await expectReach44(enabled);
      await expectOnScreen(page, dialog.getByRole("button", { name: /^Confirm/ }), "Confirm");
      // The reachable arrow really reorders the prompt.
      const rows = dialog.locator('[role="group"][aria-label]');
      const before = await rows.evaluateAll((groups) => groups.map((group) => group.getAttribute("aria-label")));
      // The first enabled arrow moves the first card one place later.
      await enabled.first().click();
      await expect.poll(() => rows.evaluateAll((groups) => groups.map((group) => group.getAttribute("aria-label")))).toEqual([before[1], before[0], before[2]]);
    });

    for (const seats of SEATS) test(`${seats} seats: the declare-attackers buttons are 44px high and on screen`, async ({ page }) => {
      await openScene(page, "attackers", seats);
      const tall = async (name: string | RegExp) => {
        const button = page.getByRole("button", { name }).first();
        expect((await expectOnScreen(page, button, String(name))).height, `${name} is 44px high`).toBeGreaterThanOrEqual(44);
        return button;
      };
      await tall("Attack with None");
      await (await tall("Attack with All")).tap();
      // With attackers picked the panel shows its other two buttons.
      await tall("Clear Attackers");
      await tall(/^Confirm Attackers/);
    });

    test("the prompt for a blocker's attacker stays on screen in every language", async ({ page }) => {
      await openScene(page, "blockers", 2);
      await page.locator('[data-testid="player-area-0"] [data-permanent-card]').filter({ hasText: "Grizzly Bears" }).first().tap();
      const prompt = page.getByText("Select the attacker this blocker should defend against");
      await expectOnScreen(page, prompt, "the English prompt");
      // It is a note, not a control: a tap on it reaches the board under it.
      await expect(prompt).toHaveCSS("pointer-events", "none");
      const handle = (await prompt.elementHandle())!;
      for (const language of ["de", "es", "fr", "it", "ja", "pl", "pt", "zh"]) {
        const { actionButton } = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${language}/game.json`, import.meta.url), "utf8")) as { actionButton: { selectAttackerForBlocker: string } };
        const box = await handle.evaluate((element, text) => {
          element.textContent = text;
          if (!element.isConnected) throw new Error("the prompt left the page");
          const { left, top, right } = element.getBoundingClientRect();
          return { left, top, right, width: window.innerWidth };
        }, actionButton.selectAttackerForBlocker);
        expect(box.left, `${language}: left edge`).toBeGreaterThanOrEqual(0);
        expect(box.top, `${language}: top edge`).toBeGreaterThanOrEqual(0);
        expect(box.right, `${language}: right edge`).toBeLessThanOrEqual(box.width);
      }
    });

    test("the menu page's header icons and social links are 44px to a finger", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.route("**/card-data.json", (route) => route.fulfill({ json: {} }));
      await page.goto("/");
      await expectReach44(page.getByRole("button", { name: "Settings", exact: true }));
      await expectReach44(page.getByRole("button", { name: /^Language/ }));
      const links = page.getByRole("link", { name: /^(GitHub|Discord|Ko-fi|Sponsor)$/ });
      await expect(links).toHaveCount(4);
      await expectReach44(links);
    });

    test("the target prompt's Cancel and the dialog's move-out-of-the-way tab are 44px to a finger", async ({ page }) => {
      await openScene(page, "target", 2);
      await expectReach44(page.getByRole("button", { name: "Cancel", exact: true }));
      await openScene(page, "mode", 2);
      const moveAway = page.getByRole("button", { name: "Move dialog out of the way", exact: true });
      // Under 640px wide the tabs are small squares; wider ones are side tabs, unchanged here.
      if (width < 640) await expectReach44(moveAway);
      // The tab is drawn clear of the dialog's title.
      await expect.poll(async () => {
        const tab = (await moveAway.boundingBox())!;
        const title = (await page.getByRole("dialog", { name: /^Choose 2/ }).getByRole("heading").boundingBox())!;
        return tab.x < title.x + title.width && title.x < tab.x + tab.width && tab.y < title.y + title.height && title.y < tab.y + tab.height;
      }).toBe(false);
      // And the tab that brings the dialog back.
      await moveAway.click();
      if (width < 640) await expectReach44(page.getByRole("button", { name: "Restore dialog", exact: true }));
    });

    if (height > width) {
      test("the auto-pass summary keeps its taps under the hand chip", async ({ page }) => {
        await openScene(page, "yields", 4);
        await expect(page.getByRole("button", { name: /^Auto-passing/ })).toBeVisible();
        await settled(page);
        expect(await stolenTaps(page)).toEqual([]);
      });
    }

    for (const scene of ["board", "stack", "target", "attackers", "scry", "mode", "cost", "bottom"] as const) {
      test(`added tap areas leave controls all their taps and cards a usable share on the ${scene} screen`, async ({ page }) => {
        // Four seats: the opponent tabs are there too.
        await openScene(page, scene, 4);
        await settled(page);
        expect(await stolenTaps(page)).toEqual([]);
      });
    }

    test("on the target screen a tap on the phase button just above the choices opens its sheet and picks no target", async ({ page }) => {
      await openScene(page, "target", 4);
      await settled(page);
      const chip = page.getByRole("button", { name: /^Current phase:/ }).filter({ visible: true }).first();
      const box = (await chip.boundingBox())!;
      // The lowest point of the chip's face that no choice's face lies over (on a phone on its side
      // a choice's face already lies over the chip's foot, as on main): where a choice's tap area
      // would grow over it.
      const y = await page.evaluate(({ x, top, bottom }) => Math.min(bottom, ...Array.from(
        document.querySelectorAll("[data-board-choice-actions] > button"), (choice) => choice.getBoundingClientRect(),
      ).filter((face) => face.left <= x && face.right >= x && face.top > top && face.top < bottom).map((face) => face.top)) - 1,
      { x: box.x + box.width / 2, top: box.y, bottom: box.y + box.height });
      await page.touchscreen.tap(box.x + box.width / 2, y);
      await expect(chip).toHaveAttribute("aria-expanded", "true");
      // Still choosing: no target was picked.
      await expect(page.locator("[data-board-choice-actions] > button").first()).toBeVisible();
    });

    test("a dialog's Close button is not covered by its move-out-of-the-way tab", async ({ page }) => {
      await openScene(page, "cost", 2);
      const dialog = page.getByRole("dialog");
      await expectReach44(dialog.getByRole("button", { name: "Close", exact: true }));
      if (width < 640) await expectReach44(page.getByRole("button", { name: "Move dialog out of the way", exact: true }));
    });
  });
}

// Below the gate sizes, the four top-right buttons (with an account) start 184px in from the right edge: the social
// links stay left of them, and get no larger tap area that would reach over a neighbour 2px away.
for (const width of [320, 360]) {
  test.describe(`phone ${width}px wide`, () => {
    test.use({ viewport: { width, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    test("the social links keep their spacing, their own taps and clear of the top-right buttons", async ({ page }) => {
      await page.route("**/card-data.json", (route) => route.fulfill({ json: {} }));
      await page.goto("/");
      const sponsor = page.getByRole("link", { name: "Sponsor", exact: true });
      await expect(sponsor).toBeVisible();
      await expect.poll(async () => { const box = (await sponsor.boundingBox())!; return box.x + box.width; })
        .toBeLessThanOrEqual(width - 184);
      // A finger just inside either edge of a link's face lands on that link, once the loading splash has gone.
      const links = page.getByRole("link", { name: /^(GitHub|Discord|Ko-fi|Sponsor)$/ });
      await expect(links).toHaveCount(4);
      // As on main: 28px faces, 2px apart.
      expect(await links.evaluateAll((all) => all.map((link, index) => ({
        width: link.getBoundingClientRect().width,
        gap: index === 0 ? 2 : link.getBoundingClientRect().left - all[index - 1].getBoundingClientRect().right,
      })))).toEqual(Array.from({ length: 4 }, () => ({ width: 28, gap: 2 })));
      await expect.poll(() => links.evaluateAll((all) => all.map((link) => {
        const { left, right, top, height } = link.getBoundingClientRect();
        return [left + 1, right - 1].every((x) => link.contains(document.elementFromPoint(x, top + height / 2)));
      }))).toEqual([true, true, true, true]);
    });
  });
}

// Six dice do not fit one row of a narrow short screen: they wrap, and no die face is drawn over another.
test.describe("phone 320x480", () => {
  test.use({ viewport: { width: 320, height: 480 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test("six starting-player dice do not overlap", async ({ page }) => {
    await startRoll(page, 6);
    await expect(page.getByText(/won the roll/i)).toBeVisible({ timeout: 60_000 });
    const faces = await page.getByTestId("dice-row").evaluate((row) => Array.from(row.children).map((die) => {
      const { left, right, top, bottom } = die.children[1].getBoundingClientRect();
      return { left, right, top, bottom };
    }));
    expect(faces).toHaveLength(6);
    const overlapping = faces.flatMap((a, i) => faces.slice(i + 1)
      .filter((b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1));
    expect(overlapping).toEqual([]);
  });
});

// The short roll and the one-line library header are a phone's: a mouse window as short keeps the usual ones.
test.describe("not a phone: short mouse window, the roll", () => {
  test.use({ viewport: { width: 1280, height: 480 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  test("the roll keeps its usual text sizes with a mouse", async ({ page }) => {
    await startRoll(page, 2);
    await expect(page.getByText(/won the roll/i)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/won the roll/i)).toHaveClass(/text-4xl/);
    await expect(page.getByText("Rolling for first player")).toHaveClass(/text-sm/);
    const hint = page.getByText("Click to continue", { exact: true });
    await expect(hint).not.toHaveClass(/text-xs/);
    await expect(hint.locator("..")).toHaveClass(/gap-6/);
  });
});

test.describe("not a phone: short mouse window, the library order", () => {
  test.use({ viewport: { width: 1280, height: 360 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  for (const [scene, title] of [["scry", /^Scry/], ["surveil", /^Surveil/]] as const) {
    test(`the ${scene} Confirm stays under the cards`, async ({ page }) => {
      await openScene(page, scene, 2);
      const dialog = page.getByRole("dialog", { name: title });
      const card = (await dialog.locator('[role="group"][aria-label]').first().boundingBox())!;
      const confirm = (await dialog.getByRole("button", { name: /^Confirm/ }).boundingBox())!;
      expect(confirm.y).toBeGreaterThan(card.y + card.height / 2);
    });
  }
});

// Tablets and desktops keep what they have: the phone-only rules never apply to a screen over 700px each way.
const LARGER = [
  { name: "iPad landscape, touch", width: 1024, height: 768, touch: true },
  { name: "iPad portrait, touch", width: 768, height: 1024, touch: true },
  { name: "desktop", width: 1280, height: 720, touch: false },
  // A mouse window as short as a phone on its side: the short-screen dialog and card rules are for touch only.
  { name: "short desktop window", width: 1280, height: 480, touch: false },
];
for (const { name, width, height, touch } of LARGER) {
  test.describe(`not a phone: ${name}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });

    test("controls grow no extra hit area and the opening hand keeps its size", async ({ page }) => {
      await openScene(page, "board", 2);
      await expect(page.getByRole("button", { name: "Game menu", exact: true })).toBeVisible();
      await expect(page.locator("button[data-library-top-cast]")).toBeVisible();
      for (const control of [
        page.getByRole("button", { name: "Game menu", exact: true }),
        page.getByRole("button", { name: /^Current phase:/ }),
        page.getByRole("button", { name: /^View full hand/ }),
        page.locator("button[data-library-top-cast]"),
      ]) {
        // A short mouse window has its own bar, without the phone's phase chip.
        if (await control.count() === 0) continue;
        await expect(control).toBeVisible();
        // Neither the phone rule's isolation nor its tap area (a ::before under the control's content) is there.
        expect(await control.evaluate((el) => ({
          isolation: getComputedStyle(el).isolation,
          areaLayer: getComputedStyle(el, "::before").zIndex,
        }))).toEqual({ isolation: "auto", areaLayer: "auto" });
      }
      // Nor is a control positioned for an area it does not have, which would change what paints over what.
      const position = (control: Locator) => control.evaluate((el) => getComputedStyle(el).position);
      expect(await position(page.getByRole("button", { name: "Game menu", exact: true }))).toBe("static");
      await openScene(page, "target", 2);
      expect(await position(page.getByRole("button", { name: "Cancel", exact: true }))).toBe("static");
      await openScene(page, "mulligan", 2);
      await expect(page.getByRole("button", { name: "Keep Hand", exact: true })).toBeVisible();
      expect((await mulliganCardAgainstMain(page)).same).toBe(true);
    });
  });
}

// Narrower than the gate sizes, where two columns of long names have the least room to share a row.
test.describe("phone 320x568", () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test("long commander names keep two to a row in the four-seat roll", async ({ page }) => {
    await startCommanderRoll(page, 4);
    const snapshot = await longNameRoll(page);
    expect(snapshot.inside.every(Boolean)).toBe(true);
    expect(snapshot.rows).toBeLessThanOrEqual(2);
  });
});

async function readOpponentHud(hud: Locator) {
  return hud.evaluate((hud) => {
    const box = hud.getBoundingClientRect();
    const tab = hud.matches("button[data-player-hud]");
    const controls = {
      portrait: "[data-opponent-tab-tile], [data-hud-name-row] > [aria-hidden]",
      name: "[data-opponent-tab-name], [data-hud-name-row] > [title]",
      heart: "[data-life-total] > svg",
      life: "[data-life-total] > span",
      kick: '[title="Kick player (forfeit)"]',
      connection: '[title="Connected"], [title="Disconnected"]',
    };
    const painted = (node: Element) => {
      const face = node.getBoundingClientRect();
      const ring = node.matches("[data-hud-corner-aura]") ? 2 : 1;
      return new DOMRect(face.x - ring, face.y - ring, face.width + 2 * ring, face.height + 2 * ring);
    };
    const overlaps = (a: DOMRect, b: DOMRect) =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const problems: string[] = [];
    const badgeSelector = '[data-hud-corner-aura], [data-hud-badge] [role="img"], [data-hud-badge] button, [data-hud-more] [role="button"]';
    const visible = (el: Element) => {
      const face = el.getBoundingClientRect();
      return face.width > 0 && face.height > 0;
    };
    const badges = Array.from(hud.querySelectorAll(badgeSelector)).filter(visible);
    const controlNames: string[] = [];
    let readableName = false;
    for (const [name, selector] of Object.entries(controls)) {
      const el = hud.querySelector(selector);
      if (!el || !visible(el)) continue;
      controlNames.push(name);
      const face = el.getBoundingClientRect();
      if (name === "name" && el instanceof HTMLElement) {
        // A short name can fit in full. A longer one needs room for letters and an ellipsis.
        const style = getComputedStyle(el);
        readableName = style.visibility === "visible"
          && el.clientWidth >= Math.min(el.scrollWidth, Math.ceil(2 * parseFloat(style.fontSize)));
      }
      if (tab && (face.left < box.left || face.right > box.right || face.top < box.top || face.bottom > box.bottom)) {
        problems.push(name + " is outside the tab");
      }
      if (tab && Math.abs((face.top + face.bottom - box.top - box.bottom) / 2) > 2) {
        problems.push(name + " is on a separate line");
      }
      for (const badge of badges) {
        if (overlaps(face, painted(badge))) problems.push(badge.getAttribute("aria-label") + " overlaps " + name);
      }
    }
    if (tab) {
      const neighbours = Array.from(hud.parentElement!.querySelectorAll("button[data-player-hud]"))
        .filter((other) => other !== hud)
        .flatMap((other) => Array.from(other.querySelectorAll(badgeSelector)).filter(visible).map(painted));
      for (const badge of badges) {
        const face = painted(badge);
        if (face.left <= 0 || face.right >= innerWidth) problems.push("badge touches the screen edge");
        if (face.bottom - box.bottom > 17) problems.push("badge hangs more than 17px");
        if (neighbours.some((other) => overlaps(face, other)
          || (face.top < other.bottom && face.bottom > other.top && (face.left === other.right || face.right === other.left)))) {
          problems.push("badge touches a neighbouring row");
        }
      }
    }
    return { height: box.height, controls: controlNames, problems, readableName };
  });
}

const phoneTabs = (page: Page) => page.locator("[data-opponent-strip] > button[data-player-hud]");
const seatTab = (page: Page, seat: number) =>
  page.locator(`[data-opponent-strip] > button[data-player-hud="${seat}"]`);
const TAB_PHONES = [{ width: 320, height: 568 }, { width: 360, height: 800 }, { width: 390, height: 844 }];

for (const { width, height } of TAB_PHONES) {
  test.describe(`phone ${width}x${height} opponent tabs`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

    for (const seats of [2, 4]) test(`${seats} players keep HUD height and opponent card sizes with 0, 1, 2 and 9 Auras`, async ({ page }) => {
      const players = seats === 4 ? [1, 2, 3] : [1];
      const state = players.reduce((state, seat) => withLifeTotal(state, seat, 104), sceneState("board", seats));
      const base = {
        ...state, monarch: 1, initiative: 1,
        players: (state.players as Array<{ id: number }>).map((player) =>
          players.includes(player.id) ? { ...player, poison_counters: 3 } : player),
      };
      const snapshots = [];
      for (const count of [0, 1, 2, 9]) {
        // The first opponent carries crown, shield, poison and Aura. Other tabs still draw badges,
        // so testing for neighbouring row contact cannot pass with an empty neighbouring rail.
        const save = players.reduce((state, seat) => withCurseOn(state, seat, count), base as Record<string, unknown>);
        await openSave(page, JSON.stringify(save), "auto", { multiplayerBoardLayout: "focused" });
        const huds = seats === 4 ? phoneTabs(page) : page.locator('[data-player-hud="1"] [data-hud-plate]');
        await expect(huds).toHaveCount(seats - 1);
        const auraName = `${count} enchantment${count === 1 ? "" : "s"} on this player`;
        for (const hud of await huds.all()) {
          await expect(hud.locator("[data-life-total] > span")).toHaveText("104");
          const aura = hud.getByRole("button", { name: /enchantments? on this player/ });
          await expect(aura).toHaveCount(count ? 1 : 0);
          if (count) {
            await expect(aura).toBeVisible();
            await expect(aura).toHaveAccessibleName(auraName);
          }
        }
        await settled(page);
        if (seats === 4) {
          for (const seat of players) {
            const row = seatTab(page, seat).locator("[data-hud-badges]");
            await expect(row.getByRole("img", { name: /^3 poison counters/ })).toBeVisible();
            if (count) {
              await expect(row).toHaveClass(/hud-tab-badges-hanging/);
              await expect(row.locator(":scope > :last-child").getByTestId(`opponent-aura-badge-${seat}`)).toBeVisible();
            }
          }
          // At the minimum width, the reference load fits all four chips without using +N.
          if (width === 320 && count === 2) {
            await expect(seatTab(page, 1).getByRole("img", { name: "Monarch" })).toBeVisible();
            await expect(seatTab(page, 1).getByRole("img", { name: "Initiative" })).toBeVisible();
            await expect(seatTab(page, 1).locator("[data-hud-more]")).toHaveCount(0);
          }
        }
        const readings = await Promise.all((await huds.all()).map(readOpponentHud));
        for (const reading of readings) {
          expect(reading.problems, `with ${count} Auras`).toEqual([]);
          if (width === 390 && (seats === 2 || count > 0)) {
            expect(reading.readableName, `390px opponent name with ${count} Auras`).toBe(true);
          }
          if (seats === 4) {
            expect(reading.height).toBe(30);
            expect(reading.controls).toEqual(expect.arrayContaining(["portrait", "heart", "life"]));
          }
        }
        const cards = await page.locator('[data-play-surface="1"] [data-object-id]').evaluateAll((elements) =>
          elements.flatMap((el) => {
            const { width, height } = el.getBoundingClientRect();
            return width && height ? [[el.getAttribute("data-object-id"), width, height]] : [];
          }),
        );
        expect(cards.length, "the measured opponent has laid-out cards").toBeGreaterThan(0);
        snapshots.push({ heights: readings.map(({ height }) => height), cards });
        if (seats === 2 && count === 2) {
          await huds.getByRole("button", { name: auraName }).tap();
          const dialog = page.getByRole("dialog").filter({ has: page.getByRole("img", { name: "Curse of Bloodletting", exact: true }) });
          await expect(dialog.getByRole("img", { name: "Curse of Bloodletting", exact: true })).toHaveCount(2);
        }
      }
      for (const snapshot of snapshots.slice(1)) expect(snapshot).toEqual(snapshots[0]);
    });

    if (width === 390) test("all three opponent names are readable on the four-player board", async ({ page }) => {
      await openScene(page, "board", 4, "auto", { multiplayerBoardLayout: "focused" });
      await expect(phoneTabs(page)).toHaveCount(3);
      await settled(page);
      for (const tab of await phoneTabs(page).all()) {
        const geometry = await readOpponentHud(tab);
        expect(geometry.readableName).toBe(true);
        expect(geometry.problems).toEqual([]);
      }
    });

    if (width === 320) test("a hanging monarch has its inline hit area in clear space", async ({ page }) => {
      const state = sceneState("board", 4);
      // An empty focused battlefield provides clear space for the full target extension.
      const objects = state.objects as Record<number, { controller: number }>;
      const original = state.battlefield as number[];
      const removed = new Set(original.filter((id) => objects[id].controller === 1));
      const battlefield = original.filter((id) => !removed.has(id));
      const remaining = Object.fromEntries(Object.entries(objects).filter(([id]) => !removed.has(Number(id))));
      const save = withCurseOn({ ...state, objects: remaining, battlefield, initiative: 1 }, 1, 2);
      await openSave(page, JSON.stringify(save), "auto", { multiplayerBoardLayout: "focused", followActiveOpponent: false });
      const row = seatTab(page, 1).locator(".hud-tab-badges-hanging");
      const crown = row.getByRole("img", { name: "Monarch", exact: true });
      await expect(crown).toBeVisible();
      await settled(page);
      const hit = await crown.evaluate((chip) => {
        const target = chip.closest("[data-owns-tap]")!;
        const box = chip.getBoundingClientRect();
        let area = 0;
        let stolen = 0;
        for (let x = box.left + 0.125; x < box.right; x += 0.25) {
          for (let y = box.top + 0.25; y < box.top + 48; y += 0.5) {
            const [first, ...behind] = document.elementsFromPoint(x, y);
            if (!first || !target.contains(first)) continue;
            area += 0.125;
            if (behind.some((el) => el.closest("[data-object-id]"))) stolen++;
          }
        }
        return { area, stolen, x: box.left + box.width / 2, y: box.bottom + 1, faceHeight: box.height };
      });
      expect(hit.faceHeight).toBeLessThan(17);
      // Sampling can lose an edge cell. The main inline target is 24 × 24 CSS pixels.
      expect(hit.area, "reachable square pixels").toBeGreaterThanOrEqual(572);
      expect(hit.stolen).toBe(0);
      await page.touchscreen.tap(hit.x, hit.y);
      await expect(page.getByRole("tooltip").filter({ hasText: /monarch/i })).toBeVisible();
    });

    test("an Aura-only row and the portrait each own their tap", async ({ page }) => {
      await openSave(page, JSON.stringify(withCurseOn(sceneState("board", 4), 2, 2)), "auto", {
        multiplayerBoardLayout: "focused", followActiveOpponent: false,
      });
      const tab = seatTab(page, 2);
      const row = tab.locator("[data-hud-badges]");
      const aura = row.getByTestId("opponent-aura-badge-2");
      const focused = page.locator("[data-focused-opponent] [data-play-surface]");
      await expect(focused).toHaveAttribute("data-play-surface", "1");
      await expect(aura).toBeVisible();
      await expect(row).toHaveClass(/hud-tab-badges-hanging/);
      await expect(row.locator(":scope > *")).toHaveCount(1);
      await settled(page);
      await tab.locator("[data-opponent-tab-tile]").tap();
      await expect(focused).toHaveAttribute("data-play-surface", "2");
      await aura.tap();
      const cards = page.getByRole("img", { name: "Curse of Bloodletting", exact: true });
      const dialog = page.getByRole("dialog").filter({ has: cards });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("img", { name: "Curse of Bloodletting", exact: true })).toHaveCount(2);
    });
  });
}

test.describe("320px P2P host opponent tabs", () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test("a narrow host tab keeps its online controls clear of life and two Auras", async ({ page }) => {
    const seat = 2;
    const state = withLifeTotal(withCurseOn(sceneState("board", 4), seat, 2), seat, 104);
    await openSave(page, JSON.stringify(state), "auto", { multiplayerBoardLayout: "focused" });
    // Resume the real P2P host tab from the imported save. Only signaling is stubbed.
    await page.routeWebSocket(/peerjs/, (socket) => {
      socket.send(JSON.stringify({ type: "OPEN" }));
      socket.onMessage(() => {});
    });
    const gameId = await page.evaluate(async () => {
      const { id } = JSON.parse(localStorage.getItem("phase-active-game")!) as { id: string };
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const request = indexedDB.open("phase-game-state", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction("phase-game-state", "readwrite");
        transaction.objectStore("phase-game-state").put({
          gameId: id, roomCode: "AURAS", sessionKey: "phone-host-fixture",
          useBroker: false, playerTokens: { 0: "phone-host" }, guestDecks: {},
          kickedTokens: [], eliminatedSeats: [], playerCount: 4,
          hostDeckData: { main_deck: Array(60).fill("Forest"), sideboard: [], commander: [] },
          gameStarted: true,
        }, `phase-p2p-host:${id}`);
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
      await promise;
      localStorage.setItem("phase-active-game", JSON.stringify({ id, mode: "p2p-host", difficulty: "" }));
      return id;
    });
    await page.goto(`/game/${gameId}?mode=p2p-host&players=4`);
    const tab = page.locator(`[data-opponent-strip] > button[data-player-hud="${seat}"]`);
    const kick = tab.getByRole("button", { name: `Kick player ${seat + 1}`, exact: true });
    await expect(kick).toBeVisible();
    await expect(tab.getByTestId(`opponent-aura-badge-${seat}`)).toHaveAccessibleName("2 enchantments on this player");
    await expect(tab.locator("[data-life-total]")).toHaveText("104");
    await settled(page);
    await expect(tab.getByTitle(/^(Connected|Disconnected)$/)).toHaveCount(0);
    await expect(tab.locator("[data-life-total] svg")).toBeVisible();
    await expect(tab.locator("[data-hud-badges]")).toContainText("×2");
    const geometry = await readOpponentHud(tab);
    expect(geometry.height).toBe(30);
    expect(geometry.controls).toEqual(expect.arrayContaining(["portrait", "heart", "life", "kick"]));
    expect(geometry.problems).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    await settled(page);
    const name = tab.locator("[data-opponent-tab-name]");
    const label = (await name.textContent())?.trim();
    expect(label).toBeTruthy();
    const status = tab.locator("[data-opponent-tab-status]");
    const statusBox = await status.boundingBox();
    // Leave a positive sliver of name space even if the fixture's natural room varies.
    await name.evaluate((element) => { element.style.maxInlineSize = "4px"; });
    expect(await name.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(0);
    await expect(name).toHaveCSS("visibility", "hidden");
    await expect(tab).toHaveAccessibleName(`View ${label}'s board`);
    expect(await status.boundingBox()).toEqual(statusBox);
    const squeezed = await readOpponentHud(tab);
    expect(squeezed.height).toBe(30);
    expect(squeezed.controls).toEqual(expect.arrayContaining(["portrait", "heart", "life", "kick"]));
    expect(squeezed.problems).toEqual([]);

    await name.evaluate((element) => { element.style.removeProperty("max-inline-size"); });
    await page.setViewportSize({ width: 460, height: 844 });
    await expect(name).toBeVisible();
    await page.setViewportSize({ width: 320, height: 568 });
    await settled(page);
    await kick.tap();
    await expect(page.getByRole("alertdialog", { name: /Kick/i })).toBeVisible();
  });
});

test.describe("812x375 opponent tabs", () => {
  test.use({ viewport: { width: 812, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

  test("keeps a crown inline and moves a corner Aura that would cover life", async ({ page }) => {
    const state = withCurseOn(withLifeTotal(sceneState("board", 4), 2, 104), 2, 2);
    await openSave(page, JSON.stringify({ ...state, monarch: 1 }), "auto", { multiplayerBoardLayout: "focused" });
    const crownTab = seatTab(page, 1);
    const cursedTab = seatTab(page, 2);
    await expect(crownTab.getByRole("img", { name: "Monarch" })).toBeVisible();
    await expect(cursedTab.getByTestId("opponent-aura-badge-2")).toBeVisible();
    await settled(page);
    await expect(crownTab.locator(".hud-tab-badges-hanging")).toHaveCount(0);
    await expect(cursedTab.locator(".hud-tab-badges-hanging").getByTestId("opponent-aura-badge-2")).toBeVisible();
    expect((await readOpponentHud(cursedTab)).problems).toEqual([]);
  });
});

// The player can drag the action rail anywhere and scale it, and the block prompt is placed from where the rail is drawn.
const RAIL_SPOTS = { top: { dx: 0, dy: -2000 }, bottom: { dx: 0, dy: 2000 }, left: { dx: -2000, dy: 0 }, right: { dx: 2000, dy: 0 } };
for (const { width, height } of [{ width: 320, height: 700 }, { width: 375, height: 812 }]) {
  test.describe(`block prompt on a moved rail ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    for (const scale of [0.6, 2]) for (const [spot, offset] of Object.entries(RAIL_SPOTS)) {
      test(`rail at the ${spot}, scale ${scale}: every language's line is wholly on screen`, async ({ page }) => {
        await openScene(page, "blockers", 2, "auto", { flexLayout: {
          activePreset: "custom", widgets: { actionRail: offset }, opponentHudByTableSize: {}, scales: { actionRail: scale }, cellAlign: {},
        } });
        // The moved rail may lie over the creature, so the pick is sent to the card itself.
        await page.locator('[data-testid="player-area-0"] [data-permanent-card]').filter({ hasText: "Grizzly Bears" }).first().dispatchEvent("click");
        const prompt = page.locator("[data-block-prompt]");
        await prompt.waitFor();
        for (const language of ["en", "de", "es", "fr", "it", "ja", "pl", "pt", "zh"]) {
          const { actionButton } = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${language}/game.json`, import.meta.url), "utf8")) as { actionButton: { selectAttackerForBlocker: string } };
          // A resize places the line again for its new length.
          await prompt.evaluate((element, text) => {
            element.textContent = text;
            window.dispatchEvent(new Event("resize"));
          }, actionButton.selectAttackerForBlocker);
          // The text's own rectangle, so a box that lets its line run out of it does not pass.
          await expect.poll(() => prompt.evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const { left, top, right, bottom } = range.getBoundingClientRect();
            const inside = left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight;
            return inside ? "on screen" : [left, top, right, bottom].map(Math.round).join(" ");
          }), language).toBe("on screen");
        }
      });
    }
  });
}

for (const { width, height, touch } of [{ width: 1024, height: 768, touch: true }, { width: 1920, height: 1080, touch: false }]) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    test("badged tabs keep the original inline badges and minimum widths", async ({ page }) => {
      const state = withCurseOn(withBadges(sceneState("board", 4), [1], "many"), 1, 2);
      await openSave(page, JSON.stringify(state), "auto", { multiplayerBoardLayout: "focused", opponentHudDensity: "compact" });
      const tab = page.locator('[data-opponent-strip] > button[data-player-hud="1"]');
      await expect(tab).toBeVisible();
      await expect(tab.getByTestId("opponent-aura-badge-1")).toBeVisible();
      await expect(tab.getByRole("img", { name: /^3 poison counters/ })).toHaveCount(1);
      await expect(tab).toHaveClass(/min-w-\[5\.5rem\]/);
      await expect(tab.locator("[data-hud-badges]")).toHaveCount(0);
    });

    test("badged split headers keep the original name and inline badge row", async ({ page }) => {
      await openSave(page, JSON.stringify(withBadges(sceneState("board", 4), [1, 2], "many")), "split");
      const header = page.getByTestId("opponent-seat-header-1");
      await expect(header.locator("[data-next-up]")).toBeVisible();
      await expect(header.locator("span.truncate[title]")).toBeVisible();
      await expect(header.locator("[data-seat-name]"), "the phone name box is not drawn here").toHaveCount(0);
      await expect(header.getByRole("img", { name: /^3 poison counters/ })).toHaveCount(1);
      await expect(header.locator("[data-hud-badges]")).toHaveCount(0);
    });
  });
}

test.describe("375x812 split header names", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  test("the name elides before the life total and hides when too little of it fits", async ({ page }) => {
    await openSave(page, JSON.stringify(withBadges(sceneState("board", 4), [1], "many")), "split");
    const header = page.getByTestId("opponent-seat-header-1");
    const name = header.locator("[data-seat-name]");
    await expect(name).toBeVisible();
    await expect(header.locator("[data-next-up]")).toBeVisible();
    // Exercise both sides of the name's minimum at the same viewport and zoom.
    const fitName = (width: string) => name.evaluate((element, width) => {
      element.textContent = "Alexandria the Great";
      const slot = element.parentElement!;
      slot.style.width = width;
      slot.style.flexShrink = "0";
      return {
        elided: element.scrollWidth > element.clientWidth && getComputedStyle(element).textOverflow === "ellipsis",
        clipped: element.getBoundingClientRect().top >= slot.getBoundingClientRect().bottom - 0.5,
      };
    }, width);
    expect(await fitName("4em")).toEqual({ elided: true, clipped: false });
    expect(await nameUnderNextUp(page, 1)).toBe(false);
    expect(await fitName("1.5em")).toEqual({ elided: true, clipped: true });
    await expect(header.locator("[data-life-total]")).toBeVisible();
  });
});

// The one condition the badge layout was approved on: no badge lies over a tile.
type BadgeCase = {
  label: string;
  width: number;
  height: number;
  seats: number;
  layout: "auto" | "split";
  largeText?: boolean;
};

const CASES: BadgeCase[] = [
  { label: "320x700-2p-focused", width: 320, height: 700, seats: 2, layout: "auto" },
  { label: "320x700-4p-split", width: 320, height: 700, seats: 4, layout: "split" },
  { label: "390x844-2p-focused", width: 390, height: 844, seats: 2, layout: "auto" },
  { label: "390x844-3p-split", width: 390, height: 844, seats: 3, layout: "split" },
  { label: "390x844-4p-focused", width: 390, height: 844, seats: 4, layout: "auto" },
  { label: "390x844-6p-split", width: 390, height: 844, seats: 6, layout: "split" },
  { label: "390x844-8p-focused", width: 390, height: 844, seats: 8, layout: "auto" },
  { label: "430x932-3p-focused", width: 430, height: 932, seats: 3, layout: "auto" },
  { label: "430x932-8p-split", width: 430, height: 932, seats: 8, layout: "split" },
  { label: "844x390-2p-focused", width: 844, height: 390, seats: 2, layout: "auto" },
  { label: "844x390-4p-split", width: 844, height: 390, seats: 4, layout: "split" },
  { label: "844x390-6p-focused", width: 844, height: 390, seats: 6, layout: "auto" },
  { label: "667x375-4p-focused", width: 667, height: 375, seats: 4, layout: "auto" },
  { label: "667x375-6p-split", width: 667, height: 375, seats: 6, layout: "split" },
  { label: "390x844-4p-focused-large", width: 390, height: 844, seats: 4, layout: "auto", largeText: true },
  { label: "390x844-8p-split-large", width: 390, height: 844, seats: 8, layout: "split", largeText: true },
];

/** Every drawn badge and "+N" chip against every portrait and letter tile on the board. */
async function measureBadges(page: Page, label: string, seats: number) {
  return page.evaluate(({ label, seats }) => {
    type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
    type BadgeRecord = { seat: number; kind: "badge" | "more"; name: string; rect: DOMRect; box: Box };
    type TileRecord = { seat: number; kind: string; name: string; rect: DOMRect; box: Box };

    const round = (value: number) => Math.round(value * 10) / 10;
    const boxOf = (rect: DOMRect): Box => ({
      left: round(rect.left), top: round(rect.top), right: round(rect.right), bottom: round(rect.bottom),
      width: round(rect.width), height: round(rect.height),
    });
    const isDrawn = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== "hidden";
    };
    const nameOf = (element: Element) =>
      (element.getAttribute("aria-label") ?? element.getAttribute("title") ?? element.textContent ?? "")
        .trim().replace(/\s+/g, " ").slice(0, 80);

    const badges: Record<string, number> = {};
    const more: Record<string, string[]> = {};
    for (let seat = 0; seat < seats; seat += 1) {
      badges[String(seat)] = 0;
      more[String(seat)] = [];
    }

    const roots = Array.from(document.querySelectorAll<HTMLElement>("[data-player-hud]")).filter(isDrawn);
    const recordedBadges: BadgeRecord[] = [];
    const recordedTiles: TileRecord[] = [];
    const seenTiles = new Set<Element>();
    const addTile = (seat: number, kind: string, element: Element | null | undefined) => {
      if (!element || seenTiles.has(element) || !isDrawn(element)) return;
      seenTiles.add(element);
      const rect = element.getBoundingClientRect();
      recordedTiles.push({ seat, kind, name: nameOf(element), rect, box: boxOf(rect) });
    };

    for (const root of roots) {
      const seat = Number(root.getAttribute("data-player-hud"));
      if (!Number.isFinite(seat)) continue;
      const key = String(seat);
      badges[key] ??= 0;
      more[key] ??= [];

      const seenBadges = new Set<Element>();
      for (const element of Array.from(root.querySelectorAll('[data-hud-badges] [role="img"], [data-plate-badges] [role="img"]'))) {
        if (seenBadges.has(element) || !isDrawn(element)) continue;
        seenBadges.add(element);
        badges[key] += 1;
        const rect = element.getBoundingClientRect();
        recordedBadges.push({ seat, kind: "badge", name: nameOf(element), rect, box: boxOf(rect) });
      }

      const seenMore = new Set<Element>();
      for (const element of Array.from(root.querySelectorAll(
        '[data-hud-more] [role="button"], [role="button"][aria-label^="More badges"], [data-testid="bar-more-badges"]',
      ))) {
        if (seenMore.has(element) || !isDrawn(element)) continue;
        seenMore.add(element);
        const text = (element.textContent ?? "").trim();
        if (text) more[key].push(text);
        const rect = element.getBoundingClientRect();
        recordedBadges.push({ seat, kind: "more", name: nameOf(element), rect, box: boxOf(rect) });
      }

      // Opponent tabs mark their portrait/letter tile directly.
      for (const element of Array.from(root.querySelectorAll("[data-opponent-tab-tile]"))) {
        addTile(seat, "opponent-tab", element);
      }

      // Split headers mark the identity block only; the tile is its first child beside the name.
      const headers = root.matches('[data-testid^="opponent-seat-header-"]')
        ? [root]
        : Array.from(root.querySelectorAll('[data-testid^="opponent-seat-header-"]'));
      for (const header of headers) {
        const name = header.querySelector("[data-seat-name]");
        if (!name) continue;
        let block: Element = name;
        while (block.parentElement && block.parentElement !== header) block = block.parentElement;
        addTile(seat, "split-header", block.firstElementChild);
      }

      // HUD plates carry the avatar/letter tile as the direct `overflow-hidden` child (PlayerBar uses `.two-mains-avatar`).
      const plates = root.matches("[data-hud-plate]") ? [root] : Array.from(root.querySelectorAll("[data-hud-plate]"));
      for (const plate of plates) {
        const barAvatar = plate.querySelector(".two-mains-avatar");
        if (barAvatar) {
          addTile(seat, "hud-plate", barAvatar);
          continue;
        }
        const avatar = Array.from(plate.children).find((child) => child.classList.contains("overflow-hidden"));
        addTile(seat, "hud-plate", avatar ?? null);
      }
    }

    const tileOverlaps: Array<{
      badgeSeat: number; badge: string; badgeKind: "badge" | "more"; badgeBox: Box;
      tileSeat: number; tileKind: string; tile: string; tileBox: Box;
    }> = [];
    for (const badge of recordedBadges) {
      for (const tile of recordedTiles) {
        if (!(badge.rect.left < tile.rect.right - 0.5 && badge.rect.right > tile.rect.left + 0.5
          && badge.rect.top < tile.rect.bottom - 0.5 && badge.rect.bottom > tile.rect.top + 0.5)) continue;
        tileOverlaps.push({
          badgeSeat: badge.seat, badge: badge.name, badgeKind: badge.kind, badgeBox: badge.box,
          tileSeat: tile.seat, tileKind: tile.kind, tile: tile.name, tileBox: tile.box,
        });
      }
    }
    return { label, badges, more, tiledSeats: new Set(recordedTiles.map((tile) => tile.seat)).size, tileOverlaps };
  }, { label, seats });
}

for (const item of CASES) {
  test.describe(`badges ${item.label}`, () => {
    test.use({ viewport: { width: item.width, height: item.height }, hasTouch: true, isMobile: true });
    test("no badge lies over a portrait or letter tile", async ({ page }) => {
      const seats = Array.from({ length: item.seats }, (_, seat) => seat);
      await openSave(page, JSON.stringify(withBadges(sceneState("board", item.seats), seats, "many")), item.layout);
      await settled(page);
      if (item.largeText) {
        await page.addStyleTag({ content: "html { font-size: 24px; }" });
        await settled(page);
      }
      // Every seat draws badges and has its tile found, or the overlap list would be empty for nothing.
      const drawn = await measureBadges(page, item.label, item.seats);
      expect({
        bare: seats.filter((seat) => drawn.badges[seat] + drawn.more[seat].length === 0),
        tiledSeats: drawn.tiledSeats,
        over: drawn.tileOverlaps.map((over) => `${over.badgeSeat} ${over.badge} on ${over.tileSeat} ${over.tileKind}`),
      }).toEqual({ bare: [], tiledSeats: item.seats, over: [] });
    });
  });
}

/** The Aura badge in the row must advertise the engine's legal copy choice, stay clear of "+N", and
 *  open the player's Enchantments dialog on a real touchscreen tap at its centre. */
async function expectAuraBadgeTaps(page: Page, row: Locator, more: Locator, where: string): Promise<void> {
  const aura = row.getByRole("button", { name: "2 enchantments on this player", exact: true });
  await expect(aura, `${where}: the Aura badge is in the row`).toBeVisible();
  await expect(aura, `${where}: the Aura badge is actionable`).toHaveAttribute("data-actionable", "true");
  await expect(more, `${where}: the +N chip is shown`).toBeVisible();
  const [auraBox, moreBox] = await Promise.all([aura.boundingBox(), more.boundingBox()]);
  expect(auraBox, `${where}: the Aura badge has a box`).not.toBeNull();
  expect(moreBox, `${where}: the +N chip has a box`).not.toBeNull();
  const overlaps = auraBox!.x < moreBox!.x + moreBox!.width - 0.5
    && auraBox!.x + auraBox!.width > moreBox!.x + 0.5
    && auraBox!.y < moreBox!.y + moreBox!.height - 0.5
    && auraBox!.y + auraBox!.height > moreBox!.y + 0.5;
  expect(overlaps, `${where}: the Aura badge box does not overlap the +N chip`).toBe(false);
  const centre = { x: auraBox!.x + auraBox!.width / 2, y: auraBox!.y + auraBox!.height / 2 };
  const hitsAura = await aura.evaluate((badge, { x, y }) => badge.contains(document.elementFromPoint(x, y)), centre);
  expect(hitsAura, `${where}: the Aura badge's centre hits the Aura badge`).toBe(true);
  await page.touchscreen.tap(centre.x, centre.y);
  const cards = page.getByRole("img", { name: "Curse of Bloodletting", exact: true });
  const dialog = page.getByRole("dialog").filter({ has: cards });
  await expect(dialog, `${where}: the Aura dialog opens`).toBeVisible();
  await expect(dialog.getByRole("img", { name: "Curse of Bloodletting", exact: true })).toHaveCount(2);
}

// CR 707.5: Copy Enchantment chooses what to copy as it enters (a CopyTargetChoice). The Aura badge
// is their only battlefield entry point, so it must stay in the row with "+N" up and open the dialog on a tap.
test.describe("an actionable player Aura stays in the row", () => {
  async function openCopyChoice(page: Page): Promise<void> {
    const state = withCopyEnchantmentChoice(withBadges(sceneState("board", 2), [0], "many"), 0, 2);
    await openSave(page, JSON.stringify(state), "auto");
    await settled(page);
  }

  test.describe("phone plate", () => {
    // 390x844 is a phone, so PlayerHud renders the compact HudPlate with its HudBadgeRow.
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    test("keeps the Aura badge in the phone plate and opens the Aura dialog on a touchscreen tap", async ({ page }) => {
      await openCopyChoice(page);
      const hud = page.locator('[data-player-hud="0"]').filter({ visible: true }).first();
      await expect(hud.locator("[data-hud-plate]"), "the own bar is the phone plate").toBeVisible();
      await expect(page.locator("[data-player-bar-layout]")).toHaveCount(0);
      await expectAuraBadgeTaps(page, hud.locator("[data-hud-badges]"), hud.locator('[data-hud-more] [role="button"]'), "phone plate");
    });
  });

  test.describe("phone opponents", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    for (const layout of ["auto", "split"] as const) test(`keeps a choosable Aura reachable for an opponent in ${layout} layout`, async ({ page }) => {
      const state = withCopyEnchantmentChoice(withBadges(sceneState("board", 4), [2], "many"), 2);
      await openSave(page, JSON.stringify(state), layout);
      await settled(page);
      const opponent = layout === "split"
        ? page.getByTestId("opponent-seat-header-2")
        : page.locator('[data-opponent-strip] > button[data-player-hud="2"]');
      await expectAuraBadgeTaps(page, opponent.locator("[data-hud-badges]"), opponent.locator('[data-hud-more] [role="button"]'), layout);
    });
  });
});
