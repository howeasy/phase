//! CR 115.1a + CR 601.2c + CR 602.2b: the declared recipient of
//! `Effect::GiveControl` is a player target slot at position 0, ahead of the
//! object the effect hands over. A three-player game is the discriminator:
//! "target opponent" has two legal opponents, so a resolver-side
//! unique-opponent fallback cannot pick one, and only a real announced slot
//! lets the controller name the *second* opponent (P2).
//!
//! Rows 1-11 are the runtime witnesses for the announcement seams:
//! `collect_target_slots_inner` / `collect_target_slot_specs` (slot position),
//! `assign_selected_slots_recursive` (slot-by-slot `ChooseTarget` assignment),
//! `node_has_target_sink` / `minimum_targets_in_chain` (recipient-only nodes),
//! and `node_slot_filters` (retarget exposure). Every row is a printed
//! card built from its verbatim Oracle text and printed type line; the printed
//! mana cost is set so the cast/activation still goes through the production
//! payment path. The bulk `assign_targets_recursive` seam is witnessed
//! separately by `harmless_offering_bulk_select_targets_hands_to_the_second_opponent`
//! (`GameAction::SelectTargets`). The handoff object's controller is read
//! through `evaluate_layers` (CR 613.1b), not off a raw field left behind by
//! the resolver.
//!
//! The validation witnesses:
//!
//! * alive-but-illegal recipient: P1 answers Harmless Offering
//!   with Teferi's Protection ("you gain protection from everything", CR 702.16j
//!   ). At resolution only the recipient is illegal while the offered permanent
//!   stays legal, so CR 608.2b makes the spell RESOLVE and hand nothing over: no
//!   control effect is installed and no `EffectResolved { GiveControl }` /
//!   `ControllerChanged` is published, and the permanent stays with P0. When the
//!   permanent is ALSO removed in response, every target is illegal and the spell
//!   does not resolve.
//! * retarget: Deflecting Swat retargets Harmless Offering; the
//!   prompt exposes the player position (`slot_pools[0]` contains P2, not P0),
//!   and the submission `[Player(P2), Object]` is accepted and hands the
//!   permanent to P2.
//! * partial legality (CR 608.2b): P1 answers Harmless Offering with Doom Blade
//!   so the object target leaves the battlefield while the recipient stays
//!   legal; the spell still resolves, the dead object slot is dropped, and no
//!   permanent changes controller.
//!
//! The `[Object, Player]` row is the push-order witness for row 1: slot 0
//! offers players and rejects an object, slot 1 offers the object.
//!
//! Rows 12-19 drive the same announced recipient through printed
//! triggered abilities: end step (Jinxed Choker), equipped-creature death
//! (Avarice Amulet), ETB (Sleeper Agent), entering from a graveyard
//! (Treacherous Pit-Dweller), begin combat (Iroh, Tea Master), another card to
//! the graveyard (Measure of Wickedness), an Aura-granted upkeep trigger
//! (Custody Battle), and a modal becomes-blocked trigger (Bill Ferny, Bree
//! Swindler). Each row chooses the second opponent P2, so the unique-opponent
//! fallback cannot satisfy it, and reads control back through layers.
//!
//! Row 20 is the whole-card witness for Mindslaver Toolkit's second ability
//! (`{X}, {T}: Choose any number — …`): X=1 with all three modes chosen in one
//! activation, then life, hand, and battlefield asserted separately.

use engine::game::combat::AttackTarget;
use engine::game::effects::change_zone::resolve_all;
use engine::game::effects::resolve_ability_chain;
use engine::game::engine::apply;
use engine::game::layers::evaluate_layers;
use engine::game::scenario::{GameRunner, GameScenario, Outcome, P0, P1};
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::game::zones::create_object;
use engine::game::EngineError;
use engine::types::ability::{
    give_control_recipient_slot_filter, AbilityCost, ChosenTargetSlots, Effect, EffectKind,
    LibraryInstructionActor, LibraryPosition, QuantityExpr, ResolvedAbility, TargetFilter,
    TargetRef,
};
use engine::types::actions::GameAction;
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, CostResume, GameState, PendingTriggerOrder, PersistedGameState,
    PersistedRestoreError, PersistedRestoreFinalization, RetargetScope, StackEntryKind,
    TargetSelectionProgress, TargetSelectionSlot, WaitingFor,
};
use engine::types::identifiers::{CardId, ObjectId};
use engine::types::keywords::Keyword;
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

/// The second opponent of P0. A `unique_recipient_from_filter` fallback cannot
/// elect it in a three-player game, so naming it proves the printed recipient
/// was announced as a target slot.
const P2: PlayerId = PlayerId(2);

// --- Verbatim Oracle text (MTGJSON card data) ------------------------------

const DONATE: &str = "Target player gains control of target permanent you control.";
const HARMLESS_OFFERING: &str = "Target opponent gains control of target permanent you control.";
const WRONG_TURN: &str =
    "Target opponent gains control of target creature. (If an attacking or blocking creature changes controllers, it's removed from combat.)";
const RULES_OF_ACQUISITION: &str = "Choose one —\n• Follow the 3rd Rule — Gain control of target nonland permanent an opponent controls. That opponent draws three cards.\n• Follow the 98th Rule — Target opponent gains control of target nonland permanent you control. If they do, you draw three cards.";
const HUMBLE_DEFECTOR: &str =
    "{T}: Draw two cards. Target opponent gains control of this creature. Activate only during your turn.";
const BAZAAR_TRADER: &str =
    "{T}: Target player gains control of target artifact, creature, or land you control.";
const JINXED_IDOL: &str = "At the beginning of your upkeep, this artifact deals 2 damage to you.\nSacrifice a creature: Target opponent gains control of this artifact.";
const JINXED_RING: &str = "Whenever a nontoken permanent is put into your graveyard from the battlefield, this artifact deals 1 damage to you.\nSacrifice a creature: Target opponent gains control of this artifact. (This effect lasts indefinitely.)";
const ZEDRUU: &str = "At the beginning of your upkeep, you gain X life and draw X cards, where X is the number of permanents you own that your opponents control.\n{U}{R}{W}: Target opponent gains control of target permanent you control.";
const MINDSLAVER_TOOLKIT: &str = "{T}: Target opponent gains control of Mindslaver Toolkit.\n{X}, {T}: Choose any number —\n• You lose X life.\n• You discard X cards.\n• You sacrifice X permanents.";
const STILTZKIN: &str = "Lifelink\n{2}, {T}: Target opponent gains control of another target permanent you control. If they do, you draw a card.";
const TEFERIS_PROTECTION: &str = "Until your next turn, your life total can't change and you gain protection from everything. All permanents you control phase out. (While they're phased out, they're treated as though they don't exist. They phase in before you untap during your untap step.)\nExile Teferi's Protection.";
const DEFLECTING_SWAT: &str = "If you control a commander, you may cast this spell without paying its mana cost.\nYou may choose new targets for target spell or ability.";

const JINXED_CHOKER: &str = "At the beginning of your end step, target opponent gains control of this artifact and puts a charge counter on it.\nAt the beginning of your upkeep, this artifact deals damage to you equal to the number of charge counters on it.\n{3}: Put a charge counter on this artifact or remove one from it.";
const AVARICE_AMULET: &str = "Equipped creature gets +2/+0 and has vigilance and \"At the beginning of your upkeep, draw a card.\"\nWhenever equipped creature dies, target opponent gains control of this Equipment.\nEquip {2} ({2}: Attach to target creature you control. Equip only as a sorcery.)";
const SLEEPER_AGENT: &str = "When this creature enters, target opponent gains control of it.\nAt the beginning of your upkeep, this creature deals 2 damage to you.";
const TREACHEROUS_PIT_DWELLER: &str = "When this creature enters from a graveyard, target opponent gains control of it.\nUndying (When this creature dies, if it had no +1/+1 counters on it, return it to the battlefield under its owner's control with a +1/+1 counter on it.)";
const REANIMATE: &str = "Put target creature card from a graveyard onto the battlefield under your control. You lose life equal to that card's mana value.";
const IROH_TEA_MASTER: &str = "When Iroh enters, create a Food token.\nAt the beginning of combat on your turn, you may have target opponent gain control of target permanent you control. When you do, create a 1/1 white Ally creature token. Put a +1/+1 counter on that token for each permanent you own that your opponents control.";
const MEASURE_OF_WICKEDNESS: &str = "At the beginning of your end step, sacrifice this enchantment and you lose 8 life.\nWhenever another card is put into your graveyard from anywhere, target opponent gains control of this enchantment.";
const CUSTODY_BATTLE: &str = "Enchant creature\nEnchanted creature has \"At the beginning of your upkeep, target opponent gains control of this creature unless you sacrifice a land.\"";
const BILL_FERNY: &str = "Whenever Bill Ferny becomes blocked, choose one —\n• Create a Treasure token. (It's an artifact with \"{T}, Sacrifice this token: Add one mana of any color.\")\n• Target opponent gains control of target Horse you control. If they do, remove Bill Ferny from combat and create three Treasure tokens.";
const DOOM_BLADE: &str = "Destroy target nonblack creature.";
const CARRION_FEEDER: &str =
    "This creature can't block.\nSacrifice a creature: Put a +1/+1 counter on this creature.";

// --- Boards and shared assertions -----------------------------------------

fn three_player_scenario() -> GameScenario {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    for player in [P0, P1, P2] {
        // Draws ("draw two cards", "you draw three cards", the draw riders) and
        // the turn loop must not deck a player. Fictional filler: this board
        // needs padding cards only, not a real basic land's intrinsics.
        for _ in 0..8 {
            scenario.add_card_to_library_top(player, "Deck Filler");
        }
    }
    scenario
}

fn mana(kind: ManaType, count: usize) -> Vec<ManaUnit> {
    vec![ManaUnit::new(kind, ObjectId(0), false, vec![]); count]
}

/// A pool that covers every printed cost below. Payment is not the subject of
/// these rows; the pool only keeps the production cast/activation path honest.
fn fund_p0(scenario: &mut GameScenario) {
    scenario.with_mana_pool(
        P0,
        [
            mana(ManaType::Colorless, 8),
            mana(ManaType::White, 3),
            mana(ManaType::Blue, 3),
            mana(ManaType::Red, 3),
            mana(ManaType::Black, 6),
        ]
        .concat(),
    );
}

fn fund_p1(scenario: &mut GameScenario) {
    // Teferi's Protection {2}{W}, Deflecting Swat {2}{R} (no commander, so the
    // free cast is unavailable), and Doom Blade {1}{B}.
    scenario.with_mana_pool(
        P1,
        [
            mana(ManaType::Colorless, 4),
            mana(ManaType::White, 2),
            mana(ManaType::Red, 2),
            mana(ManaType::Black, 2),
        ]
        .concat(),
    );
}

/// CR 613.1b: control changes are applied in layer 2, so the assertion forces a
/// full layer evaluation instead of reading a field the resolver may have left.
fn controller_of(runner: &mut GameRunner, id: ObjectId) -> PlayerId {
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    runner.state().objects[&id].controller
}

fn handoffs(events: &[GameEvent]) -> usize {
    events
        .iter()
        .filter(|event| {
            matches!(
                event,
                GameEvent::EffectResolved {
                    kind: EffectKind::GiveControl,
                    ..
                }
            )
        })
        .count()
}

fn control_changes(events: &[GameEvent], object: ObjectId) -> usize {
    events
        .iter()
        .filter(|event| {
            matches!(
                event,
                GameEvent::ControllerChanged { object_id, .. } if *object_id == object
            )
        })
        .count()
}

/// Every row's completion boundary: the stack is empty and the game is back at
/// priority, one `GiveControl` resolution happened, and the object is under P2
/// through layers.
fn assert_handed_to_second_opponent(
    outcome: &Outcome,
    runner: &mut GameRunner,
    object: ObjectId,
    label: &str,
) {
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "{label}: the row must settle at priority, got {:?}",
        outcome.final_waiting_for()
    );
    assert!(
        outcome.state().stack.is_empty(),
        "{label}: the stack must be empty"
    );
    assert_eq!(
        handoffs(outcome.events()),
        1,
        "{label}: exactly one GiveControl resolution, events = {:?}",
        outcome.events()
    );
    assert_eq!(
        controller_of(runner, object),
        P2,
        "{label}: the announced recipient P2 (not P1) controls the object"
    );
}

/// Drive priority until the stack empties, collecting the resolution events.
fn settle(runner: &mut GameRunner) -> Vec<GameEvent> {
    let mut events = Vec::new();
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            // The pool is funded for every row; finalizing a payment window from
            // it mirrors the fluent drivers.
            WaitingFor::ManaPayment { .. } => {
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("finalize mana payment during settle")
                        .events,
                );
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() {
                    return events;
                }
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("priority pass during settle")
                        .events,
                );
            }
            other => panic!("unexpected wait while settling: {other:?}"),
        }
    }
    panic!("the game did not settle");
}

/// Counters of `kind` on `id`; zero when the permanent carries none.
fn counters(runner: &GameRunner, id: ObjectId, kind: CounterType) -> u32 {
    runner.state().objects[&id]
        .counters
        .get(&kind)
        .copied()
        .unwrap_or(0)
}

fn life_of(runner: &GameRunner, player: PlayerId) -> i32 {
    runner
        .state()
        .players
        .iter()
        .find(|seat| seat.id == player)
        .expect("the player is seated")
        .life
}

fn hand_len(runner: &GameRunner, player: PlayerId) -> usize {
    runner
        .state()
        .players
        .iter()
        .find(|seat| seat.id == player)
        .expect("the player is seated")
        .hand
        .len()
}

/// Battlefield tokens named `name`, in battlefield order.
fn tokens_named(runner: &GameRunner, name: &str) -> Vec<ObjectId> {
    runner
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| {
            let object = &runner.state().objects[id];
            object.is_token && object.name == name
        })
        .collect()
}

fn token_named(runner: &GameRunner, name: &str) -> ObjectId {
    tokens_named(runner, name)
        .into_iter()
        .next()
        .unwrap_or_else(|| panic!("a token named {name:?} is on the battlefield"))
}

/// Drive a triggered row's prompts until the stack empties. Target prompts take
/// the first unused declared preference they legally offer; modal prompts select
/// `modes`; a "you may" is answered `accept_optional`; an "unless" payment is
/// declined (none of these boards holds a land).
///
/// `expected_handoffs` is the boundary: an empty stack alone does not prove the
/// trigger has been pushed yet, so the loop keeps passing priority until the
/// promised `GiveControl` resolutions have happened.
fn drive_prompts(
    runner: &mut GameRunner,
    wants: &[TargetRef],
    modes: &[usize],
    accept_optional: bool,
    expected_handoffs: usize,
) -> Vec<GameEvent> {
    let mut wants = wants.to_vec();
    let mut events = Vec::new();
    for _ in 0..256 {
        match runner.state().waiting_for.clone() {
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::TriggerTargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                let target = wants
                    .iter()
                    .position(|wanted| slot.legal_targets.contains(wanted))
                    .map(|index| wants.remove(index))
                    .or_else(|| slot.legal_targets.first().cloned());
                events.extend(
                    runner
                        .act(GameAction::ChooseTarget { target })
                        .expect("the declared trigger target is accepted")
                        .events,
                );
            }
            WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                let target = wants
                    .iter()
                    .position(|wanted| slot.legal_targets.contains(wanted))
                    .map(|index| wants.remove(index))
                    .or_else(|| slot.legal_targets.first().cloned());
                events.extend(
                    runner
                        .act(GameAction::ChooseTarget { target })
                        .expect("the declared resolution target is accepted")
                        .events,
                );
            }
            WaitingFor::ModeChoice { .. } | WaitingFor::AbilityModeChoice { .. } => {
                events.extend(
                    runner
                        .act(GameAction::SelectModes {
                            indices: modes.to_vec(),
                        })
                        .expect("the declared modes are accepted")
                        .events,
                );
            }
            WaitingFor::OptionalEffectChoice { .. } => {
                events.extend(
                    runner
                        .act(GameAction::DecideOptionalEffect {
                            accept: accept_optional,
                        })
                        .expect("the optional action is answered")
                        .events,
                );
            }
            WaitingFor::UnlessPayment { .. } => {
                events.extend(
                    runner
                        .act(GameAction::PayUnlessCost { pay: false })
                        .expect("the unless payment is declined")
                        .events,
                );
            }
            WaitingFor::ManaPayment { .. } => {
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("the mana payment is finalized from the pool")
                        .events,
                );
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty()
                    && runner.state().deferred_triggers.is_empty()
                    && runner.state().pending_trigger.is_none()
                    && handoffs(&events) >= expected_handoffs
                {
                    return events;
                }
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("priority pass while waiting for the trigger")
                        .events,
                );
            }
            other => panic!("unexpected wait while driving prompts: {other:?}"),
        }
    }
    panic!(
        "the prompts did not settle: {} GiveControl resolutions, events = {events:?}",
        handoffs(&events)
    );
}

