import type { PlayerId } from "../../adapter/types.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { playerAnchorSelectors } from "../../utils/objectAnchorSelector.ts";
import { scrollportRect } from "../../utils/visibleRect.ts";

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
const DESKTOP_CONTROLS = `${NAME}, ${LIFE}, button, ${DOCKED_BAR}`;
/** Cards: table space the big emblem must not rest over. */
const TABLE_OBSTACLES = "[data-permanent-card], [data-hand-card], [data-drawer-card], [data-opponent-hand-card]";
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

function firstVisible(root: ParentNode, selector: string, mode: "surface" | "anchor" = "surface") {
  for (const element of root.querySelectorAll<HTMLElement>(selector)) {
    const box = clippedSurfaceRect(element, mode);
    if (box) return { element, box };
  }
  return null;
}

function drawnBoxes(selector: string, exclude?: (node: Element, box: DOMRect) => boolean, pocket?: BigPlacement): DOMRect[] {
  const boxes: DOMRect[] = [];
  for (const node of document.querySelectorAll(selector)) {
    const rect = node.getBoundingClientRect();
    // During a hold, skip style and ancestor reads for controls outside the fixed box.
    if (pocket && (rect.right <= pocket.left || rect.left >= pocket.left + pocket.width
      || rect.bottom <= pocket.top || rect.top >= pocket.top + pocket.height)) continue;
    const box = clippedSurfaceRect(node, "surface", rect);
    if (box && !exclude?.(node, box)) boxes.push(node.matches("[data-hand-card]") ? liftedHandBox(box) : box);
  }
  return boxes;
}

/** A hand card's keep box, lifted by the visible gap and the raise/hover height it can reach. */
function liftedHandBox(box: DOMRect): DOMRect {
  return new DOMRect(box.x, box.y - HAND_LIFT_PX, box.width, box.height + HAND_LIFT_PX);
}

/** Draw flights can veil an already laid-out hand slot. Reserve where the card will appear. */
function handKeepBoxes(): DOMRect[] {
  return Array.from(document.querySelectorAll("[data-hand-card]")).flatMap((card) => {
    const box = clippedSurfaceRect(card, "veiled");
    return box ? [liftedHandBox(box)] : [];
  });
}

/**
 * The visible names, life totals, Horde clocks, buttons, docked bar and own
 * hand cards, in viewport px. The desktop hand also includes its hover allowance.
 */
export function momentKeepsOut(): DOMRect[] {
  return [...drawnBoxes(DESKTOP_CONTROLS), ...handKeepBoxes()];
}

/** The table's occupied card boxes. Hand cards carry their extra clearance. */
export function momentTableKeepsOut(): DOMRect[] {
  return drawnBoxes(TABLE_OBSTACLES);
}

/** Prefer the board header to the tab when both are visible. */
function visibleSeat(seat: PlayerId) {
  for (const selector of playerAnchorSelectors(seat)) {
    const plate = firstVisible(document, selector);
    if (plate) return plate;
  }
  return null;
}

export function seatPlate(seat: PlayerId): HTMLElement | null {
  return visibleSeat(seat)?.element ?? null;
}

interface RestAnchor {
  element: HTMLElement;
  box: DOMRect;
  side: "bottom" | "opponent";
}

/** The rendered surface the large cue stands beside. The badge still owns the glide destination. */
export function momentRestAnchor(slot: PlayerId, phone: boolean): RestAnchor | null {
  const seat = phone
    ? firstVisible(document, `[data-opponent-strip] button[data-player-hud="${slot}"]`) ?? visibleSeat(slot)
    : visibleSeat(slot);
  if (!seat) return null;
  const anchor = phone ? firstVisible(seat.element, "[data-hud-plate]") ?? seat : seat;
  return {
    ...anchor,
    side: seat.element.hasAttribute("data-bottom-player-hud") ? "bottom" : "opponent",
  };
}

/** PlayerBar folds direct children after the cap, including any tooltip wrapper. */
function foldedBadgeChip(slot: PlayerId, selector: string) {
  const rows = document.querySelectorAll<HTMLElement>(`[data-player-hud="${slot}"] [data-plate-badges][data-badge-cap]`);
  for (const row of rows) {
    const parent = row.parentElement;
    if (!parent) continue;
    for (let i = Number(row.dataset.badgeCap); i < row.children.length; i++) {
      const child = row.children[i];
      if (!child.matches(selector) && !child.querySelector(selector)) continue;
      const chip = firstVisible(parent, '[data-testid="bar-more-badges"]', "anchor");
      if (chip) return chip;
      break;
    }
  }
  return null;
}

