//! CR 608.2b / CR 603.3d / CR 603.4: `GameEvent::StackResolved` reports WHY a
//! stack object left resolution. These rows pin the outcome the engine publishes
//! from the production entry points (`GameRunner` casts, real activations) and
//! the negatives the CR makes easy to get wrong:
//!
//! - a spell whose every target is illegal reports `AllTargetsIllegal` when
//!   its final move is delivered (CR 608.2b);
//! - a normal resolution reports `Resolved` (the positive control);
//! - an activated ability fizzles the same way;
//! - some-but-not-all illegal targets still resolve (CR 608.2b's Plague Spores
//!   example: only "if ALL its targets ... are now illegal" stops resolution);
//! - a zero-target "up to one target" spell still resolves (CR 115.6);
//! - a fizzled flashback spell reports the fizzle but still exiles instead of
//!   going to the graveyard (CR 702.34a).

use engine::game::scenario::{CastCommit, GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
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
fn bolt_board() -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let bolt = scenario
        .add_spell_to_hand_from_oracle(P0, "Lightning Bolt", true, LIGHTNING_BOLT)
        .with_mana_cost(cost(&[ManaCostShard::Red], 0))
        .id();
    scenario.with_mana_pool(P0, mana(1, ManaType::Red));
    let unsummon = add_response(&mut scenario, "Unsummon", ManaType::Blue);
    (scenario.build(), bolt, bear, unsummon)
}

fn add_response(scenario: &mut GameScenario, name: &str, color: ManaType) -> ObjectId {
    scenario.with_mana_pool(P1, mana(1, color));
    scenario.add_real_card(
        P1,
        name,
        Zone::Hand,
        crate::support::shared_card_db().unwrap(),
    )
}

fn respond(commit: &mut CastCommit<'_>, spell: ObjectId, target: ObjectId) {
    if matches!(
        commit.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    ) {
        commit.act(GameAction::PassPriority).unwrap();
    }
    assert!(matches!(
        commit.state().waiting_for,
        WaitingFor::Priority { player: P1 }
    ));
    commit.cast(spell).target_object(target).commit();
    commit.act(GameAction::PassPriority).unwrap();
    let resolved = commit.act(GameAction::PassPriority).unwrap();
    assert_eq!(
        stack_outcomes(&resolved.events, spell),
        [StackResolutionOutcome::Resolved]
    );
}

fn assert_exit_then_report(
    events: &[GameEvent],
    spell: ObjectId,
    zone: Zone,
    outcome: StackResolutionOutcome,
) {
    let exit = events
        .iter()
        .position(|event| {
            matches!(event,
        GameEvent::ZoneChanged { object_id, from: Some(Zone::Stack), to, .. }
        if *object_id == spell && *to == zone)
        })
        .expect("the final move was delivered");
    assert!(stack_outcomes(&events[..exit], spell).is_empty());
    assert_eq!(stack_outcomes(&events[exit + 1..], spell), [outcome]);
}

