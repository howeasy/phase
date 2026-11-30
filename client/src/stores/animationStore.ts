import { create } from "zustand";
import type { GameState, ObjectAction } from "../adapter/types";
import type { AnimationStep, PositionSnapshot } from "../animation/types";
import { measureSurface } from "../components/animation/cardVfx/cardAnchors.ts";

/**
 * Life totals to show while an animation window is open.
 *
 * The engine commits one state snapshot per action, only once every step of that
 * action has played, so a snapshot-only readout holds still through a whole
 * combat and then jumps. Each entry here is an engine-reported
 * `LifeChanged.new_total` whose hit has already landed on screen, which lets the
 * readout tick per hit while staying engine-authoritative — no amount is ever
 * accumulated client-side. On a shared-life side the value is the side's total
 * (CR 810.9a) and every member's entry receives it together.
 */
interface DisplayedLifeTotals {
  /**
   * The `gameStore.engineCommitEpoch` these totals were recorded under. A newer
   * committed snapshot supersedes them with no clearing step and no race against
   * the animation's own timers — the same epoch guard the mana-payment preview
   * uses in `game/manaPaymentPreview.ts`.
   */
  epoch: number;
  totals: Map<number, number>;
}

/** A step as queued, stamped with the `EngineSnapshot.seq` of the state it
 *  animates: once `gameStore.lastCommittedSeq` reaches it, that state (or a
 *  newer one that superseded it) has committed. */
export interface QueuedStep extends AnimationStep {
  snapshotSeq: number;
  /** The Director `play()` run this step belongs to. Absent for a direct enqueue. */
  runId?: number;
}

interface AnimationStoreState {
  queue: QueuedStep[];
  activeStep: QueuedStep | null;
  activeGeneration: number;
  isPlaying: boolean;
  positionRegistry: Map<number, DOMRect>;
  animationNewState: GameState | null;
  /**
   * The engine's legal actions for the state the presentation commits,
   * captured from the same engine snapshot as `animationNewState` (one
   * adapter round-trip; never re-read or inferred). The store's own
   * `legalActionsByObject` still describes the state BEFORE the presented
   * action, so a presentation that needs post-action legality (e.g. a drawn
   * card that is castable once committed) must read this, not that.
   */
  animationLegalActionsByObject: Record<string, ObjectAction[]> | null;
  displayedLife: DisplayedLifeTotals | null;
  /**
   * Objects the active step presents itself — e.g. the two cards a meld forge
   * lifts off the board — so their board cards hide until the step ends.
   * Step-scoped: every step change and queue clear resets it.
   */
  veiledObjectIds: ReadonlySet<number>;
  /**
   * Objects a card flight presents itself from launch to landing, so the
   * surfaces that render them hide until the flight releases them. Unlike
   * `veiledObjectIds`, a step change does not reset it, because a flight may
   * outlive its step. Only `clearQueue` resets it.
   */
  flightVeiledObjectIds: ReadonlySet<number>;
  /**
   * Objects the pending-cast hold is the one visible copy of. A cast announced
   * onto the stack keeps its object in the origin zone until the payment
   * commits (CR 601.2a), so the hand card, the commander slot and the stack
   * entry all render the same object. The hold owns this veil for as long as it
   * is up; it is not reset by a step change or a queue skip, which may happen
   * while the prompt is still open.
   */
  holdVeiledObjectIds: ReadonlySet<number>;
  /** Whether the card VFX layer is mounted and initialised, so it presents
   *  steps as GL effects (the New style); Classic presents them otherwise. */
  cardVfxReady: boolean;
  /**
   * The pace the Director last applied (the speed preference), or
   * null when no run has been paced. Presentation reads this through
   * `usePresentationPace()`; the Director's clock reads it too.
   */
  pace: number | null;
  /**
   * The highest `snapshotSeq` handed to the presentation, kept after its steps
   * drain: a card flight may outlive its step and still owe its release to a
   * commit that is no longer queued here.
   */
  presentationSnapshotSeq: number;
  /**
   * The highest `snapshotSeq` whose commit this presentation will never see,
   * recorded when the dispatcher abandons in-flight work but keeps presenting
   * (a finished game). A veil hold at or below it settles on landing instead of
   * waiting for a commit that cannot come. Later snapshots carry higher stamps,
   * so a new session is unaffected.
   */
  abandonedSnapshotSeq: number;
}

