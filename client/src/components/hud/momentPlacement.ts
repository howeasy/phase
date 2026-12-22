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

/**
 * The label in a seat's plate. `"none"` when there is no room that keeps life,
 * turn and step readable; null when the plate is not laid out.
 */
export function placeInPlate(root: HTMLElement, moment: Moment, textPx: number, phone: boolean): MomentPlacement | "none" | null {
  if (!isShown(root)) return null;
  if (root.querySelector("[data-two-mains]")) return placeInBar(root, moment, textPx);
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
 * Your own label in the docked bar. Beside the badge it would cover "Your turn",
 * so it opens on the bar's empty run, left of your portrait. Where that run is
 * too short it is a strip under "Your turn" and the step name.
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
  const width = textPx + PILL_EXTRA_PX;
  const zoom = Math.min(1, (face.bottom - face.top - 4) / PILL_HEIGHT_PX, (identity.left - start - 4 * GAP_PX) / width);
  if (zoom >= MIN_ZOOM) {
    return {
      form: "pill",
      left: identity.left - 2 * GAP_PX - width * zoom,
      top: (face.top + face.bottom - PILL_HEIGHT_PX * zoom) / 2,
      height: PILL_HEIGHT_PX,
      zoom,
      art: "right",
    };
  }
  const words = shownIn(root, ".two-mains-who, .two-mains-step-slot").map(box);
  const badge = shownIn(root, `[data-designation="${moment}"]`).map(box)[0];
  const steps = shownIn(root, ".two-mains-steps").map(box)[0];
  const left = badge?.left ?? identity.right + GAP_PX;
  const under = Math.max(face.top, ...words.map((item) => item.bottom));
  const small = Math.min(
    1,
    (face.bottom - under) / STRIP_HEIGHT_PX,
    ((steps?.left ?? face.right) - left - GAP_PX) / (textPx * STRIP_TEXT_RATIO + STRIP_EXTRA_PX),
  );
  if (small < MIN_ZOOM) return "none";
  return { form: "strip", left, top: face.bottom - STRIP_HEIGHT_PX * small, height: STRIP_HEIGHT_PX, zoom: small, art: "left" };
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
    width: box.right / zoom, height, zoom, art: "left",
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
