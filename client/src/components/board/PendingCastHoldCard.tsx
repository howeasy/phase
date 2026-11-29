import { motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { GameObject, ObjectId, Zone } from "../../adapter/types.ts";
import { BOARD_CAST_MS } from "../../animation/boardMotion.ts";
import { clearReleaseOrigin, rememberReleaseOrigin } from "../../animation/releaseOrigin.ts";
import { usePlayerId } from "../../hooks/usePlayerId.ts";
import { pendingCastObjectId } from "../../viewmodel/pendingCast.ts";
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
 * One cancelled cast's glide home. The flight is a pure tween, so its own
 * timer releases the veil even if the frame loop stalls on a hidden tab; two
 * overlapping returns therefore keep two independent clocks.
 */
function HoldReturnCard({
  item,
  onSettled,
}: {
  item: HoldReturn;
  onSettled: (objectId: ObjectId) => void;
}) {
  useEffect(() => {
    const timer = setTimeout(() => onSettled(item.objectId), item.durationMs);
    return () => clearTimeout(timer);
  }, [item, onSettled]);

  return (
    <motion.div
      data-pending-cast-return={item.objectId}
      aria-hidden="true"
      initial={{
        x: item.from.left - item.to.left,
        y: item.from.top - item.to.top,
        scaleX: item.from.width / item.to.width,
        scaleY: item.from.height / item.to.height,
      }}
      animate={{ x: 0, y: 0, scaleX: 1, scaleY: 1 }}
      transition={{ duration: item.durationMs / 1000, ease: "easeOut" }}
      style={{
        position: "fixed",
        left: item.to.left,
        top: item.to.top,
        width: item.to.width,
        height: item.to.height,
        pointerEvents: "none",
        zIndex: 46,
        borderRadius: 8,
        overflow: "hidden",
        transformOrigin: "center center",
      }}
    >
      <CardImage
        cardName={item.object.name}
        size="normal"
        oracleId={item.object.printed_ref?.oracle_id}
        faceName={item.object.printed_ref?.face_name}
        ownerPrinting={item.object.printing}
        unimplementedMechanics={item.object.unimplemented_mechanics}
        className="!h-full !w-full"
      />
    </motion.div>
  );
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
  // The cast can be carried by the prompt itself (targeting, modes, X, cost
  // choices) or by `GameState::pending_cast` (mana payment): read the same
  // authority the engine wrote, never just the outer mirror.
  const waitingFor = useGameStore((s) => s.gameState?.waiting_for);
  const pendingCast = useGameStore((s) => s.gameState?.pending_cast);
  const objectId = pendingCastObjectId(waitingFor, pendingCast);
  const object = useGameStore((s) =>
    objectId !== null ? s.gameState?.objects[objectId] : undefined,
  );
  const reduceMotion = useReducedMotion();
  // The one speed preference is a duration multiplier; 0 means instant.
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const ref = useRef<HTMLDivElement>(null);
  const heldRef = useRef<HeldSpot | null>(null);
  const returningRef = useRef<HoldReturn[]>([]);
  const [returning, setReturning] = useState<HoldReturn[]>([]);

  // A cast arc or another flight veils the card; the hold must not draw a
  // second copy while that runs. It does not read its own hold veil, because
  // the hold is exactly the copy that veil keeps visible.
  const flightVeiled = useAnimationStore((s) =>
    s.flightVeiledObjectIds.has(objectId ?? 0),
  );
  const live = objectId !== null
    && object !== undefined
    && (object.owner === playerId || object.controller === playerId)
    // A spell is cast from a card zone and keeps that zone until the commit.
    // A permanent on the battlefield activating an ability also carries a
    // PendingCast, but it is not a card waiting to be cast: leave it in place.
    && object.zone !== "Stack"
    && object.zone !== "Battlefield";
  const instant = reduceMotion === true || speed <= 0;

  const finishReturn = useCallback((returnId: ObjectId) => {
    const active = returningRef.current;
    // Only an active return owns the flight veil it set. Without this guard a
    // late call could unveil a newer flight for the same object id.
    if (!active.some((item) => item.objectId === returnId)) return;
    useAnimationStore.getState().unveilFlight(returnId);
    // A re-cast of the same card must start from the hand, not from the spot
    // the cancelled one left. The commit grace in the hold's cleanup only
    // guards a flight that is about to start; by settling time none is.
    const current = useGameStore.getState().gameState?.objects[returnId];
    if (!current || current.zone !== "Stack") clearReleaseOrigin(returnId);
    returningRef.current = active.filter((item) => item.objectId !== returnId);
    setReturning(returningRef.current);
  }, []);

  // The announced spell keeps its object in the origin zone until the cast
  // commits (CR 601.2a), while its stack entry already renders. The hold is
  // the one intended copy: veil every other surface of the same object for as
  // long as the hold is up. The hold itself reads only flight veils, so it
  // stays visible.
  useLayoutEffect(() => {
    if (!live || objectId === null) return undefined;
    // A re-cast while its old cancel return is still gliding home takes the
    // card over from that return: settle the return first, or its timer would
    // later unveil the new hold's flight.
    finishReturn(objectId);
    useAnimationStore.getState().veilForHold(objectId);
    return () => useAnimationStore.getState().unveilForHold(objectId);
  }, [live, objectId, finishReturn]);

  // The hold spot is where the cast flight starts when the choice commits, and
  // where a cancelled cast returns from. A hold that ends with the card still
  // in its origin zone was cancelled or refused: glide it home, veiling the
  // copy that is about to (re)appear until the flight lands.
  useLayoutEffect(() => {
    if (live && objectId !== null) {
      // Never let an earlier cast's spot answer for this one.
      heldRef.current = null;
      // No reduced-motion/zero-speed flight will consume a release point, so
      // neither record one nor let a previously recorded one linger.
      if (instant) clearReleaseOrigin(objectId);
      const element = ref.current;
      if (element && !instant) {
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
        if (instant) {
          clearReleaseOrigin(objectId);
          return;
        }
        // A committed cast keeps the point for its flight (the object is on the
        // stack); a cancelled one must not start a later, unrelated flight. The
        // commit can land a moment after this render, so decide on a short
        // delay, and never clear a cast that is pending again.
        setTimeout(() => {
          const state = useGameStore.getState().gameState;
          if (pendingCastObjectId(state?.waiting_for, state?.pending_cast) === objectId) return;
          const current = state?.objects[objectId];
          if (!current || current.zone !== "Stack") clearReleaseOrigin(objectId);
        }, 1500);
      };
    }

    const held = heldRef.current;
    heldRef.current = null;
    if (!held || instant) return undefined;
    const state = useGameStore.getState().gameState;
    // Still the same cast (a prompt's own `waiting_for` may outlive the
    // `pending_cast` mirror): the hold keeps its card.
    if (pendingCastObjectId(state?.waiting_for, state?.pending_cast) === held.objectId) {
      return undefined;
    }
    const current = state?.objects[held.objectId];
    // Only a card that never left its origin zone was cancelled or refused;
    // one the engine moved anywhere else (Stack included) has its own flight.
    if (!current || (current.zone !== "Hand" && current.zone !== "Command")) {
      return undefined;
    }
    const to = homeBox(held.objectId, current.zone);
    if (!to) return undefined;
    useAnimationStore.getState().veilFlight(held.objectId);
    // Each cancelled cast keeps its own return and its own timer; a second
    // cancel before the first lands must not replace (and strand) the first.
    // The ref is the live list the teardown paths read, so update it with the
    // state or a synchronous unmount before the re-render would strand this
    // return's veil.
    const next = [
      ...returningRef.current.filter((item) => item.objectId !== held.objectId),
      {
        objectId: held.objectId,
        object: current,
        from: held.box,
        to,
        durationMs: Math.max(1, Math.round(BOARD_CAST_MS * speed)),
      },
    ];
    returningRef.current = next;
    setReturning(next);
    return undefined;
  }, [live, objectId, instant, speed, flightVeiled]);

  // A commit that lands a moment after the hold ended is not a cancellation:
  // the card leaves its origin zone, so the return is abandoned at once (the
  // cast's own flight owns it from there).
  useEffect(() => {
    if (returning.length === 0) return undefined;
    const returnIds = new Set(returning.map((item) => item.objectId));
    return useGameStore.subscribe((state) => {
      for (const returnId of returnIds) {
        const current = state.gameState?.objects[returnId];
        if (!current || (current.zone !== "Hand" && current.zone !== "Command")) {
          finishReturn(returnId);
        }
      }
    });
  }, [returning, finishReturn]);

  // An unmount (a finished game, a session change) must not leave any card
  // veiled for its next mount.
  useEffect(() => () => {
    for (const active of returningRef.current) {
      useAnimationStore.getState().unveilFlight(active.objectId);
    }
  }, []);

  return (
    <>
      {live && !flightVeiled && objectId !== null && object && (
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

      {returning.map((item) => (
        <HoldReturnCard
          key={`pending-cast-return-${item.objectId}`}
          item={item}
          onSettled={finishReturn}
        />
      ))}
    </>
  );
}
