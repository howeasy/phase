import { create } from "zustand";

import type { DayNight, GameEvent, GameState, PlayerId } from "../adapter/types.ts";
import { momentSpot, type MomentSpot } from "../components/hud/momentPlacement.ts";
import { useAnimationStore } from "../stores/animationStore.ts";
import { type GameStore, useGameStore } from "../stores/gameStore.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { skipsDrawMotion, subscribeDrawMotion } from "./cardFlightTiming.ts";

/**
 * The one owner of the short cues for monarch, initiative, city's blessing and
 * day/night. The badges and the night background are drawn from the game state;
 * a cue only plays when the change happens live, and losing one does no harm.
 * Nothing in the game waits for a cue.
 *
 * Cues of one plate play one after another, those of different plates at the
 * same time. Day and night belong to the table and have a slot of their own.
 */

/** Designations a player has. Their names are also their badges' art and locale keys. */
export type SeatMoment = "monarch" | "initiative" | "cityBlessing";
export type Moment = SeatMoment | "day" | "night";
export type CueSlot = PlayerId | "table";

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
  /** The holder the art leaves, and where it was when the change was committed. */
  from?: { seat: PlayerId; spot: MomentSpot | null };
  /** Whether the day/night badge showed the other face before. */
  turnsOver?: boolean;
}

/** Phase lengths at speed 1, from the approved mock-up. */
export const CUE_PHASE_MS: Record<CuePhase, number> = { travel: 560, flip: 320, glow: 900, label: 1400, fold: 340 };
const NEXT_PHASE: Record<CuePhase, CuePhase | null> = { travel: "label", flip: "label", glow: null, label: "fold", fold: null };

/** How long the night background takes to come or go, and any fade under reduced motion. */
export const NIGHT_FADE_MS = 1_200;
export const REDUCED_FADE_MS = 200;

/** Cues that may wait in one plate; the oldest beyond that is dropped, since its badge already tells it. */
export const MAX_WAITING_CUES = 3;
/** A cue that waited longer than this is dropped. Slower animation speeds stretch it. */
export const LATE_CUE_MS = 8_000;
/** How long after the change the crown may still leave from where its old holder's plate was. */
const FRESH_SPOT_MS = 300;

interface MomentCueState {
  /** Every cue, waiting or running, in the order the game reported them. */
  cues: readonly MomentCue[];
  /** The live nightfall or daybreak that is fading, a new object each time. Null: the night background is simply there or gone. */
  nightFade: { ms: number } | null;
}

export const useMomentCues = create<MomentCueState>(() => ({ cues: [], nightFade: null }));

/** The cue `slot` shows now. */
export function useMomentCue(slot: CueSlot): MomentCue | undefined {
  return useMomentCues((state) => state.cues.find((cue) => cue.running && cue.slot === slot));
}

interface Clock {
  timer: ReturnType<typeof setTimeout>;
  since: number;
  /** What is left of the phase, at speed 1. */
  leftMs: number;
  pace: number;
}

const clocks = new Map<number, Clock>();
/** Events already read, so a batch that comes round again plays nothing. */
const readEvents = new WeakSet<GameEvent>();
/** The night background's clock. Cue ids start at 1. */
const NIGHT_FADE_ID = 0;
let lastId = 0;
let owners = 0;

const cuePace = () => usePreferencesStore.getState().animationSpeedMultiplier;
const isHidden = () => typeof document !== "undefined" && document.hidden;
const isGameOver = (state: { type: string } | null | undefined) => state?.type === "GameOver";

function stopClock(id: number): void {
  const clock = clocks.get(id);
  if (clock) clearTimeout(clock.timer);
  clocks.delete(id);
}

function startClock(id: number, leftMs: number): void {
  stopClock(id);
  const pace = cuePace();
  clocks.set(id, { timer: setTimeout(() => endPhase(id), leftMs * pace), since: performance.now(), leftMs, pace });
}

function dropCues(drop: (cue: MomentCue) => boolean): void {
  const { cues } = useMomentCues.getState();
  const kept = cues.filter((cue) => !drop(cue));
  if (kept.length === cues.length) return;
  for (const cue of cues) if (!kept.includes(cue)) stopClock(cue.id);
  useMomentCues.setState({ cues: kept });
  startWaiting();
}

function setPhase(id: number, phase: CuePhase): void {
  const { cues } = useMomentCues.getState();
  if (!cues.some((cue) => cue.id === id && cue.running)) return;
  useMomentCues.setState({ cues: cues.map((cue) => (cue.id === id ? { ...cue, phase } : cue)) });
  startClock(id, CUE_PHASE_MS[phase]);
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
  if (useMomentCues.getState().cues.some((cue) => cue.id === id && cue.phase === "travel")) endPhase(id);
}

/** No room for the label: the seat's badge glows instead, and a day/night badge has already turned. */
export function skipCueLabel(id: number): void {
  const cue = useMomentCues.getState().cues.find((other) => other.id === id && other.phase === "label");
  if (!cue) return;
  if (cue.slot === "table") dropCues((other) => other.id === id);
  else setPhase(id, "glow");
}

/** Where the art of a travelling cue takes off, or null when that place is gone. */
export function travelStart(cue: MomentCue): MomentSpot | null {
  if (!cue.from) return null;
  const fresh = performance.now() - cue.queuedAt <= FRESH_SPOT_MS;
  return (fresh ? cue.from.spot : null) ?? momentSpot(cue.from.seat, cue.moment);
}

/** Start the first cue of every idle plate. A designation that changes hands
 *  twice moves in order: a move waits until the one before it folds away. */
