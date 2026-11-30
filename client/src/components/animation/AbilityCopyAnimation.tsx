import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";

import {
  ACTIVATED_ABILITY_COPY_MS,
  ACTIVATED_ABILITY_COPY_OPACITY,
} from "../../animation/gapsMotion.ts";
import type { ActiveAbilityCopy } from "../../animation/presenters/types.ts";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";

interface AbilityCopyAnimationProps {
  copy: ActiveAbilityCopy;
  onComplete: () => void;
}

const CARD_RADIUS = 6;
/** The mock-up's `out` curve (`cubic-bezier(.22,.8,.3,1)`), as Framer's tuple. */
const MOMENT_EASE_OUT_CURVE: [number, number, number, number] = [0.22, 0.8, 0.3, 1];

/**
 * An activated ability's card-sized copy gliding from its source to the stack.
 * The source itself only dips (the presenter runs that), so the permanent stays
 * where it is and keeps its own tap. The real stack entry is veiled until this
 * copy lands and the presented snapshot commits.
 */
export function AbilityCopyAnimation({ copy, onComplete }: AbilityCopyAnimationProps) {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return <CopyComplete onComplete={onComplete} />;

  const { from, to, size } = copy;
  return (
    <motion.div
      data-ability-copy
      initial={{ x: 0, y: 0, rotate: copy.angleDeg ?? 0 }}
      animate={{ x: to.x - from.x, y: to.y - from.y, rotate: 0 }}
      transition={{
        duration: (ACTIVATED_ABILITY_COPY_MS * copy.timeScale) / 1000,
        ease: MOMENT_EASE_OUT_CURVE,
      }}
      onAnimationComplete={onComplete}
      style={{
        position: "fixed",
        left: from.x - size.width / 2,
        top: from.y - size.height / 2,
        width: size.width,
        height: size.height,
        pointerEvents: "none",
        zIndex: 46,
        borderRadius: CARD_RADIUS,
        overflow: "hidden",
        // The mock-up's copy flies slightly translucent, so it reads as a copy
        // of the source rather than the source leaving the battlefield.
        opacity: ACTIVATED_ABILITY_COPY_OPACITY,
      }}
    >
      <CopyFace copy={copy} />
    </motion.div>
  );
}

function CopyFace({ copy }: { copy: ActiveAbilityCopy }) {
  if (!copy.snapshot) {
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
      snapshot={copy.snapshot}
      size="normal"
      alt=""
      fallback={null}
      style={{ width: "100%", height: "100%", objectFit: "cover" }}
    />
  );
}

/** Reduced motion has nothing to fly; report completion once. */
function CopyComplete({ onComplete }: { onComplete: () => void }) {
  const doneRef = useRef(false);
  useEffect(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onComplete();
  }, [onComplete]);
  return null;
}
