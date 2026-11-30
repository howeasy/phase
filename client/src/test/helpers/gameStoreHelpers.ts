import { act } from "react";
import { vi } from "vitest";

import type { GameAction, GameState, WaitingFor } from "../../adapter/types";
import { useGameStore, type GameStore } from "../../stores/gameStore";
import { buildGameState } from "../factories/gameStateFactory";
import type { BlockRooms } from "../../game/choiceDraft";
import { useUiStore } from "../../stores/uiStore";

/** Install the local worker's projected rows for a component test. The real
 * public-offer → WASM projection is exercised in wasmLegalActions.integration. */
export function seedBlockRooms(rooms: BlockRooms) {
  const { waitingFor: prompt, gameSessionGeneration: generation, viewerInteraction: viewer } = useGameStore.getState();
  if (prompt?.type !== "DeclareBlockers") throw new Error("Expected a blocker offer");
  const offer = { prompt, generation, viewer, rooms };
  useUiStore.setState({ blockOffer: offer });
  return offer;
}

type GameStoreTestState = Partial<GameStore> & {
  dispatch?: GameStore["dispatch"];
  gameState?: GameState;
  legalActions?: GameAction[];
  waitingFor?: WaitingFor | null;
};

export function setGameStoreForTest({
  gameState = buildGameState(),
  waitingFor = gameState.waiting_for,
  dispatch = vi.fn().mockResolvedValue([]),
  legalActions,
  ...overrides
}: GameStoreTestState = {}) {
  act(() => {
    useGameStore.setState({
      gameState,
      waitingFor,
      dispatch,
      ...(legalActions === undefined ? {} : { legalActions }),
      ...overrides,
    });
  });

  return { dispatch, gameState, waitingFor };
}
