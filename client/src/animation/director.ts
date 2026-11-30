import { cancelCombatMotions } from "../components/animation/CardSlamAnimation.tsx";
import type { GameState, ObjectAction } from "../adapter/types";
import { audioManager } from "../audio/AudioManager";
import { useAnimationStore, type AnimationStore } from "../stores/animationStore";
import { usePreferencesStore } from "../stores/preferencesStore";
import { compileBeat } from "./compileStepsToBeats";
import type { AnimationStep } from "./types";
import { cancelPresentationTails } from "./presentationTail";

/** One action's presentation, as the dispatcher hands it to the Director. */
export interface DirectorInput {
  /** Normalized steps for this action, in play order. */
  steps: readonly AnimationStep[];
  /** The engine snapshot this action animates; stamped on every queued step. */
  snapshotSeq: number;
  /** Post-action state exposed to the overlay as `animationNewState`. */
  state: GameState;
  /** The engine's legal result for that same snapshot. Presentation reads it
   *  for post-action legality (the store still holds pre-action actions). */
  legalActionsByObject?: Record<string, ObjectAction[]>;
}

export interface Director {
  /** Queue one action's presentation and resolve once its last step has played. */
  play(input: DirectorInput): Promise<void>;
  /** End the current beat now, or settle the whole queue at once. Skipped beats play no SFX. */
  skip(scope: "block" | "all"): void;
  /**
   * Apply the one pace presentation runs at (see `directorPace`).
   * The clock keeps the active beat's timer and uses this from the next arm.
   * Calling it mid-step also makes a mounted overlay re-present that step, so
   * `play()` calls it only before its first beat.
   */
  setPace(pace: number): void;
  /**
   * Register a mounted presenter (the overlay). While one is attached, a beat's
   * clock starts when the presenter reports it presented, not when the store
   * promotes it. Returns the detach function.
   */
  attachPresenter(): () => void;
  /**
   * The presenter has scheduled `step`'s own cues: start the beat's clock now.
   * `heldMs` is motion that really started and outlives the step's nominal
   * duration (a seat closing around however many cards it actually lifts); the
   * beat lasts until the later of the two, so a step whose motion did not run
   * waits for nothing. Real milliseconds, already paced by the presenter.
   */
  presented(step: AnimationStep, heldMs?: number): void;
  /** A deferred fallback started. Extend, never shorten, the current beat. */
  holdFor(step: AnimationStep, ms: number): void;
  /** Session boundary: settle every in-flight `play()` and clear the presentation. */
  abandon(): void;
}

/** The one pace presentation runs at: the player's speed preference and
 *  nothing else. A busy game never speeds itself up. */
export function directorPace(speedMultiplier: number): number {
  return Math.max(0, speedMultiplier);
}

/*
 * The Director owns the only clock. The animation store holds the queue and
 * the active step; this module subscribes to it once and arms the single
 * `setTimeout` for the active beat's duration at the applied pace. The overlay
 * schedules nothing.
 *
 * Consequence: `play()` resolves only when its own steps (tagged with a
 * `runId`) have left the store, so a dispatch commit can never outrun the
 * presentation on a busy board. Direct `enqueueSteps` callers (tests, the
 * VFX gallery) still advance, but without SFX: only a `play()` run plays SFX.
 */

let presenters = 0;
let runSeq = 0;
let scheduledGeneration = -1;
let stepTimer: ReturnType<typeof setTimeout> | null = null;
let stepDeadline = 0;

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

function clearStepTimer(): void {
  if (stepTimer !== null) {
    clearTimeout(stepTimer);
    stepTimer = null;
  }
}

/** The Director's applied pace, or the speed preference before any `play()`. */
function effectivePace(state: AnimationStore): number {
  return state.pace ?? usePreferencesStore.getState().animationSpeedMultiplier;
}

function hasRun(state: AnimationStore, runId: number): boolean {
  return state.activeStep?.runId === runId || state.queue.some((step) => step.runId === runId);
}

/**
 * One store notification. Every step change (promotion, advance, clear) bumps
 * `activeGeneration`, so this is the only signal the clock needs; other store
 * writes are ignored.
 */
function handleStepChange(): void {
  const state = useAnimationStore.getState();
  if (state.activeGeneration === scheduledGeneration) return;
  scheduledGeneration = state.activeGeneration;
  clearStepTimer();

  const step = state.activeStep;
  if (!step) return;

  // An attached renderer starts the clock at presentation. A slow render
  // must not lose a beat to a watchdog; detach/skip/hide release the wait.
  if (!presenters) armStepTimer(step.duration * effectivePace(state));
  const beat = compileBeat(step);
  // Only a play() run is audible; a direct enqueue is a test or a preview.
  if (step.runId !== undefined && beat.sfx.length > 0) {
    audioManager.playSfxForStep(beat.sfx);
  }
}