/// CR 608.2b: with every target illegal the spell doesn't resolve. Exactly one
/// `StackResolved` carries `AllTargetsIllegal`, and the spell still reaches the
/// graveyard under CR 608.2b.
#[test]
fn spell_fizzle_reports_all_targets_illegal() {
    let (mut runner, bolt, bear, unsummon) = bolt_board();

    let mut commit = runner.cast(bolt).target_object(bear).commit();
    let entry = commit
        .state()
        .stack
        .back()
        .expect("the bolt is on the stack")
        .id;
    respond(&mut commit, unsummon, bear);
    assert_eq!(commit.state().objects[&bear].zone, Zone::Hand);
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
        "CR 608.2b: the fizzled spell is put into its owner's graveyard"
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
    let blink = add_response(&mut scenario, "Ephemerate", ManaType::White);
    let mut runner = scenario.build();
    let mut cast = runner.cast(bolt).target_object(bear).commit();
    respond(&mut cast, blink, bear);
    assert_eq!(cast.state().objects[&bear].zone, Zone::Battlefield);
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
    for viewer in [Some(P0), Some(P1), None] {
        let wire = serde_json::to_value(engine::game::derived_views::ClientGameStateRef::wrap(
            cast.state(),
            viewer,
        ))
        .unwrap();
        assert!(wire["state"].get("resolving_stack_outcome").is_none());
        assert!(!wire.to_string().contains("\"terminal_spell_report\""));
    }

    let saved = serde_json::to_vec(&PersistedGameState::capture(cast.state().clone())).unwrap();
    let archive: serde_json::Value = serde_json::from_slice(&saved).unwrap();
    assert!(archive["state"]["resolving_stack_outcome"].is_object());
    let path = "/state/resolving_stack_outcome/SpellDelivery";
    for (suffix, bad) in [
        ("/outcome", serde_json::json!("Resolved")),
        ("/destination", serde_json::json!("Hand")),
        ("/spell/incarnation", serde_json::json!(u64::MAX)),
    ] {
        let mut corrupt = archive.clone();
        *corrupt
            .pointer_mut(&format!("{path}{suffix}"))
            .expect("current writer obligation") = bad;
        assert!(restore_archive(corrupt).is_err(), "{suffix}");
    }
    let mut wrong_wait = archive.clone();
    wrong_wait["state"]["waiting_for"] =
        serde_json::to_value(WaitingFor::Priority { player: P0 }).unwrap();
    assert!(restore_archive(wrong_wait).is_err());
    let mut old = archive.clone();
    old["state"]["resolution_state_version"] = 17.into();
    old["state"]["resolving_stack_outcome"] = "AllTargetsIllegal".into();
    let boundary = &mut old["state"]["pending_replacement"]["delivery_boundary"];
    *boundary = boundary.get_mut("event").expect("pinned final move").take();
    let mut restored = restore_archive(old).expect("previous writer's parked Lightning Bolt");
    let answer = engine::game::engine::apply(
        &mut restored,
        P0,
        GameAction::ChooseReplacement { index: 1 },
    )
    .unwrap();
    assert_exit_then_report(
        &answer.events,
        bolt,
        Zone::Exile,
        StackResolutionOutcome::AllTargetsIllegal,
    );
    assert!(matches!(answer.waiting_for, WaitingFor::Priority { .. }));
    let mut two_owners = archive;
    two_owners["state"]["resolving_spell_final_part"] = serde_json::json!({ "spell": bolt });
    assert!(restore_archive(two_owners).is_err());
    *cast.state_mut() = serde_json::from_slice::<PersistedGameState>(&saved)
        .unwrap()
        .into_game_state()
        .unwrap();
    let delivered = cast
        .act(GameAction::ChooseReplacement { index: 1 })
        .unwrap();
    assert!(matches!(delivered.waiting_for, WaitingFor::Priority { .. }));
    assert_exit_then_report(
        &delivered.events,
        bolt,
        Zone::Exile,
        StackResolutionOutcome::AllTargetsIllegal,
    );
    assert!(stack_outcomes(&cast.act(GameAction::PassPriority).unwrap().events, bolt).is_empty());
}

