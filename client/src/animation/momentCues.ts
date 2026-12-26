import { useLayoutEffect, type RefObject } from "react";
import { create } from "zustand";

import type { DayNight, GameEvent, GameState, PlayerId } from "../adapter/types.ts";
import { momentSpot, type MomentSpot } from "../components/hud/momentPlacement.ts";
import { useAnimationStore } from "../stores/animationStore.ts";
import { type GameStore, useGameStore } from "../stores/gameStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { skipsDrawMotion, subscribeDrawMotion } from "./cardFlightTiming.ts";
import {
  advanceMomentView, MOMENT_KINDS, MOMENTS, sameHomeBadge, type CueSlot, type Moment, type MomentRead, type MomentView,
} from "./momentTable.ts";

export type { CueSlot, Moment, SeatMoment } from "./momentTable.ts";

/**
 * The one owner of the short cues for every moment in `MOMENTS`. The badges and
 * the night background settle to the committed game state. Only live changes
 * play a cue, and nothing in the game waits for a cue.
 *
 * Every cue — every seat's and the table's — plays strictly one after another
 * through one queue, including each cue's glide and tail, so two never overlap.
 */

/** `travel`: the art flies to its new holder. `flip`: the day/night badge turns.
 *  `glow`: the badge lights up, no label. `label`: the label shows. `fold`: it closes into the badge. */
export type CuePhase = "travel" | "flip" | "glow" | "label" | "fold";

export interface MomentCue {
  id: number;
  slot: CueSlot;
  moment: Moment;
  /** The phase it is in, or starts with while it still waits. */
  phase: CuePhase;
  running: boolean;
  queuedAt: number;
  /** The current run, renewed when a held cue plays again. */
  run?: { startedAt: number };
  /** The holder the art leaves, and where it was when the change was committed. */
  from?: { seat: PlayerId; spot: MomentSpot | null };
  /** Whether the day/night badge showed the other face before. */
  turnsOver?: boolean;
  /** The day/night before this table cue. */
  previous?: DayNight | null;
  /** Playback started after the label or glow was placed. */
  armed?: boolean;
  /** Label playback to resume when its resting pocket clears again. */
  labelLeftMs?: number;
  /** The fold reached its badge handoff. */
  arrived?: boolean;
  /** A reduced-motion fold fades in place and hands off when the fade finishes. */
  reducedFold?: boolean;
  /** This badge was already revealed, by an earlier handoff or the wait limit. */
  keepBadgeWhileQueued?: boolean;
  /** The Ring's level this cue reached in the update's event order. */
  level?: number;
  /** The home badge is new to its seat, so it is hidden until this cue lands. */
  badgeNew?: boolean;
}

/** The short phases' lengths at speed 1, from the approved mock-up. */
export const CUE_PHASE_MS = { travel: 560, flip: 320, glow: 900 } as const;
/** The big emblem's own timings at speed 1. */
export const BIG_EMBLEM_MS = { appear: 220, hold: 900, glide: 400, tail: 50, wordFade: 200 } as const;
/** A big-emblem cue, for any slot: label is grow-in + hold, fold is glide + tail. */
export const BIG_CUE_MS = { label: BIG_EMBLEM_MS.appear + BIG_EMBLEM_MS.hold, fold: BIG_EMBLEM_MS.glide + BIG_EMBLEM_MS.tail } as const;
const NEXT_PHASE: Record<CuePhase, CuePhase | null> = { travel: "label", flip: "label", glow: null, label: "fold", fold: null };

/** How long the night background takes to come or go, and any fade under reduced motion. */
export const NIGHT_FADE_MS = 1_200;
export const REDUCED_FADE_MS = 200;

/** How long after the change the crown may still leave from where its old holder's plate was. */
const FRESH_SPOT_MS = 300;
/** Badge visibility and the playback slot each have a wall-clock wait limit. */
const CUE_WAIT_LIMIT_MS = 2_000;

interface MomentCueState {
  /** Every cue, waiting or running, in the order the game reported them. */
  cues: readonly MomentCue[];
  /** The live nightfall or daybreak that is fading, a new object each time. Null: the night background is simply there or gone. */
  nightFade: { ms: number } | null;
  /** A running phone opponent cue may ask the stack to clear its fixed rest spot. */
  stackClearance: { id: number; top: number } | null;
}

export const useMomentCues = create<MomentCueState>(() => ({ cues: [], nightFade: null, stackClearance: null }));

