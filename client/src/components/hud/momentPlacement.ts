import type { PlayerId } from "../../adapter/types.ts";
import type { Moment } from "../../animation/momentCues.ts";
import { playerAnchorSelectors } from "../../utils/objectAnchorSelector.ts";
import { firstRendered } from "../animation/cardVfx/cardAnchors.ts";

/** A badge's place on the screen: its centre and drawn height, in viewport px. */
export interface MomentSpot {
  x: number;
  y: number;
  size: number;
}

/** Where a label goes, in px of the box it is positioned in. */
export interface MomentPlacement {
  /** `pill`: art and words. `strip`: words alone, along the lower edge of the plate. */
  form: "pill" | "strip";
  left: number;
  top: number;
  /** A fixed width where the label covers something of that width, in px before `zoom`. */
  width?: number;
  height: number;
  zoom: number;
  /** The end the art sits at, which the label opens from and folds into. */
  art: "left" | "right";
  /** `left` and `top` are screen px and the label is drawn on the page's top layer, not inside its host. */
  outside?: true;
}

/** Sizes of the approved mock-up. */
export const PILL_HEIGHT_PX = 32;
export const STRIP_HEIGHT_PX = 14;
/** The lowest strip its words still fit in. */
const MIN_STRIP_HEIGHT_PX = 12;
/** What a pill adds to its words: art, gap, padding and border. */
const PILL_EXTRA_PX = 51;
const STRIP_EXTRA_PX = 12;
/** Strip words are 11px, a pill's 14px. */
const STRIP_TEXT_RATIO = 11 / 14;
/** An opponent's strip may shrink until its words show at 9px. */
const MIN_STRIP_ZOOM = 9 / 11;
/** The art's centre, from the pill's end. */
const PILL_ART_CENTRE_PX = 16;
/** Below this the words are too small to read. */
const MIN_ZOOM = 0.7;
const GAP_PX = 4;
/** The width the menu button takes of the first split header, which it is drawn over. */
const MENU_BUTTON_PX = 34;
/** A seat's life total, or the clock the Horde has instead. */
const LIFE = "[data-life-total], [data-testid^='horde-clock-']";

const isShown = (node: Element | null | undefined): node is Element => !!node && node.getBoundingClientRect().width > 0;

const shownIn = (root: Element, selector: string) => [...root.querySelectorAll(selector)].filter(isShown);

/** The one plate that stands for a seat when it is drawn twice (a board header and a tab). */
export function seatPlate(seat: PlayerId): HTMLElement | null {
  for (const selector of playerAnchorSelectors(seat)) {
    const plate = firstRendered(selector);
    if (plate) return plate;
  }
  return null;
}

/** Where `seat`'s badge for `moment` is: its badge, the "+N" it is behind, or the place beside the life total it would take. */
export function momentSpot(seat: PlayerId, moment: Moment): MomentSpot | null {
  const plate = seatPlate(seat);
  if (!plate) return null;
  const badge = plate.querySelector(`[data-designation="${moment}"]`);
  const drawn = isShown(badge) ? badge : shownIn(plate, "[data-hud-more], [data-testid='bar-more-badges']")[0];
  if (drawn) {
    const box = drawn.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: Math.max(box.height, 20) };
  }
  const scale = plate.getBoundingClientRect().width / (plate.offsetWidth || 1);
  const life = shownIn(plate, LIFE)[0]?.getBoundingClientRect();
  const box = life ?? plate.getBoundingClientRect();
  const size = 24 * scale;
  return { x: life ? box.right + 14 * scale : box.left + box.width / 2, y: box.top + box.height / 2, size };
}

/** Reads boxes in px of `root`, whatever zoom or scale it is drawn at. */
function boxesIn(root: HTMLElement) {
  const origin = root.getBoundingClientRect();
  const scale = origin.width / (root.offsetWidth || 1);
  return (node: Element) => {
    const box = node.getBoundingClientRect();
    return {
      left: (box.left - origin.left) / scale,
      right: (box.right - origin.left) / scale,
      top: (box.top - origin.top) / scale,
      bottom: (box.bottom - origin.top) / scale,
    };
  };
}
type Box = ReturnType<ReturnType<typeof boxesIn>>;
/** Neighbours that only touch, give or take rounding, do not overlap. */
const overlap = (a: Box, b: Box) => a.left < b.right - 2 && a.right > b.left + 2 && a.top < b.bottom - 2 && a.bottom > b.top + 2;

/** Clearance kept from the bar's edges and from other words in it. */
const BAR_GAP_PX = 2;
const ACTION_BUTTONS = "[data-action-button-panel]";
const COMMANDER_DISPLAY = "[data-commander-home] [data-command-dock]";
const UNDO_BUTTON = "[data-undo-button]";
const HAND_CHIP = "[data-hand-chip]";
const STATUS_ROW = "[data-testid='action-rail-status-row']";

