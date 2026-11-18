//! CR 101.4 + CR 401.4 + CR 800.4a (issue #10217): when one instruction puts
//! several owners' cards into one library position, each owner arranges their
//! own cards in APNAP order, and then every card moves in one simultaneous
//! action. Replacements inside that one move are preserved and the instruction
//! completes once; a player leaving mid-arrangement is reconciled with the
//! players and objects still in the game.

use engine::game::game_object::ObjectIncarnationRefExt;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::game::visibility::{
    filter_events_for_viewer, filter_state_for_unseated_viewer, filter_state_for_viewer,
};
use engine::types::ability::{DigRestSplitScope, EffectKind, LibraryPosition};
use engine::types::actions::{AlternativeCastDecision, GameAction};
use engine::types::events::GameEvent;
use engine::types::game_state::{
    BatchDeliveryStage, CastingVariant, LibraryPlacementContinuation, PersistedGameState,
    StagedBatchMemberState, WaitingFor,
};
use engine::types::identifiers::{LogicalZoneChangeGroupId, ObjectId, ObjectIncarnationRef};
use engine::types::keywords::Keyword;
use engine::types::mana::{ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

use crate::support::shared_card_db;

const P2: PlayerId = PlayerId(2);

/// {3}{W}{W} for Hallowed Burial.
fn burial_mana() -> Vec<ManaUnit> {
    [
        ManaType::White,
        ManaType::White,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
    ]
    .into_iter()
    .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![]))
    .collect()
}

fn add_hallowed_burial(scenario: &mut GameScenario) -> ObjectId {
    let db = shared_card_db().expect("integration card fixture must load");
    scenario.add_real_card(P0, "Hallowed Burial", Zone::Hand, db)
}

fn library(runner: &GameRunner, player: PlayerId) -> Vec<ObjectId> {
    runner.state().players[player.0 as usize]
        .library
        .iter()
        .copied()
        .collect()
}

fn zone(runner: &GameRunner, id: ObjectId) -> Zone {
    runner.state().objects[&id].zone
}

/// The owner's Bottom arrangement prompt over exactly `cards` (in any order).
/// Asserted unconditionally: any other `WaitingFor` fails the row.
fn assert_bottom_arrangement_prompt(waiting_for: &WaitingFor, owner: PlayerId, cards: &[ObjectId]) {
    match waiting_for {
        WaitingFor::EffectZoneChoice {
            player,
            cards: offered,
            effect_kind,
            library_position,
            mass_library_order,
            ..
        } => {
            assert_eq!(*player, owner, "CR 401.4: the cards' owner arranges them");
            let mut offered = offered.clone();
            offered.sort_by_key(|id| id.0);
            let mut expected = cards.to_vec();
            expected.sort_by_key(|id| id.0);
            assert_eq!(
                offered, expected,
                "the prompt names exactly that owner's cards"
            );
            assert_eq!(*effect_kind, EffectKind::PutAtLibraryPosition);
            assert_eq!(*library_position, Some(LibraryPosition::Bottom));
            assert!(
                mass_library_order.is_some(),
                "the prompt carries the frozen owner batch"
            );
        }
        other => panic!("expected {owner:?}'s CR 401.4 ordering prompt, got {other:?}"),
    }
}

fn assert_physical_order_prompt(
    runner: &GameRunner,
    owner: PlayerId,
    position: LibraryPosition,
    expected: &[ObjectId],
) -> LogicalZoneChangeGroupId {
    let WaitingFor::DigRestSplitChoice {
        player,
        library_owner,
        scope: DigRestSplitScope::OrderOnly,
        cards,
        top_count,
        bottom_count,
        completion: Some(LibraryPlacementContinuation::ApprovedBatch { logical_group_id }),
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected {owner:?}'s physical {position:?} order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!((*player, *library_owner), (owner, owner));
    assert_eq!(
        (*top_count, *bottom_count),
        match position {
            LibraryPosition::Top => (expected.len(), 0),
            LibraryPosition::Bottom => (0, expected.len()),
            other => panic!("not a mixed positional arrangement: {other:?}"),
        }
    );
    let mut offered = cards.clone();
    offered.sort_unstable();
    let mut expected = expected.to_vec();
    expected.sort_unstable();
    assert_eq!(offered, expected);
    assert_eq!(
        runner
            .state()
            .active_batch_delivery()
            .unwrap()
            .logical_zone_change_group
            .logical_group_id,
        *logical_group_id,
        "the prompt names the live arrangement owner"
    );
    *logical_group_id
}

fn assert_arrivals_pending(runner: &GameRunner, events: &[GameEvent], cards: &[ObjectId]) {
    for &id in cards {
        assert_eq!(zone(runner, id), Zone::Battlefield);
    }
    assert!(!events.iter().any(|event| matches!(
        event,
        GameEvent::ZoneChanged { object_id, .. } if cards.contains(object_id)
    )));
}

fn assert_arrival_occurrences(events: &[GameEvent], expected: &[(ObjectId, Option<Zone>, Zone)]) {
    for &(id, origin, destination) in expected {
        let occurrences: Vec<_> = events
            .iter()
            .filter_map(|event| {
                let GameEvent::ZoneChanged {
                    object_id,
                    from,
                    to,
                    record: _,
                } = event
                else {
                    return None;
                };
                (*object_id == id).then_some((*from, *to))
            })
            .collect();
        assert_eq!(occurrences, [(origin, destination)], "occurrences for {id:?}");
    }
}

fn put_at_library_position_resolutions(events: &[GameEvent]) -> usize {
    events
        .iter()
        .filter(|event| {
            matches!(
                event,
                GameEvent::EffectResolved {
                    kind: EffectKind::PutAtLibraryPosition,
                    ..
                }
            )
        })
        .count()
}

/// Put pending triggers on the stack: order them as listed and give each the
/// first legal target, until a player has priority.
fn drive_trigger_prompts(runner: &mut GameRunner) {
    for _ in 0..64 {
        match &runner.state().waiting_for {
            WaitingFor::Priority { .. } => return,
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::TriggerTargetSelection { .. } => {
                runner
                    .choose_first_legal_target()
                    .expect("a trigger takes its first legal target");
            }
            other => panic!("unexpected prompt while putting triggers on the stack: {other:?}"),
        }
    }
    panic!("triggers were not put on the stack within the prompt budget");
}

/// Resolve the stack to an empty priority window, declining every optional
/// mill so the libraries stay as asserted.
fn resolve_to_priority(runner: &mut GameRunner) {
    for _ in 0..128 {
        let state = runner.state();
        let action = match &state.waiting_for {
            WaitingFor::OptionalEffectChoice { .. } => {
                GameAction::DecideOptionalEffect { accept: false }
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
                continue;
            }
            WaitingFor::TriggerTargetSelection { .. } => {
                runner
                    .choose_first_legal_target()
                    .expect("a trigger takes its first legal target");
                continue;
            }
            WaitingFor::Priority { .. } if !state.stack.is_empty() => GameAction::PassPriority,
            WaitingFor::Priority { .. } => return,
            other => panic!("unexpected prompt while resolving to priority: {other:?}"),
        };
        runner.act(action).expect("resolve the stack");
    }
    panic!("the stack did not resolve within the prompt budget");
}

/// CR 101.4 + CR 401.4 + CR 603.10a + CR 603.2c (issue #10217): Hallowed
/// Burial puts every creature on the bottom of its owner's library. P0 owns
/// Extractor Demon and a bear; P1 owns `a` (which P0 controls) and `b`. Each
/// owner orders their own cards — P1 orders `a`, per the card's ruling,
/// whoever controlled it — and then all four move at once. The Demon leaves in
/// that same event and sees all three other creatures leave (CR 603.10a; its
/// ruling: it triggers when it and another creature leave at the same time),
/// triggering once for each (CR 603.2c).
///
/// REVERT-FAILING: with per-owner delivery restored, P0's two creatures are
/// already in P0's library when P1 is prompted, and the Demon is in the
/// library when P1's creatures leave, so it triggers once instead of three
/// times.
#[test]
fn hallowed_burial_collects_every_owners_order_before_one_simultaneous_move() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    scenario.with_library_top(P0, &["P0 Library"]);
    scenario.with_library_top(P1, &["P1 Library"]);
    let db = shared_card_db().expect("integration card fixture must load");
    let demon = scenario.add_real_card(P0, "Extractor Demon", Zone::Battlefield, db);
    let p0_bear = scenario.add_creature(P0, "P0 Bear", 2, 2).id();
    let a = scenario
        .add_creature(P1, "Borrowed Bear", 2, 2)
        .controlled_by(P0)
        .id();
    let b = scenario.add_creature(P1, "P1 Bear", 2, 2).id();
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    let l0 = library(&runner, P0)[0];
    let l1 = library(&runner, P1)[0];

    let outcome = runner.cast(burial).resolve();
    assert_bottom_arrangement_prompt(outcome.final_waiting_for(), P0, &[demon, p0_bear]);
    runner
        .act(GameAction::SelectCards {
            cards: vec![p0_bear, demon],
        })
        .expect("P0 submits their arrangement");

    // CR 101.4: nothing moves before the last owner chooses.
    for id in [demon, p0_bear, a, b] {
        assert_eq!(
            zone(&runner, id),
            Zone::Battlefield,
            "CR 101.4: no creature moves before P1 chooses"
        );
    }
    assert_bottom_arrangement_prompt(&runner.state().waiting_for, P1, &[a, b]);

    runner
        .act(GameAction::SelectCards { cards: vec![b, a] })
        .expect("P1 submits their arrangement");
    assert_eq!(library(&runner, P0), vec![l0, p0_bear, demon]);
    assert_eq!(
        library(&runner, P1),
        vec![l1, b, a],
        "P1, the owner, ordered the creature P0 controlled"
    );
    assert_eq!(zone(&runner, burial), Zone::Graveyard);
    assert!(runner.state().pending_mass_library_order_choice.is_none());

    // Reach guard: at least one trigger shows the Demon's ability parses and
    // fires; exactly three show it saw every co-departing creature.
    drive_trigger_prompts(&mut runner);
    assert_eq!(
        runner
            .state()
            .stack
            .iter()
            .filter(|entry| entry.source_id == demon)
            .count(),
        3,
        "CR 603.10a + CR 603.2c: the departing Demon sees every other owner's creature leave"
    );
    resolve_to_priority(&mut runner);
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    );
}

