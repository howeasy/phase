/// <reference lib="dom" />
/// <reference lib="es2024.promise" />
// One test per moment-table row and layout: resolve the real card and trigger through the shipped UI,
// then check the picture, translated word, glide and single visible home badge.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

import { resolveMomentScene } from "./bigMomentActions";
import { bigMomentCards, boardState, type Json } from "./bigMomentsState";
import { drawnBadges, startRecording, stopRecording, type Box, type EmblemSample, type FrameSample } from "./momentRecorder";
import {
  expectationOf, MOMENT_ART, MOMENT_ART_URLS, MOMENT_ROWS as ROWS, MOMENT_SCENES, PHONE_OPPONENT_SCENES,
  type MomentExpectation, type MomentScene, type TableRow,
} from "./momentScenes";
import { openSave, savedGame } from "./phoneLayoutState";

// The slowest pace the app offers: the label, fold and glow last twice as long, so frames land on every part.
const ANIMATION_SPEED = 2;
const CUE = "[data-moment-cue], [data-moment-glow], [data-moment-flight]";

const LAYOUTS = [
  { name: "desktop", viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  { name: "phone landscape", viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
] as const;

interface Point { x: number; y: number }

function centerOf(box: Box): Point {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

async function loadScene(page: Page, scene: MomentScene): Promise<void> {
  // The designation pictures preload as the board opens: wait for both sidecars and for the bytes themselves.
  const sidecars = Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/scryfall-data.json"), { timeout: 60_000 }),
    page.waitForResponse((response) => response.url().endsWith("/scryfall-token-images.json"), { timeout: 60_000 }),
  ]);
  await openSave(page, JSON.stringify(scene.state), "auto",
    {
      animationSpeedMultiplier: ANIMATION_SPEED, spellPaymentMode: "auto",
      ...(scene.slot !== 0 ? { followActiveOpponent: false } : {}),
    }, bigMomentCards, MOMENT_ART);
  await sidecars;
  await expect.poll(() => page.evaluate(async (urls) => {
    const loaded = await Promise.all(urls.map((url) => {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      const image = new Image();
      image.onload = () => resolve(image.naturalWidth > 0);
      image.onerror = () => resolve(false);
      image.src = url;
      return promise;
    }));
    return loaded.every(Boolean);
  }, Object.values(MOMENT_ART_URLS)), { timeout: 15_000 }).toBe(true);
  await expect(page.locator(CUE)).toHaveCount(0);
}

function expectPicture(expected: MomentExpectation["picture"], actual: EmblemSample["picture"]): void {
  expect(actual.kind, "the emblem opens on the row's token picture").toBe("image");
  if (actual.kind !== "image") return;
  expect(actual.src).toBe(expected);
  expect(actual.complete, "the token picture is decoded").toBe(true);
  expect(actual.naturalWidth).toBeGreaterThan(0);
}

/** The frame that holds the grown-in label: big emblem and translated word both visible on screen together. */
function labelledFrame(frames: FrameSample[], expected: MomentExpectation): FrameSample {
  const label = frames.find((frame) => frame.cue
    && frame.emblem !== null && frame.emblem.onScreen && frame.emblem.opacity >= 0.9
    && frame.word !== null && frame.word.onScreen && frame.word.opacity >= 0.9);
  expect(label, "the big emblem and its word are visible on screen together").toBeDefined();
  if (!label) throw new Error("no label frame");
  expect(label.word!.text, "the row's translated word").toBe(expected.word);
  expectPicture(expected.picture, label.emblem!.picture);
  return label;
}

function firstSteady(frames: FrameSample[], label: FrameSample, phone = false): number {
  const labelIndex = frames.indexOf(label);
  const steady = frames.findIndex((frame, index) => index >= labelIndex
    && frame.cue && frame.emblem?.onScreen && frame.emblem.opacity >= 0.99
    && (!phone || frame.settled) && frame.word?.onScreen && frame.word.opacity >= 0.9);
  if (phone) expect(steady, "the phone cue completes its entrance before folding").toBeGreaterThanOrEqual(labelIndex);
  return steady < 0 ? labelIndex : steady;
}

function expectPhoneRest(rest: FrameSample, opponent: boolean, viewportWidth: number, relocated = false): void {
  const { plate } = rest;
  expect(plate, "the cue's plate is drawn at rest").not.toBeNull();
  if (!plate) return;
  const emblem = rest.emblem!.box;
  const word = rest.word!.box;
  expect(emblem.width, "the full phone monarch size").toBeCloseTo(72, 0);
  const halfWidth = Math.max(emblem.width, word.width) / 2;
  const center = opponent
    ? Math.max(halfWidth, Math.min(centerOf(plate).x, viewportWidth - halfWidth))
    : centerOf(plate).x;
  if (!relocated) {
    expect(centerOf(emblem).x, "the emblem starts at the plate's center, clamped at the edge for an opponent").toBeCloseTo(center, 0);
    const gap = opponent ? emblem.top - (plate.top + plate.height) : plate.top - (word.top + word.height);
    expect(gap, "the same 12px from the plate toward the table").toBeCloseTo(12, 0);
  }
  expect(centerOf(word).x, "the word shares the emblem's center").toBeCloseTo(centerOf(emblem).x, 0);
  expect(word.top - emblem.top - emblem.height, "the word is below the emblem").toBeCloseTo(8, 0);
  expect(rest.hitsUnderEmblem, "hit testing at the emblem reaches the surface underneath").toBe(true);
}

function expectPhoneHold(frames: FrameSample[], rest: FrameSample, scene: MomentScene, viewportWidth: number, relocated = false): FrameSample[] {
  const start = frames.indexOf(rest);
  const fold = frames.findIndex((frame, index) => index > start && frame.phase === "fold");
  expect(fold, "the cue stays up through the hold and reaches the fold").toBeGreaterThan(start + 1);
  const hold = frames.slice(start, fold);
  expect(hold.at(-1)!.time - rest.time, "clearance is sampled across the hold").toBeGreaterThan(1_200);
  for (const frame of hold) {
    expect(frame.phase, "the label remains mounted throughout the hold").toBe("label");
    expect(frame.emblem?.onScreen && frame.word?.onScreen, "the full cue stays visible through the hold").toBe(true);
    expect(frame.emblem!.opacity).toBeGreaterThanOrEqual(0.99);
    expect(frame.word!.opacity).toBeGreaterThanOrEqual(0.9);
    expectPhoneRest(frame, scene.slot !== 0, viewportWidth, relocated || frame !== rest);
    expect(frame.emblem!.box, "the emblem holds its original box").toEqual(rest.emblem!.box);
    expect(frame.word!.box, "the word holds its original box").toEqual(rest.word!.box);
    if (scene.slot !== 0 && scene.board.seats > 2) {
      expect(frame.opponentTabs, "all opposing tabs are sampled").toHaveLength(scene.board.seats - 1);
      expect(nearestOpponentTab(frame, cueBlock(frame)), "the whole cue block is closest to its owner's tab").toBe(scene.slot);
    }
    // A label may keep its original pocket only while the stack leaves it clear.
    expectRestClear(frame, true, scene.slot !== 0);
  }
  return hold;
}

function expectRestClear(rest: FrameSample, phone: boolean, wholeBlock = false): void {
  expect(rest.pocketSurfaces, "painted surfaces were measured at rest").toBeDefined();
  const cueBoxes = wholeBlock ? [cueBlock(rest)] : [rest.emblem!.box, rest.word!.box];
  const covered = (rest.pocketSurfaces ?? []).filter(({ box }) => cueBoxes.some((ink) => {
    const x = Math.min(box.left + box.width, ink.left + ink.width) - Math.max(box.left, ink.left);
    const y = Math.min(box.top + box.height, ink.top + ink.height) - Math.max(box.top, ink.top);
    return phone ? x > 0 && y > 0 : x > 1 && y > 1;
  }));
  expect(covered, phone ? "the emblem and word clear buttons, priority and life" : "the resting emblem and word clear cards and controls").toEqual([]);
}

function cueBlock(frame: FrameSample): Box {
  const emblem = frame.emblem!.box;
  const word = frame.word!.box;
  const left = Math.min(emblem.left, word.left);
  const top = Math.min(emblem.top, word.top);
  return { left, top, width: Math.max(emblem.left + emblem.width, word.left + word.width) - left,
    height: Math.max(emblem.top + emblem.height, word.top + word.height) - top };
}

function nearestOpponentTab(frame: FrameSample, block: Box): number | undefined {
  const center = centerOf(block);
  return frame.opponentTabs?.reduce<NonNullable<FrameSample["opponentTabs"]>[number] | undefined>(
    (nearest, tab) => !nearest || distance(center, centerOf(tab.box)) < distance(center, centerOf(nearest.box)) ? tab : nearest,
    undefined,
  )?.seat;
}

function expectOpponentStackPocket(frames: FrameSample[], rest: FrameSample, width: number, height: number): void {
  const block = cueBlock(rest);
  expect(block.top).toBeGreaterThanOrEqual(-0.5);
  expect(block.left).toBeGreaterThanOrEqual(-0.5);
  expect(block.top + block.height).toBeLessThanOrEqual(height + 0.5);
  expect(block.left + block.width).toBeLessThanOrEqual(width + 0.5);
  const lock = frames.findIndex(({ opponentPlaced }) => opponentPlaced);
  expect(lock, "the opponent pocket lock was sampled").toBeGreaterThanOrEqual(0);
  // The recorder can run on either side of the layout callback in the lock's animation frame.
  const placement = frames.slice(Math.max(0, lock - 1), lock + 1).filter(({ pocketSurfaces }) => pocketSurfaces);
  expect(placement, "painted obstacles were sampled around the lock").not.toHaveLength(0);
  expect(placement.some(({ stackPanel, pocketSurfaces }) => (!stackPanel || !overlapsBox(stackPanel, block))
    && !pocketSurfaces!.some(({ box, stackControl }) => stackControl && overlapsBox(box, block))),
  "the chosen pocket leaves the stack panel and its controls clear").toBe(true);
}

function expectIncomingFlight(frames: FrameSample[], rest: FrameSample): void {
  const flight = frames.slice(0, frames.indexOf(rest)).flatMap(({ flight }) =>
    flight?.onScreen && flight.opacity > 0.9 ? [centerOf(flight.box)] : []);
  expect(flight.length, "the transfer draws an incoming flight before the label").toBeGreaterThan(1);
  const target = centerOf(rest.emblem!.box);
  expect(distance(flight[0]!, target), "the flight begins away from the resting emblem").toBeGreaterThan(10);
  expect(distance(flight.at(-1)!, target), "the flight reaches the resting emblem").toBeLessThanOrEqual(8);
}

function expectGlide(frames: FrameSample[], expected: MomentExpectation): void {
  const label = labelledFrame(frames, expected);
  const restIndex = firstSteady(frames, label);
  const rest = frames[restIndex]!;
  const restCenter = centerOf(rest.emblem!.box);

  // The emblem's distance to the badge it lands in, frame by frame (the badge may still settle during the hold).
  const glide = frames.slice(restIndex)
    .filter((frame) => frame.cue && frame.emblem !== null && frame.emblem.opacity > 0.5)
    .map((frame) => {
      const center = centerOf(frame.emblem!.box);
      const badge = frame.badge;
      return { frame, center, badge, gap: badge ? distance(center, centerOf(badge.box)) : Number.POSITIVE_INFINITY };
    });
  const arrivedAt = glide.findIndex((item) => item.badge !== null && item.gap <= 3);
  expect(arrivedAt, "the emblem reaches the badge").toBeGreaterThanOrEqual(0);
  if (arrivedAt < 0) return;
  const arrival = glide[arrivedAt]!;
  const arrivalBadge = arrival.badge!;
  const target = centerOf(arrivalBadge.box);
  const badgeSize = Math.max(arrivalBadge.box.height, 20);
  const restBadge = rest.badge;
  expect(restBadge, "the home badge is laid out while the emblem rests").not.toBeNull();
  if (!restBadge) return;
  const restDistance = distance(restCenter, target);
  expect(rest.emblem!.box.width, "the resting emblem is the big one").toBeGreaterThan(badgeSize * 1.5);
  expect(restDistance, "the emblem rests off the badge").toBeGreaterThan(5);
  expect(restBadge.opacity, "the live badge stays visible while the emblem rests").toBeGreaterThan(0.9);
  expect(distance(arrival.center, target), "the emblem lands on the badge's centre").toBeLessThanOrEqual(3);
  expect(Math.abs(arrival.frame.emblem!.box.height - badgeSize), "the emblem lands at the badge's height").toBeLessThanOrEqual(3.5);

  // One straight line to the badge, only toward it, opaque the whole way, crossing the space between.
  const dx = target.x - restCenter.x;
  const dy = target.y - restCenter.y;
  let previous = distance(glide[0]!.center, target);
  for (const item of glide.slice(0, arrivedAt + 1)) {
    const gap = distance(item.center, target);
    const perpendicular = Math.abs((item.center.x - restCenter.x) * dy - (item.center.y - restCenter.y) * dx) / restDistance;
    expect(perpendicular, `glide stays on the line at ${item.frame.time.toFixed(0)}ms`).toBeLessThanOrEqual(2.5);
    expect(gap, `glide only moves toward the badge at ${item.frame.time.toFixed(0)}ms`).toBeLessThanOrEqual(previous + 2);
    expect(item.frame.emblem!.opacity, `glide stays opaque at ${item.frame.time.toFixed(0)}ms`).toBeGreaterThanOrEqual(0.9);
    previous = gap;
  }
  expect(glide.slice(0, arrivedAt).filter((item) => {
    const gap = distance(item.center, target);
    return gap > 3 && gap < restDistance - 3;
  }).length, "the emblem glides through the space between its rest spot and the badge").toBeGreaterThan(0);

  for (const frame of frames.slice(restIndex)) {
    expect(frame.badge?.opacity, `the badge never blinks at ${frame.time.toFixed(0)}ms`).toBeGreaterThan(0.9);
  }
  const last = frames.at(-1)!;
  expect(last.badge, "the badge stays after the cue").not.toBeNull();
  expect(distance(centerOf(last.badge!.box), target), "the badge does not move").toBeLessThanOrEqual(2);
}

/** Afterwards: no cue is left, and the row's home badge is drawn exactly once with the right accessible name. */
async function expectAfterwards(page: Page, frames: FrameSample[], scene: MomentScene, expected: MomentExpectation): Promise<void> {
  await expect(page.locator(CUE)).toHaveCount(0);
  const last = frames.at(-1)!;
  expect(last.cue, "the cue ended").toBe(false);
  expect(last.emblem, "no emblem is left").toBeNull();
  expect(last.word, "no word is left").toBeNull();
  expect(last.glow, "no glow is left").toBeNull();
  expect(last.flight, "no incoming flight is left").toBeNull();
  const { designation, word: ariaLabel } = expected;
  expect(last.badges, `the home badge is drawn once in ${scene.slot}'s HUD`).toBe(1);
  expect(last.unrelatedDesignations, "existing unrelated designations stay drawn").toBe(frames[0]!.unrelatedDesignations);
  const scoped = await drawnBadges(page, `[data-player-hud="${scene.slot}"] [data-designation="${designation}"]`);
  expect(scoped, `${scene.slot}'s home badge after the cue`).toHaveLength(1);
  expect(scoped[0]!.ariaLabel, "the badge's accessible name").toBe(ariaLabel);
  const everywhere = await drawnBadges(page, `[data-designation="${designation}"]`);
  expect(everywhere, "the badge is visible exactly once afterwards").toHaveLength(1);
  expect(everywhere[0]!.ariaLabel, "the one visible badge's accessible name").toBe(ariaLabel);
}

async function runRow(page: Page, row: TableRow, touch: boolean, scene: MomentScene | undefined = MOMENT_SCENES[row.kind]): Promise<void> {
  expect(scene, `a scene that reaches ${row.kind}`).toBeDefined();
  if (!scene) return;
  const expected = expectationOf(row);
  await loadScene(page, scene);
  const inactiveTab = touch && scene.slot > 1 && scene.board.seats > 2;
  if (inactiveTab) {
    await page.locator("[data-opponent-strip] button[data-player-hud='1']").tap();
    await expect(page.getByTestId("player-area-1")).toBeVisible();
    await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
  }
  await startRecording(page, { moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: touch });
  try {
    await page.mouse.move(1, 1);
    await resolveMomentScene(page, scene);
    await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ cue, emblem }) =>
      cue && emblem?.onScreen && emblem.opacity > 0)),
      { message: `${row.kind} draws its label after the scene resolves`, timeout: 15_000 }).toBe(true);
  } catch (error) {
    const frames = await stopRecording(page);
    await test.info().attach("rest anchor when cue did not open", {
      body: JSON.stringify({ board: scene.name, viewport: page.viewportSize(), plate: frames.at(-1)?.plate, frames: frames.length,
        placement: frames.filter((frame) => frame.placementPhase !== null).map(({ time, placementPhase, plate }) => ({ time, placementPhase, plate })),
      }, null, 2),
      contentType: "application/json",
    });
    const state = await savedGame(page).catch(() => undefined);
    if (state) {
      await test.info().attach("engine progress when cue did not open", {
        body: JSON.stringify({
          waitingFor: state.waiting_for.type, monarch: state.monarch, initiative: state.initiative,
        }, null, 2),
        contentType: "application/json",
      });
    }
    throw error;
  }
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(150);
  const frames = await stopRecording(page);
  expect(frames.length, "frames were recorded").toBeGreaterThan(0);
  const rest = frames[firstSteady(frames, labelledFrame(frames, expected), touch)]!;
  try {
    if (touch) {
      const { width, height } = page.viewportSize()!;
      expectPhoneHold(frames, rest, scene, width, scene.slot !== 0);
      if (scene.slot !== 0) expectOpponentStackPocket(frames, rest, width, height);
    } else {
      expectRestClear(rest, false);
    }
    if (scene.incomingFlight) expectIncomingFlight(frames, rest);
  } catch (error) {
    await test.info().attach("cue pocket at rest", { body: JSON.stringify(rest, null, 2), contentType: "application/json" });
    if (scene.incomingFlight) {
      const flight = frames.filter((frame) => frame.flight !== null).map(({ time, flight }) => ({ time, flight }));
      await test.info().attach("incoming flight frames", { body: JSON.stringify(flight, null, 2), contentType: "application/json" });
    }
    throw error;
  }
  expectGlide(frames, expected);
  await expectAfterwards(page, frames, scene, expected);
  if (inactiveTab) await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
}