let inkContext: CanvasRenderingContext2D | null | undefined;

/** The box of an element's glyphs, not the line box it sits in. Falls back to the element's box without a canvas. */
function inkIn(box: (node: Element) => Box) {
  if (inkContext === undefined) {
    try {
      inkContext = document.createElement("canvas").getContext("2d");
    } catch {
      inkContext = null;
    }
  }
  const ctx = inkContext;
  return (el: Element): Box => {
    const area = box(el);
    const text = el.textContent?.trim();
    if (!ctx || !text) return area;
    const style = getComputedStyle(el);
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const m = ctx.measureText(text);
    // Not in every DOM lib yet; absent where unsupported, so fall back to the font's nominal size.
    const metrics = m as TextMetrics & { fontBoundingBoxAscent?: number; fontBoundingBoxDescent?: number };
    const fontSize = parseFloat(style.fontSize) || 0;
    const ascent = metrics.fontBoundingBoxAscent ?? fontSize * 0.8;
    const descent = metrics.fontBoundingBoxDescent ?? fontSize * 0.2;
    const baseline = (area.top + area.bottom) / 2 + (ascent - descent) / 2;
    return {
      left: area.left - m.actualBoundingBoxLeft,
      right: area.left + m.actualBoundingBoxRight,
      top: baseline - m.actualBoundingBoxAscent,
      bottom: baseline + m.actualBoundingBoxDescent,
    };
  };
}

/**
 * The label in a seat's plate. `"none"` when there is no room that keeps life,
 * turn and step readable; null when the plate is not laid out.
 */
export function placeInPlate(root: HTMLElement, moment: Moment, textPx: number, phone: boolean): MomentPlacement | "none" | null {
  if (!isShown(root)) return null;
  if (root.querySelector("[data-two-mains]")) {
    const inBar = placeInBar(root, moment, textPx);
    return inBar === "none" ? placeOwnFallback(root, textPx) : inBar;
  }
  const box = boxesIn(root);
  // A two-player plate is drawn smaller than the element that holds it.
  const plate = box(shownIn(root, "[data-hud-plate]")[0] ?? root);
  // An absolute child is placed inside the border.
  const inRoot = (left: number, top: number) => ({ left: left - root.clientLeft, top: top - root.clientTop });
  const life = shownIn(root, LIFE).map(box);
  const lifeRight = Math.max(0, ...life.map((item) => item.right));
  const kick = shownIn(root, ":scope > button:not([data-hud-target])").map(box);
  const end = Math.min(plate.right, ...kick.map((item) => item.left)) - GAP_PX;
  // A tab is too narrow for a pill beside its life total and kick mark.
  if (!phone && root.tagName !== "BUTTON" && life.length > 0 && plate.bottom - plate.top >= PILL_HEIGHT_PX) {
    const width = textPx + PILL_EXTRA_PX;
    const badge = shownIn(root, `[data-designation="${moment}"]`).map(box)[0];
    const left = Math.min(badge ? (badge.left + badge.right) / 2 - PILL_ART_CENTRE_PX : lifeRight + 10, end - width);
    if (left >= lifeRight + 2) {
      const top = Math.min(plate.bottom - PILL_HEIGHT_PX, Math.max(plate.top, (life[0].top + life[0].bottom) / 2 - PILL_HEIGHT_PX / 2));
      return { form: "pill", ...inRoot(left, top), height: PILL_HEIGHT_PX, zoom: 1, art: "left" };
    }
  }
  // A strip stays inside the plate: the line under it belongs to other notices.
  const kept = [...life, ...shownIn(root, "[data-life-bar]").map(box)];
  const start = root.closest("[data-split-seats] > :first-child") ? MENU_BUTTON_PX : plate.left;
  // The limit is on the screen, so an enlarged plate allows more. Words are never cut: without room the badge only glows.
  const minZoom = Math.min(1, (MIN_STRIP_ZOOM * root.offsetWidth) / root.getBoundingClientRect().width);
  const zoomFor = (width: number) => Math.min(1, width / (textPx * STRIP_TEXT_RATIO + STRIP_EXTRA_PX));
  const strip = (left: number, right: number, top: number, zoom: number): MomentPlacement => ({
    form: "strip", ...inRoot(left, top), width: (right - left) / zoom, height: (plate.bottom - top) / zoom, zoom, art: "left",
  });
  const zoom = zoomFor(plate.right - start);
  const top = Math.max(plate.bottom - STRIP_HEIGHT_PX * zoom, ...kept.map((item) => item.bottom + 1));
  if (zoom >= minZoom && plate.bottom - top >= MIN_STRIP_HEIGHT_PX * zoom) return strip(start, plate.right, top, zoom);
  // A single-row plate has no room under its life total: the strip goes beside it. In a tab the other side
  // holds the button that removes the player.
  const sides = [
    [start, Math.min(...kept.map((item) => item.left)) - 2],
    ...(root.tagName === "BUTTON" ? [] : [[Math.max(...kept.map((item) => item.right)) + 2, end]]),
  ];
  const side = sides.find(([left, right]) => zoomFor(right - left) >= minZoom);
  if (!side) return "none";
  const sideZoom = zoomFor(side[1] - side[0]);
  return strip(side[0], side[1], plate.bottom - STRIP_HEIGHT_PX * sideZoom, sideZoom);
}