function armStepTimer(delayMs: number): void {
  clearStepTimer();
  stepDeadline = performance.now() + delayMs;
  stepTimer = setTimeout(() => {
    stepTimer = null;
    useAnimationStore.getState().advanceStep();
  }, Math.max(0, delayMs));
}

function holdFor(step: AnimationStep, ms: number): void {
  if (step !== useAnimationStore.getState().activeStep || !Number.isFinite(ms)) return;
  if (performance.now() + ms > stepDeadline) armStepTimer(ms);
}

function attachPresenter(): () => void {
  presenters += 1;
  return () => {
    presenters -= 1;
    const state = useAnimationStore.getState();
    if (!presenters && state.activeStep && stepTimer === null) {
      armStepTimer(state.activeStep.duration * effectivePace(state));
    }
  };
}

/**
 * The presenter's cue timers exist by now, so a cue due exactly at the beat's
 * end fires before the step advances, and a slow render cannot eat into the
 * beat.
 */
function presented(step: AnimationStep, heldMs = 0): void {
  const state = useAnimationStore.getState();
  if (state.activeStep !== step) return;
  armStepTimer(Math.max(step.duration * effectivePace(state), Number.isFinite(heldMs) ? heldMs : 0));
}

/** A hidden tab renders no frames and nobody hears it: settle the presentation at once. */
function handleVisibilityChange(): void {
  if (!isDocumentHidden()) return;
  cancelPresentationTails();
  // Only a presentation in progress is dropped: an idle store may still hold a
  // flight veil, or a landed life total waiting on its commit. A flight in the
  // air resumes when the tab returns, so its veil stays with it.
  if (useAnimationStore.getState().activeStep) {
    useAnimationStore.getState().clearQueue({ keepFlightVeils: true });
  }
}

const unsubscribeClock = useAnimationStore.subscribe(handleStepChange);
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", handleVisibilityChange);
}
// A hot update re-evaluates this module; without this the old subscription
// would keep running as a second clock and advance every step twice.
import.meta.hot?.dispose(() => {
  unsubscribeClock();
  clearStepTimer();
  if (typeof document !== "undefined") {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  }
});
// Adopt a step that was already active before this module loaded (a dynamic
// import or an HMR re-evaluation).
handleStepChange();

function waitForRun(runId: number): Promise<void> {
  if (!hasRun(useAnimationStore.getState(), runId)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const unsubscribe = useAnimationStore.subscribe((state) => {
      if (hasRun(state, runId)) return;
      unsubscribe();
      resolve();
    });
  });
}

function setPace(pace: number): void {
  useAnimationStore.getState().setPace(Math.max(0, pace));
}

async function play(input: DirectorInput): Promise<void> {
  const { steps, snapshotSeq, state, legalActionsByObject } = input;
  if (steps.length === 0) return;
  // A hidden tab queues nothing: no steps, no SFX, no timers.
  if (isDocumentHidden()) return;

  const pace = directorPace(usePreferencesStore.getState().animationSpeedMultiplier);

  if (pace <= 0) {
    // Instant speed: no queue, every SFX at once (the legacy behavior). Pace is
    // not published: nothing is presented, so there is no run to pace.
    for (const step of steps) audioManager.playSfxForStep(step.effects);
    return;
  }

  // Publish the pace before the first beat is promoted, so its timer arms at it.
  setPace(pace);
  useAnimationStore.getState().setAnimationNewState(state, legalActionsByObject);
  const runId = ++runSeq;
  useAnimationStore.getState().enqueueSteps(steps, snapshotSeq, runId);
  await waitForRun(runId);
}

// Skip and abandon drop the steps while the overlay and the VFX layer may still
// be drawing flights; un-veiling here would show a card beside its own flight.
function skip(scope: "block" | "all"): void {
  cancelCombatMotions();
  cancelPresentationTails();
  if (scope === "all") useAnimationStore.getState().clearQueue({ keepFlightVeils: true });
  else useAnimationStore.getState().advanceStep();
}

// An abandoned action never commits, so its flights must not wait for it.
function abandon(): void {
  cancelCombatMotions();
  cancelPresentationTails();
  const store = useAnimationStore.getState();
  store.abandonPendingSnapshotCommits();
  store.clearQueue({ keepFlightVeils: true });
}

export const director: Director = { play, skip, setPace, attachPresenter, presented, holdFor, abandon };
