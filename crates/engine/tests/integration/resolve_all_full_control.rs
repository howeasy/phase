//! CR 117.1 + CR 732.2a: a player who holds Full Control and clicks Resolve All
//! has proposed their own passes over the stack, so the stack resolves. Before
//! the fix the session paused on the requester's own window and left its
//! `UntilStackEmpty` overlay installed: the client showed "Resolving Stack..."
//! with no button, nothing resolved, and the saved game reloaded the same way.
//! Another seat's Full Control still holds that seat's own window.

use engine::game::engine::apply;
use engine::game::scenario::{GameRunner, GameScenario};
use engine::types::ability::TargetRef;
use engine::types::actions::{GameAction, ResolveAllScope};
use engine::types::counter::CounterType;
use engine::types::format::FormatConfig;
use engine::types::game_state::{GameState, PriorityPassingMode, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::phase::Phase;
use engine::types::player::PlayerId;

const P0: PlayerId = PlayerId(0);
const P1: PlayerId = PlayerId(1);
const P2: PlayerId = PlayerId(2);

const MOSSBORN_HYDRA: &str = "Trample (This creature can deal excess combat damage to the player or planeswalker it's attacking.)\nThis creature enters with a +1/+1 counter on it.\nLandfall — Whenever a land you control enters, double the number of +1/+1 counters on this creature.";
const SAZHS_CHOCOBO: &str =
    "Landfall — Whenever a land you control enters, put a +1/+1 counter on this creature.";
const GENEMORPH_IMAGO: &str = "Flying\nLandfall — Whenever a land you control enters, target creature has base power and toughness 3/3 until end of turn. If you control six or more lands, that creature has base power and toughness 6/6 until end of turn instead.";

struct LandfallTable {
    runner: GameRunner,
    hydra: ObjectId,
    chocobo: ObjectId,
    imago: ObjectId,
}

/// P0's three landfall creatures from the reported game, and a Forest in P0's
/// hand. P0 is active and holds priority in their precombat main phase.
fn landfall_table(format: FormatConfig, players: u8) -> LandfallTable {
    let mut scenario = GameScenario::new_with_format(format, players, 0xFC_A11);
    scenario.at_phase(Phase::PreCombatMain);
    let hydra = scenario
        .add_creature(P0, "Mossborn Hydra", 0, 0)
        .from_oracle_text_with_keywords(&["Trample", "Landfall"], MOSSBORN_HYDRA)
        .id();
    // CR 122.6: it entered with its +1/+1 counter; the scenario seeds it.
    scenario.with_counter(hydra, CounterType::Plus1Plus1, 1);
    let chocobo = scenario
        .add_creature(P0, "Sazh's Chocobo", 0, 1)
        .from_oracle_text_with_keywords(&["Landfall"], SAZHS_CHOCOBO)
        .id();
    let imago = scenario
        .add_creature(P0, "Genemorph Imago", 1, 3)
        .from_oracle_text_with_keywords(&["Flying", "Landfall"], GENEMORPH_IMAGO)
        .id();
    scenario.add_land_to_hand(P0, "Forest");
    LandfallTable {
        runner: scenario.build(),
        hydra,
        chocobo,
        imago,
    }
}

fn set_mode(state: &mut GameState, player: PlayerId, mode: PriorityPassingMode) {
    apply(state, player, GameAction::SetPriorityPassingMode { mode })
        .expect("a seat may set its own passing mode");
}

/// CR 305.1 + CR 603.3b: P0 plays the Forest; the three landfall triggers go
/// on the stack in the order P0 chooses, and the Imago's trigger targets the
/// Imago itself.
fn play_forest_and_stack_landfall(table: &mut LandfallTable) {
    let state = table.runner.state();
    let forest = state.players[0]
        .hand
        .iter()
        .copied()
        .find(|id| state.objects[id].name == "Forest")
        .expect("the Forest is in P0's hand");
    let card_id = state.objects[&forest].card_id;
    table
        .runner
        .act(GameAction::PlayLand {
            object_id: forest,
            card_id,
        })
        .expect("P0 plays the Forest");
    for _ in 0..8 {
        match &table.runner.state().waiting_for {
            WaitingFor::OrderTriggers { triggers, .. } => {
                let order = (0..triggers.len()).collect();
                table
                    .runner
                    .act(GameAction::OrderTriggers { order })
                    .expect("P0 orders the landfall triggers");
            }
            WaitingFor::TriggerTargetSelection { .. } => {
                table
                    .runner
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Object(table.imago)),
                    })
                    .expect("the Imago's trigger targets the Imago");
            }
            _ => break,
        }
    }
    let state = table.runner.state();
    assert_eq!(
        state.waiting_for,
        WaitingFor::Priority { player: P0 },
        "reach: P0 holds priority over the landfall triggers"
    );
    assert_eq!(state.stack.len(), 3, "reach: three landfall triggers");
    assert!(state.stack.iter().all(|entry| entry.controller == P0));
}

fn begin_own_resolve_all(state: &mut GameState, requester: PlayerId) {
    apply(
        state,
        requester,
        GameAction::BeginResolveAll {
            max_resolutions: 0,
            scope: ResolveAllScope::Own,
        },
    )
    .expect("the priority holder begins their own Resolve All");
}

/// Every window the run leaves to a seat other than the requester is answered
/// with that seat's own explicit pass, as its client or AI would. Returns the
/// seats that answered, in order. The requester is never left one: a window of
/// its own over a live entry ends the loop, and the caller's stack assertion
/// then reports it.
fn answer_other_seats_windows(table: &mut LandfallTable, requester: PlayerId) -> Vec<PlayerId> {
    let mut answered = Vec::new();
    while !table.runner.state().stack.is_empty() {
        let WaitingFor::Priority { player } = table.runner.state().waiting_for else {
            break;
        };
        if player == requester {
            break;
        }
        assert!(answered.len() < 24, "the run makes progress");
        answered.push(player);
        apply(table.runner.state_mut(), player, GameAction::PassPriority)
            .expect("a seat passes its own window");
    }
    answered
}

