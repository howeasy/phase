import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { useKeyboardShortcuts } from "../useKeyboardShortcuts";
import { useGameStore } from "../../stores/gameStore";
import { useMultiplayerStore } from "../../stores/multiplayerStore";
import { useUiStore } from "../../stores/uiStore";
import {
  buildGameState,
  buildManaPaymentWaitingFor,
  buildTargetSelectionProgress,
  buildTargetSelectionSlot,
  buildTriggerTargetSelectionWaitingFor,
} from "../../test/factories/gameStateFactory";
import type { GameAction, GameEvent, ObjectAction } from "../../adapter/types";

const dispatchActionMock = vi.hoisted(() => vi.fn<(action: GameAction) => Promise<void>>());

vi.mock("../../game/dispatch", () => ({
  dispatchAction: dispatchActionMock,
  undoLastAction: vi.fn(),
}));

function KeyboardHarness() {
  useKeyboardShortcuts();
  return null;
}

function ClickModeHarness({ sandboxToolsAvailable }: { sandboxToolsAvailable?: boolean }) {
  useKeyboardShortcuts({ sandboxToolsAvailable });
  return null;
}

function seedClickModeCase() {
  const gameState = buildGameState();
  act(() => {
    useUiStore.setState({
      debugInteractionMode: false,
      debugContextMenu: null,
      helpSheetOpen: false,
    });
    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      dispatch: vi.fn().mockResolvedValue([]),
      stateHistory: [],
    });
  });
}

function pressKey(init: KeyboardEventInit) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", init));
  });
}

function pressKeyEvent(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", init);
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

function seedPriority(pendingAbilityChoice: { objectId: number; actions: ObjectAction[] } | null) {
  const gameState = buildGameState();
  act(() => {
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false });
    useGameStore.setState({
      gameMode: "ai",
      gameState,
      waitingFor: gameState.waiting_for,
      dispatch: vi.fn().mockResolvedValue([]),
      legalActions: [{ type: "PassPriority" }],
      viewerInteraction: null,
      adapter: null,
      stateHistory: [],
    });
    useUiStore.setState({ pendingAbilityChoice, helpSheetOpen: false });
  });
}

describe("useKeyboardShortcuts", () => {
  beforeEach(() => {
    act(() => {
      useUiStore.setState({ selectedCardIds: [10, 20] });
    });
  });

  afterEach(() => {
    cleanup();
    useUiStore.setState({ helpSheetOpen: false });
  });

  it("escape skips an optional trigger target through the engine action", () => {
    const dispatch = vi.fn().mockResolvedValue([]);
    const gameState = buildGameState({
      waiting_for: buildTriggerTargetSelectionWaitingFor({
        data: {
          player: 0,
          target_slots: [buildTargetSelectionSlot({ optional: true })],
          target_constraints: [],
          selection: buildTargetSelectionProgress(),
        },
      }),
    });

    act(() => {
      useGameStore.setState({
        gameState,
        waitingFor: gameState.waiting_for,
        dispatch,
        stateHistory: [],
      });
    });

    render(<KeyboardHarness />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(dispatch).toHaveBeenCalledWith({
      type: "ChooseTarget",
      data: { target: null },
    });
  });

  it("escape clears card-selection state when no engine targeting step is active", () => {
    const dispatch = vi.fn().mockResolvedValue([]);
    const gameState = buildGameState();

    act(() => {
      useGameStore.setState({
        gameState,
        waitingFor: gameState.waiting_for,
        dispatch,
        stateHistory: [],
      });
    });

    render(<KeyboardHarness />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(useUiStore.getState().selectedCardIds).toEqual([]);
  });

  it("escape cancels mana payment through the engine action", () => {
    const dispatch = vi.fn().mockResolvedValue([]);
    const gameState = buildGameState({
      waiting_for: buildManaPaymentWaitingFor(),
    });

    act(() => {
      useGameStore.setState({
        gameState,
        waitingFor: gameState.waiting_for,
        dispatch,
        stateHistory: [],
      });
    });

    render(<KeyboardHarness />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(dispatch).toHaveBeenCalledWith({ type: "CancelCast" });
  });

  it("t dispatches the engine-authored mana-payment shortcut actions serially", async () => {
    let resolveFirst!: (events: GameEvent[]) => void;
    const firstDispatch = new Promise<GameEvent[]>(resolve => {
      resolveFirst = resolve;
    });
    const dispatch = vi
      .fn()
      .mockImplementationOnce(() => firstDispatch)
      .mockResolvedValueOnce([]);
    const gameState = buildGameState({
      waiting_for: buildManaPaymentWaitingFor(),
    });
    const shortcutActions: GameAction[] = [17, 23].map((objectId) => ({
      type: "TapLandForMana",
      data: {
        selection: {
          source: { object_id: objectId, incarnation: 1 },
          ability_index: null,
          mana_type: "Green",
          output: { type: "Concrete", data: "Green" },
          atomic_combination: null,
          restrictions: [],
          penalty: "None",
          taps_for_mana: [],
        },
      },
    }));

    act(() => {
      useGameStore.setState({
        gameState,
        waitingFor: gameState.waiting_for,
        legalActions: [{ type: "PassPriority" }],
        manaPaymentShortcutActions: shortcutActions,
        dispatch,
        stateHistory: [],
      });
    });

    render(<KeyboardHarness />);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "T" }));
    });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenNthCalledWith(1, shortcutActions[0]);

    await act(async () => {
      resolveFirst([]);
      await firstDispatch;
    });

    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenNthCalledWith(2, shortcutActions[1]);
  });

  it("k toggles click mode when sandbox tools are available", () => {
    seedClickModeCase();
    render(<ClickModeHarness sandboxToolsAvailable />);

    pressKey({ key: "k" });
    expect(useUiStore.getState().debugInteractionMode).toBe(true);

    pressKey({ key: "K" });
    expect(useUiStore.getState().debugInteractionMode).toBe(false);

    act(() => {
      useUiStore.setState({
        debugInteractionMode: false,
        debugContextMenu: { objectId: 1, x: 0, y: 0, surface: "game" },
      });
    });
    pressKey({ key: "k" });
    expect(useUiStore.getState().debugInteractionMode).toBe(true);
    expect(useUiStore.getState().debugContextMenu).toBeNull();
  });

  it("k is inert when sandbox tools are unavailable", () => {
    seedClickModeCase();
    render(<KeyboardHarness />);

    pressKey({ key: "k" });
    expect(useUiStore.getState().debugInteractionMode).toBe(false);

    // Reach guard: the same listener handles "?" — dispatched last so the open
    // help sheet cannot short-circuit the "k" above.
    pressKey({ key: "?" });
    expect(useUiStore.getState().helpSheetOpen).toBe(true);
  });

  it("k ignores Ctrl, Meta and Alt", () => {
    seedClickModeCase();
    render(<ClickModeHarness sandboxToolsAvailable />);

    pressKey({ key: "k", ctrlKey: true });
    expect(useUiStore.getState().debugInteractionMode).toBe(false);
    pressKey({ key: "k", metaKey: true });
    expect(useUiStore.getState().debugInteractionMode).toBe(false);
    pressKey({ key: "k", altKey: true });
    expect(useUiStore.getState().debugInteractionMode).toBe(false);

    // Reach guard: plain K in the same harness toggles the mode.
    pressKey({ key: "k" });
    expect(useUiStore.getState().debugInteractionMode).toBe(true);
  });
});

