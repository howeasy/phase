import { useReducedMotion } from "framer-motion";

import { useGameStore } from "../stores/gameStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { stillPendingCastId } from "../viewmodel/pendingCast.ts";

/** The card the hand leaves out while it is being targeted. With motion on, the held copy at the
 *  side hides it through the flight veil; with motion off there is no held copy, and the stack
 *  entry alone stands for it. */
export function useStillPendingCast(): number | null {
  const reducedMotion = useReducedMotion();
  const instant = usePreferencesStore((s) => s.animationSpeedMultiplier <= 0);
  return useGameStore((s) => reducedMotion || instant ? stillPendingCastId(s.waitingFor) : null);
}
