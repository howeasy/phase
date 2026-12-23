//! Ticket 468: Mana Drain through the real cast pipeline.
//!
//! CR 202.3e: a spell's mana value includes its chosen X while it is on the stack.
//! CR 608.2h: a countered spell's information is its last known information.
//! CR 505.1: both the precombat and the postcombat main phase are main phases, so
//! "your next main phase" is whichever of them comes first.

use std::io::BufReader;
use std::sync::Arc;

use crate::support::shared_card_db;
use engine::database::card_db::CardDatabase;
use engine::game::replay::{ReplayError, ReplayPlayer};
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::actions::{AlternativeCastDecision, GameAction};
use engine::types::events::GameEvent;
use engine::types::format::FormatConfig;
use engine::types::game_state::{CastingVariant, GameState, PersistedGameState, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::replay::ReplayLog;
use engine::types::zones::Zone;
use flate2::read::GzDecoder;

const MANA_DRAIN: &str = "Counter target spell. At the beginning of your next main phase, add an amount of {C} equal to that spell's mana value.";
const SCATTERING_STROKE: &str = "Counter target spell. Clash with an opponent. If you win, at the beginning of your next main phase, you may add an amount of {C} equal to that spell's mana value. (Each clashing player reveals the top card of their library, then puts that card on their choice of the top or bottom. A player wins if their card had a greater mana value.)";
const MANA_SCULPT: &str = "Counter target spell. If you control a Wizard, add an amount of {C} equal to the amount of mana spent to cast that spell at the beginning of your next main phase.";
const ABRUPT_DECAY: &str =
    "This spell can't be countered.\nDestroy target nonland permanent with mana value 3 or less.";
const RELENTLESS_ASSAULT: &str = "Untap all creatures that attacked this turn. After this main phase, there is an additional combat phase followed by an additional main phase.";
const OVERWHELMING_INTELLECT: &str =
    "Counter target creature spell. Draw cards equal to that spell's mana value.";
const DIG_THROUGH_TIME: &str = "Delve (Each card you exile from your graveyard while casting this spell pays for {1}.)\nLook at the top seven cards of your library. Put two of them into your hand and the rest on the bottom of your library in any order.";
/// {X}{2}{U} instant.
const STROKE_OF_GENIUS: &str = "Target player draws X cards.";
/// {3}{U} instant, mana value 4.
const INSPIRATION: &str = "Target player draws two cards.";

/// Printed by the writer: the action that resolved main's Mana Drain.
const DRAIN_INSTALL_SEQ: u32 = 54;
/// Main's live game at the end of the Arcane Denial recording: turn, phase,
/// hand sizes and both graveyards.
const DENIAL_END: (u32, Phase, [usize; 2], [&str; 1], [&str; 1]) =
    (7, Phase::Upkeep, [6, 6], ["Arcane Denial"], ["Sol Ring"]);

#[derive(Clone, Copy)]
enum Target {
    Normal,
    X(u32),
}

fn units(color: ManaType, n: usize) -> Vec<ManaUnit> {
    (0..n)
        .map(|_| ManaUnit::new(color, ObjectId(0), false, vec![]))
        .collect()
}

/// (turns after the cast, main phase, {C} in P0's pool once the stack is empty)
type Observed = Vec<(u32, Phase, usize)>;

fn pass(runner: &mut GameRunner) {
    runner.act(GameAction::PassPriority).expect("pass priority");
}

/// CR 505.1 + CR 505.1a: advance to P0's next main, including an added main.
fn advance_to_next_main(runner: &mut GameRunner) {
    for _ in 0..150 {
        let action = match runner.state().waiting_for {
            WaitingFor::Priority { .. } => GameAction::PassPriority,
            WaitingFor::DeclareAttackers { .. } => GameAction::DeclareAttackers {
                attacks: vec![],
                bands: vec![],
            },
            // CR 903.9a: a countered commander may return to the command zone.
            WaitingFor::CommanderZoneChoice { .. } => {
                GameAction::DecideOptionalEffect { accept: true }
            }
            ref prompt => panic!("unexpected prompt {prompt:?}"),
        };
        let result = runner
            .act(action)
            .expect("advance toward the next main phase");
        let state = runner.state();
        if state.active_player == P0
            && matches!(state.phase, Phase::PreCombatMain | Phase::PostCombatMain)
            && result.events.iter().any(
                |event| matches!(event, GameEvent::PhaseChanged { phase } if *phase == state.phase),
            )
        {
            return;
        }
    }
    panic!("did not reach P0's next main phase");
}

fn colorless(runner: &GameRunner) -> usize {
    runner.state().players[0]
        .mana_pool
        .count_color(ManaType::Colorless)
}

fn assert_priority_and_empty_stack(runner: &GameRunner) {
    assert!(runner.state().stack.is_empty(), "stack must finish");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "unexpected prompt {:?}",
        runner.state().waiting_for
    );
}

