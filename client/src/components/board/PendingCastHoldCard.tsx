import { motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { GameObject, ObjectId, Zone } from "../../adapter/types.ts";
import { BOARD_CAST_MS } from "../../animation/boardMotion.ts";
import { clearReleaseOrigin, rememberReleaseOrigin } from "../../animation/releaseOrigin.ts";
import { usePlayerId } from "../../hooks/usePlayerId.ts";
import { useFlightVeil } from "../../hooks/useFlightVeil.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { CardImage } from "../card/CardImage.tsx";

/** A viewport box, as every overlay effect measures one. */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The held card's spot, read when the hold begins. */
interface HeldSpot {
  objectId: ObjectId;
  box: Box;
}

/** A cancelled cast's glide back: the card leaves the holding spot and lands
 *  on its own surface in the zone it came from. */
interface HoldReturn {
  objectId: ObjectId;
  object: GameObject;
  from: Box;
  to: Box;
  durationMs: number;
}

/** Where object `objectId` shows in the zone it was cast from. The hand has
 *  three surfaces (the desktop fan, the phone drawer and the closed phone
 *  hand's badge); the command zone has its commander card. `null` when the
 *  surface is not on screen, so the card simply appears there. */
function homeBox(objectId: ObjectId, zone: Zone): Box | null {
  const selectors = zone === "Command"
    ? [`[data-command-card="${objectId}"]`]
    : [
        `[data-hand-card][data-object-id="${objectId}"]`,
        `[data-drawer-card="${objectId}"]`,
        `[data-hand-badge]`,
      ];
  for (const selector of selectors) {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    }
  }
  return null;
}

/**
 * The card a pending cast holds while its choice or payment is open: modes, X,
 * targets or mana. It waits at the left edge of the board, clear of the
 * centred prompts and the right action rail, without covering them. When the
 * cast commits the held card disappears and the cast flight starts from this
 * spot; a cancelled or refused cast springs from this spot back to the card's
 * place in the hand (or the command zone), with that copy hidden until it
 * settles.
 *
 * Presentation only: the overlay takes no pointer events and delays nothing.
 */
