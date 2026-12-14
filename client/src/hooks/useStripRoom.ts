import { useLayoutEffect, useState } from "react";

/** The dock where `main` draws it, in the focused opponent's own rows. */
const INLINE_DOCK = '[data-focused-opponent] [data-command-dock="opponent"]';

interface Seen {
  need: number;
  room: number;
  viewport: string;
  half: number;
  reach: number;
  inline: string;
}

interface Answer {
  at: string;
  /** The raised dock's width as last measured; 0 while unknown, so the dock is drawn to find out. */
  live: number;
  /** The inline size being tried, so the width it leads to is remembered under it. */
  trying: string;
  known: Readonly<Record<string, number>>;
}

const UNSEEN: Seen = { need: 0, room: 0, viewport: "", half: 0, reach: 0, inline: "" };

/**
 * Whether the opponent seat strip can give up the width of the corner raised over it: the dock under
 * the piles, and the pile row where that reaches down into the strip's band (`reach`). The strip's tabs
 * stop shrinking at their minimum width and then spill under whatever the strip gave way to, so where
 * they cannot fit beside the corner, the dock stays in the opponent's row and nothing is raised.
 *
 * Everything is read from what is drawn. The raised dock's width is only known while it is raised, so it
 * is kept for as long as `at` stays the same (`scope`, the strip, the room, the window and the
 * opponent's half). While the dock is inline, its own size is what says it changed (an emblem regrouped,
 * another attacker's damage): a size not seen before is drawn raised once, before paint, and the width
 * it leads to is remembered, so each size is tried only once. Call `noteDockWidth` with the measured
 * width on every render. Without a seat strip (1v1, split) there is always room.
 */
export function useStripRoom(scope: string): {
  at: string;
  fits: boolean;
  reach: number;
  noteDockWidth: (width: number) => void;
} {
  const [seen, setSeen] = useState<Seen>(UNSEEN);
  const [answer, setAnswer] = useState<Answer>({ at: "", live: 0, trying: "", known: {} });

  useLayoutEffect(() => {
    const query = () => [
      document.querySelector<HTMLElement>('[data-flex-zone="opponentHud"]'),
      document.querySelector<HTMLElement>("[data-focused-opponent]"),
      document.querySelector<HTMLElement>('[data-flex-zone="opponentPiles"] [data-pile-row]'),
      document.querySelector<HTMLElement>(INLINE_DOCK),
    ];
    let watched: (HTMLElement | null)[] = [];
    const read = () => {
      const [zone, half, piles, inline] = watched;
      const strip = zone?.querySelector<HTMLElement>("[data-opponent-strip]");
      let need = 0;
      let room = 0;
      let reach = 0;
      if (zone && strip) {
        const width = strip.style.width;
        strip.style.width = "min-content";
        need = Math.ceil(strip.getBoundingClientRect().width);
        strip.style.width = width;
        const box = zone.getBoundingClientRect();
        room = Math.floor(box.width);
        const pile = piles?.getBoundingClientRect();
        if (pile && pile.width > 0 && pile.bottom > box.top && pile.top < box.bottom) reach = Math.ceil(box.right - pile.left);
      }
      const drawn = inline?.getBoundingClientRect();
      const next: Seen = {
        need,
        room,
        reach,
        // The half's height bounds the raised dock, so it decides whether that one scrolls.
        half: Math.floor(half?.getBoundingClientRect().height ?? 0),
        inline: drawn && drawn.width > 0 ? `${Math.ceil(drawn.width)}x${Math.ceil(drawn.height)}` : "",
        // Card sizes follow the window's height too, which moves neither the strip nor the room.
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      };
      setSeen((prev) => (Object.entries(next).every(([name, value]) => prev[name as keyof Seen] === value) ? prev : next));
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

  const at = `${scope}:${seen.need}:${seen.room}:${seen.viewport}:${seen.half}`;
  const now: Answer = answer.at === at ? answer : { at, live: 0, trying: "", known: {} };
  // 8px is the gap the strip keeps beside the corner (`GameBoard`).
  const fits = seen.need === 0 || seen.need + Math.max(now.live, seen.reach) + 8 <= seen.room;

  useLayoutEffect(() => {
    const size = seen.inline;
    if (!size) return;
    const width = now.known[size];
    if (width === undefined) {
      if (now.trying !== size || now.live !== 0) setAnswer({ ...now, live: 0, trying: size });
    } else if (width !== now.live) {
      setAnswer({ ...now, live: width, trying: size });
    }
  });

  const noteDockWidth = (width: number) => {
    if (width <= 0 || (answer.at === at && now.live === width && now.trying === "")) return;
    setAnswer({ at, live: width, trying: "", known: now.trying ? { ...now.known, [now.trying]: width } : now.known });
  };
  return { at, fits, reach: seen.reach, noteDockWidth };
}
