//! Runtime witnesses for the single-axis perpetual base-power class
//! (`PerpetualModification::SetBasePower`): Baffling Defenses (fixed 0), Teyo,
//! Aegis Adept (dynamic `equal to its toughness` + a Defender-attack grant
//! sibling), Forgefire Automaton (its rider binds the returned card, not the
//! ability source), and the hostile Argivian Welcome non-regression (a chosen
//! hand card, not the declined destroy slot's nonexistent referent).
//!
//! Digital-only Alchemy: the Comprehensive Rules have no entry for
//! "perpetually"; the base-stat set it installs is CR 208.4a and the layer that
//! consumes it is CR 613.4b. A spell or ability that allows zero targets is
//! still one that requires targets (CR 115.6), and an instruction that cannot be
//! carried out does only as much as possible (CR 609.3); the resolving player
//! follows the instructions in the order written (CR 608.2c). CR 609.4 applies
//! Teyo's "as though" permission to the defender restriction in CR 702.3b,
//! exercised through a real declare-attackers step (CR 508.1a).
//!
//! Every fixture uses a real printed card's verbatim Oracle text (MTGJSON
//! `AtomicCards.json`, `meta.version` `5.3.0+20261127`); textless creatures are
//! printed vanilla creatures with their printed P/T.

use engine::game::layers::evaluate_layers;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::types::ability::{
    AbilityCost, AbilityDefinition, Effect, PerpetualGrantModification, PerpetualModification,
    QuantityExpr, TargetRef,
};
use engine::types::actions::GameAction;
use engine::types::card_type::CoreType;
use engine::types::counter::CounterType;
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::keywords::Keyword;
use engine::types::mana::{parse_mtgjson_mana_cost, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::statics::StaticMode;
use engine::types::zones::Zone;

// AtomicCards-verbatim Oracle text (see the module docs for provenance).
const BAFFLING_DEFENSES: &str = "Target creature's base power perpetually becomes 0.";
const TEYO_AGIS_ADEPT: &str = "[+1]: Up to one target creature's base power perpetually becomes equal to its toughness. It perpetually gains \"This creature can attack as though it didn't have defender.\"\n[−2]: Conjure a card named Lumbering Lightshield onto the battlefield.\n[−6]: You get an emblem with \"At the beginning of your end step, return target white creature card from your graveyard to the battlefield. You gain life equal to its toughness.\"";
const FORGEFIRE_AUTOMATON: &str = "Prototype {2}{B} — 3/2\nAt the beginning of your upkeep, return target creature card with power less than this creature's power from your graveyard to the battlefield. Its base power perpetually becomes equal to this creature's power.";
const WALL_OF_STONE: &str = "Defender (This creature can't attack.)";
const GIANT_GROWTH: &str = "Target creature gets +3/+3 until end of turn.";
const ARGIVIAN_WELCOME: &str =
    "Destroy up to one target creature with power 4 or greater.\nChoose a nonland card in your hand. It perpetually gains flash.";

fn mana(color: ManaType, count: usize) -> Vec<ManaUnit> {
    (0..count)
        .map(|_| ManaUnit::new(color, ObjectId(0), false, vec![]))
        .collect()
}

/// Force the layer pass the perpetual installer marks dirty, so live P/T and
/// installed self-statics are the values a rules consumer would read.
fn flush_layers(runner: &mut GameRunner) {
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
}

/// Frozen base-power settings recorded on `id`, in application order.
fn set_base_power_values(runner: &GameRunner, id: ObjectId) -> Vec<i32> {
    runner.state().objects[&id]
        .perpetual_mods
        .iter()
        .filter_map(|modification| {
            let PerpetualModification::SetBasePower { power } = modification else {
                return None;
            };
            let QuantityExpr::Fixed { value } = power else {
                return None;
            };
            Some(*value)
        })
        .collect()
}

/// The indexed loyalty ability with the given cost (CR 606.4: `[+N]` adds).
fn loyalty_ability_index(runner: &GameRunner, source: ObjectId, amount: i32) -> usize {
    runner.state().objects[&source]
        .abilities
        .iter()
        .position(|ability| ability.cost == Some(AbilityCost::Loyalty { amount }))
        .unwrap_or_else(|| panic!("{source:?} must have a [{amount}] loyalty ability"))
}

/// Whether a per-object self-static grants "can attack as though it didn't have
/// defender" (CR 609.4 applies the permission to the defender restriction in
/// CR 702.3b).
fn has_attack_despite_defender_static(runner: &GameRunner, id: ObjectId) -> bool {
    runner.state().objects[&id]
        .static_definitions
        .iter_all()
        .any(|definition| definition.mode == StaticMode::CanAttackWithDefender)
}

/// Whether any recorded perpetual grant carries `CanAttackWithDefender`.
fn has_attack_despite_defender_grant(runner: &GameRunner, id: ObjectId) -> bool {
    runner.state().objects[&id]
        .perpetual_mods
        .iter()
        .any(|modification| {
            let PerpetualModification::GrantAbility { modifications } = modification else {
                return false;
            };
            modifications.iter().any(|grant| {
                matches!(
                    grant,
                    PerpetualGrantModification::AddStaticMode {
                        mode: StaticMode::CanAttackWithDefender
                    }
                )
            })
        })
}

/// Wait until the Automaton's upkeep trigger is presented. With exactly one
/// legal assignment the engine auto-selects it (`auto_select_targets_for_ability`,
/// CR 601.2c + CR 603.3d) and pushes the trigger straight onto the stack, so the
/// trigger may never raise `TriggerTargetSelection`. Panics if the trigger never
/// fired or never reached the stack — the reach guard for this witness.
fn wait_for_automaton_trigger(runner: &mut GameRunner, automaton: ObjectId) {
    for _ in 0..16 {
        match &runner.state().waiting_for {
            WaitingFor::TriggerTargetSelection { .. } => return,
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. }
                if runner.state().stack.iter().any(|entry| entry.source_id == automaton) =>
            {
                return;
            }
            other => panic!(
                "the Automaton's upkeep trigger never reached the stack or a target prompt: {other:?}"
            ),
        }
    }
    panic!("the Automaton's upkeep trigger did not settle within the window budget");
}

