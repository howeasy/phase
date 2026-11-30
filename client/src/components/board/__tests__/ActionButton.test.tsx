import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameState, InteractionPreview, InteractionPreviewRequest, WaitingFor } from "../../../adapter/types";
import { dispatchAction, dispatchResolveAll } from "../../../game/dispatch.ts";
import type * as DispatchModule from "../../../game/dispatch.ts";
import { useGameStore } from "../../../stores/gameStore";
import { useMultiplayerDraftStore } from "../../../stores/multiplayerDraftStore";
import { useMultiplayerStore } from "../../../stores/multiplayerStore";
import { usePreferencesStore } from "../../../stores/preferencesStore";
import { usePriorityAttentionStore } from "../../../stores/priorityAttentionStore";
import { useUiStore } from "../../../stores/uiStore";
import {
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
  buildStackEntry,
  recommendedPassView,
} from "../../../test/factories/gameStateFactory.ts";
import { ActionButton } from "../ActionButton";
import { canPickAttacker } from "../../../game/choiceDraft";
import { seedAttackDraftScenario, seedBlockDraftScenario, seedBlockDraftSupport, seedBlockRooms } from "../../../test/helpers/gameStoreHelpers";

vi.mock("../../../game/dispatch.ts", async (importOriginal) => ({
  ...await importOriginal<typeof DispatchModule>(),
  dispatchAction: vi.fn().mockResolvedValue(undefined),
  dispatchResolveAll: vi.fn(),
}));

function blockerPrompt(): WaitingFor {
  return {
    type: "DeclareBlockers",
    data: {
      player: 0,
      valid_blocker_ids: [100],
      valid_block_targets: { "100": [200] },
      block_capacities: { 100: 1 },
    },
  };
}

function attackerPrompt(): WaitingFor {
  const target = { type: "Player", data: 1 } as const;
  return {
    type: "DeclareAttackers",
    data: {
      player: 0,
      valid_attacker_ids: [100],
      valid_attack_targets: [target],
      valid_attack_targets_by_attacker: { "100": [target] },
    },
  };
}

function priorityPrompt(player = 0): WaitingFor {
  return buildPriorityWaitingFor({ data: { player } });
}

function spellStackEntry(controller = 0) {
  return buildStackEntry({
    id: 1,
    source_id: 1,
    controller,
    kind: { type: "Spell", data: { card_id: 1 } },
  });
}

