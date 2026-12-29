/// <reference lib="dom" />
/// <reference lib="es2024.promise" />
// One test per moment-table row and layout: resolve the real card and trigger through the shipped UI,
// then check the picture, translated word, glide and single visible home badge.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

import { resolveMomentScene } from "./bigMomentActions";
import { bigMomentCards, boardState, type BoardScene, type Json } from "./bigMomentsState";
import { labelled } from "./cornerPanelAudit";
import { drawnBadges, startRecording, stopRecording, type Box, type EmblemSample, type FrameSample } from "./momentRecorder";
import {
  expectationOf, MOMENT_ART, MOMENT_ART_URLS, MOMENT_ROWS as ROWS, MOMENT_SCENES, PHONE_OPPONENT_SCENES,
  type MomentExpectation, type MomentScene, type TableRow,
} from "./momentScenes";
import { openOnlineFixture } from "./onlineGameFixture";
import { openSave, savedGame } from "./phoneLayoutState";

// The slowest pace the app offers: the label, fold and glow last twice as long, so frames land on every part.
const ANIMATION_SPEED = 2;
const CUE = "[data-moment-cue], [data-moment-glow], [data-moment-flight]";

const LAYOUTS = [
  { name: "desktop", viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  { name: "phone landscape", viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
] as const;

/** Scenes whose fold route a real board control physically blocks, keyed by scene name: the cue must fade in
 *  place and flash its badge. The value is that control's accessible name. */
const BLOCKED_ROUTE_BLOCKERS: Record<string, string> = {
  // Seat 0 takes the initiative from Seasoned Dungeoneer, so it ventures into Undercity and its HUD draws
  // the dungeon badge button across the straight line from the label to the initiative badge.
  "initiative-you": "Venturing in Undercity, Secret Entrance, room 1 of 9",
};

interface Point { x: number; y: number }

function centerOf(box: Box): Point {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function expectBoxClose(actual: Box | null, expected: Box, label: string, tolerance = 0.5): void {
  expect(actual, label).not.toBeNull();
  if (!actual) return;
  expect(Math.abs(actual.left - expected.left), `${label} left`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.top - expected.top), `${label} top`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.width - expected.width), `${label} width`).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.height - expected.height), `${label} height`).toBeLessThanOrEqual(tolerance);
}

/**
 * The local slim phase bar keeps the arriving badge deferred and unpainted
 * through travel and the label hold, lays it out once at the first fold paint,
 * and then keeps the actual landing badge still and unpainted until arrival.
 * Unrelated real board content (for example the Dungeon badge admitted with
 * the initiative) may legitimately refit the bar during the hold, so that
 * fixture measures the settled bar geometry just before the fold.
 */
function expectPhaseBarAdmission(
  frames: FrameSample[], scene: MomentScene,
  {
    requireWidthGrowth = false, requireCentringDelta = false, preFoldBarMayRefit = false, blockedReturn = false,
  }: {
    requireWidthGrowth?: boolean;
    requireCentringDelta?: boolean;
    preFoldBarMayRefit?: boolean;
    blockedReturn?: boolean;
  } = {},
): void {
  const firstFold = frames.findIndex((frame) => frame.phase === "fold");
  expect(firstFold, "the fold phase was recorded").toBeGreaterThan(-1);
  if (firstFold < 0) return;
  const firstCue = frames.findIndex((frame) => frame.barDeferred || frame.phase === "label" || frame.placementPhase === "travel");
  const baselineIndex = Math.max(0, firstCue);
  const baseline = frames[baselineIndex]?.phaseBar;
  expect(baseline, "the local slim phase bar was laid out while the badge was deferred").not.toBeNull();
  if (!baseline) return;
  expect(baseline.width, "the deferred bar arrangement has a measured width").toBeGreaterThan(0);

  const beforeFold = frames.slice(0, firstFold);
  for (const frame of beforeFold.slice(baselineIndex)) {
    expect(frame.phaseBar, `the local slim phase bar is laid out at ${frame.time.toFixed(0)}ms`).not.toBeNull();
    expect(frame.barDeferred, `the arriving badge stays deferred out of layout at ${frame.time.toFixed(0)}ms`).toBe(true);
    expect(frame.badge, `no arriving badge is laid out before the first fold at ${frame.time.toFixed(0)}ms`).toBeNull();
  }
  const deferredLabel = beforeFold.filter((frame) => frame.barDeferred && frame.phase === "label");
  expect(deferredLabel.length, "the label hold actually deferred the arriving badge").toBeGreaterThan(0);
  if (scene.incomingFlight) {
    const deferredTravel = beforeFold.filter((frame) => frame.barDeferred && frame.placementPhase === "travel");
    expect(deferredTravel.length, "the incoming travel actually deferred the arriving badge").toBeGreaterThan(0);
  }
  // Measure the settled bar just before the fold, after any unrelated real bar content has fit.
  const settled = frames[firstFold - 1]?.phaseBar;
  const settledState = frames[firstFold - 1]?.phaseBarState;
  expect(settled, "the phase bar is laid out just before the first fold").not.toBeNull();
  if (!settled) return;
  const checked = preFoldBarMayRefit
    ? beforeFold.slice(Math.max(baselineIndex, firstFold - 3))
    : beforeFold.slice(baselineIndex);
  for (const frame of checked) {
    expectBoxClose(frame.phaseBar, settled, `the deferred bar arrangement at ${frame.time.toFixed(0)}ms`);
    expect(frame.phaseBarState, `the deferred fit arrangement at ${frame.time.toFixed(0)}ms`).toBe(settledState);
  }
  const settledShift = frames[firstFold - 1]?.bandShift ?? null;

  const fold = frames[firstFold]!;
  expect(fold.phaseBar, "the phase bar is laid out on the first fold frame").not.toBeNull();
  if (!fold.phaseBar) return;
  if (requireWidthGrowth) {
    expect(fold.phaseBar.width, "the phase bar expands only at the first fold frame in a roomy pane")
      .toBeGreaterThan(settled.width + 0.5);
  } else {
    // A constrained fit may legitimately pick a more compact rung when the
    // badge is admitted; the arrival layout must still be added at the fold.
    expect(
      Math.abs(fold.phaseBar.width - settled.width) > 0.5 || fold.phaseBarState !== settledState,
      `the arriving badge changes the bar layout at the first fold (${settled.width.toFixed(1)} -> ${fold.phaseBar.width.toFixed(1)})`,
    ).toBe(true);
  }
  expect(fold.barDeferred, "the first fold frame released the deferred badge").toBe(false);
  expect(fold.badge, "the arriving badge is laid out on the first fold frame").not.toBeNull();
  // The blocked route reveals the badge at fold and releases its reservation. The
  // ordinary bar can then move while the emblem fades in place; there is no landing.
  if (blockedReturn) {
    expect(fold.badge?.opacity ?? 0, "the blocked fold paints its badge at admission").toBeGreaterThan(0.5);
    return;
  }
  const foldShift = fold.bandShift;
  if (requireCentringDelta) {
    expect(settledShift, "the deferred bar has a measured band-centre shift").not.toBeNull();
    expect(foldShift, "the fold admission has a measured band-centre shift").not.toBeNull();
    if (settledShift !== null && foldShift !== null) {
      expect(Math.abs(foldShift - settledShift),
        `the fold admission induces a real band-centre shift (${settledShift} -> ${foldShift})`).toBeGreaterThan(0.5);
    }
  }
  for (const frame of frames.slice(firstFold)) {
    expectBoxClose(frame.phaseBar, fold.phaseBar, `the expanded bar geometry at ${frame.time.toFixed(0)}ms`);
    expect(frame.phaseBarState, `the expanded fit arrangement at ${frame.time.toFixed(0)}ms`).toBe(fold.phaseBarState);
    if (foldShift !== null) {
      expect(frame.slotTranslate, `the bar slot keeps a settled translate at ${frame.time.toFixed(0)}ms`).not.toBeNull();
      if (frame.slotTranslate !== null) {
        expect(Math.abs(frame.slotTranslate - foldShift),
          `the slot snaps to its settled shift at ${frame.time.toFixed(0)}ms`).toBeLessThanOrEqual(0.5);
      }
    }
  }

  const laidOut = frames.slice(firstFold).filter((frame) => frame.badge !== null);
  expect(laidOut.length, "the actual landing badge is laid out by the fold").toBeGreaterThan(0);
  const target = laidOut[0]!.badge!.box;
  for (const frame of laidOut) {
    expectBoxClose(frame.badge!.box, target, `the actual landing badge position at ${frame.time.toFixed(0)}ms`);
  }
  const painted = frames.findIndex((frame, index) => index >= firstFold
    && frame.badge !== null && frame.badge.opacity > 0.9 * frame.badgeSeatOpacity);
  expect(painted, "the badge paints in the fold").toBeGreaterThanOrEqual(firstFold);
  for (const frame of frames.slice(firstFold, painted)) {
    expect(frame.badge?.opacity ?? 0, `the badge stays unpainted before arrival at ${frame.time.toFixed(0)}ms`).toBe(0);
  }
}

