import { motion } from "framer-motion";

interface CardRevealBurstProps {
  position: { x: number; y: number };
  colors: string[];
  speedMultiplier: number;
  onComplete: () => void;
}

export function CardRevealBurst({
  position,
  colors,
  speedMultiplier,
  onComplete,
}: CardRevealBurstProps) {
  return (
    <motion.div
      initial={{ x: "-50%", y: "-50%", scale: 0.8, opacity: 0.8 }}
      animate={{ scale: 1.0, opacity: 0 }}
      transition={{ duration: 0.3 * speedMultiplier }}
      onAnimationComplete={onComplete}
      style={{
        position: "fixed",
        left: position.x,
        top: position.y,
        width: "var(--card-w, 64px)",
        height: "var(--card-h, 88px)",
        border: "2px solid",
        borderColor: colors[0],
        borderRadius: 8,
        pointerEvents: "none",
        zIndex: 55,
      }}
    />
  );
}