export function setMomentStackClearance(id: number, top: number | null): void {
  const { stackClearance } = useMomentCues.getState();
  if (top === null) {
    if (stackClearance?.id === id) useMomentCues.setState({ stackClearance: null });
  } else if (stackClearance?.id !== id || stackClearance.top !== top) {
    useMomentCues.setState({ stackClearance: { id, top } });
  }
}

export function useTableMomentCue(): MomentCue | undefined {
  return useMomentCues((state) => state.cues.find((cue) => cue.slot === "table"));
}

export function tableMomentFace(cue: MomentCue | undefined, committed: DayNight | null): DayNight | null {
  if (!cue) return committed;
  if (!cue.running) return cue.previous ?? (cue.keepBadgeWhileQueued ? committed : null);
  return cue.moment === "day" ? "Day" : "Night";
}

interface Clock {
  timer: ReturnType<typeof setTimeout>;
  since: number;
  /** What is left of the phase, at speed 1. */
  leftMs: number;
  pace: number;
  /** When the emblem lands, for a seat's fold tail. */
  arrival?: { timer: ReturnType<typeof setTimeout>; since: number; leftMs: number };
}

const clocks = new Map<number, Clock>();
const badgeTimers = new Map<number, ReturnType<typeof setTimeout>>();
let pocketWait: { id: number; timer: ReturnType<typeof setTimeout> } | null = null;
/** Events already read, so a batch that comes round again plays nothing. */
const readEvents = new WeakSet<GameEvent>();
/** The night background's clock. Cue ids start at 1. */
const NIGHT_FADE_ID = 0;
let lastId = 0;
let owners = 0;

/** How long after the last dialog closes before held cues play. */
export const DIALOG_SETTLE_MS = 250;

let openDialogs = 0;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let closeAt = 0;
const useCueHold = create<{ held: boolean }>(() => ({ held: false }));

function syncHeld(): void {
  const next = openDialogs > 0 || settleTimer !== null;
  if (useCueHold.getState().held !== next) useCueHold.setState({ held: next });
}

/** Whether an open dialog or its 250 ms settle currently holds the cues. */
export function useMomentCueHeld(): boolean {
  return useCueHold((state) => state.held);
}

/** Report a dialog as open until it unmounts, exits, is peeked away, or becomes inert. */
export function useMomentCueDialog(open: boolean, ref: RefObject<Element | null>): void {
  useLayoutEffect(() => {
    if (!open) return;
    let release: (() => void) | null = null;
    const check = () => {
      if (ref.current?.closest("[inert]")) { release?.(); release = null; }
      else release ??= holdMomentCues();
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["inert"], subtree: true });
    return () => { observer.disconnect(); release?.(); };
  }, [open, ref]);
}

const cuePace = () => usePreferencesStore.getState().animationSpeedMultiplier;
const isHidden = () => typeof document !== "undefined" && document.hidden;
const isGameOver = (state: { type: string } | null | undefined) => state?.type === "GameOver";

function stopClock(id: number): void {
  if (pocketWait?.id === id) {
    clearTimeout(pocketWait.timer);
    pocketWait = null;
  }
  const clock = clocks.get(id);
  if (!clock) return;
  clearTimeout(clock.timer);
  if (clock.arrival) clearTimeout(clock.arrival.timer);
  clocks.delete(id);
}

function stopBadgeTimer(id: number): void {
  clearTimeout(badgeTimers.get(id));
  badgeTimers.delete(id);
}

function watchBadge(cue: MomentCue): void {
  if (!hidesNewBadge(cue) || cue.keepBadgeWhileQueued || badgeTimers.has(cue.id)) return;
  badgeTimers.set(cue.id, setTimeout(() => {
    badgeTimers.delete(cue.id);
    const { cues } = useMomentCues.getState();
    // A running cue with a clear pocket owns its badge until handoff.
    const waiting = (other: MomentCue) => !other.arrived && !other.keepBadgeWhileQueued
      && (!other.running || pocketWait?.id === other.id);
    if (!cues.some((other) => other.id === cue.id && waiting(other))) return;
    useMomentCues.setState({ cues: cues.map((other) => sameHomeBadge(other, cue) && hidesNewBadge(other) && waiting(other)
      ? { ...other, keepBadgeWhileQueued: true } : other) });
  }, CUE_WAIT_LIMIT_MS));
}

function watchPocket(id: number): void {
  if (pocketWait?.id === id) return;
  pocketWait = { id, timer: setTimeout(() => {
    pocketWait = null;
    dropCues((cue) => cue.id === id && cue.running);
  }, CUE_WAIT_LIMIT_MS) };
}

