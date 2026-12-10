import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BattlefieldRow, keepHeldOutsets } from "../BattlefieldRow.tsx";
import { creatureHeightDemand, fitBattlefieldLines, getStackCardSize } from "../boardSizing.ts";
import { tapRestOverhangCss } from "../tapGeometry.ts";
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

const creature = (name: string, id: number, power = 2, toughness = 2) =>
  gameObjectFactory.creature(power, toughness).named(name).onBattlefield().ownedBy(0).withId(id);

/** The card height an art-crop creature row `width` wide solves for these permanents; `expand` opens that pile first. */
function rowCardHeight(objects: ReturnType<typeof creature>[], width: number, expand?: string): number {
  vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
  size(1920, 1080);
  const built = objects.map((object) => object.build());
  const state = gameStateFactory.withPlayers(0, 1).withObjects(...built).priority(0).build();
  useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
  usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", tapRotation: "mtga" });
  const groups = buildPlayerBattlefieldView(state, 0, false).creatures;
  const { container, getByRole } = render(<div><BattlefieldRow groups={groups} rowType="creatures" /></div>);
  if (expand) fireEvent.click(getByRole("button", { name: new RegExp(`^Expand ${expand}`) }));
  const row = container.querySelector<HTMLElement>("[data-battlefield-row]")!;
  const observer = observers.find((candidate) => candidate.targets.has(row.parentElement!))!;
  act(() => observer.deliver(row.parentElement!, width));
  expect(row.querySelectorAll("[data-permanent-card]").length).toBeGreaterThan(0);
  const height = parseFloat(row.style.getPropertyValue("--card-h"));
  cleanup();
  observers.length = 0;
  return height;
}

const singles = () => [creature("Savannah Lions", 101, 2, 1), creature("Grizzly Bears", 102), creature("Isamaru, Hound of Konda", 103)];
const elves = (count: number) => Array.from({ length: count }, (_, i) => creature("Llanowar Elves", 201 + i, 1, 1).tapped());
// Art crop at 8 degrees: each tapped face adds 0.0631 of its height and 1px on each side; a staggered pile adds 20px per extra card.
// The 8px gaps close to 2px before any card shrinks, and tapping never makes a card larger than the untapped row draws it.
const solved = (width: number, slots: number, gaps: number, faces: number, scaled = faces, stagger = 0) =>
  Math.min(
    (width - gaps * 2 - stagger - 2 * faces) / (slots * (4 / 3) + 2 * scaled * 0.0631),
    (width - gaps * 8 - stagger) / (slots * (4 / 3)),
  );

describe("BattlefieldRow tilt room", () => {
  it("keeps room for one tilted face in a staggered tapped pile", () => {
    const height = rowCardHeight([...singles(), ...elves(3)], 558);
    expect(height).toBeCloseTo(solved(558, 4, 3, 1, 1, 40), 1);
    // One face's room fits in the gaps: the untapped size.
    expect(height).toBeCloseTo(92.6, 1);
  });

  it("keeps room for one tilted face in a collapsed tapped pile, however many it holds", () => {
    for (const count of [5, 20]) expect(rowCardHeight([...singles(), ...elves(count)], 780)).toBeCloseTo(solved(780, 4, 3, 1), 1);
  });

  it("keeps room for every face of an expanded tapped pile", () => {
    // The open pile keeps its own two 4px gaps; the row's three gaps close to 2px. Half a pixel is kept so the pile cannot wrap.
    expect(rowCardHeight([...singles(), ...elves(3)], 900, "Llanowar Elves")).toBeCloseTo((900 - 3 * 2 - 2 * 4 - 0.5 - 2 * 3) / (6 * (4 / 3) + 2 * 3 * 0.0631), 1);
  });

  it("keeps an expanded pile's own gaps in a wrapped grid", () => {
    // Eight faces at 300px wrap into four lines of two; the open pile's gap in such a line stays 4px when the row's close.
    expect(rowCardHeight([...singles(), ...elves(5)], 300, "Llanowar Elves")).toBeCloseTo((300 - 2 * 2 - 4) / (2 * (4 / 3) + 2 * 2 * 0.0631), 1);
  });

  it("charges no tilt room to an untapped melded card beside a tapped one", () => {
    // Brisela renders 1.4 cards wide and is not tapped; the tapped Grizzly Bears pays for its own face only.
    const brisela = creature("Brisela, Voice of Nightmares", 301, 9, 10).melded([302, 303]);
    expect(rowCardHeight([brisela, creature("Grizzly Bears", 102).tapped()], 400)).toBeCloseTo(solved(400, 2.4, 1, 1), 1);
  });
});