/// CR 903.9b + CR 616.1 + CR 101.4: a commander in the combined move may go to
/// the command zone instead. Its owner's replacement choice pauses the one
/// simultaneous move after every owner has ordered; answering it finishes the
/// move, and the instruction completes exactly once.
///
/// Preservation row: the single `EffectResolved` is the engine's completion
/// contract (one completion per instruction), not a card fact. It
/// discriminates against a per-owner completion or a dropped suffix after the
/// replacement pause.
#[test]
fn hallowed_burial_commander_replacement_pauses_the_combined_move_and_completes_once() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    scenario.with_library_top(P0, &["P0 Library"]);
    scenario.with_library_top(P1, &["P1 Library"]);
    let x = scenario.add_creature(P0, "P0 Bear X", 2, 2).id();
    let y = scenario.add_creature(P0, "P0 Bear Y", 2, 2).id();
    // CR 903.3: the commander designation is an attribute of the card, so the
    // commander stays on the battlefield (`with_commander` would move it).
    let c = {
        let mut builder = scenario.add_creature(P1, "Commanding Bear", 2, 2);
        builder.as_legendary().commander();
        builder.id()
    };
    let b = scenario.add_creature(P1, "P1 Bear", 2, 2).id();
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    runner.state_mut().format_config.command_zone = true;
    let l0 = library(&runner, P0)[0];
    let l1 = library(&runner, P1)[0];

    let outcome = runner.cast(burial).resolve();
    let mut completions = put_at_library_position_resolutions(outcome.events());
    assert_bottom_arrangement_prompt(outcome.final_waiting_for(), P0, &[x, y]);
    let first = runner
        .act(GameAction::SelectCards { cards: vec![y, x] })
        .expect("P0 submits their arrangement");
    completions += put_at_library_position_resolutions(&first.events);
    assert_bottom_arrangement_prompt(&runner.state().waiting_for, P1, &[c, b]);
    let second = runner
        .act(GameAction::SelectCards { cards: vec![b, c] })
        .expect("P1 submits their arrangement");
    completions += put_at_library_position_resolutions(&second.events);

    // Reach guard: the commander's replacement really pauses the move.
    match &runner.state().waiting_for {
        WaitingFor::ReplacementChoice { player, .. } => assert_eq!(*player, P1),
        other => panic!("expected P1's CR 903.9b replacement choice, got {other:?}"),
    }
    assert_eq!(completions, 0, "the instruction has not completed yet");

    let answered = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .expect("P1 sends the commander to the command zone");
    completions += put_at_library_position_resolutions(&answered.events);

    assert_eq!(zone(&runner, c), Zone::Command);
    assert_eq!(library(&runner, P0), vec![l0, y, x]);
    assert_eq!(library(&runner, P1), vec![l1, b]);
    assert_eq!(completions, 1, "the arrangement completes exactly once");
    assert_eq!(zone(&runner, burial), Zone::Graveyard);
    assert!(runner.state().stack.is_empty());
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    );
}

/// CR 104.3a + CR 800.4a + CR 400.7: P1 owns both creatures, which P2
/// controls with no control effect. P2 concedes while P1 is ordering them, so
/// CR 800.4a exiles both as objects still controlled by the departed player.
/// P1 has nothing left to arrange; the instruction completes empty and the
/// spell finishes.
///
/// REVERT-FAILING: without the departure reconciliation, P1's prompt still
/// names the exiled creatures and the game waits on it.
#[test]
fn hallowed_burial_owner_whose_cards_leave_with_their_controller_completes_empty() {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    let x = scenario
        .add_creature(P1, "Borrowed Bear X", 2, 2)
        .controlled_by(P2)
        .id();
    let y = scenario
        .add_creature(P1, "Borrowed Bear Y", 2, 2)
        .controlled_by(P2)
        .id();
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();

    let outcome = runner.cast(burial).resolve();
    assert_bottom_arrangement_prompt(outcome.final_waiting_for(), P1, &[x, y]);

    let conceded = runner
        .act(GameAction::Concede { player_id: P2 })
        .expect("P2 concedes");
    assert_eq!(zone(&runner, x), Zone::Exile);
    assert_eq!(zone(&runner, y), Zone::Exile);
    assert_eq!(
        put_at_library_position_resolutions(&conceded.events),
        1,
        "the instruction completes once, empty"
    );
    assert_eq!(zone(&runner, burial), Zone::Graveyard);
    assert!(runner.state().stack.is_empty());
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    );
    assert!(runner.state().pending_mass_library_order_choice.is_none());
}

const GEMRAZER_ORACLE: &str = "Mutate {1}{G}{G} (If you cast this spell for its mutate cost, put it over or under target non-Human creature you own. They mutate into the creature on top plus all abilities from under it.)\nReach, trample\nWhenever this creature mutates, destroy target artifact or enchantment an opponent controls.";

fn add_component_pair(
    scenario: &mut GameScenario,
    owner: PlayerId,
    commander: bool,
) -> (ObjectId, ObjectId) {
    let host = scenario
        .add_creature_from_oracle(owner, "Nyxborn Courser", 2, 4, "")
        .as_enchantment()
        .as_creature()
        .id();
    let rider = if commander {
        scenario
            .add_creature_to_hand_from_oracle(
                owner,
                "Otrimi, the Ever-Playful",
                6,
                6,
                OTRIMI_ORACLE,
            )
            .as_legendary()
            .with_subtypes(vec!["Nightmare", "Beast"])
            .commander()
            .id()
    } else {
        scenario
            .add_creature_to_hand_from_oracle(owner, "Gemrazer", 4, 4, GEMRAZER_ORACLE)
            .id()
    };
    (host, rider)
}

