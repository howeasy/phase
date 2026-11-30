import { act, type ReactNode } from "react";
import type * as Motion from "framer-motion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import { StackEntry } from "../StackEntry.tsx";
import { StackDisplay } from "../StackDisplay.tsx";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import type { StackEntry as StackEntryType, StackEntryDisplay } from "../../../adapter/types.ts";
import {
  buildGameState,
  buildStackEntry,
  copyTargetChoiceWaitingForFactory,
} from "../../../test/factories/gameStateFactory.ts";

const { dispatchActionMock } = vi.hoisted(() => ({ dispatchActionMock: vi.fn() }));

vi.mock("../../../game/dispatch.ts", () => ({ dispatchAction: dispatchActionMock }));
vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "/test-card.png", isLoading: false }),
}));
// The active id is the contract these tests observe; the arcs themselves are
// covered by StackTargetArcs' own suite.
vi.mock("../StackTargetArcs.tsx", () => ({
  StackTargetArcs: ({ activeEntryId }: { activeEntryId: number | null }) => (
    <div data-testid="active-arc" data-active={String(activeEntryId)} />
  ),
}));
vi.mock("framer-motion", async (original) => ({
  ...await original<typeof Motion>(),
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../../flexlayout/DraggableWidget.tsx", () => ({
  DraggableWidget: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const CARD_SIZE = { width: 112, height: 156 };

function trigger(id: number, sourceName: string, controller = 0): StackEntryType {
  return buildStackEntry({
    id,
    source_id: 1000 + id,
    controller,
    kind: {
      type: "TriggeredAbility",
      data: { source_id: 1000 + id, ability: { targets: [] }, source_name: sourceName },
    },
  });
}

function seedStack(...entries: StackEntryType[]) {
  const gameState = buildGameState({ stack: entries });
  act(() => {
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });
  });
}

beforeEach(() => {
  useGameStore.getState().reset();
  useUiStore.setState(useUiStore.getInitialState());
  usePreferencesStore.setState(usePreferencesStore.getInitialState());
  act(() => {
    useMultiplayerStore.setState({
      activePlayerId: 0,
      isSpectator: false,
      playerNames: new Map(),
    });
  });
  dispatchActionMock.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("third target", () => {
  const details: StackEntryDisplay = {
    source_name: "Fireball",
    kind_label: "Spell",
    targets: [
      { target: { Player: 1 }, label: "Grizzly Bears" },
      { target: { Player: 2 }, label: "Llanowar Elves" },
      { target: { Player: 3 }, label: "Serra Angel" },
    ],
  };

  function mount() {
    const entry = buildStackEntry({ id: 50, source_id: 1050, controller: 0 });
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} details={details} />);
  }

  it("shows two chips and a real +N more button that lists every target", () => {
    mount();
    expect(screen.getByText("→ Grizzly Bears")).toBeInTheDocument();
    expect(screen.getByText("→ Llanowar Elves")).toBeInTheDocument();
    expect(screen.queryByText("→ Serra Angel")).toBeNull();

    const more = screen.getByTestId("stack-more-targets");
    expect(more).toHaveTextContent("+1 more");
    expect(more).toHaveAttribute("aria-haspopup", "dialog");
    fireEvent.click(more);

    const dialog = screen.getByRole("dialog", { name: "All targets" });
    expect(within(dialog).getByText("→ Grizzly Bears")).toBeInTheDocument();
    expect(within(dialog).getByText("→ Llanowar Elves")).toBeInTheDocument();
    expect(within(dialog).getByText("→ Serra Angel")).toBeInTheDocument();
    // Surface-only: the button neither inspects nor chooses the card.
    expect(dispatchActionMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
  });

  it("closes the target list on outside click and on Escape", () => {
    mount();
    fireEvent.click(screen.getByTestId("stack-more-targets"));
    expect(screen.getByRole("dialog", { name: "All targets" })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByTestId("stack-more-targets"));
    expect(screen.getByRole("dialog", { name: "All targets" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows no more button when every target already fits", () => {
    const entry = buildStackEntry({ id: 51, source_id: 1051, controller: 0 });
    render(
      <StackEntry
        entry={entry}
        index={0}
        isTop
        cardSize={CARD_SIZE}
        details={{ ...details, targets: details.targets!.slice(0, 2) }}
      />,
    );
    expect(screen.queryByTestId("stack-more-targets")).toBeNull();
    // The hover title stays on the two chips that are drawn.
    expect(screen.getByText("→ Grizzly Bears")).toHaveAttribute("title", "Targeting Grizzly Bears");
  });
});

describe("hidden stack", () => {
  it("collapses to a 44x64 tab that names the count and the entry resolving next", () => {
    // Both real ETB triggers: "When this creature enters, draw a card."
    seedStack(trigger(10, "Elvish Visionary"), trigger(11, "Wall of Omens"));
    render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);

    fireEvent.click(screen.getByTestId("stack-collapse"));
    const tab = screen.getByTestId("stack-collapsed-tab");
    expect(screen.queryByTestId("stack-collapse")).toBeNull();
    expect(document.querySelector("[data-stack-entry]")).toBeNull();
    expect(tab).toHaveClass("w-11", "h-16");
    expect(tab).toHaveTextContent("2");
    expect(tab).toHaveAttribute("aria-label", "Show the stack (2), next: Wall of Omens");
    expect(tab).toHaveAttribute("title", "Show the stack (2), next: Wall of Omens");
    // The visible sliver is the tab's own width, and a right-docked panel
    // leaves the tab flush with the left edge of that sliver.
    expect(tab).toHaveAttribute("data-collapsed-peek", "44");
    expect(tab.className).toContain("left-0");

    fireEvent.click(tab);
    expect(screen.queryByTestId("stack-collapsed-tab")).toBeNull();
  });

  it("puts the tab on the other edge for a left dock", () => {
    usePreferencesStore.setState({ stackDockSide: "left" });
    seedStack(trigger(10, "First Trigger"), trigger(11, "Next Up"));
    render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);

    fireEvent.click(screen.getByTestId("stack-collapse"));
    const tab = screen.getByTestId("stack-collapsed-tab");
    expect(tab.className).toContain("right-0");
    expect(tab.className).not.toContain("left-0");
    expect(tab).toHaveAttribute("data-collapsed-peek", "44");
  });
});

describe("small controls", () => {
  it("gives the two header buttons adjacent 34x44 tap areas without a gap", () => {
    seedStack(trigger(10, "Only Trigger"));
    render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);

    const dock = screen.getByTestId("stack-dock-toggle");
    const collapse = screen.getByTestId("stack-collapse");
    for (const button of [dock, collapse]) {
      expect(button.classList).toContain("w-[34px]");
      expect(button.className).toMatch(/before:h-11/);
      expect(button.className).toMatch(/before:inset-x-0/);
    }
    // No gap between the 34px slots: the hit boxes meet but do not overlap.
    expect(dock.parentElement?.className).not.toMatch(/\bgap-/);
  });

  it("renders ability text and its label at 10px", () => {
    const entry = buildStackEntry({
      id: 52,
      source_id: 1052,
      controller: 0,
      kind: {
        type: "TriggeredAbility",
        data: {
          source_id: 1052,
          ability: { targets: [] },
          source_name: "Bloodghast",
          description: "When this enters, draw a card.",
        },
      },
    });
    render(
      <StackEntry
        entry={entry}
        index={0}
        isTop
        cardSize={CARD_SIZE}
        details={{ source_name: "Bloodghast", kind_label: "Triggered ability", ability_kind: { type: "Triggered" } }}
      />,
    );

    expect(screen.getByText("Triggered ability")).toHaveClass("text-[10px]");
    expect(screen.getByText("When this enters, draw a card.")).toHaveClass("text-[10px]");
  });

  it("gives the yield control a 44px tap area", () => {
    const entry = trigger(53, "Bloodghast");
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} />);
    const yieldButton = screen.getByRole("button", { name: /auto-pass/i });
    expect(yieldButton).toHaveClass("min-h-11", "min-w-11");
  });
});

