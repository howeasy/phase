import type { PlayerId } from "../../adapter/types.ts";
import { MOMENTS, type CueSlot, type Moment } from "../../animation/momentTable.ts";
import { playerAnchorSelectors } from "../../utils/objectAnchorSelector.ts";
import { visibleRect } from "../../utils/visibleRect.ts";
import { firstRendered } from "../animation/cardVfx/cardAnchors.ts";

/** A badge's place on the screen: its centre and drawn height, in viewport px. */
export interface MomentSpot {
  x: number;
  y: number;
  size: number;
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

/** A seat's life total, or the clock the Horde has instead. */
const LIFE = "[data-life-total], [data-testid^='horde-clock-']";
/** A seat's name: the HUD plate's name row, a split header's name, an opponent tab's, or the bar's turn owner. */
const NAME = "[data-hud-name-row] > span[title], [data-seat-name], [data-opponent-tab-name], .two-mains-who";
/** The docked bar: its own box, so the big emblem rests beside or above it, never on it. */
const DOCKED_BAR = "[data-two-mains], [data-player-bar-slot]";
/** Cards and the stack panel: table space the big emblem must not rest over. */
const TABLE_OBSTACLES = "[data-permanent-card], [data-hand-card], [data-drawer-card], [data-opponent-hand-card], [data-testid='stack-panel'], [data-stack-entry]";
const PHONE_CARD_OBSTACLES = "[data-command-card], [data-zone-fan-card], [data-held-hand-card]";

/** The big emblem's size against the badge it shrinks into. On a phone it is larger only when it still clears every name and life total. */
export const BIG_SCALE = 2.5;
export const BIG_PHONE_SCALE = 3;
const BIG_EDGE_PX = 8;
export const BIG_GAP_PX = 8;
/** Clearance from the plate and from a name or life total. */
const BIG_CLEAR_PX = 12;
const BIG_KEEP_PX = 1;
const BIG_SEARCH_STEPS = 12;
const PHONE_PLATE_GAP_PX = 2 * BIG_CLEAR_PX;

/**
 * Hand cards get a visible gap above them. The desktop also reserves the 50px
 * lift a pointer can trigger by hovering the slim hand.
 */
export const HAND_GAP_PX = 16;
export const HAND_HOVER_ALLOWANCE_PX = 50;
const HAND_LIFT_PX = HAND_GAP_PX + HAND_HOVER_ALLOWANCE_PX;

const isShown = (node: Element | null | undefined): node is Element => !!node && node.getBoundingClientRect().width > 0;
const shownIn = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].filter(isShown);
const phoneObstacleBox = (node: Element) => visibleRect(node, node.getBoundingClientRect(),
  (inside, selector) => inside.closest(`${selector}, [data-battlefield-row][style*="overflow-y"]`));

function drawnBoxes(
  selector: string,
  boxFor: (node: Element) => DOMRect = (node) => node.getBoundingClientRect(),
  reserveLanding = false,
): DOMRect[] {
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
    // The flight veils the destination tile until it lands, but the tile already occupies its board slot.
    if (reserveLanding && node.matches("[data-permanent-card].invisible")
      && node.parentElement && getComputedStyle(node.parentElement).visibility === "visible"
      && !isTransparent(node.parentElement)) return [box];
    const { visibility } = getComputedStyle(node);
    return visibility === "hidden" || visibility === "collapse" || isTransparent(node) ? [] : [box];
  });
}

/** A hand card's keep box, lifted by the visible gap and the raise/hover height it can reach. */
function liftedHandBox(box: DOMRect, phone: boolean): DOMRect {
  const lift = phone ? HAND_GAP_PX : HAND_LIFT_PX;
  return new DOMRect(box.x, box.y - lift, box.width, box.height + lift);
}

/**
 * The visible names, life totals, Horde clocks, buttons, docked bar and own
 * hand cards, in viewport px. The desktop hand also includes its hover allowance.
 */
export function momentKeepsOut(phone = false): DOMRect[] {
  return [
    ...drawnBoxes(`${NAME}, ${LIFE}, button, ${DOCKED_BAR}`, phone ? phoneObstacleBox : undefined),
    ...drawnBoxes("[data-hand-card]").map((box) => liftedHandBox(box, phone)),
  ];
}

/** The table's occupied boxes: battlefield cards, hand cards and the stack panel. Hand cards carry their extra clearance. */
export function momentTableKeepsOut(phone = false): DOMRect[] {
  return drawnBoxes(phone ? `${TABLE_OBSTACLES}, ${PHONE_CARD_OBSTACLES}` : TABLE_OBSTACLES, (node) => {
    const box = phone ? phoneObstacleBox(node) : node.getBoundingClientRect();
    return box.height > 0 && node.matches("[data-hand-card]") ? liftedHandBox(box, phone) : box;
  }, phone);
}

/** The stack's outer inert boundary remains mounted while the resolved panel exits. */
export function momentStackIsLeaving(): boolean {
  return drawnBoxes("[inert] [data-testid='stack-panel'], [data-stack-entry][data-stack-departing]").length > 0;
}

