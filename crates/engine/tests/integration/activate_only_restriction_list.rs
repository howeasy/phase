//! Compound "Activate only <A> and only <B> …" restriction lists (CR 602.1b +
//! CR 602.5): every listed restriction must hold for the ability to be
//! activated. Parser-only fix — the runtime already enforces each emitted
//! `ActivationRestriction` — so these are the production-path tests: legality
//! through `can_activate_ability_now`, refusal through
//! `GameAction::ActivateAbility`, and success through the activation driver.
//!
//! Also covers the "<count> creature(s) is/are blocking <source>" condition
//! leaf (CR 509.1g) through both its consumers: Grizzled Wolverine's
//! activation restriction and Rampaging Cyclops' static (CR 611.3a).

use engine::ai_support::legal_actions_full;
use engine::game::casting::can_activate_ability_now;
use engine::game::combat::AttackTarget;
use engine::game::mana_sources::activatable_mana_source_selections;
use engine::game::restrictions::ability_usage_key;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::ability::{
    AbilityDefinition, ActivationRestriction, Comparator, Effect, FilterProp, ParsedCondition,
    QuantityExpr, QuantityRef, TargetFilter, TypeFilter, TypedFilter,
};
use engine::types::actions::GameAction;
use engine::types::card_type::CoreType;
use engine::types::game_state::{CastPaymentMode, GameState, ManaChoice, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{parse_mtgjson_mana_cost, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::zones::Zone;

/// Verbatim Scryfall Oracle text.
const DEFENDERS_OF_HUMANITY: &str = "When this enchantment enters, create X 2/2 white Astartes Warrior creature tokens with vigilance.\n{X}{2}{W}, Exile this enchantment: Create X 2/2 white Astartes Warrior creature tokens with vigilance. Activate only if you control no creatures and only during your turn.";

/// Verbatim Scryfall Oracle text.
const GRIZZLED_WOLVERINE: &str = "{R}: This creature gets +2/+0 until end of turn. Activate only during the declare blockers step, only if at least one creature is blocking this creature, and only once each turn.";

/// Verbatim Scryfall Oracle text.
const RAMPAGING_CYCLOPS: &str =
    "This creature gets -2/-0 as long as two or more creatures are blocking it.";

fn add_mana(runner: &mut GameRunner, mana_type: ManaType, count: usize) {
    for _ in 0..count {
        runner.state_mut().players[0].mana_pool.add(ManaUnit::new(
            mana_type,
            ObjectId(0),
            false,
            vec![],
        ));
    }
}

fn has_unimplemented(definition: &AbilityDefinition) -> bool {
    matches!(definition.effect.as_ref(), Effect::Unimplemented { .. })
        || definition
            .sub_ability
            .as_deref()
            .is_some_and(has_unimplemented)
}

fn ability_index(state: &GameState, source: ObjectId, is_ability: fn(&Effect) -> bool) -> usize {
    state.objects[&source]
        .abilities
        .iter()
        .position(|ability| is_ability(ability.effect.as_ref()))
        .expect("activated ability present")
}

fn refuse_activation(runner: &mut GameRunner, source: ObjectId, ability_index: usize) {
    let result = runner.act(GameAction::ActivateAbility {
        source_id: source,
        ability_index,
        payment_mode: CastPaymentMode::Auto,
    });
    assert!(
        result.is_err(),
        "CR 602.5: the activation must be refused, got {result:?}"
    );
}

// ---------------------------------------------------------------------------
// Defenders of Humanity
// ---------------------------------------------------------------------------

struct DefendersBoard {
    p0_creature: bool,
    p0_turn: bool,
}

/// P0 controls Defenders and has {4}{W} floating (X = 2); P1 controls a 2/2.
fn defenders_board(board: DefendersBoard) -> (GameRunner, ObjectId, usize) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let defenders = scenario
        .add_enchantment_from_oracle(P0, "Defenders of Humanity", DEFENDERS_OF_HUMANITY)
        .id();
    scenario.add_creature(P1, "Opponent Bear", 2, 2);
    if board.p0_creature {
        scenario.add_vanilla(P0, 1, 1);
    }
    let mut runner = scenario.build();
    add_mana(&mut runner, ManaType::Colorless, 4);
    add_mana(&mut runner, ManaType::White, 1);
    if !board.p0_turn {
        let state = runner.state_mut();
        state.active_player = P1;
        state.priority_player = P0;
        state.waiting_for = WaitingFor::Priority { player: P0 };
    }
    let idx = ability_index(runner.state(), defenders, |effect| {
        matches!(effect, Effect::Token { .. })
    });
    assert_defenders_ast(runner.state(), defenders, idx);
    (runner, defenders, idx)
}

/// Reach-guard: both restrictions are on the ability and the sentence is not
/// Unimplemented, so the refusals below cannot pass on an empty restriction
/// list.
fn assert_defenders_ast(state: &GameState, defenders: ObjectId, idx: usize) {
    let ability = &state.objects[&defenders].abilities[idx];
    assert!(
        !has_unimplemented(ability),
        "the restriction sentence must not stay Unimplemented: {ability:#?}"
    );
    // CR 602.1b: activation instructions are not part of the effect.
    assert!(ability.condition.is_none());
    let restrictions = &ability.activation_restrictions;
    assert_eq!(restrictions.len(), 2, "got {restrictions:?}");
    assert!(
        restrictions.contains(&ActivationRestriction::DuringYourTurn),
        "got {restrictions:?}"
    );
    assert!(
        restrictions.iter().any(|restriction| matches!(
            restriction,
            ActivationRestriction::RequiresCondition {
                condition: Some(ParsedCondition::Not { condition })
            } if matches!(
                condition.as_ref(),
                ParsedCondition::QuantityComparison {
                    lhs: QuantityExpr::Ref {
                        qty: QuantityRef::ObjectCount {
                            filter: TargetFilter::Typed(TypedFilter { type_filters, .. }),
                        },
                    },
                    comparator: Comparator::GE,
                    rhs: QuantityExpr::Fixed { value: 1 },
                } if type_filters.as_slice() == [TypeFilter::Creature]
            )
        )),
        "'you control no creatures' gate: {restrictions:?}"
    );
}

fn astartes_tokens(state: &GameState) -> usize {
    state
        .objects
        .values()
        .filter(|obj| {
            obj.zone == Zone::Battlefield
                && obj.controller == P0
                && obj.is_token
                && obj.name == "Astartes Warrior"
        })
        .count()
}

/// CR 602.5 + CR 107.3a: on its controller's turn with no creatures (an
/// opponent's creature does not count), Defenders activates with X = 2.
#[test]
fn defenders_of_humanity_activates_on_own_turn_with_no_creatures() {
    let (mut runner, defenders, idx) = defenders_board(DefendersBoard {
        p0_creature: false,
        p0_turn: true,
    });
    assert!(can_activate_ability_now(runner.state(), P0, defenders, idx));
    let outcome = runner.activate(defenders, idx).x(2).resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "activation must complete, got {:?}",
        outcome.final_waiting_for()
    );
    assert!(runner.state().stack.is_empty());
    assert_eq!(runner.state().objects[&defenders].zone, Zone::Exile);
    // CR 111.1: X = 2 creates two tokens.
    assert_eq!(astartes_tokens(runner.state()), 2);
}

