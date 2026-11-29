import { useIsPresent } from "framer-motion";
import { useState } from "react";

import type { ObjectId } from "../adapter/types.ts";
import { useAnimationStore } from "../stores/animationStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";

/** Whether a card surface must not paint because a card flight is presenting
 *  its object (see `animationStore.flightVeiledObjectIds`), the pending-cast
 *  hold is the one intended copy (see `holdVeiledObjectIds`), or the surface
 *  began its exit while one was and has not re-entered since. A surface that
 *  mounts with this true skips its entrance: framer reads `initial` only at
 *  mount, so gating `initial` on this value suppresses the entrance for a
 *  veiled mount only. */
export function useFlightVeil(objectId: ObjectId): boolean {
  const veiled = useAnimationStore(
    (s) => s.flightVeiledObjectIds.has(objectId) || s.holdVeiledObjectIds.has(objectId),
  );
  const isPresent = useIsPresent();
  // A surface leaving while veiled stays hidden for its whole exit animation,
  // even if the flight lands first; otherwise it would flash back into view.
  // framer reuses the instance when a same-key child returns mid-exit, so the
  // latch releases once the surface is present again.
  const [exitLatched, setExitLatched] = useState(false);
  const latched = !isPresent && (veiled || exitLatched);
  if (latched !== exitLatched) setExitLatched(latched);
  return veiled || latched;
}

/**
 * Whether a hand surface mounting now can expect no flight to veil it, so it
 * must mount at rest instead of replaying its draw entrance. Two settings
 * remove the draw's presentation before its choreography takes a veil:
 * animation speed 0 (the Director queues nothing) and effects pacing 0
 * (`presentEffect` drops the effect, so no flight is created). One authority
 * for both hands.
 */
export function useHandCardAtRest(): boolean {
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const effectsPacing = usePreferencesStore((s) => s.pacingMultipliers.effects);
  return speed <= 0 || effectsPacing <= 0;
}
