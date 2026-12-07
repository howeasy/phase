import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BattlefieldRow, keepHeldOutsets } from "../BattlefieldRow.tsx";
import { creatureHeightDemand, fitBattlefieldLines, getStackCardSize } from "../boardSizing.ts";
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
  deliver(target: Element, width = 1200, height = 600) {
    this.callback([{
      target, contentRect: new DOMRect(0, 0, width, height),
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

// Layout probes, not rules scenarios. The only mocked input is browser sizing.
describe("BattlefieldRow responsive ceiling", () => {
  it.each([false, true])("grows the existing row without changing its split=%s floor", (splitOverview) => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(1920, 1080);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const bear = gameObjectFactory.creature(2, 2).named("Grizzly Bears").onBattlefield().ownedBy(0).withId(101).build();
    const state = gameStateFactory.withPlayers(0, 1).withObjects(bear).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "full_card" });
    const groups = buildPlayerBattlefieldView(state, 0, false).creatures;
    const { container } = render(<div><BattlefieldRow groups={groups} rowType="creatures" splitOverview={splitOverview} /></div>);
    const row = container.querySelector<HTMLElement>("div > div > div");
    expect(row).not.toBeNull();
    expect(container.querySelector('[data-object-id="101"]')).not.toBeNull();
    const target = row!.parentElement!;
    const observer = observers.find((candidate) => candidate.targets.has(target));
    expect(observer).toBeDefined();
    act(() => observer!.deliver(target));
    expect(row!.style.getPropertyValue("--card-h")).toBe("150px");
    act(() => { size(2560, 1440); window.dispatchEvent(new Event("resize")); });
    expect(row!.style.getPropertyValue("--card-h")).toBe("200px");
    act(() => { size(3840, 2160); document.dispatchEvent(new Event("visibilitychange")); });
    expect(row!.style.getPropertyValue("--card-h")).toBe("300px");
    for (const cardSize of ["small", "medium", "large"] as const) {
      act(() => usePreferencesStore.setState({ cardSize }));
      expect(row!.style.getPropertyValue("--card-h")).toBe("300px");
    }
    act(() => { size(844, 390); window.dispatchEvent(new Event("resize")); });
    expect(row!.style.getPropertyValue("--card-h")).toBe("90px");
  });

  it.each(["paddingTop", "paddingBottom"] as const)("reserves %s attack room without shrinking faces when both fit", (padding) => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(1920, 1080);
    const bear = gameObjectFactory.creature(2, 2).named("Grizzly Bears").onBattlefield().ownedBy(0).withId(101).build();
    const state = gameStateFactory.withPlayers(0, 1).withObjects(bear).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "full_card" });
    const groups = buildPlayerBattlefieldView(state, 0, false).creatures;
    const { container } = render(<div style={{ [padding]: 52 }}>
      <BattlefieldRow groups={groups} rowType="creatures" />
    </div>);
    const row = container.querySelector<HTMLElement>("div > div > div")!;
    const target = row.parentElement!;
    const observer = observers.find(candidate => candidate.targets.has(target))!;
    // Content height excludes the lane's 52px of attack clearance.
    act(() => observer.deliver(target, 1200, 150));
    expect(row.style.getPropertyValue("--card-h")).toBe("150px");
    act(() => observer.deliver(target, 1200, 98));
    expect(row.style.getPropertyValue("--card-h")).toBe("98px");
    expect(parseFloat(row.style.getPropertyValue("--card-h")) + 52).toBe(150);
  });
});

describe("stack reference face", () => {
  it("scales after rounding the shipped face, including fractional viewport scales", () => {
    expect(getStackCardSize(1)).toMatchObject({ width: 240, height: 335 });
    expect(getStackCardSize(2)).toMatchObject({ width: 204, height: 285 });
    expect(getStackCardSize(1, 2080 / 1080)).toMatchObject({ width: 462, height: 645 });
    expect(getStackCardSize(1, 2)).toMatchObject({ width: 480, height: 670 });
  });
});