/// CR 602.5: "only during your turn" refuses activation on an opponent's turn.
#[test]
fn defenders_of_humanity_refused_during_opponents_turn() {
    let (legal, defenders, idx) = defenders_board(DefendersBoard {
        p0_creature: false,
        p0_turn: true,
    });
    assert!(can_activate_ability_now(legal.state(), P0, defenders, idx));

    let (mut runner, defenders, idx) = defenders_board(DefendersBoard {
        p0_creature: false,
        p0_turn: false,
    });
    assert!(
        !can_activate_ability_now(runner.state(), P0, defenders, idx),
        "DuringYourTurn must refuse P1's turn"
    );
    refuse_activation(&mut runner, defenders, idx);
    assert_eq!(runner.state().objects[&defenders].zone, Zone::Battlefield);
    assert_eq!(astartes_tokens(runner.state()), 0);
}

/// CR 602.5: "only if you control no creatures" refuses activation while the
/// activator controls a creature.
#[test]
fn defenders_of_humanity_refused_while_controlling_a_creature() {
    let (legal, defenders, idx) = defenders_board(DefendersBoard {
        p0_creature: false,
        p0_turn: true,
    });
    assert!(can_activate_ability_now(legal.state(), P0, defenders, idx));

    let (mut runner, defenders, idx) = defenders_board(DefendersBoard {
        p0_creature: true,
        p0_turn: true,
    });
    assert!(
        !can_activate_ability_now(runner.state(), P0, defenders, idx),
        "a creature P0 controls must refuse the activation"
    );
    refuse_activation(&mut runner, defenders, idx);
    assert_eq!(runner.state().objects[&defenders].zone, Zone::Battlefield);
    assert_eq!(astartes_tokens(runner.state()), 0);
}

