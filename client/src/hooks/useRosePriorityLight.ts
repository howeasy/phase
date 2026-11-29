import { useCallback, useSyncExternalStore } from "react";

import { useGameStore } from "../stores/gameStore.ts";
import { priorityWaitSeat } from "../viewmodel/stateDisplay.ts";

/**
 * The one clock behind the rose seat light on an ordinary priority window.
 *
 * A quick priority pass is not a decision, so the table wash and the plate and
 * header treatments must not flash for it. The clock is keyed on the seat the
 * game is waiting on: a new seat restarts the pause, while any number of state
 * updates that leave the same seat holding the same priority window keep it
 * running. The key comes from the authoritative store, observed outside React
 * rendering, so two commits batched into one render still reach it: priority
 * passing to seat 2 and back to seat 1 in one batch is an interruption and
 * restarts the pause, even though no surface ever rendered seat 2. Components
 * only read the result, so a surface that mounts late (a tab switch, a layout
 * change) sees the elapsed pause instead of starting its own. When the last
 * reader unmounts, the timer is dropped: no clock survives leaving the game.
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
  // With no reader nothing can be notified, and no timer may survive leaving
  // the game; the start time is kept and the first reader resumes the pause.
  if (subscribers === 0) return;
  const remaining = Math.max(0, clock.sinceMs + ROSE_PRIORITY_PAUSE_MS - nowMs);
  clock.timer = setTimeout(() => {
    clock.timer = null;
    if (clock.key !== null) {
      clock.lit = true;
      notify();
    }
  }, remaining);
}

/** Light an already-elapsed pause. A throttled or delayed timer (a hidden tab,
 *  a blocked main thread) must not hold a wait that has already run out. */
function lightIfElapsed(nowMs: number): void {
  if (clock.key === null || clock.lit) return;
  if (clock.sinceMs + ROSE_PRIORITY_PAUSE_MS <= nowMs) {
    clearTimer();
    clock.lit = true;
    notify();
  }
}

/**
 * Point the clock at the seat whose ordinary priority window the table is
 * waiting on, or clear it with `null`. The same key is a no-op except for a
 * catch-up when the pause has already elapsed, so every observation of every
 * reader agrees on one start time.
 */
function attendRosePriority(key: string | null, nowMs = Date.now()): void {
  if (key === clock.key) {
    lightIfElapsed(nowMs);
    return;
  }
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
  if (subscribers === 1) {
    installStoreObserver();
    resume(Date.now());
  }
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
 * old seat's lit state for a frame; the store observer starts the new pause
 * outside rendering and this hook only reads it.
 */
export function useRosePriorityLight(key: string | null): boolean {
  const snapshot = useCallback(() => litForKey(key), [key]);
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/**
 * The clock key for one wait: the engine seat plus the session that owns it.
 * Shared by the rendered display and the store observer so the two cannot name
 * the pause differently.
 */
export function rosePriorityClockKey(
  prioritySeat: number | null,
  sessionGeneration: number,
): string | null {
  return prioritySeat === null ? null : `${sessionGeneration}:priority:${prioritySeat}`;
}

/** The pause the authoritative store names right now. */
function currentRoseClockKey(): string | null {
  const { waitingFor, gameSessionGeneration } = useGameStore.getState();
  return rosePriorityClockKey(priorityWaitSeat(waitingFor), gameSessionGeneration);
}

/**
 * Observe every authoritative store transition that can change the wait,
 * outside React rendering, so a batch cannot hide an interruption. Installed
 * once, on the first reader, and kept for the page: with no reader the timer
 * stays dropped, but the start time still tracks the wait, so the next surface
 * to mount reads it.
 */
let observingStores = false;

function installStoreObserver(): void {
  if (observingStores) return;
  observingStores = true;
  const sync = (): void => attendRosePriority(currentRoseClockKey());
  useGameStore.subscribe(sync);
  sync();
}

/**
 * Timers are throttled while a tab is hidden, so a pause can elapse without
 * its callback running. Re-observing the clock on the browser's visibility
 * turn lights it immediately instead of waiting for the delayed timer.
 */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    attendRosePriority(currentRoseClockKey());
  });
}

/** Whether a pause timer is armed. A surface that leaves the game drops it;
 *  tests read this to prove no timer survives. */
export function rosePriorityTimerArmed(): boolean {
  return clock.timer !== null;
}

/** Drop the clock and its timer. A surface that leaves the game drops the
 *  timer through `suspend`; tests use this to start from a clean pause. */
export function resetRosePriorityClock(): void {
  clearTimer();
  clock.key = null;
  clock.sinceMs = 0;
  clock.lit = false;
}
