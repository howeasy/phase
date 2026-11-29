import type {
  AutoPassMode,
  GameState,
  Phase,
  PlayerId,
  WaitingFor,
} from "../adapter/types.ts";

/**
 * Display-only projection of "who must act, what the game is waiting for, and
 * which buttons the dock should show". The engine remains the only authority:
 * this module reads `waiting_for`, `auto_pass`, `active_player`, `phase` and
 * `turn_number` exactly as the client already receives them, and never decides
 * legality, turn order, or which action exists.
 *
 * `waitingActors` deliberately duplicates the engine's
 * `WaitingFor::acting_authority()` for the handful of variants whose actor is
 * not `data.player`. The compile-time record below makes a new `WaitingFor`
 * variant a build error until it is classified, and the parity test pins the
 * actor exceptions to the engine enum.
 */

export type DecisionId =
  | "priority"
  | "attackers"
  | "blockers"
  | "assignDamage"
  | "targets"
  | "payCost"
  | "mulligan"
  | "bottomCards"
  | "discard"
  | "chooseCards"
  | "choosePermanents"
  | "choosePlayers"
  | "order"
  | "castOrEnter"
  | "voteOrPiles"
  | "matchSetup"
  | "contest"
  | "decide";

/**
 * The one place every `WaitingFor` variant is classified. A variant added to
 * the union fails `tsc` here, so there is no second prose list to go stale.
 */