for (const layout of LAYOUTS) {
  test.describe(`the big moments on a ${layout.name}`, () => {
    test.use({
      actionTimeout: 15_000, viewport: layout.viewport, hasTouch: layout.hasTouch, isMobile: layout.isMobile,
      deviceScaleFactor: layout.deviceScaleFactor,
    });
    for (const row of ROWS) {
      test(`${row.kind}: big emblem, landing, one badge`, async ({ page }) => {
        await runRow(page, row, layout.hasTouch);
      });
    }
    if (layout.name === "phone") {
      for (const scene of PHONE_OPPONENT_SCENES) {
        test(`${scene.name}: opponent emblem and clearance throughout the hold`, async ({ page }) => {
          const row = ROWS.find(({ kind }) => kind === scene.kind);
          if (!row) throw new Error(`missing ${scene.kind} row`);
          await runRow(page, row, true, scene);
        });
      }
    }
  });
}

/** Keep a real spell under the first resolution so the stack stays open when the cue appears. */
function withWaitingSpell(scene: MomentScene): MomentScene {
  const lower = boardState({ seats: scene.board.seats, stack: [0, "grizzly bears"] });
  const [spell] = lower.stack as Json[];
  const source = (lower.objects as Record<string, Json>)[String(spell!.source_id)]!;
  const id = 19;
  return {
    ...scene,
    state: {
      ...scene.state,
      objects: { ...scene.state.objects as Json, [id]: { ...source, id, card_id: id } },
      stack: [
        { ...spell, id, source_id: id, kind: { type: "Spell", data: { ...(spell!.kind as { data: Json }).data, card_id: id } } },
        ...scene.state.stack as Json[],
      ],
    },
  };
}