// ---------------------------------------------------------------------------
// Grizzled Wolverine / Rampaging Cyclops (combat)
// ---------------------------------------------------------------------------

/// Pass priority / declare `blocks` until P0 holds priority in the declare
/// blockers step (CR 509).
fn advance_to_declare_blockers_priority(runner: &mut GameRunner, blocks: &[(ObjectId, ObjectId)]) {
    for _ in 0..20 {
        let waiting = runner.state().waiting_for.clone();
        if runner.state().phase == Phase::DeclareBlockers
            && matches!(waiting, WaitingFor::Priority { .. })
        {
            assert!(
                matches!(waiting, WaitingFor::Priority { player: P0 }),
                "the active player holds priority first, got {waiting:?}"
            );
            return;
        }
        let acted = match waiting {
            WaitingFor::Priority { .. } => runner.act(GameAction::PassPriority),
            WaitingFor::DeclareBlockers { .. } => runner.act(GameAction::DeclareBlockers {
                assignments: blocks.to_vec(),
            }),
            other => panic!("unexpected waiting state before declare blockers: {other:?}"),
        };
        acted.expect("combat advance action");
    }
    panic!("did not reach the declare blockers step");
}

struct WolverineCombat {
    runner: GameRunner,
    wolverine: ObjectId,
    idx: usize,
}

#[derive(Clone, Copy)]
enum WolverineBlock {
    /// P1's 0/4 blocks Wolverine.
    Wolverine,
    /// Nothing blocks.
    None,
    /// P1's 0/4 blocks a second P0 attacker; Wolverine is unblocked.
    OtherAttacker,
}

/// P0 attacks P1 with Wolverine (and a second attacker); P1 blocks per `block`.
/// Ends with P0 holding priority in the declare blockers step.
fn wolverine_combat(block: WolverineBlock) -> WolverineCombat {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let wolverine = scenario
        .add_creature_from_oracle(P0, "Grizzled Wolverine", 2, 2, GRIZZLED_WOLVERINE)
        .id();
    let other_attacker = scenario.add_creature(P0, "Other Attacker", 1, 1).id();
    let wall = scenario.add_creature(P1, "Opponent Wall", 0, 4).id();
    let mut runner = scenario.build();
    let idx = ability_index(runner.state(), wolverine, |effect| {
        matches!(effect, Effect::Pump { .. })
    });
    assert_wolverine_ast(runner.state(), wolverine, idx);
    runner.advance_to_combat();
    runner
        .declare_attackers(&[
            (wolverine, AttackTarget::Player(P1)),
            (other_attacker, AttackTarget::Player(P1)),
        ])
        .expect("declare attackers");
    let blocks = match block {
        WolverineBlock::Wolverine => vec![(wall, wolverine)],
        WolverineBlock::None => vec![],
        WolverineBlock::OtherAttacker => vec![(wall, other_attacker)],
    };
    advance_to_declare_blockers_priority(&mut runner, &blocks);
    // Costs are payable, so every refusal below is the restriction's.
    add_mana(&mut runner, ManaType::Red, 2);
    WolverineCombat {
        runner,
        wolverine,
        idx,
    }
}

