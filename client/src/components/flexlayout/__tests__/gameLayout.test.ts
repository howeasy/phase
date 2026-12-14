import { choiceBottom, resolveChromeLayout } from "../chromeLayout.ts";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useGameLayout } from "../../../hooks/useGameLayout.ts";
import { BAR_END_PADDING, resolveGameLayout, type GameLayoutInputs, type LayoutRect } from "../gameLayout.ts";

function inputs(width: number, height: number): GameLayoutInputs {
  const mobile = width < 1024;
  return {
    width, height, mobile, compact: height < 500, portrait: width <= height,
    bands: { top: { pct: 12, pxCap: 100 }, bottom: { pct: 18, pxCap: 150 } },
    split: false, scale: 1, railScale: 1, pileScale: 1, railHeight: 154, stackWidth: 0, stackSide: "right",
    piles: mobile ? { width: 138, height: 61 } : { width: 190, height: 104 },
    barHeight: mobile ? 0 : 54,
    hand: { count: 7, cardHeight: mobile ? 82 : 180, reach: -48, organizer: !mobile }, heldReach: 0,
  };
}

function intersects(a: LayoutRect, b: LayoutRect) {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) + 0.01
    && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y) + 0.01;
}

describe("game column reservations", () => {
  it.each([[375, 812], [812, 375], [1024, 1366], [1366, 1024], [1024, 768], [3840, 2160]])(
    "keeps the automatic rail dock clear of the board at %i × %i", (width, height) => {
      for (const split of [true, false]) for (const stackSide of ["left", "right"] as const) {
        for (const stackWidth of [0, 240, 800]) for (const railHeight of [126, 376]) {
          const plan = resolveGameLayout({ ...inputs(width, height), split, stackWidth, stackSide, railHeight });
          const { battlefield, hand, rail, stack, railRunway } = plan;
          const path = { ...rail, y: rail.y - railRunway, height: rail.height + railRunway };
          expect(battlefield.height).toBeGreaterThan(96);
          expect(battlefield.width).toBeGreaterThanOrEqual(320);
          expect(intersects(battlefield, path)).toBe(false);
          expect(intersects(hand, path)).toBe(false);
          expect(intersects(hand, battlefield)).toBe(false);
          if (stackWidth) {
            expect(stack.width).toBeGreaterThanOrEqual(200);
            expect(stack.height).toBeGreaterThan(70);
            for (const slot of [battlefield, hand, path]) expect(intersects(stack, slot)).toBe(false);
          }
        }
      }
    },
  );

  it("fits double-size piles beside a visible fan on a 568×320 phone", () => {
    const input = { ...inputs(568, 320), pileScale: 2 };
    const plan = resolveGameLayout(input);
    expect(plan.rail.width).toBe(282);
    expect(plan.hand.width).toBe(286);
    expect(plan.fanWidth).toBe(128);
    expect(plan.pileWidth).toBe(142);
    expect(plan.pileScale * input.piles.width).toBeCloseTo(plan.pileWidth);
    expect(plan.hand.height).toBe(Math.ceil(61 * plan.pileScale));
    expect(resolveGameLayout({ ...input, width: 812 }).pileScale).toBe(2);
  });

  it.each([[375, 812], [480, 320], [568, 320], [812, 375], [1024, 1366], [1366, 1024], [3840, 2160]])(
    "reserves the painted fan before granting pile and rail scales at %i × %i", (width, height) => {
      for (const pileScale of [0.5, 1, 2]) for (const railScale of [0.5, 1, 2]) {
        const input = { ...inputs(width, height), pileScale, railScale };
        const p = resolveGameLayout(input);
        expect(p.fanWidth).toBeGreaterThanOrEqual(128);
        expect(p.pileScale).toBeGreaterThanOrEqual(0.5);
        expect(p.pileScale).toBeLessThanOrEqual(pileScale);
        expect(p.pileScale * input.piles.width + p.fanWidth + 16).toBeLessThanOrEqual(p.hand.width + 0.01);
        expect(intersects(p.hand, p.rail)).toBe(false);
      }
    },
  );

  it("shares the side dock at 568×320 with the log taking half the height", () => {
    const plan = resolveGameLayout({ ...inputs(568, 160), stackWidth: 200, railHeight: 200 });
    expect(plan.stack.height).toBeGreaterThanOrEqual(98);
    expect(plan.stack.width).toBeGreaterThanOrEqual(200);
    expect(plan.rail.height).toBeGreaterThanOrEqual(56);
    expect(plan.battlefield.height).toBeGreaterThanOrEqual(186);
    expect(plan.frameScroll).toBe(true);
    expect(plan.frameHeight).toBeGreaterThan(160);
    expect(intersects(plan.rail, plan.stack)).toBe(false);
    expect(intersects(plan.stack, plan.battlefield)).toBe(false);
  });

  it("keeps the field reachable when simultaneous reservations exceed the viewport", () => {
    // A portrait viewport shortened by an open log and edit toolbar.
    const plan = resolveGameLayout({ ...inputs(375, 812), height: 240, stackWidth: 200, heldReach: 160 });
    expect(plan.frameScroll).toBe(true);
    expect(plan.battlefield.height).toBeGreaterThanOrEqual(96);
    expect(plan.hand.height).toBeGreaterThanOrEqual(160);
    expect(plan.stack.height).toBeGreaterThanOrEqual(98);
    expect(plan.stack.y + plan.stack.height).toBeLessThanOrEqual(plan.hand.y);
    expect(plan.hand.y + plan.hand.height).toBeLessThanOrEqual(plan.rail.y);
  });

  it("fits the scaled bar, piles and fan in a log-narrowed desktop column", () => {
    const p = resolveGameLayout({ ...inputs(1024, 768), width: 704, railScale: 2 });
    expect(p.railScale).toBeLessThan(2);
    expect(p.hand.width - p.pileWidth - BAR_END_PADDING).toBeGreaterThanOrEqual(265);
    expect(p.fanWidth + 190 + p.rail.width).toBeLessThanOrEqual(704);
  });

  it("holds the earlier higher envelope until the last staggered exit", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useGameLayout(false, false, false));
    try {
      act(() => result.current.setHand({ count: 10, cardHeight: 140, reach: 80, organizer: true }));
      const before = result.current.plan.battlefield.height;
      act(() => result.current.setHand({ count: 0, cardHeight: 0, reach: 0, organizer: false }));
      act(() => vi.advanceTimersByTime(500));
      expect(result.current.plan.battlefield.height).toBe(before);
      act(() => vi.advanceTimersByTime(30));
      expect(result.current.plan.battlefield.height).toBeGreaterThan(before);
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it("holds a departing fan, then returns space without moving the resting anchor", () => {
    const base = inputs(1440, 900);
    const held = resolveGameLayout({ ...base, heldReach: 334 });
    const rest = resolveGameLayout(base);
    expect(held.hand.height).toBe(334);
    expect(rest.fanAnchor).toBe(held.fanAnchor);
    expect(rest.battlefield.height).toBeGreaterThan(held.battlefield.height);
    expect(rest.hand.height).toBeGreaterThan(150);
  });

  it("does not change wrapping inputs when a taller rail switches to a side track", () => {
    const base = inputs(1366, 1024);
    const bottom = resolveGameLayout(base);
    const side = resolveGameLayout({ ...base, railHeight: 410 });
    expect(bottom.sideDock).toBe(false);
    expect(side.sideDock).toBe(true);
    expect(side.railInline).toBe(bottom.railInline);
    expect(side.fanWidth).toBe(bottom.fanWidth);
    expect(side.battlefield.width).toBeLessThan(bottom.battlefield.width);
  });
});

describe("phase tracks and board choices", () => {
  const demand = {
    phaseGroups: { width: 520, height: 50 },
    combatGroups: { width: 238, height: 60 },
    phaseChip: { width: 94, height: 44 },
    railWithoutCombat: 154,
  };

  it("hands off at the bar's functional minimum even with the log open", () => {
    // 224 rail, 190 piles, 8 end padding, 265 minimum bar.
    for (const delta of [-1, 0, 1]) {
      const base = { ...inputs(1024, 768), width: 687 + delta };
      for (const barHeight of [0, 54]) {
        const plan = resolveChromeLayout({ ...base, barHeight }, demand);
        expect(plan.slimBar).toBe(true);
        expect(plan.phasePresentation).toBe(delta < 0 ? "chip" : "bar");
        expect(plan.phaseTickAnchor).toBe(delta < 0 ? null : "bar");
        expect(plan.fanAnchor).toBe(resolveGameLayout({ ...base, barHeight }).fanAnchor);
      }
    }
  });

  it("reserves only space that clears a held fan and the field minimum", () => {
    const base = { ...inputs(1280, 450), barHeight: 0, heldReach: 190 };
    const home = resolveGameLayout(base);
    const available = home.bandLimits.bottom.max - home.bandLimits.bottom.min;
    for (const delta of [-1, 0, 1]) {
      for (const axis of ["width", "height"] as const) {
        const size = { ...demand.phaseGroups, [axis]: (axis === "width" ? home.hand.width : available) + delta };
        const plan = resolveChromeLayout(base, { ...demand, phaseGroups: size });
        expect(plan.slimBar).toBe(false);
        expect(plan.phasePresentation).toBe(delta > 0 ? "chip" : "groups");
        expect(plan.frameScroll).toBe(false);
        if (delta > 0) expect(plan.phaseRect).toBeNull();
        else {
          const strip = plan.phaseRect!;
          expect(strip.y + strip.height).toBeLessThanOrEqual(plan.frameHeight - base.heldReach);
          expect(intersects(strip, plan.battlefield)).toBe(false);
          expect(intersects(strip, plan.rail)).toBe(false);
        }
      }
    }
  });

  it("fits landscape combat independently of the mounted rail and keeps portrait on the chip", () => {
    const base = inputs(812, 375);
    for (const delta of [-1, 0, 1]) {
      const combatGroups = { ...demand.combatGroups, width: 270 + delta };
      const plan = resolveChromeLayout(base, { ...demand, combatGroups });
      expect(plan.phasePresentation).toBe(delta > 0 ? "chip" : "chip-combat");
      expect(plan.statusPresentation).toBe("compact");
      expect(plan.phaseTickAnchor).toBe(delta > 0 ? null : "combat");

      // A mounted strip can make the measured rail taller than the bare body.
      // At 375 high, 12px padding and the 60px strip leave 303px for the body.
      const railWithoutCombat = 303 + delta;
      const measured = resolveChromeLayout(
        { ...base, railHeight: railWithoutCombat + demand.combatGroups.height },
        { ...demand, railWithoutCombat },
      );
      expect(measured.phasePresentation).toBe(delta > 0 ? "chip" : "chip-combat");
      if (delta <= 0) expect(measured.rail.height).toBe(375 + delta);
    }
    expect(resolveChromeLayout(inputs(375, 812), demand)).toMatchObject({
      phasePresentation: "chip", statusPresentation: "portrait", phaseTickAnchor: null,
    });
  });

  it("projects the field edge once, even with a stack row, held fan and scaled piles", () => {
    for (const [width, height] of [[375, 812], [812, 375], [1024, 768], [3840, 2160]]) {
      for (const stackSide of ["left", "right"] as const) for (const scale of [0.5, 2]) {
        const plan = resolveChromeLayout({
          ...inputs(width, height), stackSide, stackWidth: 240, heldReach: 210,
          split: true, pileScale: scale, railScale: scale, scale: width / 1920 > 1 ? 2 : 1,
        }, demand);
        const firstReservedRow = plan.stack.y > 0 ? plan.stack.y : plan.hand.y;
        expect(plan.choiceBoundaryY).toBe(firstReservedRow);
        expect(plan.frameHeight - firstReservedRow).toBeGreaterThanOrEqual(210);
      }
    }
  });

  it("accounts for frame scroll, safe edges, a moving plate and an expanding prompt", () => {
    const frame = { top: 40, bottom: 760 };
    expect(choiceBottom(800, frame, 60, 600, undefined, 84, 44)).toBe(228);
    expect(choiceBottom(800, frame, 0, 900, undefined, 84, 44)).toBe(48);
    expect(choiceBottom(800, frame, 0, 600, 400, 84, 44)).toBe(408);
    expect(choiceBottom(800, frame, 0, 600, 40, 164, 44)).toBe(584);
  });
});
