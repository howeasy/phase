import { motion, type Transition } from "framer-motion";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { trackFlight } from "../../animation/presentationTail.ts";

import type { HandSlotLanding, Point } from "../../animation/presenters/types.ts";
import {
  CARD_DRAW_FADE_MS,
  CARD_DRAW_FLIGHT_MS,
} from "../../animation/types.ts";
import { GAME_Z } from "../../constants/ui.ts";
import { CardBackFallback } from "../card/CardBackFallback.tsx";
import { DecodedCardImage } from "../card/DecodedCardImage.tsx";
import {
  ResolvedAnimationImage,
  type AnimationImageSnapshot,
} from "./ResolvedAnimationImage.tsx";

/** The lift above the straight line at the flight's midpoint, in px. */
const DRAW_ARC_LIFT_PX = 34;
const DRAW_EASE: [number, number, number, number] = [0.3, 0.7, 0.3, 1];

interface HandDrawAnimationProps {
  from: Point;
  to: HandSlotLanding;
  ownerId?: number;
  fromPose?: HandSlotLanding;
  destination?: "Hand" | "Library";
  snapshot: AnimationImageSnapshot | null;
  sourceImage?: string;
  /** A card the engine has not revealed to this viewer stays face down. */
  showBack: boolean;
  /** The one paced clock: the presentation's pace (the speed preference)
   *  times the effect's category pacing multiplier. */
  timeScale: number;
  /** Delay after the step starts, before pace. */
  delayMs: number;
  reduceMotion: boolean;
  snapshotSeq?: number;
  onComplete: () => void;
}

/** Seat-local hosts keep flights below nameplates in focused and split layouts.
 *  The visible opening review still owns its above-dialog flight layer. */
function opponentRowHost(ownerId: number | undefined, to: HandSlotLanding): HTMLElement | null {
  if (ownerId !== undefined) {
    if (document.querySelector(`[data-mulligan-panel="open"] [data-mulligan-hand="${ownerId}"]`)) return null;
    const seat = document.querySelector<HTMLElement>(`[data-opponent-draw-host="${ownerId}"]`);
    if (seat) return seat;
  }
  if (!to.facingDeg) return null;
  const row = document.querySelector<HTMLElement>('[data-flex-zone="opp-row"]');
  return row && to.y < row.getBoundingClientRect().bottom ? row : null;
}

function CardTileFallback({ cardName }: { cardName: string | null }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        background: "linear-gradient(135deg, #334155, #0f172a)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "white",
        fontSize: "0.6rem",
        textAlign: "center",
        padding: 4,
      }}
    >
      {cardName}
    </div>
  );
}

function DrawnCardFace({ snapshot, width, sourceImage }: {
  snapshot: AnimationImageSnapshot; width: number; sourceImage?: string;
}) {
  if (sourceImage) return (
    <DecodedCardImage src={sourceImage} alt={snapshot.cardName}
      fallback={<CardBackFace />}
      style={{ width: "100%", height: "100%", objectFit: "cover" }} />
  );
  return (
    <ResolvedAnimationImage
      snapshot={snapshot}
      size="normal"
      sizes={`${width}px`}
      alt={snapshot.cardName}
      fallback={<CardTileFallback cardName={snapshot.cardName} />}
      loadingFallback={<CardBackFace />}
      loading="eager"
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
  );
}

function CardBackFace() {
  return (
    <CardBackFallback
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
  );
}

/**
 * One card drawn in the Classic style: 450 ms from the library pile to its
 * hand slot, lifting 34 px above the straight line at 55% of the way. The card
 * leaves 120 ms after the previous draw of its step. Reduced motion fades it
 * in place instead. Its tap is scheduled by the choreography, beside the
 * flight, so the card stays a pure visual.
 */
