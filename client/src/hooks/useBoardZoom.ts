import { useEffect, useRef, type RefObject } from "react";

import { usePreferencesStore } from "../stores/preferencesStore";
import { useUiStore } from "../stores/uiStore";
import {
  BOARD_ZOOM_DEFAULT,
  clampBoardZoom,
  wheelDeltaPixels,
  zoomAfterPinch,
  zoomAfterStep,
  zoomAfterWheel,
} from "../utils/boardZoom";
import { getDisplayPlayerId, usePlayerId } from "./usePlayerId";

/** The local seat's live board zoom (1 = the Card Size preset; always 1 while the setting is off). */
export function useBoardZoom(): number {
  const seat = usePlayerId();
  return usePreferencesStore((s) =>
    s.boardZoomGestures ? clampBoardZoom(s.boardZoomBySeat[String(seat)] ?? BOARD_ZOOM_DEFAULT) : BOARD_ZOOM_DEFAULT);
}

export function readBoardZoom(seat: number = getDisplayPlayerId()): number {
  const stored = usePreferencesStore.getState().boardZoomBySeat[String(seat)];
  return stored === undefined ? BOARD_ZOOM_DEFAULT : clampBoardZoom(stored);
}

function gesturesEnabled(): boolean {
  return usePreferencesStore.getState().boardZoomGestures;
}

function writeBoardZoom(seat: number, zoom: number): void {
  usePreferencesStore.getState().setBoardZoom(seat, zoom);
}

/** Keyboard parity: `+` / `-` step the zoom, `0` resets it. Returns true when handled. */
export function applyBoardZoomKey(key: string): boolean {
  if (!gesturesEnabled()) return false;
  const seat = getDisplayPlayerId();
  switch (key) {
    case "+":
    case "=":
      writeBoardZoom(seat, zoomAfterStep(readBoardZoom(seat), 1));
      return true;
    case "-":
    case "_":
      writeBoardZoom(seat, zoomAfterStep(readBoardZoom(seat), -1));
      return true;
    case "0":
      writeBoardZoom(seat, BOARD_ZOOM_DEFAULT);
      return true;
    default:
      return false;
  }
}

export function resetBoardZoom(): void {
  writeBoardZoom(getDisplayPlayerId(), BOARD_ZOOM_DEFAULT);
}

/** How long after a pinch ends the stray tap/click of the released fingers is swallowed. */
const POST_PINCH_CLICK_GUARD_MS = 350;

interface PinchState {
  /** The seat the starting zoom was read from; a reassigned seat voids the pinch. */
  seat: number;
  startDistance: number;
  startZoom: number;
}

/**
 * Wheel + pinch input for the board zoom, attached to the battlefield surface only
 * (the hand row, stack and log sit outside it and keep their own sizes).
 *
 * - Ctrl/Cmd + wheel zooms and is `preventDefault`ed there, so browser page zoom
 *   does not also fire; a desktop trackpad pinch arrives as Ctrl + wheel too.
 *   Plain wheel is never touched, so scrolling is unchanged.
 * - Two touch pointers pinch. A second finger is claimed in the capture phase so
 *   it cannot start a card tap/hold underneath. Nothing starts while a card drag
 *   is live (`uiStore.isDragging`); the single-finger paths (tap, drag, pan) are
 *   never altered.
 */
export function useBoardZoomGestures(
  surfaceRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): void {
  const seat = usePlayerId();
  const seatRef = useRef(seat);
  seatRef.current = seat;

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !enabled) return undefined;

    const touches = new Map<number, { x: number; y: number; target: EventTarget | null }>();
    let pinch: PinchState | null = null;
    /** True from the moment a pinch starts until the last finger of that gesture is up. */
    let pinchGesture = false;
    let swallowClicksUntil = 0;
    let cancelling = false;

    const distance = (): number => {
      const [a, b] = [...touches.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const next = zoomAfterWheel(readBoardZoom(seatRef.current), wheelDeltaPixels(event));
      writeBoardZoom(seatRef.current, next);
    };

    const abandonGesture = () => {
      touches.clear();
      pinch = null;
      pinchGesture = false;
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      // A primary pointer means no other finger is down: anything still tracked lost its end event.
      if (event.isPrimary) abandonGesture();
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY, target: event.target });
      if (touches.size === 2 && !useUiStore.getState().isDragging) {
        pinch = { seat: seatRef.current, startDistance: distance(), startZoom: readBoardZoom(seatRef.current) };
        pinchGesture = true;
        // The first finger was already handed to whatever sits under it (a card's long-press
        // timer, a drag). Cancel that interaction so a pinch never inspects or activates it.
        cancelling = true;
        for (const [id, finger] of touches) {
          if (id === event.pointerId || !(finger.target instanceof Element)) continue;
          finger.target.dispatchEvent(new PointerEvent("pointercancel", {
            bubbles: true, cancelable: false, pointerId: id, pointerType: "touch", isPrimary: true,
          }));
        }
        cancelling = false;
        event.stopPropagation();
      } else if (touches.size > 2) {
        // The starting distance belongs to the original pair; a third finger suspends the pinch.
        pinch = null;
        event.stopPropagation();
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const known = touches.get(event.pointerId);
      if (!known) return;
      known.x = event.clientX;
      known.y = event.clientY;
      if (pinch && pinch.seat !== seatRef.current) pinch = null;
      if (!pinch || touches.size !== 2) return;
      event.preventDefault();
      writeBoardZoom(
        seatRef.current,
        zoomAfterPinch(pinch.startZoom, pinch.startDistance, distance()),
      );
    };

    const onPointerEnd = (event: PointerEvent) => {
      if (cancelling) return;
      if (!touches.delete(event.pointerId)) return;
      // Any release changes which fingers are measured, so the old starting distance is void.
      pinch = null;
      if (pinchGesture) {
        // Every release of a pinch gesture refreshes the guard, so a finger lifted late (after
        // the first has long gone) still cannot click the card it rested on.
        swallowClicksUntil = performance.now() + POST_PINCH_CLICK_GUARD_MS;
        if (touches.size === 0) pinchGesture = false;
      }
    };

    const onClickCapture = (event: MouseEvent) => {
      if (pinchGesture || performance.now() < swallowClicksUntil) {
        event.stopPropagation();
        event.preventDefault();
      }
    };

    surface.addEventListener("wheel", onWheel, { passive: false });
    surface.addEventListener("pointerdown", onPointerDown, true);
    // Moves and releases are watched on the window: a finger may leave the battlefield (and the
    // cancelled first finger no longer has capture), and its release must still end the gesture.
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
    window.addEventListener("blur", abandonGesture);
    surface.addEventListener("click", onClickCapture, true);
    return () => {
      surface.removeEventListener("wheel", onWheel);
      surface.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
      window.removeEventListener("blur", abandonGesture);
      surface.removeEventListener("click", onClickCapture, true);
    };
  }, [surfaceRef, enabled]);
}
