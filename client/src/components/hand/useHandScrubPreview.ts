import { useCallback, useEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

import { HAND_PLAY_THRESHOLD_PX } from "../../game/cardGesture/release.ts";
import { clearReleaseOrigin, rememberReleaseOrigin } from "../../animation/releaseOrigin.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { newCardGestureHoldOwner, useUiStore, type MobileHandGesture } from "../../stores/uiStore.ts";

const HOLD_DELAY_MS = 400;
const PRE_HOLD_MOVE_THRESHOLD_PX = 12;
// A held finger naturally drifts a few CSS pixels. Require a deliberate lift
// before replacing the large inspection preview with the movable hand card.
const HELD_CARD_DRAG_START_PX = 16;
const VERTICAL_SCRUB_TOLERANCE_PX = 28;
const RELEASE_CLICK_SUPPRESSION_MS = 750;

/** A submission that never played (the engine refused it, or a newer session
 *  superseded it) gets the card's spring home instead of vanishing. */
function didNotPlay(outcome: unknown): boolean {
  if (typeof outcome !== "object" || outcome === null) return false;
  if (!("status" in outcome)) return false;
  const status: unknown = outcome.status;
  return status === "refused" || status === "superseded";
}

function cardAtPoint(container: HTMLElement, x: number, y: number): HTMLElement | null {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>("[data-hand-card][data-object-id]"),
  )
    .map((element) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) =>
      x >= rect.left
      && x <= rect.right
      && y >= rect.top - VERTICAL_SCRUB_TOLERANCE_PX
      && y <= rect.bottom + VERTICAL_SCRUB_TOLERANCE_PX
    );

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aDistance = Math.abs(x - (a.rect.left + a.rect.right) / 2);
    const bDistance = Math.abs(x - (b.rect.left + b.rect.right) / 2);
    return aDistance - bDistance;
  });
  return candidates[0].element;
}

/**
 * Mobile hand interaction matching Arena's gesture split:
 *
 * - a short tap remains available to open the full hand drawer;
 * - holding activates a non-blocking preview;
 * - horizontal movement while held scrubs across adjacent fanned cards;
 * - dragging a directly castable card above the hand arms release-to-cast;
 * - release elsewhere dismisses the preview without casting.
 *
 * The fan cards stay pointer-events-none on mobile, so this hook owns one stable
 * pointer-captured surface instead of moving the gesture target as cards animate.
 */