fn restore_archive(
    value: serde_json::Value,
) -> Result<engine::types::game_state::GameState, String> {
    serde_json::from_value::<PersistedGameState>(value)
        .map_err(|e| e.to_string())?
        .into_game_state()
        .map_err(|e| e.to_string())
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
    use engine::game::merge::MergeSide;
    // Upstream `03d825e78d` reported when it OPENED this prompt, so a save it
    // wrote had already published this event. The historical prefix is that
    // emission, and the restored suffix must not publish it a second time.
    let historical_prefix = [GameEvent::StackResolved {
        object_id: spell,
        outcome: StackResolutionOutcome::Resolved,
    }];
    let archive = serde_json::to_vec(&PersistedGameState::capture(runner.state().clone())).unwrap();
    let mut old: serde_json::Value = serde_json::from_slice(&archive).unwrap();
    let frame = old
        .pointer_mut("/state/resolution_frames/frames")
        .unwrap()
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|frame| frame["type"] == "MutateMerge")
        .unwrap();
    assert_eq!(
        frame["data"].as_object_mut().unwrap().remove("report"),
        Some("Owed".into())
    );
    old["state"]["resolution_state_version"] = 17.into();
    let mut previous = restore_archive(old).expect("previous writer's typed Gemrazer prompt");
    let answer = engine::game::engine::apply(
        &mut previous,
        P0,
        GameAction::ChooseMutateMergeSide {
            side: MergeSide::Bottom,
        },
    )
    .unwrap();
    assert_eq!(previous.objects[&host].merged_components, [host, spell]);
    let mut across_boundary = historical_prefix.to_vec();
    across_boundary.extend(answer.events.iter().cloned());
    assert_eq!(
        stack_outcomes(&across_boundary, spell),
        [StackResolutionOutcome::Resolved],
        "the historical prefix plus the restored suffix reports exactly once"
    );
    for (side, expected) in [
        (MergeSide::Bottom, [host, spell]),
        (MergeSide::Top, [spell, host]),
    ] {
        *runner.state_mut() = serde_json::from_slice::<PersistedGameState>(&archive)
            .unwrap()
            .into_game_state()
            .unwrap();
        let merged = runner
            .act(GameAction::ChooseMutateMergeSide { side })
            .unwrap();
        assert_eq!(runner.state().objects[&host].merged_components, expected);
        let mutation = merged
            .events
            .iter()
            .position(|e| {
                matches!(e, GameEvent::Mutated { merged_id, merging_id, .. }
            if *merged_id == host && *merging_id == spell)
            })
            .unwrap();
        assert!(stack_outcomes(&merged.events[..mutation], spell).is_empty());
        assert_eq!(
            stack_outcomes(&merged.events[mutation + 1..], spell),
            [StackResolutionOutcome::Resolved]
        );
        // This archive is from the current writer: the prompt has not reported
        // resolution. Pair its suffix with that prompt, not the old writer's
        // already-published historical prefix checked above.
        let mut across_boundary = prompt.events().to_vec();
        across_boundary.extend(merged.events.iter().cloned());
        assert_eq!(
            stack_outcomes(&across_boundary, spell),
            [StackResolutionOutcome::Resolved],
            "the current prompt plus the restored suffix reports exactly once"
        );
        assert!(runner
            .act(GameAction::ChooseMutateMergeSide { side })
            .is_err());
    }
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
    let mut old =
        serde_json::to_value(PersistedGameState::capture(runner.state().clone())).unwrap();
    old["state"]["resolution_state_version"] = 17.into();
    old["state"]["resolving_stack_outcome"] = "Resolved".into();
    *runner.state_mut() =
        restore_archive(old).expect("previous writer's unfinished Clone instructions");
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
    let (mut runner, bolt, bear, _) = bolt_board();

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
    let unsummon = add_response(&mut scenario, "Unsummon", ManaType::Blue);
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

    if matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    ) {
        runner.act(GameAction::PassPriority).unwrap();
    }
    runner.cast(unsummon).target_object(bear).commit();
    runner.act(GameAction::PassPriority).unwrap();
    runner.act(GameAction::PassPriority).unwrap();
    assert_eq!(runner.state().objects[&bear].zone, Zone::Hand);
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
    let unsummon = add_response(&mut scenario, "Unsummon", ManaType::Blue);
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
    respond(&mut commit, unsummon, first);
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
    let unsummon = add_response(&mut scenario, "Unsummon", ManaType::Blue);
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
    respond(&mut commit, unsummon, bear);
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

