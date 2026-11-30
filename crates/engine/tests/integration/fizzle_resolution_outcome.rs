//! CR 608.2b / CR 603.3d / CR 603.4: `GameEvent::StackResolved` reports WHY a
//! stack object left resolution. These rows pin the outcome the engine publishes
//! from the production entry points (`GameRunner` casts, real activations) and
//! the negatives the CR makes easy to get wrong:
//!
//! - a spell whose every target is illegal reports `AllTargetsIllegal` and only
//!   then moves to its graveyard (CR 608.2b);
//! - a normal resolution reports `Resolved` (the positive control);
//! - an activated ability fizzles the same way;
//! - some-but-not-all illegal targets still resolve (CR 608.2b's Plague Spores
//!   example: only "if ALL its targets ... are now illegal" stops resolution);
//! - a zero-target "up to one target" spell still resolves (CR 115.6);
//! - a fizzled flashback spell reports the fizzle but still exiles instead of
//!   going to the graveyard (CR 702.34a).

use engine::game::scenario::{CastOutcome, GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::zones;
use engine::types::ability::{EffectKind, TargetRef};
use engine::types::actions::GameAction;
use engine::types::events::{GameEvent, StackResolutionOutcome};
use engine::types::game_state::{CastPaymentMode, CastingVariant, PersistedGameState, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::zones::Zone;

const LIGHTNING_BOLT: &str = "Lightning Bolt deals 3 damage to any target.";
const FORKED_BOLT: &str =
    "Forked Bolt deals 2 damage divided as you choose among one or two targets.";
const LOST_IN_THE_SPIRIT_WORLD: &str = "Return up to one target creature to its owner's hand. Create a 1/1 colorless Spirit creature token with \"This token can't block or be blocked by non-Spirit creatures.\"";
const FIREBOLT: &str = "Firebolt deals 2 damage to any target.\nFlashback {4}{R} (You may cast this card from your graveyard for its flashback cost. Then exile it.)";
const PRODIGAL_SORCERER: &str = "{T}: This creature deals 1 damage to any target.";

fn mana(n: usize, ty: ManaType) -> Vec<ManaUnit> {
    (0..n)
        .map(|_| ManaUnit::new(ty, ObjectId(0), false, vec![]))
        .collect()
}

fn cost(shards: &[ManaCostShard], generic: u32) -> ManaCost {
    ManaCost::Cost {
        shards: shards.to_vec(),
        generic,
    }
}

/// Every outcome reported for one exact stack entry, in event order.
fn stack_outcomes(events: &[GameEvent], entry: ObjectId) -> Vec<StackResolutionOutcome> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::StackResolved { object_id, outcome } if *object_id == entry => {
                Some(*outcome)
            }
            _ => None,
        })
        .collect()
}

/// Every `StackResolved` outcome in an event stream, for drivers that do not
/// expose the stack entry id.
fn all_stack_outcomes(events: &[GameEvent]) -> Vec<StackResolutionOutcome> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::StackResolved { outcome, .. } => Some(*outcome),
            _ => None,
        })
        .collect()
}

/// A Lightning Bolt at a P1 Grizzly Bears, with the mana to cast it.
fn bolt_board() -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let bolt = scenario
        .add_spell_to_hand_from_oracle(P0, "Lightning Bolt", true, LIGHTNING_BOLT)
        .with_mana_cost(cost(&[ManaCostShard::Red], 0))
        .id();
    scenario.with_mana_pool(P0, mana(1, ManaType::Red));
    let runner = scenario.build();
    (runner, bolt, bear)
}

/// CR 608.2b: with every target illegal the spell doesn't resolve. Exactly one
/// `StackResolved` carries `AllTargetsIllegal`, and the spell still reaches the
/// graveyard (its default destination, CR 608.2n).
#[test]
fn spell_fizzle_reports_all_targets_illegal() {
    let (mut runner, bolt, bear) = bolt_board();

    let mut commit = runner.cast(bolt).target_object(bear).commit();
    let entry = commit
        .state()
        .stack
        .back()
        .expect("the bolt is on the stack")
        .id;
    zones::move_to_zone(commit.state_mut(), bear, Zone::Graveyard, &mut Vec::new());
    let outcome = commit.resolve();

    assert_eq!(
        stack_outcomes(outcome.events(), entry),
        vec![StackResolutionOutcome::AllTargetsIllegal],
        "CR 608.2b: exactly one fizzle report, with the fizzle outcome"
    );
    assert_eq!(
        outcome.state().players[1].life,
        20,
        "CR 608.2b: a fizzled spell deals no damage"
    );
    assert_eq!(
        outcome.zone_of(bolt),
        Zone::Graveyard,
        "CR 608.2n: the fizzled spell is still put into its owner's graveyard"
    );
}

