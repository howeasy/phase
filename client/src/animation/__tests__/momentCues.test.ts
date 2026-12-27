import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState, PlayerId } from "../../adapter/types.ts";
import { restTargets } from "../../components/hud/momentPlacement.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { buildGameState, buildLegalActionsResult, buildPlayer } from "../../test/factories/gameStateFactory.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, NIGHT_FADE_MS, REDUCED_FADE_MS, finishCuePhase, momentUpdateStarts,
  readMoments, skipCueTravel, startMomentCues, startWaiting, travelStart, useMomentCues,
} from "../momentCues.ts";
import { finishCueTravel, pauseCueLabel, placeCueGlow, placeCueLabel, startTestCueRenderer } from "./momentCueTestRenderer.ts";

const monarch = (player_id: PlayerId): GameEvent => ({ type: "MonarchChanged", data: { player_id } });
const initiative = (player_id: PlayerId): GameEvent => ({ type: "InitiativeTaken", data: { player_id } });
const blessing = (player_id: PlayerId): GameEvent => ({ type: "CityBlessingGained", data: { player_id } });
const dayNight = (new_state: "Day" | "Night"): GameEvent => ({ type: "DayNightChanged", data: { new_state } });
const lost = (player_id: PlayerId): GameEvent => ({ type: "PlayerLost", data: { player_id, reasons: [] } });
const ringTempts = (player_id: PlayerId): GameEvent => ({ type: "RingTemptsYou", data: { player_id } });
const enduring = (player_id: PlayerId): GameEvent => ({ type: "EnduringStoryGained", data: { player_id } });
const dungeonDone = (player_id: PlayerId): GameEvent => ({ type: "DungeonCompleted", data: { player_id, dungeon: "LostMineOfPhandelver" } });
const speed = (player: PlayerId, old_speed: number | null, new_speed: number | null): GameEvent =>
  ({ type: "SpeedChanged", data: { player, old_speed, new_speed } });

const SEATS = [0, 1, 2, 3];
const board = (overrides: Partial<GameState> = {}, out: PlayerId[] = []) => buildGameState({
  players: SEATS.map((id) => buildPlayer({ id, is_eliminated: out.includes(id) })), seat_order: SEATS, ...overrides,
});

let seq = 0;
let stop = () => {};
let stopRenderer = () => {};
let reduced = false;
let motionListeners: (() => void)[] = [];

/** Commits `after` the way the game does once an update has played. */
function commit(after: GameState, events: GameEvent[], options: { presentEvents?: boolean; announcedEvents?: GameEvent[]; seq?: number } = {}) {
  const { seq: at = ++seq, ...rest } = options;
  useGameStore.getState().commitEngineSnapshot({ state: after, seq: at, legalResult: buildLegalActionsResult() }, { events, ...rest });
}

/** Plays `events` on the board now shown, changing it by `overrides`. */
function play(events: GameEvent[], overrides: Partial<GameState> = {}, options = {}) {
  commit({ ...useGameStore.getState().gameState!, ...overrides }, events, options);
}

const cues = () => useMomentCues.getState().cues;
const shown = () => cues().filter((cue) => cue.running).map((cue) => [cue.slot, cue.moment, cue.phase]);
const BIG_LABEL_AND_FOLD = BIG_CUE_MS.label + BIG_CUE_MS.fold;
const finishGlow = () => {
  placeCueGlow(cues()[0].id);
  vi.advanceTimersByTime(CUE_PHASE_MS.glow);
};
/** Placement happens in the label; the unit state has no plates, so place every running label now. */
const placeLabels = () => {
  for (const cue of cues()) if (cue.running && cue.phase === "label" && !cue.armed) placeCueLabel(cue.id);
};
const clearPocket = (id: number) => {
  restTargets.set(id, { x: 100, y: 100, size: 64 });
  startWaiting();
};