describe("measured creature fitting", () => {
  it("keeps tall groups together instead of averaging their height across lines", () => {
    const items = [.25, 1, 1].map(heightFactor => ({
      heightFactor, widthFactor: 1, extraHeight: 0, extraWidth: 0,
    }));
    expect(fitBattlefieldLines(items, 168, 112, 80, 80, 8, 12))
      .toEqual({ height: 80, paintedHeight: 112, ends: [1, 3] });
  });

  it("counts stagger, decorations and combat clearance against both dimensions", () => {
    const pile = [{ widthFactor: 1, heightFactor: 1, extraWidth: 20, extraHeight: 30 }];
    expect(fitBattlefieldLines(pile, 51, 62, 100, 32, 8, 12)).toBeNull();
    expect(fitBattlefieldLines(pile, 52, 61, 100, 32, 8, 12)).toBeNull();
    expect(fitBattlefieldLines(pile, 52, 62, 100, 32, 8, 12)?.height).toBe(32);
  });

  it("keeps an unconstrained face at its requested size", () => {
    const face = [{ widthFactor: 4 / 3, heightFactor: 1, extraWidth: 0, extraHeight: 30 }];
    expect(fitBattlefieldLines(face, 1000, 500, 150, 32, 8, 12))
      .toEqual({ height: 150, paintedHeight: 180, ends: [1] });
  });

  it.each([false, true])("makes opponent demand monotonic for split=%s", (splitOverview) => {
    const heights = [.8, 1, 1.25].map(preference =>
      creatureHeightDemand(150, preference, { opponent: true, splitOverview }));
    expect(heights).toEqual(splitOverview ? [150, 187.5, 234.375] : [150, 150, 187.5]);
  });

  it.each([3, 4, 8])("fits %i-seat opponent creatures, then offers one pile when the lane contracts", (seats) => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(2560, 1440);
    const creatures = Array.from({ length: 8 }, (_, index) =>
      gameObjectFactory.creature(2, 2).named(`Layout-only non-card ${index}`)
        .onBattlefield().ownedBy(1).withId(101 + index).build());
    const state = gameStateFactory.withPlayers(...Array.from({ length: seats }, (_, index) => index))
      .withObjects(...creatures).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "full_card", tapRotation: "mtga", cardSize: "medium" });
    const groups = buildPlayerBattlefieldView(state, 1, false).creatures;
    const { container } = render(<div data-fit-lane>
      <BattlefieldRow groups={groups} rowType="creatures" fitted opponentCards splitOverview
        overflow={<button>Creatures · 8</button>} />
    </div>);
    const lane = container.querySelector<HTMLElement>("[data-fit-lane]")!;
    let box = new DOMRect(0, 0, 1200, 500);
    vi.spyOn(lane, "getBoundingClientRect").mockImplementation(() => box);
    Object.defineProperties(lane, {
      clientHeight: { configurable: true, get: () => box.height },
      clientWidth: { configurable: true, get: () => box.width },
    });
    const deliver = () => act(() => {
      for (const observer of observers) if (observer.targets.has(lane)) observer.deliver(lane);
    });
    deliver();
    const row = container.querySelector<HTMLElement>("[data-opponent-cards]")!;
    expect(parseFloat(row.style.getPropertyValue("--card-h"))).toBeGreaterThan(100);
    expect(container.querySelectorAll("[data-row-unit]")).toHaveLength(8);
    expect(container.querySelector("button")).toBeNull();
    box = new DOMRect(0, 0, 120, 90);
    deliver();
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelector("button")?.textContent).toBe("Creatures · 8");
    box = new DOMRect(0, 0, 1200, 500);
    deliver();
    expect(container.querySelectorAll("[data-row-unit]")).toHaveLength(8);
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("resting creature decoration measurements", () => {
  const rest = { left: 0, right: 2, top: 4, bottom: 0 };
  const lifted = { left: 6, right: 14, top: 22, bottom: 8 };

  it("holds the resting outsets under the pointer without freezing other groups", () => {
    const settled = keepHeldOutsets(new Map([[1, rest], [2, rest]]), new Map([[1, lifted], [2, lifted]]), new Set([1]));
    expect(settled.get(1)).toEqual(rest);
    expect(settled.get(2)).toEqual(lifted);
  });

  it("does not add hover paint to a previously undecorated group", () => {
    expect(keepHeldOutsets(new Map(), new Map([[1, lifted]]), new Set([1])).has(1)).toBe(false);
  });

  it("measures normally after the pointer leaves", () => {
    expect(keepHeldOutsets(new Map([[1, rest]]), new Map([[1, lifted]]), new Set()).get(1)).toEqual(lifted);
  });
});
