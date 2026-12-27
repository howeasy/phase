import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import {
  CUE_PHASE_MS, finishCuePhase, hidesNewBadge, reportCuePocket, skipCueTravel, startMomentCues,
  travelStart, useMomentCueHeld, useMomentCues,
  type MomentCue,
} from "../../animation/momentCues.ts";
import { MOMENTS, sameHomeBadge } from "../../animation/momentTable.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { preloadDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { MomentArt, SeatMomentLabel } from "../hud/MomentCueLabel.tsx";
import { momentRestTarget, momentSpot, type MomentSpot } from "../hud/momentPlacement.ts";

const glowOf = (cue: MomentCue) => `${MOMENTS[cue.moment].color}b3`;
const spotOf = (cue: MomentCue) => momentSpot(cue.slot, cue.moment);

function flightFrames(from: MomentSpot, to: MomentSpot, size: number): Keyframe[] {
  const at = ({ x, y }: Pick<MomentSpot, "x" | "y">, scale: number) =>
    ({ transform: `translate(${x - size / 2}px, ${y - size / 2}px) scale(${scale})` });
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  return [at(from, from.size / size), at(middle, 1.25), at(to, to.size / size)];
}

/** Runs the moment cues while the game is on screen, and draws what moves
 *  between the plates. Owns the seat emblem and hides its badge until it lands. */
export function MomentCueLayer() {
  useLayoutEffect(() => startMomentCues(), []);
  useEffect(() => preloadDesignationArt(
    [...new Set(Object.values(MOMENTS).flatMap((spec) => (spec.art.token ? [spec.art.token] : [])))],
  ), []);
  const all = useMomentCues((state) => state.cues);
  const held = useMomentCueHeld();
  const cues = all.filter((cue) => cue.running);
  const travelling = cues.filter((cue) => cue.phase === "travel");
  const glowing = cues.filter((cue) => cue.phase === "glow");
  // Dialogs reveal seat badges. The live day/night badge always belongs to the board.
  // A cue queued for the same home badge leaves it revealed once its predecessor lands.
  const hidden = held ? [] : all.filter((cue) => hidesNewBadge(cue) && !cue.arrived && !cue.keepBadgeWhileQueued
    && !cues.some((running) => running.arrived && sameHomeBadge(running, cue)));
  const hasLayer = hidden.length + travelling.length + glowing.length > 0;
  return (
    <>
      {cues.map((cue) => cue.phase === "flip"
        ? <CueFlip key={cue.id} id={cue.id} />
        : <SeatMomentLabel key={cue.id} cue={cue} />)}
      {hasLayer && createPortal(
        <div aria-hidden data-testid="moment-cue-layer" className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.momentCue}`}>
          {hidden.map((cue) => {
            const home = MOMENTS[cue.moment].home!;
            const scope = `[data-player-hud="${cue.slot}"] `;
            return <style key={cue.id}>{`${scope}[data-designation="${home.designation}"]{opacity:0}`}</style>;
          })}
          {travelling.map((cue) => <CueFlight key={cue.id} cue={cue} />)}
          {glowing.map((cue) => <CueGlow key={cue.id} cue={cue} />)}
        </div>,
        document.body,
      )}
    </>
  );
}

const FLIP_FRAMES: Keyframe[] = [
  { "--moment-flip": "0", easing: "ease-in" },
  { "--moment-flip": "0.5", easing: "ease-out" },
  { "--moment-flip": "1" },
];

/** Both faces (and responsive copies of the badge) share a single flip effect. */
function CueFlip({ id }: { id: number }) {
  const root = useRef(document.documentElement);
  useCueAnimation(root, FLIP_FRAMES, { duration: CUE_PHASE_MS.flip, onFinish: () => finishCuePhase(id, "flip") });
  return null;
}

/** The badge's art on its way from the old holder's plate to the new holder's big emblem rest spot. */
function CueFlight({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const phone = useIsPhoneScreen();
  const [path, setPath] = useState<{ size: number; frames: Keyframe[] } | null>(null);
  const [blocked, setBlocked] = useState(false);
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
    reportCuePocket(cue.id, "travel", to !== null);
    if (path) {
      if (!to) {
        paintedEndpoint.current = false;
        if (!blocked) flushSync(() => setBlocked(true));
        return;
      }
      const flight = animation.current;
      if (!flight) {
        skipCueTravel(cue.id);
        return;
      }
      if (phone && origin.current && flight.effect && !samePlace(to, destination.current)) {
        (flight.effect as KeyframeEffect).setKeyframes(flightFrames(origin.current, to, path.size));
        destination.current = to;
        paintedEndpoint.current = false;
      }
      if (blocked) flushSync(() => setBlocked(false));
      if (finished.current) {
        // Keep the filled final frame through a paint before replacing it with the label.
        if (paintedEndpoint.current) finishCuePhase(cue.id, "travel");
        else paintedEndpoint.current = true;
      }
      return;
    }
    const from = origin.current ?? travelStart(cue);
    // The old holder's badge can disappear while the destination settles.
    origin.current = from;
    if (!to) return;
    if (!from) {
      skipCueTravel(cue.id);
      return;
    }
    destination.current = to;
    flushSync(() => setPath({
      size: to.size,
      frames: flightFrames(from, to, to.size),
    }));
  });
  return (
    <div
      ref={ref}
      data-moment-flight={cue.moment}
      className="absolute left-0 top-0 flex items-center justify-center overflow-hidden rounded-full bg-[#0b1120]"
      style={{ width: path?.size, height: path?.size, visibility: path && !blocked ? undefined : "hidden", boxShadow: `0 0 12px ${glowOf(cue)}` }}
    >
      <MomentArt moment={cue.moment} />
    </div>
  );
}

const GLOW: Keyframe[] = [
  { opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "scale(1.15)", offset: 0.3 }, { opacity: 0, transform: "scale(1.5)" },
];
const STILL_GLOW: Keyframe[] = [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }];

/** A ring of light on a badge whose player got the same designation again. */
function CueGlow({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [spot, setSpot] = useState<MomentSpot | null>(null);
  useEachFrame(() => {
    const next = spotOf(cue);
    if (!samePlace(next, spot)) flushSync(() => setSpot(next));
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
