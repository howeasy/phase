// ─── Choreography presenters ───
// What an event choreography is allowed to ask for. A choreography receives one
// of these and does nothing else: every element, particle, position, timer and
// card VFX offer goes through here, so the same body runs above the Classic
// DOM presentation and above the card VFX layer.

import type { ObjectId, PlayerId, TargetRef } from "../../adapter/types.ts";
import type { MeldForgePiece } from "../../components/animation/MeldForgeAnimation.tsx";
import type { MillCard } from "../../components/animation/MillRevealAnimation.tsx";
import type { BatchTiming } from "../batchTiming.ts";
import type { RGB } from "../../components/animation/particleSystem.ts";
import type { AnimationImageSnapshot } from "../../components/animation/ResolvedAnimationImage.tsx";
import type {
  CardVfxSpec,
  DamageBlowSpec,
  DamageKnockbackSpec,
} from "../../components/animation/cardVfx/cardVfxSpecs.ts";
import type { StepEffect, VfxQuality } from "../types.ts";
import type { CardPose } from "../../components/animation/cardVfx/cardAnchors.ts";

export interface Point {
  x: number;
  y: number;
}

export interface CardRect extends Point {
  width: number;
  height: number;
  angleDeg?: number;
}

export interface Size {
  width: number;
  height: number;
}

/** A measured hand slot: its viewport box plus the rotations the settled card
 *  holds. An unmounted opponent hand uses its visible library pile instead. */
export interface HandSlotLanding extends CardRect {
  /** Resting fan rotation of the committed slot, in degrees. */
  angleDeg?: number;
  /** The settled face's own rotation. An opponent's hand thumbnail is drawn
   *  turned 180° inside its slot, so a revealed card lands facing that way. */
  facingDeg?: number;
  /** A small, stationary card beside an offscreen seat's plate, never over life. */
  cue?: "seat";
}

export interface ActiveFloat {
  id: number;
  value: number;
  position: Point;
  color: string;
  pace: number;
  damage?: { width: number; height: number; angleDeg: number; still: boolean };
}

export interface DeathClone {
  id: number;
  position: CardRect;
  cardName: string | null;
}

/** Which quiet removal a Classic box shows: a card leaving for the graveyard,
 *  or one going to exile. */
export type QuietRemovalLook = "graveyard" | "exile";

/** A quiet removal's Classic box: a grey nameplate that shrinks and fades, or
 *  a pale glowing plate that rises and fades. */
export interface QuietRemoval {
  id: number;
  /** The object leaving; its board surface hides when this box starts and
   *  stays hidden until the presented snapshot commits. */
  objectId: ObjectId;
  look: QuietRemovalLook;
  position: CardRect;
  /** The card's name when the engine has shown its face to this viewer. */
  cardName: string | null;
  /** The pace the box plays at; `0` ends it at once, as the neighbours do. */
  timeScale: number;
  /** Opacity only: no shrink, no rise. */
  reduceMotion: boolean;
  /** How long after the step starts this box appears, already paced: cards
   *  leaving together stagger 90 ms apart. The card stays visible until then. */
  delayMs: number;
  /** The snapshot the presentation animates; the veil releases on its commit. */
  snapshotSeq: number;
}

export type QuietRemovalRequest = Omit<QuietRemoval, "id">;

export interface ActiveReveal {
  id: number;
  position: Point;
  colors: string[];
}

export interface ActiveShatter {
  id: number;
  snapshotSeq: number;
  position: CardRect;
  image: HTMLImageElement;
  /** Fixed when the death was presented, so a later pace change cannot retime it. */
  timeScale: number;
}

export type CastArcMode = "cast" | "fetch" | "resolve-permanent" | "resolve-spell" | "token-source";

export interface ActiveCastArc {
  id: number;
  /** The card the arc carries; its surfaces stay veiled until the step's
   *  snapshot commits (the arc can land before the commit). */
  objectId: ObjectId;
  from: Point;
  to: Point;
  snapshot: AnimationImageSnapshot | null;
  mode: CastArcMode;
  /** Fixed when the arc spawns, so a later pace change cannot retime it mid-flight. */
  timeScale: number;
  /** The snapshot the presentation animates; the veil releases once its
   *  commit has mounted the destination surface. */
  snapshotSeq: number;
  destinationPose?: CardPose;
}

export interface ActiveMillReveal {
  id: number;
  snapshotSeq: number;
  cards: MillCard[];
  timing: BatchTiming;
  from: Point;
  to: Point;
  timeScale: number;
}

/**
 * A card-sized copy of an activated ability's source gliding to the stack,
 * while the source itself dips 5 px and stays. The copy's stack entry is
 * veiled from launch until the copy lands and the presented snapshot commits,
 * so the real entry never plays a second arrival over the flight.
 */
