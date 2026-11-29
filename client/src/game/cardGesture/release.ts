/**
 * One release decision for every card surface.
 *
 * The decision is pure and is taken from the POINTER at release, never from a
 * trailing card position: the pointer decides where the card was let go, and a
 * flick that never got the card under it still releases at the pointer.
 *
 * Sources differ only in their band and in what `play` means to their caller
 * (a hand/wing `playCard`, the companion's `CompanionToHand`, the commander's
 * `CastSpell`). The client never decides legality here: `eligible` is the
 * engine-authored affordance the surface already gates its action on, and a
 * release only chooses between the surface's own submit action, its reorder,
 * and an owned return.
 *
 * `hold` exists for part 2 (a release over a target waits for the target's
 * answer). Slice 1 has no live prompt, so no caller produces it; it is part of
 * the contract so part 2 can extend the same seam instead of adding a second
 * decision.
 */

export type CardGestureSource = "hand" | "wing" | "companion" | "commander";

/** Part 2 adds `"target" | "blocked"`; slice 1 only ever releases into empty space. */
export type ReleaseSurface = { readonly kind: "empty" };

export const EMPTY_RELEASE_SURFACE: ReleaseSurface = { kind: "empty" };

export type CardRelease =
  | { readonly kind: "play" }
  | { readonly kind: "reorder" }
  | { readonly kind: "return" }
  | { readonly kind: "hold" }
  /** Ineligible card let go above its play line: shake, then glide home. */
  | { readonly kind: "refuse" };

/** Framer's pan start; anything past it is a drag, not a click. */
export const PAN_START_PX = 3;
/** Hand cards need a deliberate upward commitment so lateral reorder stays safe. */
export const HAND_PLAY_THRESHOLD_PX = -64;
/** Wing cards and companions cast from a shallower flick. */
export const WING_PLAY_THRESHOLD_PX = -20;
export const COMPANION_PLAY_THRESHOLD_PX = -20;
/** The commander arms upward and vertically dominant, re-checked at release. */
export const COMMANDER_ARM_PX = 80;

export interface GestureOffset {
  readonly x: number;
  readonly y: number;
}

export interface CardReleaseInput {
  readonly source: CardGestureSource;
  /** Pointer offset from the grab point in px (Framer's `info.offset`). */
  readonly offset: GestureOffset;
  /** Release landed inside the hand fan (hand only). */
  readonly insideHand: boolean;
  /** The hand's displayed order maps 1:1 onto `player.hand` and no cast is pending. */
  readonly reorderAllowed: boolean;
  /** The surface's engine-authored action is currently offered. */
  readonly eligible: boolean;
  /** An overlay owns the board (interactionDisabled). */
  readonly disabled: boolean;
  /** A live prompt the release answers (part 2); false everywhere in slice 1. */
  readonly livePrompt: boolean;
}

export function movedPastPanStart(offset: GestureOffset): boolean {
  return Math.hypot(offset.x, offset.y) > PAN_START_PX;
}

/** The commander mock-up's rule: at least 80 px up and more up than sideways. */
export function isCommanderArmed(offset: GestureOffset): boolean {
  return -offset.y >= COMMANDER_ARM_PX && -offset.y > Math.abs(offset.x);
}

/** Whether this source's release would submit, recomputed on every sample. */
export function isCardArmed(source: CardGestureSource, offset: GestureOffset): boolean {
  switch (source) {
    case "hand":
      return offset.y < HAND_PLAY_THRESHOLD_PX;
    case "wing":
      return offset.y < WING_PLAY_THRESHOLD_PX;
    case "companion":
      return offset.y < COMPANION_PLAY_THRESHOLD_PX;
    case "commander":
      return isCommanderArmed(offset);
  }
}

export function decideCardRelease(input: CardReleaseInput): CardRelease {
  // The overlay own the board: a gesture that was already active when it
  // appeared must not send anything behind it.
  if (input.disabled) return { kind: "return" };
  if (input.livePrompt) return { kind: "hold" };
  // The hand's reorder branch stays first, exactly as before: a release inside
  // the fan never casts, and a sorted/filtered hand sends nothing at all.
  if (input.source === "hand" && input.insideHand) {
    return input.reorderAllowed ? { kind: "reorder" } : { kind: "return" };
  }
  // No legal play for this card right now. Below its play line that is today's
  // plain return; above it the owner's approved refusal plays (rose edge, a
  // short shake, then the glide home).
  if (!input.eligible) {
    return isCardArmed(input.source, input.offset) ? { kind: "refuse" } : { kind: "return" };
  }
  switch (input.source) {
    case "hand":
      return input.offset.y < HAND_PLAY_THRESHOLD_PX
        ? { kind: "play" }
        : { kind: "return" };
    case "wing":
      return input.offset.y < WING_PLAY_THRESHOLD_PX
        ? { kind: "play" }
        : { kind: "return" };
    case "companion":
      return input.offset.y < COMPANION_PLAY_THRESHOLD_PX
        ? { kind: "play" }
        : { kind: "return" };
    case "commander":
      return isCommanderArmed(input.offset) ? { kind: "play" } : { kind: "return" };
  }
}