/// Reach-guard: all three restrictions are on the ability.
fn assert_wolverine_ast(state: &GameState, wolverine: ObjectId, idx: usize) {
    let ability = &state.objects[&wolverine].abilities[idx];
    assert!(
        !has_unimplemented(ability),
        "no restriction leg may stay Unimplemented: {ability:#?}"
    );
    assert!(ability.condition.is_none());
    let restrictions = &ability.activation_restrictions;
    assert_eq!(restrictions.len(), 3, "got {restrictions:?}");
    assert!(restrictions.contains(&ActivationRestriction::OnlyOnceEachTurn));
    assert!(
        restrictions.contains(&ActivationRestriction::RequiresCondition {
            condition: Some(ParsedCondition::CurrentPhaseIs {
                phases: vec![Phase::DeclareBlockers],
            }),
        }),
        "declare blockers step gate: {restrictions:?}"
    );
    assert!(
        restrictions.iter().any(|restriction| matches!(
            restriction,
            ActivationRestriction::RequiresCondition {
                condition: Some(ParsedCondition::QuantityComparison {
                    lhs: QuantityExpr::Ref {
                        qty: QuantityRef::ObjectCount {
                            filter: TargetFilter::Typed(TypedFilter { properties, .. }),
                        },
                    },
                    comparator: Comparator::GE,
                    rhs: QuantityExpr::Fixed { value: 1 },
                }),
            } if properties.as_slice() == [FilterProp::BlockingSource]
        )),
        "blocking-source count gate: {restrictions:?}"
    );
}

/// CR 602.5 + CR 509.1g: blocked, in the declare blockers step, Wolverine
/// pumps once; the once-each-turn cadence then refuses a second activation.
#[test]
fn grizzled_wolverine_pumps_when_blocked_in_declare_blockers_step() {
    let WolverineCombat {
        mut runner,
        wolverine,
        idx,
    } = wolverine_combat(WolverineBlock::Wolverine);
    assert!(can_activate_ability_now(runner.state(), P0, wolverine, idx));
    let outcome = runner.activate(wolverine, idx).resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "activation must complete, got {:?}",
        outcome.final_waiting_for()
    );
    assert!(runner.state().stack.is_empty());
    assert_eq!(runner.state().objects[&wolverine].power, Some(4));
    assert_eq!(runner.state().phase, Phase::DeclareBlockers);
    // CR 602.5b: only once each turn.
    assert!(
        !can_activate_ability_now(runner.state(), P0, wolverine, idx),
        "the once-each-turn cadence must refuse a second activation"
    );
}

/// CR 509.1g: the blocking referent is Wolverine itself — unblocked (no blocks,
/// or a blocker on another attacker) refuses activation.
#[test]
fn grizzled_wolverine_refused_when_unblocked() {
    let legal = wolverine_combat(WolverineBlock::Wolverine);
    assert!(can_activate_ability_now(
        legal.runner.state(),
        P0,
        legal.wolverine,
        legal.idx
    ));

    for block in [WolverineBlock::None, WolverineBlock::OtherAttacker] {
        let WolverineCombat {
            mut runner,
            wolverine,
            idx,
        } = wolverine_combat(block);
        assert_eq!(runner.state().phase, Phase::DeclareBlockers);
        assert!(
            !can_activate_ability_now(runner.state(), P0, wolverine, idx),
            "an unblocked Wolverine must refuse the activation"
        );
        refuse_activation(&mut runner, wolverine, idx);
        assert_eq!(runner.state().objects[&wolverine].power, Some(2));
    }
}

/// CR 602.5 + CR 506.1: the step gate — still blocked, but in the combat
/// damage step (or before combat) the activation is refused.
#[test]
fn grizzled_wolverine_refused_outside_declare_blockers_step() {
    let WolverineCombat {
        mut runner,
        wolverine,
        idx,
    } = wolverine_combat(WolverineBlock::Wolverine);
    assert!(can_activate_ability_now(runner.state(), P0, wolverine, idx));
    runner.pass_both_players();
    let phase = runner.state().phase;
    assert!(
        matches!(phase, Phase::CombatDamage | Phase::EndCombat),
        "expected a later combat step, got {phase:?}"
    );
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player: P0 }
        ),
        "P0 must hold priority, got {:?}",
        runner.state().waiting_for
    );
    // The blocking leg still holds; only the step gate fails.
    assert!(
        runner.state().combat.as_ref().is_some_and(|combat| combat
            .blocker_to_attacker
            .values()
            .any(|attackers| attackers.contains(&wolverine))),
        "Wolverine must still be blocked"
    );
    add_mana(&mut runner, ManaType::Red, 1);
    assert!(
        !can_activate_ability_now(runner.state(), P0, wolverine, idx),
        "the declare blockers step gate must refuse {phase:?}"
    );
    refuse_activation(&mut runner, wolverine, idx);

    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let wolverine = scenario
        .add_creature_from_oracle(P0, "Grizzled Wolverine", 2, 2, GRIZZLED_WOLVERINE)
        .id();
    let mut runner = scenario.build();
    add_mana(&mut runner, ManaType::Red, 1);
    let idx = ability_index(runner.state(), wolverine, |effect| {
        matches!(effect, Effect::Pump { .. })
    });
    assert_wolverine_ast(runner.state(), wolverine, idx);
    assert!(
        !can_activate_ability_now(runner.state(), P0, wolverine, idx),
        "precombat main must refuse the activation"
    );
}

