/** How much larger than a 1920x1080 window this one is, in whichever direction
 *  is tighter; never below 1. Pixel ceilings multiply by it so cards on 1440p
 *  and 4K screens keep the share of the table they have at 1080p. */
export function screenScale(): number {
  if (typeof window === "undefined") return 1;
  return Math.max(1, Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
}

/** A background tab can resume without delivering the intermediate resize.
 * Read the current viewport, not the last event's dimensions. */
export function observeViewportSize(measure: () => void): () => void {
  const resume = () => { if (!document.hidden) measure(); };
  measure();
  window.addEventListener("resize", measure);
  document.addEventListener("visibilitychange", resume);
  return () => {
    window.removeEventListener("resize", measure);
    document.removeEventListener("visibilitychange", resume);
  };
}