function startWaiting(): void {
  const { cues } = useMomentCues.getState();
  const latest = performance.now() - LATE_CUE_MS * Math.max(1, cuePace());
  const kept = cues.filter((cue) => cue.running || cue.queuedAt >= latest);
  const busy = new Set(kept.filter((cue) => cue.running).map((cue) => cue.slot));
  const started: number[] = [];
  const next = kept.map((cue, index) => {
    if (cue.running || busy.has(cue.slot)) return cue;
    busy.add(cue.slot);
    if (cue.moment !== "cityBlessing" && kept.slice(0, index).some((earlier) =>
      earlier.moment === cue.moment && !(earlier.running && earlier.phase === "fold"))) return cue;
    started.push(cue.id);
    const still = skipsDrawMotion() && (cue.phase === "travel" || cue.phase === "flip");
    return { ...cue, running: true, phase: still ? "label" as const : cue.phase };
  });
  if (started.length === 0 && kept.length === cues.length) return;
  useMomentCues.setState({ cues: next });
  for (const cue of next) if (started.includes(cue.id)) startClock(cue.id, CUE_PHASE_MS[cue.phase]);
}

type NewCue = Pick<MomentCue, "slot" | "moment" | "phase" | "from" | "turnsOver">;

function queueCues(added: NewCue[]): void {
  if (added.length === 0) return;
  const queuedAt = performance.now();
  const fresh = added.map((cue): MomentCue => ({ ...cue, id: ++lastId, running: false, queuedAt }));
  useMomentCues.setState(({ cues }) => ({ cues: [...cues, ...fresh] }));
  startWaiting();
  const { cues } = useMomentCues.getState();
  const over = cues.filter((cue) => !cue.running
    && cues.filter((other) => !other.running && other.slot === cue.slot && other.id > cue.id).length >= MAX_WAITING_CUES);
  if (over.length > 0) dropCues((cue) => over.includes(cue));
}

/** Stop everything at once and leave nothing behind. */
export function cancelMomentCues(): void {
  for (const id of [...clocks.keys()]) stopClock(id);
  const { cues, nightFade } = useMomentCues.getState();
  if (cues.length > 0 || nightFade) useMomentCues.setState({ cues: [], nightFade: null });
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
  const holder = { monarch: before.monarch ?? null, initiative: before.initiative ?? null };
  const blessed = new Set(before.city_blessing);
  let dayNight = before.day_night ?? null;
  const moves: MomentMove[] = [];
  for (const event of events) {
    if (event.type === "MonarchChanged" || event.type === "InitiativeTaken") {
      const moment = event.type === "MonarchChanged" ? "monarch" : "initiative";
      const slot = event.data.player_id;
      const again = holder[moment] === slot;
      moves.push({ event, slot, moment, from: again ? null : holder[moment], again, previous: null });
      holder[moment] = slot;
    } else if (event.type === "CityBlessingGained") {
      const slot = event.data.player_id;
      if (!blessed.has(slot)) moves.push({ event, slot, moment: "cityBlessing", from: null, again: false, previous: null });
      blessed.add(slot);
    } else if (event.type === "DayNightChanged" && (event.data.new_state === "Day" || event.data.new_state === "Night")) {
      const now = event.data.new_state;
      if (now !== dayNight) moves.push({ event, slot: "table", moment: now === "Day" ? "day" : "night", from: null, again: false, previous: dayNight });
      dayNight = now;
    }
  }
  const blessedAfter = after.city_blessing ?? [];
  const follows = holder.monarch === (after.monarch ?? null)
    && holder.initiative === (after.initiative ?? null)
    && dayNight === (after.day_night ?? null)
    && blessed.size === blessedAfter.length && blessedAfter.every((seat) => blessed.has(seat))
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
  if ((before.day_night ?? null) !== (after.day_night ?? null)) {
    const fades = live.some(({ slot }) => slot === "table");
    const ms = skipsDrawMotion() ? REDUCED_FADE_MS : NIGHT_FADE_MS;
    useMomentCues.setState({ nightFade: fades ? { ms } : null });
    if (fades) startClock(NIGHT_FADE_ID, ms);
    else stopClock(NIGHT_FADE_ID);
  }
  // A move to a player who goes out in the same update is not shown: the next one starts where the last shown holder was.
  const passedOver = new Map<Moment, PlayerId | null>();
  queueCues(live.flatMap(({ slot, moment, from, again, previous: was }): NewCue[] => {
    const source = passedOver.has(moment) ? passedOver.get(moment)! : from;
    if (slot !== "table" && closing.has(slot)) {
      passedOver.set(moment, again && !passedOver.has(moment) ? slot : source);
      return [];
    }
    passedOver.delete(moment);
    if (slot === "table") return [{ slot, moment, phase: "flip", turnsOver: was !== null }];
    if (again || source === slot) return [{ slot, moment, phase: "glow" }];
    if (source === null) return [{ slot, moment, phase: "label" }];
    // React has not drawn the new board yet, so a plate that closes with it can still be measured.
    return [{ slot, moment, phase: "travel", from: { seat: source, spot: momentSpot(source, moment) } }];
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
      for (const [id, { since, leftMs, pace }] of [...clocks]) {
        startClock(id, Math.max(0, leftMs - (performance.now() - since) / pace));
      }
    }),
    subscribeDrawMotion(() => {
      if (!skipsDrawMotion()) return;
      for (const cue of useMomentCues.getState().cues) {
        if (cue.running && (cue.phase === "travel" || cue.phase === "flip")) endPhase(cue.id);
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
