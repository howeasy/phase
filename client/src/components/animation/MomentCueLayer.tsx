import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  CUE_PHASE_MS, REDUCED_FADE_MS, finishCuePhase, reportCuePocket, skipCueTravel, startMomentCues, travelStart, useMomentCues,
  type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENT_KINDS, MOMENTS } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { preloadDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { emblemStyle, MomentArt, SeatMomentLabel } from "../hud/MomentCueLabel.tsx";
import { momentRouteClears, momentSpot, restTargets, type MomentSpot } from "../hud/momentPlacement.ts";

const glowOf = (cue: MomentCue) => `${MOMENTS[cue.moment].color}b3`;

const flightMiddle = (from: MomentSpot, to: MomentSpot, size: number): MomentSpot =>
  ({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, size: size * 1.25 });

function flightFrames(from: MomentSpot, middle: MomentSpot, to: MomentSpot, size: number): Keyframe[] {
  return [from, middle, to].map(({ x, y, size: drawnSize }) =>
    ({ transform: `translate(${x - size / 2}px, ${y - size / 2}px) scale(${drawnSize / size})` }));
}

/** Draws the running cue without changing the board's badges. */
export function MomentCueLayer() {
  useLayoutEffect(() => startMomentCues(), []);
  useEffect(() => preloadDesignationArt(
    MOMENT_KINDS.map((kind) => MOMENTS[kind].art.token),
  ), []);
  const cue = useMomentCues((state) => state.cues.find((item) => item.running));
  if (!cue) return null;
  return (
    <>
      <SeatMomentLabel key={cue.id} cue={cue} />
      {(cue.phase === "travel" || cue.phase === "glow") && (
        <div aria-hidden data-moment-overlay="" data-testid="moment-cue-layer"
          className={`pointer-events-none fixed inset-0 ${cue.phase === "travel" && cue.badgeOnly ? "z-0" : GAME_Z_LAYER.momentCue}`}>
          {cue.phase === "travel" ? <CueFlight key={cue.id} cue={cue} /> : <CueGlow key={cue.id} cue={cue} />}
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
  const animation = useCueAnimation(ref, path?.frames ?? null, {
    duration: CUE_PHASE_MS.travel, easing: "cubic-bezier(.4,0,.2,1)", paused: fading,
    onFinish: () => { finished.current = true; },
  });
  useCueAnimation(ref, fading ? FADE_OUT : null, {
    duration: REDUCED_FADE_MS, easing: "ease-out",
    onFinish: () => reportCuePocket(cue.id, "travel", false),
  });
  useEachFrame(() => {
    if (fading) return;
    if (path) {
      if (!animation.current) skipCueTravel(cue.id);
      else if (finished.current) {
        // Only a clear endpoint gets one paint above the grid before handoff.
        if (paintedEndpoint.current) finishCuePhase(cue.id, "travel");
        else if (path.canLand()) paintedEndpoint.current = true;
        // The endpoint fade still owns the flight, but the only possible handoff is the badge.
        else flushSync(() => useMomentCues.setState(({ cues }) => ({
          cues: cues.map((item) => item.id === cue.id ? { ...item, badgeOnly: true } : item),
        })));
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

const GLOW: Keyframe[] = [
  { opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "scale(1.15)", offset: 0.3 }, { opacity: 0, transform: "scale(1.5)" },
];
const BADGE_GLOW: Keyframe[] = [
  { opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "scale(1)", offset: 0.3 }, { opacity: 0, transform: "scale(1)" },
];
const STILL_GLOW: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }];

/** A ring of light for a short cue, including one that waited behind another. */
function CueGlow({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [spot, setSpot] = useState<MomentSpot | null>(null);
  const badgeOnly = cue.badgeOnly;
  useLayoutEffect(() => {
    setSpot(momentSpot(cue.slot, cue.moment, badgeOnly));
  }, [cue.slot, cue.moment, badgeOnly]);
  useEachFrame(() => {
    const next = momentSpot(cue.slot, cue.moment, badgeOnly);
    if (!next) flushSync(() => finishCuePhase(cue.id, "glow"));
    else if (!samePlace(next, spot)) flushSync(() => setSpot(next));
  });
  const glow = badgeOnly ? BADGE_GLOW : GLOW;
  const playback = useCueAnimation(ref, spot || cue.armed ? glow : null, {
    duration: CUE_PHASE_MS.glow, easing: "ease-out",
    onFinish: () => finishCuePhase(cue.id, "glow"),
  });
  const placed = !!(spot || cue.armed);
  useLayoutEffect(() => {
    (playback.current?.effect as KeyframeEffect | null)?.setKeyframes(reduced ? STILL_GLOW : glow);
  }, [placed, playback, reduced, glow]);
  useLayoutEffect(() => {
    if (spot) reportCuePocket(cue.id, "glow", true);
  }, [spot, cue.id]);
  return (
    <div
      ref={ref}
      data-moment-glow={spot ? cue.moment : undefined}
      className="absolute rounded-full"
      style={{
        left: spot ? spot.x - spot.size / 2 : undefined, top: spot ? spot.y - spot.size / 2 : undefined,
        width: spot?.size, height: spot?.size, visibility: spot ? undefined : "hidden",
        boxShadow: badgeOnly ? `inset 0 0 6px 2px ${glowOf(cue)}` : `0 0 0 2px ${glowOf(cue)}, 0 0 14px 4px ${glowOf(cue)}`,
      }}
    />
  );
}
