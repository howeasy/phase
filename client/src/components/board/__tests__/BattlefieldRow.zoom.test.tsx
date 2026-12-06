import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BattlefieldRow } from "../BattlefieldRow.tsx";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { buildPlayerBattlefieldView } from "../../../viewmodel/gameStateView.ts";

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: null, isLoading: false, isRotated: false, isFlip: false }),
}));

const observers: MeasuredResizeObserver[] = [];
class MeasuredResizeObserver implements ResizeObserver {
  readonly targets = new Set<Element>();
  constructor(readonly callback: ResizeObserverCallback) { observers.push(this); }
  observe(target: Element) { this.targets.add(target); }
  unobserve(target: Element) { this.targets.delete(target); }
  disconnect() { this.targets.clear(); }
  deliver(target: Element, boxW = 1200, boxH = 600) {
    this.callback([{
      target, contentRect: new DOMRect(0, 0, boxW, boxH),
      borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [],
    }], this);
  }
}
const game = useGameStore.getState();
const preferences = usePreferencesStore.getState();
const stored = localStorage.getItem("phase-preferences");
const width = Object.getOwnPropertyDescriptor(window, "innerWidth");
const height = Object.getOwnPropertyDescriptor(window, "innerHeight");

function size(w: number, h: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: h });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  observers.length = 0;
  act(() => { useGameStore.setState(game, true); usePreferencesStore.setState(preferences, true); });
  if (width) Object.defineProperty(window, "innerWidth", width);
  else Reflect.deleteProperty(window, "innerWidth");
  if (height) Object.defineProperty(window, "innerHeight", height);
  else Reflect.deleteProperty(window, "innerHeight");
  if (stored === null) localStorage.removeItem("phase-preferences");
  else localStorage.setItem("phase-preferences", stored);
});

const SEEN = [101, 102, 103, 104, 105, 106];

function mountRow(
  zoomBySeat: Record<string, number>,
  count = 1,
  box: [number, number] = [1200, 600],
  tapped = false,
  display: "full_card" | "art_crop" = "full_card",
) {
  vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
  size(1920, 1080);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const bears = SEEN.slice(0, count).map((id) =>
    gameObjectFactory.creature(id - 99, 2).named("Grizzly Bears").onBattlefield().ownedBy(0).withId(id).build())
    .map((bear) => ({ ...bear, tapped }));
  const state = gameStateFactory.withPlayers(0, 1, 2).withObjects(...bears).priority(0).build();
  useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
  usePreferencesStore.setState({ battlefieldCardDisplay: display, boardZoomBySeat: zoomBySeat });
  const groups = buildPlayerBattlefieldView(state, 0, false).creatures;
  const { container } = render(<div><BattlefieldRow groups={groups} rowType="creatures" /></div>);
  const row = container.querySelector<HTMLElement>("div > div > div")!;
  const target = row.parentElement!;
  const observer = observers.find((candidate) => candidate.targets.has(target))!;
  act(() => observer.deliver(target, ...box));
  return row;
}

