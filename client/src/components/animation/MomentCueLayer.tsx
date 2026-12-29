import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import {
  CUE_PHASE_MS, REDUCED_FADE_MS, cancelCuePhase, finishCuePhase, reportCuePocket, skipCueTravel, startMomentCues, travelStart,
  useMomentCues, useStillMomentMotion,
  type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENT_KINDS, MOMENTS } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { useEachFrame } from "../../hooks/useEachFrame.ts";
import { preloadDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { useEffectiveOffline } from "../../stores/connectivityStore.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { emblemStyle, MomentArt, SeatMomentLabel } from "../hud/MomentCueLabel.tsx";
import { momentBadge, momentRouteClears, restTargets, type MomentSpot } from "../hud/momentPlacement.ts";

const glowOf = (cue: MomentCue) => `${MOMENTS[cue.moment].color}b3`;

const flightMiddle = (from: MomentSpot, to: MomentSpot, size: number): MomentSpot =>
  ({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, size: size * 1.25 });

function flightFrames(from: MomentSpot, middle: MomentSpot, to: MomentSpot, size: number): Keyframe[] {
  return [from, middle, to].map(({ x, y, size: drawnSize }) =>
    ({ transform: `translate(${x - size / 2}px, ${y - size / 2}px) scale(${drawnSize / size})` }));
}

/** Owns the running cue from announcement to the badge handoff. */
export function MomentCueLayer() {
  useLayoutEffect(() => startMomentCues(), []);
  // Offline play skips preloading. A cue uses already-warmed art or falls back to its glyph.
  const offline = useEffectiveOffline();
  useEffect(() => {
    if (!offline) preloadDesignationArt(MOMENT_KINDS.map((kind) => MOMENTS[kind].art.token));
  }, [offline]);
  const cue = useMomentCues((state) => state.cues.find((item) => item.running));
  if (!cue) return null;
  return (
    <>
      <SeatMomentLabel key={cue.id} cue={cue} />
      {cue.phase === "glow" && <CueGlow key={`glow-${cue.id}`} cue={cue} />}
      {cue.phase === "travel" && (
        <div aria-hidden data-moment-overlay="" data-testid="moment-cue-layer"
          style={{ translate: "var(--undo-board-shake, none)" }}
          className={`pointer-events-none fixed inset-0 ${cue.badgeOnly ? "z-0" : GAME_Z_LAYER.momentCue}`}>
          <CueFlight key={cue.id} cue={cue} />
        </div>
      )}
    </>
  );
}

const FADE_OUT: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];

/** The badge's art on its way from the old holder's plate to the new holder's big emblem rest spot. */
function CueFlight({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const phone = useIsPhoneScreen();
  const [path, setPath] = useState<{ size: number; frames: Keyframe[]; canLand: () => boolean } | null>(null);
  const fading = cue.badgeOnly;
  const paintedEndpoint = useRef(false);
  const finished = useRef(false);
  const cancel = () => cancelCuePhase(cue.id, "travel");
  const animation = useCueAnimation(ref, path?.frames ?? null, {
    duration: CUE_PHASE_MS.travel, easing: "cubic-bezier(.4,0,.2,1)", paused: fading,
    onFinish: () => { finished.current = true; }, onCancel: cancel,
  });
  useCueAnimation(ref, fading ? FADE_OUT : null, {
    duration: REDUCED_FADE_MS, easing: "ease-out",
    onFinish: () => reportCuePocket(cue.id, "travel", false), onCancel: cancel,
  });
  useEachFrame(() => {
    if (fading) return;
    if (path) {
      if (!animation.current) skipCueTravel(cue.id);
      else if (finished.current) {
        // Revalidate the fixed endpoint on the handoff frame too: an obstacle that arrives
        // after the first clear frame must fade the flight at its endpoint, never promote
        // the label from the place it measured earlier.
        if (!path.canLand()) {
          // The endpoint fade still owns the flight, but the only possible handoff is the badge.
          flushSync(() => useMomentCues.setState(({ cues }) => ({
            cues: cues.map((item) => item.id === cue.id ? { ...item, badgeOnly: true } : item),
          })));
        } else if (paintedEndpoint.current) finishCuePhase(cue.id, "travel");
        // Only a clear endpoint gets one paint above the grid before handoff.
        else paintedEndpoint.current = true;
      }
      return;
    }
    const target = restTargets.get(cue.id);
    if (!target) return;
    const { spot: to, canLand } = target;
    const from = travelStart(cue);
    if (!from || !cue.from) {
      skipCueTravel(cue.id);
      return;
    }
    const middle = flightMiddle(from, to, to.size);
    if (!momentRouteClears(from, to, cue.from.seat, phone, middle)) {
      flushSync(() => {
        if (canLand()) skipCueTravel(cue.id);
        else reportCuePocket(cue.id, "travel", false);
      });
      return;
    }
    flushSync(() => setPath({
      size: to.size, canLand,
      frames: flightFrames(from, middle, to, to.size),
    }));
  });
  return (
    <div
      ref={ref}
      data-moment-flight={cue.moment}
      className="absolute left-0 top-0 flex items-center justify-center overflow-hidden rounded-full bg-[#0b1120]"
      style={{ ...emblemStyle(path?.size), visibility: path ? undefined : "hidden", boxShadow: `0 0 12px ${glowOf(cue)}` }}
    >
      <MomentArt moment={cue.moment} />
    </div>
  );
}

const BADGE_GLOW: Keyframe[] = [
  { opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "scale(1)", offset: 0.3 }, { opacity: 0, transform: "scale(1)" },
];
const STILL_GLOW: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }];

/** A ring of light for a short cue, including one that waited behind another. */
function CueGlow({ cue }: { cue: MomentCue }) {
  const [home, setHome] = useState<HTMLElement | null>(null);
  // The ring's portal target moves from the live badge to a seat's still picture and back
  // while this cue plays. Keep its elapsed animation time on this cue's glow instance so the
  // replacement ring continues one clock instead of entering again.
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    setHome(momentBadge(cue.slot, cue.moment)?.element ?? null);
  }, [cue.slot, cue.moment]);
  useEachFrame(() => {
    const next = momentBadge(cue.slot, cue.moment)?.element;
    if (!next) flushSync(() => finishCuePhase(cue.id, "glow"));
    else if (next !== home) flushSync(() => setHome(next));
  });
  // Stay inside the badge's stacking context even when a picker raises the entire grid.
  return home && createPortal(<BadgeRing cue={cue} elapsed={elapsed} />, home);
}

function BadgeRing({ cue, elapsed }: { cue: MomentCue; elapsed: { current: number } }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useStillMomentMotion();
  const playback = useCueAnimation(ref, BADGE_GLOW, {
    duration: CUE_PHASE_MS.glow, easing: "ease-out", resume: elapsed,
    onFinish: () => finishCuePhase(cue.id, "glow"), onCancel: () => cancelCuePhase(cue.id, "glow"),
  });
  useLayoutEffect(() => {
    (playback.current?.effect as KeyframeEffect | null)?.setKeyframes(reduced ? STILL_GLOW : BADGE_GLOW);
  }, [playback, reduced]);
  useLayoutEffect(() => {
    reportCuePocket(cue.id, "glow", true);
  }, [cue.id]);
  return (
    <span
      ref={ref}
      aria-hidden
      data-moment-overlay=""
      data-moment-glow={cue.moment}
      className="pointer-events-none absolute inset-0 rounded-[inherit]"
      style={{ boxShadow: `inset 0 0 6px 2px ${glowOf(cue)}` }}
    />
  );
}