/// Drive the precombat main into the declare-attackers step (CR 508).
fn drive_to_declare_attackers(runner: &mut GameRunner) {
    runner.advance_to_combat();
    for _ in 0..32 {
        match &runner.state().waiting_for {
            WaitingFor::DeclareAttackers { .. } => return,
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("passing priority should reach declare attackers");
            }
            other => panic!("expected priority or declare attackers, got {other:?}"),
        }
    }
    panic!("did not reach the declare-attackers prompt");
}

/// `WaitingFor::DeclareAttackers::valid_attacker_ids`.
fn valid_attackers(runner: &GameRunner) -> Vec<ObjectId> {
    match &runner.state().waiting_for {
        WaitingFor::DeclareAttackers {
            valid_attacker_ids, ..
        } => valid_attacker_ids.clone(),
        other => panic!("expected the declare-attackers prompt, got {other:?}"),
    }
}

/// Baffling Defenses: the printed `0` replaces the target's base power only;
/// toughness stays printed and an untargeted creature is untouched.
///
/// Discriminating: reverting the parser leaves the line `Unimplemented`, so the
/// base power stays the printed `2` and the recorded modification is absent.
#[test]
fn baffling_defenses_sets_base_power_to_zero() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);

    let baffling = scenario
        .add_spell_to_hand_from_oracle(P0, "Baffling Defenses", true, BAFFLING_DEFENSES)
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{W}"))
        .id();
    let bear = scenario
        .add_creature(P0, "Grizzly Bears", 2, 2)
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{G}"))
        .with_subtypes(vec!["Bear"])
        .id();
    let control = scenario
        .add_creature(P0, "Runeclaw Bear", 2, 2)
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{G}"))
        .with_subtypes(vec!["Bear"])
        .id();
    scenario.with_mana_pool(P0, mana(ManaType::White, 2));

    let mut runner = scenario.build();

    // Reach guard: the spell really carries its printed cost.
    assert_eq!(
        runner.state().objects[&baffling].mana_cost,
        parse_mtgjson_mana_cost("{1}{W}")
    );

    runner.cast(baffling).target_object(bear).resolve();
    flush_layers(&mut runner);

    // The exact two White funded the {1}{W} cost through the automatic payment.
    assert_eq!(
        runner.state().players[P0.0 as usize].mana_pool.total(),
        0,
        "the cast must have spent the funded pool"
    );

    let targeted = &runner.state().objects[&bear];
    assert_eq!(targeted.base_power, Some(0));
    assert_eq!(
        targeted.base_toughness,
        Some(2),
        "toughness is the other axis"
    );
    assert_eq!(targeted.power, Some(0));
    assert_eq!(targeted.toughness, Some(2));
    assert_eq!(set_base_power_values(&runner, bear), vec![0]);

    let untouched = &runner.state().objects[&control];
    assert_eq!(untouched.base_power, Some(2));
    assert_eq!(untouched.base_toughness, Some(2));
    assert!(
        untouched.perpetual_mods.is_empty(),
        "an untargeted creature must not receive the perpetual edit"
    );
}

