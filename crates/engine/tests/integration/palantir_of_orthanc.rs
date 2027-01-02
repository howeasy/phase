//! Palantír of Orthanc — CR 608.2c tracked mill set, CR 119.3 life loss, and
//! the opponent-controlled optional draw branch.

use engine::game::object_reads::Reader;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::types::ability::TargetRef;
use engine::types::actions::GameAction;
use engine::types::counter::CounterType;
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::mana::{parse_mtgjson_mana_cost, ManaCost};
use engine::types::phase::Phase;
use engine::types::zones::Zone;

const PALANTIR: &str = "At the beginning of your end step, put an influence counter on Palantír of Orthanc and scry 2. Then target opponent may have you draw a card. If that player doesn't, you mill X cards, where X is the number of influence counters on Palantír of Orthanc, and that player loses life equal to the total mana value of those cards.";
const REST_IN_PEACE: &str = "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.";
const LEYLINE_OF_THE_VOID: &str = "If this card is in your opening hand, you may begin the game with it on the battlefield.\nIf a card would be put into an opponent's graveyard from anywhere, exile it instead.";

fn setup<const N: usize>(
    preexisting_influence: u32,
    mut library_mana_values: [u32; N],
) -> (GameScenario, ObjectId, [ObjectId; N]) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PostCombatMain);
    let palantir = scenario
        .add_artifact_from_oracle(P0, "Palantír of Orthanc", PALANTIR)
        // The source's printed mana value must not join the sum.
        .with_mana_cost(ManaCost::generic(3))
        .id();
    scenario.with_counter(
        palantir,
        CounterType::Generic("influence".to_string()),
        preexisting_influence,
    );
    // `add_spell_to_library_top` inserts each card at index zero. Iterate the
    // fixture in reverse so callers can state the intended library top first.
    library_mana_values.reverse();
    let mut cards =
        library_mana_values.map(|mana_value| add_library_card(&mut scenario, mana_value));
    cards.reverse();
    (scenario, palantir, cards)
}

fn add_library_card(scenario: &mut GameScenario, mana_value: u32) -> ObjectId {
    scenario
        .add_spell_to_library_top(P0, "Library Card", false)
        .with_mana_cost(ManaCost::generic(mana_value))
        .id()
}

/// The targeted opponent's answer to "may have you draw a card".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Offer {
    Accept,
    Decline,
}

fn resolve_end_step(runner: &mut GameRunner, offer: Offer) {
    assert_eq!(
        end_step(runner, offer, "Palantír end step", None),
        Prompts::default(),
        "no replacement effects on this board"
    );
}

/// The CR 616.1/CR 101.4c replacement prompts answered while resolving.
#[derive(Debug, Default, PartialEq, Eq)]
struct Prompts {
    orders: usize,
    choices: usize,
}

