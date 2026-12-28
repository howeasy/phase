import { create } from "zustand";

import type { GameEvent, GameState, PlayerId } from "../adapter/types.ts";
import { momentSpot, type MomentSpot } from "../components/hud/momentPlacement.ts";
import { useMediaQuery } from "../hooks/useMediaQuery.ts";
import { useAnimationStore } from "../stores/animationStore.ts";
import { type GameStore, useGameStore } from "../stores/gameStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { skipsDrawMotion, subscribeDrawMotion } from "./cardFlightTiming.ts";
import { MOMENT_KINDS, MOMENTS, type Moment } from "./momentTable.ts";

export type { Moment } from "./momentTable.ts";

/**
 * Badge ownership follows committed game state. A running glide owns only the
 * badge's paint until arrival; the game never waits for a cue.
 */

/** `travel`: fly to the new holder. `glow`: light the badge. `label`: show the big emblem. `fold`: close into the badge. */
export type CuePhase = "travel" | "glow" | "label" | "fold";

export interface MomentCue {
  id: number;
  slot: PlayerId;
  moment: Moment;
  /** The phase it is in, or starts with while it still waits. */
  phase: CuePhase;
  running: boolean;
  queuedAt: number;
  /** The holder the art leaves, and where it was when the change was committed. */
  from?: { seat: PlayerId; spot: MomentSpot | null; viewWidth: number; viewHeight: number };
  /** Playback started after the label or glow was placed. */
  armed?: boolean;
  /** The fold reached its badge handoff. */
  arrived?: boolean;
  /** A reduced-motion fold fades in place and hands off when the fade finishes. */
  reducedFold?: boolean;
  /** The badge already paints: a blocked route or reduced motion ruled out a glide. */
  foldInPlace?: true;
  /** Deferred cues, blocked pockets and retakes need a real badge to flash. */
  badgeOnly?: boolean;
}

/** The short phases' lengths at speed 1, from the approved mock-up. */
export const CUE_PHASE_MS = { travel: 560, glow: 900 } as const;
/** The big emblem's own timings at speed 1. */
export const BIG_EMBLEM_MS = { appear: 220, hold: 900, glide: 400, tail: 50, wordFade: 200 } as const;
/** A big-emblem cue, for any slot: label is grow-in + hold, fold is glide + tail. */
export const BIG_CUE_MS = { label: BIG_EMBLEM_MS.appear + BIG_EMBLEM_MS.hold, fold: BIG_EMBLEM_MS.glide + BIG_EMBLEM_MS.tail } as const;
const NEXT_PHASE: Record<CuePhase, CuePhase | null> = { travel: "label", glow: null, label: "fold", fold: null };
export const REDUCED_FADE_MS = 200;

/** How long after the change the crown may still leave from where its old holder's plate was. */
const FRESH_SPOT_MS = 300;

interface MomentCueState {
  /** Every cue, waiting or running, in the order the game reported them. */
  cues: readonly MomentCue[];
}

export const useMomentCues = create<MomentCueState>(() => ({ cues: [] }));

/** Events already read, so a batch that comes round again plays nothing. */
const readEvents = new WeakSet<GameEvent>();
let lastId = 0;
let owners = 0;

export const cuePace = (preferences = usePreferencesStore.getState()) =>
  preferences.animationSpeedMultiplier * preferences.pacingMultipliers.effects;
const stillMomentMotion = () => usePreferencesStore.getState().vfxQuality === "minimal" || skipsDrawMotion();

export function useStillMomentMotion(): boolean {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const minimal = usePreferencesStore((state) => state.vfxQuality === "minimal");
  return reduced || minimal;
}
const isHidden = () => typeof document !== "undefined" && document.hidden;
const isGameOver = (state: { type: string } | null | undefined) => state?.type === "GameOver";

/** The one running cue that still owns its badge's paint, if any. */
function pendingCue(state: MomentCueState, slot: PlayerId | undefined): MomentCue | undefined {
  const cue = state.cues[0];
  if (cue?.running && cue.slot === slot && cue.phase !== "glow" && !cue.badgeOnly
    && !cue.arrived && !cue.foldInPlace && !cue.reducedFold && !stillMomentMotion()
    && typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.animate === "function") return cue;
}

/** A queued cue, flash or tail never owns the badge. Opacity alone follows this selection. */
export function pendingMomentBadge(state: MomentCueState, slot: PlayerId | undefined): Moment | undefined {
  return pendingCue(state, slot)?.moment;
}

/**
 * The local slim phase bar's layout claim for an arriving badge, kept separate from
 * the paint opacity above. `deferred` holds through travel and the regular label
 * hold: the badge takes no bar space yet. `reserved` starts at the first fold paint,
 * when real layout must account for it before the landing target is measured.
 */
