/**
 * One drag gesture for every card surface.
 *
 * The hook owns the parts that must be identical everywhere and are easy to get
 * wrong per surface:
 *
 * - the phase machine (`game/cardGesture/state.ts`), driven from Framer's pan;
 * - `pointercancel` and a second pointer never acting;
 * - one click swallowed per moved gesture (set before the release is decided);
 * - the owned return: a 190 ms spring back to the card's resting y, started by
 *   the hook, replacing `dragSnapToOrigin` (whose return begins before
 *   `onDragEnd` can suppress it);
 * - an owner token on `uiStore`'s auto-pass hold from lift through every
 *   submitting release's settlement, which is what keeps auto-pass from firing
 *   under a held card; only the gesture that claimed a token releases it;
 * - cancel sources that the surface cannot see: undo, session change, a
 *   `waitingFor` change, a hidden tab and unmount.
 *
 * The surface keeps its own release rule (`decide`), its own submit action
 * (`commitPlay`/`commitReorder`), and its own resting/hover animation (its
 * `animate` prop). The hook never computes game legality and never chooses an
 * action; its only visual ownership is the spring back to `restY`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useAnimate } from "framer-motion";
import type { PanInfo, Transition } from "framer-motion";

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
import { newCardGestureHoldOwner, useUiStore } from "../stores/uiStore.ts";

/**
 * The return spring's shape: 190 ms to rest. The same spring serves an
 * abandoned gesture and a refused/superseded submission, so a card that did
 * not play always comes home the same way.
 */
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

export interface CardGestureOptions<T extends HTMLElement = HTMLElement> {
  readonly source: CardGestureSource;
  /** Framer's `drag` gate: whether this surface can start a gesture at all. */
  readonly draggable: boolean;
  /** An overlay owns the board; a gesture already active must not send. */
  readonly disabled?: boolean;
  /** The card's resting transform y, read at release for the owned return. */
  readonly restY: () => number;
  /** The surface's once-per-release decision. */
  readonly decide: (context: CardGestureReleaseContext) => CardRelease;
  /** The surface's submit action, with its settlement. `null` = the release
   *  opened the surface's own next step (the hand's choice modal), so the
   *  gesture ends without a return. */
  readonly commitPlay: () => Promise<DispatchOutcome | null>;
  /** The hand's reorder commit (synchronous dispatch, gesture ends at once). */
  readonly commitReorder?: () => void;
  /** The surface's own per-sample work (arrow, slot highlight, preview). */
  readonly onSample?: (info: PanInfo) => void;
  /** A gesture has lifted: arm the surface's preview/measurement work. The
   *  initiating pointer event lets a surface measure the card before it moves
   *  (the carry reads the grabbed card's untranslated centre from it), and the
   *  hook passes the drag target itself because Framer's native event has a
   *  null `currentTarget`. */
  readonly onLift?: (event: MouseEvent | TouchEvent | PointerEvent, element: T | null) => void;
  /** The pointer was released, before the release decision commits anything. */
  readonly onRelease?: () => void;
  /** The gesture was taken away before its release: clear whatever the lift
   *  started (previews, markers, the card's own drag state). */
  readonly onCancel?: () => void;
  /** Called once the gesture is over and the card is heading home. */
  readonly onGestureEnd?: () => void;
}

interface CardGestureSurfaceProps {
  readonly drag: boolean;
  readonly dragConstraints: false;
  readonly dragElastic: 0;
  readonly dragMomentum: false;
  readonly dragSnapToOrigin: false;
  readonly onDragStart: (
    event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo,
  ) => void;
  readonly onDrag: (
    event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo,
  ) => void;
  readonly onDragEnd: (
    event: MouseEvent | TouchEvent | PointerEvent,
    info: PanInfo,
  ) => void;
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
}

interface CardGesture {
  /** The auto-pass hold owner this gesture claimed. */
  readonly owner: string;
  /** The primary pointer that started the gesture; a second one cancels it. */
  readonly pointerId: number | null;
  /** This gesture was cancelled before its release: act on nothing. */
  cancelled: boolean;
  /** The owned return animation, while it is still ticking. */
  returnAnimation: { stop?: () => void } | null;
  /** The board-clip claim held while the return travels home. */
  settleOwner: string | null;
}

function pointerIdOf(event: MouseEvent | TouchEvent | PointerEvent): number | null {
  if (!("pointerId" in event)) return null;
  const id = event.pointerId;
  return typeof id === "number" ? id : null;
}

