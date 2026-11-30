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

export interface PendingChoiceRing {
  /** Whether this surface is the source of the pending choice. */
  isSource: boolean;
  /** Ring + glow classes, or `""` when this surface is not the source. */
  ringClass: string;
  /**
   * Ring + glow classes on every surface, source or not. An always-mounted
   * overlay paints these permanently and toggles only its opacity; a
   * conditionally mounted node cannot fade the shadow out when the source
   * class disappears in the same render.
   */
  baseRingClass: string;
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
 * The pending-choice ring for one surface.
 *
 * Surfaces that can keep a persistent node (the ring is always mounted and
 * only its opacity changes) use `baseRingClass` + `transition` + `isSource`
 * directly (`PermanentCard`). `usePendingChoiceRingClass` composes the
 * class-swap variant for surfaces whose ring lives on an existing node.
 */
export function usePendingChoiceRing(
  objectId: ObjectId | null | undefined,
  coveredIds?: readonly ObjectId[],
): PendingChoiceRing {
  const isSource = useIsPendingChoiceSource(objectId, coveredIds);
  const reduceMotion = useReducedMotion();
  const animationSpeedMultiplier = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  const transition = !(reduceMotion === true || animationSpeedMultiplier === 0);
  const baseRingClass = vfxQuality === "minimal" ? RING_MINIMAL : RING;
  if (!isSource) return { isSource, ringClass: "", baseRingClass, transition };
  return { isSource, ringClass: baseRingClass, baseRingClass, transition };
}

/**
 * The pending-choice ring class for one class-swap surface: ring + glow while
 * this card is the source, and (when motion is allowed) the shadow transition
 * even when it is not.
 *
 * The spec (441 §2) makes the ring static: no pulse, no lift. It only fades in
 * and out over 150 ms, and that transition is dropped entirely when the player
 * prefers reduced motion or has animation speed at 0.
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
