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

/** Where a day/night label goes, in px of the box it is positioned in. */
export interface MomentPlacement {
  form: "pill";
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

/** Where the big emblem and its words rest, in viewport px. */
export interface BigPlacement {
  left: number;
  top: number;
  size: number;
  width: number;
  height: number;
  /** The emblem's centre inside its box, where scale and the glide pivot. */
  originX: number;
  originY: number;
  nameOnLeft: boolean;
  stacked: boolean;
  showName: boolean;
}

interface BigBox { left: number; top: number; right: number; bottom: number }
interface BigSize { width: number; height: number }

interface BigLayout {
  width: number;
  height: number;
  originX: number;
  originY: number;
  nameOnLeft: boolean;
  stacked: boolean;
  showName: boolean;
  /** The resting box and the word must stay on free table (no cards, hand or stack). */
  freeTable: boolean;
}

/** Sizes of the approved mock-up's day/night label. */
export const PILL_HEIGHT_PX = 32;
/** What a pill adds to its words: art, gap, padding and border. */
const PILL_EXTRA_PX = 51;
/** Below this the words are too small to read. */
const MIN_ZOOM = 0.7;
const GAP_PX = 4;
/** A seat's life total, or the clock the Horde has instead. */
const LIFE = "[data-life-total], [data-testid^='horde-clock-']";
/** A seat's name: the HUD plate's name row, a split header's name, an opponent tab's, or the bar's turn owner. */
const NAME = "[data-hud-name-row] > span[title], [data-seat-name], [data-opponent-tab-name], .two-mains-who";
/** The docked bar: its own box, so the big emblem rests beside or above it, never on it. */
const DOCKED_BAR = "[data-two-mains], [data-player-bar-slot]";
/** Cards and the stack panel: table space the big emblem must not rest over. */
const TABLE_OBSTACLES = "[data-permanent-card], [data-hand-card], [data-drawer-card], [data-opponent-hand-card], [data-testid='stack-panel'], [data-stack-entry]";

/** The big emblem's size against the badge it shrinks into. On a phone it is larger only when it still clears every name and life total. */
export const BIG_SCALE = 2.5;
export const BIG_PHONE_SCALE = 3;
const BIG_EDGE_PX = 8;
export const BIG_GAP_PX = 8;
/** Clearance from the plate and from a name or life total. */
const BIG_CLEAR_PX = 12;
const BIG_KEEP_PX = 1;
const BIG_SEARCH_STEPS = 12;

/**
 * Hand cards get extra clearance: a visible gap above them, plus the 50px the
 * slim hand lifts when it is raised. Other table obstacles keep 1px.
 */
export const HAND_GAP_PX = 16;
export const HAND_HOVER_ALLOWANCE_PX = 50;
const HAND_LIFT_PX = HAND_GAP_PX + HAND_HOVER_ALLOWANCE_PX;

const isShown = (node: Element | null | undefined): node is Element => !!node && node.getBoundingClientRect().width > 0;
const shownIn = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].filter(isShown);

function drawnBoxes(selector: string, boxFor: (node: Element) => DOMRect = (node) => node.getBoundingClientRect()): DOMRect[] {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const transparent = new Map<Element, boolean>();
  function isTransparent(node: Element): boolean {
    const cached = transparent.get(node);
    if (cached !== undefined) return cached;
    const value = getComputedStyle(node).opacity === "0" || (node.parentElement !== null && isTransparent(node.parentElement));
    transparent.set(node, value);
    return value;
  }
  return Array.from(document.querySelectorAll(selector)).flatMap((node) => {
    const box = boxFor(node);
    if (box.width <= 0 || box.height <= 0 || box.right <= 0 || box.left >= width || box.bottom <= 0 || box.top >= height) return [];
    const { visibility } = getComputedStyle(node);
    return visibility === "hidden" || visibility === "collapse" || isTransparent(node) ? [] : [box];
  });
}

/** A hand card's keep box, lifted by the visible gap and the raise/hover height it can reach. */
function liftedHandBox(box: DOMRect): DOMRect {
  return new DOMRect(box.x, box.y - HAND_LIFT_PX, box.width, box.height + HAND_LIFT_PX);
}

/**
 * The boxes of every visible player name and life total (or Horde clock) on the
 * screen, in viewport px, plus every visible button, the docked bar, and the
 * desktop own hand cards with their raised/hover allowance. The big emblem and
 * its words are kept clear of all of them, so a raised plate never covers a
 * neighbour's name or life total either.
 */
export function momentKeepsOut(): DOMRect[] {
  return [
    ...drawnBoxes(`${NAME}, ${LIFE}, button, ${DOCKED_BAR}`),
    ...drawnBoxes("[data-hand-card]").map(liftedHandBox),
  ];
}

/** The table's occupied boxes: battlefield cards, hand cards and the stack panel. Hand cards carry their extra clearance. */
export function momentTableKeepsOut(): DOMRect[] {
  return drawnBoxes(TABLE_OBSTACLES, (node) => {
    const box = node.getBoundingClientRect();
    return box.height > 0 && node.matches("[data-hand-card]") ? liftedHandBox(box) : box;
  });
}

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