/** The designation pictures preloaded as the board opened: wait for the served bytes to decode. */
async function waitForMomentArt(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(async (urls) => {
    const loaded = await Promise.all(urls.map((url) => {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      const image = new Image();
      image.onload = () => {
        if (typeof image.decode === "function") void image.decode().then(() => resolve(image.naturalWidth > 0), () => resolve(false));
        else resolve(image.naturalWidth > 0);
      };
      image.onerror = () => resolve(false);
      image.src = url;
      return promise;
    }));
    return loaded.every(Boolean);
  }, Object.values(MOMENT_ART_URLS)), { timeout: 15_000 }).toBe(true);
}

/** Wait for the opening board, hand and bar to rest so an admission starts from a settled slot. */
async function waitForSettledBoard(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts?.ready;
    const tracking = "[data-board-grid], [data-slim-hand-band], [data-player-bar-slot], [data-two-mains]";
    const box = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return [rect.left, rect.top, rect.width, rect.height].map((value) => value.toFixed(2)).join(",");
    };
    const read = () => {
      const board = document.querySelector<HTMLElement>("[data-game-board-column]");
      const slot = document.querySelector<HTMLElement>("[data-player-bar-slot]");
      const bar = document.querySelector<HTMLElement>('[data-player-hud="0"] [data-two-mains]');
      if (!board || !slot || !bar) return null;
      const hand = document.querySelector<HTMLElement>("[data-slim-hand-band], [data-slim-player-hand]");
      const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-hand-card]"));
      const piles = Array.from(document.querySelectorAll<HTMLElement>("[data-exile-pile], [data-graveyard-pile], [data-library-pile]"));
      const rail = document.querySelector<HTMLElement>('[data-flex-zone="actionRail"]');
      const widgets = document.querySelector<HTMLElement>('[data-flex-zone="playerPiles"]');
      const style = getComputedStyle(slot);
      return [
        box(board), box(slot), box(bar), hand ? box(hand) : "", cards.map(box).join(";"), piles.map(box).join(";"),
        rail ? box(rail) : "", widgets ? box(widgets) : "",
        style.translate, style.getPropertyValue("--band-centre-shift").trim(),
        bar.dataset.density ?? "", bar.querySelector("[data-player-bar-layout]")?.getAttribute("data-player-bar-layout") ?? "",
      ].join("|");
    };
    const moving = () => document.getAnimations().some((animation) => {
      if (animation.playState !== "running") return false;
      const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
      if (!Number.isFinite(end)) return false;
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null;
      return target instanceof Element && target.closest(tracking) !== null;
    });
    let last = read();
    let steady = 0;
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => resolve());
      await promise;
      const now = read();
      if (now !== null && now === last && !moving()) steady += 1;
      else { steady = 0; last = now; }
      if (steady >= 6) return;
    }
    throw new Error(`the starting board did not settle: ${last ?? "missing bar"}`);
  });
}

/** Paint bounds used to place the real piles widget between the two measured strip widths. */
async function readBandSnapshot(page: Page) {
  return page.evaluate(() => {
    const box = (node: Element) => {
      const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
      return { left, right, top, bottom, width, height };
    };
    const board = document.querySelector("[data-game-board-column]");
    const slot = document.querySelector("[data-player-bar-slot]");
    const row = document.querySelector<HTMLElement>('[data-player-hud="0"] [data-two-mains]');
    const piles = document.querySelector('[data-flex-zone="playerPiles"]');
    const rail = document.querySelector('[data-flex-zone="actionRail"]');
    if (!board || !slot || !row || !piles || !rail) throw new Error("The phase bar and its surrounding widgets must paint");
    const strip = box(row);
    const hand = document.querySelector("[data-slim-player-hand]");
    const handTop = hand ? box(hand).top : box(slot).top;
    const cards = hand ? Array.from(hand.querySelectorAll("[data-hand-card]"), box) : [];
    const fanSpan = cards.length ? Math.max(...cards.map((card) => card.right)) - Math.min(...cards.map((card) => card.left)) : 0;
    return {
      board: box(board), piles: box(piles), rail: box(rail), density: row.dataset.density,
      bandTop: Math.min(box(slot).top, handTop),
      fan: Math.max(fanSpan, hand ? box(hand).width : 0),
      strip: strip.width + 28 * strip.height / 30,
    };
  });
}

