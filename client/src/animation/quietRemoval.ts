import type { AnimationEvent } from "./types.ts";

export const QUIET_REMOVAL_BOX_MS = 400;
export const QUIET_REMOVAL_LEAD_MS = 140;
export const QUIET_REMOVAL_FLIGHT_MS = QUIET_REMOVAL_LEAD_MS + 420;
export const QUIET_REMOVAL_DRAIN_MS = 170;
export const QUIET_REMOVAL_LIFT_MS = 280;
export const QUIET_REMOVAL_LIFT_PX = 10;
export const QUIET_REMOVAL_GROW = 0.05;
const QUIET_REMOVAL_STAGGER_MS = 90;

export type QuietRemovalLook = "graveyard" | "exile";
type Move = Extract<AnimationEvent, { type: "ZoneChanged" }>;

interface QuietRemovalTiming {
  look: QuietRemovalLook;
  /** Unpaced delay; the whole effect, including its first cue, waits its turn. */
  staggerMs: number;
}

const quietByStep = new WeakMap<readonly AnimationEvent[], ReadonlyMap<AnimationEvent, QuietRemovalTiming>>();

/** Only explicit engine reports cover a move. Match the report to the last
 * move of that object, not every occurrence of its id in the step. */
export function classifyQuietRemovals(events: readonly AnimationEvent[]): ReadonlyMap<AnimationEvent, QuietRemovalTiming> {
  const cached = quietByStep.get(events);
  if (cached) return cached;
  const lastMove = new Map<number, Move>();
  const covered = new Set<Move>();
  for (const event of events) {
    if (event.type === "ZoneChanged") {
      lastMove.set(event.data.object_id, event);
    } else if (event.type === "CreatureDestroyed" || event.type === "PermanentSacrificed") {
      const move = lastMove.get(event.data.object_id);
      if (move?.data.from === "Battlefield") covered.add(move);
      lastMove.delete(event.data.object_id);
    }
  }
  const quiet = new Map<AnimationEvent, QuietRemovalTiming>();
  let graveyard = 0;
  let exile = 0;
  for (const event of events) {
    if (event.type !== "ZoneChanged" || covered.has(event)) continue;
    const { from, to } = event.data;
    if (from === "Battlefield" && to === "Graveyard") {
      quiet.set(event, { look: "graveyard", staggerMs: graveyard++ * QUIET_REMOVAL_STAGGER_MS });
    } else if (to === "Exile" && (from === "Battlefield" || from === "Graveyard" || from === "Hand" || from === "Library" || from === "Stack")) {
      quiet.set(event, { look: "exile", staggerMs: exile++ * QUIET_REMOVAL_STAGGER_MS });
    }
  }
  quietByStep.set(events, quiet);
  return quiet;
}
