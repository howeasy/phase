import type { GameEvent, GameState, Zone } from "../adapter/types";
import type { SurfaceBounds } from "../components/animation/cardVfx/cardAnchors.ts";
import type { CombatStrikeBand } from "./combatStrike";
import { damageCauseOf } from "./damageCause";
import { COUNTER_FLOAT_MS, COUNTER_LAND_MS } from "./markerTiming";

/** Visual effects tier.
 *  - `full`: New-style card flights with a drop shadow, and landing dust when
 *    a card lands on the battlefield. Pixel ratio is capped lower on touch
 *    devices than on desktop.
 *  - `reduced`: the same flights and paths, with no shadow or dust, at a pixel
 *    ratio no higher than `full`'s touch cap.
 *  - `minimal`: today's animations in either style; no overlay, canvas or
 *    renderer is created.
 *  Non-flight effects keep their own tier gates. */
export type VfxQuality = "full" | "reduced" | "minimal";

/** Card-animation style, independent of {@link VfxQuality}. `"webgl"` is the
 *  New style: WebGL card effects drawn on the shared overlay. `"classic"` is the
 *  pre-overlay DOM/framer-motion animations, the same path the New style falls
 *  back to when WebGL is unavailable. */
export type CardAnimationStyle = "webgl" | "classic";

/** Continuous animation-speed multiplier. `0` short-circuits the Director's
 *  queue entirely (the legacy "instant" mode); a directly enqueued step can
 *  still present Classic at zero duration. Category pacing 0 instead disables
 *  that category. Values above 1 slow things down; below 1 speed things up.
 *  The slider in settings exposes this directly. */
export const ANIMATION_SPEED_DEFAULT = 1.0;
export const ANIMATION_SPEED_MIN = 0;
export const ANIMATION_SPEED_MAX = 2;
export const ANIMATION_SPEED_STEP = 0.05;

/** Per-category pacing multipliers applied to event durations *before* the
 *  global animation-speed multiplier. The `category()` lookup below routes
 *  every animated event into exactly one of these buckets. */
export type PacingCategory = "effects" | "combat" | "banners";

export const PACING_CATEGORIES: readonly PacingCategory[] = ["effects", "combat", "banners"] as const;

// Per-category labels/descriptions are frontend-authored display text and are
// translated at the render site via `t("pacing.labels.<category>")` /
// `t("pacing.descriptions.<category>")` (settings namespace).

export const PACING_DEFAULT = 1.0;
export const PACING_MIN = 0;
export const PACING_MAX = 2;
export const PACING_STEP = 0.05;

export function defaultPacingMultipliers(): Record<PacingCategory, number> {
  return { effects: PACING_DEFAULT, combat: PACING_DEFAULT, banners: PACING_DEFAULT };
}

/** Maps an event type to its pacing category. Anything not listed falls into
 *  `"effects"`. Keep the table sparse — only events that need a non-default
 *  category appear here. */
const EVENT_PACING_CATEGORY: Record<string, PacingCategory> = {
  DamageDealt: "combat",
};

export function eventCategory(eventType: string): PacingCategory {
  return EVENT_PACING_CATEGORY[eventType] ?? "effects";
}

/** The events a choreography can be asked to present. It is the engine's
 *  event union; presentation never synthesizes an event of its own. */
export type AnimationEvent = GameEvent;

export interface StepEffect {
  event: AnimationEvent;
  duration: number;
  /** This effect's combat strike band, decided once by `normalizeEvents` from
   *  the pre-event state. Absent for non-combat damage and for calls with no
   *  pre-event state (today's fixed slam). */
  strikeBand?: CombatStrikeBand;
  /** The pacing multiplier of this effect's category, already applied to
   *  `duration`. Presentation scales a Classic card flight's own clock and its
   *  stagger by the same value, so the flight cannot outlast the paced step.
   *  Absent (as in hand-built test steps) means neutral pacing. */
  pacing?: number;
  /** For a drawn card: the gap before the next draw into the same hand, before
   *  pacing. Absent when the presented plan needs no per-draw stagger covered
   *  by the step (the New style batches its own flights by route). */
  drawStaggerMs?: number;
  /** On an `AllTargetsIllegal` `StackResolved`: where the spell's paired
   *  `ZoneChanged` moved it, or `null` for an ability (no card, no drop). Read
   *  by the fizzle presentation; absent on every other effect. */
  fizzleDestination?: Zone | null;
  /** A shuffle following a library→battlefield leg must not precede the
   * committed slot that the fetched card actually lands on. */
  fetchedIds?: number[];
  /** This stack exit belongs to the spell whose tokens mount at commit. Its
   * source stays on screen through the creation cue, then departs. */
  leavesAfterTokens?: true;
}

