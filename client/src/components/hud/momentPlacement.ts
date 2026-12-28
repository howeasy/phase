import type { PlayerId } from "../../adapter/types.ts";
import { MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { getCanActForWaitingState } from "../../hooks/usePlayerId.ts";
import { closestPictured, coveredSeats, findPictured, picturedData } from "../board/seatActivation.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { playerAnchorSelectors } from "../../utils/objectAnchorSelector.ts";
import { scrollportRect } from "../../utils/visibleRect.ts";
import { getWaitingForObjectChoiceIds } from "../../viewmodel/gameStateView.ts";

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
const NAME_ROW = "[data-hud-name-row]";
const NAME_TEXT = "span[title]";
const HEADER_NAMES = "[data-opponent-tab-name], [data-hud-name]";
/** A seat's name in the HUD plate, split header or opponent tab, or the bar's turn owner. */
const NAME = `${NAME_ROW} > ${NAME_TEXT}, ${HEADER_NAMES}, .two-mains-who`;
/** The docked bar: its own box, so the big emblem rests beside or above it, never on it. */
const DOCKED_BAR = "[data-two-mains], [data-player-bar-slot]";
// The rail, stack, drawers and dialogs already paint above the cue. Only the grid is below it.
const CONTROL = "button, a[href], [role='button'], [role='slider'], input, select";
const BOARD_CONTROLS = `${CONTROL}, [data-flex-splitter], [data-hand-raise-target], [data-moment-obstacle], ${LIFE}`;
const DESKTOP_CONTROLS = `${BOARD_CONTROLS}, ${NAME}, ${DOCKED_BAR}`;
const TABLE_OBSTACLES = "[data-permanent-card], [data-hand-card], [data-opponent-hand-card]";
const OPPONENT_TABS = "[data-opponent-strip] button[data-player-hud]";

/** The box the cue actually paints inside: its clipped board column, intersected with the viewport. */
function paintBounds(): DOMRect {
  const board = document.querySelector<HTMLElement>("[data-game-board-column]");
  const clip = board ? scrollportRect(board) : null;
  const left = Math.max(0, clip?.left ?? 0);
  const top = Math.max(0, clip?.top ?? 0);
  const right = Math.min(window.innerWidth, clip?.right ?? window.innerWidth);
  const bottom = Math.min(window.innerHeight, clip?.bottom ?? window.innerHeight);
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
}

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

type PocketBox = Pick<BigPlacement, "left" | "top" | "width" | "height">;

type ExcludeBox = (node: Element, box: DOMRect, picturedHud?: "life-or-name") => boolean;

function drawnBoxes(
  selector: string, exclude?: ExcludeBox, pocket?: PocketBox, recoverHud?: "life" | "life-and-name",
): DOMRect[] {
  const boxes: DOMRect[] = [];
  const grid = document.querySelector("[data-board-grid]");
  if (!grid) return boxes;
  const collect = (node: Element, picturedHud?: "life-or-name") => {
    const rect = node.getBoundingClientRect();
    // During a hold, skip style and ancestor reads for controls outside the fixed box.
    if (pocket && (rect.right <= pocket.left || rect.left >= pocket.left + pocket.width
      || rect.bottom <= pocket.top || rect.top >= pocket.top + pocket.height)) return;
    const box = clippedSurfaceRect(node, "surface", rect);
    if (box && !exclude?.(node, box, picturedHud)) boxes.push(node.matches("[data-hand-card]") ? liftedHandBox(box) : box);
  };
  for (const node of grid.querySelectorAll(selector)) collect(node);
  if (!recoverHud) return boxes;
  // Native controls and class selectors can still match the painted DOM. Recover only
  // passive HUD text whose data identity disappeared; never resurrect a live control.
  for (const seat of coveredSeats()) {
    if (!grid.contains(seat.picture)) continue;
    for (const { copy } of findPictured(seat, recoverHud === "life" ? LIFE : `${LIFE}, ${HEADER_NAMES}`)) {
      collect(copy, "life-or-name");
    }
    if (recoverHud === "life-and-name") {
      for (const { copy } of findPictured(seat, NAME_ROW)) {
        for (const name of copy.querySelectorAll(`:scope > ${NAME_TEXT}`)) collect(name, "life-or-name");
      }
    }
  }
  return boxes;
}

function controlBoxes(phone: boolean, exclude?: ExcludeBox, pocket?: PocketBox): DOMRect[] {
  return phone
    ? drawnBoxes(BOARD_CONTROLS, exclude, pocket, "life")
    : drawnBoxes(DESKTOP_CONTROLS, exclude, pocket, "life-and-name");
}

/** A hand card's keep box, lifted by the visible gap and the raise/hover height it can reach. */
function liftedHandBox(box: DOMRect): DOMRect {
  return new DOMRect(box.x, box.y - HAND_LIFT_PX, box.width, box.height + HAND_LIFT_PX);
}

/** Draw flights can veil an already laid-out hand slot. Reserve where the card will appear. */
function handKeepBoxes(): DOMRect[] {
  return Array.from(document.querySelectorAll("[data-board-grid] [data-hand-card]")).flatMap((card) => {
    const box = clippedSurfaceRect(card, "veiled");
    return box ? [liftedHandBox(box)] : [];
  });
}

/**
 * The visible names, life totals, Horde clocks, buttons, docked bar and own
 * hand cards, in viewport px. The desktop hand also includes its hover allowance.
 */
export function momentKeepsOut(): DOMRect[] {
  return [...controlBoxes(false), ...handKeepBoxes()];
}

/** Painted cards in a seat's fit-hold picture. The copy's live identity was stripped
 *  at freeze time; `markPictured`/`picturedData` keep the captured data attributes,
 *  so a card whose live source has since been removed is still recognized here. */
function picturedTableBoxes(): DOMRect[] {
  const boxes: DOMRect[] = [];
  const grid = document.querySelector("[data-board-grid]");
  if (!grid) return boxes;
  for (const seat of coveredSeats()) {
    for (const { copy } of findPictured(seat, TABLE_OBSTACLES)) {
      if (!copy.isConnected || !grid.contains(copy)) continue;
      const box = clippedSurfaceRect(copy);
      if (!box) continue;
      boxes.push(picturedData(copy)?.has("data-hand-card") ? liftedHandBox(box) : box);
    }
  }
  return boxes;
}

/** The table's occupied card boxes. Hand cards carry their extra clearance. */
export function momentTableKeepsOut(): DOMRect[] {
  return [...drawnBoxes(TABLE_OBSTACLES), ...picturedTableBoxes()];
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

/** PlayerBar folds direct children after the cap, including any tooltip wrapper. A
 *  deferred badge is not in bar layout or cap order until the first fold. */
function foldedBadgeChip(slot: PlayerId, selector: string) {
  const rows = document.querySelectorAll<HTMLElement>(`[data-player-hud="${slot}"] [data-plate-badges][data-badge-cap]`);
  for (const row of rows) {
    const parent = row.parentElement;
    if (!parent) continue;
    const children = Array.from(row.children).filter((child) => !child.hasAttribute("data-moment-bar-deferred"));
    for (let i = Number(row.dataset.badgeCap); i < children.length; i++) {
      const child = children[i]!;
      if (!child.matches(selector) && !child.querySelector(selector)) continue;
      const chip = firstVisible(parent, '[data-testid="bar-more-badges"]', "anchor");
      if (chip) return chip;
      break;
    }
  }
  return null;
}

/** The painted badge in a seat's still picture while a fit hold covers the live seat. */
function picturedBadge(slot: PlayerId, selector: string): { element: HTMLElement; box: DOMRect } | null {
  for (const covered of coveredSeats()) {
    const hud = `[data-player-hud="${slot}"]`;
    if (!covered.content.matches(hud) && !covered.content.querySelector(hud)
      && !covered.content.closest(`[data-play-surface="${slot}"]`)) continue;
    for (const { copy } of findPictured(covered, selector)) {
      if (!(copy instanceof HTMLElement)) continue;
      const box = clippedSurfaceRect(copy, "anchor");
      if (box) return { element: copy, box };
    }
  }
  return null;
}

/** The flash belongs to the actual badge or its folded +N chip, never a life-total proxy. */
export function momentBadge(slot: PlayerId, moment: Moment, seat = visibleSeat(slot)) {
  const selector = `[data-designation="${MOMENTS[moment].home.designation}"]`;
  const shown = seat
    ? firstVisible(seat.element, selector, "anchor")
      ?? firstVisible(document, `[data-player-hud="${slot}"] ${selector}`, "anchor")
      ?? foldedBadgeChip(slot, selector)
    : null;
  return shown ?? picturedBadge(slot, selector);
}

export function momentSpot(slot: PlayerId, moment: Moment): MomentSpot | null {
  const seat = visibleSeat(slot);
  const drawn = momentBadge(slot, moment, seat);
  if (drawn) return badgeSpot(drawn.box);
  if (!seat) return null;
  const { element: plate, box: plateBox } = seat;
  // Clipping changes the visible area, not the HUD's scale.
  const scale = plate.getBoundingClientRect().width / (plate.offsetWidth || 1);
  const bar = plate.matches("[data-two-mains]") ? plate : plate.querySelector<HTMLElement>("[data-two-mains]");
  if (bar?.querySelector(`[data-moment-bar-deferred] [data-designation="${MOMENTS[moment].home.designation}"]`)) {
    // A deferred local slim-bar badge is display:none until its first fold. Use
    // the current bar frame and badge-row zoom as its rest proxy (never the
    // future landing geometry), matching the size a laid-out badge draws at.
    const barBox = clippedSurfaceRect(bar, "surface") ?? plateBox;
    const badges = bar.querySelector<HTMLElement>("[data-plate-badges]");
    const badgeZoom = badges ? Number.parseFloat(getComputedStyle(badges).zoom) : Number.NaN;
    const size = Math.max(24 * (Number.isFinite(badgeZoom) ? badgeZoom : 1) * scale, 20);
    const trailing = bar.querySelector<HTMLElement>("[data-hud-bar-trailing]");
    const trailingBox = trailing?.getBoundingClientRect() ?? null;
    const badgesBox = badges?.getBoundingClientRect() ?? null;
    const anchorX = badgesBox && badgesBox.width > 0
      ? badgesBox.right + size / 2
      : trailingBox && (trailingBox.width > 0 || trailingBox.height > 0)
        ? trailingBox.left + size / 2
        : barBox.left + barBox.width / 2;
    return { x: anchorX, y: barBox.top + barBox.height / 2, size };
  }
  const life = firstVisible(plate, LIFE, "anchor")?.box;
  const box = life ?? plateBox;
  const size = 24 * scale;
  return { x: life ? box.right + 14 * scale : box.left + box.width / 2, y: box.top + box.height / 2, size };
}

function badgeSpot(box: DOMRect): MomentSpot {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: Math.max(box.height, 20) };
}

export interface MomentFoldTarget {
  element: HTMLElement;
  spot: MomentSpot;
}

/** A fold must end on a real badge, never on the fallback seat/life anchor. */
export function momentFoldTarget(slot: PlayerId, moment: Moment, rest: MomentSpot, phone: boolean): MomentFoldTarget | null {
  const badge = momentBadge(slot, moment);
  if (!badge) return null;
  const chip = badge.element.matches('[data-testid="bar-more-badges"]') ? badge.element : undefined;
  // A +N chip is a landing only while it is reserving this moment's count. Otherwise it can only flash.
  if (chip && chip.dataset.momentLanding !== moment) return null;
  const spot = badgeSpot(badge.box);
  return momentRouteClears(spot, rest, slot, phone, undefined, chip) ? { element: badge.element, spot } : null;
}

/** Read only the fixed destination and its clip, not all HUDs and route obstacles. */
export function momentFoldTargetStillAt({ element, spot }: MomentFoldTarget): boolean {
  const box = element.isConnected ? clippedSurfaceRect(element, "anchor") : null;
  if (!box) return false;
  const current = badgeSpot(box);
  return Math.abs(spot.x - current.x) <= 0.5 && Math.abs(spot.y - current.y) <= 0.5
    && Math.abs(spot.size - current.size) <= 0.5;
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
    const pendingBadge = mode === "anchor" && node.hasAttribute("data-moment-pending");
    if (visibility === "hidden" || visibility === "collapse" || (opacity === "0" && !pendingBadge)) return null;
  }
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const { display, overflowX, overflowY, opacity } = getComputedStyle(parent);
    if (display === "none" || (!includeVeiled && opacity === "0")) return null;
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

/** Ordinary hand cards allow overflight; protect only the cards offered by a live choice. */
function addHandChoiceBoxes(controls: DOMRect[]): void {
  const { waitingFor } = useGameStore.getState();
  if (!waitingFor || waitingFor.type === "Priority" || !getCanActForWaitingState()) return;
  const ids = (() => {
    switch (waitingFor.type) {
      case "ConniveDiscard":
      case "DiscardChoice":
      case "DiscardToHandSize":
      case "WardDiscardChoice":
      case "ChooseFromZoneChoice":
      case "EffectZoneChoice":
        return waitingFor.data.cards;
      case "PayCost":
        return waitingFor.data.choices;
      default:
        return getWaitingForObjectChoiceIds(waitingFor);
    }
  })();
  if (ids.length === 0) return;
  for (const card of document.querySelectorAll(
    "[data-board-grid] :is([data-hand-card][data-object-id], [data-opponent-hand-card])",
  )) {
    const id = Number(card.getAttribute("data-object-id") ?? card.getAttribute("data-opponent-hand-card"));
    if (!ids.includes(id)) continue;
    const box = clippedSurfaceRect(card);
    if (box) controls.push(box);
  }
}

/** A pile count, or a button on a battlefield permanent, in a real battlefield row. The
 *  seat's still picture strips those markers, so read the originals it captured. */
function rowControlPassesRoute(node: Element): boolean {
  if (node.matches("[data-battlefield-row] button[data-permanent-count], [data-battlefield-row] [data-permanent-card] button")) return true;
  const pictured = picturedData(node);
  if (!pictured || !node.matches("button")) return false;
  const row = node.closest("[data-battlefield-row]");
  if (!row) return false;
  if (pictured.has("data-permanent-count")) return true;
  const permanent = closestPictured(node, "[data-permanent-card]");
  return permanent !== null && permanent !== node && row.contains(permanent);
}

/** Read the live keep-outs once before moving; a blocked straight line gets no replacement route. */
export function momentRouteClears(
  badge: MomentSpot, rest: MomentSpot, seat: PlayerId, phone: boolean, middle?: MomentSpot, landingChip?: HTMLElement,
): boolean {
  const departureOnly: DOMRect[] = [];
  const hud = `[data-player-hud="${seat}"]`;
  // Travel starts at the pre-commit badge. Removing it can centre the old
  // holder's name or life total in that very space before the first frame.
  const departure = middle && {
    left: badge.x - badge.size / 2, right: badge.x + badge.size / 2,
    top: badge.y - badge.size / 2, bottom: badge.y + badge.size / 2,
  };
  const passThrough: ExcludeBox = (node, box, picturedHud) => {
    if (node === landingChip) return true;
    // Only in transit. Pile counts can be siblings of the permanent rather than children.
    if (rowControlPassesRoute(node)) return true;
    if (!node.matches(`${CONTROL}, [data-moment-obstacle]`)) {
      // The hand's tap-through strip and the bar's full-width alignment box
      // are not painted surfaces. The badge's own passive plate chrome is safe.
      if (node.matches('[data-hand-raise-target][aria-hidden="true"], [data-player-bar-slot]')) return true;
      if (picturedHud ? closestPictured(node, hud) : node.matches(`${NAME}, ${LIFE}`) && node.closest(hud)) return true;
      if (node.matches(DOCKED_BAR) && (node.closest(hud) || node.querySelector(hud))) return true;
    }
    if (badge.x < box.left || badge.x > box.right || badge.y < box.top || badge.y > box.bottom) return false;
    // Only the outgoing leg may leave through the old holder's tab or target button.
    if (!departure || !node.closest(hud) || !node.matches(CONTROL)) return false;
    if (!node.matches(`${hud}, ${hud} > [data-hud-target], [data-hud-plate]`)
      && !node.querySelector("[data-designation]")) return false;
    departureOnly.push(box);
    return true;
  };
  const controls = controlBoxes(phone, passThrough);
  addHandChoiceBoxes(controls);
  const gap = phone ? 0 : BIG_KEEP_PX;
  if (!middle) return routeClears(badge, rest, controls, gap);
  return routeClears(badge, middle, controls, gap) && routeClears(middle, rest, controls, gap)
    && routeClears(middle, rest, departureOnly, gap);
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
  return boardControlsClear(place, true) ? place : null;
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
  const bounds = paintBounds();
  const left = plate.left + (plate.width - width) / 2;
  return { left: Math.max(bounds.left, Math.min(left, bounds.right - width)), top: plate.bottom + BIG_CLEAR_PX };
}

function pocketFits({ left, top, width, height }: PocketBox): boolean {
  const bounds = paintBounds();
  return left >= bounds.left && top >= bounds.top && left + width <= bounds.right && top + height <= bounds.bottom;
}

function withinOwnerReach(origin: PocketPoint, place: BigPlacement, edges: readonly PocketEdge[]): boolean {
  return edges.length === 0 || phoneShiftSquared(origin, place) <= (2 * place.size) ** 2;
}

function placePhoneOpponentMoment(fixed: BigPlacement, seat: PlayerId | undefined): BigPlacement | null {
  const keeps = controlBoxes(true);
  const ownerEdges = opponentPocketEdges(fixed, seat);
  if (pocketFits(fixed) && pocketBelongsToOwner(fixed, ownerEdges) && !phoneBlockOverlaps(fixed, keeps)) return fixed;
  const bounds = paintBounds();
  const viewport = { left: bounds.left, top: bounds.top, right: bounds.right - fixed.width, bottom: bounds.bottom - fixed.height };
  const place = nearestPhonePocket(fixed, viewport, keeps, ownerEdges);
  return place && withinOwnerReach(fixed, place, ownerEdges) ? place : null;
}

const phoneShiftSquared = (from: PocketPoint, to: PocketPoint) =>
  (to.left - from.left) ** 2 + (to.top - from.top) ** 2;

function phoneBlockOverlaps(
  { left, top, width, height }: PocketBox, keeps: readonly DOMRect[],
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
  const obstacles = [...keeps, ...table];
  return (handTop < Infinity ? findBigMoment(spot, plate, name, obstacles, "named", handTop) : null)
    ?? findBigMoment(spot, plate, name, obstacles, "named")
    ?? findBigMoment(spot, plate, name, obstacles, "clear-emblem");
}

function findBigMoment(
  spot: MomentSpot, plate: DOMRect, name: BigSize, obstacles: readonly DOMRect[],
  form: "named" | "clear-emblem", bottomLimit = Infinity,
): BigPlacement | null {
  const bounds = paintBounds();
  const viewW = bounds.width;
  const viewH = bounds.height;
  const leftEdge = bounds.left + BIG_EDGE_PX;
  const rightEdge = bounds.right - BIG_EDGE_PX;
  const topEdge = bounds.top + BIG_EDGE_PX;
  const bottomEdge = bounds.bottom - BIG_EDGE_PX;
  const viewBottom = Math.min(bottomEdge, bottomLimit);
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
      if (left < leftEdge || top < topEdge || right > rightEdge || bottom > viewBottom) return false;
      const box = { left, top, right, bottom };
      return !overPlate(box) && !touched(box, obstacles);
    };
    const xs = new Set<number>();
    const ys = new Set<number>();
    const addX = (value: number) => xs.add(Math.round(value));
    const addY = (value: number) => ys.add(Math.round(value));
    addX(Math.ceil(leftEdge));
    addX(Math.floor(rightEdge - width));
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
    addY(Math.ceil(topEdge));
    addY(Math.floor(bottomEdge - height));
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

/** Placement and landing check control bounds separately. Is the emblem still over the board? */
export function onBoard(place: BigPlacement): boolean {
  if (!pocketFits(place)) return false;
  const { left, top, originX, originY } = place;
  const board = document.querySelector("[data-board-grid]")?.getBoundingClientRect();
  return !!board && left + originX >= board.left && left + originX < board.right
    && top + originY >= board.top && top + originY < board.bottom;
}

/** Compare with the original centre, not the last frame: small HUD reflows are harmless. */
export function pocketStillClear(
  place: BigPlacement, slot: PlayerId, phone: boolean, original: RestAnchor,
): boolean {
  const host = momentRestAnchor(slot, phone);
  if (!host || host.element !== original.element || !pocketFits(place)) return false;
  const { box } = host;
  const dx = box.left - original.box.left + (box.width - original.box.width) / 2;
  const dy = box.top - original.box.top + (box.height - original.box.height) / 2;
  if (Math.hypot(dx, dy) > place.size / 2) return false;
  const x = place.left + place.width / 2;
  const y = place.top + place.height / 2;
  const distance = (rect: DOMRect) => Math.hypot(x - rect.left - rect.width / 2, y - rect.top - rect.height / 2);
  const ownerDistance = distance(box);
  for (const player of useGameStore.getState().gameState?.players ?? []) {
    if (player.id === slot) continue;
    const other = momentRestAnchor(player.id, phone);
    if (other && distance(other.box) <= ownerDistance) return false;
  }
  if (phone && host.side === "opponent" && !pocketBelongsToOwner(place, opponentPocketEdges(place, slot))) return false;
  // Ordinary cards can enter beneath a cue. Local board choices interrupt it separately.
  return boardControlsClear(place, phone);
}

export function boardControlsClear(place: PocketBox, phone: boolean): boolean {
  return !phoneBlockOverlaps(place, controlBoxes(phone, undefined, place));
}

/** A flight takes its target and arrival check together at launch. */
export const restTargets = new Map<number, { spot: MomentSpot; canLand: () => boolean }>();