/// Walk the production turn machinery to `phase` on `player`'s turn. Combat
/// declaration windows are answered with no attackers and no blockers; a
/// beginning-of-step trigger prompt is left pending for [`drive_prompts`].
fn advance_turns_to(runner: &mut GameRunner, player: PlayerId, phase: Phase) -> Vec<GameEvent> {
    let mut events = Vec::new();
    for _ in 0..400 {
        if runner.state().active_player == player && runner.state().phase == phase {
            return events;
        }
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("priority pass while advancing the turn")
                        .events,
                );
            }
            WaitingFor::DeclareAttackers { .. } => {
                events.extend(
                    runner
                        .act(GameAction::DeclareAttackers {
                            attacks: vec![],
                            bands: vec![],
                        })
                        .expect("declaring no attackers is accepted")
                        .events,
                );
            }
            WaitingFor::DeclareBlockers { .. } => {
                events.extend(
                    runner
                        .act(GameAction::DeclareBlockers {
                            assignments: vec![],
                        })
                        .expect("declaring no blockers is accepted")
                        .events,
                );
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::ManaPayment { .. } => {
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("finalize a pending mana payment")
                        .events,
                );
            }
            other => {
                panic!("unexpected wait while advancing to {phase:?} on {player:?}: {other:?}")
            }
        }
    }
    panic!("the turn machinery never reached {phase:?} on {player:?}");
}

/// A manually driven trigger row's completion boundary: one GiveControl
/// resolution in this drive, no live stack, and P2 controlling the object
/// through layers (CR 613.1b).
fn assert_second_opponent_controls(
    runner: &mut GameRunner,
    events: &[GameEvent],
    object: ObjectId,
    label: &str,
) {
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "{label}: the drive must settle at priority, got {:?}",
        runner.state().waiting_for
    );
    assert!(
        runner.state().stack.is_empty(),
        "{label}: the stack must be empty"
    );
    assert!(
        runner.state().deferred_triggers.is_empty() && runner.state().pending_trigger.is_none(),
        "{label}: no trigger may still be owed"
    );
    assert_eq!(
        handoffs(events),
        1,
        "{label}: exactly one GiveControl resolution, events = {events:?}"
    );
    assert_eq!(
        controller_of(runner, object),
        P2,
        "{label}: P2 controls the object through layers"
    );
}

/// Announce and resolve an equip ability through the production keyword-action
/// pipeline (`GameAction::Equip` + the `EquipTarget` prompt).
fn attach_equipment(runner: &mut GameRunner, equipment: ObjectId, target: ObjectId) {
    let action = GameAction::Equip {
        equipment_id: equipment,
        target_id: target,
    };
    runner
        .act(action.clone())
        .expect("the equip ability is announced");
    if matches!(runner.state().waiting_for, WaitingFor::EquipTarget { .. }) {
        runner.act(action).expect("the equip target is accepted");
    }
    for _ in 0..16 {
        if matches!(runner.state().waiting_for, WaitingFor::Priority { .. })
            && runner.state().stack.is_empty()
        {
            return;
        }
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } | WaitingFor::ManaPayment { .. } => {
                let _ = runner
                    .act(GameAction::PassPriority)
                    .expect("the equip ability resolves");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            other => panic!("unexpected wait while resolving the equip: {other:?}"),
        }
    }
    panic!("the equip ability did not resolve");
}

/// Pass priority until the declare-attackers (`blockers = false`) or
/// declare-blockers (`blockers = true`) window is open.
fn advance_to_combat_window(runner: &mut GameRunner, blockers: bool) {
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::DeclareAttackers { .. } if !blockers => return,
            WaitingFor::DeclareBlockers { .. } if blockers => return,
            WaitingFor::Priority { .. } => {
                let _ = runner
                    .act(GameAction::PassPriority)
                    .expect("priority pass before the combat window");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            other => panic!("unexpected wait while reaching the combat window: {other:?}"),
        }
    }
    panic!("the combat window was not reached");
}

// --- Rows 1-4: spells with declared recipient + object --------------------

/// Row 1: Donate. "Target player" is a declared recipient; P2 is the second
/// opponent, so the handoff proves the slot.
#[test]
fn donate_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let donate = scenario
        .add_spell_to_hand_from_oracle(P0, "Donate", false, DONATE)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Blue],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .cast(donate)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Donate");
}

/// Row 2: Harmless Offering. "Target opponent" is a declared recipient; the
/// three-player row is discriminating.
#[test]
fn harmless_offering_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .cast(offering)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Harmless Offering");
}

/// CR 601.2c + CR 115.1: the BULK `GameAction::SelectTargets` submission assigns
/// the whole announced target list at once (`assign_targets_recursive`), the
/// production path the single-slot `ChooseTarget` rows above never reach. The
/// printed recipient occupies slot 0 and the permanent slot 1, so a bulk
/// submission in written order must hand the permanent to the announced P2.
#[test]
fn harmless_offering_bulk_select_targets_hands_to_the_second_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&offering].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: offering,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin the Harmless Offering cast");

    // Reach guard: the bulk action is only offered at the two-slot prompt, with
    // the recipient first.
    let WaitingFor::TargetSelection {
        target_slots,
        selection,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "Harmless Offering must stop at its target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(selection.current_slot, 0);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P2)),
        "slot 0 is the player recipient, got {:?}",
        target_slots[0].legal_targets
    );

    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Player(P2), TargetRef::Object(bears)],
        })
        .expect("the bulk submission is accepted in written order");
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. }
        ),
        "the bulk submission completes every slot, got {:?}",
        runner.state().waiting_for
    );

    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the bulk submission handed the permanent to the announced recipient"
    );
    assert!(runner.state().stack.is_empty());
    assert_eq!(runner.state().objects[&offering].zone, Zone::Graveyard);
}

/// Row 3: Wrong Turn. The creature target has no controller restriction; the
/// recipient is the declared second opponent.
#[test]
fn wrong_turn_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let wrong_turn = scenario
        .add_spell_to_hand_from_oracle(P0, "Wrong Turn", true, WRONG_TURN)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Blue],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .cast(wrong_turn)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Wrong Turn");
}

/// Row 4: Rules of Acquisition, second mode ("Target opponent gains control of
/// target nonland permanent you control. If they do, you draw three cards.").
/// Mode 2 is index 1; the rider resolves after the handoff.
#[test]
fn rules_of_acquisition_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let rules = scenario
        .add_spell_to_hand_from_oracle(P0, "Rules of Acquisition", false, RULES_OF_ACQUISITION)
        .with_mana_cost(ManaCost::Cost {
            generic: 3,
            shards: vec![ManaCostShard::Blue, ManaCostShard::Blue],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .cast(rules)
        .modes(&[1])
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Rules of Acquisition mode 2");
}

// --- Rows 5-11: activated abilities --------------------------------------

/// Row 5: Humble Defector. A recipient-only node (`target: SelfRef`): the
/// player slot is the ability's only target. The draw two cards is the reach
/// guard that the first instruction really resolved.
#[test]
fn humble_defector_hands_itself_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let defector = scenario
        .add_creature_from_oracle(P0, "Humble Defector", 2, 1, HUMBLE_DEFECTOR)
        .with_subtypes(vec!["Human", "Rogue"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner.activate(defector, 0).target_player(P2).resolve();
    assert_eq!(outcome.hand_drawn(P0), 2, "Humble Defector draws two");
    assert_handed_to_second_opponent(&outcome, &mut runner, defector, "Humble Defector");
}

/// Row 6: Bazaar Trader. Declared "target player" recipient plus an
/// artifact/creature/land object.
#[test]
fn bazaar_trader_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let trader = scenario
        .add_creature_from_oracle(P0, "Bazaar Trader", 1, 1, BAZAAR_TRADER)
        .with_subtypes(vec!["Goblin"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .activate(trader, 0)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Bazaar Trader");
}

/// Row 7: Jinxed Idol. The sacrifice is the ability's cost; the recipient is
/// the only target (object `SelfRef`).
#[test]
fn jinxed_idol_hands_itself_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let idol = scenario
        .add_artifact_from_oracle(P0, "Jinxed Idol", JINXED_IDOL)
        .with_mana_cost(ManaCost::generic(2))
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .activate(idol, 0)
        .pay_with(&[fodder])
        .target_player(P2)
        .resolve();
    assert_eq!(
        outcome.zone_of(fodder),
        Zone::Graveyard,
        "the sacrifice cost was paid"
    );
    assert_handed_to_second_opponent(&outcome, &mut runner, idol, "Jinxed Idol");
}

/// Row 8: Jinxed Ring. Mirrors Jinxed Idol; sacrificing the fodder also triggers
/// the Ring's "nontoken permanent ... graveyard" damage, which must not stop the
/// handoff.
#[test]
fn jinxed_ring_hands_itself_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let ring = scenario
        .add_artifact_from_oracle(P0, "Jinxed Ring", JINXED_RING)
        .with_mana_cost(ManaCost::generic(2))
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .activate(ring, 0)
        .pay_with(&[fodder])
        .target_player(P2)
        .resolve();
    assert_eq!(outcome.zone_of(fodder), Zone::Graveyard);
    assert_handed_to_second_opponent(&outcome, &mut runner, ring, "Jinxed Ring");
}

/// Row 9: Zedruu the Greathearted. `{U}{R}{W}` activated ability; declared
/// "target opponent" recipient plus "target permanent you control".
#[test]
fn zedruu_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let zedruu = scenario
        .add_creature_from_oracle(P0, "Zedruu the Greathearted", 2, 4, ZEDRUU)
        .with_subtypes(vec!["Minotaur", "Monk"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![
                ManaCostShard::Blue,
                ManaCostShard::Red,
                ManaCostShard::White,
            ],
        })
        .id();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .activate(zedruu, 0)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Zedruu the Greathearted");
}

/// Row 10: Mindslaver Toolkit. `{T}` recipient-only activation.
#[test]
fn mindslaver_toolkit_hands_itself_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let toolkit = scenario
        .add_artifact_from_oracle(P0, "Mindslaver Toolkit", MINDSLAVER_TOOLKIT)
        .with_mana_cost(ManaCost::generic(0))
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner.activate(toolkit, 0).target_player(P2).resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, toolkit, "Mindslaver Toolkit");
}

/// Row 11: Stiltzkin, Moogle Merchant. `{2}, {T}`; "another target permanent"
/// excludes Stiltzkin, so the handed object is a separate permanent.
#[test]
fn stiltzkin_hands_to_the_declared_second_opponent() {
    let mut scenario = three_player_scenario();
    let stiltzkin = scenario
        .add_creature_from_oracle(P0, "Stiltzkin, Moogle Merchant", 1, 2, STILTZKIN)
        .with_subtypes(vec!["Moogle"])
        .with_mana_cost(ManaCost::Cost {
            generic: 0,
            shards: vec![ManaCostShard::White],
        })
        .id();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner
        .activate(stiltzkin, 0)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    assert_handed_to_second_opponent(&outcome, &mut runner, bears, "Stiltzkin, Moogle Merchant");
}

// --- Slot-order witness ---------------------------------------------------

/// Push-order witness for the first row. CR 601.2c: targets are announced one per slot,
/// in written order; the recipient is position 0. An object submitted at
/// position 0 must be rejected as an illegal target, and position 1 must then
/// offer the object.
#[test]
fn donate_rejects_an_object_in_the_player_slot_then_accepts_player_then_object() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let donate = scenario
        .add_spell_to_hand_from_oracle(P0, "Donate", false, DONATE)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Blue],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    // The fluent driver answers prompts; this row has to inspect one, so open
    // the pipeline by hand.
    let card_id = runner.state().objects[&donate].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: donate,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin the Donate cast");

    let WaitingFor::TargetSelection {
        target_slots,
        selection,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "Donate must stop at its target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(selection.current_slot, 0);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P2)),
        "slot 0 is the player recipient, got {:?}",
        target_slots[0].legal_targets
    );
    assert!(
        !target_slots[0]
            .legal_targets
            .contains(&TargetRef::Object(bears)),
        "[Object, Player] must be rejected: slot 0 does not accept an object"
    );

    let rejected = runner.act(GameAction::ChooseTarget {
        target: Some(TargetRef::Object(bears)),
    });
    assert!(
        matches!(&rejected, Err(EngineError::InvalidAction(message)) if message.contains("Illegal target")),
        "an object in the player slot is an illegal target, got {rejected:?}"
    );

    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Player(P2)),
        })
        .expect("the player recipient is accepted at slot 0");

    let WaitingFor::TargetSelection {
        target_slots,
        selection,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the object slot must follow, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(selection.current_slot, 1);
    assert!(
        target_slots[1]
            .legal_targets
            .contains(&TargetRef::Object(bears)),
        "slot 1 is the object target, got {:?}",
        target_slots[1].legal_targets
    );
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(bears)),
        })
        .expect("the object target is accepted at slot 1");

    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "[Player, Object] order hands the permanent to P2"
    );
}

// --- Validation witness: alive but illegal recipient ------

/// CR 702.16j + CR 608.2b: P1 is a legal recipient when Harmless Offering is
/// announced, then gains protection from everything. At resolution the recipient
/// is illegal but the offered Grizzly Bears is still a legal target, so the
/// spell RESOLVES and hands nothing over — the illegal target is the only part
/// of the effect that isn't performed. A separate row covers the case where the
/// object is also removed, which leaves every target illegal and fizzles.
#[test]
fn teferi_protection_makes_the_declared_recipient_illegal_and_no_handoff_happens() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    let protection = scenario
        .add_spell_to_hand_from_oracle(P1, "Teferi's Protection", true, TEFERIS_PROTECTION)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::White],
        })
        .id();
    fund_p0(&mut scenario);
    fund_p1(&mut scenario);
    let mut runner = scenario.build();

    let mut offering_commit = runner
        .cast(offering)
        .target_player(P1)
        .target_object(bears)
        .commit();
    // Reach guard: both printed slots were really announced — recipient first,
    // then the object — before protection makes the recipient illegal.
    let announced = offering_commit
        .state()
        .stack
        .iter()
        .find_map(|entry| entry.ability())
        .map(|ability| ability.targets.clone())
        .expect("Harmless Offering is on the stack with its spell ability");
    assert_eq!(
        announced,
        vec![TargetRef::Player(P1), TargetRef::Object(bears)],
        "the recipient slot is announced ahead of the object"
    );
    offering_commit
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    assert!(
        matches!(
            offering_commit.state().waiting_for,
            WaitingFor::Priority { player: P1 }
        ),
        "P1 must receive priority in response, got {:?}",
        offering_commit.state().waiting_for
    );

    // Teferi's Protection resolves above Harmless Offering; the driver then
    // passes through Harmless Offering's own resolution.
    let outcome = offering_commit.cast(protection).resolve();
    drop(offering_commit);

    // Reach guard: the protection really resolved and is still active.
    assert!(
        engine::game::static_abilities::player_has_protection_from_everything(runner.state(), P1),
        "Teferi's Protection must grant P1 protection from everything"
    );
    // CR 608.2b: the recipient is the only illegal target, so no handoff is
    // published. A three-player game makes a fallback observable: electing the
    // other legal opponent P2 would transfer the permanent.
    assert_eq!(
        handoffs(outcome.events()),
        0,
        "no GiveControl handoff for the illegal recipient, events = {:?}",
        outcome.events()
    );
    assert_eq!(
        control_changes(outcome.events(), bears),
        0,
        "no ControllerChanged event for the offered permanent"
    );
    assert_eq!(
        controller_of(&mut runner, bears),
        P0,
        "the illegal recipient never gains the permanent, and no fallback elects P2"
    );
    assert_eq!(runner.state().objects[&bears].zone, Zone::Battlefield);
    // CR 608.2b: the object target stayed legal, so the spell RESOLVES and only
    // the illegal target is unaffected. A resolved no-op and a fizzle leave the
    // same trace in this single-instruction spell's event stream (same stack
    // exit, no handoff event), so the validator's independent verdicts and its
    // `check_fizzle` answer are pinned directly by
    // `ability_utils::tests::give_control_illegal_recipient_is_retained_when_the_object_stays_legal`.
    assert!(
        outcome.state().stack.is_empty(),
        "both spells must have left the stack"
    );
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "the resolution returns priority, got {:?}",
        outcome.final_waiting_for()
    );
    assert_eq!(
        outcome.zone_of(offering),
        Zone::Graveyard,
        "Harmless Offering resolved into the graveyard"
    );
}