export interface AnimationStep {
  effects: StepEffect[];
  duration: number;
}

export type PositionSnapshot = Map<number, SurfaceBounds>;

/** Combat pacing defaults (normal speed). */
export const COMBAT_ENGAGEMENT_DURATION_MS = 900;

/** One milled card's flight, before pace, and the gap between consecutive
 *  cards. Every card keeps the gap; the step lasts until the last one lands. */
export const MILL_REVEAL_FLIGHT_MS = 350;
export const MILL_REVEAL_STAGGER_MS = 80;
/** Classic shatter plays after its source face is ready. */
export const DEATH_SHATTER_MS = 600;

/** A revealed fan keeps every card's flight, reading hold and stagger. */
export const REVEAL_FAN_FLIGHT_MS = 320;
export const REVEAL_FAN_HOLD_MS = 1200;
export const REVEAL_FAN_STAGGER_MS = 70;

/** How long a card VFX layer may hold an effect before handing it back to
 *  Classic (its face-readiness deadline). A step that covers a deferred
 *  fallback must include this, so the fallback is not squeezed to fit. */
export const CARD_VFX_FALLBACK_MAX_MS = 150;

/** Base duration of the meld forge-and-flip animation, before pacing. */
export const MELD_FORGE_DURATION_MS = 3200;

/**
 * Phase boundaries of the meld animation, as fractions of its duration: the
 * two cards gather over the anvil, take three hammer blows, fuse into one
 * white-hot blank, and the blank turns over to the combined oversized face.
 * The tail after `flipped` holds the revealed card while it cools.
 */
export const MELD_FORGE_PHASES = {
  gathered: 0.2,
  strikes: [0.3, 0.4, 0.5],
  fused: 0.58,
  flipped: 0.8,
} as const;

/** The step a token's creation takes: one frame, so the commit is immediate. */
export const TOKEN_MOUNT_STEP_MS = 16;
/** The buff glow's full length, and how long it holds the commit back. */
export const PT_GLOW_MS = 700;
export const PT_GLOW_STEP_MS = 150;

export const EVENT_DURATIONS: Record<string, number> = {
  ZoneChanged: 400,
  DamageDealt: COMBAT_ENGAGEMENT_DURATION_MS,
  LifeChanged: 300,
  SpellCast: 500,
  CreatureDestroyed: 400,
  // The entrance plays on the card's mount, after the commit: no beat before it.
  TokenCreated: TOKEN_MOUNT_STEP_MS,
  CounterAdded: COUNTER_LAND_MS + COUNTER_FLOAT_MS,
  CounterRemoved: COUNTER_LAND_MS + COUNTER_FLOAT_MS,
  Melded: MELD_FORGE_DURATION_MS,
  // The boundary pump glow starts here and runs on (PT_GLOW_MS) while the new
  // numbers commit.
  PowerToughnessChanged: PT_GLOW_STEP_MS,
  // A permanent turns over in place: 130 ms to edge-on, 130 ms back.
  Transformed: 260,
  TurnedFaceUp: 260,
  TurnedFaceDown: 260,
  // The equipment/Aura tucks under its host.
  Attached: 220,
  // A card-sized copy of an activated ability's source glides to the stack.
  AbilityActivated: 220,
  // The creature slides to its new controller's board (240 ms), and that
  // board's rose edge starts at 180 ms and runs 420 ms.
  ControllerChanged: 600,
  // Only the presenter knows which seat surfaces actually lift or reflow.
  PlayerLost: 0,
};

export const DEFAULT_DURATION = 200;

/**
 * A card drawn in the Classic style travels from its library to its hand slot
 * in this long (before the animation-speed multiplier), and two draws into the
 * same hand in one step leave this far apart. The step's duration covers the
 * last flight of each hand, so a draw never adds a second timed step. The New
 * style's layer batches its own flights by route instead — see
 * {@link CardDrawPresentation}.
 */
export const CARD_DRAW_FLIGHT_MS = 450;
export const CARD_DRAW_FLIGHT_STAGGER_MS = 120;
/** Reduced motion fades the card in place in this long instead of a flight. */
export const CARD_DRAW_FADE_MS = 250;

/** How the resolved presentation draws a card, which decides what the drawn
 *  card's step must cover:
 *  - `new`: the card VFX layer's own flight, batched by route with the full
 *    90 ms gap, plus a deferred Classic fallback.
 *  - `flight`: the Classic DOM flight and its per-draw stagger.
 *  - `fade`: reduced motion's in-place fade and its per-draw stagger. */