/**
 * Your own label in the docked bar, always at the full size of its form. Beside
 * the badge it would cover "Your turn", so it opens on the bar's empty run, left
 * of your portrait: a pill, or a strip where the bar is too low for one. Where
 * that run is too short it is a strip under the letters of "Your turn" and the
 * step name. `"none"` when none of these fits; the caller then goes outside the bar.
 */
function placeInBar(root: HTMLElement, moment: Moment, textPx: number): MomentPlacement | "none" {
  const box = boxesIn(root);
  const bar = root.querySelector("[data-hud-plate]");
  const slot = root.closest<HTMLElement>("[data-player-bar-slot]");
  const identity = shownIn(root, ".two-mains-left [data-hud-target]").map(box)[0];
  if (!bar || !slot || !identity) return "none";
  const face = box(bar);
  const scale = root.getBoundingClientRect().width / root.offsetWidth;
  const start = box(slot).left + (parseFloat(getComputedStyle(slot).paddingLeft) || 0) / scale;
  const room = face.bottom - face.top - 2 * BAR_GAP_PX;
  const end = identity.left - 2 * GAP_PX;
  const fitsRun = (width: number) => end - width >= start + 2 * GAP_PX;
  const pill = textPx + PILL_EXTRA_PX;
  if (room >= PILL_HEIGHT_PX && fitsRun(pill)) {
    return {
      form: "pill", left: end - pill, top: (face.top + face.bottom - PILL_HEIGHT_PX) / 2,
      height: PILL_HEIGHT_PX, zoom: 1, art: "right",
    };
  }
  if (room < STRIP_HEIGHT_PX) return "none";
  const width = textPx * STRIP_TEXT_RATIO + STRIP_EXTRA_PX;
  const strip = (left: number): MomentPlacement => ({
    form: "strip", left, top: face.bottom - BAR_GAP_PX - STRIP_HEIGHT_PX, height: STRIP_HEIGHT_PX, zoom: 1, art: "left",
  });
  if (fitsRun(width)) return strip(end - width);
  const words = shownIn(root, ".two-mains-who, .two-mains-step-slot").map(inkIn(box));
  const badge = shownIn(root, `[data-designation="${moment}"]`).map(box)[0];
  const steps = shownIn(root, ".two-mains-steps").map(box)[0];
  const left = badge?.left ?? identity.right + GAP_PX;
  const letters = Math.max(face.top, ...words.map((item) => item.bottom));
  const clear = face.bottom - BAR_GAP_PX - STRIP_HEIGHT_PX >= letters + BAR_GAP_PX;
  return clear && left + width <= (steps?.left ?? face.right) - BAR_GAP_PX ? strip(left) : "none";
}

/**
 * Never vanishing fallbacks: over the hand counter, above the action rail, or
 * above the bar beside it. The rail is painted above everything in the board, so
 * these are screen places, drawn on the page's top layer.
 */
function placeOwnFallback(root: HTMLElement, textPx: number): MomentPlacement {
  const rectOf = (node: Element) => node.getBoundingClientRect();
  // The bar's own scale, so the words keep the size they have in the bar.
  const zoom = rectOf(root).width / (root.offsetWidth || 1);
  const width = (textPx + PILL_EXTRA_PX) * zoom;
  const tall = PILL_HEIGHT_PX * zoom;
  const pill = { form: "pill" as const, outside: true as const };
  const chip = firstRendered(HAND_CHIP);
  if (chip) {
    const area = rectOf(chip);
    const small = zoom * Math.max(MIN_ZOOM, Math.min(1, area.width / width));
    const height = Math.max(PILL_HEIGHT_PX, area.height / small);
    // Words are never cut: a counter too narrow for them is overhung on its left, where the board is.
    const wide = Math.max(area.width / small, textPx + PILL_EXTRA_PX);
    return {
      ...pill, left: area.right - wide * small, top: (area.top + area.bottom) / 2 - (height * small) / 2,
      width: wide, height, zoom: small, art: "left",
    };
  }
  const panel = firstRendered(ACTION_BUTTONS);
  const panelArea = panel && rectOf(panel);
  if (panelArea && !firstRendered(COMMANDER_DISPLAY) && !firstRendered(UNDO_BUTTON)) {
    // Above the chips over the buttons, so it covers none of them; ends where the buttons end.
    const row = firstRendered(STATUS_ROW);
    const above = Math.min(panelArea.top, row ? rectOf(row).top : panelArea.top);
    return { ...pill, left: panelArea.right - width, top: above - GAP_PX - tall, height: PILL_HEIGHT_PX, zoom, art: "right" };
  }
  const bar = root.querySelector("[data-hud-plate]");
  const surface = rectOf(bar && isShown(bar) ? bar : root);
  const right = panelArea ? panelArea.left - GAP_PX : surface.right;
  return { ...pill, left: right - width, top: surface.top - GAP_PX - tall, height: PILL_HEIGHT_PX, zoom, art: "right" };
}