/// CR 608.2b: both targets become illegal before Harmless Offering resolves —
/// P1 gains protection from everything and the offered permanent is destroyed
/// in response. No target is legal any more, so the spell does not resolve and
/// nothing changes hands.
#[test]
fn harmless_offering_does_not_resolve_when_both_targets_become_illegal() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    let protection = scenario
        .add_spell_to_hand_from_oracle(P1, "Teferi's Protection", true, TEFERIS_PROTECTION)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::White],
        })
        .id();
    // P0 holds this instant: it is cast while P0 still has priority after the
    // offering, so both illegal targets coexist before the offering resolves.
    let doom = scenario
        .add_spell_to_hand_from_oracle(P0, "Doom Blade", true, DOOM_BLADE)
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    fund_p0(&mut scenario);
    fund_p1(&mut scenario);
    let mut runner = scenario.build();

    let mut offering_commit = runner
        .cast(offering)
        .target_player(P1)
        .target_object(bears)
        .commit();
    let announced = offering_commit
        .state()
        .stack
        .iter()
        .find_map(|entry| entry.ability())
        .map(|ability| ability.targets.clone())
        .expect("Harmless Offering is on the stack with its spell ability");
    assert_eq!(
        announced,
        vec![TargetRef::Player(P1), TargetRef::Object(bears)],
        "the recipient slot is announced ahead of the object"
    );

    let mut doom_commit = offering_commit.cast(doom).target_object(bears).commit();
    doom_commit
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    assert!(
        matches!(
            doom_commit.state().waiting_for,
            WaitingFor::Priority { player: P1 }
        ),
        "P1 must receive priority to answer, got {:?}",
        doom_commit.state().waiting_for
    );

    // Stack, top to bottom: Teferi's Protection, Doom Blade, Harmless Offering.
    // Protection makes the recipient illegal, Doom Blade destroys the object,
    // and the offering then has no legal target left.
    let outcome = doom_commit.cast(protection).resolve();
    drop(doom_commit);
    drop(offering_commit);

    assert!(
        engine::game::static_abilities::player_has_protection_from_everything(runner.state(), P1),
        "Teferi's Protection must grant P1 protection from everything"
    );
    assert_eq!(
        outcome.zone_of(bears),
        Zone::Graveyard,
        "Doom Blade destroyed the offered permanent in response"
    );
    assert_eq!(
        handoffs(outcome.events()),
        0,
        "an all-illegal target set must not resolve a GiveControl, events = {:?}",
        outcome.events()
    );
    assert_eq!(
        control_changes(outcome.events(), bears),
        0,
        "no ControllerChanged event for the dead permanent"
    );
    assert!(
        outcome.state().stack.is_empty(),
        "every spell must have left the stack"
    );
    assert_eq!(
        outcome.zone_of(offering),
        Zone::Graveyard,
        "Harmless Offering left the stack without resolving"
    );
}

/// CR 608.2b + CR 115.1a/c/d: the object target becomes illegal in response
/// while the recipient stays legal. P1 answers Harmless Offering with Doom Blade,
/// destroying the offered permanent. The spell still resolves — one of its two
/// targets is legal — but the dead object slot is dropped, so `GiveControl`
/// resolves and hands nothing over, and the legal recipient controls nothing new.
#[test]
fn harmless_offering_object_target_becomes_illegal_while_the_recipient_stays_legal() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    let doom = scenario
        .add_spell_to_hand_from_oracle(P1, "Doom Blade", true, DOOM_BLADE)
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    fund_p0(&mut scenario);
    fund_p1(&mut scenario);
    let mut runner = scenario.build();

    let mut offering_commit = runner
        .cast(offering)
        .target_player(P1)
        .target_object(bears)
        .commit();
    offering_commit
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    assert!(
        matches!(
            offering_commit.state().waiting_for,
            WaitingFor::Priority { player: P1 }
        ),
        "P1 must receive priority in response, got {:?}",
        offering_commit.state().waiting_for
    );
    let p1_battlefield_before: Vec<ObjectId> = offering_commit
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| offering_commit.state().objects[id].controller == P1)
        .collect();

    // Doom Blade resolves above Harmless Offering, destroying the offered
    // permanent; P1 (the recipient) is untouched and remains a legal target.
    let outcome = offering_commit.cast(doom).target_object(bears).resolve();
    drop(offering_commit);

    let controller_changes = outcome
        .events()
        .iter()
        .filter(|event| matches!(event, GameEvent::ControllerChanged { .. }))
        .count();
    let give_control_subjects: Vec<bool> = outcome
        .events()
        .iter()
        .filter_map(|event| match event {
            GameEvent::EffectResolved {
                kind: EffectKind::GiveControl,
                subject,
                ..
            } => Some(subject.is_none()),
            _ => None,
        })
        .collect();
    let p1_battlefield_after: Vec<ObjectId> = outcome
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| outcome.state().objects[id].controller == P1)
        .collect();

    assert_eq!(
        outcome.zone_of(bears),
        Zone::Graveyard,
        "Doom Blade destroyed the offered permanent in response"
    );
    assert!(
        outcome.state().stack.is_empty(),
        "both spells must have left the stack"
    );
    assert_eq!(
        outcome.zone_of(offering),
        Zone::Graveyard,
        "Harmless Offering still resolves into the graveyard: one target stayed legal"
    );
    assert_eq!(
        give_control_subjects,
        vec![true],
        "the effect resolves with a legal recipient, but hands nothing (no subject)"
    );
    assert_eq!(
        controller_changes,
        0,
        "no GiveControl handoff of any permanent, events = {:?}",
        outcome.events()
    );
    assert_eq!(
        p1_battlefield_after, p1_battlefield_before,
        "the legal recipient controls nothing new"
    );
    assert_eq!(
        controller_of(&mut runner, bears),
        P0,
        "the destroyed permanent never changed controller"
    );
}

// --- Retarget witness ------------------------------------

/// CR 115.7d: Deflecting Swat's retarget prompt must expose the recipient
/// position, and the submission must be able to name the other opponent. This
/// row witnesses the retarget prompt and `push_chosen_target` recording slot 0;
/// `node_slot_filters` pushes the recipient into the retarget lead. The bulk
/// `GameAction::SelectTargets` / `assign_targets_recursive` seam is witnessed
/// by `harmless_offering_bulk_select_targets_hands_to_the_second_opponent`.
#[test]
fn deflecting_swat_retargets_the_recipient_slot_to_the_second_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    let swat = scenario
        .add_spell_to_hand_from_oracle(P1, "Deflecting Swat", true, DEFLECTING_SWAT)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    fund_p1(&mut scenario);
    let mut runner = scenario.build();

    let mut offering_commit = runner
        .cast(offering)
        .target_player(P1)
        .target_object(bears)
        .commit();
    offering_commit
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    assert!(
        matches!(
            offering_commit.state().waiting_for,
            WaitingFor::Priority { player: P1 }
        ),
        "P1 must receive priority to answer, got {:?}",
        offering_commit.state().waiting_for
    );

    let mut swat_commit = offering_commit.cast(swat).target_object(offering).commit();

    // CR 608.2d: the "you may choose new targets" decision.
    for _ in 0..16 {
        if matches!(
            swat_commit.state().waiting_for,
            WaitingFor::OptionalEffectChoice { .. }
        ) {
            break;
        }
        match swat_commit.state().waiting_for {
            WaitingFor::Priority { .. } => {
                swat_commit
                    .act(GameAction::PassPriority)
                    .expect("priority pass before the optional");
            }
            ref other => panic!("unexpected wait before the optional: {other:?}"),
        }
    }
    let WaitingFor::OptionalEffectChoice { player, .. } = swat_commit.state().waiting_for.clone()
    else {
        panic!(
            "Deflecting Swat must offer 'you may choose new targets', got {:?}",
            swat_commit.state().waiting_for
        );
    };
    assert_eq!(player, P1, "the Swat's controller decides");
    swat_commit
        .act(GameAction::DecideOptionalEffect { accept: true })
        .expect("accept the retarget");

    for _ in 0..16 {
        if matches!(
            swat_commit.state().waiting_for,
            WaitingFor::RetargetChoice { .. }
        ) {
            break;
        }
        match swat_commit.state().waiting_for {
            WaitingFor::Priority { .. } => {
                swat_commit
                    .act(GameAction::PassPriority)
                    .expect("priority pass before the retarget prompt");
            }
            ref other => panic!("unexpected wait before the retarget prompt: {other:?}"),
        }
    }

    let WaitingFor::RetargetChoice {
        player,
        scope,
        current_targets,
        slot_pools,
        ..
    } = swat_commit.state().waiting_for.clone()
    else {
        panic!(
            "the retarget prompt must expose both positions, got {:?}",
            swat_commit.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the retarget's chooser is the Swat's controller"
    );
    assert!(matches!(scope, RetargetScope::All));
    assert_eq!(
        current_targets,
        vec![TargetRef::Player(P1), TargetRef::Object(bears)],
        "the chain exposes the recipient at position 0, then the object"
    );
    assert!(
        slot_pools.len() >= 2,
        "one pool per position, got {slot_pools:?}"
    );
    assert!(
        slot_pools[0].contains(&TargetRef::Player(P2)),
        "the other opponent is a legal new recipient, got {:?}",
        slot_pools[0]
    );
    assert!(
        !slot_pools[0].contains(&TargetRef::Player(P0)),
        "the controller is not an opponent, got {:?}",
        slot_pools[0]
    );
    assert!(
        slot_pools[0]
            .iter()
            .all(|target| matches!(target, TargetRef::Player(_))),
        "position 0 offers players only, got {:?}",
        slot_pools[0]
    );

    swat_commit
        .act(GameAction::RetargetSpell {
            new_targets: vec![Some(TargetRef::Player(P2)), Some(TargetRef::Object(bears))],
        })
        .expect("retarget the recipient and keep the object");
    assert!(
        matches!(swat_commit.state().waiting_for, WaitingFor::Priority { .. }),
        "retargeting returns to priority, got {:?}",
        swat_commit.state().waiting_for
    );
    drop(swat_commit);
    drop(offering_commit);

    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the retargeted recipient P2 gains the permanent"
    );
}

// --- Rows 12-19: printed triggered abilities ------------------------------

/// Row 12: Jinxed Choker. P0's end step hands it off exactly once; another
/// player's end step while the same controller still holds it produces none;
/// the new controller's own end step is a fresh legitimate trigger.
#[test]
fn jinxed_choker_end_step_hands_off_once_then_the_new_controller_triggers_again() {
    let mut scenario = three_player_scenario();
    let choker = scenario
        .add_artifact_from_oracle(P0, "Jinxed Choker", JINXED_CHOKER)
        .with_mana_cost(ManaCost::generic(3))
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let events = advance_turns_to(&mut runner, P0, Phase::End);
    assert_eq!(
        handoffs(&events),
        0,
        "no handoff before the end-step trigger resolves"
    );
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_second_opponent_controls(
        &mut runner,
        &events,
        choker,
        "Jinxed Choker (P0's end step)",
    );
    assert_eq!(
        counters(&runner, choker, CounterType::Generic("charge".to_string())),
        1,
        "the trigger's sub-ability puts a charge counter on the Choker"
    );

    // P1's end step while P2 still controls it: "your end step" is false.
    let events = advance_turns_to(&mut runner, P1, Phase::End);
    assert_eq!(
        handoffs(&events),
        0,
        "an opponent's end step produces no handoff: {events:?}"
    );
    assert!(
        runner.state().stack.is_empty()
            && runner.state().deferred_triggers.is_empty()
            && runner.state().pending_trigger.is_none(),
        "no trigger waits at P1's end step: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(
        controller_of(&mut runner, choker),
        P2,
        "the Choker stays with P2"
    );

    // P2's own end step is a new legitimate trigger.
    let events = advance_turns_to(&mut runner, P2, Phase::End);
    assert_eq!(handoffs(&events), 0);
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P0)], &[], false, 1);
    assert_eq!(
        handoffs(&events),
        1,
        "the new controller's end step hands it on exactly once, events = {events:?}"
    );
    assert_eq!(
        controller_of(&mut runner, choker),
        P0,
        "P2 names P0, its other opponent"
    );
    assert!(runner.state().stack.is_empty());
}

/// Row 12's discriminating negative: P1 is active while P0 still controls the
/// Choker, so P1's end step raises no trigger. A choker that ignored
/// `OnlyDuringYourTurn` would hand off here.
#[test]
fn jinxed_choker_does_not_trigger_on_an_opponents_end_step() {
    let mut scenario = three_player_scenario();
    let choker = scenario
        .add_artifact_from_oracle(P0, "Jinxed Choker", JINXED_CHOKER)
        .with_mana_cost(ManaCost::generic(3))
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();
    {
        let state = runner.state_mut();
        state.active_player = P1;
        state.priority_player = P1;
        state.waiting_for = WaitingFor::Priority { player: P1 };
    }

    let events = advance_turns_to(&mut runner, P1, Phase::End);
    assert_eq!(runner.state().active_player, P1);
    assert_eq!(runner.state().phase, Phase::End);
    assert_eq!(
        handoffs(&events),
        0,
        "an opponent's end step produces no handoff: {events:?}"
    );
    assert!(
        runner.state().stack.is_empty()
            && runner.state().deferred_triggers.is_empty()
            && runner.state().pending_trigger.is_none(),
        "no trigger waits: {:?}",
        runner.state().waiting_for
    );
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert_eq!(
        controller_of(&mut runner, choker),
        P0,
        "P0 still controls the Choker"
    );
}

/// Row 13: Avarice Amulet. Attach first, then the equipped creature dies; the
/// dies trigger hands the Equipment to the declared second opponent.
#[test]
fn avarice_amulet_hands_off_when_the_equipped_creature_dies() {
    let mut scenario = three_player_scenario();
    let amulet = scenario
        .add_artifact_from_oracle(P0, "Avarice Amulet", AVARICE_AMULET)
        .with_subtypes(vec!["Equipment"])
        .with_mana_cost(ManaCost::generic(4))
        .id();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let doom = scenario
        .add_spell_to_hand_from_oracle(P0, "Doom Blade", true, DOOM_BLADE)
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    attach_equipment(&mut runner, amulet, bears);
    assert!(
        runner.state().objects[&bears].attachments.contains(&amulet),
        "reach guard: the Amulet is attached to the equipped creature"
    );

    {
        let _commit = runner.cast(doom).target_object(bears).commit();
    }
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_eq!(
        runner.state().objects[&bears].zone,
        Zone::Graveyard,
        "the equipped creature died"
    );
    assert_second_opponent_controls(&mut runner, &events, amulet, "Avarice Amulet");
}