export interface ActiveAbilityCopy {
  id: number;
  /** The object the copy is taken from; its own committed card keeps its tap
   *  or zone change, so the flight never moves or hides the source itself. */
  sourceId: ObjectId;
  /** The activating ability's stack entry, hidden until this flight releases. */
  stackEntryId: ObjectId;
  /** The source card's centre where the copy starts, and the stack slot's
   *  centre where the committed entry will appear. */
  from: Point;
  to: Point;
  /** The source card's laid-out size; the copy is card-sized. */
  size: Size;
  angleDeg?: number;
  /** The face the viewer may see on the source; `null` shows a card back. */
  snapshot: AnimationImageSnapshot | null;
  /** Fixed when the copy spawns, so a later pace change cannot retime it. */
  timeScale: number;
  /** The snapshot whose commit must mount the stack entry before it is
   *  unveiled. */
  snapshotSeq: number;
}

/** What a choreography asks for; the presenter measures the source and the
 *  stack slot at presentation time. */
export type AbilityCopyRequest = Omit<ActiveAbilityCopy, "id" | "from" | "to" | "size" | "angleDeg">;

/** A countered spell's fizzle where it sits on the stack. */
export interface ActiveFizzle {
  id: number;
  /** The countered entry; its surfaces stay veiled until the fizzle ends. */
  objectId: ObjectId;
  position: CardRect;
  /** The face the viewer saw before the counter; `null` shows the card back. */
  snapshot: AnimationImageSnapshot | null;
  /** The presentation's pace: the 220 ms flicker and 300 ms thin-out scale. */
  pace: number;
}

export type FizzleRequest = Omit<ActiveFizzle, "id">;

/**
 * CR 608.2b: every target was illegal, so the spell or ability did not
 * resolve. The rose shake plays where the stack entry sits; a spell's card then
 * drops to the destination its paired move reported, while an ability (no card)
 * fades in place.
 */
export interface ActiveAllTargetsFizzle {
  id: number;
  objectId: ObjectId;
  position: CardRect;
  /** The face the viewer saw on the stack; `null` shows the card back. */
  snapshot: AnimationImageSnapshot | null;
  /** The centre of the destination surface, or `null` for an ability. */
  destination: Point | null;
  /** Fixed when the fizzle spawns: the 100/170/200 ms clock scales by it. */
  pace: number;
  /** The snapshot whose commit must land before the card and its arcs return. */
  snapshotSeq: number;
}

export type AllTargetsFizzleRequest = Omit<ActiveAllTargetsFizzle, "id">;

/**
 * A permanent turning over where it lies (a transform, or a face-down card
 * turning face up or down): the old face turns edge-on, the face changes and
 * the new face turns back, with one thin light edge at the halfway point.
 * `mode` is `fade` for the Classic style, whose faces cross-fade instead.
 */
export interface ActiveCardTurn {
  id: number;
  objectId: ObjectId;
  position: CardRect;
  /** The face the viewer sees before the event; `null` shows a card back. */
  before: AnimationImageSnapshot | null;
  /** The face shown after the event; `null` shows a card back. */
  after: AnimationImageSnapshot | null;
  /** Fixed when the turn spawns, so a later pace change cannot retime it. */
  timeScale: number;
  mode: "turn" | "fade";
  /** The snapshot whose commit must land before the real permanent returns. */
  snapshotSeq: number;
}

export type CardTurnRequest = Omit<ActiveCardTurn, "id">;

/** One drawn card's Classic flight: from the library pile to the hand slot it
 *  will occupy once the step commits. */
export interface ActiveHandDraw {
  id: number;
  objectId: number;
  ownerId?: PlayerId;
  from: Point;
  to: HandSlotLanding;
  /** A return begins at the live face and uses the flight in reverse. */
  fromPose?: HandSlotLanding;
  destination?: "Hand" | "Library";
  /** The source's already displayed face, for a gap-free Classic departure. */
  sourceImage?: string;
  snapshot: AnimationImageSnapshot | null;
  showBack: boolean;
  /** Pace multiplier applied to the flight and its delay. */
  timeScale: number;
  /** Delay after the step starts, before pace: the card's slot among the draws
   *  into its own owner's hand, times `CARD_DRAW_FLIGHT_STAGGER_MS`. */
  delayMs: number;
  reduceMotion: boolean;
  /** The snapshot whose commit must land before the hand card is unveiled. */
  snapshotSeq: number;
}

export type HandDrawRequest = Omit<ActiveHandDraw, "id">;

export interface ActiveRippleReveal {
  id: number;
  snapshotSeq: number;
  cards: MillCard[];
  from: Point;
  /** Fixed when the reveal spawns, so a later pace change cannot retime it. */
  timeScale: number;
}

