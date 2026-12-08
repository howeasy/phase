/** Unpaced draw clocks. Classic is also the fallback for a declined GL draw. */
export const DRAW_FLIGHT_MS = 340;
export const CLASSIC_DRAW_FLIGHT_MS = 450;
export const CARD_DRAW_FLIGHT_STAGGER_MS = 120;
export const DRAW_LANDING_MS = 140;

export function skipsDrawMotion(): boolean {
  return typeof window !== "undefined"
    && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
}
