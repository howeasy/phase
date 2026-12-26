/// <reference lib="dom" />
// One test per row of client/src/animation/momentTable.ts, on a desktop and a phone: the row's real card is cast,
// resolved or activated through the UI in the real engine; the big emblem opens with the row's picture and English
// word; then it lands in its home badge (a row with no badge fades in place; the plain speed step only glows the
// existing badge); and afterwards the home badge is drawn exactly once. A row added to the table with no scene fails.
import { expect, test, type Page } from "@playwright/test";

import { prepareScene, resolveMomentScene } from "./bigMomentActions";
import { bigMomentCards, boardState, type Json } from "./bigMomentsState";
import { drawnBadges, startRecording, stopRecording, type Box, type EmblemSample, type FrameSample } from "./momentRecorder";
import {
  expectationOf, MOMENT_ART, MOMENT_ART_URLS, MOMENT_SCENES, PHONE_OPPONENT_SCENES, readMomentTable,
  type MomentExpectation, type MomentScene, type TableRow,
} from "./momentScenes";
import { openSave, savedGame } from "./phoneLayoutState";

// The slowest pace the app offers: the label, fold and glow last twice as long, so frames land on every part.
const ANIMATION_SPEED = 2;
const ROWS = readMomentTable();
const CUE = "[data-moment-cue], [data-moment-glow], [data-moment-flight]";

const LAYOUTS = [
  { name: "desktop", viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
] as const;

interface Point { x: number; y: number }

function centerOf(box: Box): Point {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

async function loadScene(page: Page, scene: MomentScene, { checkArt = true } = {}): Promise<void> {
  // The designation pictures preload as the board opens: wait for both sidecars and for the bytes themselves.
  const sidecars = checkArt ? Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/scryfall-data.json"), { timeout: 60_000 }),
    page.waitForResponse((response) => response.url().endsWith("/scryfall-token-images.json"), { timeout: 60_000 }),
  ]) : null;
  await openSave(page, JSON.stringify(scene.state), "auto",
    {
      animationSpeedMultiplier: checkArt ? ANIMATION_SPEED : 1, spellPaymentMode: "auto",
      ...(scene.slot !== "table" && scene.slot !== 0 ? { followActiveOpponent: false } : {}),
    }, bigMomentCards, MOMENT_ART);
  if (sidecars) {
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
  }
  await expect(page.locator(CUE)).toHaveCount(0);
}

function expectPicture(expected: MomentExpectation["picture"], actual: EmblemSample["picture"]): void {
  if (expected.kind === "image") {
    expect(actual.kind, "the emblem opens on the row's token picture").toBe("image");
    if (actual.kind !== "image") return;
    expect(actual.src).toBe(expected.src);
    expect(actual.complete, "the token picture is decoded").toBe(true);
    expect(actual.naturalWidth).toBeGreaterThan(0);
  } else {
    expect(actual, "the emblem opens on the row's glyph").toEqual({ kind: "glyph", glyph: expected.glyph });
  }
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
    expect(centerOf(emblem).x, "the emblem follows the plate's center, clamped at the edge for an opponent").toBeCloseTo(center, 0);
    const gap = opponent ? emblem.top - (plate.top + plate.height) : plate.top - (word.top + word.height);
    expect(gap, "the same 12px from the plate toward the table").toBeCloseTo(12, 0);
  }
  expect(centerOf(word).x, "the word shares the emblem's center").toBeCloseTo(center, 0);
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
    expectPhoneRest(frame, scene.slot !== 0, viewportWidth, relocated);
    if (scene.slot !== 0) {
      expect(frame.emblem!.box, "the opponent emblem holds its original box").toEqual(rest.emblem!.box);
      expect(frame.word!.box, "the opponent word holds its original box").toEqual(rest.word!.box);
    }
    expectRestClear(frame, true);
  }
  return hold;
}

function expectTableRest(rest: FrameSample, phone: boolean): void {
  const { handStrip } = rest;
  expect(handStrip, "the hand strip is drawn at rest").not.toBeNull();
  if (!handStrip) return;
  const emblem = rest.emblem!.box;
  const word = rest.word!.box;
  const left = Math.min(emblem.left, word.left);
  const right = Math.max(emblem.left + emblem.width, word.left + word.width);
  const bottom = Math.max(emblem.top + emblem.height, word.top + word.height);
  expect((left + right) / 2, "the label is centered on the hand strip").toBeCloseTo(centerOf(handStrip).x, 0);
  expect(handStrip.top - bottom, "the label stands above the hand strip").toBeCloseTo(phone ? 16 : 66, 0);
}

