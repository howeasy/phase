/**
 * The one card-gesture phase machine shared by every draggable card surface.
 *
 * A gesture is a small state machine with exactly one terminal outcome:
 *
 *   Idle -> Lifting <-> Armed -> Releasing -> Idle
 *                \-> Aiming (part 2)     \-> Cancelled -> Idle
 *
 * `Armed` is DERIVED, never latched: the pointer's own source rule is
 * recomputed on every sample, so a card that leaves its arm band before release
 * is `Lifting` again and cannot cast (the commander mock-up toggles its `armed`
 * class both ways and re-reads it at release).
 *
 * `Releasing` is terminal for cancellation. Once a release has submitted, an
 * overlay opening or a prompt change is the expected result of that submission,
 * so `cancel` must not steal the gesture from the settlement.
 *
 * A newer pointer always supersedes an older gesture: `lift` starts a fresh
 * `Lifting` from `Releasing`, `Cancelled` or `Idle`, so the phase belongs to
 * the newest drag. The settlement and return of the superseded gesture are
 * then the hook's business, not this machine's: the hook gives each gesture
 * one owner token and only the owning gesture settles or returns.
 *
 * The reducer is pure and owns no timers, no animation and no dispatch: every
 * surface and every test drives the same transitions.
 */

export type CardPhase =
  | "Idle"
  | "Lifting"
  | "Armed"
  | "Aiming"
  | "Releasing"
  | "Cancelled";

export interface CardGestureState {
  readonly phase: CardPhase;
  /** Display-only: the source's arm rule held at the last pointer sample. */
  readonly armed: boolean;
}

export const CARD_GESTURE_IDLE: CardGestureState = Object.freeze({
  phase: "Idle" as const,
  armed: false,
});

export type CardGestureEvent =
  | { readonly type: "lift" }
  | { readonly type: "sample"; readonly armed: boolean }
  | { readonly type: "aim" }
  | { readonly type: "release" }
  | { readonly type: "settle" }
  | { readonly type: "cancel" };

/** Phases in which the card is off its resting spot and may still be cancelled. */
export function isCardGestureActive(phase: CardPhase): boolean {
  return phase === "Lifting" || phase === "Armed" || phase === "Aiming";
}

/** True when the gesture has submitted and its settlement owns the outcome. */
export function isCardGestureReleasing(phase: CardPhase): boolean {
  return phase === "Releasing";
}

/**
 * True for the browser events that mean "this gesture was taken away", never
 * "this gesture was cancelled on purpose". Framer reports both through
 * `onDragEnd`, which is why the surface handlers must ask.
 */
export function isGestureCancelEvent(
  event: MouseEvent | TouchEvent | PointerEvent | { readonly type: string } | null | undefined,
): boolean {
  if (event == null || typeof event.type !== "string") return false;
  return event.type === "pointercancel" || event.type === "touchcancel";
}

export function reduceCardGesture(
  state: CardGestureState,
  event: CardGestureEvent,
): CardGestureState {
  switch (event.type) {
    case "lift":
      // 3 px pan start; the source decides whether it can drag at all. A new
      // pointer supersedes a submission that is still settling or a return
      // that is still running, so the phase never stays with the old gesture.
      return isCardGestureActive(state.phase)
        ? state
        : { phase: "Lifting", armed: false };
    case "sample": {
      if (!isCardGestureActive(state.phase) && state.phase !== "Aiming") return state;
      const phase: CardPhase = event.armed ? "Armed" : "Lifting";
      return state.phase === phase && state.armed === event.armed
        ? state
        : { phase, armed: event.armed };
    }
    case "aim":
      // Part 2 enters Aiming only from a live prompt. Slice 1 has no prompt.
      return isCardGestureActive(state.phase)
        ? { phase: "Aiming", armed: state.armed }
        : state;
    case "release":
      return isCardGestureActive(state.phase)
        ? { phase: "Releasing", armed: state.armed }
        : state;
    case "settle":
      return state.phase === "Releasing" || state.phase === "Cancelled"
        ? CARD_GESTURE_IDLE
        : state;
    case "cancel":
      // Releasing is not cancellable: the submitted outcome owns the gesture.
      return state.phase === "Releasing" || state.phase === "Idle"
        ? state
        : { phase: "Cancelled", armed: false };
  }
}