describe("BattlefieldRow tap gaps", () => {
  it("closes the gaps before it shrinks any card", () => {
    // 4 faces, 3 gaps: one tilt takes about 16px of the 18px the gaps can give, two do not fit.
    const untapped = (600 - 24) / (4 * (4 / 3));
    expect(rowCardHeight([...singles(), creature("Elvish Mystic", 104).tapped()], 600)).toBeCloseTo(untapped, 1);
    const two = rowCardHeight([...singles().slice(0, 2), creature("Elvish Mystic", 104).tapped(), creature("Birds of Paradise", 105, 0, 1).tapped()], 600);
    expect(two).toBeLessThan(untapped);
  });
});

describe("BattlefieldRow fixed grid that wraps", () => {
  // Ten faces 100px wide wrap five to a line. At 600px each keeps its tilt's room and still five fit a line; at 560px only four would.
  it.each([[600, ""], [560, "2px"]])("closes its gaps for a tap only when keeping the room would cost a place, at %ipx", (width, gap) => {
    size(1920, 1080);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(75);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
    const names = ["Savannah Lions", "Grizzly Bears", "Isamaru, Hound of Konda", "Elvish Mystic", "Birds of Paradise", "Llanowar Elves", "Serra Angel", "Hill Giant", "Runeclaw Bear"];
    const built = [...names.map((name, i) => creature(name, 101 + i).build()), creature("Gray Ogre", 120).tapped().build()];
    const state = gameStateFactory.withPlayers(0, 1).withObjects(...built).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", tapRotation: "mtga" });
    const { container } = render(<div><BattlefieldRow groups={buildPlayerBattlefieldView(state, 0, false).creatures} rowType="creatures" fixedSize /></div>);
    const row = container.querySelector<HTMLElement>("[data-battlefield-row]")!;
    expect(row.querySelectorAll("[data-permanent-card]")).toHaveLength(10);
    expect(row.style.columnGap).toBe(gap);
  });
});

describe("BattlefieldRow fixed grid with an open pile", () => {
  it("keeps the cards where they are when a card beside an open pile taps and every tilt fits", () => {
    size(1920, 1080);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(75);
    // Nine faces of 111.46px with their tilt room, six 8px gaps and the pile's two of 4px: 1059px. Eight gaps of 8px would be 1067px.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1063);
    const names = ["Savannah Lions", "Grizzly Bears", "Isamaru, Hound of Konda", "Serra Angel", "Hill Giant"];
    const built = [...names.map((name, i) => creature(name, 101 + i).build()), creature("Gray Ogre", 120).build(), ...elves(3).map((elf) => elf.build())];
    const state = gameStateFactory.withPlayers(0, 1).withObjects(...built).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", tapRotation: "mtga" });
    const row_ = (from: typeof state) => <div><BattlefieldRow groups={buildPlayerBattlefieldView(from, 0, false).creatures} rowType="creatures" fixedSize /></div>;
    const { container, getByRole, rerender } = render(row_(state));
    fireEvent.click(getByRole("button", { name: /^Expand Llanowar Elves/ }));
    const row = container.querySelector<HTMLElement>("[data-battlefield-row]")!;
    expect(row.querySelectorAll("[data-permanent-card]")).toHaveLength(9);
    expect(row.style.columnGap).toBe("");
    const tapped = { ...state, objects: { ...state.objects, 120: { ...state.objects[120], tapped: true } } };
    act(() => useGameStore.setState({ gameState: tapped }));
    rerender(row_(tapped));
    expect(row.querySelector('[data-permanent-card="120"]')).not.toBeNull();
    expect(row.style.columnGap, "no gap closed, so no card moved").toBe("");
  });
});

