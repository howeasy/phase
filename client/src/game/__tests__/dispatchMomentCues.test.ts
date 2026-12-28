import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState, PlayerId } from "../../adapter/types.ts";
import { nextSnapshotSeq } from "../../adapter/types.ts";
import { startMomentCues, useMomentCues } from "../../animation/momentCues.ts";
import { placeCueLabel, startTestCueRenderer } from "../../animation/__tests__/momentCueTestRenderer.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { MomentAnnouncer } from "../../components/hud/MomentAnnouncer.tsx";
import { buildEngineAdapterMock } from "../../test/factories/engineAdapterFactory.ts";
import { buildGameState, buildLegalActionsResult, buildPlayer } from "../../test/factories/gameStateFactory.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { abandonPendingDispatches, dispatchAction, processRemoteUpdate } from "../dispatch.ts";

const board = (monarch: PlayerId | undefined, out: PlayerId[] = []) => buildGameState({
  players: [0, 1, 2].map((id) => buildPlayer({ id, is_eliminated: out.includes(id) })), seat_order: [0, 1, 2], monarch,
});
/** Seat 1, the monarch, goes out. The life change takes time to play. */
const GOES_OUT: GameEvent[] = [
  { type: "LifeChanged", data: { player_id: 1, amount: -20 } },
  { type: "PlayerLost", data: { player_id: 1, reasons: [] } },
  { type: "MonarchChanged", data: { player_id: 2 } },
];

let stop = () => {};
let stopRenderer = () => {};
const shown = () => useMomentCues.getState().cues.map((cue) => [cue.slot, cue.moment]);

beforeEach(() => {
  vi.useFakeTimers();
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useGameStore.getState().reset();
  const commit = (state: GameState, events: GameEvent[]) => useGameStore.getState().commitEngineSnapshot(
    { state, seq: nextSnapshotSeq(), legalResult: buildLegalActionsResult() }, { events, presentedEvents: events });
  commit(board(undefined), []);
  stop = startMomentCues();
  stopRenderer = startTestCueRenderer();
  commit(board(1), [{ type: "MonarchChanged", data: { player_id: 1 } }]);
  expect(shown()).toEqual([[1, "monarch"]]);
  placeCueLabel(useMomentCues.getState().cues[0].id);
});

afterEach(() => {
  cleanup();
  stopRenderer();
  stop();
  abandonPendingDispatches();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
  vi.useRealTimers();
});

const remote = (after: GameState, events: GameEvent[]) =>
  processRemoteUpdate({ state: after, legalResult: buildLegalActionsResult(), seq: nextSnapshotSeq() }, events, []);
const ROUTES: [string, (after: GameState, events: GameEvent[]) => Promise<unknown>][] = [
  ["another player's or the server's update", remote],
  ["your own action", (after, events) => {
    const adapter = buildEngineAdapterMock(after, { submitAction: vi.fn().mockResolvedValue({ events }) });
    useGameStore.setState({ adapter, gameMode: "ai", aiSeatIds: [], waitingFor: null });
    return dispatchAction({ type: "PassPriority" }, 0);
  }],
];

/** The cues that have run since this was called. */
function recordStarts(): Set<string> {
  const started = new Set<string>();
  const unsubscribe = useMomentCues.subscribe(({ cues }) => {
    for (const cue of cues) if (cue.running) started.add(`${cue.slot} ${cue.moment}`);
  });
  const stopCues = stop;
  stop = () => {
    unsubscribe();
    stopCues();
  };
  return started;
}

const takesInitiative = (): GameEvent => ({ type: "InitiativeTaken", data: { player_id: 2 } });