/// Teyo, Aegis Adept `[+1]`: the target's base power becomes its TOUGHNESS (8 on
/// a Wall of Stone, not the printed 0 and not Teyo's absent toughness), and the
/// sibling grant lets that Wall attack through defender.
///
/// Discriminating: binding `its toughness` to the ability source freezes 0
/// instead of 8; losing the sibling's referent leaves the Wall excluded from
/// `valid_attacker_ids`; an untargeted Wall of Stone is excluded either way,
/// which is the CR 702.3b control.
#[test]
fn teyo_plus_one_sets_target_base_power_to_its_toughness_and_grants_defender_attack() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);

    let teyo = scenario
        .add_planeswalker_from_oracle(P0, "Teyo, Aegis Adept", "Teyo", 4, TEYO_AGIS_ADEPT)
        .with_mana_cost(parse_mtgjson_mana_cost("{2}{W}{W}"))
        .as_legendary()
        .id();
    let wall = scenario
        .add_creature(P0, "Wall of Stone", 0, 8)
        .from_oracle_text_with_keywords(&["Defender"], WALL_OF_STONE)
        .with_subtypes(vec!["Wall"])
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{R}{R}"))
        .id();
    let control = scenario
        .add_creature(P0, "Wall of Stone", 0, 8)
        .from_oracle_text_with_keywords(&["Defender"], WALL_OF_STONE)
        .with_subtypes(vec!["Wall"])
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{R}{R}"))
        .id();

    let mut runner = scenario.build();

    // Reach guards: the fixture is the printed planeswalker and two printed
    // Defenders, so the assertions below measure the ability, not a guess.
    {
        let teyo_obj = &runner.state().objects[&teyo];
        assert_eq!(teyo_obj.card_types.core_types, vec![CoreType::Planeswalker]);
        assert!(teyo_obj.card_types.subtypes.iter().any(|s| s == "Teyo"));
        assert_eq!(teyo_obj.loyalty, Some(4));
        assert_eq!(
            teyo_obj.counters.get(&CounterType::Loyalty).copied(),
            Some(4)
        );
        for &id in &[wall, control] {
            let obj = &runner.state().objects[&id];
            assert!(obj.has_keyword(&Keyword::Defender));
            assert!(obj.card_types.subtypes.iter().any(|s| s == "Wall"));
            assert_eq!((obj.base_power, obj.base_toughness), (Some(0), Some(8)));
        }
    }

    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(wall)
        .resolve();
    flush_layers(&mut runner);

    let modified = &runner.state().objects[&wall];
    assert_eq!(
        modified.base_power,
        Some(8),
        "base power must equal the target's toughness"
    );
    assert_eq!(modified.base_toughness, Some(8));
    assert_eq!(modified.power, Some(8));
    assert_eq!(set_base_power_values(&runner, wall), vec![8]);
    assert!(
        has_attack_despite_defender_grant(&runner, wall),
        "the sibling perpetual grant must be recorded on the chosen Wall"
    );
    assert!(has_attack_despite_defender_static(&runner, wall));
    assert_eq!(
        runner.state().objects[&teyo].loyalty,
        Some(5),
        "the [+1] cost adds one loyalty counter"
    );
    assert!(
        runner.state().objects[&teyo].perpetual_mods.is_empty(),
        "the ability source must not receive the target's edit"
    );
    assert!(
        runner.state().objects[&control].perpetual_mods.is_empty(),
        "the untargeted Wall must not be edited"
    );

    // CR 702.3b + CR 508.1a: only the granted Wall can attack; the identical
    // untargeted Defender cannot.
    drive_to_declare_attackers(&mut runner);
    let valid = valid_attackers(&runner);
    assert!(
        valid.contains(&wall),
        "the Wall with the granted permission must be a legal attacker, got {valid:?}"
    );
    assert!(
        !valid.contains(&control),
        "an untargeted Defender must not be a legal attacker, got {valid:?}"
    );
    runner
        .declare_attackers(&[(wall, engine::game::combat::AttackTarget::Player(P1))])
        .expect("declaring the granted Wall as an attacker must be accepted");
}

