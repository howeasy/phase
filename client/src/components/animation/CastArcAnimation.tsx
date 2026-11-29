import { animate, motion } from "framer-motion";
import { useRef } from "react";

import {
  BOARD_CAST_ARC_LIFT_PX,
  BOARD_CAST_ARC_TILT_DEG,
  BOARD_CAST_MS,
  BOARD_LAND_ARC_LIFT_PX,
  BOARD_LAND_ARC_TILT_DEG,
  BOARD_LAND_MS,
  BOARD_LAND_PRESS_MS,
  BOARD_LAND_PRESS_SCALE_X,
  BOARD_LAND_PRESS_SCALE_Y,
  BOARD_SPELL_FADE_MS,
  BOARD_SPELL_FADE_SCALE,
  boardArcSamples,
} from "../../animation/boardMotion.ts";

import {
  ResolvedAnimationImage,
  type AnimationImageSnapshot,
} from "./ResolvedAnimationImage.tsx";

interface CastArcAnimationProps {
  from: { x: number; y: number };
  to: { x: number; y: number };
  snapshot: AnimationImageSnapshot | null;
  mode: "cast" | "resolve-permanent" | "resolve-spell";
  /** Compresses the flight with its step when presentation runs faster than 1. */
  timeScale?: number;
  onComplete: () => void;
}

const CARD_WIDTH = 80;
const CARD_HEIGHT = 112;

function CardTileFallback({ cardName }: { cardName: string | null }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        backgroundColor: "rgba(0,0,0,0.7)",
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

function CastCardImage({ snapshot }: { snapshot: AnimationImageSnapshot | null }) {
  if (!snapshot) return <CardTileFallback cardName={null} />;
  return (
    <ResolvedAnimationImage
      snapshot={snapshot}
      size="normal"
      alt={snapshot.cardName}
      fallback={<CardTileFallback cardName={snapshot.cardName} />}
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
  );
}

/**
 * The board motion's cast, landing and spell flights (mock-up
 * `board-motion-mockup.html`): a nearly flat 260 ms glide to the stack, a
 * 280 ms set-down with a 110 ms press, and a 260 ms fade away to the graveyard.
 * No burst, ring or glow attends any of them.
 */
export function CastArcAnimation({
  from,
  to,
  snapshot,
  mode,
  timeScale = 1,
  onComplete,
}: CastArcAnimationProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef(false);

  // `normal`, not `small`: this renders a bare image element with no ladder at
  // CARD_WIDTH 80 (160 device px at DPR 2), so the real 146px asset would
  // upscale. Requesting `normal` keeps this overlay byte-identical to before
  // `small` became a distinct asset.
  if (mode === "resolve-spell") {
    // A resolving spell fades and shrinks on its way to its zone.
    return (
      <motion.div
        initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
        animate={{
          x: to.x - from.x,
          y: to.y - from.y,
          opacity: 0,
          scale: BOARD_SPELL_FADE_SCALE,
        }}
        transition={{
          duration: (BOARD_SPELL_FADE_MS / 1000) * timeScale,
          ease: [0.45, 0, 0.35, 1],
        }}
        onAnimationComplete={onComplete}
        style={{
          position: "fixed",
          left: from.x - CARD_WIDTH / 2,
          top: from.y - CARD_HEIGHT / 2,
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          pointerEvents: "none",
          zIndex: 45,
          borderRadius: 6,
          overflow: "hidden",
        }}
      >
        <CastCardImage snapshot={snapshot} />
      </motion.div>
    );
  }

  const landing = mode === "resolve-permanent";
  const samples = boardArcSamples(from, to, {
    lift: landing ? BOARD_LAND_ARC_LIFT_PX : BOARD_CAST_ARC_LIFT_PX,
    tilt: landing ? BOARD_LAND_ARC_TILT_DEG : BOARD_CAST_ARC_TILT_DEG,
  });
  const flightMs = landing ? BOARD_LAND_MS : BOARD_CAST_MS;

  // A landed permanent takes the mock-up's barely visible press before the
  // overlay leaves; the real card now stands in its place.
  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (!landing || cardRef.current === null) {
      onComplete();
      return;
    }
    const element = cardRef.current;
    const halfMs = (BOARD_LAND_PRESS_MS / 2 / 1000) * timeScale;
    void Promise.resolve(
      animate(
        element,
        { scaleX: BOARD_LAND_PRESS_SCALE_X, scaleY: BOARD_LAND_PRESS_SCALE_Y },
        { duration: halfMs, ease: "linear" },
      ),
    )
      .then(() =>
        Promise.resolve(
          animate(element, { scaleX: 1, scaleY: 1 }, { duration: halfMs, ease: "linear" }),
        ),
      )
      .then(onComplete, onComplete);
  };

  return (
    <motion.div
      ref={cardRef}
      initial={{ x: 0, y: 0, rotate: 0, scale: 1, opacity: 1 }}
      animate={{
        x: samples.map((sample) => sample.x - from.x),
        y: samples.map((sample) => sample.y - from.y),
        rotate: samples.map((sample) => sample.rotateDeg),
        scale: samples.map((sample) => sample.scale),
      }}
      transition={{
        duration: (flightMs / 1000) * timeScale,
        ease: "linear",
      }}
      onAnimationComplete={finish}
      style={{
        position: "fixed",
        left: from.x - CARD_WIDTH / 2,
        top: from.y - CARD_HEIGHT / 2,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        pointerEvents: "none",
        zIndex: 45,
        borderRadius: 6,
        overflow: "hidden",
      }}
    >
      <CastCardImage snapshot={snapshot} />
    </motion.div>
  );
}
