import type { useGameStore } from "../stores/gameStore.ts";

type PassInputs = Pick<ReturnType<typeof useGameStore.getState>, "gameState" | "waitingFor" | "legalActions">;

/** Manual admission only. An older engine supplied the action list but not a label. */
export function manualPassOffered({ gameState, waitingFor, legalActions }: PassInputs): boolean {
  if (!gameState || waitingFor?.type !== "Priority") return false;
  const destination = gameState.derived?.pass_destination;
  return destination === undefined
    ? legalActions.some(action => action.type === "PassPriority")
    : destination !== null;
}