/// Teyo `[+1]` freezes base power at application time: a later `+3/+3` changes
/// live P/T but never the recorded base power (CR 611.2 + CR 613.4c).
///
/// Discriminating: the Wall's toughness is 8 when the `[+1]` resolves and 11
/// after Giant Growth. A base-power edit left as the live "equal to its
/// toughness" expression would re-evaluate to 11; the frozen
/// `SetBasePower { Fixed(8) }` keeps base power 8, live power 8 + 3 = 11, and
/// one recorded edit.
#[test]
fn teyo_set_base_power_is_frozen_when_toughness_changes_later() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);

    let teyo = scenario
        .add_planeswalker_from_oracle(P0, "Teyo, Aegis Adept", "Teyo", 4, TEYO_AGIS_ADEPT)
        .with_mana_cost(parse_mtgjson_mana_cost("{2}{W}{W}"))
        .as_legendary()
        .id();
    let wall = scenario
        .add_creature(P0, "Wall of Stone", 0, 8)
        .from_oracle_text_with_keywords(&["Defender"], WALL_OF_STONE)
        .with_subtypes(vec!["Wall"])
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{R}{R}"))
        .id();
    let giant_growth = scenario
        .add_spell_to_hand_from_oracle(P0, "Giant Growth", true, GIANT_GROWTH)
        .with_mana_cost(parse_mtgjson_mana_cost("{G}"))
        .id();
    scenario.with_mana_pool(P0, mana(ManaType::Green, 1));

    let mut runner = scenario.build();

    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(wall)
        .resolve();
    flush_layers(&mut runner);
    // Reach guard: the base-power set really happened before the pump.
    assert_eq!(
        runner.state().objects[&wall].base_power,
        Some(8),
        "the [+1] must freeze base power at the Wall's toughness"
    );

    runner.cast(giant_growth).target_object(wall).resolve();
    flush_layers(&mut runner);

    let pumped = &runner.state().objects[&wall];
    assert_eq!(
        pumped.base_power,
        Some(8),
        "a frozen base-power set must not follow the later toughness increase"
    );
    assert_eq!(
        pumped.base_toughness,
        Some(8),
        "Giant Growth changes only live toughness, never base toughness"
    );
    assert_eq!(pumped.toughness, Some(11), "8 base + 3 from Giant Growth");
    assert_eq!(pumped.power, Some(11), "base power 8 plus the +3/+3 effect");
    assert!(
        pumped.has_keyword(&Keyword::Defender),
        "the Wall must keep its printed Defender"
    );
    // The fixture's keyword-hint parse must install the printed keyword exactly
    // once and no spell ability (the reminder-bearing line is a keyword line,
    // not an unimplemented effect).
    assert_eq!(
        pumped
            .keywords
            .iter()
            .filter(|keyword| **keyword == Keyword::Defender)
            .count(),
        1,
        "the printed keyword line must yield exactly one Defender, got {:?}",
        pumped.keywords
    );
    assert!(
        pumped.abilities.is_empty(),
        "Defender is a keyword, not a spell ability (found {} spell abilities)",
        pumped.abilities.len()
    );
    assert_eq!(
        set_base_power_values(&runner, wall),
        vec![8],
        "exactly one frozen edit, recorded at 8"
    );
}

