import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, REDUCED_FADE_MS, finishCuePhase, finishNightFade,
  markCueArrived, reportCuePocket, useMomentCues,
} from "../momentCues.ts";

export const placeCueLabel = (id: number) => reportCuePocket(id, "label", true);
export const pauseCueLabel = (id: number) => reportCuePocket(id, "label", false);
export const placeCueGlow = (id: number) => reportCuePocket(id, "glow", true);
export const finishCueTravel = (id: number) => finishCuePhase(id, "travel");

/** Fake renderer for the queue-only suites. The component suite drives actual WAAPI completions. */
export function startTestCueRenderer() {
  interface Track {
    key: string | object;
    left: number;
    done: () => void;
    timer?: number;
    started: number;
    pace: number;
  }
  let phaseTrack: Track | undefined;
  let tintTrack: Track | undefined;
  const track = (prior: Track | undefined, key: Track["key"] | undefined, duration: number, done: () => void, paused = false) => {
    const now = performance.now();
    if (prior?.timer !== undefined) {
      window.clearTimeout(prior.timer);
      prior.timer = undefined;
      prior.left -= (now - prior.started) / prior.pace;
    }
    if (key === undefined) return;
    const pace = usePreferencesStore.getState().animationSpeedMultiplier;
    const next = prior?.key === key ? prior : { key, left: duration, done, started: now, pace };
    next.started = now;
    next.pace = pace;
    if (!paused && pace > 0) next.timer = window.setTimeout(() => {
      next.timer = undefined;
      next.left = 0;
      next.done();
    }, Math.max(0, next.left * pace));
    return next;
  };
  const update = () => {
    const { cues, nightFade } = useMomentCues.getState();
    const cue = cues.find((other) => other.running);
    if (!cue || cue.phase === "travel") phaseTrack = track(phaseTrack, undefined, 0, () => {});
    else {
      const { id, phase, reducedFold, arrived } = cue;
      const duration = phase === "fold" ? (arrived ? BIG_EMBLEM_MS.tail : reducedFold ? REDUCED_FADE_MS : BIG_EMBLEM_MS.glide)
        : phase === "label" ? BIG_CUE_MS.label : CUE_PHASE_MS[phase];
      phaseTrack = track(phaseTrack, `${id}:${phase}:${!!reducedFold}:${!!arrived}`, duration,
        () => phase === "fold" && !arrived ? markCueArrived(id) : finishCuePhase(id, phase),
        (phase === "label" || phase === "glow") && !cue.armed);
    }
    tintTrack = track(tintTrack, nightFade ?? undefined, nightFade?.ms ?? 0, () => {
      if (nightFade) finishNightFade(nightFade);
    });
  };
  const stopQueue = useMomentCues.subscribe(update);
  const stopPace = usePreferencesStore.subscribe(update);
  return () => {
    stopQueue();
    stopPace();
    window.clearTimeout(phaseTrack?.timer);
    window.clearTimeout(tintTrack?.timer);
  };
}
