/**
 * One drag gesture for every card surface.
 *
 * The hook owns the parts that must be identical everywhere:
 *
 * - the phase machine (`game/cardGesture/state.ts`), driven from Framer's pan;
 * - `pointercancel` and a second pointer never acting;
 * - one click swallowed per moved gesture;
 * - the return to the card's resting spot, replacing `dragSnapToOrigin` (whose
 *   return begins before `onDragEnd` can decide anything);
 * - an owner token on `uiStore`'s auto-pass hold from lift through a submitting
 *   release's settlement; only the gesture that claimed a token releases it;
 * - cancel sources the surface cannot see: undo, a session change, a prompt
 *   change, a hidden tab, an overlay and unmount.
 *
 * The surface keeps its own release rule (`decide`), its own submit action
 * (`commitPlay`/`commitReorder`) and its own resting and hover animation. The
 * hook never computes game legality and never chooses an action.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useAnimate, useIsPresent, useReducedMotion } from "framer-motion";
import type { PanInfo, Transition } from "framer-motion";

import type { CardCarry } from "../animation/cardCarry.ts";
import {
  playUnplayableShake,
  UNPLAYABLE_GLIDE_EASE,
  UNPLAYABLE_GLIDE_MS,
} from "../animation/unplayableCard.ts";
import { markPlaySurface } from "../animation/playSurface.ts";
import type { DispatchOutcome } from "../game/dispatch.ts";
import {
  CARD_GESTURE_IDLE,
  isCardGestureActive,
  isGestureCancelEvent,
  reduceCardGesture,
  type CardGestureEvent,
  type CardGestureState,
} from "../game/cardGesture/state.ts";
import {
  isCardArmed,
  movedPastPanStart,
  type CardGestureSource,
  type CardRelease,
  type GestureOffset,
} from "../game/cardGesture/release.ts";
import { useGameStore } from "../stores/gameStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { newCardGestureHoldOwner, useUiStore } from "../stores/uiStore.ts";

/** The spring that brings home a card that did not play. */
export const CARD_RETURN_TRANSITION: Transition = {
  type: "spring",
  stiffness: 340,
  damping: 31,
  mass: 1,
};

export interface CardGestureReleaseContext {
  /** Pointer offset from the grab point (Framer's `info.offset`). */
  readonly offset: GestureOffset;
  /** Release point in client coordinates. */
  readonly point: { readonly x: number; readonly y: number };
}

export interface CardGestureOptions {
  readonly source: CardGestureSource;
  /** Framer's `drag` gate: whether this surface can start a gesture at all. */
  readonly draggable: boolean;
  /** An overlay owns the board; a gesture already active must not send. */
  readonly disabled?: boolean;
  /** Engine-offered action; decoration only, never a dispatch gate. */
  readonly playable?: boolean;
  readonly carry?: Pick<CardCarry, "begin" | "sample" | "holdForReturn" | "release">;
  /** The card's resting transform y, read at release for the return. */
  readonly restY: () => number;
  /** The surface's once-per-release decision. */
  readonly decide: (context: CardGestureReleaseContext) => CardRelease;
  /** The surface's submit action, with its settlement. `null` = the release
   *  opened the surface's own next step (the hand's choice prompt). */
  readonly commitPlay: () => Promise<DispatchOutcome | null>;
  /** The hand's reorder commit (the gesture ends at once). */
  readonly commitReorder?: () => void;
  /** The surface's own per-sample work (drop arrow, foil tilt). */
  readonly onSample?: (info: PanInfo) => void;
  /** A gesture has lifted. */
  readonly onLift?: () => void;
  /** The pointer was released, before the release decision commits anything. */
  readonly onRelease?: () => void;
  /** The gesture was taken away before its release: clear what the lift started. */
  readonly onCancel?: () => void;
}

