import { ARROW_ENDPOINT_GAP } from "./arrowVisuals.ts";

export interface Point {
  x: number;
  y: number;
}

/** A tilted element's own box about the same centre as its measured bounds. */
export interface RotatedOutline {
  width: number;
  height: number;
  /** Clockwise rotation about the box centre, in degrees. */
  angleDeg: number;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Present when the element is tilted: `width`/`height` above are the
   *  transformed box's bounds, so the edge test runs against this outline. */
  outline?: RotatedOutline;
}

export function getArcPath(from: Point, to: Point): string {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  // Coincident endpoints (a self-target, or two anchors overlapping mid-layout):
  // the perpendicular unit vector `-dy/dist` is 0/0 = NaN, which propagates into
  // the control point (NaN * 0 is still NaN) and yields an invalid `d` attribute.
  // There is no arc to draw, so emit a degenerate line instead.
  if (dist === 0) {
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  // Perpendicular offset for curve — proportional to distance
  const offset = Math.min(80, dist * 0.3);
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = mx + nx * offset;
  const cy = my + ny * offset;
  return `M ${from.x} ${from.y} Q ${cx} ${cy} ${to.x} ${to.y}`;
}

/** How far a centred box of `width`×`height` travels along the unit direction
 *  `(ux, uy)` before it hits an edge. */
function boxEdgeDistance(width: number, height: number, ux: number, uy: number): number {
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const tx = ux === 0 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(ux);
  const ty = uy === 0 ? Number.POSITIVE_INFINITY : halfHeight / Math.abs(uy);
  const distance = Math.min(tx, ty);
  return Number.isFinite(distance) ? distance : 0;
}

/** How far `center` travels along the unit direction `(ux, uy)` before it hits
 *  the rect's edge. A tilted element is tested against its own turned outline:
 *  rotating the ray into the card's frame keeps the distance unchanged, so a
 *  quarter-turned card answers with its visible width and height (not the
 *  portrait box), and an arbitrary tilt meets the actual edge. */
function edgeDistance(rect: RectLike, ux: number, uy: number): number {
  const outline = rect.outline;
  if (!outline) return boxEdgeDistance(rect.width, rect.height, ux, uy);
  const radians = (outline.angleDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return boxEdgeDistance(
    outline.width,
    outline.height,
    cos * ux + sin * uy,
    -sin * ux + cos * uy,
  );
}

/** How far from each anchor's centre, as a share of the way to its edge, an
 *  arrow between two nearly touching anchors starts and ends. */
export const CLOSE_ANCHOR_REACH = 0.25;

/**
 * The two points an arrow between two boxed anchors should actually connect:
 * where the centre-to-centre line leaves the source box and where it reaches
 * the target box, each pulled back by `ARROW_ENDPOINT_GAP`.
 *
 * The mock-up draws arcs edge to edge — its head sits on the target's near
 * edge, never under it. Connecting centres instead buries the notched head
 * behind the card or HUD plate, which is why an attack on the local player
 * appeared to stop at the slim bar with no head: the bar (z-40) paints over the
 * combat layer (z-30).
 */
export function trimArrowEndpoints(
  from: RectLike,
  to: RectLike,
  gap: number = ARROW_ENDPOINT_GAP,
  /** Set for card-to-card arrows, which draw over both ends. Leave unset where
   *  an end is a plate that paints above the arrow layer. */
  closeReach?: number,
): { from: Point; to: Point } {
  const fromCenter = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
  const toCenter = { x: to.left + to.width / 2, y: to.top + to.height / 2 };
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (!Number.isFinite(distance) || distance <= 1) {
    return { from: fromCenter, to: toCenter };
  }
  const ux = dx / distance;
  const uy = dy / distance;
  const startDistance = edgeDistance(from, ux, uy);
  const endDistance = edgeDistance(to, -ux, -uy);
  // Overlapping boxes (a card on top of its own stack row) leave no segment
  // between their facing edges; keep the centres rather than emit a path whose
  // ends have swapped.
  const span = distance - startDistance - endDistance;
  if (span <= 2) {
    return { from: fromCenter, to: toCenter };
  }
  // Adjacent boxes can leave less room than two gaps; shrink the gap so the
  // endpoints never cross (which would flip the path and the head).
  const inset = Math.min(gap, (span - 2) / 2);
  // Distances along the centre line from the source centre.
  let start = startDistance + inset;
  let end = distance - endDistance - inset;
  // Nearly touching boxes (a blocker right under its attacker) leave only a
  // stub between the edges. Reach well into both instead, in proportion to
  // their size, so the arrow reads on every screen.
  if (closeReach !== undefined && end - start < (startDistance + endDistance) / 2) {
    start = startDistance * closeReach;
    end = distance - endDistance * closeReach;
  }
  return {
    from: { x: fromCenter.x + ux * start, y: fromCenter.y + uy * start },
    to: { x: fromCenter.x + ux * end, y: fromCenter.y + uy * end },
  };
}
