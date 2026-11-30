import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";

import { useCardCarry } from "../../animation/cardCarry.ts";
import { markPlaySurface } from "../../animation/playSurface.ts";
import {
  playUnplayableShake,
  UNPLAYABLE_GLIDE_EASE,
  UNPLAYABLE_GLIDE_MS,
  UNPLAYABLE_ROSE_EDGE,
  UNPLAYABLE_SHAKE_MS,
} from "../../animation/unplayableCard.ts";
import { HAND_PLAY_THRESHOLD_PX } from "../../game/cardGesture/release.ts";
import { CARD_RETURN_TRANSITION } from "../../hooks/useCardGesture.ts";

import type { GameObject } from "../../adapter/types.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore, type MobileHandGesture } from "../../stores/uiStore.ts";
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
  // A cancelled, refused or superseded gesture becomes "return": the overlay
  // stays mounted, springs home and only then clears itself. It never owns the
  // auto-pass hold and stays pointer-events-none, so nothing waits on it.
  const returning = gesture?.phase === "return";
  const gestureObjectId = gesture?.objectId ?? null;
  const motionOff = shouldReduceMotion || animationSpeedMultiplier <= 0;
  const returnTransition = motionOff ? { duration: 0 } : CARD_RETURN_TRANSITION;
  // Refused above the line: hold the lift through the shake, then glide home.
  // Both beats use the selected speed; reduced motion keeps the plain return.
  const refused = returning && gesture?.refused === true && !motionOff;
  const overlayRef = useRef<HTMLDivElement>(null);
  // The drag effect's cleanup must not lower a refused card's lift while it
  // shakes; the refusal effect below owns that release.
  const deferCarryReleaseRef = useRef(false);
  deferCarryReleaseRef.current = refused;

  const clearReturn = useCallback(() => {
    const current = useUiStore.getState().mobileHandGesture;
    if (current?.phase !== "return" || current.objectId !== gestureObjectId) return;
    useUiStore.getState().setMobileHandGesture(null);
  }, [gestureObjectId]);

  // Purely a safety net: a surface with no frame clock (reduced motion, an
  // unavailable rAF) must not leave the overlay on screen forever.
  useEffect(() => {
    if (!returning) return undefined;
    const duration = refused
      ? (UNPLAYABLE_SHAKE_MS + UNPLAYABLE_GLIDE_MS + 100) * animationSpeedMultiplier
      : 700 * animationSpeedMultiplier;
    const timer = setTimeout(clearReturn, duration);
    return () => clearTimeout(timer);
  }, [animationSpeedMultiplier, clearReturn, refused, returning]);

  // The refusal shake rides the independent `translate` property, so it
  // composes with the position/rotation return below.
  useEffect(() => {
    if (!refused) return undefined;
    const shake = playUnplayableShake(overlayRef.current, false, animationSpeedMultiplier);
    return () => shake.stop();
  }, [animationSpeedMultiplier, refused]);

  // A refused card keeps its lift for the whole paced shake and lowers as it
  // glides home; every other return lowers it immediately. The cleanup also
  // covers an unmount mid-shake, so the carry can never be left raised.
  useEffect(() => {
    if (!refused) return undefined;
    const timer = setTimeout(() => carry.release(), UNPLAYABLE_SHAKE_MS * animationSpeedMultiplier);
    return () => {
      clearTimeout(timer);
      carry.release();
    };
  }, [animationSpeedMultiplier, carry.release, refused]);

  // Reduced motion or speed 0 keeps today's drag exactly: the released overlay
  // closes at once instead of flying home.
  useLayoutEffect(() => {
    if (!returning) return;
    if (shouldReduceMotion || animationSpeedMultiplier <= 0) clearReturn();
  }, [animationSpeedMultiplier, clearReturn, returning, shouldReduceMotion]);

  useLayoutEffect(() => {
    if (gesture?.phase !== "drag") return undefined;
    const origin = gesture.sourceOrigin;
    carry.begin({
      centerX: origin.centerX,
      centerY: origin.top + origin.height / 2,
    });
    return () => {
      // Deferred for a refusal (see the refused-return effect); immediate on
      // cancel, a plain return, and unmount.
      if (!deferCarryReleaseRef.current) carry.release();
    };
  }, [carry.begin, carry.release, gesture?.objectId, gesture?.phase, gesture?.sourceOrigin]);

  useLayoutEffect(() => {
    if (gesture?.phase !== "drag") return;
    // The card's centre and the pointer, both in viewport coordinates; the
    // carry derives the grab from the first sample once (the grip side and the
    // hang depend on where the finger actually took the card).
    carry.sample(
      { x: gesture.offsetX, y: gesture.offsetY },
      {
        x: gesture.sourceOrigin.centerX + gesture.offsetX + gesture.grabX,
        y: gesture.sourceOrigin.top + gesture.sourceOrigin.height / 2
          + gesture.offsetY + gesture.grabY,
      },
    );
  }, [carry.sample, gesture?.offsetX, gesture?.offsetY, gesture?.phase, gesture?.grabX, gesture?.grabY, gesture?.sourceOrigin]);
  useLayoutEffect(() => {
    if (gesture?.phase !== "drag") return;
    return markPlaySurface(overlayRef.current, {
      x: gesture.sourceOrigin.centerX + gesture.offsetX + gesture.grabX,
      y: gesture.sourceOrigin.top + gesture.sourceOrigin.height / 2 + gesture.offsetY + gesture.grabY,
    }, gesture.playable && gesture.castReady);
  }, [gesture]);

  if (
    typeof document === "undefined"
    || object == null
    || gesture == null
    || (gesture.phase !== "drag" && gesture.phase !== "return")
    || gesture.objectId !== object.id
  ) {
    return null;
  }

  const { displayCost, isReduced } = spellCostDisplay(effectiveCost, object.mana_cost);
  const { sourceOrigin } = gesture;
  const highlightClass = gesture.playable
    ? gesture.castReady
      ? "ring-2 ring-amber-300 shadow-[0_0_22px_6px_rgba(251,191,36,0.72)]"
      : "ring-2 ring-cyan-400 shadow-[0_0_16px_4px_rgba(34,211,238,0.6)]"
    : "";
  // The same engine fact as the playable ring: an unplayable card held above
  // its play line wears the refusal edge until its shake-and-glide settles.
  const refusesAboveLine =
    !gesture.playable
    && gesture.offsetY < HAND_PLAY_THRESHOLD_PX
    && (gesture.phase === "drag" || gesture.phase === "return");

  return createPortal(
    <motion.div
      ref={overlayRef}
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
      animate={{
        opacity: 1,
        // The mock-up's return springs the card's position home (340/31) and
        // its fan angle back with it; the inner carry unwinds the pose at the
        // same time. Nothing here reacts to a new pointer: it stays
        // pointer-events-none.
        x: returning ? -gesture.offsetX : 0,
        y: returning ? -gesture.offsetY : 0,
        rotate: returning ? sourceOrigin.rotation : 0,
      }}
      transition={{
        opacity: {
          duration: (shouldReduceMotion ? 0.06 : 0.12) * animationSpeedMultiplier,
          ease: [0.22, 1, 0.36, 1],
        },
        // A refused return holds the raised pose through the shake, then
        // glides home on the mock-up's cubic ease-out.
        x: refused
          ? {
              delay: UNPLAYABLE_SHAKE_MS * animationSpeedMultiplier / 1000,
              duration: UNPLAYABLE_GLIDE_MS * animationSpeedMultiplier / 1000,
              ease: UNPLAYABLE_GLIDE_EASE,
            }
          : returnTransition,
        y: refused
          ? {
              delay: UNPLAYABLE_SHAKE_MS * animationSpeedMultiplier / 1000,
              duration: UNPLAYABLE_GLIDE_MS * animationSpeedMultiplier / 1000,
              ease: UNPLAYABLE_GLIDE_EASE,
            }
          : returnTransition,
        rotate: refused
          ? {
              delay: UNPLAYABLE_SHAKE_MS * animationSpeedMultiplier / 1000,
              duration: UNPLAYABLE_GLIDE_MS * animationSpeedMultiplier / 1000,
              ease: UNPLAYABLE_GLIDE_EASE,
            }
          : returnTransition,
      }}
      onAnimationComplete={clearReturn}
      data-mobile-held-card
      data-mobile-held-card-motion={dynamicMotionEnabled ? "velocity" : undefined}
      data-mobile-held-card-state={gesture.castReady ? "cast-ready" : gesture.playable ? "playable" : "held"}
      data-mobile-held-card-phase={gesture.phase}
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
        className={`relative h-full w-full rounded-lg transition-shadow duration-150 ${highlightClass} ${refusesAboveLine ? UNPLAYABLE_ROSE_EDGE : ""}`}
        data-mobile-held-card-carry
        style={carry.enabled
          ? {
              transform: carry.transform,
              willChange: "transform",
            }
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
    </motion.div>,
    document.body,
  );
}
