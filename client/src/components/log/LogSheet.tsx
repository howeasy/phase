import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useDragControls, useIsPresent, useReducedMotion } from "framer-motion";

import { GAME_Z } from "../../constants/ui.ts";

const GAP = 8;
/** 28rem, the height the half-height panel stops growing at. */
const MAX_HEIGHT = 448;
/** Room for the grip and the header's 44px controls. */
const MIN_HEIGHT = 64;
const SWIPE_OFFSET = 80;
const SWIPE_VELOCITY = 600;

type Box = { left: number; top: number; right: number; bottom: number };

interface Bounds {
  height: number;
  right: number;
  bottom: number;
  /** The action buttons, which the layer that closes the sheet leaves free. */
  free: Box | null;
  /** The Game Menu button, which the layer also leaves free. */
  menu: Box | null;
}

/** Upright, the sheet ends above the action buttons; sideways there is no room
 *  above them, so it ends beside them. Either way it ends below the game menu. */
function boxOf(element: Element | null): Box | null {
  const box = element?.getBoundingClientRect();
  return box && box.width > 0 && box.height > 0
    ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    : null;
}

function measure(rail: Element | null, menuButton: Element | null): Bounds {
  const { innerWidth: width, innerHeight: height } = window;
  const free = boxOf(rail);
  const menu = boxOf(menuButton);
  // How tall the panel can be while staying below the game menu.
  const room = (bottom: number) => Math.max(0, bottom - (menu ? menu.bottom + GAP : 0));
  if (free && width > height && free.left >= width / 2) {
    // Undo can reach out of the buttons' column: the sheet ends left of it too.
    const undo = boxOf(document.querySelector("[data-undo-button]"));
    const edge = undo && undo.left >= width / 2 ? Math.min(free.left, undo.left) : free.left;
    return { height: Math.min(height * 0.6, MAX_HEIGHT, room(height)), right: width - edge + GAP, bottom: 0, free, menu };
  }
  const top = free ? Math.max(0, free.top - GAP) : height;
  if (room(top) >= MIN_HEIGHT) {
    return { height: Math.min(height * 0.5, MAX_HEIGHT, top, room(top)), right: 0, bottom: height - top, free, menu };
  }
  // No room between the Game Menu and the buttons for the grip and header. The side layout above
  // already claims the cases with room beside the rail; otherwise dock to the
  // viewport foot below the Game Menu, keeping the header usable over buttons.
  return { height: Math.min(height * 0.5, MAX_HEIGHT, room(height)), right: 0, bottom: 0, free, menu };
}

/** The buttons' row changes width with its words. While the sheet is open its
 *  edges only move inward, so what is being read does not rewrap back and forth. */
function steady(before: Bounds, next: Bounds): Bounds {
  return {
    height: Math.min(before.height, next.height),
    right: Math.max(before.right, next.right),
    bottom: Math.max(before.bottom, next.bottom),
    free: next.free,
    menu: next.menu,
  };
}

function useSheetBounds(): Bounds {
  const [bounds, setBounds] = useState(() => measure(
    document.querySelector("[data-corner-controls]"),
    document.querySelector("[data-game-menu-anchor]"),
  ));
  useLayoutEffect(() => {
    const rail = document.querySelector("[data-corner-controls]");
    const menu = document.querySelector("[data-game-menu-anchor]");
    // A turned or resized window starts over.
    const reset = () => setBounds(measure(rail, menu));
    const settle = () => setBounds((before) => steady(before, measure(rail, menu)));
    reset();
    window.addEventListener("resize", reset);
    const observer = typeof ResizeObserver !== "undefined" && (rail || menu)
      ? new ResizeObserver(settle)
      : null;
    if (rail) observer?.observe(rail);
    if (menu) observer?.observe(menu);
    // The connection banner moves the game menu without resizing it.
    const board = menu?.closest("[data-game-board-column]");
    const mover = board && typeof MutationObserver !== "undefined"
      ? new MutationObserver(settle)
      : null;
    if (board) mover?.observe(board, { attributes: true, attributeFilter: ["style"] });
    return () => {
      window.removeEventListener("resize", reset);
      observer?.disconnect();
      mover?.disconnect();
    };
  }, []);
  return bounds;
}

/** Everything but the action buttons and the game menu. */
function holeClip(free: Bounds["free"], menu: Bounds["menu"]): string | undefined {
  const holes = [free, menu].filter((box): box is Box => box !== null);
  if (holes.length === 0) return undefined;
  const hole = ({ left, top, right, bottom }: Box) => `${left}px ${top}px, ${left}px ${bottom}px, ${right}px ${bottom}px, ${right}px ${top}px, ${left}px ${top}px`;
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${holes.map(hole).join(", ")})`;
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
  // The sheet's top edge at rest, in viewport pixels. The Un-actions launcher and the attack
  // picker's restore tab stand against it while the sheet is there; the marker and the edge
  // leave when the sheet does.
  const top = window.innerHeight - bounds.bottom - bounds.height;
  useLayoutEffect(() => {
    if (!present) return;
    const body = document.body;
    body.setAttribute("data-log-sheet-open", "");
    body.style.setProperty("--log-sheet-top", `${top}px`);
    return () => {
      body.removeAttribute("data-log-sheet-open");
      body.style.removeProperty("--log-sheet-top");
    };
  }, [present, top]);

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
        style={{ zIndex: GAME_Z.gameLog, clipPath: holeClip(bounds.free, bounds.menu) }}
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
