import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState, PlayerId } from "../../adapter/types.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { buildGameState, buildLegalActionsResult, buildPlayer } from "../../test/factories/gameStateFactory.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, REDUCED_FADE_MS, deferredMomentBadge, finishCuePhase, momentUpdateStarts,
  pendingMomentBadge, readMoments, reportCuePocket, reservedMomentBadge, reservedMomentCueId, skipCueTravel,
  startMomentCues, travelStart, useMomentCues,
} from "../momentCues.ts";
import { finishCueTravel, placeCueGlow, placeCueLabel, startTestCueRenderer } from "./momentCueTestRenderer.ts";

const monarch = (player_id: PlayerId): GameEvent => ({ type: "MonarchChanged", data: { player_id } });
const initiative = (player_id: PlayerId): GameEvent => ({ type: "InitiativeTaken", data: { player_id } });
const lost = (player_id: PlayerId): GameEvent => ({ type: "PlayerLost", data: { player_id, reasons: [] } });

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
function commit(
  after: GameState, events: GameEvent[],
  options: { presentEvents?: boolean; presentedEvents?: GameEvent[]; announcedEvents?: GameEvent[]; seq?: number } = {},
) {
  const { seq: at = ++seq, ...rest } = options;
  useGameStore.getState().commitEngineSnapshot(
    { state: after, seq: at, legalResult: buildLegalActionsResult() }, { events, presentedEvents: events, ...rest },
  );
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

  it("tells a replaced board from an ordinary update without events", () => {
    const before = board({ monarch: 1, turn_number: 5, next_timestamp: 40 });
    expect(readMoments(before, [], { ...before, next_timestamp: 41 }).follows).toBe(true);
    expect(readMoments(before, [], { ...before, monarch: 0 }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, initiative: 2 }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, next_timestamp: 39 }).follows).toBe(false);
    expect(readMoments(before, [], { ...before, turn_number: 4 }).follows).toBe(false);
  });

  it("reads only the proven rows of an independent receipt but keeps the absolute board checks", () => {
    const before = board({ monarch: 0, initiative: 0 });
    const after = board({ monarch: 1, initiative: 1 });
    // Ordinary commits still need both designations to follow from their events.
    expect(readMoments(before, [monarch(1)], after).follows).toBe(false);
    expect(readMoments(before, [initiative(1)], after).follows).toBe(false);
    // An exact receipt's own row is proven even when the other designation changed unproven on the board.
    expect(readMoments(before, [monarch(1)], after, true).follows).toBe(true);
    expect(readMoments(before, [initiative(1)], after, true).follows).toBe(true);
    expect(readMoments(before, [monarch(1), initiative(1)], after, true).follows).toBe(true);
    // Absolute board checks and the proven row's own holder still reject.
    expect(readMoments(before, [monarch(1)], { ...after, monarch: 2 }, true).follows).toBe(false);
    expect(readMoments(before, [monarch(1)], { ...before, initiative: 1, next_timestamp: 0 }, true).follows).toBe(false);
    expect(readMoments(before, [monarch(1)], { ...after, turn_number: 0 }, true).follows).toBe(false);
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

  it("opens in place without an old holder, folds, and is gone", () => {
    play([monarch(1)], { monarch: 1 });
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

  it("keeps a later cue for the same badge behind the entire landed tail", () => {
    play([monarch(1), monarch(0), monarch(1)], { monarch: 1 });
    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_EMBLEM_MS.glide);
    expect(cues()[0]).toMatchObject({ arrived: true, slot: 1 });
    expect(cues()).toHaveLength(2);
    expect(cues()[1]).toMatchObject({ running: false, slot: 1 });
    vi.advanceTimersByTime(BIG_EMBLEM_MS.tail);
    expect(shown()).toEqual([[1, "monarch", "glow"]]);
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

describe("bar layout reservation", () => {
  it("defers travel and the label hold, reserves the first fold, and releases after arrival", () => {
    commit(board({ monarch: 0 }), []);
    play([monarch(1)], { monarch: 1 });
    const { id } = cues()[0];
    expect(shown()).toEqual([[1, "monarch", "travel"]]);
    expect(pendingMomentBadge(useMomentCues.getState(), 1)).toBe("monarch");
    expect(deferredMomentBadge(useMomentCues.getState(), 1)).toBe("monarch");
    expect(reservedMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(reservedMomentCueId(useMomentCues.getState(), 1)).toBeUndefined();

    finishCueTravel(id);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(deferredMomentBadge(useMomentCues.getState(), 1)).toBe("monarch");
    expect(reservedMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();

    placeLabels();
    vi.advanceTimersByTime(BIG_CUE_MS.label);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    expect(deferredMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(reservedMomentBadge(useMomentCues.getState(), 1)).toBe("monarch");
    expect(reservedMomentCueId(useMomentCues.getState(), 1)).toBe(id);

    vi.advanceTimersByTime(BIG_EMBLEM_MS.glide);
    expect(pendingMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(reservedMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
  });

  it("never claims bar layout for reduced, badge-only, or queued cues", () => {
    reduced = true;
    play([monarch(1)], { monarch: 1 });
    expect(cues()[0]).toMatchObject({ foldInPlace: true });
    expect(pendingMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(deferredMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();

    reduced = false;
    play([initiative(1)], { initiative: 1 });
    const waiting = cues().find((cue) => cue.moment === "initiative")!;
    expect(waiting.running).toBe(false);
    expect(pendingMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(deferredMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
  });

  it("drops the reservation when a label falls back to the badge", () => {
    play([monarch(1)], { monarch: 1 });
    const { id } = cues()[0];
    placeLabels();
    reportCuePocket(id, "label", false);
    expect(shown()).toEqual([[1, "monarch", "glow"]]);
    expect(pendingMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(deferredMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
    expect(reservedMomentBadge(useMomentCues.getState(), 1)).toBeUndefined();
  });
});

describe("several cues", () => {
  it("opens the label in place when the renderer cannot place the flight", () => {
    commit(board({ initiative: 3 }), []);
    play([initiative(0)], { initiative: 0 });
    expect(shown()).toEqual([[0, "initiative", "travel"]]);
    skipCueTravel(cues()[0].id);
    expect(cues()[0]).toMatchObject({ phase: "label", from: undefined });
    placeLabels();
    expect(cues()[0].armed).toBe(true);
  });

  it("skips the intermediate holder in a batch that ends back at the original holder", () => {
    commit(board({ monarch: 0 }), []);
    play([monarch(1), monarch(0)]);
    expect(cues()).toHaveLength(1);
    expect(shown()).toEqual([[0, "monarch", "glow"]]);
    finishGlow();
    expect(cues()).toEqual([]);
  });

  it("gives the first surviving move the full cue when an earlier move is overtaken", () => {
    play([monarch(1), initiative(2), monarch(3)], { initiative: 2, monarch: 3 });
    expect(shown()).toEqual([[2, "initiative", "label"]]);
    expect(cues()[1]).toMatchObject({ slot: 3, moment: "monarch", badgeOnly: true });
  });

  it("skips an overtaken waiting holder and flashes the latest on the next turn", () => {
    play([initiative(1), monarch(2)], { initiative: 1, monarch: 2 });
    placeLabels();
    play([monarch(3)], { monarch: 3 });
    expect(shown()).toEqual([[1, "initiative", "label"]]);
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(shown()).toEqual([[3, "monarch", "glow"]]);
    finishGlow();
    expect(cues()).toEqual([]);
  });

  it("flies the first transfer and flashes the second only after the first's tail", () => {
    commit(board({ monarch: 0, initiative: 0 }), []);
    play([monarch(1), initiative(1)], { monarch: 1, initiative: 1 });
    expect(shown()).toEqual([[1, "monarch", "travel"]]);
    expect(cues()[0].from?.seat).toBe(0);
    expect(cues()[1]).toMatchObject({ moment: "initiative", running: false });
    finishCueTravel(cues()[0].id);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD - 1);
    expect(shown()).toEqual([[1, "monarch", "fold"]]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "initiative", "glow"]]);
    finishGlow();
    expect(cues()).toEqual([]);
  });

  it("keeps every waiting cue in order when more than three share a plate", () => {
    play([monarch(1), initiative(1), monarch(1), monarch(1), initiative(1)], { monarch: 1, initiative: 1 });
    const waiting = cues().filter((cue) => !cue.running);
    expect(waiting.map((cue) => [cue.moment, cue.phase])).toEqual([
      ["initiative", "label"], ["monarch", "glow"], ["monarch", "glow"], ["initiative", "glow"],
    ]);
  });

  it("flashes immediately on a blocked pocket and does not resurrect the label", () => {
    play([monarch(1), initiative(2)], { monarch: 1, initiative: 2 });
    const { id } = cues()[0];
    reportCuePocket(id, "label", false);
    expect(shown()).toEqual([[1, "monarch", "glow"]]);
    placeCueLabel(id);
    expect(shown()).toEqual([[1, "monarch", "glow"]]);
    finishGlow();
    expect(shown()).toEqual([[2, "initiative", "glow"]]);
    finishGlow();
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
    ["a local catch-up with no presentation receipt", { presentedEvents: [] }],
    ["a stale update", { seq: 0 }],
  ])("for %s", (_name, options) => {
    play([monarch(1), initiative(2)], { monarch: 1, initiative: 2 }, options);
    expect(cues()).toEqual([]);
  });

  it("uses history-only events for continuity without playing them with the presented receipt", () => {
    const live = initiative(2);
    play([monarch(1), live], { monarch: 1, initiative: 2 }, { presentedEvents: [live] });
    expect(shown()).toEqual([[2, "initiative", "label"]]);
    expect(cues()).toHaveLength(1);
  });

  it("retires a waiting holder even when the new holder's event is history only", () => {
    play([initiative(1), monarch(2)], { initiative: 1, monarch: 2 });
    placeLabels();
    play([monarch(3)], { monarch: 3 }, { presentedEvents: [] });
    expect(shown()).toEqual([[1, "initiative", "label"]]);
    expect(cues()).toHaveLength(1);
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    expect(cues()).toEqual([]);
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
    play([monarch(1), initiative(2)], { monarch: 1, initiative: 2 });
    expect(cues()).toEqual([]);
  });

  it("for a board that was loaded, not played", () => {
    useGameStore.setState({ gameState: null });
    commit(board({ monarch: 1, initiative: 2 }), [monarch(1), initiative(2)]);
    expect(cues()).toEqual([]);
  });
});

describe("stopping", () => {
  const begin = () => {
    play([monarch(1), initiative(1)], { monarch: 1, initiative: 1 });
    expect(cues()).toHaveLength(2);
  };
  const expectNothingLeft = () => {
    expect(useMomentCues.getState()).toEqual({ cues: [] });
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
    expect(cues()).toHaveLength(2);
  });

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
  it.each([1.5, 2])("retimes a placed monarch's landing at pace %s", (pace) => {
    usePreferencesStore.setState({ animationSpeedMultiplier: pace });
    play([monarch(1)], { monarch: 1 });
    placeLabels();

    vi.advanceTimersByTime(2_000);
    expect(cues()[0]).toMatchObject({ phase: pace === 2 ? "label" : "fold", arrived: false });

    const landingAt = (BIG_CUE_MS.label + BIG_EMBLEM_MS.glide) * pace;
    vi.advanceTimersByTime(landingAt - 2_001);
    expect(cues()[0].arrived).toBe(false);
    vi.advanceTimersByTime(1);
    expect(cues()[0].arrived).toBe(true);
  });

  it.each([0.5, 1, 2])("marks arrival as the reduced-motion fade finishes at speed %s", (pace) => {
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

  it("skips travel under reduced motion", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    reduced = true;
    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });

  it("ends the flight when reduced motion is switched on midway", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    placeLabels();
    vi.advanceTimersByTime(BIG_LABEL_AND_FOLD);
    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([[1, "monarch", "travel"]]);
    reduced = true;
    motionListeners.forEach((listener) => listener());
    expect(shown()).toEqual([[1, "monarch", "label"]]);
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

  it("discards even a fresh departure point when the viewport changes before takeoff", () => {
    commit(board({ monarch: 1 }), [monarch(1)]);
    out([lost(1), monarch(2)], [1], { monarch: 2 })();
    drawPlates([0, 2, 3]);
    vi.stubGlobal("innerWidth", window.innerWidth + 100);
    expect(travelStart(cues()[0])).toBeNull();
  });

  it("the state alone is enough to know who goes out", () => {
    commit(board({ monarch: 1 }), [monarch(1)]);
    out([], [1], { monarch: 1 });
    expect(cues()).toEqual([]);
  });

  it("the commit still drops a label no update start was reported for", () => {
    commit(board({ initiative: 1 }), [initiative(1)]);
    commit(board({ initiative: 1 }, [1]), [lost(1)]);
    expect(cues()).toEqual([]);
  });

  it("two players go out at once: both labels go, and the crown skips the one who cannot keep it", () => {
    commit(board({ monarch: 1, initiative: 2 }), [monarch(1), initiative(2)]);
    expect(cues()).toHaveLength(2);
    expect(shown()).toHaveLength(1);
    const finish = out([lost(1), lost(2), monarch(2), monarch(3)], [1, 2], { monarch: 3, initiative: 2 });
    expect(cues()).toEqual([]);
    finish();
    expect(shown()).toEqual([[3, "monarch", "travel"]]);
    expect(cues()[0].from?.seat).toBe(1);
  });

  it.each<[string, GameEvent[], Partial<GameState>]>([
    ["its events", [lost(1), monarch(0), { type: "GameOver", data: { winner: 0 } }], { monarch: 0 }],
    ["its state", [lost(1), monarch(0)], { monarch: 0, waiting_for: { type: "GameOver", data: { winner: 0 } } }],
  ])("an update that ends the game by %s shows nothing", (_name, events, overrides) => {
    commit(board({ monarch: 1, initiative: 1 }), [monarch(1), initiative(1)]);
    const finish = out(events, [1], { initiative: 1, ...overrides });
    expect(cues()).toEqual([]);
    finish();
    expect(cues()).toEqual([]);
  });
});
