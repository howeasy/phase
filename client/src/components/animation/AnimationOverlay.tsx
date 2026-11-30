import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";

// The Director owns the one step clock that advances animationStore's active
// step; the overlay only reports when it has presented a step.
import { director } from "../../animation/director.ts";
import { presentEffect } from "../../animation/choreography/index.ts";
import { presentBoardMoments } from "../../animation/presenters/boardMoments";
import { createClassicPresenter, nextDeathCloneId } from "../../animation/presenters/classic.ts";
import { createCardVfxPresenter } from "../../animation/presenters/cardVfx.ts";
import {
  releaseQuietRemovalVeil,
  veilQuietRemoval,
} from "../../animation/presenters/quietRemovalVeil.ts";
import { releaseFlightVeilOnCommit } from "../../animation/presenters/flightVeilHold.ts";
import { clearTokenArrivals, noteTokenArrivalCommit } from "../../animation/tokenArrival.ts";
import { CommanderCastBurstLayer } from "./CommanderCastAffordance.tsx";
import { clearCardLandings, commitCardLandings } from "../../animation/cardLanding.ts";
import type {
  ActiveAbilityCopy,
  ActiveAllTargetsFizzle,
  ActiveCardTurn,
  ActiveCastArc,
  ActiveFizzle,
  ActiveFloat,
  ActiveHandDraw,
  ActiveMeldForge,
  ActiveMillReveal,
  ActiveReveal,
  ActiveRippleReveal,
  ActiveShatter,
  ChoreographyContext,
  DeathClone,
  PendingDeath,
  QuietRemoval,
} from "../../animation/presenters/types.ts";
import type { StepEffect } from "../../animation/types.ts";
import { usePresentationPace } from "../../hooks/usePresentationPace.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { AbilityCopyAnimation } from "./AbilityCopyAnimation.tsx";
import { AllTargetsFizzleAnimation } from "./AllTargetsFizzleAnimation.tsx";
import { CardRevealBurst } from "./CardRevealBurst.tsx";
import { CardTurnAnimation } from "./CardTurnAnimation.tsx";
import { CastArcAnimation } from "./CastArcAnimation.tsx";
import { DamageVignette } from "./DamageVignette.tsx";
import { DeathShatter } from "./DeathShatter.tsx";
import { FizzleAnimation } from "./FizzleAnimation.tsx";
import { FloatingNumber } from "./FloatingNumber.tsx";
import { HandDrawAnimation } from "./HandDrawAnimation.tsx";
import { MeldForgeAnimation } from "./MeldForgeAnimation.tsx";
import { MillRevealAnimation } from "./MillRevealAnimation.tsx";
import { RippleRevealAnimation } from "./RippleRevealAnimation.tsx";
import { ParticleCanvas } from "./ParticleCanvas.tsx";
import type { ParticleCanvasHandle } from "./ParticleCanvas.tsx";
import { QuietRemovalAnimation } from "./QuietRemovalAnimation.tsx";
import { ResolvedAnimationImage } from "./ResolvedAnimationImage.tsx";
import { CardVfxLayer, type CardVfxLayerHandle, cardVfxSupported } from "./cardVfx/CardVfxLayer.tsx";
import { PendingCastHoldCard } from "../board/PendingCastHoldCard.tsx";
import { faceImagesSettled } from "./cardVfx/cardAnchors.ts";
import { CARD_IMAGE_REVEAL_MAX_MS } from "../card/DecodedCardImage.tsx";

type DeathReadinessOutcome =
  | { type: "ready"; image: HTMLImageElement }
  | { type: "fallback" };

interface AnimationOverlayProps {
  containerRef: RefObject<HTMLDivElement | null>;
}

const NO_STEP_EFFECTS: readonly StepEffect[] = [];

/**
 * Where a landed arc's card becomes visible: a cast lands on its stack entry,
 * a resolving permanent on its board card, and a spell's fade on a pile that
 * carries no per-object surface (so it releases at the commit).
 */
function castArcMountedSelector(
  mode: ActiveCastArc["mode"],
  objectId: number,
): string | undefined {
  switch (mode) {
    case "cast":
      return `[data-stack-entry="${objectId}"]`;
    case "fetch":
    case "resolve-permanent":
      return `[data-permanent-card="${objectId}"]`;
    case "token-source":
    case "resolve-spell":
      return undefined;
  }
}

function PendingDeathImage({
  pending,
  onSettled,
}: {
  pending: PendingDeath;
  onSettled: (id: number, generation: number, outcome: DeathReadinessOutcome) => void;
}) {
  const settledRef = useRef(false);
  const settle = useCallback((outcome: DeathReadinessOutcome) => {
    if (settledRef.current) return;
    settledRef.current = true;
    onSettled(pending.id, pending.generation, outcome);
  }, [onSettled, pending.generation, pending.id]);

  useEffect(() => {
    const deadline = setTimeout(
      () => settle({ type: "fallback" }),
      pending.readinessDeadlineMs,
    );
    return () => clearTimeout(deadline);
  }, [pending.readinessDeadlineMs, settle]);

  return (
    <div hidden aria-hidden="true">
      <ResolvedAnimationImage
        snapshot={pending.snapshot}
        size="art_crop"
        alt=""
        fallback={null}
        crossOrigin="anonymous"
        onReady={(image) => settle({ type: "ready", image })}
        onExhausted={() => settle({ type: "fallback" })}
      />
    </div>
  );
}