/// Row 14: Sleeper Agent. The enters-the-battlefield trigger hands the creature
/// itself to the announced second opponent.
#[test]
fn sleeper_agent_etb_hands_itself_to_the_second_opponent() {
    let mut scenario = three_player_scenario();
    let sleeper = scenario
        .add_creature_to_hand_from_oracle(P0, "Sleeper Agent", 3, 3, SLEEPER_AGENT)
        .with_subtypes(vec!["Phyrexian", "Minion"])
        .with_mana_cost(ManaCost::Cost {
            generic: 0,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    {
        let _commit = runner.cast(sleeper).commit();
    }
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_eq!(
        runner.state().objects[&sleeper].zone,
        Zone::Battlefield,
        "Sleeper Agent resolved onto the battlefield"
    );
    assert_second_opponent_controls(&mut runner, &events, sleeper, "Sleeper Agent");
}

/// Row 15: Treacherous Pit-Dweller. Reanimate (a real printed reanimation
/// spell) puts it onto the battlefield from the graveyard; its "enters from a
/// graveyard" trigger hands it to the announced second opponent.
#[test]
fn treacherous_pit_dweller_entering_from_the_graveyard_hands_off() {
    let mut scenario = three_player_scenario();
    let pit = scenario
        .add_creature_to_graveyard(P0, "Treacherous Pit-Dweller", 4, 3)
        .from_oracle_text(TREACHEROUS_PIT_DWELLER)
        .with_subtypes(vec!["Demon"])
        .with_mana_cost(ManaCost::Cost {
            generic: 0,
            shards: vec![ManaCostShard::Black, ManaCostShard::Black],
        })
        .id();
    let reanimate = scenario
        .add_spell_to_hand_from_oracle(P0, "Reanimate", false, REANIMATE)
        .with_mana_cost(ManaCost::Cost {
            generic: 0,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    {
        let _commit = runner.cast(reanimate).target_object(pit).commit();
    }
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_eq!(
        runner.state().objects[&pit].zone,
        Zone::Battlefield,
        "Reanimate returned the Pit-Dweller to the battlefield"
    );
    assert_second_opponent_controls(&mut runner, &events, pit, "Treacherous Pit-Dweller");
}

/// Row 16: Iroh, Tea Master. The begin-combat "you may have target opponent
/// gain control" trigger hands over the chosen permanent; the reflexive body
/// then reads the created Ally token, not the handed permanent or the player.
#[test]
fn iroh_tea_master_hands_off_and_the_reflexive_body_reads_the_token() {
    let mut scenario = three_player_scenario();
    let iroh = scenario
        .add_creature_from_oracle(P0, "Iroh, Tea Master", 2, 2, IROH_TEA_MASTER)
        .with_subtypes(vec!["Human", "Citizen", "Ally"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red, ManaCostShard::White],
        })
        .id();
    let given = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let advance = advance_turns_to(&mut runner, P0, Phase::BeginCombat);
    assert_eq!(
        handoffs(&advance),
        0,
        "the trigger has not resolved before its targets are answered"
    );
    let events = drive_prompts(
        &mut runner,
        &[TargetRef::Player(P2), TargetRef::Object(given)],
        &[],
        true,
        1,
    );
    assert_second_opponent_controls(&mut runner, &events, given, "Iroh, Tea Master");

    let ally = token_named(&runner, "Ally");
    assert_eq!(
        counters(&runner, ally, CounterType::Plus1Plus1),
        1,
        "the reflexive counter counts the permanent P0 owns that an opponent controls"
    );
    assert_eq!(
        counters(&runner, given, CounterType::Plus1Plus1),
        0,
        "'that token' is the Ally, not the handed permanent"
    );
    assert_eq!(
        counters(&runner, iroh, CounterType::Plus1Plus1),
        0,
        "the counter lands on neither the source nor the player"
    );
}

/// CR 608.2d + CR 608.2b + CR 603.12: Iroh's begin-combat "you may have target
/// opponent gain control of target permanent you control" is announced with P1
/// as the recipient. P1 gains protection from everything in response, so at
/// resolution the announced recipient is illegal: no handoff is reachable, the
/// impossible option is never offered, and the "When you do" reflexive never
/// creates the Ally. The positive control is
/// `iroh_tea_master_hands_off_and_the_reflexive_body_reads_the_token`.
#[test]
fn iroh_protected_recipient_handoff_noop_does_not_create_the_ally() {
    let mut scenario = three_player_scenario();
    scenario
        .add_creature_from_oracle(P0, "Iroh, Tea Master", 2, 2, IROH_TEA_MASTER)
        .with_subtypes(vec!["Human", "Citizen", "Ally"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red, ManaCostShard::White],
        });
    let given = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let protection = scenario
        .add_spell_to_hand_from_oracle(P1, "Teferi's Protection", true, TEFERIS_PROTECTION)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::White],
        })
        .id();
    fund_p0(&mut scenario);
    // Teferi's Protection {2}{W}. A seeded mana pool would be emptied at the
    // end of P0's precombat main (CR 500.5) before `advance_turns_to` reaches
    // begin combat, so P1 holds real untapped Plains that pay through the
    // production auto-tap path instead of floating mana.
    for _ in 0..3 {
        scenario.add_basic_land(P1, ManaColor::White);
    }
    let mut runner = scenario.build();

    advance_turns_to(&mut runner, P0, Phase::BeginCombat);

    // Answer Iroh's printed two-slot announcement with P1 and the Bears.
    let mut wants = vec![TargetRef::Player(P1), TargetRef::Object(given)];
    let mut prompted = false;
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection {
                target_slots,
                selection,
                ..
            }
            | WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                prompted = true;
                let slot = &target_slots[selection.current_slot];
                let target = wants
                    .iter()
                    .position(|wanted| slot.legal_targets.contains(wanted))
                    .map(|index| wants.remove(index));
                assert!(target.is_some(), "the declared target is legal: {slot:?}");
                runner
                    .act(GameAction::ChooseTarget { target })
                    .expect("the declared trigger target is accepted");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { player } if wants.is_empty() => {
                if player == P0 {
                    runner
                        .act(GameAction::PassPriority)
                        .expect("P0 passes priority to P1");
                } else if player == P1 {
                    break;
                } else {
                    panic!("expected P0 or P1 priority, got P{player:?}");
                }
            }
            other => panic!("unexpected wait while announcing Iroh's trigger: {other:?}"),
        }
    }
    assert!(
        prompted && wants.is_empty(),
        "Iroh's target prompt was answered"
    );

    // P1 responds with Teferi's Protection. Drive the whole stack by hand so
    // every wait is observable: the illegal option must never open.
    let mut commit = runner.cast(protection).commit();
    assert!(
        !engine::game::static_abilities::player_has_protection_from_everything(commit.state(), P1),
        "reach guard: protection is on the stack but has not resolved yet"
    );
    let mut events = commit.events().to_vec();
    let mut saw_optional = false;
    for _ in 0..64 {
        match commit.state().waiting_for.clone() {
            WaitingFor::OptionalEffectChoice { .. } => {
                saw_optional = true;
                events.extend(
                    commit
                        .act(GameAction::DecideOptionalEffect { accept: true })
                        .expect("clear the unexpected optional prompt")
                        .events,
                );
            }
            WaitingFor::ManaPayment { .. } => {
                events.extend(
                    commit
                        .act(GameAction::PassPriority)
                        .expect("finalize the protection payment")
                        .events,
                );
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(commit.state_mut());
            }
            WaitingFor::Priority { .. } => {
                if commit.state().stack.is_empty()
                    && commit.state().deferred_triggers.is_empty()
                    && commit.state().pending_trigger.is_none()
                {
                    break;
                }
                events.extend(
                    commit
                        .act(GameAction::PassPriority)
                        .expect("pass priority while the response resolves")
                        .events,
                );
            }
            other => panic!("unexpected wait while resolving the response: {other:?}"),
        }
    }
    drop(commit);

    assert!(
        engine::game::static_abilities::player_has_protection_from_everything(runner.state(), P1),
        "reach guard: Teferi's Protection resolved"
    );
    assert!(
        !saw_optional,
        "the impossible handoff is never offered (no OptionalEffectChoice)"
    );
    assert_eq!(
        handoffs(&events),
        0,
        "no GiveControl handoff for the illegal recipient, events = {events:?}"
    );
    assert!(
        tokens_named(&runner, "Ally").is_empty(),
        "the 'When you do' reflexive never runs, battlefield = {:?}",
        runner.state().battlefield
    );
    assert_eq!(
        controller_of(&mut runner, given),
        P0,
        "the Bears stay with P0"
    );
}

/// Row 17: Measure of Wickedness. Exactly one card is put into P0's graveyard —
/// the creature sacrificed to Carrion Feeder's activated ability. No spell card
/// goes there too, so the trigger fires once.
#[test]
fn measure_of_wickedness_hands_off_when_a_card_hits_the_graveyard() {
    let mut scenario = three_player_scenario();
    let measure = scenario
        .add_enchantment_from_oracle(P0, "Measure of Wickedness", MEASURE_OF_WICKEDNESS)
        .with_mana_cost(ManaCost::Cost {
            generic: 3,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    let feeder = scenario
        .add_creature_from_oracle(P0, "Carrion Feeder", 1, 1, CARRION_FEEDER)
        .with_subtypes(vec!["Zombie"])
        .with_mana_cost(ManaCost::Cost {
            generic: 0,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    // The activation driver panics on `TriggerTargetSelection`: the sacrifice
    // cost is paid BEFORE the ability commits, so Measure's trigger asks for
    // its player target during the announcement loop. Drive the activation by
    // hand through the cost window, then use the shared prompt driver.
    runner
        .act(GameAction::ActivateAbility {
            source_id: feeder,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("announce Carrion Feeder's sacrifice ability");
    if matches!(runner.state().waiting_for, WaitingFor::PayCost { .. }) {
        runner
            .act(GameAction::SelectCards {
                cards: vec![fodder],
            })
            .expect("sacrifice the fodder to pay the ability's cost");
    }
    assert_eq!(
        runner.state().objects[&fodder].zone,
        Zone::Graveyard,
        "reach guard: exactly one card was put into P0's graveyard"
    );
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_eq!(
        counters(&runner, feeder, CounterType::Plus1Plus1),
        1,
        "the Feeder's own ability resolved after the trigger"
    );
    assert_second_opponent_controls(&mut runner, &events, measure, "Measure of Wickedness");
}

/// Row 18: Custody Battle. The Aura-granted upkeep trigger belongs to the
/// enchanted creature's controller and hands the creature off; with no land to
/// sacrifice the "unless" is declined. The new controller's own upkeep then
/// hands it back exactly once.
#[test]
fn custody_battle_upkeep_trigger_hands_off_and_the_new_controller_hands_back() {
    let mut scenario = three_player_scenario();
    let host = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    // Stage the Aura's identity BEFORE parsing and pass the MTGJSON keyword
    // hint: the bare `from_oracle_text` inference cannot turn the space-form
    // "Enchant creature" line into `Keyword::Enchant`, so the cast would have
    // no enchant target and the unattached Aura would die to state-based
    // actions. `from_oracle_text_with_keywords(&["enchant"], ..)` is the same
    // staging used by `metamorphic_alteration.rs`.
    let custody = scenario
        .add_spell_to_hand(P0, "Custody Battle", false)
        .as_enchantment()
        .with_subtypes(vec!["Aura"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red],
        })
        .from_oracle_text_with_keywords(&["enchant"], CUSTODY_BATTLE)
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    assert!(
        runner.state().objects[&custody]
            .keywords
            .iter()
            .any(|keyword| matches!(keyword, Keyword::Enchant(_))),
        "reach guard: the Enchant keyword parsed, so the cast announces an enchant target"
    );
    let outcome = runner.cast(custody).target_object(host).resolve();
    assert_eq!(
        outcome.zone_of(custody),
        Zone::Battlefield,
        "the Aura resolved onto the battlefield"
    );
    assert!(
        runner.state().objects[&host].attachments.contains(&custody),
        "reach guard: the Aura is attached and grants the upkeep trigger"
    );

    // P0's next upkeep: the granted trigger belongs to the host's controller.
    let events = advance_turns_to(&mut runner, P0, Phase::Upkeep);
    assert_eq!(handoffs(&events), 0);
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_second_opponent_controls(&mut runner, &events, host, "Custody Battle (P0's upkeep)");

    // The new controller's own upkeep hands it back exactly once.
    let events = advance_turns_to(&mut runner, P2, Phase::Upkeep);
    assert_eq!(
        handoffs(&events),
        0,
        "the intervening opponents' upkeeps do not trigger: {events:?}"
    );
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P0)], &[], false, 1);
    assert_eq!(
        handoffs(&events),
        1,
        "P2's upkeep hands it back once, events = {events:?}"
    );
    assert_eq!(
        controller_of(&mut runner, host),
        P0,
        "P2 names its other opponent P0"
    );
    assert!(runner.state().stack.is_empty());
}

/// Row 19: Bill Ferny, Bree Swindler. Becomes-blocked, mode 2: the declared
/// recipient gains the Horse, Bill is removed from combat, and three Treasure
/// tokens are created.
#[test]
fn bill_ferny_blocked_mode_two_hands_off_the_horse() {
    let mut scenario = three_player_scenario();
    let bill = scenario
        .add_creature_from_oracle(P0, "Bill Ferny, Bree Swindler", 2, 1, BILL_FERNY)
        .with_subtypes(vec!["Human", "Rogue"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Blue],
        })
        .id();
    let horse = scenario
        .add_creature(P0, "Riding Horse", 2, 2)
        .with_subtypes(vec!["Horse"])
        .id();
    let blocker = scenario.add_creature(P1, "Blocker", 1, 1).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    advance_to_combat_window(&mut runner, false);
    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![(bill, AttackTarget::Player(P1))],
            bands: vec![],
        })
        .expect("Bill Ferny attacks P1");
    advance_to_combat_window(&mut runner, true);
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(blocker, bill)],
        })
        .expect("P1 blocks Bill Ferny");

    let events = drive_prompts(
        &mut runner,
        &[TargetRef::Player(P2), TargetRef::Object(horse)],
        &[1],
        false,
        1,
    );
    assert_second_opponent_controls(&mut runner, &events, horse, "Bill Ferny mode 2");

    let treasure = tokens_named(&runner, "Treasure");
    assert_eq!(
        treasure.len(),
        3,
        "mode 2 creates three Treasure tokens, battlefield = {:?}",
        runner.state().battlefield
    );
    assert!(
        runner
            .state()
            .combat
            .as_ref()
            .is_some_and(|combat| combat.removed_attackers_this_combat.contains(&bill)),
        "Bill Ferny is removed from combat"
    );
}

// --- Whole-card witness: Mindslaver Toolkit's modal X ability --------------

/// Row 20: Mindslaver Toolkit's second ability is
/// `{X}, {T}: Choose any number — • You lose X life. • You discard X cards.
/// • You sacrifice X permanents.` Row 10 witnesses only the first (GiveControl)
/// ability of the 19 cards this change flips to supported, so this row drives the
/// whole card: X=1, all three modes chosen in one activation, and each mode's
/// outcome asserted separately. CR 700.2 (modal choice) + CR 107.3a (X).
#[test]
fn mindslaver_toolkit_choose_any_number_ability_applies_all_three_modes() {
    let mut scenario = three_player_scenario();
    let toolkit = scenario
        .add_artifact_from_oracle(P0, "Mindslaver Toolkit", MINDSLAVER_TOOLKIT)
        .with_mana_cost(ManaCost::generic(0))
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    // Two cards, so "discard X cards" must ask WHICH card rather than discard the
    // only one silently. Fictional filler: no real card's text is involved.
    scenario.add_card_to_hand(P0, "Discard Fodder A");
    let discarded = scenario.add_card_to_hand(P0, "Discard Fodder B");
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let life_before = life_of(&runner, P0);
    let hand_before = hand_len(&runner, P0);

    runner
        .act(GameAction::ActivateAbility {
            source_id: toolkit,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("announce the {X}, {T} modal ability");

    let mut saw_mode_prompt = false;
    let mut saw_x_prompt = false;
    let mut saw_discard_prompt = false;
    let mut saw_sacrifice_prompt = false;
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::AbilityModeChoice {
                modal,
                mode_abilities,
                ..
            } => {
                assert_eq!(mode_abilities.len(), 3, "the three printed modes parsed");
                assert!(
                    modal.max_choices >= 3,
                    "\"choose any number\" allows all three modes, got {}",
                    modal.max_choices
                );
                runner
                    .act(GameAction::SelectModes {
                        indices: vec![0, 1, 2],
                    })
                    .expect("all three modes are chosen in one activation");
                saw_mode_prompt = true;
            }
            WaitingFor::ChooseXValue { .. } => {
                runner
                    .act(GameAction::ChooseX { value: 1 })
                    .expect("X = 1 is announced");
                saw_x_prompt = true;
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize the activated ability's mana payment");
            }
            WaitingFor::DiscardChoice {
                player,
                cards,
                count,
                ..
            } => {
                assert_eq!(player, P0, "the ability's controller discards");
                assert_eq!(count, 1, "X = 1 discards one card");
                assert!(cards.contains(&discarded), "the declared card is offered");
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![discarded],
                    })
                    .expect("discard the declared card");
                saw_discard_prompt = true;
            }
            WaitingFor::EffectZoneChoice {
                player,
                cards,
                count,
                ..
            } => {
                assert_eq!(player, P0, "the ability's controller sacrifices");
                assert_eq!(count, 1, "X = 1 sacrifices one permanent");
                assert!(
                    cards.contains(&fodder),
                    "the fodder is an eligible permanent"
                );
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![fodder],
                    })
                    .expect("sacrifice the declared permanent");
                saw_sacrifice_prompt = true;
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty()
                    && runner.state().deferred_triggers.is_empty()
                    && runner.state().pending_trigger.is_none()
                {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while the ability resolves");
            }
            other => panic!("unexpected wait for the modal ability: {other:?}"),
        }
    }

    assert!(
        saw_mode_prompt && saw_x_prompt && saw_discard_prompt && saw_sacrifice_prompt,
        "every production prompt was exercised: modes={saw_mode_prompt}, x={saw_x_prompt}, \
         discard={saw_discard_prompt}, sacrifice={saw_sacrifice_prompt}"
    );
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the row settles at priority, got {:?}",
        runner.state().waiting_for
    );
    assert_eq!(
        life_of(&runner, P0),
        life_before - 1,
        "\"You lose X life\" resolved with X = 1"
    );
    assert_eq!(
        hand_len(&runner, P0),
        hand_before - 1,
        "\"You discard X cards\" resolved with X = 1"
    );
    assert_eq!(
        runner.state().objects[&discarded].zone,
        Zone::Graveyard,
        "the chosen card was discarded"
    );
    assert_eq!(
        runner.state().objects[&fodder].zone,
        Zone::Graveyard,
        "\"You sacrifice X permanents\" resolved with X = 1"
    );
    assert_eq!(
        runner.state().objects[&toolkit].zone,
        Zone::Battlefield,
        "the sacrificed permanent was the fodder, not the ability's source"
    );
}