interface CardGestureSurfaceProps {
  readonly drag: boolean;
  readonly dragConstraints: false;
  readonly dragElastic: 0;
  readonly dragMomentum: false;
  readonly dragSnapToOrigin: false;
  readonly onDragStart: (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
  readonly onDrag: (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
  readonly onDragEnd: (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
}

export interface CardGestureBindings<T extends HTMLElement = HTMLElement> {
  /** Attach to the motion element; the hook's return animates this node. */
  readonly scope: RefObject<T | null>;
  /** Spread on the motion element. */
  readonly surface: CardGestureSurfaceProps;
  /** True exactly once for the click that follows a moved drag. */
  readonly consumeClick: () => boolean;
  readonly phase: CardGestureState["phase"];
  readonly armed: boolean;
  /** True from an ineligible release above the line until the glide home
   *  settles; the surface keeps its rose refusal edge visible. */
  readonly refusing: boolean;
}

interface CardGesture {
  /** The auto-pass hold owner this gesture claimed. */
  readonly owner: string;
  /** The primary pointer that started the gesture; a second one cancels it. */
  readonly pointerId: number | null;
  /** The return or shake animation, while it is still running. */
  returnAnimation: { stop?: () => void } | null;
}

function pointerIdOf(event: MouseEvent | TouchEvent | PointerEvent): number | null {
  if (!("pointerId" in event)) return null;
  const id = event.pointerId;
  return typeof id === "number" ? id : null;
}

export function useCardGesture<T extends HTMLElement = HTMLElement>(
  options: CardGestureOptions,
): CardGestureBindings<T> {
  const [scope, animate] = useAnimate<T>();
  const [state, setState] = useState<CardGestureState>(CARD_GESTURE_IDLE);
  const [refusing, setRefusing] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  // Speed is read at the release, not subscribed: one store subscription per fan
  // card would re-render every card on a preference change.
  const motionOff = useCallback(
    () =>
      shouldReduceMotion === true
      || !(usePreferencesStore.getState().animationSpeedMultiplier > 0),
    [shouldReduceMotion],
  );
  // False while the surface is playing its exit, i.e. the card has left.
  const isPresent = useIsPresent();
  const presentRef = useRef(isPresent);
  presentRef.current = isPresent;

  const stateRef = useRef<CardGestureState>(CARD_GESTURE_IDLE);
  /** A pointer gesture is live between its lift and its drag end. */
  const liveRef = useRef(false);
  /**
   * The gesture that owns the phase, the card's pose and the callbacks. A newer
   * lift replaces it, and from then on the older gesture's settlement owns
   * nothing but the auto-pass hold it claimed itself.
   */
  const gestureRef = useRef<CardGesture | null>(null);
  /** The gesture moved past the pan start, so its synthetic click is noise.
   *  Survives the gesture: the browser's click arrives after `onDragEnd`. */
  const movedRef = useRef(false);
  /** Every owner id this hook acquired and has not released yet. */
  const heldOwnersRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const clearPlaySurface = useRef<() => void>(() => {});
  /** Latest option callbacks, so effects never re-subscribe per render. */
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const apply = useCallback((event: CardGestureEvent): CardGestureState => {
    const next = reduceCardGesture(stateRef.current, event);
    if (next !== stateRef.current) {
      stateRef.current = next;
      setState(next);
    }
    return next;
  }, []);

  const acquireHold = useCallback((owner: string) => {
    heldOwnersRef.current.add(owner);
    useUiStore.getState().acquireCardGestureHold(owner, { hidesPreview: true });
  }, []);

  /** Release exactly the hold this owner claimed, never a neighbour's. */
  const endHold = useCallback((owner: string) => {
    if (!heldOwnersRef.current.delete(owner)) return;
    useUiStore.getState().releaseCardGestureHold(owner);
  }, []);

  const finish = useCallback((gesture: CardGesture) => {
    gesture.returnAnimation = null;
    if (gestureRef.current === gesture) {
      apply({ type: "settle" });
      gestureRef.current = null;
    }
    endHold(gesture.owner);
  }, [apply, endHold]);

  /**
   * Bring the card home. Only the gesture that owns the pose may animate it: an
   * older one arriving during a newer drag releases nothing but its own hold.
   */
  const returnToRest = useCallback((gesture: CardGesture) => {
    endHold(gesture.owner);
    if (gestureRef.current !== gesture) return;
    optionsRef.current.carry?.release();
    apply({ type: "cancel" });
    const element = scope.current;
    if (element === null) {
      finish(gesture);
      return;
    }
    const animation = animate(
      element,
      { x: 0, y: optionsRef.current.restY() },
      motionOff() ? { duration: 0 } : CARD_RETURN_TRANSITION,
    );
    gesture.returnAnimation = animation as unknown as { stop?: () => void };
    void Promise.resolve(animation).then(() => finish(gesture), () => finish(gesture));
  }, [animate, apply, endHold, finish, motionOff, scope]);

  /**
   * The refusal: shake the card where it was let go, then glide it home. A
   * refusal is not a play, so it stops holding auto-pass at once.
   */
  const refuseToRest = useCallback((gesture: CardGesture) => {
    endHold(gesture.owner);
    if (gestureRef.current !== gesture) return;
    const element = scope.current;
    if (element === null) {
      returnToRest(gesture);
      return;
    }
    setRefusing(true);
    optionsRef.current.carry?.holdForReturn();
    const shake = playUnplayableShake(element, false);
    gesture.returnAnimation = shake;
    void shake.promise.then(() => {
      if (gestureRef.current !== gesture) return;
      optionsRef.current.carry?.release();
      apply({ type: "cancel" });
      const glide = animate(element, { x: 0, y: optionsRef.current.restY() }, {
        duration: UNPLAYABLE_GLIDE_MS / 1000,
        ease: UNPLAYABLE_GLIDE_EASE,
      });
      gesture.returnAnimation = glide as unknown as { stop?: () => void };
      const settle = () => {
        if (gestureRef.current !== gesture) return;
        useUiStore.getState().inspectObject(null);
        if (mountedRef.current) setRefusing(false);
        finish(gesture);
      };
      void Promise.resolve(glide).then(settle, settle);
    });
  }, [animate, apply, endHold, finish, returnToRest, scope]);

  /**
   * Cancel from any source the surface cannot see. The card goes home and its
   * auto-pass hold is released here rather than when the pointer lifts.
   */
  const cancelGesture = useCallback(() => {
    const gesture = gestureRef.current;
    if (!liveRef.current || gesture === null) return;
    if (!isCardGestureActive(stateRef.current.phase)) return;
    clearPlaySurface.current();
    liveRef.current = false;
    // Its release acts on nothing, and a later click is not this drag's to swallow.
    movedRef.current = false;
    optionsRef.current.onCancel?.();
    returnToRest(gesture);
  }, [returnToRest]);

  const settlePlay = useCallback(async (gesture: CardGesture) => {
    apply({ type: "release" });
    let outcome: DispatchOutcome | null;
    try {
      outcome = await optionsRef.current.commitPlay();
    } catch (error) {
      outcome = { status: "refused", error };
    }
    if (!mountedRef.current) return;
    if (outcome?.status !== "applied") {
      // Refused, superseded, or waiting on the player's choice: the card is
      // still in its zone, so it comes home.
      returnToRest(gesture);
      return;
    }
    endHold(gesture.owner);
    // Give React the frame that renders the accepted state. A card that left its
    // zone exits from where it was let go; one that is still shown comes home.
    requestAnimationFrame(() => {
      if (mountedRef.current && presentRef.current) returnToRest(gesture);
      else finish(gesture);
    });
  }, [apply, endHold, finish, returnToRest]);

  const onDragStart = useCallback(
    (event: MouseEvent | TouchEvent | PointerEvent) => {
      if (!optionsRef.current.draggable) return;
      // A newer pointer owns this card from now on. A return the previous
      // gesture still runs would pull the pose out from under this drag.
      const previous = gestureRef.current;
      const gesture: CardGesture = {
        owner: newCardGestureHoldOwner(),
        pointerId: pointerIdOf(event),
        returnAnimation: null,
      };
      gestureRef.current = gesture;
      liveRef.current = true;
      movedRef.current = false;
      setRefusing(false);
      // Claim the new hold before dropping the stopped return's, so auto-pass
      // never sees the board unheld between the two. A previous submission that
      // is still settling keeps its own hold until its outcome arrives.
      acquireHold(gesture.owner);
      if (previous !== null && previous.returnAnimation !== null) {
        previous.returnAnimation.stop?.();
        previous.returnAnimation = null;
        endHold(previous.owner);
      }
      apply({ type: "lift" });
      optionsRef.current.carry?.begin(scope.current);
      optionsRef.current.onLift?.();
    },
    [acquireHold, apply, endHold, scope],
  );

  const onDrag = useCallback(
    (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
      if (!liveRef.current || gestureRef.current === null) return;
      if (isGestureCancelEvent(event)) {
        cancelGesture();
        return;
      }
      if (movedPastPanStart(info.offset)) movedRef.current = true;
      apply({ type: "sample", armed: isCardArmed(optionsRef.current.source, info.offset) });
      clearPlaySurface.current();
      clearPlaySurface.current = markPlaySurface(
        scope.current,
        info.point,
        optionsRef.current.playable === true && stateRef.current.armed,
      );
      optionsRef.current.carry?.sample(info.offset, {
        x: info.point.x - window.scrollX,
        y: info.point.y - window.scrollY,
      });
      optionsRef.current.onSample?.(info);
    },
    [apply, cancelGesture, scope],
  );

  const onDragEnd = useCallback(
    (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
      const gesture = gestureRef.current;
      if (!liveRef.current || gesture === null) return;
      clearPlaySurface.current();
      liveRef.current = false;
      // A click that beat Framer's deferred `onDragEnd` may already have
      // consumed the guard, so read the offset too, and never re-arm it here.
      const moved = movedRef.current || movedPastPanStart(info.offset);
      optionsRef.current.onRelease?.();
      // The pointer crossed cards while dragging; a drag leaves nothing to
      // inspect. (A click keeps whatever it is inspecting.)
      if (moved) useUiStore.getState().inspectObject(null);

      if (isGestureCancelEvent(event) || !moved) {
        // `pointercancel` never acts, and a gesture that never passed the pan
        // start is a click. Neither leaves a click guard armed.
        movedRef.current = false;
        returnToRest(gesture);
        return;
      }

      const release = optionsRef.current.decide({ offset: info.offset, point: info.point });
      switch (release.kind) {
        case "reorder":
          optionsRef.current.commitReorder?.();
          returnToRest(gesture);
          break;
        case "return":
          returnToRest(gesture);
          break;
        case "refuse":
          if (motionOff()) returnToRest(gesture);
          else refuseToRest(gesture);
          break;
        case "play":
          optionsRef.current.carry?.release();
          void settlePlay(gesture);
          break;
      }
    },
    [motionOff, refuseToRest, returnToRest, settlePlay],
  );

  const consumeClick = useCallback(() => {
    if (!movedRef.current) return false;
    movedRef.current = false;
    return true;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const heldOwners = heldOwnersRef.current;
    return () => {
      mountedRef.current = false;
      clearPlaySurface.current();
      liveRef.current = false;
      gestureRef.current = null;
      // Only the owners this hook claimed: every fan card mounts its own hook.
      for (const owner of heldOwners) {
        useUiStore.getState().releaseCardGestureHold(owner);
      }
      heldOwners.clear();
    };
  }, []);

  // Framer forwards only the primary pointer's pan, so it never sees a second
  // finger. Listen for the contact itself, and use any fresh contact with no
  // gesture live to clear a click guard whose click never arrived.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const gesture = gestureRef.current;
      if (!liveRef.current || gesture === null || gesture.pointerId === null) {
        movedRef.current = false;
        return;
      }
      if (event.pointerId !== gesture.pointerId) cancelGesture();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [cancelGesture]);

  // The reducer refuses `cancel` once a release has submitted, so a submission's
  // own prompt change never steals its outcome.
  useEffect(() => {
    const unsubscribe = useGameStore.subscribe((next, prev) => {
      if (
        (next.pendingUndoId !== prev.pendingUndoId && next.pendingUndoId !== null)
        || next.gameSessionGeneration !== prev.gameSessionGeneration
        || next.waitingFor !== prev.waitingFor
      ) {
        cancelGesture();
      }
    });
    const onVisibility = () => {
      if (document.hidden) cancelGesture();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cancelGesture]);

  useEffect(() => {
    if (options.disabled) cancelGesture();
  }, [options.disabled, cancelGesture]);

  return {
    scope,
    surface: {
      drag: options.draggable,
      dragConstraints: false,
      dragElastic: 0,
      dragMomentum: false,
      dragSnapToOrigin: false,
      onDragStart,
      onDrag,
      onDragEnd,
    },
    consumeClick,
    phase: state.phase,
    armed: state.armed,
    refusing,
  };
}
