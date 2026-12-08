/** A draw can reach its provisional slot before the destination is committed.
 * Track the remaining presentation without making the pre-commit Director wait. */
const DRAW_TAIL_WATCHDOG_MS = 8_000;

interface Tail {
  active: Set<() => void>;
  landedVeils: Set<() => void>;
  waiters: (() => void)[];
  watchdog?: ReturnType<typeof setTimeout>;
}
const tails = new Map<number, Tail>();

function track(seq: number, cancel: () => void, kind: "active" | "landedVeils"): () => void {
  if (seq <= 0) return () => {};
  let tail = tails.get(seq);
  if (!tail) tails.set(seq, tail = { active: new Set(), landedVeils: new Set(), waiters: [] });
  const tracked = tail;
  tracked[kind].add(cancel);
  return () => {
    if (!tracked[kind].delete(cancel) || tails.get(seq) !== tracked || tracked.active.size > 0) return;
    settleWaiters(tracked);
    if (tracked.landedVeils.size === 0) tails.delete(seq);
  };
}

export function trackFlight(seq: number, cancel: () => void): () => void {
  return track(seq, cancel, "active");
}

/** A landed veil remains cancellable, but its DOM handoff must not hold dispatch. */
export function trackLandedVeil(seq: number, cancel: () => void): () => void {
  return track(seq, cancel, "landedVeils");
}

function settleWaiters(tail: Tail) {
  clearTimeout(tail.watchdog);
  tail.watchdog = undefined;
  for (const resolve of tail.waiters) resolve();
  tail.waiters.length = 0;
}

/** Call only after a successful snapshot commit. */
export function waitForPresentationTail(seq: number): Promise<void> | undefined {
  const tail = tails.get(seq);
  if (!tail || tail.active.size === 0) return undefined;
  if (tail.watchdog === undefined) {
    // A renderer that never mounts or stops reporting must not hold dispatch.
    tail.watchdog = setTimeout(discardPresentationTail, DRAW_TAIL_WATCHDOG_MS, seq);
  }
  return new Promise<void>((resolve) => { tail.waiters.push(resolve); });
}

export function discardPresentationTail(seq: number): void {
  const tail = tails.get(seq);
  if (!tail) return;
  tails.delete(seq);
  for (const cancel of tail.active) cancel();
  for (const cancel of tail.landedVeils) cancel();
  settleWaiters(tail);
}

export function cancelPresentationTails(): void {
  for (const seq of tails.keys()) discardPresentationTail(seq);
}
