import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import {
  CUE_PHASE_MS, cuePhaseLeftMs, hidesNewBadge, placeCueTravel, skipCueTravel, startMomentCues, travelStart, useMomentCueHeld, useMomentCues,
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
  useEffect(() => startMomentCues(), []);
  useEffect(() => preloadDesignationArt(
    [...new Set(Object.values(MOMENTS).flatMap((spec) => (spec.art.token ? [spec.art.token] : [])))],
  ), []);
  const all = useMomentCues((state) => state.cues);
  const held = useMomentCueHeld();
  const cues = all.filter((cue) => cue.running);
  const travelling = cues.filter((cue) => cue.phase === "travel");
  const glowing = cues.filter((cue) => cue.phase === "glow");
  // Dialogs reveal seat badges. A newly gained table badge waits for its first handoff.
  // A cue queued for the same home badge leaves it revealed once its predecessor lands.
  const hidden = all.filter((cue) => (!held || cue.slot === "table")
    && hidesNewBadge(cue) && !cue.arrived && !cue.keepBadgeWhileQueued
    && !cues.some((running) => running.arrived && sameHomeBadge(running, cue)));
  const hasLayer = hidden.length + travelling.length + glowing.length > 0;
  return (
    <>
      {cues.map((cue) => <SeatMomentLabel key={cue.id} cue={cue} />)}
      {hasLayer && createPortal(
        <div aria-hidden data-testid="moment-cue-layer" className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.handDrag}`}>
          {hidden.map((cue) => {
            const home = MOMENTS[cue.moment].home!;
            const scope = cue.slot === "table" ? "" : `[data-player-hud="${cue.slot}"] `;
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

/** The badge's art on its way from the old holder's plate to the new holder's big emblem rest spot. */
function CueFlight({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const phone = useIsPhoneScreen();
  const [path, setPath] = useState<{ size: number; frames: Keyframe[]; duration: number } | null>(null);
  const origin = useRef<MomentSpot | null>(null);
  const destination = useRef<MomentSpot | null>(null);
  const animation = useCueAnimation(ref, path?.frames ?? null, { duration: path?.duration ?? CUE_PHASE_MS.travel, easing: "cubic-bezier(.4,0,.2,1)" });
  useEachFrame(() => {
    if (path) {
      if (!phone || !origin.current) return;
      const to = momentRestTarget(cue.id);
      const effect = animation.current?.effect as KeyframeEffect | null | undefined;
      if (!to || !effect || samePlace(to, destination.current)) return;
      effect.setKeyframes(flightFrames(origin.current, to, path.size));
      destination.current = to;
      return;
    }
    const from = origin.current ?? travelStart(cue);
    if (!from) {
      skipCueTravel(cue.id);
      return;
    }
    // The old holder's badge can disappear while the destination settles.
    if (phone) origin.current = from;
    const to = momentRestTarget(cue.id);
    if (!to) return;
    placeCueTravel(cue.id);
    destination.current = to;
    flushSync(() => setPath({
      size: to.size,
      frames: flightFrames(from, to, to.size),
      duration: Math.max(1, cuePhaseLeftMs(cue.id) ?? CUE_PHASE_MS.travel),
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

/** A ring of light on a badge whose player got the same designation again. */
function CueGlow({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [spot, setSpot] = useState<MomentSpot | null>(null);
  useEachFrame(() => {
    const next = spotOf(cue);
    if (!samePlace(next, spot)) flushSync(() => setSpot(next));
  });
  useCueAnimation(ref, spot && (reduced ? STILL_GLOW : GLOW), { duration: CUE_PHASE_MS.glow, easing: "ease-out" });
  if (!spot) return null;
  return (
    <div
      ref={ref}
      data-moment-glow={cue.moment}
      className="absolute rounded-full"
      style={{
        left: spot.x - spot.size / 2, top: spot.y - spot.size / 2, width: spot.size, height: spot.size,
        boxShadow: `0 0 0 2px ${glowOf(cue)}, 0 0 14px 4px ${glowOf(cue)}`,
      }}
    />
  );
}
