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
use engine::types::mana::{ManaCost, ManaCostShard};
use engine::types::phase::Phase;
use engine::types::zones::Zone;

const PALANTIR: &str = "At the beginning of your end step, put an influence counter on Palantír of Orthanc and scry 2. Then target opponent may have you draw a card. If that player doesn't, you mill X cards, where X is the number of influence counters on Palantír of Orthanc, and that player loses life equal to the total mana value of those cards.";
const REST_IN_PEACE: &str = "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.";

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
    let mut cards = library_mana_values.map(|mana_value| {
        scenario
            .add_spell_to_library_top(P0, "Library Card", false)
            .with_mana_cost(ManaCost::generic(mana_value))
            .id()
    });
    cards.reverse();
    (scenario, palantir, cards)
}

/// Resolve the printed trigger through the targeted opponent's actual choice.
fn resolve_end_step(runner: &mut GameRunner, accept_draw: bool) {
    let mut offered = false;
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
            WaitingFor::ScryChoice { cards, .. } => {
                runner
                    .act(GameAction::SelectCards { cards })
                    .expect("keep the scryed cards on top");
            }
            WaitingFor::OptionalEffectChoice { player, .. } => {
                assert_eq!(player, P1, "the targeted opponent controls the draw choice");
                offered = true;
                runner
                    .act(GameAction::DecideOptionalEffect {
                        accept: accept_draw,
                    })
                    .expect("answer Palantir's draw choice");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() {
                    assert!(offered, "the opponent must be offered the draw");
                    assert!(runner.state().resolving_stack_entry.is_none());
                    return;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Palantir resolves");
            }
            other => panic!("unexpected Palantir resolution prompt: {other:?}"),
        }
    }
    panic!("the end-step trigger did not finish");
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
    let (scenario, palantir, [two, five, one, nine]) = setup(2, [2, 5, 1, 9]);
    let mut runner = scenario.build();
    let life_before = runner.life(P1);
    let controller_life_before = runner.life(P0);
    resolve_end_step(&mut runner, false);
    assert_eq!(influence(&runner, palantir), 3);
    assert_zone(&runner, &[two, five, one], Zone::Graveyard);
    assert_zone(&runner, &[nine], Zone::Library);
    assert_eq!(runner.life(P1), life_before - 8);
    assert_eq!(runner.life(P0), controller_life_before);
    assert_eq!(hand_count(&runner), 0);
}

#[test]
fn accept_draws_one_and_skips_mill_and_life_loss() {
    let (scenario, palantir, [two, five, one, nine]) = setup(2, [2, 5, 1, 9]);
    let mut runner = scenario.build();
    let before = [runner.life(P0), runner.life(P1)];
    resolve_end_step(&mut runner, true);
    assert_eq!(influence(&runner, palantir), 3);
    assert_zone(&runner, &[two], Zone::Hand);
    assert_zone(&runner, &[five, one, nine], Zone::Library);
    assert_eq!(hand_count(&runner), 1);
    assert_eq!([runner.life(P0), runner.life(P1)], before);
}

// CR 701.17b: a short library is milled only as far as possible.
#[test]
fn short_library_loses_only_mana_value_of_cards_actually_milled() {
    let (scenario, palantir, cards) = setup(4, [4, 7]);
    let mut runner = scenario.build();
    let life_before = runner.life(P1);
    resolve_end_step(&mut runner, false);
    assert_eq!(influence(&runner, palantir), 5);
    assert_zone(&runner, &cards, Zone::Graveyard);
    assert_eq!(runner.life(P1), life_before - 11);
}

// CR 701.17c: a replaced mill still counts the card moved to public exile.
#[test]
fn replacement_exile_counts_toward_decline() {
    let (mut scenario, palantir, [five, seven]) = setup(0, [5, 7]);
    scenario
        .add_enchantment_from_oracle(P1, "Rest in Peace", REST_IN_PEACE)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::White],
            generic: 1,
        });
    let mut runner = scenario.build();
    let life_before = runner.life(P1);
    resolve_end_step(&mut runner, false);
    assert_eq!(influence(&runner, palantir), 1);
    assert_zone(&runner, &[five], Zone::Exile);
    assert_zone(&runner, &[seven], Zone::Library);
    assert_eq!(runner.life(P1), life_before - 5);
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
    resolve_end_step(&mut runner, false);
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

    runner.advance_to_combat();
    runner.declare_attackers(&[]).expect("declare no attackers");
    resolve_end_step(&mut runner, false);
    assert_eq!(influence(&runner, palantir), 2);
    assert_zone(&runner, &[six, four, seven], Zone::Graveyard);
    assert_zone(&runner, &[nine], Zone::Library);
    assert_eq!(
        [life_before - after_first, after_first - runner.life(P1)],
        [6, 11]
    );
}

// CR 701.17a: "those cards" are the milled cards only, so a card that was
// scried and stays in the library adds nothing.
#[test]
fn scried_card_that_is_not_milled_adds_nothing() {
    let (scenario, palantir, [five, seven]) = setup(0, [5, 7]);
    let mut runner = scenario.build();
    let life_before = runner.life(P1);
    resolve_end_step(&mut runner, false);
    assert_eq!(influence(&runner, palantir), 1);
    assert_zone(&runner, &[five], Zone::Graveyard);
    assert_zone(&runner, &[seven], Zone::Library);
    assert_eq!(hand_count(&runner), 0);
    assert_eq!(runner.life(P1), life_before - 5);
}

#[test]
fn empty_library_mills_nothing_and_loses_no_life() {
    let (scenario, palantir, []) = setup(0, []);
    let mut runner = scenario.build();
    let life_before = runner.life(P1);
    resolve_end_step(&mut runner, false);
    assert_eq!(influence(&runner, palantir), 1);
    assert!(runner.state().players[P0.0 as usize].graveyard.is_empty());
    assert_eq!(runner.life(P1), life_before);
}