/** The home badge or the bar "+N" chip that contains it. Only non-flash cues can use a life-total proxy. */
export function momentSpot(slot: PlayerId, moment: Moment, badgeOnly = false): MomentSpot | null {
  const seat = visibleSeat(slot);
  if (!seat) return null;
  const { element: plate, box: plateBox } = seat;
  const selector = `[data-designation="${MOMENTS[moment].home.designation}"]`;
  const drawn = firstVisible(plate, selector, "anchor")
    ?? firstVisible(document, `[data-player-hud="${slot}"] ${selector}`, "anchor")
    ?? foldedBadgeChip(slot, selector);
  if (drawn) {
    const { box } = drawn;
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: Math.max(box.height, 20) };
  }
  if (badgeOnly) return null;
  // Clipping changes the visible area, not the HUD's scale.
  const scale = plate.getBoundingClientRect().width / (plate.offsetWidth || 1);
  const life = firstVisible(plate, LIFE, "anchor")?.box;
  const box = life ?? plateBox;
  const size = 24 * scale;
  return { x: life ? box.right + 14 * scale : box.left + box.width / 2, y: box.top + box.height / 2, size };
}

const hitsKeep = (box: BigBox, keep: DOMRect) =>
  box.left < keep.right + BIG_KEEP_PX && box.right > keep.left - BIG_KEEP_PX
  && box.top < keep.bottom + BIG_KEEP_PX && box.bottom > keep.top - BIG_KEEP_PX;

/** Intersect with the viewport and each clipping ancestor before using a box as an anchor or obstacle. */
function clippedSurfaceRect(
  node: Element, mode: "surface" | "anchor" | "veiled" = "surface", rect = node.getBoundingClientRect(),
): DOMRect | null {
  const includeVeiled = mode === "veiled";
  let left = Math.max(0, rect.left);
  let right = Math.min(window.innerWidth, rect.right);
  let top = Math.max(0, rect.top);
  let bottom = Math.min(window.innerHeight, rect.bottom);
  if (right <= left || bottom <= top) return null;
  if (!includeVeiled) {
    const { visibility, opacity } = getComputedStyle(node);
    if (visibility === "hidden" || visibility === "collapse" || opacity === "0") return null;
  }
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { display, overflowX, overflowY, opacity } = getComputedStyle(parent);
    if (!includeVeiled && opacity === "0") return null;
    const clipX = overflowX && overflowX !== "visible";
    const clipY = overflowY && overflowY !== "visible";
    if (display === "contents" || (!clipX && !clipY)) continue;
    const clip = scrollportRect(parent);
    if (clipX) {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
    if (clipY) {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    if (right <= left || bottom <= top) return null;
  }
  // A plate or obstacle contributes its visible area. A badge must be whole to within layout rounding.
  if (mode === "anchor") return rect.width - (right - left) <= 0.5 && rect.height - (bottom - top) <= 0.5 ? rect : null;
  if (left === rect.left && top === rect.top && right === rect.right && bottom === rect.bottom) return rect;
  return new DOMRect(left, top, right - left, bottom - top);
}

/** Painted stack bounds, including controls or content extending outside the panel. */
function stackKeepBoxes(): DOMRect[] {
  return drawnBoxes(STACK_KEEPS);
}

function panelKeepBoxes(): DOMRect[] {
  return drawnBoxes(`${STACK_KEEPS}, ${CUE_OBSTACLES}`);
}

function panelEnteredMomentPocket(place: BigPlacement): boolean {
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

const CONTROL = "button, a[href], [role='button'], input";

/** Sample inside both edges and at most 16px apart. */
function boxClears(left: number, top: number, width: number, height: number, clear: (x: number, y: number) => boolean): boolean {
  const columns = Math.ceil(width / 16);
  const rows = Math.ceil(height / 16);
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      if (!clear(left + 1 + column * (width - 2) / columns, top + 1 + row * (height - 2) / rows)) return false;
    }
  }
  return true;
}

function sampleRoute(from: MomentSpot, to: MomentSpot, clear: (x: number, y: number) => boolean): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 16));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const size = from.size + t * (to.size - from.size);
    const x = from.x + t * dx;
    const y = from.y + t * dy;
    if (!clear(x, y) || !boxClears(x - size / 2, y - size / 2, size, size, clear)) return false;
  }
  return true;
}