interface Box { left: number; right: number; top: number; bottom: number }

/** Reads boxes in px of `root`, whatever zoom or scale it is drawn at. */
function boxesIn(root: HTMLElement): (node: Element) => Box {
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
/** Neighbours that only touch, give or take rounding, do not overlap. */
const overlap = (a: Box, b: Box) => a.left < b.right - 2 && a.right > b.left + 2 && a.top < b.bottom - 2 && a.bottom > b.top + 2;

const hitsKeep = (box: BigBox, keep: DOMRect) =>
  box.left < keep.right + BIG_KEEP_PX && box.right > keep.left - BIG_KEEP_PX
  && box.top < keep.bottom + BIG_KEEP_PX && box.bottom > keep.top - BIG_KEEP_PX;

/**
 * Where the big emblem and its words go. Tiers: (a) emblem and word beside it on free table,
 * (b) word under the emblem on free table, (c) emblem only. A box covers none of `keeps`
 * (names, life totals, buttons, the docked bar) at rest, and the straight glide line at
 * badge size covers none of the keeps the final badge itself does not touch. Prefer
 * an emblem on clear table even if it needs to shrink or its glide passes a keep.
 */
export function placeBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize,
  keeps: readonly DOMRect[], table: readonly DOMRect[], phone = false,
): BigPlacement | null {
  const scales = phone ? [BIG_PHONE_SCALE, BIG_SCALE] : [BIG_SCALE];
  for (const scale of scales) {
    const named = findBigMoment(spot, plate, name, keeps, table, scale, "named");
    if (named) return named;
  }
  const emblemScales = phone ? [...scales, 2, 1.5, 1] : scales;
  for (const scale of emblemScales) {
    const clear = findBigMoment(spot, plate, name, keeps, table, scale, "clear-emblem");
    if (clear) return clear;
  }
  return findBigMoment(spot, plate, name, keeps, table, BIG_SCALE, "fallback");
}

function findBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize,
  keeps: readonly DOMRect[], table: readonly DOMRect[], scale: number,
  form: "named" | "clear-emblem" | "fallback",
): BigPlacement | null {
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const size = spot.size * scale;
  const endHalf = spot.size / 2;
  const finalBadge: BigBox = { left: spot.x - endHalf, top: spot.y - endHalf, right: spot.x + endHalf, bottom: spot.y + endHalf };
  // A keep that the badge itself already sits on (the docked bar behind its badge, a name row
  // it nests in) cannot veto the glide onto that badge.
  const pathKeeps = keeps.filter((keep) => !hitsKeep(finalBadge, keep))
    // The glide ends inside its own plate, so what that plate holds cannot veto it: only the rest spot keeps clear
    // of it. Otherwise the emblem rests far below a top plate to be small by the time it crosses it.
    .filter((keep) => !(keep.left >= plate.left - 1 && keep.right <= plate.right + 1
      && keep.top >= plate.top - 1 && keep.bottom <= plate.bottom + 1));
  const inWindow = (box: BigBox) => box.left >= 0 && box.top >= 0 && box.right <= viewW && box.bottom <= viewH;
  const touched = (box: BigBox, list: readonly DOMRect[]) => list.some((keep) => hitsKeep(box, keep));
  const overPlate = (box: BigBox) => box.left < plate.right && box.right > plate.left && box.top < plate.bottom && box.bottom > plate.top;
  const centerX = plate.left + plate.width / 2;
  const centerY = plate.top + plate.height / 2;
  const fits = (layout: BigLayout) => layout.width <= viewW - 2 * BIG_EDGE_PX && layout.height <= viewH - 2 * BIG_EDGE_PX;
  const boxAt = (x: number, y: number, half: number): BigBox => ({ left: x - half, top: y - half, right: x + half, bottom: y + half });

  const search = (layout: BigLayout, checkPath: boolean): BigPlacement | null => {
    if (!fits(layout)) return null;
    const { width, height, originX, originY } = layout;
    const fit = (left: number, top: number): BigPlacement | null => {
      const right = left + width;
      const bottom = top + height;
      if (left < BIG_EDGE_PX || top < BIG_EDGE_PX || right > viewW - BIG_EDGE_PX || bottom > viewH - BIG_EDGE_PX) return null;
      const box = { left, top, right, bottom };
      // Above or below the plate, never over it.
      if (overPlate(box)) return null;
      if (touched(box, keeps) || (layout.freeTable && touched(box, table))) return null;
      const dx = spot.x - (left + originX);
      const dy = spot.y - (top + originY);
      if (checkPath) {
        // One straight eased line: the centre moves to the badge while the emblem shrinks to badge size.
        for (let step = 0; step <= BIG_SEARCH_STEPS; step += 1) {
          const t = step / BIG_SEARCH_STEPS;
          const half = (size + (spot.size - size) * t) / 2;
          const along = boxAt(left + originX + dx * t, top + originY + dy * t, half);
          if (touched(along, pathKeeps) || !inWindow(along)) return null;
        }
      }
      return { left, top, size, width, height, originX, originY, nameOnLeft: layout.nameOnLeft, stacked: layout.stacked, showName: layout.showName };
    };
    const xs = new Set<number>();
    const ys = new Set<number>();
    const addX = (value: number) => xs.add(Math.round(value));
    const addY = (value: number) => ys.add(Math.round(value));
    addX(BIG_EDGE_PX);
    addX(viewW - BIG_EDGE_PX - width);
    addX(plate.left);
    addX(plate.right - width);
    addX(centerX - width / 2);
    addX(plate.right + BIG_CLEAR_PX);
    addX(plate.left - BIG_CLEAR_PX - width);
    const clearObstacles = layout.freeTable ? [...keeps, ...table] : keeps;
    const obstacleGap = form === "clear-emblem" ? BIG_KEEP_PX + 1 : BIG_CLEAR_PX;
    for (const keep of clearObstacles) {
      addX(keep.left - obstacleGap - width);
      addX(keep.right + obstacleGap);
      addX((keep.left + keep.right) / 2 - width / 2);
    }
    for (const ex of [spot.x, spot.x - size / 2, spot.x + size / 2, spot.x + size / 2 + BIG_GAP_PX]) addX(ex - originX);
    addY(BIG_EDGE_PX);
    addY(viewH - BIG_EDGE_PX - height);
    addY(plate.top);
    addY(plate.bottom - height);
    addY(centerY - height / 2);
    addY(plate.top - BIG_CLEAR_PX - height);
    addY(plate.bottom + BIG_CLEAR_PX);
    for (const keep of clearObstacles) {
      addY(keep.top - obstacleGap - height);
      addY(keep.bottom + obstacleGap);
      addY((keep.top + keep.bottom) / 2 - height / 2);
    }
    addY(spot.y - height / 2);
    let best: { place: BigPlacement; cost: number } | null = null;
    for (const top of ys) {
      for (const left of xs) {
        const place = fit(left, top);
        if (!place) continue;
        // Sit as close to the plate's centre as the clear space allows.
        const cost = (left + place.originX - centerX) ** 2 + (top + place.originY - centerY) ** 2;
        if (!best || cost < best.cost - 0.5) best = { place, cost };
      }
    }
    return best?.place ?? null;
  };
  const bestOf = (layouts: readonly BigLayout[], checkPath: boolean): BigPlacement | null => {
    let best: BigPlacement | null = null;
    let bestCost = Infinity;
    for (const layout of layouts) {
      const place = search(layout, checkPath);
      if (!place) continue;
      const cost = (place.left + place.originX - centerX) ** 2 + (place.top + place.originY - centerY) ** 2;
      if (cost < bestCost - 0.5) { best = place; bestCost = cost; }
    }
    return best;
  };

  const emblem: BigLayout = {
    width: size, height: size, originX: size / 2, originY: size / 2,
    nameOnLeft: false, stacked: false, showName: false, freeTable: form === "clear-emblem",
  };
  if (form === "clear-emblem") return search(emblem, true) ?? search(emblem, false);
  if (form === "fallback") {
    const alone = search(emblem, true) ?? search(emblem, false);
    if (alone) return alone;
    const left = Math.min(Math.max(BIG_EDGE_PX, centerX - size / 2), viewW - BIG_EDGE_PX - size);
    const top = Math.min(Math.max(BIG_EDGE_PX, plate.top - BIG_CLEAR_PX - size), viewH - BIG_EDGE_PX - size);
    return {
      left, top, size, width: size, height: size, originX: size / 2, originY: size / 2,
      nameOnLeft: false, stacked: false, showName: false,
    };
  }

  const besideW = size + BIG_GAP_PX + name.width;
  const besideH = Math.max(size, name.height);
  const beside: BigLayout[] = besideW <= viewW - 2 * BIG_EDGE_PX && besideH <= viewH - 2 * BIG_EDGE_PX
    ? [false, true].map((nameOnLeft) => ({
      width: besideW, height: besideH,
      originX: nameOnLeft ? besideW - size / 2 : size / 2, originY: besideH / 2,
      nameOnLeft, stacked: false, showName: true, freeTable: true,
    }))
    : [];
  const stackedW = Math.max(size, name.width);
  const stackedH = size + BIG_GAP_PX + name.height;
  const stacked: BigLayout[] = stackedW <= viewW - 2 * BIG_EDGE_PX && stackedH <= viewH - 2 * BIG_EDGE_PX
    ? [{ width: stackedW, height: stackedH, originX: stackedW / 2, originY: size / 2, nameOnLeft: false, stacked: true, showName: true, freeTable: true }]
    : [];
  // A phone puts the word under the emblem; elsewhere it goes beside it.
  const narrow = window.matchMedia?.("(max-width: 640px)")?.matches ?? false;
  const [first, second] = narrow ? [stacked, beside] : [beside, stacked];
  return bestOf(first, true) ?? bestOf(second, true);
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

/** The rest centre and size of a travelling cue's big emblem, published by its plate's label. */
export const restTargets = new Map<number, MomentSpot>();

/** Where the travelling art of cue `id` should land: the big emblem's rest spot, or null until placed. */
export function momentRestTarget(id: number): MomentSpot | null {
  return restTargets.get(id) ?? null;
}
