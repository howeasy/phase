import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { KEYWORD_BADGE_ATTRIBUTE, STATUS_BADGE_ATTRIBUTE } from "../../game/unTouch";
import { useLongPress } from "../../hooks/useLongPress";
import { useLiveElementRects } from "../../hooks/useLiveElementRects";

/** Honors the table's input gate (`--tap-through-events`) like the board it sits on.
 * On a coarse pointer the hit area grows to 44px around the drawn marker; a seat or row that is
 * zoomed to fit scales the 44px back up, as `KEEP_TAP_SIZE` does for the controls beside it. */
const TRIGGER_CLASS = "[pointer-events:var(--tap-through-events,auto)] cursor-help border-0 bg-transparent p-0 text-inherit focus-visible:outline-2 focus-visible:outline-cyan-300 [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:content-['']";
/** Where the coarse-pointer slop grows. The keyword column sits on the card edge, so it
 * grows both ways around its centre; the status row hangs below the card, so its slop
 * grows only downward and never covers the card above it. */
const SLOP_CLASS = {
  center: "[@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:h-[max(100%,calc(44px/(var(--seat-zoom,1)*var(--row-zoom,1))))] [@media(pointer:coarse)]:before:w-[calc(44px/(var(--seat-zoom,1)*var(--row-zoom,1)))] [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:-translate-y-1/2",
  down: "[@media(pointer:coarse)]:before:inset-x-0 [@media(pointer:coarse)]:before:top-0 [@media(pointer:coarse)]:before:h-[calc(44px/(var(--seat-zoom,1)*var(--row-zoom,1)))]",
} as const;

