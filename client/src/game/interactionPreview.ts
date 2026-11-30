import type { InteractionPreview, InteractionPreviewRequest } from "../adapter/types";
import { SPECTATOR_PLAYER_ID } from "../constants/game";
import { getPlayerId } from "../hooks/usePlayerId";
import { useGameStore } from "../stores/gameStore";

/**
 * Ask the active adapter to preview an interaction response. Resolving `null` means this
 * transport cannot preview, or the engine advanced while the request ran — in both cases the
 * caller renders its own defined no-answer state rather than an error. An adapter or transport
 * FAILURE rejects, exactly as the mana-payment preview does; the caller catches it.
 */
export async function previewInteractionResponse(
  request: InteractionPreviewRequest,
  actor: number = getPlayerId(),
): Promise<InteractionPreview | null> {
  const { adapter, gameState, gameMode, gameSessionGeneration, pendingUndoId } = useGameStore.getState();
  if (!adapter || !gameState || pendingUndoId !== null || gameMode === "spectate" || actor === SPECTATOR_PLAYER_ID) {
    return null;
  }
  if (!adapter.previewInteraction) return null;
  const previewEpoch = useGameStore.getState().engineCommitEpoch;
  const preview = await adapter.previewInteraction(request, actor);
  const live = useGameStore.getState();
  return live.adapter === adapter && live.gameSessionGeneration === gameSessionGeneration
    && live.engineCommitEpoch === previewEpoch && live.pendingUndoId === null ? preview : null;
}