function expectRestClear(rest: FrameSample, phone: boolean): void {
  expect(rest.pocketSurfaces, "painted surfaces were measured at rest").toBeDefined();
  const covered = (rest.pocketSurfaces ?? []).filter(({ box }) => [rest.emblem!.box, rest.word!.box].some((ink) => {
    const x = Math.min(box.left + box.width, ink.left + ink.width) - Math.max(box.left, ink.left);
    const y = Math.min(box.top + box.height, ink.top + ink.height) - Math.max(box.top, ink.top);
    return phone ? x > 0 && y > 0 : x > 1 && y > 1;
  }));
  expect(covered, phone ? "the emblem and word clear buttons, priority and life" : "the resting emblem and word clear cards and controls").toEqual([]);
}

function expectDesktopRingHold(frames: FrameSample[], rest: FrameSample): void {
  const start = frames.indexOf(rest);
  const fold = frames.findIndex((frame, index) => index > start && frame.phase === "fold");
  expect(fold, "the Ring has a sampled hold before its fold").toBeGreaterThan(start + 1);
  for (const frame of frames.slice(start, fold)) {
    expect(frame.phase, "the Ring stays in the label phase throughout its hold").toBe("label");
    expect(frame.plate, "the Ring has a plate beside its pocket").not.toBeNull();
    expect(frame.emblem?.onScreen && frame.word?.onScreen, "the Ring and its word stay on screen").toBe(true);
    for (const { box } of [frame.emblem!, frame.word!]) {
      const plate = frame.plate!;
      expect(box.left >= plate.left + plate.width || box.left + box.width <= plate.left
        || box.top >= plate.top + plate.height || box.top + box.height <= plate.top,
      "the resting Ring stays beside the plate").toBe(true);
    }
    expectRestClear(frame, false);
  }
}

async function tapThroughCityBlessing(page: Page): Promise<void> {
  const name = "Keywords of Twilight Prophet";
  const marker = page.getByRole("button", { name, exact: true });
  const cue = page.locator('[data-moment-cue="cityBlessing"][data-moment-phase="label"]');
  await expect(cue).toBeVisible();
  const overlap = () => marker.evaluate((button) => {
    const label = document.querySelector('[data-moment-cue="cityBlessing"][data-moment-phase="label"]');
    if (!label || Number(getComputedStyle(label).opacity) < 0.9) return null;
    const trigger = button.getBoundingClientRect();
    for (const ink of Array.from(label.querySelectorAll("[data-moment-emblem], [data-moment-word]"))) {
      const bounds = ink.getBoundingClientRect();
      const left = Math.max(trigger.left, bounds.left);
      const right = Math.min(trigger.right, bounds.right);
      const top = Math.max(trigger.top, bounds.top);
      const bottom = Math.min(trigger.bottom, bounds.bottom);
      if (left < right && top < bottom) return { x: (left + right) / 2, y: (top + bottom) / 2 };
    }
    return null;
  });
  const tap: { point: Point | null } = { point: null };
  await expect.poll(async () => {
    tap.point = await overlap();
    return tap.point;
  }, { message: "the visible cue lies over the keyword button at the tap point", timeout: 1_500 }).not.toBeNull();
  if (tap.point === null) throw new Error("No tap point in the cue and keyword button overlap");
  await page.touchscreen.tap(tap.point.x, tap.point.y);
  await expect(page.getByRole("dialog", { name, exact: true })).toBeVisible();
  await expect(cue, "the keyword details opened during the label hold").toBeVisible();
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
  if (expected.badgeNew) expect(restBadge.opacity, "a new badge waits hidden while the emblem rests").toBeLessThanOrEqual(0.1);
  else expect(restBadge.opacity, "a badge the seat already had stays while the emblem rests").toBeGreaterThan(0.9);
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

  // A new badge is only revealed under the landed emblem, never apart from it.
  if (expected.badgeNew) {
    for (const frame of frames.slice(restIndex)) {
      if (!frame.cue || !frame.emblem || !frame.badge) continue;
      if (frame.emblem.opacity <= 0.5 || frame.badge.opacity <= 0.5) continue;
      expect(distance(centerOf(frame.emblem.box), centerOf(frame.badge.box)), `one symbol at ${frame.time.toFixed(0)}ms`).toBeLessThanOrEqual(3);
    }
  }
  const last = frames.at(-1)!;
  expect(last.badge, "the badge stays after the cue").not.toBeNull();
  expect(distance(centerOf(last.badge!.box), target), "the badge does not move").toBeLessThanOrEqual(2);
}