/// CR 700.2: a bare "Choose any number —" header permits choosing NO mode.
/// The empty selection must be accepted by the activation prompt, and the
/// resolved ability must be a no-op: only the `{T}` cost is paid, and no mode's
/// instruction runs (nothing to lose life for, discard, or sacrifice).
#[test]
fn mindslaver_toolkit_choose_any_number_accepts_zero_modes() {
    let mut scenario = three_player_scenario();
    let toolkit = scenario
        .add_artifact_from_oracle(P0, "Mindslaver Toolkit", MINDSLAVER_TOOLKIT)
        .with_mana_cost(ManaCost::generic(0))
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    scenario.add_card_to_hand(P0, "Discard Fodder A");
    scenario.add_card_to_hand(P0, "Discard Fodder B");
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let life_before = life_of(&runner, P0);
    let hand_before = hand_len(&runner, P0);
    let battlefield_before = runner.state().battlefield.clone();

    let activation = runner
        .act(GameAction::ActivateAbility {
            source_id: toolkit,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("announce the {X}, {T} modal ability");
    let mut events = activation.events.clone();

    let mut saw_mode_prompt = false;
    let mut saw_x_prompt = false;
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::AbilityModeChoice { modal, .. } => {
                assert_eq!(
                    modal.min_choices, 0,
                    "\"choose any number\" permits no mode"
                );
                events.extend(
                    runner
                        .act(GameAction::SelectModes { indices: vec![] })
                        .expect("choosing no modes is a legal selection")
                        .events,
                );
                saw_mode_prompt = true;
            }
            WaitingFor::ChooseXValue { .. } => {
                events.extend(
                    runner
                        .act(GameAction::ChooseX { value: 0 })
                        .expect("X = 0 is announced")
                        .events,
                );
                saw_x_prompt = true;
            }
            WaitingFor::ManaPayment { .. } => {
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("finalize the activated ability's mana payment")
                        .events,
                );
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty()
                    && runner.state().deferred_triggers.is_empty()
                    && runner.state().pending_trigger.is_none()
                {
                    break;
                }
                events.extend(
                    runner
                        .act(GameAction::PassPriority)
                        .expect("pass priority while the ability resolves")
                        .events,
                );
            }
            other => panic!("unexpected wait for a zero-mode activation: {other:?}"),
        }
    }

    assert!(
        saw_mode_prompt && saw_x_prompt,
        "both production prompts were exercised: modes={saw_mode_prompt}, x={saw_x_prompt}"
    );
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the row settles at priority, got {:?}",
        runner.state().waiting_for
    );
    assert!(
        runner.state().objects[&toolkit].tapped,
        "the {{T}} cost is still paid by a zero-mode activation"
    );
    assert_eq!(life_of(&runner, P0), life_before, "no mode lost life");
    assert_eq!(hand_len(&runner, P0), hand_before, "no mode discarded");
    assert_eq!(
        runner.state().battlefield,
        battlefield_before,
        "no permanent was sacrificed and the Toolkit stayed on the battlefield"
    );
    assert_eq!(
        runner.state().objects[&fodder].zone,
        Zone::Battlefield,
        "the fodder is untouched"
    );
    assert!(
        !events.iter().any(|event| matches!(
            event,
            GameEvent::LifeChanged {
                player_id,
                amount,
                ..
            } if *player_id == P0 && *amount < 0
        )),
        "no lose-life instruction ran: {events:?}"
    );
    assert!(
        !events
            .iter()
            .any(|event| matches!(event, GameEvent::Discarded { .. })),
        "no discard instruction ran: {events:?}"
    );
    assert!(
        !events
            .iter()
            .any(|event| matches!(event, GameEvent::PermanentSacrificed { .. })),
        "no sacrifice instruction ran: {events:?}"
    );
}

// --- Restore: a pre-recipient save's target prompt ------------------------

/// The engine's own save/restore pipeline (`PersistedGameState`), not a bare
/// `serde_json::from_str::<GameState>`.
fn restore_state(state: GameState) -> Result<GameState, PersistedRestoreError> {
    let json =
        serde_json::to_string(&PersistedGameState::capture(state)).expect("state serializes");
    serde_json::from_str::<PersistedGameState>(&json)
        .expect("persisted state decodes")
        .prepare_for_restore(PersistedRestoreFinalization::DeferUntilRehydrated)
        .expect("persisted state is admissible")
        .finalize_after_rehydration(|_| Ok(()))
}

/// Cast Harmless Offering and park at its production two-slot target prompt.
/// Returns the runner, the permanent being handed over, and the prompt. Two
/// permanents are eligible so the base single-object slot itself could park (a
/// lone legal target auto-selects), which is what the base-shaped tests mutate.
fn harmless_offering_at_target_prompt() -> (GameRunner, ObjectId, WaitingFor) {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    scenario.add_creature(P0, "Runeclaw Bear", 2, 2);
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&offering].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: offering,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin the Harmless Offering cast");
    let prompt = runner.state().waiting_for.clone();
    (runner, bears, prompt)
}

/// Iroh, Tea Master's begin-combat trigger parked at its production two-slot
/// target prompt. Returns the runner and the permanent being handed over.
fn iroh_trigger_at_target_prompt() -> (GameRunner, ObjectId) {
    let mut scenario = three_player_scenario();
    scenario
        .add_creature_from_oracle(P0, "Iroh, Tea Master", 2, 2, IROH_TEA_MASTER)
        .with_subtypes(vec!["Human", "Citizen", "Ally"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red, ManaCostShard::White],
        });
    let given = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    advance_turns_to(&mut runner, P0, Phase::BeginCombat);
    for _ in 0..128 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection { .. } => return (runner, given),
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority to Iroh's begin-combat trigger");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            other => panic!("unexpected wait before Iroh's trigger prompt: {other:?}"),
        }
    }
    panic!("Iroh's trigger never opened its target prompt");
}

/// Jinxed Choker's end-step trigger parked at its production recipient prompt.
fn jinxed_choker_at_end_step_trigger_prompt() -> (GameRunner, ObjectId) {
    let mut scenario = three_player_scenario();
    let choker = scenario
        .add_artifact_from_oracle(P0, "Jinxed Choker", JINXED_CHOKER)
        .with_mana_cost(ManaCost::generic(3))
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    advance_turns_to(&mut runner, P0, Phase::End);
    for _ in 0..128 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection { .. } => return (runner, choker),
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority to the Choker end-step trigger");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize a pending mana payment");
            }
            other => panic!("unexpected wait before the Choker prompt: {other:?}"),
        }
    }
    panic!("Jinxed Choker never opened its end-step trigger prompt");
}

/// Answer the Choker trigger's recipient (P2) so its ability is on the stack at
/// the post-announcement priority window.
fn jinxed_choker_trigger_at_priority() -> (GameRunner, ObjectId) {
    let (mut runner, choker) = jinxed_choker_at_end_step_trigger_prompt();
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Player(P2)),
        })
        .expect("the Choker trigger accepts the second opponent");
    for _ in 0..16 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } if !runner.state().stack.is_empty() => {
                return (runner, choker);
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("priority pass after the Choker recipient");
            }
            other => panic!("unexpected wait after the Choker recipient: {other:?}"),
        }
    }
    panic!("the Choker trigger never reached the stack");
}

/// Activate Jinxed Idol's "Sacrifice a creature: Target opponent gains control
/// of this artifact" and stop at the priority window with the ability on the
/// stack. Returns the runner, the Idol, and the sacrificed creature.
fn jinxed_idol_activation_at_priority() -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = three_player_scenario();
    let idol = scenario
        .add_artifact_from_oracle(P0, "Jinxed Idol", JINXED_IDOL)
        .with_mana_cost(ManaCost::generic(2))
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    runner
        .act(GameAction::ActivateAbility {
            source_id: idol,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("announce the Idol activation");
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                assert!(
                    slot.legal_targets.contains(&TargetRef::Player(P2)),
                    "the recipient slot offers the second opponent: {slot:?}"
                );
                runner
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Player(P2)),
                    })
                    .expect("the Idol recipient is accepted");
            }
            WaitingFor::PayCost { .. } => {
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![fodder],
                    })
                    .expect("the Idol sacrifice cost is paid");
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize a pending mana payment");
            }
            WaitingFor::Priority { .. } if !runner.state().stack.is_empty() => {
                return (runner, idol, fodder);
            }
            other => panic!("unexpected wait during the Idol activation: {other:?}"),
        }
    }
    panic!("the Idol activation never reached the stack");
}

/// Cast Harmless Offering with P1 as its recipient, then Deflecting Swat it and
/// accept the retarget so the game parks at `RetargetChoice`. Returns that
/// production prompt state, the Offering, and the permanent it hands over.
fn deflecting_swat_at_retarget_prompt() -> (GameState, ObjectId, ObjectId) {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    let swat = scenario
        .add_spell_to_hand_from_oracle(P1, "Deflecting Swat", true, DEFLECTING_SWAT)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    fund_p1(&mut scenario);
    let mut runner = scenario.build();

    let mut offering_commit = runner
        .cast(offering)
        .target_player(P1)
        .target_object(bears)
        .commit();
    offering_commit
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    assert!(
        matches!(
            offering_commit.state().waiting_for,
            WaitingFor::Priority { player: P1 }
        ),
        "P1 must receive priority to answer, got {:?}",
        offering_commit.state().waiting_for
    );

    let mut swat_commit = offering_commit.cast(swat).target_object(offering).commit();
    for _ in 0..16 {
        match swat_commit.state().waiting_for {
            WaitingFor::OptionalEffectChoice { .. } => break,
            WaitingFor::Priority { .. } => {
                swat_commit
                    .act(GameAction::PassPriority)
                    .expect("priority pass before the optional");
            }
            ref other => panic!("unexpected wait before the optional: {other:?}"),
        }
    }
    swat_commit
        .act(GameAction::DecideOptionalEffect { accept: true })
        .expect("accept the retarget");
    for _ in 0..16 {
        match swat_commit.state().waiting_for {
            WaitingFor::RetargetChoice { .. } => break,
            WaitingFor::Priority { .. } => {
                swat_commit
                    .act(GameAction::PassPriority)
                    .expect("priority pass before the retarget prompt");
            }
            ref other => panic!("unexpected wait before the retarget prompt: {other:?}"),
        }
    }
    let state = swat_commit.state().clone();
    assert!(
        matches!(state.waiting_for, WaitingFor::RetargetChoice { .. }),
        "the retarget prompt must be the production wait, got {:?}",
        state.waiting_for
    );
    drop(swat_commit);
    drop(offering_commit);
    (state, offering, bears)
}

/// CR 115.1a + CR 601.2c: the reach guard. A carrier is in scope for the
/// restore gate only when it is a declared-recipient `Effect::GiveControl`
/// node — the same filter the gate walks.
fn assert_give_control_recipient_node(ability: &ResolvedAbility) {
    assert!(
        give_control_recipient_slot_filter(
            &ability.effect,
            ability.target_choice_timing,
            ability.multi_target.as_ref(),
            ability.target_selection_mode,
        )
        .is_some(),
        "the carrier is a declared-recipient GiveControl node: {ability:?}"
    );
}

/// CR 601.2c: the base (pre-recipient) shape of a persisted slot list has no
/// player occurrence anywhere.
fn assert_no_player_slot(target_slots: &[TargetSelectionSlot]) {
    assert!(
        target_slots.iter().all(|slot| !slot
            .legal_targets
            .iter()
            .any(|target| matches!(target, TargetRef::Player(_)))),
        "the base shape has no player slot: {target_slots:?}"
    );
}

/// CR 115.1a + CR 601.2c: the base (pre-recipient) ability shape stores only
/// the object occurrences. This mutates a production ability and proves both
/// halves: the production shape recorded the announced player occurrence, and
/// the mutated shape has none.
fn strip_recipient_from_ability(ability: &mut ResolvedAbility) {
    assert_give_control_recipient_node(ability);
    assert!(
        ability
            .targets
            .iter()
            .any(|target| matches!(target, TargetRef::Player(_))),
        "the production carrier records the announced recipient: {ability:?}"
    );
    ability
        .targets
        .retain(|target| !matches!(target, TargetRef::Player(_)));
    ability.target_pins.clear();
    ability.chosen_target_slots = ChosenTargetSlots::Recorded((0..ability.targets.len()).collect());
    ability.declared_player_target_slots.clear();
    ability.illegal_local_target_slots.clear();
    assert!(
        !ability
            .targets
            .iter()
            .any(|target| matches!(target, TargetRef::Player(_))),
        "the mutated save lacks the player slot: {ability:?}"
    );
}

/// CR 115.1a + CR 601.2c: the base shape of a production stack entry.
fn strip_recipient_from_stack_entry(state: &mut GameState, index: usize) {
    let ability = state.stack[index]
        .ability_mut()
        .expect("the carrier stack entry holds a resolved ability");
    strip_recipient_from_ability(ability);
}

/// CR 608.2c + CR 601.2c: the base shape of a production entry that is already
/// resolving (it sits in `resolving_stack_entry`, not `stack`).
fn strip_recipient_from_resolving_entry(state: &mut GameState) {
    let ability = state
        .resolving_stack_entry
        .as_mut()
        .and_then(|entry| entry.ability_mut())
        .expect("the resolving carrier holds a resolved ability");
    strip_recipient_from_ability(ability);
}

/// CR 115.1a + CR 601.2c: the stack entry that records a declared-recipient
/// `GiveControl` ability.
fn give_control_stack_entry_index(state: &GameState) -> usize {
    state
        .stack
        .iter()
        .position(|entry| {
            entry.ability().is_some_and(|ability| {
                give_control_recipient_slot_filter(
                    &ability.effect,
                    ability.target_choice_timing,
                    ability.multi_target.as_ref(),
                    ability.target_selection_mode,
                )
                .is_some()
            })
        })
        .expect("a declared-recipient GiveControl ability is on the stack")
}

fn assert_legacy_give_control_refusal(error: PersistedRestoreError) {
    assert!(
        matches!(
            error,
            PersistedRestoreError::LegacyGiveControlRecipientNotRestorable
        ),
        "expected LegacyGiveControlRecipientNotRestorable, got {error:?}"
    );
}

