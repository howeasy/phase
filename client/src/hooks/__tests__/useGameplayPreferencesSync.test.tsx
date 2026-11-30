import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineAdapter, GameState, ViewerInteraction } from "../../adapter/types";
import { dispatchActionForGameSession } from "../../game/dispatch";
import { useGameplayPreferencesSync } from "../useGameplayPreferencesSync";
import {
  nextGameSessionGeneration,
  useGameStore,
} from "../../stores/gameStore";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { useUiStore } from "../../stores/uiStore";

vi.mock("../../game/dispatch", () => ({ dispatchActionForGameSession: vi.fn() }));

const adapter = {} as EngineAdapter;
const gameState = {} as GameState;

describe("useGameplayPreferencesSync", () => {
  beforeEach(() => {
    vi.mocked(dispatchActionForGameSession).mockReset().mockResolvedValue(true);
    usePreferencesStore.setState({
      phaseStops: [],
      priorityPassingMode: "Standard",
      unCardActionsEnabled: false,
    });
    useGameStore.setState({
      adapter: null,
      gameState: null,
      engineCommitEpoch: 0,
      gameSessionGeneration: nextGameSessionGeneration(),
      viewerInteraction: null,
    });
  });

  afterEach(() => cleanup());

  it("waits for an installed snapshot, dedupes, and resends for a fresh lifecycle", async () => {
    renderHook(() => useGameplayPreferencesSync());

    act(() => {
      useGameStore.setState({ adapter });
    });
    expect(dispatchActionForGameSession).not.toHaveBeenCalled();

    act(() => {
      useGameStore.setState({ gameState, engineCommitEpoch: 1 });
    });
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      1,
      { type: "SetPhaseStops", data: { stops: [] } },
      adapter,
      expect.any(Number),
    );
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      2,
      { type: "SetPriorityPassingMode", data: { mode: "Standard" } },
      adapter,
      expect.any(Number),
    );
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      3,
      { type: "UnAction", data: { action: { type: "SetEnabled", data: { enabled: false } } } },
      adapter,
      expect.any(Number),
    );

    act(() => {
      useGameStore.setState({ engineCommitEpoch: 2 });
    });
    expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3);

    act(() => {
      usePreferencesStore.getState().setPhaseStops([]);
      usePreferencesStore.getState().setPriorityPassingMode("Standard");
    });
    expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3);

    act(() => usePreferencesStore.getState().setPriorityPassingMode("SkipLowUseWindows"));
    await waitFor(() => {
      expect(dispatchActionForGameSession).toHaveBeenLastCalledWith(
        { type: "SetPriorityPassingMode", data: { mode: "SkipLowUseWindows" } },
        adapter,
        expect.any(Number),
      );
      expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4);
    });

    const firstGeneration = useGameStore.getState().gameSessionGeneration;
    act(() => {
      useGameStore.setState({ gameSessionGeneration: nextGameSessionGeneration() });
    });
    expect(useGameStore.getState().gameSessionGeneration).toBeGreaterThan(firstGeneration);
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(7));

    const secondGeneration = useGameStore.getState().gameSessionGeneration;
    act(() => {
      useGameStore.setState({ gameSessionGeneration: nextGameSessionGeneration() });
    });
    expect(useGameStore.getState().gameSessionGeneration).toBeGreaterThan(secondGeneration);
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(10));
  });

  it("restores Full Control after a checkpoint replaces the same actor's mode", async () => {
    usePreferencesStore.setState({ priorityPassingMode: "FullControl" });
    useGameStore.setState({ adapter, gameState, gameMode: "ai" });
    renderHook(() => useGameplayPreferencesSync());
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));
    act(() => useGameStore.setState(s => ({
      gameState: { ...gameState, priority_passing_modes: { 0: "AutoPass" } },
      rewindCount: s.rewindCount + 1,
      engineCommitEpoch: s.engineCommitEpoch + 1,
    })));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4));
    expect(dispatchActionForGameSession).toHaveBeenLastCalledWith(
      { type: "SetPriorityPassingMode", data: { mode: "FullControl" } }, adapter, expect.any(Number),
    );
  });

  it("retries rejected sends without duplicating successful preferences", async () => {
    vi.mocked(dispatchActionForGameSession)
      .mockRejectedValueOnce(new Error("transient"))
      .mockResolvedValue(true);
    useGameStore.setState({ adapter, gameState, engineCommitEpoch: 1 });
    renderHook(() => useGameplayPreferencesSync());

    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(1));

    act(() => usePreferencesStore.getState().setPhaseStops([]));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4));
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      2,
      { type: "SetPhaseStops", data: { stops: [] } },
      adapter,
      expect.any(Number),
    );
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      3,
      { type: "SetPriorityPassingMode", data: { mode: "Standard" } },
      adapter,
      expect.any(Number),
    );
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      4,
      { type: "UnAction", data: { action: { type: "SetEnabled", data: { enabled: false } } } },
      adapter,
      expect.any(Number),
    );

    act(() => usePreferencesStore.getState().setPhaseStops([]));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4));
  });

  it("retries a superseded mode on the same adapter and adopts the next game's snapshot", async () => {
    useGameStore.setState({ adapter, gameState: { ...gameState, game_number: 1 }, gameMode: "ai" });
    renderHook(() => useGameplayPreferencesSync());
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));
    vi.mocked(dispatchActionForGameSession).mockResolvedValueOnce(false);
    act(() => usePreferencesStore.getState().setPriorityPassingMode("AutoPass"));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4));
    act(() => useGameStore.setState({ engineCommitEpoch: 1 }));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(5));
    const retry = vi.mocked(dispatchActionForGameSession).mock.calls[4];
    expect(retry[0]).toEqual({ type: "SetPriorityPassingMode", data: { mode: "AutoPass" } });
    act(() => useGameStore.setState({ gameState: { ...gameState, game_number: 2 }, engineCommitEpoch: 2 }));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(6));
    expect(vi.mocked(dispatchActionForGameSession).mock.calls[5]).toEqual(retry);
  });

  it("holds preferences while the engine freezes them, and sends them once it stops", async () => {
    const endStop = { phase: "End", scope: "AllTurns" } as const;
    const offerOpen = (preferencesFrozen: boolean) =>
      ({
        waitingForKind: { simultaneous: null, terminal: false, code: "shortcut", preferencesFrozen },
      }) as ViewerInteraction;
    useGameStore.setState({ adapter, gameState, engineCommitEpoch: 1, viewerInteraction: offerOpen(true) });
    renderHook(() => useGameplayPreferencesSync());

    act(() => usePreferencesStore.getState().setPhaseStops([endStop]));
    act(() => useGameStore.setState({ engineCommitEpoch: 2 }));
    await act(async () => {});
    expect(dispatchActionForGameSession).not.toHaveBeenCalled();

    act(() => useGameStore.setState({ engineCommitEpoch: 3, viewerInteraction: offerOpen(false) }));
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      1,
      { type: "SetPhaseStops", data: { stops: [endStop] } },
      adapter,
      expect.any(Number),
    );
  });

  it.each(["FullControl", "Standard", "SkipLowUseWindows", "AutoPass"] as const)(
    "sends the selected %s mode once and again whenever the selection changes",
    async (mode) => {
      const other = mode === "Standard" ? "FullControl" : "Standard";
      usePreferencesStore.setState({ priorityPassingMode: other });
      useGameStore.setState({ adapter, gameState, engineCommitEpoch: 1 });
      renderHook(() => useGameplayPreferencesSync());
      await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));

      act(() => usePreferencesStore.getState().setPriorityPassingMode(mode));
      await waitFor(() => {
        expect(dispatchActionForGameSession).toHaveBeenLastCalledWith(
          { type: "SetPriorityPassingMode", data: { mode } },
          adapter,
          expect.any(Number),
        );
      });
      expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4);
    },
  );

  it("never re-arms a selected mode because the engine committed, or because UI state changed", async () => {
    // The engine may interrupt Auto-pass and hold for the player's answer. The
    // selection stays AutoPass; the client neither infers that interruption nor
    // echoes the mode back at the engine.
    usePreferencesStore.setState({ priorityPassingMode: "AutoPass" });
    useGameStore.setState({ adapter, gameState, engineCommitEpoch: 1 });
    renderHook(() => useGameplayPreferencesSync());
    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      2,
      { type: "SetPriorityPassingMode", data: { mode: "AutoPass" } },
      adapter,
      expect.any(Number),
    );

    act(() => useGameStore.setState({ engineCommitEpoch: 2 }));
    act(() => useGameStore.setState({ engineCommitEpoch: 3 }));
    act(() => useUiStore.setState({ selectedCardIds: [] }));
    await act(async () => {});
    expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3);
    expect(usePreferencesStore.getState().priorityPassingMode).toBe("AutoPass");
  });

  it("explicitly syncs Un-card actions preference on session start, and updates when toggled", async () => {
    useGameStore.setState({ adapter, gameState, engineCommitEpoch: 1 });
    renderHook(() => useGameplayPreferencesSync());

    await waitFor(() => expect(dispatchActionForGameSession).toHaveBeenCalledTimes(3));
    expect(dispatchActionForGameSession).toHaveBeenNthCalledWith(
      3,
      { type: "UnAction", data: { action: { type: "SetEnabled", data: { enabled: false } } } },
      adapter,
      expect.any(Number),
    );

    act(() => usePreferencesStore.getState().setUnCardActionsEnabled(true));
    await waitFor(() =>
      expect(dispatchActionForGameSession).toHaveBeenLastCalledWith(
        { type: "UnAction", data: { action: { type: "SetEnabled", data: { enabled: true } } } },
        adapter,
        expect.any(Number),
      ),
    );
    expect(dispatchActionForGameSession).toHaveBeenCalledTimes(4);

    act(() => usePreferencesStore.getState().setUnCardActionsEnabled(false));
    await waitFor(() =>
      expect(dispatchActionForGameSession).toHaveBeenLastCalledWith(
        { type: "UnAction", data: { action: { type: "SetEnabled", data: { enabled: false } } } },
        adapter,
        expect.any(Number),
      ),
    );
    expect(dispatchActionForGameSession).toHaveBeenCalledTimes(5);
  });
});