export interface ActiveMeldForge {
  id: number;
  center: Point;
  cardSize: Size;
  source: MeldForgePiece;
  partner: MeldForgePiece;
  result: AnimationImageSnapshot | null;
  durationMs: number;
}

export interface PendingDeath {
  id: number;
  generation: number;
  snapshotSeq: number;
  snapshot: AnimationImageSnapshot;
  position: CardRect;
  readinessDeadlineMs: number;
  /** Captured when the death is presented, not when its image resolves: a
   *  later pace change must not retime the shatter this death becomes. */
  timeScale: number;
}

/** What a choreography asks the Classic presenter to queue, before it is
 *  stamped with the pending image's id. */
export type PendingDeathRequest = Omit<PendingDeath, "id">;

/** One forge-and-flip, as the Classic presenter stores it. */
export interface MeldForgeRequest {
  center: Point;
  cardSize: Size;
  source: MeldForgePiece;
  partner: MeldForgePiece;
  result: AnimationImageSnapshot | null;
  durationMs: number;
}

export type ScreenShakeIntensity = "light" | "medium" | "heavy";

/** The particle canvas, narrowed to what the choreographies call. */
export interface ParticleEffectsPresenter {
  explosion(x: number, y: number, color?: RGB): void;
  spellImpact(x: number, y: number, color?: RGB): void;
  playerDamage(x: number, y: number, amount: number, pace?: number): void;
  healEffect(x: number, y: number, amount: number): void;
  summonBurst(x: number, y: number, color?: RGB): void;
  slamImpact(x: number, y: number, amount: number, pace?: number): void;
  forgeStrike(x: number, y: number, strength: number): void;
  forgeHeat(x: number, y: number, durationMs: number): void;
}

/** The Classic presentation: DOM elements, framer-style sprites, the particle
 *  canvas, screen shake, positions and the step's own timers. */
export interface ClassicPresenter {
  spawnFloat(position: Point, value: number, color: string, pace: number): void;
  spawnDeathClone(position: CardRect, cardName: string | null): void;
  /** A quiet removal's box, where the card lay or at its origin pile. */
  spawnQuietRemoval(box: QuietRemovalRequest): void;
  spawnReveal(position: Point, colors: string[]): void;
  spawnCastArc(
    from: Point,
    to: Point,
    snapshot: AnimationImageSnapshot | null,
    mode: CastArcMode,
    timeScale: number,
    objectId: ObjectId,
    snapshotSeq: number,
    destinationPose?: CardPose,
  ): void;
  spawnMillReveal(
    cards: MillCard[],
    timing: BatchTiming,
    from: Point,
    to: Point,
    timeScale: number,
    snapshotSeq: number,
  ): void;
  /** An activated ability's card-sized copy: dip its source, veil the arriving
   *  stack entry, and glide the copy from the source to that entry's slot. */
  spawnAbilityCopy(copy: AbilityCopyRequest): void;
  /** Queue one card's library-to-hand travel and veil it until it lands. */
  spawnHandDraw(draw: HandDrawRequest): void;
  /** Where the card drawn at `slotIndex` of this step's `drawCount` draws
   *  lands, in the committed fan's own geometry (viewport coordinates).
   *  `drawnObjectId`, when given, identifies the card itself so its landing is
   *  the slot the organized hand will show it in; `slotIndex`/`drawCount` stay
   *  the fallback when the committed hand is unknown. A measured answer carries
   *  the slot's resting tilt and facing so the flight lands as the card sits.
   *  An unseen opponent uses its visible library; no visible surface means null. */
  handSlotRect(
    ownerId: number,
    slotIndex: number,
    drawCount: number,
    drawnObjectId?: ObjectId,
  ): HandSlotLanding | null;
  spawnRippleReveal(cards: MillCard[], from: Point, timeScale: number, snapshotSeq: number): void;
  /** A countered spell's fizzle where it sits on the stack. */
  spawnFizzle(fizzle: FizzleRequest): void;
  /** CR 608.2b: a spell or ability whose every target was illegal. */
  spawnAllTargetsFizzle(fizzle: AllTargetsFizzleRequest): void;
  /** A permanent turning over in place (transform / face up / face down). */
  spawnCardTurn(turn: CardTurnRequest): void;
  /** An Equipment or Aura sliding under its host. `snapshotSeq` releases the
   *  filled transform at the commit, or at abandonment. */
  spawnAttachmentTuck(
    attachmentId: ObjectId,
    target: TargetRef,
    timeScale: number,
    snapshotSeq: number,
  ): void;
  /** A creature sliding to its new controller's board, which shows one rose
   *  edge when `showEdge` is set (the first such move into that board).
   *  `snapshotSeq` releases the filled transform at the commit, or at
   *  abandonment. */
  spawnControlSlide(
    objectId: ObjectId,
    newController: PlayerId,
    timeScale: number,
    showEdge: boolean,
    snapshotSeq: number,
  ): void;
  /** A leaving player's board dimming and the rendered cards lifting, then the
   *  seat narrowing to its Out marker and the neighbours reflowing.
   *  `departing` is every seat leaving in the same step (default: this one
   *  alone): the split grid is animated once, to the template that holds the
   *  whole set, by the first departing seat that has a pane in it. Returns the
   *  real milliseconds the motion that actually started will run, from now
   *  (`0` when nothing is on screen to animate), which the step must outlast. */
  spawnSeatClose(
    playerId: PlayerId,
    timeScale: number,
    snapshotSeq: number,
    departing?: readonly PlayerId[],
  ): number;
  /** A library pile's split-and-rejoin, never revealing its order. `mode` is
   *  `fade` for the Classic style's simple opacity dip. */
  spawnLibraryRiffle(playerId: PlayerId, timeScale: number, mode: "riffle" | "fade"): void;
  spawnMeldForge(forge: MeldForgeRequest): void;
  queuePendingDeath(request: PendingDeathRequest): void;

