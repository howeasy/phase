import type { PlayerId } from "../../adapter/types.ts";
import type { Size } from "../flexlayout/gameLayout.ts";

/**
 * Milestone 4 (layout-contract free-placement): seat-level overflow for
 * opposing seats that don't all fit at a reasonable size. See
 * audit/series/LAYOUT-CONTRACT-FREE-PLACEMENT-ADDENDUM.md Part 3 and
 * COORDINATION.md items 89 (summary content) and 97 (auto-split trigger).
 *
 * This module is pure and has no React/DOM dependency — it decides WHAT tier
 * each opposing seat gets and whether the board should fall back to the
 * existing forced-split presentation instead. It never decides HOW a tier
 * is painted; that is the caller's job.
 */

/** Ordered from most to least space; index doubles as "space rank". */
export const SEAT_PRESENTATION_ORDER = ["expanded", "compact", "summary", "icon"] as const;
export type SeatPresentation = (typeof SEAT_PRESENTATION_ORDER)[number];

export interface SeatSlot {
  readonly seatId: PlayerId;
  readonly presentation: SeatPresentation;
}

export interface SeatPlan {
  /** Seats rendered in the main board area (expanded or compact), display order. */
  readonly detail: readonly SeatSlot[];
  /** Seats rendered as navigator tiles (summary or icon), display order. */
  readonly navigator: readonly SeatSlot[];
  /** Seats that don't fit even an icon tile — reachable only via "All Seats". */
  readonly overflow: readonly PlayerId[];
  /**
   * True when even the icon tier can't keep every must-stay-visible seat
   * reachable at this size/count. The caller should switch to the existing
   * forced multi-seat split-board presentation (GamePage.tsx's
   * `untapForcedSplit` mechanism, GameBoard.tsx's `crowdedSplit` scrollable
   * grid) instead of compacting further — COORDINATION item 97. This planner
   * never renders that fallback itself; it only signals the need for it.
   */
  readonly forceSplit: boolean;
}

export interface SeatLayoutInputs {
  /** Every opposing seat, in stable physical seat order. Never resorted. */
  readonly seats: readonly PlayerId[];
  /** Available space for presenting every opposing seat together. */
  readonly bounds: Size;
  /** The seat the viewer explicitly focused (board click / tab), if any. */
  readonly focused: PlayerId | null;
  /** Seats the user pinned open. Empty until a pin affordance ships. */
  readonly pinned: readonly PlayerId[];
  /**
   * Seats presented at "expanded" or "compact" in the previous plan for this
   * same seat set — kept at their earlier tier when it still fits, so a
   * one-seat change elsewhere doesn't reshuffle the rest (addendum Part 3,
   * "retain previously-expanded seats").
   */
  readonly previouslyExpanded: readonly PlayerId[];
  /** Touch-primary, space-constrained device (phone). Tightens minimum tile sizes. */
  readonly compact: boolean;
}

/**
 * Minimum footprint each tier needs to stay legible, in CSS px. Provisional —
 * these numbers are this planner's own estimate, not yet reconciled against
 * real measured markup (OpponentSeatPane.tsx's split presentation, a new
 * summary/icon tile). See LAYOUT-CONTRACT-M4-RECONCILE.md.
 */
export interface TierFootprint { readonly width: number; readonly height: number }

const DESKTOP_FOOTPRINT: Record<SeatPresentation, TierFootprint> = {
  expanded: { width: 220, height: 180 },
  compact: { width: 150, height: 120 },
  summary: { width: 96, height: 56 },
  icon: { width: 44, height: 44 },
};

const COMPACT_DEVICE_FOOTPRINT: Record<SeatPresentation, TierFootprint> = {
  expanded: { width: 180, height: 150 },
  compact: { width: 128, height: 100 },
  summary: { width: 84, height: 48 },
  icon: { width: 40, height: 40 },
};

/**
 * A plan is "the same shape" as its predecessor when every seat kept its own
 * tier — used only to decide whether hysteresis should resist a change, not
 * to skip recomputation (the caller may still want fresh geometry).
 */
function footprintFor(compactDevice: boolean): Record<SeatPresentation, TierFootprint> {
  return compactDevice ? COMPACT_DEVICE_FOOTPRINT : DESKTOP_FOOTPRINT;
}

/** Seats are laid out in a single row; total width is the sum of tile widths, height is the row's own height (bounded by the tallest tile actually present). */
function footprintOf(tiers: ReadonlyMap<PlayerId, SeatPresentation>, seats: readonly PlayerId[], footprint: Record<SeatPresentation, TierFootprint>) {
  let width = 0;
  let height = 0;
  for (const seat of seats) {
    const tier = tiers.get(seat);
    if (tier == null) continue;
    const f = footprint[tier];
    width += f.width;
    height = Math.max(height, f.height);
  }
  return { width, height };
}

