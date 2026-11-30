/** The tag waits for its card to land (about a third of a second), then leads. */
const DELAY_S = 0.5;
const DURATION_S = 0.26;

/**
 * When and how a triggered ability's stack entry arrives: a beat after the tag
 * on its card. Both the lead and travel use the same presentation clock.
 */
export function triggerArrival(index: number, speed: number) {
  if (!(speed > 0)) return { delay: 0, duration: 0 };
  return {
    delay: (index * 0.03 + DELAY_S) * speed,
    duration: DURATION_S * speed,
    ease: "easeOut" as const,
  };
}