export const DECISION_BY_VARIANT: Record<WaitingFor["type"], DecisionId> = {
  Priority: "priority",
  ResolveAllConsent: "decide",
  ResolveAllReady: "decide",
  MeldPairChoice: "castOrEnter",
  MeldAttackTargetChoice: "targets",
  EntryAttackTargetChoice: "targets",
  ActivationCostOneOfChoice: "payCost",
  MulliganDecision: "mulligan",
  OpeningHandBottomCards: "bottomCards",
  ManaPayment: "payCost",
  ManaSourceSelection: "payCost",
  ChooseXValue: "payCost",
  PayAmountChoice: "payCost",
  TargetSelection: "targets",
  DeclareAttackers: "attackers",
  DeclareBlockers: "blockers",
  GameOver: "decide",
  ReplacementChoice: "decide",
  EntryControllerChoice: "choosePlayers",
  ReplacementDecisionOrder: "order",
  OrderTriggers: "order",
  CopyTargetChoice: "targets",
  ExploreChoice: "decide",
  ReturnAsAuraTarget: "targets",
  ChooseTokenHost: "targets",
  EquipTarget: "targets",
  CrewVehicle: "choosePermanents",
  StationTarget: "choosePermanents",
  SaddleMount: "choosePermanents",
  ScryChoice: "chooseCards",
  RippleRevealChoice: "chooseCards",
  RippleBottomOrder: "order",
  RevealUntilBottomOrder: "order",
  DigBottomOrder: "order",
  ArrangePlanarDeckTopChoice: "order",
  RedistributeLifeTotals: "decide",
  CoinFlipKeepChoice: "decide",
  DieKeepChoice: "decide",
  DigChoice: "chooseCards",
  DigRestSplitChoice: "chooseCards",
  SurveilChoice: "chooseCards",
  RevealChoice: "chooseCards",
  SearchChoice: "chooseCards",
  SearchPartitionChoice: "chooseCards",
  OutsideGameChoice: "chooseCards",
  ChooseOneOfBranch: "decide",
  TriggerTargetSelection: "targets",
  BetweenGamesSideboard: "matchSetup",
  BetweenGamesChoosePlayDraw: "matchSetup",
  ChooseStartingPlayer: "matchSetup",
  NamedChoice: "decide",
  OpponentGuess: "decide",
  SpellbookDraft: "chooseCards",
  DamageSourceChoice: "targets",
  ModeChoice: "castOrEnter",
  AbilityModeChoice: "castOrEnter",
  DiscardToHandSize: "discard",
  OptionalCostChoice: "payCost",
  CostTypeChoice: "payCost",
  SpliceOffer: "castOrEnter",
  DefilerPayment: "payCost",
  OrderCostReductions: "order",
  CastOffer: "castOrEnter",
  ModalFaceChoice: "castOrEnter",
  AlternativeCastChoice: "castOrEnter",
  MutateMergeChoice: "castOrEnter",
  CipherEncodeChoice: "choosePermanents",
  CastingVariantChoice: "castOrEnter",
  ChoosePermanentTypeSlot: "choosePermanents",
  MultiTargetSelection: "targets",
  MiracleReveal: "castOrEnter",
  PayCost: "payCost",
  BlightChoice: "payCost",
  PayManaAbilityMana: "payCost",
  ManaAbilityManaPayment: "payCost",
  ChooseManaColor: "payCost",
  CollectEvidenceChoice: "payCost",
  HarmonizeTapChoice: "payCost",
  OptionalEffectChoice: "decide",
  ResolutionOptionalPaymentChoice: "payCost",
  PairChoice: "choosePermanents",
  OpponentMayChoice: "choosePlayers",
  LoopShortcut: "decide",
  RespondToShortcut: "decide",
  PrecastCopyShortcutOffer: "decide",
  RespondToPrecastCopyShortcut: "decide",
  UnlessPayment: "payCost",
  UnlessPaymentChooseCost: "payCost",
  WardDiscardChoice: "discard",
  WardSacrificeChoice: "choosePermanents",
  UnlessBounceChoice: "choosePermanents",
  UnlessBlightChoice: "payCost",
  ChooseRingBearer: "choosePermanents",
  RevealUntilKeptChoice: "chooseCards",
  RepeatDecision: "decide",
  TopOrBottomChoice: "order",
  PopulateChoice: "targets",
  SecretAgendaChoice: "decide",
  CompanionReveal: "decide",
  ChooseLegend: "choosePermanents",
  CommanderZoneChoice: "decide",
  BattleProtectorChoice: "choosePlayers",
  TributeChoice: "decide",
  CombatTaxPayment: "payCost",
  UntapChoice: "choosePermanents",
  ChooseUntapSubset: "choosePermanents",
  ExertChoice: "choosePermanents",
  EnlistChoice: "choosePermanents",
  PhyrexianPayment: "payCost",
  AssignCombatDamage: "assignDamage",
  AssignBlockerDamage: "assignDamage",
  DistributeAmong: "assignDamage",
  MoveCountersDistribution: "decide",
  RemoveCountersChoice: "decide",
  ChooseFromZoneChoice: "chooseCards",
  BeholdChoice: "chooseCards",
  EmpowerJaceChoice: "choosePermanents",
  MemberOrderChoice: "order",
  EffectZoneChoice: "chooseCards",
  DrawnThisTurnTopdeckChoice: "chooseCards",
  RetargetChoice: "targets",
  ProliferateChoice: "targets",
  TimeTravelChoice: "targets",
  AssistChoosePlayer: "choosePlayers",
  AssistPayment: "payCost",
  ChooseObjectsSelection: "targets",
  ConniveDiscard: "discard",
  DiscardChoice: "discard",
  HeroEventChoice: "chooseCards",
  ManifestDreadChoice: "chooseCards",
  LearnChoice: "chooseCards",
  ClashChooseOpponent: "choosePlayers",
  ChooseFromZoneOpponentChooser: "choosePlayers",
  ChooseAnnouncingOpponent: "choosePlayers",
  ChooseGiftRecipient: "choosePlayers",
  ClashCardPlacement: "order",
  PhysicalContest: "contest",
  VoteChoice: "voteOrPiles",
  ChooseDungeon: "decide",
  ChooseDungeonRoom: "decide",
  SpecializeColor: "decide",
  ChooseRoomDoor: "decide",
  CategoryChoice: "choosePermanents",
  EachPlayerCopyChosenSelection: "choosePermanents",
  KeepWithinTotalPowerChoice: "choosePermanents",
  KeepExactPermanentsChoice: "choosePermanents",
  CopyRetarget: "targets",
  SeparatePilesChooseOpponent: "voteOrPiles",
  SeparatePilesPartition: "voteOrPiles",
  SeparatePilesChoice: "voteOrPiles",
};