async function loadScene(page: Page, scene: MomentScene, speed = ANIMATION_SPEED): Promise<void> {
  // The designation pictures preload as the board opens: wait for both sidecars and for the bytes themselves.
  const sidecars = Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/scryfall-data.json"), { timeout: 60_000 }),
    page.waitForResponse((response) => response.url().endsWith("/scryfall-token-images.json"), { timeout: 60_000 }),
  ]);
  await openSave(page, JSON.stringify(scene.state), "auto",
    {
      animationSpeedMultiplier: speed, spellPaymentMode: "auto",
      ...(scene.slot !== 0 ? { followActiveOpponent: false } : {}),
    }, bigMomentCards, MOMENT_ART);
  await sidecars;
  await waitForMomentArt(page);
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
  expect(covered, phone ? "the emblem and word clear board controls and life" : "the resting emblem and word clear cards and controls").toEqual([]);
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

function expectIncomingFlight(frames: FrameSample[], rest: FrameSample): void {
  const flight = frames.slice(0, frames.indexOf(rest)).flatMap(({ flight }) =>
    flight?.onScreen && flight.opacity > 0.9 ? [centerOf(flight.box)] : []);
  expect(flight.length, "the transfer draws an incoming flight before the label").toBeGreaterThan(1);
  const target = centerOf(rest.emblem!.box);
  expect(distance(flight[0]!, target), "the flight begins away from the resting emblem").toBeGreaterThan(10);
  expect(distance(flight.at(-1)!, target), "the flight reaches the resting emblem").toBeLessThanOrEqual(8);
}

function foldGateDiagnosis(frames: FrameSample[]): string {
  const gate = frames.find((frame) => frame.foldGate !== undefined)?.foldGate;
  if (!gate) return "no fold-gate snapshot";
  return `${gate.measuredAt} fold gate: ${JSON.stringify({
    reason: gate.reason,
    seat: gate.seat?.selector ?? null,
    rest: gate.rest,
    badge: gate.badge,
    beforeLabel: gate.beforeLabel,
    blockers: gate.blockers,
    reduced: gate.reduced,
    ...(gate.badge === null || gate.badge.source === "chip" ? { candidates: gate.candidates, chips: gate.chips } : {}),
  })}`;
}

function expectGlide(frames: FrameSample[], expected: MomentExpectation, deferredBar = false): void {
  const label = labelledFrame(frames, expected);
  const restIndex = firstSteady(frames, label);
  const rest = frames[restIndex]!;
  const restCenter = centerOf(rest.emblem!.box);
  const gate = frames.find((frame) => frame.foldGate)?.foldGate;
  expect(gate, "the fold gate measured the glide route").toBeDefined();
  expect(gate?.blockers, "a glide only runs when the route to the badge is clear").toEqual([]);
  expect(gate?.reason, "the fold gate records a clear route").toMatch(/route clear at (label|fold) snapshot$/);
  expect(gate?.measuredAt, "the fold gate measures after the bar has admitted a deferred badge")
    .toBe(deferredBar ? "fold" : "label");

  // The emblem's distance to the badge it lands in, frame by frame (the badge may still settle during the hold).
  // PlayerArea dims a non-active seat to 0.82. Its badge must still reach
  // the seat's full brightness, and may never appear before landing.
  const landingIndex = frames.findIndex((frame) => (frame.badge?.opacity ?? 0) > 0.9 * frame.badgeSeatOpacity);
  labelled(landingIndex, `the badge only paints after the hold; landing=${landingIndex}, rest=${restIndex}; ${foldGateDiagnosis(frames)}`)
    .toBeGreaterThan(restIndex);
  const landed = frames[landingIndex]!;
  expect(landed.phase, "the badge appears in the fold, not after the tail").toBe("fold");
  expect(landed.emblem?.opacity, "the landed overlay is no longer painted").toBe(0);
  const glide = frames.slice(restIndex, landingIndex + 1)
    .filter((frame) => frame.emblem && (frame.emblem.opacity > 0.5 || frame === landed))
    .map((frame) => {
      const center = centerOf(frame.emblem!.box);
      const badge = frame.badge;
      return { frame, center, badge, gap: badge ? distance(center, centerOf(badge.box)) : Number.POSITIVE_INFINITY };
    });
  const arrivedAt = glide.length - 1;
  const arrival = glide[arrivedAt]!;
  const arrivalBadge = arrival.badge!;
  const target = centerOf(arrivalBadge.box);
  const badgeSize = Math.max(arrivalBadge.box.height, 20);
  const restBadge = rest.badge;
  if (deferredBar) {
    expect(restBadge, "the label hold keeps the arriving badge out of bar layout").toBeNull();
  } else {
    expect(restBadge, "the home badge is laid out while the emblem rests").not.toBeNull();
    if (!restBadge) return;
    expect(restBadge.opacity, "the badge is not painted while the emblem rests").toBe(0);
  }
  const restDistance = distance(restCenter, target);
  expect(rest.emblem!.box.width, "the resting emblem is the big one").toBeGreaterThan(badgeSize * 1.5);
  expect(restDistance, "the emblem rests off the badge").toBeGreaterThan(5);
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
    if (item !== arrival) expect(item.frame.emblem!.opacity, `glide stays opaque at ${item.frame.time.toFixed(0)}ms`).toBeGreaterThanOrEqual(0.9);
    previous = gap;
  }
  expect(glide.slice(0, arrivedAt).filter((item) => {
    const gap = distance(item.center, target);
    return gap > 3 && gap < restDistance - 3;
  }).length, "the emblem glides through the space between its rest spot and the badge").toBeGreaterThan(0);

  for (const frame of frames.slice(restIndex, landingIndex)) {
    expect(frame.badge?.opacity ?? 0, `the badge does not paint before landing at ${frame.time.toFixed(0)}ms`).toBe(0);
  }
  for (const frame of frames.slice(landingIndex)) {
    expect(frame.badgeSeatOpacity).toBeGreaterThanOrEqual(0.82);
    expect(frame.badge?.opacity, `the landed badge never blinks at ${frame.time.toFixed(0)}ms`).toBeGreaterThan(0.9 * frame.badgeSeatOpacity);
  }
  const last = frames.at(-1)!;
  expect(last.badge, "the badge stays after the cue").not.toBeNull();
  expect(distance(centerOf(last.badge!.box), target), "the badge does not move").toBeLessThanOrEqual(2);
}