/** Defer the label's completion while its appearance and the board keep playing. */
async function withHeldLabelCompletion(page: Page, moment: string, action: () => Promise<void>): Promise<void> {
  const release = await page.evaluateHandle((kind) => {
    const animate = Element.prototype.animate;
    const { promise, resolve } = Promise.withResolvers<void>();
    let captured = false;
    Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
      const animation = animate.apply(this, args);
      if (!captured && this.closest(`[data-moment-cue="${kind}"][data-moment-phase="label"]`)
        && (animation.effect?.getTiming().endDelay ?? 0) > 0) {
        captured = true;
        Object.defineProperty(animation, "finished", { value: animation.finished.then(() => promise) });
      }
      return animation;
    };
    return () => {
      Element.prototype.animate = animate;
      resolve();
      return captured;
    };
  }, moment);
  let captured: boolean;
  try {
    await action();
  } finally {
    captured = await release.evaluate((resume) => resume());
    await release.dispose();
  }
  expect(captured, "the label's animation completion was held").toBe(true);
}

function overlapsBox(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && a.left + a.width > b.left
    && a.top < b.top + b.height && a.top + a.height > b.top;
}

async function recordOpponentStackHold(
  page: Page, scene: MomentScene, mode: "blocked" | "clear" | "closed" | "owner-rule" | "owner-range",
): Promise<void> {
  const row = ROWS.find(({ kind }) => kind === scene.kind)!;
  const expected = expectationOf(row);
  const { width, height } = page.viewportSize()!;
  const forceFallback = mode === "owner-rule" && scene.board.seats === 4
    && scene.slot === 3 && width === 390 && height === 844;
  const beyondReach = mode === "owner-range";
  // In landscape keep the live header under the emblem but leave a full block
  // below it on the opponent's side of the bisector with the bottom HUD.
  const shortStack = width > height && (mode === "owner-rule" || mode === "blocked");
  const ownerRule = mode === "owner-rule" || beyondReach;
  await loadScene(page, scene);
  const tab = page.locator(`[data-opponent-strip] button[data-player-hud="${scene.slot}"]`);
  if (scene.board.seats === 4) {
    const other = scene.slot === 1 ? 2 : 1;
    await page.locator(`[data-opponent-strip] button[data-player-hud="${other}"]`).tap();
    await expect(tab).toBeVisible();
    await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
  }
  const panel = page.getByTestId("stack-panel");
  const collapse = panel.getByRole("button", { name: "Collapse stack panel" });
  const swap = panel.getByRole("button", { name: /^Dock stack on the/ });
  await expect(collapse).toBeVisible();
  await expect(swap).toBeVisible();
  if (mode === "closed") {
    await resolveMomentScene(page, { ...scene, followUp: undefined });
    await expect(panel.getByRole("group", { name: scene.followUp })).toBeVisible();
    await collapse.tap();
    const collapsed = panel.getByTestId("stack-collapsed-tab");
    await expect(collapsed).toBeVisible();
    await collapsed.evaluate(async (button) => {
      // The collapsed tab slides to its dock before the cue chooses a spot.
      let previous = button.getBoundingClientRect().left;
      let steady = 0;
      while (steady < 3) {
        await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        const left = button.getBoundingClientRect().left;
        steady = Math.abs(left - previous) < 0.1 ? steady + 1 : 0;
        previous = left;
      }
    });
  } else if (ownerRule) {
    const dock = await tab.evaluate((owner, fillWidth) => {
      const tabs = Array.from(document.querySelectorAll("[data-opponent-strip] button[data-player-hud]"));
      const rightmost = owner === tabs.at(-1);
      const plate = (owner.querySelector("[data-hud-plate]") ?? owner).getBoundingClientRect();
      const left = !fillWidth && rightmost ? innerWidth * 0.39 : 0;
      const width = fillWidth ? innerWidth : innerWidth * 0.61;
      const center = Math.max(36, Math.min(plate.left + plate.width / 2, innerWidth - 36));
      return { left, width, top: plate.bottom, buttonLeft: center - left - 22 };
    }, forceFallback || beyondReach);
    // Keep a real collapse button under the normal emblem. In the right-tab
    // still the panel fills the screen. The range row leaves room well below it.
    const openStack = '[data-flex-zone="stackPanel"]:has([aria-label="Collapse stack panel"])';
    await page.addStyleTag({ content: `
      ${openStack} { left: ${dock.left}px !important; right: auto !important; top: ${dock.top + (shortStack ? 2 : 26)}px !important; }
      ${openStack} [data-stack-panel] {
        width: ${dock.width}px !important;
        height: ${beyondReach ? "180px" : forceFallback ? "100dvh" : shortStack ? "52px" : "72px"} !important;
      }
      /* Widen the geometry without covering the action rail's Resolve button. */
      ${openStack} [data-stack-panel] * { pointer-events: none !important; }
      ${openStack} [aria-label="Collapse stack panel"] {
        position: absolute; top: 0; left: ${dock.buttonLeft}px; pointer-events: auto !important;
      }
    ` });
  } else {
    // Stage the collision using the live panel and the rendered plate.
    const dock = await collapse.evaluate((button, slot) => {
      const seat = document.querySelector(`[data-opponent-strip] button[data-player-hud="${slot}"]`)
        ?? document.querySelector(`[data-player-hud="${slot}"]`)!;
      const plate = (seat.querySelector("[data-hud-plate]") ?? seat).getBoundingClientRect();
      const panel = button.closest("[data-testid='stack-panel']")!.getBoundingClientRect();
      const control = button.getBoundingClientRect();
      const center = Math.max(36, Math.min(plate.left + plate.width / 2, innerWidth - 36));
      return { left: center - (control.left + control.width / 2 - panel.left), bottom: plate.bottom };
    }, scene.slot);
    await page.addStyleTag({ content: `
      [data-flex-zone="stackPanel"]:has([aria-label="Collapse stack panel"]) {
        left: ${dock.left}px !important;
        right: auto !important;
        top: ${dock.bottom + (shortStack ? 2 : mode === "blocked" ? 84 : 160)}px !important;
      }
      ${mode === "blocked" ? `[data-stack-panel]:has([aria-label="Collapse stack panel"]) { height: ${shortStack ? 52 : 64}px !important; }` : ""}
    ` });
  }
  await startRecording(page, { moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: true });
  if (forceFallback || beyondReach) {
    const panelBox = (await panel.boundingBox())!;
    const tabBox = (await tab.boundingBox())!;
    expect(Math.max(panelBox.x, width - panelBox.x - panelBox.width), "no room beside the full-width panel").toBeLessThan(72);
    if (beyondReach) {
      const panelBottom = panelBox.y + panelBox.height;
      expect(panelBottom - (tabBox.y + tabBox.height + 12), "the below-stack opening is outside the cue's reach").toBeGreaterThan(144);
      expect(height - panelBottom, "a far pocket exists below the stack").toBeGreaterThan(108);
    } else {
      expect(height - panelBox.y - panelBox.height, "no room below the staged panel").toBeLessThan(108);
    }

    await resolveMomentScene(page, scene);
    await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ glow }) =>
      glow?.onScreen && glow.opacity > 0)), { message: "the owner's badge flashes" }).toBe(true);
    await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
    await page.waitForTimeout(150);
    const frames = await stopRecording(page);
    expect(frames.every(({ cue, flight }) => !cue && !flight?.onScreen), "no large cue ever covers the stack").toBe(true);
    for (const frame of frames.filter(({ glow }) => glow?.onScreen)) {
      expect(frame.badges, "the badge remains drawn through the flash").toBe(1);
      expect(distance(centerOf(frame.badge!.box), centerOf(frame.glow!.box)), "the flash is on the badge").toBeLessThan(1);
    }
    await expect(panel.locator("[data-stack-count]")).toBeVisible();
    await expect(panel.locator("[data-stack-pile-scroller]")).toBeVisible();
    await collapse.tap();
    await expect(panel.getByTestId("stack-collapsed-tab")).toBeVisible();
    await expectAfterwards(page, frames, scene, expected);
    return;
  }

  const takeStill = width === 390 && height === 844 && (mode === "blocked" || mode === "clear");
  const tapCollapse = mode === "blocked" || ownerRule;
  const recordHold = async () => {
    await resolveMomentScene(page, mode === "closed" ? { ...scene, followUp: undefined } : scene);
    const settled = await page.waitForFunction(() => {
      const frame = window.__momentFrames?.frames.at(-1);
      return frame?.settled && frame.emblem?.onScreen && frame.emblem.opacity >= 0.99
        && frame.word?.onScreen && frame.word.opacity >= 0.99 ? frame : null;
    });
    const frame = ownerRule ? await settled.jsonValue() : null;
    await settled.dispose();
    if (ownerRule) {
      if (!frame) throw new Error("The opponent cue did not settle");
      const block = cueBlock(frame);
      const openPanel = frame.stackPanel;
      const controls = frame.pocketSurfaces?.filter(({ stackControl }) => stackControl);
      if (!openPanel || !controls?.some(({ surface }) => surface === "Collapse stack panel")) {
        throw new Error("The staged open stack was not sampled");
      }
      expect(frame.opponentTabs).toHaveLength(3);
      expect(nearestOpponentTab(frame, block), "the open stack leaves the cue with its owner").toBe(scene.slot);
      const beside = centerOf(openPanel).x >= width / 2
        ? block.left + block.width <= openPanel.left + 0.5
        : block.left >= openPanel.left + openPanel.width - 0.5;
      const below = block.top >= openPanel.top + openPanel.height - 0.5;
      expect(beside || below, "the owner's free spot is beside or below the open stack").toBe(true);
      expect(controls.filter(({ box }) => overlapsBox(box, block)), "the owner's free spot clears stack controls").toEqual([]);
    }
    if (takeStill) {
      const filename = mode === "blocked" ? "still-blocked.png" : "still-normal.png";
      await page.screenshot({ path: test.info().outputPath(filename) });
    }
    if (tapCollapse) {
      await collapse.tap();
      await expect(panel.getByTestId("stack-collapsed-tab")).toBeVisible();
      await expect(page.locator(`[data-moment-cue="${row.kind}"][data-moment-phase="label"]`)).toBeVisible();
    }
  };
  if (takeStill || tapCollapse) await withHeldLabelCompletion(page, row.kind, recordHold);
  else await recordHold();
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  const frames = await stopRecording(page);
  const rest = frames[firstSteady(frames, labelledFrame(frames, expected), true)]!;
  await test.info().attach("chosen opponent pocket", {
    body: JSON.stringify({ width, height, seats: scene.board.seats, mode, ...rest }, null, 2),
    contentType: "application/json",
  });
  const hold = expectPhoneHold(frames, rest, scene, width, mode !== "clear");
  expectOpponentStackPocket(frames, rest, width, height);
  if (scene.incomingFlight) expectIncomingFlight(frames, rest);
  expectGlide(frames, expected);
  if (mode === "closed") {
    expect(rest.pocketSurfaces?.some(({ stackControl }) => stackControl === "collapsed"),
      "the collapsed stack tab was sampled").toBe(true);
    return;
  }
  // Next participates in the geometry checks whenever its clipped box is painted.
  const openHold = hold.find(({ pocketSurfaces }) =>
    pocketSurfaces?.some(({ surface, stackControl }) => stackControl === "button" && surface === "Collapse stack panel")
    && pocketSurfaces.some(({ surface, stackControl }) => stackControl === "button" && /^Dock stack on the/.test(surface)));
  expect(openHold, "swap and collapse are sampled during the open hold").toBeDefined();
  const { plate, emblem, word } = openHold!;
  const halfWidth = Math.max(emblem!.box.width, word!.box.width) / 2;
  const fixedX = Math.max(halfWidth, Math.min(centerOf(plate!).x, width - halfWidth));
  const fixedY = plate!.top + plate!.height + 12;
  const block = cueBlock(openHold!);
  const fixed = { ...block, left: fixedX - block.width / 2, top: fixedY };
  expect(openHold!.pocketSurfaces!.some(({ stackControl, box }) =>
    stackControl && overlapsBox(box, fixed)),
  "a stack control intersects the fixed spot in the blocked scene").toBe(mode === "blocked" || ownerRule);
}

