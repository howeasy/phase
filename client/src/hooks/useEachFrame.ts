import { useLayoutEffect, useRef } from "react";

const rounded = (place: object | null) => JSON.stringify(place, (key, value: unknown) =>
  typeof value !== "number" ? value : key === "zoom" ? Math.round(value * 100) / 100 : Math.round(value * 2) / 2);

/** Whether two measured places are the same to half a pixel, so rounding noise draws nothing again. */
export const samePlace = (a: object | null, b: object | null): boolean => rounded(a) === rounded(b);

/**
 * Calls `read` before every paint while mounted, starting with the next one: by
 * then the layout effects of the commit that mounted it have moved what they
 * move. For something short-lived that must stay on elements it does not own.
 */
export function useEachFrame(read: () => void): void {
  const latest = useRef(read);
  useLayoutEffect(() => {
    latest.current = read;
  });
  useLayoutEffect(() => {
    let frame = requestAnimationFrame(function next() {
      frame = requestAnimationFrame(next);
      latest.current();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
}