// Infrastructure exception: this direct merge stands in for the printed creature's
// public Mutate cast so these rows isolate owner arrangement and component delivery.
fn merge_pair(runner: &mut GameRunner, host: ObjectId, rider: ObjectId) {
    engine::game::merge::merge_object_onto(
        runner.state_mut(),
        rider,
        host,
        engine::game::merge::MergeSide::Bottom,
        &mut Vec::new(),
    );
}

fn round_trip_arrangement(runner: &mut GameRunner) {
    runner
        .state()
        .resolution_stack
        .validate_at_rest(&runner.state().waiting_for)
        .unwrap();
    let saved =
        serde_json::to_string(&PersistedGameState::capture(runner.state().clone())).unwrap();
    let restored = serde_json::from_str::<PersistedGameState>(&saved)
        .unwrap()
        .into_game_state()
        .unwrap();
    restored
        .resolution_stack
        .validate_at_rest(&restored.waiting_for)
        .unwrap();
    *runner.state_mut() = restored;
}

fn assert_arrangement_finished(runner: &GameRunner) {
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert!(runner.state().stack.is_empty());
    assert!(runner.state().resolution_stack.is_empty());
}

fn cast_mutate_under(runner: &mut GameRunner, rider: ObjectId, host: ObjectId) {
    let mutate = runner
        .cast(rider)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Mutate)
        .target_object(host)
        .resolve();
    assert!(matches!(
        mutate.final_waiting_for(),
        WaitingFor::MutateMergeChoice { player: P0, .. }
    ));
    runner
        .act(GameAction::ChooseMutateMergeSide {
            side: engine::game::merge::MergeSide::Bottom,
        })
        .expect("mutate under the host");
    assert_eq!(
        runner.state().objects[&host].merged_components,
        vec![host, rider]
    );
    runner.advance_until_stack_empty();
    assert_arrangement_finished(runner);
}

/// CR 401.4 + CR 730.3a: P0 places the physical cards A,C,B, interleaving
/// C between the components of one permanent. P1 supplies an independent
/// bottom order; no permanent leaves while either owner is still choosing.
#[test]
fn hallowed_burial_interleaves_components_with_an_ordinary_creature() {
    assert_eq!(
        hallowed_burial_public_view([0, 2, 1]),
        hallowed_burial_public_view([2, 1, 0]),
        "CR 401.4: P0's private ranks do not affect P1's view or the public move order"
    );
}

