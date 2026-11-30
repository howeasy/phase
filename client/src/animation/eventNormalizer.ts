import type { GameEvent, GameState, Zone } from "../adapter/types";
import type {
  AnimationEvent,
  AnimationStep,
  CardDrawPresentation,
  PacingCategory,
  StepEffect,
} from "./types";
import { planCardDrawFlights } from "./cardDrawFlights";
import { FETCH_READ_MS, FETCH_TRAVEL_MS } from "./boardMotion";
import {
  ALL_TARGETS_FIZZLE_TOTAL_MS,
  allTargetsIllegalFizzles,
} from "./allTargetsFizzle";
import { COUNTER_FIZZLE_MS } from "./counterFizzle";
import {
  QUIET_REMOVAL_BOX_MS,
  QUIET_REMOVAL_FLIGHT_MS,
  QUIET_REMOVAL_STAGGER_MS,
  classifyQuietRemovals,
  type QuietRemovalClassification,
} from "./quietRemoval";
import {
  type CombatStrikeBand,
  combatStrikeBandForEvent,
  combatStrikeStepMs,
} from "./combatStrike";
import { shuffleRiffleTiming } from "./gapsMotion";
import { batchRunMs } from "./batchTiming";
import { boardWipeIds, WIPE_BREAK_MS, wipeDelayMs } from "./markerTiming";
import {
  DRAW_FLIGHT_MS,
  FLIGHT_STAGGER_MS,
  cardFlightMs,
} from "./cardFlightTiming";
import {
  CARD_DRAW_FADE_MS,
  CARD_DRAW_FLIGHT_MS,
  CARD_DRAW_FLIGHT_STAGGER_MS,
  CARD_VFX_FALLBACK_MAX_MS,
  DEFAULT_DURATION,
  EVENT_DURATIONS,
  MILL_REVEAL_FLIGHT_MS,
  MILL_REVEAL_STAGGER_MS,
  TOKEN_MOUNT_STEP_MS,
  REVEAL_FAN_FLIGHT_MS,
  REVEAL_FAN_HOLD_MS,
  REVEAL_FAN_STAGGER_MS,
  defaultPacingMultipliers,
  eventCategory,
} from "./types";

// ---------------------------------------------------------------------------
// Step classification sets
// ---------------------------------------------------------------------------

/** Events that produce no visual output and are skipped entirely. */
const NON_VISUAL_EVENTS = new Set([
  // Un-card gags play out-of-band (`flashUnActionEvents` → UnActionOverlay).
  "UnTellPerformed",
  "PhraseSaid",
  "GotchaSaid",
  "ObjectTouched",
  "PriorityPassed",
  "MulliganStarted",
  "GameStarted",
  "ExtraTurnCreated",
  "ManaAdded",
  "DamageCleared",
  "CardsDrawn",
  "CardDrawn",
  "PermanentTapped",
  "PermanentUntapped",
  "StackPushed",
  "StackResolved",
  // CR 701.17a: the paired ZoneChanged already animates the card leaving the
  // library — same reason CombatDamageDealtToPlayer is non-visual beside
  // DamageDealt. Without this a Mill 5 queues five extra empty steps.
  "Milled",
  // CR 701.3d: an attachment leaving its host has no movement of its own; the
  // card stays where it is and the projection updates. Without this it would
  // queue a beat with nothing on screen.
  "Unattached",
  // CR 714.2: same class as StackResolved — the chapter ability's own effects
  // are what the player sees; this event exists for meta-triggers.
  "SagaChapterAbilityResolved",
  // CR 603.2: bookkeeping for observer triggers, same class as
  // SagaChapterAbilityResolved; the observed ability's stack entry animates.
  "AbilityTriggered",
  // Emitted alongside `AbilityActivated` for keyword-tagged activations, so
  // the activation's own flight is the only presentation.
  "ExhaustAbilityActivated",
  "ReplacementApplied",
  "Regenerated",
  "AttackersDeclared",
  "BlockersDeclared",
  "CombatDamageDealtToPlayer",
  "PlayerCounterChanged",
  // Dice/coin are presented out-of-band by DiceRollOverlay (via flashDiceRoll),
  // not as queued animation steps — same pattern as TurnStarted → the turn banner.
  "DieRolled",
  // CR 706.6: ignored rolls ride the same overlay as the survivors they were
  // dropped from — never a queued step of their own.
  "DieRollIgnored",
  "StartingPlayerContest",
  "CoinFlipped",
  // Engine bookkeeping with nothing on the board to show: the repetition's own events animate.
  "ResolutionHalted",
  "ShortcutRepetition",
]);

