import { useCallback, useSyncExternalStore } from "react";

/**
 * The one clock behind the rose seat light on an ordinary priority window.
 *
 * A quick priority pass is not a decision, so the table wash and the plate and
 * header pulses must not flash for it. The clock is keyed on the seat the game
 * is waiting on: a new seat restarts the pause, while any number of state
 * updates that leave the same seat holding the same priority window keep it
 * running. Every surface reads this one module, so a surface that mounts late
 * (a tab switch, a layout change) sees the elapsed pause instead of starting
 * its own. When the last reader unmounts, the timer is dropped: no clock
 * survives leaving the game.
 */

/** How long the game must wait on the same seat before a rose priority light
 *  fades in. */
export const ROSE_PRIORITY_PAUSE_MS = 2000;

interface RosePriorityClock {
  key: string | null;
  sinceMs: number;
  lit: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const clock: RosePriorityClock = { key: null, sinceMs: 0, lit: false, timer: null };
const listeners = new Set<() => void>();
let subscribers = 0;

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function clearTimer(): void {
  if (clock.timer !== null) {
    clearTimeout(clock.timer);
    clock.timer = null;
  }
}

function arm(nowMs: number): void {
  clearTimer();
  const remaining = Math.max(0, clock.sinceMs + ROSE_PRIORITY_PAUSE_MS - nowMs);
  clock.timer = setTimeout(() => {
    clock.timer = null;
    if (clock.key !== null) {
      clock.lit = true;
      notify();
    }
  }, remaining);
}

/**
 * Point the clock at the seat whose ordinary priority window the table is
 * waiting on, or clear it with `null`. The same key is a no-op, so every render
 * of every reader agrees on one start time.
 */
export function attendRosePriority(key: string | null, nowMs = Date.now()): void {
  if (key === clock.key) return;
  clearTimer();
  clock.key = key;
  clock.sinceMs = nowMs;
  clock.lit = false;
  if (key !== null) arm(nowMs);
}

/** Keep the pause's start time while no surface reads it, but drop its timer.
 *  A StrictMode setup → cleanup → setup therefore resumes the same pause
 *  instead of restarting it, and nothing is left ticking once the game is
 *  gone. */
function suspend(): void {
  clearTimer();
}

function resume(nowMs: number): void {
  if (clock.key === null || clock.lit) return;
  if (clock.sinceMs + ROSE_PRIORITY_PAUSE_MS <= nowMs) {
    clock.lit = true;
    return;
  }
  arm(nowMs);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  subscribers += 1;
  if (subscribers === 1) resume(Date.now());
  return () => {
    listeners.delete(listener);
    subscribers -= 1;
    if (subscribers === 0) suspend();
  };
}

function litForKey(key: string | null): boolean {
  return key !== null && clock.key === key && clock.lit;
}

/**
 * Whether the shared rose pause has elapsed for the key the display names.
 * The snapshot is false for any other key, so a change of seat cannot show the
 * old seat's lit state for a frame; the subscription then starts the new pause.
 */
export function useRosePriorityLight(key: string | null): boolean {
  const subscribeToKey = useCallback(
    (listener: () => void) => {
      const unsubscribe = subscribe(listener);
      attendRosePriority(key);
      return unsubscribe;
    },
    [key],
  );
  const snapshot = useCallback(() => litForKey(key), [key]);
  return useSyncExternalStore(subscribeToKey, snapshot, () => false);
}

/** Whether a pause timer is armed. A surface that leaves the game drops it;
 *  tests read this to prove no timer survives. */
export function rosePriorityTimerArmed(): boolean {
  return clock.timer !== null;
}

/** Drop the clock and its timer. Called when the last reader leaves, and by
 *  tests that need a clean pause. */
export function resetRosePriorityClock(): void {
  clearTimer();
  clock.key = null;
  clock.sinceMs = 0;
  clock.lit = false;
}
