import type { Choreography } from "../presenters/types.ts";

/**
 * CR 104.3: a player loses and leaves the game. Their board greys and dims
 * (120 ms), the cards lift away 40 ms apart, and the seat narrows to its Out
 * marker while the others reflow (160 ms) — 380 ms while that covers the last
 * lift, longer on a board whose stagger runs past it. A team that leaves emits
 * one `PlayerLost` per member; the normalizer keeps them in one step, each
 * closes with the same clock, and the split grid reflows once for the whole
 * team.
 *
 * The step carries no nominal wait of its own: how long the close lasts depends
 * on the surfaces actually drawn (a collapsed pile of tokens lifts one card),
 * which only the presenter can see. It reports the motion it started, and the
 * step is held for exactly that; under reduced motion nothing runs and nothing
 * is waited for.
 */
export const presentPlayerLost: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "PlayerLost") return;
  const { classic, holdStepFor, pace, reduceMotion, snapshotSeq, stepEffects } = context;
  if (reduceMotion) return;

  // The held step covers the close at any length, so it is not squeezed into
  // the step's own duration.
  const timeScale = pace * (effect.pacing ?? 1);
  if (!(timeScale > 0)) return;

  const departing = stepEffects.flatMap((stepEffect) =>
    stepEffect.event.type === "PlayerLost" ? [stepEffect.event.data.player_id] : [],
  );
  const heldMs = classic.spawnSeatClose(event.data.player_id, timeScale, snapshotSeq, departing);
  if (heldMs > 0) holdStepFor?.(heldMs);
};