function fits(tiers: ReadonlyMap<PlayerId, SeatPresentation>, seats: readonly PlayerId[], bounds: Size, footprint: Record<SeatPresentation, TierFootprint>) {
  const used = footprintOf(tiers, seats, footprint);
  return used.width <= bounds.width && used.height <= bounds.height;
}

/**
 * Deterministic compaction priority (addendum Part 3): lower rank compacts
 * last. Never semantic/tactical — a seat never gets priority because it
 * looks threatening or holds the top spell, only because of these four
 * reasons, broken by stable physical seat order within a reason.
 */
function priorityRank(seat: PlayerId, input: SeatLayoutInputs): number {
  if (seat === input.focused) return 0;
  if (input.pinned.includes(seat)) return 1;
  if (input.previouslyExpanded.includes(seat)) return 2;
  return 3;
}

/**
 * Plans opposing-seat presentation for the current bounds and seat count.
 *
 * Bounded enumeration, not a general constraint solver: seats are ordered
 * once by priority (ties broken by physical seat order), then the plan
 * starts everyone at "expanded" and downgrades one seat one tier at a time —
 * always the lowest-priority seat that still has room to downgrade — until
 * the whole row fits or every seat is at "icon". At most
 * `seats.length * (SEAT_PRESENTATION_ORDER.length - 1)` downgrade steps run
 * (≤ 24 for the 8-seat ceiling this is scoped to), so this is tractable
 * without a general solver. If even all-icon doesn't fit, the lowest-
 * priority seats move to `overflow` one at a time until the rest fits; if
 * that would overflow a seat this planner must never hide (the focused seat,
 * or any pinned seat), `forceSplit` is set instead and the raw per-seat tiers
 * reflect the best-effort (not production) arrangement.
 */
export function planSeatLayout(input: SeatLayoutInputs): SeatPlan {
  const footprint = footprintFor(input.compact);
  const ordered = [...input.seats].sort((a, b) => {
    const ra = priorityRank(a, input);
    const rb = priorityRank(b, input);
    if (ra !== rb) return ra - rb;
    return input.seats.indexOf(a) - input.seats.indexOf(b);
  });

  if (ordered.length === 0) {
    return { detail: [], navigator: [], overflow: [], forceSplit: false };
  }

  const tiers = new Map<PlayerId, SeatPresentation>(ordered.map((seat) => [seat, "expanded" as SeatPresentation]));
  let visible = [...ordered];

  // Downgrade the lowest-priority seat still above "icon" one tier at a time.
  while (!fits(tiers, visible, input.bounds, footprint)) {
    const downgradeable = [...visible].reverse().find((seat) => {
      const tier = tiers.get(seat)!;
      return SEAT_PRESENTATION_ORDER.indexOf(tier) < SEAT_PRESENTATION_ORDER.length - 1;
    });
    if (downgradeable == null) break;
    const tier = tiers.get(downgradeable)!;
    const next = SEAT_PRESENTATION_ORDER[SEAT_PRESENTATION_ORDER.indexOf(tier) + 1];
    tiers.set(downgradeable, next);
  }

  const overflow: PlayerId[] = [];
  // Still doesn't fit even at all-icon: push the lowest-priority seats to
  // overflow, one at a time, stopping before a must-stay-visible seat
  // (focused or pinned) would have to go — that signals forceSplit instead.
  let forceSplit = false;
  while (!fits(tiers, visible, input.bounds, footprint)) {
    const last = visible[visible.length - 1];
    if (last == null) break;
    const mustStayVisible = last === input.focused || input.pinned.includes(last);
    if (mustStayVisible) {
      forceSplit = true;
      break;
    }
    overflow.push(last);
    visible = visible.slice(0, -1);
  }
  overflow.reverse();

  const detail: SeatSlot[] = [];
  const navigator: SeatSlot[] = [];
  for (const seat of visible) {
    const presentation = tiers.get(seat)!;
    const slot: SeatSlot = { seatId: seat, presentation };
    if (presentation === "expanded" || presentation === "compact") detail.push(slot);
    else navigator.push(slot);
  }

  return { detail, navigator, overflow, forceSplit };
}

/**
 * COORDINATION item 97: "Once we get into unrealistic resolutions for higher
 * players, they should automatically use split view." True when even the
 * best feasible tiering this planner can produce can't keep every
 * must-stay-visible seat reachable — the caller (GamePage.tsx, alongside its
 * existing `untapForcedSplit`) should force the existing split-board
 * presentation rather than ask this planner to compact further.
 */
export function seatLayoutRequiresForceSplit(input: SeatLayoutInputs): boolean {
  return planSeatLayout(input).forceSplit;
}