fn sample_next_main(runner: &mut GameRunner, start_turn: u32) -> (u32, Phase, usize) {
    advance_to_next_main(runner);
    let now = (runner.state().turn_number, runner.state().phase);
    runner.advance_until_stack_empty();
    assert_priority_and_empty_stack(runner);
    assert_eq!(
        (runner.state().turn_number, runner.state().phase),
        now,
        "resolving the stack must not leave the main phase",
    );
    (now.0 - start_turn, now.1, colorless(runner))
}

/// Walk forward through the game and sample P0's next three main phases.
fn sample_main_phases(runner: &mut GameRunner) -> Observed {
    let start_turn = runner.state().turn_number;
    (0..3)
        .map(|_| sample_next_main(runner, start_turn))
        .collect()
}

fn board(phase: Phase) -> GameScenario {
    let mut scenario = GameScenario::new();
    scenario.at_phase(phase);
    for _ in 0..12 {
        scenario.add_card_to_library_top(P0, "Island");
        scenario.add_card_to_library_top(P1, "Island");
    }
    scenario
}

fn counterspell(scenario: &mut GameScenario, name: &str, oracle: &str, generic: u32) -> ObjectId {
    let id = scenario
        .add_spell_to_hand_from_oracle(P0, name, true, oracle)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Blue; 2],
            generic,
        })
        .id();
    scenario.with_mana_pool(P0, units(ManaType::Blue, 2 + generic as usize));
    id
}

fn target_spell(scenario: &mut GameScenario, target: Target) -> ObjectId {
    let (name, text, cost, mana) = match target {
        Target::Normal => ("Inspiration", INSPIRATION, vec![ManaCostShard::Blue], 4),
        Target::X(x) => (
            "Stroke of Genius",
            STROKE_OF_GENIUS,
            vec![ManaCostShard::X, ManaCostShard::Blue],
            x + 3,
        ),
    };
    let id = scenario
        .add_spell_to_hand_from_oracle(P1, name, true, text)
        .with_mana_cost(ManaCost::Cost {
            shards: cost,
            generic: if matches!(target, Target::Normal) {
                3
            } else {
                2
            },
        })
        .id();
    scenario.with_mana_pool(P1, units(ManaType::Blue, mana as usize));
    id
}

fn cast_target(runner: &mut GameRunner, spell: ObjectId, target: Target) {
    pass(runner);
    let cast = runner.cast(spell).target_player(P1);
    let (committed, expected_mv) = match target {
        Target::Normal => (cast.commit(), 4),
        Target::X(x) => (cast.x(x).commit(), x + 3),
    };
    // CR 202.3e: check that X was chosen and counted on the stack.
    assert_eq!(
        committed.state().objects[&spell].spell_mana_value(),
        expected_mv
    );
    pass(runner); // P1 passes back to P0 to respond.
}

fn resolve_counter(runner: &mut GameRunner, counter: ObjectId, spell: ObjectId) {
    let outcome = runner.cast(counter).target_object(spell).resolve();
    // CR 701.6a: the countered spell did not resolve.
    outcome.assert_zone(&[spell, counter], Zone::Graveyard);
    assert_priority_and_empty_stack(runner);
}

fn drain(phase: Phase, target: Target) -> GameRunner {
    let mut scenario = board(phase);
    let spell = target_spell(&mut scenario, target);
    let counter = counterspell(&mut scenario, "Mana Drain", MANA_DRAIN, 0);
    let mut runner = scenario.build();
    cast_target(&mut runner, spell, target);
    resolve_counter(&mut runner, counter, spell);
    assert_eq!(runner.state().delayed_triggers.len(), 1);
    runner
}

fn counter_and_sample(phase: Phase, target: Target) -> Observed {
    sample_main_phases(&mut drain(phase, target))
}

#[test]
fn normal_spell_countered_in_upkeep_pays_in_that_turns_precombat_main() {
    assert_eq!(
        counter_and_sample(Phase::Upkeep, Target::Normal),
        vec![
            (0, Phase::PreCombatMain, 4),
            (0, Phase::PostCombatMain, 0),
            (2, Phase::PreCombatMain, 0),
        ]
    );
}