/** A plate for each of `seats`, 100px apart, that the browser lays out. */
function drawPlates(seats: PlayerId[]) {
  document.body.replaceChildren(...seats.map((seat) => {
    const plate = document.createElement("div");
    plate.dataset.playerHud = String(seat);
    Object.defineProperty(plate, "offsetWidth", { value: 80 });
    plate.getBoundingClientRect = () => new DOMRect(seat * 100, 10, 80, 40);
    return plate;
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
  reduced = false;
  motionListeners = [];
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, get matches() { return reduced; },
    addEventListener: (_: string, listener: () => void) => { motionListeners.push(listener); },
    removeEventListener: (_: string, listener: () => void) => { motionListeners = motionListeners.filter((other) => other !== listener); },
  }));
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useGameStore.setState(useGameStore.getInitialState(), true);
  seq = 0;
  commit(board(), []);
  drawPlates(SEATS);
  stop = startMomentCues();
  stopRenderer = startTestCueRenderer();
});

afterEach(() => {
  stopRenderer();
  stop();
  restTargets.clear();
  document.body.replaceChildren();
  usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
  useGameStore.setState(useGameStore.getInitialState(), true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("reading a batch", () => {
  it("follows the events from the holder before them, so A to B to A is two moves", () => {
    const before = board({ monarch: 0 });
    const { moves, follows } = readMoments(before, [monarch(1), monarch(0)], board({ monarch: 0 }));
    expect(moves.map(({ slot, from }) => [from, slot])).toEqual([[0, 1], [1, 0]]);
    expect(follows).toBe(true);
  });

  it("reads both faces before advancing the day/night view for the next event", () => {
    const before = board();
    const { moves, follows } = readMoments(before, [dayNight("Day"), dayNight("Night"), dayNight("Day")], board({ day_night: "Day" }));
    expect(moves.map(({ moment, previous }) => [moment, previous])).toEqual([
      ["day", null], ["night", "Day"], ["day", "Night"],
    ]);
    expect(follows).toBe(true);
  });

  it("tells a replaced board from an ordinary update without events", () => {
    const before = board({ monarch: 1, turn_number: 5, next_timestamp: 40 });
    expect(readMoments(before, [], { ...before, next_timestamp: 41 }).follows).toBe(true);
    expect(readMoments(before, [], { ...before, monarch: 0 }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, city_blessing: [2] }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, day_night: "Night" }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, next_timestamp: 39 }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, turn_number: 4 }).follows).toBe(false);
  });
});