describe("counts", () => {
  it("stacks X under the repeat count and keeps Next on the other side", () => {
    const entry = buildStackEntry({ id: 54, source_id: 1054, controller: 0 });
    render(
      <StackEntry
        entry={entry}
        index={0}
        isTop
        groupCount={3}
        cardSize={CARD_SIZE}
        details={{
          source_name: "Fireball",
          kind_label: "Spell",
          paid: [{ type: "XValue", data: { value: 5 } }],
        }}
      />,
    );

    const count = screen.getByText("×3");
    const x = screen.getByText("X=5");
    const next = screen.getByText("Next");
    expect(count.className).toContain("-left-1.5");
    expect(count.className).toContain("-top-2");
    expect(x.className).toContain("-left-1.5");
    expect(x.className).toContain("top-[10px]");
    expect(next.className).toContain("-right-1");
  });
});

describe("keyboard", () => {
  const entry = buildStackEntry({ id: 55, source_id: 1055, controller: 0 });
  const details: StackEntryDisplay = { source_name: "Test Spell", kind_label: "Spell" };

  it("is one focusable button that previews on focus and clears on blur", () => {
    const onHoverChange = vi.fn();
    render(
      <StackEntry
        entry={entry}
        index={0}
        isTop
        cardSize={CARD_SIZE}
        details={details}
        onHoverChange={onHoverChange}
      />,
    );
    const row = document.querySelector<HTMLElement>('[data-stack-entry="55"]')!;
    expect(row).toHaveAttribute("role", "button");
    expect(row).toHaveAttribute("tabindex", "0");
    expect(row).toHaveAttribute("aria-label", "Test Spell");

    fireEvent.focus(row);
    expect(useUiStore.getState().inspectedObjectId).toBe(1055);
    expect(onHoverChange).toHaveBeenLastCalledWith(true);

    // The preview clears after the store's short layout-shift grace period.
    vi.useFakeTimers();
    fireEvent.blur(row);
    act(() => vi.runAllTimers());
    vi.useRealTimers();
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
    expect(onHoverChange).toHaveBeenLastCalledWith(false);

    expect(row.className).toMatch(/focus-visible:outline/);
  });

  it("runs the click action on Enter and Space", () => {
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} details={details} />);
    const row = document.querySelector<HTMLElement>('[data-stack-entry="55"]')!;

    act(() => useUiStore.setState({ inspectedObjectId: null }));
    fireEvent.keyDown(row, { key: "Enter" });
    expect(useUiStore.getState().inspectedObjectId).toBe(1055);

    act(() => useUiStore.setState({ inspectedObjectId: null }));
    fireEvent.keyDown(row, { key: " " });
    expect(useUiStore.getState().inspectedObjectId).toBe(1055);
  });

  it("leaves keys pressed on a nested control to that control", () => {
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} details={details} />);
    const tag = screen.getByTestId("stack-controller-name");
    act(() => useUiStore.setState({ inspectedObjectId: null }));
    fireEvent.keyDown(tag, { key: "Enter" });
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
  });
});