#[test]
fn x_spell_countered_in_upkeep_counts_the_chosen_x() {
    assert_eq!(
        counter_and_sample(Phase::Upkeep, Target::X(3)),
        vec![
            (0, Phase::PreCombatMain, 6),
            (0, Phase::PostCombatMain, 0),
            (2, Phase::PreCombatMain, 0),
        ]
    );
}

#[test]
fn cast_in_own_precombat_main_pays_in_that_turns_postcombat_main() {
    assert_eq!(
        counter_and_sample(Phase::PreCombatMain, Target::Normal),
        vec![
            (0, Phase::PostCombatMain, 4),
            (2, Phase::PreCombatMain, 0),
            (2, Phase::PostCombatMain, 0),
        ]
    );
}

#[test]
fn cast_in_own_combat_pays_in_that_turns_postcombat_main() {
    assert_eq!(
        counter_and_sample(Phase::BeginCombat, Target::Normal),
        vec![
            (0, Phase::PostCombatMain, 4),
            (2, Phase::PreCombatMain, 0),
            (2, Phase::PostCombatMain, 0),
        ]
    );
}

#[test]
fn cast_in_own_postcombat_main_pays_in_next_turns_precombat_main() {
    assert_eq!(
        counter_and_sample(Phase::PostCombatMain, Target::Normal),
        vec![
            (2, Phase::PreCombatMain, 4),
            (2, Phase::PostCombatMain, 0),
            (4, Phase::PreCombatMain, 0),
        ]
    );
}

#[test]
fn countered_split_spell_refunds_only_the_cast_half() {
    let db = shared_card_db().expect("card fixture");
    let mut scenario = board(Phase::Upkeep);
    let ice = scenario.add_real_card(P1, "Fire // Ice", Zone::Hand, db);
    let bear = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let counter = counterspell(&mut scenario, "Mana Drain", MANA_DRAIN, 0);
    scenario.with_mana_pool(P1, units(ManaType::Blue, 2));
    let mut runner = scenario.build();
    pass(&mut runner);
    let paid = runner
        .cast(ice)
        .modal_face(true)
        .target_object(bear)
        .commit();
    // CR 202.3d + CR 709.4b: Ice has value 2 on the stack, and 4 in the graveyard.
    assert_eq!(paid.state().objects[&ice].spell_mana_value(), 2);
    pass(&mut runner);
    resolve_counter(&mut runner, counter, ice);
    assert_eq!(runner.state().objects[&ice].effective_mana_value(), 4);
    assert_eq!(runner.state().delayed_triggers.len(), 1);
    let start_turn = runner.state().turn_number;
    assert_eq!(
        sample_next_main(&mut runner, start_turn),
        (0, Phase::PreCombatMain, 2)
    );
}

#[test]
fn legal_but_uncounterable_spell_still_refunds_at_the_next_main() {
    let mut scenario = board(Phase::PreCombatMain);
    let bear = scenario
        .add_creature(P0, "Grizzly Bears", 2, 2)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Green],
            generic: 1,
        })
        .id();
    let decay = scenario
        .add_spell_to_hand_from_oracle(P1, "Abrupt Decay", true, ABRUPT_DECAY)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Black, ManaCostShard::Green],
            generic: 0,
        })
        .id();
    let counter = counterspell(&mut scenario, "Mana Drain", MANA_DRAIN, 0);
    let mut mana = units(ManaType::Black, 1);
    mana.extend(units(ManaType::Green, 1));
    scenario.with_mana_pool(P1, mana);
    let mut runner = scenario.build();
    pass(&mut runner);
    runner.cast(decay).target_object(bear).commit();
    pass(&mut runner);
    let outcome = runner.cast(counter).target_object(decay).resolve();
    // CR 609.3: Drain can't counter Decay, but it still creates the delayed trigger.
    outcome.assert_zone(&[decay, counter, bear], Zone::Graveyard);
    assert_priority_and_empty_stack(&runner);
    assert_eq!(runner.state().delayed_triggers.len(), 1);
    let start_turn = runner.state().turn_number;
    assert_eq!(
        sample_next_main(&mut runner, start_turn),
        (0, Phase::PostCombatMain, 2)
    );
}