function fourSeatInitiativeAt(slot: number): MomentScene {
  const source = PHONE_OPPONENT_SCENES.find(({ kind, board }) => kind === "initiative" && board.seats === 4)!;
  const board = { ...source.board, stack: [slot, "seasoned dungeoneer"] } satisfies MomentScene["board"];
  return withWaitingSpell({ ...source, slot, board, state: boardState(board) });
}

for (const viewport of [
  { width: 320, height: 720 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 844, height: 390 },
]) {
  test.describe(`opponent phone stack clearance at ${viewport.width}×${viewport.height}`, () => {
    test.use({ actionTimeout: 15_000, viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    for (const scene of PHONE_OPPONENT_SCENES.filter(({ kind }) => kind === "initiative")) {
      test(`${scene.name}: the cue clears the live stack and stays put`, async ({ page }) => {
        const staged = withWaitingSpell(scene);
        await recordOpponentStackHold(page, staged, "blocked");
        if (viewport.width === 390) await recordOpponentStackHold(page, staged, "clear");
      });
      test(`${scene.name}: the cue clears a collapsed stack`, async ({ page }) => {
        await recordOpponentStackHold(page, withWaitingSpell(scene), "closed");
      });
    }
    for (const [index, side] of ["left", "middle", "right"].entries()) {
      test(`the ${side} opponent owns the cue above the open stack`, async ({ page }) => {
        await recordOpponentStackHold(page, fourSeatInitiativeAt(index + 1), "owner-rule");
      });
    }
    if (viewport.width === 390) {
      test("the middle opponent flashes only its badge when the free spot is too far", async ({ page }) => {
        await recordOpponentStackHold(page, fourSeatInitiativeAt(2), "owner-range");
      });
    }
  });
}

test("label sampling settles at the entrance boundary, not the end of the hold", async ({ page }) => {
  await page.setContent(`<div data-moment-cue="monarch" data-moment-phase="label"><span data-moment-word>Monarch</span></div>`);
  const word = page.locator("[data-moment-word]");
  await word.evaluate((node) => {
    const entrance = node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, endDelay: 900, fill: "both" });
    entrance.pause();
  });
  for (const time of [219, 220, 800]) {
    await word.evaluate((node, time) => { node.getAnimations()[0]!.currentTime = time; }, time);
    await startRecording(page, { moment: "monarch", word: "Monarch", slot: 0, designation: "monarch", phone: true });
    expect((await stopRecording(page))[0]?.settled).toBe(time >= 220);
  }
});