#[test]
fn successful_bolt_reports_after_its_replaced_exit_not_after_damage() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    for _ in 0..2 {
        scenario.add_real_card(P1, "Rest in Peace", Zone::Battlefield, db);
    }
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
    scenario.with_mana_pool(P0, mana(1, ManaType::Red));
    let mut runner = scenario.build();
    runner.cast(bolt).target_player(P1).commit();
    runner.act(GameAction::PassPriority).unwrap();
    let prompt = runner.act(GameAction::PassPriority).unwrap();
    assert!(matches!(
        prompt.waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ));
    assert_eq!(runner.life(P1), 17);
    assert!(stack_outcomes(&prompt.events, bolt).is_empty());
    let archive =
        serde_json::to_value(PersistedGameState::capture(runner.state().clone())).unwrap();
    let delivered = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_exit_then_report(
        &delivered.events,
        bolt,
        Zone::Exile,
        StackResolutionOutcome::Resolved,
    );
    // The pre-branch writer reported a successful spell before a replaced
    // final exit. It had neither the debt nor the final-move boundary tag.
    let mut old = archive.clone();
    old["state"]["resolution_state_version"] = 17.into();
    old["state"]
        .as_object_mut()
        .unwrap()
        .remove("resolving_stack_outcome");
    let boundary = &mut old["state"]["pending_replacement"]["delivery_boundary"];
    *boundary = boundary.get_mut("event").unwrap().take();
    *runner.state_mut() = restore_archive(old).unwrap();
    let answer = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_eq!(runner.state().objects[&bolt].zone, Zone::Exile);
    assert_eq!(runner.life(P1), 17);
    assert!(stack_outcomes(&answer.events, bolt).is_empty());
    assert!(matches!(answer.waiting_for, WaitingFor::Priority { .. }));
    *runner.state_mut() = restore_archive(archive).unwrap();
    let restored = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_eq!(restored.events, delivered.events);
    assert_eq!(restored.waiting_for, delivered.waiting_for);
    assert!(stack_outcomes(&runner.act(GameAction::PassPriority).unwrap().events, bolt).is_empty());
}

#[test]
fn cipher_accept_and_decline_report_with_the_move_not_the_offer() {
    let db = crate::support::shared_card_db().unwrap();
    for encode in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let host = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
        let spell = scenario.add_real_card(P0, "Last Thoughts", Zone::Hand, db);
        let drawn = scenario.add_real_card(P0, "Island", Zone::Library, db);
        scenario.with_mana_pool(P0, mana(4, ManaType::Blue));
        let mut runner = scenario.build();
        runner.cast(spell).commit();
        runner.act(GameAction::PassPriority).unwrap();
        let offer = runner.act(GameAction::PassPriority).unwrap();
        assert!(matches!(
            offer.waiting_for,
            WaitingFor::CipherEncodeChoice { .. }
        ));
        assert_eq!(runner.state().objects[&drawn].zone, Zone::Hand);
        assert!(stack_outcomes(&offer.events, spell).is_empty());
        let mut old =
            serde_json::to_value(PersistedGameState::capture(runner.state().clone())).unwrap();
        old["state"]["resolution_state_version"] = 17.into();
        old["state"]
            .as_object_mut()
            .unwrap()
            .remove("resolving_stack_outcome");
        let mut previous = restore_archive(old).expect("previous writer's cipher offer");
        let answer = engine::game::engine::apply(
            &mut previous,
            P0,
            GameAction::CipherEncode {
                creature: encode.then_some(host),
            },
        )
        .unwrap();
        assert_eq!(
            previous.objects[&spell].zone,
            if encode { Zone::Exile } else { Zone::Graveyard }
        );
        assert_eq!(
            engine::game::cipher::encoded_cards_on_creature(&previous, host).contains(&spell),
            encode
        );
        assert_eq!(previous.objects[&drawn].zone, Zone::Hand);
        assert!(stack_outcomes(&answer.events, spell).is_empty());
        let result = runner
            .act(GameAction::CipherEncode {
                creature: encode.then_some(host),
            })
            .unwrap();
        assert_exit_then_report(
            &result.events,
            spell,
            if encode { Zone::Exile } else { Zone::Graveyard },
            StackResolutionOutcome::Resolved,
        );
        assert_eq!(
            engine::game::cipher::encoded_cards_on_creature(runner.state(), host).contains(&spell),
            encode
        );
    }
}