#[test]
fn added_main_phase_on_the_same_turn_receives_the_refund() {
    let mut scenario = board(Phase::PostCombatMain);
    let target = Target::Normal;
    let inspiration = target_spell(&mut scenario, target);
    let counter = counterspell(&mut scenario, "Mana Drain", MANA_DRAIN, 0);
    let assault = scenario
        .add_spell_to_hand_from_oracle(P0, "Relentless Assault", false, RELENTLESS_ASSAULT)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Red; 2],
            generic: 2,
        })
        .id();
    scenario.with_mana_pool(P0, units(ManaType::Red, 4));
    let mut runner = scenario.build();
    cast_target(&mut runner, inspiration, target);
    resolve_counter(&mut runner, counter, inspiration);
    assert_eq!(runner.state().delayed_triggers.len(), 1);
    runner
        .cast(assault)
        .resolve()
        .assert_zone(&[assault], Zone::Graveyard);
    assert_priority_and_empty_stack(&runner);
    // CR 500.8 + CR 505.1a: Relentless Assault schedules a second postcombat main.
    assert_eq!(
        sample_main_phases(&mut runner),
        vec![
            (0, Phase::PostCombatMain, 4),
            (2, Phase::PreCombatMain, 0),
            (2, Phase::PostCombatMain, 0),
        ]
    );
}

#[test]
fn scattering_stroke_asks_only_on_a_win_and_only_when_the_delayed_trigger_resolves() {
    for accept in [Some(true), Some(false), None] {
        let mut scenario = board(Phase::PreCombatMain);
        let winner = if accept.is_some() { P0 } else { P1 };
        let high = scenario
            .add_spell_to_library_top(winner, "Inspiration", true)
            .with_mana_cost(ManaCost::Cost {
                shards: vec![ManaCostShard::Blue],
                generic: 3,
            })
            .id();
        let target = Target::X(3);
        let spell = target_spell(&mut scenario, target);
        let counter = counterspell(&mut scenario, "Scattering Stroke", SCATTERING_STROKE, 2);
        let mut runner = scenario.build();
        cast_target(&mut runner, spell, target);
        runner.cast(counter).target_object(spell).resolve();
        // CR 701.30c + CR 701.30d: both players place their revealed cards even when P0 loses.
        for player in [P0, P1] {
            assert!(
                matches!(
                    runner.state().waiting_for,
                    WaitingFor::ClashCardPlacement { player: actor, card, .. }
                        if actor == player && (card == high) == (player == winner)
                ),
                "unexpected Clash prompt {:?}",
                runner.state().waiting_for
            );
            runner
                .act(GameAction::ChooseTopOrBottom { top: player == P1 })
                .unwrap();
        }
        assert_priority_and_empty_stack(&runner);
        assert_eq!(runner.state().objects[&spell].zone, Zone::Graveyard);
        assert_eq!(runner.state().objects[&counter].zone, Zone::Graveyard);
        assert_eq!(
            runner.state().delayed_triggers.len(),
            usize::from(accept.is_some())
        );

        advance_to_next_main(&mut runner);
        assert_eq!(runner.state().phase, Phase::PostCombatMain);
        // CR 608.2d: decide all-or-nothing during delayed resolution, not during the Clash.
        runner.advance_until_stack_empty();
        if let Some(accept) = accept {
            assert!(
                matches!(
                    runner.state().waiting_for,
                    WaitingFor::OptionalEffectChoice { player: P0, .. }
                ),
                "expected the mana choice, got {:?}",
                runner.state().waiting_for
            );
            assert_eq!(colorless(&runner), 0);
            runner
                .act(GameAction::DecideOptionalEffect { accept })
                .unwrap();
        }
        assert_priority_and_empty_stack(&runner);
        assert_eq!(colorless(&runner), if accept == Some(true) { 6 } else { 0 });
        assert!(runner.state().delayed_triggers.is_empty());
    }
}

