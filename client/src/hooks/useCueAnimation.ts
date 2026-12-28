import { useLayoutEffect, useRef, type RefObject } from "react";

import { cuePace } from "../animation/momentCues.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";

interface CueAnimationOptions {
  duration: number;
  easing?: string;
  endDelay?: number;
  paused?: boolean;
  /** Resume from this many milliseconds of animation time and record the played time here while
   *  mounted, so an element replaced mid-animation continues the same clock. Omitted, every
   *  animation starts at zero and leaves the caller's state untouched. */
  resume?: { current: number };
  onFinish?: () => void;
  onCancel?: () => void;
  arrival?: { tail: number; notify: () => void };
}

/**
 * Plays `keyframes` on an element of a moment cue while they are set, at the
 * animation speed, also when that changes midway. The element holds the last
 * frame until the keyframes change or it goes away. Pass keyframes that keep
 * their identity: new ones start the animation again.
 */
export function useCueAnimation(
  ref: RefObject<HTMLElement | null>,
  keyframes: Keyframe[] | null,
  { duration, easing = "linear", endDelay = 0, paused = false, resume, onFinish, onCancel, arrival }: CueAnimationOptions,
): RefObject<Animation | null> {
  const current = useRef<Animation | null>(null);
  const pausedHere = useRef<Animation | null>(null);
  const callbacks = useRef({ onFinish, onCancel, arrival });
  useLayoutEffect(() => {
    callbacks.current = { onFinish, onCancel, arrival };
  }, [onFinish, onCancel, arrival]);
  const reportsCompletion = !!onFinish;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !keyframes) return;
    if (typeof node.animate !== "function") {
      let cancelled = false;
      if (reportsCompletion) queueMicrotask(() => {
        if (cancelled) return;
        callbacks.current.arrival?.notify();
        callbacks.current.onFinish?.();
      });
      return () => { cancelled = true; };
    }
    const animation = node.animate(keyframes, { duration, easing, endDelay, fill: "both" });
    current.current = animation;
    const pace = cuePace();
    if (pace > 0) animation.playbackRate = 1 / pace;
    const end = duration + endDelay;
    const resumeAt = resume ? Math.min(end, Math.max(0, resume.current)) : 0;
    if (resumeAt > 0) {
      animation.currentTime = resumeAt;
      if (reportsCompletion && resumeAt >= end) animation.finish();
    }
    const stop = usePreferencesStore.subscribe((next, previous) => {
      const nextPace = cuePace(next);
      if (nextPace > 0 && nextPace !== cuePace(previous)) animation.updatePlaybackRate(1 / nextPace);
    });
    const complete = () => {
      if (current.current === animation) callbacks.current.onFinish?.();
    };
    const cancelled = () => {
      if (current.current === animation) callbacks.current.onCancel?.();
    };
    if (reportsCompletion) void animation.finished.then(() => {
      if (current.current !== animation) return;
      const handoff = callbacks.current.arrival;
      if (!handoff) { complete(); return; }
      if (pausedHere.current === animation) return; // A fade now owns this fold.
      // Extend this effect rather than starting a separate tail clock.
      animation.effect!.updateTiming({ endDelay: endDelay + handoff.tail });
      animation.currentTime = duration + endDelay;
      animation.play();
      void animation.finished.then(complete, cancelled);
      handoff.notify();
    }, cancelled);
    return () => {
      stop();
      if (resume && typeof animation.currentTime === "number" && Number.isFinite(animation.currentTime)) {
        resume.current = Math.min(end, Math.max(0, animation.currentTime));
      }
      if (pausedHere.current === animation) pausedHere.current = null;
      current.current = null;
      animation.cancel();
    };
  }, [ref, keyframes, duration, easing, endDelay, reportsCompletion, resume]);
  useLayoutEffect(() => {
    const animation = current.current;
    if (paused && animation) {
      animation.pause();
      pausedHere.current = animation;
    } else if (pausedHere.current) {
      pausedHere.current.play();
      pausedHere.current = null;
    }
  }, [paused, keyframes, duration, easing, endDelay, reportsCompletion]);
  return current;
}
