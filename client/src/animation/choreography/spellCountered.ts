import { markCounterFizzle } from "../counterFizzle.ts";
import type { Choreography } from "../presenters/types.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";

/**
 * CR 701.6a: a countered spell is removed from the stack. The fizzle plays
 * where the entry sits: two weak flickers while it greys, then it thins out
 * upward with embers and smoke, and the card appears in its destination.
 */
export const presentSpellCountered: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "SpellCountered") return;
  const { classic, reduceMotion } = context;
  const pace = context.pace * (effect.pacing ?? 1);

  const { object_id } = event.data;
  // Marked even when nothing is drawn (reduced motion, instant speed): the
  // spell's move must still stand down and let the destination show it.
  markCounterFizzle(object_id);
  if (reduceMotion || !(pace > 0)) return;

  const rect = classic.objectRect(object_id);
  if (!rect) return;
  classic.spawnFizzle({
    objectId: object_id,
    position: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    // A face the viewer may not see stays a card back.
    snapshot: visiblePreEventSnapshot(object_id),
    pace,
  });
};