/// CR 115.1a + CR 601.2c: a save written before the declared-recipient slot
/// existed parked the object slot only. The intended player cannot be
/// recovered, so restore refuses the save instead of resuming on a guessed
/// recipient.
///
/// The base shape is made by mutating the production prompt: keep the object
/// slot, drop the recipient slot, and start a pristine selection. The board
/// holds two legal object targets, so the base single-object slot itself could
/// park (a lone legal target auto-selects).
#[test]
fn restored_base_shaped_target_prompt_is_refused() {
    let (runner, _bears, prompt) = harmless_offering_at_target_prompt();
    let WaitingFor::TargetSelection {
        player,
        pending_cast,
        target_slots,
        ..
    } = prompt
    else {
        panic!("Harmless Offering must stop at its target prompt");
    };
    // Reach guard: the production prompt is the declared-recipient two-slot
    // prompt, and the object slot has more than one legal target.
    assert_give_control_recipient_node(&pending_cast.ability);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .iter()
            .all(|target| matches!(target, TargetRef::Player(_))),
        "slot 0 is the announced recipient: {target_slots:?}"
    );
    assert!(
        target_slots[1]
            .legal_targets
            .iter()
            .filter(|target| matches!(target, TargetRef::Object(_)))
            .count()
            >= 2,
        "the base object slot would have parked on two legal targets: {target_slots:?}"
    );
    let object_slot = target_slots[1].clone();

    let mut stale = runner.state().clone();
    stale.waiting_for = WaitingFor::TargetSelection {
        player,
        pending_cast,
        target_slots: vec![object_slot.clone()],
        mode_labels: vec![],
        selection: TargetSelectionProgress {
            current_slot: 0,
            selected_slots: vec![],
            current_legal_targets: object_slot.legal_targets,
        },
    };
    let WaitingFor::TargetSelection { target_slots, .. } = &stale.waiting_for else {
        unreachable!("just built a target prompt");
    };
    assert_eq!(target_slots.len(), 1, "object slot only: {target_slots:?}");
    assert_no_player_slot(target_slots);

    let error = restore_state(stale).expect_err("the pre-recipient prompt is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 601.2c: a stale save whose parked selection has already
/// announced past the missing recipient slot cannot be resumed on a guessed
/// recipient.
///
/// The base shape is made by mutating the production prompt: keep only the
/// object slot and park the selection past it (the object is already
/// announced).
#[test]
fn restored_stale_prompt_with_announced_selection_is_refused() {
    let (runner, bears, prompt) = harmless_offering_at_target_prompt();
    let WaitingFor::TargetSelection {
        player,
        pending_cast,
        target_slots,
        ..
    } = prompt
    else {
        panic!("Harmless Offering must stop at its target prompt");
    };
    assert_give_control_recipient_node(&pending_cast.ability);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    let object_slot = target_slots[1].clone();

    let mut stale = runner.state().clone();
    stale.waiting_for = WaitingFor::TargetSelection {
        player,
        pending_cast,
        target_slots: vec![object_slot],
        mode_labels: vec![],
        selection: TargetSelectionProgress {
            current_slot: 1,
            selected_slots: vec![Some(TargetRef::Object(bears))],
            current_legal_targets: vec![],
        },
    };
    let WaitingFor::TargetSelection { target_slots, .. } = &stale.waiting_for else {
        unreachable!("just built a target prompt");
    };
    assert_no_player_slot(target_slots);

    let error = restore_state(stale)
        .expect_err("a stale prompt that already announced a target must be refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 601.2c: the gate is scoped to a declared-recipient GiveControl carrier,
/// so an ordinary single-target prompt restores byte-for-byte and stays
/// answerable.
#[test]
fn restored_non_give_control_prompt_is_untouched() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    // A second legal target: with only one, the cast auto-selects it and never
    // parks at the prompt this test restores.
    let second_target = scenario.add_vanilla(P1, 1, 1);
    let doom_blade = scenario
        .add_spell_to_hand_from_oracle(P0, "Doom Blade", true, DOOM_BLADE)
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&doom_blade].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: doom_blade,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin the Doom Blade cast");
    let WaitingFor::TargetSelection {
        target_slots: before,
        selection: before_selection,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "Doom Blade must stop at its target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(before.len(), 1, "one object target: {before:?}");
    assert!(
        before[0].legal_targets.contains(&TargetRef::Object(bears))
            && before[0]
                .legal_targets
                .contains(&TargetRef::Object(second_target)),
        "the prompt offers both legal creatures, got {:?}",
        before[0].legal_targets
    );

    let restored = restore_state(runner.state().clone()).expect("the prompt restores untouched");
    let mut runner = GameRunner::from_state(restored);
    let WaitingFor::TargetSelection {
        target_slots: after,
        selection: after_selection,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the target prompt survives restore, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(after.len(), before.len(), "the prompt is untouched");
    assert_eq!(after[0].legal_targets, before[0].legal_targets);
    assert_eq!(after_selection.current_slot, before_selection.current_slot);

    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(bears)),
        })
        .expect("the restored prompt accepts its target");
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 0, "no GiveControl resolution");
    assert_eq!(
        runner.state().objects[&bears].zone,
        Zone::Graveyard,
        "the restored spell resolved"
    );
}

/// CR 115.1a + CR 603.3d: Iroh's begin-combat trigger parks at
/// `TriggerTargetSelection` with a declared recipient. A base save holds only
/// the object slot, so the intended player cannot be recovered and restore
/// refuses it.
///
/// The base shape is made by mutating the production trigger prompt: keep the
/// object slot and start a pristine selection.
#[test]
fn restored_base_shaped_iroh_trigger_prompt_is_refused() {
    let (runner, _given) = iroh_trigger_at_target_prompt();
    let WaitingFor::TriggerTargetSelection {
        player,
        trigger_controller,
        trigger_event,
        trigger_events,
        target_slots,
        mode_labels,
        target_constraints,
        selection: _,
        source_id,
        description,
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "Iroh's trigger must open its target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    let pending_trigger = runner
        .state()
        .pending_trigger
        .as_ref()
        .expect("the trigger prompt carries its pending trigger");
    assert_give_control_recipient_node(&pending_trigger.ability);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .iter()
            .all(|target| matches!(target, TargetRef::Player(_))),
        "slot 0 is the announced recipient: {target_slots:?}"
    );
    let object_slot = target_slots[1].clone();

    let mut stale = runner.state().clone();
    stale.waiting_for = WaitingFor::TriggerTargetSelection {
        player,
        trigger_controller,
        trigger_event,
        trigger_events,
        target_slots: vec![object_slot.clone()],
        mode_labels,
        target_constraints,
        selection: TargetSelectionProgress {
            current_slot: 0,
            selected_slots: vec![],
            current_legal_targets: object_slot.legal_targets,
        },
        source_id,
        description,
    };
    let WaitingFor::TriggerTargetSelection { target_slots, .. } = &stale.waiting_for else {
        unreachable!("just built a trigger target prompt");
    };
    assert_eq!(target_slots.len(), 1, "object slot only: {target_slots:?}");
    assert_no_player_slot(target_slots);

    let error = restore_state(stale).expect_err("the pre-recipient trigger prompt is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 603.3d: the same Iroh prompt saved in the current format
/// already records the announced recipient. Restore leaves it alone, and the
/// second opponent receives the permanent.
#[test]
fn restored_current_format_iroh_trigger_prompt_is_untouched() {
    let (runner, given) = iroh_trigger_at_target_prompt();
    let original = runner.state().clone();
    let WaitingFor::TriggerTargetSelection { target_slots, .. } = &original.waiting_for else {
        panic!(
            "Iroh's trigger must open its target prompt, got {:?}",
            original.waiting_for
        );
    };
    let pending_trigger = original
        .pending_trigger
        .as_ref()
        .expect("the trigger prompt carries its pending trigger");
    assert_give_control_recipient_node(&pending_trigger.ability);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P2)),
        "slot 0 offers the second opponent: {target_slots:?}"
    );

    let restored =
        restore_state(original).expect("the current-format trigger prompt restores untouched");
    let mut runner = GameRunner::from_state(restored);
    let WaitingFor::TriggerTargetSelection { target_slots, .. } = &runner.state().waiting_for
    else {
        panic!(
            "the restored prompt must still be a trigger target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        target_slots.len(),
        2,
        "the prompt is untouched: {target_slots:?}"
    );
    let events = drive_prompts(
        &mut runner,
        &[TargetRef::Player(P2), TargetRef::Object(given)],
        &[],
        true,
        1,
    );
    assert_second_opponent_controls(&mut runner, &events, given, "Iroh, Tea Master restore");
}

/// CR 603.3d + CR 608.2b: a current-format save at Jinxed Choker's trigger
/// prompt already stores the announced recipient and the trigger itself is not
/// on the stack yet, so its stack shape is empty. Restore must leave the
/// prompt alone, accept the second opponent, and resolve both the handoff and
/// the charge counter.
#[test]
fn restored_current_format_jinxed_choker_prompt_accepts_the_second_opponent() {
    let mut scenario = three_player_scenario();
    let choker = scenario
        .add_artifact_from_oracle(P0, "Jinxed Choker", JINXED_CHOKER)
        .with_mana_cost(ManaCost::generic(3))
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    advance_turns_to(&mut runner, P0, Phase::End);
    let mut prompted = false;
    for _ in 0..128 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection { target_slots, .. } => {
                assert_eq!(
                    target_slots.len(),
                    1,
                    "the current format announces the recipient slot only: {target_slots:?}"
                );
                prompted = true;
                break;
            }
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority to the Choker end-step trigger");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize a pending mana payment");
            }
            other => panic!("unexpected wait before the Choker prompt: {other:?}"),
        }
    }
    assert!(
        prompted,
        "Jinxed Choker must park at its target prompt, got {:?}",
        runner.state().waiting_for
    );

    let restored = restore_state(runner.state().clone())
        .expect("a current-format Choker prompt restores untouched");
    let mut runner = GameRunner::from_state(restored);
    let events = drive_prompts(&mut runner, &[TargetRef::Player(P2)], &[], false, 1);
    assert_second_opponent_controls(&mut runner, &events, choker, "Jinxed Choker restore");
    assert_eq!(
        counters(&runner, choker, CounterType::Generic("charge".to_string())),
        1,
        "the restored trigger still puts its charge counter on the Choker"
    );
}

// --- Restore: a pre-recipient save's stack entry / retarget prompt --------

/// Cast Harmless Offering with P2 as its recipient and stop at the priority
/// window with the spell on the stack. Returns the runner, the Offering, and
/// the permanent it hands over.
fn harmless_offering_stack_at_priority() -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let commit = runner
        .cast(offering)
        .target_player(P2)
        .target_object(bears)
        .commit();
    assert!(
        matches!(commit.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast must commit at priority, got {:?}",
        commit.state().waiting_for
    );
    drop(commit);
    (runner, offering, bears)
}

/// CR 115.1a + CR 601.2c: a stack entry saved before the recipient slot
/// existed stores only the object occurrence. Restore refuses it rather than
/// guessing the player.
///
/// The base shape is made by mutating the production (current-format) stack
/// entry: object occurrences only, no occurrence pin, no declared player stamp.
#[test]
fn restored_base_shaped_stack_entry_is_refused() {
    let (runner, _offering, _bears) = harmless_offering_stack_at_priority();
    let mut stale = runner.state().clone();
    let index = give_control_stack_entry_index(&stale);
    strip_recipient_from_stack_entry(&mut stale, index);

    let error = restore_state(stale).expect_err("the pre-recipient stack entry is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 601.2c: the current-format stack entry records the announced
/// recipient, so restore leaves it alone and the recorded P2 receives the
/// permanent.
#[test]
fn restored_current_format_stack_entry_is_untouched() {
    let (runner, offering, bears) = harmless_offering_stack_at_priority();
    let state = runner.state().clone();
    let index = give_control_stack_entry_index(&state);
    {
        let ability = state.stack[index]
            .ability()
            .expect("the spell carries its resolved ability");
        assert_give_control_recipient_node(ability);
        assert!(
            ability
                .targets
                .iter()
                .any(|target| matches!(target, TargetRef::Player(P2))),
            "the production entry records the announced P2: {ability:?}"
        );
    }

    let mut runner = GameRunner::from_state(
        restore_state(state).expect("the current-format stack entry restores"),
    );
    assert!(
        runner
            .state()
            .stack
            .iter()
            .any(|entry| entry.id == offering),
        "the stack entry survives restore"
    );
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the recorded recipient receives the permanent"
    );
}

/// CR 115.1a + CR 601.2c: Jinxed Idol's activation is recipient-only, so its
/// base stack shape has no targets at all. Restore refuses it.
///
/// The base shape is made by mutating the production activation stack entry:
/// empty targets, no pin, no declared player stamp.
#[test]
fn restored_base_shaped_recipient_only_stack_entry_is_refused() {
    let (runner, _idol, _fodder) = jinxed_idol_activation_at_priority();
    let mut stale = runner.state().clone();
    let index = give_control_stack_entry_index(&stale);
    strip_recipient_from_stack_entry(&mut stale, index);
    assert!(
        stale.stack[index]
            .ability()
            .expect("the activation carries its resolved ability")
            .targets
            .is_empty(),
        "the base recipient-only entry has no targets"
    );

    let error = restore_state(stale).expect_err("the pre-recipient Idol entry is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 602.2b: the current-format Jinxed Idol activation records the
/// announced recipient, so restore leaves it alone and P2 gains the Idol.
#[test]
fn restored_current_format_jinxed_idol_stack_is_untouched() {
    let (runner, idol, fodder) = jinxed_idol_activation_at_priority();
    let state = runner.state().clone();
    let index = give_control_stack_entry_index(&state);
    {
        let ability = state.stack[index]
            .ability()
            .expect("the activation carries its resolved ability");
        assert_give_control_recipient_node(ability);
        assert!(
            ability
                .targets
                .iter()
                .any(|target| matches!(target, TargetRef::Player(P2))),
            "the production entry records the announced P2: {ability:?}"
        );
    }

    let mut runner = GameRunner::from_state(
        restore_state(state).expect("the current-format Idol activation restores"),
    );
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, idol),
        P2,
        "the recorded recipient receives the Idol"
    );
    assert_eq!(
        runner.state().objects[&fodder].zone,
        Zone::Graveyard,
        "the sacrifice cost stays paid"
    );
}

/// CR 115.1a + CR 603.3d: Jinxed Choker's trigger is recipient-only, so its
/// base stack shape has no targets. Restore refuses it.
///
/// The base shape is made by mutating the production trigger stack entry:
/// empty targets, no pin, no declared player stamp.
#[test]
fn restored_base_shaped_trigger_stack_entry_is_refused() {
    let (runner, _choker) = jinxed_choker_trigger_at_priority();
    let mut stale = runner.state().clone();
    let index = give_control_stack_entry_index(&stale);
    strip_recipient_from_stack_entry(&mut stale, index);
    assert!(
        stale.stack[index]
            .ability()
            .expect("the trigger carries its resolved ability")
            .targets
            .is_empty(),
        "the base recipient-only trigger entry has no targets"
    );

    let error = restore_state(stale).expect_err("the pre-recipient Choker entry is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 603.3d: the current-format Choker trigger records the
/// announced recipient, so restore leaves it alone, P2 gains the artifact, and
/// the trigger still adds its charge counter.
#[test]
fn restored_current_format_trigger_stack_entry_is_untouched() {
    let (runner, choker) = jinxed_choker_trigger_at_priority();
    let state = runner.state().clone();
    let index = give_control_stack_entry_index(&state);
    {
        let ability = state.stack[index]
            .ability()
            .expect("the trigger carries its resolved ability");
        assert_give_control_recipient_node(ability);
        assert!(
            ability
                .targets
                .iter()
                .any(|target| matches!(target, TargetRef::Player(P2))),
            "the production trigger records the announced P2: {ability:?}"
        );
    }

    let mut runner = GameRunner::from_state(
        restore_state(state).expect("the current-format trigger stack entry restores"),
    );
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, choker),
        P2,
        "the recorded recipient receives the Choker"
    );
    assert_eq!(
        counters(&runner, choker, CounterType::Generic("charge".to_string())),
        1,
        "the restored trigger still adds its charge counter"
    );
}

/// CR 115.1a + CR 115.7d: a retarget prompt persists no ability copy, so the
/// stack entry it names is the announcement authority. A base-shaped entry
/// makes the prompt unresumable and restore refuses it.
///
/// The base shape is made by mutating the stack entry named by the
/// `RetargetChoice`: object occurrences only, no pin, no declared player stamp.
#[test]
fn restored_base_shaped_retarget_prompt_is_refused() {
    let (state, _offering, _bears) = deflecting_swat_at_retarget_prompt();
    let WaitingFor::RetargetChoice {
        stack_entry_index, ..
    } = &state.waiting_for
    else {
        panic!(
            "the retarget prompt must be the production wait, got {:?}",
            state.waiting_for
        );
    };
    let index = *stack_entry_index;
    let mut stale = state.clone();
    // Reach guard: the prompt names the declared-recipient entry, and the
    // mutation strips its recorded recipient.
    assert_give_control_recipient_node(
        stale.stack[index]
            .ability()
            .expect("the retargeted spell carries its resolved ability"),
    );
    strip_recipient_from_stack_entry(&mut stale, index);

    let error = restore_state(stale).expect_err("the pre-recipient retarget prompt is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 115.7d: the current-format retarget prompt and the stack
/// entry it names both record the recipient, so restore leaves them alone and
/// the retarget answer still hands the permanent to P2.
#[test]
fn restored_current_format_retarget_prompt_is_untouched() {
    let (state, _offering, bears) = deflecting_swat_at_retarget_prompt();
    let WaitingFor::RetargetChoice {
        stack_entry_index, ..
    } = &state.waiting_for
    else {
        panic!(
            "the retarget prompt must be the production wait, got {:?}",
            state.waiting_for
        );
    };
    let index = *stack_entry_index;
    assert_give_control_recipient_node(
        state.stack[index]
            .ability()
            .expect("the retargeted spell carries its resolved ability"),
    );

    let mut runner = GameRunner::from_state(
        restore_state(state).expect("the current-format retarget prompt restores"),
    );
    let WaitingFor::RetargetChoice { slot_pools, .. } = &runner.state().waiting_for else {
        panic!(
            "the retarget prompt survives restore, got {:?}",
            runner.state().waiting_for
        );
    };
    assert!(
        slot_pools[0].contains(&TargetRef::Player(P2)),
        "the restored prompt still offers the second opponent: {slot_pools:?}"
    );
    runner
        .act(GameAction::RetargetSpell {
            new_targets: vec![Some(TargetRef::Player(P2)), Some(TargetRef::Object(bears))],
        })
        .expect("the restored retarget prompt accepts the answer");
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the retargeted recipient P2 gains the permanent"
    );
}

// --- Restore: the cost-payment, mana-payment and modal carriers -----------

/// CR 115.1a + CR 601.2c + CR 602.2b: Jinxed Idol's "Sacrifice a creature:
/// Target opponent gains control of this artifact" declares its recipient
/// before it asks for the sacrifice cost, so the production `PayCost` carrier
/// (`CostResume::Spell`) already records the announced player. Returns the
/// runner parked at that cost prompt, the Idol, and the sacrifice.
fn jinxed_idol_at_pay_cost_prompt() -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = three_player_scenario();
    let idol = scenario
        .add_artifact_from_oracle(P0, "Jinxed Idol", JINXED_IDOL)
        .with_mana_cost(ManaCost::generic(2))
        .id();
    let fodder = scenario.add_creature(P0, "Sacrifice Fodder", 1, 1).id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    runner
        .act(GameAction::ActivateAbility {
            source_id: idol,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("announce the Idol activation");
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                assert!(
                    slot.legal_targets.contains(&TargetRef::Player(P2)),
                    "the recipient slot offers the second opponent: {slot:?}"
                );
                runner
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Player(P2)),
                    })
                    .expect("the Idol recipient is accepted");
            }
            WaitingFor::PayCost { .. } => return (runner, idol, fodder),
            other => panic!("unexpected wait before the Idol sacrifice: {other:?}"),
        }
    }
    panic!("the Idol activation never reached its sacrifice prompt");
}