#[test]
fn parked_fizzle_is_reported_with_its_replaced_stack_exit() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    for _ in 0..2 {
        scenario.add_real_card(P1, "Rest in Peace", Zone::Battlefield, db);
    }
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
    scenario.with_mana_pool(P0, mana(1, ManaType::Red));
    let mut runner = scenario.build();
    let mut cast = runner.cast(bolt).target_object(bear).commit();
    zones::move_to_zone(cast.state_mut(), bear, Zone::Hand, &mut Vec::new());
    cast.act(GameAction::PassPriority).unwrap();
    let prompt = cast.act(GameAction::PassPriority).unwrap();
    assert!(matches!(
        prompt.waiting_for,
        WaitingFor::ReplacementChoice {
            player: P0,
            candidate_count: 2,
            ..
        }
    ));
    assert_eq!(cast.state().objects[&bolt].zone, Zone::Stack);
    assert!(stack_outcomes(&prompt.events, bolt).is_empty());

    let saved = serde_json::to_vec(&PersistedGameState::capture(cast.state().clone())).unwrap();
    *cast.state_mut() = serde_json::from_slice::<PersistedGameState>(&saved)
        .unwrap()
        .into_game_state()
        .unwrap();
    let delivered = cast
        .act(GameAction::ChooseReplacement { index: 1 })
        .unwrap();
    assert!(matches!(delivered.waiting_for, WaitingFor::Priority { .. }));
    assert!(delivered.events.iter().any(|event| matches!(
        event, GameEvent::ZoneChanged { object_id, from: Some(Zone::Stack), to: Zone::Exile, .. }
            if *object_id == bolt
    )));
    assert_eq!(
        stack_outcomes(&delivered.events, bolt),
        [StackResolutionOutcome::AllTargetsIllegal]
    );
}

#[test]
fn mutate_is_reported_only_after_the_merge() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let spell = scenario.add_real_card(P0, "Gemrazer", Zone::Hand, db);
    scenario.with_mana_pool(P0, mana(3, ManaType::Green));
    let mut runner = scenario.build();
    let prompt = runner
        .cast(spell)
        .alternative_cast(engine::types::actions::AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Mutate)
        .target_object(host)
        .resolve();
    assert!(matches!(prompt.final_waiting_for(),
        WaitingFor::MutateMergeChoice { player: P0, merging_id, target_id }
            if *merging_id == spell && *target_id == host
    ));
    assert!(stack_outcomes(prompt.events(), spell).is_empty());
    let merged = runner
        .act(GameAction::ChooseMutateMergeSide {
            side: engine::game::merge::MergeSide::Bottom,
        })
        .unwrap();
    assert_eq!(
        runner.state().objects[&host].merged_components,
        [host, spell]
    );
    assert_eq!(
        stack_outcomes(&merged.events, spell),
        [StackResolutionOutcome::Resolved]
    );
}

#[test]
fn clone_is_reported_only_after_its_last_entry_choice() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    scenario.add_creature(P0, "Runeclaw Bear", 2, 2);
    let spell = scenario.add_real_card(P0, "Clone", Zone::Hand, db);
    scenario.with_mana_pool(P0, mana(4, ManaType::Blue));
    let mut runner = scenario.build();
    runner.cast(spell).commit();
    runner.act(GameAction::PassPriority).unwrap();
    let prompt = runner.act(GameAction::PassPriority).unwrap();
    assert!(matches!(
        prompt.waiting_for,
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    assert!(stack_outcomes(&prompt.events, spell).is_empty());
    let copy = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert!(matches!(copy.waiting_for, WaitingFor::CopyTargetChoice {
        player: P0, source_id, ref valid_targets, ..
    } if source_id == spell && valid_targets.contains(&host)));
    assert!(stack_outcomes(&copy.events, spell).is_empty());
    let entered = runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(host)),
        })
        .unwrap();
    assert!(matches!(entered.waiting_for, WaitingFor::Priority { .. }));
    assert_eq!(runner.state().objects[&spell].zone, Zone::Battlefield);
    assert_eq!(runner.state().objects[&spell].name, "Grizzly Bears");
    assert_eq!(
        stack_outcomes(&entered.events, spell),
        [StackResolutionOutcome::Resolved]
    );
}