#[test]
fn mana_sculpt_refunds_mana_spent_at_next_main_only_with_a_wizard() {
    for has_wizard in [true, false] {
        let mut scenario = board(Phase::PreCombatMain);
        // Mana value 8, of which delve pays six: only two mana is spent, so the
        // refund tells "mana spent to cast" apart from mana value.
        let spell = scenario
            .add_spell_to_hand_from_oracle(P1, "Dig Through Time", true, DIG_THROUGH_TIME)
            .with_mana_cost(ManaCost::Cost {
                shards: vec![ManaCostShard::Blue; 2],
                generic: 6,
            })
            .id();
        let delved: Vec<ObjectId> = (0..6)
            .map(|_| scenario.add_spell_to_graveyard(P1, "Shock", true).id())
            .collect();
        scenario.with_mana_pool(P1, units(ManaType::Blue, 2));
        let counter = counterspell(&mut scenario, "Mana Sculpt", MANA_SCULPT, 1);
        if has_wizard {
            scenario
                .add_creature(P0, "Sage of Epityr", 1, 1)
                .with_subtypes(vec!["Human", "Wizard"]);
        }
        let mut runner = scenario.build();
        pass(&mut runner);
        let committed = runner.cast(spell).delve_with(&delved).commit();
        let state = committed.state();
        assert_eq!(state.objects[&spell].spell_mana_value(), 8);
        for card in &delved {
            assert_eq!(state.objects[card].zone, Zone::Exile);
        }
        assert!(state.players[1].mana_pool.is_empty());
        pass(&mut runner);
        resolve_counter(&mut runner, counter, spell);
        assert_eq!(
            runner.state().delayed_triggers.len(),
            usize::from(has_wizard)
        );
        let start_turn = runner.state().turn_number;
        assert_eq!(
            sample_next_main(&mut runner, start_turn),
            (0, Phase::PostCombatMain, if has_wizard { 2 } else { 0 })
        );
    }
}

/// A save unmodified main (615558ddd5) wrote with Mana Drain still on the stack,
/// targeting Stroke of Genius cast with X=3. The stored ability keeps main's
/// timing (precombat main only, so next turn's); the amount is now the departed
/// spell's mana value, 6. Main paid 3 from the same save (measured by the
/// writer). The save declares version 27; it is also loaded restamped as 28,
/// the later single-phase version, whose shape for this state is the same.
#[test]
fn main_written_drain_on_the_stack_keeps_old_timing_and_pays_the_mana_value() {
    let envelope: serde_json::Value = gunzip_json(include_bytes!(
        "../fixtures/base_615558ddd5_mana_drain_on_stack.json.gz"
    ));
    assert_eq!(envelope["state"]["resolution_state_version"], 27);
    for version in [27, 28] {
        let mut envelope = envelope.clone();
        envelope["state"]["resolution_state_version"] = version.into();
        let state = serde_json::from_value::<PersistedGameState>(envelope)
            .expect("the predecessor's persisted resolution wire is admitted")
            .into_game_state()
            .expect("restore the predecessor save");
        let mut restored = GameRunner::from_state(state);
        assert_eq!(restored.state().stack.len(), 2);
        assert!(restored.state().delayed_triggers.is_empty());
        restored.advance_until_stack_empty();
        assert_priority_and_empty_stack(&restored);
        assert_eq!(restored.state().delayed_triggers.len(), 1);
        assert_eq!(
            sample_main_phases(&mut restored),
            vec![
                (0, Phase::PostCombatMain, 0),
                (2, Phase::PreCombatMain, 6),
                (2, Phase::PostCombatMain, 0),
            ]
        );
    }
}

fn gunzip_json<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> T {
    serde_json::from_reader(BufReader::new(GzDecoder::new(bytes))).expect("fixture is JSON")
}

/// Load a recording unmodified main (615558ddd5) wrote, through the public loader.
fn load_main_recording(bytes: &[u8]) -> ReplayPlayer {
    let log: ReplayLog = gunzip_json(bytes);
    assert_eq!(log.format_version, Some(12));
    let db = Arc::new(CardDatabase::from_integration_fixture().expect("fixture loads"));
    ReplayPlayer::load(log, Some(&db), &Default::default()).expect("a format 12 recording loads")
}

fn graveyard(state: &GameState, player: usize) -> Vec<&str> {
    state.players[player]
        .graveyard
        .iter()
        .map(|id| state.objects[id].name.as_str())
        .collect()
}

fn assert_refused_at_the_drain_install(replay: &mut ReplayPlayer) {
    let install = DRAIN_INSTALL_SEQ;
    assert!(replay.len() > install + 1, "the recording plays on past it");
    let prefix = replay.seek(install).expect("the prefix is playable");
    assert!(prefix.delayed_triggers.is_empty());
    assert_eq!(prefix.stack.len(), 1 + 1, "Sol Ring and Mana Drain");
    for target in [install + 1, replay.len()] {
        let error = replay.seek(target).expect_err("the install is refused");
        assert!(
            matches!(
                &error,
                ReplayError::Desync { index, message }
                    if *index == install && message.contains("your next main phase")
            ),
            "unexpected {error:?}"
        );
    }
}

#[test]
fn main_written_recording_casting_mana_drain_stops_at_the_installing_action() {
    let mut replay = load_main_recording(include_bytes!(
        "../fixtures/base_615558ddd5_replay_mana_drain.json.gz"
    ));
    assert_refused_at_the_drain_install(&mut replay);
}

