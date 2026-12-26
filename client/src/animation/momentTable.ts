import type { ParseKeys } from "i18next";

import type { DayNight, GameEvent, GameState, PlayerId } from "../adapter/types.ts";
import type { DesignationArtKind } from "../hooks/useDesignationTokenArt.ts";

/** Every kind of moment the engine can report, and the one place that gives it
 *  its event, art, word, colour and home badge. */
export type Moment =
  | "monarch" | "initiative" | "cityBlessing"
  | "day" | "night"
  | "ringTemptsYou" | "speed" | "speedStarted" | "speedMax"
  | "enduringStory" | "dungeonCompleted";

/** Moments that belong to a seat. Day and night belong to the table. */
export type SeatMoment = Exclude<Moment, "day" | "night">;
export type CueSlot = PlayerId | "table";

export const MOMENT_KINDS = [
  "monarch", "initiative", "cityBlessing", "day", "night",
  "ringTemptsYou", "speed", "speedStarted", "speedMax", "enduringStory", "dungeonCompleted",
] as const satisfies readonly Moment[];

/** CR 702.179e: A player has max speed at 4 (effects may allow going past it, but 4 is still max). */
export const MAX_SPEED = 4;

/** Art for a moment: an official designation token when one exists, else its glyph. */
export interface MomentArt {
  glyph: string;
  token?: DesignationArtKind;
}

/** The badge a moment belongs to. `designation` is its `data-designation` value. */
export interface MomentHomeBadge {
  designation: string;
}

/** What one event says for one moment. */
export interface MomentRead {
  slot: CueSlot;
  /** Who had it before, when it changed hands. */
  from: PlayerId | null;
  /** The same player got it again. */
  again: boolean;
  /** What day/night was before. */
  previous: DayNight | null;
  /** The first phase when the move is not a travel; the default opens the label in place. */
  start?: "glow" | "flip";
  /** A value the emblem shows with its word (the Ring's level). */
  level?: number;
  /** The moment's home badge is new to its seat, so the cue hides it until the emblem lands. */
  badgeNew?: boolean;
}

/** The part of the board `read` advances through a batch, before the final state. */
export interface MomentView {
  monarch: PlayerId | null;
  initiative: PlayerId | null;
  blessed: Set<PlayerId>;
  dayNight: DayNight | null;
  /** The Ring's level as the batch's events reach it, seat by seat. */
  ringLevel: Map<PlayerId, number>;
}

type EventType = GameEvent["type"];

interface MomentSpecBase<E extends EventType> {
  /** The event that announces this moment. */
  event: E;
  art: MomentArt;
  /** Translation key under the game namespace. */
  word: ParseKeys<"game">;
  /** Accent colour for the glow, flight and word border. */
  color: string;
  /** The badge the emblem lands in; null when it has no home and fades out in place. */
  home: MomentHomeBadge | null;
  /** Whether all moves share one queue group, or each seat keeps its own. */
  group: "designation" | "seat";
  /** Whether the board still shows this moment for `slot` after a dialog wait. */
  holds(state: GameState, slot: CueSlot, moment: Moment): boolean;
  /** The seat holding a designation that moves between seats. */
  holder?: (state: GameState) => PlayerId | null;
  /** The level shown for a seat from the committed state, when the word has one. */
  level?: (state: GameState, slot: PlayerId) => number | undefined;
  read(event: Extract<GameEvent, { type: E }>, view: MomentView, after: GameState): MomentRead | null;
  advance?(view: MomentView, event: Extract<GameEvent, { type: E }>): void;
}

export type MomentSpec = { [E in EventType]: MomentSpecBase<E> }[EventType];

const defineMoment = <E extends EventType>(spec: MomentSpecBase<E>): MomentSpec => spec as MomentSpec;

const seatHolds = (_state: GameState, slot: CueSlot, test: (seat: PlayerId) => boolean): boolean =>
  slot !== "table" && test(slot);

const playerSpeed = (state: GameState, slot: CueSlot): number =>
  slot === "table" ? 0 : (state.players.find((player) => player.id === slot)?.speed ?? 0);