/** An opponent's label on a phone, where their plate is too narrow for a pill: under the plate, over the board for a moment. */
export function placeUnderPlate(root: HTMLElement, textPx: number): MomentPlacement {
  const area = root.getBoundingClientRect();
  const zoom = Math.max(MIN_ZOOM, Math.min(1, area.width / (root.offsetWidth || 1)));
  const width = textPx + PILL_EXTRA_PX;
  const centred = (area.left + area.right) / 2 - (width * zoom) / 2;
  const left = Math.max(GAP_PX, Math.min(centred, window.innerWidth - width * zoom - GAP_PX));
  return { form: "pill", outside: true, left, top: area.bottom + GAP_PX, height: PILL_HEIGHT_PX, zoom, art: "left" };
}

/** Your own label on an upright phone: over the hand counter, which it covers for a moment. */
export function placeOnHandChip(chip: HTMLElement, textPx: number): MomentPlacement | null {
  if (!isShown(chip)) return null;
  const box = boxesIn(chip)(chip);
  const zoom = Math.max(MIN_ZOOM, Math.min(1, box.right / (textPx + PILL_EXTRA_PX)));
  const height = Math.max(PILL_HEIGHT_PX, box.bottom / zoom);
  // The chip's border lies outside the box an absolute child is placed in.
  return {
    form: "pill", left: -chip.clientLeft, top: (box.bottom - height * zoom) / 2 - chip.clientTop,
    width: Math.max(box.right / zoom, textPx + PILL_EXTRA_PX), height, zoom, art: "left",
  };
}

/**
 * The day/night label at the table's badge. Beside the hand counter it covers
 * the counter; without one it goes where it covers no other chip or button.
 */
export function placeAtTableBadge(badge: HTMLElement, textPx: number): MomentPlacement | "none" | null {
  if (!isShown(badge)) return null;
  const box = boxesIn(badge);
  const own = box(badge);
  const width = textPx + PILL_EXTRA_PX;
  const middle = own.bottom / 2;
  const pill = { form: "pill" as const, height: PILL_HEIGHT_PX, zoom: 1 };
  const top = middle - PILL_HEIGHT_PX / 2;
  const right = own.right + GAP_PX;
  const chip = [...(badge.parentElement?.children ?? [])].find((node) => node.matches("[data-hand-chip]") && isShown(node));
  const counter = chip && box(chip);
  if (counter && counter.right <= own.left && Math.abs((counter.top + counter.bottom) / 2 - middle) < 8) {
    const span = right - counter.left + 1;
    const zoom = Math.max(MIN_ZOOM, Math.min(1, span / width));
    const height = Math.max(PILL_HEIGHT_PX, (counter.bottom - counter.top) / zoom);
    const covered = Math.max(span, width * zoom);
    return { form: "pill", left: right - covered, top: middle - (height * zoom) / 2, width: covered / zoom, height, zoom, art: "right" };
  }
  const rail = badge.closest("[data-corner-controls], [data-mobile-action-left]")?.parentElement;
  const taken = rail
    ? [...shownIn(rail, "button, [role='status'], [data-tap-through] > :not([data-tap-through])")]
      .filter((node) => !badge.contains(node) && !node.contains(badge)).map(box)
    : [];
  const middleX = badge.getBoundingClientRect().left + badge.getBoundingClientRect().width / 2;
  const spots = middleX < window.innerWidth / 2
    ? [{ left: -GAP_PX, top, art: "left" as const }]
    : [
      { left: right - width, top, art: "right" as const },
      { left: right - width, top: -PILL_HEIGHT_PX - GAP_PX, art: "right" as const },
    ];
  const free = spots.find((spot) => {
    const area = { left: spot.left, right: spot.left + width, top: spot.top, bottom: spot.top + PILL_HEIGHT_PX };
    return !taken.some((item) => overlap(area, item));
  });
  return free ? { ...pill, ...free } : "none";
}