/** A flight can wait for its destination both before launch and during flight. */
export function reportCueTravelPocket(id: number, ready: boolean): void {
  if (!useMomentCues.getState().cues.some((cue) => cue.id === id && cue.running && cue.phase === "travel")) return;
  if (ready) stopClock(id);
  else watchPocket(id);
}

/** The glide or fade has finished: reveal the badge for the fold tail. */
function markArrived(id: number): void {
  const clock = clocks.get(id);
  if (clock) clock.arrival = undefined;
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running && other.phase === "fold");
  if (!cue || cue.arrived) return;
  stopBadgeTimer(id);
  useMomentCues.setState({ cues: cues.map((other) => {
    if (other.id === id) return { ...other, arrived: true };
    if (!other.running && sameHomeBadge(other, cue)) {
      return { ...other, keepBadgeWhileQueued: true };
    }
    return other;
  }) });
}

function startClock(id: number, leftMs: number, arrivalMs?: number): void {
  stopClock(id);
  const pace = cuePace();
  const now = performance.now();
  const clock: Clock = { timer: setTimeout(() => endPhase(id), leftMs * pace), since: now, leftMs, pace };
  if (arrivalMs !== undefined) {
    clock.arrival = { timer: setTimeout(() => markArrived(id), arrivalMs * pace), since: now, leftMs: arrivalMs };
  }
  clocks.set(id, clock);
}

/** Placement and the incoming flight are advanced by the layer that draws them. */
function armPhaseClock(cue: MomentCue): void {
  if (cue.phase === "label" || cue.phase === "travel" || cue.phase === "glow") {
    stopClock(cue.id);
    watchPocket(cue.id);
    return;
  }
  if (cue.phase === "fold") {
    const arrival = cue.reducedFold ? REDUCED_FADE_MS : BIG_EMBLEM_MS.glide;
    startClock(cue.id, arrival + BIG_EMBLEM_MS.tail, arrival);
    return;
  }
  startClock(cue.id, CUE_PHASE_MS[cue.phase]);
}

/** How much of cue `id`'s phase is left at speed 1; null when it has no clock. */
export function cuePhaseLeftMs(id: number): number | null {
  const clock = clocks.get(id);
  if (!clock) return null;
  return Math.max(0, clock.leftMs - (performance.now() - clock.since) / clock.pace);
}

/** Unfinished cues wait again from their first phase. A landed cue ends its tail. */
function pauseRunningCues(): void {
  const { cues } = useMomentCues.getState();
  const running = cues.filter((cue) => cue.running);
  if (running.length === 0) return;
  for (const cue of running) stopClock(cue.id);
  if (running.some((cue) => cue.slot === "table" && !cue.arrived)) {
    stopClock(NIGHT_FADE_ID);
    useMomentCues.setState({ nightFade: null });
  }
  const first = (cue: MomentCue): CuePhase => {
    if (cue.slot === "table") return "flip";
    if (cue.from) return "travel";
    return cue.phase === "glow" ? "glow" : "label";
  };
  useMomentCues.setState({ cues: cues.flatMap((cue) => {
    if (!cue.running) return [cue];
    if (cue.arrived) return [];
    const waiting = { ...cue, running: false, phase: first(cue), armed: false, labelLeftMs: undefined };
    watchBadge(waiting);
    return [waiting];
  }) });
}

/** Whether this cue hides a newly gained badge while it waits and plays. */
export function hidesNewBadge(cue: Pick<MomentCue, "moment" | "phase" | "badgeNew">): boolean {
  return cue.badgeNew !== false
    && MOMENTS[cue.moment].home !== null && cue.phase !== "glow"
    && (cue.phase !== "flip" || cue.badgeNew === true);
}

function dropCues(drop: (cue: MomentCue) => boolean): void {
  const { cues } = useMomentCues.getState();
  const kept = cues.filter((cue) => !drop(cue));
  if (kept.length === cues.length) return;
  const dropped = cues.filter((cue) => !kept.includes(cue));
  for (const cue of dropped) {
    stopClock(cue.id);
    stopBadgeTimer(cue.id);
  }
  // Dropping a hiding cue shows its badge; the cues queued behind it for that badge must not hide it again.
  const revealed = dropped.filter((cue) => !cue.arrived && hidesNewBadge(cue));
  const next = revealed.length === 0 ? kept : kept.map((cue) => !cue.running && !cue.keepBadgeWhileQueued
    && revealed.some((other) => sameHomeBadge(other, cue)) ? { ...cue, keepBadgeWhileQueued: true } : cue);
  useMomentCues.setState({ cues: next });
  startWaiting();
}

