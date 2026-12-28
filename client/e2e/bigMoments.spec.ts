/// <reference lib="dom" />
/// <reference lib="es2024.promise" />
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { resolveUntilLabel } from "./bigMomentActions";
import { bigMomentCards, boardState, type Json } from "./bigMomentsState";
import { MOMENT_SCENES, type MomentScene } from "./momentScenes";
import { openOnlineFixture } from "./onlineGameFixture";
import { openSave } from "./phoneLayoutState";

interface GlowWatch {
  beforeHold: boolean;
  maxBeforeHoldOpacity: number;
  inHold: boolean;
  maxHoldOpacity: number;
  heldPressOpacity: number;
  heldPressOnGroup: boolean;
}

interface SeatReplay {
  type: string;
  control: string | null;
  owner: string | null;
  inHold: boolean;
}

interface GlowSample {
  at: number;
  held: boolean;
  live: boolean;
  opacity: number;
  time: number | null;
  rate: number | null;
  duration: number | null;
}

interface StillSeat {
  hold: boolean;
  badge: boolean;
  residue: number;
  overlays: number;
  rings: number;
  cues: number;
}

declare global {
  interface Window {
    __filmStart?: () => void;
    __filmAdvance?: (deltaMs: number) => void;
    __seatHoldGate?: { release: () => void };
    __glowWatch?: GlowWatch;
    __stopGlowWatch?: () => void;
    __seatReplays?: SeatReplay[];
    __stopSeatReplayWatch?: () => void;
    __glowSamples?: GlowSample[];
    __stopGlowSample?: () => void;
  }
}

const hasCoreType = (object: Record<string, unknown>, core: string): boolean => {
  const cardTypes = object.card_types;
  if (!cardTypes || typeof cardTypes !== "object" || !("core_types" in cardTypes)) return false;
  const coreTypes = cardTypes.core_types;
  return Array.isArray(coreTypes) && coreTypes.includes(core);
};

/** A split board whose viewer seat needs a smaller fit zoom, with the viewer already holding the crown. */
function crowdedViewerState(): Record<string, unknown> {
  const base = boardState({ seats: 3, stack: [0, "court of cunning"] });
  const boardObjects = base.objects;
  if (!boardObjects || typeof boardObjects !== "object" || Array.isArray(boardObjects)) {
    throw new Error("the staged board has no objects map");
  }
  const objects = { ...boardObjects as Record<string, Record<string, unknown>> };
  const battlefield = [...(base.battlefield as number[])];
  const seatCards = Object.values(objects).filter((object) => object.owner === 0 && object.zone === "Battlefield");
  const seatLands = seatCards.filter((object) => hasCoreType(object, "Land"));
  const forest = Object.values(objects).find((object) => object.owner === 0 && object.zone === "Library" && hasCoreType(object, "Land"));
  const creature = seatCards.find((object) => hasCoreType(object, "Creature"));
  const support = Object.values(objects).find((object) => object.zone === "Stack");
  if (seatLands.length < 2 || !forest || !creature || !support) {
    throw new Error("the staged viewer seat needs two lands, a forest, a creature and a support card");
  }
  let nextId = 700;
  // The existing Mountains split into an untapped staggered group and one tapped card; a Forest joins them as
  // a third land group. In the narrow lands cell the three groups wrap onto two rows, so the middle row is
  // taller than the viewer's seat and the seat must fit below 1x. Five Grizzly Bears still collapse into the
  // pile whose count badge expands the group, and the four Court of Cunning copies stay inline in support.
  for (const [index, land] of seatLands.entries()) {
    objects[String(land.id)] = { ...land, tapped: index === 1 };
  }
  const forestId = nextId++;
  objects[String(forestId)] = { ...forest, id: forestId, owner: 0, controller: 0, zone: "Battlefield", counters: {}, tapped: false };
  battlefield.push(forestId);
  for (let i = 0; i < 3; i += 1) {
    const id = nextId++;
    objects[String(id)] = { ...creature, id, owner: 0, controller: 0, zone: "Battlefield", counters: {}, tapped: false };
    battlefield.push(id);
  }
  for (let i = 0; i < 4; i += 1) {
    const id = nextId++;
    objects[String(id)] = { ...support, id, owner: 0, controller: 0, zone: "Battlefield", counters: {}, tapped: false };
    battlefield.push(id);
  }
  delete objects[String(support.id)];
  return { ...base, objects, battlefield, stack: [], next_object_id: nextId + 10, monarch: 0 };
}

