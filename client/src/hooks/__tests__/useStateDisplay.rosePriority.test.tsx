import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WaitingFor } from "../../adapter/types.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import {
  ROSE_PRIORITY_PAUSE_MS,
  resetRosePriorityClock,
  rosePriorityTimerArmed,
} from "../useRosePriorityLight.ts";
import { useStateDisplay } from "../useStateDisplay.ts";
import { seatAttentionTone } from "../../viewmodel/stateDisplay.ts";
import {
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
  waitingForFactory,
} from "../../test/factories/gameStateFactory.ts";

function setWait(
  waitingFor: WaitingFor,
  overrides: Parameters<typeof buildGameState>[0] = {},
): void {
  useGameStore.setState({
    gameMode: "local",
    gameState: buildGameState({
      turn_number: 4,
      active_player: 0,
      players: buildPlayers([0, 1, 2, 3]),
      waiting_for: waitingFor,
      ...overrides,
    }),
    waitingFor,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  resetRosePriorityClock();
});

afterEach(() => {
  cleanup();
  resetRosePriorityClock();
  vi.useRealTimers();
  useGameStore.setState({ gameState: null, waitingFor: null, gameMode: null });
});

describe("the rose priority pause", () => {
  it("never lights for quick passes between seats", () => {
    const { result, rerender } = renderHook(() => useStateDisplay());

    for (const seat of [1, 2, 3, 1, 2]) {
      act(() => {
        setWait(buildPriorityWaitingFor({ data: { player: seat } }));
      });
      act(() => {
        vi.advanceTimersByTime(260);
      });
      rerender();
      expect(seatAttentionTone(result.current, seat)).toBeNull();
    }
  });

  it("lights after the game waits on the same seat for 2000ms", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const { result } = renderHook(() => useStateDisplay());

    act(() => {
      vi.advanceTimersByTime(ROSE_PRIORITY_PAUSE_MS - 1);
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("restarts when the game starts waiting on another seat", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const { result, rerender } = renderHook(() => useStateDisplay());

    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      setWait(buildPriorityWaitingFor({ data: { player: 2 } }));
    });
    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    rerender();
    expect(seatAttentionTone(result.current, 2)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(seatAttentionTone(result.current, 2)).toBe("rose");
    expect(seatAttentionTone(result.current, 1)).toBeNull();
  });

  it("never lights across a chain of automatic passes and step boundaries", () => {
    const { result } = renderHook(() => useStateDisplay());

    for (const seat of [1, 2, 3, 1, 2, 3]) {
      act(() => {
        setWait(buildPriorityWaitingFor({ data: { player: seat } }));
      });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(seatAttentionTone(result.current, seat)).toBeNull();

      // The phase passes through automatically: nothing is waited on.
      act(() => {
        useGameStore.setState({ waitingFor: null });
      });
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
  });

  it("restarts when a wait is interrupted between React renders", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const { result } = renderHook(() => useStateDisplay());

    act(() => {
      vi.advanceTimersByTime(1_500);
    });

    // One batch: priority moves to seat 2 and back to seat 1 before React
    // renders the intermediate window. The store observer still sees it.
    act(() => {
      setWait(buildPriorityWaitingFor({ data: { player: 2 } }));
      setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    });

    act(() => {
      vi.advanceTimersByTime(ROSE_PRIORITY_PAUSE_MS - 1);
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("keeps the pause through arming and cancelling auto-pass", () => {
    const priority = buildPriorityWaitingFor({ data: { player: 1 } });
    setWait(priority);
    const { result } = renderHook(() => useStateDisplay());

    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    // The same seat still holds the same priority window; only the local
    // presentation turns amber.
    act(() => {
      setWait(priority, {
        auto_pass: { 0: { type: "UntilTurnBoundary", until: "MyNextTurnStart" } },
      });
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(100);
    });
    act(() => {
      setWait(priority);
    });

    // The original wait began at 0 and has run for 1600 ms: 400 remaining.
    act(() => {
      vi.advanceTimersByTime(ROSE_PRIORITY_PAUSE_MS - 1_601);
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("catches up when a hidden tab's timer is late", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const { result } = renderHook(() => useStateDisplay());

    // Time passes with no timer callback, as in a background tab.
    act(() => {
      vi.setSystemTime(ROSE_PRIORITY_PAUSE_MS + 500);
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("does not restart on a state update that keeps the same seat on priority", () => {
    const priority = buildPriorityWaitingFor({ data: { player: 1 } });
    setWait(priority);
    const { result } = renderHook(() => useStateDisplay());

    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    // A fresh engine snapshot with the same window: same seat, same kind.
    act(() => {
      setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("lights a real decision immediately", () => {
    setWait(waitingForFactory.targetSelection({ player: 1 }).build());
    const { result } = renderHook(() => useStateDisplay());

    expect(seatAttentionTone(result.current, 1)).toBe("rose");
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("keeps the local seat's emerald and a shared decision's amber immediate", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 0 } }));
    const mine = renderHook(() => useStateDisplay());
    expect(seatAttentionTone(mine.result.current, 0)).toBe("emerald");

    const shared: WaitingFor = {
      type: "MulliganDecision",
      data: {
        pending: [
          { player: 1, mulligan_count: 0, phase: { type: "Declare" } },
          { player: 2, mulligan_count: 0, phase: { type: "Declare" } },
        ],
        free_first_mulligan: false,
      },
    };
    act(() => {
      setWait(shared);
    });
    expect(seatAttentionTone(mine.result.current, 1)).toBe("amber");
    expect(seatAttentionTone(mine.result.current, 2)).toBe("amber");
  });

  it("keeps one pause through StrictMode's setup-cleanup-setup", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const { result } = renderHook(() => useStateDisplay(), { wrapper: StrictMode });

    act(() => {
      vi.advanceTimersByTime(ROSE_PRIORITY_PAUSE_MS - 1);
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("gives a late mount the same pause the earlier surfaces read", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const early = renderHook(() => useStateDisplay());

    act(() => {
      vi.advanceTimersByTime(1_200);
    });
    // A tab switch or layout change mounts a second reader 1200 ms in.
    const late = renderHook(() => useStateDisplay());
    expect(seatAttentionTone(late.result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(seatAttentionTone(early.result.current, 1)).toBe("rose");
    expect(seatAttentionTone(late.result.current, 1)).toBe("rose");
  });

  it("drops the timer when the last surface leaves the game", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const first = renderHook(() => useStateDisplay());
    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(rosePriorityTimerArmed()).toBe(true);

    first.unmount();
    expect(rosePriorityTimerArmed()).toBe(false);
  });

  it("never carries a pause across a replaced game", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    const { result } = renderHook(() => useStateDisplay());
    act(() => {
      vi.advanceTimersByTime(1_500);
    });

    act(() => {
      useGameStore.setState({ gameSessionGeneration: 99 });
    });
    expect(seatAttentionTone(result.current, 1)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(ROSE_PRIORITY_PAUSE_MS);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });

  it("keeps a spectator's rose priority behind the same pause", () => {
    setWait(buildPriorityWaitingFor({ data: { player: 1 } }));
    useGameStore.setState({ gameMode: "spectate" });
    const { result } = renderHook(() => useStateDisplay());

    expect(seatAttentionTone(result.current, 1)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(ROSE_PRIORITY_PAUSE_MS);
    });
    expect(seatAttentionTone(result.current, 1)).toBe("rose");
  });
});
