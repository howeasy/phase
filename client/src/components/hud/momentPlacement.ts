import type { PlayerId } from "../../adapter/types.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { playerAnchorSelectors } from "../../utils/objectAnchorSelector.ts";
import { scrollportRect } from "../../utils/visibleRect.ts";
import { firstRendered, firstRenderedOf } from "../animation/cardVfx/cardAnchors.ts";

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
interface PocketPoint { left: number; top: number }
interface PocketEdge { x: number; y: number; limit: number }

interface BigLayout {
  width: number;
  height: number;
  originX: number;
  originY: number;
  nameOnLeft: boolean;
  stacked: boolean;
  showName: boolean;
}

/** A seat's life total, or the clock the Horde has instead. */
const LIFE = "[data-life-total], [data-testid^='horde-clock-']";
/** A seat's name in the HUD plate or opponent tab, or the bar's turn owner. */
const NAME = "[data-hud-name-row] > span[title], [data-opponent-tab-name], .two-mains-who";
/** The docked bar: its own box, so the big emblem rests beside or above it, never on it. */
const DOCKED_BAR = "[data-two-mains], [data-player-bar-slot]";
/** Cards: table space the big emblem must not rest over. */
const TABLE_OBSTACLES = "[data-permanent-card], [data-hand-card], [data-drawer-card], [data-opponent-hand-card]";
// Card markers belong to the card surface. The cue's portal takes no pointer input.
const PHONE_CONTROLS = [
  "[data-action-button-panel]", "[data-mobile-action-right] :is(button, [role='button'])",
  "[data-testid='turn-status-line']", "[data-testid='priority-mode-chips']",
  "[data-hand-chip]", "[data-hand-organizer]", "[data-hand-raise-target]", LIFE,
].join(", ");
const STACK_PANEL = "[data-testid='stack-panel']";
const STACK_CONTROLS = `${STACK_PANEL} :is(button, [role='button'], [data-testid='stack-next-badge'])`;
const STACK_KEEPS = `${STACK_PANEL}, ${STACK_CONTROLS}, ${STACK_PANEL} :is([data-stack-count], [data-stack-pile-scroller]), [data-stack-entry]`;
const OPPONENT_TABS = "[data-opponent-strip] button[data-player-hud]";
const CUE_OBSTACLES = "[data-moment-obstacle]";

export const BIG_SCALE = 2.5;
const BIG_PHONE_SCALE = 3;
/** The full-size phone monarch is three times its 24px badge. */
const PHONE_SEAT_SIZE_PX = 24 * BIG_PHONE_SCALE;
const BIG_EDGE_PX = 8;
export const BIG_GAP_PX = 8;
/** Clearance from the plate and from a name or life total. */
const BIG_CLEAR_PX = 12;
const BIG_KEEP_PX = 1;

/**
 * Hand cards get a visible gap above them. The desktop also reserves the 50px
 * lift a pointer can trigger by hovering the slim hand.
 */
export const HAND_GAP_PX = 16;
export const HAND_HOVER_ALLOWANCE_PX = 50;
const HAND_LIFT_PX = HAND_GAP_PX + HAND_HOVER_ALLOWANCE_PX;

const isShown = (node: Element | null | undefined): node is Element => !!node && node.getBoundingClientRect().width > 0;
const shownIn = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll(selector)).filter(isShown);

function drawnBoxes(
  selector: string,
  boxFor: (node: Element) => DOMRect = (node) => node.getBoundingClientRect(),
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
    const { visibility } = getComputedStyle(node);
    return visibility === "hidden" || visibility === "collapse" || isTransparent(node) ? [] : [box];
  });
}

/** A hand card's keep box, lifted by the visible gap and the raise/hover height it can reach. */
function liftedHandBox(box: DOMRect): DOMRect {
  return new DOMRect(box.x, box.y - HAND_LIFT_PX, box.width, box.height + HAND_LIFT_PX);
}

/** Draw flights can veil an already laid-out hand slot. Reserve where the card will appear. */
function handKeepBoxes(): DOMRect[] {
  return Array.from(document.querySelectorAll("[data-hand-card]")).flatMap((card) => {
    const box = card.getBoundingClientRect();
    return box.width > 0 && box.height > 0 ? [liftedHandBox(box)] : [];
  });
}

/**
 * The visible names, life totals, Horde clocks, buttons, docked bar and own
 * hand cards, in viewport px. The desktop hand also includes its hover allowance.
 */