  showVignette(damageAmount: number): void;
  clearVignette(): void;
  /** A damage hit landing: its sound, number and shake, and for a player the
   *  vignette. The presenter adds its own particles. */
  landDamageHit(position: Point, amount: number, target: TargetRef, still: boolean, pace: number, combat?: boolean): void;

  readonly particles: ParticleEffectsPresenter;
  screenShake(intensity: ScreenShakeIntensity): void;

  objectRect(objectId: number): DOMRect | null;
  snapshotRect(objectId: number): DOMRect | undefined;
  registryRect(objectId: number): DOMRect | undefined;
  objectPosition(objectId: number): Point | null;
  /** Query the actual DOM position of a player's HUD element. */
  playerHudPosition(playerId: number): Point;
  /** Where a damage event's target is on screen. */
  damageTargetPosition(target: TargetRef, combat?: boolean): Point;
  /** A rectangle's centre. Only x/y/width/height are read, so a measured
   *  `CardRect` (a hand slot, say) works as well as a live `DOMRect`. */
  center(rect: CardRect): Point;
  cardElement(objectId: number): HTMLElement | null;
  pileRect(pile: "library" | "graveyard", seat: number): DOMRect | null;
  /** The owner's exile pile's node, when it is on screen and laid out. */
  exilePileRect(ownerId: number): DOMRect | null;
  /** A player's HUD, when that seat is on screen: the fallback destination for
   *  an off-screen seat. `null` when neither the pile nor the seat renders. */
  playerHudRect(playerId: number): DOMRect | null;

  scheduleStepTimeout(callback: () => void, delay: number): void;
}

/** The card VFX layer, read through a ref at presentation time. `present` runs
 *  `classic` itself when a mounted layer declines; it never runs both. */
export interface CardVfxPresenter {
  readonly available: boolean;
  present(spec: CardVfxSpec, classic: () => void, onImpact?: () => void): void;
  /** Present a blow or knockback and return what lands at its impact — the
   *  Classic effect if the layer could not present it. */
  presentBlow(
    spec: DamageBlowSpec | DamageKnockbackSpec,
    classic: () => void,
  ): () => void;
}

export interface ChoreographyContext {
  /** Session lifetime, independent of the step clock for effects spanning a commit. */
  readonly presentationLifetime?: AbortSignal;
  readonly stepEffects: readonly StepEffect[];
  readonly owningStepMs: number;
  /** Time since the effect was offered, when a presenter declined it late and
   *  Classic presents it afterwards. */
  readonly elapsedMs?: number;
  readonly snapshotSeq: number;
  /** Report that motion which really started runs `ms` real milliseconds from
   *  now and the step must not end before it does. The host takes the longest
   *  report across the step's effects and hands it to `director.presented`. A
   *  motion that did not run reports nothing, so the step never waits for it. */
  readonly holdStepFor?: (ms: number) => void;
  readonly pace: number;
  readonly vfxQuality: VfxQuality;
  /** `null` while the reduced-motion query has no answer yet. */
  readonly reduceMotion: boolean | null;
  readonly classic: ClassicPresenter;
  readonly cardVfx: CardVfxPresenter;
}

/** One event kind's Classic presentation. The registry only calls it for its
 *  own event type; each module narrows `effect.event` before reading the
 *  payload. */
export type Choreography = (effect: StepEffect, context: ChoreographyContext) => void;