export function PendingCastHoldCard() {
  const playerId = usePlayerId();
  const pending = useGameStore((s) => s.gameState?.pending_cast ?? null);
  const object = useGameStore((s) =>
    pending ? s.gameState?.objects[pending.object_id] : undefined,
  );
  const reduceMotion = useReducedMotion();
  // The one speed preference is a duration multiplier; 0 means instant.
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const ref = useRef<HTMLDivElement>(null);
  const heldRef = useRef<HeldSpot | null>(null);
  const returningRef = useRef<HoldReturn | null>(null);
  const [returning, setReturning] = useState<HoldReturn | null>(null);

  const objectId = pending?.object_id ?? null;
  // The cast's flight or Classic arc veils the card; the hold must not draw a
  // second copy while that runs.
  const veiled = useFlightVeil(objectId ?? 0);
  const live = objectId !== null
    && object !== undefined
    && (object.owner === playerId || object.controller === playerId)
    && object.zone !== "Stack";
  const instant = reduceMotion === true || speed <= 0;

  const finishReturn = useCallback((returnId: ObjectId) => {
    useAnimationStore.getState().unveilFlight(returnId);
    // A re-cast of the same card must start from the hand, not from the spot
    // the cancelled one left. The commit grace in the hold's cleanup only
    // guards a flight that is about to start; by settling time none is.
    const current = useGameStore.getState().gameState?.objects[returnId];
    if (!current || current.zone !== "Stack") clearReleaseOrigin(returnId);
    setReturning((active) => (active?.objectId === returnId ? null : active));
  }, []);

  // The hold spot is where the cast flight starts when the choice commits, and
  // where a cancelled cast returns from. A hold that ends with the card still
  // in its origin zone was cancelled or refused: glide it home, veiling the
  // copy that is about to (re)appear until the flight lands.
  useLayoutEffect(() => {
    if (live && objectId !== null) {
      const element = ref.current;
      if (element) {
        const rect = element.getBoundingClientRect();
        rememberReleaseOrigin(objectId, {
          centerX: rect.left + rect.width / 2,
          centerY: rect.top + rect.height / 2,
          width: rect.width,
          height: rect.height,
          angleDeg: 0,
        });
        heldRef.current = {
          objectId,
          box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        };
      }
      return () => {
        // A committed cast keeps the point for its flight (the object is on the
        // stack); a cancelled one must not start a later, unrelated flight. The
        // commit can land a moment after this render, so decide on a short
        // delay, and never clear a cast that is pending again.
        setTimeout(() => {
          const state = useGameStore.getState();
          if (state.gameState?.pending_cast?.object_id === objectId) return;
          const current = state.gameState?.objects[objectId];
          if (!current || current.zone !== "Stack") clearReleaseOrigin(objectId);
        }, 1500);
      };
    }

    const held = heldRef.current;
    heldRef.current = null;
    if (!held || instant) return undefined;
    const state = useGameStore.getState();
    // Still the same cast (a prompt's own waiting_for may outlive the
    // `pending_cast` mirror): the hold keeps its card.
    if (state.gameState?.pending_cast?.object_id === held.objectId) return undefined;
    const current = state.gameState?.objects[held.objectId];
    // Only a card that never left its origin zone was cancelled or refused;
    // one the engine moved anywhere else (Stack included) has its own flight.
    if (!current || (current.zone !== "Hand" && current.zone !== "Command")) {
      return undefined;
    }
    const to = homeBox(held.objectId, current.zone);
    if (!to) return undefined;
    useAnimationStore.getState().veilFlight(held.objectId);
    setReturning({
      objectId: held.objectId,
      object: current,
      from: held.box,
      to,
      durationMs: Math.max(1, Math.round(BOARD_CAST_MS * speed)),
    });
    return undefined;
  }, [live, objectId, instant, speed]);

  // The return's clock: the flight is a pure tween, so a timer releases the
  // veil even if the frame loop stalls on a hidden tab.
  useEffect(() => {
    returningRef.current = returning;
    if (!returning) return undefined;
    const timer = setTimeout(() => finishReturn(returning.objectId), returning.durationMs);
    return () => clearTimeout(timer);
  }, [returning, finishReturn]);

  // A commit that lands a moment after the hold ended is not a cancellation:
  // the card leaves its origin zone, so the return is abandoned at once (the
  // cast's own flight owns it from there).
  useEffect(() => {
    if (!returning) return undefined;
    const { objectId: returnId } = returning;
    return useGameStore.subscribe((state) => {
      const current = state.gameState?.objects[returnId];
      if (!current || (current.zone !== "Hand" && current.zone !== "Command")) {
        finishReturn(returnId);
      }
    });
  }, [returning, finishReturn]);

  // An unmount (a finished game, a session change) must not leave the card
  // veiled for its next mount.
  useEffect(() => () => {
    const active = returningRef.current;
    if (active) useAnimationStore.getState().unveilFlight(active.objectId);
  }, []);

  return (
    <>
      {live && !veiled && objectId !== null && object && (
        <div
          style={{
            position: "fixed",
            left: "max(12px, env(safe-area-inset-left))",
            top: "50%",
            transform: "translateY(-50%)",
            pointerEvents: "none",
            zIndex: 40,
          }}
        >
          <motion.div
            ref={ref}
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.12, ease: "easeOut" }}
            data-pending-cast-hold={objectId}
            style={{
              width: "clamp(64px, 8vw, 104px)",
              aspectRatio: "63 / 88",
              borderRadius: 8,
              overflow: "hidden",
              boxShadow: "0 10px 26px rgba(0,0,0,.55)",
            }}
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
          </motion.div>
        </div>
      )}

      {returning && (
        <motion.div
          key={`pending-cast-return-${returning.objectId}`}
          data-pending-cast-return={returning.objectId}
          aria-hidden="true"
          initial={{
            x: returning.from.left - returning.to.left,
            y: returning.from.top - returning.to.top,
            scaleX: returning.from.width / returning.to.width,
            scaleY: returning.from.height / returning.to.height,
          }}
          animate={{ x: 0, y: 0, scaleX: 1, scaleY: 1 }}
          transition={{ duration: returning.durationMs / 1000, ease: "easeOut" }}
          style={{
            position: "fixed",
            left: returning.to.left,
            top: returning.to.top,
            width: returning.to.width,
            height: returning.to.height,
            pointerEvents: "none",
            zIndex: 46,
            borderRadius: 8,
            overflow: "hidden",
            transformOrigin: "center center",
          }}
        >
          <CardImage
            cardName={returning.object.name}
            size="normal"
            oracleId={returning.object.printed_ref?.oracle_id}
            faceName={returning.object.printed_ref?.face_name}
            ownerPrinting={returning.object.printing}
            unimplementedMechanics={returning.object.unimplemented_mechanics}
            className="!h-full !w-full"
          />
        </motion.div>
      )}
    </>
  );
}
