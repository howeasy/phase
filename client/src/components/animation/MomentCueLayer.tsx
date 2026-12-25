import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";

import {
  CUE_PHASE_MS, skipCueTravel, startMomentCues, travelStart, useMomentCues, type MomentCue,
} from "../../animation/momentCues.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { useCueAnimation } from "../../hooks/useCueAnimation.ts";
import { samePlace, useEachFrame } from "../../hooks/useEachFrame.ts";
import { preloadDesignationArt } from "../../hooks/useDesignationTokenArt.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";
import { MomentArt } from "../hud/MomentCueLabel.tsx";
import { momentSpot, type MomentSpot } from "../hud/momentPlacement.ts";

const GLOW_COLOR: Record<string, string> = { initiative: "rgba(34,211,238,.6)" };
const glowOf = (cue: MomentCue) => GLOW_COLOR[cue.moment] ?? "rgba(251,191,36,.6)";
const spotOf = (cue: MomentCue) => (cue.slot === "table" ? null : momentSpot(cue.slot, cue.moment));

/** Runs the moment cues while the game is on screen, and draws what moves
 *  between the plates. The labels are drawn by the plates themselves. */
export function MomentCueLayer() {
  useEffect(() => startMomentCues(), []);
  useEffect(() => preloadDesignationArt(["monarch", "initiative", "cityBlessing", "day", "night"]), []);
  const cues = useMomentCues((state) => state.cues).filter((cue) => cue.running);
  const travelling = cues.filter((cue) => cue.phase === "travel");
  const glowing = cues.filter((cue) => cue.phase === "glow");
  if (travelling.length + glowing.length === 0) return null;
  return createPortal(
    <div aria-hidden data-testid="moment-cue-layer" className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.handDrag}`}>
      {/* The new holder's badge is already in place: it waits for its art to land. While a move waits its turn, the
          badge stays, so some plate always shows who holds it. */}
      {travelling.map((cue) => <style key={cue.id}>{`[data-designation="${cue.moment}"]{opacity:0}`}</style>)}
      {travelling.map((cue) => <CueFlight key={cue.id} cue={cue} />)}
      {glowing.map((cue) => <CueGlow key={cue.id} cue={cue} />)}
    </div>,
    document.body,
  );
}

/** The badge's art on its way from the old holder's plate to the new one. */
function CueFlight({ cue }: { cue: MomentCue }) {
  const ref = useRef<HTMLDivElement>(null);
  const [path, setPath] = useState<{ size: number; frames: Keyframe[] } | null>(null);
  useEachFrame(() => {
    if (path) return;
    const from = travelStart(cue);
    const to = spotOf(cue);
    if (!from || !to) {
      skipCueTravel(cue.id);
      return;
    }
    const at = ({ x, y }: Pick<MomentSpot, "x" | "y">, scale: number) =>
      ({ transform: `translate(${x - to.size / 2}px, ${y - to.size / 2}px) scale(${scale})` });
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    flushSync(() => setPath({ size: to.size, frames: [at(from, from.size / to.size), at(middle, 1.25), at(to, 1)] }));
  });
  useCueAnimation(ref, path?.frames ?? null, { duration: CUE_PHASE_MS.travel, easing: "cubic-bezier(.4,0,.2,1)" });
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
