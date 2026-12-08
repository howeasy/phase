import type { AnimationEvent, StepEffect } from "./types.ts";

export type BoardFlightMode = "cast" | "resolve-permanent" | "resolve-spell" | "stack-transfer";

export const BOARD_CAST_MS = 260;
export const BOARD_STACK_SLIDE_MS = 180;
export const BOARD_LAND_MS = 280;
export const BOARD_LAND_PRESS_MS = 110;
export const BOARD_LAND_PRESS_SCALE_X = 1.012;
export const BOARD_LAND_PRESS_SCALE_Y = 0.98;
const BOARD_SPELL_FADE_MS = 260;
export const BOARD_SPELL_FADE_SCALE = 0.7;

export function boardFlightMs(mode: BoardFlightMode): number {
  switch (mode) {
    case "cast": return BOARD_CAST_MS;
    case "resolve-permanent": return BOARD_LAND_MS;
    case "resolve-spell":
    case "stack-transfer": return BOARD_SPELL_FADE_MS;
  }
}

export function isBoardFlightEvent(event: AnimationEvent): boolean {
  if (event.type === "SpellCast" || event.type === "StackPushed") return true;
  if (event.type !== "ZoneChanged") return false;
  const { from, to, record } = event.data;
  if (from === "Stack") return to === "Battlefield" || to === "Graveyard" || to === "Exile" || to === "Hand" || to === "Library";
  return from !== null && to === "Battlefield" && (from === "Hand" || record?.played_from_zone === from);
}

/** Reserve space in the stack's own layout, without mounting the incoming card. */
export function stackSlideCue(effects: readonly StepEffect[]) {
  for (const { event, boardFlightPacing } of effects) {
    if ((boardFlightPacing ?? 1) <= 0 || !isBoardFlightEvent(event)) continue;
    if (event.type === "SpellCast" || event.type === "StackPushed") {
      return { delta: 1, delay: 160, pacing: boardFlightPacing ?? 1 };
    }
    if (event.type === "ZoneChanged" && event.data.from === "Stack") {
      return { delta: -1, delay: event.data.to === "Battlefield" ? 120 : 220, pacing: boardFlightPacing ?? 1 };
    }
  }
  return null;
}

export function boardArcFrame(
  from: { x: number; y: number }, to: { x: number; y: number }, t: number, mode: BoardFlightMode,
) {
  const progress = t * t * (3 - 2 * t);
  const swell = Math.sin(Math.PI * t);
  const lift = mode === "cast" ? 22 : mode === "resolve-permanent" ? 16 : 0;
  const tilt = mode === "cast" ? 2 : mode === "resolve-permanent" ? -2 : 0;
  return {
    progress,
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress - lift * swell,
    angle: tilt * swell,
    scale: mode === "resolve-spell" ? 1 - (1 - BOARD_SPELL_FADE_SCALE) * progress : 1 + 0.04 * swell,
  };
}