function createGameState(waitingFor: WaitingFor): GameState {
  return buildGameState({
    turn_number: 4,
    active_player: 1,
    phase: "DeclareBlockers",
    players: buildPlayers([{ id: 0, turns_taken: 2 }, { id: 1, turns_taken: 2 }]),
    priority_player: 0,
    next_object_id: 201,
    rng_seed: 42,
    combat: {
      attackers: [{ object_id: 200, defending_player: 0, attack_target: { type: "Player", data: 0 } }],
      blocker_assignments: {},
      blocker_to_attacker: {},
      blockers_declared_by: [],
      pending_blocker_declaration_events: [],
      damage_assignments: {},
      first_strike_done: false,
      damage_step_index: null,
      pending_damage: [],
      regular_damage_done: false,
    },
    waiting_for: waitingFor,
    auto_pass: { 0: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" } },
  });
}

const initialVisualPreference = usePreferencesStore.getState().priorityAlertVisual;

describe("ActionButton", () => {
  beforeEach(() => {
    const waitingFor = blockerPrompt();
    useGameStore.setState({
      gameState: createGameState(waitingFor),
      waitingFor,
      legalActions: [],
      viewerInteraction: recommendedPassView("pass"),
    });
    useUiStore.setState({
      combatMode: null,
      selectedAttackers: [],
      pendingBlocker: null,
      blockerAssignments: new Map(),
      combatClickHandler: null,
    });
    seedBlockRooms({ 100: [1] });
    useMultiplayerStore.setState({ actionPending: false });
    useMultiplayerDraftStore.setState({ matchPairing: null });
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps blocker controls available while pass-until-end-of-turn is armed", () => {
    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Block with None" })).toBeInTheDocument();
    expect(screen.queryByText("Auto-Passing to End Step...")).not.toBeInTheDocument();
  });

  it("keeps attacker controls available while pass-until-end-of-turn is armed", () => {
    const waitingFor = attackerPrompt();
    useGameStore.setState({
      gameState: {
        ...createGameState(waitingFor),
        phase: "DeclareAttackers",
        active_player: 0,
      },
      waitingFor,
    });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Attack with All" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop passing" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Attack with None" })).not.toBeInTheDocument();
    expect(screen.queryByText("Auto-Passing to End Step...")).not.toBeInTheDocument();
  });

  it("keeps Stop passing while attackers are selected during an armed auto-pass", () => {
    const waitingFor = attackerPrompt();
    useGameStore.setState({
      gameMode: "local",
      gameState: {
        ...createGameState(waitingFor),
        phase: "DeclareAttackers",
        active_player: 0,
      },
      waitingFor,
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, actionPending: false });
    useUiStore.setState({ selectedAttackers: [100], blockerAssignments: new Map() });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Confirm Attackers (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear Attackers" })).toBeInTheDocument();
    // Choosing attackers must not remove the only way out of the session.
    expect(screen.getByRole("button", { name: "Stop passing" })).toBeEnabled();
  });

  it("shows a forced local decision instead of the auto-pass dock, with Stop passing still available", () => {
    const waitingFor: WaitingFor = {
      type: "DiscardChoice",
      data: { player: 0, count: 1, cards: [], source_id: 1, effect_kind: "Discard" },
    };
    useGameStore.setState({
      gameMode: "local",
      gameState: createGameState(waitingFor),
      waitingFor,
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, actionPending: false });

    render(<ActionButton />);

    expect(screen.getByText("Discard a card")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop passing" })).toBeEnabled();
  });

  it("shows resolve when turn decision controller differs from priority player (issue #1218)", () => {
    useGameStore.setState({
      gameMode: "online",
      gameState: {
        ...createGameState(priorityPrompt()),
        turn_decision_controller: 1,
        active_player: 0,
        stack: [spellStackEntry()],
        derived: { pass_destination: { type: "Resolve" } },
      },
      waitingFor: priorityPrompt(),
      viewerInteraction: recommendedPassView("controlled-pass", 1),
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 1, actionPending: false });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Resolve" })).toBeInTheDocument();
  });

  it("keeps priority actions available when end-of-turn auto-pass pauses for an opponent's stack object", () => {
    useGameStore.setState({
      gameMode: "online",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        active_player: 0,
        stack: [spellStackEntry(1)],
        derived: { pass_destination: { type: "Resolve" } },
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 0, actionPending: false });

    render(<ActionButton />);

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(vi.mocked(dispatchAction)).toHaveBeenCalledWith({ type: "PassPriority" });
    expect(screen.getByRole("button", { name: "Stop passing" })).toBeInTheDocument();
  });

  it("does not block Resolve All behind client-side drain state", () => {
    useGameStore.setState({
      gameMode: "online",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {},
        stack: [spellStackEntry()],
        derived: { pass_destination: { type: "Resolve" } },
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 0, actionPending: false });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Resolve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Resolve All" })).toBeEnabled();
  });

  it("starts the same engine consent transaction for local hotseat", () => {
    useGameStore.setState({
      gameMode: "local",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {},
        stack: [spellStackEntry()],
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });

    render(<ActionButton />);

    fireEvent.click(screen.getByRole("button", { name: /^Resolve All/ }));
    expect(vi.mocked(dispatchResolveAll)).toHaveBeenLastCalledWith(0);
  });

  it("starts the same engine consent transaction for AI games", () => {
    useGameStore.setState({
      gameMode: "ai",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {},
        stack: [spellStackEntry()],
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });

    render(<ActionButton />);

    fireEvent.click(screen.getByRole("button", { name: /^Resolve All/ }));
    expect(vi.mocked(dispatchResolveAll)).toHaveBeenLastCalledWith(0);
  });

  it("leaves native AI Resolve All seat ownership to the server", () => {
    useGameStore.setState({
      gameMode: "native-ai",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {},
        stack: [spellStackEntry()],
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });

    render(<ActionButton />);

    fireEvent.click(screen.getByRole("button", { name: /^Resolve All/ }));
    expect(vi.mocked(dispatchResolveAll)).toHaveBeenLastCalledWith(0);
  });

  it("uses the live controller's bot seat binding for a Bot draft match", () => {
    useGameStore.setState({
      gameMode: "draft-match",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {},
        stack: [spellStackEntry()],
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });
    useMultiplayerDraftStore.setState({ matchPairing: { type: "Bot" } as never });

    render(<ActionButton />);

    fireEvent.click(screen.getByRole("button", { name: /^Resolve All/ }));
    expect(vi.mocked(dispatchResolveAll)).toHaveBeenLastCalledWith(0);
  });

  it("claims no AI seats for a vs-human draft match", () => {
    useGameStore.setState({
      gameMode: "draft-match",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {},
        stack: [spellStackEntry()],
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });
    useMultiplayerDraftStore.setState({ matchPairing: { type: "HumanHost" } as never });

    render(<ActionButton />);

    fireEvent.click(screen.getByRole("button", { name: /^Resolve All/ }));
    expect(vi.mocked(dispatchResolveAll)).toHaveBeenLastCalledWith(0);
  });

  it("surfaces an armed UntilStackEmpty session with a cancel affordance while an opponent holds priority", () => {
    useGameStore.setState({
      gameMode: "online",
      gameState: {
        ...createGameState(priorityPrompt(1)),
        phase: "PostCombatMain",
        auto_pass: { 0: { type: "UntilStackEmpty", initial_stack_len: 1 } },
        stack: [spellStackEntry(1)],
      },
      waitingFor: priorityPrompt(1),
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 0, actionPending: false });

    render(<ActionButton />);

    const cancel = screen.getByRole("button", { name: "Stop passing" });
    expect(cancel).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Resolve" })).not.toBeInTheDocument();
    fireEvent.click(cancel);
    expect(vi.mocked(dispatchAction)).toHaveBeenCalledWith({ type: "CancelAutoPass" });
  });

  it("keeps UntilStackEmpty cancel-only when the local player holds priority", () => {
    useGameStore.setState({
      gameMode: "online",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        active_player: 0,
        auto_pass: { 0: { type: "UntilStackEmpty", initial_stack_len: 1 } },
        stack: [spellStackEntry(1)],
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });
    useMultiplayerStore.setState({ activePlayerId: 0, actionPending: false });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Stop passing" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Resolve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resolve All" })).not.toBeInTheDocument();
  });

  it("does not surface an AI recheck session as a human Resolving Stack control", () => {
    useGameStore.setState({
      gameMode: "ai",
      gameState: {
        ...createGameState(priorityPrompt()),
        phase: "PostCombatMain",
        auto_pass: {
          0: {
            type: "UntilStackEmpty",
            initial_stack_len: 1,
            policy: "RecheckNoMeaningfulPriorityAction",
          },
        },
        stack: [spellStackEntry()],
        derived: { pass_destination: { type: "Resolve" } },
      },
      waitingFor: priorityPrompt(),
      legalActions: [],
    });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Resolve" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resolving Stack..." })).not.toBeInTheDocument();
  });

  it("uses the engine's maximum-requirement verdict for Confirm and Skip", async () => {
    const target = { type: "Player", data: 1 } as const;
    const wf: WaitingFor = {
      type: "DeclareAttackers",
      data: {
        player: 0,
        valid_attacker_ids: [100],
        valid_attack_targets: [target],
        valid_attack_targets_by_attacker: { "100": [target] },
        attacker_constraints: { "100": { kind: "MustAttack", defenders: [] } },
      },
    };
    useGameStore.setState({
      gameState: { ...createGameState(wf), phase: "DeclareAttackers", active_player: 0, auto_pass: {} },
      waitingFor: wf,
      legalActions: [],
    });
    useUiStore.setState({ selectedAttackers: [], blockerAssignments: new Map() });

    // Juggernaut: "This creature attacks each combat if able." CR 508.1d
    // forbids declining this free attack. The client reads the verdict only.
    seedAttackDraftScenario([[[100, target]]]);
    await act(async () => { render(<ActionButton />); });
    expect(screen.getByRole("button", { name: "Attack with None" })).toBeDisabled();
    await act(async () => { useUiStore.getState().toggleAttacker(100); });
    const confirm = screen.getByRole("button", { name: "Confirm Attackers (1)" });
    expect(confirm).toBeEnabled();
    await act(async () => { fireEvent.click(confirm); });
    expect(vi.mocked(dispatchAction)).toHaveBeenCalledWith({
      type: "DeclareAttackers",
      data: { attacks: [[100, target]], bands: [] },
    });
  });

  it("keeps a selected attacker with empty engine support unsubmitted", async () => {
    const target = { type: "Player", data: 1 } as const;
    const wf: WaitingFor = {
      type: "DeclareAttackers",
      data: {
        player: 0,
        valid_attacker_ids: [100, 101],
        valid_attack_targets: [target],
        valid_attack_targets_by_attacker: { "100": [target], "101": [] },
      },
    };
    useGameStore.setState({
      gameState: { ...createGameState(wf), phase: "DeclareAttackers", active_player: 0, auto_pass: {} },
      waitingFor: wf,
      legalActions: [],
    });
    useUiStore.setState({ selectedAttackers: [100, 101], blockerAssignments: new Map() });
    vi.mocked(dispatchAction).mockClear();

    // Sea Monster: "This creature can't attack unless defending player
    // controls an Island." CR 508.1b/c: a missing destination cannot be
    // papered over by selecting some other attacker.
    seedAttackDraftScenario([[], [[100, target]]]);
    await act(async () => { render(<ActionButton />); });
    const confirm = screen.getByRole("button", { name: "Confirm Attackers (2)" });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(vi.mocked(dispatchAction)).not.toHaveBeenCalled();
  });

  it("disables Block with None when the engine says the empty draft is incomplete", () => {
    const wf: WaitingFor = {
      type: "DeclareBlockers",
      data: {
        player: 0,
        valid_blocker_ids: [100],
        valid_block_targets: { "100": [200] },
        blocker_constraints: { "100": { kind: "MustBlock" } },
      },
    };
    useGameStore.setState({ gameState: createGameState(wf), waitingFor: wf, legalActions: [] });
    useUiStore.setState({ selectedAttackers: [], blockerAssignments: new Map() });
    seedBlockRooms({ 100: [1] });
    seedBlockDraftSupport([[100, 200]], "incomplete");

    render(<ActionButton />);
    expect(screen.getByRole("button", { name: "Block with None" })).toBeDisabled();
  });

  it("submits every selected blocker pair when the exact engine verdict is confirmable", () => {
    const wf: WaitingFor = {
      type: "DeclareBlockers",
      data: {
        player: 0,
        valid_blocker_ids: [100],
        valid_block_targets: { "100": [200, 201] },
        block_capacities: { 100: 2 },
        blocker_constraints: { "100": { kind: "MustBlock" } },
      },
    };
    useGameStore.setState({ gameState: createGameState(wf), waitingFor: wf, legalActions: [] });
    useUiStore.setState({
      selectedAttackers: [],
      blockerAssignments: new Map([[100, new Set([200, 201])]]),
    });
    seedBlockRooms({ 100: [2, 1] });

    render(<ActionButton />);
    const confirm = screen.getByRole("button", { name: "Confirm Blockers (2)" });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(vi.mocked(dispatchAction)).toHaveBeenCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 200], [100, 201]] },
    });
  });

  it("clears a pending blocker when the engine supplies a new declaration prompt", () => {
    render(<ActionButton />);

    act(() => useUiStore.getState().combatClickHandler?.(100));
    expect(screen.getByText("Select the attacker this blocker should defend against")).toBeInTheDocument();
    expect(useUiStore.getState().pendingBlocker).toBe(100);

    const nextPrompt = blockerPrompt();
    act(() => {
      useGameStore.setState({
        gameState: createGameState(nextPrompt),
        waitingFor: nextPrompt,
      });
      seedBlockRooms({ 100: [1] });
      seedBlockDraftScenario([[], [[100, 200]]]);
    });

    expect(screen.queryByText("Select the attacker this blocker should defend against")).not.toBeInTheDocument();
    expect(useUiStore.getState().pendingBlocker).toBeNull();
    act(() => useUiStore.getState().combatClickHandler?.(100));
    act(() => useUiStore.getState().combatClickHandler?.(200));
    act(() => seedBlockDraftSupport([]));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "DeclareBlockers", data: { assignments: [[100, 200]] },
    });
  });

  it("Reset Blocks also drops a pending blocker", () => {
    render(<ActionButton />);

    act(() => useUiStore.getState().combatClickHandler?.(100));
    act(() => useUiStore.getState().combatClickHandler?.(200));
    expect(screen.getByText("Select the attacker this blocker should defend against")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset Blocks" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reset Blocks" }));

    expect(screen.queryByText("Select the attacker this blocker should defend against")).not.toBeInTheDocument();
    expect(useUiStore.getState().pendingBlocker).toBeNull();
    expect(useUiStore.getState().blockerAssignments.size).toBe(0);
    act(() => seedBlockDraftSupport([[100, 200]]));
    act(() => useUiStore.getState().combatClickHandler?.(100));
    act(() => useUiStore.getState().combatClickHandler?.(200));
    act(() => seedBlockDraftSupport([]));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "DeclareBlockers", data: { assignments: [[100, 200]] },
    });
  });

  it("shows blocker controls when turn decision controller differs from blocking player (issue #1199)", () => {
    useGameStore.setState({
      gameMode: "online",
      gameState: createGameState(blockerPrompt()),
      waitingFor: blockerPrompt(),
      legalActions: [],
    });
    useGameStore.setState((state) => ({
      gameState: state.gameState
        ? {
            ...state.gameState,
            turn_decision_controller: 1,
            active_player: 0,
          }
        : state.gameState,
    }));
    useMultiplayerStore.setState({ activePlayerId: 1, actionPending: false });

    render(<ActionButton />);

    expect(screen.getByRole("button", { name: "Block with None" })).toBeInTheDocument();
  });

  // An armed auto-pass survives every prompt the engine pauses on, so every
  // dock that renders during one must keep the single stop control. These
  // cases pin the docks that lost it. The engine accepts CancelAutoPass during
  // any prompt, so the client is the only thing that can strand the session.
  describe("armed auto-pass stop control", () => {
    beforeEach(() => {
      useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, actionPending: false });
      useMultiplayerDraftStore.setState({ matchPairing: null });
      vi.mocked(dispatchAction).mockClear();
    });

    function showDock(waitingFor: WaitingFor, overrides: Partial<GameState> = {}) {
      useGameStore.setState({
        gameMode: "online",
        gameState: { ...createGameState(waitingFor), ...overrides },
        waitingFor,
        legalActions: [],
      });
      render(<ActionButton />);
    }

    function expectStopPassingDispatches() {
      const stop = screen.getByRole("button", { name: "Stop passing" });
      expect(stop).toBeEnabled();
      fireEvent.click(stop);
      expect(vi.mocked(dispatchAction)).toHaveBeenCalledWith({ type: "CancelAutoPass" });
    }

    it("keeps Stop passing while an opponent declares attackers", () => {
      const target = { type: "Player", data: 1 } as const;
      showDock(
        {
          type: "DeclareAttackers",
          data: {
            player: 1,
            valid_attacker_ids: [100],
            valid_attack_targets: [target],
            valid_attack_targets_by_attacker: { "100": [target] },
          },
        },
        { phase: "DeclareAttackers", active_player: 1, priority_player: 1 },
      );

      expect(screen.getByRole("button", { name: "Waiting" })).toBeDisabled();
      expectStopPassingDispatches();
    });

    it("keeps Stop passing while an opponent declares blockers", () => {
      const waitingFor: WaitingFor = {
        type: "DeclareBlockers",
        data: {
          player: 1,
          valid_blocker_ids: [100],
          valid_block_targets: { "100": [200] },
        },
      };
      showDock(waitingFor, { active_player: 1, priority_player: 1 });

      expect(screen.getByRole("button", { name: "Waiting" })).toBeDisabled();
      expectStopPassingDispatches();
    });

    it("keeps Stop passing while the local seat assigns combat damage", () => {
      showDock(
        {
          type: "AssignCombatDamage",
          data: {
            player: 0,
            attacker_id: 200,
            total_damage: 3,
            blockers: [{ blocker_id: 100, lethal_minimum: 1 }],
            trample: null,
            defending_player: 1,
            attack_target: { type: "Player", data: 1 },
          },
        },
        { phase: "CombatDamage", active_player: 0, priority_player: 0 },
      );

      expectStopPassingDispatches();
    });

    it("keeps Stop passing while an opponent assigns combat damage", () => {
      showDock(
        {
          type: "AssignCombatDamage",
          data: {
            player: 1,
            attacker_id: 200,
            total_damage: 3,
            blockers: [{ blocker_id: 100, lethal_minimum: 1 }],
            trample: null,
            defending_player: 0,
            attack_target: { type: "Player", data: 0 },
          },
        },
        { phase: "CombatDamage", active_player: 1, priority_player: 1 },
      );

      expect(screen.getByRole("button", { name: "Waiting" })).toBeDisabled();
      expectStopPassingDispatches();
    });

    it("keeps Stop passing while the local seat answers Resolve All consent", () => {
      showDock(
        { type: "ResolveAllConsent", data: { epoch: 1, representative: 0 } },
        { phase: "PostCombatMain", active_player: 0, priority_player: 0, stack: [spellStackEntry()] },
      );

      // Discriminating: this is the consent dock, not the auto-pass dock.
      expect(screen.getByRole("button", { name: /^Resolve All/ })).toBeDisabled();
      expectStopPassingDispatches();
    });
  });

  describe("priority attention", () => {
    beforeEach(() => {
      usePriorityAttentionStore.getState().publish({ cue: "none", chimeCount: 0 });
      usePreferencesStore.setState({ priorityAlertVisual: true });
      useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, actionPending: false });
      useGameStore.setState({
        gameMode: "online",
        gameState: {
          ...createGameState(priorityPrompt()),
          phase: "PreCombatMain",
          active_player: 0,
          turn_decision_controller: 0,
          auto_pass: {},
          derived: { pass_destination: { type: "Step", data: "BeginCombat" } },
        },
        waitingFor: priorityPrompt(),
      });
    });

    afterEach(() => {
      usePriorityAttentionStore.getState().publish({ cue: "none", chimeCount: 0 });
      usePreferencesStore.setState({ priorityAlertVisual: initialVisualPreference });
    });

    it.each([
      [{ type: "Step", data: "BeginCombat" }, "To Beginning of Combat"],
      [{ type: "Step", data: "End" }, "To End Step"],
      [{ type: "NextTurn" }, "To Next Turn"],
      [{ type: "Unknown" }, "Pass"],
    ] as const)("renders the projected destination without advancing locally: %j", (destination, label) => {
      useGameStore.setState((state) => ({
        gameState: { ...state.gameState!, derived: { ...state.gameState!.derived, pass_destination: destination } },
      }));
      render(<ActionButton />);
      const pass = screen.getByRole("button", { name: label });
      expect(pass).toHaveTextContent("Pass priority · Space");
      fireEvent.click(pass);
      expect(dispatchAction).toHaveBeenCalledWith({ type: "PassPriority" });
    });

    it("disables the primary pass when the decision offers no pass", () => {
      useGameStore.setState(s => ({
        gameState: { ...s.gameState!, derived: { pass_destination: null } },
        legalActions: [{ type: "PassPriority" }],
      }));
      render(<ActionButton />);
      expect(screen.getByRole("button", { name: "Pass" })).toBeDisabled();
    });

    it.each(["empty", "stack"] as const)("cues only the primary %s-stack action and tracks alert state", (stackMode) => {
      if (stackMode === "stack") {
        useGameStore.setState((state) => ({
          gameState: { ...state.gameState!, stack: [spellStackEntry()], derived: { pass_destination: { type: "Resolve" } } },
        }));
      }
      render(<ActionButton />);
      const primary = screen.getByRole("button", { name: stackMode === "stack" ? "Resolve" : "To Beginning of Combat" });
      const secondary = screen.getByRole("button", { name: stackMode === "stack" ? "Resolve All" : "Pass turn" });
      expect(primary).not.toHaveClass("priority-attention-glow");

      act(() => usePriorityAttentionStore.getState().publish({ cue: "announced", chimeCount: 1 }));
      expect(primary).toHaveClass("priority-attention-glow");
      expect(primary).not.toHaveClass("priority-attention-glow-escalated");
      expect(secondary).not.toHaveClass("priority-attention-glow");

      act(() => usePriorityAttentionStore.getState().publish({ cue: "reminded", chimeCount: 1 }));
      expect(primary).toHaveClass("priority-attention-glow", "priority-attention-glow-escalated");
      expect(secondary).not.toHaveClass("priority-attention-glow");

      act(() => usePreferencesStore.getState().setPriorityAlertVisual(false));
      expect(primary).not.toHaveClass("priority-attention-glow");
      expect(primary).not.toHaveClass("priority-attention-glow-escalated");

      act(() => usePreferencesStore.getState().setPriorityAlertVisual(true));
      expect(primary).toHaveClass("priority-attention-glow", "priority-attention-glow-escalated");

      act(() => usePriorityAttentionStore.getState().publish({ cue: "none", chimeCount: 1 }));
      expect(primary).not.toHaveClass("priority-attention-glow");
      expect(primary).not.toHaveClass("priority-attention-glow-escalated");
    });
  });
});

