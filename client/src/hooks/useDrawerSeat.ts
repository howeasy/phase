import type { PlayerId } from "../adapter/types.ts";
import { useGameStore } from "../stores/gameStore.ts";
import type { DrawerSeat } from "../stores/preferencesStore.ts";
import { getAllOpponentIds } from "../viewmodel/gameStateView.ts";
import { usePerspectivePlayerId } from "./usePlayerId.ts";

/** Match GameBoard's split HUD slots, even when only the focused seat is
 * visible. Missing seats have no persistent role; never save slot -1. */
export function useDrawerSeat(playerId: PlayerId | null): DrawerSeat | null {
  const perspective = usePerspectivePlayerId();
  const gameState = useGameStore((s) => s.gameState);
  if (playerId === null || !gameState) return null;
  if (playerId === perspective) return "self";
  const slot = getAllOpponentIds(gameState, perspective).indexOf(playerId);
  return slot < 0 ? null : `opponent:${slot}`;
}
