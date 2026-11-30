import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject } from "../../../adapter/types.ts";
import { GameCardPreview } from "../../card/GameCardPreview.tsx";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameObjectWithCoreTypes, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers, buildPriorityWaitingFor } from "../../../test/factories/gameStateFactory.ts";
import { groupByName, type GroupedPermanent as GroupedPermanentType } from "../../../viewmodel/battlefieldProps.ts";
import { BattlefieldZoneOverflow } from "../BattlefieldZoneOverflow.tsx";
import { BoardInteractionContext } from "../BoardInteractionContext.tsx";

vi.mock("../../card/CardImage.tsx", () => ({
  CardImage: ({ cardName }: { cardName: string }) => (
    <div aria-label={cardName} style={{ height: "var(--card-h)", width: "var(--card-w)" }} />
  ),
}));

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "card.png", isLoading: false, isRotated: false, isFlip: false }),
}));

vi.mock("../../../hooks/useEngineCardData.ts", () => ({
  useEngineCardData: () => null,
  useLocalizedCardName: (name: string | null) => name,
  useCardParseDetails: () => null,
  useCardRulings: () => [],
}));

function makeObject(id: number, coreTypes: string[] = ["Land"]): GameObject {
  return buildGameObjectWithCoreTypes(coreTypes, {
    id,
    card_id: id,
    zone: "Battlefield",
    name: `Permanent ${id}`,
    timestamp: id,
    entered_battlefield_turn: null,
    available_mana_pips: [{ type: "Color", data: "Green" }],
  });
}

function makeState(objects: Record<string, GameObject>) {
  const permanents = Object.values(objects);
  return buildGameState({
    players: buildPlayers([0]),
    objects,
    battlefield: permanents.map((object) => object.id),
    exile: [],
    stack: [],
    waiting_for: buildPriorityWaitingFor(),
  });
}

function makeGroups(count: number): GroupedPermanentType[] {
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    return {
      name: `Permanent ${id}`,
      ids: [id],
      count: 1,
      representative: {} as GroupedPermanentType["representative"],
      isUnboundedPile: false,
    };
  });
}

function makeCreature(id: number, power = 2, toughness = 2): GameObject {
  return { ...makeObject(id, ["Creature"]), power, toughness };
}

function renderOverflow(options: {
  groups?: GroupedPermanentType[];
  includePreview?: boolean;
  objects?: Record<string, GameObject>;
  activatableObjectIds?: Set<number>;
  boardChoiceObjectIds?: Set<number>;
  selectableSacrificeObjectIds?: Set<number>;
  validTargetObjectIds?: Set<number>;
  committedAttackerIds?: Set<number>;
  zone?: "lands" | "support" | "creatures";
  opponent?: boolean;
  splitOverview?: boolean;
  /** Tile-oriented tests force the explicit mode; the measured-fit tests pass
   *  "auto" and drive the pane geometry themselves. */
  collapseMode?: "auto" | "on" | "off";
} = {}) {
  const groups = options.groups ?? makeGroups(9);
  const objects = options.objects ?? buildObjectMap(
    ...groups.flatMap((group) => group.ids).map((id) => makeObject(id)),
  );
  const collapseMode = options.collapseMode ?? "on";
  usePreferencesStore.setState({ collapseLands: collapseMode, collapseSupport: collapseMode });
  useGameStore.setState({ gameState: makeState(objects) });
  return render(
    <BoardInteractionContext.Provider
      value={{
        activatableObjectIds: options.activatableObjectIds ?? new Set(),
        blockableAttackerIds: new Set(),
        boardChoiceObjectIds: options.boardChoiceObjectIds ?? new Set(),
        committedAttackerIds: options.committedAttackerIds ?? new Set(),
        committedBlockerIds: new Set(),
        incomingAttackerCounts: new Map(),
        manaTappableObjectIds: new Set([1]),
        selectableSacrificeObjectIds: options.selectableSacrificeObjectIds ?? new Set(),
        selectableManaCostCreatureIds: new Set(),
        showActivationRings: true,
        undoableTapObjectIds: new Set(),
        validAttackerIds: new Set(),
        validTargetObjectIds: options.validTargetObjectIds ?? new Set(),
      }}
    >
      <BattlefieldZoneOverflow
        groups={groups}
        zone={options.zone ?? "lands"}
        opponent={options.opponent}
        splitOverview={options.splitOverview}
        side="left"
      />
      {options.includePreview ? <GameCardPreview /> : null}
    </BoardInteractionContext.Provider>,
  );
}

