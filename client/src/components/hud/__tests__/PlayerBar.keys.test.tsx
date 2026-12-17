/**
 * The bar's two overflow triggers must keep Enter and Space: the table's
 * shortcuts would otherwise pass priority or toggle auto-pass, and cancel the
 * key before the button could open its menu.
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchAction } from "../../../game/dispatch.ts";
import { useKeyboardShortcuts } from "../../../hooks/useKeyboardShortcuts.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import {
  buildGameState,
  buildTargetSelectionProgress,
  buildTargetSelectionSlot,
  targetSelectionWaitingForFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { PlayerHud } from "../PlayerHud.tsx";

vi.mock("../../../game/dispatch.ts", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  dispatchAction: vi.fn(),
}));

function Table() {
  useKeyboardShortcuts();
  return <PlayerHud />;
}

describe("PlayerBar overflow triggers and the table's shortcuts", () => {
  beforeEach(() => {
    // A row wider than its box walks the bar down to its collapsed arrangement,
    // where both triggers are mounted.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
    const gameState = buildGameState();
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for, gameMode: null });
  });

  afterEach(() => {
    cleanup();
    vi.mocked(dispatchAction).mockClear();
    vi.restoreAllMocks();
  });

  it.each([
    ["Enter", 1280],
    ["Space", 1280],
    ["Enter", 820],
    ["Space", 820],
  ] as const)("keeps %s on the player target at %i and answers once", async (key, width) => {
    const user = userEvent.setup();
    const legal = [{ Player: 0 }];
    const waitingFor = targetSelectionWaitingForFactory
      .withData({
        selection: buildTargetSelectionProgress({ current_legal_targets: legal }),
        target_slots: [buildTargetSelectionSlot({ legal_targets: legal })],
      })
      .forPlayer(0)
      .build();
    const dispatch = vi.fn().mockResolvedValue([]);
    const original = useGameStore.getState().dispatch;
    useGameStore.setState({ waitingFor, dispatch });
    const shortcut = vi.fn();
    vi.stubGlobal("innerWidth", width);
    window.addEventListener("keydown", shortcut);
    try {
      render(<Table />);
      const target = document.querySelector<HTMLButtonElement>("button[data-hud-target]")!;
      expect(screen.queryByRole("button", { name: "Show more bar details" }) !== null).toBe(width === 1280);
      target.focus();
      await user.keyboard(`[${key}]`);
      expect(shortcut).not.toHaveBeenCalled();
      expect(dispatchAction).not.toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
    } finally {
      window.removeEventListener("keydown", shortcut);
      vi.unstubAllGlobals();
      useGameStore.setState({ dispatch: original });
    }
  });

  it("passes priority on Space pressed on the page itself", () => {
    render(<Table />);
    fireEvent.keyDown(document.body, { key: " " });
    expect(dispatchAction).toHaveBeenCalledWith({ type: "PassPriority" });
  });

  it.each([
    ["phase stop", /Open phase stop settings/],
    ["more details", "Show more bar details"],
  ])("keeps Enter and Space on the %s trigger for the trigger", (_, name) => {
    render(<Table />);
    const trigger = screen.getByRole("button", { name });
    // `true`: nothing cancelled the key, so the button's own activation runs.
    expect(fireEvent.keyDown(trigger, { key: " " })).toBe(true);
    expect(fireEvent.keyDown(trigger, { key: "Enter" })).toBe(true);
    expect(dispatchAction).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps focus on the more details trigger when a new board re-measures the bar", () => {
    render(<Table />);
    screen.getByRole("button", { name: "Show more bar details" }).focus();
    act(() => useGameStore.setState({ gameState: buildGameState() }));
    expect(screen.getByRole("button", { name: "Show more bar details" })).toHaveFocus();
  });

  it.each([
    ["phase stop", /Open phase stop settings/],
    ["more details", "Show more bar details"],
  ])("keeps an armed auto-pass when Escape closes the %s menu", (_, name) => {
    const gameState = buildGameState({ auto_pass: { 0: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" } } });
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });
    render(<Table />);
    // With no menu open, Escape is the table's: it cancels the session.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dispatchAction).toHaveBeenCalledWith({ type: "CancelAutoPass" });
    vi.mocked(dispatchAction).mockClear();

    for (const from of ["trigger", "control"] as const) {
      // Read afresh: closing the details menu re-measures the bar, which
      // mounts a new trigger.
      const trigger = screen.getByRole("button", { name });
      fireEvent.click(trigger);
      const control = within(screen.getByRole("menu")).getAllByRole("button")[0];
      const focused = from === "trigger" ? trigger : control;
      focused.focus();
      fireEvent.keyDown(focused, { key: "Escape" });
      expect(screen.queryByRole("menu"), from).toBeNull();
      expect(dispatchAction, from).not.toHaveBeenCalled();
      // The keyboard keeps its place, on the trigger now in the bar.
      expect(screen.getByRole("button", { name }), from).toHaveFocus();
    }
  });
});
