import { useLayoutEffect, useRef } from "react";
import { trackFlight } from "../../animation/presentationTail.ts";

type Start = (element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) => void;
export type RevealCardPlayback = (element: Element, index: number, start: Start) => void;

/** A reveal owns its mounted cards, not a timer estimating their final frame. */
export function useRevealBatch(
  playCard: RevealCardPlayback, count: number, snapshotSeq: number | undefined, onComplete: () => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const callback = useRef(onComplete);
  const completed = useRef(false);
  const release = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => { callback.current = onComplete; }, [onComplete]);
  // Remeasuring/restarting playback must not briefly unblock dispatch.
  useLayoutEffect(() => {
    release.current = snapshotSeq && !completed.current ? trackFlight(snapshotSeq) : undefined;
    return release.current;
  }, [snapshotSeq]);
  useLayoutEffect(() => {
    if (completed.current) return;
    const animations: Animation[] = [];
    let live = true;
    const finish = () => {
      if (!live || completed.current) return;
      completed.current = true;
      release.current?.();
      callback.current();
    };
    const onVisibility = () => { if (document.hidden) finish(); };
    const start: Start = (element, frames, timing) => {
      try {
        const animation = element.animate?.(frames, timing);
        if (animation) animations.push(animation);
      } catch {
        // A browser that rejects these keyframes has no flight to wait for.
      }
    };
    if (!document.hidden && root.current) {
      let index = 0;
      for (const card of root.current.children) playCard(card, index++, start);
    }
    if (animations.length) {
      document.addEventListener("visibilitychange", onVisibility);
      // Cancellation rejects finished. Do not retire another, still-visible card.
      void Promise.allSettled(animations.map(a => a.finished)).then(finish);
    } else {
      finish();
    }
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisibility);
      for (const animation of animations) animation.cancel();
    };
  }, [playCard, count]);
  return root;
}

export function revealPose(x: number, y: number, scale: number, opacity: number, offset: number): Keyframe {
  return { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity, offset, easing: "ease-in-out" };
}
