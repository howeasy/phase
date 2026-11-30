import { useLayoutEffect, type RefObject } from "react";
import { freeBoardLane, sceneUnit } from "../components/board/boardSizing.ts";

/** Read the grid's content box (log, reconnect and safe-area padding excluded).
 * Publish on the root: card previews, zone drawers and animation probes portal to body. */
export function useBoardGeometry(grid: HTMLElement | null, desktop: boolean, spectator: boolean, split: boolean) {
  useLayoutEffect(() => {
    const board = grid?.parentElement;
    if (!grid || !board) return;
    const root = document.documentElement.style;
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(([{ contentRect }]) => {
      root.setProperty("--board-unit", `${sceneUnit(contentRect.width, contentRect.height)}px`);
      board.style.setProperty("--board-width", `${contentRect.width}px`);
    });
    size?.observe(grid);
    const rail = desktop && !spectator ? board.querySelector<HTMLElement>('[data-flex-zone="actionRail"]') : null;
    const piles = desktop ? board.querySelector<HTMLElement>('[data-flex-zone="playerPiles"]') : null;
    const handRow = grid.querySelector<HTMLElement>('[data-flex-zone="player-row"]');
    const topPiles = grid.querySelector<HTMLElement>('[data-flex-zone="opponentPiles"]');
    const measure = () => {
      const bounds = (handRow ?? grid).getBoundingClientRect();
      if (bounds.height > 0) root.setProperty("--game-player-row-height", `${bounds.height}px`);
      const railBoxes = rail ? [rail, ...rail.querySelectorAll<HTMLElement>('[data-command-dock]')]
        .map(node => node.getBoundingClientRect()) : [];
      // Include the stationary dock, not the commander's moving carry surface.
      // The latter is allowed to fly over the hand without moving the fan.
      const owner = freeBoardLane(bounds, railBoxes);
      const hand = freeBoardLane(bounds, piles ? [...railBoxes, piles.getBoundingClientRect()] : railBoxes);
      board.style.setProperty("--owner-left", `${owner.left}px`);
      board.style.setProperty("--owner-right", `${owner.right}px`);
      board.style.setProperty("--hand-piles-reserve", `${hand.left}px`);
      board.style.setProperty("--corner-hand-reserve", `${hand.right}px`);
      if (topPiles && bounds.width > 0) {
        const top = freeBoardLane(bounds, [topPiles.getBoundingClientRect()]);
        board.style.setProperty("--opponent-fan-budget", `${Math.max(1, bounds.width - 2 * Math.max(top.left, top.right) - 64)}px`);
      }
    };
    const boxes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const observeBoxes = () => {
      boxes?.disconnect();
      boxes?.observe(grid);
      for (const node of [rail, piles, handRow, topPiles, rail?.querySelector('[data-command-dock]')]) {
        if (node) boxes?.observe(node);
      }
      measure();
    };
    observeBoxes();
    const transform = new MutationObserver(measure);
    for (const node of [rail, piles, topPiles]) {
      if (node) transform.observe(node, { attributes: true, attributeFilter: ["style"] });
    }
    const content = new MutationObserver(observeBoxes);
    if (rail) content.observe(rail, { childList: true, subtree: true });
    return () => {
      size?.disconnect();
      boxes?.disconnect();
      transform.disconnect();
      content.disconnect();
      root.removeProperty("--board-unit");
      root.removeProperty("--game-player-row-height");
    };
  }, [grid, desktop, spectator, split]);
}

/** Resolve the pane limit to pixels here, not cqw at the card (whose nearest
 * size container can be its own art frame). The table limit still inherits. */
export function useSeatGeometry(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const seat = ref.current;
    if (!seat || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      seat.style.setProperty("--seat-unit", `${sceneUnit(contentRect.width, contentRect.height, "seat")}px`);
      seat.style.setProperty("--opponent-fan-budget", `${Math.max(1, contentRect.width - 48)}px`);
    });
    observer.observe(seat);
    return () => observer.disconnect();
  }, [ref]);
}
