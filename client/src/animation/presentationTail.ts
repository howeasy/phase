import type { GameEvent, Phase } from "../adapter/types.ts";
import { useAnimationStore } from "../stores/animationStore.ts";

/** Motion whose destination only exists AFTER the engine snapshot commits.
 * Never wait for it before commit: that would leave flights hovering forever.
 * The dispatch mutex stays held, not the renderer or the engine store. */
interface Tail {
  active: number;
  needsMount: boolean;
  frame: number | null;
  followers?: { delay: number; duration: number; run: () => void }[];
  timer?: ReturnType<typeof setTimeout>;
  done?: () => void;
}
const tails = new Map<number, Tail>();

function tailFor(seq: number): Tail {
  const existing = tails.get(seq);
  if (existing) return existing;
  const tail: Tail = { active: 0, needsMount: false, frame: null };
  tails.set(seq, tail);
  return tail;
}

function settle(seq: number, tail: Tail) {
  if (tail.active || tail.needsMount || tails.get(seq) !== tail) return;
  if (tail.timer !== undefined) return;
  if (tail.followers?.length) {
    if (!tail.done) return; // Only dispatch may release a postcommit cue.
    const cue = tail.followers.shift()!;
    tail.timer = setTimeout(() => {
      cue.run();
      tail.timer = setTimeout(() => {
        tail.timer = undefined;
        settle(seq, tail);
      }, cue.duration);
    }, cue.delay);
    return;
  }
  tails.delete(seq);
  tail.done?.();
}

/** Return the completion callback for one actual flight (including disposal). */
export function trackFlight(seq: number): () => void {
  const tail = tailFor(seq);
  tail.active++;
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    tail.active--;
    settle(seq, tail);
  };
}

export function trackMountedAnimation(seq: number, animation: Animation | null | undefined) {
  if (!seq || !animation?.finished) return;
  const done = trackFlight(seq);
  void animation.finished.then(done, done);
}

/** Schedule a dependent cue only if a real landing is pending. Like a flight
 * it is retired on skip, abandonment or hide, never on queue pressure. */
export function afterLanding(seq: number, delay: number, duration: number, run: () => void): boolean {
  const tail = tails.get(seq);
  if (!tail) return false;
  (tail.followers ??= []).push({ delay, duration, run });
  return true;
}

/** Give only commit-driven visuals a mount window. An offscreen board or
 * a bookkeeping-only priority pass needs no extra pair of frames. */
export function expectBoardCommit(seq: number, before: Phase | undefined, after: Phase, events: readonly GameEvent[]) {
  if (typeof document === "undefined" || document.hidden) return;
  if ((before && before !== after && document.querySelector('[data-phase-current="true"]')) ||
      (events.some(e => e.type === "PermanentTapped" || e.type === "PermanentUntapped" || e.type === "AttackersDeclared") && document.querySelector("[data-permanent-card]"))) expectArrivalMount(seq);
}

/** Token entrances register their WAAPI animations in the commit's layout effects. */
export function expectArrivalMount(seq: number) {
  if (seq > useAnimationStore.getState().abandonedSnapshotSeq) tailFor(seq).needsMount = true;
}

export function waitForPresentationTail(seq: number): Promise<void> | undefined {
  const tail = tails.get(seq);
  if (!tail) return;
  if (typeof document !== "undefined" && document.hidden) {
    discardPresentationTail(seq);
    return;
  }
  return new Promise(resolve => {
    tail.done = resolve;
    if (tail.needsMount) {
      // A collapsed/off-screen token may never mount. Give React a paint to
      // commit the board, then wait only for animations that actually started.
      tail.frame = requestAnimationFrame(() => {
        tail.frame = requestAnimationFrame(() => {
          tail.frame = null;
          tail.needsMount = false;
          settle(seq, tail);
        });
      });
    }
    settle(seq, tail);
  });
}

export function discardPresentationTail(seq: number) {
  const tail = tails.get(seq);
  if (!tail) return;
  if (tail.frame !== null) cancelAnimationFrame(tail.frame);
  clearTimeout(tail.timer);
  tails.delete(seq);
  tail.done?.();
}

export function cancelPresentationTails() {
  for (const seq of tails.keys()) discardPresentationTail(seq);
}