/// The same recording played against the card export main had: Mana Drain there
/// names no alternate main phase, yet the refund now reads the countered spell's
/// last known mana value, so the shape of the delayed payment must refuse the
/// older recording, whichever export is used.
#[test]
fn main_written_recording_stops_against_the_predecessor_card_export() {
    let bytes = include_bytes!("../fixtures/base_615558ddd5_cards_mana_drain.json.gz");
    let export: serde_json::Value = gunzip_json(bytes);
    assert!(!export["mana drain"].to_string().contains("or_phase"));
    let db = CardDatabase::from_json_str(&export.to_string()).expect("predecessor export loads");
    let log: ReplayLog = gunzip_json(include_bytes!(
        "../fixtures/base_615558ddd5_replay_mana_drain.json.gz"
    ));
    let mut replay = ReplayPlayer::load(log, Some(&Arc::new(db)), &Default::default())
        .expect("a format 12 recording loads");
    assert_refused_at_the_drain_install(&mut replay);
}

/// Arcane Denial installs delayed triggers too, but none of them is a "your next
/// main phase" one, so the same age of recording still replays to its end.
#[test]
fn main_written_recording_without_a_next_main_trigger_replays_to_its_end() {
    let mut replay = load_main_recording(include_bytes!(
        "../fixtures/base_615558ddd5_replay_arcane_denial.json.gz"
    ));
    let end = replay.len();
    let state = replay.seek(end).expect("unaffected recording replays");
    // The facts below are what main's live game held when the recording ended.
    assert_eq!(state.turn_number, DENIAL_END.0);
    assert_eq!(state.phase, DENIAL_END.1);
    assert_eq!(
        [state.players[0].hand.len(), state.players[1].hand.len()],
        DENIAL_END.2
    );
    assert_eq!(graveyard(state, 0), DENIAL_END.3);
    assert_eq!(graveyard(state, 1), DENIAL_END.4);
    assert_eq!(state.delayed_triggers.len(), 0);
}

#[test]
fn main_written_pending_drain_keeps_its_original_phase_and_amount() {
    let bytes = include_bytes!("../fixtures/base_615558ddd5_mana_drain_pending.json.gz");
    let json = BufReader::new(GzDecoder::new(bytes.as_slice()));
    let envelope: serde_json::Value = serde_json::from_reader(json).expect("save is JSON");
    assert_eq!(envelope["state"]["resolution_state_version"], 27);
    let state = serde_json::from_value::<PersistedGameState>(envelope)
        .expect("the predecessor's persisted resolution wire is admitted")
        .into_game_state()
        .expect("restore the predecessor save");
    let mut restored = GameRunner::from_state(state);
    assert_eq!(restored.state().delayed_triggers.len(), 1);
    assert_eq!(
        sample_main_phases(&mut restored),
        vec![
            (0, Phase::PostCombatMain, 0),
            (2, Phase::PreCombatMain, 4),
            (2, Phase::PostCombatMain, 0),
        ]
    );
    let mut fresh = drain(Phase::PreCombatMain, Target::Normal);
    fresh.state_mut().capture_rng_word_pos();
    let saved = serde_json::to_value(PersistedGameState::capture(fresh.state().clone())).unwrap();
    let restored = serde_json::from_value::<PersistedGameState>(saved)
        .unwrap()
        .into_game_state()
        .unwrap();
    let start_turn = restored.turn_number;
    assert_eq!(
        sample_next_main(&mut GameRunner::from_state(restored), start_turn),
        (0, Phase::PostCombatMain, 4)
    );
}

/// The other immediate shape: the parser binds "that spell" demonstratively.
#[test]
fn overwhelming_intellect_draws_the_countered_creatures_mana_value() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::Upkeep);
    for _ in 0..12 {
        scenario.add_card_to_library_top(P0, "Island");
    }
    let creature = {
        let mut card = scenario.add_creature_to_hand_from_oracle(P1, "Ambush Viper", 2, 1, "");
        card.flash().with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Green],
            generic: 1,
        });
        card.id()
    };
    let intellect = scenario
        .add_spell_to_hand_from_oracle(P0, "Overwhelming Intellect", true, OVERWHELMING_INTELLECT)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Blue, ManaCostShard::Blue],
            generic: 4,
        })
        .id();
    scenario.with_mana_pool(P0, units(ManaType::Blue, 6));
    scenario.with_mana_pool(P1, units(ManaType::Green, 2));
    let mut runner = scenario.build();
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    let mut committed = runner.cast(creature).commit();
    committed
        .act(GameAction::PassPriority)
        .expect("P1 passes back to P0");
    committed.cast(intellect).target_object(creature).resolve();
    let state = runner.state();
    assert_eq!(state.objects[&creature].zone, Zone::Graveyard, "countered");
    assert_eq!(state.players[0].hand.len(), 2);
}

