import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { movedPastPanStart } from "../game/cardGesture/release.ts";
import { useGameStore } from "../stores/gameStore.ts";
import { newCardGestureHoldOwner, useUiStore } from "../stores/uiStore.ts";

export interface AimPoint { readonly x: number; readonly y: number }
export interface AimLine { readonly from: AimPoint; readonly to: AimPoint; readonly valid: boolean; readonly source?: HTMLElement }
interface AimOptions {
  readonly enabled: boolean;
  /** Identity of the prompt/layout this gesture answers. */
  readonly identity: unknown;
  readonly accepts: (point: AimPoint, offset: AimPoint) => boolean;
  /** Called once, only after a moved, valid pointerup. Can settle asynchronously. */
  readonly drop: (point: AimPoint, offset: AimPoint) => void | Promise<unknown>;
}

/** An arrow gesture, not a moving permanent. No game action is inferred here.
 * One live pointer owns listeners, auto-pass hold and synthetic-click guard. */
export function useAimDrag(options: AimOptions) {
  const latest = useRef(options);
  latest.current = options;
  const [line, setLine] = useState<AimLine | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const swallow = useRef(false);
  const holds = useRef(new Set<string>());

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    // Nested controls and attached permanents keep their own pointer route.
    if (!latest.current.enabled || event.button !== 0 || !event.isPrimary) return;
    if (event.target instanceof Element) {
      const control = event.target.closest("button, input, select, textarea, a, [data-permanent-card]");
      if (control && control !== event.currentTarget && event.currentTarget.contains(control)) return;
    }
    cancelRef.current?.();
    swallow.current = false;
    event.stopPropagation();
    const from = { x: event.clientX, y: event.clientY };
    const source = event.currentTarget;
    const pointerId = event.pointerId;
    const identity = latest.current.identity;
    const game = useGameStore.getState();
    const generation = game.gameSessionGeneration;
    const prompt = game.waitingFor;
    const actor = game.viewerInteraction;
    let moved = false;
    let owner: string | null = null;
    let ended = false;
    const scroll = event.currentTarget.closest<HTMLElement>("[data-aim-scroll]");
    let scrollFrame: number | null = null;
    let pointer = from;
    const scrollAtEdge = () => {
      if (!scroll || ended) return;
      const rect = scroll.getBoundingClientRect();
      const direction = pointer.y < rect.top + 36 ? -1 : pointer.y > rect.bottom - 36 ? 1 : 0;
      if (direction) scroll.scrollTop += direction * 8;
      scrollFrame = requestAnimationFrame(scrollAtEdge);
    };
    const release = () => {
      if (owner === null) return;
      holds.current.delete(owner);
      useUiStore.getState().releaseCardGestureHold(owner);
      owner = null;
    };
    const fresh = () => {
      const current = useGameStore.getState();
      return latest.current.enabled && latest.current.identity === identity
        && current.gameSessionGeneration === generation && current.waitingFor === prompt
        && current.viewerInteraction === actor && current.pendingUndoId === null
        && !useUiStore.getState().boardChoiceLayerActive && !document.hidden;
    };
    const detach = () => {
      ended = true;
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("pointerdown", secondPointer, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("visibilitychange", visibility);
      unsubscribeGame();
      unsubscribeUi();
      cancelRef.current = null;
      setLine(null);
    };
    const cancel = () => {
      if (ended) return;
      // Swallow the cancelled drag's click, but never the next real contact.
      swallow.current = moved;
      detach();
      release();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!fresh()) { cancel(); return; }
      const to = { x: e.clientX, y: e.clientY };
      pointer = to;
      const offset = { x: to.x - from.x, y: to.y - from.y };
      if (!moved && !movedPastPanStart(offset)) return;
      if (!moved) {
        moved = true;
        owner = newCardGestureHoldOwner();
        holds.current.add(owner);
        useUiStore.getState().acquireCardGestureHold(owner, { hidesPreview: true });
        if (scroll) scrollFrame = requestAnimationFrame(scrollAtEdge);
      }
      swallow.current = true;
      if (e.cancelable) e.preventDefault();
      setLine({ from, to, source, valid: latest.current.accepts(to, offset) });
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const to = { x: e.clientX, y: e.clientY };
      const offset = { x: to.x - from.x, y: to.y - from.y };
      const submit = moved && movedPastPanStart(offset) && fresh() && latest.current.accepts(to, offset);
      swallow.current = moved;
      detach();
      if (!submit) { release(); return; }
      // Keep the hold until the submitted operation settles, including refusal.
      try {
        void Promise.resolve(latest.current.drop(to, offset)).then(release, release);
      } catch { release(); }
    };
    const secondPointer = (e: PointerEvent) => { if (e.pointerId !== pointerId) cancel(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    const visibility = () => { if (document.hidden) cancel(); };
    const unsubscribeGame = useGameStore.subscribe(() => { if (!fresh()) cancel(); });
    const unsubscribeUi = useUiStore.subscribe(() => { if (!fresh()) cancel(); });
    cancelRef.current = cancel;
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("pointerdown", secondPointer, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    document.addEventListener("visibilitychange", visibility);
  }, []);

  useEffect(() => {
    cancelRef.current?.();
  }, [options.enabled, options.identity]);
  useEffect(() => {
    const resetClick = () => { swallow.current = false; };
    window.addEventListener("pointerdown", resetClick, true);
    return () => {
      window.removeEventListener("pointerdown", resetClick, true);
      cancelRef.current?.();
      for (const owner of holds.current) useUiStore.getState().releaseCardGestureHold(owner);
      holds.current.clear();
    };
  }, []);
  const consumeClick = useCallback(() => {
    const consumed = swallow.current;
    swallow.current = false;
    return consumed;
  }, []);
  return { onPointerDown, consumeClick, line };
}
