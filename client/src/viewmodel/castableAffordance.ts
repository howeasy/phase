/**
 * "You may play or activate" — one colour, cyan, matching the hand's playable
 * ring and the battlefield's activatable ring. Castability is a property of the
 * object in its zone, so these strings only describe the mark; the caller owns
 * the engine-derived fact.
 */
export const CASTABLE_AFFORDANCE_IDLE =
  "ring-1 ring-cyan-400/60 hover:ring-cyan-300";

export const CASTABLE_AFFORDANCE_ACTIVE =
  "ring-2 ring-cyan-400/60 shadow-[0_0_12px_3px_rgba(34,211,238,0.55)]";
