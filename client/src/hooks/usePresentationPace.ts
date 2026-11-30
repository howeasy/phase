import { useAnimationStore } from "../stores/animationStore";
import { usePreferencesStore } from "../stores/preferencesStore";

/**
 * The Director captures the user's speed at the start of a run. Before a
 * dispatch or in a direct preview, use the preference itself. The number
 * of queued actions and stack entries never participates in this clock.
 *
 * Both subscriptions are unconditional so hook order never changes.
 */
export function usePresentationPace(): number {
  const paced = useAnimationStore((state) => state.pace);
  const speedPreference = usePreferencesStore((state) => state.animationSpeedMultiplier);
  return paced ?? speedPreference;
}