async function openCrowdedViewer(page: Page, extraPreferences: Record<string, unknown> = {}) {
  // Below the slim-bar breakpoint, the viewer's stacked HUD sits inside the fitted seat subtree.
  // Leave room for the live creature row after the split layout settles.
  // At 520px it shrank to a 2px scrollport, moving the control away from the tap.
  await page.setViewportSize({ width: 768, height: 704 });
  const state = {
    ...crowdedViewerState(),
    // The engine publishes the decision identity on the wire: the same Priority prompt and window keep these
    // derived views across every StateUpdate, so a press taken on the seat picture stays authoritative.
    derived: { waiting_for_identity: "priority-player-0", priority_window_identity: 0 },
  };
  const opened = await openOnlineFixture(page, state, {
    database: bigMomentCards, playerCount: 3,
    preferences: {
      animationSpeedMultiplier: 2, ...extraPreferences,
      multiplayerBoardLayout: "split", battlefieldCardDisplay: "full_card", cardSize: "large",
      // Keep the crowded rows inline instead of collapsing them into a summary tile the seat fit cannot measure.
      collapseLands: "off", collapseSupport: "off",
      // The narrow lands cell wraps its groups into two rows: lift the stacked HUD widget so its badge stays
      // inside the still picture and the viewport while the middle row stands taller than the seat.
      flexLayout: { landSupportRatio: 0.2, widgets: { playerHud: { dx: 0, dy: -120 } } },
      dismissedFlowHelpNudge: true, dismissedSandboxToolsNudge: true, dismissedReportCardNudge: true,
    },
  });
  const seat = page.getByTestId("player-area-0");
  await expect(seat).toBeVisible({ timeout: 30_000 });
  const readFit = () => seat.evaluate((area) => {
    const content = area.querySelector<HTMLElement>(":scope > [style*='zoom']");
    const seatBox = area.getBoundingClientRect();
    const rows = Array.from(area.querySelectorAll<HTMLElement>("[data-battlefield-row]"), (row) => {
      const rect = row.getBoundingClientRect();
      return {
        row: row.getAttribute("data-battlefield-row"),
        cards: row.querySelectorAll("[data-permanent-card]").length,
        scrolls: row.scrollHeight > row.clientHeight + 1,
        box: {
          left: Math.round(rect.left), top: Math.round(rect.top),
          right: Math.round(rect.right), bottom: Math.round(rect.bottom),
        },
      };
    });
    const outside = Array.from(area.querySelectorAll<HTMLElement>("[data-permanent-card]"), (card) => {
      const rect = card.getBoundingClientRect();
      if (!rect.width || (rect.left >= seatBox.left - 0.5 && rect.right <= seatBox.right + 0.5
        && rect.top >= seatBox.top - 0.5 && rect.bottom <= seatBox.bottom + 0.5)) return null;
      return `${card.getAttribute("data-object-id") ?? card.getAttribute("data-permanent-card")} `
        + `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)}`;
    }).filter((entry): entry is string => entry !== null);
    return {
      zoom: Number(content?.style.zoom || 1),
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      seat: {
        left: Math.round(seatBox.left), top: Math.round(seatBox.top),
        right: Math.round(seatBox.right), bottom: Math.round(seatBox.bottom),
      },
      summaries: area.querySelectorAll("[data-zone-summary]").length,
      rows,
      outside,
    };
  });
  try {
    await expect.poll(async () => (await readFit()).zoom, {
      message: "the crowded viewer seat fits smaller than full size",
    }).toBeLessThan(0.95);
  } catch (error) {
    const fit = await readFit();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${reason}\nseat fit geometry: ${JSON.stringify(fit)}`);
  }
  return { ...opened, state };
}

/** Queues only the seat's own row-resting frames while its still picture is up, so the real fit hold stays up until
 *  released. Every other frame runs normally: flushing a page-wide backlog after the tap would lay the live rows out
 *  from the trial zoom and move the control before the queued press is replayed. */
async function gateFramesWhileHeld(page: Page): Promise<void> {
  await page.evaluate(() => {
    const realRequest = window.requestAnimationFrame.bind(window);
    const realCancel = window.cancelAnimationFrame.bind(window);
    const seat = document.querySelector<HTMLElement>('[data-testid="player-area-0"]');
    const content = seat?.querySelector<HTMLElement>(":scope > [data-tap-through], :scope > .flex-col");
    if (!seat || !content) throw new Error("the viewer seat has no content to hold");
    const realQuery = content.querySelectorAll;
    const query = realQuery.bind(content);
    const waiting = new Map<number, FrameRequestCallback>();
    const looks = new Set<FrameRequestCallback>();
    let running: FrameRequestCallback | undefined;
    let next = -1;
    content.querySelectorAll = ((selector: string) => {
      if (running && selector === "[data-permanent-card]") looks.add(running);
      return query(selector);
    }) as typeof content.querySelectorAll;
    const gate = {
      release() {
        window.requestAnimationFrame = realRequest;
        window.cancelAnimationFrame = realCancel;
        content.querySelectorAll = realQuery;
        const queued = Array.from(waiting.values());
        waiting.clear();
        for (const callback of queued) realRequest(callback);
      },
    };
    window.__seatHoldGate = gate;
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      if (seat.querySelector(":scope > [data-seat-hold]") && looks.has(callback)) {
        const id = next--;
        waiting.set(id, callback);
        return id;
      }
      return realRequest((time) => {
        running = callback;
        try {
          callback(time);
        } finally {
          running = undefined;
        }
      });
    }) as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = ((id: number) => {
      if (waiting.delete(id)) return;
      realCancel(id);
    }) as typeof window.cancelAnimationFrame;
  });
}

async function releaseHeldFrames(page: Page): Promise<void> {
  await page.evaluate(() => window.__seatHoldGate?.release());
}

async function watchMomentGlow(page: Page, moment: string): Promise<void> {
  await page.evaluate((moment) => {
    const watched: GlowWatch = {
      beforeHold: false, maxBeforeHoldOpacity: 0, inHold: false, maxHoldOpacity: 0, heldPressOpacity: 0,
      heldPressOnGroup: false,
    };
    window.__glowWatch = watched;
    const opacityOf = (node: Element) => {
      let value = 1;
      for (let current: Element | null = node; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden") return 0;
        value *= Number(style.opacity);
      }
      return value;
    };
    const timer = window.setInterval(() => {
      const ring = document.querySelector<HTMLElement>(`[data-moment-glow="${moment}"]`);
      if (!ring) return;
      const opacity = opacityOf(ring);
      if (document.querySelector("[data-seat-hold]")) {
        watched.inHold = true;
        watched.maxHoldOpacity = Math.max(watched.maxHoldOpacity, opacity);
      } else {
        watched.beforeHold = true;
        watched.maxBeforeHoldOpacity = Math.max(watched.maxBeforeHoldOpacity, opacity);
      }
    }, 8);
    const onPress = (event: PointerEvent) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const hold = event.target.closest("[data-seat-hold]");
      const control = hold?.querySelector<HTMLElement>('button[aria-label="Expand Grizzly Bears group"]');
      const group = control?.getBoundingClientRect();
      if (!group || event.clientX < group.left || event.clientX > group.right
        || event.clientY < group.top || event.clientY > group.bottom) return;
      const ring = hold?.querySelector(`[data-moment-glow="${moment}"]`);
      watched.heldPressOpacity = ring ? opacityOf(ring) : 0;
      watched.heldPressOnGroup = !!control && (event.target === control || control.contains(event.target));
    };
    window.addEventListener("pointerdown", onPress, true);
    window.__stopGlowWatch = () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", onPress, true);
    };
  }, moment);
}

const readGlowWatch = (page: Page) => page.evaluate((): GlowWatch => window.__glowWatch ?? {
  beforeHold: false, maxBeforeHoldOpacity: 0, inHold: false, maxHoldOpacity: 0, heldPressOpacity: 0,
  heldPressOnGroup: false,
});

/** Samples the real glow ring's painted opacity and WAAPI clock wherever it currently lives. */
async function watchGlowClock(page: Page, moment: string): Promise<void> {
  await page.evaluate((moment) => {
    const samples: GlowSample[] = [];
    window.__glowSamples = samples;
    const started = performance.now();
    const opacityOf = (node: Element) => {
      let value = 1;
      for (let current: Element | null = node; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === "none" || style.visibility === "hidden") return 0;
        value *= Number(style.opacity);
      }
      return value;
    };
    const timer = window.setInterval(() => {
      const ring = document.querySelector<HTMLElement>(`[data-moment-glow="${moment}"]`);
      const at = performance.now() - started;
      if (!ring) {
        if (samples.length > 0 && samples.at(-1)!.time !== null) {
          samples.push({ at, held: false, live: false, opacity: 0, time: null, rate: null, duration: null });
        }
        return;
      }
      const animation = ring.getAnimations()[0];
      const endTime = animation?.effect?.getComputedTiming().endTime;
      const duration = typeof endTime === "number" && Number.isFinite(endTime) ? endTime : null;
      const held = ring.closest("[data-seat-hold]") !== null;
      samples.push({
        at,
        held,
        live: !held && ring.closest('[data-testid="player-area-0"]') !== null,
        opacity: opacityOf(ring),
        time: typeof animation?.currentTime === "number" ? animation.currentTime : null,
        rate: animation?.playbackRate ?? null,
        duration,
      });
    }, 16);
    window.__stopGlowSample = () => window.clearInterval(timer);
  }, moment);
}
const readGlowSamples = (page: Page) => page.evaluate((): GlowSample[] => window.__glowSamples ?? []);

/**
 * Census every untrusted replay event across the whole seat owner, held picture and live content alike:
 * extra moves/cancellations and events aimed at another control or outside the seat are counted, not hidden.
 */
async function watchSeatReplay(page: Page): Promise<void> {
  await page.evaluate(() => {
    const types = ["pointerdown", "pointermove", "pointerup", "pointercancel", "click", "contextmenu", "mousedown", "mouseup"];
    const seen: SeatReplay[] = [];
    window.__seatReplays = seen;
    const record = (event: Event) => {
      if (event.isTrusted) return;
      const target = event.target instanceof Element ? event.target : null;
      const control = target?.closest("button, a[href], [role='button']");
      const owner = target?.closest('[data-testid^="player-area-"]');
      seen.push({
        type: event.type,
        control: control?.getAttribute("aria-label") ?? control?.textContent?.trim() ?? null,
        owner: owner?.getAttribute("data-testid") ?? null,
        inHold: !!target?.closest("[data-seat-hold]"),
      });
    };
    for (const type of types) document.addEventListener(type, record, true);
    window.__stopSeatReplayWatch = () => {
      for (const type of types) document.removeEventListener(type, record, true);
    };
  });
}

const readStillSeat = (page: Page) => page.evaluate((): StillSeat => {
  const hold = document.querySelector<HTMLElement>("[data-seat-hold]");
  const badge = hold?.querySelector<HTMLElement>('[role="img"][aria-label="Monarch"], [aria-label="Monarch"]') ?? null;
  const residue = badge
    ? Array.from(badge.querySelectorAll<HTMLElement>("*")).filter((node) => /inset/.test(getComputedStyle(node).boxShadow)).length
    : 0;
  return {
    hold: hold !== null,
    badge: badge !== null,
    residue,
    overlays: hold?.querySelectorAll("[data-moment-glow], [data-moment-overlay]").length ?? 0,
    rings: document.querySelectorAll('[data-moment-glow="monarch"]').length,
    cues: document.querySelectorAll('[data-moment-cue="monarch"], [data-moment-flight="monarch"]').length,
  };
});

async function holdViewerSeat(page: Page) {
  await page.setViewportSize({ width: 772, height: 704 });
  const hold = page.locator('[data-testid="player-area-0"] > [data-seat-hold]');
  await expect(hold).toHaveCount(1, { timeout: 15_000 });
  await expect(hold.locator('[aria-label="Monarch"]')).toBeVisible();
  return hold;
}

async function groupExpandPoint(page: Page): Promise<{ x: number; y: number }> {
  const button = page.locator('[data-testid="player-area-0"] > [data-seat-hold] button[aria-label="Expand Grizzly Bears group"]');
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box, "the still seat draws its group control").not.toBeNull();
  if (!box) throw new Error("the still seat draws its group control");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const liveCollapsedGroup = '[data-testid="player-area-0"] > [data-tap-through] button[aria-label="Collapse Grizzly Bears group"]';

/** What the live seat shows at the tap's coordinates once the frames are back, for a failed replay's report. */
async function readTapGeometry(page: Page, point: { x: number; y: number }) {
  return page.evaluate(({ x, y }) => {
    const box = (node: Element | null) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)];
    };
    const describe = (node: Element | null) => node ? {
      tag: node.tagName.toLowerCase(),
      aria: node.getAttribute("aria-label"),
      testid: node.getAttribute("data-testid"),
      control: node.closest("button")?.getAttribute("aria-label") ?? null,
      box: box(node),
    } : null;
    const area = document.querySelector<HTMLElement>('[data-testid="player-area-0"]');
    const hold = area?.querySelector<HTMLElement>(":scope > [data-seat-hold]") ?? null;
    const content = area?.querySelector<HTMLElement>(":scope > [data-tap-through], :scope > .flex-col") ?? null;
    const hit = describe(document.elementsFromPoint(x, y).find((node) => !hold?.contains(node)) ?? null);
    const rows = content
      ? Array.from(content.querySelectorAll<HTMLElement>("[data-battlefield-row]"), (row) => ({
        row: row.getAttribute("data-battlefield-row"),
        cards: row.querySelectorAll("[data-permanent-card]").length,
        scrolls: row.scrollHeight > row.clientHeight + 1,
        box: box(row),
      }))
      : [];
    return {
      point: { x, y },
      hold: hold !== null,
      zoom: content?.style.zoom || "1",
      atHold: box(hold?.querySelector('button[aria-label="Expand Grizzly Bears group"]') ?? null),
      liveExpand: box(content?.querySelector('button[aria-label="Expand Grizzly Bears group"]') ?? null),
      liveCollapse: box(content?.querySelector('button[aria-label="Collapse Grizzly Bears group"]') ?? null),
      hit,
      rows,
      cards: content?.querySelectorAll("[data-permanent-card]").length ?? 0,
    };
  }, point);
}

/** After a press whose refit may replay independently while the still picture is up: witness the one live replay and the persisted state. */
async function expectReplayedTapExpandsLiveGroup(page: Page, hold: Locator, point: { x: number; y: number }): Promise<void> {
  try {
    await releaseHeldFrames(page);
    const collapse = page.locator(liveCollapsedGroup);
    await expect(collapse).toBeVisible();
    await expect(hold, "the refit ends after its queued tap is replayed").toHaveCount(0);
    await page.evaluate(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      await promise;
    });
    await expect(collapse, "the live expanded group persists after the refit settles").toBeVisible();
    const replay = await page.evaluate((): SeatReplay[] => window.__seatReplays ?? []);
    expect(replay, "the entire settled replay is a single sequence into the live group control").toEqual(
      ["pointerdown", "pointerup", "click"].map((type) => ({
        type, control: "Expand Grizzly Bears group", owner: "player-area-0", inHold: false,
      })),
    );
  } catch (error) {
    const geometry = await readTapGeometry(page, point);
    const replay = await page.evaluate((): SeatReplay[] => window.__seatReplays ?? []);
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nrefit tap geometry: ${JSON.stringify({ replay, after: geometry })}`);
  }
}

interface TapBox { x: number; y: number; width: number; height: number }
const crownFlight = '[data-moment-flight="monarch"]';
const crownFold = '[data-moment-cue="monarch"][data-moment-phase="fold"] [data-moment-emblem]';
const crownRest = '[data-moment-cue="monarch"][data-moment-phase="label"]';

/** Pause only real crown transforms, before they can run past the sample. */
async function freezeCrownRoutes(page: Page): Promise<void> {
  await page.evaluate((selector) => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
      const animation = animate.apply(this, args);
      const frames = args[0];
      if (this.matches(selector) && Array.isArray(frames) && frames.some(({ transform }) => typeof transform === "string")) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animation;
    };
  }, `${crownFlight}, ${crownFold}`);
}

async function fullCrownAtRest(page: Page): Promise<[TapBox, TapBox]> {
  const label = page.locator(crownRest);
  const emblem = label.locator("[data-moment-emblem]");
  const word = label.locator("[data-moment-word]");
  await expect(label).toHaveCSS("opacity", "1");
  await expect(word).toHaveCSS("opacity", "1");
  await expect(emblem).toBeVisible();
  await expect(word).toBeVisible();
  const [emblemBox, wordBox] = await Promise.all([emblem.boundingBox(), word.boundingBox()]);
  if (!emblemBox || !wordBox) throw new Error("The full resting crown and word must both paint");
  return [emblemBox, wordBox];
}

function expectRestClearsButton([emblem, word]: [TapBox, TapBox], button: TapBox): void {
  const overlaps = [emblem, word].map((box) => ({
    x: Math.max(0, Math.min(box.x + box.width, button.x + button.width) - Math.max(box.x, button.x)),
    y: Math.max(0, Math.min(box.y + box.height, button.y + button.height) - Math.max(box.y, button.y)),
  }));
  expect(overlaps.map(({ x, y }) => x * y), JSON.stringify({ emblem, word, button })).toEqual([0, 0]);
}