export function decisionFor(waitingFor: WaitingFor | null): DecisionId | null {
  return waitingFor ? DECISION_BY_VARIANT[waitingFor.type] : null;
}

/**
 * Every seat the pending prompt expects to act, in prompt order.
 *
 * Mirrors `WaitingFor::acting_authority()` (engine-private, not on the wire):
 * mulligan/bottom prompts carry `pending` instead of `player`; Resolve All
 * names its representative; votes may delegate; Assist routes to the chosen
 * helper; loop shortcuts route to the proposer. `PhysicalContest`,
 * `ResolveAllReady` and `GameOver` have no submitting seat.
 */
export function waitingActors(waitingFor: WaitingFor | null): PlayerId[] {
  if (!waitingFor || waitingFor.type === "GameOver") return [];

  switch (waitingFor.type) {
    case "MulliganDecision":
    case "OpeningHandBottomCards":
      return [...new Set(waitingFor.data.pending.map((entry) => entry.player))];
    case "ResolveAllConsent":
      return [waitingFor.data.representative];
    case "VoteChoice":
      return [
        waitingFor.data.actor.type === "Delegated"
          ? waitingFor.data.actor.data
          : waitingFor.data.player,
      ];
    case "AssistPayment":
      return [waitingFor.data.chosen];
    case "LoopShortcut":
    case "PrecastCopyShortcutOffer":
      return [waitingFor.data.proposer];
    case "PhysicalContest":
    case "ResolveAllReady":
      return [];
    default:
      return "player" in waitingFor.data ? [waitingFor.data.player] : [];
  }
}

export type AutoPassKind =
  | "none"
  | "turnBoundary"
  | "myNextTurn"
  | "stackResolving";

/**
 * Classify the local player's armed auto-pass. `RecheckNoMeaningfulPriorityAction`
 * is the AI's internal policy session, not a human-owned UI state.
 */
export function autoPassKind(mode: AutoPassMode | null | undefined): AutoPassKind {
  if (!mode) return "none";
  if (mode.type === "UntilTurnBoundary") {
    return mode.until === "MyNextTurnStart" ? "myNextTurn" : "turnBoundary";
  }
  if (mode.policy === "RecheckNoMeaningfulPriorityAction") return "none";
  return "stackResolving";
}

export type LightTone = "emerald" | "rose" | "amber";

export type LightSide = "none" | "bottom" | "top" | "both";

export type Act = "me" | "them" | "both" | "auto" | "none";

export type StatusDisplay =
  | { kind: "none" }
  | { kind: "priority"; mine: boolean }
  | { kind: "decision"; decision: DecisionId; mine: boolean }
  | { kind: "mulligan"; mine: boolean }
  | { kind: "bottomCards"; mine: boolean; count: number }
  | { kind: "autoPass"; autoPass: Exclude<AutoPassKind, "none"> }
  | { kind: "matchSetup"; setup: "sideboard" | "choosePlayDraw" | "chooseStartingPlayer"; mine: boolean }
  | { kind: "contest" }
  | { kind: "resolveAllConsent"; mine: boolean };

export type DockDisplay =
  | { kind: "none" }
  | { kind: "priority"; mine: boolean; stack: boolean }
  | { kind: "attackers"; mine: boolean }
  | { kind: "blockers"; mine: boolean }
  | { kind: "assignDamage"; mine: boolean }
  | { kind: "autoPass"; autoPass: Exclude<AutoPassKind, "none"> }
  | { kind: "resolveAllConsent"; mine: boolean }
  | { kind: "decision"; decision: DecisionId; mine: boolean };

export interface StateDisplay {
  /**
   * The seat rendered at the bottom of the board (the perspective). Every
   * per-seat question — who pulses, which side the light takes — resolves
   * against this one value, never against the raw local seat: under CR 723
   * turn control they are different players, and mixing the two lights both
   * plates.
   */
  perspective: PlayerId;
  /** Seats the prompt expects to act, after local authority is applied. */
  actors: PlayerId[];
  act: Act;
  light: { side: LightSide; tone: LightTone };
  turn: "beforeGame" | "mine" | "theirs";
  turnTone: "emerald" | "rose" | "neutral";
  turnPlayer: PlayerId | null;
  phase: Phase;
  status: StatusDisplay;
  dock: DockDisplay;
  autoPass: AutoPassKind;
  spectating: boolean;
  /** True when this client may answer the prompt (or shares a mulligan). */
  mine: boolean;
}