/** Read the live keep-outs once before moving; a blocked straight line gets no replacement route. */
export function momentRouteClears(
  badge: MomentSpot, rest: MomentSpot, seat: PlayerId, phone: boolean, middle?: MomentSpot,
): boolean {
  const panels = panelKeepBoxes();
  const hud = `[data-player-hud="${seat}"]`;
  // Travel starts at the pre-commit badge. Removing it can centre the old
  // holder's name or life total in that very space before the first frame.
  const departure = middle && {
    left: badge.x - badge.size / 2, right: badge.x + badge.size / 2,
    top: badge.y - badge.size / 2, bottom: badge.y + badge.size / 2,
  };
  const backing = (node: Element, box: DOMRect) => {
    if (departure && node.matches(`${NAME}, ${LIFE}`) && node.closest(hud) && !node.matches(CONTROL)
      && hitsKeep(departure, box)) return true;
    if (badge.x < box.left || badge.x > box.right || badge.y < box.top || badge.y > box.bottom) return false;
    if (node.matches(DOCKED_BAR)) return !!node.closest(hud) || !!node.querySelector(hud);
    return !!node.closest(hud) && (node.matches(`${hud}, ${hud} > [data-hud-target], [data-hud-plate], [data-testid="bar-more-badges"]`)
      || !!node.querySelector("[data-designation]"));
  };
  const controls = drawnBoxes(phone ? `${PHONE_CONTROLS}, ${hud} button` : DESKTOP_CONTROLS, backing);
  if (!phone) controls.push(...handKeepBoxes());
  const clear = (x: number, y: number) => {
    const control = document.elementFromPoint(x, y)?.closest(CONTROL);
    return !control || backing(control, control.getBoundingClientRect());
  };
  const gap = phone ? 0 : BIG_KEEP_PX;
  const clears = (from: MomentSpot, to: MomentSpot) =>
    routeClears(from, to, panels, gap) && routeClears(from, to, controls, gap) && sampleRoute(from, to, clear);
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
    ...(side === "opponent" ? opponentOrigin(plate, width)
      : { left: plate.left + (plate.width - width) / 2, top: plate.top - BIG_CLEAR_PX - height }),
    size, width, height, originX: width / 2, originY: size / 2,
    nameOnLeft: false, stacked: true, showName: true,
  };
  if (side === "opponent") return placePhoneOpponentMoment(place, seat);
  if (!pocketFits(place)) return null;
  return phoneMomentOverlaps(place, name, drawnBoxes(PHONE_CONTROLS))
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

function opponentOrigin(plate: DOMRect, width: number): PocketPoint {
  const left = plate.left + (plate.width - width) / 2;
  return { left: Math.max(0, Math.min(left, window.innerWidth - width)), top: plate.bottom + BIG_CLEAR_PX };
}

function pocketFits({ left, top, width, height }: BigPlacement): boolean {
  return left >= 0 && top >= 0 && left + width <= window.innerWidth && top + height <= window.innerHeight;
}

function withinOwnerReach(origin: PocketPoint, place: BigPlacement, edges: readonly PocketEdge[]): boolean {
  return edges.length === 0 || phoneShiftSquared(origin, place) <= (2 * place.size) ** 2;
}

function placePhoneOpponentMoment(fixed: BigPlacement, seat: PlayerId | undefined): BigPlacement | null {
  const stack = stackKeepBoxes();
  const stackBlocked = phoneBlockOverlaps(fixed, stack);
  const keeps = [...drawnBoxes(`${PHONE_CONTROLS}, ${CUE_OBSTACLES}`), ...stack];
  const ownerEdges = opponentPocketEdges(fixed, seat);
  // The whole block translates without changing size, so its centre moves by the same amount as its top-left.
  const clear = (place: BigPlacement) => pocketFits(place) && pocketBelongsToOwner(place, ownerEdges)
    && withinOwnerReach(fixed, place, ownerEdges) && !phoneBlockOverlaps(place, keeps);
  if (clear(fixed)) return fixed;

  const [panel] = stackBlocked ? drawnBoxes(STACK_PANEL) : [];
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
    if (clearPockets[0] && withinOwnerReach(fixed, clearPockets[0], ownerEdges)) return clearPockets[0];
  } else {
    const clearPocket = nearestPhonePocket(fixed, viewport, keeps, ownerEdges);
    if (clearPocket && withinOwnerReach(fixed, clearPocket, ownerEdges)) return clearPocket;
  }

  return null;
}

const phoneShiftSquared = (from: PocketPoint, to: PocketPoint) =>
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

