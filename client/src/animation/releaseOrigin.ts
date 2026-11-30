/**
 * Where a dragged card was let go, so its cast or play starts from that point
 * instead of from its old hand slot (owner, 2026-11-29). A drag moves the card
 * by a composited transform; once the pointer is released the hand surface
 * springs home, and the engine's step may present several hundred milliseconds
 * later. By then the live card no longer marks the release point, so the
 * gesture records it here when its release is a play, and the presentation
 * consumes it once.
 *
 * Entries are short-lived: a play that presents after the TTL falls back to the
 * live surface, exactly like a click cast. Nothing here is game state.
 */

import type { ObjectId } from "../adapter/types.ts";

export interface ReleaseOrigin {
  /** The card's centre in viewport coordinates. */
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  /** The card's in-plane rotation (the hand fan angle) at release. */
  readonly angleDeg: number;
  /** When it was recorded, on `performance.now()`. */
  readonly atMs: number;
}

/** A release point older than this cannot belong to the step now presenting. */
export const RELEASE_ORIGIN_TTL_MS = 12_000;

const origins = new Map<ObjectId, ReleaseOrigin>();

/** Record `objectId`'s release point, replacing an earlier one. */
export function rememberReleaseOrigin(
  objectId: ObjectId,
  origin: Omit<ReleaseOrigin, "atMs">,
  now = performance.now(),
): void {
  if (!(origin.width > 0) || !(origin.height > 0)) return;
  origins.set(objectId, { ...origin, atMs: now });
}

/** The element's in-plane rotation from its own transform, in degrees. A
 *  carried card's fan angle is cancelled on an inner wrapper, so its outer
 *  transform carries no rotation; the reduced-motion surface rotates the outer
 *  element instead. */
function rotationDeg(element: HTMLElement): number {
  const inline = element.style.transform;
  const computed = inline === "" ? getComputedStyle(element).transform : inline;
  if (!computed || computed === "none") return 0;
  const rotate = /rotate\(\s*(-?[\d.]+)deg\s*\)/.exec(computed);
  if (rotate) return Number(rotate[1]);
  const matrix = /matrix\(\s*([^)]+)\)/.exec(computed);
  if (matrix) {
    const [a, b] = matrix[1].split(",").map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) return (Math.atan2(b, a) * 180) / Math.PI;
  }
  return 0;
}

/** Measure the released card's pose at the gesture's end. The outer drag
 *  surface carries the composited offset, so its viewport rect is where the
 *  card actually is. */
export function rememberReleaseFromElement(
  objectId: ObjectId,
  element: HTMLElement | null,
  now = performance.now(),
): void {
  if (element === null) return;
  const rect = element.getBoundingClientRect();
  // Layout size, like `measureSurface`, so a fanned card is not reported as
  // its rotated bounding box; a synthetic surface may have no layout size.
  const width = element.offsetWidth > 0 ? element.offsetWidth : rect.width;
  const height = element.offsetHeight > 0 ? element.offsetHeight : rect.height;
  rememberReleaseOrigin(
    objectId,
    {
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      width,
      height,
      angleDeg: rotationDeg(element),
    },
    now,
  );
}

/** Take `objectId`'s release point for one presentation, dropping it and any
 *  stale entry. `null` when the card was clicked, or the release is too old. */
export function takeReleaseOrigin(
  objectId: ObjectId,
  now = performance.now(),
): ReleaseOrigin | null {
  const origin = peekReleaseOrigin(objectId, now);
  origins.delete(objectId);
  return origin;
}

/** Inspect `objectId`'s release point without consuming it. */
export function peekReleaseOrigin(
  objectId: ObjectId,
  now = performance.now(),
): ReleaseOrigin | null {
  const origin = origins.get(objectId);
  if (!origin) return null;
  return now - origin.atMs <= RELEASE_ORIGIN_TTL_MS ? origin : null;
}

/** Forget a recorded release (a fresh lift, an abandoned session). */
export function clearReleaseOrigin(objectId: ObjectId): void {
  origins.delete(objectId);
}

/** Test/session teardown. */
export function clearReleaseOrigins(): void {
  origins.clear();
}
