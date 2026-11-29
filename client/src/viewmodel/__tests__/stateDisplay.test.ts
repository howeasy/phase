import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { WaitingFor } from "../../adapter/types.ts";
import {
  repoRoot,
  rustEnumVariants,
} from "../../adapter/__tests__/rustEnumVariants.ts";
import {
  buildGameState,
  buildPriorityWaitingFor,
  buildStackEntry,
} from "../../test/factories/gameStateFactory.ts";
import {
  DECISION_BY_VARIANT,
  autoPassKind,
  seatAttentionTone,
  stateDisplayFor,
  waitingActors,
} from "../stateDisplay.ts";

const PRIORITY_MINE = buildPriorityWaitingFor({ data: { player: 0 } });
const PRIORITY_THEIRS = buildPriorityWaitingFor({ data: { player: 1 } });

function display(
  waitingFor: WaitingFor | null,
  overrides: Partial<Parameters<typeof stateDisplayFor>[0]> = {},
) {
  return stateDisplayFor({
    gameState: buildGameState({ turn_number: 4, active_player: 0, stack: [] }),
    waitingFor,
    perspective: 0,
    canActLocal: waitingFor?.type === "Priority" && waitingFor.data.player === 0,
    autoPass: null,
    spectating: false,
    ...overrides,
  });
}

const MULLIGAN_BOTH: WaitingFor = {
  type: "MulliganDecision",
  data: {
    pending: [
      { player: 1, mulligan_count: 0, phase: { type: "Declare" } },
      { player: 0, mulligan_count: 0, phase: { type: "Declare" } },
    ],
    free_first_mulligan: false,
  },
};