describe("blocker preview lifecycle", () => {
  beforeEach(() => {
    const waitingFor = blockerPrompt();
    useGameStore.setState({
      gameMode: "local", gameState: createGameState(waitingFor), waitingFor,
      legalActions: [], pendingUndoId: null,
    });
    useMultiplayerStore.setState({ isSpectator: false, actionPending: false });
    useUiStore.getState().clearCombatSelection();
    seedBlockRooms({ 100: [1] });
    vi.mocked(dispatchAction).mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("keeps editing during a delayed reply and accepts only the latest exact proposal", async () => {
    const prompt: WaitingFor = { type: "DeclareBlockers", data: {
      player: 0, valid_blocker_ids: [100], valid_block_targets: { 100: [200, 201] },
      block_capacities: { 100: 2 },
    } };
    useGameStore.setState({ waitingFor: prompt, gameState: createGameState(prompt) });
    seedBlockRooms({ 100: [2, 1] });
    const scenario = seedBlockDraftScenario([[[100, 200], [100, 201]]], false);
    const pending: { request: InteractionPreviewRequest; resolve: (answer: InteractionPreview) => void }[] = [];
    scenario.previewInteraction.mockImplementation((request) => {
      const reply = Promise.withResolvers<InteractionPreview>();
      pending.push({ request, resolve: reply.resolve });
      return reply.promise;
    });
    render(<ActionButton />);
    act(() => useUiStore.getState().combatClickHandler?.(100));
    act(() => useUiStore.getState().combatClickHandler?.(200));
    act(() => useUiStore.getState().combatClickHandler?.(201));
    expect(useUiStore.getState().blockDraftProposal?.get(100)).toEqual(new Set([200, 201]));
    expect(useUiStore.getState().blockerAssignments.size).toBe(0);
    expect(screen.getByRole("button", { name: "Confirm Blockers (2)" })).toBeDisabled();

    const latest = pending.at(-1)!;
    await act(async () => latest.resolve(scenario.answer(latest.request)));
    expect(screen.getByRole("button", { name: "Confirm Blockers (2)" })).toBeEnabled();
    await act(async () => {
      for (const earlier of pending.slice(0, -1)) earlier.resolve(scenario.answer(earlier.request));
    });
    expect(useUiStore.getState().blockerAssignments.get(100)).toEqual(new Set([200, 201]));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (2)" }));
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({
      type: "DeclareBlockers", data: { assignments: [[100, 200], [100, 201]] },
    });
  });

  it.each(["unsupported", "no-draft", "refused", "timeout"] as const)(
    "%s preview leaves an explicit authoritative submission and a working retry",
    async (failure) => {
      if (failure === "timeout") vi.useFakeTimers();
      const scenario = seedBlockDraftScenario([[], [[100, 200]]], false);
      if (failure === "unsupported") {
        useGameStore.setState((s) => ({ adapter: { ...s.adapter!, previewInteraction: undefined } }));
      } else if (failure === "no-draft") {
        scenario.previewInteraction.mockImplementation(async (request) => ({
          ...scenario.answer(request), draft: null,
          status: { type: "rejected", data: { reason: "constraintUnsatisfied" } },
          outcome: "rejected", summaries: ["confirmUnavailable"],
          progress: { selected: 0, minimum: 0, maximum: null, aggregate: null, confirmable: false },
        }));
      } else if (failure === "refused") {
        scenario.previewInteraction.mockRejectedValue(new Error("Preview refused"));
      } else {
        scenario.previewInteraction.mockImplementation(() => Promise.withResolvers<InteractionPreview>().promise);
      }
      render(<ActionButton />);
      act(() => useUiStore.getState().combatClickHandler?.(100));
      act(() => useUiStore.getState().combatClickHandler?.(200));
      await act(async () => {
        if (failure === "timeout") vi.advanceTimersByTime(5000);
      });
      expect(useUiStore.getState().blockerAssignments.size).toBe(0);
      const submit = screen.getByRole("button", { name: "Submit Blockers for Validation" });
      expect(submit).toBeEnabled();
      fireEvent.click(submit);
      expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({
        type: "DeclareBlockers", data: { assignments: [[100, 200]] },
      });

      scenario.previewInteraction.mockImplementation(async (request) => scenario.answer(request));
      useGameStore.setState((s) => ({ adapter: { ...s.adapter!, previewInteraction: scenario.previewInteraction } }));
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry block preview" })));
      expect(screen.getByRole("button", { name: "Confirm Blockers (1)" })).toBeEnabled();
      expect(useUiStore.getState().blockDraftProposal).toBeNull();
      expect(useUiStore.getState().blockerAssignments.get(100)).toEqual(new Set([200]));
    },
  );
});

describe("combat preview admission through the real client ingress", () => {
  beforeEach(() => {
    useUiStore.setState(useUiStore.getInitialState());
    useMultiplayerStore.setState({ isSpectator: false, actionPending: false });
    vi.mocked(dispatchAction).mockClear();
  });
  afterEach(cleanup);

  it.each(["all", "group", "drag"] as const)("does not install Silent Arbiter's illegal %s batch", async (path) => {
    const target = { type: "Player", data: 1 } as const;
    const prompt: WaitingFor = { type: "DeclareAttackers", data: {
      player: 0, valid_attacker_ids: [100, 101], valid_attack_targets: [target],
      valid_attack_targets_by_attacker: { 100: [target], 101: [target] },
    } };
    useGameStore.setState({ gameMode: "local", waitingFor: prompt, pendingUndoId: null,
      gameState: { ...createGameState(prompt), phase: "DeclareAttackers", active_player: 0, auto_pass: {} } });
    // Silent Arbiter: "No more than one creature can attack each combat."
    const scenario = seedAttackDraftScenario([[], [[100, target]], [[101, target]]]);
    await act(async () => { render(<ActionButton />); });
    await act(async () => { useUiStore.getState().stageAttacker(100, target); });
    expect(useUiStore.getState().attackTargetAssignments.get(100)).toEqual(target);
    await act(async () => {
      const ui = useUiStore.getState();
      if (path === "all") ui.selectAllAttackers([100, 101]);
      else if (path === "group") ui.setGroupSelectedAttackers([100, 101], [100, 101]);
      else ui.stageAttacker(101, target);
    });
    expect(scenario.previewInteraction).toHaveBeenCalled();
    expect(useUiStore.getState().selectedAttackers).toEqual([100]);
    expect([...useUiStore.getState().attackTargetAssignments]).toEqual([[100, target]]);
    expect(dispatchAction).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm Attackers (1)" })); });
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({
      type: "DeclareAttackers", data: { attacks: [[100, target]], bands: [] },
    });
  });

  it("selects a taxed attacker and reaches payment for the legal one-creature attack", async () => {
    const target = { type: "Player", data: 1 } as const;
    const prompt: WaitingFor = { type: "DeclareAttackers", data: {
      player: 0, valid_attacker_ids: [100, 101], valid_attack_targets: [target],
      valid_attack_targets_by_attacker: { 100: [target], 101: [target] },
    } };
    useGameStore.setState({ gameMode: "local", waitingFor: prompt, pendingUndoId: null,
      gameState: { ...createGameState(prompt), phase: "DeclareAttackers", active_player: 0, auto_pass: {} } });
    // Propaganda: "Creatures can't attack you unless their controller pays {2}
    // for each creature they control that's attacking you." Silent Arbiter:
    // "No more than one creature can attack each combat." Each one-creature
    // attack is legal but taxed; the empty draft is confirmable and free.
    seedAttackDraftScenario([[], [[100, target]], [[101, target]]],
      (declaration) => declaration.length > 0);
    await act(async () => { render(<ActionButton />); });

    // The empty draft's confirmable verdict contains no free addition, so the
    // source gate must offer the engine's own candidates instead.
    expect(canPickAttacker(100)).toBe(true);
    expect(canPickAttacker(101)).toBe(true);

    await act(async () => { useUiStore.getState().toggleAttacker(100); });
    expect(useUiStore.getState().selectedAttackers).toEqual([100]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Confirm Attackers (1)" })); });
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({
      type: "DeclareAttackers", data: { attacks: [[100, target]], bands: [] },
    });
  });

  it("keeps an unavailable attack edit off-board and permits explicit validation and retry", async () => {
    const prompt = attackerPrompt();
    const target = { type: "Player", data: 1 } as const;
    useGameStore.setState({ gameMode: "local", waitingFor: prompt, pendingUndoId: null,
      gameState: { ...createGameState(prompt), phase: "DeclareAttackers", active_player: 0, auto_pass: {} } });
    const scenario = seedAttackDraftScenario([[], [[100, target]]]);
    useGameStore.setState((s) => ({ adapter: { ...s.adapter!, previewInteraction: undefined } }));
    await act(async () => { render(<ActionButton />); });
    await act(async () => { useUiStore.getState().toggleAttacker(100); });
    expect(useUiStore.getState().selectedAttackers).toEqual([]);
    expect(useUiStore.getState().attackDraftProposal?.selected).toEqual([100]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Submit Attackers for Validation" })); });
    expect(dispatchAction).toHaveBeenCalledWith({
      type: "DeclareAttackers", data: { attacks: [[100, target]], bands: [] },
    });
    useGameStore.setState((s) => ({ adapter: { ...s.adapter!, previewInteraction: scenario.previewInteraction } }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry attack preview" })); });
    expect(useUiStore.getState().attackDraftProposal).toBeNull();
    expect(useUiStore.getState().selectedAttackers).toEqual([100]);
  });

  it("retains a rejected Menace draft's frontier without installing an illegal completed block", async () => {
    const prompt: WaitingFor = { type: "DeclareBlockers", data: {
      player: 0, valid_blocker_ids: [100, 101], valid_block_targets: { 100: [200], 101: [200] },
      block_capacities: { 100: 1, 101: 1 },
    } };
    useGameStore.setState({ gameMode: "local", waitingFor: prompt, pendingUndoId: null,
      gameState: { ...createGameState(prompt), auto_pass: {} } });
    seedBlockRooms({ 100: [1], 101: [1] });
    seedBlockDraftScenario([[], [[100, 200], [101, 200]]], false);
    await act(async () => { render(<ActionButton />); });
    await act(async () => {
      useUiStore.getState().combatClickHandler?.(100);
      useUiStore.getState().combatClickHandler?.(200);
    });
    expect(screen.getByRole("button", { name: "Confirm Blockers (1)" })).toBeDisabled();
    await act(async () => {
      useUiStore.getState().combatClickHandler?.(101);
      useUiStore.getState().combatClickHandler?.(200);
    });
    const confirm = screen.getByRole("button", { name: "Confirm Blockers (2)" });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({
      type: "DeclareBlockers", data: { assignments: [[100, 200], [101, 200]] },
    });
  });
});
