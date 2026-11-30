import { motion } from "framer-motion";
import { damageTier } from "../../animation/markerTiming";
import type { ActiveFloat } from "../../animation/presenters/types";

interface FloatingNumberProps {
  value: number;
  position: { x: number; y: number };
  color: string;
  onComplete: () => void;
  speedMultiplier?: number;
  damage?: ActiveFloat["damage"];
}

export function FloatingNumber({
  value,
  position,
  color,
  onComplete,
  speedMultiplier = 1.0,
  damage,
}: FloatingNumberProps) {
  const tier = damage ? damageTier(-value) : null;
  const ring = tier?.ring ?? 0;
  const shadow = `0 0 0 ${ring}px rgba(244,63,94,.95), 0 0 ${ring * 22 / 3}px ${ring * 8 / 3}px rgba(244,63,94,.8)`;
  return (
    <>
    {damage && tier && ring > 0 && (
      <motion.div
        aria-hidden
        className="pointer-events-none fixed z-[60] rounded-lg"
        style={{ left: position.x - damage.width / 2, top: position.y - damage.height / 2, width: damage.width, height: damage.height, rotate: `${damage.angleDeg}deg` }}
        initial={{ boxShadow: shadow }}
        animate={{ boxShadow: damage.still ? shadow : "0 0 0 0 rgba(244,63,94,0), 0 0 0 0 rgba(244,63,94,0)" }}
        transition={{ duration: tier.burstMs * speedMultiplier / 1000 }}
      />
    )}
    <motion.div
      initial={damage?.still ? { opacity: 1 } : { opacity: tier ? 0 : 1, y: 0, scale: tier ? .6 : 1 }}
      animate={damage?.still ? { opacity: [1, 1, 0] } : tier
        ? { opacity: [0, 1, 0], y: ["0%", "-10%", "-80%"], scale: [.6, 1.15, 1] }
        : { opacity: 0, y: -26 }}
      transition={{ duration: (tier ? 1 : .9) * speedMultiplier, times: tier ? [0, .2, 1] : undefined, ease: tier ? "easeOut" : [.3,.7,.3,1] }}
      onAnimationComplete={onComplete}
      style={{
        position: "fixed",
        left: position.x,
        top: position.y,
        pointerEvents: "none",
        color,
        translate: damage ? "-50% -50%" : undefined,
        fontSize: tier?.size ?? "1.5rem",
        fontWeight: "bold",
        textShadow: "0 1px 4px rgba(0,0,0,0.8)",
        zIndex: 60,
      }}
    >
      {value > 0 ? `+${value}` : damage ? `−${-value}` : value}
    </motion.div>
    </>
  );
}