export function deferredMomentBadge(state: MomentCueState, slot: PlayerId | undefined): Moment | undefined {
  const cue = pendingCue(state, slot);
  return cue && (cue.phase === "travel" || cue.phase === "label") ? cue.moment : undefined;
}

/** A pending badge whose real bar layout starts with the first fold paint. */
export function reservedMomentBadge(state: MomentCueState, slot: PlayerId | undefined): Moment | undefined {
  const cue = pendingCue(state, slot);
  return cue?.phase === "fold" ? cue.moment : undefined;
}

/** The cue whose first fold paint owns real bar space, or undefined. */
export function reservedMomentCueId(state: MomentCueState, slot: PlayerId | undefined): number | undefined {
  const cue = pendingCue(state, slot);
  return cue?.phase === "fold" ? cue.id : undefined;
}

export function usePendingMomentBadge(slot: PlayerId | undefined, moment: Moment): boolean {
  return useMomentCues((state) => pendingMomentBadge(state, slot) === moment);
}

/** Whether the arriving badge is deferred from this host's layout until its first fold paint. */
export function useDeferredMomentBadge(
  slot: PlayerId | undefined,
  moment: Moment,
  enabled = true,
): boolean {
  return useMomentCues((state) => enabled && deferredMomentBadge(state, slot) === moment);
}

/** A stationary fade may keep its label, but it no longer owns the badge. */
export function foldCueInPlace(id: number): void {
  const { cues } = useMomentCues.getState();
  const cue = cues[0];
  if (cue?.id !== id || !cue.running || cue.foldInPlace || cue.arrived) return;
  useMomentCues.setState({ cues: [{ ...cue, foldInPlace: true }, ...cues.slice(1)] });
}

/** Confirm a measured pocket, or fall back to the badge when a pocket or route is blocked. */
export function reportCuePocket(id: number, phase: CuePhase, ready: boolean): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running && other.phase === phase);
  if (!cue) return;
  if (!ready) {
    if (phase === "glow") finishCuePhase(id, phase);
    else useMomentCues.setState({ cues: cues.map((other) => other === cue
      ? { ...cue, phase: "glow", badgeOnly: true, armed: false } : other) });
  } else if ((phase === "label" || phase === "glow") && !cue.armed) {
    useMomentCues.setState({ cues: cues.map((other) => other === cue ? { ...cue, armed: true } : other) });
  }
}

/** The glide or fade has finished; only the fold tail remains. */
export function markCueArrived(id: number): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running && other.phase === "fold");
  if (!cue || cue.arrived) return;
  useMomentCues.setState({ cues: cues.map((other) => other === cue ? { ...cue, arrived: true } : other) });
}

function dropCues(drop: (cue: MomentCue) => boolean): void {
  const { cues } = useMomentCues.getState();
  const kept = cues.filter((cue) => !drop(cue));
  if (kept.length === cues.length) return;
  useMomentCues.setState({ cues: kept });
  startWaiting();
}

/** A browser-cancelled effect cannot advance or keep ownership of the badge. */
export function cancelCuePhase(id: number, phase: CuePhase): void {
  dropCues((cue) => cue.id === id && cue.running && cue.phase === phase);
}

function setPhase(id: number, phase: CuePhase): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running);
  if (!cue) return;
  const next = { ...cue, phase, armed: false, arrived: false, reducedFold: phase === "fold" && stillMomentMotion() };
  useMomentCues.setState({ cues: cues.map((other) => (other.id === id ? next : other)) });
  startWaiting();
}

/** A renderer may only advance the cue and phase it drew. */
export function finishCuePhase(id: number, phase: CuePhase): void {
  const cue = useMomentCues.getState().cues.find((other) => other.id === id && other.running && other.phase === phase);
  if (!cue) return;
  const next = NEXT_PHASE[cue.phase];
  if (next) setPhase(id, next);
  else dropCues((other) => other.id === id);
}

/** The art has nowhere to fly from or to: the label opens in place. */
export function skipCueTravel(id: number): void {
  const { cues } = useMomentCues.getState();
  if (!cues.some((cue) => cue.id === id && cue.running && cue.phase === "travel")) return;
  // Without a flight, the label grows in at the rest spot instead of treating the cue as travelled.
  useMomentCues.setState({ cues: cues.map((cue) => (cue.id === id ? { ...cue, from: undefined } : cue)) });
  setPhase(id, "label");
}

/** Where the art of a travelling cue takes off, or null when that place is gone. */
export function travelStart(cue: MomentCue): MomentSpot | null {
  if (!cue.from) return null;
  const fresh = performance.now() - cue.queuedAt <= FRESH_SPOT_MS
    && cue.from.viewWidth === window.innerWidth && cue.from.viewHeight === window.innerHeight;
  return (fresh ? cue.from.spot : null) ?? momentSpot(cue.from.seat, cue.moment);
}