// ---------------------------------------------------------------------------
// The amount is the spell's mana value as it last was on the stack, for every
// way that value can be lost when the card moves. Real card rows, P1 casting on
// their own turn and P0 countering with the printed Mana Drain.
// ---------------------------------------------------------------------------

struct RealBoard {
    scenario: GameScenario,
    db: &'static CardDatabase,
    drain: ObjectId,
}

fn real_board() -> Option<RealBoard> {
    let db = shared_card_db()?;
    let mut scenario = board(Phase::PreCombatMain);
    let drain = scenario.add_real_card(P0, "Mana Drain", Zone::Hand, db);
    for _ in 0..2 {
        scenario.add_real_card(P0, "Island", Zone::Battlefield, db);
    }
    let mana = [
        ManaType::White,
        ManaType::Blue,
        ManaType::Black,
        ManaType::Red,
        ManaType::Green,
    ]
    .into_iter()
    .flat_map(|color| units(color, 8))
    .collect();
    scenario.with_mana_pool(P1, mana);
    Some(RealBoard {
        scenario,
        db,
        drain,
    })
}

fn p1_turn(scenario: GameScenario) -> GameRunner {
    let mut runner = scenario.build();
    let state = runner.state_mut();
    state.active_player = P1;
    state.priority_player = P1;
    state.waiting_for = WaitingFor::Priority { player: P1 };
    runner
}

/// P0 counters `spell` (shown on the stack as `face`) with Mana Drain; returns
/// the {C} in P0's pool at P0's next main phase.
fn drained(runner: &mut GameRunner, drain: ObjectId, spell: ObjectId, face: &str) -> usize {
    assert_eq!(
        runner.state().objects[&spell].name,
        face,
        "reach: stack face"
    );
    if matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P1) {
        pass(runner);
    }
    runner.cast(drain).target_object(spell).resolve();
    assert!(
        !runner.state().stack.iter().any(|entry| entry.id == spell),
        "reach: countered"
    );
    assert!(
        !runner.state().battlefield.iter().any(|id| *id == spell),
        "reach: did not resolve"
    );
    assert_eq!(runner.state().delayed_triggers.len(), 1, "reach: installed");
    advance_to_next_main(runner);
    runner.advance_until_stack_empty();
    colorless(runner)
}

#[test]
fn disturbed_spell_pays_its_front_face_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Lunarch Veteran", Zone::Graveyard, db);
    let mut runner = p1_turn(scenario);
    runner
        .cast(spell)
        .casting_variant(CastingVariant::Disturb)
        .commit();
    assert_eq!(drained(&mut runner, drain, spell, "Luminous Phantom"), 1);
}

#[test]
fn flashback_spell_exiled_on_counter_pays_its_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Think Twice", Zone::Graveyard, db);
    let mut runner = p1_turn(scenario);
    runner.cast(spell).commit();
    assert_eq!(drained(&mut runner, drain, spell, "Think Twice"), 2);
    assert_eq!(runner.state().objects[&spell].zone, Zone::Exile);
}

#[test]
fn escaped_spell_pays_its_mana_value_not_its_escape_cost() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Cling to Dust", Zone::Graveyard, db);
    let fuel: Vec<ObjectId> = (0..5)
        .map(|_| scenario.add_real_card(P1, "Island", Zone::Graveyard, db))
        .collect();
    let target = scenario.add_real_card(P0, "Island", Zone::Graveyard, db);
    let mut runner = p1_turn(scenario);
    runner
        .cast(spell)
        .target_object(target)
        .pay_cost_with(&fuel)
        .commit();
    assert_eq!(drained(&mut runner, drain, spell, "Cling to Dust"), 1);
}

