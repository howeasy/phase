import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import {
  buildCopyTargetChoiceWaitingFor,
  buildGameState,
  buildPlayers,
} from "../../../test/factories/gameStateFactory.ts";
import { EnchantmentsBadge } from "../EnchantmentsBadge.tsx";

const CURSE_ID = 408;
const PILOTED_SEAT = 1;

function seed(options: {
  turnControl: boolean;
  waitingFor: Extract<WaitingFor, { type: "CopyTargetChoice" }>;
}) {
  const gameState = buildGameState({
    players: buildPlayers([0, 1]),
    seat_order: [0, 1],
    active_player: PILOTED_SEAT,
    derived: { auras_attached_to_player: { [String(PILOTED_SEAT)]: [CURSE_ID] } },
    waiting_for: options.waitingFor,
    ...(options.turnControl ? { turn_decision_controller: 0 } : {}),
  });
  useGameStore.setState({ gameMode: "local", gameState, waitingFor: options.waitingFor });
}

describe("EnchantmentsBadge actionable highlight", () => {
  afterEach(() => {
    cleanup();
    useGameStore.getState().reset();
  });

  // CR 723.1 / CR 723.3: the engine addresses the prompt to the piloted seat 1
  // while the REAL seat 0 answers it. Authorization is `canActForWaitingState`
  // plus the engine's object-choice set, so the badge must light up.
  it("lights a choosable Aura under turn control when the prompt names the piloted seat", () => {
    seed({
      turnControl: true,
      waitingFor: buildCopyTargetChoiceWaitingFor({
        data: { player: PILOTED_SEAT, source_id: 1, valid_targets: [CURSE_ID] },
      }),
    });

    render(<EnchantmentsBadge playerId={PILOTED_SEAT} />);

    expect(document.querySelector("button")?.getAttribute("data-actionable")).toBe("true");
  });

  // Paired negative: the same fixture without turn control belongs to seat 1,
  // which this client does not answer for. Without this row the positive could
  // pass because the badge always glowed.
  it("stays quiet when the prompt belongs to a seat this client does not answer for", () => {
    seed({
      turnControl: false,
      waitingFor: buildCopyTargetChoiceWaitingFor({
        data: { player: PILOTED_SEAT, source_id: 1, valid_targets: [CURSE_ID] },
      }),
    });

    render(<EnchantmentsBadge playerId={PILOTED_SEAT} />);

    expect(document.querySelector("button")?.getAttribute("data-actionable")).toBeNull();
  });
});
