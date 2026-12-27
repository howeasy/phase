import { createContext, useContext, useLayoutEffect, type RefObject } from "react";
import { create } from "zustand";

import type { GameEvent, GameState, PlayerId } from "../adapter/types.ts";
import { momentSpot, type MomentSpot } from "../components/hud/momentPlacement.ts";
import { useAnimationStore } from "../stores/animationStore.ts";
import { type GameStore, useGameStore } from "../stores/gameStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { skipsDrawMotion, subscribeDrawMotion } from "./cardFlightTiming.ts";
import { MOMENT_KINDS, MOMENTS, type Moment } from "./momentTable.ts";

export type { Moment } from "./momentTable.ts";

/**
 * Badges show the committed game state. Only live changes play a cue, and the
 * game never waits for one. All seats share one queue through the glide and tail.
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
  from?: { seat: PlayerId; spot: MomentSpot | null };
  /** Playback started after the label or glow was placed. */
  armed?: boolean;
  /** The fold reached its badge handoff. */
  arrived?: boolean;
  /** A reduced-motion fold fades in place and hands off when the fade finishes. */
  reducedFold?: boolean;
  /** A deferred or space-limited cue can only flash. Remember how it began for dialog coalescing. */
  queuedPhase?: CuePhase;
  /** The engine reported a same-holder initiative event, not a net-zero transfer. */
  retake?: true;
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
  held: boolean;
}

export const useMomentCues = create<MomentCueState>(() => ({ cues: [], held: false }));

/** Events already read, so a batch that comes round again plays nothing. */
const readEvents = new WeakSet<GameEvent>();
let lastId = 0;
let owners = 0;

/** How long after the last dialog closes before held cues play. */
export const DIALOG_SETTLE_MS = 250;

let openDialogs = 0;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let closeAt = 0;
const cueHeld = () => openDialogs > 0 || settleTimer !== null;
// A discarded first leg can still define the start of a held chain, but cannot draw.
const discardedOrigins = new Map<Moment, { holder: PlayerId | null; queued: boolean }>();

export const CueCoverSuppressed = createContext(false);
const covers = new Map<RefObject<Element | null>, () => void>();
let inertObserver: MutationObserver | null = null;

/** Presence and peek come from the surface, and answered state from DialogHost.
 *  One observer also covers inert ancestors outside of that host. */
export function useMomentCueDialog(open: boolean, ref: RefObject<Element | null>): void {
  const suppressed = useContext(CueCoverSuppressed);
  useLayoutEffect(() => {
    if (!open || suppressed) return;
    let release: (() => void) | undefined;
    const sync = () => {
      if (ref.current?.closest("[inert]")) { release?.(); release = undefined; }
      else release ??= holdMomentCues();
    };
    sync();
    covers.set(ref, sync);
    if (!inertObserver) {
      inertObserver = new MutationObserver((records) => {
        for (const [surface, update] of covers) {
          if (records.some(({ target }) => target.contains(surface.current))) update();
        }
      });
      inertObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["inert"], subtree: true });
    }
    return () => {
      covers.delete(ref);
      release?.();
      if (!covers.size) { inertObserver?.disconnect(); inertObserver = null; }
    };
  }, [open, ref, suppressed]);
}

const cuePace = () => usePreferencesStore.getState().animationSpeedMultiplier;
const isHidden = () => typeof document !== "undefined" && document.hidden;
const isGameOver = (state: { type: string } | null | undefined) => state?.type === "GameOver";