export type CardDrawPresentation = "new" | "flight" | "fade";

/** How long the card slam's flight phase takes before impact (ms, before the
 *  speed multiplier). */
export const CARD_SLAM_FLIGHT_MS = 200;

/** How long a slam with no combat band lasts in total (ms, before the speed
 *  multiplier): today's 200 ms flight, 80 ms recoil and 220 ms return become
 *  one continuous 500 ms swing. */
export const CARD_SLAM_TOTAL_MS = 500;

/** How long a slam with no combat band takes to return: the rest of its total.
 *  Combat bands live in `combatStrike`. */
export const CARD_SLAM_RETURN_MS = CARD_SLAM_TOTAL_MS - CARD_SLAM_FLIGHT_MS;

export function isPlayerDamageAnimationEvent(event: AnimationEvent, playerId: number): boolean {
  return event.type === "DamageDealt" && "Player" in event.data.target && event.data.target.Player === playerId;
}

/** How long a card VFX damage cause (a thrown fireball, a lightning strike)
 *  takes to reach its target (ms, before speed multiplier). */
export const DAMAGE_CAUSE_IMPACT_MS = 440;

/** When `event`'s hit lands. `causeState` is the pre-event state when card VFX
 *  present damage causes (`damageCauseOf`), else `null`. `strikeBand` is the
 *  band the normalizer carried on the effect; without one (non-combat damage,
 *  no pre-event state) the fixed slam timing is today's. */
export function impactDelayMsForAnimationEvent(
  event: AnimationEvent,
  causeState: GameState | null = null,
  strikeBand?: CombatStrikeBand,
): number {
  if (event.type === "DamageDealt") {
    if ("Player" in event.data.target) {
      return damageCauseOf(event, causeState)
        ? DAMAGE_CAUSE_IMPACT_MS
        : (strikeBand?.flightMs ?? CARD_SLAM_FLIGHT_MS);
    }
    // A creature strike lands when its slam does; only a carried band (a
    // combat hit normalized from the pre-event state) reports it.
    return strikeBand?.flightMs ?? 0;
  }
  return 0;
}

/**
 * How long after its step begins a life change for `playerId` visually lands,
 * before the speed multiplier.
 *
 * A life change is presented by whatever hit caused it — a card slam or damage
 * cause for direct player damage — so the delay comes from that impact event,
 * and is zero when the change has no hit behind it (a drain, a paid cost). The
 * displayed total, its flash, and the impact VFX must land together, so every
 * one of them resolves the delay here rather than each picking its own impact
 * event out of the step.
 */
export function lifeChangeImpactDelayMs(
  effects: readonly StepEffect[],
  playerId: number,
  causeState: GameState | null = null,
): number {
  const playerDamageEffect = effects.find(
    (effect) => isPlayerDamageAnimationEvent(effect.event, playerId),
  );
  return playerDamageEffect
    ? impactDelayMsForAnimationEvent(playerDamageEffect.event, causeState, playerDamageEffect.strikeBand) * (playerDamageEffect.pacing ?? 1)
    : 0;
}

/** Base "your turn / opponent's turn" banner display duration, before any
 *  pacing multipliers apply. */
export const TURN_BANNER_DURATION_MS = 1500;

/** Base time an ability roll's result stays on screen after its dice or coin
 *  land, before the animation speed multiplier. The overlay's close countdown
 *  starts at the landing (uiStore `settleDiceRoll`), so a result that lands
 *  within `DICE_ROLL_LANDING_TIMEOUT_MS` keeps its full beat however long the
 *  3D chunk and WebGL took to start. */
export const DICE_RESULT_HOLD_MS = 1200;

/** Floor for that beat at fast animation speeds, so the result stays readable
 *  however fast the tumble plays. Instant speed (0) skips the overlay instead. */
export const DICE_RESULT_MIN_HOLD_MS = 800;

/** Base minimum time an ability roll stays on screen from when it shows,
 *  before the animation speed multiplier: about one tumble plus the result's
 *  beat. A result that shows at once (the static face under reduced motion or
 *  without WebGL) gets about the time an animated roll takes. */
export const DICE_ROLL_MIN_DURATION_MS = 2400;

/** Wall-clock wait for an ability roll's landing report, after which its
 *  result shows as the static face and counts down from there (a 3D chunk that
 *  never arrives, or a renderer that stops drawing). It is not speed-scaled: it
 *  must outlast the slowest landing, a 3.2s tumble at the slowest speed, plus
 *  the 3D chunk's load and WebGL start-up. */
export const DICE_ROLL_LANDING_TIMEOUT_MS = 8000;