#[test]
fn looters_activation_reports_after_the_discard() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let looter = scenario.add_real_card(P0, "Merfolk Looter", Zone::Battlefield, db);
    let retained = scenario.add_real_card(P0, "Island", Zone::Library, db);
    let discard = scenario.add_real_card(P0, "Plains", Zone::Hand, db);
    let mut runner = scenario.build();
    runner
        .act(GameAction::ActivateAbility {
            source_id: looter,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .unwrap();
    let entry = runner.state().stack.back().unwrap().id;
    runner.act(GameAction::PassPriority).unwrap();
    let prompt = runner.act(GameAction::PassPriority).unwrap();
    assert!(matches!(
        prompt.waiting_for,
        WaitingFor::DiscardChoice { .. }
    ));
    assert!(stack_outcomes(&prompt.events, entry).is_empty());
    let done = runner
        .act(GameAction::SelectCards {
            cards: vec![discard],
        })
        .unwrap();
    assert_eq!(runner.state().objects[&retained].zone, Zone::Hand);
    assert_eq!(runner.state().objects[&discard].zone, Zone::Graveyard);
    assert_eq!(
        stack_outcomes(&done.events, entry),
        [StackResolutionOutcome::Resolved]
    );
}

fn vandal_in_hand(scenario: &mut GameScenario) -> ObjectId {
    scenario
        .add_creature_to_hand_from_oracle(
            P0,
            "Manic Vandal",
            2,
            2,
            "When this creature enters, destroy target artifact.",
        )
        .with_subtypes(vec!["Human", "Warrior"])
        .with_mana_cost(cost(&[ManaCostShard::Red], 2))
        .id()
}

#[test]
fn vandal_with_no_artifact_has_one_placement_identity_but_no_resolving_trigger() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let vandal = vandal_in_hand(&mut scenario);
    scenario.with_mana_pool(P0, mana(3, ManaType::Red));
    let mut runner = scenario.build();
    runner.cast(vandal).commit();
    use engine::game::engine_resolve_batch::{
        resolve_all_fast_forward, ResolveAllCallbackDecision,
    };
    let batch = resolve_all_fast_forward(runner.state_mut(), P0, 0, |_, _| {
        ResolveAllCallbackDecision::Action(GameAction::PassPriority)
    })
    .unwrap();
    assert_eq!(batch.items_resolved, 1);
    let triggers: Vec<_> = batch
        .events
        .iter()
        .filter_map(|event| match event {
            GameEvent::AbilityTriggered {
                source_id,
                stack_entry,
                ..
            } if *source_id == vandal => Some(*stack_entry),
            _ => None,
        })
        .collect();
    assert_eq!(triggers.as_slice(), &[None]);
    let mut removals = batch.events.iter().filter_map(|event| match event {
        GameEvent::StackResolved {
            object_id,
            outcome: StackResolutionOutcome::NoLegalTarget,
        } => Some(*object_id),
        _ => None,
    });
    let entry = removals.next().expect("terminal receipt for the removal");
    assert_eq!(removals.next(), None);
    assert_ne!(entry, vandal);
    assert_eq!(
        stack_outcomes(&batch.events, vandal),
        [StackResolutionOutcome::Resolved]
    );
    assert_eq!(
        stack_outcomes(&batch.events, entry),
        [StackResolutionOutcome::NoLegalTarget]
    );
    assert!(runner.state().stack.is_empty() && runner.state().pending_trigger.is_none());
    assert!(
        stack_outcomes(&runner.act(GameAction::PassPriority).unwrap().events, entry).is_empty()
    );
}

#[test]
fn blink_invalidates_mutate_without_countering_the_creature_spell() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let spell = scenario.add_real_card(P0, "Gemrazer", Zone::Hand, db);
    let blink = scenario.add_real_card(P0, "Ephemerate", Zone::Hand, db);
    scenario.with_mana_pool(
        P0,
        [mana(3, ManaType::Green), mana(1, ManaType::White)].concat(),
    );
    let mut runner = scenario.build();
    let mut cast = runner
        .cast(spell)
        .alternative_cast(engine::types::actions::AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Mutate)
        .target_object(host)
        .commit();
    let original = cast.state().objects[&host].incarnation;
    cast.cast(blink).target_object(host).commit();
    let outcome = cast.resolve();
    assert_ne!(outcome.state().objects[&host].incarnation, original);
    assert_eq!(outcome.zone_of(host), Zone::Battlefield);
    assert_eq!(outcome.zone_of(spell), Zone::Battlefield);
    assert!(outcome.state().objects[&host].merged_components.is_empty());
    assert!(!outcome
        .events()
        .iter()
        .any(|e| matches!(e, GameEvent::Mutated { .. })));
    assert_eq!(
        stack_outcomes(outcome.events(), spell),
        [StackResolutionOutcome::Resolved]
    );
}