export function HandDrawAnimation({
  from,
  to,
  ownerId,
  fromPose,
  destination = "Hand",
  snapshot,
  sourceImage,
  showBack,
  timeScale,
  delayMs,
  reduceMotion,
  snapshotSeq,
  onComplete,
}: HandDrawAnimationProps) {
  useLayoutEffect(() => snapshotSeq ? trackFlight(snapshotSeq) : undefined, [snapshotSeq]);
  const [arrived, setArrived] = useState(false);
  const delaySeconds = (delayMs * timeScale) / 1000;
  const durationSeconds =
    ((reduceMotion ? CARD_DRAW_FADE_MS : CARD_DRAW_FLIGHT_MS) * timeScale) / 1000;
  const fadeOnly = reduceMotion || to.cue === "seat";
  const dx = from.x - (to.x + to.width / 2);
  const dy = from.y - (to.y + to.height / 2);
  // The opponent's settled thumbnail is itself turned inside the fan slot.
  const landingDeg = (to.angleDeg ?? 0) + (to.facingDeg ?? 0);
  const startDeg = fromPose ? (fromPose.angleDeg ?? 0) + (fromPose.facingDeg ?? 0) : 8;
  const startScaleX = fromPose ? fromPose.width / to.width : 0.9;
  const startScaleY = fromPose ? fromPose.height / to.height : 0.9;
  const fadeAtSource = fadeOnly && destination === "Library" && fromPose;
  const transition: Transition = fadeOnly
    ? { duration: durationSeconds, delay: delaySeconds, ease: "easeOut" }
    : {
        duration: durationSeconds,
        delay: delaySeconds,
        ease: DRAW_EASE,
        times: [0, 0.55, 1],
      };

  const host = opponentRowHost(ownerId, fromPose?.facingDeg ? fromPose : to);
  const flight = (
    <motion.div
      data-hand-draw-flight
      className="rounded-lg shadow-lg"
      initial={
        fadeOnly
          ? { opacity: destination === "Library" ? 1 : 0, rotate: fadeAtSource ? startDeg : landingDeg }
          : { x: dx, y: dy, scaleX: startScaleX, scaleY: startScaleY, rotate: startDeg }
      }
      animate={
        fadeOnly
          ? { opacity: destination === "Library" ? 0 : 1, rotate: fadeAtSource ? startDeg : landingDeg }
          : {
              x: [dx, dx * 0.45, 0],
              y: [dy, dy * 0.45 - DRAW_ARC_LIFT_PX, 0],
              scaleX: [startScaleX, 1.14, 1],
              scaleY: [startScaleY, 1.14, 1],
              rotate: [startDeg, 2, landingDeg],
            }
      }
      transition={transition}
      onAnimationComplete={() => {
        if (destination === "Library") setArrived(true);
        onComplete();
      }}
      style={{
        visibility: arrived && destination === "Library" ? "hidden" : undefined,
        position: "fixed",
        left: fadeAtSource ? fromPose.x : to.x,
        top: fadeAtSource ? fromPose.y : to.y,
        width: fadeAtSource ? fromPose.width : to.width,
        height: fadeAtSource ? fromPose.height : to.height,
        pointerEvents: "none",
        zIndex: ownerId !== undefined && document.querySelector(
          `[data-mulligan-panel="open"] [data-mulligan-hand="${ownerId}"]`)
          ? GAME_Z.modal + 1 : GAME_Z.handDrag,
        border: "1px solid #4b5563",
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      {showBack || !snapshot ? <CardBackFace /> : (
        <motion.div
          initial={{ rotateY: reduceMotion ? 0 : destination === "Library" ? 0 : 180 }}
          animate={{ rotateY: !reduceMotion && destination === "Library" ? 180 : 0 }}
          transition={{ duration: durationSeconds, delay: delaySeconds, ease: DRAW_EASE }}
          style={{ width: "100%", height: "100%", transformStyle: "preserve-3d" }}
        >
          <div style={{ position: "absolute", inset: 0, backfaceVisibility: "hidden" }}>
            <DrawnCardFace snapshot={snapshot} sourceImage={sourceImage}
              width={Math.max(to.width, fromPose?.width ?? 0)} />
          </div>
          <div style={{ position: "absolute", inset: 0, backfaceVisibility: "hidden", transform: "rotateY(180deg)" }}>
            <CardBackFace />
          </div>
        </motion.div>
      )}
    </motion.div>
  );
  return host ? createPortal(flight, host) : flight;
}
