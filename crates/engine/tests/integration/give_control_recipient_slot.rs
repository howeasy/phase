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
use engine::game::layers::evaluate_layers;
use engine::game::scenario::{GameRunner, GameScenario, Outcome, P0, P1};
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::game::EngineError;
use engine::types::ability::{ChosenTargetSlots, EffectKind, TargetRef};
use engine::types::actions::GameAction;
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, GameState, PersistedGameState, PersistedRestoreError,
    PersistedRestoreFinalization, RetargetScope, TargetSelectionProgress, WaitingFor,
};
use engine::types::identifiers::ObjectId;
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
/// Returns the runner, the permanent being handed over, and the prompt.
fn harmless_offering_at_target_prompt() -> (GameRunner, ObjectId, WaitingFor) {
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
    let prompt = runner.state().waiting_for.clone();
    (runner, bears, prompt)
}

/// CR 601.2c / CR 602.2b: a save written before the declared GiveControl
/// recipient slot existed parks only the object slot. Restore must rebuild the
/// printed two-slot announcement and accept the written-order answer.
///
/// The base shape is APPROXIMATED in memory from the production prompt (its
/// object slot with a pristine selection); it is not a byte-for-byte base save.
#[test]
fn restored_base_shaped_harmless_offering_prompt_is_rebuilt_and_answerable() {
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

    let restored = restore_state(stale).expect("the pre-recipient prompt is rebuilt");
    let mut runner = GameRunner::from_state(restored);
    let WaitingFor::TargetSelection {
        target_slots,
        selection,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the restored prompt must still be a target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        target_slots.len(),
        2,
        "the recipient slot is rebuilt: {target_slots:?}"
    );
    assert_eq!(
        selection.current_slot, 0,
        "the rebuilt prompt starts at the recipient"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P1))
            && target_slots[0]
                .legal_targets
                .contains(&TargetRef::Player(P2)),
        "slot 0 offers both opponents, got {:?}",
        target_slots[0].legal_targets
    );
    assert!(
        !target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P0)),
        "the recipient is an opponent, got {:?}",
        target_slots[0].legal_targets
    );

    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Player(P2), TargetRef::Object(bears)],
        })
        .expect("the rebuilt two-slot prompt accepts the written-order answer");
    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the announced second opponent receives the permanent"
    );
}

/// CR 601.2c / CR 602.2b: a stale save whose parked selection has already
/// announced past the missing slot cannot be resumed on a guessed recipient.
/// The restore refuses it on purpose (trade-off documented on
/// `restore_pending_target_selection`).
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

    let error = restore_state(stale)
        .expect_err("a stale prompt that already announced a target must be refused");
    assert!(
        matches!(
            error,
            PersistedRestoreError::PendingTargetSelectionNotRestorable { .. }
        ),
        "expected PendingTargetSelectionNotRestorable, got {error:?}"
    );
}

/// CR 601.2c: the rebuild is gated on an announced GiveControl recipient, so an
/// ordinary single-target prompt restores byte-for-byte and stays answerable.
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

/// CR 603.3d: the trigger carrier has the same defect. Iroh's begin-combat
/// trigger parks at `TriggerTargetSelection` with a declared recipient; the
/// pre-recipient approximation is rebuilt from `state.pending_trigger`.
#[test]
fn restored_base_shaped_iroh_trigger_prompt_is_rebuilt() {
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
    let mut prompted = false;
    for _ in 0..128 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection { .. } => {
                prompted = true;
                break;
            }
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
    assert!(
        prompted,
        "Iroh's trigger must open its target prompt, got {:?}",
        runner.state().waiting_for
    );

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
        unreachable!("checked above");
    };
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

    let restored = restore_state(stale).expect("the pre-recipient trigger prompt is rebuilt");
    let mut runner = GameRunner::from_state(restored);
    let WaitingFor::TriggerTargetSelection { target_slots, .. } =
        runner.state().waiting_for.clone()
    else {
        panic!(
            "the restored prompt must still be a trigger target prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        target_slots.len(),
        2,
        "the recipient slot is rebuilt: {target_slots:?}"
    );
    assert!(
        target_slots[0]
            .legal_targets
            .contains(&TargetRef::Player(P1))
            && target_slots[0]
                .legal_targets
                .contains(&TargetRef::Player(P2)),
        "slot 0 offers both opponents, got {:?}",
        target_slots[0].legal_targets
    );

    let events = drive_prompts(
        &mut runner,
        &[TargetRef::Player(P2), TargetRef::Object(given)],
        &[],
        true,
        1,
    );
    assert_second_opponent_controls(&mut runner, &events, given, "Iroh, Tea Master");
}

/// CR 601.2c / CR 608.2b: a pre-change save holds the spell ALREADY on the
/// stack with only the object target. The validator must judge that occurrence
/// against the object filter (Legal) and the resolver's no-announced-player
/// fallback must hand the permanent to the sole legal opponent, exactly as the
/// base build did — not fizzle the spell and not refuse the save.
#[test]
fn restored_legacy_single_object_stack_give_control_resolves_to_the_sole_opponent() {
    let mut scenario = GameScenario::new_n_player(2, 42);
    scenario.at_phase(Phase::PreCombatMain);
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

    // The only legal opponent is P1, so the production cast can commit with
    // both declared intents supplied.
    drop(
        runner
            .cast(offering)
            .target_player(P1)
            .target_object(bears)
            .commit(),
    );
    let mut stale = runner.state().clone();
    {
        let entry = stale
            .stack
            .iter_mut()
            .find(|entry| entry.id == offering)
            .expect("the spell is on the stack");
        let ability = entry
            .ability_mut()
            .expect("the spell carries its resolved ability");
        // The base writer stored only the announced object and could not pin
        // the player or record a two-slot selection.
        ability.targets = vec![TargetRef::Object(bears)];
        ability.target_pins.clear();
        ability.chosen_target_slots = ChosenTargetSlots::Recorded(vec![0]);
        ability.declared_player_target_slots.clear();
        ability.illegal_local_target_slots.clear();
    }

    let restored =
        restore_state(stale).expect("a pre-recipient stack entry restores on the base shape");
    let mut runner = GameRunner::from_state(restored);
    assert!(
        runner
            .state()
            .stack
            .iter()
            .any(|entry| entry.id == offering),
        "the legacy stack entry survives restore"
    );

    let events = settle(&mut runner);
    assert_eq!(handoffs(&events), 1, "events = {events:?}");
    assert_eq!(
        controller_of(&mut runner, bears),
        P1,
        "the sole legal opponent receives the permanent through the fallback"
    );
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