/** A row with no home badge: the emblem fades out where it stands and no designation appears. */
function expectFade(frames: FrameSample[], expected: MomentExpectation): void {
  const label = labelledFrame(frames, expected);
  const from = firstSteady(frames, label);
  const restCenter = centerOf(frames[from]!.emblem!.box);
  const fading = frames.slice(from).filter((frame) => frame.cue && frame.emblem !== null);
  for (const frame of fading) {
    expect(distance(centerOf(frame.emblem!.box), restCenter), `fades in place at ${frame.time.toFixed(0)}ms`).toBeLessThanOrEqual(1.5);
  }
  expect(Math.min(...fading.map((frame) => frame.emblem!.opacity)), "the emblem fades out").toBeLessThanOrEqual(0.1);
  const words = frames.slice(from).filter((frame) => frame.cue).map((frame) => frame.word?.opacity ?? 0);
  expect(Math.min(...words), "the word fades out").toBeLessThanOrEqual(0.1);
  expect(frames.every((frame) => frame.designations === frames[0]!.designations), "a row with no home badge adds no designation badge").toBe(true);
}

/** The plain speed step: no big emblem or word, only a ring of light on the badge the seat already has. */
function expectGlow(frames: FrameSample[], expected: MomentExpectation): void {
  expect(expected.landing, "the plain speed step is the glow row").toBe("glow");
  expect(frames.every((frame) => !frame.cue), "the plain speed step shows no big emblem").toBe(true);
  expect(frames.every((frame) => frame.emblem === null && frame.word === null), "the plain speed step shows no emblem or word").toBe(true);
  const last = frames.at(-1)!;
  const badge = last.badge;
  expect(badge, "the speed badge is laid out").not.toBeNull();
  if (!badge) return;
  const target = centerOf(badge.box);
  const glowing = frames.filter((frame) => frame.glow !== null && frame.glow.opacity > 0.2);
  expect(glowing.length, "the badge glows").toBeGreaterThan(0);
  for (const frame of glowing) {
    expect(distance(centerOf(frame.glow!.box), target), `the glow sits on the badge at ${frame.time.toFixed(0)}ms`).toBeLessThanOrEqual(3);
    expect(frame.badges, `the badge stays visible while it glows at ${frame.time.toFixed(0)}ms`).toBe(1);
  }
  expect(Math.max(...glowing.map((frame) => frame.glow!.opacity)), "the glow lights up").toBeGreaterThan(0.5);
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
  const designation = expected.designation;
  const ariaLabel = expected.badgeAriaLabel;
  if (designation === null || ariaLabel === null) {
    expect(last.designations, "a row with no home badge leaves the original badge count").toBe(frames[0]!.designations);
    return;
  }
  expect(last.badges, `the home badge is drawn once in ${scene.slot}'s HUD`).toBe(1);
  expect(last.unrelatedDesignations, "existing unrelated designations stay drawn").toBe(frames[0]!.unrelatedDesignations);
  const scope = scene.slot === "table"
    ? `[data-designation="${designation}"]`
    : `[data-player-hud="${scene.slot}"] [data-designation="${designation}"]`;
  const scoped = await drawnBadges(page, scope);
  expect(scoped, `${scene.slot}'s home badge after the cue`).toHaveLength(1);
  expect(scoped[0]!.ariaLabel, "the badge's accessible name").toBe(ariaLabel);
  const everywhere = await drawnBadges(page, `[data-designation="${designation}"]`);
  expect(everywhere, "the badge is visible exactly once afterwards").toHaveLength(1);
  expect(everywhere[0]!.ariaLabel, "the one visible badge's accessible name").toBe(ariaLabel);
}