fn p1p1(state: &GameState, id: ObjectId) -> u32 {
    state.objects[&id]
        .counters
        .get(&CounterType::Plus1Plus1)
        .copied()
        .unwrap_or(0)
}

/// The stack resolved and the requester was left a normal window: no session,
/// no `UntilStackEmpty` overlay for the client to show as "Resolving Stack...".
fn assert_resolved_and_released(table: &LandfallTable, requester: PlayerId) {
    let state = table.runner.state();
    assert!(
        state.stack.is_empty(),
        "Resolve All resolves the requester's stack, {} entries left, waiting for {:?}, overlay {:?}",
        state.stack.len(),
        state.waiting_for,
        state.auto_pass,
    );
    assert!(state.stack_resolution_session.is_none());
    assert!(
        !state.auto_pass.contains_key(&requester),
        "no Resolving Stack overlay is left behind: {:?}",
        state.auto_pass
    );
    // CR 122.1: the Chocobo's counter, and the Hydra's doubled counter.
    assert_eq!(p1p1(state, table.chocobo), 1);
    assert!(p1p1(state, table.hydra) >= 2);
    // CR 613.4b: the Imago's trigger set its base power and toughness.
    let imago = &state.objects[&table.imago];
    assert_eq!((imago.power, imago.toughness), (Some(3), Some(3)));
    assert_eq!(
        state.priority_passing_mode(requester),
        PriorityPassingMode::FullControl,
        "Resolve All does not change the standing Full Control setting"
    );
}

#[test]
fn full_control_requesters_own_resolve_all_resolves_the_stack_two_seats() {
    let mut table = landfall_table(FormatConfig::standard(), 2);
    set_mode(table.runner.state_mut(), P0, PriorityPassingMode::FullControl);
    play_forest_and_stack_landfall(&mut table);

    begin_own_resolve_all(table.runner.state_mut(), P0);

    assert_resolved_and_released(&table, P0);
}

#[test]
fn full_control_requesters_own_resolve_all_resolves_the_stack_three_seats() {
    let mut table = landfall_table(FormatConfig::free_for_all(), 3);
    set_mode(table.runner.state_mut(), P0, PriorityPassingMode::FullControl);
    play_forest_and_stack_landfall(&mut table);

    begin_own_resolve_all(table.runner.state_mut(), P0);

    assert_resolved_and_released(&table, P0);
}

/// CR 732.2b: another seat's Full Control still holds that seat's own window
/// against P0's Resolve All. Its explicit passes let the run go on, and the
/// requester's own Full Control never stops it.
#[test]
fn another_seats_full_control_still_holds_its_window_against_the_requesters_resolve_all() {
    let mut table = landfall_table(FormatConfig::free_for_all(), 3);
    set_mode(table.runner.state_mut(), P0, PriorityPassingMode::FullControl);
    set_mode(table.runner.state_mut(), P2, PriorityPassingMode::FullControl);
    play_forest_and_stack_landfall(&mut table);

    begin_own_resolve_all(table.runner.state_mut(), P0);

    let answered = answer_other_seats_windows(&mut table, P0);
    assert!(
        answered.contains(&P2),
        "P2's Full Control held its own window, answered {answered:?}"
    );
    assert!(
        !answered.contains(&P1),
        "P1 on Standard with nothing to do is passed by the session"
    );
    assert_resolved_and_released(&table, P0);
}

/// CR 805.5b: in Two-Headed Giant both teammates hold Full Control (the setting
/// is the side's). The representative's own Resolve All does not stop on its
/// own window; its teammate's window is the teammate's to answer, and once the
/// teammate passes it the run goes on to an empty stack.
#[test]
fn full_control_team_representatives_resolve_all_resolves_the_stack_two_headed_giant() {
    let mut table = landfall_table(FormatConfig::two_headed_giant(), 4);
    set_mode(table.runner.state_mut(), P0, PriorityPassingMode::FullControl);
    set_mode(table.runner.state_mut(), P1, PriorityPassingMode::FullControl);
    play_forest_and_stack_landfall(&mut table);

    begin_own_resolve_all(table.runner.state_mut(), P0);

    let answered = answer_other_seats_windows(&mut table, P0);
    assert!(
        answered.contains(&P1),
        "the teammate's Full Control held its own window, answered {answered:?}"
    );
    assert_resolved_and_released(&table, P0);
}

/// CR 805.5a + CR 805.5b: the non-representative teammate's own Resolve All is
/// its own request, kept under its own seat. Its Full Control does not cancel
/// it: every window of the teammate's is passed by its request, while the
/// representative's Full Control still holds the representative's windows.
#[test]
fn full_control_teammates_own_resolve_all_resolves_the_stack_two_headed_giant() {
    let mut table = landfall_table(FormatConfig::two_headed_giant(), 4);
    set_mode(table.runner.state_mut(), P0, PriorityPassingMode::FullControl);
    set_mode(table.runner.state_mut(), P1, PriorityPassingMode::FullControl);
    play_forest_and_stack_landfall(&mut table);

    begin_own_resolve_all(table.runner.state_mut(), P1);

    let answered = answer_other_seats_windows(&mut table, P1);
    assert!(
        answered.contains(&P0),
        "the representative's Full Control held its own window, answered {answered:?}"
    );
    assert_resolved_and_released(&table, P1);
}