type NewCue = Pick<MomentCue, "slot" | "moment" | "phase" | "from">;

/** Recheck running and waiting cues: ownership can change mid-label. */
function startWaiting(added: readonly NewCue[] = []): void {
  const { cues } = useMomentCues.getState();
  if (cues.length === 0 && added.length === 0) return;
  const state = useGameStore.getState().gameState;
  const isCurrent = (cue: NewCue) => state !== null && MOMENTS[cue.moment].holder(state) === cue.slot;
  const eligible = cues.every(isCurrent) ? cues : cues.filter(isCurrent);
  let next = eligible;
  if (added.length > 0) {
    const queuedAt = performance.now();
    const queued = added.flatMap((cue, index): MomentCue[] => isCurrent(cue) ? [{
      ...cue, id: ++lastId, running: false, queuedAt,
      badgeOnly: cue.phase === "glow" || eligible.length > 0 || index > 0,
    }] : []);
    if (queued.length > 0) next = [...eligible, ...queued];
  }
  const first = next[0];
  if (!first || first.running) {
    if (next !== cues) useMomentCues.setState({ cues: next });
    return;
  }
  const still = stillMomentMotion();
  const started: MomentCue = {
    ...first, running: true,
    phase: first.badgeOnly ? "glow" : still && first.phase === "travel" ? "label" : first.phase, armed: false, arrived: false,
    foldInPlace: still ? true : undefined,
  };
  useMomentCues.setState({ cues: next.map((cue) => cue === first ? started : cue) });
}

/** Stop everything at once and leave nothing behind. */
export function cancelMomentCues(): void {
  if (useMomentCues.getState().cues.length) useMomentCues.setState({ cues: [] });
}

/**
 * The seats that show no cue any more: whoever goes out with this update, by its
 * events or by the state it leads to, and whoever is out already. This is the one
 * place that decides when a closing plate stops taking cues.
 */
function closingSeats(events: readonly GameEvent[], after: GameState): Set<PlayerId> {
  const seats = new Set(after.players.filter((player) => player.is_eliminated).map((player) => player.id));
  for (const event of events) if (event.type === "PlayerLost") seats.add(event.data.player_id);
  return seats;
}

const endsGame = (events: readonly GameEvent[], after: GameState) =>
  isGameOver(after.waiting_for) || events.some((event) => event.type === "GameOver");

function clearClosingSeats(events: readonly GameEvent[], after: GameState): Set<PlayerId> {
  const closing = closingSeats(events, after);
  dropCues((cue) => closing.has(cue.slot));
  return closing;
}

/** An update starts to play, before its board is committed: labels of players it puts out go now. */
export function momentUpdateStarts(events: readonly GameEvent[], after: GameState): void {
  if (owners === 0) return;
  if (endsGame(events, after)) cancelMomentCues();
  else clearClosingSeats(events, after);
}

export interface MomentMove {
  event: GameEvent;
  slot: PlayerId;
  moment: Moment;
  /** Who had it before, when it changed hands. */
  from: PlayerId | null;
  /** The same player got it again. */
  again: boolean;
}

/**
 * What `events` did, one by one, from the designations `before` them.
 * `follows` is false when those events do not lead to `after`: the board was
 * replaced rather than played on. A spectator gets no other word of a takeback
 * than such a board; an ordinary update without events changes no designation.
 * An exact advanced receipt proves only the rows its own events name: with
 * `independent`, another designation may have changed on the board without
 * proving anything, while the board's absolute timestamp/turn must still grow.
 */
export function readMoments(
  before: GameState,
  events: readonly GameEvent[],
  after: GameState,
  independent = false,
): { moves: MomentMove[]; follows: boolean } {
  const view = { monarch: MOMENTS.monarch.holder(before), initiative: MOMENTS.initiative.holder(before) };
  const moves: MomentMove[] = [];
  for (const event of events) {
    if (event.type !== "MonarchChanged" && event.type !== "InitiativeTaken") continue;
    const moment = MOMENT_KINDS.find((kind) => MOMENTS[kind].event === event.type);
    if (!moment) continue;
    const slot = event.data.player_id;
    const again = view[moment] === slot;
    moves.push({ event, slot, moment, from: again ? null : view[moment], again });
    view[moment] = slot;
  }
  const proven = independent
    ? MOMENT_KINDS.filter((moment) => events.some((event) => event.type === MOMENTS[moment].event))
    : [];
  const rows = proven.length > 0 ? proven : MOMENT_KINDS;
  const follows = rows.every((moment) => view[moment] === MOMENTS[moment].holder(after))
    // Both only ever grow while a game is played on.
    && !(after.next_timestamp < before.next_timestamp) && !(after.turn_number < before.turn_number);
  return { moves, follows };
}