describe("a live change", () => {
  it.each(ROUTES)("starts its cue when %s has played", async (_name, start) => {
    const started = recordStarts();
    const after = { ...board(1), initiative: 2 };
    const run = start(after, [takesInitiative()]);
    await vi.advanceTimersByTimeAsync(5_000);
    await run;
    expect(useGameStore.getState().gameState).toBe(after);
    expect(started).toContain("2 initiative");
  });

  it("keeps the host's live change when an AI follow-up advances the board", async () => {
    const started = recordStarts();
    const after = { ...board(1), initiative: 2 };
    const adapter = buildEngineAdapterMock(after, {
      submitAction: async () => ({ events: [takesInitiative()], delivery: "advanced" as const }),
    });
    useGameStore.setState({ adapter, gameMode: "p2p-host", aiSeatIds: [2], waitingFor: null });
    const run = dispatchAction({ type: "PassPriority" }, 0);
    await vi.advanceTimersByTimeAsync(5_000);
    await run;
    expect(started).toContain("2 initiative");
  });

  it("shows only its board when a full queue merged its update", async () => {
    const started = recordStarts();
    const life = (): GameEvent[] => [{ type: "LifeChanged", data: { player_id: 0, amount: -1 } }];
    // One update plays and four wait, so the next one joins the last of them.
    const runs = Array.from({ length: 5 }, () => remote(board(1), life()));
    const after = { ...board(1), initiative: 2 };
    const event = takesInitiative();
    runs.push(remote(after, [event]));
    await vi.advanceTimersByTimeAsync(30_000);
    await Promise.all(runs);
    expect(useGameStore.getState().gameState).toBe(after);
    expect(useGameStore.getState().events).toContainEqual(event);
    expect(started).not.toContain("2 initiative");
  });

  it("keeps a designation event carried only by the host's AI publication", async () => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[2, "Ada"]]) });
    render(createElement(MomentAnnouncer));
    const status = screen.getByRole("status");
    const started = new Map<number, string>();
    const unsubscribe = useMomentCues.subscribe(({ cues }) => {
      for (const cue of cues) if (cue.running && !started.has(cue.id)) started.set(cue.id, `${cue.slot} ${cue.moment}`);
    });
    const after = { ...board(1), monarch: 2 };
    const aiEvent: GameEvent = { type: "MonarchChanged", data: { player_id: 2 } };
    let aiUpdate: Promise<void> | undefined;
    const adapter = buildEngineAdapterMock(after, {
      submitAction: vi.fn(async () => {
        // The host's AI loop publishes its board through stateChanged while this
        // dispatch still holds the animation mutex, so the host queues it.
        aiUpdate = processRemoteUpdate(
          { state: after, legalResult: buildLegalActionsResult(), seq: nextSnapshotSeq() }, [aiEvent], [],
        );
        return { events: [], delivery: "advanced" as const };
      }),
    });
    useGameStore.setState({ adapter, gameMode: "p2p-host", aiSeatIds: [2], waitingFor: null });
    try {
      await act(async () => {
        const run = dispatchAction({ type: "PassPriority" }, 0);
        await run;
        await vi.advanceTimersByTimeAsync(0);
        await aiUpdate;
      });
      expect(aiUpdate, "the AI publication was queued").toBeDefined();
      expect(useGameStore.getState().gameState, "the AI board commits").toBe(after);
      expect(status.textContent, "the AI designation is announced once").toBe("Ada is now the monarch.");
      expect(shown(), "the AI designation cue runs once").toEqual([[2, "monarch"]]);
      expect([...started.values()].filter((cue) => cue === "2 monarch"), "the cue starts once").toHaveLength(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(shown(), "the cue is not duplicated after the queue drains").toEqual([[2, "monarch"]]);
      expect([...started.values()].filter((cue) => cue === "2 monarch"), "no second cue follows").toHaveLength(1);
    } finally {
      unsubscribe();
      useMultiplayerStore.setState({ playerNames });
    }
  });
});

describe("a label in the plate of a player who goes out", () => {
  it.each(ROUTES)("goes when %s starts to play, before its board is shown", async (_name, start) => {
    const after = board(2, [1]);
    const run = start(after, GOES_OUT);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(useGameStore.getState().gameState, "the update is still playing").not.toBe(after);
    expect(shown()).toEqual([]);

    await vi.advanceTimersByTimeAsync(5_000);
    await run;
    expect(useGameStore.getState().gameState).toBe(after);
  });
});

describe("a spectator's takeback", () => {
  it("leaves no cue when the board is replaced without events", async () => {
    expect(useMomentCues.getState().cues[0]).toMatchObject({ slot: 1, moment: "monarch", phase: "label", running: true });
    const after = board(undefined);
    await remote(after, []);
    expect(useGameStore.getState().gameState?.monarch).toBeUndefined();
    expect(shown()).toEqual([]);
  });
});