describe("BattlefieldRow quarter-turn room beside an untapped meld", () => {
  it("draws the room of the tapped card, which is what the size solve budgets", () => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(1920, 1080);
    const built = [creature("Brisela, Voice of Nightmares", 301, 9, 10).melded([302, 303]).build(), creature("Grizzly Bears", 102).tapped().build()];
    const state = gameStateFactory.withPlayers(0, 1).withObjects(...built).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", tapRotation: "classic" });
    const { container } = render(<div><BattlefieldRow groups={buildPlayerBattlefieldView(state, 0, false).creatures} rowType="creatures" /></div>);
    const row = container.querySelector<HTMLElement>("[data-battlefield-row]")!;
    const expected = document.createElement("div");
    expected.style.paddingBlock = tapRestOverhangCss("--art-crop", 90, 1).block;
    expect(row.style.paddingBlock).toBe(expected.style.paddingBlock);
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

  it.each(["art_crop", "full_card"] as const)("fits a tapped %s face without falling back to invalid pile dimensions", (display) => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(1920, 1080);
    const bear = creature("Grizzly Bears", 101).tapped().build();
    const state = gameStateFactory.withPlayers(0, 1).withObjects(bear).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: display, tapRotation: "mtga", cardSize: "medium" });
    const { container } = render(<div data-fit-lane>
      <BattlefieldRow groups={buildPlayerBattlefieldView(state, 0, false).creatures} rowType="creatures" fitted
        overflow={<button>Creatures · 1</button>} />
    </div>);
    const lane = container.querySelector<HTMLElement>("[data-fit-lane]")!;
    Object.defineProperties(lane, {
      clientWidth: { configurable: true, value: 500 },
      clientHeight: { configurable: true, value: 200 },
    });
    act(() => {
      for (const observer of observers) if (observer.targets.has(lane)) observer.deliver(lane, 500, 200);
    });
    const row = container.querySelector<HTMLElement>("[data-battlefield-row]")!;
    expect(parseFloat(row.style.getPropertyValue("--card-h"))).toBe(150);
    expect(container.querySelector('[data-row-unit="101"] [data-permanent-card]')).not.toBeNull();
    expect(container.querySelector("button")).toBeNull();
  });

  it("keeps a three-state token family and a singleton inside a 200x140 fitted lane", () => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(1920, 1080);
    const tokens = Array.from({ length: 3 }, (_, index) =>
      creature("Soldier", 201 + index, 1, 1).params({ is_token: true, damage_marked: index }).build());
    const bear = creature("Grizzly Bears", 101).build();
    const state = gameStateFactory.withPlayers(0, 1).withObjects(...tokens, bear).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", tapRotation: "mtga", cardSize: "medium" });
    const { container } = render(<div data-fit-lane>
      <BattlefieldRow groups={buildPlayerBattlefieldView(state, 0, false).creatures} rowType="creatures" fitted
        overflow={<button>Creatures · 4</button>} />
    </div>);
    const lane = container.querySelector<HTMLElement>("[data-fit-lane]")!;
    Object.defineProperties(lane, {
      clientWidth: { configurable: true, value: 200 },
      clientHeight: { configurable: true, value: 140 },
    });
    act(() => {
      for (const observer of observers) if (observer.targets.has(lane)) observer.deliver(lane, 200, 140);
    });
    const row = container.querySelector<HTMLElement>("[data-battlefield-row]")!;
    const faceHeight = parseFloat(row.style.getPropertyValue("--card-h"));
    const family = container.querySelector<HTMLElement>("[data-token-family]")!;
    expect(family.querySelectorAll("[data-row-unit]")).toHaveLength(3);
    expect(container.querySelectorAll("[data-row-unit]")).toHaveLength(4);
    expect(3 * faceHeight * (4 / 3) + 2 * 8).toBeLessThanOrEqual(200);
    expect(2 * faceHeight + 12).toBeLessThanOrEqual(140);
    expect(container.querySelector("button")).toBeNull();
  });

  it("keeps the ordinary row when a token family fits on a line whole", () => {
    vi.stubGlobal("ResizeObserver", MeasuredResizeObserver);
    size(1920, 1080);
    const tokens = Array.from({ length: 3 }, (_, index) =>
      creature("Soldier", 201 + index, 1, 1).params({ is_token: true, damage_marked: index }).build());
    const bear = creature("Grizzly Bears", 101).build();
    const state = gameStateFactory.withPlayers(0, 1).withObjects(...tokens, bear).priority(0).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", tapRotation: "mtga", cardSize: "medium" });
    const { container } = render(<div data-fit-lane>
      <BattlefieldRow groups={buildPlayerBattlefieldView(state, 0, false).creatures} rowType="creatures" fitted
        overflow={<button>Creatures · 4</button>} />
    </div>);
    const lane = container.querySelector<HTMLElement>("[data-fit-lane]")!;
    Object.defineProperties(lane, {
      clientWidth: { configurable: true, value: 1200 },
      clientHeight: { configurable: true, value: 140 },
    });
    act(() => {
      for (const observer of observers) if (observer.targets.has(lane)) observer.deliver(lane, 1200, 140);
    });
    // Only the ordinary row keeps a pixel under its bottom line.
    expect(container.querySelector<HTMLElement>("[data-battlefield-row]")!.style.paddingBottom).toBe("1px");
    expect(container.querySelector("[data-token-family]")!.querySelectorAll("[data-row-unit]")).toHaveLength(3);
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