function handleCommit(next: GameStore, previous: GameStore): void {
  if (next.gameSessionGeneration !== previous.gameSessionGeneration || next.gameId !== previous.gameId
    || next.rewindCount !== previous.rewindCount
    || (next.pendingUndoId !== null && next.pendingUndoId !== previous.pendingUndoId)
    || (isGameOver(next.waitingFor) && !isGameOver(previous.waitingFor))
    || (!next.gameState && previous.gameState)) {
    cancelMomentCues();
    return;
  }
  const before = previous.gameState;
  const after = next.gameState;
  if (next.engineCommitEpoch === previous.engineCommitEpoch || !before || !after) return;
  const events = next.events === previous.events ? [] : next.events;
  const advance = next.advancedMoments;
  const { moves, follows } = readMoments(before, advance?.events ?? events, after, Boolean(advance));
  const presented = advance?.presented ?? next.presentedEvents;
  const announced = advance?.announced ?? next.announcedEvents;
  const canPresent = moves.length > 0 && next.lastCommittedSeq !== previous.lastCommittedSeq
    && next.eventsPresented && presented && announced && !isHidden() && cuePace() > 0
    && typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.animate === "function";
  let live: Set<GameEvent> | undefined;
  for (const { event } of moves) {
    if (canPresent && !readEvents.has(event) && presented.has(event) && announced.includes(event)) {
      (live ??= new Set()).add(event);
    }
    readEvents.add(event);
  }
  // The shown board already had these events (a P2P host with AI seats, an overtaken update): their cues are lost, as nobody knows who held what before.
  if (next.lastCommittedSeq === previous.lastCommittedSeq) return;
  if (!follows || endsGame(events, after)) {
    cancelMomentCues();
    return;
  }
  const closing = clearClosingSeats(events, after);

  const eligible = live;
  if (!eligible) {
    startWaiting();
    return;
  }
  // Quiet moves still tell us who held the badge before the moves that can play.
  const passedOver = new Map<Moment, PlayerId | null>();
  startWaiting(moves.flatMap(({ event, slot, moment, from, again }): NewCue[] => {
    const passed = passedOver.get(moment);
    const source = passed !== undefined ? passed : again ? slot : from;
    if (!eligible.has(event) || closing.has(slot) || MOMENTS[moment].holder(after) !== slot) {
      passedOver.set(moment, source);
      return [];
    }
    passedOver.delete(moment);
    const base = { slot, moment };
    if (source === slot) return [{ ...base, phase: "glow" }];
    if (source === null) return [{ ...base, phase: "label" }];
    // React has not drawn the new board yet, so a plate that closes with it can still be measured.
    return [{ ...base, phase: "travel", from: {
      seat: source, spot: momentSpot(source, moment), viewWidth: window.innerWidth, viewHeight: window.innerHeight,
    } }];
  }));
}

/** Give the badge back immediately and stop any large emblem from moving. */
function stopMomentMotion(): void {
  const cue = useMomentCues.getState().cues[0];
  if (!cue?.running || cue.arrived || cue.badgeOnly || cue.phase === "glow") return;
  if (cue.phase === "fold") {
    if (!cue.reducedFold) useMomentCues.setState(({ cues }) => ({
      cues: [{ ...cue, reducedFold: true, foldInPlace: true }, ...cues.slice(1)],
    }));
  } else {
    foldCueInPlace(cue.id);
    if (cue.phase === "travel") skipCueTravel(cue.id);
  }
}

/** Start reading committed updates. The returned function stops every cue and the reading. */
export function startMomentCues(): () => void {
  owners += 1;
  const stops = [
    useGameStore.subscribe(handleCommit),
    useAnimationStore.subscribe((next, previous) => {
      if (next.presentationCancellationGeneration !== previous.presentationCancellationGeneration
        || next.abandonedSnapshotSeq !== previous.abandonedSnapshotSeq) cancelMomentCues();
    }),
    usePreferencesStore.subscribe((next, previous) => {
      if (cuePace(next) <= 0 && cuePace(previous) > 0) cancelMomentCues();
      else if (next.vfxQuality === "minimal" && previous.vfxQuality !== "minimal") stopMomentMotion();
    }),
    subscribeDrawMotion(() => {
      if (skipsDrawMotion()) stopMomentMotion();
    }),
  ];
  const onVisibility = () => {
    if (isHidden()) cancelMomentCues();
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    owners -= 1;
    for (const stop of stops) stop();
    document.removeEventListener("visibilitychange", onVisibility);
    cancelMomentCues();
  };
}
