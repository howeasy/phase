import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import {
  CUE_PHASE_MS, finishCuePhase, reportCuePocket, skipCueTravel, startMomentCues, travelStart, useMomentCues,
  type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENT_KINDS, MOMENTS } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { preloadDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { MomentArt, SeatMomentLabel } from "../hud/MomentCueLabel.tsx";
import { momentRestTarget, momentRouteClears, momentSpot, type MomentSpot } from "../hud/momentPlacement.ts";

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
      {(cue.phase === "travel" || cue.phase === "glow") && createPortal(
        <div aria-hidden data-testid="moment-cue-layer" className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.momentCue}`}>
          {cue.phase === "travel" ? <CueFlight key={cue.id} cue={cue} /> : <CueGlow key={cue.id} cue={cue} />}
        </div>,
        document.body,
      )}
    </>
  );
}

/** The badge's art on its way from the old holder's plate to the new holder's big emblem rest spot. */
function CueFlight({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const phone = useIsPhoneScreen();
  const [path, setPath] = useState<{ size: number; frames: Keyframe[] } | null>(null);
  const origin = useRef<MomentSpot | null>(null);
  const destination = useRef<MomentSpot | null>(null);
  const paintedEndpoint = useRef(false);
  const finished = useRef(false);
  const animation = useCueAnimation(ref, path?.frames ?? null, {
    duration: CUE_PHASE_MS.travel, easing: "cubic-bezier(.4,0,.2,1)",
    onFinish: () => { finished.current = true; },
  });
  useEachFrame(() => {
    const to = momentRestTarget(cue.id);
    if (!to) return;
    if (path) {
      const flight = animation.current;
      if (!flight) {
        skipCueTravel(cue.id);
        return;
      }
      if (phone && origin.current && flight.effect && !samePlace(to, destination.current)) {
        (flight.effect as KeyframeEffect).setKeyframes(flightFrames(
          origin.current, flightMiddle(origin.current, to, path.size), to, path.size,
        ));
        destination.current = to;
        paintedEndpoint.current = false;
      }
      if (finished.current) {
        // Keep the filled final frame through a paint before replacing it with the label.
        if (paintedEndpoint.current) finishCuePhase(cue.id, "travel");
        else paintedEndpoint.current = true;
      }
      return;
    }
    const from = origin.current ?? travelStart(cue);
    // Keep the departure point fixed even if the plate moves during the flight.
    origin.current = from;
    if (!from || !cue.from) {
      skipCueTravel(cue.id);
      return;
    }
    const middle = flightMiddle(from, to, to.size);
    if (!momentRouteClears(from, to, cue.from.seat, phone, middle)) {
      flushSync(() => reportCuePocket(cue.id, "travel", false));
      return;
    }
    destination.current = to;
    flushSync(() => setPath({
      size: to.size,
      frames: flightFrames(from, middle, to, to.size),
    }));
  });
  return (
    <div
      ref={ref}
      data-moment-flight={cue.moment}
      className="absolute left-0 top-0 flex items-center justify-center overflow-hidden rounded-full bg-[#0b1120]"
      style={{ width: path?.size, height: path?.size, visibility: path ? undefined : "hidden", boxShadow: `0 0 12px ${glowOf(cue)}` }}
    >
      <MomentArt moment={cue.moment} />
    </div>
  );
}

const GLOW: Keyframe[] = [
  { opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "scale(1.15)", offset: 0.3 }, { opacity: 0, transform: "scale(1.5)" },
];
const STILL_GLOW: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }];

/** A ring of light for a short cue, including one that waited behind another. */
function CueGlow({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [spot, setSpot] = useState<MomentSpot | null>(null);
  const badgeOnly = cue.queuedPhase !== undefined || cue.retake === true;
  useLayoutEffect(() => {
    setSpot(momentSpot(cue.slot, cue.moment, badgeOnly));
  }, [cue.slot, cue.moment, badgeOnly]);
  useEachFrame(() => {
    const next = momentSpot(cue.slot, cue.moment, badgeOnly);
    if (!next) flushSync(() => finishCuePhase(cue.id, "glow"));
    else if (!samePlace(next, spot)) flushSync(() => setSpot(next));
  });
  const playback = useCueAnimation(ref, spot || cue.armed ? GLOW : null, {
    duration: CUE_PHASE_MS.glow, easing: "ease-out",
    onFinish: () => finishCuePhase(cue.id, "glow"),
  });
  const placed = !!(spot || cue.armed);
  useLayoutEffect(() => {
    (playback.current?.effect as KeyframeEffect | null)?.setKeyframes(reduced ? STILL_GLOW : GLOW);
  }, [placed, playback, reduced]);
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
        boxShadow: `0 0 0 2px ${glowOf(cue)}, 0 0 14px 4px ${glowOf(cue)}`,
      }}
    />
  );
}