/** Whether an event produces no visual output. CR 605.3b: a mana ability's
 *  activation is presented like the mana it adds (`ManaAdded` is non-visual),
 *  so tapping a land plays no ability-activation step or sound. The `kind`
 *  field is supplied by the engine. */
function isNonVisualEvent(event: GameEvent): boolean {
  // CR 608.2b: the fizzle is the only StackResolved the player sees; every
  // other outcome stays bookkeeping, and an absent outcome is a normal
  // resolution from a peer older than the protocol bump.
  if (event.type === "StackResolved") {
    return event.data.outcome !== "AllTargetsIllegal";
  }
  if (event.type === "PowerToughnessChanged") {
    // Only the action boundary's presentation diff glows. The SBA layer
    // report (and every legacy event without a `kind`) keeps its log-only
    // behavior, so one action cannot produce a second glow or a duplicate
    // visual step.
    return event.data.kind !== "BoundaryPresentation" || !Number.isSafeInteger(event.data.incarnation)
      || (event.data.incarnation ?? -1) < 0;
  }
  return NON_VISUAL_EVENTS.has(event.type)
    || (event.type === "AbilityActivated" && event.data.kind === "Mana");
}

/** Events that always begin a new step, regardless of context. */
const OWN_STEP_TYPES = new Set([
  "SpellCast",
  "TurnStarted",
  "Melded",
]);

/** Events that merge into the preceding step rather than starting a new one. */
const MERGE_TYPES = new Set(["ZoneChanged", "LifeChanged"]);

// ---------------------------------------------------------------------------
// Grouping strategies
// ---------------------------------------------------------------------------

type GroupingStrategy = (effect: StepEffect, lastStep: AnimationStep) => boolean;

interface NormalizeEventsOptions {
  /** Per-category pacing multipliers. Each event's category is resolved via
   *  `eventCategory()` and the matching multiplier scales its base duration.
   *  Defaults to neutral pacing (1.0) for every category. */
  pacingMultipliers?: Record<PacingCategory, number>;
  /** The resolved presentation for a drawn card, which decides how much of its
   *  step the flight needs. Defaults to the Classic flight, the longest. */
  cardDrawPresentation?: CardDrawPresentation;
  /** The post-event state, when card flights present steps. A spell announced
   *  onto the stack (CR 601.2a) whose cast then pauses for a choice is cast in
   *  a later batch, after the card has left where it was cast from; its
   *  announcement gets a step of its own so the flight lifts the card from there. */
  announcementState?: AnnouncementState | null;
  /** The state BEFORE `events`. Combat strike bands are read from it once,
   *  here, and carried on each effect. Omitted by callers that have none
   *  (tests, previews): every combat hit then keeps today's fixed slam. */
  preEventState?: GameState | null;
  /** The state AFTER `events`. A drawn card's owner — the hand it joins — is
   *  read from it, so a step where several players draw covers one flight per
   *  hand rather than one per card. Omitted by callers with no state: every
   *  draw is then treated as one hand's (the pre-player-count behavior). */
  postEventState?: GameState | null;
}

type AnnouncementState = Pick<GameState, "stack" | "has_pending_cast">;

/** A permanent's move off the battlefield. */
function leavesBattlefield(event: AnimationEvent): event is Extract<AnimationEvent, { type: "ZoneChanged" }> {
  return event.type === "ZoneChanged" && event.data.from === "Battlefield";
}

/** Group a run of events of one type (e.g. multiple creatures dying) with the
 *  moves off the battlefield reported among them: CR 701.8a / CR 701.21a, the
 *  engine reports each destroyed or sacrificed permanent's move to its owner's
 *  graveyard just before the destruction or sacrifice itself. */
function sameTypeGrouping(effect: StepEffect, lastStep: AnimationStep): boolean {
  return lastStep.effects.every(
    ({ event }) => event.type === effect.event.type || leavesBattlefield(event)
      || ((effect.event.type === "CreatureDestroyed" || effect.event.type === "PermanentSacrificed") && libraryShuffle(event)),
  );
}