/** Search for a clear desktop label. Only the fold needs a route to the badge. */
export function placeBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize, keeps: readonly DOMRect[], table: readonly DOMRect[],
  side: "bottom" | "opponent" = "opponent",
): BigPlacement | null {
  // If the raised hand extends above the bottom plate, prefer a full label above the hand fan.
  const handTop = side === "bottom" ? handKeepBoxes().reduce((top, keep) =>
    keep.right > plate.left && keep.left < plate.right && keep.top < plate.top ? Math.min(top, keep.top) : top,
  Infinity) : Infinity;
  const obstacles = [...keeps, ...table, ...panelKeepBoxes()];
  return (handTop < Infinity ? findBigMoment(spot, plate, name, obstacles, "named", handTop) : null)
    ?? findBigMoment(spot, plate, name, obstacles, "named")
    ?? findBigMoment(spot, plate, name, obstacles, "clear-emblem");
}

function findBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize, obstacles: readonly DOMRect[],
  form: "named" | "clear-emblem", bottomLimit = Infinity,
): BigPlacement | null {
  const viewW = window.innerWidth;
  const viewH = window.innerHeight;
  const viewBottom = Math.min(viewH - BIG_EDGE_PX, bottomLimit);
  const size = spot.size * BIG_SCALE;
  const touched = (box: BigBox, list: readonly DOMRect[]) => list.some((keep) => hitsKeep(box, keep));
  const overPlate = (box: BigBox) => box.left < plate.right && box.right > plate.left && box.top < plate.bottom && box.bottom > plate.top;
  const centerX = plate.left + plate.width / 2;
  const centerY = plate.top + plate.height / 2;
  const fits = (layout: BigLayout) => layout.width <= viewW - 2 * BIG_EDGE_PX && layout.height <= viewH - 2 * BIG_EDGE_PX;

  const search = (layout: BigLayout): { place: BigPlacement; cost: number } | null => {
    if (!fits(layout)) return null;
    const { width, height, originX, originY } = layout;
    const fit = (left: number, top: number): boolean => {
      const right = left + width;
      const bottom = top + height;
      if (left < BIG_EDGE_PX || top < BIG_EDGE_PX || right > viewW - BIG_EDGE_PX || bottom > viewBottom) return false;
      const box = { left, top, right, bottom };
      return !overPlate(box) && !touched(box, obstacles);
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
  const bestOf = (layouts: readonly BigLayout[]): BigPlacement | null => {
    let best: ReturnType<typeof search> = null;
    for (const layout of layouts) {
      const candidate = search(layout);
      if (candidate && (!best || candidate.cost < best.cost - 0.5)) best = candidate;
    }
    return best?.place ?? null;
  };

  const emblem: BigLayout = {
    width: size, height: size, originX: size / 2, originY: size / 2,
    nameOnLeft: false, stacked: false, showName: false,
  };
  if (form === "clear-emblem") return bestOf([emblem]);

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
  return bestOf(first) ?? bestOf(second);
}

/** Probe the resting box at placement and landing, never on every frame of the hold. */
export function onBoard({ left, top, width, height, originX, originY }: BigPlacement): boolean {
  const clear = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    return !!hit?.closest("[data-board-grid]") && !hit.closest(CONTROL);
  };
  return clear(left + originX, top + originY) && boxClears(left, top, width, height, clear);
}

/** Compare with the original centre, not the last frame: small HUD reflows are harmless. */
export function pocketStillClear(
  place: BigPlacement, name: BigSize, slot: PlayerId, phone: boolean, original: RestAnchor,
): boolean {
  const host = momentRestAnchor(slot, phone);
  if (!host || host.element !== original.element || !pocketFits(place)) return false;
  const { box } = host;
  const dx = box.left - original.box.left + (box.width - original.box.width) / 2;
  const dy = box.top - original.box.top + (box.height - original.box.height) / 2;
  if (Math.hypot(dx, dy) > place.size / 2 || panelEnteredMomentPocket(place)) return false;
  if (phone && host.side === "opponent" && !pocketBelongsToOwner(place, opponentPocketEdges(place, slot))) return false;
  // Ordinary cards can enter beneath a cue. Local board choices interrupt it separately.
  const controls = drawnBoxes(phone ? `${CONTROL}, ${PHONE_CONTROLS}` : `${CONTROL}, ${DOCKED_BAR}`, undefined, place);
  return phone ? !phoneMomentOverlaps(place, name, controls) : !phoneBlockOverlaps(place, controls);
}

/** A flight takes its target and arrival check together at launch. */
export const restTargets = new Map<number, { spot: MomentSpot; canLand: () => boolean }>();
