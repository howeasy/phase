/** Combat marks are display-only: callers supply engine/prompt membership. */

/** Dashed lime: an engine/prompt-provided legal object target. */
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