/** Group only a consecutive run of one event type. Unlike `sameTypeGrouping`
 *  it never adopts a battlefield departure: a player leaving is its own
 *  moment, not a tail of the moves that emptied their board. */
function sameEventTypeGrouping(effect: StepEffect, lastStep: AnimationStep): boolean {
  return lastStep.effects.every(({ event }) => event.type === effect.event.type);
}

type DestructionType = "CreatureDestroyed" | "PermanentSacrificed";

/** CR 701.24a: a library redirect may report its shuffle before the destruction completes. */
function libraryShuffle(event: AnimationEvent): boolean {
  return event.type === "PlayerPerformedAction" && event.data.action === "ShuffledLibrary";
}

/** The destruction or sacrifice whose move off the battlefield `events[index]`
 *  is (CR 701.8a / CR 701.21a): the engine reports the move just before it,
 *  with non-visual events and a library redirect's shuffle tail between.
 *  The move and its tail belong in the destruction's step, which
 *  shows where it went: a replacement (CR 614.1a) may have sent it elsewhere. */
function destructionOfMove(events: GameEvent[], index: number): { type: DestructionType; index: number } | null {
  const move = events[index];
  if (!leavesBattlefield(move)) return null;
  for (let nextIndex = index + 1; nextIndex < events.length; nextIndex++) {
    const next = events[nextIndex];
    if (isNonVisualEvent(next) || (move.data.to === "Library" && libraryShuffle(next))) continue;
    if ((next.type === "CreatureDestroyed" || next.type === "PermanentSacrificed")
      && next.data.object_id === move.data.object_id) return { type: next.type, index: nextIndex };
    return null;
  }
  return null;
}

/**
 * Finds an existing step that this DamageDealt event is the bidirectional pair of
 * (i.e., source and Object target are swapped), indicating a single attacker↔blocker
 * engagement. Scans all steps because the engine emits all attacker assignments
 * before any blocker assignments, so pairs are never adjacent in the event stream.
 *
 * Returns the already-present effect that slams, so a merged return can copy its
 * band and duration and never move the shared impact frame.
 */
function findCombatPairMatch(
  effect: StepEffect,
  steps: AnimationStep[],
): { step: AnimationStep; slamming: StepEffect } | null {
  if (effect.event.type !== "DamageDealt") return null;
  const { source_id, target } = effect.event.data;
  if (!("Object" in target)) return null;

  for (const step of steps) {
    for (const e of step.effects) {
      if (e.event.type !== "DamageDealt") continue;
      const prevTarget = e.event.data.target;
      if (
        e.event.data.source_id === target.Object &&
        "Object" in prevTarget &&
        prevTarget.Object === source_id
      ) {
        return { step, slamming: e };
      }
    }
  }
  return null;
}

/**
 * Maps event types to their grouping strategy.
 * To add a new grouping behavior, register it here.
 */
const GROUPING_STRATEGIES: Map<string, GroupingStrategy> = new Map([
  ["CreatureDestroyed", sameTypeGrouping],
  ["PermanentSacrificed", sameTypeGrouping],
  // A mass pump (Overrun, Infest) reports one boundary event per creature;
  // they are one action and must glow in one step.
  ["PowerToughnessChanged", sameEventTypeGrouping],
  // A mass transform turns every reported permanent in one step.
  ["Transformed", sameEventTypeGrouping],
  ["TurnedFaceUp", sameEventTypeGrouping],
  ["TurnedFaceDown", sameEventTypeGrouping],
  // A mass attach slides every attachment in one step.
  ["Attached", sameEventTypeGrouping],
  // One control change, or one mass change, slides together; the new board's
  // rose edge still shows once (the first move into it).
  ["ControllerChanged", sameEventTypeGrouping],
  // A team's members all leave in one step, so their seats close together.
  // This variant also adopts the battlefield departures between them (the
  // leave's own board moves), which would otherwise split one team's loss
  // into a step per member.
  ["PlayerLost", sameTypeGrouping],
]);

/**
 * CR 701.42a: a meld exiles both cards of the pair and returns them as one
 * melded permanent. The `Melded` forge animation presents that whole sequence,
 * so the pair's preceding exile and entry moves are not animated separately.
 *
 * CR 400.7j: a replacement can send either exile attempt to another public
 * zone (or keep the card on the battlefield) and the meld still happens, so a
 * component's meld moves are identified by their place in the sequence rather
 * than by destination: walking back from `Melded`, the survivor's latest move
 * onto the battlefield is its entry, and each card's latest move off the
 * battlefield is its exile attempt. Earlier moves of either card stay animated.
 */
