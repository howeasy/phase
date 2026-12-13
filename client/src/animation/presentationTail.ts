/** A draw can reach its provisional slot before the destination is committed.
 * Track the remaining presentation without making the pre-commit Director wait. */
const DRAW_TAIL_WATCHDOG_MS = 8_000;

interface Tail {
  active: Set<() => void>;
  waiters: (() => void)[];
  watchdog?: ReturnType<typeof setTimeout>;
}
const tails = new Map<number, Tail>();

export function trackFlight(seq: number, cancel: () => void): () => void {
  if (seq <= 0) return () => {};
  let tail = tails.get(seq);
  if (!tail) tails.set(seq, tail = { active: new Set(), waiters: [] });
  const tracked = tail;
  tracked.active.add(cancel);
  return () => {
    if (!tracked.active.delete(cancel)) return;
    if (tracked.active.size === 0 && tails.get(seq) === tracked) discardPresentationTail(seq);
  };
}

/** Call only after a successful snapshot commit. */
export function waitForPresentationTail(seq: number): Promise<void> | undefined {
  const tail = tails.get(seq);
  if (tail && tail.watchdog === undefined) {
    // A renderer that never mounts or stops reporting must not hold dispatch.
    tail.watchdog = setTimeout(discardPresentationTail, DRAW_TAIL_WATCHDOG_MS, seq);
  }
  return tail && new Promise<void>((resolve) => { tail.waiters.push(resolve); });
}

export function discardPresentationTail(seq: number): void {
  const tail = tails.get(seq);
  tails.delete(seq);
  clearTimeout(tail?.watchdog);
  for (const cancel of tail?.active ?? []) cancel();
  for (const resolve of tail?.waiters ?? []) resolve();
}

export function cancelPresentationTails(): void {
  for (const seq of tails.keys()) discardPresentationTail(seq);
}