test("a dialog opened mid-cue paints above the label and fold", async ({ page }) => {
  const scene = MOMENT_SCENES.monarch!;
  // The player-attached Aura opens a real DialogShell from the HUD without advancing play.
  const { state } = JSON.parse(
    readFileSync(new URL("./auraCopyChoiceControl.state.json", import.meta.url), "utf8"),
  ) as { state: { objects: { "181": Json } } };
  const cards = JSON.parse(readFileSync(new URL("./auraCopyChoiceControl.cards.json", import.meta.url), "utf8")) as Json;
  await openSave(page, JSON.stringify({
    ...scene.state,
    objects: { ...scene.state.objects as Json, 181: state.objects["181"] },
    battlefield: [...scene.state.battlefield as number[], 181],
  }), "auto", { animationSpeedMultiplier: ANIMATION_SPEED }, { ...bigMomentCards, ...cards }, MOMENT_ART);
  const cue = page.locator('[data-moment-cue="monarch"]');
  const dialog = page.getByRole("dialog", { name: "You", exact: true });
  const host = page.locator(".fixed.inset-0.z-40").filter({ has: dialog });
  const layer = (node: Element) => Number(getComputedStyle(node).zIndex);
  await withHeldLabelCompletion(page, scene.kind, async () => {
    await resolveMomentScene(page, scene);
    await expect(cue).toHaveCSS("opacity", "1");
    expect(await cue.evaluate(layer)).toBeGreaterThan(await page.locator("[data-board-grid]").evaluate(layer));
    expect(await cue.evaluate(layer)).toBeLessThan(await page.locator('[data-flex-zone="actionRail"]').evaluate(layer));
    await page.getByRole("button", { name: "1 enchantment on this player", exact: true }).click();
    await expect(dialog).toBeVisible();
    expect(await cue.evaluate(layer)).toBeLessThan(await host.evaluate(layer));
  });
  await expect(cue).toHaveAttribute("data-moment-phase", "fold");
  expect(await cue.evaluate(layer)).toBeLessThan(await host.evaluate(layer));
});