function setPhase(id: number, phase: CuePhase): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running);
  if (!cue) return;
  const next = { ...cue, phase, armed: false, arrived: false, reducedFold: phase === "fold" && skipsDrawMotion() };
  armPhaseClock(next);
  useMomentCues.setState({ cues: cues.map((other) => (other.id === id ? next : other)) });
  startWaiting();
}

/** End the phase cue `id` is in. An id that is gone does nothing, so a late caller never touches a newer cue. */
function endPhase(id: number): void {
  if (id === NIGHT_FADE_ID) {
    stopClock(id);
    useMomentCues.setState({ nightFade: null });
    return;
  }
  const cue = useMomentCues.getState().cues.find((other) => other.id === id && other.running);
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

/** Hand off to the label after the incoming flight has painted its destination. */
export function finishCueTravel(id: number): void {
  if (useMomentCues.getState().cues.some((cue) => cue.id === id && cue.running && cue.phase === "travel")) {
    setPhase(id, "label");
  }
}

function startPlacedCue(id: number, phase: "label" | "glow", duration: number): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running && other.phase === phase);
  if (!cue || cue.armed) return;
  startClock(id, phase === "label" ? cue.labelLeftMs ?? duration : duration);
  useMomentCues.setState({ cues: cues.map((other) => (other.id === id ? { ...other, armed: true } : other)) });
}

/** Start the label clock once the big emblem can be drawn. */
export function placeCueLabel(id: number): void {
  startPlacedCue(id, "label", BIG_CUE_MS.label);
}

/** Keep a label on hold if its resting pocket closes during playback. */
export function pauseCueLabel(id: number): void {
  const { cues } = useMomentCues.getState();
  const cue = cues.find((other) => other.id === id && other.running && other.phase === "label" && other.armed);
  if (!cue) return;
  const labelLeftMs = cuePhaseLeftMs(id) ?? BIG_CUE_MS.label;
  stopClock(id);
  watchPocket(id);
  useMomentCues.setState({ cues: cues.map((other) => other.id === id ? { ...cue, armed: false, labelLeftMs } : other) });
}

/** Start the glow clock once the badge can be drawn. */
export function placeCueGlow(id: number): void {
  startPlacedCue(id, "glow", CUE_PHASE_MS.glow);
}

/** Where the art of a travelling cue takes off, or null when that place is gone. */
export function travelStart(cue: MomentCue): MomentSpot | null {
  if (!cue.from) return null;
  const fresh = performance.now() - cue.queuedAt <= FRESH_SPOT_MS;
  return (fresh ? cue.from.spot : null) ?? momentSpot(cue.from.seat, cue.moment);
}

/**
 * Start the next cue when nothing is running. Every slot, the table's included,
 * shares one queue (including each cue's glide and tail), so two never overlap.
 * The night fade starts when the table's cue reaches the front, not before.
 */
export function startWaiting(): void {
  if (useCueHold.getState().held) return;
  const { cues } = useMomentCues.getState();
  if (cues.some((cue) => cue.running)) return;
  const first = cues[0];
  if (!first) return;
  const reduced = skipsDrawMotion();
  const still = reduced && (first.phase === "travel" || first.phase === "flip");
  const started: MomentCue = {
    ...first, running: true, run: { startedAt: performance.now() },
    phase: still ? "label" : first.phase, armed: false, arrived: false,
  };
  const next = cues.map((cue) => cue === first ? started : cue);
  const table = started.slot === "table";
  const ms = reduced ? REDUCED_FADE_MS : NIGHT_FADE_MS;
  armPhaseClock(started);
  if (table) startClock(NIGHT_FADE_ID, ms);
  useMomentCues.setState(table ? { cues: next, nightFade: { ms } } : { cues: next });
}

type NewCue = Pick<MomentCue, "slot" | "moment" | "phase" | "from" | "turnsOver" | "previous" | "level" | "badgeNew">;

function queueCues(added: NewCue[]): void {
  if (added.length === 0) return;
  const queuedAt = performance.now();
  const { cues } = useMomentCues.getState();
  const queued = added.map((cue): MomentCue => ({
    ...cue, id: ++lastId, running: false, queuedAt,
    keepBadgeWhileQueued: cues.some((other) => (other.arrived || other.keepBadgeWhileQueued) && sameHomeBadge(other, cue)),
  }));
  for (const cue of queued) watchBadge(cue);
  useMomentCues.setState({ cues: [...cues, ...queued] });
  startWaiting();
}