/** The one plate that stands for a seat when it is drawn twice (a board header and a tab). */
export function seatPlate(seat: PlayerId): HTMLElement | null {
  for (const selector of playerAnchorSelectors(seat)) {
    const plate = firstRendered(selector);
    if (plate) return plate;
  }
  return null;
}

/** The table's badge when its host draws it twice: GamePage mounts a hidden copy on the phone's left dock. */
const tableBadge = (designation: string): HTMLElement | null => firstRendered(`[data-designation="${designation}"]`);

/** The element a cue rests beside: a seat's plate, or the table's own rendered badge. */
export function momentPlate(slot: CueSlot, moment: Moment): HTMLElement | null {
  if (slot !== "table") return seatPlate(slot);
  const home = MOMENTS[moment].home;
  return home ? tableBadge(home.designation) : null;
}

/** Where `slot`'s badge for `moment` is: its home badge, the "+N" it is behind, or the place beside the life total it would take. */
export function momentSpot(slot: CueSlot, moment: Moment): MomentSpot | null {
  const home = MOMENTS[moment].home;
  if (slot === "table") {
    if (!home) return null;
    const badge = tableBadge(home.designation);
    if (!isShown(badge)) return null;
    const box = badge.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: Math.max(box.height, 20) };
  }
  const plate = seatPlate(slot);
  if (!plate) return null;
  const badge = home ? plate.querySelector(`[data-designation="${home.designation}"]`) : null;
  const drawn = isShown(badge) ? badge : home ? shownIn(plate, "[data-hud-more], [data-testid='bar-more-badges']")[0] : null;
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

const hitsKeep = (box: BigBox, keep: DOMRect) =>
  box.left < keep.right + BIG_KEEP_PX && box.right > keep.left - BIG_KEEP_PX
  && box.top < keep.bottom + BIG_KEEP_PX && box.bottom > keep.top - BIG_KEEP_PX;

const overlapArea = (a: BigBox, b: BigBox) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * Phone labels first try the pocket next to the plate, with the word underneath.
 * They may shrink or settle where a control only obstructs the glide. If every
 * nearby pocket is occupied, choose the one that covers the least surface.
 * Desktop labels require a clear glide and try the word beside the emblem first on wide screens.
 */