#[test]
fn bestow_resolves_as_a_creature_after_unsummon() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let herald = scenario.add_real_card(P0, "Herald of Torment", Zone::Hand, db);
    scenario.with_mana_pool(
        P0,
        [mana(3, ManaType::Colorless), mana(2, ManaType::Black)].concat(),
    );
    let bounce = add_response(&mut scenario, "Unsummon", ManaType::Blue);
    let mut runner = scenario.build();
    let mut cast = runner
        .cast(herald)
        .alternative_cast(engine::types::actions::AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Bestow)
        .target_object(host)
        .commit();
    respond(&mut cast, bounce, host);
    let outcome = cast.resolve();
    let permanent = &outcome.state().objects[&herald];
    assert_eq!(permanent.zone, Zone::Battlefield);
    assert!(permanent
        .card_types
        .core_types
        .contains(&engine::types::card_type::CoreType::Creature));
    assert!(!permanent.card_types.subtypes.iter().any(|ty| ty == "Aura"));
    assert!(permanent.attached_to.is_none() && permanent.bestow_form.is_none());
    assert_eq!(
        permanent.cast_variant_paid.map(|(v, _)| v),
        Some(engine::types::ability::CastVariantPaid::Bestow)
    );
    assert_eq!(
        stack_outcomes(outcome.events(), herald),
        [StackResolutionOutcome::Resolved]
    );
}

