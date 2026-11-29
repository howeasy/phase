import { useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";

import { CARD_CARRY_PERSPECTIVE_PX, useCardCarry } from "../../animation/cardCarry.ts";

import type { GameObject } from "../../adapter/types.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import type { MobileHandGesture } from "../../stores/uiStore.ts";
import { spellCostDisplay } from "../../viewmodel/costLabel.ts";
import { useBackFaceSpellCost } from "../../hooks/useBackFaceSpellCost.ts";
import { CardImage } from "../card/CardImage.tsx";
import { ManaCostPips } from "../mana/ManaCostPips.tsx";
import { StormCopyBadge } from "./StormCopyBadge.tsx";

interface MobileHeldHandCardProps {
  gesture: MobileHandGesture | null;
  object: GameObject | null;
  stormCopyCount?: number;
}

/**
 * Hand-sized drag visual for the mobile hold gesture.
 *
 * Portaled to the document so the hand container's `perspective` cannot turn a
 * fixed-position child into a container-relative element. The real HandCard
 * remains keyed in the fan but collapsed until the gesture ends.
 */
export function MobileHeldHandCard({ gesture, object, stormCopyCount }: MobileHeldHandCardProps) {
  const effectiveCost = useGameStore((s) =>
    object ? s.spellCosts[String(object.id)] : undefined,
  );
  const backFace = useBackFaceSpellCost(object?.id, object?.back_face?.mana_cost);
  const shouldReduceMotion = useReducedMotion();
  const animationSpeedMultiplier = usePreferencesStore((s) => s.animationSpeedMultiplier);
  // The same carry as the desktop fan. The overlay's left/top stay a direct
  // mapping from the live pointer; the carry owns only the grown, tilted look
  // and the short inner trail.
  const carry = useCardCarry();
  const dynamicMotionEnabled = carry.enabled;

  useLayoutEffect(() => {
    if (gesture?.phase !== "drag") return undefined;
    const origin = gesture.sourceOrigin;
    carry.begin({
      centerX: origin.centerX,
      centerY: origin.top + origin.height / 2,
    });
    return () => carry.release();
  }, [carry.begin, carry.release, gesture?.objectId, gesture?.phase, gesture?.sourceOrigin]);

  useLayoutEffect(() => {
    if (gesture?.phase !== "drag") return;
    carry.sample({ x: gesture.offsetX, y: gesture.offsetY });
  }, [carry.sample, gesture?.offsetX, gesture?.offsetY, gesture?.phase]);

  if (
    typeof document === "undefined"
    || gesture?.phase !== "drag"
    || object == null
    || gesture.objectId !== object.id
  ) {
    return null;
  }

  const { displayCost, isReduced } = spellCostDisplay(effectiveCost, object.mana_cost);
  const { sourceOrigin } = gesture;
  const highlightClass = gesture.castReady
    ? "ring-2 ring-amber-300 shadow-[0_0_22px_6px_rgba(251,191,36,0.72)]"
    : gesture.playable
      ? "ring-2 ring-cyan-400 shadow-[0_0_16px_4px_rgba(34,211,238,0.6)]"
      : "";

  return createPortal(
    <motion.div
      className={`pointer-events-none fixed z-[180] overflow-visible rounded-lg ${carry.enabled ? "" : "drop-shadow-[0_16px_22px_rgba(0,0,0,0.58)]"}`}
      style={{
        height: sourceOrigin.height,
        left: sourceOrigin.centerX - sourceOrigin.width / 2 + gesture.offsetX,
        top: sourceOrigin.top + gesture.offsetY,
        width: sourceOrigin.width,
      }}
      initial={
        animationSpeedMultiplier > 0
          ? {
              opacity: 0,
            }
          : false
      }
      animate={{ opacity: 1 }}
      transition={{
        duration: (shouldReduceMotion ? 0.06 : 0.12) * animationSpeedMultiplier,
        ease: [0.22, 1, 0.36, 1],
      }}
      data-mobile-held-card
      data-mobile-held-card-motion={dynamicMotionEnabled ? "velocity" : undefined}
      data-mobile-held-card-state={gesture.castReady ? "cast-ready" : gesture.playable ? "playable" : "held"}
    >
      {carry.enabled && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-lg bg-black"
          style={{
            x: carry.shadowX,
            y: carry.shadowY,
            scale: carry.shadowScale,
            opacity: carry.shadowOpacity,
            filter: carry.shadowFilter,
          }}
        />
      )}
      <motion.div
        className={`relative h-full w-full ${highlightClass}`}
        data-mobile-held-card-carry
        style={carry.enabled
          ? {
              scale: carry.scale,
              rotateX: carry.rotateX,
              rotateY: carry.rotateY,
              rotate: carry.roll,
              transformPerspective: CARD_CARRY_PERSPECTIVE_PX,
              willChange: "transform",
            }
          : undefined}
      >
      <motion.div
        className="relative h-full w-full"
        style={carry.enabled
          ? { x: carry.trailX, y: carry.trailY }
          : undefined}
      >
      <CardImage
        cardName={object.name}
        size="normal"
        oracleId={object.printed_ref?.oracle_id}
        faceName={object.printed_ref?.face_name}
        ownerPrinting={object.printing}
        unimplementedMechanics={object.unimplemented_mechanics}
        className="!h-full !w-full"
      />
      <div className="pointer-events-none absolute inset-0 @container">
        <ManaCostPips cost={displayCost} isReduced={isReduced} backFace={backFace} size="fluid" />
      </div>
      {stormCopyCount !== undefined && (
        <StormCopyBadge count={stormCopyCount} variant="held" />
      )}
      {carry.enabled && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-lg"
          style={{
            opacity: carry.sheenOpacity,
            backgroundImage:
              "linear-gradient(115deg, transparent 35%, rgba(255,255,255,0.5) 50%, transparent 65%)",
            backgroundSize: "260% 100%",
            backgroundPosition: carry.sheenPosition,
          }}
        />
      )}
      </motion.div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
