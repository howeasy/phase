import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";

import {
  ALL_TARGETS_FIZZLE_DROP_DELAY_MS,
  ALL_TARGETS_FIZZLE_DROP_FILTER,
  ALL_TARGETS_FIZZLE_DROP_MS,
  ALL_TARGETS_FIZZLE_DROP_OPACITY,
  ALL_TARGETS_FIZZLE_EDGE,
  ALL_TARGETS_FIZZLE_SHAKE_MS,
  allTargetsShakeFrames,
  fadeTargetArcs,
} from "../../animation/allTargetsFizzle.ts";
import type { ActiveAllTargetsFizzle } from "../../animation/presenters/types.ts";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";

interface AllTargetsFizzleAnimationProps {
  fizzle: ActiveAllTargetsFizzle;
  onStart: () => void;
  onComplete: () => void;
}

const CARD_RADIUS = 6;

/**
 * The mock-up's `failing("shake")`: the target line fades, the stack entry
 * wears the unplayable card's rose edge and shakes for 170 ms, then (for a
 * spell) drops 200 ms to the destination its move reported. An ability has no
 * card to drop, so it shakes and fades in place.
 */
export function AllTargetsFizzleAnimation({
  fizzle,
  onStart,
  onComplete,
}: AllTargetsFizzleAnimationProps) {
  const reduceMotion = useReducedMotion();
  const startedRef = useRef(false);
  const arcAnimationsRef = useRef<Animation[]>([]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    onStart();
  }, [onStart]);

  useEffect(() => {
    arcAnimationsRef.current = fadeTargetArcs(fizzle.objectId, fizzle.pace);
    return () => {
      // An abandoned presentation must hand the target arcs back.
      for (const animation of arcAnimationsRef.current) animation.cancel();
      arcAnimationsRef.current = [];
    };
  }, [fizzle.objectId, fizzle.pace]);

  if (reduceMotion) return <FizzleComplete onComplete={onComplete} />;

  const { destination, pace, position } = fizzle;
  const shakeSeconds = (ALL_TARGETS_FIZZLE_SHAKE_MS / 1000) * pace;
  const dropSeconds = (ALL_TARGETS_FIZZLE_DROP_MS / 1000) * pace;
  const dropDelaySeconds = (ALL_TARGETS_FIZZLE_DROP_DELAY_MS / 1000) * pace;
  const dropX = destination ? destination.x - (position.x + position.width / 2) : 0;
  const dropY = destination ? destination.y - (position.y + position.height / 2) : 0;
  // The wrapper carries the card sideways to the pile while it drops; the
  // card inside owns the shake, so the two never share one channel.
  const placement = {
    position: "fixed" as const,
    left: position.x,
    top: position.y,
    width: position.width,
    height: position.height,
    pointerEvents: "none" as const,
    zIndex: 46,
  };
  const style = {
    width: "100%",
    height: "100%",
    borderRadius: CARD_RADIUS,
    overflow: "hidden",
  };

  return (
    <motion.div
      initial={{ x: 0 }}
      animate={{ x: dropX }}
      transition={{ duration: dropSeconds, delay: dropDelaySeconds, ease: "easeIn" }}
      style={placement}
    >
    <motion.div
      initial={{
        x: 0,
        y: 0,
        opacity: 1,
        filter: "none",
        boxShadow: ALL_TARGETS_FIZZLE_EDGE,
      }}
      animate={{
        x: allTargetsShakeFrames(),
        y: destination ? [0, dropY] : 0,
        opacity: destination ? [1, ALL_TARGETS_FIZZLE_DROP_OPACITY] : [1, 0],
        filter: destination ? ["none", ALL_TARGETS_FIZZLE_DROP_FILTER] : "none",
        boxShadow: [ALL_TARGETS_FIZZLE_EDGE, ALL_TARGETS_FIZZLE_EDGE, "0 0 0 0 rgba(232,160,168,0)"],
      }}
      transition={{
        x: { duration: shakeSeconds, times: [0, 0.25, 0.5, 0.75, 1], ease: "linear" },
        boxShadow: { duration: shakeSeconds, times: [0, 0.9, 1], ease: "linear" },
        y: destination
          ? { duration: dropSeconds, delay: dropDelaySeconds, ease: "easeIn" }
          : { duration: 0 },
        opacity: {
          duration: dropSeconds,
          delay: dropDelaySeconds,
          ease: destination ? "easeIn" : "easeOut",
        },
        filter: destination
          ? { duration: dropSeconds, delay: dropDelaySeconds, ease: "easeIn" }
          : { duration: 0 },
      }}
      onAnimationComplete={onComplete}
      style={style}
    >
      <AllTargetsFizzleFace snapshot={fizzle.snapshot} />
    </motion.div>
    </motion.div>
  );
}

function AllTargetsFizzleFace({ snapshot }: { snapshot: ActiveAllTargetsFizzle["snapshot"] }) {
  if (!snapshot) {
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

function FizzleComplete({ onComplete }: { onComplete: () => void }) {
  const doneRef = useRef(false);
  useEffect(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onComplete();
  }, [onComplete]);
  return null;
}
