import { useLayoutEffect, useRef, type RefObject } from "react";

import { usePreferencesStore } from "../stores/preferencesStore.ts";

/**
 * Plays `keyframes` on an element of a moment cue while they are set, at the
 * animation speed, also when that changes midway. The element holds the last
 * frame until the keyframes change or it goes away. Pass keyframes that keep
 * their identity: new ones start the animation again.
 */
export function useCueAnimation(
  ref: RefObject<HTMLElement | null>,
  keyframes: Keyframe[] | null,
  { duration, easing = "linear" }: { duration: number; easing?: string },
): RefObject<Animation | null> {
  const current = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !keyframes || typeof node.animate !== "function") return;
    const animation = node.animate(keyframes, { duration, easing, fill: "both" });
    current.current = animation;
    const followSpeed = () => {
      const pace = usePreferencesStore.getState().animationSpeedMultiplier;
      // At speed 0 the cue's owner has already ended it.
      if (pace > 0) animation.playbackRate = 1 / pace;
    };
    followSpeed();
    const stop = usePreferencesStore.subscribe(followSpeed);
    return () => {
      stop();
      animation.cancel();
      current.current = null;
    };
  }, [ref, keyframes, duration, easing]);
  return current;
}
