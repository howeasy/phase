import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  EngineAdapter,
  EngineSnapshot,
  GameAction,
  GameState,
  LegalActionsResult,
  SubmitResult,
} from "../../adapter/types";
import { AdapterError, AdapterErrorCode, nextSnapshotSeq } from "../../adapter/types";
import { abandonPendingDispatches, dispatchAction, dispatchActionWithOutcome } from "../dispatch";
import { useAppNotificationStore } from "../../stores/appToastStore";
import { nextGameSessionGeneration, useGameStore } from "../../stores/gameStore";
import { useUiStore } from "../../stores/uiStore";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { manualPassOffered } from "../../viewmodel/passAdmission";
import {
  buildGameState,
  buildLegalActionsResult,
  buildPriorityWaitingFor,
  recommendedPassView,
} from "../../test/factories/gameStateFactory";

const PRIORITY = buildPriorityWaitingFor({ data: { player: 0 } });
const STATE: GameState = buildGameState({ waiting_for: PRIORITY, turn_number: 2 });
const LEGAL: LegalActionsResult = buildLegalActionsResult({
  actions: [{ type: "PassPriority" }] as unknown as GameAction[],
});

function snapshot(seq = nextSnapshotSeq()): EngineSnapshot {
  return { state: STATE, legalResult: LEGAL, seq };
}

function seed(overrides: {
  submitAction?: EngineAdapter["submitAction"];
  getSnapshot?: EngineAdapter["getSnapshot"];
  lastCommittedSeq?: number;
} = {}): EngineAdapter {
  const adapter: EngineAdapter = {
    initialize: vi.fn(async () => undefined),
    initializeGame: vi.fn(async () => ({ events: [] } as SubmitResult)),
    submitAction: overrides.submitAction ?? vi.fn(async () => ({ events: [], log_entries: [] })),
    submitInteraction: vi.fn(async () => ({ events: [], log_entries: [] })),
    getSnapshot: overrides.getSnapshot ?? vi.fn(async () => snapshot()),
    getState: vi.fn(async () => STATE),
    getLegalActions: vi.fn(async () => LEGAL),
    restoreState: vi.fn(async () => undefined),
    dispose: vi.fn(),
  } as unknown as EngineAdapter;
  useGameStore.setState({
    gameId: null,
    gameMode: "ai",
    adapter,
    gameState: STATE,
    waitingFor: PRIORITY,
    legalActions: LEGAL.actions,
    viewerInteraction: null,
    gameSessionGeneration: nextGameSessionGeneration(),
    events: [],
    eventHistory: [],
    logHistory: [],
    nextLogSeq: 0,
    stateHistory: [],
    turnCheckpoints: [],
    pendingUndoId: null,
    lastCommittedSeq: overrides.lastCommittedSeq ?? 0,
  });
  return adapter;
}

beforeEach(() => {
  abandonPendingDispatches();
  useGameStore.setState({ lastCommittedSeq: 0, pendingUndoId: null });
  useUiStore.setState({
    isDragging: false,
    mobileHandGesture: null,
    cardGestureHoldOwners: new Set(),
    draggingGestureOwners: new Set(),
  });
});