export function useCardGesture<T extends HTMLElement = HTMLElement>(
  options: CardGestureOptions<T>,
): CardGestureBindings<T> {
  const [scope, animate] = useAnimate<T>();
  const [state, setState] = useState<CardGestureState>(CARD_GESTURE_IDLE);

  const stateRef = useRef<CardGestureState>(CARD_GESTURE_IDLE);
  /** A pointer gesture is live between its lift and its drag end. */
  const liveRef = useRef(false);
  /**
   * The gesture that owns the phase, the card's pose and the callbacks. A
   * newer lift replaces it, and from then on the older gesture's settlement or
   * return owns nothing but the auto-pass hold it claimed itself.
   */
  const gestureRef = useRef<CardGesture | null>(null);
  /** The gesture moved past the pan start, so its synthetic click is noise.
   *  Survives the gesture: the browser's click arrives after `onDragEnd`. */
  const movedRef = useRef(false);
  /** Every owner id this hook acquired and has not released yet. */
  const heldOwnersRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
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

  /**
   * Release exactly the hold this owner claimed. Card surfaces share one
   * auto-pass gate, so a settling neighbour's hold is never touched.
   */
  const endHold = useCallback((owner: string | null) => {
    if (owner === null || !heldOwnersRef.current.delete(owner)) return;
    useUiStore.getState().releaseCardGestureHold(owner);
  }, []);

  /**
   * End one gesture. A gesture a newer pointer has superseded owns no phase,
   * pose or callback any more: it releases only the auto-pass hold it claimed.
   */
  const finish = useCallback((gesture: CardGesture) => {
    gesture.returnAnimation = null;
    if (gesture.settleOwner !== null) {
      useUiStore.getState().releaseCardCarrySettle(gesture.settleOwner);
      gesture.settleOwner = null;
    }
    if (gestureRef.current === gesture) {
      apply({ type: "settle" });
      gestureRef.current = null;
      optionsRef.current.onGestureEnd?.();
    }
    endHold(gesture.owner);
  }, [apply, endHold]);

  /**
   * Start the owned return; the card is no longer holding auto-pass. Only the
   * gesture that owns the pose may animate the card home: an older refusal or
   * cancellation arriving during a newer drag releases nothing but its own
   * hold, so the newer drag keeps its pose.
   */
  const returnToRest = useCallback((gesture: CardGesture) => {
    if (gestureRef.current !== gesture) {
      endHold(gesture.owner);
      return;
    }
    // Claim the unclipped board column *before* dropping the auto-pass hold, so
    // no render can see the drag gone and the clip restored in between. The
    // card's outer return travels for 190 ms after release.
    if (gesture.settleOwner === null) {
      const settleOwner = newCardGestureHoldOwner();
      gesture.settleOwner = settleOwner;
      useUiStore.getState().acquireCardCarrySettle(settleOwner);
    }
    endHold(gesture.owner);
    apply({ type: "cancel" });
    const element = scope.current;
    if (element === null) {
      finish(gesture);
      return;
    }
    const target = { x: 0, y: optionsRef.current.restY() };
    const animation = animate(element, target, CARD_RETURN_TRANSITION);
    gesture.returnAnimation = animation as unknown as { stop?: () => void };
    void Promise.resolve(animation)
      .then(() => finish(gesture), () => finish(gesture));
  }, [animate, apply, endHold, finish, scope]);

  /**
   * Cancel from any source the surface cannot see (undo, session change, a
   * prompt change, a hidden tab, an overlay, a second pointer, unmount). The
   * card goes home, and the auto-pass hold this gesture owns is released here
   * rather than only when the pointer happens to release.
   */
  const cancelGesture = useCallback(() => {
    const gesture = gestureRef.current;
    if (!liveRef.current || gesture === null) return;
    if (!isCardGestureActive(stateRef.current.phase)) return;
    gesture.cancelled = true;
    liveRef.current = false;
    // Not this pointer's gesture any more: its release acts on nothing, and a
    // click that follows is not the cancelled drag's to swallow.
    movedRef.current = false;
    optionsRef.current.onCancel?.();
    returnToRest(gesture);
  }, [returnToRest]);

  const settlePlay = useCallback(async (gesture: CardGesture) => {
    gesture.cancelled = false;
    apply({ type: "release" });
    let outcome: DispatchOutcome | null;
    try {
      outcome = await optionsRef.current.commitPlay();
    } catch (error) {
      outcome = { status: "refused", error };
    }
    if (!mountedRef.current) return;
    if (outcome === null || outcome.status === "applied") {
      finish(gesture);
      return;
    }
    // A refused or superseded submission never played: the card comes home —
    // unless a newer pointer lifted it meanwhile, in which case this gesture
    // only releases its own hold and the newer drag keeps the card.
    returnToRest(gesture);
  }, [apply, finish, returnToRest]);

  const onDragStart = useCallback(
    (event: MouseEvent | TouchEvent | PointerEvent) => {
      if (!optionsRef.current.draggable) return;
      // A newer pointer owns this card from now on. A return the previous
      // gesture still ran would pull the pose out from under this drag, so stop
      // it and release that gesture's hold; a previous submission still
      // settling keeps its own hold until its outcome arrives.
      const previous = gestureRef.current;
      const gesture: CardGesture = {
        owner: newCardGestureHoldOwner(),
        pointerId: pointerIdOf(event),
        cancelled: false,
        returnAnimation: null,
        settleOwner: null,
      };
      gestureRef.current = gesture;
      liveRef.current = true;
      movedRef.current = false;
      // Claim the new hold before dropping the stopped return's: auto-pass must
      // never see the board unheld between the two.
      acquireHold(gesture.owner);
      if (previous !== null && previous.returnAnimation !== null) {
        previous.returnAnimation.stop?.();
        previous.returnAnimation = null;
        if (previous.settleOwner !== null) {
          useUiStore.getState().releaseCardCarrySettle(previous.settleOwner);
          previous.settleOwner = null;
        }
        endHold(previous.owner);
      }
      apply({ type: "lift" });
      optionsRef.current.onLift?.(event, scope.current);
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
      optionsRef.current.onSample?.(info);
    },
    [apply, cancelGesture],
  );

  const onDragEnd = useCallback(
    (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
      const gesture = gestureRef.current;
      if (!liveRef.current || gesture === null) return;
      liveRef.current = false;
      // The release decision needs "did this gesture move", which a click that
      // beat Framer's deferred `onDragEnd` may already have consumed from the
      // guard. Read it from the offset too, and never re-arm it here: re-arming
      // is what swallowed the next real click.
      const moved = movedRef.current || movedPastPanStart(info.offset);
      optionsRef.current.onRelease?.();

      if (gesture.cancelled || isGestureCancelEvent(event) || !moved) {
        // `pointercancel` never acts; a gesture that never passed the pan
        // start is a click and owns no action of ours. Neither leaves a click
        // guard armed for the next real pointer.
        movedRef.current = false;
        returnToRest(gesture);
        return;
      }

      const release = optionsRef.current.decide({
        offset: info.offset,
        point: info.point,
      });
      switch (release.kind) {
        case "reorder":
          optionsRef.current.commitReorder?.();
          returnToRest(gesture);
          break;
        case "return":
          returnToRest(gesture);
          break;
        case "hold":
          // Part 2: the release waits for its target's answer. Slice 1 has no
          // live prompt, so this arm is unreachable today and intentionally
          // holds the pose rather than inventing an action.
          apply({ type: "release" });
          break;
        case "play":
          void settlePlay(gesture);
          break;
      }
    },
    [apply, returnToRest, settlePlay],
  );

  const consumeClick = useCallback(() => {
    if (!movedRef.current) return false;
    movedRef.current = false;
    return true;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      liveRef.current = false;
      const gesture = gestureRef.current;
      if (gesture !== null && gesture.settleOwner !== null) {
        useUiStore.getState().releaseCardCarrySettle(gesture.settleOwner);
        gesture.settleOwner = null;
      }
      gestureRef.current = null;
      // Release only the owners this hook claimed: every card in the fan mounts
      // its own hook, and a neighbour's unmount is not our gesture's end.
      for (const owner of heldOwnersRef.current) {
        useUiStore.getState().releaseCardGestureHold(owner);
      }
      heldOwnersRef.current.clear();
    };
  }, []);

  // A second finger is invisible to Framer: it forwards only the primary
  // pointer's pan, so its own sample callback never sees the second contact.
  // Listen for the pointerdown itself, and use any fresh contact (with no
  // gesture live) to clear a click guard whose click never arrived.
  useEffect(() => {
    if (typeof window === "undefined") return;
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

  // Cancel sources the surface cannot see. The reducer refuses `cancel` once a
  // release has submitted, so an outcome is never stolen from.
  useEffect(() => {
    const unsubscribe = useGameStore.subscribe((next, prev) => {
      if (next.pendingUndoId !== prev.pendingUndoId && next.pendingUndoId !== null) {
        cancelGesture();
      }
      if (next.gameSessionGeneration !== prev.gameSessionGeneration) {
        cancelGesture();
      }
      // A prompt change is the expected result of our own submitted cast, so it
      // only cancels a gesture that has not released yet. That includes a newer
      // drag started while an older submission is pending: nothing says which
      // update replaced its prompt, so it must not release against the new one.
      if (next.waitingFor !== prev.waitingFor) {
        cancelGesture();
      }
    });
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) cancelGesture();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      unsubscribe();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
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
  };
}
