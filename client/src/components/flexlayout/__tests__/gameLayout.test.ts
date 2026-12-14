import { createElement } from "react";
import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useGameLayout } from "../../../hooks/useGameLayout.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useGameDeviceOverrideStore } from "../../../stores/gameDeviceOverrideStore.ts";
import { classifyGameDevice } from "../../../utils/deviceLayout.ts";
import { ZoneSplitter } from "../ZoneSplitter.tsx";
import {
  resolveDesktopLayout, resolveGameLayout, resolvePhoneLayout, resolveTabletLayout,
  type GameLayoutInputs, type LayoutRect,
} from "../gameLayout.ts";

function inputs(width: number, height: number): GameLayoutInputs {
  const mobile = width < 1024;
  return {
    device: "desktop", tableSize: "multiplayer", width, height, mobile, compact: height < 500, portrait: width <= height,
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

describe("game device profiles", () => {
  it.each([
    [1024, 1366, "tablet"], // iPad Pro 12.9" M1
    [834, 1194, "tablet"],
    [810, 1080, "tablet"],
    [820, 1180, "tablet"],
    [768, 1024, "tablet"],
    [390, 844, "phone"],
    [412, 924, "phone"],
  ] as const)("keeps the tier on rotation at %i × %i", (width, height, tier) => {
    const upright = classifyGameDevice(width, height);
    const rotated = classifyGameDevice(height, width);
    expect(upright).toBe(`${tier}-portrait`);
    expect(rotated).toBe(`${tier}-landscape`);
    expect(classifyGameDevice(height, width, upright)).toBe(rotated);
    expect(classifyGameDevice(width, height, rotated)).toBe(upright);
  });

  it.each([[1200, 800], [1280, 720], [1280, 800], [1366, 768], [1440, 900], [1280, 1200]])(
    "routes a %i × %i laptop or resized window to the unchanged desktop layout", (width, height) => {
      const device = classifyGameDevice(width, height);
      expect(device).toBe("desktop");
      expect(classifyGameDevice(height, width, device)).toBe("desktop");
      const input = { ...inputs(width, height), device, stackWidth: 240 };
      expect(resolveGameLayout(input)).toStrictEqual(resolveDesktopLayout(input));
    },
  );

  it("holds both sides of the laptop height and width thresholds while rotating", () => {
    expect(classifyGameDevice(1366, 768, "tablet-portrait")).toBe("desktop");
    expect(classifyGameDevice(1366, 1024, "desktop")).toBe("tablet-landscape");
    expect(classifyGameDevice(1280, 944, "desktop")).toBe("desktop");
    expect(classifyGameDevice(936, 1280, "tablet-landscape")).toBe("tablet-portrait");
    expect(classifyGameDevice(1196, 834, "desktop")).toBe("desktop");
    expect(classifyGameDevice(834, 1204, "tablet-landscape")).toBe("tablet-portrait");
    expect(classifyGameDevice(1280, 800, "tablet-portrait")).toBe("desktop");
  });

  it("keeps a desktop through square and tall window sizes", () => {
    const wide = classifyGameDevice(1440, 900);
    expect(wide).toBe("desktop");
    expect(classifyGameDevice(1440, 1440, wide)).toBe("desktop");
    expect(classifyGameDevice(900, 1440, wide)).toBe("desktop");
  });

  it("holds both sides of each boundary without locking orientation or large resizes", () => {
    const phone = classifyGameDevice(420, 959);
    expect(phone).toBe("phone-portrait");
    expect(classifyGameDevice(964, 420, phone)).toBe("phone-landscape");
    const tablet = classifyGameDevice(1024, 768, phone);
    expect(tablet).toBe("tablet-landscape");
    expect(classifyGameDevice(768, 955, tablet)).toBe("tablet-portrait");
    expect(classifyGameDevice(390, 844, tablet)).toBe("phone-portrait");
    expect(classifyGameDevice(1024, 1404, tablet)).toBe("tablet-portrait");
    const desktop = classifyGameDevice(1440, 900, tablet);
    expect(desktop).toBe("desktop");
    expect(classifyGameDevice(1396, 900, desktop)).toBe("desktop");
    expect(classifyGameDevice(1366, 1024, desktop)).toBe("tablet-landscape");
  });

  it("updates the memoized plan on rotation, visible resume and a tier-only override", () => {
    const overrideStore = useGameDeviceOverrideStore;
    const initial = overrideStore.getState().gameDeviceOverride;
    const saved = localStorage.getItem("phase-preferences");
    const resize = (width: number, height: number) => {
      vi.stubGlobal("innerWidth", width);
      vi.stubGlobal("innerHeight", height);
    };
    resize(1024, 1366);
    const { result, rerender, unmount } = renderHook(() => useGameLayout(false, false, false, "multiplayer"));
    try {
      const portrait = result.current.plan;
      expect(portrait.seatNavigator).toBeDefined();
      expect(portrait.sideDock).toBe(false);
      rerender();
      expect(result.current.plan).toBe(portrait);
      resize(1366, 1024);
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect(result.current.device).toBe("tablet-landscape");
      expect(result.current.plan.sideDock).toBe(true);
      act(() => overrideStore.getState().setGameDeviceOverride("phone"));
      expect(result.current.plan.handDrawer).toBeDefined();
      resize(1440, 1600);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(result.current.device).toBe("phone-portrait");
      act(() => overrideStore.getState().setGameDeviceOverride("auto"));
      expect(result.current.device).toBe("desktop");
      expect(result.current.plan.handDrawer).toBeUndefined();
    } finally {
      unmount();
      vi.unstubAllGlobals();
      overrideStore.getState().setGameDeviceOverride(initial);
      if (saved === null) localStorage.removeItem("phase-preferences");
      else localStorage.setItem("phase-preferences", saved);
    }
  });
});

describe("game layout strategies", () => {
  it.each([[1920, 1080], [3840, 2160], [1024, 1366], [812, 375], [375, 812]])(
    "dispatches desktop byte-for-byte at %i × %i", (width, height) => {
      for (const split of [true, false]) for (const stackWidth of [0, 240]) {
        const input = { ...inputs(width, height), split, stackWidth };
        expect(JSON.stringify(resolveGameLayout(input))).toBe(JSON.stringify(resolveDesktopLayout(input)));
      }
    },
  );

  it.each([[568, 320], [812, 375], [844, 390], [932, 430]])(
    "reserves the stack header independently of a half-scale rail at %i × %i", (width, height) => {
      for (const stackSide of ["left", "right"] as const) {
        const base = { ...inputs(width, height), device: "phone-landscape", stackSide, railScale: 0.5 } as const;
        const plan = resolveGameLayout({ ...base, stackWidth: 240 });
        expect(plan.rail.width).toBeLessThan(200);
        expect(plan.stack.width).toBeGreaterThanOrEqual(200);
        expect(plan.stack.x + plan.stack.width).toBe(width);
        expect(plan.stack.y + plan.stack.height).toBeLessThanOrEqual(plan.rail.y - plan.railRunway);
        expect(plan.battlefield.width).toBeGreaterThanOrEqual(320);
        expect(intersects(plan.stack, plan.battlefield)).toBe(false);
        expect(intersects(plan.stack, plan.hand)).toBe(false);
        const collapsed = resolveGameLayout({ ...base, stackWidth: 44 });
        expect(collapsed.stack.width).toBe(44);
        expect(collapsed.battlefield.width).toBe(resolveGameLayout(base).battlefield.width);
      }
    },
  );

  it.each([[768, 1024], [1366, 1024]])("returns the navigator row to a duel at %i × %i", (width, height) => {
    const base = { ...inputs(width, height), device: classifyGameDevice(width, height) };
    const multi = resolveGameLayout(base);
    const duel = resolveGameLayout({ ...base, tableSize: "oneVsOne" });
    expect(multi.seatNavigator!.height).toBeGreaterThanOrEqual(44);
    expect(duel.seatNavigator).toBeUndefined();
    expect(duel.battlefield.height).toBeGreaterThan(multi.battlefield.height);
  });

  it.each([[390, 844], [844, 390]])("does not save an ineffective phone splitter drag at %i × %i", (width, height) => {
    const store = usePreferencesStore;
    const previous = store.getState();
    const saved = localStorage.getItem("phase-preferences");
    const plan = resolveGameLayout({ ...inputs(width, height), device: classifyGameDevice(width, height) });
    const view = render(createElement(ZoneSplitter, {
      side: "bottom", top: plan.hand.y, left: 0, width, size: plan.hand.height,
      bandHeight: plan.bandHeight, limits: plan.bandLimits.bottom,
    }));
    try {
      const grip = view.getByRole("separator");
      expect(grip).toHaveAttribute("aria-disabled", "true");
      fireEvent.pointerDown(grip, { pointerId: 1, clientY: plan.hand.y });
      fireEvent.pointerMove(grip, { pointerId: 1, clientY: plan.hand.y - 40 });
      fireEvent.pointerUp(grip, { pointerId: 1, clientY: plan.hand.y - 40 });
      expect(store.getState().flexLayout.gridBands.bottom).toEqual(previous.flexLayout.gridBands.bottom);
    } finally {
      view.unmount();
      store.setState(previous, true);
      if (saved === null) localStorage.removeItem("phase-preferences");
      else localStorage.setItem("phase-preferences", saved);
    }
  });

  it("keeps a compact sheet clear of a scrolling rail and preserves the departing ribbon", () => {
    const plan = resolveGameLayout({
      ...inputs(812, 375), device: "phone-landscape", railHeight: 390, stackWidth: 240, heldReach: 90,
    });
    expect(plan.railScroll).toBe(true);
    expect(plan.stack.y + plan.stack.height).toBeLessThanOrEqual(plan.rail.y);
    expect(plan.rail.y + plan.rail.height).toBe(375);
    expect(plan.hand.height).toBeGreaterThanOrEqual(90);
    expect(plan.frameScroll).toBe(false);
  });

  it("scrolls an undersized tablet frame instead of clipping its navigator or sheet", () => {
    const plan = resolveGameLayout({
      ...inputs(768, 1024), device: "tablet-portrait", height: 240, stackWidth: 240, heldReach: 160,
    });
    expect(plan.frameScroll).toBe(true);
    expect(plan.seatNavigator!.y).toBeGreaterThanOrEqual(plan.battlefield.y + plan.battlefield.height);
    expect(plan.stack.y).toBeGreaterThanOrEqual(plan.seatNavigator!.y + plan.seatNavigator!.height);
    expect(plan.stack.y + plan.stack.height).toBeLessThanOrEqual(plan.hand.y);
    expect(plan.hand.y + plan.hand.height).toBeLessThanOrEqual(plan.rail.y);
    expect(plan.rail.y + plan.rail.height).toBe(plan.frameHeight);
  });

  it.each([
    ["tablet-portrait", 768, 1024], ["tablet-portrait", 1024, 1366],
    ["tablet-landscape", 1024, 768], ["tablet-landscape", 1366, 1024],
    ["phone-portrait", 375, 812], ["phone-portrait", 430, 932],
    ["phone-landscape", 812, 375], ["phone-landscape", 932, 430],
  ] as const)("fits %s at %i × %i without a stack column", (device, width, height) => {
    const tablet = device.startsWith("tablet");
    const resolve = tablet ? resolveTabletLayout : resolvePhoneLayout;
    for (const split of [true, false]) for (const stackSide of ["left", "right"] as const) {
      const base = { ...inputs(width, height), device, split, stackSide };
      const closed = resolve(base);
      for (const stackWidth of [0, 44, 240, 800]) {
        const input = { ...base, stackWidth };
        const plan = resolve(input);
        expect(resolveGameLayout(input)).toStrictEqual(plan);
        expect(plan.frameHeight).toBe(height);
        expect(plan.battlefield.width).toBe(closed.battlefield.width);
        expect(plan.battlefield.height).toBeGreaterThanOrEqual(split ? 230 : 186);
        expect(plan.fanWidth).toBeGreaterThanOrEqual(128);
        expect(plan.fanReach).toBeLessThanOrEqual(plan.hand.height);
        const { rail, railRunway } = plan;
        const slots = [plan.battlefield, plan.hand, plan.stack,
          { ...rail, y: rail.y - railRunway, height: rail.height + railRunway }];
        if (tablet) {
          expect(plan.seatNavigator!.height).toBeGreaterThanOrEqual(44);
          slots.push(plan.seatNavigator!);
        } else {
          expect(plan.handDrawer).toEqual({ x: 0, y: 0, width, height });
          expect(plan.fanAnchor).toBeLessThan(resolveDesktopLayout(input).fanAnchor);
        }
        if (stackWidth === 44) {
          expect(plan.stackIndicator).toEqual(plan.stack);
          expect(plan.stack.width).toBe(44);
        } else if (stackWidth) {
          expect(plan.sheetDock).toEqual(plan.stack);
          expect(plan.stack.height).toBeGreaterThanOrEqual(98);
          expect(plan.stack.width).toBeGreaterThanOrEqual(200);
        }
        for (const [i, rect] of slots.entries()) {
          for (const value of Object.values(rect)) expect(value).toBeGreaterThanOrEqual(0);
          expect(rect.x + rect.width).toBeLessThanOrEqual(width);
          expect(rect.y + rect.height).toBeLessThanOrEqual(height);
          for (const other of slots.slice(i + 1)) expect(intersects(rect, other)).toBe(false);
        }
      }
    }
  });
});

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
    expect(p.hand.width - 190 - 8).toBeGreaterThanOrEqual(265);
    expect(p.fanWidth + 190 + p.rail.width).toBeLessThanOrEqual(704);
  });

  it("holds the earlier higher envelope until the last staggered exit", () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useGameLayout(false, false, false, "oneVsOne"));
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
