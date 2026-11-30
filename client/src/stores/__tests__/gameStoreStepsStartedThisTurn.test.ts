/**
 * The phase tiles read the engine's own `steps_started_this_turn` tally off
 * the committed board. These tests pin the store half of that contract: an
 * accepted commit installs the snapshot's tally with the rest of the engine
 * pair, and a dropped (stale) pair never overwrites the newer tally the board
 * is showing.
 */
import { beforeEach, describe, expect, it } from "vitest";

import type { EngineSnapshot, Phase } from "../../adapter/types";
import { nextSnapshotSeq } from "../../adapter/types";
import {
  buildGameState,
  buildLegalActionsResult,
  buildPriorityWaitingFor,
} from "../../test/factories/gameStateFactory";
import { useGameStore } from "../gameStore";

const PRIORITY = buildPriorityWaitingFor({ data: { player: 0 } });

function snapshotOf(
  phase: Phase,
  steps: Partial<Record<Phase, number>>,
  seq: number = nextSnapshotSeq(),
): EngineSnapshot {
  return {
    state: buildGameState({
      phase,
      steps_started_this_turn: steps,
      waiting_for: PRIORITY,
    }),
    legalResult: buildLegalActionsResult({ actions: [] }),
    seq,
  };
}

describe("gameStore steps_started_this_turn", () => {
  beforeEach(() => {
    useGameStore.getState().reset();
  });

  it("installs the committed snapshot's tally as part of the engine pair", () => {
    const accepted = useGameStore.getState().commitEngineSnapshot(
      snapshotOf("DeclareAttackers", {
        Upkeep: 1,
        Draw: 1,
        PreCombatMain: 1,
        BeginCombat: 1,
        DeclareAttackers: 1,
      }),
    );

    expect(accepted).toBe(true);
    expect(useGameStore.getState().gameState?.steps_started_this_turn).toEqual({
      Upkeep: 1,
      Draw: 1,
      PreCombatMain: 1,
      BeginCombat: 1,
      DeclareAttackers: 1,
    });
  });

  it("never lets a dropped pair replace the tally the board is showing", () => {
    useGameStore
      .getState()
      .commitEngineSnapshot(snapshotOf("BeginCombat", { Upkeep: 1, BeginCombat: 2 }, 50));

    const accepted = useGameStore
      .getState()
      .commitEngineSnapshot(snapshotOf("Upkeep", { Upkeep: 1 }, 40));

    expect(accepted).toBe(false);
    expect(useGameStore.getState().gameState?.steps_started_this_turn).toEqual({
      Upkeep: 1,
      BeginCombat: 2,
    });
  });
});