/// CR 611.3a + CR 509.1g: Rampaging Cyclops gets -2/-0 only while two or more
/// creatures block it.
#[test]
fn rampaging_cyclops_weakened_by_two_blockers() {
    for (blockers, expected_power) in [(1, 4), (2, 2)] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let cyclops = scenario
            .add_creature_from_oracle(P0, "Rampaging Cyclops", 4, 4, RAMPAGING_CYCLOPS)
            .id();
        let walls: Vec<ObjectId> = (0..blockers)
            .map(|i| {
                scenario
                    .add_creature(P1, &format!("Opponent Blocker {i}"), 1, 1)
                    .id()
            })
            .collect();
        let mut runner = scenario.build();
        assert_eq!(
            runner.state().objects[&cyclops].power,
            Some(4),
            "unblocked outside combat"
        );
        runner.advance_to_combat();
        runner
            .declare_attackers(&[(cyclops, AttackTarget::Player(P1))])
            .expect("declare attackers");
        let blocks: Vec<(ObjectId, ObjectId)> = walls.iter().map(|&w| (w, cyclops)).collect();
        advance_to_declare_blockers_priority(&mut runner, &blocks);
        assert_eq!(
            runner.state().objects[&cyclops].power,
            Some(expected_power),
            "{blockers} blocker(s)"
        );
    }
}

/// Verbatim MTGJSON Oracle text.
const CHRONATOG_TOTEM: &str = "{T}: Add {U}.\n{1}{U}: This artifact becomes a 1/2 blue Atog artifact creature until end of turn.\n{0}: This creature gets +3/+3 until end of turn. You skip your next turn. Activate only once each turn and only if this permanent is a creature.";

#[test]
fn chronatog_totem_requires_its_own_animation_and_one_unused_activation() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let totem = scenario
        .add_artifact_from_oracle(P0, "Chronatog Totem", CHRONATOG_TOTEM)
        .with_mana_cost(parse_mtgjson_mana_cost("{3}"))
        .id();
    scenario.add_vanilla(P0, 1, 1); // Another creature cannot satisfy the gate.
    let mut runner = scenario.build();
    let pump = ability_index(runner.state(), totem, |effect| {
        matches!(effect, Effect::Pump { .. })
    });
    let printed = &runner.state().objects[&totem];
    assert_eq!(printed.base_card_types.core_types, [CoreType::Artifact]);
    assert!(printed.base_card_types.subtypes.is_empty());
    assert_eq!((printed.base_power, printed.base_toughness), (None, None));
    let key = ability_usage_key(runner.state(), totem, pump).expect("printed pump slot");
    let snapshot = |state: &GameState| {
        let object = &state.objects[&totem];
        (
            state.players[0].mana_pool.total(),
            object.tapped,
            object.zone,
            state
                .activated_abilities_this_turn
                .get(&key)
                .copied()
                .unwrap_or(0),
            state
                .activated_abilities_this_game
                .get(&key)
                .copied()
                .unwrap_or(0),
            state.stack.len(),
            state.pending_cast.is_some(),
            state.waiting_for.variant_name(),
        )
    };
    let refuse = |runner: &mut GameRunner| {
        let before = snapshot(runner.state());
        assert!(!can_activate_ability_now(runner.state(), P0, totem, pump));
        refuse_activation(runner, totem, pump);
        assert_eq!(snapshot(runner.state()), before);
    };
    add_mana(&mut runner, ManaType::Colorless, 1);
    runner.activate(totem, 0).resolve();
    assert_eq!(
        runner.state().players[0]
            .mana_pool
            .count_color(ManaType::Blue),
        1
    );
    refuse(&mut runner);
    let ability = &runner.state().objects[&totem].abilities[pump];
    assert!(!has_unimplemented(ability) && ability.condition.is_none());
    assert_eq!(
        ability.activation_restrictions,
        [
            ActivationRestriction::RequiresCondition {
                condition: Some(ParsedCondition::SourceIsCreature),
            },
            ActivationRestriction::OnlyOnceEachTurn,
        ],
    );

    runner.activate(totem, 1).resolve();
    let animated = &runner.state().objects[&totem];
    assert!(animated.card_types.core_types.contains(&CoreType::Creature));
    assert_eq!((animated.power, animated.toughness), (Some(1), Some(2)));
    assert_eq!(runner.state().players[0].mana_pool.total(), 0);
    assert!(can_activate_ability_now(runner.state(), P0, totem, pump));
    runner
        .act(GameAction::ActivateAbility {
            source_id: totem,
            ability_index: pump,
            payment_mode: CastPaymentMode::Auto,
        })
        .unwrap();
    assert_eq!(runner.state().stack.len(), 1);
    refuse(&mut runner);
    runner.advance_until_stack_empty();
    let powered = &runner.state().objects[&totem];
    assert_eq!((powered.power, powered.toughness), (Some(4), Some(5)));
    assert_eq!(runner.state().turns_to_skip.as_slice(), &[1, 0]);
    assert_eq!(
        runner.state().activated_abilities_this_turn.get(&key),
        Some(&1)
    );
    assert_eq!(
        runner.state().activated_abilities_this_game.get(&key),
        Some(&1)
    );
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    ));
    refuse(&mut runner);
}

