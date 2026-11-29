import { useReducedMotion } from "framer-motion";

import type { ObjectId } from "../adapter/types.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { useUiStore } from "../stores/uiStore.ts";

/**
 * 441: the steady cyan "this is what the popup is about" ring worn while the
 * ability chooser (`useUiStore().pendingAbilityChoice`) is open. The colour
 * values match the cyan ring `PermanentCard.tsx` already paints.
 */
const RING = "ring-2 ring-cyan-300 shadow-[0_0_14px_4px_rgba(103,232,249,0.55)]";
/** `vfxQuality === "minimal"`: the ring without the glow. */
const RING_MINIMAL = "ring-2 ring-cyan-300";
/** 150 ms fade in/out (framer reduced-motion / zero animation speed drop it). */
const TRANSITION = "transition-shadow duration-150";

/**
 * Whether this card is the source of the pending ability choice.
 *
 * A boolean selector, so opening/closing the chooser re-renders only the card
 * it names. `coveredIds` lets a collapsed group's representative answer for a
 * member it stands in for (see `data-grouped-ids` in `PermanentCard.tsx`).
 */
export function useIsPendingChoiceSource(
  objectId: ObjectId | null | undefined,
  coveredIds?: readonly ObjectId[],
): boolean {
  return useUiStore((s) => {
    const pendingId = s.pendingAbilityChoice?.objectId;
    if (pendingId == null || objectId == null) return false;
    return pendingId === objectId || (coveredIds?.includes(pendingId) ?? false);
  });
}

/**
 * The pending-choice ring class for one surface, or `""` when this card is not
 * the source.
 *
 * The spec (441 §2) makes the ring static: no pulse, no lift. It only fades in
 * and out over 150 ms, and that transition is dropped entirely when the player
 * prefers reduced motion or has animation speed at 0.
 */
export function usePendingChoiceRingClass(
  objectId: ObjectId | null | undefined,
  coveredIds?: readonly ObjectId[],
): string {
  const isSource = useIsPendingChoiceSource(objectId, coveredIds);
  const reduceMotion = useReducedMotion();
  const animationSpeedMultiplier = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  if (!isSource) return "";
  const ring = vfxQuality === "minimal" ? RING_MINIMAL : RING;
  const still = reduceMotion === true || animationSpeedMultiplier === 0;
  return still ? ring : `${ring} ${TRANSITION}`;
}