async function runRow(page: Page, row: TableRow, touch: boolean, scene: MomentScene | undefined = MOMENT_SCENES[row.kind]): Promise<void> {
  expect(scene, `a scene that reaches ${row.kind}`).toBeDefined();
  if (!scene) return;
  const expected = expectationOf(scene, row);
  await loadScene(page, scene);
  const inactiveTab = touch && scene.slot !== "table" && scene.slot !== 0 && scene.board.seats === 4;
  if (inactiveTab) {
    await page.locator("[data-opponent-strip] button[data-player-hud='1']").tap();
    await expect(page.getByTestId("player-area-1")).toBeVisible();
    await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
  }
  await startRecording(page, { moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: touch });
  try {
    await prepareScene(page, scene.board, touch);
    await resolveMomentScene(page, scene);
    await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ cue, emblem, glow }) =>
      (cue && emblem?.onScreen && emblem.opacity > 0) || (glow?.onScreen && glow.opacity > 0))),
      { message: `${row.kind} draws its label or glow after the scene resolves`, timeout: 15_000 }).toBe(true);
  } catch (error) {
    const frames = await stopRecording(page);
    await test.info().attach("rest anchor when cue did not open", {
      body: JSON.stringify({ board: scene.name, viewport: page.viewportSize(), plate: frames.at(-1)?.plate,
        handStrip: frames.at(-1)?.handStrip, frames: frames.length,
        placement: frames.filter((frame) => frame.placementPhase !== null).map(({ time, placementPhase, plate }) => ({ time, placementPhase, plate })),
      }, null, 2),
      contentType: "application/json",
    });
    const state = await savedGame(page).catch(() => undefined);
    if (state) {
      await test.info().attach("engine progress when cue did not open", {
        body: JSON.stringify({
          waitingFor: state.waiting_for.type, dayNight: state.day_night, enduringStory: state.enduring_story,
          monarch: state.monarch, initiative: state.initiative, ringLevels: state.ring_level,
          players: state.players.map(({ id, life, speed }) => ({ id, life, speed })),
        }, null, 2),
        contentType: "application/json",
      });
    }
    throw error;
  }
  if (touch && row.kind === "cityBlessing") await tapThroughCityBlessing(page);
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(150);
  const frames = await stopRecording(page);
  expect(frames.length, "frames were recorded").toBeGreaterThan(0);
  const arrivals = frames.flatMap(({ arrivalLayers }) => arrivalLayers);
  if (row.kind === "dungeonCompleted") {
    expect(arrivals.some(({ surface }) => surface === "emblem" || surface === "word"),
      "Grizzly Bears overlaps the visible Dungeon Completed emblem or word").toBe(true);
  }
  for (const { cue, card, surface } of arrivals) {
    expect(cue, `the ${surface} paints above the arriving card where they overlap`).toBeGreaterThan(card);
  }
  if (expected.landing !== "glow") {
    const rest = frames[firstSteady(frames, labelledFrame(frames, expected), touch && scene.slot !== "table")]!;
    try {
      if (scene.slot === "table") expectTableRest(rest, touch);
      else {
        if (touch) expectPhoneHold(frames, rest, scene, page.viewportSize()!.width, scene.slot !== 0);
        else if (row.kind === "ringTemptsYou") expectDesktopRingHold(frames, rest);
        else expectRestClear(rest, false);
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
  }
  if (expected.landing === "glow") expectGlow(frames, expected);
  else if (expected.landing === "fade") expectFade(frames, expected);
  else expectGlide(frames, expected);
  await expectAfterwards(page, frames, scene, expected);
  if (inactiveTab) await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);

  if (row.kind === "ringTemptsYou") {
    await expect.poll(async () => {
      const state = await savedGame(page);
      return { library: state.players.find((player) => player.id === 0)?.library.length, ring: state.ring_level?.["0"] };
    }, { message: "Birthday Escape drew one card and the Ring really tempted seat 0" }).toEqual({ library: 5, ring: 1 });
  }
  if (scene.badgeValue !== undefined) {
    const opponentLife = scene.board.play === "lightning bolt" ? 17 : 20;
    await expect.poll(async () => {
      const state = await savedGame(page);
      const opponent = state.players.find((player) => player.id === 1);
      const speed = state.players.find((player) => player.id === 0)?.speed;
      return { life: opponent?.life, eliminated: opponent?.is_eliminated, speed };
    }, { message: "seat 1 survived and seat 0 reached the expected speed" })
      .toEqual({ life: opponentLife, eliminated: false, speed: scene.badgeValue });
  }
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
    const stressMoment = layout.hasTouch ? "speedStarted" : "cityBlessing";
    test.describe(`placement stress: ${stressMoment}`, () => {
      test.describe.configure({ retries: 0 });
      for (let attempt = 1; attempt <= 20; attempt += 1) {
        test(`draws the emblem and word after resolving the spell (${attempt}/20)`, async ({ page }) => {
          const scene = MOMENT_SCENES[stressMoment]!;
          await loadScene(page, scene, { checkArt: false });
          await Promise.all([
            page.waitForFunction((moment) => {
              const cue = document.querySelector(`[data-moment-cue="${moment}"][data-moment-phase="label"]`);
              if (!cue || !cue.getClientRects().length) return false;
              const style = getComputedStyle(cue);
              if (style.visibility !== "visible" || Number(style.opacity) <= 0) return false;
              return ["[data-moment-emblem]", "[data-moment-word]"].every((selector) => {
                const part = cue.querySelector(selector);
                if (!part) return false;
                const box = part.getBoundingClientRect();
                return box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0
                  && box.right <= innerWidth && box.bottom <= innerHeight;
              });
            }, stressMoment, { timeout: 15_000 }),
            resolveMomentScene(page, scene),
          ]);
        });
      }
    });
    if (layout.hasTouch) {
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

/** Keep a real spell under the initiative trigger so the stack stays open throughout the cue. */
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

function overlapsBox(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && a.left + a.width > b.left
    && a.top < b.top + b.height && a.top + a.height > b.top;
}

async function recordOpponentStackHold(page: Page, scene: MomentScene, blocked: boolean): Promise<void> {
  const row = ROWS.find(({ kind }) => kind === scene.kind)!;
  const expected = expectationOf(scene, row);
  const { width, height } = page.viewportSize()!;
  await loadScene(page, scene);
  const tab = page.locator(`[data-opponent-strip] button[data-player-hud="${scene.slot}"]`);
  if (scene.board.seats === 4) {
    await page.locator("[data-opponent-strip] button[data-player-hud='1']").tap();
    await expect(tab).toBeVisible();
    await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
  }
  const panel = page.getByTestId("stack-panel");
  const collapse = panel.getByRole("button", { name: "Collapse stack panel" });
  const swap = panel.getByRole("button", { name: /^Dock stack on the/ });
  const next = panel.getByTestId("stack-next-badge");
  await expect(collapse).toBeVisible();
  await expect(swap).toBeVisible();
  await expect(next).toBeVisible();
  // Stage the collision at both sizes using the live panel and the rendered plate.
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
      top: ${dock.bottom + (blocked ? 84 : 160)}px !important;
    }
  ` });
  await startRecording(page, { moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: true });
  await resolveMomentScene(page, scene);
  const cue = page.locator(`[data-moment-cue="${row.kind}"][data-moment-phase="label"]`);
  await page.waitForFunction(() => {
    const frame = window.__momentFrames?.frames.at(-1);
    return frame?.settled && frame.emblem?.onScreen && frame.word?.onScreen;
  });
  await expect(next).toBeVisible();
  if (width === 390 && height === 844) {
    await test.info().attach(blocked ? "still-blocked" : "still-normal", {
      body: await page.screenshot(),
      contentType: "image/png",
    });
    await expect(cue).toBeVisible();
  }
  if (blocked) {
    const button = (await collapse.boundingBox())!;
    await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
    await expect(panel.getByTestId("stack-collapsed-tab")).toBeVisible();
    await expect(cue).toBeVisible();
  }
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  const frames = await stopRecording(page);
  const rest = frames[firstSteady(frames, labelledFrame(frames, expected), true)]!;
  const hold = expectPhoneHold(frames, rest, scene, width, blocked);
  const openHold = hold.find(({ pocketSurfaces }) =>
    pocketSurfaces?.some(({ surface, stackControl }) => stackControl === "button" && surface === "Collapse stack panel")
    && pocketSurfaces.some(({ surface, stackControl }) => stackControl === "button" && /^Dock stack on the/.test(surface))
    && pocketSurfaces.some(({ stackControl }) => stackControl === "next"));
  expect(openHold, "swap, collapse and Next are sampled during the hold").toBeDefined();
  const { plate, emblem, word } = openHold!;
  const halfWidth = Math.max(emblem!.box.width, word!.box.width) / 2;
  const fixedX = Math.max(halfWidth, Math.min(centerOf(plate!).x, width - halfWidth));
  const fixedY = plate!.top + plate!.height + 12;
  const fixedEmblem = { ...emblem!.box, left: fixedX - emblem!.box.width / 2, top: fixedY };
  const fixedWord = { ...word!.box, left: fixedX - word!.box.width / 2, top: fixedY + emblem!.box.height + 8 };
  expect(openHold!.pocketSurfaces!.some(({ stackControl, box }) =>
    stackControl && (overlapsBox(box, fixedEmblem) || overlapsBox(box, fixedWord))),
  "a stack control intersects the fixed spot in the blocked scene").toBe(blocked);
  if (blocked) {
    expect(emblem!.box).not.toEqual(fixedEmblem);
  }
}

for (const viewport of [{ width: 320, height: 720 }, { width: 390, height: 844 }]) {
  test.describe(`opponent phone stack clearance at ${viewport.width}px`, () => {
    test.use({ actionTimeout: 15_000, viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    for (const scene of PHONE_OPPONENT_SCENES.filter(({ kind }) => kind === "initiative")) {
      test(`${scene.name}: the cue clears the live stack and stays put`, async ({ page }) => {
        const staged = withWaitingSpell(scene);
        await recordOpponentStackHold(page, staged, true);
        if (viewport.width === 390) await recordOpponentStackHold(page, staged, false);
      });
    }
  });
}

test.describe("daybreak beside The Celestus's trigger on a 1920×1080 desktop", () => {
  test.use({ viewport: { width: 1920, height: 1080 }, hasTouch: false, isMobile: false, deviceScaleFactor: 2 });

  test("day breaks at the hand strip", async ({ page }) => {
    const day = ROWS.find((row) => row.kind === "day");
    if (!day) throw new Error("missing day row");
    await runRow(page, day, false);
    await expect(page.getByTestId("stack-panel").getByRole("group", { name: /^The Celestus, Triggered ability$/i })).toBeVisible();
  });
});

test("arrival sampling checks the transfer portal only where its visible flight overlaps the card", async ({ page }) => {
  await page.setContent(`
    <div style="position:fixed; inset:0; z-index:46">
      <div data-board-card-flight="resolve-permanent" style="position:absolute; left:60px; top:20px; width:40px; height:40px; background:blue"></div>
    </div>
    <div style="position:fixed; inset:0; z-index:47">
      <div data-moment-flight="monarch" style="position:absolute; left:20px; top:20px; width:40px; height:40px; background:gold"></div>
    </div>
  `);
  const spec = { moment: "monarch", word: "Monarch", slot: 1, designation: "monarch", phone: false };
  const sampleArrival = async () => {
    await startRecording(page, spec);
    return (await stopRecording(page))[0]?.arrivalLayers;
  };
  expect(await sampleArrival()).toEqual([]);
  const flight = page.locator("[data-moment-flight]");
  await flight.evaluate((node) => { node.style.left = "40px"; });
  expect(await sampleArrival()).toEqual([{ cue: 47, card: 46, surface: "transfer" }]);
  await flight.evaluate((node) => { node.style.visibility = "hidden"; });
  expect(await sampleArrival()).toEqual([]);
});

test("arrival sampling records the visible emblem and word independently", async ({ page }) => {
  await page.setContent(`
    <div style="position:fixed; inset:0; z-index:46">
      <div data-board-card-flight="resolve-permanent" style="position:absolute; left:60px; top:20px; width:40px; height:40px; background:blue"></div>
    </div>
    <div data-moment-cue="dungeonCompleted" style="position:fixed; inset:0; z-index:47">
      <span data-moment-emblem style="position:absolute; left:40px; top:20px; width:40px; height:40px; background:gold"></span>
      <span data-moment-word style="position:absolute; left:80px; top:20px; opacity:0">Dungeon Completed</span>
    </div>
  `);
  const spec = { moment: "dungeonCompleted", word: "Dungeon Completed", slot: 0, designation: null, phone: false };
  const sampleArrival = async () => {
    await startRecording(page, spec);
    return (await stopRecording(page))[0]?.arrivalLayers;
  };
  expect(await sampleArrival()).toEqual([{ cue: 47, card: 46, surface: "emblem" }]);
  await page.locator("[data-moment-word]").evaluate((node) => { node.style.opacity = "1"; });
  expect(await sampleArrival()).toEqual([
    { cue: 47, card: 46, surface: "emblem" },
    { cue: 47, card: 46, surface: "word" },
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
    if (row.token) expect(typeof MOMENT_ART_URLS[row.token], `token art mock for ${row.kind}`).toBe("string");
    if (row.kind === "ringTemptsYou") expect(scene.level, "the Ring's level").toBeGreaterThan(0);
    if (row.designation === "speed") expect(scene.badgeValue, "the speed the badge shows").toBeGreaterThan(0);
    expect(expectationOf(scene, row).word.length, `${row.kind}'s word and picture resolve`).toBeGreaterThan(0);
    // Day and night belong to the table; every other row's cue is a seat's.
    expect(scene.slot === "table", `${row.kind} lands on ${row.designation === "dayNight" ? "the table" : "a seat"}`)
      .toBe(row.designation === "dayNight");
  }
});