const speedFrom = (event: Extract<GameEvent, { type: "SpeedChanged" }>) => ({
  old: event.data.old_speed ?? 0,
  next: event.data.new_speed ?? 0,
});

export const MOMENTS: Record<Moment, MomentSpec> = {
  monarch: defineMoment<"MonarchChanged">({
    event: "MonarchChanged",
    art: { glyph: "👑", token: "monarch" },
    word: "badges.monarch",
    color: "#fbbf24",
    home: { designation: "monarch" },
    group: "designation",
    holder: (state) => state.monarch ?? null,
    holds: (state, slot) => seatHolds(state, slot, (seat) => state.monarch === seat),
    read: (event, view) => {
      const slot = event.data.player_id;
      const again = view.monarch === slot;
      return { slot, from: again ? null : view.monarch, again, previous: null, badgeNew: !again };
    },
    advance: (view, event) => { view.monarch = event.data.player_id; },
  }),
  initiative: defineMoment<"InitiativeTaken">({
    event: "InitiativeTaken",
    art: { glyph: "🛡", token: "initiative" },
    word: "badges.initiative",
    color: "#22d3ee",
    home: { designation: "initiative" },
    group: "designation",
    holder: (state) => state.initiative ?? null,
    holds: (state, slot) => seatHolds(state, slot, (seat) => state.initiative === seat),
    read: (event, view) => {
      const slot = event.data.player_id;
      const again = view.initiative === slot;
      return { slot, from: again ? null : view.initiative, again, previous: null, badgeNew: !again };
    },
    advance: (view, event) => { view.initiative = event.data.player_id; },
  }),
  cityBlessing: defineMoment<"CityBlessingGained">({
    event: "CityBlessingGained",
    art: { glyph: "☀", token: "cityBlessing" },
    word: "badges.cityBlessing",
    color: "#facc15",
    home: { designation: "cityBlessing" },
    group: "seat",
    holds: (state, slot) => seatHolds(state, slot, (seat) => (state.city_blessing ?? []).includes(seat)),
    read: (event, view) => {
      const slot = event.data.player_id;
      if (view.blessed.has(slot)) return null;
      return { slot, from: null, again: false, previous: null, badgeNew: true };
    },
    advance: (view, event) => { view.blessed.add(event.data.player_id); },
  }),
  day: defineMoment<"DayNightChanged">({
    event: "DayNightChanged",
    art: { glyph: "☀", token: "day" },
    word: "badges.day",
    color: "#fbbf24",
    home: { designation: "dayNight" },
    group: "designation",
    holds: (state, _slot, moment) => moment === "day" && state.day_night === "Day",
    read: (event, view) => {
      if (event.data.new_state !== "Day" || view.dayNight === "Day") return null;
      return { slot: "table", from: null, again: false, previous: view.dayNight, start: "flip", badgeNew: view.dayNight === null };
    },
    advance: (view, event) => {
      if (event.data.new_state === "Day" || event.data.new_state === "Night") view.dayNight = event.data.new_state;
    },
  }),
  night: defineMoment<"DayNightChanged">({
    event: "DayNightChanged",
    art: { glyph: "🌙", token: "night" },
    word: "badges.night",
    color: "#94a3b8",
    home: { designation: "dayNight" },
    group: "designation",
    holds: (state, _slot, moment) => moment === "night" && state.day_night === "Night",
    read: (event, view) => {
      if (event.data.new_state !== "Night" || view.dayNight === "Night") return null;
      return { slot: "table", from: null, again: false, previous: view.dayNight, start: "flip", badgeNew: view.dayNight === null };
    },
    advance: (view, event) => {
      if (event.data.new_state === "Day" || event.data.new_state === "Night") view.dayNight = event.data.new_state;
    },
  }),
  ringTemptsYou: defineMoment<"RingTemptsYou">({
    event: "RingTemptsYou",
    art: { glyph: "💍", token: "ring" },
    word: "badges.ringTemptsYou",
    color: "#eab308",
    home: { designation: "ring" },
    group: "seat",
    holds: (state, slot) => seatHolds(state, slot, (seat) => (state.ring_level?.[String(seat)] ?? 0) > 0),
    level: (state, slot) => state.ring_level?.[String(slot)],
    // Each temptation raises the level by one, so a batch of them shows the levels in order.
    read: (event, view, after) => {
      const slot = event.data.player_id;
      const reached = (view.ringLevel.get(slot) ?? 0) + 1;
      // The committed state caps a level the Ring keeps at 4 or a batch whose events are partial.
      const level = Math.min(reached, after.ring_level?.[String(slot)] ?? reached);
      return { slot, from: null, again: false, previous: null, level, badgeNew: level === 1 };
    },
    advance: (view, event) => {
      const slot = event.data.player_id;
      view.ringLevel.set(slot, (view.ringLevel.get(slot) ?? 0) + 1);
    },
  }),
  speed: defineMoment<"SpeedChanged">({
    event: "SpeedChanged",
    art: { glyph: "🏁" },
    word: "badges.speed",
    color: "#e2e8f0",
    home: { designation: "speed" },
    group: "seat",
    holds: (state, slot) => playerSpeed(state, slot) > 0,
    read: (event) => {
      const { old, next } = speedFrom(event);
      const started = old <= 0 && next > 0;
      const max = next >= MAX_SPEED && old < MAX_SPEED;
      if (next <= 0 || started || max) return null;
      return { slot: event.data.player, from: null, again: false, previous: null, start: "glow", badgeNew: false };
    },
  }),
  speedStarted: defineMoment<"SpeedChanged">({
    event: "SpeedChanged",
    art: { glyph: "🏁" },
    word: "badges.speedStarted",
    color: "#e2e8f0",
    home: { designation: "speed" },
    group: "seat",
    holds: (state, slot) => playerSpeed(state, slot) > 0,
    read: (event) => {
      const { old, next } = speedFrom(event);
      if (!(old <= 0 && next > 0)) return null;
      return { slot: event.data.player, from: null, again: false, previous: null, badgeNew: true };
    },
  }),
  speedMax: defineMoment<"SpeedChanged">({
    event: "SpeedChanged",
    art: { glyph: "🏁" },
    word: "badges.speedMax",
    color: "#e2e8f0",
    home: { designation: "speed" },
    group: "seat",
    holds: (state, slot) => playerSpeed(state, slot) >= MAX_SPEED,
    read: (event) => {
      const { old, next } = speedFrom(event);
      if (!(next >= MAX_SPEED && old < MAX_SPEED)) return null;
      // A jump straight to max also starts the speed, and that cue introduces the shared badge.
      return { slot: event.data.player, from: null, again: false, previous: null, badgeNew: false };
    },
  }),
  enduringStory: defineMoment<"EnduringStoryGained">({
    event: "EnduringStoryGained",
    art: { glyph: "📖" },
    word: "badges.enduringStory",
    color: "#818cf8",
    home: { designation: "enduringStory" },
    group: "seat",
    holds: (state, slot) => seatHolds(state, slot, (seat) => (state.enduring_story ?? []).includes(seat)),
    read: (event) => ({ slot: event.data.player_id, from: null, again: false, previous: null, badgeNew: true }),
  }),
  dungeonCompleted: defineMoment<"DungeonCompleted">({
    event: "DungeonCompleted",
    art: { glyph: "🏰" },
    word: "badges.dungeonCompleted",
    color: "#a78bfa",
    home: null,
    group: "seat",
    holds: () => true,
    read: (event) => ({ slot: event.data.player_id, from: null, again: false, previous: null, badgeNew: false }),
  }),
};

/** Whether two cues land in the same home badge of the same slot, whatever their moment kinds. */
export function sameHomeBadge(a: { slot: CueSlot; moment: Moment }, b: { slot: CueSlot; moment: Moment }): boolean {
  const designation = MOMENTS[a.moment].home?.designation ?? null;
  return designation !== null && a.slot === b.slot && designation === MOMENTS[b.moment].home?.designation;
}
