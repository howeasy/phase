/** Shared geometry, palette and dimming rule for combat/target arrows.
 *
 *  Source of truth: section 4 ("Arrows", Proposed view) of `.mockup.html`, whose
 *  `drawArrows(true)` renders the approved treatment. Every arrow layer composes
 *  `CombatArrow`, so weights, colours, the notched head and the dim rule cannot
 *  drift between attack, block and stack arcs. */

export type ArrowTone = "attack" | "block" | "target";

export const ARROW_TONE_COLORS: Record<ArrowTone, string> = {
  attack: "#fb923c",
  block: "#38bdf8",
  target: "#a3e635",
};

/** Notched head from the approved mock-up. */
export const ARROW_HEAD_PATH = "M0,0 L3.6,1.8 L0,3.6 L.9,1.8 Z";
export const ARROW_HEAD_MARKER_WIDTH = 3.6;
export const ARROW_HEAD_MARKER_HEIGHT = 3.6;
export const ARROW_HEAD_REF_X = 2.2;
export const ARROW_HEAD_REF_Y = 1.8;

/** Arrows that concern the viewer draw at 3.5px, everything else at 2.5px.
 *  The owner asked for ~30% less weight than the approved mock-up's 5/3.5px;
 *  shapes, palette and the notched head are unchanged. */
export const ARROW_CONCERNING_WIDTH = 3.5;
export const ARROW_QUIET_WIDTH = 2.5;
/** The dark edge under the line. Thinner and fainter in step with the line, so
 *  the treatment softens instead of turning every arrow into an outline. */
export const ARROW_UNDER_STROKE_EXTRA = 2.5;
export const ARROW_UNDER_STROKE_OPACITY = 0.55;

export const ARROW_BLOCKED_DASH = "9 7";
export const ARROW_BLOCKED_OPACITY = 0.6;
export const ARROW_DIMMED_OPACITY = 0.15;

export const ARROW_FLOW_DASH = "2 22";
export const ARROW_FLOW_WIDTH = 1.1;
export const ARROW_FLOW_OPACITY = 0.75;

/** Softer than the mock-up's 6px halo, to match the lighter line. */
export const ARROW_GLOW_FILTER = (color: string) => `drop-shadow(0 0 4px ${color})`;

/** How far the head stops short of the surface it points at. The head is drawn
 *  backwards from this point, so a small gap keeps it in front of the card, HUD
 *  plate or stack row instead of letting the surface paint over it. */
export const ARROW_ENDPOINT_GAP = 6;

/** What the pointer or keyboard focus currently rests on. A stack entry carries
 *  both `data-stack-entry` and `data-object-id`, and both resolve to the object
 *  identity this rule compares against. `ids` lists every object a grouped
 *  surface (collapsed pile, grouped stack entry) stands for, so a hidden member
 *  keeps its arrow lit while its representative is hovered. */
export type ArrowFocusTarget =
  | { kind: "object"; id: string; ids?: readonly string[] }
  | { kind: "player"; id: string };

export interface ArrowEndpoints {
  objectIds?: readonly (number | string)[];
  playerIds?: readonly (number | string)[];
}

/** True when an arrow is attached to the focused card, HUD or stack entry and
 *  must therefore stay legible while every unattached arrow dims. */
export function arrowAttachedToFocus(
  focus: ArrowFocusTarget | null,
  endpoints: ArrowEndpoints,
): boolean {
  if (focus == null) return false;
  if (focus.kind === "player") {
    return (endpoints.playerIds ?? []).some((id) => String(id) === focus.id);
  }
  const focusIds = focus.ids ?? [focus.id];
  return (endpoints.objectIds ?? []).some((id) => focusIds.includes(String(id)));
}

/** True when a focus exists and this arrow is not attached to it. */
export function arrowIsDimmed(
  focus: ArrowFocusTarget | null,
  endpoints: ArrowEndpoints,
): boolean {
  return focus != null && !arrowAttachedToFocus(focus, endpoints);
}
