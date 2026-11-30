import { SEAT_CLOSE_TOTAL_MS, momentScale } from "../gapsMotion.ts";
import type { Choreography } from "../presenters/types.ts";

/**
 * CR 104.3: a player loses and leaves the game. Their board greys and dims
 * (120 ms), the cards lift away 40 ms apart, and the seat narrows to its Out
 * marker while the others reflow (160 ms) — 380 ms while that covers the last
 * lift, longer on a board whose stagger runs past it. A team that leaves emits
 * one `PlayerLost` per member; the normalizer keeps them in one step and each
 * closes with the same clock, so the team closes together.
 */
export const presentPlayerLost: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "PlayerLost") return;
  const { classic, reduceMotion, snapshotSeq } = context;
  if (reduceMotion) return;

  const timeScale = momentScale(context, effect.pacing ?? 1, SEAT_CLOSE_TOTAL_MS);
  if (!(timeScale > 0)) return;

  classic.spawnSeatClose(event.data.player_id, timeScale, snapshotSeq);
};
