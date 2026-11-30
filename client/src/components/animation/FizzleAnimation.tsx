import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState } from "react";

import {
  COUNTER_FLICKER_MS,
  COUNTER_MOTE_COUNT,
  COUNTER_MOTE_MS,
  COUNTER_MOTE_STAGGER_MS,
  COUNTER_THIN_MS,
} from "../../animation/counterFizzle.ts";
import type { ActiveFizzle } from "../../animation/presenters/types.ts";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";

interface FizzleAnimationProps {
  fizzle: ActiveFizzle;
  onStart: () => void;
  onComplete: () => void;
}

const CARD_RADIUS = 6;

/** The mock-up's two phases: grey with two weak flickers, then thin out
 *  upward while embers and smoke drift off. */
export function FizzleAnimation({ fizzle, onStart, onComplete }: FizzleAnimationProps) {
  const reduceMotion = useReducedMotion();
  const [phase, setPhase] = useState<"flicker" | "thin">("flicker");
  const pace = fizzle.pace;
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    onStart();
  }, [onStart]);

  if (reduceMotion) {
    // Cards simply appear: the fizzle is presentation only.
    return <FizzleComplete onComplete={onComplete} />;
  }

  const { position } = fizzle;
  const flickerSeconds = (COUNTER_FLICKER_MS / 1000) * pace;
  const thinSeconds = (COUNTER_THIN_MS / 1000) * pace;
  const style = {
    position: "fixed" as const,
    left: position.x,
    top: position.y,
    width: position.width,
    height: position.height,
    pointerEvents: "none" as const,
    zIndex: 46,
    borderRadius: CARD_RADIUS,
    overflow: "hidden",
  };

  return (
    <>
      <motion.div
        initial={{ filter: "brightness(1) grayscale(0)" }}
        animate={phase === "flicker"
          ? {
              filter: [
                "brightness(1) grayscale(0)",
                "brightness(1.35) grayscale(.2)",
                "brightness(.8) grayscale(.6)",
                "brightness(1.15) grayscale(.7)",
                "brightness(.75) grayscale(1)",
              ],
            }
          : {
              y: -4,
              scale: 0.97,
              filter: "brightness(.5) grayscale(1) blur(2px)",
              opacity: 0,
              clipPath: "inset(0 0 45% 0)",
            }}
        transition={phase === "flicker"
          ? { duration: flickerSeconds, times: [0, 0.2, 0.45, 0.65, 1], ease: "linear" }
          : { duration: thinSeconds, ease: "easeIn" }}
        onAnimationComplete={() => {
          if (phase === "flicker") setPhase("thin");
        }}
        style={style}
      >
        <FizzleFace snapshot={fizzle.snapshot} />
      </motion.div>
      {phase === "thin" && <FizzleMotes position={position} pace={pace} onComplete={onComplete} />}
    </>
  );
}

function FizzleFace({ snapshot }: { snapshot: ActiveFizzle["snapshot"] }) {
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

/** The mock-up's fourteen motes: every third is a soft smoke puff. */
function FizzleMotes({
  position,
  pace,
  onComplete,
}: {
  position: ActiveFizzle["position"];
  pace: number;
  onComplete: () => void;
}) {
  return (
    <>
      {Array.from({ length: COUNTER_MOTE_COUNT }, (_, index) => {
        const smoke = index % 3 === 0;
        const left = position.x + 8 + ((index * 29) % Math.max(1, position.width - 16));
        const top = position.y + 14 + ((index * 37) % Math.max(1, position.height - 28));
        const driftX = (index % 5 - 2) * 7;
        const driftY = -22 - ((index * 11) % 26);
        return (
          <motion.span
            key={index}
            initial={{ opacity: 0, x: 0, y: 0, scale: 1 }}
            animate={{
              opacity: [0, smoke ? 0.35 : 0.8, 0],
              x: [0, driftX * 0.5, driftX],
              y: [0, driftY * 0.5, driftY],
              scale: [1, smoke ? 1.4 : 0.6, smoke ? 1.9 : 0.3],
            }}
            transition={{
              duration: COUNTER_MOTE_MS * pace / 1000,
              delay: index * COUNTER_MOTE_STAGGER_MS * pace / 1000,
              ease: "easeOut",
              times: [0, 0.25, 1],
            }}
            onAnimationComplete={index === COUNTER_MOTE_COUNT - 1 ? onComplete : undefined}
            style={{
              position: "fixed",
              left,
              top,
              width: smoke ? 14 : 5,
              height: smoke ? 14 : 5,
              borderRadius: "50%",
              background: smoke ? "rgba(148,163,184,.5)" : "#cbd5e1",
              filter: smoke ? "blur(4px)" : undefined,
              boxShadow: smoke ? undefined : "0 0 6px 1px rgba(147,197,253,.55)",
              pointerEvents: "none",
              zIndex: 46,
            }}
          />
        );
      })}
    </>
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