/** Stop everything at once and leave nothing behind. */
export function cancelMomentCues(): void {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  for (const id of [...clocks.keys()]) stopClock(id);
  if (pocketWait) stopClock(pocketWait.id);
  for (const id of badgeTimers.keys()) stopBadgeTimer(id);
  const { cues, nightFade, stackClearance } = useMomentCues.getState();
  if (cues.length > 0 || nightFade || stackClearance) {
    useMomentCues.setState({ cues: [], nightFade: null, stackClearance: null });
  }
  syncHeld();
}

function mergeHolderCues(first: MomentCue, last: MomentCue, state: GameState): MomentCue | null {
  const spec = MOMENTS[last.moment];
  const holder = spec.holder?.(state) ?? null;
  const before = first.from?.seat ?? (first.phase === "glow" ? first.slot as PlayerId : null);
  if (holder !== last.slot || before === holder) return null;
  return { ...last, phase: before === null ? "label" : "travel", from: before === null ? undefined : { seat: before, spot: null } };
}

function releaseHeldCues(): void {
  settleTimer = null;
  syncHeld();
  const state = useGameStore.getState().gameState;
  if (!state) return;
  const { cues } = useMomentCues.getState();
  const groups = new Map<Moment, MomentCue[]>();
  for (const cue of cues) {
    if (cue.running || !MOMENTS[cue.moment].holder) continue;
    const group = groups.get(cue.moment) ?? [];
    group.push(cue);
    groups.set(cue.moment, group);
  }
  const coalesced = new Map<number, MomentCue | null>();
  for (const group of groups.values()) {
    for (const cue of group) coalesced.set(cue.id, null);
    const [first] = group;
    coalesced.set(first.id, mergeHolderCues(first, group[group.length - 1], state));
  }
  const remaining = cues.flatMap((cue) => {
    if (cue.running) return [cue];
    const spec = MOMENTS[cue.moment];
    const kept = coalesced.has(cue.id) ? coalesced.get(cue.id) : cue;
    if (!kept || (spec.holder && !spec.holds(state, kept.slot, kept.moment))) return [];
    return [{ ...kept, queuedAt: closeAt, armed: false }];
  });
  const ids = new Set(remaining.map((cue) => cue.id));
  for (const cue of cues) if (!ids.has(cue.id)) stopBadgeTimer(cue.id);
  useMomentCues.setState({ cues: remaining });
  startWaiting();
}

/** Acquire one open-dialog hold. Release it once; safe to call twice. */
export function holdMomentCues(): () => void {
  if (++openDialogs === 1) {
    if (settleTimer !== null) { clearTimeout(settleTimer); settleTimer = null; }
    pauseRunningCues();
    syncHeld();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--openDialogs > 0) return;
    closeAt = performance.now();
    settleTimer = setTimeout(releaseHeldCues, DIALOG_SETTLE_MS);
    syncHeld();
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
  dropCues((cue) => cue.slot !== "table" && closing.has(cue.slot));
  return closing;
}

/** A replacement snapshot can roll back a cue without changing the turn or timestamp. */
function sameOneShotState(before: GameState, after: GameState): boolean {
  const stories = before.enduring_story ?? [];
  const nextStories = after.enduring_story ?? [];
  if (stories.length !== nextStories.length || !stories.every((seat) => nextStories.includes(seat))) return false;

  const priorPlayers = new Map(before.players.map((player) => [player.id, player]));
  const seats = new Set([...priorPlayers.keys(), ...after.players.map((player) => player.id)]);
  const nextPlayers = new Map(after.players.map((player) => [player.id, player]));
  for (const seat of seats) {
    if ((priorPlayers.get(seat)?.speed ?? 0) !== (nextPlayers.get(seat)?.speed ?? 0)) return false;
    if ((before.ring_level?.[String(seat)] ?? 0) !== (after.ring_level?.[String(seat)] ?? 0)) return false;
    const dungeon = before.dungeon_progress?.[String(seat)];
    const nextDungeon = after.dungeon_progress?.[String(seat)];
    const completed = dungeon?.completed ?? [];
    const nextCompleted = nextDungeon?.completed ?? [];
    if ((dungeon?.current_dungeon ?? null) !== (nextDungeon?.current_dungeon ?? null)
      || (dungeon?.current_room ?? 0) !== (nextDungeon?.current_room ?? 0)
      || completed.length !== nextCompleted.length
      || !completed.every((id, index) => id === nextCompleted[index])) return false;
  }
  return true;
}

