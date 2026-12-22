import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useDragControls, useIsPresent, useReducedMotion } from "framer-motion";

import { GAME_Z } from "../../constants/ui.ts";

const GAP = 8;
/** 28rem, the height the half-height panel stops growing at. */
const MAX_HEIGHT = 448;
const SWIPE_OFFSET = 80;
const SWIPE_VELOCITY = 600;

interface Bounds {
  height: number;
  right: number;
  bottom: number;
  /** The action buttons, which the layer that closes the sheet leaves free. */
  free: { left: number; top: number; right: number; bottom: number } | null;
}

/** Upright, the sheet ends above the action buttons; sideways there is no room
 *  above them, so it ends beside them. */
function measure(rail: Element | null): Bounds {
  const { innerWidth: width, innerHeight: height } = window;
  const box = rail?.getBoundingClientRect();
  const free = box && box.width > 0 && box.height > 0
    ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    : null;
  if (free && width > height && free.left >= width / 2) {
    return { height: Math.min(height * 0.6, MAX_HEIGHT), right: width - free.left + GAP, bottom: 0, free };
  }
  const top = free ? free.top - GAP : height;
  return { height: Math.min(height * 0.5, MAX_HEIGHT, top), right: 0, bottom: height - top, free };
}

/** The buttons' row changes width with its words. While the sheet is open its
 *  edges only move inward, so what is being read does not rewrap back and forth. */
function steady(before: Bounds, next: Bounds): Bounds {
  return {
    height: Math.min(before.height, next.height),
    right: Math.max(before.right, next.right),
    bottom: Math.max(before.bottom, next.bottom),
    free: next.free,
  };
}

function useSheetBounds(): Bounds {
  const [bounds, setBounds] = useState(() => measure(document.querySelector("[data-corner-controls]")));
  useLayoutEffect(() => {
    const rail = document.querySelector("[data-corner-controls]");
    // A turned or resized window starts over.
    const reset = () => setBounds(measure(rail));
    reset();
    window.addEventListener("resize", reset);
    const observer = rail && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => setBounds((before) => steady(before, measure(rail))))
      : null;
    if (rail) observer?.observe(rail);
    return () => {
      window.removeEventListener("resize", reset);
      observer?.disconnect();
    };
  }, []);
  return bounds;
}

/** Everything but the action buttons. */
function holeClip(free: Bounds["free"]): string | undefined {
  if (!free) return undefined;
  const { left, top, right, bottom } = free;
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${left}px ${bottom}px, ${right}px ${bottom}px, ${right}px ${top}px, ${left}px ${top}px)`;
}

interface LogSheetProps {
  onClose: () => void;
  /** One Escape: returns after closing whatever is on top. */
  onEscape: () => void;
  /** `present` is false while the sheet slides out, when nothing should treat it as there. */
  children: (present: boolean) => ReactNode;
}

function Sheet({ onClose, onEscape, children }: LogSheetProps) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  const dragControls = useDragControls();
  const bounds = useSheetBounds();

  // Before the game's own shortcuts. A menu or dialog keeps its own Escape.
  useEffect(() => {
    if (!present) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      event.stopPropagation();
      // A held Escape that closed the menu or the search goes no further.
      if (!event.repeat) onEscape();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onEscape, present]);

  return (
    <>
      {/* Catches the whole touch, so closing never also plays the card underneath. */}
      <div
        data-log-sheet-shade=""
        aria-hidden="true"
        className={`fixed inset-0 touch-none ${present ? "" : "pointer-events-none"}`}
        style={{ zIndex: GAME_Z.gameLog, clipPath: holeClip(bounds.free) }}
        onPointerDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
        onClick={onClose}
      />
      {/* Clips the slide at the sheet's own foot, so it never passes over the buttons below. */}
      <div
        className="pointer-events-none fixed left-0 overflow-hidden"
        style={{ zIndex: GAME_Z.gameLog, right: bounds.right, bottom: bounds.bottom, height: bounds.height }}
      >
        <motion.div
          data-log-sheet=""
          inert={!present}
          className={`h-full overflow-hidden rounded-t-xl ${present ? "pointer-events-auto" : ""}`}
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={reducedMotion ? { duration: 0 } : { type: "spring", damping: 30, stiffness: 320 }}
          drag="y"
          // Only the grip and header pull the sheet: a swipe inside the list scrolls it.
          dragControls={dragControls}
          dragListener={false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onPointerDown={(event) => {
            const target = event.target as Element;
            if (target.closest("[data-log-sheet-grip], [data-log-header]") && !target.closest("button")) dragControls.start(event);
          }}
          onDragEnd={(_, info) => {
            if (info.offset.y > SWIPE_OFFSET || info.velocity.y > SWIPE_VELOCITY) onClose();
          }}
        >
          {children(present)}
        </motion.div>
      </div>
    </>
  );
}

/** The log on a phone: a sheet over your own side of the board, which keeps its full size. */
export function LogSheet({ open, ...props }: LogSheetProps & { open: boolean }) {
  return <AnimatePresence>{open && <Sheet key="log" {...props} />}</AnimatePresence>;
}