export function momentKeepsOut(): DOMRect[] {
  return [
    ...drawnBoxes(`${NAME}, ${LIFE}, button, ${DOCKED_BAR}`),
    ...handKeepBoxes(),
  ];
}

/** The table's occupied card boxes. Hand cards carry their extra clearance. */
export function momentTableKeepsOut(): DOMRect[] {
  return drawnBoxes(TABLE_OBSTACLES, (node) => {
    const box = node.getBoundingClientRect();
    return box.height > 0 && node.matches("[data-hand-card]") ? liftedHandBox(box) : box;
  });
}

/** The one plate that stands for a seat when it is drawn twice (a board header and a tab). */
export function seatPlate(seat: PlayerId): HTMLElement | null {
  return firstRenderedOf(playerAnchorSelectors(seat));
}

interface RestAnchor {
  element: HTMLElement;
  side: "bottom" | "opponent";
}

function innerPlate(seat: HTMLElement | null): HTMLElement | null {
  const plate = seat?.querySelector<HTMLElement>("[data-hud-plate]");
  return isShown(plate) ? plate : seat;
}

/** The rendered surface the large cue stands beside. The badge still owns the glide destination. */
export function momentRestAnchor(slot: PlayerId, phone: boolean): RestAnchor | null {
  const seat = phone
    ? firstRendered(`[data-opponent-strip] button[data-player-hud="${slot}"]`) ?? seatPlate(slot)
    : seatPlate(slot);
  const element = phone ? innerPlate(seat) : seat;
  return element && { element, side: seat?.hasAttribute("data-bottom-player-hud") ? "bottom" : "opponent" };
}

/** The home badge or the bar "+N" chip that contains it. Only non-flash cues can use a life-total proxy. */
export function momentSpot(slot: PlayerId, moment: Moment, badgeOnly = false): MomentSpot | null {
  const plate = seatPlate(slot);
  if (!plate) return null;
  const badge = plate.querySelector(`[data-designation="${MOMENTS[moment].home.designation}"]`);
  const drawn = isShown(badge) ? badge : badge ? shownIn(plate, "[data-testid='bar-more-badges']")[0] : null;
  if (drawn) {
    const box = drawn.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: Math.max(box.height, 20) };
  }
  if (badgeOnly) return null;
  const plateBox = plate.getBoundingClientRect();
  if (plateBox.width <= 0 || plateBox.height <= 0) return null;
  const scale = plateBox.width / (plate.offsetWidth || 1);
  const life = shownIn(plate, LIFE)[0]?.getBoundingClientRect();
  const box = life ?? plateBox;
  const size = 24 * scale;
  return { x: life ? box.right + 14 * scale : box.left + box.width / 2, y: box.top + box.height / 2, size };
}

const hitsKeep = (box: BigBox, keep: DOMRect) =>
  box.left < keep.right + BIG_KEEP_PX && box.right > keep.left - BIG_KEEP_PX
  && box.top < keep.bottom + BIG_KEEP_PX && box.bottom > keep.top - BIG_KEEP_PX;

/** Includes a hand slot that is about to be revealed by a draw. */
export function handEnteredMomentPocket({ left, top, width, height }: BigPlacement): boolean {
  const pocket = { left, top, right: left + width, bottom: top + height };
  return handKeepBoxes().some((box) => hitsKeep(pocket, box));
}

