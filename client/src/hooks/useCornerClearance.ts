import { useLayoutEffect, useRef } from "react";

/** Reserve the dock on local bands at its height, not on the opposite seat or
 * the entire battlefield. The lit frame and floating HUD keep their full width. */
export function useCornerClearance(enabled: boolean, hasOtherRow: boolean) {
  const column = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const board = column.current;
    const rail = board?.closest("[data-corner-column]")?.querySelector<HTMLElement>('[data-flex-zone="actionRail"]');
    if (!enabled || !board || !rail) return;
    const controls = rail.querySelector<HTMLElement>("[data-corner-controls]");
    if (!controls) return;
    const lanes = Array.from(board.children) as HTMLElement[];
    const partSelector = [
      "[data-command-dock]:empty", "[data-command-dock] [data-object-id]",
      "[data-command-dock] button", "[data-command-dock] .absolute",
      "[data-command-dock] > div > :not(:has([data-object-id]))",
      "[data-corner-controls] > :not([data-rail-toolbar])", "[data-corner-controls]:empty",
      "[data-rail-toolbar] > *",
      "[data-corner-controls] .absolute", "[role=slider]",
      // A one-time tip floats over the board and leaves; the lanes don't move for it.
      "[data-mobile-action-right] > :not([data-testid=action-rail-column], [data-transient-notice])",
    ].join(",");
    let parts: NodeListOf<HTMLElement>;
    const measure = () => {
      const boxes = Array.from(parts)
        // A dialog opened from the rail covers the board. Nothing in it may
        // move the lanes, or the cards behind it shrink or vanish.
        .filter(el => !el.closest("[data-over-board]"))
        .filter(el => el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false)
        .map(el => el.getBoundingClientRect())
        .filter(box => box.width > 0 && box.height > 0)
        .sort((a, b) => a.left - b.left);
      const boardBox = board.getBoundingClientRect();
      const css = getComputedStyle(board);
      const left = boardBox.left + (parseFloat(css.paddingLeft) || 0);
      const right = boardBox.right - (parseFloat(css.paddingRight) || 0);
      const reserves = lanes.map(lane => {
        const { top, bottom } = lane.getBoundingClientRect();
        // Merge occupied intervals while finding the longest contiguous free
        // run. A rail dragged to the left must not blank the whole row.
        let cursor = left, start = left, end = left;
        for (const box of boxes) {
          if (box.bottom <= top || box.top >= bottom || box.right <= left || box.left >= right) continue;
          if (box.left - cursor > end - start) { start = cursor; end = box.left; }
          cursor = Math.max(cursor, Math.min(right, box.right));
        }
        if (right - cursor > end - start) { start = cursor; end = right; }
        return [start - left, right - end];
      });
      lanes.forEach((lane, i) => {
        const [left, right] = reserves[i];
        lane.style.setProperty("--occupied-left", `${left}px`);
        lane.style.setProperty("--occupied-corner", `${right}px`);
        lane.toggleAttribute("data-corner-overlap", left > 0 || right > 0);
      });
    };
    const observer = new ResizeObserver(measure);
    const bind = () => {
      parts = rail.querySelectorAll<HTMLElement>(partSelector);
      observer.disconnect();
      for (const node of [rail, controls, board, ...lanes, ...parts]) observer.observe(node);
      measure();
    };
    bind();
    const moves = new MutationObserver(records => {
      if (records.some(r => r.type === "childList")) bind();
      else measure();
    });
    moves.observe(rail, { attributes: true, childList: true, subtree: true, attributeFilter: ["style", "class", "hidden"] });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      moves.disconnect();
      window.removeEventListener("resize", measure);
      lanes.forEach(lane => {
        lane.removeAttribute("data-corner-overlap");
        lane.style.removeProperty("--occupied-corner");
        lane.style.removeProperty("--occupied-left");
      });
    };
  }, [enabled, hasOtherRow]);
  return column;
}
