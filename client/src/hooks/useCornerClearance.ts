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
    const measure = () => {
      const corner = rail.getBoundingClientRect();
      const tools = controls.getBoundingClientRect();
      const dock = rail.querySelector("[data-command-dock]")?.getBoundingClientRect();
      const right = board.getBoundingClientRect().right;
      const reserves = lanes.map(lane => {
        const { top, bottom } = lane.getBoundingClientRect();
        if (bottom <= corner.top || top >= corner.bottom || corner.height === 0) return "";
        // Above the toolbar, a lone commander needs only its own width.
        // A nudge above the dock or the tools themselves need the whole rail.
        if (dock && bottom <= tools.top && (top >= dock.top || corner.top >= dock.top)) {
          return `${Math.max(0, right - dock.left)}px`;
        }
        return `max(var(--corner-hand-reserve), ${Math.max(0, right - corner.left)}px)`;
      });
      lanes.forEach((lane, i) => {
        lane.style.setProperty("--occupied-corner", reserves[i]);
        lane.toggleAttribute("data-corner-overlap", Boolean(reserves[i]));
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const node of [rail, controls, board, ...lanes]) observer.observe(node);
    const moves = new MutationObserver(measure);
    moves.observe(rail, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      moves.disconnect();
      window.removeEventListener("resize", measure);
      lanes.forEach(lane => {
        lane.removeAttribute("data-corner-overlap");
        lane.style.removeProperty("--occupied-corner");
      });
    };
  }, [enabled, hasOtherRow]);
  return column;
}