function meldPresentedZoneChanges(events: GameEvent[]): Set<number> {
  const presented = new Set<number>();
  events.forEach((event, meldIndex) => {
    if (event.type !== "Melded") return;
    const { object_id: survivor, partner_id: partner } = event.data;
    for (const component of [survivor, partner]) {
      let awaitingEntry = component === survivor;
      for (let index = meldIndex - 1; index >= 0; index--) {
        const candidate = events[index];
        if (candidate.type !== "ZoneChanged" || candidate.data.object_id !== component) continue;
        const { from, to } = candidate.data;
        if (awaitingEntry && to === "Battlefield") {
          presented.add(index);
          awaitingEntry = false;
          if (from !== "Battlefield") continue;
        } else if (from === "Battlefield" && to !== "Battlefield") {
          presented.add(index);
        }
        break;
      }
    }
  });
  return presented;
}

// ---------------------------------------------------------------------------
// Step construction helpers
// ---------------------------------------------------------------------------

/** A drawn card: the Classic flight covers this move, so its step must last
 *  long enough for the card to reach the hand before the beat can end. */
function isCardDraw(
  event: AnimationEvent,
): event is Extract<AnimationEvent, { type: "ZoneChanged" }> {
  return event.type === "ZoneChanged"
    && event.data.from === "Library"
    && event.data.to === "Hand";
}

/** What a drawn card's effect carries for each resolved presentation. The New
 *  style's layer batches its own flights by route, so its draw adds no Classic
 *  stagger here; stepDuration adds that batch and the deferred Classic
 *  fallback. Classic covers its DOM flight and the stagger before the last draw
 *  into each hand; reduced motion covers only its in-place fade. */
const CARD_DRAW_TIMINGS: Record<
  CardDrawPresentation,
  { durationMs: number; staggerMs: number }
> = {
  new: { durationMs: EVENT_DURATIONS.ZoneChanged, staggerMs: CARD_DRAW_FLIGHT_STAGGER_MS },
  flight: { durationMs: CARD_DRAW_FLIGHT_MS, staggerMs: CARD_DRAW_FLIGHT_STAGGER_MS },
  fade: { durationMs: CARD_DRAW_FADE_MS, staggerMs: CARD_DRAW_FLIGHT_STAGGER_MS },
};

function toEffect(
  event: GameEvent,
  pacingMultipliers: Record<PacingCategory, number>,
  cardDrawPresentation: CardDrawPresentation,
  strikeBand?: CombatStrikeBand,
): StepEffect {
  const drawTiming = isCardDraw(event) ? CARD_DRAW_TIMINGS[cardDrawPresentation] : null;
  // CR 701.24: the riffle's last card starts 12 ms after the one before, so
  // its step covers the full stagger rather than a single card's 260 ms.
  const shuffleTiming = libraryShuffle(event) ? shuffleRiffleTiming(1) : null;
  // A token arrives from no zone: there is nothing to show before its mount.
  const tokenEntry = event.type === "ZoneChanged" && !event.data.from;
  const baseDuration = tokenEntry
    ? TOKEN_MOUNT_STEP_MS
    : drawTiming
    ? drawTiming.durationMs
    : shuffleTiming
      ? shuffleTiming.totalMs
      : event.type === "StackResolved" && event.data.outcome === "AllTargetsIllegal"
        ? ALL_TARGETS_FIZZLE_TOTAL_MS
        : event.type === "CardsRevealed"
          ? batchRunMs(
              REVEAL_FAN_STAGGER_MS,
              event.data.card_names.length,
              REVEAL_FAN_FLIGHT_MS + REVEAL_FAN_HOLD_MS,
            )
          : event.type === "SpellCountered" ? COUNTER_FIZZLE_MS
          : EVENT_DURATIONS[event.type] ?? DEFAULT_DURATION;
  const multiplier = pacingMultipliers[eventCategory(event.type)];
  const pacedMs = Math.round(baseDuration * multiplier);
  const effect: StepEffect = {
    event,
    duration: event.type === "DamageDealt" && event.data.is_combat && strikeBand
      ? combatStrikeStepMs(strikeBand, multiplier) : pacedMs,
    pacing: multiplier,
  };
  if (drawTiming) effect.drawStaggerMs = drawTiming.staggerMs;
  if (strikeBand) effect.strikeBand = strikeBand;
  return effect;
}

