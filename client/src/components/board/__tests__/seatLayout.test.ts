import { describe, expect, it } from "vitest";
import {
  planSeatLayout,
  seatLayoutRequiresForceSplit,
  type SeatLayoutInputs,
  type SeatPresentation,
} from "../seatLayout.ts";

function inputs(overrides: Partial<SeatLayoutInputs> = {}): SeatLayoutInputs {
  return {
    seats: [1, 2, 3],
    bounds: { width: 2000, height: 600 },
    focused: null,
    pinned: [],
    previouslyExpanded: [],
    compact: false,
    ...overrides,
  };
}

function tierOf(plan: ReturnType<typeof planSeatLayout>, seatId: number): SeatPresentation | undefined {
  return [...plan.detail, ...plan.navigator].find((slot) => slot.seatId === seatId)?.presentation;
}

describe("planSeatLayout", () => {
  it("keeps every seat expanded when there's ample room", () => {
    const plan = planSeatLayout(inputs());
    expect(plan.detail).toHaveLength(3);
    expect(plan.navigator).toHaveLength(0);
    expect(plan.overflow).toHaveLength(0);
    expect(plan.forceSplit).toBe(false);
    for (const seat of [1, 2, 3]) expect(tierOf(plan, seat)).toBe("expanded");
  });

  it("never drops a seat from the reachable roster at a tiny size — it overflows or forces split instead", () => {
    const plan = planSeatLayout(inputs({ seats: [1, 2, 3, 4, 5, 6, 7, 8], bounds: { width: 10, height: 10 } }));
    const accounted = plan.detail.length + plan.navigator.length + plan.overflow.length;
    expect(accounted).toBe(8);
  });

  it("compacts in reverse physical order when space runs out — lowest priority first", () => {
    // Each seat needs 220px expanded; three seats need 660px, only 500 available,
    // so the last seat (seat 3, lowest priority — no focus/pin/history) compacts.
    const plan = planSeatLayout(inputs({ bounds: { width: 500, height: 600 } }));
    expect(tierOf(plan, 1)).toBe("expanded");
    expect(tierOf(plan, 2)).toBe("expanded");
    expect(tierOf(plan, 3)).not.toBe("expanded");
  });

  it("retains the focused seat at a higher tier than same-priority peers", () => {
    const narrow = inputs({ seats: [1, 2, 3, 4], bounds: { width: 300, height: 600 }, focused: 4 });
    const plan = planSeatLayout(narrow);
    // Seat 4 is focused (rank 0) so it is the LAST to downgrade; seats 1-3
    // (rank 3, physical order) downgrade before it ever does.
    const seat4Tier = tierOf(plan, 4)!;
    const seat1Tier = tierOf(plan, 1)!;
    const order: SeatPresentation[] = ["expanded", "compact", "summary", "icon"];
    expect(order.indexOf(seat4Tier)).toBeLessThanOrEqual(order.indexOf(seat1Tier));
  });

  it("retains pinned seats ahead of unpinned seats", () => {
    const plan = planSeatLayout(inputs({ seats: [1, 2, 3, 4], bounds: { width: 300, height: 600 }, pinned: [3] }));
    const order: SeatPresentation[] = ["expanded", "compact", "summary", "icon"];
    expect(order.indexOf(tierOf(plan, 3)!)).toBeLessThanOrEqual(order.indexOf(tierOf(plan, 4)!));
  });

  it("retains previously-expanded seats over seats with no history, avoiding needless reshuffles", () => {
    const plan = planSeatLayout(
      inputs({ seats: [1, 2, 3, 4], bounds: { width: 300, height: 600 }, previouslyExpanded: [2] }),
    );
    const order: SeatPresentation[] = ["expanded", "compact", "summary", "icon"];
    expect(order.indexOf(tierOf(plan, 2)!)).toBeLessThanOrEqual(order.indexOf(tierOf(plan, 4)!));
  });

  it("never commits a target — it only assigns presentation tiers, no selection state", () => {
    const plan = planSeatLayout(inputs());
    for (const slot of [...plan.detail, ...plan.navigator]) {
      expect(slot).not.toHaveProperty("selected");
      expect(slot).not.toHaveProperty("targeted");
    }
  });

  it("forces split only when a must-stay-visible seat would otherwise have to disappear", () => {
    // 8 seats, all either focused or pinned (every seat must stay visible),
    // far too little room even for 8 icons.
    const plan = planSeatLayout(
      inputs({
        seats: [1, 2, 3, 4, 5, 6, 7, 8],
        bounds: { width: 50, height: 600 },
        focused: 1,
        pinned: [2, 3, 4, 5, 6, 7, 8],
      }),
    );
    expect(plan.forceSplit).toBe(true);
    expect(seatLayoutRequiresForceSplit(inputs({
      seats: [1, 2, 3, 4, 5, 6, 7, 8],
      bounds: { width: 50, height: 600 },
      focused: 1,
      pinned: [2, 3, 4, 5, 6, 7, 8],
    }))).toBe(true);
  });

  it("does not force split when overflow (not a must-stay seat) can absorb the shortfall", () => {
    const plan = planSeatLayout(inputs({ seats: [1, 2, 3, 4, 5, 6, 7, 8], bounds: { width: 50, height: 600 } }));
    expect(plan.forceSplit).toBe(false);
    expect(plan.overflow.length).toBeGreaterThan(0);
  });

  it("handles zero opposing seats", () => {
    const plan = planSeatLayout(inputs({ seats: [], focused: null }));
    expect(plan).toEqual({ detail: [], navigator: [], overflow: [], forceSplit: false });
  });

  it("every seat appears exactly once across detail, navigator and overflow", () => {
    for (const seats of [[1], [1, 2], [1, 2, 3, 4, 5, 6, 7, 8]]) {
      for (const bounds of [{ width: 2000, height: 600 }, { width: 400, height: 200 }, { width: 60, height: 60 }]) {
        const plan = planSeatLayout(inputs({ seats, bounds }));
        const seen = [
          ...plan.detail.map((s) => s.seatId),
          ...plan.navigator.map((s) => s.seatId),
          ...plan.overflow,
        ];
        expect(seen.sort((a, b) => a - b)).toEqual([...seats].sort((a, b) => a - b));
      }
    }
  });

  it("uses tighter footprints on compact devices, fitting more seats at the same bounds", () => {
    const bounds = { width: 500, height: 600 };
    const desktop = planSeatLayout(inputs({ seats: [1, 2, 3, 4], bounds, compact: false }));
    const compact = planSeatLayout(inputs({ seats: [1, 2, 3, 4], bounds, compact: true }));
    const order: SeatPresentation[] = ["expanded", "compact", "summary", "icon"];
    const rank = (plan: typeof desktop) =>
      [...plan.detail, ...plan.navigator].reduce((sum, s) => sum + order.indexOf(s.presentation), 0);
    expect(rank(compact)).toBeLessThanOrEqual(rank(desktop));
  });
});