/** An update starts to play, before its board is committed: labels of players it puts out go now. */
export function momentUpdateStarts(events: readonly GameEvent[], after: GameState): void {
  if (owners === 0) return;
  if (endsGame(events, after)) cancelMomentCues();
  else clearClosingSeats(events, after);
}

export interface MomentMove {
  event: GameEvent;
  slot: CueSlot;
  moment: Moment;
  /** Who had it before, when it changed hands. */
  from: PlayerId | null;
  /** The same player got it again. */
  again: boolean;
  /** What day/night was before. */
  previous: DayNight | null;
  /** The first phase when the move is not a travel. */
  start?: "glow" | "flip";
  /** The Ring's level this move reached in the update's event order. */
  level?: number;
  /** The moment's home badge is new to its seat. */
  badgeNew?: boolean;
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
  const view: MomentView = {
    monarch: before.monarch ?? null,
    initiative: before.initiative ?? null,
    blessed: new Set(before.city_blessing),
    dayNight: before.day_night ?? null,
    ringLevel: new Map<PlayerId, number>(
      Object.entries(before.ring_level ?? {}).map(([seat, level]) => [Number(seat) as PlayerId, level] as const),
    ),
  };
  const moves: MomentMove[] = [];
  for (const event of events) {
    for (const moment of MOMENT_KINDS) {
      const spec = MOMENTS[moment];
      if (spec.event !== event.type) continue;
      const found = (spec.read as unknown as (event: GameEvent, view: MomentView, after: GameState) => MomentRead | null)(event, view, after);
      if (found) moves.push({ event, moment, ...found });
    }
    advanceMomentView(view, event);
  }
  const blessedAfter = after.city_blessing ?? [];
  const follows = view.monarch === (after.monarch ?? null)
    && view.initiative === (after.initiative ?? null)
    && view.dayNight === (after.day_night ?? null)
    && view.blessed.size === blessedAfter.length && blessedAfter.every((seat) => view.blessed.has(seat))
    && (events.length !== 0 || sameOneShotState(before, after))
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

  // A hidden, merged or outdated update shows its board without any cue.
  const announced = new Set(next.announcedEvents);
  const live = next.eventsPresented && !isHidden() && cuePace() > 0
    ? unread.filter(({ event }) => announced.has(event))
    : [];
  // A move to a player who goes out in the same update is not shown: the next one starts where the last shown holder was.
  const passedOver = new Map<Moment, PlayerId | null>();
  queueCues(live.flatMap(({ slot, moment, from, again, previous: was, start, level, badgeNew }): NewCue[] => {
    const source = passedOver.has(moment) ? passedOver.get(moment)! : from;
    if (slot !== "table" && closing.has(slot)) {
      passedOver.set(moment, again && !passedOver.has(moment) ? slot : source);
      return [];
    }
    passedOver.delete(moment);
    const base = { slot, moment, level, badgeNew };
    if (start === "flip") return [{ ...base, phase: "flip", turnsOver: was !== null, previous: was }];
    if (start === "glow" || again || source === slot) return [{ ...base, phase: "glow" }];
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
      if (next.animationSpeedMultiplier === previous.animationSpeedMultiplier) return;
      if (next.animationSpeedMultiplier <= 0) {
        cancelMomentCues();
        return;
      }
      const now = performance.now();
      for (const [id, clock] of [...clocks]) {
        const leftMs = Math.max(0, clock.leftMs - (now - clock.since) / clock.pace);
        const arrivalMs = clock.arrival
          ? Math.max(0, clock.arrival.leftMs - (now - clock.arrival.since) / clock.pace)
          : undefined;
        startClock(id, leftMs, arrivalMs);
      }
    }),
    subscribeDrawMotion(() => {
      if (!skipsDrawMotion()) return;
      for (const cue of useMomentCues.getState().cues) {
        if (!cue.running) continue;
        if (cue.phase === "travel") {
          skipCueTravel(cue.id);
        } else if (cue.phase === "flip") {
          endPhase(cue.id);
        } else if (cue.phase === "fold" && !cue.arrived && !cue.reducedFold) {
          const next = { ...cue, reducedFold: true };
          useMomentCues.setState(({ cues }) => ({ cues: cues.map((other) => other.id === cue.id ? next : other) }));
          armPhaseClock(next);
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