/** A blocked fold: the real board control stops the glide, so the emblem holds, fades in place and the badge flashes. */
function expectStationaryFlash(
  frames: FrameSample[], expected: MomentExpectation, phone: boolean, blocker: string, deferredBar = false,
): void {
  const label = labelledFrame(frames, expected);
  const restIndex = firstSteady(frames, label, phone);
  const rest = frames[restIndex]!;
  const gate = frames.find((frame) => frame.foldGate)?.foldGate;
  expect(gate, "the fold gate measured the blocked route").toBeDefined();
  if (!gate) return;
  expect(gate.measuredAt, "a deferred bar measures the blocked route at its first fold")
    .toBe(deferredBar ? "fold" : "label");
  expect(gate.reduced, "the stationary fold is the route block, not reduced motion").toBe(false);
  const blocking = gate.blockers.find(({ surface }) => surface === blocker);
  expect(blocking, `the real ${blocker} control blocks the fold route`).toBeDefined();
  expect(blocking!.box.width, "the blocking control is drawn").toBeGreaterThan(0);
  expect(blocking!.box.height, "the blocking control is drawn").toBeGreaterThan(0);
  expect(gate.reason, "the fold gate names the blocking control").toContain(`route blocked by ${JSON.stringify(blocker)}`);

  // The home badge is reserved while the art flies to its new holder.
  expect(gate.beforeLabel, "the incoming flight reserves the home badge").toEqual(expect.objectContaining({
    phase: "travel", badgePending: true,
  }));
  const travel = frames.filter(({ placementPhase }) => placementPhase === "travel");
  expect(travel.length, "the cue travels before its label").toBeGreaterThan(0);
  for (const frame of travel) {
    expect(frame.cue, "no label paints while the cue travels").toBe(false);
    expect(frame.badge?.opacity ?? 0, "the home badge stays reserved while the cue travels").toBe(0);
  }
  const flights = frames.filter(({ flight }) => flight?.onScreen && flight.opacity > 0.9);
  expect(flights.length, "the incoming transfer flight is drawn before the label").toBeGreaterThan(1);
  for (const frame of flights) {
    expect(frame.badge?.opacity ?? 0, "the home badge stays reserved while the transfer flight paints").toBe(0);
  }
  expect(rest.badgeSeatOpacity).toBeGreaterThanOrEqual(0.82);
  const steady = frames.find((frame, index) => index >= restIndex && frame.phase === "label" && frame.settled
    && frame.emblem?.onScreen && (frame.word?.opacity ?? 0) >= 0.9) ?? rest;
  if (deferredBar) {
    expect(rest.badge, "the label hold keeps the arriving badge out of bar layout").toBeNull();
    expect(steady.badge, "the stationary label hold never lays out the arriving badge").toBeNull();
    expect(gate.badge, "the fold gate sees the revealed home badge").not.toBeNull();
    expect(gate.badge!.pending, "the blocked fold reveals the badge as soon as layout confirms the block").toBe(false);
    expect(gate.badge!.opacity, "the revealed badge paints before the stationary fade").toBeGreaterThan(0.5);
  } else {
    expect(rest.badge, "the home badge is laid out during the stationary cue").not.toBeNull();
    expect(steady.badge, "the home badge is laid out during the stationary cue").not.toBeNull();
    expect(steady.badge!.opacity, "the home badge already paints during a stationary cue")
      .toBeGreaterThan(0.9 * steady.badgeSeatOpacity);
    expect(gate.badge, "the fold gate sees the painted home badge").not.toBeNull();
    expect(gate.badge!.pending, "the home badge is no longer reserved at the stationary label").toBe(false);
  }

  // The emblem stands still and fades in place, never gliding away.
  const stillBox = steady.emblem!.box;
  const held = frames.slice(frames.indexOf(steady)).filter((frame) => frame.emblem?.onScreen);
  expect(held.length, "the emblem holds and fades in place").toBeGreaterThan(0);
  for (const frame of held) {
    expect(frame.emblem!.box, `the stationary emblem stays at its rest spot at ${frame.time.toFixed(0)}ms`)
      .toEqual(stillBox);
  }
  const folds = frames.filter(({ phase, emblem }) => phase === "fold" && emblem?.onScreen);
  expect(folds.length, "the cue folds in place rather than gliding").toBeGreaterThan(0);
  expect(folds.some(({ emblem }) => (emblem?.opacity ?? 1) > 0 && (emblem?.opacity ?? 1) < 0.9),
    "the stationary emblem fades out in place").toBe(true);
  for (const frame of folds) {
    expect(frame.emblem!.box, `the fading emblem stays put at ${frame.time.toFixed(0)}ms`).toEqual(stillBox);
    expect(frame.badge?.opacity ?? 0, `the home badge paints under the fading emblem at ${frame.time.toFixed(0)}ms`)
      .toBeGreaterThan(0.9 * frame.badgeSeatOpacity);
  }

  const lastFold = frames.lastIndexOf(folds[folds.length - 1]!);
  const flashIndex = frames.findIndex(({ glow }) => glow?.onScreen && glow.opacity > 0.5);
  expect(flashIndex, "the home badge flashes after the stationary fade").toBeGreaterThan(lastFold);
  const flash = frames[flashIndex]!;
  expect(flash.badge, "the glow paints on the painted home badge").not.toBeNull();
  expect(flash.badge!.opacity, "the home badge is visible under its glow").toBeGreaterThan(0.9 * flash.badgeSeatOpacity);
  expect(distance(centerOf(flash.badge!.box), centerOf(flash.glow!.box)), "the glow sits on the home badge").toBeLessThan(1);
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
  const deferredBar = !touch && scene.slot === 0;
  const blocker = BLOCKED_ROUTE_BLOCKERS[scene.name];
  if (deferredBar) {
    expect(frames.some((frame) => frame.barDeferred), "the local slim phase bar deferred the arriving badge").toBe(true);
    // Taking the initiative also resolves a real venture, so its Dungeon badge can refit the bar during the hold.
    expectPhaseBarAdmission(frames, scene, { preFoldBarMayRefit: scene.incomingFlight, blockedReturn: blocker !== undefined });
    expect(frames.find((frame) => frame.foldGate)?.foldGate?.measuredAt,
      "the local slim phase bar measures its route once the first fold lays out the badge").toBe("fold");
  }
  const rest = frames[firstSteady(frames, labelledFrame(frames, expected), touch)]!;
  try {
    if (touch) {
      expectPhoneHold(frames, rest, scene, page.viewportSize()!.width, scene.slot !== 0);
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
  if (blocker) {
    await expect(page.getByRole("button", { name: blocker, exact: true }),
      "the real board control that blocks the route is on the board").toBeVisible();
    expectStationaryFlash(frames, expected, touch, blocker, deferredBar);
  } else if (touch && scene.slot !== 0 && scene.board.seats > 2) {
    const folds = frames.filter(({ phase, emblem }) => phase === "fold" && emblem?.onScreen);
    expect(folds.length, "the emblem fades in place rather than gliding onto the tab").toBeGreaterThan(0);
    for (const frame of folds) expect(frame.emblem!.box).toEqual(rest.emblem!.box);
    expect(rest.badge?.opacity, "the tab badge already paints during a stationary cue").toBeGreaterThan(0.9);
    const flash = frames.find(({ glow }) => glow?.onScreen && glow.opacity > 0.5);
    expect(flash?.badge, "the tab badge flashes after the fade").toBeTruthy();
    expect(distance(centerOf(flash!.badge!.box), centerOf(flash!.glow!.box))).toBeLessThan(1);
  } else {
    expectGlide(frames, expected, deferredBar);
  }
  await expectAfterwards(page, frames, scene, expected);
  if (inactiveTab) await expect(page.getByTestId(`player-area-${scene.slot}`)).toHaveCount(0);
}

for (const speed of [0.5, 2] as const) {
  test(`the slim phase bar expands only at the first fold at speed ${speed}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const row = ROWS.find(({ kind }) => kind === "monarch")!;
    const scene = MOMENT_SCENES.monarch!;
    const expected = expectationOf(row);
    await loadScene(page, scene, speed);
    await startRecording(page, {
      moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: false,
    });
    await page.mouse.move(1, 1);
    await resolveMomentScene(page, scene);
    await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ cue, emblem }) =>
      cue && emblem?.onScreen && emblem.opacity > 0)),
      { message: `the monarch cue drew its label at speed ${speed}`, timeout: 15_000 }).toBe(true);
    await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
    await page.waitForTimeout(150);
    const frames = await stopRecording(page);
    expect(frames.some((frame) => frame.barDeferred && frame.phase === "label"),
      "the label hold deferred the arriving badge").toBe(true);
    expectPhaseBarAdmission(frames, scene);
    expectGlide(frames, expected, true);
    await expectAfterwards(page, frames, scene, expected);
  });
}

test("the slim phase bar expands at the first fold in a roomy pane", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const row = ROWS.find(({ kind }) => kind === "monarch")!;
  const scene = MOMENT_SCENES.monarch!;
  const expected = expectationOf(row);
  await loadScene(page, scene, ANIMATION_SPEED);
  await startRecording(page, {
    moment: row.kind, word: expected.word, slot: scene.slot, designation: expected.designation, phone: false,
  });
  await page.mouse.move(1, 1);
  await resolveMomentScene(page, scene);
  await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ cue, emblem }) =>
    cue && emblem?.onScreen && emblem.opacity > 0)),
    { message: "the monarch cue drew its label in a roomy pane", timeout: 15_000 }).toBe(true);
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(150);
  const frames = await stopRecording(page);
  expect(frames.some((frame) => frame.barDeferred && frame.phase === "label"),
    "the roomy pane deferred the arriving badge").toBe(true);
  expectPhaseBarAdmission(frames, scene, { requireWidthGrowth: true, requireCentringDelta: false });
  expectGlide(frames, expected, true);
  await expectAfterwards(page, frames, scene, expected);
});

test("the slim phase bar snaps its admission centring to keep the landing target still", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const base = boardState({ seats: 2, creatures: [] });
  const players = base.players as Record<string, unknown>[];
  const library = players[0]!.library as number[];
  const graveyard = [library[0]!];
  const exile = [library[1]!];
  const state = {
    ...base,
    players: players.map((player, seat) => seat === 0
      ? { ...player, library: library.slice(2), graveyard }
      : player),
    exile,
  };
  const sidecars = Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/scryfall-data.json"), { timeout: 60_000 }),
    page.waitForResponse((response) => response.url().endsWith("/scryfall-token-images.json"), { timeout: 60_000 }),
  ]);
  const { deliver } = await openOnlineFixture(page, state, {
    database: bigMomentCards, playerCount: 2, art: MOMENT_ART, preferences: { animationSpeedMultiplier: 2 },
  });
  await sidecars;
  await waitForMomentArt(page);
  await expect(page.getByTestId("player-area-0")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-exile-pile="0"]')).toBeVisible();
  await expect(page.locator('[data-graveyard-pile="0"]')).toBeVisible();
  const scene = MOMENT_SCENES.monarch!;
  const expected = expectationOf(ROWS.find(({ kind }) => kind === "monarch")!);
  const badge = page.locator('[data-player-hud="0"] [data-designation="monarch"]');

  // Measure the real bar twice in the same fit and state, with no cue running:
  // once after the badge has been admitted by a calibration cue, and once after
  // that holder is cleared. Their difference is the real admission width.
  await waitForSettledBoard(page);
  const unadmitted = await readBandSnapshot(page);
  deliver({ ...state, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
  await expect.poll(() => page.evaluate(() =>
    !!document.querySelector('[data-moment-cue="monarch"], [data-moment-flight="monarch"], [data-moment-glow="monarch"]')),
    { message: "the calibration monarch cue mounted", timeout: 15_000 }).toBe(true);
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(150);
  await waitForSettledBoard(page);
  const admitted = await readBandSnapshot(page);
  deliver(state, []);
  await expect(badge).toHaveCount(0);
  await waitForSettledBoard(page);
  const cleared = await readBandSnapshot(page);

  expect(cleared.density, "clearing the calibration badge restores the original fit").toBe(unadmitted.density);
  expect(admitted.density, "the calibration badge does not compact the bar").toBe(cleared.density);
  expect(Math.abs(cleared.strip - unadmitted.strip), "the cleared bar returns to its original strip")
    .toBeLessThanOrEqual(1);
  expect(admitted.strip, "the admitted badge widens the actual strip").toBeGreaterThan(cleared.strip + 0.5);

  // Raise both widgets out of the return path with the layout editor. The left pile still
  // bounds the band horizontally. Leave a free width strictly between the two real strips.
  await page.keyboard.press("Control+Shift+L");
  await expect(page.locator("[data-flex-splitter='top']")).toBeVisible();
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 12 });
    await page.mouse.up();
  };
  const rail = cleared.rail;
  await drag((rail.left + rail.right) / 2, rail.bottom - 6, 0, cleared.bandTop - rail.bottom - 64);
  const parkedBefore = await readBandSnapshot(page);
  const freeWidth = (cleared.strip + admitted.strip) / 2;
  const targetRight = parkedBefore.board.right - freeWidth;
  const libraryPile = page.locator('[data-flex-zone="playerPiles"] [data-library-pile]');
  const button = await libraryPile.boundingBox();
  if (!button) throw new Error("The library pile has no layout editor handle");
  await drag(button.x + button.width / 2, button.y + button.height / 2,
    targetRight - parkedBefore.piles.right, parkedBefore.board.top + 32 - parkedBefore.piles.top);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-flex-splitter='top']")).toHaveCount(0);
  await waitForSettledBoard(page);
  const parked = await readBandSnapshot(page);
  expect(parked.rail.bottom, "the actual rail does not overlap the band").toBeLessThan(parked.bandTop);
  expect(parked.piles.bottom, "the raised pile stays above the band").toBeLessThan(parked.bandTop);
  expect((parked.piles.left + parked.piles.right) / 2, "the parked widget still bounds the band from the left")
    .toBeLessThan((parked.board.left + parked.board.right) / 2);
  expect(parked.density, "the parked pile does not compact the deferred bar").toBe(cleared.density);
  expect(parked.fan, "the bar controls the band's width").toBeLessThan(parked.strip);
  const available = parked.board.right - parked.piles.right;
  expect(available, JSON.stringify({ parked, admitted, cleared })).toBeGreaterThan(parked.strip + 0.5);
  expect(available, "the same measured pocket is too narrow once the badge is admitted")
    .toBeLessThan(admitted.strip - 0.5);

  await startRecording(page, {
    moment: "monarch", word: expected.word, slot: 0, designation: expected.designation, phone: false,
  });
  await page.mouse.move(1, 1);
  deliver({ ...state, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
  await expect.poll(() => page.evaluate(() => window.__momentFrames?.frames.some(({ cue, emblem }) =>
    cue && emblem?.onScreen && emblem.opacity > 0)),
    { message: "the monarch cue drew its label beside the parked piles", timeout: 15_000 }).toBe(true);
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(150);
  const frames = await stopRecording(page);
  expect(frames.some((frame) => frame.barDeferred && frame.phase === "label"),
    "the roomy pane deferred the arriving badge").toBe(true);
  expectPhaseBarAdmission(frames, scene, { requireCentringDelta: true });
  expectGlide(frames, expected, true);
  await expectAfterwards(page, frames, scene, expected);
});

test("the slim bar keeps the live mana divider and lays out a deferred badge only at the fold", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const scene = MOMENT_SCENES.monarch!;
  await loadScene(page, scene, ANIMATION_SPEED);
  const geometry = () => page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('[data-player-hud="0"] [data-two-mains]');
    const layout = bar?.querySelector<HTMLElement>("[data-player-bar-layout]") ?? null;
    const trailing = bar?.querySelector<HTMLElement>("[data-hud-bar-trailing]") ?? null;
    const dividers = trailing ? Array.from(trailing.querySelectorAll<HTMLElement>(":scope > .two-mains-div")) : [];
    const mana = trailing?.querySelector<HTMLElement>('[data-glide="mana"]') ?? null;
    const badges = trailing?.querySelector<HTMLElement>("[data-plate-badges]") ?? null;
    const wrapper = badges?.querySelector<HTMLElement>("[data-moment-badge-slot]") ?? null;
    const trailingBox = trailing?.getBoundingClientRect() ?? null;
    const relative = (node: Element | null) => {
      if (!node || !trailingBox) return null;
      const box = node.getBoundingClientRect();
      return {
        left: box.left - trailingBox.left,
        top: box.top + box.height / 2 - (trailingBox.top + trailingBox.height / 2),
        width: box.width,
        height: box.height,
      };
    };
    const rule = (node: Element | null) => {
      if (!node) return null;
      const style = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      return {
        display: style.display,
        width: Number.parseFloat(style.width) || 0,
        height: Number.parseFloat(style.height) || 0,
        opacity: Number.parseFloat(style.opacity),
        marginLeft: style.marginLeft,
        marginRight: style.marginRight,
        transitionProperty: style.transitionProperty,
        transitionDuration: style.transitionDuration,
        boxWidth: box.width,
        boxHeight: box.height,
        relative: relative(node),
      };
    };
    return {
      barWidth: bar?.getBoundingClientRect().width ?? 0,
      density: bar?.getAttribute("data-density") ?? null,
      arrangement: layout ? JSON.stringify({
        bare: layout.hasAttribute("data-bare"), tiny: layout.hasAttribute("data-tiny"),
        gathered: Boolean(layout.querySelector("[data-gathered]")),
      }) : null,
      dividerCount: dividers.length,
      manaSpan: mana ? {
        tag: mana.tagName,
        empty: mana.matches(":empty"),
        children: mana.childElementCount,
        display: getComputedStyle(mana).display,
        relative: relative(mana),
      } : null,
      manaDivider: rule(dividers[0] ?? null),
      badgeDivider: rule(dividers[1] ?? null),
      badges: rule(badges),
      wrapperDeferred: wrapper?.hasAttribute("data-moment-bar-deferred") ?? false,
      wrapper: rule(wrapper),
    };
  });
  const baseline = await geometry();
  expect(baseline.dividerCount, "the trailing group has both dividers").toBe(2);
  expect(Number(baseline.density), "the roomy fixture is not at the density-5 both-dividers override").toBeLessThan(5);
  expect(baseline.arrangement).toBe(JSON.stringify({ bare: false, tiny: false, gathered: false }));
  expect(baseline.manaSpan, "the live mana span is present").not.toBeNull();
  expect(baseline.manaSpan!.empty, "PlayerHud wraps the mana slot in a real child, so it is not :empty").toBe(false);
  expect(baseline.manaSpan!.children).toBeGreaterThan(0);
  expect(baseline.manaSpan!.display, "the live mana slot is not display:none").not.toBe("none");
  expect(baseline.manaDivider, "the normal mana divider exists").not.toBeNull();
  expect(baseline.badgeDivider, "the badge divider exists").not.toBeNull();
  expect(baseline.manaDivider!.width, "the normal mana divider keeps its separator width").toBeGreaterThan(0.5);
  expect(baseline.manaDivider!.height).toBeGreaterThan(0);
  expect(baseline.manaDivider!.opacity, "the normal mana divider is visible").toBe(1);
  expect(baseline.manaDivider!.marginLeft).toBe(baseline.manaDivider!.marginRight);
  const normalMargin = Number.parseFloat(baseline.manaDivider!.marginLeft);
  expect(normalMargin, "the normal separator margin is positive").toBeGreaterThan(0);
  expect(normalMargin, "the normal separator margin follows the separator height (3px per 18px)")
    .toBeCloseTo(baseline.manaDivider!.height / 6, 1);
  expect(baseline.badgeDivider!.width, "an empty badge group collapses its divider").toBeCloseTo(0, 1);
  expect(baseline.badgeDivider!.opacity, "an empty badge divider is transparent").toBe(0);
  expect(baseline.badgeDivider!.marginLeft).toBe("-6px");
  expect(baseline.badgeDivider!.marginRight).toBe("-6px");
  expect(baseline.badges?.display, "an empty badge group is display:none").toBe("none");
  expect(baseline.manaDivider!.transitionProperty).toBe("opacity");
  expect(baseline.manaDivider!.transitionDuration).toBe("0.24s");

  await withHeldLabelCompletion(page, scene.kind, async () => {
    await resolveMomentScene(page, scene);
    await expect(page.locator('[data-moment-cue="monarch"]')).toHaveCSS("opacity", "1");
    const deferred = await geometry();
    expect(Number(deferred.density), "the deferred label is not at the density-5 override").toBeLessThan(5);
    expect(deferred.wrapperDeferred, "the arriving badge is deferred through the label").toBe(true);
    expect(deferred.wrapper?.display, "the deferred badge wrapper is display:none").toBe("none");
    expect(deferred.wrapper?.boxWidth, "the deferred wrapper occupies no bar width").toBe(0);
    expect(deferred.badges?.display, "a deferred-only badge group takes no bar layout").toBe("none");
    expect(deferred.badgeDivider!.width, "a deferred-only badge group collapses its divider").toBeCloseTo(0, 1);
    expect(deferred.badgeDivider!.opacity).toBe(0);
    expect(deferred.badgeDivider!.marginLeft).toBe("-6px");
    expect(deferred.badgeDivider!.marginRight).toBe("-6px");
    // The pre-existing live mana structure, divider geometry and position stay unchanged.
    expect(deferred.manaSpan!.empty).toBe(false);
    expect(deferred.manaSpan!.children).toBe(baseline.manaSpan!.children);
    expect(deferred.manaSpan!.display).toBe(baseline.manaSpan!.display);
    expectBoxClose(deferred.manaSpan!.relative, baseline.manaSpan!.relative!, "the live mana span position through the label");
    expectBoxClose(deferred.manaDivider!.relative, baseline.manaDivider!.relative!, "the normal mana divider position through the label");
    expect(deferred.manaDivider!.width).toBeCloseTo(baseline.manaDivider!.width, 1);
    expect(deferred.manaDivider!.height).toBeCloseTo(baseline.manaDivider!.height, 1);
    expect(deferred.manaDivider!.opacity).toBe(1);
    expect(deferred.manaDivider!.marginLeft).toBe(baseline.manaDivider!.marginLeft);
    expect(deferred.manaDivider!.marginRight).toBe(baseline.manaDivider!.marginRight);
    expect(Math.abs(deferred.barWidth - baseline.barWidth),
      "the deferred badge wrapper adds no bar geometry before the fold").toBeLessThanOrEqual(0.5);
  });

  await expect.poll(async () => (await geometry()).wrapperDeferred, {
    message: "the fold releases the deferred badge wrapper", timeout: 10_000,
  }).toBe(false);
  const folded = await geometry();
  expect(Number(folded.density), "the admitted badge is not at the density-5 override").toBeLessThan(5);
  expect(folded.wrapper?.display, "the fold lays the badge wrapper out").not.toBe("none");
  expect(folded.wrapper?.boxWidth, "the fold gives the badge wrapper real bar width").toBeGreaterThan(0);
  expect(folded.badges?.display, "the fold lays out the badge group").not.toBe("none");
  // Layout and position arrive at the first fold; the 240ms opacity transition settles afterwards.
  expect(folded.badgeDivider!.width, "the badge divider returns with the badge group").toBeGreaterThan(0.5);
  expect(folded.badgeDivider!.height).toBeCloseTo(baseline.manaDivider!.height, 1);
  expect(Number.parseFloat(folded.badgeDivider!.marginLeft), "the restored badge divider keeps the normal separator margin")
    .toBeCloseTo(normalMargin, 1);
  expect(Number.parseFloat(folded.badgeDivider!.marginRight)).toBeCloseTo(normalMargin, 1);
  // The pre-existing live mana structure, divider geometry and position stay unchanged.
  expect(folded.manaSpan!.empty).toBe(false);
  expect(folded.manaSpan!.children).toBe(baseline.manaSpan!.children);
  expectBoxClose(folded.manaSpan!.relative, baseline.manaSpan!.relative!, "the live mana span position at the fold");
  expectBoxClose(folded.manaDivider!.relative, baseline.manaDivider!.relative!, "the normal mana divider position at the fold");
  expect(folded.manaDivider!.width).toBeCloseTo(baseline.manaDivider!.width, 1);
  expect(folded.manaDivider!.height).toBeCloseTo(baseline.manaDivider!.height, 1);
  expect(folded.manaDivider!.opacity).toBe(1);
  expect(folded.manaDivider!.marginLeft).toBe(baseline.manaDivider!.marginLeft);
  expect(folded.manaDivider!.marginRight).toBe(baseline.manaDivider!.marginRight);
  expect(Math.abs(folded.barWidth - baseline.barWidth),
    "the admitted badge changes the bar geometry at the fold").toBeGreaterThan(0.5);
  await expect.poll(async () => (await geometry()).badgeDivider!.opacity, {
    message: "the badge divider settles visible after its real 240ms opacity transition", timeout: 2_000,
  }).toBe(1);
  await expect(page.locator(CUE)).toHaveCount(0, { timeout: 15_000 });
});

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
function withWaitingSpell(scene: MomentScene, stack: NonNullable<BoardScene["stack"]> = [0, "grizzly bears"]): MomentScene {
  const lower = boardState({ seats: scene.board.seats, stack });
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

test("a rejected designation decode keeps its cue on the glyph and reconnect warms the next cue", async ({ page }) => {
  const url = MOMENT_ART_URLS.monarch;
  // Apply a one-time failure only to the detached warmer. The response, native
  // load and subsequent native decodes still run; rendered badge art is untouched.
  await page.addInitScript((picture) => {
    const decode = HTMLImageElement.prototype.decode;
    const attempts = { started: 0, rejected: 0, decoded: 0 };
    Object.defineProperty(window, "__monarchDecodeAttempts", { value: attempts });
    HTMLImageElement.prototype.decode = async function (this: HTMLImageElement) {
      const attempt = !this.isConnected && this.src === picture ? ++attempts.started : 0;
      await decode.call(this);
      if (attempt === 1) {
        attempts.rejected += 1;
        throw new DOMException("First designation decode rejected", "EncodingError");
      }
      if (attempt > 1) attempts.decoded += 1;
    };
  }, url);
  const readAttempts = () => page.evaluate(() => (window as Window & {
    __monarchDecodeAttempts?: { started: number; rejected: number; decoded: number };
  }).__monarchDecodeAttempts);
  // Resolve two actual Courts in succession. The second has another controller,
  // so it needs new big art instead of merely flashing the first holder's badge.
  const scene = withWaitingSpell(MOMENT_SCENES.monarch!, [1, "court of cunning"]);
  await openSave(page, JSON.stringify(scene.state), "auto", {
    animationSpeedMultiplier: ANIMATION_SPEED, spellPaymentMode: "auto",
  }, bigMomentCards, MOMENT_ART);
  await expect.poll(readAttempts).toEqual({ started: 1, rejected: 1, decoded: 0 });

  const emblem = page.locator('[data-moment-cue="monarch"][data-moment-phase="label"] [data-moment-emblem]');
  await withHeldLabelCompletion(page, scene.kind, async () => {
    await resolveMomentScene(page, scene);
    await expect(emblem).toBeVisible();
    await expect(emblem).toHaveText("👑");
    await expect(emblem.locator("img")).toHaveCount(0);
    expect(await readAttempts()).toEqual({ started: 1, rejected: 1, decoded: 0 });

    const context = page.context();
    await context.setOffline(true);
    try {
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
      // Let the mounted layer consume the effective-offline transition before reconnect.
      await page.evaluate(() => {
        const { promise, resolve } = Promise.withResolvers<void>();
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        return promise;
      });
      expect(await readAttempts()).toEqual({ started: 1, rejected: 1, decoded: 0 });
    } finally {
      await context.setOffline(false);
    }
    await expect.poll(readAttempts).toEqual({ started: 2, rejected: 1, decoded: 1 });
    await expect(emblem).toHaveText("👑");
    await expect(emblem.locator("img")).toHaveCount(0);
  });
  await expect(page.locator(CUE)).toHaveCount(0);
  await resolveMomentScene(page, scene);
  const nextPicture = emblem.locator("img");
  await expect(nextPicture).toBeVisible();
  await expect(nextPicture).toHaveAttribute("src", url);
  await expect.poll(() => nextPicture.evaluate((image) =>
    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true);
});

test("the open stack stays above a held cue and its collapse button remains usable", async ({ page }) => {
  const scene = withWaitingSpell(MOMENT_SCENES.monarch!);
  await loadScene(page, scene);
  await withHeldLabelCompletion(page, scene.kind, async () => {
    await resolveMomentScene(page, scene);
    const cue = page.locator('[data-moment-cue="monarch"]');
    await expect(cue).toHaveCSS("opacity", "1");
    const panel = page.getByTestId("stack-panel");
    const collapse = panel.getByRole("button", { name: "Collapse stack panel" });
    const offset = await collapse.evaluate((button) => {
      const label = document.querySelector("[data-moment-emblem]")!.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return { x: label.x + label.width / 2 - box.x - box.width / 2, y: label.y + label.height / 2 - box.y - box.height / 2 };
    });
    await page.addStyleTag({ content: `[data-flex-zone="stackPanel"] { translate: ${offset.x}px ${offset.y}px; }` });
    await expect.poll(() => cue.evaluate((node) => {
      const box = node.querySelector("[data-moment-emblem]")!.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("button")?.ariaLabel;
    })).toBe("Collapse stack panel");
    await collapse.click();
    await expect(panel.getByTestId("stack-collapsed-tab")).toBeVisible();
    await expect(cue).toHaveCSS("opacity", "1");
  });
});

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

test("a heavy board shake leaves the held emblem at its checked viewport position", async ({ page }) => {
  const scene = MOMENT_SCENES.monarch!;
  await loadScene(page, scene);
  await withHeldLabelCompletion(page, scene.kind, async () => {
    await resolveMomentScene(page, scene);
    const cue = page.locator('[data-moment-cue="monarch"]');
    await expect(cue).toHaveCSS("opacity", "1");
    const displacement = await cue.evaluate((node) => {
      const column = node.closest<HTMLElement>("[data-game-board-column]")!;
      const start = node.getBoundingClientRect();
      const origin = column.getBoundingClientRect();
      // Stage one frame of ScreenShake's translation while the label holds.
      column.style.transform = "translate(7px, 3.5px)";
      column.style.setProperty("--undo-board-shake", "-7px -3.5px");
      const board = column.getBoundingClientRect().x - origin.x;
      const label = Math.abs(node.getBoundingClientRect().x - start.x);
      column.style.transform = "";
      column.style.removeProperty("--undo-board-shake");
      return { board, label };
    });
    expect(displacement.board).toBeGreaterThan(2);
    expect(displacement.label).toBeLessThan(0.1);
  });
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

test("a docked log keeps a right-edge desktop cue's emblem and word inside the board column", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const base = boardState({ seats: 4, creatures: [] });
  const state: Record<string, unknown> = {
    ...base,
    monarch: null,
    initiative: null,
    objects: {},
    battlefield: [],
    stack: [],
    players: (base.players as Record<string, unknown>[]).map((player) => ({
      ...player, hand: [], library: [], graveyard: [],
    })),
  };
  const { deliver } = await openOnlineFixture(page, state, {
    database: bigMomentCards,
    playerCount: 4,
    preferences: {
      animationSpeedMultiplier: 2, logPanelLastChoice: "open", multiplayerBoardLayout: "focused",
      opponentHudDensity: "compact", dismissedFlowHelpNudge: true, dismissedSandboxToolsNudge: true, dismissedReportCardNudge: true,
    },
  });
  await expect(page.locator("[data-opponent-strip] button[data-player-hud]")).toHaveCount(3, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => {
    const column = document.querySelector("[data-game-board-column]")?.getBoundingClientRect();
    return column ? Math.round(window.innerWidth - column.right) : 0;
  })).toBeGreaterThanOrEqual(300);
  const staged = await page.evaluate(() => {
    const column = document.querySelector("[data-game-board-column]")!.getBoundingClientRect();
    const tab = document.querySelector<HTMLElement>('[data-opponent-strip] button[data-player-hud="3"]')!;
    tab.style.flex = "0 0 120px";
    tab.style.width = "120px";
    tab.style.maxWidth = "120px";
    tab.style.minWidth = "0";
    const before = tab.getBoundingClientRect();
    tab.style.translate = `${column.right - 2 - before.right}px 0px`;
    const moved = tab.getBoundingClientRect();
    return { columnRight: column.right, innerWidth: window.innerWidth, tabLeft: moved.left, tabRight: moved.right };
  });
  expect(staged.columnRight, "the open log docks beside the board").toBeLessThan(staged.innerWidth - 300);
  expect(staged.tabLeft, "the staged seat sits inside the board").toBeGreaterThan(0);
  expect(staged.tabRight).toBeLessThanOrEqual(staged.columnRight + 0.5);

  deliver({ ...state, monarch: 3 }, [{ type: "MonarchChanged", data: { player_id: 3 } }]);
  const badge = page.locator('button[data-player-hud="3"] [data-designation="monarch"]');
  await expect(badge).toHaveCount(1);
  const badgeBox = await badge.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right };
  });
  expect(badgeBox.right).toBeLessThanOrEqual(staged.columnRight + 0.5);
  expect(staged.columnRight - badgeBox.right, "the seat badge sits near the column's right edge").toBeLessThan(40);

  const snapshot = () => page.evaluate(() => {
    const board = document.querySelector("[data-game-board-column]")!.getBoundingClientRect();
    const cue = document.querySelector<HTMLElement>('[data-moment-cue="monarch"][data-form="big"]');
    const emblem = cue?.querySelector<HTMLElement>("[data-moment-emblem]");
    const word = cue?.querySelector<HTMLElement>("[data-moment-word]");
    if (!cue || !emblem || !word) return null;
    const opacity = (node: Element) => {
      let value = 1;
      for (let current: Element | null = node; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden") return 0;
        value *= Number(style.opacity);
      }
      return value;
    };
    const box = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    return {
      column: { left: board.left, right: board.right },
      emblem: { ...box(emblem), opacity: opacity(emblem) },
      word: { ...box(word), opacity: opacity(word), text: (word.textContent ?? "").trim() },
    };
  });
  await expect.poll(async () => {
    const seen = await snapshot();
    return seen && seen.emblem.opacity >= 0.99 && seen.word.opacity >= 0.9 ? seen : null;
  }, { message: "the full cue reaches its hold beside the docked log", timeout: 10_000 }).not.toBeNull();
  const cue = (await snapshot())!;
  expect(cue.word.text).toBe("Monarch");
  for (const ink of [cue.emblem, cue.word]) {
    expect(ink.left, "inside the board column's left paint edge").toBeGreaterThanOrEqual(cue.column.left - 0.5);
    expect(ink.right, "inside the board column's right paint edge").toBeLessThanOrEqual(cue.column.right + 0.5);
  }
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