export function placeBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize,
  keeps: readonly DOMRect[], table: readonly DOMRect[], phone = false,
  adjacentOnly = false,
): BigPlacement | null {
  const scales = phone ? [BIG_PHONE_SCALE, BIG_SCALE] : [BIG_SCALE];
  const namedScales = phone ? [...scales, 2, 1.75, 1.625] : scales;
  const ranges = phone ? ["adjacent", "adjacent-beside"] as const : [undefined];
  for (const range of ranges) {
    for (const scale of namedScales) {
      const named = findBigMoment(spot, plate, name, keeps, table, scale, "named", range);
      if (named) return named;
    }
  }
  if (adjacentOnly) return null;
  if (phone) {
    const near = findBigMoment(spot, plate, name, keeps, table, namedScales.at(-1)!, "named", "least-covering");
    if (near) return near;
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
  phoneRange?: "adjacent" | "adjacent-beside" | "least-covering",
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
  const leastCovering = phoneRange === "least-covering";

  const search = (layout: BigLayout, checkPath: boolean): { place: BigPlacement; covered: number; cost: number } | null => {
    if (!fits(layout)) return null;
    const { width, height, originX, originY } = layout;
    // A stacked word can extend beside the emblem. That empty shoulder is
    // available to cards and buttons, as is the gap between the two pieces.
    const ink = phoneRange ? [
      boxAt(originX, originY, size / 2),
      {
        left: layout.stacked ? (width - name.width) / 2 : layout.nameOnLeft ? 0 : size + BIG_GAP_PX,
        right: layout.stacked ? (width + name.width) / 2 : layout.nameOnLeft ? name.width : width,
        top: layout.stacked ? size + BIG_GAP_PX : (height - name.height) / 2,
        bottom: layout.stacked ? height : (height + name.height) / 2,
      },
    ] : [{ left: 0, top: 0, right: width, bottom: height }];
    const obstacles = layout.freeTable ? [...keeps, ...table] : keeps;
    // A nearby label cannot reach obstacles beyond its own dimensions plus the allowed gap.
    const clearObstacles = !phoneRange ? obstacles : obstacles.filter((keep) =>
      keep.right >= plate.left - width - PHONE_PLATE_GAP_PX - BIG_KEEP_PX
      && keep.left <= plate.right + width + PHONE_PLATE_GAP_PX + BIG_KEEP_PX
      && keep.bottom >= plate.top - height - PHONE_PLATE_GAP_PX - BIG_KEEP_PX
      && keep.top <= plate.bottom + height + PHONE_PLATE_GAP_PX + BIG_KEEP_PX);
    const fit = (left: number, top: number): number | null => {
      const right = left + width;
      const bottom = top + height;
      if (left < BIG_EDGE_PX || top < BIG_EDGE_PX || right > viewW - BIG_EDGE_PX || bottom > viewH - BIG_EDGE_PX) return null;
      const box = { left, top, right, bottom };
      // Above or below the plate, never over it.
      if (phoneRange ? hitsKeep(box, plate) : overPlate(box)) return null;
      if (phoneRange && Math.hypot(
        Math.max(0, plate.left - right, left - plate.right),
        Math.max(0, plate.top - bottom, top - plate.bottom),
      ) > PHONE_PLATE_GAP_PX) return null;
      let covered = 0;
      for (const part of ink) {
        const at = { left: left + part.left, top: top + part.top, right: left + part.right, bottom: top + part.bottom };
        if (leastCovering) {
          for (const keep of clearObstacles) covered += overlapArea(at, keep);
        } else if (touched(at, clearObstacles)) return null;
      }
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
      return covered;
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
    if (phoneRange) {
      addX(Math.ceil(plate.right + BIG_KEEP_PX));
      addX(Math.floor(plate.left - BIG_KEEP_PX - width));
    }
    const obstacleGap = form === "clear-emblem" ? BIG_KEEP_PX + 1 : BIG_CLEAR_PX;
    for (const keep of clearObstacles) {
      addX(keep.left - obstacleGap - width);
      addX(keep.right + obstacleGap);
      addX((keep.left + keep.right) / 2 - width / 2);
      if (phoneRange) {
        for (const part of ink) {
          addX(Math.floor(keep.left - BIG_KEEP_PX - part.right));
          addX(Math.ceil(keep.right + BIG_KEEP_PX - part.left));
          if (leastCovering) {
            addX(keep.left - part.left);
            addX(keep.right - part.right);
          }
        }
      }
    }
    for (const ex of [spot.x, spot.x - size / 2, spot.x + size / 2, spot.x + size / 2 + BIG_GAP_PX]) addX(ex - originX);
    addY(BIG_EDGE_PX);
    addY(viewH - BIG_EDGE_PX - height);
    addY(plate.top);
    addY(plate.bottom - height);
    addY(centerY - height / 2);
    addY(plate.top - BIG_CLEAR_PX - height);
    addY(plate.bottom + BIG_CLEAR_PX);
    if (phoneRange) {
      addY(Math.floor(plate.top - BIG_KEEP_PX - height));
      addY(Math.ceil(plate.bottom + BIG_KEEP_PX));
    }
    for (const keep of clearObstacles) {
      addY(keep.top - obstacleGap - height);
      addY(keep.bottom + obstacleGap);
      addY((keep.top + keep.bottom) / 2 - height / 2);
      if (phoneRange) {
        for (const part of ink) {
          addY(Math.floor(keep.top - BIG_KEEP_PX - part.bottom));
          addY(Math.ceil(keep.bottom + BIG_KEEP_PX - part.top));
          if (leastCovering) {
            addY(keep.top - part.top);
            addY(keep.bottom - part.bottom);
          }
        }
      }
    }
    addY(spot.y - height / 2);
    let best: { place: BigPlacement; covered: number; cost: number } | null = null;
    for (const top of ys) {
      for (const left of xs) {
        const covered = fit(left, top);
        if (covered === null) continue;
        // Sit as close to the plate's centre as the clear space allows.
        const cost = (left + originX - centerX) ** 2 + (top + originY - centerY) ** 2;
        if (!best || covered < best.covered || (covered === best.covered && cost < best.cost - 0.5)) {
          const { nameOnLeft, stacked, showName } = layout;
          best = { place: { left, top, size, width, height, originX, originY, nameOnLeft, stacked, showName }, covered, cost };
        }
      }
    }
    return best;
  };
  const bestOf = (layouts: readonly BigLayout[], checkPath: boolean): BigPlacement | null => {
    let best: ReturnType<typeof search> = null;
    for (const layout of layouts) {
      const candidate = search(layout, checkPath);
      if (candidate && (!best || candidate.covered < best.covered
        || (candidate.covered === best.covered && candidate.cost < best.cost - 0.5))) best = candidate;
    }
    return best?.place ?? null;
  };

  const emblem: BigLayout = {
    width: size, height: size, originX: size / 2, originY: size / 2,
    nameOnLeft: false, stacked: false, showName: false, freeTable: form === "clear-emblem",
  };
  if (form === "clear-emblem") return bestOf([emblem], true) ?? bestOf([emblem], false);
  if (form === "fallback") {
    const alone = bestOf([emblem], true) ?? bestOf([emblem], false);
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
  if (phoneRange === "adjacent") return bestOf(stacked, true) ?? bestOf(stacked, false);
  if (phoneRange === "adjacent-beside") return bestOf(beside, true) ?? bestOf(beside, false);
  if (leastCovering) return bestOf([...stacked, ...beside], false);
  const narrow = window.matchMedia?.("(max-width: 640px)")?.matches ?? false;
  const [first, second] = narrow ? [stacked, beside] : [beside, stacked];
  return bestOf(first, true) ?? bestOf(second, true);
}

/** The rest centre and size of a travelling cue's big emblem, published by its plate's label. */
export const restTargets = new Map<number, MomentSpot>();

/** Where the travelling art of cue `id` should land: the big emblem's rest spot, or null until placed. */
export function momentRestTarget(id: number): MomentSpot | null {
  return restTargets.get(id) ?? null;
}