/** How long after its step starts a quiet removal's effect ends, at the resolved
 *  presentation and its own category pacing. Zero when the effect is not a
 *  quiet removal, or when its pacing leaves nothing to present. */
function quietRemovalDurationMs(
  effect: StepEffect,
  quiet: QuietRemovalClassification,
  presentation: CardDrawPresentation,
): number {
  const pacing = effect.pacing ?? 1;
  if (!(pacing > 0)) return 0;
  if (effect.event.type !== "ZoneChanged") return 0;
  const graveyardPlace = quiet.graveyard.get(effect.event);
  if (graveyardPlace !== undefined) {
    // The New style flies the card for 560ms; the Classic box lives 400ms.
    const length = presentation === "new" ? QUIET_REMOVAL_FLIGHT_MS : QUIET_REMOVAL_BOX_MS;
    return Math.round((length + graveyardPlace * QUIET_REMOVAL_STAGGER_MS) * pacing);
  }
  const exilePlace = quiet.exile.get(effect.event);
  if (exilePlace === undefined) return 0;
  if (presentation === "new") {
    // The New style keeps the exile's existing effect; only its stagger runs
    // past today's beat.
    return Math.round(effect.duration + exilePlace * QUIET_REMOVAL_STAGGER_MS * pacing);
  }
  return Math.round((QUIET_REMOVAL_BOX_MS + exilePlace * QUIET_REMOVAL_STAGGER_MS) * pacing);
}

/**
 * The step's duration: the longest single effect, the last landing of every
 * staggered batch, and the last moment a deferred Classic fallback can start.
 * Every batch keeps its base stagger; a bigger batch makes the step longer, so
 * nothing is cut off at commit.
 */
