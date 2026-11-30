// ─── Quiet removal (Classic) ───
// The approved mock-up's Classic presentation: a card that leaves without
// being destroyed or sacrificed shows a nameplate where it lay. A graveyard
// removal holds a quarter of its time, then shrinks to 0.8 and fades; an exile
// removal rises 26 px and fades, with a pale glow. Reduced motion keeps only
// the fade.

import { motion } from "framer-motion";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { QuietRemoval } from "../../animation/presenters/types.ts";
import { QUIET_REMOVAL_BOX_MS } from "../../animation/quietRemoval.ts";

/** How far an exile box rises, in px. */
export const QUIET_REMOVAL_RISE_PX = 26;
/** The share of the life the box holds before it starts to leave. */
const HOLD = 0.25;

export function QuietRemovalAnimation({
  box,
  onStart,
  onComplete,
}: {
  box: QuietRemoval;
  onStart: () => void;
  onComplete: () => void;
}) {
  const duration = Math.max(0, (QUIET_REMOVAL_BOX_MS * box.timeScale) / 1000);
  // Cards leaving together stagger: the box does not exist until its turn.
  const [started, setStarted] = useState(box.delayMs <= 0);
  useEffect(() => {
    if (started) return;
    const timer = setTimeout(() => setStarted(true), box.delayMs);
    return () => clearTimeout(timer);
  }, [box.delayMs, started]);
  // The veil covers this box's card, so it begins with the box: before the
  // first paint for a box that starts at once, at the stagger turn otherwise.
  const startNotified = useRef(false);
  useLayoutEffect(() => {
    if (!started || startNotified.current) return;
    startNotified.current = true;
    onStart();
  }, [onStart, started]);
  if (!started) return null;
  const base: CSSProperties = {
    // Viewport coordinates, like every other effect the overlay draws.
    position: "fixed",
    zIndex: 45,
    pointerEvents: "none",
    left: box.position.x,
    top: box.position.y,
    width: box.position.width,
    height: box.position.height,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 6,
    borderRadius: "0.375rem",
    backgroundColor: "rgba(0,0,0,0.6)",
    textAlign: "center",
    fontSize: "0.75rem",
    lineHeight: 1.2,
    overflow: "hidden",
    color: "white",
  };
  const look: CSSProperties =
    box.look === "graveyard"
      ? { border: "1px solid rgba(139,147,167,0.6)" }
      : {
          border: "1px solid rgba(199,204,214,0.6)",
          boxShadow: "0 0 14px rgba(199,204,214,0.55)",
          color: "#eef2f8",
        };
  const travel = box.look === "exile" && !box.reduceMotion
    ? { y: [0, -QUIET_REMOVAL_RISE_PX] }
    : {};
  const scale = box.look === "graveyard" && !box.reduceMotion ? { scale: [1, 1, 0.8] } : {};

  return (
    <motion.div
      data-quiet-removal={box.look}
      aria-hidden="true"
      initial={{ opacity: 1 }}
      animate={{ opacity: [1, 1, 0], ...scale, ...travel }}
      transition={{ duration, times: [0, HOLD, 1], ease: "linear",
        y: { duration, ease: (t: number) => t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2 } }}
      onAnimationComplete={onComplete}
      style={{ position: "fixed", left: box.position.x, top: box.position.y,
        width: box.position.width, height: box.position.height, zIndex: 45, pointerEvents: "none" }}
    >
      <div style={{ ...base, ...look, position: "absolute", left: 0, top: 0, rotate: `${box.position.angleDeg ?? 0}deg` }}>
        <span style={{ rotate: `${-(box.position.angleDeg ?? 0)}deg` }}>{box.cardName}</span>
      </div>
    </motion.div>
  );
}
