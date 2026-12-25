import { useEffect, useRef, useState } from "react";

import type { TokenImageRef } from "../../adapter/types.ts";
import { useCardImage } from "../../hooks/useCardImage.ts";
import { loadScryfallData, logArtCard, type LogArtCard } from "../../services/scryfall.ts";

/** One observer for every tile: a long game keeps thousands of rows. */
const waiting = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | null = null;

function onceNearScreen(element: Element, run: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    run();
    return () => {};
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const found = waiting.get(entry.target);
      waiting.delete(entry.target);
      observer?.unobserve(entry.target);
      found?.();
    }
  }, { rootMargin: "200px" });
  waiting.set(element, run);
  observer.observe(element);
  return () => {
    waiting.delete(element);
    observer?.unobserve(element);
  };
}

const FRAME_COLORS: Record<string, string> = {
  W: "#d9d3bd",
  U: "#3b82c4",
  B: "#6b6670",
  R: "#c8513f",
  G: "#3f8f5a",
};
const GOLD = "#c4a24c";
const NO_COLOR = "#7c8591";

function frameColor(colors: string[]): string {
  if (colors.length > 1) return GOLD;
  return FRAME_COLORS[colors[0]] ?? NO_COLOR;
}

function ArtImage({ name, faceIndex, token }: Pick<LogArtCard, "name" | "faceIndex"> & { token?: TokenImageRef }) {
  const { src } = useCardImage(name, token
    ? { size: "art_crop", isToken: true, tokenImageRef: token, exactTokenImage: true }
    : { size: "art_crop", faceIndex });
  return src ? <img src={src} alt="" draggable={false} className="h-full w-full object-cover" /> : null;
}

/**
 * The small art beside a log row. It is looked up from the name the row prints,
 * never from the live object, so it cannot show more than the sentence says.
 * A token's picture is the one the engine put on the row.
 * A token reference that does not resolve is never replaced by a name search.
 * A name that is unknown or could mean two cards leaves a plain grey tile.
 */
export function LogArt({ name, token }: { name: string; token?: TokenImageRef }) {
  const tileRef = useRef<HTMLSpanElement>(null);
  const [card, setCard] = useState<LogArtCard | null>(null);

  useEffect(() => {
    // A card with no name is hidden: nothing to look up.
    if (!name) return;
    let live = true;
    const stop = onceNearScreen(tileRef.current!, () => {
      if (token) {
        setCard({ name, faceIndex: 0, colors: [] });
        return;
      }
      void loadScryfallData().then(() => {
        if (live) setCard(logArtCard(name));
      });
    });
    return () => {
      live = false;
      stop();
    };
  }, [name, token]);

  return (
    <span
      ref={tileRef}
      aria-hidden="true"
      data-log-art=""
      // A short half-height log shows one row at a time, so the tile stays
      // within its line of text there.
      className="mt-0.5 block h-9 w-11 shrink-0 overflow-hidden rounded-md border-2 bg-slate-700 [@container_game-log_(height<260px)]:mt-0 [@container_game-log_(height<260px)]:h-6 [@container_game-log_(height<260px)]:w-8"
      style={{ borderColor: card ? frameColor(card.colors) : "transparent" }}
    >
      {card && <ArtImage name={card.name} faceIndex={card.faceIndex} token={token} />}
    </span>
  );
}
