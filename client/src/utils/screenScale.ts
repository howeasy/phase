/** How much larger than a 1920x1080 window this one is, in whichever direction
 *  is tighter; never below 1. Pixel ceilings multiply by it so cards on 1440p
 *  and 4K screens keep the share of the table they have at 1080p. */
export function screenScale(): number {
  if (typeof window === "undefined") return 1;
  return Math.max(1, Math.min(window.innerWidth / 1920, window.innerHeight / 1080));
}