describe("tap arrows", () => {
  it("pins the tapped entry until a tap lands elsewhere", () => {
    seedStack(trigger(10, "First"), trigger(11, "Second"), trigger(12, "Third"));
    render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "12");

    const first = document.querySelector<HTMLElement>('[data-stack-entry="10"]')!;
    fireEvent.pointerDown(first, { pointerType: "touch", pointerId: 1, isPrimary: true });
    fireEvent.click(first);
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "10");

    fireEvent.pointerDown(document.body, { pointerType: "touch", pointerId: 2 });
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "12");
  });

  it("keeps choosing a target on tap unchanged", () => {
    const entry = buildStackEntry({
      id: 56,
      source_id: 1056,
      controller: 1,
      kind: { type: "Spell", data: { card_id: 1, actual_mana_spent: 0 } },
    });
    const waitingFor = copyTargetChoiceWaitingForFactory.withData({ valid_targets: [56] }).build();
    const gameState = buildGameState({ stack: [entry], waiting_for: waitingFor });
    act(() => {
      useGameStore.setState({ gameState, waitingFor });
    });
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} />);

    const row = document.querySelector<HTMLElement>('[data-stack-entry="56"]')!;
    fireEvent.pointerDown(row, { pointerType: "touch", pointerId: 3, isPrimary: true });
    fireEvent.click(row);

    expect(dispatchActionMock).toHaveBeenCalledWith({
      type: "ChooseTarget",
      data: { target: { Object: 56 } },
    });
  });

  it("highlights the remaining spell when the hovered one resolves without mouseleave", () => {
    const bolt = buildStackEntry({ id: 10, source_id: 10, controller: 0 });
    const shock = buildStackEntry({ id: 11, source_id: 11, controller: 1 });
    const state = buildGameState({ stack: [bolt, shock], derived: { stack_entry_details: {
      "10": { kind_label: "Spell", source_name: "Lightning Bolt",
        ability_description: "Lightning Bolt deals 3 damage to any target.",
        targets: [{ target: { Player: 1 }, label: "Opponent" }] },
      "11": { kind_label: "Spell", source_name: "Shock",
        ability_description: "Shock deals 2 damage to any target.",
        targets: [{ target: { Player: 0 }, label: "You" }] },
    } } });
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);
    fireEvent.mouseEnter(document.querySelector('[data-stack-entry="10"]')!);
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "10");
    fireEvent.mouseEnter(document.querySelector('[data-stack-entry="11"]')!);
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "11");
    act(() => useGameStore.setState({ gameState: { ...state, stack: [bolt] } }));
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "10");
  });

  it("hands the highlight back when the pinned entry leaves the stack", () => {
    seedStack(trigger(10, "First"), trigger(11, "Second"), trigger(12, "Third"));
    render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);
    const first = document.querySelector<HTMLElement>('[data-stack-entry="10"]')!;
    fireEvent.pointerDown(first, { pointerType: "touch", pointerId: 1, isPrimary: true });
    fireEvent.click(first);
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "10");

    seedStack(trigger(11, "Second"), trigger(12, "Third"));
    expect(screen.getByTestId("active-arc")).toHaveAttribute("data-active", "12");
  });
});