describe("useKeyboardShortcuts while an ability chooser is open", () => {
  beforeEach(() => {
    dispatchActionMock.mockReset();
    dispatchActionMock.mockResolvedValue(undefined);
    seedPriority(null);
  });

  afterEach(() => {
    cleanup();
    act(() => useUiStore.setState({ pendingAbilityChoice: null }));
  });

  it("cancels Space and Enter outside the chooser instead of activating board controls", () => {
    seedPriority({ objectId: 42, actions: [] });
    render(<KeyboardHarness />);

    const space = pressKeyEvent({ key: " ", cancelable: true });
    const enter = pressKeyEvent({ key: "Enter", cancelable: true });

    expect(dispatchActionMock).not.toHaveBeenCalled();
    expect(space.defaultPrevented).toBe(true);
    expect(enter.defaultPrevented).toBe(true);
  });

  it("keeps Space passing priority when no chooser is open", () => {
    render(<KeyboardHarness />);

    const space = pressKeyEvent({ key: " ", cancelable: true });

    expect(space.defaultPrevented).toBe(true);
    expect(dispatchActionMock).toHaveBeenCalledWith({ type: "PassPriority" });
  });

  it("keeps Enter toggling auto-pass when no chooser is open", () => {
    render(<KeyboardHarness />);

    const enter = pressKeyEvent({ key: "Enter", cancelable: true });

    expect(enter.defaultPrevented).toBe(true);
    expect(dispatchActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );
  });

  it("swallows a held Enter after the chooser closes until the key is released", () => {
    seedPriority({ objectId: 42, actions: [] });
    render(<KeyboardHarness />);

    // A press outside the chooser is cancelled, not allowed to activate a
    // board control while focus is being handed to the chooser.
    const held = pressKeyEvent({ key: "Enter", code: "Enter", cancelable: true });
    expect(held.defaultPrevented).toBe(true);
    expect(dispatchActionMock).not.toHaveBeenCalled();

    // The chooser is gone; the same physical key now auto-repeats.
    act(() => useUiStore.setState({ pendingAbilityChoice: null }));
    const repeat = pressKeyEvent({ key: "Enter", code: "Enter", repeat: true, cancelable: true });
    expect(repeat.defaultPrevented).toBe(true);
    expect(dispatchActionMock).not.toHaveBeenCalled();

    // Release ends the suppression; a fresh press is an ordinary shortcut.
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter" }));
    });
    const fresh = pressKeyEvent({ key: "Enter", code: "Enter", cancelable: true });
    expect(fresh.defaultPrevented).toBe(true);
    expect(dispatchActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );
  });
});
