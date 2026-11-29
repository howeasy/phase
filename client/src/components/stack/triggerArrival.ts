/** The tag waits for its card to land (about a third of a second), then leads. */
const DELAY_S = 0.5;
const DURATION_S = 0.26;

/**
 * When and how a triggered ability's stack entry arrives: a beat after the tag
 * on its card. The animation speed shortens it, never lengthens it, and at 0
 * the entry is simply there.
 */
export function triggerArrival(index: number, speed: number) {
  if (!(speed > 0)) return { delay: 0, duration: 0 };
  const scale = Math.min(speed, 1);
  return {
    delay: (index * 0.03 + DELAY_S) * scale,
    duration: DURATION_S * Math.min(speed, 1),
    ease: "easeOut" as const,
  };
}