function stepDuration(
  effects: StepEffect[],
  ownerOf: (objectId: number) => number = () => 0,
  presentation: CardDrawPresentation = "flight",
): number {
  let duration = effects.reduce((ms, effect) => Math.max(ms, effect.duration), 0);
  const wipe = boardWipeIds(effects);
  if (wipe.length > 1) {
    const pace = effects.find(effect => effect.event.type === "CreatureDestroyed")?.pacing ?? 1;
    duration = Math.max(duration, (wipeDelayMs(wipe.length - 1) + WIPE_BREAK_MS) * pace);
  }
  // Every hand is its own fan, so draws into different hands leave at once:
  // the step must outlast only the last flight of each hand, from the same
  // plan the presentation launches (cardDrawFlights). A New-style draw can
  // still be handed back to Classic after the layer's face-readiness wait, so
  // its coverage includes that fallback's full flight.
  for (const [effect, flight] of planCardDrawFlights(effects, ownerOf)) {
    // `effect.duration` already carries the effects pacing multiplier; the gap
    // before the flight follows it so the whole draw stays one beat.
    const gap = flight.delayMs * (effect.pacing ?? 1);
    const fallback = presentation === "new" && (effect.pacing ?? 1) > 0
      ? CARD_VFX_FALLBACK_MAX_MS + CARD_DRAW_FLIGHT_MS * (effect.pacing ?? 1)
      : 0;
    duration = Math.max(duration, effect.duration + gap, fallback + gap);
    if (presentation === "new" && (effect.pacing ?? 1) > 0) {
      duration = Math.max(
        duration,
        (flight.slotIndex * FLIGHT_STAGGER_MS + (cardFlightMs("Library", "Hand") ?? DRAW_FLIGHT_MS)) * (effect.pacing ?? 1),
      );
    }
  }
  // The New style presents its card flights in route batches, each gap at the
  // base 90 ms. A mill also has the Classic reveal plan, which is the fallback
  // whenever the layer declines; both keep their full stagger.
  const flightBatches = new Map<string, { size: number; pacing: number }>();
  for (const effect of effects) {
    const event = effect.event;
    if (event.type !== "ZoneChanged" || event.data.from === null || effect.leavesAfterTokens) continue;
    const key = `${event.data.from}>${event.data.to}`;
    const batch = flightBatches.get(key) ?? { size: 0, pacing: effect.pacing ?? 1 };
    batch.size += 1;
    flightBatches.set(key, batch);
  }
  for (const [key, batch] of flightBatches) {
    if (batch.pacing <= 0) continue;
    const size = batch.size;
    const [from, to] = key.split(">") as [Zone, Zone];
    // Draws are already covered per hand above, just as their specs launch.
    if (presentation === "new" && from === "Library" && to === "Hand") continue;
    if (presentation === "new") {
      const flightMs = cardFlightMs(from, to);
      if (flightMs !== null) {
        // The layer may hand this back to Classic after its face deadline;
        // the Classic branch then plays in full. A mill has its own Classic
        // plan below, already with the same allowance.
        const fallback = from === "Library" && to === "Graveyard" ? 0 : CARD_VFX_FALLBACK_MAX_MS;
        duration = Math.max(
          duration,
          batchRunMs(FLIGHT_STAGGER_MS, size, flightMs) * batch.pacing + fallback,
        );
      }
    }
    if (from === "Hand" && to === "Library") {
      duration = Math.max(duration,
        batchRunMs(CARD_DRAW_FLIGHT_STAGGER_MS, size,
          presentation === "fade" ? CARD_DRAW_FADE_MS : CARD_DRAW_FLIGHT_MS) * batch.pacing
          + (presentation === "new" ? CARD_VFX_FALLBACK_MAX_MS : 0));
    }
    if (from === "Library" && to === "Graveyard") {
      duration = Math.max(
        duration,
        batchRunMs(MILL_REVEAL_STAGGER_MS, size, MILL_REVEAL_FLIGHT_MS) * batch.pacing + CARD_VFX_FALLBACK_MAX_MS,
      );
    }
  }
  // A quiet removal's box or flight outlives the ZoneChanged beat, so the step
  // lasts until the last one in it ends — on the same paced clock the
  // presentation runs it at. Classify the step once here: the places are a
  // property of the whole batch, and rescanning per effect makes a large board
  // wipe quadratic.
  const stepEvents = effects.map((effect) => effect.event);
  const quiet = classifyQuietRemovals(stepEvents);
  for (const effect of effects) {
    duration = Math.max(duration, quietRemovalDurationMs(effect, quiet, presentation));
  }
  // A player leaving adds no budget here: how long the seat closes depends on
  // the surfaces actually drawn, so the presenter reports the motion it started
  // and the step is held for exactly that (`holdStepFor`).
  // A token batch's entrance is timed from the card mount, which is after this
  // action commits; stretching the step for its stagger would only make the
  // player wait through the step and then through the fade again.
  return duration;
}


interface FallbackRun {
  nextIndex: number;
  step: AnimationStep;
}

function tokenCreationUnitLength(events: GameEvent[], index: number): number {
  const event = events[index];
  const next = events[index + 1];
  if (event?.type === "TokenCreated") return 1;
  if (
    event?.type === "ZoneChanged" &&
    event.data.to === "Battlefield" &&
    next?.type === "TokenCreated" &&
    next.data.object_id === event.data.object_id
  ) {
    return 2;
  }
  return 0;
}

/** Every token a single action creates stays in one step, at any count: the
 *  mock-up's stagger needs the whole batch, and dropping the tail would hide
 *  tokens. A ZoneChanged that mounts a token stays with that token. */
function findTokenCreationRun(
  events: GameEvent[],
  startIndex: number,
  pacingMultipliers: Record<PacingCategory, number>,
  cardDrawPresentation: CardDrawPresentation,
): FallbackRun | null {
  if (tokenCreationUnitLength(events, startIndex) === 0) return null;

  const effects: StepEffect[] = [];
  let index = startIndex;
  while (index < events.length) {
    const unitLength = tokenCreationUnitLength(events, index);
    if (unitLength === 0) break;
    for (let offset = 0; offset < unitLength; offset++) {
      effects.push(toEffect(events[index + offset], pacingMultipliers, cardDrawPresentation));
    }
    index += unitLength;
  }

  return {
    nextIndex: index,
    step: { effects, duration: 0 }, // Budget once, after grouping.
  };
}