describe("player names", () => {
  const entry = buildStackEntry({ id: 57, source_id: 1057, controller: 1 });

  it("shows a live seat-coloured name tag on every entry instead of an initial badge", () => {
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} />);
    const tag = screen.getByTestId("stack-controller-name");
    expect(tag).toHaveTextContent("Opp 2");
    expect(tag).toHaveAttribute("title", "Opp 2");
    // The round initial badge is gone.
    expect(screen.queryByText("P1")).toBeNull();

    act(() => {
      useMultiplayerStore.setState({ playerNames: new Map([[1, "Alexandria the Bold"]]) });
    });
    expect(screen.getByTestId("stack-controller-name")).toHaveTextContent("Alexandria the Bold");
  });

  it("truncates the line but shows the full name on tapping the tag", () => {
    act(() => {
      useMultiplayerStore.setState({ playerNames: new Map([[1, "Alexandria the Bold"]]) });
    });
    render(<StackEntry entry={entry} index={0} isTop cardSize={CARD_SIZE} />);
    const tag = screen.getByTestId("stack-controller-name");
    expect(tag.className).toContain("truncate");
    expect(tag.className).toContain("max-w-[65%]");

    fireEvent.click(tag);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Alexandria the Bold");
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
    expect(dispatchActionMock).not.toHaveBeenCalled();
  });

  it("labels your own seat You", () => {
    const mine = buildStackEntry({ id: 58, source_id: 1058, controller: 0 });
    render(<StackEntry entry={mine} index={0} isTop cardSize={CARD_SIZE} />);
    expect(screen.getByTestId("stack-controller-name")).toHaveTextContent("You");
  });

  it("steps each covered card past its whole name tag at every card size", () => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const cases = [
      { width: viewport.width, scale: 1 },
      { width: 700, scale: 1 },
      { width: viewport.width, scale: 1.5 },
    ] as const;
    try {
      for (const { width, scale } of cases) {
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
        act(() => {
          usePreferencesStore.setState((state) => ({
            flexLayout: {
              ...state.flexLayout,
              scales: { ...state.flexLayout.scales, stack: scale },
            },
          }));
        });
        seedStack(trigger(10, "First"), trigger(11, "Second"));
        render(<StackDisplay effectiveMultiplayerBoardLayout="focused" />);

        const first = document.querySelector<HTMLElement>('[data-stack-entry="10"]')!;
        const cardHeight = Number.parseFloat(
          first.querySelector<HTMLElement>("img")!.parentElement!.style.height,
        );
        // The tag's own top (10.5% with a 26px floor) plus its 16px line box
        // must end before the next card starts.
        const tagBottom = Math.ceil(Math.max(26, cardHeight * 0.105)) + 16;
        const second = document.querySelector<HTMLElement>('[data-stack-entry="11"]')!;
        expect(Number.parseFloat(second.style.top), `card ${cardHeight}px`).toBeGreaterThanOrEqual(tagBottom);
        cleanup();
      }
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: viewport.width,
      });
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: viewport.height,
      });
      act(() => usePreferencesStore.setState(usePreferencesStore.getInitialState()));
    }
  });
});