interface AnimationStoreActions {
  enqueueSteps: (steps: readonly AnimationStep[], snapshotSeq: number, runId?: number) => void;
  advanceStep: () => void;
  /** Set the one applied pace; null restores the speed preference. */
  setPace: (pace: number | null) => void;
  captureSnapshot: () => PositionSnapshot;
  registerPosition: (objectId: number, rect: DOMRect) => void;
  getPosition: (objectId: number) => DOMRect | undefined;
  setAnimationNewState: (
    state: GameState | null,
    legalActionsByObject?: Record<string, ObjectAction[]> | null,
  ) => void;
  /** Record an engine-reported life total whose hit has just landed on screen. */
  recordDisplayedLife: (members: readonly number[], life: number, engineCommitEpoch: number) => void;
  /** Hide these objects' board cards for the rest of the active step. */
  veilObjects: (objectIds: readonly number[]) => void;
  /** Hide this object's card surfaces until its flight releases it. */
  veilFlight: (objectId: number) => void;
  /** Release a flight veil. */
  unveilFlight: (objectId: number) => void;
  /** Hide every surface of the object a pending-cast hold is presenting. */
  veilForHold: (objectId: number) => void;
  /** Release the pending-cast hold's veil. */
  unveilForHold: (objectId: number) => void;
  setCardVfxReady: (ready: boolean) => void;
  /** Record that no snapshot handed to the presentation so far will commit. */
  abandonPendingSnapshotCommits: () => void;
  /** Drop every step. `keepFlightVeils` leaves the veils to their owners, for a
   *  clear that leaves effects still drawing: each releases its own on landing. */
  clearQueue: (options?: { keepFlightVeils?: boolean }) => void;
}

export type AnimationStore = AnimationStoreState & AnimationStoreActions;

const NO_VEILED_OBJECTS: ReadonlySet<number> = new Set();