test("a resolving permanent paints above the overlapping board emblem", async ({ page }) => {
  // The trigger can resolve after its own card has landed. Resolve a second real spell
  // during the hold, staging only the collision geometry, not either stacking context.
  const scene = withWaitingSpell(MOMENT_SCENES.monarch!);
  await openSave(page, JSON.stringify(scene.state), "auto", {
    cardAnimationStyle: "classic", animationSpeedMultiplier: ANIMATION_SPEED,
  }, bigMomentCards, MOMENT_ART);
  await withHeldLabelCompletion(page, scene.kind, async () => {
    await resolveMomentScene(page, scene);
    const cue = page.locator('[data-moment-cue="monarch"]');
    await expect(cue).toHaveCSS("opacity", "1");
    const flight = '[data-board-card-flight="resolve-permanent"]:not([data-board-card-still])';
    await expect(page.locator(flight)).toHaveCount(0);
    const center = await cue.locator("[data-moment-emblem]").evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.addStyleTag({ content: `${flight} {
      left: ${center.x}px !important; top: ${center.y}px !important; transform: translate(-50%, -50%) !important;
    }` });
    await startRecording(page, { moment: scene.kind, word: "Monarch", slot: 0, designation: "monarch", phone: false });
    await resolveMomentScene(page, { ...scene, followUp: undefined });
    await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ arrivalLayers }) =>
      arrivalLayers.some(({ overlaps, surface }) => overlaps && surface === "emblem")))).toBe(true);
    const arrivals = (await stopRecording(page)).flatMap(({ arrivalLayers }) => arrivalLayers).filter(({ overlaps }) => overlaps);
    expect(arrivals.length, "a visible card overlaps the cue").toBeGreaterThan(0);
    for (const { cue, card, surface } of arrivals) {
      expect(cue, `the ${surface} stacking context paints below the card portal`).toBeLessThan(card);
    }
  });
});