/** The spells announced in `events` whose cast is still pending after them. */
function pausedSpellAnnouncements(events: GameEvent[], state: AnnouncementState | null | undefined): Set<number> {
  if (!state?.has_pending_cast) return new Set();
  const spells = new Set(state.stack.filter((entry) => entry.kind.type === "Spell").map((entry) => entry.id));
  const cast = new Set(events.flatMap((event) => (event.type === "SpellCast" ? [event.data.object_id] : [])));
  return new Set(
    events.flatMap((event) =>
      event.type === "StackPushed" && spells.has(event.data.object_id) && !cast.has(event.data.object_id)
        ? [event.data.object_id]
        : [],
    ),
  );
}

// ---------------------------------------------------------------------------
// Main normalizer
// ---------------------------------------------------------------------------

export function normalizeEvents(
  events: GameEvent[],
  options?: NormalizeEventsOptions,
): AnimationStep[] {
  const pacingMultipliers = options?.pacingMultipliers ?? defaultPacingMultipliers();
  const cardDrawPresentation = options?.cardDrawPresentation ?? "flight";
  // A drawn card lands in its owner's hand, never a shared one: the step's
  // draw coverage is planned per hand, within each player's own fan. The owner
  // is read from the state the step presents against — post-event first (a
  // draw is new to its hand), then pre-event (an engine that lists every card,
  // wherever it is) — the same order `presentZoneChanged` resolves it in.
  const ownerOfDraw = (objectId: number) =>
    options?.postEventState?.objects[objectId]?.owner
    ?? options?.preEventState?.objects[objectId]?.owner
    ?? 0;
  // One band decision per combat hit, from the state before this batch.
  const strikeBands = new Map<GameEvent, CombatStrikeBand>();
  for (const event of events) {
    const band = combatStrikeBandForEvent(event, options?.preEventState);
    if (band) strikeBands.set(event, band);
  }
  const steps: AnimationStep[] = [];
  // Index incoming routes by card so a large draw batch isn't rescanned for
  // each move. Only two consecutive legs of the same card must run in series.
  const arrivals = new Map<number, { zone: Zone; step: AnimationStep }>();
  const tokenSources = new Set<number>();
  let destructionTail: { step: AnimationStep; until: number } | null = null;
  const skipIndices = meldPresentedZoneChanges(events);
  // CR 608.2b: the spell's stack exit is reported before the outcome that says
  // why. Pre-scan the batch so the move stands down (the fizzle owns the card)
  // and the fizzle inherits the move's destination, which is not always the
  // graveyard (flashback and its kin exile).
  const fizzleDestinations = allTargetsIllegalFizzles(events);
  const fizzleMoveIndices = new Set<number>();
  if (fizzleDestinations.size > 0) {
    events.forEach((event, eventIndex) => {
      if (event.type === "ZoneChanged" && event.data.from === "Stack"
        && fizzleDestinations.has(event.data.object_id)) {
        fizzleMoveIndices.add(eventIndex);
      }
    });
  }
  const announcements = pausedSpellAnnouncements(events, options?.announcementState);

  for (let index = 0; index < events.length; index++) {
    if (skipIndices.has(index)) continue;
    if (fizzleMoveIndices.has(index)) continue;

    const tokenRun = findTokenCreationRun(
      events,
      index,
      pacingMultipliers,
      cardDrawPresentation,
    );
    if (tokenRun) {
      for (const { event } of tokenRun.step.effects) {
        if (event.type === "TokenCreated") tokenSources.add(event.data.source_id);
      }
      steps.push(tokenRun.step);
      index = tokenRun.nextIndex - 1;
      continue;
    }

    const event = events[index];
    const isAnnouncement = event.type === "StackPushed" && announcements.has(event.data.object_id);
    if (isNonVisualEvent(event) && !isAnnouncement) continue;

    const effect = toEffect(event, pacingMultipliers, cardDrawPresentation, strikeBands.get(event));
    if (event.type === "ZoneChanged" && event.data.from === "Stack" && event.data.to === "Graveyard" &&
        tokenSources.delete(event.data.object_id)) {
      effect.leavesAfterTokens = true;
      effect.duration = TOKEN_MOUNT_STEP_MS * (effect.pacing ?? 1);
    }
    if (event.type === "StackResolved" && event.data.outcome === "AllTargetsIllegal") {
      effect.fizzleDestination = fizzleDestinations.get(event.data.object_id) ?? null;
    }

    if (destructionTail && index <= destructionTail.until) {
      destructionTail.step.effects.push(effect);
      continue;
    }
    destructionTail = null;

    if (OWN_STEP_TYPES.has(event.type) || isAnnouncement) {
      const step = { effects: [effect], duration: effect.duration };
      steps.push(step);
      if (event.type === "SpellCast" || event.type === "StackPushed") {
        arrivals.set(event.data.object_id, { zone: "Stack", step });
      }
      continue;
    }

    const destruction = destructionOfMove(events, index);
    if (destruction) {
      // It joins a run of the same destructions, or starts its own.
      const lastStep = steps[steps.length - 1];
      const run = lastStep?.effects.some(({ event: other }) => other.type === destruction.type)
        && lastStep.effects.every(({ event: other }) => other.type === destruction.type || leavesBattlefield(other) || libraryShuffle(other));
      if (lastStep && run) {
        lastStep.effects.push(effect);
      } else {
        steps.push({ effects: [effect], duration: effect.duration });
      }
      destructionTail = { step: steps[steps.length - 1], until: destruction.index };
      continue;
    }

    if (MERGE_TYPES.has(event.type) && steps.length > 0) {
      const lastStep = steps[steps.length - 1];
      // A return and shuffle must finish before the whole redraw starts,
      // including when no new card reuses an old object id.
      if (isCardDraw(event) && lastStep.effects.some(({ event: prior }) =>
        libraryShuffle(prior) || (prior.type === "ZoneChanged" &&
          prior.data.from === "Hand" && prior.data.to === "Library"))) {
        const step = { effects: [effect], duration: effect.duration };
        steps.push(step);
        arrivals.set(event.data.object_id, { zone: "Hand", step });
        continue;
      }
      // A card cannot leave a zone it is still flying into. Do not hand
      // the second route to the layer in the first route's presentation.
      if (event.type === "ZoneChanged") {
        const { object_id, from, to } = event.data;
        const prior = arrivals.get(object_id);
        if (prior?.step === lastStep && prior.zone === from) {
          const step = { effects: [effect], duration: effect.duration };
          steps.push(step);
          arrivals.set(object_id, { zone: to, step });
          continue;
        }
        arrivals.set(object_id, { zone: to, step: lastStep });
      }
      lastStep.effects.push(effect);
      continue;
    }

    // DamageDealt: pair attacker↔blocker into the same step regardless of position,
    // since the engine emits all attacker assignments before all blocker assignments.
    const pair = findCombatPairMatch(effect, steps);
    if (pair) {
      // Only the first direction slams. The return carries the slamming effect's
      // band and duration so its own creature's power cannot move the impact frame.
      if (pair.slamming.strikeBand) effect.strikeBand = pair.slamming.strikeBand;
      else delete effect.strikeBand;
      effect.duration = pair.slamming.duration;
      pair.step.effects.push(effect);
      continue;
    }

    const grouping = GROUPING_STRATEGIES.get(event.type);
    if (grouping && steps.length > 0 && grouping(effect, steps[steps.length - 1])) {
      const lastStep = steps[steps.length - 1];
      lastStep.effects.push(effect);
      continue;
    }

    const step = { effects: [effect], duration: effect.duration };
    steps.push(step);
    if (event.type === "ZoneChanged") arrivals.set(event.data.object_id, { zone: event.data.to, step });
  }

  // Budget complete batches once, not each growing prefix of a wipe.
  for (const [index, step] of steps.entries()) {
    step.duration = stepDuration(step.effects, ownerOfDraw, cardDrawPresentation);
    if (!steps[index + 1]?.effects.some(({ event }) => libraryShuffle(event))) continue;
    const fetched = step.effects.filter(({ event }) =>
      event.type === "ZoneChanged" && event.data.from === "Library" && event.data.to === "Battlefield");
    if (fetched.length) {
      const ids = fetched.flatMap(({ event }) => event.type === "ZoneChanged" ? [event.data.object_id] : []);
      for (const shuffle of steps[index + 1].effects) {
        if (libraryShuffle(shuffle.event)) shuffle.fetchedIds = ids;
      }
    }
    for (const [slot, effect] of fetched.entries()) {
      const stagger = cardDrawPresentation === "new" ? slot * FLIGHT_STAGGER_MS : 0;
      step.duration = Math.max(step.duration, (stagger + FETCH_TRAVEL_MS + FETCH_READ_MS) * (effect.pacing ?? 1));
    }
  }
  return steps;
}