/// CR 608.2b positive control: a target that stays legal resolves normally and
/// the bolt's 3 damage kills the 2/2.
#[test]
fn normal_spell_resolution_reports_resolved() {
    let (mut runner, bolt, bear) = bolt_board();

    let commit = runner.cast(bolt).target_object(bear).commit();
    let entry = commit
        .state()
        .stack
        .back()
        .expect("the bolt is on the stack")
        .id;
    let outcome = commit.resolve();

    assert_eq!(
        stack_outcomes(outcome.events(), entry),
        vec![StackResolutionOutcome::Resolved],
        "a normal resolution reports Resolved exactly once"
    );
    assert!(
        !stack_outcomes(outcome.events(), entry)
            .contains(&StackResolutionOutcome::AllTargetsIllegal),
        "a legal resolution must never be reported as a fizzle"
    );
    assert_eq!(
        outcome.zone_of(bear),
        Zone::Graveyard,
        "3 damage to a 2/2 is lethal"
    );
    assert_eq!(outcome.zone_of(bolt), Zone::Graveyard);
}

/// CR 608.2b applies to abilities too: Prodigal Sorcerer's "{T}: This creature
/// deals 1 damage to any target" doesn't resolve when its sole target is gone,
/// and no `EffectResolved{DealDamage}` is emitted.
#[test]
fn activated_ability_fizzle_reports_all_targets_illegal() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let sorcerer = scenario
        .add_creature_from_oracle(P0, "Prodigal Sorcerer", 1, 1, PRODIGAL_SORCERER)
        .id();
    let mut runner = scenario.build();

    runner
        .act(GameAction::ActivateAbility {
            source_id: sorcerer,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Prodigal Sorcerer");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. }
        ),
        "the activation asks for its one target: {:?}",
        runner.state().waiting_for
    );
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(bear)],
        })
        .expect("target the bear");
    let entry = runner
        .state()
        .stack
        .back()
        .expect("the ability is on the stack")
        .id;

    zones::move_to_zone(runner.state_mut(), bear, Zone::Graveyard, &mut Vec::new());
    runner.act(GameAction::PassPriority).expect("P0 passes");
    let resolved = runner.act(GameAction::PassPriority).expect("P1 passes");

    assert_eq!(
        stack_outcomes(&resolved.events, entry),
        vec![StackResolutionOutcome::AllTargetsIllegal],
        "CR 608.2b: an activated ability fizzles the same way"
    );
    assert!(
        !resolved.events.iter().any(|event| matches!(
            event,
            GameEvent::EffectResolved {
                kind: EffectKind::DealDamage,
                ..
            }
        )),
        "a fizzled ability emits no EffectResolved: {:?}",
        resolved.events
    );
    assert_eq!(runner.state().players[1].life, 20);
}

/// Positive sibling of the activated-ability fizzle: a legal target takes the
/// damage and the ability reports `Resolved`.
#[test]
fn activated_ability_with_legal_target_reports_resolved() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let sorcerer = scenario
        .add_creature_from_oracle(P0, "Prodigal Sorcerer", 1, 1, PRODIGAL_SORCERER)
        .id();
    let mut runner = scenario.build();

    let outcome = runner.activate(sorcerer, 0).target_object(bear).resolve();

    assert_eq!(
        all_stack_outcomes(outcome.events()),
        vec![StackResolutionOutcome::Resolved],
        "the ability resolved"
    );
    assert_eq!(
        outcome.state().objects[&bear].damage_marked,
        1,
        "the legal target took the ability's 1 damage"
    );
}

/// CR 608.2b, Plague Spores example: only ALL targets illegal stops resolution.
/// Forked Bolt's two declared targets, one removed before resolution, still
/// resolves for the surviving target's announced share.
#[test]
fn some_of_several_targets_illegal_still_resolves() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let first = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let second = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let forked = scenario
        .add_spell_to_hand_from_oracle(P0, "Forked Bolt", false, FORKED_BOLT)
        .with_mana_cost(cost(&[ManaCostShard::Red], 0))
        .id();
    scenario.with_mana_pool(P0, mana(1, ManaType::Red));
    let mut runner = scenario.build();

    let mut commit = runner
        .cast(forked)
        .target_objects(&[first, second])
        .distribute_among(&[
            (TargetRef::Object(first), 1),
            (TargetRef::Object(second), 1),
        ])
        .commit();
    let entry = commit
        .state()
        .stack
        .back()
        .expect("Forked Bolt is on the stack")
        .id;
    zones::move_to_zone(commit.state_mut(), first, Zone::Graveyard, &mut Vec::new());
    let outcome = commit.resolve();

    assert_eq!(
        stack_outcomes(outcome.events(), entry),
        vec![StackResolutionOutcome::Resolved],
        "CR 608.2b: one illegal target of two does not stop resolution"
    );
    assert_eq!(
        outcome.state().objects[&second].damage_marked,
        1,
        "the surviving target takes its announced 1 of the 2 damage"
    );
}