fn hallowed_burial_public_view(
    order: [usize; 3],
) -> (Vec<ObjectId>, serde_json::Value, serde_json::Value) {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let mut mana = burial_mana();
    mana.extend(
        [
            ManaType::Green,
            ManaType::Green,
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Colorless,
            ManaType::Colorless,
        ]
        .into_iter()
        .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    let sentinel = scenario.add_real_card(P0, "Plains", Zone::Library, db);
    let p1_sentinel = scenario.add_real_card(P1, "Forest", Zone::Library, db);
    let host = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let rider = scenario.add_real_card(P0, "Brokkos, Apex of Forever", Zone::Hand, db);
    let ordinary = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let p1_a = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let p1_b = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let burial = add_hallowed_burial(&mut scenario);
    let draws: [_; 4] =
        std::array::from_fn(|_| scenario.add_real_card(P0, "Reach Through Mists", Zone::Hand, db));
    let mut runner = scenario.build();
    cast_mutate_under(&mut runner, rider, host);
    let cast = runner.cast(burial).resolve();
    let group = assert_physical_order_prompt(
        &runner,
        P0,
        LibraryPosition::Bottom,
        &[ordinary, host, rider],
    );
    let movers = [host, rider, ordinary, p1_a, p1_b];
    assert_arrivals_pending(&runner, cast.events(), &movers);
    let physical = [host, rider, ordinary];
    let submitted = order.map(|index| physical[index]);
    let mut events = cast.events().to_vec();
    events.extend(
        runner
            .act(GameAction::SelectCards {
                cards: submitted.to_vec(),
            })
            .unwrap()
            .events,
    );
    assert_eq!(
        assert_physical_order_prompt(&runner, P1, LibraryPosition::Bottom, &[p1_a, p1_b]),
        group,
        "separate owner prompts name the same staged move"
    );
    assert_arrivals_pending(&runner, &events, &movers);
    assert_eq!(library(&runner, P0), [sentinel]);
    assert_eq!(library(&runner, P1), [p1_sentinel]);
    let waiting_view = filter_state_for_viewer(runner.state(), P1);
    assert!(waiting_view.pending_mass_library_order_choice.is_none());
    assert!(waiting_view.resolution_stack.is_empty());
    assert!(matches!(
        &waiting_view.waiting_for,
        WaitingFor::DigRestSplitChoice {
            player: P1,
            completion: None,
            ..
        }
    ));
    let waiting_view = serde_json::to_value(waiting_view).unwrap();
    events.extend(
        runner
            .act(GameAction::SelectCards {
                cards: vec![p1_b, p1_a],
            })
            .expect("P1 submits a separate order")
            .events,
    );
    assert_eq!(
        library(&runner, P0),
        [sentinel].into_iter().chain(submitted).collect::<Vec<_>>()
    );
    assert_eq!(library(&runner, P1), vec![p1_sentinel, p1_b, p1_a]);
    assert_arrival_occurrences(
        &events,
        &[
            (rider, None, Zone::Library),
            (ordinary, Some(Zone::Battlefield), Zone::Library),
            (host, Some(Zone::Battlefield), Zone::Library),
        ],
    );
    assert_arrangement_finished(&runner);
    let public_departures: Vec<_> = filter_events_for_viewer(&events, runner.state(), P1)
        .into_iter()
        .filter_map(|event| {
            let GameEvent::ZoneChanged {
                object_id,
                from: _,
                to: Zone::Library,
                record: _,
            } = event
            else {
                return None;
            };
            Some(object_id)
        })
        .collect();
    assert_eq!(public_departures.len(), 5, "the public saw all five moves");
    let settled_view = serde_json::to_value(filter_state_for_viewer(runner.state(), P1)).unwrap();

    for (draw, expected) in draws.into_iter().zip([sentinel].into_iter().chain(submitted)) {
        let outcome = runner.cast(draw).resolve();
        let drawn: Vec<_> = outcome
            .events()
            .iter()
            .filter_map(|event| {
                let GameEvent::CardDrawn {
                    player_id: P0,
                    object_id,
                    ..
                } = event
                else {
                    return None;
                };
                Some(*object_id)
            })
            .collect();
        assert_eq!(drawn, [expected], "Bottom draws follow the submitted order");
    }
    (public_departures, waiting_view, settled_view)
}

/// CR 401.4 + CR 730.3a: the owner may interleave components with another
/// enchantment. CR 401.2: revealing the same top card in both runs doesn't
/// reveal the order beneath it.
#[test]
fn harmonic_convergence_top_interleave_keeps_inherited_order() {
    assert_eq!(
        harmonic_convergence_public_view([0, 1, 2]),
        harmonic_convergence_public_view([0, 2, 1]),
        "the same revealed top must not disclose different hidden ranks"
    );
}

fn harmonic_convergence_public_view(
    order: [usize; 3],
) -> ([serde_json::Value; 2], Vec<GameEvent>, [serde_json::Value; 2]) {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(
        P0,
        [
            ManaType::Green,
            ManaType::Green,
            ManaType::Green,
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
        ]
        .into_iter()
        .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![]))
        .collect(),
    );
    let sentinel = scenario.add_real_card(P0, "Forest", Zone::Library, db);
    // Magus has Future Sight's printed ability, but is not an enchantment
    // and therefore continues to reveal the top after Harmonic Convergence.
    scenario.add_real_card(P0, "Magus of the Future", Zone::Battlefield, db);
    let host = scenario.add_real_card(P0, "Eidolon of Obstruction", Zone::Battlefield, db);
    let rider = scenario.add_real_card(P0, "Gemrazer", Zone::Hand, db);
    let ordinary = scenario.add_real_card(P0, "Circle of Protection: Red", Zone::Battlefield, db);
    let spell = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Harmonic Convergence",
            true,
            "Put all enchantments on top of their owners' libraries.",
        )
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Green],
            generic: 2,
        })
        .id();
    let draws: [_; 3] =
        std::array::from_fn(|_| scenario.add_real_card(P0, "Reach Through Mists", Zone::Hand, db));
    let mut runner = scenario.build();
    cast_mutate_under(&mut runner, rider, host);
    let cast = runner.cast(spell).resolve();
    assert_physical_order_prompt(&runner, P0, LibraryPosition::Top, &[host, rider, ordinary]);
    assert_arrivals_pending(&runner, cast.events(), &[host, rider, ordinary]);
    assert_eq!(library(&runner, P0), [sentinel]);
    let mut public_events = filter_events_for_viewer(cast.events(), runner.state(), P1);
    let waiting_view = [
        filter_state_for_viewer(runner.state(), P1),
        filter_state_for_unseated_viewer(runner.state()),
    ]
    .map(|view| {
        assert_eq!(view.players[0].library.front(), Some(&sentinel));
        assert_eq!(view.objects[&sentinel].name, "Forest");
        let permanent = &view.objects[&host];
        assert_eq!(permanent.name, "Eidolon of Obstruction");
        assert_eq!(permanent.merged_components, [host, rider]);
        assert!(permanent.keywords.contains(&Keyword::Reach));
        assert!(permanent.keywords.contains(&Keyword::Trample));
        serde_json::to_value(view).unwrap()
    });

    let physical = [rider, ordinary, host];
    let submitted = order.map(|index| physical[index]);
    let placed = runner
        .act(GameAction::SelectCards {
            cards: submitted.to_vec(),
        })
        .unwrap();
    assert_eq!(
        library(&runner, P0),
        [submitted[0], submitted[1], submitted[2], sentinel]
    );
    let deliveries = filter_events_for_viewer(&placed.events, runner.state(), P1);
    assert_arrival_occurrences(
        &deliveries,
        &[
            (rider, None, Zone::Library),
            (host, Some(Zone::Battlefield), Zone::Library),
            (ordinary, Some(Zone::Battlefield), Zone::Library),
        ],
    );
    public_events.extend(deliveries);
    assert_arrangement_finished(&runner);
    let settled_view = [
        filter_state_for_viewer(runner.state(), P1),
        filter_state_for_unseated_viewer(runner.state()),
    ]
    .map(|view| {
        assert_eq!(view.players[0].library.front(), Some(&rider));
        assert_eq!(view.objects[&rider].name, "Gemrazer");
        for hidden in [host, ordinary, sentinel] {
            assert!(!view.objects[&hidden].display_visible_to_viewer);
        }
        serde_json::to_value(view).unwrap()
    });

    for (draw, expected) in draws.into_iter().zip(submitted) {
        let outcome = runner.cast(draw).resolve();
        let visible_draws = |viewer| {
            filter_events_for_viewer(outcome.events(), runner.state(), viewer)
                .into_iter()
                .filter_map(|event| {
                    let GameEvent::CardDrawn {
                        player_id: P0,
                        object_id,
                        nth_in_turn: _,
                        nth_in_step: _,
                    } = event
                    else {
                        return None;
                    };
                    Some(object_id)
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(visible_draws(P0), [expected], "the owner draws the submitted ranks");
        assert!(visible_draws(P1).is_empty());
        assert_eq!(zone(&runner, expected), Zone::Hand);
    }
    (waiting_view, public_events, settled_view)
}

fn incarnation(runner: &GameRunner, id: ObjectId) -> ObjectIncarnationRef {
    ObjectIncarnationRef::from_object(&runner.state().objects[&id])
}

fn assert_staged_component_pause(
    runner: &GameRunner,
    host: ObjectIncarnationRef,
    rider: ObjectIncarnationRef,
    ordinary: ObjectIncarnationRef,
    asking: ObjectIncarnationRef,
) -> LogicalZoneChangeGroupId {
    let batch = runner.state().active_batch_delivery().unwrap();
    assert!(batch.component_delivery_parent.is_none());
    let group = &batch.logical_zone_change_group;
    let mut logical_members = group.announced_members.clone();
    logical_members.sort_unstable();
    let mut expected_logical = [host, ordinary];
    expected_logical.sort_unstable();
    assert_eq!(logical_members, expected_logical);
    let mut departures: Vec<_> = group
        .prospective_battlefield_members
        .iter()
        .map(|member| member.identity)
        .collect();
    departures.sort_unstable();
    assert_eq!(departures, expected_logical);
    assert!(group.all_origin_occurrences.is_empty());
    let staged = batch.staged.as_ref().unwrap();
    assert_eq!(staged.stage, BatchDeliveryStage::Approving);
    assert_eq!(staged.asking, Some(asking));
    assert!(staged.arrangements.is_empty());
    let mut physical_members: Vec<_> = staged.members.iter().map(|member| member.identity).collect();
    physical_members.sort_unstable();
    let mut expected_physical = [host, rider, ordinary];
    expected_physical.sort_unstable();
    assert_eq!(physical_members, expected_physical);
    assert_eq!(incarnation(runner, host.object_id), host);
    assert_eq!(incarnation(runner, rider.object_id), rider);
    assert!(runner.state().objects[&host.object_id].merged_components.contains(&rider.object_id));
    assert!(runner.state().objects[&rider.object_id].split_from_merge_survivor.is_none());
    group.logical_group_id
}

/// CR 903.9b + CR 730.3a: the absorbed commander's replacement pauses the same
/// staged owner as the logical departure. Both that pause and the later order
/// over the final arrivals survive checked restore.
#[test]
fn hallowed_burial_component_commander_pause_round_trips_the_inherited_arrangement() {
    let mut scenario =
        GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    scenario.with_library_top(P0, &["Sentinel"]);
    let (host, rider) = add_component_pair(&mut scenario, P0, true);
    let ordinary = scenario.add_creature(P0, "Ordinary creature", 2, 2).id();
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    merge_pair(&mut runner, host, rider);
    let sentinel = library(&runner, P0)[0];
    let host_ref = incarnation(&runner, host);
    let rider_ref = incarnation(&runner, rider);
    let ordinary_ref = incarnation(&runner, ordinary);
    let cast = runner.cast(burial).resolve();
    assert!(matches!(
        cast.final_waiting_for(),
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    let movers = [host, rider, ordinary];
    assert_arrivals_pending(&runner, cast.events(), &movers);
    let group = assert_staged_component_pause(&runner, host_ref, rider_ref, ordinary_ref, rider_ref);
    round_trip_arrangement(&mut runner);
    assert_eq!(
        assert_staged_component_pause(&runner, host_ref, rider_ref, ordinary_ref, rider_ref),
        group
    );
    let answered = runner
        .act(GameAction::ChooseReplacement { index: 1 })
        .unwrap();
    assert_arrivals_pending(&runner, &answered.events, &movers);
    assert_eq!(library(&runner, P0), [sentinel]);
    assert_eq!(
        assert_physical_order_prompt(&runner, P0, LibraryPosition::Bottom, &movers),
        group
    );
    round_trip_arrangement(&mut runner);
    assert_eq!(
        assert_physical_order_prompt(&runner, P0, LibraryPosition::Bottom, &movers),
        group
    );
    let delivered = runner
        .act(GameAction::SelectCards {
            cards: vec![rider, ordinary, host],
        })
        .unwrap();
    assert_arrival_occurrences(
        &delivered.events,
        &[
            (host, Some(Zone::Battlefield), Zone::Library),
            (rider, None, Zone::Library),
            (ordinary, Some(Zone::Battlefield), Zone::Library),
        ],
    );
    assert_eq!(library(&runner, P0), vec![sentinel, rider, ordinary, host]);
    assert_arrangement_finished(&runner);
}

const OTRIMI_ORACLE: &str = "Mutate {1}{B}{G}{U} (If you cast this spell for its mutate cost, put it over or under target non-Human creature you own. They mutate into the creature on top plus all abilities from under it.)\nTrample\nWhenever this creature deals combat damage to a player, return target creature card with mutate from your graveyard to your hand.";

enum CommanderReturnChoice {
    Accept,
    Decline,
}

fn check_hallowed_burial_commander_host_round_trip(
    ordinary_owner: Option<PlayerId>,
    choice: CommanderReturnChoice,
) {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario =
        GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let mut mana = burial_mana();
    mana.extend(
        [
            ManaType::Black,
            ManaType::Black,
            ManaType::Green,
            ManaType::Blue,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
        ]
        .into_iter()
        .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    let sentinel = scenario.add_real_card(P0, "Island", Zone::Library, db);
    let host = scenario.add_real_card(P0, "Brokkos, Apex of Forever", Zone::Command, db);
    scenario.with_commander(host);
    let rider = scenario.add_real_card(P0, "Insatiable Hemophage", Zone::Hand, db);
    let ordinary = ordinary_owner
        .map(|owner| scenario.add_real_card(owner, "Grizzly Bears", Zone::Battlefield, db));
    let opponent_sentinel = (ordinary_owner == Some(P1))
        .then(|| scenario.add_real_card(P1, "Forest", Zone::Library, db));
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    runner
        .cast(host)
        .alternative_cast(AlternativeCastDecision::Normal)
        .resolve();
    assert_eq!(zone(&runner, host), Zone::Battlefield);
    cast_mutate_under(&mut runner, rider, host);
    let host_ref = incarnation(&runner, host);
    let rider_ref = incarnation(&runner, rider);
    let ordinary_ref = ordinary.map(|id| incarnation(&runner, id));
    let cast = runner.cast(burial).resolve();
    assert!(matches!(
        cast.final_waiting_for(),
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    let mut movers = vec![host, rider];
    movers.extend(ordinary);
    assert_arrivals_pending(&runner, cast.events(), &movers);
    let group = if let Some(ordinary_ref) = ordinary_ref {
        Some(assert_staged_component_pause(
            &runner,
            host_ref,
            rider_ref,
            ordinary_ref,
            host_ref,
        ))
    } else {
        let child = runner.state().active_batch_delivery().unwrap();
        assert_eq!(
            child.component_delivery_parent.as_ref().unwrap().member,
            host_ref
        );
        None
    };
    round_trip_arrangement(&mut runner);
    if let Some(ordinary_ref) = ordinary_ref {
        assert_eq!(
            Some(assert_staged_component_pause(
                &runner,
                host_ref,
                rider_ref,
                ordinary_ref,
                host_ref,
            )),
            group
        );
    }
    let (index, host_destination) = match choice {
        CommanderReturnChoice::Accept => (0, Zone::Command),
        CommanderReturnChoice::Decline => (1, Zone::Library),
    };
    let answered = runner.act(GameAction::ChooseReplacement { index }).unwrap();
    let accept_command = host_destination == Zone::Command;
    let mut events = answered.events;
    if let Some(ordinary) = ordinary.filter(|_| ordinary_owner == Some(P0)) {
        let mut submitted = vec![rider, ordinary];
        if !accept_command {
            submitted.push(host);
        }
        assert_arrivals_pending(&runner, &events, &movers);
        assert_eq!(library(&runner, P0), [sentinel]);
        assert_eq!(
            Some(assert_physical_order_prompt(
                &runner,
                P0,
                LibraryPosition::Bottom,
                &submitted,
            )),
            group
        );
        events.extend(
            runner
                .act(GameAction::SelectCards { cards: submitted })
                .unwrap()
                .events,
        );
    } else if accept_command {
        assert!(
            matches!(runner.state().waiting_for, WaitingFor::Priority { player: _ }),
            "the redirect leaves at most one arrival in each library, so nobody orders"
        );
    }
    if ordinary.is_none() && !accept_command {
        match &runner.state().waiting_for {
            WaitingFor::DigRestSplitChoice {
                player: P0,
                library_owner: P0,
                cards,
                top_count: 0,
                bottom_count: 2,
                ..
            } => {
                let mut offered = cards.clone();
                offered.sort_unstable();
                let mut expected = vec![host, rider];
                expected.sort_unstable();
                assert_eq!(offered, expected);
            }
            other => panic!("expected lone merged permanent's component order, got {other:?}"),
        }
        runner
            .act(GameAction::SelectCards {
                cards: vec![rider, host],
            })
            .unwrap();
    }
    let mut expected_library = vec![sentinel];
    if let Some(ordinary) = ordinary {
        expected_library.push(rider);
        if ordinary_owner == Some(P0) {
            expected_library.push(ordinary);
        } else {
            assert_eq!(library(&runner, P1), [opponent_sentinel.unwrap(), ordinary]);
        }
        if !accept_command {
            expected_library.push(host);
        }
        assert_eq!(zone(&runner, ordinary), Zone::Library);
        assert_arrival_occurrences(
            &events,
            &[
                (host, Some(Zone::Battlefield), host_destination),
                (rider, None, Zone::Library),
                (ordinary, Some(Zone::Battlefield), Zone::Library),
            ],
        );
    } else if accept_command {
        expected_library.push(rider);
        assert!(!events.iter().any(|event| matches!(
            event,
            GameEvent::ZoneChanged { object_id, to: Zone::Library, .. } if *object_id == host
        )));
    } else {
        expected_library.extend([rider, host]);
    }
    assert_eq!(library(&runner, P0), expected_library);
    assert_eq!(zone(&runner, host), host_destination);
    assert_eq!(
        runner.state().objects[&rider].split_from_merge_survivor,
        Some(ObjectIncarnationRef::of(host, host_ref.incarnation + 1)),
        "the delivered rider points at the exact successor in either destination"
    );
    assert_eq!(zone(&runner, rider), Zone::Library);
    assert_eq!(zone(&runner, burial), Zone::Graveyard);
    assert_arrangement_finished(&runner);
}

/// CR 903.9b + CR 903.9c: Brokkos is the representing permanent, with
/// Insatiable Hemophage underneath. Accepting the restored replacement puts
/// only Brokkos in the command zone; the sole library arrival needs no order.
#[test]
fn hallowed_burial_lone_commander_host_accepts_command_after_round_trip() {
    check_hallowed_burial_commander_host_round_trip(None, CommanderReturnChoice::Accept);
}

/// CR 903.9b + CR 730.3a: declining Brokkos's replacement leaves two cards
/// for the owner to arrange.
#[test]
fn hallowed_burial_lone_commander_host_declines_command_after_round_trip() {
    check_hallowed_burial_commander_host_round_trip(None, CommanderReturnChoice::Decline);
}

/// CR 903.9b + CR 903.9c + CR 401.4: after the redirect, only the other two
/// cards are offered to their owner.
#[test]
fn hallowed_burial_interleaved_commander_host_accepts_command_after_round_trip() {
    check_hallowed_burial_commander_host_round_trip(Some(P0), CommanderReturnChoice::Accept);
}

/// CR 903.9b + CR 730.3a + CR 401.4: declining Brokkos's replacement offers
/// all three physical cards in one order prompt.
#[test]
fn hallowed_burial_interleaved_commander_host_declines_command_after_round_trip() {
    check_hallowed_burial_commander_host_round_trip(Some(P0), CommanderReturnChoice::Decline);
}

/// CR 401.4: Brokkos goes to Command and each owner receives exactly one card
/// at Bottom. This is a mixed batch, but neither owner has an order to choose.
#[test]
fn hallowed_burial_redirected_mixed_singletons_need_no_order() {
    check_hallowed_burial_commander_host_round_trip(Some(P1), CommanderReturnChoice::Accept);
}

/// CR 903.9b + CR 730.3a + CR 401.4: declining the command-zone replacement
/// leaves the merged permanent's component order pending, and that pending
/// choice survives a save/reopen before the resumed admission delivers.
#[test]
fn hallowed_burial_declined_component_order_survives_round_trip_and_continues() {
    let mut scenario =
        GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    scenario.with_library_top(P0, &["Sentinel"]);
    let host = scenario
        .add_creature_from_oracle(P0, "Otrimi, the Ever-Playful", 6, 6, OTRIMI_ORACLE)
        .with_subtypes(vec!["Nightmare", "Beast"])
        .commander()
        .id();
    let rider = scenario
        .add_creature_to_hand_from_oracle(P0, "Gemrazer", 4, 4, GEMRAZER_ORACLE)
        .with_subtypes(vec!["Beast"])
        .id();
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    merge_pair(&mut runner, host, rider);
    let sentinel = library(&runner, P0)[0];
    let cast = runner.cast(burial).resolve();
    // One merged permanent, one owner: the pending replacement is the first
    // pause (the component order only follows a decline).
    assert!(matches!(
        cast.final_waiting_for(),
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    // Save/reopen before the decline: the resumable replacement pause is intact.
    round_trip_arrangement(&mut runner);
    let declined = runner
        .act(GameAction::ChooseReplacement { index: 1 })
        .expect("P0 declines the command-zone replacement");
    assert_eq!(
        put_at_library_position_resolutions(&declined.events),
        0,
        "the declined host still owes its component order"
    );
    match &runner.state().waiting_for {
        WaitingFor::DigRestSplitChoice { player, cards, .. } => {
            assert_eq!(*player, P0);
            let mut offered = cards.clone();
            offered.sort_unstable();
            let mut expected = vec![host, rider];
            expected.sort_unstable();
            assert_eq!(offered, expected);
        }
        other => panic!("expected lone merged permanent's component order, got {other:?}"),
    }
    // Save/reopen with the component-order choice pending, then finish it.
    round_trip_arrangement(&mut runner);
    runner
        .act(GameAction::SelectCards {
            cards: vec![rider, host],
        })
        .expect("P0 submits the resumed component order");
    assert_eq!(
        library(&runner, P0),
        vec![sentinel, rider, host],
        "the declined host and its rider land in submitted order"
    );
    assert_eq!(zone(&runner, host), Zone::Library);
    assert_eq!(zone(&runner, rider), Zone::Library);
    assert_eq!(zone(&runner, burial), Zone::Graveyard);
    assert!(
        runner.state().active_batch_delivery().is_none(),
        "the resumed order settles its batch owner"
    );
    assert_arrangement_finished(&runner);
}

/// CR 730.3c + CR 401.4 + CR 401.7: a merged permanent put "just beneath the
/// top X cards" makes its components one owner arrangement at a fixed slot, and
/// that pending fixed-depth arrangement is a savable state: capture, reopen and
/// finish it.
#[test]
fn unexpectedly_absent_fixed_depth_component_arrangement_survives_reopen() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(
        P0,
        [ManaType::White, ManaType::White, ManaType::White]
            .into_iter()
            .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![]))
            .collect(),
    );
    let absent = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Unexpectedly Absent",
            false,
            "Put target nonland permanent into its owner's library just beneath the top X cards of that library.",
        )
        .with_mana_cost(engine::types::mana::ManaCost::Cost {
            shards: vec![
                engine::types::mana::ManaCostShard::X,
                engine::types::mana::ManaCostShard::White,
                engine::types::mana::ManaCostShard::White,
            ],
            generic: 0,
        })
        .id();
    let host = scenario.add_creature(P1, "Merged host", 3, 3).id();
    let rider = scenario.add_creature(P1, "Merged rider", 2, 2).id();
    scenario.with_library_top(P1, &["Sentinel"]);
    let mut runner = scenario.build();
    merge_pair(&mut runner, host, rider);
    let sentinel = library(&runner, P1)[0];

    runner.cast(absent).target_object(host).x(1).commit();
    if matches!(runner.state().waiting_for, WaitingFor::ChooseXValue { .. }) {
        runner.act(GameAction::ChooseX { value: 1 }).unwrap();
    }
    if matches!(
        runner.state().waiting_for,
        WaitingFor::TriggerTargetSelection { .. } | WaitingFor::TargetSelection { .. }
    ) {
        runner
            .act(GameAction::ChooseTarget {
                target: Some(engine::types::ability::TargetRef::Object(host)),
            })
            .unwrap();
    }
    for _ in 0..16 {
        match &runner.state().waiting_for {
            WaitingFor::ReplacementChoice { .. } => {
                runner
                    .act(GameAction::ChooseReplacement { index: 0 })
                    .unwrap();
            }
            WaitingFor::ChooseXValue { .. } => {
                runner.act(GameAction::ChooseX { value: 1 }).unwrap();
            }
            WaitingFor::DigRestSplitChoice { .. } => break,
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => break,
            _ => {
                runner.act(GameAction::PassPriority).unwrap();
            }
        }
    }
    let WaitingFor::DigRestSplitChoice { player, cards, .. } = &runner.state().waiting_for else {
        panic!(
            "the fixed-depth component arrangement must pause for its owner: {:?} host={:?} rider={:?} lib={:?}",
            runner.state().waiting_for,
            zone(&runner, host),
            zone(&runner, rider),
            library(&runner, P1)
        );
    };
    assert_eq!(*player, P1);
    let mut offered = cards.clone();
    offered.sort_unstable();
    let mut expected = vec![host, rider];
    expected.sort_unstable();
    assert_eq!(offered, expected);

    // The blocker: this pending fixed-slot arrangement must pass persistence
    // validation, so the game can be saved and reopened here.
    round_trip_arrangement(&mut runner);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::DigRestSplitChoice { player, .. } if player == P1
    ));
    runner
        .act(GameAction::SelectCards {
            cards: vec![rider, host],
        })
        .expect("P1 submits the reopened fixed-depth arrangement");
    assert_eq!(
        library(&runner, P1),
        vec![sentinel, rider, host],
        "the X=1 slot keeps one card above the pair, submitted in top-down order"
    );
    assert_eq!(zone(&runner, host), Zone::Library);
    assert_eq!(zone(&runner, rider), Zone::Library);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

/// CR 903.9b + CR 401.4: the logical replacement sweep pauses on a different
/// commander while the merged permanent's exact move is already approved.
/// Checked restore retains that approval; declining lets the physical order
/// be offered, and delivery honours it.
#[test]
fn hallowed_burial_commander_first_pause_round_trips_logical_component_approval() {
    let mut scenario =
        GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    scenario.with_library_top(P0, &["Sentinel"]);
    let commander = scenario
        .add_creature(P0, "Commander", 2, 2)
        .commander()
        .id();
    let (host, rider) = add_component_pair(&mut scenario, P0, false);
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    merge_pair(&mut runner, host, rider);
    let sentinel = library(&runner, P0)[0];
    let commander_ref = incarnation(&runner, commander);
    let host_ref = incarnation(&runner, host);
    let cast = runner.cast(burial).resolve();
    let movers = [commander, host, rider];
    assert_arrivals_pending(&runner, cast.events(), &movers);
    assert!(matches!(
        cast.final_waiting_for(),
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    round_trip_arrangement(&mut runner);
    let owner = runner.state().active_batch_delivery().unwrap();
    assert!(owner.component_delivery_parent.is_none());
    let group = owner.logical_zone_change_group.logical_group_id;
    let staged = owner.staged.as_ref().unwrap();
    assert_eq!(staged.stage, BatchDeliveryStage::Approving);
    let member = staged
        .members
        .iter()
        .find(|member| member.identity == host_ref)
        .unwrap();
    assert_eq!(member.state, StagedBatchMemberState::Approved);
    assert!(
        member.held_decision.is_none(),
        "the merged permanent needs no logical replacement choice"
    );
    assert!(
        matches!(
            member.approved_event,
            Some(engine::types::proposed_event::ProposedEvent::ZoneChange {
                object_id,
                to: Zone::Library,
                ..
            }) if object_id == host
        ),
        "the sweep approved the merged permanent's own library move, got {:?}",
        member.approved_event
    );
    assert_eq!(
        staged.asking,
        Some(commander_ref),
        "the commander's choice is the one asked"
    );
    assert!(
        staged.arrangements.is_empty(),
        "no order exists before replacements"
    );
    assert_eq!(
        staged.members.len(),
        2,
        "only the logical moves are staged yet"
    );
    assert_eq!(runner.state().objects[&host].merged_components, [host, rider]);
    let answered = runner
        .act(GameAction::ChooseReplacement { index: 1 })
        .unwrap();
    assert_arrivals_pending(&runner, &answered.events, &movers);
    assert_eq!(library(&runner, P0), [sentinel]);
    assert_eq!(
        assert_physical_order_prompt(&runner, P0, LibraryPosition::Bottom, &movers),
        group
    );
    runner
        .act(GameAction::SelectCards {
            cards: vec![commander, rider, host],
        })
        .unwrap();
    assert_eq!(library(&runner, P0), vec![sentinel, commander, rider, host]);
    assert_arrangement_finished(&runner);
}

/// CR 730.3a: without an outer submitted order a lone merged permanent still
/// obtains the ordinary component order prompt.
#[test]
fn hallowed_burial_lone_merged_permanent_keeps_component_order_prompt() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    scenario.with_library_top(P0, &["Sentinel"]);
    let (host, rider) = add_component_pair(&mut scenario, P0, false);
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    merge_pair(&mut runner, host, rider);
    let sentinel = library(&runner, P0)[0];
    let cast = runner.cast(burial).resolve();
    match cast.final_waiting_for() {
        WaitingFor::DigRestSplitChoice { cards, .. } => {
            let mut offered = cards.clone();
            offered.sort_unstable();
            let mut expected = vec![host, rider];
            expected.sort_unstable();
            assert_eq!(offered, expected);
        }
        other => panic!("expected standalone component order, got {other:?}"),
    }
    runner
        .act(GameAction::SelectCards {
            cards: vec![rider, host],
        })
        .unwrap();
    assert_eq!(library(&runner, P0), vec![sentinel, rider, host]);
    assert_arrangement_finished(&runner);
}

/// CR 800.4a + CR 730.3: P1 reanimates P0's Bears under their own control.
/// The physical order offer leaves the merged permanent live. P1's concession
/// exiles both cards without an independent battlefield departure for Brokkos.
#[test]
fn hallowed_burial_conceding_non_owner_controller_exiles_the_live_merge() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let mut mana = burial_mana();
    mana.extend(
        [
            ManaType::Green,
            ManaType::Green,
            ManaType::Blue,
            ManaType::Colorless,
            ManaType::Colorless,
        ]
        .into_iter()
        .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    scenario.with_mana_pool(
        P1,
        vec![ManaUnit::new(ManaType::Black, ObjectId(0), false, vec![])],
    );
    let p0_top = scenario.add_real_card(P0, "Plains", Zone::Library, db);
    let p2_top = scenario.add_real_card(P2, "Forest", Zone::Library, db);
    let host = scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, db);
    let rider = scenario.add_real_card(P0, "Brokkos, Apex of Forever", Zone::Hand, db);
    let survivor = scenario.add_real_card(P2, "Grizzly Bears", Zone::Battlefield, db);
    scenario.add_real_card(P1, "Leyline of Anticipation", Zone::Battlefield, db);
    let reanimate = scenario.add_real_card(P1, "Reanimate", Zone::Hand, db);
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();

    // Leyline lets P1 cast the sorcery on P0's turn, without acquiring the
    // Bears through a control effect that would end on concession.
    runner.act(GameAction::PassPriority).unwrap();
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P1 }
    );
    runner.cast(reanimate).target_object(host).resolve();
    assert_eq!(zone(&runner, host), Zone::Battlefield);
    assert_eq!(runner.state().objects[&host].base_controller, Some(P1));
    cast_mutate_under(&mut runner, rider, host);
    let incarnations = [host, rider].map(|id| incarnation(&runner, id));

    let cast = runner.cast(burial).resolve();
    assert_physical_order_prompt(&runner, P0, LibraryPosition::Bottom, &[host, rider]);
    assert_arrivals_pending(&runner, cast.events(), &[host, rider, survivor]);
    assert_eq!([host, rider].map(|id| incarnation(&runner, id)), incarnations);
    let permanent = &runner.state().objects[&host];
    assert_eq!((permanent.owner, permanent.controller), (P0, P1));
    assert_eq!(permanent.merged_components, [host, rider]);
    assert_eq!(runner.state().objects[&rider].owner, P0);
    assert!(
        runner.state().objects[&rider]
            .split_from_merge_survivor
            .is_none()
    );
    let spectator = filter_state_for_viewer(runner.state(), P2);
    assert_eq!(spectator.objects[&host].name, "Grizzly Bears");
    assert!(spectator.objects[&host].keywords.contains(&Keyword::Trample));

    let departure = runner.act(GameAction::Concede { player_id: P1 }).unwrap();
    assert!(runner.state().players[1].is_eliminated);
    assert_eq!(zone(&runner, host), Zone::Exile);
    assert_eq!(zone(&runner, rider), Zone::Exile);
    assert_arrival_occurrences(
        &departure.events,
        &[
            (host, Some(Zone::Battlefield), Zone::Exile),
            (rider, None, Zone::Exile),
            (survivor, Some(Zone::Battlefield), Zone::Library),
        ],
    );
    assert_eq!(library(&runner, P0), [p0_top]);
    assert_eq!(library(&runner, P2), [p2_top, survivor]);
    assert_eq!(put_at_library_position_resolutions(&departure.events), 1);
    assert_arrangement_finished(&runner);
}

/// CR 800.4a + CR 401.4: the owner's departure prunes the merged permanent
/// before expansion or prunes all its physical entries once the order is live.
/// The surviving owners' singleton arrivals finish without an order prompt.
#[test]
fn hallowed_burial_owner_concedes_during_replacement_or_physical_arrangement() {
    for decline_before_conceding in [false, true] {
        let mut scenario =
            GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 3, 42);
        scenario.at_phase(Phase::PreCombatMain);
        scenario.with_mana_pool(P0, burial_mana());
        for player in [P0, P1, P2] {
            scenario.with_library_top(player, &["Sentinel"]);
        }
        let a = scenario.add_creature(P0, "P0 creature", 2, 2).id();
        let (host, rider) = add_component_pair(&mut scenario, P1, false);
        let commander = scenario
            .add_creature(P1, "Commander", 2, 2)
            .commander()
            .id();
        let b = scenario.add_creature(P2, "P2 creature", 2, 2).id();
        let burial = add_hallowed_burial(&mut scenario);
        let mut runner = scenario.build();
        merge_pair(&mut runner, host, rider);
        let l0 = library(&runner, P0)[0];
        let l1 = library(&runner, P1)[0];
        let l2 = library(&runner, P2)[0];
        let cast = runner.cast(burial).resolve();
        assert!(matches!(
            cast.final_waiting_for(),
            WaitingFor::ReplacementChoice { player: P1, .. }
        ));
        let movers = [a, host, rider, commander, b];
        assert_arrivals_pending(&runner, cast.events(), &movers);
        let group = runner
            .state()
            .active_batch_delivery()
            .unwrap()
            .logical_zone_change_group
            .logical_group_id;
        if decline_before_conceding {
            let declined = runner
                .act(GameAction::ChooseReplacement { index: 1 })
                .unwrap();
            assert_arrivals_pending(&runner, &declined.events, &movers);
            assert_eq!(
                assert_physical_order_prompt(
                    &runner,
                    P1,
                    LibraryPosition::Bottom,
                    &[host, rider, commander],
                ),
                group
            );
        }
        assert_eq!(library(&runner, P0), [l0]);
        assert_eq!(library(&runner, P1), [l1]);
        assert_eq!(library(&runner, P2), [l2]);
        let departure = runner.act(GameAction::Concede { player_id: P1 }).unwrap();
        for card in [host, rider, commander] {
            assert_eq!(zone(&runner, card), Zone::Exile);
            assert!(
                !departure.events.iter().any(|event| matches!(
                    event,
                    GameEvent::ZoneChanged { object_id, to: Zone::Library, .. }
                        if *object_id == card
                )),
                "departing owner's card must never be delivered to a library"
            );
        }
        runner
            .state()
            .resolution_stack
            .validate_at_rest(&runner.state().waiting_for)
            .unwrap();
        assert!(runner.state().active_batch_delivery().is_none());
        assert_eq!(library(&runner, P0), [l0, a]);
        assert_eq!(library(&runner, P2), [l2, b]);
        assert_arrival_occurrences(
            &departure.events,
            &[
                (a, Some(Zone::Battlefield), Zone::Library),
                (b, Some(Zone::Battlefield), Zone::Library),
            ],
        );
        assert_arrangement_finished(&runner);
    }
}

/// CR 800.4a + CR 903.9b: a surviving chooser can finish consultation after
/// a different owner's later members have been abandoned.
#[test]
fn hallowed_burial_survivor_commander_choice_skips_a_departed_later_member() {
    let mut scenario =
        GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_mana_pool(P0, burial_mana());
    for player in [P0, P1, P2] {
        scenario.with_library_top(player, &["Sentinel"]);
    }
    let commander = scenario
        .add_creature(P0, "Commander", 2, 2)
        .commander()
        .id();
    let departed = scenario.add_creature(P1, "Departing creature", 2, 2).id();
    let survivor = scenario.add_creature(P2, "Surviving creature", 2, 2).id();
    let burial = add_hallowed_burial(&mut scenario);
    let mut runner = scenario.build();
    let l0 = library(&runner, P0)[0];
    let l2 = library(&runner, P2)[0];
    let cast = runner.cast(burial).resolve();
    assert_bottom_arrangement_prompt(cast.final_waiting_for(), P0, &[commander]);
    for (owner, card) in [(P0, commander), (P1, departed), (P2, survivor)] {
        assert_bottom_arrangement_prompt(&runner.state().waiting_for, owner, &[card]);
        runner
            .act(GameAction::SelectCards { cards: vec![card] })
            .unwrap();
    }
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    runner.act(GameAction::Concede { player_id: P1 }).unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    runner
        .act(GameAction::ChooseReplacement { index: 1 })
        .unwrap();
    assert_eq!(library(&runner, P0), vec![l0, commander]);
    assert_eq!(library(&runner, P2), vec![l2, survivor]);
    assert_eq!(zone(&runner, departed), Zone::Exile);
    assert_eq!(zone(&runner, burial), Zone::Graveyard);
    assert_arrangement_finished(&runner);
}

/// The predecessor writer (`bea11941d`, v0.122.0) asked the owner for Hallowed
/// Burial's order before the CR 903.9b commander choice. These saves are taken
/// at that choice; see each fixture's `.provenance` for the generator and what
/// the predecessor itself did next.
const BASE_9039B_ORDER: &str = include_str!("../fixtures/base_9039b_hallowed_order.json");
const BASE_9039B_MERGED: &str = include_str!("../fixtures/base_9039b_merged_hallowed.json");

/// CR 401.4 + CR 903.9b: a predecessor save in which P0 had already arranged
/// Gemrazer above its commander Otrimi (the reverse of battlefield order) and
/// then paused on the commander's command-zone choice. Checked restore keeps
/// that submitted order: declining puts Otrimi beneath Gemrazer, with no second
/// prompt, and the result survives another save and reopen.
#[test]
fn base_writer_submitted_order_survives_checked_restore_through_the_decline() {
    let restored = serde_json::from_str::<PersistedGameState>(BASE_9039B_ORDER)
        .expect("the predecessor payload decodes")
        .into_game_state()
        .expect("the predecessor payload passes checked restore");
    restored
        .resolution_stack
        .validate_at_rest(&restored.waiting_for)
        .expect("the restored pause validates");
    let mut runner = GameRunner::from_state(restored);
    let (sentinel, otrimi, gemrazer) = (ObjectId(1), ObjectId(2), ObjectId(3));
    assert_eq!(
        runner.state().objects[&otrimi].name,
        "Otrimi, the Ever-Playful"
    );
    assert_eq!(runner.state().objects[&gemrazer].name, "Gemrazer");
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { player: P0, .. }
    ));
    assert_eq!(
        library(&runner, P0),
        vec![sentinel, gemrazer],
        "the card ordered first is already at the bottom"
    );

    runner
        .act(GameAction::ChooseReplacement { index: 1 })
        .expect("P0 keeps its commander out of the command zone");
    assert_eq!(
        library(&runner, P0),
        vec![sentinel, gemrazer, otrimi],
        "the order P0 submitted before the save, not battlefield order"
    );
    assert_arrangement_finished(&runner);
    round_trip_arrangement(&mut runner);
    assert_eq!(library(&runner, P0), vec![sentinel, gemrazer, otrimi]);
    assert_arrangement_finished(&runner);
}