/// Resolve the printed trigger through the targeted opponent's actual choice.
/// Returns the replacement-ordering and replacement-choice prompts answered.
fn end_step(
    runner: &mut GameRunner,
    offer: Offer,
    case: &str,
    mut scry: Option<[ObjectId; 2]>,
) -> Prompts {
    let mut offered = false;
    let mut prompts = Prompts::default();
    runner.advance_to_end_step();
    for _ in 0..128 {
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
                let choice = target_slots[selection.current_slot]
                    .legal_targets
                    .iter()
                    .find(|target| **target == TargetRef::Player(P1))
                    .cloned();
                runner
                    .act(GameAction::ChooseTarget { target: choice })
                    .expect("choose Palantir's target opponent");
            }
            WaitingFor::ScryChoice { player, cards } => {
                if let Some(expected) = scry.take() {
                    assert_eq!(player, P0, "{case}: wrong scry player");
                    assert_eq!(cards, expected, "{case}: wrong scry cards");
                }
                runner
                    .act(GameAction::SelectCards { cards })
                    .expect("keep the scryed cards on top");
            }
            WaitingFor::ReplacementDecisionOrder { player, objects } => {
                assert_eq!(player, P0, "{case}: wrong replacement-order player");
                assert_eq!(objects.len(), 2, "{case}: both milled cards offered");
                prompts.orders += 1;
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![objects[1]],
                    })
                    .expect("choose the second milled card's decision first");
            }
            WaitingFor::ReplacementChoice {
                player,
                candidate_count,
                ..
            } => {
                assert_eq!(player, P0, "{case}: wrong replacement-choice player");
                assert_eq!(
                    candidate_count, 2,
                    "{case}: both exile replacements offered"
                );
                prompts.choices += 1;
                runner
                    .act(GameAction::ChooseReplacement { index: 0 })
                    .expect("answer Palantír's mill replacement choice");
            }
            WaitingFor::OptionalEffectChoice { player, .. } => {
                assert!(scry.is_none(), "{case}: missing scry of the top two cards");
                assert_eq!(player, P1, "{case}: wrong draw-choice player");
                offered = true;
                runner
                    .act(GameAction::DecideOptionalEffect {
                        accept: offer == Offer::Accept,
                    })
                    .expect("answer Palantir's draw choice");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() {
                    assert!(offered, "{case}: the opponent must be offered the draw");
                    assert!(
                        runner.state().resolving_stack_entry.is_none(),
                        "{case}: unfinished"
                    );
                    return prompts;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Palantir resolves");
            }
            other => panic!("{case}: unexpected resolution prompt {other:?}"),
        }
    }
    panic!("{case}: the end-step trigger did not finish");
}

fn influence(runner: &GameRunner, palantir: ObjectId) -> u32 {
    runner.state().objects[&palantir]
        .counters(Reader::Outside)
        .get(&CounterType::Generic("influence".to_string()))
        .copied()
        .unwrap_or(0)
}

fn assert_zone(runner: &GameRunner, cards: &[ObjectId], zone: Zone) {
    for card in cards {
        assert_eq!(runner.state().objects[card].zone, zone, "{card:?}");
    }
}

fn hand_count(runner: &GameRunner) -> usize {
    runner.state().players[P0.0 as usize].hand.len()
}

#[test]
fn decline_mills_influence_count_and_loses_exact_mana_value_sum() {
    for (case, counters, mana_values, life_lost, zone, milled, orders, choices) in [
        (
            "three of four",
            2,
            &[2, 5, 1, 9][..],
            8,
            Zone::Graveyard,
            3,
            0,
            0,
        ),
        ("scried card stays", 0, &[5, 7], 5, Zone::Graveyard, 1, 0, 0),
        ("short library", 4, &[4, 7], 11, Zone::Graveyard, 2, 0, 0),
        ("empty library", 0, &[], 0, Zone::Graveyard, 0, 0, 0),
        (
            "Rest in Peace and Leyline of the Void",
            0,
            &[5, 7],
            5,
            Zone::Exile,
            1,
            0,
            1,
        ),
        (
            "Rest in Peace and Leyline of the Void, X = 2",
            1,
            &[5, 7, 9],
            12,
            Zone::Exile,
            2,
            1,
            2,
        ),
    ] {
        let (mut scenario, palantir, []) = setup(counters, []);
        let cards: Vec<_> = mana_values
            .iter()
            .rev()
            .map(|&mana_value| add_library_card(&mut scenario, mana_value))
            .collect();
        if zone == Zone::Exile {
            scenario
                .add_enchantment_from_oracle(P1, "Rest in Peace", REST_IN_PEACE)
                .with_mana_cost(parse_mtgjson_mana_cost("{1}{W}"));
            scenario
                .add_enchantment_from_oracle(P1, "Leyline of the Void", LEYLINE_OF_THE_VOID)
                .with_mana_cost(parse_mtgjson_mana_cost("{2}{B}{B}"));
        }
        let mut runner = scenario.build();
        let before = [runner.life(P0), runner.life(P1)];
        let scry = cards.last_chunk::<2>().map(|&[next, top]| [top, next]);
        let prompts = end_step(&mut runner, Offer::Decline, case, scry);
        assert_eq!(
            prompts,
            Prompts { orders, choices },
            "{case}: CR 616.1 replacement prompts"
        );

        assert_eq!(
            influence(&runner, palantir),
            counters + 1,
            "{case}: counters"
        );
        // CR 701.17c: the effect still finds a milled card in the public zone it went to.
        for (index, card) in cards.into_iter().rev().enumerate() {
            let expected = if index < milled { zone } else { Zone::Library };
            assert_eq!(
                runner.state().objects[&card].zone,
                expected,
                "{case}: {card:?}"
            );
        }
        let graveyard = &runner.state().players[P0.0 as usize].graveyard;
        let graveyard_count = if zone == Zone::Graveyard { milled } else { 0 };
        assert_eq!(graveyard.len(), graveyard_count, "{case}: graveyard count");
        assert_eq!(hand_count(&runner), 0, "{case}: no draw");
        assert_eq!(runner.life(P0), before[0], "{case}: controller life");
        assert_eq!(before[1] - runner.life(P1), life_lost, "{case}: life lost");
    }
}