describe("stateDisplay", () => {
  it("classifies every WaitingFor variant in both the TS union and Rust enum", () => {
    const source = readFileSync(
      join(repoRoot(), "crates/engine/src/types/game_state.rs"),
      "utf8",
    );
    expect(Object.keys(DECISION_BY_VARIANT).sort())
      .toEqual(rustEnumVariants(source, "WaitingFor").sort());
  });

  it("derives the actor for every documented exception", () => {
    expect(waitingActors(null)).toEqual([]);
    expect(waitingActors({ type: "GameOver", data: { winner: null } })).toEqual([]);
    expect(waitingActors(MULLIGAN_BOTH)).toEqual([1, 0]);
    expect(waitingActors({
      type: "OpeningHandBottomCards",
      data: {
        pending: [{ player: 1, count: 2 }, { player: 0, count: 1 }],
        reason: { type: "TinyLeadersMultiCommander" },
      },
    })).toEqual([1, 0]);
    expect(waitingActors({
      type: "ResolveAllConsent",
      data: { epoch: 3, representative: 1 },
    })).toEqual([1]);
    expect(waitingActors({
      type: "VoteChoice",
      data: { player: 0, actor: { type: "Delegated", data: 1 } },
    } as unknown as WaitingFor)).toEqual([1]);
    expect(waitingActors({
      type: "VoteChoice",
      data: { player: 0, actor: { type: "SubjectActs" } },
    } as unknown as WaitingFor)).toEqual([0]);
    expect(waitingActors({
      type: "AssistPayment",
      data: { caster: 0, chosen: 1 },
    } as unknown as WaitingFor)).toEqual([1]);
    expect(waitingActors({
      type: "LoopShortcut",
      data: { proposer: 1 },
    } as unknown as WaitingFor)).toEqual([1]);
    expect(waitingActors({
      type: "PrecastCopyShortcutOffer",
      data: { proposer: 1 },
    } as unknown as WaitingFor)).toEqual([1]);
    expect(waitingActors({
      type: "PhysicalContest",
      data: { contest: {}, source_id: 1 },
    } as unknown as WaitingFor)).toEqual([]);
    expect(waitingActors({
      type: "ResolveAllReady",
      data: { epoch: 3 },
    })).toEqual([]);
    expect(waitingActors(PRIORITY_MINE)).toEqual([0]);
  });

  it("keeps turn 0 before the first turn and hides the bead entirely", () => {
    const state = display(PRIORITY_MINE, {
      gameState: buildGameState({ turn_number: 0, active_player: 0, phase: "Untap" }),
    });
    expect(state.turn).toBe("beforeGame");
    expect(state.phase).toBe("Untap");
  });

  it("lights the local side emerald for local priority", () => {
    const state = display(PRIORITY_MINE);
    expect(state.act).toBe("me");
    expect(state.light).toEqual({ side: "bottom", tone: "emerald" });
    expect(state.status).toEqual({ kind: "priority", mine: true });
    expect(state.dock).toEqual({ kind: "priority", mine: true, stack: false });
  });

  it("lights the opponent side rose and keeps the dock inert", () => {
    const state = display(PRIORITY_THEIRS, { canActLocal: false });
    expect(state.act).toBe("them");
    expect(state.light).toEqual({ side: "top", tone: "rose" });
    expect(state.status).toEqual({ kind: "priority", mine: false });
    expect(state.dock).toEqual({ kind: "priority", mine: false, stack: false });
  });

  it("adds Resolve All to the dock only when the stack is non-empty", () => {
    const state = display(PRIORITY_MINE, {
      gameState: buildGameState({
        turn_number: 4,
        active_player: 0,
        stack: [buildStackEntry({ id: 1 })],
      }),
    });
    expect(state.dock).toEqual({ kind: "priority", mine: true, stack: true });
  });

  it("treats a shared mulligan as both seats in amber", () => {
    const state = display(MULLIGAN_BOTH, { canActLocal: false });
    expect(state.act).toBe("both");
    expect(state.light).toEqual({ side: "both", tone: "amber" });
    expect(state.status).toEqual({ kind: "mulligan", mine: true });
    expect(state.dock).toEqual({ kind: "decision", decision: "mulligan", mine: true });
  });

  it("turns the local light amber while an auto-pass session is armed", () => {
    const state = display(PRIORITY_THEIRS, {
      canActLocal: false,
      autoPass: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" },
    });
    expect(state.act).toBe("auto");
    expect(state.light).toEqual({ side: "bottom", tone: "amber" });
    expect(state.status).toEqual({ kind: "autoPass", autoPass: "turnBoundary" });
    expect(state.dock).toEqual({ kind: "autoPass", autoPass: "turnBoundary" });
  });

  it("keeps combat on the combat tone and offers Stop passing as the secondary", () => {
    const attackers: WaitingFor = {
      type: "DeclareAttackers",
      data: { player: 0, valid_attacker_ids: [] },
    };
    const state = display(attackers, {
      autoPass: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" },
    });
    expect(state.act).toBe("me");
    expect(state.light.tone).toBe("emerald");
    expect(state.status.kind).toBe("decision");
    expect(state.dock).toEqual({ kind: "attackers", mine: true });
    expect(state.autoPass).toBe("turnBoundary");
  });

  it("classifies auto-pass modes, ignoring the AI recheck policy", () => {
    expect(autoPassKind(null)).toBe("none");
    expect(autoPassKind({ type: "UntilTurnBoundary", until: "EndOfCurrentTurn" })).toBe("turnBoundary");
    expect(autoPassKind({ type: "UntilTurnBoundary", until: "MyNextTurnStart" })).toBe("myNextTurn");
    expect(autoPassKind({ type: "UntilStackEmpty", initial_stack_len: 1 })).toBe("stackResolving");
    expect(autoPassKind({
      type: "UntilStackEmpty",
      initial_stack_len: 1,
      policy: "RecheckNoMeaningfulPriorityAction",
    })).toBe("none");
  });

  it("puts a spectator on the acting seat's side in rose, with no local dock", () => {
    const top = display(PRIORITY_THEIRS, { spectating: true, canActLocal: false });
    expect(top.act).toBe("them");
    expect(top.light).toEqual({ side: "top", tone: "rose" });
    expect(top.dock).toEqual({ kind: "none" });

    const bottom = display(PRIORITY_MINE, { spectating: true, canActLocal: false });
    expect(bottom.act).toBe("me");
    expect(bottom.light).toEqual({ side: "bottom", tone: "rose" });
    expect(bottom.status).toEqual({ kind: "priority", mine: false });
  });

  it("shows Resolve All consent and Physical Contest without inventing a dock submit", () => {
    const consent = display({
      type: "ResolveAllConsent",
      data: { epoch: 2, representative: 0 },
    }, { canActLocal: false });
    expect(consent.status).toEqual({ kind: "resolveAllConsent", mine: true });
    expect(consent.dock).toEqual({ kind: "resolveAllConsent", mine: true });

    const contest = display({
      type: "PhysicalContest",
      data: { contest: {}, source_id: 1 },
    } as unknown as WaitingFor, { canActLocal: false });
    expect(contest.act).toBe("both");
    expect(contest.light).toEqual({ side: "both", tone: "amber" });
    expect(contest.status).toEqual({ kind: "contest" });
    expect(contest.dock).toEqual({ kind: "none" });
  });

  it("pulses only the plate whose seat must act", () => {
    const both = display(MULLIGAN_BOTH, { canActLocal: false });
    expect(seatAttentionTone(both, 0)).toBe("amber");
    expect(seatAttentionTone(both, 1)).toBe("amber");
    expect(seatAttentionTone(display(PRIORITY_MINE), 0)).toBe("emerald");
    expect(seatAttentionTone(display(PRIORITY_MINE), 1)).toBeNull();
  });

  it("keeps the auto-pass pulse on the bottom plate, not the opponent holding priority", () => {
    const state = display(PRIORITY_THEIRS, {
      canActLocal: false,
      autoPass: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" },
    });

    expect(state.act).toBe("auto");
    expect(seatAttentionTone(state, 0)).toBe("amber");
    expect(seatAttentionTone(state, 1)).toBeNull();
  });

  it("shows a forced local decision instead of the amber auto-pass dock", () => {
    const discard: WaitingFor = {
      type: "DiscardChoice",
      data: { player: 0, count: 1, cards: [], source_id: 1, effect_kind: "Discard" },
    };
    const state = display(discard, {
      canActLocal: true,
      autoPass: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" },
    });

    expect(state.act).toBe("me");
    expect(state.light).toEqual({ side: "bottom", tone: "emerald" });
    expect(state.status).toEqual({ kind: "decision", decision: "discard", mine: true });
    expect(state.dock).toEqual({ kind: "decision", decision: "discard", mine: true });
    // The session is still armed, so the stop control remains available.
    expect(state.autoPass).toBe("turnBoundary");
  });

  it("resolves turn control against the rendered perspective, not the real seat", () => {
    const state = stateDisplayFor({
      gameState: buildGameState({
        turn_number: 4,
        active_player: 1,
        turn_decision_controller: 0,
        stack: [],
      }),
      waitingFor: PRIORITY_THEIRS,
      perspective: 1,
      canActLocal: true,
      autoPass: null,
      spectating: false,
    });

    expect(state.perspective).toBe(1);
    expect(state.act).toBe("me");
    expect(seatAttentionTone(state, 1)).toBe("emerald");
    expect(seatAttentionTone(state, 0)).toBeNull();
  });

  it("gives a Physical Contest's shared light to every rendered area without an actor", () => {
    const contest = display({
      type: "PhysicalContest",
      data: { contest: {}, source_id: 1 },
    } as unknown as WaitingFor, { canActLocal: false });

    expect(contest.actors).toEqual([]);
    expect(contest.act).toBe("both");
    expect(seatAttentionTone(contest, 0)).toBe("amber");
    expect(seatAttentionTone(contest, 1)).toBe("amber");
  });
});