/** Confirm a measured pocket, or fall back to the badge when a pocket or route is blocked. */
export function reportCuePocket(id: number, phase: CuePhase, ready: boolean): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running && other.phase === phase);
  if (!cue) return;
  if (!ready) {
    if (phase === "glow") finishCuePhase(id, phase);
    else useMomentCues.setState({ cues: cues.map((other) => other === cue
      ? { ...cue, phase: "glow", queuedPhase: cue.queuedPhase ?? phase, armed: false } : other) });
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

/** Unfinished cues wait again from their first phase. A landed cue ends its tail. */
function pauseRunningCues(): void {
  const { cues } = useMomentCues.getState();
  if (!cues.some((cue) => cue.running)) return;
  const first = (cue: MomentCue): CuePhase => {
    if (cue.queuedPhase) return cue.queuedPhase;
    if (cue.from) return "travel";
    return cue.phase === "glow" ? "glow" : "label";
  };
  useMomentCues.setState({ cues: cues.flatMap((cue) => {
    if (!cue.running) return [cue];
    if (cue.arrived) return [];
    return [{ ...cue, running: false, phase: first(cue), armed: false }];
  }) });
}

function dropCues(drop: (cue: MomentCue) => boolean): void {
  const { cues } = useMomentCues.getState();
  const kept = cues.filter((cue) => !drop(cue));
  if (kept.length === cues.length) return;
  useMomentCues.setState({ cues: kept });
  startWaiting();
}

function setPhase(id: number, phase: CuePhase): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running);
  if (!cue) return;
  const next = { ...cue, phase, armed: false, arrived: false, reducedFold: phase === "fold" && skipsDrawMotion() };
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
  const fresh = performance.now() - cue.queuedAt <= FRESH_SPOT_MS;
  return (fresh ? cue.from.spot : null) ?? momentSpot(cue.from.seat, cue.moment);
}

type NewCue = Pick<MomentCue, "slot" | "moment" | "phase" | "from" | "retake">;

/**
 * Play only presentation events admitted at commit, while uncovered and still
 * true of the board. Check running cues too: ownership can change mid-label.
 * Held cues retain their transfer chain until the last cover closes.
 */
function startWaiting(added: readonly NewCue[] = []): void {
  const { cues } = useMomentCues.getState();
  if (cues.length === 0 && added.length === 0) return;
  const held = cueHeld();
  const state = useGameStore.getState().gameState;
  const isCurrent = (cue: NewCue) => state !== null && MOMENTS[cue.moment].holder(state) === cue.slot;
  const eligible = held || cues.every(isCurrent) ? cues : cues.filter(isCurrent);
  let next = eligible;
  if (added.length > 0) {
    const queuedAt = performance.now();
    const queued = added.flatMap((cue, index): MomentCue[] => held || isCurrent(cue) ? [{
      ...cue, id: ++lastId, running: false, queuedAt,
      queuedPhase: !held && (eligible.length > 0 || index > 0) ? cue.phase : undefined,
    }] : []);
    if (queued.length > 0) next = [...eligible, ...queued];
  }
  const first = next[0];
  if (held || !first || first.running) {
    if (next !== cues) useMomentCues.setState({ cues: next });
    return;
  }
  const still = first.phase === "travel" && skipsDrawMotion();
  const started: MomentCue = {
    ...first, running: true,
    phase: first.queuedPhase ? "glow" : still ? "label" : first.phase, armed: false, arrived: false,
  };
  useMomentCues.setState({ cues: next.map((cue) => cue === first ? started
    : !cue.queuedPhase ? { ...cue, queuedPhase: cue.phase } : cue) });
}

/** Stop everything at once and leave nothing behind. */
export function cancelMomentCues(): void {
  discardedOrigins.clear();
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  const { cues, held } = useMomentCues.getState();
  if (cues.length > 0 || held !== cueHeld()) {
    useMomentCues.setState({ cues: [], held: cueHeld() });
  }
}

function cueOrigin(cue: MomentCue) {
  return {
    holder: cue.from?.seat ?? ((cue.queuedPhase ?? cue.phase) === "glow" ? cue.slot : null),
    queued: cue.queuedPhase !== undefined,
  };
}

function mergeHolderCues(first: MomentCue, last: MomentCue, group: readonly MomentCue[]): MomentCue | null {
  const { holder: before, queued } = discardedOrigins.get(first.moment) ?? cueOrigin(first);
  if (before === last.slot) {
    // A round trip is not itself a retake, but doesn't erase a distinct
    // retake the engine actually reported for the current holder.
    return group.find((cue) => cue.retake && cue.slot === before) ?? null;
  }
  const phase = before === null ? "label" : "travel";
  return { ...last, phase, retake: undefined, queuedPhase: queued ? phase : undefined,
    from: before === null ? undefined : { seat: before, spot: null } };
}