#[test]
fn foretold_spell_cast_from_exile_pays_its_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Augury Raven", Zone::Hand, db);
    for _ in 0..6 {
        scenario.add_real_card(P1, "Island", Zone::Battlefield, db);
    }
    let mut runner = p1_turn(scenario);
    let card_id = runner.state().objects[&spell].card_id;
    runner
        .act(GameAction::Foretell {
            object_id: spell,
            card_id,
        })
        .expect("foretell");
    assert_eq!(runner.state().objects[&spell].zone, Zone::Exile, "reach");
    let turn = runner.state().turn_number;
    for _ in 0..150 {
        let state = runner.state();
        if state.turn_number > turn
            && state.active_player == P1
            && state.phase == Phase::PreCombatMain
        {
            break;
        }
        match state.waiting_for {
            WaitingFor::DeclareAttackers { .. } => {
                runner
                    .act(GameAction::DeclareAttackers {
                        attacks: vec![],
                        bands: vec![],
                    })
                    .expect("no attacks");
            }
            _ => pass(&mut runner),
        }
    }
    runner.cast(spell).commit();
    assert_eq!(drained(&mut runner, drain, spell, "Augury Raven"), 4);
}

#[test]
fn countered_commander_pays_its_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Isamaru, Hound of Konda", Zone::Command, db);
    scenario.with_commander(spell);
    let mut runner = p1_turn(scenario);
    runner.state_mut().format_config = FormatConfig::commander();
    runner.cast(spell).commit();
    assert_eq!(
        drained(&mut runner, drain, spell, "Isamaru, Hound of Konda"),
        1
    );
    assert_eq!(runner.state().objects[&spell].zone, Zone::Command, "reach");
}

#[test]
fn modal_back_face_pays_its_own_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Esika, God of the Tree", Zone::Hand, db);
    let mut runner = p1_turn(scenario);
    runner.cast(spell).modal_back_face(true).commit();
    assert_eq!(
        drained(&mut runner, drain, spell, "The Prismatic Bridge"),
        5
    );
}

#[test]
fn adventure_spell_pays_the_adventure_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Bonecrusher Giant", Zone::Hand, db);
    let mut runner = p1_turn(scenario);
    runner
        .cast(spell)
        .adventure_face(false)
        .target_player(P0)
        .commit();
    assert_eq!(drained(&mut runner, drain, spell, "Stomp"), 2);
}

#[test]
fn split_half_pays_the_cast_half() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Fire", Zone::Hand, db);
    let target = scenario.add_real_card(P0, "Island", Zone::Battlefield, db);
    let mut runner = p1_turn(scenario);
    runner
        .cast(spell)
        .modal_back_face(true)
        .target_object(target)
        .commit();
    assert_eq!(drained(&mut runner, drain, spell, "Ice"), 2);
}

#[test]
fn countered_copy_of_a_spell_pays_the_copied_mana_value() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let original = scenario.add_real_card(P1, "Think Twice", Zone::Hand, db);
    let reverberate = scenario.add_real_card(P1, "Reverberate", Zone::Hand, db);
    let mut runner = p1_turn(scenario);
    runner.cast(original).commit();
    runner.cast(reverberate).target_object(original).commit();
    pass(&mut runner);
    pass(&mut runner);
    let copy = runner.state().stack.last().expect("the copy").id;
    assert!(copy != original && copy != reverberate, "reach: a copy");
    assert_eq!(drained(&mut runner, drain, copy, "Think Twice"), 2);
}

#[test]
fn real_x_spell_pays_the_chosen_x() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Stroke of Genius", Zone::Hand, db);
    let mut runner = p1_turn(scenario);
    runner.cast(spell).x(3).target_player(P1).commit();
    assert_eq!(drained(&mut runner, drain, spell, "Stroke of Genius"), 6);
}

#[test]
fn face_down_spell_pays_nothing() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    let spell = scenario.add_real_card(P1, "Willbender", Zone::Hand, db);
    let mut runner = p1_turn(scenario);
    runner
        .cast(spell)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .commit();
    assert!(runner.state().objects[&spell].face_down, "reach: face down");
    let face = runner.state().objects[&spell].name.clone();
    assert_eq!(drained(&mut runner, drain, spell, &face), 0);
}

#[test]
fn spell_with_no_mana_cost_pays_nothing() {
    let Some(RealBoard {
        mut scenario,
        db,
        drain,
    }) = real_board()
    else {
        return;
    };
    scenario.add_real_card(P1, "Omniscience", Zone::Battlefield, db);
    let spell = scenario.add_real_card(P1, "Ancestral Vision", Zone::Hand, db);
    let mut runner = p1_turn(scenario);
    runner.cast(spell).free_cast().target_player(P1).commit();
    assert_eq!(drained(&mut runner, drain, spell, "Ancestral Vision"), 0);
}