export const useAnimationStore = create<AnimationStore>()((set, get) => ({
  queue: [],
  activeStep: null,
  activeGeneration: 0,
  isPlaying: false,
  positionRegistry: new Map(),
  animationNewState: null,
  animationLegalActionsByObject: null,
  displayedLife: null,
  veiledObjectIds: NO_VEILED_OBJECTS,
  flightVeiledObjectIds: NO_VEILED_OBJECTS,
  holdVeiledObjectIds: NO_VEILED_OBJECTS,
  cardVfxReady: false,
  pace: null,
  presentationSnapshotSeq: 0,
  abandonedSnapshotSeq: 0,

  enqueueSteps: (unstamped, snapshotSeq, runId) => {
    if (unstamped.length === 0) return;

    const steps = unstamped.map((step) => ({ ...step, snapshotSeq, runId }));
    const state = get();
    const { activeStep, queue } = state;
    // The newest snapshot the presentation has been handed, kept past the step
    // queue so a flight that outlives its step can still be settled on abandon.
    const presentationSnapshotSeq = Math.max(state.presentationSnapshotSeq, snapshotSeq);
    if (activeStep) {
      // Already animating — append to queue
      set({ queue: [...queue, ...steps], presentationSnapshotSeq });
    } else {
      // Nothing playing — promote first step immediately
      const [first, ...rest] = steps;
      set((state) => ({
        activeStep: first,
        activeGeneration: state.activeGeneration + 1,
        queue: rest,
        isPlaying: true,
        presentationSnapshotSeq,
      }));
    }
  },

  advanceStep: () => {
    const { queue } = get();
    if (queue.length > 0) {
      const [next, ...rest] = queue;
      set((state) => ({
        activeStep: next,
        activeGeneration: state.activeGeneration + 1,
        queue: rest,
        veiledObjectIds: NO_VEILED_OBJECTS,
      }));
    } else {
      set((state) => ({
        activeStep: null,
        activeGeneration: state.activeGeneration + 1,
        isPlaying: false,
        animationNewState: null,
        animationLegalActionsByObject: null,
        veiledObjectIds: NO_VEILED_OBJECTS,
        pace: null,
      }));
    }
  },

  setPace: (pace) => set({ pace }),

  captureSnapshot: () => {
    const snapshot: PositionSnapshot = new Map();
    const elements = document.querySelectorAll<HTMLElement>("[data-object-id], [data-permanent-card][data-grouped-ids]");
    for (const el of elements) {
      const id = Number(el.getAttribute("data-object-id") ?? el.dataset.permanentCard);
      if (!Number.isNaN(id)) {
        const rect = Object.assign(el.getBoundingClientRect(), {
          pose: measureSurface(el, { left: 0, top: 0 } as DOMRectReadOnly).pose,
        });
        snapshot.set(id, rect);
        for (const member of el.dataset.groupedIds?.split(/\s+/) ?? []) {
          const memberId = Number(member);
          if (member && !snapshot.has(memberId)) snapshot.set(memberId, rect);
        }
      }
    }
    return snapshot;
  },

  registerPosition: (objectId, rect) => {
    set((state) => {
      const newRegistry = new Map(state.positionRegistry);
      newRegistry.set(objectId, rect);
      return { positionRegistry: newRegistry };
    });
  },

  getPosition: (objectId) => get().positionRegistry.get(objectId),

  setAnimationNewState: (state, legalActionsByObject) => set({
    animationNewState: state,
    animationLegalActionsByObject: state ? legalActionsByObject ?? null : null,
  }),

  recordDisplayedLife: (members, life, engineCommitEpoch) => {
    set((state) => {
      if (state.displayedLife && state.displayedLife.epoch > engineCommitEpoch) return state;
      // A commit landed since the last record, so those totals describe an older
      // snapshot and must not be carried forward beside this one.
      const previous = state.displayedLife?.epoch === engineCommitEpoch
        ? state.displayedLife.totals
        : undefined;
      const totals = new Map(previous);
      for (const seat of members) totals.set(seat, life);
      return { displayedLife: { epoch: engineCommitEpoch, totals } };
    });
  },

  veilObjects: (objectIds) => {
    set((state) => ({ veiledObjectIds: new Set([...state.veiledObjectIds, ...objectIds]) }));
  },

  veilFlight: (objectId) => {
    set((state) => ({ flightVeiledObjectIds: new Set([...state.flightVeiledObjectIds, objectId]) }));
  },

  unveilFlight: (objectId) => {
    set((state) => {
      const next = new Set(state.flightVeiledObjectIds);
      next.delete(objectId);
      return { flightVeiledObjectIds: next };
    });
  },

  veilForHold: (objectId) => {
    set((state) => ({ holdVeiledObjectIds: new Set([...state.holdVeiledObjectIds, objectId]) }));
  },

  unveilForHold: (objectId) => {
    set((state) => {
      const next = new Set(state.holdVeiledObjectIds);
      next.delete(objectId);
      return { holdVeiledObjectIds: next };
    });
  },

  setCardVfxReady: (ready) => set({ cardVfxReady: ready }),

  abandonPendingSnapshotCommits: () => set((state) => ({
    abandonedSnapshotSeq: Math.max(state.abandonedSnapshotSeq, state.presentationSnapshotSeq),
  })),

  clearQueue: (options) => set((state) => ({
    queue: [],
    activeStep: null,
    activeGeneration: state.activeGeneration + 1,
    isPlaying: false,
    animationNewState: null,
    animationLegalActionsByObject: null,
    displayedLife: null,
    veiledObjectIds: NO_VEILED_OBJECTS,
    flightVeiledObjectIds: options?.keepFlightVeils
      ? state.flightVeiledObjectIds
      : NO_VEILED_OBJECTS,
    pace: null,
  })),
}));