export interface StateDisplayInput {
  gameState: GameState | null;
  waitingFor: WaitingFor | null;
  /** The seat the board renders at the bottom — `usePerspectivePlayerId()`. */
  perspective: PlayerId;
  canActLocal: boolean;
  autoPass: AutoPassMode | null | undefined;
  spectating: boolean;
}

const COMBAT_DECISIONS: Partial<Record<DecisionId, true>> = {
  attackers: true,
  blockers: true,
  assignDamage: true,
};

/**
 * Pure display model. No hooks, no store reads, no translation: UI layers
 * resolve the returned semantic fields to copy and CSS.
 */
export function stateDisplayFor({
  gameState,
  waitingFor,
  perspective,
  canActLocal,
  autoPass,
  spectating,
}: StateDisplayInput): StateDisplay {
  const phase = gameState?.phase ?? "Untap";
  const activePlayer = gameState?.active_player ?? null;
  const turnNumber = gameState?.turn_number ?? 0;
  const autoKind = spectating ? "none" : autoPassKind(autoPass);
  const semanticActors = waitingActors(waitingFor);

  // Turn-control answers: the semantic actor can be the controlled seat while
  // this client is the authorized submitter. The light follows who may act;
  // the step label follows raw `active_player`. Resolved against the rendered
  // perspective, so the controller's own plate is never treated as the actor.
  let actors = semanticActors;
  if (!spectating && canActLocal && !semanticActors.includes(perspective)) {
    actors = [perspective];
  }
  const localIsActor = !spectating && actors.includes(perspective);
  const pending = waitingFor != null && waitingFor.type !== "GameOver"
    && waitingFor.type !== "ResolveAllReady"
    && (actors.length > 0 || waitingFor.type === "PhysicalContest");
  const decision = decisionFor(waitingFor);
  const combat = decision != null && COMBAT_DECISIONS[decision] === true;
  const shared = actors.length > 1;
  // A prompt that requires the bottom seat to answer suspends the auto-pass
  // presentation: the decision itself owns the light and the dock. Combat has
  // its own surfaces and stays out of this. A stop control remains available.
  const forcedLocalDecision = localIsActor && !combat
    && decision != null && decision !== "priority";

  const turn: StateDisplay["turn"] = turnNumber === 0
    ? "beforeGame"
    : !spectating && activePlayer === perspective
      ? "mine"
      : "theirs";
  const turnTone: StateDisplay["turnTone"] = turn === "beforeGame"
    ? "neutral"
    : activePlayer != null && activePlayer === perspective ? "emerald" : "rose";

  let act: Act = "none";
  let light: StateDisplay["light"] = { side: "none", tone: "emerald" };

  if (pending) {
    if (waitingFor?.type === "PhysicalContest") {
      act = "both";
      light = { side: "both", tone: "amber" };
    } else if (autoKind !== "none" && !combat && !forcedLocalDecision) {
      act = "auto";
      light = { side: "bottom", tone: "amber" };
    } else if (spectating) {
      if (shared) {
        act = "both";
        light = { side: "both", tone: "amber" };
      } else if (actors[0] === perspective) {
        act = "me";
        light = { side: "bottom", tone: "rose" };
      } else {
        act = "them";
        light = { side: "top", tone: "rose" };
      }
    } else if (localIsActor && shared) {
      act = "both";
      light = { side: "both", tone: "amber" };
    } else if (localIsActor) {
      act = "me";
      light = { side: "bottom", tone: "emerald" };
    } else {
      act = "them";
      light = { side: "top", tone: "rose" };
    }
  }

  let status: StatusDisplay = { kind: "none" };
  if (pending && waitingFor) {
    const mine = !spectating && (canActLocal || localIsActor);

    if (autoKind !== "none" && waitingFor.type === "Priority") {
      status = { kind: "autoPass", autoPass: autoKind };
    } else if (waitingFor.type === "ResolveAllConsent") {
      status = { kind: "resolveAllConsent", mine };
    } else if (waitingFor.type === "PhysicalContest") {
      status = { kind: "contest" };
    } else if (waitingFor.type === "BetweenGamesSideboard") {
      status = { kind: "matchSetup", setup: "sideboard", mine };
    } else if (waitingFor.type === "BetweenGamesChoosePlayDraw") {
      status = { kind: "matchSetup", setup: "choosePlayDraw", mine };
    } else if (waitingFor.type === "ChooseStartingPlayer") {
      status = { kind: "matchSetup", setup: "chooseStartingPlayer", mine };
    } else if (waitingFor.type === "MulliganDecision") {
      status = { kind: "mulligan", mine };
    } else if (waitingFor.type === "OpeningHandBottomCards") {
      status = {
        kind: "bottomCards",
        mine,
        count: waitingFor.data.pending.find((entry) => entry.player === perspective)?.count ?? 0,
      };
    } else if (waitingFor.type === "Priority") {
      status = { kind: "priority", mine };
    } else if (decision) {
      status = { kind: "decision", decision, mine };
    }
  }

  let dock: DockDisplay = { kind: "none" };
  if (pending && waitingFor && !spectating) {
    const mine = canActLocal || localIsActor;
    if (
      autoKind !== "none"
      && !combat
      && !forcedLocalDecision
      && !(
        waitingFor.type === "Priority"
        && mine
        && autoKind !== "stackResolving"
        && (gameState?.stack.length ?? 0) > 0
      )
    ) {
      dock = { kind: "autoPass", autoPass: autoKind };
    } else if (waitingFor.type === "Priority") {
      dock = { kind: "priority", mine, stack: (gameState?.stack.length ?? 0) > 0 };
    } else if (waitingFor.type === "DeclareAttackers") {
      dock = { kind: "attackers", mine };
    } else if (waitingFor.type === "DeclareBlockers") {
      dock = { kind: "blockers", mine };
    } else if (
      waitingFor.type === "AssignCombatDamage"
      || waitingFor.type === "AssignBlockerDamage"
      || waitingFor.type === "DistributeAmong"
    ) {
      dock = { kind: "assignDamage", mine };
    } else if (waitingFor.type === "ResolveAllConsent") {
      dock = { kind: "resolveAllConsent", mine };
    } else if (
      waitingFor.type === "PhysicalContest"
      || waitingFor.type === "BetweenGamesSideboard"
      || waitingFor.type === "BetweenGamesChoosePlayDraw"
      || waitingFor.type === "ChooseStartingPlayer"
    ) {
      dock = { kind: "none" };
    } else if (decision) {
      dock = { kind: "decision", decision, mine };
    }
  }

  return {
    perspective,
    actors,
    act,
    light,
    turn,
    turnTone,
    turnPlayer: activePlayer,
    phase,
    status,
    dock,
    autoPass: autoKind,
    spectating,
    mine: !spectating && (canActLocal || localIsActor),
  };
}

/**
 * Pulse tone for one rendered seat: emerald when the bottom seat is the actor,
 * rose when an opponent acts, amber when the decision is shared or the bottom
 * seat is auto-passing. `null` means the plate does not pulse.
 *
 * Resolved entirely against the display's rendered perspective, so exactly one
 * plate pulses under CR 723 turn control, and the amber auto-pass pulse stays
 * on the bottom plate instead of following the opponent who holds priority.
 */
export function seatAttentionTone(
  display: StateDisplay,
  playerId: PlayerId,
): LightTone | null {
  if (display.act === "none") return null;
  if (display.act === "both") {
    // A shared decision lights the seats that share it. A Physical Contest has
    // no submitting seat at all, so its shared light belongs to every area.
    return display.actors.length === 0 || display.actors.includes(playerId)
      ? "amber"
      : null;
  }
  if (display.act === "auto") {
    return playerId === display.perspective ? "amber" : null;
  }
  if (display.spectating) {
    return display.actors.includes(playerId) ? "rose" : null;
  }
  if (playerId === display.perspective) {
    return display.mine ? "emerald" : null;
  }
  return display.actors.includes(playerId) ? "rose" : null;
}
