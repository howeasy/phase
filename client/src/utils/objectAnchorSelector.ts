import type { ObjectId, PlayerId } from "../adapter/types.ts";
import type { AnchorSelectors } from "../hooks/useLiveElementRects.ts";

export function objectAnchorSelector(objectId: ObjectId): string {
  return `[data-object-id="${objectId}"], [data-grouped-ids~="${objectId}"]`;
}

/**
 * The surfaces that stand for an object, most specific first: its own card
 * before a group representative that merely covers it. One comma selector cannot
 * say this, because it matches in document order.
 */
export function objectAnchorSelectors(objectId: ObjectId): AnchorSelectors {
  return [`[data-object-id="${objectId}"]`, `[data-grouped-ids~="${objectId}"]`];
}

/**
 * The surfaces that stand for a seat, most specific first.
 *
 * The rendered seat plate is a `div` (`PlayerHud`, the 1v1 `OpponentHud`, and
 * `OpponentSeatHeader` for a focused opponent); the rail tab that also carries
 * `data-player-hud` is a `button`. Preferring the plate keeps an arrow on the
 * seat's own chrome when both exist, and still finds the tab for a seat whose
 * board is not on screen. The last entry keeps a future element type working.
 */
export function playerAnchorSelectors(playerId: PlayerId): AnchorSelectors {
  return [
    `div[data-player-hud="${playerId}"]`,
    `button[data-player-hud="${playerId}"]`,
    `[data-player-hud="${playerId}"]`,
  ];
}
