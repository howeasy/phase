/**
 * One colour for one meaning on the board.
 *
 * A **dashed outline** says "you could pick this"; a **solid ring** says
 * "picked or committed". Attack is orange, block is sky, a valid target is
 * lime, and "you may play or activate" is cyan. These strings are the single
 * authority for those four colours and their two mark styles, so the
 * battlefield, the stack, the HUD, the zone piles and the dialogs cannot drift
 * apart. They carry no game meaning by themselves — every caller supplies the
 * engine- or prompt-derived fact that decides whether the mark applies.
 */

/** Dashed lime: this object is one of the current prompt's legal targets. */
export const TARGET_MARK =
  "outline-2 outline-dashed outline-offset-2 outline-lime-300 shadow-[0_0_0_2px_rgba(0,0,0,0.75),0_0_16px_4px_rgba(163,230,53,0.5)]";

/** Dashed orange: this creature may be declared as an attacker now. */
export const ATTACK_MARK =
  "outline-2 outline-dashed outline-offset-2 outline-orange-400 shadow-[0_0_0_2px_rgba(0,0,0,0.7),0_0_14px_4px_rgba(251,146,60,0.45)]";

/** Solid orange: this creature is a selected or committed attacker. */
export const ATTACK_RING =
  "ring-2 ring-orange-400 shadow-[0_0_12px_3px_rgba(251,146,60,0.7)]";

/** Dashed sky: this creature may be declared as a blocker now. */
export const BLOCK_MARK =
  "outline-2 outline-dashed outline-offset-2 outline-sky-400 shadow-[0_0_0_2px_rgba(0,0,0,0.7),0_0_14px_4px_rgba(56,189,248,0.45)]";

/** Solid sky: this creature is a picked or committed blocker. */
export const BLOCK_RING =
  "ring-2 ring-sky-400 shadow-[0_0_12px_3px_rgba(56,189,248,0.7)]";