/// CR 115.6 + CR 608.2b: "up to one target" cast with no target chosen has no
/// targets at all, so the spell resolves (never a fizzle) and still creates its
/// Spirit token.
#[test]
fn optional_zero_targets_is_not_a_fizzle() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let lost = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Lost in the Spirit World",
            false,
            LOST_IN_THE_SPIRIT_WORLD,
        )
        .with_mana_cost(cost(&[ManaCostShard::Blue], 2))
        .id();
    scenario.with_mana_pool(
        P0,
        [mana(1, ManaType::Blue), mana(2, ManaType::Colorless)].concat(),
    );
    let mut runner = scenario.build();

    let outcome = runner.cast(lost).resolve();

    assert_eq!(
        all_stack_outcomes(outcome.events()),
        vec![StackResolutionOutcome::Resolved],
        "an optional zero-target spell resolves, never fizzles"
    );
    assert!(
        !all_stack_outcomes(outcome.events()).contains(&StackResolutionOutcome::AllTargetsIllegal)
    );
    assert!(
        outcome
            .state()
            .objects
            .values()
            .any(|object| object.zone == Zone::Battlefield && object.name == "Spirit"),
        "the Spirit token was created: {:?}",
        outcome.events()
    );
}

/// Sibling of the zero-target row: with the one legal creature chosen, the same
/// spell returns it to its owner's hand and still reports `Resolved`.
#[test]
fn optional_one_target_resolves_and_returns_it() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let lost = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Lost in the Spirit World",
            false,
            LOST_IN_THE_SPIRIT_WORLD,
        )
        .with_mana_cost(cost(&[ManaCostShard::Blue], 2))
        .id();
    scenario.with_mana_pool(
        P0,
        [mana(1, ManaType::Blue), mana(2, ManaType::Colorless)].concat(),
    );
    let mut runner = scenario.build();

    let outcome = runner.cast(lost).target_object(bear).resolve();

    assert_eq!(
        all_stack_outcomes(outcome.events()),
        vec![StackResolutionOutcome::Resolved]
    );
    assert_eq!(outcome.zone_of(bear), Zone::Hand);
}

/// CR 702.34a: a flashback spell exiles instead of going anywhere else when it
/// would leave the stack. A fizzled flashback spell therefore still reports the
/// CR 608.2b outcome AND goes to exile, not the graveyard.
#[test]
fn flashback_fizzle_reports_fizzle_and_exiles() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let mut builder = scenario.add_spell_to_graveyard(P0, "Firebolt", false);
    builder.from_oracle_text(FIREBOLT);
    let firebolt = builder.id();
    scenario.with_mana_pool(
        P0,
        [mana(1, ManaType::Red), mana(4, ManaType::Colorless)].concat(),
    );
    let mut runner = scenario.build();

    let mut commit = runner
        .cast(firebolt)
        .casting_variant(CastingVariant::Flashback)
        .target_object(bear)
        .commit();
    let entry = commit
        .state()
        .stack
        .back()
        .expect("Firebolt is on the stack")
        .id;
    zones::move_to_zone(commit.state_mut(), bear, Zone::Graveyard, &mut Vec::new());
    let outcome = commit.resolve();

    assert_eq!(
        stack_outcomes(outcome.events(), entry),
        vec![StackResolutionOutcome::AllTargetsIllegal],
        "CR 608.2b: the flashback spell fizzled"
    );
    assert_eq!(
        outcome.zone_of(firebolt),
        Zone::Exile,
        "CR 702.34a: a fizzled flashback spell still exiles instead of going to the graveyard"
    );
    assert!(
        outcome.events().iter().any(|event| matches!(
            event,
            GameEvent::ZoneChanged {
                object_id,
                to: Zone::Exile,
                ..
            } if *object_id == firebolt
        )),
        "the move off the stack landed in exile: {:?}",
        outcome.events()
    );
}

/// The destination is not assumed: the non-flashback sibling of the flashback
/// row goes to the graveyard with the same fizzle outcome.
#[test]
fn non_flashback_fizzle_goes_to_graveyard() {
    let (mut runner, bolt, bear) = bolt_board();
    let mut commit = runner.cast(bolt).target_object(bear).commit();
    let entry = commit
        .state()
        .stack
        .back()
        .expect("the bolt is on the stack")
        .id;
    zones::move_to_zone(commit.state_mut(), bear, Zone::Graveyard, &mut Vec::new());
    let outcome: CastOutcome = commit.resolve();

    assert_eq!(
        stack_outcomes(outcome.events(), entry),
        vec![StackResolutionOutcome::AllTargetsIllegal]
    );
    assert_eq!(outcome.zone_of(bolt), Zone::Graveyard);
}
