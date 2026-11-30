/**
 * Where the stack is on screen, for the flights that start or end there.
 *
 * The panel docks to either edge, collapses to a tab, drags with the flex
 * layout and staggers its entries, so no fixed viewport fraction names a place
 * on it. Every point here is measured from the displayed stack, and only an
 * empty stack (nothing drawn to measure) falls back to the configured dock
 * side. Nothing here is game state.
 */

import type { ObjectId } from "../adapter/types.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import type { Point } from "./presenters/types.ts";

const COLLAPSED_TAB_SELECTOR = "[data-stack-collapsed-tab]";
const STACK_ENTRY_SELECTOR = "[data-stack-entry]";

/** The element's box when it is laid out, else `null`. */
function laidOutRect(element: Element | null): DOMRect | null {
  const rect = element?.getBoundingClientRect() ?? null;
  return rect && rect.width > 0 ? rect : null;
}

function centerOf(rect: DOMRect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** The collapsed panel's tab: the only part of the stack on screen then, so
 *  the entries' own boxes sit off the viewport and cannot be flown to. */
function collapsedTabPoint(): Point | null {
  const rect = laidOutRect(document.querySelector(COLLAPSED_TAB_SELECTOR));
  return rect ? centerOf(rect) : null;
}

/** An empty stack has nothing drawn: aim at the side the panel will dock to,
 *  where a cast's entry mounts. */
function dockedDefaultPoint(): Point {
  const left = usePreferencesStore.getState().stackDockSide === "left";
  return {
    x: window.innerWidth * (left ? 0.25 : 0.75),
    y: window.innerHeight * 0.4,
  };
}

function displayedEntryRects(): DOMRect[] {
  return [...document.querySelectorAll<HTMLElement>(STACK_ENTRY_SELECTOR)]
    .map((entry) => entry.getBoundingClientRect())
    .filter((rect) => rect.width > 0);
}

/**
 * Where an entry that is about to join the stack lands. Entries append at the
 * pile's end, so its slot is one measured stagger step past the last drawn
 * entry (the pile's own per-index offset, whatever the viewport changes it to).
 * A lone entry has no step to measure, so the arrival lands on it. A collapsed
 * panel shows only its tab; an empty stack aims at the configured dock side.
 */
export function stackArrivalPoint(): Point {
  const tab = collapsedTabPoint();
  if (tab) return tab;
  const entries = displayedEntryRects();
  const last = entries[entries.length - 1];
  if (!last) return dockedDefaultPoint();
  const previous = entries.length > 1 ? entries[entries.length - 2]! : null;
  const stepX = previous ? last.x - previous.x : 0;
  const stepY = previous ? last.y - previous.y : 0;
  return {
    x: last.x + stepX + last.width / 2,
    y: last.y + stepY + last.height / 2,
  };
}

/**
 * Where `objectId`'s entry sits on the stack, for a card that leaves it. A
 * grouped pile of identical entries answers for each member. When the entry
 * itself is not drawn (collapsed panel, an entry the pile has not mounted) the
 * tab, then the top drawn entry, stands in; an empty stack uses the dock side.
 */
export function stackDeparturePoint(objectId: ObjectId): Point {
  const tab = collapsedTabPoint();
  if (tab) return tab;
  const own = laidOutRect(
    document.querySelector(`[data-stack-entry="${objectId}"]`)
      ?? document.querySelector(`${STACK_ENTRY_SELECTOR}[data-grouped-ids~="${objectId}"]`),
  );
  if (own) return centerOf(own);
  const drawn = displayedEntryRects();
  const top = drawn[drawn.length - 1];
  return top ? centerOf(top) : dockedDefaultPoint();
}