test("arrival sampling checks the visible transfer portal with and without overlap", async ({ page }) => {
  await page.setContent(`
    <div style="position:fixed; inset:0; z-index:46">
      <div data-board-card-flight="resolve-permanent" style="position:absolute; left:60px; top:20px; width:40px; height:40px; background:blue"></div>
    </div>
    <div style="position:fixed; inset:0; z-index:39">
      <div data-moment-flight="monarch" style="position:absolute; left:20px; top:20px; width:40px; height:40px; background:gold"></div>
    </div>
  `);
  const spec = { moment: "monarch", word: "Monarch", slot: 1, designation: "monarch", phone: false };
  const sampleArrival = async () => {
    await startRecording(page, spec);
    return (await stopRecording(page))[0]?.arrivalLayers;
  };
  expect(await sampleArrival()).toEqual([{ cue: 39, card: 46, surface: "transfer", overlaps: false }]);
  const flight = page.locator("[data-moment-flight]");
  await flight.evaluate((node) => { node.style.left = "40px"; });
  expect(await sampleArrival()).toEqual([{ cue: 39, card: 46, surface: "transfer", overlaps: true }]);
  await flight.evaluate((node) => { node.style.visibility = "hidden"; });
  expect(await sampleArrival()).toEqual([]);
});

test("arrival sampling records the visible emblem and word independently", async ({ page }) => {
  await page.setContent(`
    <div style="position:fixed; inset:0; z-index:46">
      <div data-board-card-flight="resolve-permanent" style="position:absolute; left:60px; top:20px; width:40px; height:40px; background:blue"></div>
    </div>
    <div id="root">
      <div data-game-board-column style="position:relative; contain:paint; height:120px; z-index:39">
        <div data-moment-cue="monarch" style="position:fixed; inset:0; z-index:99">
          <span data-moment-emblem style="position:absolute; left:40px; top:20px; width:40px; height:40px; background:gold"></span>
          <span data-moment-word style="position:absolute; left:80px; top:20px; opacity:0">Monarch</span>
        </div>
      </div>
    </div>
  `);
  const spec = { moment: "monarch", word: "Monarch", slot: 0, designation: "monarch", phone: false };
  const sampleArrival = async () => {
    await startRecording(page, spec);
    return (await stopRecording(page))[0]?.arrivalLayers;
  };
  expect(await sampleArrival()).toEqual([{ cue: 39, card: 46, surface: "emblem", overlaps: true }]);
  await page.locator("[data-moment-word]").evaluate((node) => { node.style.opacity = "1"; });
  expect(await sampleArrival()).toEqual([
    { cue: 39, card: 46, surface: "emblem", overlaps: true },
    { cue: 39, card: 46, surface: "word", overlaps: true },
  ]);
});

test("every row of the moment table has a scene", () => {
  expect(ROWS.length, "the moment table has rows").toBeGreaterThan(0);
  const scenes: Partial<Record<string, MomentScene>> = MOMENT_SCENES;
  expect(ROWS.filter((row) => scenes[row.kind] === undefined).map((row) => row.kind), "rows with no scene").toEqual([]);
  expect(Object.keys(MOMENT_SCENES).filter((kind) => !ROWS.some((row) => row.kind === kind)), "scenes with no table row").toEqual([]);
  for (const row of ROWS) {
    const scene = scenes[row.kind];
    if (!scene) continue;
    expect(scene.kind, `${row.kind}'s scene reaches its own row`).toBe(row.kind);
    expect(expectationOf(row).word.length, `${row.kind}'s word and picture resolve`).toBeGreaterThan(0);
  }
});