/// Verbatim MTGJSON Oracle text.
const FLYWHEEL_RACER: &str = "Vigilance\n{T}: Add one mana of any color. Activate only if this permanent is a creature.\nCrew 1 (Tap any number of creatures you control with total power 1 or more: This Vehicle becomes an artifact creature until end of turn.)";
const OPT: &str = "Scry 1. (Look at the top card of your library. You may put that card on the bottom.)\nDraw a card.";

#[test]
fn flywheel_racer_requires_live_creature_type_at_priority_and_during_payment() {
    for mode in [CastPaymentMode::Auto, CastPaymentMode::Manual] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let racer = scenario
            .add_creature(P0, "Flywheel Racer", 3, 2)
            .as_artifact()
            .with_subtypes(vec!["Vehicle"])
            .with_mana_cost(parse_mtgjson_mana_cost("{2}"))
            .from_oracle_text_with_keywords(&["Vigilance", "Crew"], FLYWHEEL_RACER)
            .id();
        let pilot = scenario.add_vanilla(P0, 1, 1);
        let opt = scenario
            .add_spell_to_hand_from_oracle(P0, "Opt", true, OPT)
            .with_mana_cost(parse_mtgjson_mana_cost("{U}"))
            .id();
        let uncrewed = scenario.build();
        let printed = &uncrewed.state().objects[&racer];
        assert_eq!(printed.base_card_types.core_types, [CoreType::Artifact]);
        assert_eq!(printed.base_card_types.subtypes, ["Vehicle"]);
        assert_eq!(
            (printed.base_power, printed.base_toughness),
            (Some(3), Some(2))
        );
        assert_eq!(
            uncrewed.state().objects[&opt].base_card_types.core_types,
            [CoreType::Instant]
        );
        let tap = ability_index(uncrewed.state(), racer, |effect| {
            matches!(effect, Effect::Mana { .. })
        });
        let key = ability_usage_key(uncrewed.state(), racer, tap).expect("printed mana slot");
        let cast_opt = |runner: &mut GameRunner| {
            // Leave a legal payment path even if Racer cannot activate.
            add_mana(runner, ManaType::Blue, 1);
            let card_id = runner.state().objects[&opt].card_id;
            runner
                .act(GameAction::CastSpell {
                    object_id: opt,
                    card_id,
                    targets: vec![],
                    payment_mode: CastPaymentMode::Manual,
                })
                .unwrap();
            assert!(matches!(
                runner.state().waiting_for,
                WaitingFor::ManaPayment { player: P0, .. }
            ));
        };
        let direct = GameAction::ActivateAbility {
            source_id: racer,
            ability_index: tap,
            payment_mode: CastPaymentMode::Auto,
        };
        let offered = |runner: &GameRunner| {
            let (flat, _, grouped) = legal_actions_full(runner.state());
            flat.iter()
                .chain(grouped.get(&racer).into_iter().flatten())
                .any(|action| {
                    matches!(
                        action,
                        GameAction::ActivateAbility { source_id, ability_index, payment_mode: _ }
                            if *source_id == racer && *ability_index == tap
                    ) || matches!(
                        action,
                        GameAction::ActivateManaSource { selection } if selection.source.object_id == racer
                    )
                })
        };
        let snapshot = |state: &GameState| {
            (
                state.objects[&racer].tapped,
                state.objects[&racer].zone,
                state.players[0].mana_pool.total(),
                state
                    .activated_abilities_this_turn
                    .get(&key)
                    .copied()
                    .unwrap_or(0),
                state
                    .activated_abilities_this_game
                    .get(&key)
                    .copied()
                    .unwrap_or(0),
                state.stack.len(),
                state.pending_cast.is_some(),
                state.waiting_for.variant_name(),
            )
        };
        let mut crewed = GameRunner::from_state(uncrewed.state().clone());
        crewed
            .act(GameAction::CrewVehicle {
                vehicle_id: racer,
                creature_ids: vec![],
            })
            .unwrap();
        crewed
            .act(GameAction::CrewVehicle {
                vehicle_id: racer,
                creature_ids: vec![pilot],
            })
            .unwrap();
        crewed.advance_until_stack_empty();
        assert!(crewed.state().objects[&racer]
            .card_types
            .core_types
            .contains(&CoreType::Creature));
        let exact = activatable_mana_source_selections(crewed.state(), P0)
            .into_iter()
            .find(|selection| selection.source.object_id == racer)
            .map(|selection| GameAction::ActivateManaSource { selection })
            .expect("crewed mana source offers its exact capability");
        if mode == CastPaymentMode::Manual {
            cast_opt(&mut crewed);
        }
        assert!(offered(&crewed));
        let activation = if mode == CastPaymentMode::Manual {
            direct.clone()
        } else {
            exact.clone()
        };
        crewed.act(activation).unwrap();
        assert!(matches!(
            crewed.state().waiting_for,
            WaitingFor::ChooseManaColor { .. }
        ));
        crewed
            .act(GameAction::ChooseManaColor {
                choice: ManaChoice::SingleColor(ManaType::Blue),
                count: 1,
            })
            .unwrap();
        if mode == CastPaymentMode::Manual {
            assert!(matches!(
                crewed.state().waiting_for,
                WaitingFor::ManaPayment { player: P0, .. }
            ));
            crewed.act(GameAction::PassPriority).unwrap();
            assert_eq!(crewed.state().objects[&opt].zone, Zone::Stack);
            assert_eq!(crewed.state().stack.len(), 1);
        } else {
            assert!(crewed.state().stack.is_empty());
        }
        assert!(matches!(
            crewed.state().waiting_for,
            WaitingFor::Priority { .. }
        ));
        assert!(crewed.state().objects[&racer].tapped);
        assert_eq!(
            crewed.state().players[0]
                .mana_pool
                .count_color(ManaType::Blue),
            1
        );

        let mut uncrewed = uncrewed;
        if mode == CastPaymentMode::Manual {
            cast_opt(&mut uncrewed);
        }
        assert!(
            !offered(&uncrewed),
            "an unrelated crew member is not the source"
        );
        let before = snapshot(uncrewed.state());
        assert!(uncrewed.act(direct).is_err(), "uncrewed Racer activated");
        assert_eq!(snapshot(uncrewed.state()), before);
        if mode == CastPaymentMode::Auto {
            assert!(
                uncrewed.act(exact).is_err(),
                "uncrewed Racer accepted a stale capability"
            );
            assert_eq!(snapshot(uncrewed.state()), before);
        }
        let ability = &uncrewed.state().objects[&racer].abilities[tap];
        assert!(!has_unimplemented(ability) && ability.condition.is_none());
        assert_eq!(
            ability.activation_restrictions,
            [ActivationRestriction::RequiresCondition {
                condition: Some(ParsedCondition::SourceIsCreature),
            }]
        );
    }
}