/// Teyo `[+1]` with NO target: the declined optional slot names no object, so
/// neither the head edit nor the sibling grant may fall back to Teyo herself
/// (CR 115.6 + CR 609.3 + CR 608.2c).
///
/// Sole gate-(b) discriminator: without it the sibling's `ParentTarget` falls
/// through the shared source fallback and Teyo gains the static.
#[test]
fn teyo_plus_one_with_no_target_edits_nothing() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);

    let teyo = scenario
        .add_planeswalker_from_oracle(P0, "Teyo, Aegis Adept", "Teyo", 4, TEYO_AGIS_ADEPT)
        .with_mana_cost(parse_mtgjson_mana_cost("{2}{W}{W}"))
        .as_legendary()
        .id();
    let wall = scenario
        .add_creature(P0, "Wall of Stone", 0, 8)
        .from_oracle_text_with_keywords(&["Defender"], WALL_OF_STONE)
        .with_subtypes(vec!["Wall"])
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{R}{R}"))
        .id();
    let control = scenario
        .add_creature(P0, "Wall of Stone", 0, 8)
        .from_oracle_text_with_keywords(&["Defender"], WALL_OF_STONE)
        .with_subtypes(vec!["Wall"])
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{R}{R}"))
        .id();

    let mut runner = scenario.build();
    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner.activate(teyo, plus_one).resolve();
    flush_layers(&mut runner);

    assert_eq!(runner.state().objects[&teyo].loyalty, Some(5));
    assert!(
        runner.state().objects[&teyo].perpetual_mods.is_empty(),
        "a declined optional target must not bind Teyo as the head's target"
    );
    assert_eq!(runner.state().objects[&teyo].base_power, None);

    for &id in &[teyo, wall, control] {
        assert!(
            !has_attack_despite_defender_static(&runner, id),
            "no object may carry the declined grant's static ({id:?})"
        );
        assert!(!has_attack_despite_defender_grant(&runner, id));
    }
    for &id in &[wall, control] {
        let obj = &runner.state().objects[&id];
        assert_eq!((obj.base_power, obj.base_toughness), (Some(0), Some(8)));
        assert!(obj.perpetual_mods.is_empty());
    }
}

/// Teyo, Aegis Adept whole card: all three loyalty abilities parse into real
/// effects, none of them lowering to `Effect::Unimplemented`, and the card
/// carries no unimplemented mechanic at all (the engine's own
/// `GameObject::has_unimplemented_mechanics` authority, which also walks the
/// `[−6]` emblem's trigger body).
///
/// Discriminating: a regression in the `[+1]` perpetual grammar, the `[−2]`
/// Conjure grammar, or the `[−6]` emblem wrapper turns the corresponding
/// ability into a gap and this test names the offending effect.
#[test]
fn teyo_whole_card_loyalty_abilities_parse_without_gap() {
    fn collect_unimplemented<'a>(ability: &'a AbilityDefinition, gaps: &mut Vec<&'a Effect>) {
        if matches!(&*ability.effect, Effect::Unimplemented { .. }) {
            gaps.push(&*ability.effect);
        }
        ability
            .effect
            .for_each_nested_definition(&mut |_, inner| collect_unimplemented(inner, gaps));
        if let Some(sub) = ability.sub_ability.as_deref() {
            collect_unimplemented(sub, gaps);
        }
        if let Some(branch) = ability.else_ability.as_deref() {
            collect_unimplemented(branch, gaps);
        }
        for mode in &ability.mode_abilities {
            collect_unimplemented(mode, gaps);
        }
    }

    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let teyo = scenario
        .add_planeswalker_from_oracle(P0, "Teyo, Aegis Adept", "Teyo", 4, TEYO_AGIS_ADEPT)
        .with_mana_cost(parse_mtgjson_mana_cost("{2}{W}{W}"))
        .as_legendary()
        .id();
    let runner = scenario.build();

    let mut gaps = Vec::new();
    for amount in [1, -2, -6] {
        // Reach guard: each printed cost must exist, so no ability can vanish
        // and leave the gap scan with nothing to inspect.
        let index = loyalty_ability_index(&runner, teyo, amount);
        collect_unimplemented(&runner.state().objects[&teyo].abilities[index], &mut gaps);
    }
    assert!(
        gaps.is_empty(),
        "no Teyo loyalty ability may lower to Effect::Unimplemented, got {gaps:#?}"
    );
    assert!(
        !runner.state().objects[&teyo].has_unimplemented_mechanics(),
        "the whole printed card must be implementable; the engine reports an unimplemented part"
    );
}

