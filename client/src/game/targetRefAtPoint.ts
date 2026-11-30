import type { TargetRef } from "../adapter/types.ts";

function numericAttribute(element: Element, name: string): number | null {
  const value = element.getAttribute(name);
  if (value === null || value.trim() === "") return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id >= 0 ? id : null;
}

/** The nearest rendered surface, not a search through legal targets behind it.
 * Stack abilities publish their choice id separately from their source id.
 * Grouped cards resolve only the visible representative; never guess a member. */
export function targetRefForElement(element: Element): TargetRef | null {
  const surface = element.closest("[data-target-object-id], [data-object-id], [data-player-hud]");
  if (!surface) return null;
  const control = element.closest("button, [role='button'], input, select, textarea, a");
  if (control && control !== surface && surface.contains(control) && !control.hasAttribute("data-hud-target")) return null;
  // A collapsed pile is a choice of identities, not an implicit pick of its
  // representative. Expand it or use the existing click picker first.
  const grouped = surface.getAttribute("data-grouped-ids")?.trim().split(/\s+/);
  if (grouped && grouped.length > 1) return null;
  const object = numericAttribute(surface, "data-target-object-id")
    ?? numericAttribute(surface, "data-object-id");
  if (object !== null) return { Object: object };
  const player = numericAttribute(surface, "data-player-hud");
  return player === null ? null : { Player: player };
}

/** Pointer capture does not change this hit test. Overlays remain occluders;
 * the SVG arrow is pointer-events:none. Empty space is not a target. */
export function targetRefAtPoint(x: number, y: number): TargetRef | null {
  const element = document.elementFromPoint(x, y);
  return element ? targetRefForElement(element) : null;
}

/** An upward attack gesture may select on empty table, never through a card,
 * a HUD control, a collapsed group, or an overlay that rejected hit testing. */
export function isEmptyPlaySurfaceAtPoint(x: number, y: number): boolean {
  const element = document.elementFromPoint(x, y);
  return element !== null && element.closest("[data-play-surface]") !== null
    && element.closest("[data-object-id], [data-player-hud], button, [role='button'], input, select, textarea, a") === null;
}