describe("BattlefieldRow live board zoom", () => {
  it("is a multiplier on the ceiling: 1 keeps the preset, <1 shrinks, >1 grows within the fit", () => {
    expect(mountRow({}).style.getPropertyValue("--card-h")).toBe("150px");
    cleanup();
    expect(mountRow({ "0": 0.6 }).style.getPropertyValue("--card-h")).toBe("90px");
    cleanup();
    expect(mountRow({ "0": 1.2 }).style.getPropertyValue("--card-h")).toBe("180px");
  });

  it("never exceeds the row box, so a large zoom saturates instead of overflowing", () => {
    // The measured box is 1200x600: height 600 is the hard bound for one row.
    const h = parseFloat(mountRow({ "0": 1.5 }).style.getPropertyValue("--card-h"));
    expect(h).toBe(225);
    expect(h).toBeLessThanOrEqual(600);
  });

  it("reads the local seat only: another seat's zoom changes nothing", () => {
    expect(mountRow({ "1": 0.6, "2": 1.5 }).style.getPropertyValue("--card-h")).toBe("150px");
  });

  it("ignores the stored zoom while the setting is off", () => {
    usePreferencesStore.setState({ boardZoomGestures: false });
    expect(mountRow({ "0": 0.6 }).style.getPropertyValue("--card-h")).toBe("150px");
  });

  it("never makes a card smaller when zooming in, even where the width bounds the row", () => {
    let previous = 0;
    for (const zoom of [0.6, 0.8, 1, 1.001, 1.1, 1.25, 1.5]) {
      cleanup();
      observers.length = 0;
      const h = parseFloat(mountRow({ "0": zoom }, 6, [600, 300]).style.getPropertyValue("--card-h"));
      expect(h, `zoom ${zoom}`).toBeGreaterThanOrEqual(previous);
      previous = h;
    }
  });

  it.each(["mtga", "classic"] as const)("grows a tapped card (%s rotation) only while its rotated paint box fits the row", (tapRotation) => {
    usePreferencesStore.setState({ tapRotation });
    const radians = ((tapRotation === "mtga" ? 17 : 90) * Math.PI) / 180;
    const painted = (h: number) => h * (5 / 7) * Math.cos(radians) + h * Math.sin(radians);
    const base = parseFloat(mountRow({}, 1, [170, 600], true).style.getPropertyValue("--card-h"));
    cleanup();
    observers.length = 0;
    const zoomed = parseFloat(mountRow({ "0": 1.5 }, 1, [170, 600], true).style.getPropertyValue("--card-h"));
    expect(zoomed).toBeGreaterThanOrEqual(base);
    expect(painted(zoomed)).toBeLessThanOrEqual(Math.max(170, painted(base)) + 0.01);
  });

  it("does not count a narrower rotated paint box as spare layout width (art crop, classic tap)", () => {
    usePreferencesStore.setState({ tapRotation: "classic" });
    for (const zoom of [1, 1.5]) {
      cleanup();
      observers.length = 0;
      const row = mountRow({ "0": zoom }, 2, [300, 600], true, "art_crop");
      const h = parseFloat(row.style.getPropertyValue("--art-crop-h"));
      // Two layout slots plus the gap must stay inside the 300px row at every zoom.
      expect(h * (4 / 3) * 2 + 8, `zoom ${zoom}`).toBeLessThanOrEqual(300.01);
    }
  });

  it("leaves room for attachment peeks when growing past 100%", () => {
    const mountWithAttachments = (zoom: number) => {
      cleanup();
      observers.length = 0;
      vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
      size(1920, 1080);
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      const bear = gameObjectFactory.creature(2, 2).named("Grizzly Bears").onBattlefield().ownedBy(0).withId(101).build();
      const state = gameStateFactory.withPlayers(0, 1).withObjects(bear).priority(0).build();
      useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
      usePreferencesStore.setState({ battlefieldCardDisplay: "full_card", boardZoomBySeat: { "0": zoom } });
      const groups = buildPlayerBattlefieldView(state, 0, false).creatures;
      const attached = groups.map((group) => ({
        ...group,
        representative: { ...group.representative, attachmentIds: [201, 202] },
      }));
      const { container } = render(<div><BattlefieldRow groups={attached} rowType="creatures" /></div>);
      const row = container.querySelector<HTMLElement>("div > div > div")!;
      const target = row.parentElement!;
      act(() => observers.find((candidate) => candidate.targets.has(target))!.deliver(target, 200, 600));
      return parseFloat(row.style.getPropertyValue("--card-h"));
    };
    const base = mountWithAttachments(1);
    const zoomed = mountWithAttachments(1.5);
    // Two attachments peek 44px past the card; the grown card plus peek stays in the 200px row.
    expect(zoomed).toBeGreaterThanOrEqual(base);
    expect(zoomed * (5 / 7) + 44).toBeLessThanOrEqual(Math.max(200, base * (5 / 7) + 44) + 0.01);
  });

  it("keeps wrapped rows inside the box at every zoom with many creatures", () => {
    for (const zoom of [0.6, 1, 1.5]) {
      cleanup();
      const row = mountRow({ "0": zoom }, 6);
      const cardH = parseFloat(row.style.getPropertyValue("--card-h"));
      expect(cardH).toBeGreaterThan(0);
      expect(cardH).toBeLessThanOrEqual(Math.round(150 * zoom));
    }
  });
});