/** Controls and cards are clipped by their actual CSS scrollports. */
function clippedSurfaceRect(node: Element): DOMRect {
  const rect = node.getBoundingClientRect();
  let { left, right, top, bottom } = rect;
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { display, overflowX, overflowY } = getComputedStyle(parent);
    if (display === "contents" || (overflowX === "visible" && overflowY === "visible")) continue;
    const clip = scrollportRect(parent);
    if (overflowX && overflowX !== "visible") {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    if (overflowY && overflowY !== "visible") {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
  }
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

/** Painted stack bounds, including controls or content extending outside the panel. */
function stackKeepBoxes(): DOMRect[] {
  return drawnBoxes(STACK_KEEPS, clippedSurfaceRect);
}

function panelKeepBoxes(): DOMRect[] {
  return drawnBoxes(`${STACK_KEEPS}, ${CUE_OBSTACLES}`, clippedSurfaceRect);
}

export function panelEnteredMomentPocket(place: BigPlacement): boolean {
  return phoneBlockOverlaps(place, panelKeepBoxes());
}

/** Time at which a linearly moving edge enters the open half-plane beyond `edge`. */
function enters(start: number, end: number, edge: number): number {
  if (start > edge) return 0;
  return end > edge ? (edge - start) / (end - start) : Infinity;
}

/** A straight line with linear scale: all four moving edges must overlap a keep at the same time. */
function routeClears(from: MomentSpot, to: MomentSpot, keeps: readonly DOMRect[], gap = BIG_KEEP_PX): boolean {
  const a = from.size / 2;
  const b = to.size / 2;
  return !keeps.some(({ left, right, top, bottom }) => {
    const entry = Math.max(
      enters(from.x + a, to.x + b, left - gap),
      enters(a - from.x, b - to.x, -right - gap),
      enters(from.y + a, to.y + b, top - gap),
      enters(a - from.y, b - to.y, -bottom - gap),
    );
    if (entry >= 1) return false;
    const reverseEntry = Math.max(
      enters(to.x + b, from.x + a, left - gap),
      enters(b - to.x, a - from.x, -right - gap),
      enters(to.y + b, from.y + a, top - gap),
      enters(b - to.y, a - from.y, -bottom - gap),
    );
    return entry < 1 - reverseEntry;
  });
}

function badgeRouteKeeps(badge: MomentSpot, plate: DOMRect | undefined, keeps: readonly DOMRect[]): DOMRect[] {
  const half = badge.size / 2;
  const box = { left: badge.x - half, top: badge.y - half, right: badge.x + half, bottom: badge.y + half };
  // A badge lives on its own plate; that plate and the chrome behind the badge are intentional handoffs.
  return keeps.filter((keep) => !hitsKeep(box, keep) && (!plate
    || keep.left < plate.left - 1 || keep.right > plate.right + 1
    || keep.top < plate.top - 1 || keep.bottom > plate.bottom + 1));
}

/** Read the live keep-outs once before moving; a blocked straight line gets no replacement route. */
export function momentRouteClears(
  badge: MomentSpot, rest: MomentSpot, seat: PlayerId, phone: boolean, middle?: MomentSpot,
): boolean {
  const panels = panelKeepBoxes();
  const controls = badgeRouteKeeps(badge, seatPlate(seat)?.getBoundingClientRect(),
    phone ? drawnBoxes(PHONE_CONTROLS, clippedSurfaceRect) : momentKeepsOut());
  const gap = phone ? 0 : BIG_KEEP_PX;
  const clears = (from: MomentSpot, to: MomentSpot) =>
    routeClears(from, to, panels, gap) && routeClears(from, to, controls, gap);
  return middle ? clears(badge, middle) && clears(middle, rest) : clears(badge, rest);
}

/** The full-size rest spot on the table side of the phone plate. */
export function placePhoneSeatMoment(
  plate: DOMRect, name: BigSize, side: "bottom" | "opponent", seat?: PlayerId,
): BigPlacement | null {
  const size = PHONE_SEAT_SIZE_PX;
  const width = Math.max(size, name.width);
  const height = size + BIG_GAP_PX + name.height;
  const place: BigPlacement = {
    left: plate.left + (plate.width - width) / 2, top: plate.top - BIG_CLEAR_PX - height,
    size, width, height, originX: width / 2, originY: size / 2,
    nameOnLeft: false, stacked: true, showName: true,
  };
  if (side === "opponent") {
    place.top = plate.bottom + BIG_CLEAR_PX;
    // A tab can be narrower than the word. Shift only the overflow at the window edge.
    place.left = Math.max(0, Math.min(place.left, window.innerWidth - place.width));
    return placePhoneOpponentMoment(place, seat);
  }
  const { left, top } = place;
  if (top < 0 || top + height > window.innerHeight || left < 0 || left + width > window.innerWidth) return null;
  return phoneMomentOverlaps(place, name, drawnBoxes(PHONE_CONTROLS, clippedSurfaceRect))
    || panelEnteredMomentPocket(place) ? null : place;
}

/** Painted bounds for the fixed own-seat phone cue. */
function phoneMomentInk(place: BigPlacement, name: BigSize): BigBox[] {
  const { left, top, height, size, originX } = place;
  const center = left + originX;
  const emblem = { left: center - size / 2, right: center + size / 2, top, bottom: top + size };
  const word = { left: center - name.width / 2, right: center + name.width / 2,
    top: top + size + BIG_GAP_PX, bottom: top + height };
  return [emblem, word];
}

function phoneMomentOverlaps(place: BigPlacement, name: BigSize, keeps: readonly DOMRect[]): boolean {
  return phoneMomentInk(place, name).some((box) => keeps.some((control) =>
    box.left < control.right && box.right > control.left && box.top < control.bottom && box.bottom > control.top));
}

/** Each perpendicular bisector bounds the top-left positions whose block centre is nearer its own tab. */
function opponentPocketEdges(fixed: BigPlacement, seat: PlayerId | undefined): PocketEdge[] {
  if (seat === undefined) return [];
  const [owner] = drawnBoxes(`${OPPONENT_TABS}[data-player-hud="${seat}"]`);
  if (!owner) return [];
  return drawnBoxes(`${OPPONENT_TABS}:not([data-player-hud="${seat}"])`).flatMap((tab) => {
    const dx = tab.x + tab.width / 2 - (owner.x + owner.width / 2);
    const dy = tab.y + tab.height / 2 - (owner.y + owner.height / 2);
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return [];
    const x = dx / distance;
    const y = dy / distance;
    // Leave one layout unit inside the bisector so rounding the drawn box does not switch owners.
    const limit = x * (owner.x + (owner.width + dx - fixed.width) / 2)
      + y * (owner.y + (owner.height + dy - fixed.height) / 2) - 1 / 64;
    return [{ x, y, limit }];
  });
}

function pocketBelongsToOwner({ left, top }: PocketPoint, edges: readonly PocketEdge[]): boolean {
  return edges.every(({ x, y, limit }) => x * left + y * top <= limit + 1e-7);
}

function placePhoneOpponentMoment(fixed: BigPlacement, seat: PlayerId | undefined): BigPlacement | null {
  const stack = stackKeepBoxes();
  const stackBlocked = phoneBlockOverlaps(fixed, stack);
  const keeps = [...drawnBoxes(`${PHONE_CONTROLS}, ${CUE_OBSTACLES}`, clippedSurfaceRect), ...stack];
  const ownerEdges = opponentPocketEdges(fixed, seat);
  // The whole block translates without changing size, so its centre moves by the same amount as its top-left.
  const withinOwnerReach = (place: BigPlacement) => ownerEdges.length === 0
    || phoneShiftSquared(fixed, place) <= (2 * fixed.size) ** 2;
  const fits = ({ left, top, width, height }: BigPlacement) =>
    left >= 0 && top >= 0 && left + width <= window.innerWidth && top + height <= window.innerHeight;
  const clear = (place: BigPlacement) => fits(place) && pocketBelongsToOwner(place, ownerEdges)
    && withinOwnerReach(place) && !phoneBlockOverlaps(place, keeps);
  if (clear(fixed)) return fixed;

  const [panel] = stackBlocked ? drawnBoxes(STACK_PANEL, clippedSurfaceRect) : [];
  const inward = (panel ? (panel.left + panel.right) / 2 : fixed.left + fixed.originX) >= window.innerWidth / 2 ? -1 : 1;
  const below = panel ? Math.max(0, panel.bottom + BIG_KEEP_PX - fixed.top) : 0;
  const beside = panel
    ? Math.max(0, inward < 0 ? fixed.left + fixed.width - panel.left + BIG_KEEP_PX : panel.right + BIG_KEEP_PX - fixed.left)
    : 0;
  const down = [below];
  const across = [beside];
  // On either line, a blocked interval ends when the block passes an obstacle's far edge.
  for (const keep of keeps) {
    down.push(keep.bottom + BIG_KEEP_PX - fixed.top);
    across.push(inward < 0 ? fixed.left + fixed.width - keep.left + BIG_KEEP_PX : keep.right + BIG_KEEP_PX - fixed.left);
  }
  const candidates = [
    ...down.filter((shift) => shift >= below).map((shift) => ({ shift, place: { ...fixed, top: fixed.top + shift } })),
    ...across.filter((shift) => shift >= beside).map((shift) => ({ shift, place: { ...fixed, left: fixed.left + inward * shift } })),
  ];
  const onLine = candidates.sort((a, b) => a.shift - b.shift).find(({ place }) => clear(place));
  if (onLine) return onLine.place;

  const viewport = { left: 0, top: 0, right: window.innerWidth - fixed.width, bottom: window.innerHeight - fixed.height };
  if (panel) {
    // A control can close the straight line while leaving room further along the same side of the panel.
    const belowPanel = { ...viewport, top: Math.max(viewport.top, panel.bottom) };
    const besidePanel = inward < 0
      ? { ...viewport, right: Math.min(viewport.right, panel.left - fixed.width) }
      : { ...viewport, left: Math.max(0, panel.right) };
    const clearPockets = [belowPanel, besidePanel].flatMap((bounds) => {
      const place = nearestPhonePocket(fixed, bounds, keeps, ownerEdges);
      return place ? [place] : [];
    });
    clearPockets.sort((a, b) => phoneShiftSquared(fixed, a) - phoneShiftSquared(fixed, b));
    if (clearPockets[0] && withinOwnerReach(clearPockets[0])) return clearPockets[0];
  } else {
    const clearPocket = nearestPhonePocket(fixed, viewport, keeps, ownerEdges);
    if (clearPocket && withinOwnerReach(clearPocket)) return clearPocket;
  }

  return null;
}

const phoneShiftSquared = (from: BigPlacement, to: BigPlacement) =>
  (to.left - from.left) ** 2 + (to.top - from.top) ** 2;

function phoneBlockOverlaps(
  { left, top, width, height }: Pick<BigPlacement, "left" | "top" | "width" | "height">, keeps: readonly DOMRect[],
): boolean {
  return keeps.some((keep) => left < keep.right && left + width > keep.left && top < keep.bottom && top + height > keep.top);
}

/** Bounds are for the block's top-left. Free pockets are bounded by obstacle edges, the viewport and tab bisectors. */
function nearestPhonePocket(
  fixed: BigPlacement, bounds: BigBox, keeps: readonly DOMRect[], ownerEdges: readonly PocketEdge[] = [],
): BigPlacement | null {
  if (bounds.left > bounds.right || bounds.top > bounds.bottom) return null;
  const xs = new Set([Math.max(bounds.left, Math.min(fixed.left, bounds.right))]);
  const ys = new Set([Math.max(bounds.top, Math.min(fixed.top, bounds.bottom))]);
  for (const keep of keeps) {
    // Round outward to layout precision so a box that touches an edge stays clear when painted.
    xs.add(Math.floor((keep.left - fixed.width) * 64) / 64);
    xs.add(Math.ceil(keep.right * 64) / 64);
    ys.add(Math.floor((keep.top - fixed.height) * 64) / 64);
    ys.add(Math.ceil(keep.bottom * 64) / 64);
  }
  let best: BigPlacement | null = null;
  const consider = (left: number, top: number) => {
    if (left < bounds.left || left > bounds.right || top < bounds.top || top > bounds.bottom) return;
    const place = { ...fixed, left, top };
    if (best && phoneShiftSquared(fixed, place) >= phoneShiftSquared(fixed, best)) return;
    if (pocketBelongsToOwner(place, ownerEdges) && !phoneBlockOverlaps(place, keeps)) best = place;
  };
  for (const left of xs) for (const top of ys) consider(left, top);
  if (ownerEdges.length === 0) return best;

  // Clipping a free pocket to its owner's region can create new edges and vertices.
  xs.add(bounds.left).add(bounds.right);
  ys.add(bounds.top).add(bounds.bottom);
  ownerEdges.forEach(({ x, y, limit }, index) => {
    const shift = limit - x * fixed.left - y * fixed.top;
    consider(fixed.left + x * shift, fixed.top + y * shift);
    if (y !== 0) for (const left of xs) consider(left, (limit - x * left) / y);
    if (x !== 0) for (const top of ys) consider((limit - y * top) / x, top);
    for (const other of ownerEdges.slice(index + 1)) {
      const determinant = x * other.y - y * other.x;
      if (determinant !== 0) consider(
        (limit * other.y - y * other.limit) / determinant,
        (x * other.limit - limit * other.x) / determinant,
      );
    }
  });
  return best;
}

/** Search for a clear label and glide for a desktop seat cue. */
export function placeBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize, keeps: readonly DOMRect[], table: readonly DOMRect[],
  side: "bottom" | "opponent" = "opponent",
): BigPlacement | null {
  // If the raised hand extends above the bottom plate, prefer a full label above the hand fan.
  const handTop = side === "bottom" ? handKeepBoxes().reduce((top, keep) =>
    keep.right > plate.left && keep.left < plate.right && keep.top < plate.top ? Math.min(top, keep.top) : top,
  Infinity) : Infinity;
  const panels = panelKeepBoxes();
  const pathKeeps = badgeRouteKeeps(spot, plate, keeps);
  const obstacles = [...keeps, ...table, ...panels];
  return (handTop < Infinity ? findBigMoment(spot, plate, name, pathKeeps, obstacles, panels, "named", handTop) : null)
    ?? findBigMoment(spot, plate, name, pathKeeps, obstacles, panels, "named")
    ?? findBigMoment(spot, plate, name, pathKeeps, obstacles, panels, "clear-emblem");
}

function findBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize, pathKeeps: readonly DOMRect[], obstacles: readonly DOMRect[],
  panels: readonly DOMRect[], form: "named" | "clear-emblem", bottomLimit = Infinity,
): BigPlacement | null {
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const viewBottom = Math.min(viewH - BIG_EDGE_PX, bottomLimit);
  const size = spot.size * BIG_SCALE;
  const endHalf = spot.size / 2;
  const badgeInWindow = spot.x - endHalf >= 0 && spot.y - endHalf >= 0
    && spot.x + endHalf <= viewW && spot.y + endHalf <= viewH;
  const touched = (box: BigBox, list: readonly DOMRect[]) => list.some((keep) => hitsKeep(box, keep));
  const overPlate = (box: BigBox) => box.left < plate.right && box.right > plate.left && box.top < plate.bottom && box.bottom > plate.top;
  const centerX = plate.left + plate.width / 2;
  const centerY = plate.top + plate.height / 2;
  const fits = (layout: BigLayout) => layout.width <= viewW - 2 * BIG_EDGE_PX && layout.height <= viewH - 2 * BIG_EDGE_PX;

  const search = (layout: BigLayout, checkPath: boolean): { place: BigPlacement; cost: number } | null => {
    if (!fits(layout) || (checkPath && !badgeInWindow)) return null;
    const { width, height, originX, originY } = layout;
    const fit = (left: number, top: number): boolean => {
      const right = left + width;
      const bottom = top + height;
      if (left < BIG_EDGE_PX || top < BIG_EDGE_PX || right > viewW - BIG_EDGE_PX || bottom > viewBottom) return false;
      const box = { left, top, right, bottom };
      if (overPlate(box) || touched(box, obstacles)) return false;
      const rest = { x: left + originX, y: top + originY, size };
      return routeClears(rest, spot, panels) && (!checkPath || routeClears(rest, spot, pathKeeps));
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
    const obstacleGap = form === "clear-emblem" ? BIG_KEEP_PX + 1 : BIG_CLEAR_PX;
    for (const keep of obstacles) {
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
    for (const keep of obstacles) {
      addY(keep.top - obstacleGap - height);
      addY(keep.bottom + obstacleGap);
      addY((keep.top + keep.bottom) / 2 - height / 2);
    }
    addY(spot.y - height / 2);
    let best: { place: BigPlacement; cost: number } | null = null;
    for (const top of ys) {
      for (const left of xs) {
        if (!fit(left, top)) continue;
        // Sit as close to the plate's centre as the clear space allows.
        const cost = (left + originX - centerX) ** 2 + (top + originY - centerY) ** 2;
        if (!best || cost < best.cost - 0.5) {
          const { nameOnLeft, stacked, showName } = layout;
          best = { place: { left, top, size, width, height, originX, originY, nameOnLeft, stacked, showName }, cost };
        }
      }
    }
    return best;
  };
  const bestOf = (layouts: readonly BigLayout[], checkPath: boolean): BigPlacement | null => {
    let best: ReturnType<typeof search> = null;
    for (const layout of layouts) {
      const candidate = search(layout, checkPath);
      if (candidate && (!best || candidate.cost < best.cost - 0.5)) best = candidate;
    }
    return best?.place ?? null;
  };

  const emblem: BigLayout = {
    width: size, height: size, originX: size / 2, originY: size / 2,
    nameOnLeft: false, stacked: false, showName: false,
  };
  if (form === "clear-emblem") return bestOf([emblem], true) ?? bestOf([emblem], false);

  const besideW = size + BIG_GAP_PX + name.width;
  const besideH = Math.max(size, name.height);
  const beside: BigLayout[] = besideW <= viewW - 2 * BIG_EDGE_PX && besideH <= viewH - 2 * BIG_EDGE_PX
    ? [false, true].map((nameOnLeft) => ({
      width: besideW, height: besideH,
      originX: nameOnLeft ? besideW - size / 2 : size / 2, originY: besideH / 2,
      nameOnLeft, stacked: false, showName: true,
    }))
    : [];
  const stackedW = Math.max(size, name.width);
  const stackedH = size + BIG_GAP_PX + name.height;
  const stacked: BigLayout[] = stackedW <= viewW - 2 * BIG_EDGE_PX && stackedH <= viewH - 2 * BIG_EDGE_PX
    ? [{ width: stackedW, height: stackedH, originX: stackedW / 2, originY: size / 2, nameOnLeft: false, stacked: true, showName: true }]
    : [];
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
