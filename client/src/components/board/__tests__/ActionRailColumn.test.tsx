/**
 * Layout B ("Buttons first"): the desktop corner is one 300px column holding
 * the command cards, the tool bar, the message panel and the action buttons —
 * in that order from the top — with the primary button as the last, full-width
 * row.
 *
 * The mock-up is `corner-rework-mockup.html`, version B. These assertions cover
 * the arrangement the CSS cannot prove in happy-dom: DOM order, the panel wiring
 * and the classes that give the rows their size.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useKeyboardShortcuts } from "../../../hooks/useKeyboardShortcuts.ts";
import { dispatchAction } from "../../../game/dispatch.ts";
import {
  buildCommanderFormatConfig,
  buildGameState,
  buildPassOffer,
  buildPlayers,
  buildPriorityWaitingFor,
  recommendedPassView,
} from "../../../test/factories/gameStateFactory.ts";
import {
  buildCommanderGameObject,
  buildObjectMap,
} from "../../../test/factories/gameObjectFactory.ts";
import { ActionRailColumn } from "../ActionRailColumn.tsx";

vi.mock("../../../hooks/useCardImage", () => ({
  useCardImage: () => ({ src: null, isLoading: false }),
}));

vi.mock("../../../game/dispatch.ts", () => ({
  dispatchAction: vi.fn<typeof dispatchAction>().mockResolvedValue(undefined),
  dispatchResolveAll: vi.fn(),
}));

function RailWithShortcuts() {
  useKeyboardShortcuts();
  return <ActionRailColumn playerHud={null} playerId={0} />;
}

function buttonsIn(panel: Element): HTMLButtonElement[] {
  return Array.from(panel.children).filter(
    (child): child is HTMLButtonElement => child.tagName === "BUTTON",
  );
}

describe("ActionRailColumn", () => {
  beforeEach(() => {
    const waitingFor = buildPriorityWaitingFor({ data: { player: 0 } });
    useGameStore.setState({
      gameMode: "online",
      viewerInteraction: recommendedPassView("pass"),
      gameState: buildGameState({
        players: buildPlayers([{ id: 0 }, { id: 1 }]),
        priority_player: 0,
        phase: "PreCombatMain",
        waiting_for: waitingFor,
      }),
      waitingFor,
      legalActions: [],
    });
    useMultiplayerStore.setState({
      activePlayerId: 0,
      isSpectator: false,
      actionPending: false,
    });
    useUiStore.setState({ combatMode: null });
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps a remote turn's bounded Enter separate from F and the standing selector", () => {
    const previous = usePreferencesStore.getState().priorityPassingMode;
    const waitingFor = buildPriorityWaitingFor({ data: { player: 0 } });
    useGameStore.setState({ waitingFor, gameState: buildGameState({
      players: buildPlayers([{ id: 0 }, { id: 1 }, { id: 2 }]),
      active_player: 1, priority_player: 0, waiting_for: waitingFor,
      derived: buildPassOffer({ type: "Unknown" }),
    }) });
    vi.mocked(dispatchAction).mockClear();
    try {
      render(<RailWithShortcuts />);
      const auto = screen.getByRole("button", { name: "Auto-pass" });
      fireEvent.click(auto);
      fireEvent.keyDown(window, { key: "Enter" });
      expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({
        type: "SetAutoPass", data: { mode: { type: "ArmTurnBoundary", until: "EndOfCurrentTurn" } },
      });
      expect(auto).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(window, { key: "F" });
      expect(screen.getByRole("button", { name: "Full control" })).toHaveAttribute("aria-pressed", "true");
      fireEvent.keyDown(window, { key: " " });
      expect(dispatchAction).toHaveBeenLastCalledWith({ type: "PassPriority" });
    } finally {
      usePreferencesStore.getState().setPriorityPassingMode(previous);
    }
  });

  it("keeps native pass activation and the board's Full Control key after clicking Pass", async () => {
    const user = userEvent.setup();
    const waitingFor = buildPriorityWaitingFor({ data: { player: 0 } });
    useGameStore.setState({
      gameMode: "local", waitingFor,
      gameState: buildGameState({
        waiting_for: waitingFor, active_player: 1, priority_player: 0,
        derived: buildPassOffer({ type: "Unknown" }),
      }),
      legalActions: [{ type: "PassPriority" }],
    });
    render(<RailWithShortcuts />);
    const pass = screen.getByRole("button", { name: "Pass" });
    vi.mocked(dispatchAction).mockClear();
    await user.click(pass);
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "PassPriority" });
    expect(pass).toHaveFocus();
    const mode = usePreferencesStore.getState().priorityPassingMode;
    for (const key of [" ", "{Enter}"]) {
      vi.mocked(dispatchAction).mockClear();
      await user.keyboard(key);
      expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "PassPriority" });
      expect(usePreferencesStore.getState().priorityPassingMode).toBe(mode);
    }
    try {
      vi.mocked(dispatchAction).mockClear();
      await user.keyboard("f");
      expect(dispatchAction).not.toHaveBeenCalled();
      expect(usePreferencesStore.getState().priorityPassingMode).toBe(
        mode === "FullControl" ? "Standard" : "FullControl",
      );
    } finally {
      usePreferencesStore.getState().setPriorityPassingMode(mode);
    }
  });

  it("stacks the toolbar, the message panel, the priority control and the buttons in one column", () => {
    render(<ActionRailColumn playerHud={null} playerId={0} />);

    const toolbar = screen.getByTestId("action-rail-status-row");
    const message = toolbar.nextElementSibling;
    const priority = message?.nextElementSibling;
    const panel = priority?.nextElementSibling;
    expect(toolbar).toHaveAttribute("data-testid", "action-rail-status-row");
    expect(toolbar).toHaveAttribute("data-rail-toolbar", "true");
    expect(message).toHaveAttribute("role", "status");
    expect(priority).toHaveAttribute("data-testid", "priority-control");
    expect(priority).toHaveClass("w-full");
    expect(panel).toHaveAttribute("data-action-button-panel");
  });

  it("moves the turn status into the message panel, clamped to two lines", () => {
    render(<ActionRailColumn playerHud={null} playerId={0} />);

    const toolbar = screen.getByTestId("action-rail-status-row");
    // The toolbar carries tools only; the sentence lives above the buttons.
    expect(toolbar.querySelector('[role="status"]')).toBeNull();
    // The Priority control replaced the old Control button; it is not a toolbar chip.
    expect(toolbar.querySelector('[data-testid="priority-control"]')).toBeNull();
    expect(screen.getAllByTestId("priority-control")).toHaveLength(1);

    const message = screen.getByRole("status");
    expect(message).toHaveClass("w-full", "min-h-[38px]");
    expect(message).toHaveTextContent("Your priority");
    expect(message.querySelector(".line-clamp-2")).not.toBeNull();
    expect(message.querySelector(".truncate")).toBeNull();
  });

  it("keeps the tool bar to one row and moves the standing auto-choices behind more", () => {
    const waitingFor = buildPriorityWaitingFor({ data: { player: 0 } });
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([{ id: 0, hand: [11, 12, 13] }, { id: 1 }]),
        priority_player: 0,
        phase: "PreCombatMain",
        waiting_for: waitingFor,
        priority_yields: [
          { player: 0, target: { AllCopies: { card_id: 100 } } },
          { player: 0, target: { AllCopies: { card_id: 101 } } },
        ],
        may_trigger_auto_choices: [
          {
            selector: {
              type: "ExactInstance",
              data: { player: 0, source_id: 50, origin: { type: "Printed", trigger_index: 0 } },
            },
            choice: { type: "Accept" },
          },
        ],
      }),
      waitingFor,
      legalActions: [],
    });

    render(<ActionRailColumn playerHud={null} playerId={0} />);

    const toolbar = screen.getByTestId("action-rail-status-row");
    // One row at 300px: the bar never wraps, and its chips keep natural widths.
    expect(toolbar).toHaveClass("flex-nowrap", "[&>*]:shrink-0");
    expect(toolbar).not.toHaveClass("flex-wrap");

    // The row's tools, in mock-up order: hand count and the compact yields
    // summary. The auto-choices chip is not in the row.
    expect(screen.getByRole("button", { name: "View full hand (3 cards)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /auto-passing/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /auto-deciding/i })).toBeNull();

    // One control opens the rest; it is a real button, so keyboard reachable.
    const more = screen.getByRole("button", { name: "Auto-choices 1" });
    expect(more.tagName).toBe("BUTTON");
    expect(more).toHaveAttribute("aria-haspopup", "dialog");
    expect(more).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    // Every action from the old chip is available inside: clear-all and the
    // per-row remove.
    expect(screen.getByText("Clear all")).toBeInTheDocument();
    expect(screen.getByText("Remove")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("Clear all")).toBeNull();
  });

  it("gives the primary button the full-width last row and the secondaries one equal row", () => {
    render(<ActionRailColumn playerHud={null} playerId={0} />);

    const panel = document.querySelector("[data-action-button-panel]");
    if (!panel) throw new Error("the action panel renders");
    expect(panel).toHaveClass("flex", "flex-wrap", "lg:w-full", "lg:gap-2");

    const buttons = buttonsIn(panel);
    expect(buttons.length).toBeGreaterThanOrEqual(2);

    const primary = buttons[buttons.length - 1];
    expect(primary).toHaveClass("lg:order-last", "lg:basis-full", "lg:!min-h-14", "lg:!text-base");

    for (const secondary of buttons.slice(0, -1)) {
      expect(secondary).toHaveClass("lg:flex-1", "lg:basis-0", "lg:!min-h-8", "lg:!text-[12px]");
    }
  });

  it("puts the player's command zone cards at the top of the column", () => {
    const commander = buildCommanderGameObject({
      owner: 0,
      controller: 0,
      name: "Kinnan, Bonder Prodigy",
    });
    const waitingFor = buildPriorityWaitingFor({ data: { player: 0 } });
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([{ id: 0 }, { id: 1 }]),
        priority_player: 0,
        phase: "PreCombatMain",
        waiting_for: waitingFor,
        objects: buildObjectMap(commander),
        command_zone: [commander.id],
        commander_damage: [],
        format_config: buildCommanderFormatConfig(),
      }),
      waitingFor,
      legalActions: [],
    });

    render(<ActionRailColumn playerHud={null} playerId={0} />);

    const column = screen.getByTestId("action-rail-column");
    const dock = column.querySelector('[data-command-dock="player"]');
    expect(dock).not.toBeNull();
    // Spec order: command cards above the tool bar and the message.
    expect(column.firstElementChild).toBe(dock);
  });
});
