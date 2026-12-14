import { useLayoutEffect, useState } from "react";

export interface StripRoom {
  /** The strip's narrowest width; 0 without a seat strip (1v1, split). */
  need: number;
  /** The width of the strip's zone. */
  room: number;
  /** How far in from the zone's right edge the pile row reaches, where it hangs into the strip's band. */
  reach: number;
}

const NONE: StripRoom = { need: 0, room: 0, reach: 0 };

/**
 * Whether the opponent seat strip can give up the width of the corner raised over it: the dock under
 * the piles, and the pile row where that reaches further. The strip's tabs stop shrinking at their
 * minimum width and then spill under whatever the strip gave way to, so where they cannot fit beside
 * the corner, the dock stays in the opponent's row. 8px is the gap the strip keeps (`GameBoard`).
 */
export function stripFits({ need, room, reach }: StripRoom, dockWidth: number): boolean {
  return need === 0 || need + Math.max(dockWidth, reach) + 8 <= room;
}

/**
 * What the seat strip and the pile row take, read from what is drawn: again when either resizes, the
 * window resizes, the strip's content changes, or `scope` changes (which covers a move that resizes
 * nothing, such as other grid rows). Neither depends on where the dock is drawn.
 */
export function useStripRoom(scope: string): StripRoom {
  const [seen, setSeen] = useState<StripRoom>(NONE);

  useLayoutEffect(() => {
    const query = () => [
      document.querySelector<HTMLElement>('[data-flex-zone="opponentHud"]'),
      document.querySelector<HTMLElement>('[data-flex-zone="opponentPiles"] [data-pile-row]'),
    ];
    let watched: (HTMLElement | null)[] = [];
    const read = () => {
      const [zone, piles] = watched;
      const strip = zone?.querySelector<HTMLElement>("[data-opponent-strip]");
      let next = NONE;
      if (zone && strip) {
        const width = strip.style.width;
        strip.style.width = "min-content";
        const need = Math.ceil(strip.getBoundingClientRect().width);
        strip.style.width = width;
        const box = zone.getBoundingClientRect();
        const pile = piles?.getBoundingClientRect();
        const hangs = pile != null && pile.width > 0 && pile.bottom > box.top && pile.top < box.bottom;
        next = { need, room: Math.floor(box.width), reach: hangs ? Math.ceil(box.right - pile.left) : 0 };
      }
      setSeen((prev) => (prev.need === next.need && prev.room === next.room && prev.reach === next.reach ? prev : next));
    };
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(read) : null;
    const attach = () => {
      const targets = query();
      if (targets.length === watched.length && targets.every((target, index) => target === watched[index])) return false;
      watched = targets;
      resize?.disconnect();
      for (const target of targets) if (target) resize?.observe(target);
      read();
      return true;
    };
    if (!attach()) read();
    window.addEventListener("resize", read);
    // The elements come and go with the seat and the layout, and the strip's text moves its minimum.
    const changes = new MutationObserver((records) => {
      if (!attach() && records.some((record) => watched[0]?.contains(record.target))) read();
    });
    changes.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      window.removeEventListener("resize", read);
      resize?.disconnect();
      changes.disconnect();
    };
  }, [scope]);

  return seen;
}