#[test]
fn station_reports_only_after_the_counter_replacement() {
    use engine::types::counter::CounterType;
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let ship = scenario.add_real_card(P0, "The Seriema", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    scenario.add_real_card(P0, "Doubling Season", Zone::Battlefield, db);
    scenario.add_real_card(P0, "Pir, Imaginative Rascal", Zone::Battlefield, db);
    let mut runner = scenario.build();
    runner
        .act(GameAction::ActivateStation {
            spacecraft_id: ship,
            creature_id: None,
        })
        .unwrap();
    runner
        .act(GameAction::ActivateStation {
            spacecraft_id: ship,
            creature_id: Some(bear),
        })
        .unwrap();
    let entry = runner.state().stack.back().unwrap().id;
    runner.act(GameAction::PassPriority).unwrap();
    let prompt = runner.act(GameAction::PassPriority).unwrap();
    assert!(matches!(
        prompt.waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ));
    assert!(stack_outcomes(&prompt.events, entry).is_empty());
    assert!(!prompt
        .events
        .iter()
        .any(|event| matches!(event, GameEvent::Stationed { .. })));
    let waiting = runner.state().clone();
    let mut old = serde_json::to_value(PersistedGameState::capture(waiting.clone())).unwrap();
    old["state"]["resolution_state_version"] = 17.into();
    // That writer retired the keyword carrier when opening the replacement.
    for key in [
        "resolving_stack_outcome",
        "resolving_stack_entry",
        "resolving_stack_object",
    ] {
        old["state"].as_object_mut().unwrap().remove(key);
    }
    let mut previous = restore_archive(old).expect("previous writer's Station counter choice");
    let answer = engine::game::engine::apply(
        &mut previous,
        P0,
        GameAction::ChooseReplacement { index: 0 },
    )
    .unwrap();
    assert!(stack_outcomes(&answer.events, entry).is_empty());
    assert_eq!(
        answer
            .events
            .iter()
            .filter(|event| matches!(event,
        GameEvent::Stationed { spacecraft_id, creature_id, .. }
            if *spacecraft_id == ship && *creature_id == bear))
            .count(),
        1
    );
    let mut totals = [0; 2];
    for (index, total) in totals.iter_mut().enumerate() {
        *runner.state_mut() = waiting.clone();
        let result = runner.act(GameAction::ChooseReplacement { index }).unwrap();
        *total = runner.state().objects[&ship].counters[&CounterType::Generic("charge".into())];
        assert_eq!(
            result
                .events
                .iter()
                .filter(|e| matches!(
                    e, GameEvent::Stationed { spacecraft_id, creature_id, .. }
                        if *spacecraft_id == ship && *creature_id == bear
                ))
                .count(),
            1
        );
        assert_eq!(
            stack_outcomes(&result.events, entry),
            [StackResolutionOutcome::Resolved]
        );
    }
    totals.sort_unstable();
    assert_eq!(totals, [5, 6]);
}

#[test]
fn placed_vandal_trigger_fizzles_only_after_its_artifact_leaves() {
    let db = crate::support::shared_card_db().unwrap();
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let vandal = vandal_in_hand(&mut scenario);
    let thopter = scenario.add_real_card(P1, "Ornithopter", Zone::Battlefield, db);
    let bounce = add_response(&mut scenario, "Unsummon", ManaType::Blue);
    scenario.with_mana_pool(P0, mana(3, ManaType::Red));
    let mut runner = scenario.build();
    let mut cast = runner.cast(vandal).commit();
    cast.act(GameAction::PassPriority).unwrap();
    let entered = cast.act(GameAction::PassPriority).unwrap();
    assert_eq!(
        stack_outcomes(&entered.events, vandal),
        [StackResolutionOutcome::Resolved]
    );
    let trigger = cast
        .state()
        .stack
        .back()
        .expect("placed artifact destruction trigger");
    assert_eq!(trigger.source_id, vandal);
    let id = trigger.id;
    respond(&mut cast, bounce, thopter);
    let outcome = cast.resolve();
    assert_eq!(outcome.zone_of(thopter), Zone::Hand);
    assert_eq!(
        stack_outcomes(outcome.events(), id),
        [StackResolutionOutcome::AllTargetsIllegal]
    );
}

#[test]
fn invoke_calamity_and_rest_in_peace_order_the_free_bolts_final_move() {
    let db = crate::support::shared_card_db().unwrap();
    for fizzle in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        scenario.add_real_card(P1, "Rest in Peace", Zone::Battlefield, db);
        let invoke = scenario.add_real_card(P0, "Invoke Calamity", Zone::Hand, db);
        let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
        let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
        let bounce = add_response(&mut scenario, "Unsummon", ManaType::Blue);
        scenario.with_mana_pool(P0, mana(5, ManaType::Red));
        let mut runner = scenario.build();
        let mut cast = runner.cast(invoke).commit();
        for _ in 0..12 {
            let action = match &cast.state().waiting_for {
                WaitingFor::Priority { .. }
                    if cast.state().objects[&invoke].zone == Zone::Exile =>
                {
                    break
                }
                WaitingFor::Priority { .. } => GameAction::PassPriority,
                WaitingFor::OptionalEffectChoice { .. } => {
                    GameAction::DecideOptionalEffect { accept: true }
                }
                WaitingFor::CastOffer { .. } => GameAction::FreeCastWindowChoice {
                    selection: (cast.state().objects[&bolt].zone == Zone::Hand).then_some(bolt),
                },
                WaitingFor::TargetSelection { .. } => GameAction::ChooseTarget {
                    target: Some(if fizzle {
                        TargetRef::Object(bear)
                    } else {
                        TargetRef::Player(P1)
                    }),
                },
                wait => panic!("unexpected Invoke Calamity prompt: {wait:?}"),
            };
            cast.act(action).unwrap();
        }
        assert_eq!(cast.state().objects[&invoke].zone, Zone::Exile);
        assert_eq!(cast.state().stack.back().unwrap().id, bolt);
        if fizzle {
            respond(&mut cast, bounce, bear);
        }
        cast.act(GameAction::PassPriority).unwrap();
        let order = cast.act(GameAction::PassPriority).unwrap();
        assert!(matches!(
            order.waiting_for,
            WaitingFor::ReplacementChoice {
                candidate_count: 2,
                ..
            }
        ));
        assert_eq!(cast.state().objects[&bolt].zone, Zone::Stack);
        assert_eq!(cast.state().players[1].life, if fizzle { 20 } else { 17 });
        assert!(stack_outcomes(&order.events, bolt).is_empty());
        let terminal = cast
            .act(GameAction::ChooseReplacement { index: 0 })
            .unwrap();
        assert_exit_then_report(
            &terminal.events,
            bolt,
            Zone::Exile,
            if fizzle {
                StackResolutionOutcome::AllTargetsIllegal
            } else {
                StackResolutionOutcome::Resolved
            },
        );
    }
}