/// Forgefire Automaton's upkeep trigger: the returned creature card's base
/// power becomes the Automaton's power, and the edit lands on the RETURNED card,
/// never on the source (the empty-mods assertion catches the source fallback).
///
/// Discriminating: the printed Runeclaw Bear is 2/2, so 8 can only come from the
/// rider; the Automaton's own mod list staying empty separates the returned-card
/// referent from the ability source.
///
/// Presentation: with exactly one legal return target the engine auto-selects it
/// and pushes the trigger onto the stack (`triggers.rs:40640`), so the test
/// accepts either an interactive prompt or an already-targeted stack entry and
/// reaches the same resolution.
#[test]
fn forgefire_automaton_rider_binds_the_returned_card() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::Untap);

    let automaton = scenario
        .add_creature_from_oracle(P0, "Forgefire Automaton", 8, 5, FORGEFIRE_AUTOMATON)
        .as_artifact_creature()
        .with_subtypes(vec!["Construct"])
        .with_mana_cost(parse_mtgjson_mana_cost("{7}"))
        .id();
    let bear = scenario
        .add_creature_to_graveyard(P0, "Runeclaw Bear", 2, 2)
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{G}"))
        .with_subtypes(vec!["Bear"])
        .id();

    let mut runner = scenario.build();
    flush_layers(&mut runner);

    // Reach guard: the source is the printed 8-power artifact creature.
    assert_eq!(runner.state().objects[&automaton].power, Some(8));

    runner.advance_to_upkeep();
    wait_for_automaton_trigger(&mut runner, automaton);

    if matches!(
        &runner.state().waiting_for,
        WaitingFor::TriggerTargetSelection { .. }
    ) {
        // Interactive path: the engine asked which card to return.
        let legal = match &runner.state().waiting_for {
            WaitingFor::TriggerTargetSelection {
                source_id,
                target_slots,
                selection,
                ..
            } => {
                assert_eq!(
                    *source_id,
                    Some(automaton),
                    "the upkeep trigger must be sourced from the Automaton"
                );
                target_slots[selection.current_slot].legal_targets.clone()
            }
            other => panic!("expected the Automaton's trigger target prompt, got {other:?}"),
        };
        assert!(
            legal.contains(&TargetRef::Object(bear)),
            "the graveyard Bear must be a legal return target, got {legal:?}"
        );
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(bear)),
            })
            .expect("choosing the returned creature card must be accepted");
    } else {
        // Auto-target path: the sole legal assignment was taken without asking,
        // so the trigger is already on the stack. Reach-guard both the source
        // and the auto-selected target.
        let trigger = runner
            .state()
            .stack
            .iter()
            .find(|entry| entry.source_id == automaton)
            .expect("the Automaton's upkeep trigger must be on the stack");
        let ability = trigger
            .ability()
            .expect("the Automaton's upkeep trigger must carry a resolved ability");
        assert!(
            ability
                .live_object_targets(runner.state())
                .iter()
                .any(|target| matches!(target, TargetRef::Object(id) if *id == bear)),
            "the auto-selected trigger target must be the Bear, got {:?}",
            ability.targets
        );
    }

    runner.advance_until_stack_empty();
    flush_layers(&mut runner);

    let returned = &runner.state().objects[&bear];
    assert_eq!(returned.zone, Zone::Battlefield);
    assert_eq!(
        returned.base_power,
        Some(8),
        "the returned card's base power must be the Automaton's power"
    );
    assert_eq!(returned.base_toughness, Some(2));
    assert_eq!(set_base_power_values(&runner, bear), vec![8]);

    let source = &runner.state().objects[&automaton];
    assert!(
        source.perpetual_mods.is_empty(),
        "the rider must not bind the ability source, got {:?}",
        source.perpetual_mods
    );
    assert_eq!(source.base_power, Some(8));
}