describe("dispatchActionWithOutcome", () => {
  it("reports applied only for the commit that took this action's pair", async () => {
    seed();
    await expect(dispatchActionWithOutcome({ type: "PassPriority" }, 0))
      .resolves.toEqual({ status: "applied" });
  });

  it("submits a manual local pass as seat zero on the opponent's turn", async () => {
    const adapter = seed();
    useGameStore.setState({
      gameMode: "local",
      gameState: { ...STATE, active_player: 1, priority_player: 0 },
    });
    await dispatchAction({ type: "PassPriority" });
    expect(adapter.submitAction).toHaveBeenCalledExactlyOnceWith({ type: "PassPriority" }, 0);
    expect(adapter.submitInteraction).not.toHaveBeenCalled();
  });

  it("reports a stale revision-gate drop as superseded, never applied", async () => {
    seed({ lastCommittedSeq: Number.MAX_SAFE_INTEGER });
    const outcome = await dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    expect(outcome).toEqual({ status: "superseded", cause: "stale-commit" });
  });

  it("reports an adapter refusal without raising the generic toast", async () => {
    const showNotification = vi.spyOn(useAppNotificationStore.getState(), "showNotification");
    seed({
      submitAction: vi.fn(async () => {
        throw new AdapterError(
          AdapterErrorCode.ACTION_REJECTED,
          "Engine error: nope",
          true,
          undefined,
          { code: "invalid_action", disposition: "invalid", message: "nope", related_object_ids: [] },
        );
      }),
    });
    const outcome = await dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    expect(outcome.status).toBe("refused");
    expect(showNotification).not.toHaveBeenCalled();
    showNotification.mockRestore();
  });

  it("reports a transport failure as refused", async () => {
    seed({
      submitAction: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    });
    const outcome = await dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    expect(outcome).toMatchObject({ status: "refused" });
  });

  it("reports a duplicate in flight as superseded:duplicate", async () => {
    let release!: () => void;
    const blocked = new Promise<SubmitResult>((resolve) => {
      release = () => resolve({ events: [], log_entries: [] });
    });
    seed({ submitAction: vi.fn(() => blocked) });

    const first = dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    const duplicate = await dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    expect(duplicate).toEqual({ status: "superseded", cause: "duplicate" });
    release();
    await expect(first).resolves.toEqual({ status: "applied" });
  });

  it("reports a queued action the dequeue drops as superseded:queue-dropped", async () => {
    let release!: () => void;
    const blocked = new Promise<SubmitResult>((resolve) => {
      release = () => resolve({ events: [], log_entries: [] });
    });
    // The prompt moves while the queued action waits: the engine's post-action
    // snapshot is a non-priority choice with no actions, so the queued
    // ReorderHand can no longer apply.
    const advancedWaitingFor = {
      type: "OptionalEffectChoice",
      data: { player: 0, source_id: 9, description: "" },
    } as unknown as GameState["waiting_for"];
    const advancedState = buildGameState({ waiting_for: advancedWaitingFor, turn_number: 2 });
    seed({
      submitAction: vi.fn(() => blocked),
      getSnapshot: vi.fn(async () => ({
        state: advancedState,
        legalResult: buildLegalActionsResult({ actions: [] }),
        seq: nextSnapshotSeq(),
      })),
    });

    const first = dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    const queued = dispatchActionWithOutcome({ type: "ReorderHand", data: { order: [1] } }, 0);
    release();
    await expect(first).resolves.toEqual({ status: "applied" });
    await expect(queued).resolves.toEqual({ status: "superseded", cause: "queue-dropped" });
  });

  it("reports an abandoned queue as superseded:abandoned", async () => {
    let release!: () => void;
    const blocked = new Promise<SubmitResult>((resolve) => {
      release = () => resolve({ events: [], log_entries: [] });
    });
    seed({ submitAction: vi.fn(() => blocked) });
    const first = dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    const queued = dispatchActionWithOutcome({ type: "ReorderHand", data: { order: [1] } }, 0);
    abandonPendingDispatches();
    await expect(queued).resolves.toEqual({ status: "superseded", cause: "abandoned" });
    release();
    // The in-flight continuation sees the bumped generation and declines.
    await expect(first).resolves.toEqual({ status: "superseded", cause: "abandoned" });
  });

  it("reports a dispatch refused by a pending undo as superseded:undo", async () => {
    seed();
    useGameStore.setState({ pendingUndoId: 3 });
    await expect(dispatchActionWithOutcome({ type: "PassPriority" }, 0))
      .resolves.toEqual({ status: "superseded", cause: "undo" });
  });

  it("does not submit an automated pass under a held card, and drops one queued behind the mutex", async () => {
    const adapter = seed();
    useGameStore.setState({ autoPassRecommended: true, viewerInteraction: recommendedPassView("old") });
    const hold = "dispatch-test-hold";
    useUiStore.getState().acquireCardGestureHold(hold, { hidesPreview: true });
    await dispatchAction({ type: "PassPriority" }, 0, { automated: true });
    expect(adapter.submitAction).not.toHaveBeenCalled();
    expect(adapter.submitInteraction).not.toHaveBeenCalled();

    // A pass queued before the lift is dropped at dequeue, once the mutex frees.
    useUiStore.getState().releaseCardGestureHold(hold);
    let release!: () => void;
    const blocked = new Promise<SubmitResult>((resolve) => {
      release = () => resolve({ events: [], log_entries: [] });
    });
    (adapter.submitAction as unknown as { mockImplementation: (fn: () => Promise<SubmitResult>) => void })
      .mockImplementation(() => blocked);
    const first = dispatchActionWithOutcome({ type: "ReorderHand", data: { order: [1] } }, 0);
    const queuedPass = dispatchAction({ type: "PassPriority" }, 0, { automated: true });
    useUiStore.getState().acquireCardGestureHold(hold, { hidesPreview: true });
    release();
    await first;
    await queuedPass;
    // Only the in-flight action reached the adapter; the pass was dropped.
    expect(adapter.submitAction).toHaveBeenCalledTimes(1);
    expect(adapter.submitInteraction).not.toHaveBeenCalled();
    useUiStore.getState().releaseCardGestureHold(hold);
  });

  it("submits the standalone manual pass when the full opportunity list is unavailable", async () => {
    const adapter = seed();
    const view = recommendedPassView("standalone");
    const slot = view.opportunities[0];
    if (slot.response.type !== "exactChoices") throw new Error("expected exact pass");
    const submission = { interactionId: slot.interactionId,
      response: { type: "choose" as const, data: { choiceId: slot.response.data.choices[0].id } } };
    useGameStore.setState({ gameMode: "online", viewerInteraction: { ...view, opportunities: [] },
      gameState: { ...STATE, derived: { pass_destination: { type: "Unknown" } } } });
    expect(manualPassOffered(useGameStore.getState())).toBe(false);
    await expect(dispatchAction({ type: "PassPriority" }, 0)).rejects.toMatchObject({
      code: AdapterErrorCode.ACTION_NOT_SENT,
    });
    expect(useAppNotificationStore.getState().notification?.description)
      .toBe("Priority was not passed. No pass is available for this decision.");
    expect(adapter.submitInteraction).not.toHaveBeenCalled();
    useGameStore.setState({ gameState: { ...STATE, derived: {
      pass_destination: { type: "Unknown" }, pass_submission: submission,
    } } });
    expect(manualPassOffered(useGameStore.getState())).toBe(true);
    await dispatchAction({ type: "PassPriority" }, 0);
    expect(adapter.submitInteraction).toHaveBeenCalledExactlyOnceWith(submission, 0);
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it.each([
    [false, false, false], [false, true, false],
    [true, false, false], [true, true, false], [true, false, true],
  ])("queued pass: automated=%s, decision replaced=%s, local hold=%s", async (automated, replaced, hold) => {
    let release!: (result: SubmitResult) => void;
    const gate = new Promise<SubmitResult>((resolve) => { release = resolve; });
    const adapter = seed({
      submitAction: () => gate,
      getSnapshot: async () => ({
        ...snapshot(),
        legalResult: { ...LEGAL, autoPassRecommended: automated,
          viewerInteraction: recommendedPassView(replaced ? "new" : "old") },
      }),
    });
    useGameStore.setState({ autoPassRecommended: automated, viewerInteraction: recommendedPassView("old") });
    const inFlight = dispatchActionWithOutcome({ type: "ReorderHand", data: { order: [1] } }, 0);
    const queued = dispatchAction({ type: "PassPriority" }, 0, { automated });
    const previous = usePreferencesStore.getState().priorityPassingMode;
    try {
      if (hold) usePreferencesStore.setState({ priorityPassingMode: "FullControl" });
      release({ events: [], log_entries: [] });
      if (replaced && !automated) {
        await Promise.all([inFlight, expect(queued).rejects.toMatchObject({ code: AdapterErrorCode.ACTION_NOT_SENT })]);
      } else {
        await Promise.all([inFlight, queued]);
      }
    } finally {
      usePreferencesStore.setState({ priorityPassingMode: previous });
    }
    if (replaced || hold) expect(adapter.submitInteraction).not.toHaveBeenCalled();
    else expect(adapter.submitInteraction).toHaveBeenCalledExactlyOnceWith({
      interactionId: "priority", response: { type: "choose", data: { choiceId: "old" } },
    }, 0);
  });
  it("drops a legacy priority click when a new snapshot offers the same bare pass", async () => {
    let release!: (result: SubmitResult) => void;
    const gate = new Promise<SubmitResult>(resolve => { release = resolve; });
    const submitAction = vi.fn(() => gate);
    seed({ submitAction });
    const first = dispatchActionWithOutcome({ type: "ReorderHand", data: { order: [1] } }, 0);
    const click = dispatchActionWithOutcome({ type: "PassPriority" }, 0);
    release({ events: [], log_entries: [] });
    await first;
    expect(await click).toEqual({ status: "superseded", cause: "queue-dropped" });
    expect(submitAction).toHaveBeenCalledTimes(1);
  });
});