describe("one cue", () => {
  it("does not advance a placed label without its renderer's completion", () => {
    stopRenderer();
    play([monarch(1)], { monarch: 1 });
    const { id } = cues()[0];
    placeCueLabel(id);
    vi.advanceTimersByTime(10_000);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    finishCuePhase(id, "label");
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    finishCuePhase(id, "label");
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
  });

  it("opens in place without an old holder, waits for placement, folds, and is gone", () => {
    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    // The label clock starts only once the emblem is placed.
    vi.advanceTimersByTime(1_999);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(cues()[0].armed).toBeFalsy();
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label - 1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    vi.advanceTimersByTime(BIG_CUE_MS.fold);
    expect(cues()).toEqual([]);
  });

  it("keeps the wall-clock placement limit when the animation speed changes", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0.05 });
    play([monarch(1)], { monarch: 1 });
    vi.advanceTimersByTime(50);
    usePreferencesStore.setState({ animationSpeedMultiplier: 0.5 });
    vi.advanceTimersByTime(1_949);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    vi.advanceTimersByTime(1);
    expect(cues()).toEqual([]);
  });

  it("resumes the rest of the label hold when its pocket clears again", () => {
    play([blessing(1)], { city_blessing: [1] });
    const { id } = cues()[0];
    placeCueLabel(id);
    vi.advanceTimersByTime(200);
    pauseCueLabel(id);
    vi.advanceTimersByTime(1_999);
    expect(shown()).toEqual([[1, "cityBlessing", "label"]]);
    placeCueLabel(id);
    vi.advanceTimersByTime(BIG_CUE_MS.label - 201);
    expect(shown()).toEqual([[1, "cityBlessing", "label"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "cityBlessing", "fold"]]);
  });

  it("marks arrival at the end of the glide, before the fold's tail ends", () => {
    play([monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    vi.advanceTimersByTime(BIG_CUE_MS.fold - 50 - 1);
    expect(cues()[0].arrived).toBeFalsy();
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
    vi.advanceTimersByTime(50);
    expect(cues()).toEqual([]);
  });

  it("keeps a landed badge revealed while a later cue for the same badge is queued", () => {
    play([monarch(1), monarch(0), monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_EMBLEM_MS.glide);
    expect(cues()[0]).toMatchObject({ arrived: true, slot: 1 });
    expect(cues()[2]).toMatchObject({ keepBadgeWhileQueued: true, running: false, slot: 1 });
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail);
    expect(cues()[1]).toMatchObject({ keepBadgeWhileQueued: true, running: false, slot: 1 });
  });

  it.each([["monarch", monarch], ["initiative", initiative]] as const)("the %s travels from its old holder first", (moment, event) => {
    commit(board({ [moment]: 0 }), [event(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([event(2)], { [moment]: 2 });
    expect(shown()).toEqual([[2, moment, "travel"]]);
    expect(cues()[0].from?.seat).toBe(0);
    finishCueTravel(cues()[0].id);
    expect(shown()).toEqual([[2, moment, "label"]]);
  });

  it("only glows when the same player gets it again", () => {
    commit(board({ monarch: 1 }), [monarch(1)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([monarch(1)]);
    expect(shown()).toEqual([[1, "monarch", "glow"]]);
    finishGlow();
    expect(cues()).toEqual([]);
  });

  it("day and night flip the table's badge, then name it", () => {
    play([dayNight("Day")], { day_night: "Day" });
    expect(cues()[0]).toMatchObject({ slot: "table", moment: "day", phase: "flip", previous: null });
    vi.advanceTimersByTime(CUE_PHASE_MS.flip);
    expect(shown()).toEqual([["table", "day", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(cues()).toEqual([]);
    play([dayNight("Night")], { day_night: "Night" });
    expect(cues()[0]).toMatchObject({ slot: "table", moment: "night", phase: "flip", previous: "Day" });
  });

  it("gives day and night the same big-emblem placement, label, arrival and fold timing as a seat", () => {
    play([dayNight("Night")], { day_night: "Night" });
    expect(shown()).toEqual([["table", "night", "flip"]]);
    vi.advanceTimersByTime(CUE_PHASE_MS.flip);
    expect(shown()).toEqual([["table", "night", "label"]]);
    vi.advanceTimersByTime(1_999);
    expect(shown()).toEqual([["table", "night", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label - 1);
    expect(shown()).toEqual([["table", "night", "label"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([["table", "night", "fold"]]);
    vi.advanceTimersByTime(BIG_EMBLEM_MS.glide - 1);
    expect(cues()[0].arrived).toBeFalsy();
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail);
    expect(cues()).toEqual([]);
  });

  it("fades day and night out in place under reduced motion and hands off at the fade end", () => {
    reduced = true;
    play([dayNight("Night")], { day_night: "Night" });
    expect(shown()).toEqual([["table", "night", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label);
    expect(cues()[0]).toMatchObject({ phase: "fold", reducedFold: true, arrived: false });
    vi.advanceTimersByTime(REDUCED_FADE_MS - 1);
    expect(cues()[0].arrived).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail);
    expect(cues()).toEqual([]);
  });

  it("goes on in place when the art cannot fly", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([monarch(1)], { monarch: 1 });
    const { id } = cues()[0];
    skipCueTravel(id);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(cues()[0].from).toBeUndefined();
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(cues()).toEqual([]);
    skipCueTravel(id);
    expect(cues()).toEqual([]);
  });
});

describe("the new moments", () => {
  it("reads the Ring's level from the committed state", () => {
    commit(board({ ring_level: { "1": 1 } }), []);
    play([ringTempts(1)], { ring_level: { "1": 2 } });
    expect(shown()).toEqual([[1, "ringTemptsYou", "label"]]);
    expect(cues()[0]).toMatchObject({ level: 2, badgeNew: false });
  });

  it("shows two Ring temptations of one player at the two levels they reached, in order", () => {
    play([ringTempts(1), ringTempts(1)], { ring_level: { "1": 2 } });
    expect(shown()).toEqual([[1, "ringTemptsYou", "label"]]);
    expect(cues().map((cue) => cue.level)).toEqual([1, 2]);
    expect(cues().map((cue) => cue.badgeNew)).toEqual([true, false]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([[1, "ringTemptsYou", "label"]]);
    expect(cues()[0]).toMatchObject({ level: 2, badgeNew: false });
  });

  it("marks only a newly gained badge for hiding, never a badge the player already had", () => {
    const seats = (speedBySeat: Partial<Record<PlayerId, number>>) => ({
      players: SEATS.map((id) => buildPlayer({ id, speed: speedBySeat[id] })),
    });
    play([ringTempts(1)], { ring_level: { "1": 1 } });
    expect(cues()[0]).toMatchObject({ moment: "ringTemptsYou", level: 1, badgeNew: true });
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([ringTempts(1)], { ring_level: { "1": 2 } });
    expect(cues()[0]).toMatchObject({ moment: "ringTemptsYou", level: 2, badgeNew: false });
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);

    play([speed(1, null, 1)], seats({ 1: 1 }));
    expect(cues()[0]).toMatchObject({ moment: "speedStarted", badgeNew: true });
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([speed(1, 1, 2)], seats({ 1: 2 }));
    expect(cues()[0]).toMatchObject({ moment: "speed", phase: "glow", badgeNew: false });
    finishGlow();
    play([speed(1, 2, 3)], seats({ 1: 3 }));
    expect(cues()[0]).toMatchObject({ moment: "speed", phase: "glow", badgeNew: false });
    finishGlow();
    play([speed(1, 3, 4)], seats({ 1: 4 }));
    expect(cues()[0]).toMatchObject({ moment: "speedMax", badgeNew: false });
  });

  it("keeps a shared speed badge revealed for the cue behind a landed emblem", () => {
    play([speed(1, null, 4)], {
      players: SEATS.map((id) => buildPlayer({ id, speed: id === 1 ? 4 : undefined })),
    });
    expect(cues().map((cue) => [cue.moment, cue.badgeNew])).toEqual([["speedStarted", true], ["speedMax", false]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_EMBLEM_MS.glide);
    expect(cues()[0]).toMatchObject({ moment: "speedStarted", arrived: true });
    expect(cues()[1]).toMatchObject({ moment: "speedMax", keepBadgeWhileQueued: true });
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail);
    expect(shown()).toEqual([[1, "speedMax", "label"]]);
    expect(cues()[0]).toMatchObject({ moment: "speedMax", keepBadgeWhileQueued: true, badgeNew: false });
  });

  it("announces a new enduring story and a completed dungeon", () => {
    play([enduring(2)], { enduring_story: [2] });
    expect(shown()).toEqual([[2, "enduringStory", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([dungeonDone(1)], { dungeon_progress: { "1": { current_dungeon: null, current_room: 0, completed: ["LostMineOfPhandelver"] } } });
    expect(shown()).toEqual([[1, "dungeonCompleted", "label"]]);
  });

  it("gives speed a big emblem only when it starts and when it reaches max speed", () => {
    const seats = (speedBySeat: Partial<Record<PlayerId, number>>) => ({
      players: SEATS.map((id) => buildPlayer({ id, speed: speedBySeat[id] })),
    });
    play([speed(1, null, 1)], seats({ 1: 1 }));
    expect(shown()).toEqual([[1, "speedStarted", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);

    play([speed(1, 1, 2)], seats({ 1: 2 }));
    expect(shown()).toEqual([[1, "speed", "glow"]]);
    finishGlow();

    play([speed(1, 2, 3)], seats({ 1: 3 }));
    expect(shown()).toEqual([[1, "speed", "glow"]]);
    finishGlow();

    play([speed(1, 3, 4)], seats({ 1: 4 }));
    expect(shown()).toEqual([[1, "speedMax", "label"]]);
  });

  it("queues two new moments one after the other", () => {
    play([enduring(1), dungeonDone(2)], {
      enduring_story: [1],
      dungeon_progress: { "2": { current_dungeon: null, current_room: 0, completed: ["LostMineOfPhandelver"] } },
    });
    expect(shown()).toEqual([[1, "enduringStory", "label"]]);
    expect(cues().find((cue) => cue.slot === 2)?.running).toBe(false);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD - 1);
    expect(shown()).toEqual([[1, "enduringStory", "fold"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[2, "dungeonCompleted", "label"]]);
  });
});

describe("several cues", () => {
  it("opens the label in place when the renderer cannot place the flight", () => {
    commit(board({ initiative: 3 }), []);
    play([initiative(0)], { initiative: 0 });
    vi.advanceTimersByTime(1_999);
    expect(shown()).toEqual([[0, "initiative", "travel"]]);
    skipCueTravel(cues()[0].id);
    expect(cues()[0]).toMatchObject({ phase: "label", from: undefined });
    placeLabels();
    expect(cues()[0].armed).toBe(true);
  });

  it("plays A to B to A as two moves, one after the other, never sharing the glide", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([monarch(1), monarch(0)]);
    expect(shown()).toEqual([[1, "monarch", "travel"]]);
    finishCueTravel(cues()[0].id);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    vi.advanceTimersByTime(BIG_CUE_MS.fold - 1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[0, "monarch", "travel"]]);
    finishCueTravel(cues()[0].id);
    expect(shown()).toEqual([[0, "monarch", "label"]]);
  });

  it("plays every cue, the table's included, one after another through one queue", () => {
    play([monarch(1), initiative(1), blessing(1), blessing(2), dayNight("Night")],
      { monarch: 1, initiative: 1, city_blessing: [1, 2], day_night: "Night" });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(useMomentCues.getState().nightFade, "the night fade waits for its cue").toBeNull();
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([[1, "initiative", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([[1, "cityBlessing", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([[2, "cityBlessing", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(useMomentCues.getState().nightFade).not.toBeNull();
    vi.advanceTimersByTime(CUE_PHASE_MS.flip);
    expect(shown()).toEqual([["table", "night", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(cues()).toEqual([]);
  });

  it("holds the table cue and the night fade behind a seat cue until its turn", () => {
    play([monarch(1), dayNight("Night")], { monarch: 1, day_night: "Night" });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD - 1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(useMomentCues.getState().nightFade).not.toBeNull();
  });

  it("two seat cues arriving together never run at once", () => {
    play([monarch(1), initiative(2)], { monarch: 1, initiative: 2 });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(cues().find((cue) => cue.slot === 2)?.running).toBe(false);
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold - 1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[2, "initiative", "label"]]);
  });

  it("keeps every waiting cue in order when more than three share a plate", () => {
    play([monarch(1), initiative(1), monarch(1), blessing(1), initiative(1)], { monarch: 1, initiative: 1, city_blessing: [1] });
    const waiting = cues().filter((cue) => !cue.running);
    expect(waiting.map((cue) => [cue.moment, cue.phase])).toEqual([
      ["initiative", "label"], ["monarch", "glow"], ["cityBlessing", "label"], ["initiative", "glow"],
    ]);
  });

  it("keeps the decorative table flips continuous across a queue", () => {
    commit(board({ day_night: "Day" }), []);
    play([monarch(1)], { monarch: 1 });
    const flips = ["Night", "Day", "Night", "Day", "Night", "Day"] as const;
    for (const face of flips) play([dayNight(face)], { day_night: face });

    expect(cues().find((cue) => cue.slot === "table")?.previous).toBe("Day");
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);

    let previous: GameState["day_night"] = "Day";
    for (const face of flips) {
      expect(shown()).toEqual([["table", face === "Day" ? "day" : "night", "flip"]]);
      expect(cues()[0].previous).toBe(previous);
      previous = face;
      vi.advanceTimersByTime(CUE_PHASE_MS.flip);
      placeLabels();
      vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    }
    expect(cues()).toEqual([]);
  });

  it("plays a seat cue after a long queue of day/night flips", () => {
    commit(board({ day_night: "Day" }), []);
    const flips = ["Night", "Day", "Night", "Day", "Night"] as const;
    for (const face of flips) play([dayNight(face)], { day_night: face });
    vi.advanceTimersByTime(100);
    play([initiative(2)], { initiative: 2 });
    const queuedAt = cues().at(-1)!.queuedAt;

    for (const [index, face] of flips.entries()) {
      expect(shown()).toEqual([["table", face === "Day" ? "day" : "night", "flip"]]);
      vi.advanceTimersByTime(CUE_PHASE_MS.flip - (index === 0 ? 100 : 0));
      placeLabels();
      vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    }

    expect(performance.now() - queuedAt).toBeGreaterThan(8_000);
    expect(shown()).toEqual([[2, "initiative", "label"]]);
  });

  it("reveals the overdue badge, drops the blocked cue, and starts the next cue", () => {
    play([monarch(1), dayNight("Night")], { monarch: 1, day_night: "Night" });
    const { id } = cues()[0];
    vi.advanceTimersByTime(1_999);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(cues()[0].keepBadgeWhileQueued).toBeFalsy();
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(cues().some((cue) => cue.id === id), "no cue remains to hide the monarch badge").toBe(false);

    vi.advanceTimersByTime(CUE_PHASE_MS.flip);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    // A late clear pocket and placement callback cannot bring back the expired emblem.
    clearPocket(id);
    placeCueLabel(id);
    expect(cues()).toEqual([]);
  });
});

describe("no cue", () => {
  it("never plays the same event twice", () => {
    const event = monarch(1);
    play([event], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([event]);
    expect(cues()).toEqual([]);
  });

  it.each([
    ["a hidden or merged update", { presentEvents: false }],
    ["events another board has overtaken", { announcedEvents: [] }],
    ["a stale update", { seq: 0 }],
  ])("for %s", (_name, options) => {
    play([monarch(1), dayNight("Night")], { monarch: 1, day_night: "Night" }, options);
    expect(cues()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
  });

  it("for events that arrive after the board they led to, and what shows goes on", () => {
    commit(board({ monarch: 0 }), []);
    // Seat 2's change is already in the board that another reply brought.
    commit(board({ monarch: 2 }), []);
    play([monarch(2)], {}, { seq });
    play([monarch(1), monarch(2)], {}, { seq });
    expect(cues()).toEqual([]);

    play([initiative(1)], { initiative: 1 });
    play([monarch(0)], {}, { seq });
    expect(shown()).toEqual([[1, "initiative", "label"]]);
  });

  it("at speed 0", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    play([monarch(1), dayNight("Night")], { monarch: 1, day_night: "Night" });
    expect(cues()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
  });

  it("for a board that was loaded, not played", () => {
    useGameStore.setState({ gameState: null });
    commit(board({ monarch: 1, day_night: "Night" }), [monarch(1), dayNight("Night")]);
    expect(cues()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
  });
});

describe("stopping", () => {
  const begin = () => {
    play([dayNight("Night"), monarch(1), initiative(1)], { monarch: 1, initiative: 1, day_night: "Night" });
    expect(cues()).toHaveLength(3);
    expect(useMomentCues.getState().nightFade).not.toBeNull();
  };
  const expectNothingLeft = () => {
    expect(useMomentCues.getState()).toEqual({ cues: [], nightFade: null });
    expect(vi.getTimerCount()).toBe(0);
  };

  it.each<[string, () => void]>([
    ["a skip", () => useAnimationStore.setState((s) => ({ presentationCancellationGeneration: s.presentationCancellationGeneration + 1 }))],
    ["an abandoned presentation", () => useAnimationStore.setState((s) => ({ abandonedSnapshotSeq: s.abandonedSnapshotSeq + 1 }))],
    ["speed 0", () => usePreferencesStore.setState({ animationSpeedMultiplier: 0 })],
    ["an undo", () => useGameStore.setState((s) => ({ rewindCount: s.rewindCount + 1 }))],
    ["an undo that is on its way", () => useGameStore.setState({ pendingUndoId: 7 })],
    ["another game", () => useGameStore.setState((s) => ({ gameSessionGeneration: s.gameSessionGeneration + 1 }))],
    ["a takeback a spectator only sees as another board", () => play([], { monarch: undefined })],
    ["leaving the game screen", () => {
      stop();
      stop = () => {};
    }],
    ["a hidden tab", () => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
    }],
  ])("%s leaves nothing behind", (_name, act) => {
    begin();
    act();
    expectNothingLeft();
  });

  it("an ordinary update without events stops nothing", () => {
    begin();
    play([]);
    expect(cues()).toHaveLength(3);
  });

  it.each([
    {
      name: "speed",
      prior: { players: SEATS.map((id) => buildPlayer({ id, speed: id === 1 ? 3 : undefined })) },
      newer: { players: SEATS.map((id) => buildPlayer({ id, speed: id === 1 ? 4 : undefined })) },
      event: speed(1, 3, 4),
    },
    { name: "Ring level", prior: { ring_level: { "1": 1 } }, newer: { ring_level: { "1": 2 } }, event: ringTempts(1) },
    { name: "enduring story", prior: { enduring_story: [] }, newer: { enduring_story: [1] }, event: enduring(1) },
    {
      name: "dungeon progress",
      prior: { dungeon_progress: { "1": { current_dungeon: "LostMineOfPhandelver", current_room: 1, completed: [] } } },
      newer: { dungeon_progress: { "1": { current_dungeon: null, current_room: 0, completed: ["LostMineOfPhandelver"] } } },
      event: dungeonDone(1),
    },
  ] satisfies { name: string; prior: Partial<GameState>; newer: Partial<GameState>; event: GameEvent }[])(
    "cancels a $name cue after an eventless spectator takeback",
    ({ prior, newer, event }) => {
      commit(board(prior), []);
      play([event], newer);
      expect(cues()).toHaveLength(1);
      play([], prior);
      expectNothingLeft();
    },
  );

  it("a late call for a cue that is gone does not touch the newer one", () => {
    play([monarch(1)], { monarch: 1 });
    const { id } = cues()[0];
    useGameStore.setState((s) => ({ rewindCount: s.rewindCount + 1 }));
    play([initiative(1)], { initiative: 1 });
    placeCueLabel(id);
    skipCueTravel(id);
    expect(shown()).toEqual([[1, "initiative", "label"]]);
  });
});

describe("speed and reduced motion", () => {
  it.each([1.5, 2])("keeps a placed monarch badge hidden until landing at pace %s", (pace) => {
    usePreferencesStore.setState({ animationSpeedMultiplier: pace });
    play([monarch(1)], { monarch: 1 });
    placeLabels();

    vi.advanceTimersByTime(2_000);
    expect(cues()[0]).toMatchObject({ phase: pace === 2 ? "label" : "fold", arrived: false });
    expect(cues()[0].keepBadgeWhileQueued).toBeFalsy();

    const landingAt = (BIG_CUE_MS.label + BIG_EMBLEM_MS.glide) * pace;
    vi.advanceTimersByTime(landingAt - 2_001);
    expect(cues()[0].arrived).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
  });

  it.each([0.5, 1, 2])("reveals the badge as the reduced-motion fade finishes at speed %s", (pace) => {
    reduced = true;
    usePreferencesStore.setState({ animationSpeedMultiplier: pace });
    play([monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label * pace);
    expect(cues()[0]).toMatchObject({ phase: "fold", reducedFold: true, arrived: false });
    vi.advanceTimersByTime(REDUCED_FADE_MS * pace - 1);
    expect(cues()[0].arrived).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail * pace);
    expect(cues()).toEqual([]);
  });

  it.each([1, 2])("the night background's fade ends at speed %s", (pace) => {
    usePreferencesStore.setState({ animationSpeedMultiplier: pace });
    play([dayNight("Night")], { day_night: "Night" });
    vi.advanceTimersByTime(NIGHT_FADE_MS * pace - 1);
    expect(useMomentCues.getState().nightFade).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(useMomentCues.getState().nightFade).toBeNull();
  });

  it.each([0.5, 1, 2])("follows speed %s", (pace) => {
    usePreferencesStore.setState({ animationSpeedMultiplier: pace });
    play([monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label * pace - 1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
  });

  it("a speed changed midway applies to what is left", () => {
    play([monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label / 2);
    usePreferencesStore.setState({ animationSpeedMultiplier: 2 });
    vi.advanceTimersByTime(BIG_CUE_MS.label - 1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
  });

  it("nothing travels or flips under reduced motion", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    reduced = true;
    play([monarch(1), dayNight("Night")], { monarch: 1, day_night: "Night" });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([["table", "night", "label"]]);
  });

  it("reduced motion switched on midway ends the flight and the flip", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([monarch(1), dayNight("Night")], { monarch: 1, day_night: "Night" });
    expect(shown()).toEqual([[1, "monarch", "travel"]]);
    reduced = true;
    motionListeners.forEach((listener) => listener());
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([["table", "night", "label"]]);
  });

  it("hands off after the reduced-motion fade when motion is disabled during a glide", () => {
    play([monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label + 50);
    expect(cues()[0]).toMatchObject({ phase: "fold", reducedFold: false, arrived: false });

    reduced = true;
    motionListeners.forEach((listener) => listener());
    expect(cues()[0]).toMatchObject({ phase: "fold", reducedFold: true, arrived: false });
    vi.advanceTimersByTime(REDUCED_FADE_MS - 1);
    expect(cues()[0].arrived).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail);
    expect(cues()).toEqual([]);
  });
});

describe("a player goes out", () => {
  const out = (events: GameEvent[], seats: PlayerId[], overrides: Partial<GameState>) => {
    const after = board({ ...overrides }, seats);
    momentUpdateStarts(events, after);
    return () => commit(after, events);
  };

  it("the monarch goes out and the crown moves on from their plate", () => {
    commit(board({ monarch: 1 }), [monarch(1)]);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    const finish = out([lost(1), monarch(2)], [1], { monarch: 2 });
    expect(cues(), "the label goes when the update starts to play").toEqual([]);
    finish();
    expect(shown()).toEqual([[2, "monarch", "travel"]]);
    drawPlates([0, 2, 3]);
    expect(travelStart(cues()[0]), "measured before the plate closed").toMatchObject({ x: 140, y: 30 });
    vi.advanceTimersByTime(301);
    expect(travelStart(cues()[0]), "too late: the plate is gone").toBeNull();
  });

  it("the state alone is enough to know who goes out", () => {
    commit(board({ monarch: 1 }), [monarch(1)]);
    out([], [1], { monarch: 1 });
    expect(cues()).toEqual([]);
  });

  it("the commit still drops a label no update start was reported for", () => {
    commit(board({ city_blessing: [1] }), [blessing(1)]);
    commit(board({ city_blessing: [1] }, [1]), [lost(1)]);
    expect(cues()).toEqual([]);
  });

  it("two players go out at once: both labels go, and the crown skips the one who cannot keep it", () => {
    commit(board({ monarch: 1, city_blessing: [2] }), [monarch(1), blessing(2)]);
    expect(cues()).toHaveLength(2);
    expect(shown()).toHaveLength(1);
    const finish = out([lost(1), lost(2), monarch(2), monarch(3)], [1, 2], { monarch: 3, city_blessing: [2] });
    expect(cues()).toEqual([]);
    finish();
    expect(shown()).toEqual([[3, "monarch", "travel"]]);
    expect(cues()[0].from?.seat).toBe(1);
  });

  it.each<[string, GameEvent[], Partial<GameState>]>([
    ["its events", [lost(1), monarch(0), { type: "GameOver", data: { winner: 0 } }], { monarch: 0 }],
    ["its state", [lost(1), monarch(0)], { monarch: 0, waiting_for: { type: "GameOver", data: { winner: 0 } } }],
  ])("an update that ends the game by %s shows nothing", (_name, events, overrides) => {
    commit(board({ monarch: 1, day_night: "Day" }), [monarch(1), dayNight("Day")]);
    const finish = out(events, [1], { day_night: "Day", ...overrides });
    expect(cues()).toEqual([]);
    finish();
    expect(cues()).toEqual([]);
  });
});