/// CR 115.1a + CR 601.2c + CR 602.2b: the base shape of a `PayCost` carrier is
/// the production ability with its player occurrence removed (no pin, no
/// declared player stamp). The gate judges it because the activation declared
/// its target before the cost.
#[test]
fn restored_base_shaped_pay_cost_prompt_is_refused() {
    let (runner, _idol, _fodder) = jinxed_idol_at_pay_cost_prompt();
    let mut stale = runner.state().clone();
    let WaitingFor::PayCost {
        resume: CostResume::Spell { spell },
        ..
    } = &mut stale.waiting_for
    else {
        panic!("the Idol must park at its sacrifice cost prompt");
    };
    // Reach guard: this is the announced GiveControl ability, the production
    // shape records P2, and the sacrifice sits after target declaration (the
    // deferred cost-before-targets route would leave `deferred_target_selection`
    // set, and the gate would decline to judge it).
    assert_give_control_recipient_node(&spell.ability);
    assert!(
        spell.ability.targets.contains(&TargetRef::Player(P2)),
        "the production cost prompt records the announced recipient: {:?}",
        spell.ability
    );
    assert!(
        !spell.deferred_target_selection,
        "targets precede this cost: {:?}",
        spell.ability
    );
    strip_recipient_from_ability(&mut spell.ability);
    assert!(
        !spell.ability.targets.contains(&TargetRef::Player(P2)),
        "the mutated cost prompt lacks the player slot: {:?}",
        spell.ability
    );

    let error = restore_state(stale).expect_err("the pre-recipient cost prompt is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 601.2c + CR 602.2b: the current-format Idol cost prompt
/// records P2, so it restores and the paid sacrifice hands the Idol to P2.
#[test]
fn restored_current_format_pay_cost_prompt_completes() {
    let (runner, idol, fodder) = jinxed_idol_at_pay_cost_prompt();
    let WaitingFor::PayCost {
        resume: CostResume::Spell { spell },
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "the Idol must park at its sacrifice cost prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert!(
        spell.ability.targets.contains(&TargetRef::Player(P2)),
        "the production cost prompt records the announced recipient: {:?}",
        spell.ability
    );

    let mut runner = GameRunner::from_state(
        restore_state(runner.state().clone()).expect("the current-format cost prompt restores"),
    );
    assert!(
        matches!(
            &runner.state().waiting_for,
            WaitingFor::PayCost {
                resume: CostResume::Spell { .. },
                ..
            }
        ),
        "the cost prompt survives restore, got {:?}",
        runner.state().waiting_for
    );
    runner
        .act(GameAction::SelectCards {
            cards: vec![fodder],
        })
        .expect("the restored cost prompt accepts the sacrifice");
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, idol),
        P2,
        "the recorded recipient receives the Idol"
    );
    assert_eq!(
        runner.state().objects[&fodder].zone,
        Zone::Graveyard,
        "the restored sacrifice cost stays paid"
    );
}

/// CR 601.2c + CR 601.2g-h: cast Harmless Offering in manual payment mode with
/// its two targets declared, and park at `ManaPayment`. The spell is the
/// `GameState::pending_cast` external owner, whose stage is `Costs`
/// (`game_state.rs:14541-14564`), and its targets were announced on the
/// ordinary route, so the gate judges it. Returns the runner, the Offering,
/// and the permanent being handed over.
fn harmless_offering_at_mana_payment() -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    scenario.add_creature(P0, "Runeclaw Bear", 2, 2);
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&offering].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: offering,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Manual,
        })
        .expect("begin the manual Harmless Offering cast");
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                let target = if slot.legal_targets.contains(&TargetRef::Player(P2)) {
                    TargetRef::Player(P2)
                } else {
                    TargetRef::Object(bears)
                };
                assert!(
                    slot.legal_targets.contains(&target),
                    "the declared target is legal at its slot: {slot:?}"
                );
                runner
                    .act(GameAction::ChooseTarget {
                        target: Some(target),
                    })
                    .expect("the declared target is accepted");
            }
            WaitingFor::ManaPayment { .. } => return (runner, offering, bears),
            other => panic!("unexpected wait before the manual mana payment: {other:?}"),
        }
    }
    panic!("the manual cast never reached its mana payment");
}

/// CR 601.2c + CR 601.2g-h: a save written before the recipient slot existed
/// stores the external `pending_cast` at `ManaPayment` with the player
/// occurrence removed. Restore refuses it instead of resuming on a guessed
/// recipient.
///
/// The base shape is made by mutating the production external `pending_cast`:
/// object occurrences only, no pin, no declared player stamp.
#[test]
fn restored_base_shaped_pending_cast_at_mana_payment_is_refused() {
    let (runner, _offering, _bears) = harmless_offering_at_mana_payment();
    let state = runner.state();
    // Reach guard: the external owner is live at `ManaPayment`, its stage is
    // `Costs` (the external-owner arm of `pending_cast_stage`), and the
    // production ability records the announced recipient.
    assert!(
        matches!(
            state.waiting_for,
            WaitingFor::ManaPayment { player, .. } if player == P0
        ),
        "the cast must park at its mana payment, got {:?}",
        state.waiting_for
    );
    let pending = state
        .pending_cast
        .as_deref()
        .expect("ManaPayment carries the external pending cast");
    assert_give_control_recipient_node(&pending.ability);
    assert!(
        pending.ability.targets.contains(&TargetRef::Player(P2)),
        "the production mana payment records the announced recipient: {:?}",
        pending.ability
    );
    assert!(
        !pending.deferred_target_selection,
        "the ordinary route declared targets before paying: {:?}",
        pending.ability
    );

    let mut stale = runner.state().clone();
    let pending = stale
        .pending_cast
        .as_deref_mut()
        .expect("the mutated save still carries the cast");
    strip_recipient_from_ability(&mut pending.ability);
    assert!(
        !pending.ability.targets.contains(&TargetRef::Player(P2)),
        "the mutated mana payment lacks the player slot: {:?}",
        pending.ability
    );

    let error = restore_state(stale).expect_err("the pre-recipient mana payment is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 601.2c + CR 601.2g-h: the current-format mana payment records P2, so it
/// restores, pays from the pool, and the Offering hands the permanent to P2.
#[test]
fn restored_current_format_mana_payment_completes() {
    let (runner, _offering, bears) = harmless_offering_at_mana_payment();
    let pending = runner
        .state()
        .pending_cast
        .as_deref()
        .expect("ManaPayment carries the external pending cast");
    assert!(
        pending.ability.targets.contains(&TargetRef::Player(P2)),
        "the production mana payment records the announced recipient: {:?}",
        pending.ability
    );

    let mut runner = GameRunner::from_state(
        restore_state(runner.state().clone()).expect("the current-format mana payment restores"),
    );
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ManaPayment { .. }),
        "the mana payment survives restore, got {:?}",
        runner.state().waiting_for
    );
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the recorded recipient receives the permanent"
    );
}

/// CR 700.2 + CR 601.2b: Rules of Acquisition's mode 2 ("Target opponent gains
/// control of target nonland permanent you control. If they do, you draw three
/// cards.") parked at its two-slot target prompt. Two permanents are eligible
/// so the base single-object slot itself could park.
fn rules_of_acquisition_at_target_prompt() -> (GameRunner, ObjectId) {
    let mut scenario = three_player_scenario();
    let given = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    scenario.add_creature(P0, "Runeclaw Bear", 2, 2);
    let rules = scenario
        .add_spell_to_hand_from_oracle(P0, "Rules of Acquisition", false, RULES_OF_ACQUISITION)
        .with_mana_cost(ManaCost::Cost {
            generic: 3,
            shards: vec![ManaCostShard::Blue, ManaCostShard::Blue],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&rules].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: rules,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin the Rules of Acquisition cast");
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ModeChoice { .. } => {
                runner
                    .act(GameAction::SelectModes { indices: vec![1] })
                    .expect("mode 2 is chosen");
            }
            WaitingFor::TargetSelection { .. } => return (runner, given),
            other => panic!("unexpected wait before the modal target prompt: {other:?}"),
        }
    }
    panic!("the modal cast never reached its target prompt");
}