function releaseHeldCues(): void {
  settleTimer = null;
  useMomentCues.setState({ held: false });
  const { cues } = useMomentCues.getState();
  const groups = new Map<Moment, MomentCue[]>();
  for (const cue of cues) {
    if (cue.running) continue;
    const group = groups.get(cue.moment) ?? [];
    group.push(cue);
    groups.set(cue.moment, group);
  }
  const coalesced = new Map<number, MomentCue | null>();
  for (const group of groups.values()) {
    for (const cue of group) coalesced.set(cue.id, null);
    const first = group[0];
    const last = group.at(-1);
    if (first && last) coalesced.set(first.id, mergeHolderCues(first, last, group));
  }
  discardedOrigins.clear();
  const remaining = cues.flatMap((cue) => {
    if (cue.running) return [cue];
    const kept = coalesced.get(cue.id);
    if (!kept) return [];
    return [{ ...kept, queuedAt: closeAt, armed: false }];
  });
  useMomentCues.setState({ cues: remaining });
  startWaiting();
}

/** Acquire one open-dialog hold. Release it once; safe to call twice. */
export function holdMomentCues(): () => void {
  if (++openDialogs === 1) {
    if (settleTimer !== null) { clearTimeout(settleTimer); settleTimer = null; }
    pauseRunningCues();
    if (!useMomentCues.getState().held) useMomentCues.setState({ held: true });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--openDialogs > 0) return;
    closeAt = performance.now();
    settleTimer = setTimeout(releaseHeldCues, DIALOG_SETTLE_MS);
  };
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
  if (closing.size > 0 && cueHeld()) {
    const seen = new Set<Moment>();
    for (const cue of useMomentCues.getState().cues) {
      if (seen.has(cue.moment) || discardedOrigins.has(cue.moment)) continue;
      seen.add(cue.moment);
      if (closing.has(cue.slot)) discardedOrigins.set(cue.moment, cueOrigin(cue));
    }
  }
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
 */
export function readMoments(
  before: GameState,
  events: readonly GameEvent[],
  after: GameState,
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
  const follows = MOMENT_KINDS.every((moment) => view[moment] === MOMENTS[moment].holder(after))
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
  const { moves, follows } = readMoments(before, events, after);
  const unread = moves.filter(({ event }) => !readEvents.has(event));
  for (const { event } of moves) readEvents.add(event);
  // The shown board already had these events (a P2P host with AI seats, an overtaken update): their cues are lost, as nobody knows who held what before.
  if (next.lastCommittedSeq === previous.lastCommittedSeq) return;
  if (!follows || endsGame(events, after)) {
    cancelMomentCues();
    return;
  }
  const closing = clearClosingSeats(events, after);

  // Read all events above for continuity, but only admit presented events to
  // the queue. A later commit cannot revoke that receipt while a dialog holds it.
  const { announcedEvents, presentedEvents } = next;
  const live = next.eventsPresented && presentedEvents && announcedEvents && !isHidden() && cuePace() > 0
    ? unread.filter(({ event }) => presentedEvents.has(event) && announcedEvents.includes(event))
    : [];
  if (live.length === 0) {
    startWaiting();
    return;
  }
  // A move to a player who goes out in the same update is not shown: the next one starts where the last shown holder was.
  const passedOver = new Map<Moment, PlayerId | null>();
  startWaiting(live.flatMap(({ slot, moment, from, again }): NewCue[] => {
    const source = passedOver.has(moment) ? passedOver.get(moment)! : from;
    if (closing.has(slot)) {
      passedOver.set(moment, again && !passedOver.has(moment) ? slot : source);
      return [];
    }
    passedOver.delete(moment);
    const base = { slot, moment };
    if (again || source === slot) return [{
      ...base, phase: "glow", retake: again && moment === "initiative" ? true : undefined,
    }];
    if (source === null) return [{ ...base, phase: "label" }];
    // React has not drawn the new board yet, so a plate that closes with it can still be measured.
    return [{ ...base, phase: "travel", from: { seat: source, spot: momentSpot(source, moment) } }];
  }));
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
      if (next.animationSpeedMultiplier <= 0 && previous.animationSpeedMultiplier > 0) cancelMomentCues();
    }),
    subscribeDrawMotion(() => {
      if (!skipsDrawMotion()) return;
      for (const cue of useMomentCues.getState().cues) {
        if (!cue.running) continue;
        if (cue.phase === "travel") {
          skipCueTravel(cue.id);
        } else if (cue.phase === "fold" && !cue.arrived && !cue.reducedFold) {
          const next = { ...cue, reducedFold: true };
          useMomentCues.setState(({ cues }) => ({ cues: cues.map((other) => other.id === cue.id ? next : other) }));
        }
      }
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