interface MarkerDetailsProps {
  /** Which board marker this is; keyword and status triggers carry their own attribute. */
  kind: "keywords" | "statuses";
  /** Coarse-pointer hit-area growth; see `SLOP_CLASS`. */
  slop?: keyof typeof SLOP_CLASS;
  label: string;
  children: ReactNode;
  details: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/** A named, scrollable list, portalled out of tapped cards, stacks and seat panes.
 * Tap/hold pin it; hover/focus expose the same list. Marker input never selects,
 * activates, drags or opens the preview of the enclosing permanent.
 */
export function MarkerDetails({ kind, slop = "center", label, children, details, className, style }: MarkerDetailsProps) {
  const { t } = useTranslation("game");
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [position, setPosition] = useState({ left: 8, top: 8, maxWidth: 352, maxHeight: 448 });
  const open = hover || pinned;
  const liveRects = useLiveElementRects(new Map(
    open && trigger.current ? [["trigger", [trigger.current]]] : [],
  ));
  const liveAnchor = liveRects.get("trigger");
  const cancelClose = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }, []);
  const dismiss = useCallback(() => {
    cancelClose();
    setHover(false);
    setPinned(false);
  }, [cancelClose]);
  const leave = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setHover(false), 120);
  };
  const pin = useCallback(() => setPinned(true), []);
  const { handlers, firedRef } = useLongPress(pin);
  useEffect(() => cancelClose, [cancelClose]);

  useLayoutEffect(() => {
    if (pinned) panel.current?.focus({ preventScroll: true });
  }, [pinned]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (pinned || trigger.current?.contains(document.activeElement) || panel.current?.contains(document.activeElement)) event.stopPropagation();
        if (panel.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
        dismiss();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, pinned, dismiss]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!trigger.current || !panel.current) return;
      const anchor = liveAnchor ?? trigger.current.getBoundingClientRect();
      const box = panel.current.getBoundingClientRect();
      const viewport = window.visualViewport;
      const leftEdge = (viewport?.offsetLeft ?? 0) + 8;
      const topEdge = (viewport?.offsetTop ?? 0) + 8;
      const right = leftEdge + (viewport?.width ?? window.innerWidth) - 16;
      const bottom = topEdge + (viewport?.height ?? window.innerHeight) - 16;
      const maxWidth = Math.max(0, right - leftEdge);
      const maxHeight = Math.max(0, bottom - topEdge);
      const width = Math.min(box.width, maxWidth);
      const height = Math.min(box.height, maxHeight);
      const left = Math.max(leftEdge, Math.min(anchor.left, right - width));
      const above = anchor.top - height - 8;
      const top = Math.max(topEdge, Math.min(above >= topEdge ? above : anchor.top + anchor.height + 8, bottom - height));
      setPosition((previous) => previous.left === left && previous.top === top && previous.maxWidth === maxWidth && previous.maxHeight === maxHeight ? previous : { left, top, maxWidth, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    if (panel.current) observer?.observe(panel.current);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      observer?.disconnect();
    };
  }, [open, details, liveAnchor]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-owns-tap=""
        {...{ [kind === "keywords" ? KEYWORD_BADGE_ATTRIBUTE : STATUS_BADGE_ATTRIBUTE]: "" }}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        className={`${TRIGGER_CLASS} ${SLOP_CLASS[slop]} ${className ?? ""}`}
        style={style}
        onPointerEnter={(event) => { if (event.pointerType !== "touch") { cancelClose(); setHover(true); } }}
        onPointerDown={(event) => { event.stopPropagation(); handlers.onPointerDown(event); }}
        onPointerMove={(event) => { event.stopPropagation(); handlers.onPointerMove(event); }}
        onPointerUp={(event) => { event.stopPropagation(); handlers.onPointerUp(event); }}
        onPointerCancel={(event) => { event.stopPropagation(); handlers.onPointerCancel(event); }}
        onPointerLeave={(event) => { handlers.onPointerLeave(event); leave(); }}
        onContextMenu={(event) => { event.stopPropagation(); handlers.onContextMenu(event); }}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setHover(true); }}
        onBlur={(event) => {
          if (pinned && event.relatedTarget === null) return;
          if (!(event.relatedTarget instanceof Node) || !panel.current?.contains(event.relatedTarget)) dismiss();
        }}
        onKeyDown={(event) => {
          // Activation keys belong to this control. Every other key reaches the
          // game's shortcuts unless the list is open (then Escape closes it first).
          const activation = event.key === "Enter" || event.key === " ";
          if (activation || open) event.stopPropagation();
          if (activation) firedRef.current = false;
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (firedRef.current) { firedRef.current = false; return; }
          setHover(false);
          setPinned((previous) => !previous);
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {children}
      </button>
      {open && createPortal(
        <div
          data-arrow-overlay=""
          ref={panel}
          id={id}
          tabIndex={-1}
          role={pinned ? "dialog" : "tooltip"}
          aria-label={label}
          className="pointer-events-auto fixed z-[150] overflow-y-auto overscroll-contain rounded-xl border border-slate-500 bg-slate-950 p-3 text-start text-xs leading-snug text-slate-100 shadow-xl"
          style={{ ...position, width: "min(22rem, calc(100vw - 16px))", maxHeight: `min(28rem, ${position.maxHeight}px)` }}
          onPointerEnter={() => { cancelClose(); setHover(true); }}
          onPointerLeave={leave}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onPointerMove={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          onBlur={(event) => {
            if (pinned && event.relatedTarget === null) return;
            if (!(event.relatedTarget instanceof Node) || (!panel.current?.contains(event.relatedTarget) && !trigger.current?.contains(event.relatedTarget))) dismiss();
          }}
        >
          <div className="mb-2 flex items-center justify-between gap-3">
            <strong className="min-w-0 break-words">{label}</strong>
            {pinned && <button type="button" className="shrink-0 rounded border border-slate-500 px-2 py-1 focus-visible:outline-2 focus-visible:outline-cyan-300 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11" aria-label={t("markers.close")} onClick={() => { dismiss(); trigger.current?.focus({ preventScroll: true }); setHover(false); }}>{t("markers.close")}</button>}
          </div>
          {details}
        </div>, document.body,
      )}
    </>
  );
}
