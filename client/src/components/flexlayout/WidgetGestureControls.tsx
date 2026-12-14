import { useCallback } from "react";
import type { WidgetCorner, WidgetGesture } from "./widgetGestureGeometry.ts";

const corners = {
  nw: "top-0 left-0 cursor-nwse-resize",
  ne: "top-0 right-0 cursor-nesw-resize",
  sw: "bottom-0 left-0 cursor-nesw-resize",
  se: "bottom-0 right-0 cursor-nwse-resize",
} satisfies Record<WidgetCorner, string>;

const cornerKeys = ["nw", "ne", "sw", "se"] as const;

function GestureHandle({ gesture, label, className, children, begin, onActivate }: {
  gesture: WidgetGesture;
  label: string;
  className: string;
  children: React.ReactNode;
  begin: (event: PointerEvent, gesture: WidgetGesture) => void;
  onActivate?: () => void;
}) {
  const attach = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    const press = (e: PointerEvent) => {
      // Framer listens natively at the parent; React's bubble phase is too late.
      e.stopPropagation();
      begin(e, gesture);
    };
    button.addEventListener("pointerdown", press);
    return () => button.removeEventListener("pointerdown", press);
  }, [begin, gesture]);
  return (
    <button ref={attach} type="button" aria-label={label} title={label} data-widget-gesture={gesture}
      className={`pointer-events-auto absolute flex h-7 min-w-7 touch-none items-center justify-center rounded border border-sky-200/70 bg-slate-950 px-1 text-xs text-sky-100 ${className}`}
      onClick={(e) => { if (e.detail === 0) onActivate?.(); }}>
      {children}
    </button>
  );
}

export function WidgetGestureControls({ label, canMove, canResize, floating, insetMoveGrip, begin, detach, dock }: {
  label: string;
  canMove: boolean;
  canResize: boolean;
  floating: boolean;
  insetMoveGrip: boolean;
  begin: (event: PointerEvent, gesture: WidgetGesture) => void;
  detach: () => void;
  dock: () => void;
}) {
  return (
    <div data-widget-controls="" className="pointer-events-none absolute inset-0 z-50">
      {canMove && <GestureHandle gesture="move" label={`Move ${label} freely`}
        className={`left-1/2 -translate-x-1/2 cursor-move ${insetMoveGrip ? "top-6" : "top-0"}`}
        begin={begin} onActivate={floating ? undefined : detach}>✥</GestureHandle>}
      {floating && <button type="button" aria-label={`Dock ${label}`} onClick={dock}
        className="pointer-events-auto absolute left-1/2 top-8 -translate-x-1/2 rounded border border-sky-200/70 bg-slate-950 px-1 text-xs text-sky-100">
        Dock
      </button>}
      {canResize && cornerKeys.map((corner) => (
        <GestureHandle key={corner} gesture={corner} label={`Resize ${label} (${corner})`} className={corners[corner]} begin={begin}>◩</GestureHandle>
      ))}
    </div>
  );
}
