/// <reference lib="dom" />
/// <reference lib="es2024.promise" />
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

async function loadScene(page: Page, scene: MomentScene, { checkArt = true, classicFlights = false } = {}): Promise<void> {
  // The designation pictures preload as the board opens: wait for both sidecars and for the bytes themselves.
  const sidecars = checkArt ? Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/scryfall-data.json"), { timeout: 60_000 }),
    page.waitForResponse((response) => response.url().endsWith("/scryfall-token-images.json"), { timeout: 60_000 }),
  ]) : null;
  await openSave(page, JSON.stringify(scene.state), "auto",
    {
      animationSpeedMultiplier: checkArt ? ANIMATION_SPEED : 1, spellPaymentMode: "auto",
      ...(classicFlights ? { cardAnimationStyle: "classic" } : {}),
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
    expect(centerOf(emblem).x, "the emblem follows the plate's center, clamped at the edge for an opponent").toBeCloseTo(center, 0);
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
    expectPhoneRest(frame, scene.slot !== 0, viewportWidth, relocated);
    if (scene.slot !== 0) {
      expect(frame.emblem!.box, "the opponent emblem holds its original box").toEqual(rest.emblem!.box);
      expect(frame.word!.box, "the opponent word holds its original box").toEqual(rest.word!.box);
      if (scene.board.seats > 2) {
        expect(frame.opponentTabs, "all opposing tabs are sampled").toHaveLength(scene.board.seats - 1);
        expect(nearestOpponentTab(frame, cueBlock(frame)), "the whole cue block is closest to its owner's tab").toBe(scene.slot);
      }
    }
    // An opponent's pocket is locked before the hold. Stack changes during it cannot move the cue.
    expectRestClear(frame, true, scene.slot !== 0);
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

function expectRestClear(rest: FrameSample, phone: boolean, allowStack = false): void {
  expect(rest.pocketSurfaces, "painted surfaces were measured at rest").toBeDefined();
  const cueBoxes = allowStack ? [cueBlock(rest)] : [rest.emblem!.box, rest.word!.box];
  const covered = (rest.pocketSurfaces ?? []).filter(({ box, stackControl }) => !(allowStack && stackControl)
    && cueBoxes.some((ink) => {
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

function normalOpponentPocket(frame: FrameSample, block: Box, width: number): Box {
  const plate = frame.plate!;
  return { ...block, left: Math.max(0, Math.min(centerOf(plate).x - block.width / 2, width - block.width)),
    top: plate.top + plate.height + 12 };
}

/** A stack overlap is legal when no clear pocket is near enough to the normal spot. */
function expectOpponentStackPocket(frames: FrameSample[], rest: FrameSample, width: number, height: number, seat: number | "table"): void {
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
  expect(placement.some((frame) => {
    const overlapsControl = frame.pocketSurfaces!.some(({ box, stackControl }) => stackControl && overlapsBox(box, block));
    if (!overlapsControl) return true;
    if (!frame.stackPanel || !frame.plate) return false;
    const reach = (frame.opponentTabs?.length ?? 0) > 1 ? 2 * rest.emblem!.box.height : Infinity;
    return !hasOpponentStackPocket(frame, normalOpponentPocket(frame, block, width), width, height, seat, reach);
  }), "at placement the cue clears the stack, or no free spot beside or below it is within reach of its owner").toBe(true);
}

function hasOpponentStackPocket(
  frame: FrameSample, block: Box, width: number, height: number, seat: number | "table", reach: number,
): boolean {
  const surfaces = frame.pocketSurfaces!;
  const panel = frame.stackPanel!;
  const panelOnRight = centerOf(panel).x >= width / 2;
  const xs = [block.left, 0, width - block.width, panelOnRight ? panel.left - block.width : panel.left + panel.width,
    ...surfaces.flatMap(({ box }) => [box.left - block.width, box.left + box.width])];
  const ys = [block.top, 0, height - block.height, panel.top + panel.height,
    ...surfaces.flatMap(({ box }) => [box.top - block.height, box.top + box.height])];
  const owner = frame.opponentTabs?.find((tab) => tab.seat === seat);
  const candidates = ys.flatMap((top) => {
    if (!owner) return xs.map((left) => ({ left, top }));
    const origin = centerOf(owner.box);
    // Include the slice of each bisector at this height, so a narrow pocket
    // between a tab boundary and an obstacle edge still counts as free.
    const boundaries = frame.opponentTabs!.flatMap((tab) => {
      const peer = centerOf(tab.box);
      if (peer.x === origin.x) return [];
      const midpointY = (peer.y + origin.y) / 2;
      const left = (peer.x + origin.x - block.width) / 2
        + (midpointY - top - block.height / 2) * (peer.y - origin.y) / (peer.x - origin.x);
      return [left + Math.sign(origin.x - peer.x) / 64];
    });
    return [...xs, ...boundaries].map((left) => ({ left, top }));
  });
  return candidates.some(({ left, top }) => {
    if (left < 0 || top < 0 || left + block.width > width || top + block.height > height) return false;
    const below = top >= panel.top + panel.height;
    const beside = panelOnRight ? left + block.width <= panel.left : left >= panel.left + panel.width;
    const pocket = { ...block, left, top };
    return (below || beside) && (!owner || nearestOpponentTab(frame, pocket) === seat)
      && distance(centerOf(block), centerOf(pocket)) <= reach
      && !surfaces.some(({ box }) => overlapsBox(box, pocket));
  });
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
  const stageOverlap = row.kind === "dungeonCompleted" && !touch;
  if (stageOverlap) scene = withWaitingSpell(scene);
  const expected = expectationOf(scene, row);
  await loadScene(page, scene, { classicFlights: stageOverlap });
  const inactiveTab = touch && scene.slot !== "table" && scene.slot !== 0 && scene.board.seats === 4;
  if (inactiveTab) {
    await page.locator("[data-opponent-strip] button[data-player-hud='1']").tap();
    await expect(page.getByTestId("player-area-1")).toBeVisible();
    await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
  }
  await startRecording(page, { moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: touch });
  try {
    await prepareScene(page, scene.board, touch);
    if (stageOverlap) {
      const staged = scene;
      await withHeldLabelClock(page, row.kind, async () => {
        await resolveMomentScene(page, staged);
        await resolveBearThroughDungeonCue(page);
      });
    } else {
      await resolveMomentScene(page, scene);
    }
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
  for (const { cue, card, surface } of arrivals) {
    expect(cue, `the ${surface} root layer paints above the card flight root layer`).toBeGreaterThan(card);
  }
  if (expected.landing !== "glow") {
    const rest = frames[firstSteady(frames, labelledFrame(frames, expected), touch && scene.slot !== "table")]!;
    try {
      if (scene.slot === "table") expectTableRest(rest, touch);
      else {
        if (touch) {
          const { width, height } = page.viewportSize()!;
          expectPhoneHold(frames, rest, scene, width, scene.slot !== 0);
          if (scene.slot !== 0) expectOpponentStackPocket(frames, rest, width, height, scene.slot);
        }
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

/** Defer the label's phase change while leaving animation frames and all other timers running. */
async function withHeldLabelClock(page: Page, moment: string, action: () => Promise<void>): Promise<void> {
  // The label timer is (220ms entrance + 900ms hold) at the scene's animation speed.
  const release = await page.evaluateHandle(({ moment, duration }) => {
    const browser: Window = window;
    const schedule = browser.setTimeout;
    const { promise, resolve } = Promise.withResolvers<void>();
    let captured = false;
    browser.setTimeout = (handler, delay, ...args) => {
      if (captured || delay !== duration || typeof handler !== "function"
        || !document.querySelector(`[data-moment-cue="${moment}"][data-moment-phase="label"]`)) {
        return schedule.call(browser, handler, delay, ...args);
      }
      captured = true;
      return schedule.call(browser, () => { void promise.then(() => handler(...args)); }, delay);
    };
    return () => {
      browser.setTimeout = schedule;
      resolve();
      return captured;
    };
  }, { moment, duration: (220 + 900) * ANIMATION_SPEED });
  let captured: boolean;
  try {
    await action();
  } finally {
    captured = await release.evaluate((resume) => resume());
    await release.dispose();
  }
  expect(captured, "the label clock was held").toBe(true);
}

/** Resolve the waiting bear and record its real flight crossing the held cue. */
async function resolveBearThroughDungeonCue(page: Page): Promise<void> {
  const staged = await page.waitForFunction(() => {
    const frame = window.__momentFrames?.frames.at(-1);
    const resolve = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-testid=action-column] button"))
      .find((button) => !button.disabled && button.textContent?.trim() === "Resolve" && button.getBoundingClientRect().width > 0);
    // Let the first bear land before routing the second one through the cue.
    if (!frame?.settled || !frame.emblem?.onScreen || !resolve
      || document.querySelector('[data-board-card-flight="resolve-permanent"]')) return null;
    const { left, top, width, height } = frame.emblem.box;
    const style = document.createElement("style");
    style.textContent = `
      @keyframes bear-through-dungeon { from { translate: -16px; } to { translate: 16px; } }
      [data-board-card-flight="resolve-permanent"]:not([data-board-card-still]) {
        left: ${left + width / 2 - 32}px !important;
        top: ${top + height / 2 - 32}px !important;
        transform: none !important;
        animation: bear-through-dungeon 240ms linear both;
      }
    `;
    document.head.append(style);
    const time = performance.now();
    resolve.click();
    return time;
  }, undefined, { timeout: 3_000 });
  const since = await staged.jsonValue();
  if (since === null) throw new Error("the waiting bear was not resolved during the dungeon cue");
  await expect.poll(() => page.evaluate((time) => window.__momentFrames?.frames.some((frame) => frame.time >= time
    && frame.arrivalLayers.some(({ surface, overlaps }) => surface === "emblem" && overlaps)), since), {
    message: "the staged Grizzly Bears flight crosses the visible Dungeon Completed emblem", timeout: 5_000,
  }).toBe(true);
}

function overlapsBox(a: Box, b: Box): boolean {
  return a.left < b.left + b.width && a.left + a.width > b.left
    && a.top < b.top + b.height && a.top + a.height > b.top;
}

async function recordOpponentStackHold(
  page: Page, scene: MomentScene, mode: "blocked" | "clear" | "closed" | "owner-rule" | "owner-range",
): Promise<void> {
  const row = ROWS.find(({ kind }) => kind === scene.kind)!;
  const expected = expectationOf(scene, row);
  const { width, height } = page.viewportSize()!;
  const forceFallback = mode === "owner-rule" && scene.board.seats === 4
    && scene.slot === 3 && width === 390 && height === 844;
  const beyondReach = mode === "owner-range";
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
      return { left, width, top: plate.bottom + 26, buttonLeft: center - left - 22 };
    }, forceFallback || beyondReach);
    // Keep a real collapse button under the normal emblem. In the right-tab
    // still the panel fills the screen. The range row leaves room well below it.
    const openStack = '[data-flex-zone="stackPanel"]:has([aria-label="Collapse stack panel"])';
    await page.addStyleTag({ content: `
      ${openStack} { left: ${dock.left}px !important; right: auto !important; top: ${dock.top}px !important; }
      ${openStack} [data-stack-panel] { width: ${dock.width}px !important; height: ${beyondReach ? "180px" : "100dvh"} !important; }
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
        top: ${dock.bottom + (mode === "blocked" ? 84 : 160)}px !important;
      }
    ` });
  }
  await startRecording(page, { moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: true });
  const takeStill = width === 390 && height === 844
    && (mode === "blocked" || mode === "clear" || forceFallback);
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
    let tapPoint: Point | undefined;
    if (ownerRule) {
      if (!frame) throw new Error("The opponent cue did not settle");
      const block = cueBlock(frame);
      const openPanel = frame.stackPanel;
      const controls = frame.pocketSurfaces?.filter(({ stackControl }) => stackControl);
      const button = controls?.find(({ surface }) => surface === "Collapse stack panel")?.box;
      if (!openPanel || !controls || !button) throw new Error("The staged open stack was not sampled");
      expect(frame.opponentTabs).toHaveLength(3);
      expect(nearestOpponentTab(frame, block), "the open stack leaves the cue with its owner").toBe(scene.slot);
      const ink = [frame.emblem!.box, frame.word!.box].find((box) => overlapsBox(box, button));
      const panelRight = openPanel.left + openPanel.width;
      const panelBottom = openPanel.top + openPanel.height;
      if (forceFallback || beyondReach) {
        expect(Math.max(openPanel.left, width - panelRight), "there is no room beside the staged panel").toBeLessThan(block.width);
        if (beyondReach) {
          const normal = normalOpponentPocket(frame, block, width);
          expect(panelBottom - normal.top, "the panel ends more than two emblem heights from the normal spot")
            .toBeGreaterThan(2 * frame.emblem!.box.height);
          expect(hasOpponentStackPocket(frame, normal, width, height, scene.slot, Infinity),
            "a free pocket below the panel still belongs to this opponent").toBe(true);
        } else {
          expect(height - panelBottom, "there is no room below the staged panel").toBeLessThan(block.height);
        }
        expect(ink, "the normal spot covers the collapse button").toBeDefined();
        expectPhoneRest(frame, true, width);
      }
      if (ink) {
        tapPoint = {
          x: (Math.max(button.left, ink.left) + Math.min(button.left + button.width, ink.left + ink.width)) / 2,
          y: (Math.max(button.top, ink.top) + Math.min(button.top + button.height, ink.top + ink.height)) / 2,
        };
      } else {
        const beside = centerOf(openPanel).x >= width / 2
          ? block.left + block.width <= openPanel.left + 0.5
          : block.left >= panelRight - 0.5;
        const below = block.top >= panelBottom - 0.5;
        expect(beside || below, "the owner's free spot is beside or below the open stack").toBe(true);
        expect(controls.filter(({ box }) => overlapsBox(box, block)), "the owner's free spot clears stack controls").toEqual([]);
      }
    }
    if (takeStill) {
      const filename = mode === "owner-rule" ? "still-owner-rule.png" : mode === "blocked" ? "still-blocked.png" : "still-normal.png";
      await page.screenshot({ path: test.info().outputPath(filename) });
    }
    if (tapCollapse) {
      if (tapPoint) await page.touchscreen.tap(tapPoint.x, tapPoint.y);
      else await collapse.tap();
      await expect(panel.getByTestId("stack-collapsed-tab")).toBeVisible();
      await expect(page.locator(`[data-moment-cue="${row.kind}"][data-moment-phase="label"]`)).toBeVisible();
    }
  };
  if (takeStill || tapCollapse) await withHeldLabelClock(page, row.kind, recordHold);
  else await recordHold();
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  const frames = await stopRecording(page);
  const rest = frames[firstSteady(frames, labelledFrame(frames, expected), true)]!;
  await test.info().attach("chosen opponent pocket", {
    body: JSON.stringify({ width, height, seats: scene.board.seats, mode, ...rest }, null, 2),
    contentType: "application/json",
  });
  const hold = expectPhoneHold(frames, rest, scene, width, mode !== "clear");
  expectOpponentStackPocket(frames, rest, width, height, scene.slot);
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
      test("the middle opponent stays over the stack when its free spot is too far", async ({ page }) => {
        await recordOpponentStackHold(page, fourSeatInitiativeAt(2), "owner-range");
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

test("arrival sampling checks the visible transfer portal with and without overlap", async ({ page }) => {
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
  expect(await sampleArrival()).toEqual([{ cue: 47, card: 46, surface: "transfer", overlaps: false }]);
  const flight = page.locator("[data-moment-flight]");
  await flight.evaluate((node) => { node.style.left = "40px"; });
  expect(await sampleArrival()).toEqual([{ cue: 47, card: 46, surface: "transfer", overlaps: true }]);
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
  expect(await sampleArrival()).toEqual([{ cue: 47, card: 46, surface: "emblem", overlaps: true }]);
  await page.locator("[data-moment-word]").evaluate((node) => { node.style.opacity = "1"; });
  expect(await sampleArrival()).toEqual([
    { cue: 47, card: 46, surface: "emblem", overlaps: true },
    { cue: 47, card: 46, surface: "word", overlaps: true },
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