async function readCrownGeometry(page: Page) {
  return page.evaluate(() => {
    const box = (node: Element | null) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const flight = document.querySelector<HTMLElement>('[data-moment-flight="monarch"]');
    const animation = flight?.getAnimations()[0];
    const cue = document.querySelector<HTMLElement>('[data-moment-cue="monarch"]');
    return {
      flight: box(flight),
      emblem: box(document.querySelector("[data-moment-emblem]")),
      word: box(document.querySelector("[data-moment-word]")),
      phase: cue?.dataset.momentPhase ?? null,
      animation: animation ? {
        playState: animation.playState,
        currentTime: animation.currentTime,
        duration: Number(animation.effect?.getComputedTiming().duration ?? Number.NaN),
      } : null,
      buttons: Array.from(document.querySelectorAll('[data-testid="player-area-0"] button'), (node) => ({
        label: node.getAttribute("aria-label"), box: box(node),
      })),
    };
  });
}

/**
 * Seek the circular ink (not just its bounding box) to a real hit target. Only calibration may
 * translate the count button. The measured route checks hit testing with the button left alone.
 */
async function sampleCrownTap(crown: Locator, control: Locator, staging?: "flight" | [TapBox, TapBox]) {
  await expect(crown).toBeVisible();
  const target = await control.elementHandle();
  return crown.evaluate((node, { target, staging }) => {
    if (!(target instanceof HTMLElement)) return null;
    const motion = node.getAnimations().find(({ effect }) => effect instanceof KeyframeEffect
      && effect.getKeyframes().some(({ transform }) => typeof transform === "string"));
    if (!motion?.effect) return null;
    const duration = Number(motion.effect.getComputedTiming().duration);
    const box = target.getBoundingClientRect();
    const scaleX = box.width / target.offsetWidth;
    const scaleY = box.height / target.offsetHeight;
    motion.currentTime = 0;
    const start = node.getBoundingClientRect();
    motion.currentTime = duration * 0.999;
    const end = node.getBoundingClientRect();
    /** Distance from the button centre to the ink centre as a fraction of the painted circle's radius. */
    const circularDistance = (ink: DOMRect, x: number, y: number) => {
      const radius = Math.min(ink.width, ink.height) / 2;
      return radius > 0 ? Math.hypot(x - ink.x - ink.width / 2, y - ink.y - ink.height / 2) / radius : Infinity;
    };
    let best = { time: 0, distance: Infinity, translate: "" };
    for (let step = 1; step < 100; step++) {
      const time = duration * step / 100;
      motion.currentTime = time;
      const ink = node.getBoundingClientRect();
      const cx = ink.x + ink.width / 2;
      const cy = ink.y + ink.height / 2;
      if (staging) {
        const dx = (cx - box.x - box.width / 2) / scaleX;
        const dy = staging === "flight" ? 0 : (cy - box.y - box.height / 2) / scaleY;
        target.style.translate = `${dx}px ${dy}px`;
      }
      const button = target.getBoundingClientRect();
      const x = button.x + button.width / 2;
      const y = button.y + button.height / 2;
      if (!target.contains(document.elementFromPoint(x, y))) continue;
      if (Array.isArray(staging) && staging.some((rest) => button.left < rest.x + rest.width && rest.x < button.right
        && button.top < rest.y + rest.height && rest.y < button.bottom)) continue;
      const distance = circularDistance(ink, x, y);
      if (distance < best.distance) best = { time, distance, translate: target.style.translate };
      // On return the first clear point with the button centered in the ink suffices.
      if (Array.isArray(staging) && distance < 0.1) break;
    }
    if (staging) target.style.translate = best.translate;
    motion.currentTime = best.time;
    const button = target.getBoundingClientRect();
    const ink = node.getBoundingClientRect();
    const x = button.x + button.width / 2;
    const y = button.y + button.height / 2;
    const liveTarget = target.contains(document.elementFromPoint(x, y));
    // Paint-order witness: make only the real crown ink targetable for this probe, prove it is the
    // topmost painted element at the crossing (not behind the control), then restore its inline style.
    const priorPointerEvents = node.style.pointerEvents;
    let crownHit = false;
    try {
      node.style.pointerEvents = "auto";
      const hit = document.elementFromPoint(x, y);
      crownHit = !!hit && (hit === node || node.contains(hit));
    } finally {
      if (priorPointerEvents) node.style.pointerEvents = priorPointerEvents;
      else node.style.removeProperty("pointer-events");
    }
    return {
      x, y, distance: circularDistance(ink, x, y), time: best.time, duration,
      end: { x: end.x + end.width / 2, y: end.y + end.height / 2 },
      displacement: Math.hypot(ink.x + ink.width / 2 - start.x - start.width / 2,
        ink.y + ink.height / 2 - start.y - start.height / 2),
      painted: node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
      liveTarget, crownHit,
      translate: target.style.translate,
    };
  }, { target, staging });
}

test.describe("touch during a transfer", () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: true, isMobile: false, deviceScaleFactor: 1 });

  test("a tap through the flying crown opens the ×2 pile", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const before = boardState({ seats: 2, creatures: ["grizzly bears", "grizzly bears"], extra: { monarch: 1 } });
    const { deliver, actions } = await openOnlineFixture(page, before, {
      database: bigMomentCards, playerCount: 2, preferences: { animationSpeedMultiplier: 2 },
    });
    // Stage the former holder's own grouped pile beside its source badge: near the
    // start of the flight the endpoint's resting variation moves the crossing far less.
    const pileArea = page.getByTestId("player-area-1");
    const count = pileArea.getByRole("button", { name: "Expand Grizzly Bears group", exact: true });
    await expect(count).toHaveText("×2");
    const source = page.locator('[data-player-hud="1"] [data-designation="monarch"]').filter({ visible: true });
    await expect(source).toBeVisible();

    const transfer = () => deliver({ ...before, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
    // Calibrate the flight's real resting place in the same deferred-bar layout. This only
    // picks a stationary board position for the pile count before the measured transfer starts;
    // every assertion below measures that transfer's own flight and resting emblem/word.
    transfer();
    const calibrationRest = await fullCrownAtRest(page);
    const calibrationCenter = {
      x: calibrationRest[0].x + calibrationRest[0].width / 2,
      y: calibrationRest[0].y + calibrationRest[0].height / 2,
    };
    deliver(before, []);
    await expect(page.locator('[data-moment-cue="monarch"], [data-moment-flight="monarch"], [data-moment-glow="monarch"]')).toHaveCount(0);
    await expect(source, "the source badge is back after the calibration transfer is cleared").toBeVisible();
    await expect(count).toHaveText("×2");
    await expect(count).toBeVisible();
    await page.evaluate(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      await promise;
    });
    const [sourceBox, countBox] = await Promise.all([source.boundingBox(), count.boundingBox()]);
    if (!sourceBox || !countBox) throw new Error("The source badge and pile count must paint before the measured transfer");
    const sourceCenter = { x: sourceBox.x + sourceBox.width / 2, y: sourceBox.y + sourceBox.height / 2 };
    const countCenter = { x: countBox.x + countBox.width / 2, y: countBox.y + countBox.height / 2 };
    const spanY = calibrationCenter.y - sourceCenter.y;
    const fraction = Math.abs(spanY) > 1 ? (countCenter.y - sourceCenter.y) / spanY : 0.5;
    const crossingX = sourceCenter.x + fraction * (calibrationCenter.x - sourceCenter.x);
    await count.evaluate((node, dx) => {
      if (!(node instanceof HTMLElement)) throw new Error("The pile count must be an HTML control");
      const scale = node.getBoundingClientRect().width / (node.offsetWidth || 1);
      node.style.translate = `${dx / (scale || 1)}px 0px`;
    }, crossingX - countCenter.x);
    const staged = await count.boundingBox();
    if (!staged) throw new Error("The staged pile count did not paint");
    expect(Math.abs(staged.x + staged.width / 2 - crossingX),
      "the pile count is staged on the incoming crossing in board geometry before the transfer")
      .toBeLessThanOrEqual(0.6);
    expect(Math.abs(staged.y - countBox.y), "the pile count stays in its real row while staged").toBeLessThanOrEqual(0.1);
    await expect(count, "the staged pile count remains a real visible control").toBeVisible();

    await freezeCrownRoutes(page);
    const flight = page.locator(crownFlight);
    transfer();
    await expect(flight, "the measured transfer is admitted with the count already crossing its route").toBeVisible();
    // The measured flight is the one that is tapped and the one whose own rest is checked.
    const tap = await sampleCrownTap(flight, count);
    if (!tap) throw new Error("The measured flight did not reach the staged pile count");
    expect(tap, JSON.stringify({ tap, staged, calibrationCenter })).toMatchObject({ painted: true, liveTarget: true, crownHit: true });
    expect(tap.distance, JSON.stringify({ tap, staged, calibrationCenter })).toBeLessThan(0.8);
    expect(tap.displacement).toBeGreaterThan(1);
    expect(tap.time).toBeGreaterThan(0);
    expect(tap.time).toBeLessThan(tap.duration);
    expect(await count.boundingBox(), "the measured flight does not move the staged control").toEqual(staged);

    const actionsBeforeTap = actions.length;
    await page.touchscreen.tap(tap.x, tap.y);
    await expect(pileArea.getByRole("button", { name: "Collapse Grizzly Bears group", exact: true })).toBeVisible();
    expect(actions).toHaveLength(actionsBeforeTap);

    // Follow the measured flight to its own resting emblem and word for clearance; the tap already
    // happened, so a layout change cannot be mistaken for the prior calibration's rest.
    try {
      await flight.evaluate((node) => node.getAnimations()[0]?.play());
      const rest = await fullCrownAtRest(page);
      expectRestClearsButton(rest, staged);
      const [restingEmblem] = rest;
      expect(Math.hypot(tap.end.x - restingEmblem.x - restingEmblem.width / 2,
        tap.end.y - restingEmblem.y - restingEmblem.height / 2), JSON.stringify({ tap, staged, rest, calibrationRest })).toBeLessThan(1);
    } catch (error) {
      const measured = await readCrownGeometry(page);
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nmeasured flight ${JSON.stringify({ tap, staged, measured })}`);
    }
  });

  for (const control of ["slim bar's +N Details", "battlefield ×2 pile"] as const) {
    test(`a tap through the folding crown opens the ${control}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const pile = control === "battlefield ×2 pile";
      const board = boardState({
        seats: 2, creatures: pile ? ["grizzly bears", "grizzly bears"] : [],
        extra: { city_blessing: [0], enduring_story: [0] },
      });
      const before = {
        ...board,
        players: (board.players as Record<string, unknown>[]).map((player, seat) => seat === 0 ? {
          ...player, energy: 2, poison_counters: 3, speed: 2, player_counters: { Rad: 3, Experience: 4 },
        } : player),
      };
      const { deliver, actions } = await openOnlineFixture(page, before, {
        database: bigMomentCards, playerCount: 2, preferences: { animationSpeedMultiplier: 2, vfxQuality: "full" },
      });
      await expect(page.getByTestId("bar-life")).toBeVisible();
      // Widen the badge row, not the HUD: the real fit ladder will put every badge behind +N.
      await page.addStyleTag({ content: "[data-bottom-player-hud] [data-plate-badges] > * { min-width: 100vw; }" });
      await page.setViewportSize({ width: 1279, height: 720 });
      await expect(page.locator("[data-bottom-player-hud] [data-plate-badges]")).toHaveAttribute("data-badge-cap", "0");
      const area = page.getByTestId("player-area-0");
      const chip = page.getByTestId("bar-more-badges");
      const button = pile ? area.getByRole("button", { name: "Expand Grizzly Bears group", exact: true }) : chip;
      await expect(button).toBeVisible();
      await expect(button).toBeEnabled();
      if (pile) await expect(button).toHaveText("×2");
      else await expect(button).toHaveAttribute("aria-expanded", "false");

      await freezeCrownRoutes(page);
      const emblem = page.locator(crownFold);
      const takeCrown = () => deliver({ ...before, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
      let staged: TapBox;
      if (pile) {
        takeCrown();
        const rest = await fullCrownAtRest(page);
        const calibration = await sampleCrownTap(emblem, button, rest);
        expect(calibration?.distance, JSON.stringify(calibration)).toBeLessThan(0.8);
        deliver(before, []);
        await expect(page.locator('[data-moment-cue="monarch"]')).toHaveCount(0);
        const box = await button.boundingBox();
        if (!box) throw new Error("The fold's stationary control did not paint");
        staged = box;
        takeCrown();
        expectRestClearsButton(await fullCrownAtRest(page), staged);
      } else {
        // The +N chip is the landing destination and may lay out on designation; freeze the
        // position where the real fold begins, then check paint order and the tap within that fold.
        takeCrown();
        const rest = await fullCrownAtRest(page);
        await expect(emblem).toBeVisible();
        const box = await button.boundingBox();
        if (!box) throw new Error("The fold's stationary control did not paint");
        staged = box;
        expectRestClearsButton(rest, staged);
      }
      const tap = await sampleCrownTap(emblem, button);
      if (!tap) throw new Error("The fold did not reach the stationary control");
      expect(tap, JSON.stringify(tap)).toMatchObject({ painted: true, liveTarget: true, crownHit: true });
      expect(tap.distance, JSON.stringify(tap)).toBeLessThan(0.95);
      expect(tap.displacement).toBeGreaterThan(1);
      expect(await button.boundingBox(), JSON.stringify({ tap, staged })).toEqual(staged);
      const actionsBeforeTap = actions.length;
      try {
        await page.touchscreen.tap(tap.x, tap.y);
        if (pile) await expect(area.getByRole("button", { name: "Collapse Grizzly Bears group", exact: true })).toBeVisible();
        else {
          await expect(chip).toHaveAttribute("aria-expanded", "true");
          await expect(page.getByRole("dialog", { name: "Bar details" })).toBeVisible();
        }
      } catch (error) {
        const measured = await readCrownGeometry(page);
        throw new Error(`${error instanceof Error ? error.message : String(error)}\nfold crossing ${JSON.stringify({ tap, staged, measured })}`);
      }
      expect(actions).toHaveLength(actionsBeforeTap);
    });
  }
});

