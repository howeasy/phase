/**
 * A spell or ability whose every target is illegal (CR 608.2b): the approved
 * rose shake, then the card drops to wherever its paired move says it went.
 *
 * The engine's `ZoneChanged` for the card precedes the `StackResolved` that
 * names the outcome, and `StackResolved` is otherwise non-visual. The normalizer
 * therefore pre-scans one batch with {@link allTargetsIllegalFizzles} before it
 * builds steps, so the move can stand down and the drop inherits the move's
 * destination. Abilities have no card and no move: they shake and fade in place.
 *
 * Numbers are `design/animation-gaps/gaps-mockup.html` (`failing("shake")`):
 * line fades 100 ms, shake 170 ms, drop 200 ms starting at 180 ms.
 */

import type { GameEvent, ObjectId, Zone } from "../adapter/types.ts";
import { MOMENT_ROSE } from "./gapsMotion";
import { UNPLAYABLE_SHAKE_MS, UNPLAYABLE_SHAKE_PX } from "./unplayableCard";

/** The target line's fade from the mock-up. */
export const ALL_TARGETS_FIZZLE_LINE_FADE_MS = 100;
/** The rose shake, the same number as an unplayable card's release. */
export const ALL_TARGETS_FIZZLE_SHAKE_MS = UNPLAYABLE_SHAKE_MS;
/** The drop's own length. */
export const ALL_TARGETS_FIZZLE_DROP_MS = 200;
/** The drop starts after the shake has shown, not when it ends. */
export const ALL_TARGETS_FIZZLE_DROP_DELAY_MS = 180;
/** The whole beat: line and shake, then the drop finished. */
export const ALL_TARGETS_FIZZLE_TOTAL_MS =
  ALL_TARGETS_FIZZLE_DROP_DELAY_MS + ALL_TARGETS_FIZZLE_DROP_MS;
/** Side travel, the unplayable card's cap. */
export const ALL_TARGETS_FIZZLE_SHAKE_PX = UNPLAYABLE_SHAKE_PX;
/** The mock-up's rose edge while the card shakes. */
export const ALL_TARGETS_FIZZLE_ROSE = MOMENT_ROSE;
export const ALL_TARGETS_FIZZLE_EDGE =
  `0 0 0 2px ${ALL_TARGETS_FIZZLE_ROSE}, 0 0 14px 3px rgba(232,160,168,0.45)`;
/** The drop's dimming: `grayscale(.7) brightness(.8)` at 65% opacity. */
export const ALL_TARGETS_FIZZLE_DROP_OPACITY = 0.65;
export const ALL_TARGETS_FIZZLE_DROP_FILTER = "grayscale(0.7) brightness(0.8)";

/**
 * Every object in `events` whose resolution failed because all its targets
 * were illegal, mapped to the zone its stack exit moved it to (`null` for an
 * ability, which has no card to move).
 *
 * The move is read from the same batch even though it precedes the outcome:
 * the scan is the authority, never the event order.
 */
export function allTargetsIllegalFizzles(
  events: readonly GameEvent[],
): Map<ObjectId, Zone | null> {
  const destinations = new Map<ObjectId, Zone | null>();
  for (const event of events) {
    if (event.type !== "StackResolved") continue;
    if (event.data.outcome !== "AllTargetsIllegal") continue;
    destinations.set(event.data.object_id, null);
  }
  if (destinations.size === 0) return destinations;
  for (const event of events) {
    if (event.type !== "ZoneChanged" || event.data.from !== "Stack") continue;
    if (!destinations.has(event.data.object_id)) continue;
    destinations.set(event.data.object_id, event.data.to);
  }
  return destinations;
}

/** The mock-up's five side-shake positions: out, back, smaller, settle. */
export function allTargetsShakeFrames(): number[] {
  return [0, -ALL_TARGETS_FIZZLE_SHAKE_PX, ALL_TARGETS_FIZZLE_SHAKE_PX, -3, 0];
}

/**
 * Fade the visible target arcs of `objectId` over the mock-up's 100 ms.
 * `pace` is the fixed presentation pace. Returns the animations so the caller
 * can cancel them if the presentation is abandoned before its commit.
 */
export function fadeTargetArcs(objectId: ObjectId, pace: number): Animation[] {
  if (typeof document === "undefined" || !(pace > 0)) return [];
  const animations: Animation[] = [];
  const arcs = document.querySelectorAll<SVGGraphicsElement>(
    `[data-arrow-overlay] [data-arrow-key^="${objectId}-"]`,
  );
  for (const arc of arcs) {
    if (typeof arc.animate !== "function") continue;
    animations.push(
      arc.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        {
          duration: ALL_TARGETS_FIZZLE_LINE_FADE_MS * pace,
          easing: "ease-out",
          fill: "forwards",
        },
      ),
    );
  }
  return animations;
}
