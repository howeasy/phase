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
/** 150 ms fade in/out (framer reduced-motion / zero animation speed drop it). */
const TRANSITION = "transition-shadow duration-150";

export interface PendingChoiceRing {
  /** Whether this surface is the source of the pending choice. */
  isSource: boolean;
  /** Ring + glow classes, or `""` when this surface is not the source. */
  ringClass: string;
  /** Whether the surface should animate the ring in/out. */
  transition: boolean;
}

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
 * The pending-choice ring for surfaces that swap classes on an existing node.
 */
export function usePendingChoiceRing(
  objectId: ObjectId | null | undefined,
  coveredIds?: readonly ObjectId[],
): PendingChoiceRing {
  const isSource = useIsPendingChoiceSource(objectId, coveredIds);
  const reduceMotion = useReducedMotion();
  const animationSpeedMultiplier = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const transition = !(reduceMotion === true || animationSpeedMultiplier === 0);
  return { isSource, ringClass: isSource ? RING : "", transition };
}

/**
 * The pending-choice ring class for one class-swap surface: ring + glow while
 * this card is the source, and (when motion is allowed) the shadow transition
 * even when it is not.
 *
 * The ring is static: no pulse or lift. Reduced motion and animation speed 0
 * disable the shadow transition.
 *
 * The shadow transition is returned even when this card is NOT the source: the
 * class-swap surfaces keep one class string, so the frame that drops the ring
 * and shadow must still carry `transition-shadow` for the removal to animate.
 */
export function usePendingChoiceRingClass(
  objectId: ObjectId | null | undefined,
  coveredIds?: readonly ObjectId[],
): string {
  const { ringClass, transition } = usePendingChoiceRing(objectId, coveredIds);
  if (!transition) return ringClass;
  return ringClass ? `${ringClass} ${TRANSITION}` : TRANSITION;
}