test.describe("the big moments on a desktop board", () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  async function load(page: Page, scene: MomentScene, speed = 2): Promise<void> {
    await openSave(page, JSON.stringify(scene.state), "auto", { animationSpeedMultiplier: speed, spellPaymentMode: "auto" }, bigMomentCards);
    await expect(page.locator("[data-moment-cue]")).toHaveCount(0);
  }

  test("taking the initiative shows its label, then the label goes", async ({ page }) => {
    await load(page, MOMENT_SCENES.initiative!);
    // Seat 0 resolves Seasoned Dungeoneer, then its enters trigger.
    const label = await resolveUntilLabel(page, "initiative");
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("simultaneous transfers paint initiative at commit, then land the crown and flash initiative", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const before = boardState({ seats: 2, creatures: [], extra: { monarch: 1, initiative: 1 } });
    const { deliver } = await openOnlineFixture(page, before, {
      database: bigMomentCards, playerCount: 2, preferences: { animationSpeedMultiplier: 2 },
    });
    const atSeat = (seat: number, kind: string) =>
      page.locator(`[data-player-hud="${seat}"] [data-designation="${kind}"]`).filter({ visible: true });
    await expect(atSeat(1, "monarch")).toHaveCount(1);
    await expect(atSeat(1, "initiative")).toHaveCount(1);

    const recording = await page.evaluateHandle(() => {
      const result = {
        committed: false, travelFrames: 0, labelFrames: 0,
        initiativeDuringTravel: true, initiativeDuringLabel: true, formerCrownGone: true,
        flight: false, reserved: false, landed: false, premature: false,
        initiativeMotion: false, flash: false, misordered: false, misplaced: false, blink: false, done: false,
      };
      const designated = (seat: number, kind: string) =>
        Array.from(document.querySelectorAll(`[data-player-hud="${seat}"] [data-designation="${kind}"]`));
      const drawn = (node: Element | undefined | null) =>
        node?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ?? false;
      const frame = () => {
        // The arriving crown is deferred (display:none) until its fold. Detect the
        // committed board from the new Initiative badge and its source change instead.
        result.committed ||= designated(0, "initiative").length > 0 && designated(1, "initiative").length === 0;
        if (result.committed) {
          const crowns = designated(0, "monarch");
          const crown = crowns.find(drawn) ?? null;
          const initiative = designated(0, "initiative").find(drawn) ?? null;
          result.initiativeMotion ||= !!document.querySelector(
            '[data-moment-flight="initiative"], [data-moment-cue="initiative"]',
          );
          result.formerCrownGone &&= designated(1, "monarch").length === 0;
          result.blink ||= !drawn(initiative) || (result.landed && !drawn(crown));
          if (crowns.length > 0 && !crown) result.reserved = true;
          const flightNode = document.querySelector('[data-moment-flight="monarch"]');
          if (drawn(flightNode)) {
            result.flight = true;
            result.travelFrames += 1;
            result.initiativeDuringTravel &&= drawn(initiative);
          }
          const label = document.querySelector('[data-moment-cue="monarch"][data-moment-phase="label"]');
          if (label && drawn(label.querySelector("[data-moment-emblem]"))) {
            result.labelFrames += 1;
            result.initiativeDuringLabel &&= drawn(initiative);
          }
          if (!result.landed && crown) {
            result.landed = true;
            const emblem = document.querySelector('[data-moment-cue="monarch"][data-moment-phase="fold"] [data-moment-emblem]');
            result.premature = !emblem || drawn(emblem);
          }
          const glow = document.querySelector('[data-moment-glow="initiative"]');
          if (glow && drawn(glow) && initiative) {
            result.flash = true;
            result.misordered ||= !result.flight || !!document.querySelector('[data-moment-cue="monarch"], [data-moment-flight="monarch"]');
            const a = glow.getBoundingClientRect();
            const b = initiative.getBoundingClientRect();
            result.misplaced ||= Math.hypot(a.left + a.width / 2 - b.left - b.width / 2,
              a.top + a.height / 2 - b.top - b.height / 2) > 3;
          }
          result.done = result.flash && !glow;
        }
        if (!result.done) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return result;
    });
    deliver({ ...before, monarch: 0, initiative: 0 }, [
      { type: "MonarchChanged", data: { player_id: 0 } },
      { type: "InitiativeTaken", data: { player_id: 0 } },
    ]);
    await expect.poll(async () => (await recording.jsonValue()).done).toBe(true);
    const recorded = await recording.jsonValue();
    expect(recorded, JSON.stringify(recorded)).toMatchObject({
      committed: true, flight: true, reserved: true, landed: true, premature: false,
      initiativeMotion: false, flash: true, misordered: false, misplaced: false, blink: false, done: true,
      formerCrownGone: true, initiativeDuringTravel: true, initiativeDuringLabel: true,
    });
    expect(recorded.travelFrames, "the crown's incoming travel was sampled while initiative stayed painted").toBeGreaterThan(0);
    expect(recorded.labelFrames, "the crown's label hold was sampled while initiative stayed painted").toBeGreaterThan(0);
    await expect(atSeat(0, "monarch")).toHaveCSS("opacity", "1");
    await expect(atSeat(0, "initiative")).toHaveCSS("opacity", "1");
  });

  test("a protected HUD control mounted during the crown flight can reject its last handoff frame", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const before = boardState({ seats: 2, creatures: [], extra: { monarch: 0 } });
    const { state: auraSave } = JSON.parse(
      readFileSync(new URL("./auraCopyChoiceControl.state.json", import.meta.url), "utf8"),
    ) as { state: { objects: { "181": Json } } };
    const cards = JSON.parse(readFileSync(new URL("./auraCopyChoiceControl.cards.json", import.meta.url), "utf8")) as Json;
    const { deliver } = await openOnlineFixture(page, before, {
      database: { ...bigMomentCards, ...cards }, playerCount: 2, preferences: { animationSpeedMultiplier: 2 },
    });
    await expect(page.locator('[data-player-hud="0"] [data-designation="monarch"]').filter({ visible: true })).toHaveCount(1);
    const blocker = page.getByRole("button", { name: "1 enchantment on this player", exact: true });
    await expect(blocker).toHaveCount(0);
    await freezeCrownRoutes(page);
    const transferred = { ...before, monarch: 1 };
    deliver(transferred, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    const flight = page.locator(crownFlight);
    await expect(flight).toBeVisible();
    const keyframes = await flight.evaluate((node) => (node.getAnimations()[0]?.effect as KeyframeEffect).getKeyframes());
    const travelled = await flight.evaluate(async (node) => {
      const motion = node.getAnimations()[0]!;
      const from = node.getBoundingClientRect();
      const duration = Number(motion.effect!.getComputedTiming().duration);
      motion.play();
      for (let frames = 0; frames < 120 && node.isConnected; frames += 1) {
        const { promise, resolve } = Promise.withResolvers<void>();
        requestAnimationFrame(() => resolve());
        await promise;
        if (Number(motion.currentTime) < duration / 4) continue;
        motion.pause();
        const mid = node.getBoundingClientRect();
        return Math.hypot(mid.x - from.x, mid.y - from.y);
      }
      throw new Error("The native crown motion did not advance");
    });
    expect(travelled, "the native flight has left its source before the control exists").toBeGreaterThan(2);
    await expect(blocker).toHaveCount(0);
    const splitter = page.locator('[data-flex-splitter="top"]');
    await expect(splitter).toHaveCount(0);
    await page.keyboard.press("Control+Shift+L");
    await expect(splitter, "a real protected layout grip opens after travel starts").toBeVisible();
    const middle = await splitter.evaluate((node, flightSelector) => {
      const grip = node.lastElementChild;
      const flight = document.querySelector<HTMLElement>(flightSelector);
      if (!(node instanceof HTMLElement) || !(grip instanceof HTMLElement) || !flight) {
        throw new Error("The native flight and the real layout grip must both paint");
      }
      const { x, y, width, height } = flight.getBoundingClientRect();
      const at = { x: x + width / 2, y: y + height / 2 };
      const current = grip.getBoundingClientRect();
      node.style.translate = `0 ${at.y - current.top - current.height / 2}px`;
      grip.style.translate = `${at.x - current.left - current.width / 2}px 0`;
      const now = grip.getBoundingClientRect();
      const overlaps = now.left < at.x && now.right > at.x && now.top < at.y && now.bottom > at.y;
      const painted = grip.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const saved = flight.style.pointerEvents;
      flight.style.pointerEvents = "auto";
      try {
        const top = document.elementFromPoint(at.x, at.y);
        return { overlaps, painted, gripPaintsAboveFlight: top !== null && grip.contains(top) };
      } finally {
        flight.style.pointerEvents = saved;
      }
    }, crownFlight);
    expect(middle, "the protected grip paints above the airborne crown at the actual overlap")
      .toEqual({ overlaps: true, painted: true, gripPaintsAboveFlight: true });
    await page.keyboard.press("Escape");
    await expect(splitter).toHaveCount(0);
    expect(await flight.evaluate((node) => (node.getAnimations()[0]?.effect as KeyframeEffect).getKeyframes()))
      .toEqual(keyframes);

    // A second board commit really mounts a protected control in the source HUD.
    // Only its geometry is staged, and only once the fixed endpoint has passed its first check.
    deliver({
      ...transferred,
      objects: { ...before.objects as Json, 181: auraSave.objects["181"] },
      battlefield: [...before.battlefield as number[], 181],
      derived: { ...before.derived as Json, auras_attached_to_player: { 0: [181] } },
    }, []);
    await expect(blocker).toBeVisible();
    const sampled = await blocker.evaluate(async (node, { flightSelector, restSelector }) => {
      const flight = document.querySelector<HTMLElement>(flightSelector);
      const motion = flight?.getAnimations()[0];
      if (!flight || !motion || !(node instanceof HTMLElement)) throw new Error("The real flight and HUD control must be mounted");
      const frame = () => {
        const { promise, resolve } = Promise.withResolvers<void>();
        requestAnimationFrame(() => resolve());
        return promise;
      };
      const fading = () => flight.getAnimations().some((animation) => animation !== motion);
      motion.finish();
      await motion.finished;
      // CueFlight already queued its next callback. This sample follows that check
      // in the first finished frame, before its separately queued handoff frame.
      await frame();
      const first = { fly: flight.isConnected, fade: fading(), label: !!document.querySelector(restSelector) };
      const end = flight.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      const x = end.left + end.width / 2;
      const y = end.top + end.height / 2;
      const scale = box.width / node.offsetWidth;
      node.style.translate = `${(x - box.left - box.width / 2) / scale}px ${(y - box.top - box.height / 2) / scale}px`;
      const hit = document.elementFromPoint(x, y);
      const protectedPoint = hit !== null && node.contains(hit) && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      await frame();
      return {
        first, protectedPoint, second: { fly: flight.isConnected, fade: fading(), label: !!document.querySelector(restSelector) },
      };
    }, { flightSelector: crownFlight, restSelector: crownRest });
    expect(sampled.first, "the first clear endpoint frame can paint but cannot promote the label").toEqual({ fly: true, fade: false, label: false });
    expect(sampled.protectedPoint, "the live button now occupies the fixed endpoint").toBe(true);
    expect(sampled.second, "the new obstruction forces an endpoint fade, not a label").toEqual({ fly: true, fade: true, label: false });
    await expect(page.locator('[data-player-hud="1"] [data-moment-glow="monarch"]').filter({ visible: true })).toHaveCount(1);
    await expect(flight).toHaveCount(0);
    await blocker.click();
    await expect(page.getByRole("dialog", { name: "You", exact: true })).toBeVisible();
  });

  test("a resize during the monarch fold reveals the badge without landing at the old spot", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const before = boardState({ seats: 2, creatures: [], extra: { monarch: 1 } });
    const { deliver, sockets } = await openOnlineFixture(page, before, {
      database: bigMomentCards, playerCount: 2, preferences: { animationSpeedMultiplier: 2 },
    });
    // deliver sends a raw StateUpdate on the fixture socket. The board is ready only once the client has joined,
    // parsed the socket's GameStarted, and drawn both real seats with the old monarch's badge.
    await expect(page.getByTestId("player-area-0")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("player-area-1")).toBeVisible();
    await expect(page.locator('[data-player-hud="1"] [data-designation="monarch"]').filter({ visible: true }),
      "the old holder's badge is drawn from the joined state").toHaveCount(1);
    expect(sockets, "the page joined the fixture socket once").toHaveLength(1);

    const foldSelector = '[data-moment-cue="monarch"][data-moment-phase="fold"] [data-moment-emblem]';
    // Pause the real transform as it is created. Only a stale-destination check can now end the fold.
    await page.evaluate((selector) => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function patched(this: Element, ...args: Parameters<typeof animate>) {
        const animation = animate.apply(this, args);
        const frames = args[0];
        if (this.matches(selector) && Array.isArray(frames) && frames.some((frame) => typeof frame.transform === "string")) {
          animation.pause();
          animation.currentTime = Number(animation.effect?.getComputedTiming().endTime) / 2;
        }
        return animation;
      };
    }, foldSelector);
    deliver({ ...before, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
    const emblem = page.locator(foldSelector);
    await expect(emblem).toBeVisible();
    const displacement = await emblem.evaluate((node) => {
      const glide = node.getAnimations().find((animation) => animation.playState === "paused");
      if (!glide || typeof glide.currentTime !== "number") return 0;
      const rect = node.getBoundingClientRect();
      const frozenAt = glide.currentTime;
      glide.currentTime = 0;
      const start = node.getBoundingClientRect();
      glide.currentTime = frozenAt;
      return Math.hypot(rect.x - start.x, rect.y - start.y);
    });
    expect(displacement, "the frozen fold has left its origin").toBeGreaterThan(1);
    const badge = page.locator('[data-player-hud="0"] [data-designation="monarch"]');
    await expect(badge, "the destination badge stays pending while the glide is frozen").toHaveAttribute("data-moment-pending", "");
    await expect(badge).toHaveCSS("opacity", "0");
    const oldBox = (await badge.boundingBox())!;

    await page.setViewportSize({ width: 1440, height: 720 });
    try {
      await expect.poll(async () => Math.abs(((await badge.boundingBox())?.x ?? oldBox.x) - oldBox.x), {
        message: "the resized layout moves the destination badge away from the frozen glide's old end",
      }).toBeGreaterThan(8);
      await expect(badge).not.toHaveAttribute("data-moment-pending");
      await expect(badge).toHaveCSS("opacity", "1");
      await expect(emblem).toHaveCount(0);
      await expect(page.locator('[data-moment-cue="monarch"]')).toHaveCount(0);
    } catch (error) {
      const diagnosis = await page.evaluate(() => {
        const badge = document.querySelector<HTMLElement>('[data-player-hud="0"] [data-designation="monarch"]');
        const emblem = document.querySelector<HTMLElement>("[data-moment-emblem]");
        const animation = emblem?.getAnimations()[0];
        const box = (node: Element | null) => {
          if (!node) return null;
          const rect = node.getBoundingClientRect();
          return [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)];
        };
        return {
          viewport: `${window.innerWidth}x${window.innerHeight}`,
          badge: {
            box: box(badge),
            pending: badge?.hasAttribute("data-moment-pending") ?? null,
            opacity: badge ? getComputedStyle(badge).opacity : null,
          },
          emblem: box(emblem),
          cuePhase: document.querySelector<HTMLElement>("[data-moment-cue]")?.dataset.momentPhase ?? null,
          emblemAnimation: animation ? {
            playState: animation.playState,
            progress: animation.effect?.getComputedTiming().progress ?? null,
            currentTime: animation.currentTime,
          } : null,
        };
      });
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nresize fold state: ${JSON.stringify(diagnosis)}`);
    }
  });

  test("a crown flash admitted during a real seat refit paints on its still picture, finishes without ink, and keeps its queued tap", async ({ page }) => {
    const { deliver, state } = await openCrowdedViewer(page);
    await gateFramesWhileHeld(page);
    const hold = await holdViewerSeat(page);
    const point = await groupExpandPoint(page);
    await watchMomentGlow(page, "monarch");
    deliver({ ...state, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
    await expect.poll(async () => {
      const watched = await readGlowWatch(page);
      return watched.inHold ? watched.maxHoldOpacity : 0;
    }, { message: "the ring paints on the held seat's still picture", timeout: 10_000 }).toBeGreaterThan(0.3);
    // Press during the painted tail so the glow can finish naturally before fit's 400 ms replay deadline.
    await page.waitForFunction(() => {
      const glow = document.querySelector('[data-seat-hold] [data-moment-glow="monarch"]');
      const animation = glow?.getAnimations()[0];
      if (!animation?.effect || typeof animation.currentTime !== "number" || animation.playbackRate <= 0) return false;
      const remaining = (Number(animation.effect.getComputedTiming().endTime) - animation.currentTime) / animation.playbackRate;
      return remaining > 120 && remaining < 250;
    }, undefined, { timeout: 5_000 });
    await expect(page.locator(liveCollapsedGroup), "no live expanded group exists before the trusted press").toHaveCount(0);
    await expect(hold, "the still seat covers the live control before the press").toHaveCount(1);
    await watchSeatReplay(page);
    await page.mouse.click(point.x, point.y);
    const press = await readGlowWatch(page);
    expect(press.heldPressOpacity, "the trusted press hits the still control during the painted tail").toBeGreaterThan(0.015);
    expect(press.heldPressOnGroup, "the trusted press lands on the real still group control").toBe(true);
    await expect.poll(() => page.evaluate(() =>
      document.querySelectorAll('[data-moment-glow="monarch"], [data-moment-cue="monarch"], [data-moment-flight="monarch"]').length), {
      message: "the flash finishes while the seat is still held", timeout: 10_000, intervals: [16, 32, 50],
    }).toBe(0);
    expect(await readStillSeat(page), "no transient ring ink is left on the still picture").toEqual({
      hold: true, badge: true, residue: 0, overlays: 0, rings: 0, cues: 0,
    });
    await expectReplayedTapExpandsLiveGroup(page, hold, point);
    await page.evaluate(() => {
      window.__stopGlowWatch?.();
      window.__stopSeatReplayWatch?.();
    });
  });

  test("a crown flash already painting when a real seat refit starts moves onto its still picture, finishes without ink, and keeps its queued tap", async ({ page }) => {
    const { deliver, state } = await openCrowdedViewer(page, {
      pacingMultipliers: { effects: 2, combat: 1, banners: 1 },
    });
    await gateFramesWhileHeld(page);
    await watchMomentGlow(page, "monarch");
    deliver({ ...state, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
    await expect.poll(async () => (await readGlowWatch(page)).maxBeforeHoldOpacity, {
      message: "the flash starts painting on the live badge before the refit", timeout: 10_000, intervals: [16, 32, 50],
    }).toBeGreaterThan(0.05);
    const hold = await holdViewerSeat(page);
    await expect.poll(async () => {
      const watched = await readGlowWatch(page);
      return watched.inHold ? watched.maxHoldOpacity : 0;
    }, { message: "the running ring is visible on the held seat's still picture", timeout: 10_000 }).toBeGreaterThan(0.05);
    await expect.poll(() => page.evaluate(() =>
      document.querySelectorAll('[data-moment-glow="monarch"], [data-moment-cue="monarch"], [data-moment-flight="monarch"]').length), {
      message: "the flash finishes while the seat is still held", timeout: 10_000,
    }).toBe(0);
    expect(await readStillSeat(page), "no transient ring ink is left on the still picture").toEqual({
      hold: true, badge: true, residue: 0, overlays: 0, rings: 0, cues: 0,
    });
    const point = await groupExpandPoint(page);
    await watchSeatReplay(page);
    await expect(page.locator(liveCollapsedGroup), "the live group is collapsed before the trusted press").toHaveCount(0);
    await page.mouse.click(point.x, point.y);
    const press = await readGlowWatch(page);
    expect(press.heldPressOnGroup, "the trusted press lands on the real still group control").toBe(true);
    await expectReplayedTapExpandsLiveGroup(page, hold, point);
    await page.evaluate(() => {
      window.__stopGlowWatch?.();
      window.__stopSeatReplayWatch?.();
    });
  });

  test("a crown flash already painting keeps one clock across a real seat refit and back onto the live badge", async ({ page }) => {
    const { deliver, state } = await openCrowdedViewer(page, {
      pacingMultipliers: { effects: 2, combat: 1, banners: 1 },
    });
    await gateFramesWhileHeld(page);
    await watchMomentGlow(page, "monarch");
    await watchGlowClock(page, "monarch");
    deliver({ ...state, monarch: 0 }, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
    await expect.poll(async () => (await readGlowWatch(page)).maxBeforeHoldOpacity, {
      message: "the flash paints on the live badge before the refit", timeout: 10_000,
    }).toBeGreaterThan(0.2);
    const hold = await holdViewerSeat(page);
    await expect.poll(async () => (await readGlowSamples(page)).some(({ held, opacity }) => held && opacity > 0.05), {
      message: "the running flash paints on the held seat's still picture", timeout: 10_000,
    }).toBe(true);
    await releaseHeldFrames(page);
    await expect(hold, "the refit ends while the flash is still painting").toHaveCount(0);
    await expect.poll(async () => (await readGlowSamples(page)).some(({ live, opacity }) => live && opacity > 0.05), {
      message: "the running flash returns to the live badge", timeout: 2_000,
    }).toBe(true);
    await expect(page.locator('[data-moment-glow="monarch"]')).toHaveCount(0, { timeout: 10_000 });
    await page.evaluate(() => {
      window.__stopGlowSample?.();
      window.__stopGlowWatch?.();
    });
    const samples = await readGlowSamples(page);
    const first = samples.findIndex(({ opacity }) => opacity > 0.01);
    const heldAt = samples.findIndex(({ held, opacity }) => held && opacity > 0.05);
    const liveAfter = samples.findIndex((sample, index) => index > heldAt && sample.live && sample.opacity > 0.05);
    let last = -1;
    for (let index = samples.length - 1; index >= 0; index -= 1) {
      if (samples[index]!.opacity > 0.01) {
        last = index;
        break;
      }
    }
    expect(first, JSON.stringify(samples)).toBeGreaterThanOrEqual(0);
    expect(heldAt, JSON.stringify(samples)).toBeGreaterThan(first);
    expect(liveAfter, JSON.stringify(samples)).toBeGreaterThan(heldAt);
    const end = samples[last + 1]?.at ?? samples[last]!.at;
    const elapsed = end - samples[first]!.at;
    const timed = samples.filter(({ time }) => time !== null);
    for (let index = 1; index < timed.length; index += 1) {
      expect(timed[index]!.time!, `the glow clock never restarts at ${Math.round(timed[index]!.at)} ms`)
        .toBeGreaterThanOrEqual(timed[index - 1]!.time! - 20);
    }
    const rate = timed[0]!.rate ?? 1;
    const played = (timed.at(-1)!.time! - timed[0]!.time!) / rate;
    expect(elapsed, `the flash does not extend its clock: ${JSON.stringify({ first, heldAt, liveAfter, last, samples })}`)
      .toBeLessThanOrEqual(played + 250);
    const duration = timed.find(({ duration: value }) => value !== null)?.duration;
    expect(duration, "the glow animation reports its own duration").not.toBeNull();
    const expectedElapsed = duration! / rate;
    expect(elapsed, JSON.stringify(samples)).toBeGreaterThan(expectedElapsed * 0.75);
    expect(elapsed, JSON.stringify(samples)).toBeLessThanOrEqual(expectedElapsed + 400);
  });

  test("a held viewer picture lets the moving crown cross its grouped Bears before admission and keeps the live tap", async ({ page }) => {
    const { deliver, state } = await openCrowdedViewer(page);
    await gateFramesWhileHeld(page);
    const hold = await holdViewerSeat(page);
    // The still picture is aria-hidden; query its painted control without the role filter.
    const pictureBears = hold.locator('button[aria-label="Expand Grizzly Bears group"]');
    await expect(pictureBears).toBeVisible();
    await expect(pictureBears).toHaveText("×5");
    const liveBears = page.locator('[data-testid="player-area-0"] [data-seat-held] button[aria-label="Expand Grizzly Bears group"]');
    await expect(liveBears).toHaveCount(1);
    const naturalBox = await pictureBears.boundingBox();
    if (!naturalBox) throw new Error("the held picture's grouped Bears control did not paint");
    const [pictureState, liveState] = await Promise.all([
      pictureBears.evaluate((node, point) => {
        const opacityOf = (target: Element) => {
          let opacity = 1;
          for (let current: Element | null = target; current; current = current.parentElement) {
            const style = getComputedStyle(current);
            if (style.display === "none" || style.visibility === "hidden") return 0;
            opacity *= Number(style.opacity);
          }
          return opacity;
        };
        const hit = document.elementFromPoint(point.x, point.y);
        return {
          opacity: opacityOf(node),
          hit: hit !== null && node.contains(hit),
          count: node.hasAttribute("data-permanent-count"),
        };
      }, { x: naturalBox.x + naturalBox.width / 2, y: naturalBox.y + naturalBox.height / 2 }),
      liveBears.evaluate((node) => {
        let opacity = 1;
        for (let current: Element | null = node; current; current = current.parentElement) {
          const style = getComputedStyle(current);
          if (style.display === "none" || style.visibility === "hidden") return 0;
          opacity *= Number(style.opacity);
        }
        return opacity;
      }),
    ]);
    expect(pictureState.opacity, "the held picture paints its grouped Bears control").toBeGreaterThan(0.9);
    expect(pictureState.hit, "the held picture is the real painted control under the pointer").toBe(true);
    expect(pictureState.count, "the still picture stripped the live pile-count marker").toBe(false);
    expect(liveState, "the live control is hidden beneath the still picture").toBe(0);
    const source = hold.locator('[aria-label="Monarch"]');
    await expect(source).toBeVisible();

    const transfer = (player: number) => deliver(
      { ...state, monarch: player }, [{ type: "MonarchChanged", data: { player_id: player } }],
    );
    // Calibrate the flight's real resting place beside the held source. Only a stationary
    // board position for the held control is chosen; the measured take asserts its own flight.
    transfer(1);
    const calibrationRest = await fullCrownAtRest(page);
    const calibrationCenter = {
      x: calibrationRest[0].x + calibrationRest[0].width / 2,
      y: calibrationRest[0].y + calibrationRest[0].height / 2,
    };
    deliver(state, []);
    await expect(page.locator('[data-moment-cue="monarch"], [data-moment-flight="monarch"], [data-moment-glow="monarch"]')).toHaveCount(0);
    await expect(source, "the held source badge is back after the calibration transfer is cleared").toBeVisible();
    await expect(pictureBears).toHaveText("×5");
    await expect(pictureBears).toBeVisible();
    await page.evaluate(async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      await promise;
    });
    const [sourceBox, countBox] = await Promise.all([source.boundingBox(), pictureBears.boundingBox()]);
    if (!sourceBox || !countBox) throw new Error("The held source badge and grouped Bears control must paint before the measured transfer");
    const sourceCenter = { x: sourceBox.x + sourceBox.width / 2, y: sourceBox.y + sourceBox.height / 2 };
    const countCenter = { x: countBox.x + countBox.width / 2, y: countBox.y + countBox.height / 2 };
    const spanY = calibrationCenter.y - sourceCenter.y;
    const fraction = Math.abs(spanY) > 1 ? (countCenter.y - sourceCenter.y) / spanY : 0.5;
    const crossingX = sourceCenter.x + fraction * (calibrationCenter.x - sourceCenter.x);
    await pictureBears.evaluate((node, crossing) => {
      if (!(node instanceof HTMLElement)) throw new Error("The grouped Bears control must be an HTML control");
      const center = () => {
        const box = node.getBoundingClientRect();
        return box.left + box.width / 2;
      };
      const start = center();
      node.style.translate = "10px 0px";
      const scale = (center() - start) / 10;
      if (scale <= 0) throw new Error("The held control did not move by its measured translate");
      node.style.translate = `${(crossing - start) / scale}px 0px`;
    }, crossingX);
    const staged = await pictureBears.boundingBox();
    if (!staged) throw new Error("The staged held control did not paint");
    expect(Math.abs(staged.x + staged.width / 2 - crossingX), "the staged painted control sits on the crown's flight line")
      .toBeLessThanOrEqual(0.6);
    expect(Math.abs(staged.y - countBox.y), "the staged painted control stays in its real row while staged").toBeLessThanOrEqual(0.1);
    await expect(pictureBears, "the staged painted control remains real and painted").toBeVisible();

    await freezeCrownRoutes(page);
    const flight = page.locator(crownFlight);
    transfer(1);
    await expect(flight, "the transfer is admitted with the staged painted control crossing its route").toBeVisible();
    // This measures the flight's ink against the staged painted control; it is not a trusted press.
    const crossing = await sampleCrownTap(flight, pictureBears);
    if (!crossing) throw new Error("The measured crown flight did not reach the staged painted control");
    expect(crossing, JSON.stringify({ crossing, staged, calibrationCenter }))
      .toMatchObject({ painted: true, liveTarget: true, crownHit: true });
    expect(crossing.distance, JSON.stringify({ crossing, staged, calibrationCenter })).toBeLessThan(0.8);
    expect(crossing.displacement).toBeGreaterThan(1);
    expect(crossing.time).toBeGreaterThan(0);
    expect(crossing.time).toBeLessThan(crossing.duration);
    expect(await pictureBears.boundingBox(), "the measured flight does not move the staged painted control").toEqual(staged);

    // Restore the held control to its real row, then trust a press at that restored
    // coordinate: the hold replays this real press into the live control.
    await pictureBears.evaluate((node) => {
      if (node instanceof HTMLElement) node.style.removeProperty("translate");
    });
    const restored = await pictureBears.boundingBox();
    if (!restored) throw new Error("The restored held control did not paint");
    expect(Math.abs(restored.x - countBox.x) + Math.abs(restored.y - countBox.y),
      "the held control returns to its real row before the real trusted press").toBeLessThanOrEqual(0.5);
    const pressPoint = { x: restored.x + restored.width / 2, y: restored.y + restored.height / 2 };
    expect(await page.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y);
      const hold = document.querySelector('[data-testid="player-area-0"] > [data-seat-hold]');
      return hit !== null && hold !== null && hold.contains(hit);
    }, pressPoint), "the real trusted press lands on the held picture at its restored coordinate").toBe(true);
    await watchSeatReplay(page);
    await page.mouse.click(pressPoint.x, pressPoint.y);
    await expectReplayedTapExpandsLiveGroup(page, hold, pressPoint);

    try {
      await flight.evaluate((node) => node.getAnimations()[0]?.play());
      const rest = await fullCrownAtRest(page);
      expectRestClearsButton(rest, staged);
      expectRestClearsButton(rest, naturalBox);
      const [restingEmblem] = rest;
      expect(Math.hypot(crossing.end.x - restingEmblem.x - restingEmblem.width / 2,
        crossing.end.y - restingEmblem.y - restingEmblem.height / 2),
        JSON.stringify({ crossing, staged, rest, calibrationRest })).toBeLessThan(1);
    } catch (error) {
      const measured = await readCrownGeometry(page);
      throw new Error(`${error instanceof Error ? error.message : String(error)}\nheld-picture flight ${JSON.stringify({ crossing, staged, measured })}`);
    } finally {
      await page.evaluate(() => { window.__stopSeatReplayWatch?.(); });
    }
  });

  const heldKeepOutSurfaces = ["card", "life", "name"] as const;
  heldKeepOutSurfaces.forEach((surface) => test(`a held picture's painted ${surface} keeps the resting crown clear`, async ({ page }) => {
    const { deliver, state } = await openCrowdedViewer(page);
    await gateFramesWhileHeld(page);
    const hold = await holdViewerSeat(page);
    const transfer = () => deliver(
      { ...state, monarch: 1 }, [{ type: "MonarchChanged", data: { player_id: 1 } }],
    );
    transfer();
    const [openPocket] = await fullCrownAtRest(page);
    deliver(state, []);
    await expect(page.locator('[data-moment-cue="monarch"], [data-moment-flight="monarch"], [data-moment-glow="monarch"]')).toHaveCount(0);
    await expect(hold.locator('[aria-label="Monarch"]')).toBeVisible();

    // Move only the captured ink to the calibrated pocket. The live original remains
    // transparent, and none of the identities stripped by the real hold are restored.
    const point = { x: openPocket.x + openPocket.width / 2, y: openPocket.y + openPocket.height / 2 };
    const live = page.locator('[data-testid="player-area-0"] [data-seat-held]');
    const marker = surface === "card" ? "data-permanent-card" : surface === "life" ? "data-life-total" : "data-hud-name-row";
    const original = live.locator(`[${marker}]`).first();
    await expect(original).toHaveCount(1);
    await expect(live).toHaveCSS("opacity", "0");
    let target: Locator;
    if (surface === "card") {
      target = hold.locator(".permanent-card-face").first();
    } else if (surface === "life") {
      const number = original.locator("span[aria-label]").first();
      const label = await number.getAttribute("aria-label");
      if (!label) throw new Error("The live life total has no accessible label");
      target = hold.locator("span[aria-label]").and(hold.getByLabel(label, { exact: true })).locator("..");
    } else {
      const name = original.locator(":scope > span[title]");
      target = hold.locator("span[title]").and(hold.getByText(await name.innerText(), { exact: true }));
    }
    await expect(target).toBeVisible();
    const painted = await target.evaluate(async (node, { at, surface, marker }) => {
      if (!(node instanceof HTMLElement)) throw new Error("The pictured surface must be an HTML element");
      const cover = node.closest("[data-seat-hold]");
      if (!cover) throw new Error("The still picture disappeared");
      const { width, height } = node.getBoundingClientRect();
      // Keep the same captured node and its required name-row ancestry, but free
      // this staged position from the original row's clip and sibling seat paint.
      const paintedRoot = surface === "name" ? node.parentElement : node;
      if (!paintedRoot) throw new Error("The captured HUD name has no row");
      cover.append(paintedRoot);
      if (cover instanceof HTMLElement) cover.style.zIndex = "40";
      Object.assign(node.style, {
        position: "fixed", left: `${at.x - width / 2}px`, top: `${at.y - height / 2}px`,
        width: `${width}px`, height: `${height}px`, translate: "none", rotate: "none", transform: "none",
      });
      const first = node.getBoundingClientRect();
      const scale = first.width / (node.offsetWidth || 1) || 1;
      node.style.left = `${Number.parseFloat(node.style.left) + (at.x - first.left - first.width / 2) / scale}px`;
      node.style.top = `${Number.parseFloat(node.style.top) + (at.y - first.top - first.height / 2) / scale}px`;
      const { promise, resolve } = Promise.withResolvers<boolean>();
      const observer = new IntersectionObserver(([entry]) => {
        observer.disconnect();
        const r = entry!.intersectionRect;
        resolve(entry!.isIntersecting && r.left < at.x && at.x < r.right && r.top < at.y && at.y < r.bottom);
      });
      observer.observe(node);
      const inPaint = await promise;
      const rect = node.getBoundingClientRect();
      const previous = node.style.pointerEvents;
      node.style.pointerEvents = "auto";
      const hit = document.elementFromPoint(at.x, at.y);
      node.style.pointerEvents = previous;
      return {
        hasMarker: node.closest(`[${marker}]`) !== null,
        hit: hit !== null && node.contains(hit),
        painted: inPaint && node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2,
        box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      };
    }, { at: point, surface, marker });
    expect(painted, "the marker-stripped copy is the painted board surface at the pocket")
      .toMatchObject({ hasMarker: false, painted: true, hit: true });
    expect(Math.hypot(painted.cx - point.x, painted.cy - point.y), "the copied surface covers the calibrated pocket").toBeLessThan(1);

    transfer();
    const witness: { rest: [TapBox, TapBox] | null } = { rest: null };
    await expect.poll(async () => {
      const sample = await page.evaluate((restSelector) => {
        const label = document.querySelector(restSelector);
        const emblem = label?.querySelector("[data-moment-emblem]");
        const word = label?.querySelector("[data-moment-word]");
        const glow = document.querySelector('[data-moment-glow="monarch"]');
        const opaque = (node: Element) => Number(getComputedStyle(node).opacity) >= 0.99;
        const box = (node: Element) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return { x, y, width, height };
        };
        const resting = label && emblem && word && opaque(label) && opaque(word);
        return { rest: resting ? [box(emblem), box(word)] as const : null,
          flash: glow !== null && Number(getComputedStyle(glow).opacity) > 0.2 };
      }, crownRest);
      if (sample.rest) witness.rest = [...sample.rest];
      return sample.rest !== null || sample.flash;
    }, { message: "the transfer reroutes its resting label or flashes the new badge", timeout: 15_000, intervals: [16, 32, 50] })
      .toBe(true);
    if (witness.rest) expectRestClearsButton(witness.rest, painted.box);
    await expect(hold).toHaveCount(1);
  }));

  test("the monarch emblem moves in one calm movement, frame by frame", async ({ page }) => {
    test.setTimeout(120_000);
    // The engine answers in real time after the click; the stepped clock films only the cue.
    await page.clock.install();
    await page.clock.resume();
    await load(page, MOMENT_SCENES.monarch!, 1);
    await page.evaluate(() => {
      const state = { on: false, time: 0 };
      const born = new WeakMap<Animation, number>();
      const animate = Element.prototype.animate;
      Element.prototype.animate = function patched(this: Element, ...args: Parameters<typeof animate>) {
        const animation = animate.apply(this, args) as Animation;
        if (state.on) {
          animation.pause();
          born.set(animation, state.time);
          animation.currentTime = 0;
        }
        return animation;
      };
      window.__filmStart = () => {
        state.on = true;
        state.time = 0;
        for (const animation of document.getAnimations()) {
          const now = Number(animation.currentTime) || 0;
          born.set(animation, -now);
          animation.pause();
          animation.currentTime = now;
        }
      };
      window.__filmAdvance = (deltaMs: number) => {
        if (!state.on) return;
        state.time += deltaMs;
        for (const animation of document.getAnimations()) {
          let start = born.get(animation);
          if (start === undefined) {
            start = state.time;
            born.set(animation, start);
          }
          const elapsed = Math.max(0, state.time - start);
          const end = Number(animation.effect?.getComputedTiming().endTime ?? Number.POSITIVE_INFINITY);
          if (elapsed >= end) {
            if (animation.playState !== "finished") animation.finish();
          } else {
            if (animation.playState !== "paused") animation.pause();
            animation.currentTime = elapsed;
          }
        }
      };
    });
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 50);
    await page.evaluate(() => window.__filmStart?.());

    const STEP_MS = 1000 / 60;
    let stepIndex = 0;
    let time = 0;
    const advance = async () => {
      const next = stepIndex + 1;
      const delta = Math.round(next * STEP_MS) - Math.round(stepIndex * STEP_MS);
      stepIndex = next;
      await page.clock.runFor(delta);
      await page.evaluate((ms) => window.__filmAdvance?.(ms), delta);
      time += delta;
    };
    const clickResolve = () => page.evaluate(() => {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-testid=action-column] button"))
        .find((node) => node.getBoundingClientRect().width > 0 && /^Resolve$/.test((node.textContent ?? "").trim()));
      if (!button) return false;
      button.click();
      return true;
    });
    interface Box { left: number; top: number; width: number; height: number }
    interface Sample {
      time: number;
      cue: boolean;
      phase: string | null;
      emblem: (Box & { opacity: number }) | null;
      word: (Box & { opacity: number }) | null;
      badge: (Box & { opacity: number }) | null;
      plate: Box | null;
    }
    const sample = async (): Promise<Sample> => {
      const raw = await page.evaluate(() => {
        const round = (value: number) => Math.round(value * 100) / 100;
        const boxOf = (node: Element | null | undefined): Box | null => {
          if (!node) return null;
          const box = node.getBoundingClientRect();
          return { left: round(box.left), top: round(box.top), width: round(box.width), height: round(box.height) };
        };
        const effectiveOpacity = (node: Element | null | undefined) => {
          if (!node) return 0;
          let value = 1;
          let current: Element | null = node;
          while (current && current !== document.documentElement) {
            const style = getComputedStyle(current);
            if (style.display === "none" || style.visibility === "hidden") return 0;
            value *= Number(style.opacity);
            current = current.parentElement;
          }
          return value;
        };
        const plate = document.querySelector<HTMLElement>('div[data-player-hud="0"]') ?? document.querySelector<HTMLElement>('[data-player-hud="0"]');
        const cue = document.querySelector<HTMLElement>('[data-moment-cue="monarch"][data-form="big"]');
        const emblem = cue?.querySelector<HTMLElement>("[data-moment-emblem]");
        const word = cue?.querySelector<HTMLElement>("[data-moment-word]");
        const badge = plate?.querySelector<HTMLElement>('[data-designation="monarch"]');
        return {
          cue: !!cue,
          phase: cue?.dataset.momentPhase ?? null,
          emblem: emblem ? { ...boxOf(emblem)!, opacity: round(effectiveOpacity(emblem)) } : null,
          word: word ? { ...boxOf(word)!, opacity: round(effectiveOpacity(word)) } : null,
          badge: badge ? { ...boxOf(badge)!, opacity: round(effectiveOpacity(badge)) } : null,
          plate: boxOf(plate),
        };
      });
      return { time, ...raw };
    };

    const samples: Sample[] = [];
    let sawCue = false;
    let lastCueTime = 0;
    let clickCooldown = 0;
    for (let frame = 0; frame < 380; frame += 1) {
      if (!sawCue && clickCooldown <= 0) {
        await clickResolve();
        clickCooldown = 90;
      }
      clickCooldown -= 1;
      await advance();
      const next = await sample();
      samples.push(next);
      if (next.cue) {
        if (!sawCue) {
          // No WAAPI progress: even an entire label+fold of JS time cannot hand off.
          await page.clock.runFor(2_000);
          await expect(page.locator('[data-moment-cue="monarch"]')).toHaveAttribute("data-moment-phase", "label");
        }
        sawCue = true;
        lastCueTime = time;
      }
      if (sawCue && !next.cue && time - lastCueTime > 300) break;
      if (!sawCue) await page.waitForTimeout(12);
      else if (frame % 3 === 0) await page.waitForTimeout(4);
    }
    expect(sawCue, "the monarch cue showed").toBe(true);
    expect(samples.at(-1)!.cue, "the cue ended").toBe(false);

    const center = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    const first = samples.findIndex((item) => item.emblem !== null && item.emblem.opacity > 0.01 && item.emblem.width > 0);
    expect(first, "the emblem grew in").toBeGreaterThanOrEqual(0);
    const growStart = samples[first]!;
    const startCenter = center(growStart.emblem!);
    const afterGrowStart = samples.slice(first);
    const grown = afterGrowStart.find((item) => item.emblem !== null && item.emblem.opacity >= 0.99 && item.emblem.width > 0)!;
    expect(grown, "the emblem reached full opacity").toBeDefined();
    const fadeStart = samples.slice(samples.indexOf(grown) + 1)
      .find((item) => item.word !== null && item.word.opacity < 0.97)!;
    expect(fadeStart, "the word started fading").toBeDefined();
    const glideStart = samples.slice(samples.indexOf(grown) + 1)
      .find((item) => item.emblem !== null && distance(center(item.emblem), startCenter) > 1.5)!;
    expect(glideStart, "the emblem started gliding").toBeDefined();
    const arrived = samples.find(({ badge }) => (badge?.opacity ?? 0) >= 0.9)!;
    expect(arrived?.emblem, "the badge appears in the glide's arrival frame, not before or after").toBeTruthy();
    expect(arrived.emblem!.opacity, "the overlay does not paint over the revealed badge").toBe(0);
    const wordGone = samples.slice(samples.indexOf(fadeStart) + 1)
      .find((item) => item.word === null || item.word.opacity < 0.05)!;
    expect(wordGone, "the word faded out").toBeDefined();

    // Timing: grow ~220ms, hold ~900ms, word fade ~200ms, glide ~400ms, then a short tail.
    expect(grown.time - growStart.time).toBeGreaterThanOrEqual(120);
    expect(grown.time - growStart.time).toBeLessThanOrEqual(320);
    expect(fadeStart.time - grown.time).toBeGreaterThanOrEqual(800);
    expect(fadeStart.time - grown.time).toBeLessThanOrEqual(980);
    expect(Math.abs(glideStart.time - fadeStart.time)).toBeLessThanOrEqual(50);
    expect(arrived.time - glideStart.time).toBeGreaterThanOrEqual(300);
    expect(arrived.time - glideStart.time).toBeLessThanOrEqual(480);
    expect(wordGone.time - fadeStart.time).toBeGreaterThanOrEqual(150);
    expect(wordGone.time - fadeStart.time).toBeLessThanOrEqual(290);

    // Grow-in opacity eases at both ends, without a large first-frame jump.
    const growSamples = samples.slice(first, samples.indexOf(grown) + 1);
    for (let index = 0; index < growSamples.length; index += 1) {
      const previousOpacity = samples[first + index - 1]?.emblem?.opacity ?? 0;
      const delta = growSamples[index]!.emblem!.opacity - previousOpacity;
      expect(delta, `grow opacity step at ${growSamples[index]!.time}`).toBeGreaterThanOrEqual(-0.02);
      expect(delta, `grow opacity step at ${growSamples[index]!.time}`).toBeLessThanOrEqual(0.15);
    }

    // The label holds still without the arriving badge in bar layout, then the phase
    // bar expands once at the first fold frame and stays settled through landing.
    const foldStart = samples.findIndex((item) => item.phase === "fold");
    expect(foldStart, "the fold starts after the label hold").toBeGreaterThan(samples.indexOf(grown));
    const plateAtStart = growStart.plate!;
    for (const item of samples.slice(first, foldStart)) {
      expect(item.plate, `plate at ${item.time}`).not.toBeNull();
      expect(Math.abs(item.plate!.left - plateAtStart.left), `plate left at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.top - plateAtStart.top), `plate top at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.width - plateAtStart.width), `plate width at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.height - plateAtStart.height), `plate height at ${item.time}`).toBeLessThanOrEqual(0.5);
    }
    for (const item of samples.slice(first, foldStart)) {
      expect(item.badge?.width ?? 0, `no badge bar layout before the fold at ${item.time}`).toBe(0);
    }
    const plateAtFold = samples[foldStart]!.plate!;
    expect(Math.abs(plateAtFold.width - plateAtStart.width),
      "the phase bar lays out the admitted badge at the first fold frame").toBeGreaterThan(0.5);
    const laidBadge = samples.slice(foldStart).find((item) => (item.badge?.width ?? 0) > 0)?.badge;
    expect(laidBadge, "the arriving badge is laid out at the first fold").toBeDefined();
    for (const item of samples.slice(foldStart)) {
      expect(item.plate, `plate at ${item.time}`).not.toBeNull();
      expect(Math.abs(item.plate!.left - plateAtFold.left), `plate left at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.top - plateAtFold.top), `plate top at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.width - plateAtFold.width), `plate width at ${item.time}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(item.plate!.height - plateAtFold.height), `plate height at ${item.time}`).toBeLessThanOrEqual(0.5);
    }
    const foldBadge = samples.slice(foldStart).find((item) => item.badge !== null)?.badge;
    expect(foldBadge, "the landing badge is laid out at the first fold").toBeDefined();
    if (foldBadge) {
      for (const item of samples.slice(foldStart)) {
        if (!item.badge) continue;
        expect(Math.abs(item.badge.left - foldBadge.left), `landing badge left at ${item.time}`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(item.badge.top - foldBadge.top), `landing badge top at ${item.time}`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(item.badge.width - foldBadge.width), `landing badge width at ${item.time}`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(item.badge.height - foldBadge.height), `landing badge height at ${item.time}`).toBeLessThanOrEqual(0.5);
      }
    }
    for (const item of samples.slice(first, samples.indexOf(glideStart))) {
      if (!item.emblem) continue;
      expect(distance(center(item.emblem), startCenter), `still during grow/hold at ${item.time}`).toBeLessThanOrEqual(1.5);
    }
    for (const item of samples.slice(samples.indexOf(grown), samples.indexOf(fadeStart))) {
      if (!item.word) continue;
      expect(item.word.opacity, `word holds at ${item.time}`).toBeGreaterThanOrEqual(0.9);
    }

    // The glide is one straight eased line to the badge; the emblem shrinks with it.
    const restCenter = startCenter;
    const badgeCenter = center(arrived.badge!);
    const total = distance(restCenter, badgeCenter);
    expect(total).toBeGreaterThan(10);
    const axis = { x: (badgeCenter.x - restCenter.x) / total, y: (badgeCenter.y - restCenter.y) / total };
    let previousAlong = -Infinity;
    let previousCenter = restCenter;
    for (const item of samples.slice(samples.indexOf(glideStart), samples.indexOf(arrived) + 1)) {
      const emblem = item.emblem;
      if (!emblem) continue;
      const at = center(emblem);
      const offset = at.x - restCenter.x;
      const perpendicular = Math.abs(offset * axis.y - (at.y - restCenter.y) * axis.x);
      expect(perpendicular, `straight line at ${item.time}`).toBeLessThanOrEqual(1.5);
      const along = offset * axis.x + (at.y - restCenter.y) * axis.y;
      expect(along, `monotonic glide at ${item.time}`).toBeGreaterThanOrEqual(previousAlong - 1);
      previousAlong = along;
      expect(distance(at, previousCenter), `glide step at ${item.time}`).toBeLessThanOrEqual(total * 0.12 + 2);
      previousCenter = at;
      if (item !== arrived) expect(emblem.opacity, `emblem opaque in glide at ${item.time}`).toBeGreaterThanOrEqual(0.9);
    }
    // The last transform and the revealed badge occupy the same spot.
    expect(distance(center(arrived.emblem!), badgeCenter)).toBeLessThanOrEqual(2);
    expect(Math.abs(arrived.emblem!.width - arrived.badge!.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(arrived.emblem!.height - arrived.badge!.height)).toBeLessThanOrEqual(2);

    const committed = samples.findIndex(({ badge }) => badge !== null);
    expect(committed, "the badge element exists as a pending slot from commit").toBeLessThanOrEqual(first);
    expect(committed).toBeGreaterThanOrEqual(0);
    for (const item of samples.slice(committed, samples.indexOf(arrived))) {
      expect(item.badge?.opacity, `no painted badge before landing at ${item.time}`).toBe(0);
    }
    for (const item of samples.slice(samples.indexOf(arrived))) {
      expect(item.badge?.opacity, `the landed badge stays visible at ${item.time}`).toBeGreaterThan(0.9);
    }
    const last = samples.at(-1)!;
    expect(last.emblem).toBeNull();
    expect(last.badge, "the badge stays after the cue").not.toBeNull();
    expect(last.badge!.opacity).toBeGreaterThan(0.5);
  });
});