/// Argivian Welcome hostile witness (CR 608.2c): the destroy slot is declined,
/// but the chosen hand card is the rider's referent. Gate (b) must leave this
/// case alone — the `ChooseFromZone` answer fills the sibling's targets, so the
/// rider binds the chosen card instead of being suppressed or falling back.
///
/// This passes before and after gate (b); it fails if the gate loses its
/// `ability.targets.is_empty()` conjunct or the chosen-card handoff regresses.
#[test]
fn argivian_welcome_chosen_card_rider_ignores_declined_destroy_slot() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);

    let welcome = scenario
        .add_spell_to_hand_from_oracle(P0, "Argivian Welcome", true, ARGIVIAN_WELCOME)
        .with_mana_cost(parse_mtgjson_mana_cost("{W}{U}"))
        .id();
    let chosen = scenario
        .add_creature_to_hand(P0, "Runeclaw Bear", 2, 2)
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{G}"))
        .with_subtypes(vec!["Bear"])
        .id();
    let boars = scenario
        .add_creature(P1, "Durkwood Boars", 4, 4)
        .with_mana_cost(parse_mtgjson_mana_cost("{4}{G}"))
        .with_subtypes(vec!["Boar"])
        .id();
    // {W} + {U}
    scenario.with_mana_pool(P0, mana(ManaType::White, 1));
    scenario.with_mana_pool(P0, mana(ManaType::Blue, 1));

    let mut runner = scenario.build();

    // The optional destroy slot is declined (no target declared), so the spell
    // pauses at the ChooseFromZone prompt after the destroy does nothing.
    let outcome = runner.cast(welcome).resolve();

    let offered = match outcome.final_waiting_for() {
        WaitingFor::ChooseFromZoneChoice { cards, .. } => cards.clone(),
        other => panic!("expected the ChooseFromZone prompt, got {other:?}"),
    };
    assert!(
        offered.contains(&chosen),
        "the hand Bear must be offered by the choose, got {offered:?}"
    );
    // Reach guard: the declined destroy really did nothing.
    assert_eq!(runner.state().objects[&boars].zone, Zone::Battlefield);
    assert_eq!(runner.state().objects[&boars].damage_marked, 0);

    runner
        .act(GameAction::SelectCards {
            cards: vec![chosen],
        })
        .expect("choosing the offered hand card must be accepted");
    runner.advance_until_stack_empty();
    flush_layers(&mut runner);

    let recipient = &runner.state().objects[&chosen];
    assert_eq!(recipient.zone, Zone::Hand);
    assert!(
        recipient.perpetual_mods.iter().any(|modification| matches!(
            modification,
            PerpetualModification::GrantKeywords { keywords } if keywords.contains(&Keyword::Flash)
        )),
        "the chosen card must receive the Flash grant, got {:?}",
        recipient.perpetual_mods
    );
    assert!(
        recipient.keywords.contains(&Keyword::Flash),
        "the granted Flash must be installed on the chosen card"
    );

    let spell = &runner.state().objects[&welcome];
    assert_eq!(spell.zone, Zone::Graveyard);
    assert!(
        spell.perpetual_mods.is_empty(),
        "the spell itself must not receive the rider"
    );
    assert!(
        runner.state().objects[&boars].perpetual_mods.is_empty(),
        "the declined destroy target must not receive the rider"
    );
    assert_eq!(runner.state().objects[&boars].zone, Zone::Battlefield);
}