export function AnimationOverlay({ containerRef }: AnimationOverlayProps) {
  const activeStep = useAnimationStore((s) => s.activeStep);
  const activeGeneration = useAnimationStore((s) => s.activeGeneration);
  const getPosition = useAnimationStore((s) => s.getPosition);
  const particleRef = useRef<ParticleCanvasHandle>(null);
  const cardVfxRef = useRef<CardVfxLayerHandle>(null);
  const stepTimeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [activeFloats, setActiveFloats] = useState<ActiveFloat[]>([]);
  const [activeDeathClones, setActiveDeathClones] = useState<DeathClone[]>([]);
  const [activeQuietRemovals, setActiveQuietRemovals] = useState<QuietRemoval[]>([]);
  // The quiet removal veils this overlay owns: the boxes still playing, and
  // the finished boxes waiting for their snapshot to commit or be abandoned.
  const quietRemovalsRef = useRef<QuietRemoval[]>([]);
  const quietRemovalWaitsRef = useRef(
    new Map<number, { box: QuietRemoval; cancel: () => void }>(),
  );
  const [activeVignette, setActiveVignette] = useState<{
    damageAmount: number;
  } | null>(null);
  const [activeReveals, setActiveReveals] = useState<ActiveReveal[]>([]);
  const [activeShatters, setActiveShatters] = useState<ActiveShatter[]>([]);
  const [pendingDeaths, setPendingDeaths] = useState<PendingDeath[]>([]);
  const pendingDeathsRef = useRef<PendingDeath[]>([]);
  const [activeCastArcs, setActiveCastArcs] = useState<ActiveCastArc[]>([]);
  const [activeMillReveals, setActiveMillReveals] = useState<ActiveMillReveal[]>([]);
  const [activeHandDraws, setActiveHandDraws] = useState<ActiveHandDraw[]>([]);
  const [activeRippleReveals, setActiveRippleReveals] = useState<ActiveRippleReveal[]>([]);
  const [activeFizzles, setActiveFizzles] = useState<ActiveFizzle[]>([]);
  const [activeAllTargetsFizzles, setActiveAllTargetsFizzles] = useState<ActiveAllTargetsFizzle[]>([]);
  const [activeCardTurns, setActiveCardTurns] = useState<ActiveCardTurn[]>([]);
  const [activeAbilityCopies, setActiveAbilityCopies] = useState<ActiveAbilityCopy[]>([]);
  const [activeMeldForges, setActiveMeldForges] = useState<ActiveMeldForge[]>([]);
  // The flights this overlay owns: the list as the teardown paths read it, and
  // the cancel of each landed flight's wait for its commit.
  const handDrawsRef = useRef<ActiveHandDraw[]>([]);
  const handDrawHoldsRef = useRef(new Map<number, () => void>());
  // A late or duplicate callback is spent for the lifetime of its flight
  // object. Finished flights themselves are not retained by this overlay.
  const retiredFlights = useRef(new WeakSet<object>());
  useEffect(() => {
    handDrawsRef.current = activeHandDraws;
  }, [activeHandDraws]);
  // Restores the veils' box list after a dev remount clears the refs, as the
  // flights' mirror above does.
  useEffect(() => {
    quietRemovalsRef.current = activeQuietRemovals;
  }, [activeQuietRemovals]);
  // Cast arcs veil the card they carry; an overlay that goes away mid-arc must
  // return those cards to view. A finished arc can outlive its own 260 ms while
  // its step's snapshot is still uncommitted, so those held veils are tracked
  // separately and released by the commit (or by teardown).
  const castArcsRef = useRef<ActiveCastArc[]>([]);
  const castArcHoldsRef = useRef(
    new Map<number, { objectId: number; snapshotSeq: number; cancel: () => void }>(),
  );
  useEffect(() => {
    castArcsRef.current = activeCastArcs;
  }, [activeCastArcs]);
  useEffect(() => () => {
    for (const arc of castArcsRef.current) {
      useAnimationStore.getState().unveilFlight(arc.objectId);
    }
    castArcsRef.current = [];
    for (const hold of castArcHoldsRef.current.values()) {
      hold.cancel();
      useAnimationStore.getState().unveilFlight(hold.objectId);
    }
    castArcHoldsRef.current.clear();
  }, []);
  const fizzlesRef = useRef<ActiveFizzle[]>([]);
  useEffect(() => {
    fizzlesRef.current = activeFizzles;
  }, [activeFizzles]);
  useEffect(() => () => {
    for (const fizzle of fizzlesRef.current) {
      useAnimationStore.getState().unveilFlight(fizzle.objectId);
    }
    fizzlesRef.current = [];
  }, []);
  // Ability copies veil the stack entry each will become. The mirror keeps a
  // teardown able to release every veil synchronously, and the holds are the
  // landed copies still waiting on their commit.
  const abilityCopiesRef = useRef<ActiveAbilityCopy[]>([]);
  const abilityCopyHoldsRef = useRef(
    new Map<number, { stackEntryId: number; cancel: () => void }>(),
  );
  useEffect(() => {
    abilityCopiesRef.current = activeAbilityCopies;
  }, [activeAbilityCopies]);
  useEffect(() => () => {
    const { unveilFlight } = useAnimationStore.getState();
    for (const wait of abilityCopyHoldsRef.current.values()) {
      wait.cancel();
      unveilFlight(wait.stackEntryId);
    }
    abilityCopyHoldsRef.current.clear();
    for (const copy of abilityCopiesRef.current) {
      retiredFlights.current.add(copy);
      unveilFlight(copy.stackEntryId);
    }
    abilityCopiesRef.current = [];
  }, []);
  // CR 608.2b: the all-targets fizzle carries the card itself, so its veil is
  // the overlay's to release on every teardown path. A landed fizzle stays
  // mounted until its snapshot commits, so its faded target arcs do not return
  // before the entry leaves the stack; the holds are those landed fizzles.
  const allTargetsFizzlesRef = useRef<ActiveAllTargetsFizzle[]>([]);
  const allTargetsFizzleHoldsRef = useRef(
    new Map<number, { objectId: number; cancel: () => void }>(),
  );
  useEffect(() => {
    allTargetsFizzlesRef.current = activeAllTargetsFizzles;
  }, [activeAllTargetsFizzles]);
  // Permanents turning over veil their real surface; the land's overlay stays
  // until the commit so the old face cannot return early and no hole shows.
  const cardTurnsRef = useRef<ActiveCardTurn[]>([]);
  const cardTurnHoldsRef = useRef(
    new Map<number, { objectId: number; cancel: () => void }>(),
  );
  useEffect(() => {
    cardTurnsRef.current = activeCardTurns;
  }, [activeCardTurns]);

  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  // One clock, one pace: the Director's the speed preference while its run
  // plays, else the speed preference. The overlay schedules no step timer.
  const speedMultiplier = usePresentationPace();
  const reduceMotion = useReducedMotion();
  const cardAnimationStyle = usePreferencesStore((s) => s.cardAnimationStyle);
  // Style Classic, tier minimal, reduced motion and no WebGL 2 mount no layer,
  // so every effect takes the Classic path and no three.js is loaded.
  const cardVfxMounted =
    cardAnimationStyle === "webgl" &&
    vfxQuality !== "minimal" &&
    !reduceMotion &&
    cardVfxSupported();

  const scheduleStepTimeout = useCallback((callback: () => void, delay: number) => {
    const timeout = setTimeout(() => {
      stepTimeoutsRef.current = stepTimeoutsRef.current.filter((id) => id !== timeout);
      callback();
    }, delay);
    stepTimeoutsRef.current.push(timeout);
  }, []);

  const addPendingDeath = useCallback((pending: PendingDeath) => {
    if (useAnimationStore.getState().activeGeneration !== pending.generation) return;
    pendingDeathsRef.current = [...pendingDeathsRef.current, pending];
    setPendingDeaths(pendingDeathsRef.current);
  }, []);

  const settlePendingDeath = useCallback((
    id: number,
    generation: number,
    outcome: DeathReadinessOutcome,
  ) => {
    if (useAnimationStore.getState().activeGeneration !== generation) return;
    const pending = pendingDeathsRef.current.find(
      (record) => record.id === id && record.generation === generation,
    );
    if (!pending) return;

    const remaining = pendingDeathsRef.current.filter((record) => record !== pending);
    if (useAnimationStore.getState().activeGeneration !== generation) return;
    pendingDeathsRef.current = remaining;
    setPendingDeaths(remaining);

    if (useAnimationStore.getState().activeGeneration !== generation) return;
    if (outcome.type === "ready") {
      setActiveShatters((previous) => [
        ...previous,
        {
          id: nextDeathCloneId(),
          snapshotSeq: pending.snapshotSeq,
          position: pending.position,
          image: outcome.image,
          timeScale: pending.timeScale,
        },
      ]);
    } else {
      setActiveDeathClones((previous) => [
        ...previous,
        {
          id: pending.id,
          position: pending.position,
          cardName: pending.snapshot.cardName,
        },
      ]);
    }
  }, []);

  useEffect(() => {
    if (useAnimationStore.getState().activeGeneration !== activeGeneration) return;
    const current = pendingDeathsRef.current.filter(
      (pending) => pending.generation === activeGeneration,
    );
    if (current.length === pendingDeathsRef.current.length) return;
    pendingDeathsRef.current = current;
    setPendingDeaths(current);
  }, [activeGeneration]);

  // The veil owner's copy of the boxes, kept in step with React state so a
  // start or a teardown reads the box list synchronously.
  const setQuietRemovals = useCallback(
    (update: (previous: QuietRemoval[]) => QuietRemoval[]) => {
      const next = update(quietRemovalsRef.current);
      quietRemovalsRef.current = next;
      setActiveQuietRemovals(next);
    },
    [],
  );

  const classicPresenter = useMemo(
    () =>
      createClassicPresenter({
        containerRef,
        particleRef,
        pace: speedMultiplier,
        vfxQuality,
        getPosition,
        setFloats: setActiveFloats,
        setDeathClones: setActiveDeathClones,
        setQuietRemovals,
        setReveals: setActiveReveals,
        setCastArcs: setActiveCastArcs,
        setMillReveals: setActiveMillReveals,
        setHandDraws: setActiveHandDraws,
        setRippleReveals: setActiveRippleReveals,
        setFizzles: setActiveFizzles,
        setAllTargetsFizzles: setActiveAllTargetsFizzles,
        setCardTurns: setActiveCardTurns,
        setAbilityCopies: setActiveAbilityCopies,
        setMeldForges: setActiveMeldForges,
        setVignette: setActiveVignette,
        addPendingDeath,
        scheduleStepTimeout,
      }),
    [
      containerRef,
      speedMultiplier,
      vfxQuality,
      getPosition,
      addPendingDeath,
      scheduleStepTimeout,
      setQuietRemovals,
    ],
  );

  const cardVfxPresenter = useMemo(
    () => createCardVfxPresenter(() => cardVfxRef.current),
    [],
  );

  const presentationLifetime = useRef<AbortController | null>(null);
  const context = useMemo<ChoreographyContext>(
    () => ({
      stepEffects: activeStep?.effects ?? NO_STEP_EFFECTS,
      owningStepMs: (activeStep?.duration ?? 0) * speedMultiplier,
      snapshotSeq: activeStep?.snapshotSeq ?? 0,
      pace: speedMultiplier,
      vfxQuality,
      reduceMotion,
      classic: classicPresenter,
      cardVfx: cardVfxPresenter,
    }),
    [
      activeStep,
      speedMultiplier,
      vfxQuality,
      reduceMotion,
      classicPresenter,
      cardVfxPresenter,
    ],
  );

  useEffect(() => director.attachPresenter(), []);

  // Present the active step's effects, then start the Director's clock for it.
  // The cleanup only drops this step's own sub-step timers (impacts, flashes)
  // so they cannot outlive it.
  useEffect(() => {
    if (!activeStep) return;

    let heldMs = 0;
    presentationLifetime.current ??= new AbortController();
    let presented = false;
    const playback = { ...context, presentationLifetime: presentationLifetime.current.signal, holdStepFor: (ms: number) => {
      if (presented) director.holdFor(activeStep, ms);
      else heldMs = Math.max(heldMs, ms);
    } };
    const board = presentBoardMoments(activeStep.effects, playback);
    for (const effect of activeStep.effects) {
      if (!board.handled.has(effect)) presentEffect(effect, playback);
    }
    director.presented(activeStep, heldMs);
    presented = true;
    return () => {
      for (const stepTimeout of stepTimeoutsRef.current) clearTimeout(stepTimeout);
      board.dispose();
      stepTimeoutsRef.current = [];
      classicPresenter.clearVignette();
    };
  }, [activeStep, context, classicPresenter]);

  const handleFloatComplete = useCallback((id: number) => {
    setActiveFloats((prev) => prev.filter((f) => f.id !== id));
  }, []);

  const handleDeathCloneComplete = useCallback((id: number) => {
    setActiveDeathClones((prev) => prev.filter((c) => c.id !== id));
  }, []);

  // The box veils its card when its own surface starts, not when it spawns:
  // a staggered box renders nothing until its turn, so the card stays until
  // then. A box retired before its turn must not veil, and a snapshot already
  // abandoned never commits, so its card must not hide for it either.
  const handleQuietRemovalStart = useCallback((box: QuietRemoval) => {
    if (!quietRemovalsRef.current.some((item) => item.id === box.id)) return;
    if (
      box.snapshotSeq > 0 &&
      useAnimationStore.getState().abandonedSnapshotSeq >= box.snapshotSeq
    ) {
      return;
    }
    veilQuietRemoval(box.objectId);
  }, []);

  const handleQuietRemovalComplete = useCallback((box: QuietRemoval) => {
    if (!quietRemovalsRef.current.some((item) => item.id === box.id)) return;
    setQuietRemovals((prev) => prev.filter((item) => item.id !== box.id));
    // The pile shows the card once the box has landed and the step's snapshot
    // has committed. The wait settles from current state, so a snapshot
    // abandoned before the box finished releases without another notification.
    let released = false;
    const cancel = releaseQuietRemovalVeil(box.objectId, box.snapshotSeq, () => {
      released = true;
      quietRemovalWaitsRef.current.delete(box.id);
    });
    if (!released) quietRemovalWaitsRef.current.set(box.id, { box, cancel });
  }, [setQuietRemovals]);

  /**
   * Retire quiet removal boxes the presentation will never finish, releasing
   * each veil and its wait for the commit. Abandonment strands boxes whose
   * snapshot can no longer commit; a session change strands them all.
   */
  const discardQuietRemovals = useCallback(
    (match: (box: QuietRemoval) => boolean) => {
      const kept: QuietRemoval[] = [];
      let changed = false;
      for (const box of quietRemovalsRef.current) {
        if (!match(box)) {
          kept.push(box);
          continue;
        }
        changed = true;
        useAnimationStore.getState().unveilFlight(box.objectId);
      }
      for (const [id, wait] of quietRemovalWaitsRef.current) {
        if (!match(wait.box)) continue;
        changed = true;
        wait.cancel();
        quietRemovalWaitsRef.current.delete(id);
        useAnimationStore.getState().unveilFlight(wait.box.objectId);
      }
      if (!changed) return;
      setQuietRemovals(() => kept);
    },
    [setQuietRemovals],
  );

  const handleRevealComplete = useCallback((id: number) => {
    setActiveReveals((prev) => prev.filter((r) => r.id !== id));
  }, []);

  /**
   * A landed copy waits for its stack entry's snapshot to commit before
   * unveiling, so the entry mounts hidden and then appears once — it never
   * plays its own arrival beside the copy. A direct enqueue with no snapshot
   * marker releases at once.
   */
  const handleAbilityCopyComplete = useCallback((copy: ActiveAbilityCopy) => {
    // A copy retired by a teardown is gone; its completion must not re-hold.
    if (retiredFlights.current.has(copy)) return;
    retiredFlights.current.add(copy);
    abilityCopiesRef.current = abilityCopiesRef.current.filter((item) => item.id !== copy.id);
    setActiveAbilityCopies((prev) => prev.filter((item) => item.id !== copy.id));
    let released = false;
    const cancel = releaseFlightVeilOnCommit(copy.stackEntryId, copy.snapshotSeq, () => {
      released = true;
      abilityCopyHoldsRef.current.delete(copy.id);
    }, { mountedSelector: `[data-stack-entry="${copy.stackEntryId}"]` });
    if (!released) {
      abilityCopyHoldsRef.current.set(copy.id, { stackEntryId: copy.stackEntryId, cancel });
    }
  }, []);

  /**
   * Retire copies the presentation will never finish, releasing each veil and
   * its wait for the commit. Abandonment strands copies whose snapshot can no
   * longer commit; a session change strands them all.
   */
  const discardAbilityCopies = useCallback((match: (copy: ActiveAbilityCopy) => boolean) => {
    const kept: ActiveAbilityCopy[] = [];
    let changed = false;
    for (const copy of abilityCopiesRef.current) {
      if (!match(copy)) {
        kept.push(copy);
        continue;
      }
      changed = true;
      retiredFlights.current.add(copy);
      const wait = abilityCopyHoldsRef.current.get(copy.id);
      wait?.cancel();
      abilityCopyHoldsRef.current.delete(copy.id);
      useAnimationStore.getState().unveilFlight(copy.stackEntryId);
    }
    if (!changed) return;
    abilityCopiesRef.current = kept;
    setActiveAbilityCopies(kept);
  }, []);

  const handleShatterComplete = useCallback((id: number) => {
    setActiveShatters((prev) => prev.filter((s) => s.id !== id));
  }, []);

  /**
   * A cast arc lands in 260 ms, but its step may last longer and the engine
   * commits only after its last beat. Releasing the veil at landing would show
   * the card back in its origin zone, then again on the stack. Keep the veil
   * until the snapshot commits and the destination has mounted; an abandoned
   * snapshot settles on landing.
   */
  const holdCastArcVeil = useCallback((
    arcId: number,
    objectId: number,
    snapshotSeq: number,
    mode: ActiveCastArc["mode"],
  ) => {
    let released = false;
    const cancel = releaseFlightVeilOnCommit(objectId, snapshotSeq, () => {
      released = true;
      castArcHoldsRef.current.delete(arcId);
    }, { mountedSelector: castArcMountedSelector(mode, objectId) });
    if (!released) {
      castArcHoldsRef.current.set(arcId, { objectId, snapshotSeq, cancel });
    }
  }, []);

  const handleCastArcComplete = useCallback((
    id: number,
    objectId: number,
    snapshotSeq: number,
    mode: ActiveCastArc["mode"],
  ) => {
    setActiveCastArcs((prev) => prev.filter((a) => a.id !== id));
    holdCastArcVeil(id, objectId, snapshotSeq, mode);
  }, [holdCastArcVeil]);

  const handleFizzleStart = useCallback((objectId: number) => {
    useAnimationStore.getState().veilFlight(objectId);
  }, []);

  const handleFizzleComplete = useCallback((id: number, objectId: number) => {
    useAnimationStore.getState().unveilFlight(objectId);
    setActiveFizzles((prev) => prev.filter((fizzle) => fizzle.id !== id));
  }, []);

  /**
   * A landed all-targets fizzle stays on screen until its committed entry has
   * unmounted, including AnimatePresence's retained exit. Releasing in the
   * commit itself can unveil the entry before its exit latch observes removal.
   * Abandonment and teardown still retire the record immediately.
   */
  const handleAllTargetsFizzleComplete = useCallback((fizzle: ActiveAllTargetsFizzle) => {
    if (retiredFlights.current.has(fizzle)) return;
    retiredFlights.current.add(fizzle);
    let released = false;
    const cancel = releaseFlightVeilOnCommit(fizzle.objectId, fizzle.snapshotSeq, () => {
      released = true;
      allTargetsFizzleHoldsRef.current.delete(fizzle.id);
      allTargetsFizzlesRef.current = allTargetsFizzlesRef.current.filter(
        (item) => item.id !== fizzle.id,
      );
      setActiveAllTargetsFizzles((prev) => prev.filter((item) => item.id !== fizzle.id));
    }, { removedSelector: `[data-stack-entry="${fizzle.objectId}"]` });
    if (!released) {
      allTargetsFizzleHoldsRef.current.set(fizzle.id, {
        objectId: fizzle.objectId,
        cancel,
      });
    }
  }, []);

  /**
   * Retire fizzles the presentation will never finish. Abandonment and a
   * session change strand them; their veils and faded arcs must return at
   * once, not wait on a commit that cannot come.
   */
  const discardAllTargetsFizzles = useCallback(
    (match: (fizzle: ActiveAllTargetsFizzle) => boolean) => {
      const kept: ActiveAllTargetsFizzle[] = [];
      let changed = false;
      for (const fizzle of allTargetsFizzlesRef.current) {
        if (!match(fizzle)) {
          kept.push(fizzle);
          continue;
        }
        changed = true;
        retiredFlights.current.add(fizzle);
        const wait = allTargetsFizzleHoldsRef.current.get(fizzle.id);
        wait?.cancel();
        allTargetsFizzleHoldsRef.current.delete(fizzle.id);
        useAnimationStore.getState().unveilFlight(fizzle.objectId);
      }
      if (!changed) return;
      allTargetsFizzlesRef.current = kept;
      setActiveAllTargetsFizzles(kept);
    },
    [],
  );

  /**
   * A permanent's turn keeps its overlay, and the real card stays veiled,
   * until the presented snapshot commits. Removing the overlay at the end of
   * the 260 ms turn would otherwise expose the old face on the still-uncommitted
   * board, and the real card would have shown through whenever it painted
   * above the overlay.
   */
  const handleCardTurnComplete = useCallback((turn: ActiveCardTurn) => {
    if (retiredFlights.current.has(turn)) return;
    retiredFlights.current.add(turn);
    let released = false;
    const cancel = releaseFlightVeilOnCommit(turn.objectId, turn.snapshotSeq, () => {
      released = true;
      cardTurnHoldsRef.current.delete(turn.id);
      cardTurnsRef.current = cardTurnsRef.current.filter((item) => item.id !== turn.id);
      setActiveCardTurns((prev) => prev.filter((item) => item.id !== turn.id));
    });
    if (!released) {
      cardTurnHoldsRef.current.set(turn.id, { objectId: turn.objectId, cancel });
    }
  }, []);

  /** Retire turns the presentation will never finish, releasing their veils. */
  const discardCardTurns = useCallback((match: (turn: ActiveCardTurn) => boolean) => {
    const kept: ActiveCardTurn[] = [];
    let changed = false;
    for (const turn of cardTurnsRef.current) {
      if (!match(turn)) {
        kept.push(turn);
        continue;
      }
      changed = true;
      retiredFlights.current.add(turn);
      const wait = cardTurnHoldsRef.current.get(turn.id);
      wait?.cancel();
      cardTurnHoldsRef.current.delete(turn.id);
      useAnimationStore.getState().unveilFlight(turn.objectId);
    }
    if (!changed) return;
    cardTurnsRef.current = kept;
    setActiveCardTurns(kept);
  }, []);

  /**
   * The drawn card must stay veiled until its own hand surface mounts: the
   * step commits after the flight, and a card that mounts unveiled would play
   * its hand entrance beside the flight. A flight that lands before the commit
   * waits for it; an abandoned dispatch never commits, so it releases at once.
   * Only the wait for the mount, which begins at the commit, is time-bounded:
   * a long draw step legitimately lands its first cards seconds before the
   * commit, and timing them out would unveil and replay them early.
   *
   * `registerCancel` receives a cancel that stops the wait without unveiling,
   * for the owner that retires the flight instead (unmount, abandonment,
   * session change).
   */
  const holdHandDrawVeil = useCallback((
    draw: ActiveHandDraw,
    onReleased: () => void,
    registerCancel: (cancel: () => void) => void,
  ) => {
    const { objectId, snapshotSeq } = draw;
    let settled = false;
    let frameRequest: number | null = null;
    // Armed only once the commit has landed: the pre-commit wait has no clock.
    let mountDeadline: ReturnType<typeof setTimeout> | null = null;
    let stopGame: (() => void) | null = null;
    let stopAnimation: (() => void) | null = null;
    const stopWatching = () => {
      stopGame?.();
      stopAnimation?.();
      stopGame = null;
      stopAnimation = null;
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      stopWatching();
      if (mountDeadline !== null) clearTimeout(mountDeadline);
      // A redraw can take over the same id before the return's commit.
      if (!handDrawsRef.current.some((other) => other.objectId === objectId && other.id > draw.id)) {
        useAnimationStore.getState().unveilFlight(objectId);
      }
      // Cover the first unveiled paint before removing the replacement.
      frameRequest = requestAnimationFrame(() => {
        frameRequest = null;
        onReleased();
      });
    };
    const waitForMount = () => {
      const faceDeadline = performance.now() + CARD_IMAGE_REVEAL_MAX_MS;
      const check = () => {
        if (settled) return;
        frameRequest = null;
        const mounted = document.querySelector<HTMLElement>(
          `[data-mulligan-panel="open"] [data-mulligan-card="${objectId}"]`,
        ) ?? document.querySelector<HTMLElement>(
          `[data-hand-card][data-object-id="${objectId}"], [data-opponent-hand-card="${objectId}"]`,
        );
        const ready = mounted && (faceImagesSettled(mounted) ||
          (!mounted.querySelector("img") && !mounted.querySelector(".animate-pulse") &&
            !mounted.querySelector("[data-card-image-pending]")) ||
          performance.now() >= faceDeadline);
        // A return has no hand destination; a hidden/offscreen hand is bounded.
        if (draw.destination === "Library" || ready) finish();
        else frameRequest = requestAnimationFrame(check);
      };
      frameRequest = requestAnimationFrame(check);
    };
    const settle = () => {
      if (settled) return;
      if (useGameStore.getState().lastCommittedSeq >= snapshotSeq) {
        stopWatching();
        if (mountDeadline === null) mountDeadline = setTimeout(finish, CARD_IMAGE_REVEAL_MAX_MS);
        waitForMount();
        return;
      }
      const abandoned = useAnimationStore.getState().abandonedSnapshotSeq;
      if (abandoned > 0 && snapshotSeq <= abandoned) finish();
    };
    stopGame = useGameStore.subscribe(settle);
    stopAnimation = useAnimationStore.subscribe(settle);
    // Registered before the first settle, so a hold that finishes at once still
    // leaves its owner a (now no-op) cancel to drop with the flight.
    registerCancel(() => {
      if (frameRequest !== null) cancelAnimationFrame(frameRequest);
      if (settled) return;
      settled = true;
      stopWatching();
      if (mountDeadline !== null) clearTimeout(mountDeadline);
      if (frameRequest !== null) cancelAnimationFrame(frameRequest);
    });
    settle();
  }, []);

  const handleHandDrawComplete = useCallback((draw: ActiveHandDraw) => {
    // A flight retired by a teardown is gone; its completion must not re-hold.
    if (retiredFlights.current.has(draw)) return;
    retiredFlights.current.add(draw);
    // Keep the landed card on screen until the commit moves it into the hand,
    // so a longer merged step leaves no empty gap between flight and hand.
    holdHandDrawVeil(draw, () => {
      handDrawHoldsRef.current.delete(draw.id);
      handDrawsRef.current = handDrawsRef.current.filter((item) => item.id !== draw.id);
      setActiveHandDraws((prev) => prev.filter((item) => item.id !== draw.id));
    }, (cancel) => handDrawHoldsRef.current.set(draw.id, cancel));
  }, [holdHandDrawVeil]);

  /**
   * Retire flights the presentation will never land, releasing each veil and
   * its wait so a reused object id cannot stay hidden. Abandonment (undo,
   * restore, a finished game) strands flights whose snapshot can no longer
   * commit; a session change strands them all.
   */
  const discardHandDraws = useCallback((match: (draw: ActiveHandDraw) => boolean) => {
    const kept: ActiveHandDraw[] = [];
    for (const draw of handDrawsRef.current) {
      if (!match(draw)) {
        kept.push(draw);
        continue;
      }
      handDrawHoldsRef.current.get(draw.id)?.();
      handDrawHoldsRef.current.delete(draw.id);
      retiredFlights.current.add(draw);
      useAnimationStore.getState().unveilFlight(draw.objectId);
    }
    if (kept.length === handDrawsRef.current.length) return;
    handDrawsRef.current = kept;
    setActiveHandDraws(kept);
  }, []);

  /** Retire cast-arc veils whose commit can no longer arrive. */
  const discardCastArcHolds = useCallback(
    (match: (held: { snapshotSeq: number }) => boolean) => {
      const { unveilFlight } = useAnimationStore.getState();
      for (const [arcId, held] of castArcHoldsRef.current) {
        if (!match(held)) continue;
        held.cancel();
        castArcHoldsRef.current.delete(arcId);
        unveilFlight(held.objectId);
      }
    },
    [],
  );

  useEffect(() => {
    const stopAnimation = useAnimationStore.subscribe((state, previous) => {
      if (state.abandonedSnapshotSeq === previous.abandonedSnapshotSeq) return;
      presentationLifetime.current?.abort();
      presentationLifetime.current = null;
      // A finished game keeps its presentation (`abandonPendingSnapshotCommits`)
      // rather than going through `director.abandon`, so the flights it strands
      // are discarded here too.
      discardHandDraws((draw) => draw.snapshotSeq <= state.abandonedSnapshotSeq);
      discardQuietRemovals((box) => box.snapshotSeq <= state.abandonedSnapshotSeq);
      discardAbilityCopies((copy) => copy.snapshotSeq <= state.abandonedSnapshotSeq);
      discardCastArcHolds((held) => held.snapshotSeq <= state.abandonedSnapshotSeq);
      discardAllTargetsFizzles((fizzle) => fizzle.snapshotSeq <= state.abandonedSnapshotSeq);
      discardCardTurns((turn) => turn.snapshotSeq <= state.abandonedSnapshotSeq);
    });
    const stopGame = useGameStore.subscribe((state, previous) => {
      if (state.gameSessionGeneration !== previous.gameSessionGeneration
        || (state.pendingUndoId !== previous.pendingUndoId && state.pendingUndoId !== null)) {
        presentationLifetime.current?.abort();
        presentationLifetime.current = null;
        clearCardLandings();
      }
      if (state.lastCommittedSeq !== previous.lastCommittedSeq) {
        commitCardLandings(state.lastCommittedSeq, state.gameSessionGeneration);
      }
      const sessionChanged = state.gameSessionGeneration !== previous.gameSessionGeneration;
      if (!sessionChanged) {
        // Commit handoff for token entrances: their mount grace starts at the
        // snapshot that produced them, not at a viewer's later first mount.
        if (
          state.lastCommittedSeq !== previous.lastCommittedSeq
          || state.engineCommitEpoch !== previous.engineCommitEpoch
        ) {
          noteTokenArrivalCommit(state.lastCommittedSeq);
        }
        return;
      }
      discardHandDraws(() => true);
      discardQuietRemovals(() => true);
      discardAbilityCopies(() => true);
      discardAllTargetsFizzles(() => true);
      discardCardTurns(() => true);
      // A landed copy's veil waits in the holds map, not in the copy list, and
      // a session boundary releases it too.
      const { unveilFlight } = useAnimationStore.getState();
      for (const wait of abilityCopyHoldsRef.current.values()) {
        wait.cancel();
        unveilFlight(wait.stackEntryId);
      }
      abilityCopyHoldsRef.current.clear();
      discardCastArcHolds(() => true);
      // A new session's tokens are new objects; never let an old registration
      // (or a half-claimed batch glow) leak into it.
      clearTokenArrivals();
    });
    return () => {
      presentationLifetime.current?.abort();
      presentationLifetime.current = null;
      stopAnimation();
      stopGame();
    };
  }, [
    discardHandDraws,
    discardQuietRemovals,
    discardAbilityCopies,
    discardCastArcHolds,
    discardAllTargetsFizzles,
    discardCardTurns,
  ]);

  // The overlay is the only thing that lands a flight: an unmount must not
  // leave a veil behind for the card's next mount to inherit.
  useEffect(() => () => {
    for (const cancel of handDrawHoldsRef.current.values()) cancel();
    handDrawHoldsRef.current.clear();
    const { unveilFlight } = useAnimationStore.getState();
    for (const draw of handDrawsRef.current) {
      retiredFlights.current.add(draw);
      unveilFlight(draw.objectId);
    }
    handDrawsRef.current = [];
    // A quiet removal box's veil is this overlay's too: a finished box still
    // waiting on its commit, or one mid-flight, must not hide a card after the
    // overlay that owned it is gone.
    for (const wait of quietRemovalWaitsRef.current.values()) {
      wait.cancel();
      unveilFlight(wait.box.objectId);
    }
    quietRemovalWaitsRef.current.clear();
    for (const box of quietRemovalsRef.current) unveilFlight(box.objectId);
    quietRemovalsRef.current = [];
    // A landed fizzle waits in its hold map, and one still playing in the
    // record list; both own the card's veil.
    for (const wait of allTargetsFizzleHoldsRef.current.values()) {
      wait.cancel();
      unveilFlight(wait.objectId);
    }
    allTargetsFizzleHoldsRef.current.clear();
    for (const fizzle of allTargetsFizzlesRef.current) {
      retiredFlights.current.add(fizzle);
      unveilFlight(fizzle.objectId);
    }
    allTargetsFizzlesRef.current = [];
    // Turns veil the real permanent and wait in the same way.
    for (const wait of cardTurnHoldsRef.current.values()) {
      wait.cancel();
      unveilFlight(wait.objectId);
    }
    cardTurnHoldsRef.current.clear();
    for (const turn of cardTurnsRef.current) {
      retiredFlights.current.add(turn);
      unveilFlight(turn.objectId);
    }
    cardTurnsRef.current = [];
  }, []);

  const handleMillRevealComplete = useCallback((id: number) => {
    setActiveMillReveals((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const handleRippleRevealComplete = useCallback((id: number) => {
    setActiveRippleReveals((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const handleMeldForgeComplete = useCallback((id: number) => {
    setActiveMeldForges((prev) => prev.filter((m) => m.id !== id));
  }, []);

  return (
    <>
      <CommanderCastBurstLayer />
      {/* Death clones overlay (z-45) */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          zIndex: 45,
        }}
      >
        <AnimatePresence>
          {activeDeathClones.map((clone) => (
            <motion.div
              key={`death-${clone.id}`}
              initial={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4 * speedMultiplier }}
              onAnimationComplete={() => {
                // Remove after exit animation duration
                setTimeout(
                  () => handleDeathCloneComplete(clone.id),
                  400 * speedMultiplier,
                );
              }}
              style={{
                position: "absolute",
                left: clone.position.x,
                top: clone.position.y,
                width: clone.position.width,
                height: clone.position.height,
                rotate: `${clone.position.angleDeg ?? 0}deg`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "0.75rem",
                color: "white",
                backgroundColor: "rgba(0,0,0,0.6)",
                borderRadius: "0.375rem",
                border: "1px solid rgba(239,68,68,0.4)",
              }}
            >
              <span style={{ rotate: `${-(clone.position.angleDeg ?? 0)}deg` }}>{clone.cardName}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Quiet removal boxes (z-45), beside the death clones */}
      {activeQuietRemovals.map((box) => (
        <QuietRemovalAnimation
          key={`quiet-removal-${box.id}`}
          box={box}
          onStart={() => handleQuietRemovalStart(box)}
          onComplete={() => handleQuietRemovalComplete(box)}
        />
      ))}

      {/* Hidden, bounded image readiness for creature shatter effects. */}
      {pendingDeaths.map((pending) => (
        <PendingDeathImage
          key={`pending-death-${pending.id}`}
          pending={pending}
          onSettled={settlePendingDeath}
        />
      ))}

      {/* Death shatter effects (z-46) */}
      {activeShatters.map((shatter) => (
        <DeathShatter
          key={`shatter-${shatter.id}`}
          position={shatter.position}
          image={shatter.image}
          snapshotSeq={shatter.snapshotSeq}
          timeScale={shatter.timeScale}
          onComplete={() => handleShatterComplete(shatter.id)}
        />
      ))}

      {/* The card a pending cast holds while its choice or payment is open */}
      <PendingCastHoldCard />

      {/* Countered spells fizzling where they sit on the stack (z-46) */}
      {activeFizzles.map((fizzle) => (
        <FizzleAnimation
          key={`fizzle-${fizzle.id}`}
          fizzle={fizzle}
          onStart={() => handleFizzleStart(fizzle.objectId)}
          onComplete={() => handleFizzleComplete(fizzle.id, fizzle.objectId)}
        />
      ))}

      {/* CR 608.2b: every target illegal — rose shake, then the drop (z-46) */}
      {activeAllTargetsFizzles.map((fizzle) => (
        <AllTargetsFizzleAnimation
          key={`all-targets-fizzle-${fizzle.id}`}
          fizzle={fizzle}
          onStart={() => handleFizzleStart(fizzle.objectId)}
          onComplete={() => handleAllTargetsFizzleComplete(fizzle)}
        />
      ))}

      {/* Permanents turning over in place (z-46) */}
      {activeCardTurns.map((turn) => (
        <CardTurnAnimation
          key={`card-turn-${turn.id}`}
          turn={turn}
          onComplete={() => handleCardTurnComplete(turn)}
        />
      ))}

      {/* Activated abilities' card-sized copies gliding to the stack (z-46) */}
      {activeAbilityCopies.map((copy) => (
        <AbilityCopyAnimation
          key={`ability-copy-${copy.id}`}
          copy={copy}
          onComplete={() => handleAbilityCopyComplete(copy)}
        />
      ))}

      {/* Cast arc animations (z-45) */}
      {activeCastArcs.map((arc) => (
        <CastArcAnimation
          key={`arc-${arc.id}`}
          from={arc.from}
          to={arc.to}
          destinationPose={arc.destinationPose}
          objectId={arc.objectId}
          snapshot={arc.snapshot}
          mode={arc.mode}
          timeScale={arc.timeScale}
          snapshotSeq={arc.snapshotSeq}
          onComplete={() => handleCastArcComplete(arc.id, arc.objectId, arc.snapshotSeq, arc.mode)}
        />
      ))}

      {/* Classic draw flights (z-45): library pile to the drawn card's hand slot */}
      {activeHandDraws.map((draw) => (
        <HandDrawAnimation
          key={`hand-draw-${draw.id}`}
          from={draw.from}
          to={draw.to}
          ownerId={draw.ownerId}
          sourceImage={draw.sourceImage}
          fromPose={draw.fromPose}
          destination={draw.destination}
          snapshot={draw.snapshot}
          showBack={draw.showBack}
          timeScale={draw.timeScale}
          delayMs={draw.delayMs}
          snapshotSeq={draw.snapshotSeq}
          reduceMotion={draw.reduceMotion}
          onComplete={() => handleHandDrawComplete(draw)}
        />
      ))}

      {/* Card flights (z-45), the New style's shared WebGL overlay */}
      {cardVfxMounted && <CardVfxLayer ref={cardVfxRef} tier={vfxQuality} />}

      {/* Mill reveal animations (z-45) */}
      {activeMillReveals.map((mill) => (
        <MillRevealAnimation
          key={`mill-${mill.id}`}
          cards={mill.cards}
          snapshotSeq={mill.snapshotSeq}
          timing={mill.timing}
          timeScale={mill.timeScale}
          from={mill.from}
          to={mill.to}
          onComplete={() => handleMillRevealComplete(mill.id)}
        />
      ))}

      {/* Ripple reveal animations (z-46) */}
      {activeRippleReveals.map((ripple) => (
        <RippleRevealAnimation
          key={`ripple-${ripple.id}`}
          cards={ripple.cards}
          snapshotSeq={ripple.snapshotSeq}
          from={ripple.from}
          timeScale={ripple.timeScale}
          onComplete={() => handleRippleRevealComplete(ripple.id)}
        />
      ))}

      {/* Meld forge-and-flip animations (z-50, beneath the particle sparks) */}
      {activeMeldForges.map((forge) => (
        <MeldForgeAnimation
          key={`meld-${forge.id}`}
          center={forge.center}
          cardSize={forge.cardSize}
          source={forge.source}
          partner={forge.partner}
          result={forge.result}
          durationMs={forge.durationMs}
          onComplete={() => handleMeldForgeComplete(forge.id)}
        />
      ))}

      {/* Damage vignette (z-45) */}
      <DamageVignette
        active={activeVignette != null}
        damageAmount={activeVignette?.damageAmount ?? 0}
        speedMultiplier={speedMultiplier}
      />

      {/* Card reveals */}
      <AnimatePresence>
        {activeReveals.map((reveal) => (
          <CardRevealBurst
            key={`reveal-${reveal.id}`}
            position={reveal.position}
            colors={reveal.colors}
            speedMultiplier={speedMultiplier}
            onComplete={() => handleRevealComplete(reveal.id)}
          />
        ))}
      </AnimatePresence>

      {/* Particles (z-55) */}
      <ParticleCanvas ref={particleRef} />

      {/* Floating numbers (z-60) */}
      <AnimatePresence>
        {activeFloats.map((f) => (
          <FloatingNumber
            key={f.id}
            value={f.value}
            position={f.position}
            color={f.color}
            damage={f.damage}
            onComplete={() => handleFloatComplete(f.id)}
            speedMultiplier={f.pace}
          />
        ))}
      </AnimatePresence>
    </>
  );
}