describe("BattlefieldZoneOverflow", () => {
  beforeEach(() => {
    // BattlefieldRow instantiates a ResizeObserver for the creatures row; jsdom
    // has no implementation, so a no-op stub keeps inline creature renders alive.
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    window.matchMedia = ((query: string) => ({
      matches: query === "(hover: hover)" || query === "(any-hover: hover)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    usePreferencesStore.setState({ cardPreviewMode: "follow", cardPreviewHoverDelayMs: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    useGameStore.setState({ gameState: null, spellCosts: {} });
    useUiStore.setState({ inspectedObjectId: null, inspectedFaceIndex: 0, previewSticky: false });
    usePreferencesStore.setState({ collapseLands: "auto", collapseSupport: "auto" });
  });

  it("a split land can grow with demand but cannot shrink below the pane's shipped front", () => {
    const { cardSize, battlefieldCardDisplay } = usePreferencesStore.getState();
    try {
      usePreferencesStore.setState({ cardSize: "small", battlefieldCardDisplay: "art_crop" });
      const { container } = renderOverflow({
        groups: makeGroups(1), opponent: true, splitOverview: true, collapseMode: "auto",
      });
      vi.spyOn(container.querySelector("[data-row-ruler]")!, "getBoundingClientRect")
        .mockReturnValue(new DOMRect(0, 0, 100, 85));
      Object.defineProperties(container, { clientWidth: { configurable: true, value: 400 }, clientHeight: { value: 200 } });
      act(() => { window.dispatchEvent(new Event("resize")); });
      const width = () => Number.parseFloat(container.querySelector<HTMLElement>('[style*="--art-crop-w:"]')!.style.getPropertyValue("--art-crop-w"));
      expect(width()).toBeCloseTo(100);
      act(() => usePreferencesStore.getState().setCardSize("medium"));
      expect(width()).toBeCloseTo(125);
      act(() => usePreferencesStore.getState().setCardSize("large"));
      expect(width()).toBeCloseTo(156.25);
      Object.defineProperty(container, "clientWidth", { value: 105 });
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect(width()).toBeGreaterThanOrEqual(100);
      expect(width()).toBeLessThanOrEqual(105);
    } finally {
      cleanup();
      usePreferencesStore.setState({ cardSize, battlefieldCardDisplay });
    }
  });

  it("collapses crowded zones into a summary tile with animation anchor ids", () => {
    const { container } = renderOverflow();

    const summary = screen.getByRole("button", { name: /open lands drawer/i });
    expect(summary).toBeInTheDocument();
    expect(container.querySelector('[data-grouped-ids~="9"]')).toBe(summary);
  });

  it("sizes a split summary tile from the pane, not a fixed minimum width", () => {
    renderOverflow({ groups: makeGroups(9), opponent: true, splitOverview: true });

    const tile = screen.getByRole("button", { name: /open lands drawer/i });
    expect(tile.className).toContain("min-w-0");
    expect(tile.className).toContain("w-full");
    expect(tile.className).not.toContain("min-w-[6.5rem]");
    expect(tile.parentElement?.className).toContain("w-full");
    expect(tile.parentElement?.className).toContain("max-w-[9rem]");
  });

  /** Drive the row's measured lane: the ruler is the natural face and the
   *  test container is the pane whose width/height the row measures. */
  function measurePane(
    container: HTMLElement,
    pane: { width: number; height: number },
    face = { width: 100, height: 100 },
  ) {
    vi.spyOn(container.querySelector("[data-row-ruler]")!, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, face.width, face.height));
    Object.defineProperties(container, {
      clientWidth: { configurable: true, value: pane.width },
      clientHeight: { configurable: true, value: pane.height },
    });
    act(() => { window.dispatchEvent(new Event("resize")); });
  }

  it("keeps a land row inline while the measured pane fits, however many stacks it holds", () => {
    // The old Auto behaviour collapsed at eight distinct stacks. Measurement
    // now decides: nine stacks fit a wide pane at their natural face, so the
    // row stays and the summary tile never appears.
    const { container } = renderOverflow({ groups: makeGroups(9), collapseMode: "auto" });
    measurePane(container, { width: 1800, height: 400 });

    expect(screen.queryByRole("button", { name: /open lands drawer/i })).toBeNull();
    expect(container.querySelectorAll("[data-permanent-card]").length).toBeGreaterThan(0);
  });

  it("collapses by measured fit when the pane cannot hold the row at its shrink floor", () => {
    const { container } = renderOverflow({ groups: makeGroups(9), collapseMode: "auto" });
    // 40px cannot hold one 100px face even shrunk to auto's 45% floor
    // (0.45 × 100 × 1.176 ≈ 53px wide).
    measurePane(container, { width: 40, height: 400 });

    expect(screen.getByRole("button", { name: /open lands drawer/i })).toBeInTheDocument();
  });

  it("keeps explicit On and Off working over the measured row", () => {
    const { container } = renderOverflow({ groups: makeGroups(2), collapseMode: "auto" });
    measurePane(container, { width: 900, height: 300 });
    expect(screen.queryByRole("button", { name: /open lands drawer/i })).toBeNull();

    act(() => usePreferencesStore.setState({ collapseLands: "on" }));
    expect(screen.getByRole("button", { name: /open lands drawer/i })).toBeInTheDocument();

    act(() => usePreferencesStore.setState({ collapseLands: "off" }));
    // The row remounts for the explicit mode; measure it again before judging.
    measurePane(container, { width: 900, height: 300 });
    expect(screen.queryByRole("button", { name: /open lands drawer/i })).toBeNull();
  });

  it("keeps the row under explicit Off when it only fits below Auto's floor", () => {
    const { container } = renderOverflow({ groups: makeGroups(1), collapseMode: "auto" });
    // One face needs ~53px at auto's 45% floor, but ~24px at Off's 20% floor.
    measurePane(container, { width: 40, height: 300 });
    expect(screen.getByRole("button", { name: /open lands drawer/i })).toBeInTheDocument();

    act(() => usePreferencesStore.setState({ collapseLands: "off" }));
    measurePane(container, { width: 40, height: 300 });
    expect(screen.queryByRole("button", { name: /open lands drawer/i })).toBeNull();
    expect(container.querySelector("[data-permanent-card]")).not.toBeNull();
  });

  it("summarizes available land mana with counted pips", () => {
    renderOverflow();

    // Pill shows the untapped count and a "×" multiplier in separate spans.
    expect(screen.getByText("×")).toBeInTheDocument();
    expect(screen.getAllByAltText("G").length).toBeGreaterThanOrEqual(2);
    // Tooltip now reports tapped-vs-untapped availability (all 9 untapped here).
    expect(screen.getByText("9 of 9 untapped")).toBeInTheDocument();
  });

  it("opens and closes the drawer from the summary tile", () => {
    renderOverflow();

    fireEvent.click(screen.getByRole("button", { name: /open lands drawer/i }));
    expect(screen.getByRole("dialog", { name: /lands/i })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[1]);
    expect(screen.queryByRole("dialog", { name: /lands/i })).not.toBeInTheDocument();
  });

  it("releases the scroll lock and does not reopen when the mode stops collapsing", () => {
    const groups = makeGroups(9);
    const before = document.body.style.overflow;
    usePreferencesStore.setState({ collapseSupport: "on" });
    useGameStore.setState({ gameState: makeState(buildObjectMap(...groups.map((g) => makeObject(g.ids[0])))) });
    render(<BattlefieldZoneOverflow groups={groups} zone="support" side="right" />);
    fireEvent.click(screen.getByRole("button", { name: /open support drawer/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("hidden");

    act(() => usePreferencesStore.setState({ collapseSupport: "off" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe(before);

    act(() => usePreferencesStore.setState({ collapseSupport: "on" }));
    expect(screen.getByRole("button", { name: /open support drawer/i })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("surfaces action badges from board interaction state", () => {
    renderOverflow({ validTargetObjectIds: new Set([2]) });

    expect(screen.getByText(/target 1/i)).toBeInTheDocument();
    expect(screen.getByText(/mana 1/i)).toBeInTheDocument();
  });

  // V24 — this component is the SECOND consumer of the affordance pair this PR
  // re-plumbs (`:378`/`:382` destructured from `useBoardInteractionState()`,
  // read at `:407`/`:410`), and its `activatableObjectIds` read was unaudited:
  // the sibling `manaTappableObjectIds` read is already load-bearing (the stub
  // seeds `new Set([1])` and the badge test above asserts `/mana 1/i`), but the
  // activatable read could be DELETED with the whole board suite still green.
  // QUOTED (plan §7.0, the two arms of one recipe — the sibling is the control
  // that makes the silent arm readable):
  //   `R8BZO[mutant-DELETE-activatable-read@407]  Tests 130 passed (130) `
  //   `R8BZO[mutant-DELETE-mana-read@410] Tests 1 failed | 129 passed (130) `
  // MEASURED (drop side — the `:407` read deleted): `Unable to find an element
  //   with the text: /^act 2$/i`.
  // MEASURED (always side — `activatable++` made unconditional, i.e. count the
  //   whole group instead of the set): `act 9` renders and the anchored matcher
  //   fails. The count is asserted against the SEEDED SET, never the group size,
  //   which is what makes "count everything" visible.
  it("counts only the activatable ids the board published, not the whole group", () => {
    renderOverflow({ activatableObjectIds: new Set([2, 5]) });

    expect(screen.getByText(/^act 2$/i)).toBeInTheDocument();
  });

  it("surfaces hidden board-choice permanents as interactive", () => {
    renderOverflow({ boardChoiceObjectIds: new Set([2]) });

    const summary = screen.getByRole("button", { name: /open lands drawer/i });
    expect(screen.getByText(/pick 1/i)).toBeInTheDocument();
    expect(summary.className).toContain("border-cyan-300");
  });

  it("uses the shared battlefield hover preview inside the drawer", () => {
    renderOverflow({ includePreview: true });

    fireEvent.click(screen.getByRole("button", { name: /open lands drawer/i }));
    const drawerCard = document.querySelector('[data-object-id="1"]');
    expect(drawerCard).not.toBeNull();

    fireEvent.pointerEnter(drawerCard as Element, { pointerType: "mouse" });

    expect(useUiStore.getState().inspectedObjectId).toBe(1);
    expect(screen.getAllByAltText("Permanent 1").length).toBeGreaterThan(0);
  });

  it("keeps a mouse hover nonblocking at phone width", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
    renderOverflow({ includePreview: true });

    fireEvent.click(screen.getByRole("button", { name: /open lands drawer/i }));
    const drawerCard = document.querySelector('[data-object-id="1"]');
    expect(drawerCard).not.toBeNull();

    fireEvent.pointerEnter(drawerCard as Element, { pointerType: "mouse" });
    fireEvent.mouseMove(drawerCard as Element, { clientX: 24, clientY: 24 });

    expect(useUiStore.getState().inspectedObjectId).toBe(1);
    expect(document.querySelector("[data-card-preview]")).toHaveClass("pointer-events-none");
  });

  it("opens the mobile preview from long-press when hover is disabled", () => {
    vi.useFakeTimers();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
    renderOverflow({ includePreview: true });

    fireEvent.click(screen.getByRole("button", { name: /open lands drawer/i }));
    const drawerCard = document.querySelector('[data-object-id="1"]');
    expect(drawerCard).not.toBeNull();

    fireEvent.pointerDown(drawerCard as Element, {
      button: 0,
      clientX: 10,
      clientY: 10,
      isPrimary: true,
      pointerId: 1,
      pointerType: "touch",
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(useUiStore.getState().inspectedObjectId).toBe(1);
    expect(screen.getAllByAltText("Permanent 1").length).toBeGreaterThan(0);
  });

  describe("creatures zone", () => {
    function renderCreatures(count: number, extra: { power?: number; toughness?: number } = {}) {
      const groups = makeGroups(count);
      const objects = Object.fromEntries(
        groups.flatMap((group) => group.ids).map((id) => [id, makeCreature(id, extra.power, extra.toughness)]),
      );
      return renderOverflow({ groups, objects, zone: "creatures" });
    }

    it("uses the allocated lane, honors demand on resize, and never shrinks a sparse opponent for Small", () => {
      const previous = usePreferencesStore.getState().cardSize;
      const { container } = renderCreatures(1);
      const ruler = container.querySelector<HTMLElement>("[data-row-ruler]")!;
      vi.spyOn(ruler, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 150, 100));
      Object.defineProperties(container, {
        clientWidth: { configurable: true, value: 800 },
        clientHeight: { configurable: true, value: 320 },
      });
      const height = () => container.querySelector<HTMLElement>('[style*="--card-h:"]')?.style.getPropertyValue("--card-h");
      try {
        act(() => { window.dispatchEvent(new Event("resize")); });
        for (const [setting, px] of [["small", 120], ["medium", 150], ["large", 187.5]] as const) {
          act(() => usePreferencesStore.getState().setCardSize(setting));
          expect(height()).toBe(`${px}px`);
        }
        act(() => {
          Object.defineProperty(window, "innerWidth", { configurable: true, value: 2560 });
          Object.defineProperty(window, "innerHeight", { configurable: true, value: 1440 });
          window.dispatchEvent(new Event("resize"));
        });
        // Under the 250px demand: this 320px lane also holds room for a tap and
        // an attack step, so neither one resizes the row.
        expect(parseFloat(height()!)).toBeCloseTo(215.4, 0);
        cleanup();
        act(() => usePreferencesStore.getState().setCardSize("small"));
        const opp = renderOverflow({ zone: "creatures", groups: makeGroups(1), opponent: true }).container;
        vi.spyOn(opp.querySelector("[data-row-ruler]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 80));
        Object.defineProperties(opp, { clientWidth: { value: 800 }, clientHeight: { value: 320 } });
        act(() => { window.dispatchEvent(new Event("resize")); });
        expect(opp.querySelector<HTMLElement>('[style*="--card-h:"]')?.style.getPropertyValue("--card-h")).toBe("200px");
      } finally {
        act(() => usePreferencesStore.getState().setCardSize(previous));
      }
    });

    it.each([
      { width: 3512, height: 231, gutter: 52, splitOverview: false, viewport: [3840, 2080], face: 149.3 },
      { width: 680, height: 231, gutter: 52, splitOverview: true, viewport: [3840, 2080], face: 149.3 },
      { width: 360, height: 90, gutter: 16, splitOverview: false, viewport: [844, 390], face: 62.1 },
    ])("fits the three staggered faces in a $width×$height opponent lane", async ({ width, height, gutter, splitOverview, viewport, face }) => {
      Object.defineProperties(window, { innerWidth: { configurable: true, value: viewport[0] }, innerHeight: { configurable: true, value: viewport[1] } });
      const objects = [1, 2, 3].map(id => ({ ...makeCreature(id, 6, 6), name: "Colossal Dreadmaw" }));
      const groups = groupByName(objects, undefined, undefined, undefined, false);
      const { container } = renderOverflow({ zone: "creatures", opponent: true, splitOverview, groups, objects: buildObjectMap(...objects) });
      container.style.paddingBottom = `${gutter}px`;
      Object.defineProperties(container, { clientWidth: { value: width }, clientHeight: { value: height } });
      vi.spyOn(container.querySelector("[data-row-ruler]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 308, 231));
      const h = height - gutter;
      const w = h * 4 / 3;
      // During a shared-layout move the faces can still be painted at their
      // previous position. The group's count button is already at rest.
      const badge = screen.getByRole("button", { name: /expand colossal dreadmaw/i });
      vi.spyOn(badge.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, w + 40, h));
      vi.spyOn(badge, "getBoundingClientRect").mockReturnValue(new DOMRect(4, 4, 20, 20));
      container.querySelectorAll("[data-permanent-card]").forEach((face, i) => {
        vi.spyOn(face, "getBoundingClientRect").mockReturnValue(new DOMRect(i * 20, 100, w, h));
      });
      await act(async () => {
        window.dispatchEvent(new Event("resize"));
        badge.parentElement!.setAttribute("data-tap-angle", "0");
      });
      expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(3);
      expect(screen.queryByRole("button", { name: /open creatures drawer/i })).toBeNull();
      // Smaller than the lane: the row holds room for a tap and an attack step.
      expect(parseFloat(container.querySelector<HTMLElement>('[style*="--art-crop-h:"]')!.style.getPropertyValue("--art-crop-h"))).toBeCloseTo(face, 0);
    });

    it("resamples the local ceiling on return without a resize notification or game update", () => {
      const { container } = renderCreatures(2);
      Object.defineProperties(container, { clientWidth: { value: 2000 }, clientHeight: { value: 450 } });
      vi.spyOn(container.querySelector("[data-row-ruler]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 150));
      const resizeTo = (width: number, height: number) => Object.defineProperties(window, {
        innerWidth: { configurable: true, value: width }, innerHeight: { configurable: true, value: height },
      });
      const h = () => container.querySelector<HTMLElement>('[style*="--card-h:"]')?.style.getPropertyValue("--card-h");
      resizeTo(2560, 1400);
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect(h()).toBe("194px");
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      try {
        for (const [width, height, expected] of [[3840, 2080, 289], [2560, 1400, 194]]) {
          resizeTo(width, height);
          act(() => { document.dispatchEvent(new Event("visibilitychange")); });
          expect(h()).toBe(`${expected}px`);
        }
      } finally {
        hidden.mockRestore();
      }
    });

    it("keeps an interactive front and all drawer targets when a split pane really is crowded", () => {
      const { container } = renderOverflow({ zone: "creatures", opponent: true, splitOverview: true, groups: makeGroups(8) });
      Object.defineProperties(container, { clientWidth: { value: 180 }, clientHeight: { value: 80 } });
      vi.spyOn(container.querySelector("[data-row-ruler]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 75));
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect(container.querySelector('[data-permanent-card="1"]')).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /open creatures drawer/i }));
      expect(screen.getByRole("dialog").querySelectorAll("[data-permanent-card]")).toHaveLength(8);
    });

    it("opens every target in a too-small lane and restores the inline fronts when space returns", () => {
      const { container } = renderCreatures(3);
      vi.spyOn(container.querySelector("[data-row-ruler]")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 75));
      Object.defineProperties(container, {
        clientWidth: { configurable: true, value: 100 }, clientHeight: { value: 95 },
      });
      act(() => { window.dispatchEvent(new Event("resize")); });
      const launcher = screen.getByRole("button", { name: /open creatures drawer/i });
      expect(launcher).toHaveAttribute("data-grouped-ids", "1 2 3");
      fireEvent.click(launcher);
      expect(screen.getByRole("dialog").querySelector('[data-permanent-card="3"]')).not.toBeNull();
      Object.defineProperty(container, "clientWidth", { value: 900 });
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(3);
    });

    it("shows expanded members without a scroll container and regroups them", () => {
      const ids = Array.from({ length: 50 }, (_, i) => i + 1);
      const swarm = { ...makeGroups(1)[0], ids, count: ids.length, tokenFamily: "Soldier" };
      const { container } = renderOverflow({ groups: [swarm], zone: "creatures" });
      const expand = () => screen.getByRole("button", { name: /expand permanent 1 group/i });
      fireEvent.click(expand());
      expect(container.querySelector('[data-object-id="50"]')).toBeInTheDocument();
      expect(container.querySelector(".overflow-y-auto")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /regroup duplicate creature groups/i }));
      expect(expand()).toHaveTextContent("×50");
    });

    it("keeps separate state stacks on one token base and fans a small stack without a choice pending", () => {
      const tokens = Array.from({ length: 5 }, (_, i) => ({
        ...makeCreature(i + 1), card_id: 0, name: "Soldier", is_token: true, tapped: i >= 2,
      }));
      // An unrelated permanent entered between the ready and tapped stacks.
      const objects = [...tokens.slice(0, 2), makeCreature(6), ...tokens.slice(2)];
      const groups = groupByName(objects, undefined, undefined, undefined, false);
      const { container } = renderOverflow({ groups, zone: "creatures", objects: buildObjectMap(...objects) });
      const base = container.querySelector("[data-token-family]")!;
      expect(base.querySelector('[data-grouped-ids="1 2"]')).toBeInTheDocument();
      expect(base.querySelector('[data-grouped-ids="3 4 5"]')).toBeInTheDocument();
      expect(base.querySelector('[data-object-id="6"]')).toBeNull();
      const fan = screen.getAllByRole("button", { name: "Fan out Soldier" })[0];
      fireEvent.click(fan);
      expect(screen.getByRole("dialog").querySelector('[data-fan-member="2"]')).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(fan).toHaveFocus();
    });

    it("keeps a moderate creature count inline (no count-based collapse)", () => {
      // Creatures are never pre-collapsed from a stack count; only measured fit
      // or the explicit mode can trade the row for the drawer.
      renderCreatures(9);
      expect(screen.queryByRole("button", { name: /open creatures drawer/i })).not.toBeInTheDocument();
    });
  });
});