export function useHandScrubPreview(
  containerRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  options: {
    isPlayable?: (objectId: number) => boolean;
    canReleaseToCast?: (objectId: number) => boolean;
    /** Returns the submission's settlement when one is sent: the held pose and
     *  the auto-pass hold stay live until it resolves. */
    onReleaseToCast?: (objectId: number) => Promise<unknown> | void;
  } = {},
) {
  const { isPlayable, canReleaseToCast, onReleaseToCast } = options;
  const inspectObject = useUiStore((s) => s.inspectObject);
  const setPreviewSticky = useUiStore((s) => s.setPreviewSticky);
  const dismissPreview = useUiStore((s) => s.dismissPreview);
  const setMobileHandGesture = useUiStore((s) => s.setMobileHandGesture);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const startRef = useRef({ x: 0, y: 0 });
  const scrubbingRef = useRef(false);
  const activeCardRef = useRef<HTMLElement | null>(null);
  const activeObjectIdRef = useRef<number | null>(null);
  const cardGrabOffsetXRef = useRef(0);
  const sourceOriginRef = useRef({
    bottom: 0,
    centerX: 0,
    height: 0,
    rotation: 0,
    top: 0,
    width: 0,
  });
  const draggingCardRef = useRef(false);
  const castReadyRef = useRef(false);
  const suppressClickRef = useRef(false);
  const suppressResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Identifies the gesture that opened the held pose, so a superseded
   *  submission cannot clear a newer gesture's hold when it settles. */
  const gestureGenerationRef = useRef(0);
  /** The owner id of the gesture currently on the hand, if any. */
  const holdOwnerRef = useRef<string | null>(null);
  /** Every owner id this hook acquired and has not released yet. */
  const heldOwnersRef = useRef<Set<string>>(new Set());

  const acquireHold = useCallback((owner: string) => {
    heldOwnersRef.current.add(owner);
    useUiStore.getState().acquireCardGestureHold(owner);
  }, []);

  const releaseHold = useCallback((owner: string | null) => {
    if (owner === null || !heldOwnersRef.current.delete(owner)) return;
    useUiStore.getState().releaseCardGestureHold(owner);
  }, []);

  const clearClickSuppression = useCallback(() => {
    suppressClickRef.current = false;
    if (suppressResetRef.current != null) {
      clearTimeout(suppressResetRef.current);
      suppressResetRef.current = null;
    }
  }, []);

  const clearHoldTimer = useCallback(() => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearActiveCard = useCallback(() => {
    activeCardRef.current?.removeAttribute("data-hand-touch-active");
    activeCardRef.current = null;
    activeObjectIdRef.current = null;
    castReadyRef.current = false;
    draggingCardRef.current = false;
  }, []);

  const inspectAtPoint = useCallback(
    (x: number, y: number) => {
      const container = containerRef.current;
      if (!container) return null;
      const card = cardAtPoint(container, x, y);
      if (!card) return activeObjectIdRef.current;
      if (card === activeCardRef.current) return activeObjectIdRef.current;

      const objectId = Number(card.dataset.objectId);
      if (!Number.isFinite(objectId)) return activeObjectIdRef.current;

      clearActiveCard();
      card.dataset.handTouchActive = "true";
      activeCardRef.current = card;
      activeObjectIdRef.current = objectId;
      const rect = card.getBoundingClientRect();
      const centerX = (rect.left + rect.right) / 2;
      const rotation = Number(card.dataset.handRotation);
      const height = card.offsetHeight || rect.height;
      sourceOriginRef.current = {
        bottom: rect.bottom,
        centerX,
        height,
        rotation: Number.isFinite(rotation) ? rotation : 0,
        top: rect.bottom - height,
        width: card.offsetWidth || rect.width,
      };
      cardGrabOffsetXRef.current = x - centerX;
      inspectObject(objectId, undefined, "immediate", "cursor", "playerHand");
      setPreviewSticky(true);
      return objectId;
    },
    [clearActiveCard, containerRef, inspectObject, setPreviewSticky],
  );

  const updateGesture = useCallback(
    (objectId: number, x: number, y: number, phase: "preview" | "drag") => {
      const container = containerRef.current;
      if (!activeCardRef.current || !container) return;
      const bounds = container.getBoundingClientRect();
      const playable = isPlayable?.(objectId) ?? false;
      const offsetY = Math.min(0, y - startRef.current.y);
      const castReady = Boolean(
        phase === "drag"
        && playable
        && canReleaseToCast?.(objectId)
        && offsetY < HAND_PLAY_THRESHOLD_PX
        && y < bounds.top,
      );
      castReadyRef.current = castReady;
      setMobileHandGesture({
        objectId,
        phase,
        sourceOrigin: sourceOriginRef.current,
        offsetX: x - sourceOriginRef.current.centerX - cardGrabOffsetXRef.current,
        offsetY,
        // The grip: the finger's place on the card when it took hold, not the
        // trailing card. The carry hangs and swings from it.
        grabX: cardGrabOffsetXRef.current,
        grabY: startRef.current.y
          - (sourceOriginRef.current.top + sourceOriginRef.current.height / 2),
        playable,
        castReady,
      });
    },
    [canReleaseToCast, containerRef, isPlayable, setMobileHandGesture],
  );

  /** A released gesture that did not play keeps its overlay for the spring
   *  home. Only a gesture that had actually lifted off the hand has a pose to
   *  return; a mere held preview still closes at once. */
  const keepReturnPose = useCallback((held: MobileHandGesture | null) => {
    if (held == null || held.phase !== "drag") {
      setMobileHandGesture(null);
      return;
    }
    setMobileHandGesture({
      ...held,
      phase: "return",
      // Presentation only: the submission is over, nothing is armed, and the
      // overlay neither holds auto-pass nor accepts a pointer.
      playable: false,
      castReady: false,
      // Unplayable cards let go above their line shake, then glide home; a
      // playable card's superseded submission keeps the plain spring home.
      refused: !held.playable && held.offsetY < HAND_PLAY_THRESHOLD_PX,
    });
  }, [setMobileHandGesture]);

  const finishScrub = useCallback((allowCast = false, suppressClick = true) => {
    const wasScrubbing = scrubbingRef.current;
    const castObjectId =
      allowCast && castReadyRef.current ? activeObjectIdRef.current : null;
    const generation = ++gestureGenerationRef.current;
    const owner = holdOwnerRef.current;
    // Read before the preview is dismissed: dismissal also drops the gesture.
    const heldGesture = useUiStore.getState().mobileHandGesture;
    clearHoldTimer();
    scrubbingRef.current = false;
    pointerIdRef.current = null;
    clearActiveCard();
    if (wasScrubbing) {
      dismissPreview();
      if (suppressClick) {
        suppressClickRef.current = true;
        clearTimeout(suppressResetRef.current ?? undefined);
        // WKWebView can dispatch the compatibility click well after pointerup.
        // Keep the guard alive long enough to consume it; a new pointer gesture
        // clears the guard immediately so a deliberate follow-up tap still works.
        suppressResetRef.current = setTimeout(
          clearClickSuppression,
          RELEASE_CLICK_SUPPRESSION_MS,
        );
      }
    }
    if (castObjectId == null) {
      releaseHold(owner);
      keepReturnPose(heldGesture);
      return;
    }
    // The submission owns the held pose and the auto-pass hold until it
    // settles: a card whose dispatch is still in flight is still held, and a
    // gesture that starts meanwhile claims a newer owner that this settlement
    // must not release.
    // Remember where the held overlay was let go, so the cast's flight starts
    // from the finger's release point rather than the drawer's slot.
    if (heldGesture) {
      rememberReleaseOrigin(castObjectId, {
        centerX: heldGesture.sourceOrigin.centerX + heldGesture.offsetX,
        centerY:
          heldGesture.sourceOrigin.top
          + heldGesture.sourceOrigin.height / 2
          + heldGesture.offsetY,
        width: heldGesture.sourceOrigin.width,
        height: heldGesture.sourceOrigin.height,
        angleDeg: 0,
      });
    }
    const pending = onReleaseToCast?.(castObjectId);
    if (!(pending instanceof Promise)) {
      // A synchronous release reports no refusal: the submission owns the card
      // already, so the overlay closes at once exactly as before.
      releaseHold(owner);
      setMobileHandGesture(null);
      return;
    }
    setMobileHandGesture(heldGesture);
    // The auto-pass hold ends when the submission settles, whatever its answer.
    // A refusal (or a superseded dispatch) springs the card home; a played
    // card's overlay closes and its cast flight starts from the release point
    // recorded above.
    void pending.then(
      (outcome) => {
        releaseHold(owner);
        if (gestureGenerationRef.current !== generation) return;
        if (didNotPlay(outcome)) {
          clearReleaseOrigin(castObjectId);
          keepReturnPose(heldGesture);
        } else setMobileHandGesture(null);
      },
      () => {
        releaseHold(owner);
        if (gestureGenerationRef.current === generation) {
          clearReleaseOrigin(castObjectId);
          keepReturnPose(heldGesture);
        }
      },
    );
  }, [clearActiveCard, clearClickSuppression, clearHoldTimer, dismissPreview, keepReturnPose, onReleaseToCast, releaseHold, setMobileHandGesture]);

  /** Cancel without a cast: a hidden tab, undo, session or prompt change must
   *  not send an action, and must not swallow the player's next real tap. */
  const cancelScrub = useCallback(() => {
    const live = pointerIdRef.current !== null
      || scrubbingRef.current
      || timerRef.current !== null;
    if (!live) return;
    finishScrub(false, false);
  }, [finishScrub]);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      clearActiveCard();
      clearClickSuppression();
      for (const owner of heldOwnersRef.current) {
        useUiStore.getState().releaseCardGestureHold(owner);
      }
      heldOwnersRef.current.clear();
      setMobileHandGesture(null);
      if (scrubbingRef.current) dismissPreview();
    };
  }, [clearActiveCard, clearClickSuppression, clearHoldTimer, dismissPreview, setMobileHandGesture]);

  // A second finger that lands anywhere else never reaches the hand's React
  // pointer stream. Observe contacts at the window while a gesture is live so
  // a touch on the battlefield still takes the hand's gesture away.
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const onWindowPointerDown = (event: PointerEvent) => {
      if (pointerIdRef.current === null) return;
      if (event.pointerId === pointerIdRef.current) return;
      finishScrub(false);
    };
    window.addEventListener("pointerdown", onWindowPointerDown, true);
    return () => window.removeEventListener("pointerdown", onWindowPointerDown, true);
  }, [enabled, finishScrub]);

  // The cancellations the hand's pointer stream cannot see. The same sources
  // cancel a desktop gesture: undo, a session change, a prompt change and a
  // hidden tab. A submitted cast is not cancelled (its dispatch owns it): by
  // then no pointer, timer or preview is live here.
  useEffect(() => {
    if (!enabled) return;
    const unsubscribe = useGameStore.subscribe((next, prev) => {
      if (next.pendingUndoId !== prev.pendingUndoId && next.pendingUndoId !== null) {
        cancelScrub();
      }
      if (next.gameSessionGeneration !== prev.gameSessionGeneration) cancelScrub();
      // A prompt change cancels a card drag that has left the hand; a mere
      // held preview (not yet a lift) is not answering the prompt and stays.
      if (next.waitingFor !== prev.waitingFor && draggingCardRef.current) cancelScrub();
    });
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) cancelScrub();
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
  }, [cancelScrub, enabled]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;

    // `touch-action: none` is the declarative guard, but iOS Safari/WKWebView
    // can still begin rubber-banding while the long-press timer is pending.
    // Claim touch movement that started on the hand with a non-passive native
    // listener so the browser cannot move the viewport before scrubbing starts.
    const preventNativeHandPan = (event: TouchEvent) => {
      if (pointerIdRef.current == null || !event.cancelable) return;
      event.preventDefault();
    };

    container.addEventListener("touchmove", preventNativeHandPan, { passive: false });
    return () => container.removeEventListener("touchmove", preventNativeHandPan);
  }, [containerRef, enabled]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled) return;
      // A second contact is never the held pointer's own stream: the gesture
      // was taken away, so it is cancelled without sending anything.
      if (pointerIdRef.current !== null && event.pointerId !== pointerIdRef.current) {
        finishScrub(false);
        return;
      }
      if (event.pointerType === "mouse" || !event.isPrimary || event.button !== 0) {
        return;
      }

      // Castable exile/graveyard wings own their Framer Motion drag gesture.
      // Do not capture the pointer at the hand container: doing so prevents the
      // wing from receiving the move/up events needed for flick-up-to-cast.
      if (
        event.target instanceof Element
        && event.target.closest("[data-zone-fan-card]")
      ) {
        return;
      }

      clearClickSuppression();
      clearHoldTimer();
      setMobileHandGesture(null);
      // A new gesture owns a new generation: an older in-flight submission
      // settling later must not clear this gesture's pose or hold.
      gestureGenerationRef.current += 1;
      const owner = newCardGestureHoldOwner();
      holdOwnerRef.current = owner;
      pointerIdRef.current = event.pointerId;
      startRef.current = { x: event.clientX, y: event.clientY };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort on older WKWebView versions.
      }

      const { x, y } = startRef.current;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const objectId = inspectAtPoint(x, y);
        scrubbingRef.current = objectId != null;
        if (objectId != null) {
          acquireHold(owner);
          updateGesture(objectId, x, y, "preview");
        }
      }, HOLD_DELAY_MS);
    },
    [acquireHold, clearClickSuppression, clearHoldTimer, enabled, finishScrub, inspectAtPoint, setMobileHandGesture, updateGesture],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (pointerIdRef.current !== event.pointerId) return;

      // Claim the gesture throughout the hold delay as well as during active
      // scrubbing. Waiting until the preview opens lets WebKit start a native
      // pan that pointer capture cannot take back.
      event.preventDefault();

      if (!scrubbingRef.current) {
        const dx = event.clientX - startRef.current.x;
        const dy = event.clientY - startRef.current.y;
        if (
          dx * dx + dy * dy
          > PRE_HOLD_MOVE_THRESHOLD_PX * PRE_HOLD_MOVE_THRESHOLD_PX
        ) {
          clearHoldTimer();
        }
        return;
      }

      const offsetY = event.clientY - startRef.current.y;
      if (offsetY <= -HELD_CARD_DRAG_START_PX) draggingCardRef.current = true;
      const objectId = draggingCardRef.current
        ? activeObjectIdRef.current
        : inspectAtPoint(event.clientX, event.clientY);
      if (objectId != null) {
        updateGesture(
          objectId,
          event.clientX,
          event.clientY,
          draggingCardRef.current ? "drag" : "preview",
        );
      }
    },
    [clearHoldTimer, inspectAtPoint, updateGesture],
  );

  const onPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (pointerIdRef.current !== event.pointerId) return;
      if (scrubbingRef.current) event.preventDefault();
      // WebKit may deliver the finger's final position only with pointerup.
      // Recompute from that authoritative coordinate so returning below the
      // cast boundary always disarms release-to-cast, even when no final
      // pointermove was emitted.
      const objectId = activeObjectIdRef.current;
      if (scrubbingRef.current && draggingCardRef.current && objectId != null) {
        updateGesture(objectId, event.clientX, event.clientY, "drag");
      }
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore capture-release mismatches from WebKit and test harnesses.
      }
      finishScrub(true);
    },
    [finishScrub, updateGesture],
  );

  const onPointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (pointerIdRef.current !== event.pointerId) return;
      finishScrub(false);
    },
    [finishScrub],
  );

  const consumeClick = useCallback(() => {
    if (!suppressClickRef.current) return false;
    clearClickSuppression();
    return true;
  }, [clearClickSuppression]);

  return {
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel },
    consumeClick,
  };
}
