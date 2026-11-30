// ─── Flight veil hold ───
// A flight can land before the state it presents has committed. Its object's
// committed surface then mounts while the flight's work is done, and releasing
// the veil at that moment would make the surface arrive a second time — or,
// for a quiet removal, show the card back on the battlefield. The hold keeps
// the object hidden until the presented snapshot commits, and releases at once
// when that snapshot can never commit (an abandoned dispatch).

import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";

/** How often the hold looks for the destination surface after the commit. */
const SURFACE_POLL_MS = 16;

/**
 * How long a committed hold waits for its destination surface. A surface that
 * never mounts (off-screen, or a render the viewer never gets) must not hide
 * the object forever; this is the same bound the hand-draw hold uses.
 */
const SURFACE_WAIT_MS = 5000;

export interface FlightVeilHoldOptions {
  /**
   * The selector of the surface this veil belongs to. The commit introduces
   * that surface, and the veil must stay until it mounts: unveiling in the
   * commit's own store update makes the surface mount already unveiled and
   * replay its entrance. Without a selector, the hold releases at the commit.
   */
  mountedSelector?: string;
  /** Keep a departing surface hidden until its exit has actually unmounted it.
   * Unlike a mount wait, removal cannot time out and expose an exiting card. */
  removedSelector?: string;
}

/**
 * Release a flight veil once the snapshot the flight animates has committed —
 * or once that snapshot can never commit. A direct enqueue with no snapshot
 * marker has nothing to wait for.
 *
 * The wait settles from the state as it is now, so a flight that finishes after
 * its snapshot was already abandoned (or committed) releases immediately
 * instead of waiting for a notification that will never come. Returns a cancel
 * for the owner that retires the flight instead — the owner unveils the object
 * itself. `onReleased` fires once, however the wait ends.
 */
export function releaseFlightVeilOnCommit(
  objectId: number,
  snapshotSeq: number,
  onReleased?: () => void,
  options: FlightVeilHoldOptions = {},
): () => void {
  let settled = false;
  let stopGame: (() => void) | null = null;
  let stopAnimation: (() => void) | null = null;
  let surfaceTimer: ReturnType<typeof setTimeout> | null = null;
  let waitedMs = 0;
  let waitingForSurface = false;
  const sessionGeneration = useGameStore.getState().gameSessionGeneration;
  const stopWatching = () => {
    stopGame?.();
    stopAnimation?.();
    stopGame = null;
    stopAnimation = null;
  };
  const clearSurfaceTimer = () => {
    if (surfaceTimer === null) return;
    clearTimeout(surfaceTimer);
    surfaceTimer = null;
  };
  const finish = () => {
    if (settled) return;
    settled = true;
    stopWatching();
    clearSurfaceTimer();
    useAnimationStore.getState().unveilFlight(objectId);
    onReleased?.();
  };
  const waitForSurface = () => {
    if (settled) return;
    const selector = options.removedSelector ?? options.mountedSelector;
    const surfaceReady = selector === undefined || typeof document === "undefined"
      || (options.removedSelector !== undefined
        ? document.querySelector(selector) === null
        : document.querySelector(selector) !== null);
    if (
      surfaceReady
      || (options.removedSelector === undefined && waitedMs >= SURFACE_WAIT_MS)
    ) {
      finish();
      return;
    }
    waitedMs += SURFACE_POLL_MS;
    surfaceTimer = setTimeout(waitForSurface, SURFACE_POLL_MS);
  };
  const settle = () => {
    if (settled) return;
    if (
      useGameStore.getState().gameSessionGeneration !== sessionGeneration
      || useAnimationStore.getState().abandonedSnapshotSeq >= snapshotSeq
    ) {
      finish();
      return;
    }
    if (!waitingForSurface && useGameStore.getState().lastCommittedSeq >= snapshotSeq) {
      // Keep both subscriptions alive throughout the surface wait: a landed
      // flight can still be abandoned before React mounts its destination.
      waitingForSurface = true;
      waitForSurface();
    }
  };
  if (snapshotSeq <= 0) {
    finish();
    return () => {};
  }
  stopGame = useGameStore.subscribe(settle);
  stopAnimation = useAnimationStore.subscribe(settle);
  settle();
  return () => {
    if (settled) return;
    settled = true;
    stopWatching();
    clearSurfaceTimer();
  };
}