/// CR 616.1 + CR 730.3d + CR 903.9b: the predecessor save of the same pause
/// with Otrimi merged over Gemrazer holds the commander's choice in two batch
/// deliveries that the payload does not relate. The predecessor engine panicked
/// on the decline, live and after restore (see the fixture's `.provenance`).
/// Checked restore refuses the save with a typed error instead of resuming it
/// in a guessed order.
#[test]
fn base_writer_merged_commander_pause_is_rejected_at_checked_restore() {
    let decoded = serde_json::from_str::<PersistedGameState>(BASE_9039B_MERGED)
        .expect("the predecessor payload decodes");
    match decoded.into_game_state() {
        Err(engine::types::game_state::PersistedRestoreError::UnresumableSharedBatchPause {
            member,
        }) => {
            assert_eq!(
                member.object_id,
                ObjectId(2),
                "the commander's pause is named"
            );
        }
        Ok(state) => panic!(
            "the unresumable pause must not restore: {:?}",
            state.waiting_for
        ),
        Err(other) => panic!("expected the typed shared-pause rejection, got {other}"),
    }
}

const EVACUATION_ORACLE: &str = "Return all creatures to their owners' hands.";

/// CR 903.9b + CR 730.3d: Evacuation returns a merged commander (Otrimi over
/// Gemrazer) to its owner's hand. Its owner may put the commander into the
/// command zone instead, and that choice parks the original batch and its
/// linked component child on the same incarnation. The linked pair is a valid
/// save: checked restore accepts it whichever frame it inspects first, and the
/// reopened choice settles either way.
#[test]
fn evacuation_merged_commander_choice_reopens_before_the_answer() {
    for accept_command in [false, true] {
        let mut scenario =
            GameScenario::new_with_format(engine::types::format::FormatConfig::commander(), 2, 42);
        scenario.at_phase(Phase::PreCombatMain);
        let host = scenario
            .add_creature_from_oracle(P0, "Otrimi, the Ever-Playful", 6, 6, OTRIMI_ORACLE)
            .as_legendary()
            .with_subtypes(vec!["Nightmare", "Beast"])
            .commander()
            .id();
        let rider = scenario
            .add_creature_to_hand_from_oracle(P0, "Gemrazer", 4, 4, GEMRAZER_ORACLE)
            .with_subtypes(vec!["Beast"])
            .id();
        let evacuation = scenario
            .add_spell_to_hand_from_oracle(P0, "Evacuation", true, EVACUATION_ORACLE)
            .with_mana_cost(ManaCost::zero())
            .id();
        let mut runner = scenario.build();
        merge_pair(&mut runner, host, rider);
        runner.cast(evacuation).resolve();
        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = runner.state().waiting_for.clone()
        else {
            panic!(
                "expected the commander's CR 903.9b choice, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(player, P0);
        assert!(candidates
            .iter()
            .any(|candidate| candidate.description == "Move to command zone"));
        // Save and reopen at the choice, before answering it.
        round_trip_arrangement(&mut runner);
        let index = candidates
            .iter()
            .position(|candidate| {
                (candidate.description == "Move to command zone") == accept_command
            })
            .expect("both branches are offered");
        runner
            .act(GameAction::ChooseReplacement { index })
            .expect("P0 answers the reopened choice");
        let expected_host = if accept_command {
            Zone::Command
        } else {
            Zone::Hand
        };
        assert_eq!(
            zone(&runner, host),
            expected_host,
            "accept={accept_command}"
        );
        assert_eq!(zone(&runner, rider), Zone::Hand, "accept={accept_command}");
        assert_eq!(zone(&runner, evacuation), Zone::Graveyard);
        assert!(runner.state().active_batch_delivery().is_none());
        assert_arrangement_finished(&runner);
    }
}
