import type { ComponentPropsWithoutRef } from "react";

type SplitterHandleProps = Pick<ComponentPropsWithoutRef<"div">,
  "aria-disabled" | "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture"
> & { side: "top" | "bottom" };

/** The line marks the boundary; only the padded center grip accepts input. */
export function SplitterHandle({ side, ...grip }: SplitterHandleProps) {
  return (
    <>
      <span aria-hidden className="absolute inset-x-0 h-0.5 bg-sky-400/40" />
      <div
        {...grip}
        role="separator"
        aria-orientation="horizontal"
        data-flex-splitter={side}
        className="group/grip pointer-events-auto relative z-10 flex h-11 w-24 max-w-full shrink-0 cursor-row-resize touch-none items-center justify-center aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
      >
        <span
          aria-hidden
          className="pointer-events-none flex h-5 w-11 items-center justify-center rounded-full bg-sky-400 text-sm font-bold leading-none text-slate-950 shadow-[0_0_10px_2px_rgba(56,189,248,0.7)] ring-2 ring-sky-200/60 transition-transform group-hover/grip:scale-110"
        >
          ↕
        </span>
      </div>
    </>
  );
}