/// CR 700.2 + CR 115.1a + CR 601.2c: a base save of a modal spell's target
/// prompt stores only the object slot, so the intended recipient cannot be
/// recovered and restore refuses it.
///
/// The base shape is made by mutating the production prompt: keep the object
/// slot and start a pristine selection.
#[test]
fn restored_base_shaped_modal_target_prompt_is_refused() {
    let (runner, _given) = rules_of_acquisition_at_target_prompt();
    let WaitingFor::TargetSelection {
        player,
        pending_cast,
        target_slots,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the modal spell must stop at its target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    // Reach guard: the chosen mode's carrier is the declared-recipient node,
    // the production prompt has recipient + object, and the object slot offers
    // more than one legal permanent (so the base slot could park).
    assert_give_control_recipient_node(&pending_cast.ability);
    assert_eq!(
        target_slots.len(),
        2,
        "recipient + object: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .iter()
            .all(|target| matches!(target, TargetRef::Player(_))),
        "slot 0 is the announced recipient: {target_slots:?}"
    );
    assert!(
        target_slots[1]
            .legal_targets
            .iter()
            .filter(|target| matches!(target, TargetRef::Object(_)))
            .count()
            >= 2,
        "the base object slot would have parked on two legal targets: {target_slots:?}"
    );
    let object_slot = target_slots[1].clone();

    let mut stale = runner.state().clone();
    stale.waiting_for = WaitingFor::TargetSelection {
        player,
        pending_cast,
        target_slots: vec![object_slot.clone()],
        mode_labels: vec![],
        selection: TargetSelectionProgress {
            current_slot: 0,
            selected_slots: vec![],
            current_legal_targets: object_slot.legal_targets,
        },
    };
    let WaitingFor::TargetSelection { target_slots, .. } = &stale.waiting_for else {
        unreachable!("just built a modal target prompt");
    };
    assert_eq!(target_slots.len(), 1, "object slot only: {target_slots:?}");
    assert_no_player_slot(target_slots);

    let error = restore_state(stale).expect_err("the pre-recipient modal prompt is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 700.2 + CR 115.1a + CR 601.2c: the current-format mode-2 prompt records
/// the announced recipient, so it restores and hands the permanent to P2.
#[test]
fn restored_current_format_modal_prompt_is_untouched() {
    let (runner, given) = rules_of_acquisition_at_target_prompt();
    let WaitingFor::TargetSelection { target_slots, .. } = &runner.state().waiting_for else {
        panic!(
            "the modal spell must stop at its target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        target_slots.len(),
        2,
        "the current format announces both slots: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P2)),
        "slot 0 offers the second opponent: {target_slots:?}"
    );

    let mut runner = GameRunner::from_state(
        restore_state(runner.state().clone()).expect("the current-format modal prompt restores"),
    );
    let WaitingFor::TargetSelection { target_slots, .. } = &runner.state().waiting_for else {
        panic!(
            "the modal target prompt survives restore, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        target_slots.len(),
        2,
        "the prompt is untouched: {target_slots:?}"
    );
    let events = drive_prompts(
        &mut runner,
        &[TargetRef::Player(P2), TargetRef::Object(given)],
        &[],
        false,
        1,
    );
    assert_second_opponent_controls(&mut runner, &events, given, "Rules of Acquisition restore");
}

/// CR 700.2 + CR 601.2b: Rules of Acquisition's pre-target `ModeChoice` is a
/// `Proposal`-stage carrier, so the recipient has not been announced and the
/// gate leaves the save alone.
fn rules_of_acquisition_at_mode_choice() -> GameRunner {
    let mut scenario = three_player_scenario();
    scenario.add_creature(P0, "Grizzly Bears", 2, 2);
    let rules = scenario
        .add_spell_to_hand_from_oracle(P0, "Rules of Acquisition", false, RULES_OF_ACQUISITION)
        .with_mana_cost(ManaCost::Cost {
            generic: 3,
            shards: vec![ManaCostShard::Blue, ManaCostShard::Blue],
        })
        .id();
    fund_p0(&mut scenario);
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&rules].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: rules,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin the Rules of Acquisition cast");
    if matches!(runner.state().waiting_for, WaitingFor::ModeChoice { .. }) {
        return runner;
    }
    panic!(
        "the modal cast must stop at its mode choice first, got {:?}",
        runner.state().waiting_for
    );
}

/// CR 700.2 + CR 601.2b: a pre-target modal prompt restores untouched; the
/// gate does not treat an unannounced recipient as missing.
#[test]
fn restored_pre_target_modal_prompt_is_untouched() {
    let runner = rules_of_acquisition_at_mode_choice();
    assert!(
        matches!(&runner.state().waiting_for, WaitingFor::ModeChoice { .. }),
        "the helper parks at the mode choice, got {:?}",
        runner.state().waiting_for
    );

    let restored = restore_state(runner.state().clone())
        .expect("the pre-target modal prompt restores untouched");
    assert!(
        matches!(&restored.waiting_for, WaitingFor::ModeChoice { .. }),
        "the mode choice survives restore, got {:?}",
        restored.waiting_for
    );
}

// --- Restore: a resolving stack entry -------------------------------------

/// CR 608.2c + CR 601.2c: create a real mid-resolution prompt (the mass-library
/// ordering choice `ChangeZoneAll` opens) and replace its resolving carrier
/// with a production Harmless Offering stack entry. The prompt is the production
/// authority; only the carrier is transplanted, so the gate sees the same
/// `resolving_stack_entry` shape a real resolution pause persists.
fn resolving_state_with_offering_entry() -> GameState {
    let mut state = GameState::new_two_player(42);
    state.phase = Phase::PreCombatMain;
    state.active_player = P0;
    state.priority_player = P0;
    state.waiting_for = WaitingFor::Priority { player: P0 };
    let first = create_object(
        &mut state,
        CardId(500),
        P0,
        "First Creature".to_string(),
        Zone::Battlefield,
    );
    let second = create_object(
        &mut state,
        CardId(501),
        P0,
        "Second Creature".to_string(),
        Zone::Battlefield,
    );
    for card in [first, second] {
        let object = state
            .objects
            .get_mut(&card)
            .expect("newly created card exists");
        object
            .card_types
            .core_types
            .push(engine::types::card_type::CoreType::Creature);
        object.base_card_types = object.card_types.clone();
    }
    let ability = ResolvedAbility::new(
        Effect::ChangeZoneAll {
            actor: LibraryInstructionActor::Controller,
            origin: Some(Zone::Battlefield),
            destination: Zone::Library,
            target: TargetFilter::Controller,
            enters_under: None,
            enter_tapped: engine::types::zones::EtbTapState::Unspecified,
            enters_attacking: false,
            enter_with_counters: vec![],
            conditional_enter_with_counters: vec![],
            face_down_profile: None,
            library_position: Some(LibraryPosition::Bottom),
            library_shuffle: Default::default(),
            random_order: false,
        },
        vec![],
        ObjectId(900),
        P0,
    );
    state.resolving_stack_entry = Some(engine::types::game_state::StackEntry {
        id: ObjectId(901),
        source_id: ability.source_id,
        controller: P0,
        kind: StackEntryKind::ActivatedAbility {
            source_id: ability.source_id,
            ability: Box::new(ability.clone()),
        },
    });
    resolve_all(&mut state, &ability, &mut Vec::new())
        .expect("the real ChangeZoneAll opens its mass ordering prompt");
    assert!(
        matches!(state.waiting_for, WaitingFor::EffectZoneChoice { .. }),
        "the production mid-resolution prompt is parked, got {:?}",
        state.waiting_for
    );

    state.resolving_stack_entry = Some(fresh_offering_entry(&mut state));
    state
}

/// CR 115.1a + CR 601.2c: a production stack entry moved into
/// `resolving_stack_entry` of a real parked resolution, then stripped to the
/// base shape. Restore refuses it rather than guessing the recipient.
#[test]
fn restored_base_shaped_resolving_stack_entry_is_refused() {
    // Admission first: the same graft, unmutated, passes the restore
    // validators and reaches the finalizer.
    restore_state(resolving_state_with_offering_entry())
        .expect("the production resolving entry is admissible");
    let mut stale = resolving_state_with_offering_entry();
    // Reach guard: the real resolution prompt is parked, and the resolving
    // carrier is the production declared-recipient ability that records P2.
    assert!(
        matches!(stale.waiting_for, WaitingFor::EffectZoneChoice { .. }),
        "the graft sits on the real resolution prompt, got {:?}",
        stale.waiting_for
    );
    assert_give_control_recipient_node(
        stale
            .resolving_stack_entry
            .as_ref()
            .and_then(|entry| entry.ability())
            .expect("the resolving carrier holds the production ability"),
    );
    strip_recipient_from_resolving_entry(&mut stale);
    assert!(
        !stale
            .resolving_stack_entry
            .as_ref()
            .and_then(|entry| entry.ability())
            .expect("the resolving carrier survives the mutation")
            .targets
            .iter()
            .any(|target| matches!(target, TargetRef::Player(_))),
        "the mutated save lacks the player slot"
    );

    let error = restore_state(stale).expect_err("the pre-recipient resolving entry is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 608.2c + CR 601.2c: the current-format resolving entry records the
/// announced recipient, so the real mid-resolution prompt restores with the
/// carrier untouched.
#[test]
fn restored_current_format_resolving_stack_entry_is_untouched() {
    let restored = restore_state(resolving_state_with_offering_entry())
        .expect("the current-format resolving entry restores");
    assert!(
        matches!(&restored.waiting_for, WaitingFor::EffectZoneChoice { .. }),
        "the mid-resolution prompt survives restore, got {:?}",
        restored.waiting_for
    );
    let ability = restored
        .resolving_stack_entry
        .as_ref()
        .and_then(|entry| entry.ability())
        .expect("the resolving carrier survives restore");
    assert_give_control_recipient_node(ability);
    assert!(
        ability.targets.contains(&TargetRef::Player(P2)),
        "the restored carrier still records P2: {ability:?}"
    );
}

// --- Restore: a recovery checkpoint --------------------------------------

/// Maralen of the Mornsong, verbatim Oracle text: a CR 121.3 can't-draw effect.
const MARALEN_ORACLE: &str = "Players can't draw cards.\nAt the beginning of each player's draw step, that player loses 3 life, searches their library for a card, puts it into their hand, then shuffles.";
/// Humility, verbatim Oracle text: mutes Maralen while it is on the battlefield.
const HUMILITY_ORACLE: &str =
    "All creatures lose all abilities and have base power and toughness 1/1.";
/// Stinkweed Imp, verbatim Oracle text: Dredge 5 makes P0's draw a replacement
/// choice, which is the paused prompt a checkpoint is taken against.
const STINKWEED_IMP_ORACLE: &str = "Flying\nWhenever this creature deals combat damage to a creature, destroy that creature.\nDredge 5 (If you would draw a card, you may mill five cards instead. If you do, return this card from your graveyard to your hand.)";
const CHECKPOINT_LIBRARY: [&str; 12] = [
    "Library 1",
    "Library 2",
    "Library 3",
    "Library 4",
    "Library 5",
    "Library 6",
    "Library 7",
    "Library 8",
    "Library 9",
    "Library 10",
    "Library 11",
    "Library 12",
];

/// CR 121.2: one one-card draw instruction, as a resolution-time cost leg.
fn draw_one_cost() -> AbilityCost {
    AbilityCost::EffectCost {
        effect: Box::new(Effect::Draw {
            count: QuantityExpr::Fixed { value: 1 },
            target: TargetFilter::Controller,
        }),
    }
}

/// CR 118.12 + CR 614.17a: stage a real resolution-time draw cost, park at its
/// Dredge replacement prompt, and concede Maralen's controller. Humility (under
/// P2) is still on the battlefield, so drawing remains possible and the accepted
/// prefix stays parked with its recovery checkpoint. Two Dredge sources and two
/// draw legs keep a replacement prompt parked after the checkpoint contract
/// re-settles the first one. Returns the runner.
fn staged_draw_cost_checkpoint() -> GameRunner {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    for player in [P0, P1, P2] {
        scenario.with_library_top(player, &CHECKPOINT_LIBRARY);
    }
    let source = scenario.add_creature(P0, "Draw Cost Source", 1, 1).id();
    for _ in 0..2 {
        scenario
            .add_creature_to_graveyard(P0, "Stinkweed Imp", 1, 2)
            .from_oracle_text(STINKWEED_IMP_ORACLE);
    }
    scenario.add_creature_from_oracle(P1, "Maralen of the Mornsong", 2, 3, MARALEN_ORACLE);
    scenario.add_enchantment_from_oracle(P2, "Humility", HUMILITY_ORACLE);
    scenario.add_card_to_hand(P0, "Hand A");
    scenario.add_card_to_hand(P0, "Hand B");
    let mut runner = scenario.build();
    evaluate_layers(runner.state_mut());

    let root = ResolvedAbility::new(
        Effect::PayCost {
            cost: AbilityCost::Composite {
                costs: vec![draw_one_cost(), draw_one_cost()],
            },
            scale: None,
            payer: TargetFilter::Controller,
        },
        vec![],
        source,
        P0,
    );
    resolve_ability_chain(runner.state_mut(), &root, &mut Vec::new(), 0)
        .expect("the staged draw cost resolves to its Dredge prompt");
    assert!(
        runner.state().payment_transaction.is_some(),
        "the resolution-time payment is staged"
    );
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { player: P0, .. }
        ),
        "the Dredge replacement choice is the pause, got {:?}",
        runner.state().waiting_for
    );

    apply(
        runner.state_mut(),
        P1,
        GameAction::Concede { player_id: P1 },
    )
    .expect("Maralen's controller concedes during the staged payment");
    assert!(
        runner
            .state()
            .payment_transaction
            .as_deref()
            .and_then(|transaction| transaction.recovered.as_deref())
            .is_some(),
        "the concession parks the accepted prefix as a recovery checkpoint"
    );
    runner
}

/// CR 115.1a + CR 601.2c + CR 614.17a: insert the production Harmless Offering
/// stack entry into the checkpoint's own state. Only the checkpoint is mutated;
/// its `waiting_for` is left alone, so the checkpoint admission check
/// (`nested.waiting_for == canonical`) still holds.
fn checkpoint_with_offering_entry(strip_recipient: bool) -> GameState {
    let mut runner = staged_draw_cost_checkpoint();
    let checkpoint = runner
        .state_mut()
        .payment_transaction
        .as_deref_mut()
        .and_then(|transaction| transaction.recovered.as_deref_mut())
        .expect("the checkpoint is live");
    let entry = fresh_offering_entry(&mut checkpoint.state);
    checkpoint.state.stack.push_back(entry);
    if strip_recipient {
        let index = give_control_stack_entry_index(&checkpoint.state);
        strip_recipient_from_stack_entry(&mut checkpoint.state, index);
    } else {
        assert!(
            checkpoint
                .state
                .stack
                .iter()
                .filter_map(|entry| entry.ability())
                .any(|ability| ability.targets.contains(&TargetRef::Player(P2))),
            "the production checkpoint entry records the announced recipient"
        );
    }
    runner.state().clone()
}

/// CR 115.1a + CR 601.2c + CR 614.17a: the checkpoint is a second executable
/// game. A base-shaped GiveControl ability inside it is refused.
#[test]
fn restored_base_shaped_checkpoint_is_refused() {
    // Admission first: the same checkpoint graft, unmutated, restores. The
    // checkpoint's `waiting_for` is untouched, so the admission equality
    // (`nested.waiting_for == canonical`) holds for both variants.
    restore_state(checkpoint_with_offering_entry(false))
        .expect("the current-format checkpoint entry is admissible");
    let error = restore_state(checkpoint_with_offering_entry(true))
        .expect_err("the pre-recipient checkpoint is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 601.2c + CR 614.17a: the current-format checkpoint records
/// the recipient, so restore leaves the checkpoint's own state alone.
#[test]
fn restored_current_format_checkpoint_is_untouched() {
    let restored = restore_state(checkpoint_with_offering_entry(false))
        .expect("the current-format checkpoint restores");
    let checkpoint = restored
        .payment_transaction
        .as_deref()
        .and_then(|transaction| transaction.recovered.as_deref())
        .expect("the checkpoint survives restore");
    let ability = checkpoint
        .state
        .stack
        .iter()
        .filter_map(|entry| entry.ability())
        .find(|ability| {
            give_control_recipient_slot_filter(
                &ability.effect,
                ability.target_choice_timing,
                ability.multi_target.as_ref(),
                ability.target_selection_mode,
            )
            .is_some()
        })
        .expect("the grafted GiveControl entry survives restore");
    assert!(
        ability.targets.contains(&TargetRef::Player(P2)),
        "the checkpoint entry still records P2: {ability:?}"
    );
}

// --- Restore: a target prompt nested under trigger ordering ---------------

/// CR 603.3b + CR 601.2c: hand-build the ordering envelope around a production
/// Harmless Offering `TargetSelection` prompt. The top-level prompt is
/// `OrderTriggers`; the carrier under test is
/// `pending_trigger_order.resume_after_ordering`. The ordering groups are empty
/// because this is a shape test for the nested scan, not a trigger-count test.
/// `strip_recipient` removes the persisted player slot from the production
/// prompt's slot list.
fn offering_prompt_under_trigger_ordering(strip_recipient: bool) -> GameState {
    let (runner, _bears, prompt) = harmless_offering_at_target_prompt();
    let nested = if strip_recipient {
        let WaitingFor::TargetSelection {
            player,
            pending_cast,
            target_slots,
            ..
        } = prompt
        else {
            panic!("the production prompt is a target prompt");
        };
        let object_slot = target_slots[1].clone();
        WaitingFor::TargetSelection {
            player,
            pending_cast,
            target_slots: vec![object_slot.clone()],
            mode_labels: vec![],
            selection: TargetSelectionProgress {
                current_slot: 0,
                selected_slots: vec![],
                current_legal_targets: object_slot.legal_targets,
            },
        }
    } else {
        prompt
    };
    let mut state = runner.state().clone();
    state.waiting_for = WaitingFor::OrderTriggers {
        player: P0,
        triggers: vec![],
    };
    state.pending_trigger_order = Some(PendingTriggerOrder {
        groups: vec![],
        resume_after_ordering: Some(Box::new(nested)),
    });
    state
}

/// CR 603.3b + CR 601.2c: a base-shaped target prompt nested in
/// `resume_after_ordering` is scanned by the same prompt rule as the top level,
/// so restore refuses it.
///
/// The ordering envelope is hand-built around the production prompt (the
/// integration test target cannot call the crate-private gate directly, so the
/// scan is exercised through the public restore chokepoint). The production
/// prompt itself is unmutated except for the base-shape slot removal.
#[test]
fn restored_base_shaped_prompt_under_trigger_ordering_is_refused() {
    let state = offering_prompt_under_trigger_ordering(true);
    // Reach guard: the nested carrier is the declared-recipient prompt and its
    // persisted slot list has no player occurrence.
    let WaitingFor::TargetSelection {
        pending_cast,
        target_slots,
        ..
    } = state
        .pending_trigger_order
        .as_ref()
        .and_then(|order| order.resume_after_ordering.as_deref())
        .expect("the nested wait is present")
    else {
        panic!("the nested wait is a target prompt");
    };
    assert_give_control_recipient_node(&pending_cast.ability);
    assert_no_player_slot(target_slots);

    let error = restore_state(state).expect_err("the pre-recipient nested prompt is refused");
    assert_legacy_give_control_refusal(error);
}

/// CR 115.1a + CR 601.2c: a production Harmless Offering stack entry with a
/// fresh source object, for transplanting into another state's stack or
/// `resolving_stack_entry`. The ability is the production announcement shape;
/// only the identity fields are remapped so the host state owns the object.
fn fresh_offering_entry(state: &mut GameState) -> engine::types::game_state::StackEntry {
    let (runner, _offering, _bears) = harmless_offering_stack_at_priority();
    let index = give_control_stack_entry_index(runner.state());
    let mut entry = runner.state().stack[index].clone();
    let source_id = create_object(
        state,
        CardId(9001),
        P0,
        "Harmless Offering".to_string(),
        Zone::Stack,
    );
    entry.id = source_id;
    entry.source_id = source_id;
    if let StackEntryKind::Spell { card_id, .. } = &mut entry.kind {
        *card_id = CardId(9001);
    }
    if let Some(ability) = entry.ability_mut() {
        ability.source_id = source_id;
        // The host state owns a different object at the original target id, so
        // the production pins and cast/source epochs cannot describe it. The
        // player occurrence and its chosen-position record are the announcement
        // fact the gate reads.
        ability.target_pins.clear();
        ability.target_incarnations.clear();
        ability.source_incarnation = None;
        ability.announced_source_incarnation = None;
        ability.cast_occurrence = None;
    }
    entry
}