#[test]
fn accept_draws_one_and_skips_mill_and_life_loss() {
    let (scenario, palantir, [two, five, one, nine]) = setup(2, [2, 5, 1, 9]);
    let mut runner = scenario.build();
    let before = [runner.life(P0), runner.life(P1)];
    resolve_end_step(&mut runner, Offer::Accept);
    assert_eq!(influence(&runner, palantir), 3);
    assert_zone(&runner, &[two], Zone::Hand);
    assert_zone(&runner, &[five, one, nine], Zone::Library);
    assert_eq!(hand_count(&runner), 1);
    assert_eq!([runner.life(P0), runner.life(P1)], before);
}

#[test]
fn second_end_step_counts_only_its_own_two_milled_cards() {
    let (mut scenario, palantir, [six, one, four, seven, nine]) = setup(0, [6, 1, 4, 7, 9]);
    // CR 704.5a: even an overcount must leave P1 alive for both resolutions.
    let life_before = 30;
    scenario.with_life(P1, life_before);
    scenario.add_spell_to_library_top(P1, "Opponent Draw", false);
    let mut runner = scenario.build();
    let turn = runner.state().turn_number;
    resolve_end_step(&mut runner, Offer::Decline);
    let after_first = runner.life(P1);
    assert_eq!(influence(&runner, palantir), 1);
    assert_zone(&runner, &[six], Zone::Graveyard);
    assert_zone(&runner, &[one, four, seven, nine], Zone::Library);

    // CR 117.4 + CR 504.1: actual turn progression, including both normal draws.
    for _ in 0..64 {
        let state = runner.state();
        if state.active_player == P0 && state.phase == Phase::PreCombatMain {
            break;
        }
        match state.waiting_for {
            WaitingFor::Priority { .. } => runner.act(GameAction::PassPriority),
            WaitingFor::DeclareAttackers { .. } => runner.declare_attackers(&[]),
            ref other => panic!("unexpected prompt between end steps: {other:?}"),
        }
        .expect("advance to the next P0 turn");
    }
    assert_eq!(runner.state().active_player, P0);
    assert_eq!(runner.state().phase, Phase::PreCombatMain);
    assert_eq!(runner.state().turn_number, turn + 2);
    assert_zone(&runner, &[one], Zone::Hand);

    resolve_end_step(&mut runner, Offer::Decline);
    assert_eq!(influence(&runner, palantir), 2);
    assert_zone(&runner, &[six, four, seven], Zone::Graveyard);
    assert_zone(&runner, &[nine], Zone::Library);
    assert_eq!(
        [life_before - after_first, after_first - runner.life(P1)],
        [6, 11]
    );
}
