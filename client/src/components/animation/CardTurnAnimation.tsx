import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";

import {
  TRANSFORM_EDGE_SHADOW,
  TRANSFORM_PERSPECTIVE_PX,
  transformTiming,
} from "../../animation/gapsMotion.ts";
import type { ActiveCardTurn } from "../../animation/presenters/types.ts";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";

interface CardTurnAnimationProps {
  turn: ActiveCardTurn;
  onComplete: () => void;
}

const CARD_RADIUS = 6;

/**
 * A permanent turning over where it lies: edge-on, the face changes, back,
 * with one thin light edge at the halfway point. Counters and attachments
 * live on the board card beneath and are not moved by this overlay.
 * The Classic style cross-fades both faces over the same 260 ms instead.
 */
export function CardTurnAnimation({ turn, onComplete }: CardTurnAnimationProps) {
  const reduceMotion = useReducedMotion();
  const [phase, setPhase] = useState<"edge" | "back">("edge");
  const timing = transformTiming(turn.timeScale);
  const edgeSeconds = timing.edgeMs / 1000;
  const returnSeconds = timing.returnMs / 1000;

  if (reduceMotion) return <TurnComplete onComplete={onComplete} />;

  const { position } = turn;
  const container = {
    position: "fixed" as const,
    left: position.x,
    top: position.y,
    width: position.width,
    height: position.height,
    rotate: `${position.angleDeg ?? 0}deg`,
    pointerEvents: "none" as const,
    zIndex: 46,
    perspective: `${TRANSFORM_PERSPECTIVE_PX}px`,
  };
  const face = {
    position: "absolute" as const,
    inset: 0,
    borderRadius: CARD_RADIUS,
    overflow: "hidden",
    backfaceVisibility: "hidden" as const,
  };

  if (turn.mode === "fade") {
    return (
      <div style={container}>
        <motion.div
          key="old-face"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: edgeSeconds, ease: "linear" }}
          style={face}
        >
          <TurnFace snapshot={turn.before} />
        </motion.div>
        <motion.div
          key="new-face"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: returnSeconds, delay: edgeSeconds, ease: "linear" }}
          onAnimationComplete={onComplete}
          style={face}
        >
          <TurnFace snapshot={turn.after} />
        </motion.div>
      </div>
    );
  }

  return (
    <div style={container}>
      {phase === "edge" ? (
        <motion.div
          key="edge"
          initial={{ rotateY: 0 }}
          animate={{ rotateY: 90 }}
          transition={{ duration: edgeSeconds, ease: "easeIn" }}
          onAnimationComplete={() => setPhase("back")}
          style={{ ...face, transformStyle: "preserve-3d" }}
        >
          <TurnFace snapshot={turn.before} />
        </motion.div>
      ) : (
        <motion.div
          key="back"
          initial={{ rotateY: -90, boxShadow: TRANSFORM_EDGE_SHADOW }}
          animate={{ rotateY: 0, boxShadow: "0 0 0 0 rgba(255,255,255,0)" }}
          transition={{ duration: returnSeconds, ease: "easeOut" }}
          onAnimationComplete={onComplete}
          style={{ ...face, transformStyle: "preserve-3d" }}
        >
          <TurnFace snapshot={turn.after} />
        </motion.div>
      )}
    </div>
  );
}

function TurnFace({ snapshot }: { snapshot: ActiveCardTurn["before"] }) {
  if (!snapshot) {
    // A face the viewer may not see stays a card back.
    return (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "linear-gradient(160deg, #334155, #0f172a)",
        }}
      />
    );
  }
  return (
    <ResolvedAnimationImage
      snapshot={snapshot}
      size="normal"
      alt=""
      fallback={null}
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
  );
}

function TurnComplete({ onComplete }: { onComplete: () => void }) {
  const doneRef = useRef(false);
  useEffect(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onComplete();
  }, [onComplete]);
  return null;
}
