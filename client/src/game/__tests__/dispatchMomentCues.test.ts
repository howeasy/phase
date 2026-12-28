import { act, cleanup, render, screen, within } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineSnapshot, GameEvent, GameState, PlayerId } from "../../adapter/types.ts";
import { nextSnapshotSeq } from "../../adapter/types.ts";
import { director } from "../../animation/director.ts";
import { startMomentCues, useMomentCues, type MomentCue } from "../../animation/momentCues.ts";
import { placeCueLabel, startTestCueRenderer } from "../../animation/__tests__/momentCueTestRenderer.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { OpponentSeatHeader } from "../../components/board/OpponentSeatHeader.tsx";
import { MomentAnnouncer } from "../../components/hud/MomentAnnouncer.tsx";
import { buildEngineAdapterMock } from "../../test/factories/engineAdapterFactory.ts";
import { buildGameState, buildLegalActionsResult, buildPlayer } from "../../test/factories/gameStateFactory.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { abandonPendingDispatches, dispatchAction, dispatchActionWithOutcome, processRemoteUpdate } from "../dispatch.ts";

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
      queuedMomentPublication: "ordered-authority",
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

  it.each([
    { arrival: "foreground", starts: 1, announcements: 1 },
    { arrival: "hidden", starts: 0, announcements: 1 },
    { arrival: "merged", starts: 0, announcements: 1 },
    { arrival: "below the committed floor", starts: 0, announcements: 0 },
    { arrival: "draft host's older frame", starts: 1, announcements: 1 },
    { arrival: "draft guest's older frame", starts: 0, announcements: 0 },
  ])("reads the $arrival designation at the advance boundary only with provenance", async ({ arrival, starts, announcements }) => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[2, "Ada"]]) });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const ran = new Set<number>();
    const unsubscribe = useMomentCues.subscribe(({ cues }) => {
      for (const cue of cues) if (cue.running && cue.moment === "monarch" && cue.slot === 2) ran.add(cue.id);
    });
    const before = useGameStore.getState().gameState;
    const floor = useGameStore.getState().lastCommittedSeq;
    const after = board(2);
    const event: GameEvent = { type: "MonarchChanged", data: { player_id: 2 } };
    const queued: Promise<void>[] = [];
    let sourceSeq: number | undefined;
    let advancedSeq: number | undefined;
    const guest = arrival === "draft guest's older frame";
    const adapter = buildEngineAdapterMock(after, {
      queuedMomentPublication: guest ? undefined : "ordered-authority",
      submitAction: async () => {
        if (arrival === "merged") {
          for (let index = 0; index < 4; index++) {
            queued.push(remote(board(1), [{ type: "LifeChanged", data: { player_id: 0, amount: -1 } }]));
          }
        }
        act(() => {
          hidden.mockReturnValue(arrival === "hidden");
          document.dispatchEvent(new Event("visibilitychange"));
        });
        sourceSeq = arrival === "below the committed floor" ? floor - 1 : nextSnapshotSeq();
        queued.push(processRemoteUpdate({ state: after, legalResult: buildLegalActionsResult(), seq: sourceSeq }, [event], []));
        expect(useGameStore.getState().gameState, "arrival queues behind the command without changing its board").toBe(before);
        act(() => {
          hidden.mockReturnValue(false);
          document.dispatchEvent(new Event("visibilitychange"));
        });
        return { events: [], delivery: "advanced" };
      },
      getSnapshot: async () => ({ state: after, legalResult: buildLegalActionsResult(), seq: advancedSeq = nextSnapshotSeq() }),
    });
    const gameMode = guest || arrival === "draft host's older frame" ? "draft-match" : "p2p-host";
    useGameStore.setState({ adapter, gameMode, aiSeatIds: guest ? [] : [2], waitingFor: null });
    try {
      render(createElement(Fragment, null, createElement(OpponentSeatHeader, { playerId: 2 }), createElement(MomentAnnouncer)));
      expect(screen.queryByRole("img", { name: "Monarch" })).not.toBeInTheDocument();
      await act(async () => {
        await expect(dispatchActionWithOutcome({ type: "PassPriority" }, 0)).resolves.toEqual({
          status: "superseded", cause: "later-board",
        });
        await Promise.all(queued);
      });
      expect(sourceSeq, "the designation was received through the remote entry").toBeDefined();
      expect(useGameStore.getState().lastCommittedSeq, "the local advance accepts the newer board").toBe(advancedSeq);
      expect(useGameStore.getState().gameState).toBe(after);
      expect(useGameStore.getState().eventHistory.filter((item) => item === event), "history keeps the original event once").toEqual([event]);
      expect(ran.size, "only eligible arrivals run an animation").toBe(starts);
      const badge = screen.getByRole("img", { name: "Monarch" });
      expect(badge).toHaveAttribute("data-designation", "monarch");
      if (!starts) expect(badge, "a quiet change has no visual reservation").toBeVisible();
      expect(within(screen.getByRole("status")).queryAllByText("Ada is now the monarch."), "live news is independent of animation")
        .toHaveLength(announcements);
    } finally {
      unsubscribe();
      hidden.mockRestore();
      useMultiplayerStore.setState({ playerNames });
    }
  });

  it.each([
    { provenance: "ordered host", host: true, exact: true },
    { provenance: "guest's exact frame", host: false, exact: true },
    { provenance: "guest's different frame at the same sequence", host: false, exact: false },
  ])("respects the merged $provenance designation's own arrival", async ({ host, exact }) => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[2, "Ada"]]) });
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const ran = new Set<number>();
    const unsubscribe = useMomentCues.subscribe(({ cues }) => {
      for (const cue of cues) if (cue.running && cue.moment === "monarch" && cue.slot === 2) ran.add(cue.id);
    });
    const before = useGameStore.getState().gameState;
    const floor = useGameStore.getState().lastCommittedSeq;
    const after = board(2);
    const event: GameEvent = { type: "MonarchChanged", data: { player_id: 2 } };
    const life = (): GameEvent[] => [{ type: "LifeChanged", data: { player_id: 0, amount: -1 } }];
    const laterEvents = life();
    const queued: Promise<void>[] = [];
    const frames: { shown?: EngineSnapshot } = {};
    let laterSeq = 0;
    let didEnterPlayback!: (seq: number) => void;
    const enteringPlayback = new Promise<number>((resolve) => { didEnterPlayback = resolve; });
    let finishPlayback!: () => void;
    const blockedPlayback = new Promise<void>((resolve) => { finishPlayback = resolve; });
    const play = vi.spyOn(director, "play").mockResolvedValue(undefined).mockImplementationOnce(({ snapshotSeq }) => {
      didEnterPlayback(snapshotSeq);
      return blockedPlayback;
    });
    const announcedAt: number[] = [];
    const unsubscribeCommits = useGameStore.subscribe((next, previous) => {
      if (next.engineCommitEpoch === previous.engineCommitEpoch) return;
      if (next.advancedMoments?.announced.includes(event)) announcedAt.push(next.lastCommittedSeq);
    });
    const adapter = buildEngineAdapterMock(after, {
      queuedMomentPublication: host ? "ordered-authority" : undefined,
      submitAction: async () => {
        // Fill the animated backlog so the next two nonpriority arrivals share a quiet entry.
        for (let index = 0; index < 4; index++) queued.push(remote(board(1), life()));
        const shown = { state: after, legalResult: buildLegalActionsResult(), seq: nextSnapshotSeq() };
        frames.shown = shown;
        queued.push(processRemoteUpdate(shown, [event], []));
        return { events: life(), delivery: "advanced" };
      },
      getSnapshot: async () => {
        const shown = frames.shown;
        if (!shown) throw new Error("the designation frame was not queued");
        return exact ? shown : { ...shown };
      },
    });
    useGameStore.setState({
      adapter, gameMode: host ? "p2p-host" : "draft-match", aiSeatIds: host ? [2] : [], waitingFor: null,
    });
    try {
      render(createElement(Fragment, null, createElement(OpponentSeatHeader, { playerId: 2 }), createElement(MomentAnnouncer)));
      expect(screen.queryByRole("img", { name: "Monarch" })).not.toBeInTheDocument();
      await act(async () => {
        const dispatched = dispatchActionWithOutcome({ type: "PassPriority" }, 0);
        expect(await enteringPlayback, "the command has captured the earlier board and entered playback").toBe(frames.shown?.seq);
        expect(useGameStore.getState().gameState, "the captured board is still uncommitted").toBe(before);
        laterSeq = nextSnapshotSeq();
        queued.push(processRemoteUpdate(
          { state: after, legalResult: buildLegalActionsResult(), seq: laterSeq }, laterEvents, [],
        ));
        finishPlayback();
        await expect(dispatched).resolves.toEqual({
          status: "superseded", cause: "later-board",
        });
        await Promise.all(queued);
      });
      const shown = frames.shown!;
      expect(shown.seq, "the designation frame is above the committed floor").toBeGreaterThan(floor);
      expect(laterSeq, "a later update owns the merged entry's winning snapshot").toBeGreaterThan(shown.seq);
      expect(useGameStore.getState().lastCommittedSeq, "the merged tail's newer board still commits").toBe(laterSeq);
      expect(useGameStore.getState().gameState).toBe(after);
      expect(useGameStore.getState().eventHistory.filter((item) => item === event), "history keeps the retained event once").toEqual([event]);
      expect(useGameStore.getState().eventHistory.filter((item) => item === laterEvents[0]), "history also keeps the later arrival once")
        .toEqual(laterEvents);
      expect(ran.size, "the merged entry stays quiet").toBe(0);
      expect(announcedAt, "news belongs to the older board's actual commit when its provenance matches").toEqual(exact ? [shown.seq] : []);
      const badge = screen.getByRole("img", { name: "Monarch" });
      expect(badge).toHaveAttribute("data-designation", "monarch");
      expect(badge, "a quiet change has no visual reservation").toBeVisible();
      expect(within(screen.getByRole("status")).queryAllByText("Ada is now the monarch."), "the retained arrival is news")
        .toHaveLength(exact ? 1 : 0);
    } finally {
      finishPlayback();
      play.mockRestore();
      unsubscribeCommits();
      unsubscribe();
      hidden.mockRestore();
      useMultiplayerStore.setState({ playerNames });
    }
  });

  it.each([
    { finalHolder: 2, expected: { phase: "travel", from: expect.objectContaining({ seat: 1 }) } },
    { finalHolder: 1, expected: { phase: "glow" } },
  ])("uses the shown holder before a quiet handoff followed by a live one to seat $finalHolder", async ({ finalHolder, expected }) => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const starts = new Map<number, MomentCue>();
    const unsubscribe = useMomentCues.subscribe(({ cues }) => {
      for (const cue of cues) if (cue.running && !starts.has(cue.id)) starts.set(cue.id, cue);
    });
    const historyLength = useGameStore.getState().eventHistory.length;
    const quiet: GameEvent = { type: "MonarchChanged", data: { player_id: 0 } };
    const live: GameEvent = { type: "MonarchChanged", data: { player_id: finalHolder } };
    const queued: Promise<void>[] = [];
    const after = board(finalHolder);
    const adapter = buildEngineAdapterMock(after, {
      queuedMomentPublication: "ordered-authority",
      submitAction: async () => {
        hidden.mockReturnValue(true);
        document.dispatchEvent(new Event("visibilitychange"));
        queued.push(remote(board(0), [quiet]));
        hidden.mockReturnValue(false);
        queued.push(remote(after, [live]));
        return { events: [], delivery: "advanced" };
      },
    });
    useGameStore.setState({ adapter, gameMode: "p2p-host", aiSeatIds: [2], waitingFor: null });
    try {
      await expect(dispatchActionWithOutcome({ type: "PassPriority" }, 0)).resolves.toEqual({
        status: "superseded", cause: "later-board",
      });
      await Promise.all(queued);
      expect([...starts.values()]).toEqual([expect.objectContaining({ slot: finalHolder, moment: "monarch", ...expected })]);
      expect(useGameStore.getState().gameState).toBe(after);
      expect(useGameStore.getState().eventHistory.slice(historyLength)).toEqual([quiet, live]);
    } finally {
      unsubscribe();
      hidden.mockRestore();
    }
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
      queuedMomentPublication: "ordered-authority",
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
