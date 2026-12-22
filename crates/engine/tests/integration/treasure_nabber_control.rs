//! "That artifact" and "that land" after a taps-for-mana trigger name the
//! permanent that was tapped, and only while it is still that permanent
//! (CR 106.12a, CR 608.2k, CR 400.7). Issue 8144: Treasure Nabber took control
//! of itself and Price of Glory destroyed nothing.
//!
//! Every card is real parsed card data and every step is a submitted game
//! action.

use engine::database::card_db::CardDatabase;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::actions::GameAction;
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, ConvokeMode, GameState, ManaChoice, StackEntryKind, WaitingFor,
};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;
use serde_json::Value;

use crate::support::shared_card_db;

const P2: PlayerId = PlayerId(2);
const NABBER: &str = "Treasure Nabber";

fn db() -> &'static CardDatabase {
    shared_card_db().expect("integration card fixture")
}

/// Three seats; every seat listed in `stocked` gets a library. `setup` adds the
/// case's cards.
fn table<T>(stocked: &[PlayerId], setup: impl FnOnce(&mut GameScenario) -> T) -> (GameRunner, T) {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    for &seat in stocked {
        scenario.with_library_top(seat, &["Filler"; 12]);
    }
    let extra = setup(&mut scenario);
    (scenario.build(), extra)
}

struct Board {
    runner: GameRunner,
    nabber: ObjectId,
}

/// The table with Treasure Nabber under P0.
fn board<T>(setup: impl FnOnce(&mut GameScenario) -> T) -> (Board, T) {
    let (runner, (nabber, extra)) = table(&[P0, P1, P2], |s| {
        let nabber = add(s, P0, NABBER, Zone::Battlefield);
        (nabber, setup(s))
    });
    (Board { runner, nabber }, extra)
}

fn add(scenario: &mut GameScenario, seat: PlayerId, name: &str, zone: Zone) -> ObjectId {
    scenario.add_real_card(seat, name, zone, db())
}

/// Mana already in the pool, so a response is paid without tapping anything.
fn float(scenario: &mut GameScenario, seat: PlayerId, mana: &[ManaType]) {
    let units = mana
        .iter()
        .map(|&color| ManaUnit::new(color, ObjectId(0), false, vec![]))
        .collect();
    scenario.with_mana_pool(seat, units);
}

/// Begin the test on `seat`'s main phase with priority.
fn make_active(runner: &mut GameRunner, seat: PlayerId) {
    let state = runner.state_mut();
    state.active_player = seat;
    state.priority_player = seat;
    state.waiting_for = WaitingFor::Priority { player: seat };
}

fn act(runner: &mut GameRunner, action: GameAction) -> Vec<GameEvent> {
    let label = format!("{action:?}");
    runner
        .act(action)
        .unwrap_or_else(|e| panic!("{label} rejected: {e:?}"))
        .events
}

/// Pass priority until `seat` holds it.
fn pass_to(runner: &mut GameRunner, seat: PlayerId) {
    for _ in 0..6 {
        match runner.state().waiting_for {
            WaitingFor::Priority { player } if player == seat => return,
            WaitingFor::Priority { .. } => {
                act(runner, GameAction::PassPriority);
            }
            ref other => panic!("unexpected prompt passing to {seat:?}: {other:?}"),
        }
    }
    panic!("priority never reached {seat:?}");
}

fn triggers_of(runner: &GameRunner, source: ObjectId) -> usize {
    runner
        .state()
        .stack
        .iter()
        .filter(|entry| {
            entry.source_id == source
                && matches!(entry.kind, StackEntryKind::TriggeredAbility { .. })
        })
        .count()
}

/// Pass priority until no trigger of `source` is left on the stack.
fn resolve_triggers(runner: &mut GameRunner, source: ObjectId) -> Vec<GameEvent> {
    let mut events = Vec::new();
    for _ in 0..24 {
        if triggers_of(runner, source) == 0 {
            return events;
        }
        match runner.state().waiting_for.clone() {
            WaitingFor::OrderTriggers { triggers, .. } => {
                let order = (0..triggers.len()).collect();
                events.extend(act(runner, GameAction::OrderTriggers { order }));
            }
            _ => events.extend(act(runner, GameAction::PassPriority)),
        }
    }
    panic!("the trigger never resolved");
}

/// Put exactly one `source` trigger on record, resolve it, and require that it
/// really resolved (CR 608.2) rather than being countered or removed.
fn resolve_one_trigger(runner: &mut GameRunner, source: ObjectId) -> Vec<GameEvent> {
    assert_eq!(
        triggers_of(runner, source),
        1,
        "TRIGGER: stack={:?}",
        runner.state().stack
    );
    let events = resolve_triggers(runner, source);
    assert!(
        events.iter().any(|event| matches!(
            event,
            GameEvent::EffectResolved { source_id, .. } if *source_id == source
        )),
        "the trigger must resolve, events={events:?}"
    );
    events
}

fn control_effects(state: &GameState) -> String {
    format!(
        "{:?}",
        state
            .transient_continuous_effects
            .iter()
            .map(|tce| (tce.source_id, tce.controller, tce.affected.clone()))
            .collect::<Vec<_>>()
    )
}

/// No control effect on any object at all.
fn assert_no_effect(runner: &GameRunner) {
    assert!(
        runner.state().transient_continuous_effects.is_empty(),
        "no effect may be installed on anything: {}",
        control_effects(runner.state())
    );
}

fn controller(runner: &GameRunner, object: ObjectId) -> PlayerId {
    runner.state().objects[&object].controller
}

fn zone(runner: &GameRunner, object: ObjectId) -> Zone {
    runner.state().objects[&object].zone
}

fn incarnation(runner: &GameRunner, object: ObjectId) -> u64 {
    runner.state().objects[&object].incarnation
}

fn tap_events(events: &[GameEvent]) -> Vec<(PlayerId, ObjectId, Vec<ManaType>)> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::TappedForMana {
                player_id,
                source_id,
                produced,
                ..
            } => Some((*player_id, *source_id, produced.clone())),
            _ => None,
        })
        .collect()
}

/// Fixture proof: `source` was tapped for mana by `seat`.
fn assert_tapped_for_mana(events: &[GameEvent], seat: PlayerId, source: ObjectId) {
    let taps = tap_events(events);
    assert!(
        taps.iter()
            .any(|(p, s, produced)| *p == seat && *s == source && !produced.is_empty()),
        "SETUP: expected TappedForMana by {seat:?} from {source:?} with mana, got {taps:?}"
    );
}

fn activate(runner: &mut GameRunner, source: ObjectId, ability_index: usize) -> Vec<GameEvent> {
    let mut events = act(
        runner,
        GameAction::ActivateAbility {
            source_id: source,
            ability_index,
            payment_mode: CastPaymentMode::Auto,
        },
    );
    if matches!(
        runner.state().waiting_for,
        WaitingFor::ChooseManaColor { .. }
    ) {
        events.extend(choose_red(runner));
    }
    events
}

fn choose_red(runner: &mut GameRunner) -> Vec<GameEvent> {
    act(
        runner,
        GameAction::ChooseManaColor {
            choice: ManaChoice::SingleColor(ManaType::Red),
            count: 1,
        },
    )
}

/// Tap `land` through the engine's own listed mana action.
fn tap_land(runner: &mut GameRunner, seat: PlayerId, land: ObjectId) -> Vec<GameEvent> {
    let action =
        engine::game::mana_sources::activatable_mana_actions_for_player(runner.state(), seat)
            .into_iter()
            .find(|action| match action {
                GameAction::TapLandForMana { selection, .. } => selection.source.object_id == land,
                _ => false,
            })
            .expect("SETUP: a listed mana action for the land");
    let events = act(runner, action);
    assert_tapped_for_mana(&events, seat, land);
    events
}

fn cast(runner: &mut GameRunner, spell: ObjectId, mode: CastPaymentMode) -> Vec<GameEvent> {
    let card_id = runner.state().objects[&spell].card_id;
    act(
        runner,
        GameAction::CastSpell {
            object_id: spell,
            card_id,
            targets: Vec::new(),
            payment_mode: mode,
        },
    )
}

/// Cast `spell` at `targets` on top of whatever is on the stack and resolve
/// only it.
fn respond(runner: &mut GameRunner, spell: ObjectId, targets: &[ObjectId]) {
    runner.cast(spell).target_objects(targets).commit();
    runner.resolve_top();
}

/// The shared verdict: exactly one Nabber trigger, and resolving it gives P0
/// the artifact, which stays tapped.
fn assert_taken(board: &mut Board, ring: ObjectId) {
    resolve_one_trigger(&mut board.runner, board.nabber);
    assert_eq!(
        controller(&board.runner, ring),
        P0,
        "RESOLUTION: P0 did not take the artifact: nabber={:?} artifact={ring:?} effects={}",
        board.nabber,
        control_effects(board.runner.state())
    );
    assert!(
        board.runner.state().objects[&ring].tapped,
        "the taken artifact stays tapped"
    );
}

/// Pass the game forward to the next priority that satisfies `stop`, declaring
/// no attackers or blockers.
fn advance_until(runner: &mut GameRunner, stop: impl Fn(&GameState) -> bool) {
    for _ in 0..300 {
        if matches!(runner.state().waiting_for, WaitingFor::Priority { .. }) && stop(runner.state())
        {
            return;
        }
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                act(runner, GameAction::PassPriority);
            }
            WaitingFor::DeclareAttackers { .. } => {
                act(
                    runner,
                    GameAction::DeclareAttackers {
                        attacks: Vec::new(),
                        bands: Vec::new(),
                    },
                );
            }
            WaitingFor::DeclareBlockers { .. } => {
                act(
                    runner,
                    GameAction::DeclareBlockers {
                        assignments: Vec::new(),
                    },
                );
            }
            WaitingFor::DiscardToHandSize { cards, count, .. } => {
                let chosen = cards.into_iter().take(count).collect();
                act(runner, GameAction::SelectCards { cards: chosen });
            }
            other => panic!("unexpected prompt advancing the game: {other:?}"),
        }
    }
    panic!("the game never reached the wanted point");
}

fn next_turn(runner: &mut GameRunner) -> PlayerId {
    let turn = runner.state().turn_number;
    advance_until(runner, |state| state.turn_number > turn);
    runner.state().active_player
}

// ------------------------------------------------------------ payment paths

#[test]
fn hand_tap_at_priority_is_taken() {
    let (mut b, ring) = board(|s| add(s, P1, "Sol Ring", Zone::Battlefield));
    make_active(&mut b.runner, P1);
    let events = activate(&mut b.runner, ring, 0);
    assert_tapped_for_mana(&events, P1, ring);
    assert_taken(&mut b, ring);
}

#[test]
fn listed_mana_action_is_taken() {
    let (mut b, ring) = board(|s| add(s, P1, "Sol Ring", Zone::Battlefield));
    make_active(&mut b.runner, P1);
    let action =
        engine::game::mana_sources::activatable_mana_actions_for_player(b.runner.state(), P1)
            .into_iter()
            .next()
            .expect("SETUP: a listed mana action");
    let events = act(&mut b.runner, action);
    assert_tapped_for_mana(&events, P1, ring);
    assert_taken(&mut b, ring);
}

#[test]
fn tap_inside_a_payment_window_is_taken() {
    let (mut b, (ring, stone)) = board(|s| {
        (
            add(s, P1, "Sol Ring", Zone::Battlefield),
            add(s, P1, "Mind Stone", Zone::Hand),
        )
    });
    make_active(&mut b.runner, P1);
    let mut events = cast(&mut b.runner, stone, CastPaymentMode::Manual);
    events.extend(activate(&mut b.runner, ring, 0));
    events.extend(act(&mut b.runner, GameAction::PassPriority));
    assert_tapped_for_mana(&events, P1, ring);
    assert_eq!(zone(&b.runner, stone), Zone::Stack, "SETUP: spell cast");
    assert_taken(&mut b, ring);
}

#[test]
fn auto_tap_for_a_spell_is_taken() {
    let (mut b, (ring, stone)) = board(|s| {
        (
            add(s, P1, "Sol Ring", Zone::Battlefield),
            add(s, P1, "Mind Stone", Zone::Hand),
        )
    });
    make_active(&mut b.runner, P1);
    let events = cast(&mut b.runner, stone, CastPaymentMode::Auto);
    assert_tapped_for_mana(&events, P1, ring);
    assert_eq!(zone(&b.runner, stone), Zone::Stack, "SETUP: spell cast");
    assert_taken(&mut b, ring);
}

// ----------------------------------------------------------------- duration

/// Tap on P1's turn: P0 keeps the artifact through P2's turn and up to the end
/// step of P0's own turn, and loses it in that turn's cleanup (CR 514.2).
#[test]
fn taken_on_an_opponents_turn_lasts_to_the_end_of_the_next_own_turn() {
    let (mut b, ring) = board(|s| add(s, P1, "Sol Ring", Zone::Battlefield));
    make_active(&mut b.runner, P1);
    activate(&mut b.runner, ring, 0);
    assert_taken(&mut b, ring);
    assert_eq!(next_turn(&mut b.runner), P2);
    assert_eq!(controller(&b.runner, ring), P0);
    advance_until(&mut b.runner, |s| {
        s.active_player == P0 && s.phase == Phase::End
    });
    assert_eq!(
        controller(&b.runner, ring),
        P0,
        "still held at the end step"
    );
    assert_eq!(next_turn(&mut b.runner), P1);
    assert_eq!(
        controller(&b.runner, ring),
        P1,
        "returned after that cleanup"
    );
}

/// Tap during P0's own turn: "your next turn" is the one after this.
#[test]
fn taken_on_the_takers_own_turn_lasts_through_the_following_own_turn() {
    let (mut b, (ring, instant)) = board(|s| {
        (
            add(s, P1, "Sol Ring", Zone::Battlefield),
            add(s, P1, "Energybending", Zone::Hand),
        )
    });
    make_active(&mut b.runner, P0);
    pass_to(&mut b.runner, P1);
    let events = cast(&mut b.runner, instant, CastPaymentMode::Auto);
    assert_eq!(b.runner.state().active_player, P0, "SETUP: still P0's turn");
    assert_tapped_for_mana(&events, P1, ring);
    assert_taken(&mut b, ring);
    assert_eq!(next_turn(&mut b.runner), P1);
    assert_eq!(controller(&b.runner, ring), P0);
    assert_eq!(next_turn(&mut b.runner), P2);
    assert_eq!(controller(&b.runner, ring), P0);
    advance_until(&mut b.runner, |s| {
        s.active_player == P0 && s.phase == Phase::End
    });
    assert_eq!(
        controller(&b.runner, ring),
        P0,
        "still held at the end step"
    );
    assert_eq!(next_turn(&mut b.runner), P1);
    assert_eq!(controller(&b.runner, ring), P1);
}

// ------------------------------------------------------------- the taker leaves

/// CR 611.2a: the effect lasts as stated, whether Nabber is destroyed while the
/// trigger waits or after it resolved.
#[test]
fn nabber_destroyed_before_or_after_resolution_keeps_the_stated_duration() {
    for before in [true, false] {
        let (mut b, (ring, bolt)) = board(|s| {
            let ring = add(s, P1, "Sol Ring", Zone::Battlefield);
            let bolt = add(s, P1, "Lightning Bolt", Zone::Hand);
            float(s, P1, &[ManaType::Red]);
            (ring, bolt)
        });
        make_active(&mut b.runner, P1);
        activate(&mut b.runner, ring, 0);
        assert_eq!(triggers_of(&b.runner, b.nabber), 1, "TRIGGER");
        if before {
            respond(&mut b.runner, bolt, &[b.nabber]);
            assert_eq!(zone(&b.runner, b.nabber), Zone::Graveyard);
            assert_taken(&mut b, ring);
        } else {
            assert_taken(&mut b, ring);
            respond(&mut b.runner, bolt, &[b.nabber]);
            assert_eq!(zone(&b.runner, b.nabber), Zone::Graveyard);
        }
        assert_eq!(controller(&b.runner, ring), P0);
        next_turn(&mut b.runner);
        assert_eq!(controller(&b.runner, ring), P0);
        advance_until(&mut b.runner, |s| s.active_player == P1);
        assert_eq!(controller(&b.runner, ring), P1, "before={before}");
    }
}

/// Two Nabbers, resolved in APNAP order (CR 603.3b): the later one holds the
/// artifact until its own duration ends, then the earlier one's still applies.
#[test]
fn two_nabbers_take_in_turn_order_and_expire_in_turn_order() {
    let (mut runner, (first, second, ring)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, NABBER, Zone::Battlefield),
            add(s, P2, NABBER, Zone::Battlefield),
            add(s, P1, "Sol Ring", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    activate(&mut runner, ring, 0);
    assert_eq!(triggers_of(&runner, first), 1, "TRIGGER");
    assert_eq!(triggers_of(&runner, second), 1, "TRIGGER");
    runner.resolve_top();
    assert_eq!(controller(&runner, ring), P0, "first resolution");
    runner.resolve_top();
    assert_eq!(controller(&runner, ring), P2, "second resolution");
    assert_eq!(next_turn(&mut runner), P2);
    assert_eq!(controller(&runner, ring), P2);
    assert_eq!(next_turn(&mut runner), P0);
    assert_eq!(controller(&runner, ring), P0);
    assert_eq!(next_turn(&mut runner), P1);
    assert_eq!(controller(&runner, ring), P1);
}

// ------------------------------------------------- the artifact is not there

#[test]
fn artifact_destroyed_in_response_is_not_followed() {
    let (mut b, (ring, shatter)) = board(|s| {
        let ring = add(s, P1, "Sol Ring", Zone::Battlefield);
        let shatter = add(s, P1, "Shatter", Zone::Hand);
        float(s, P1, &[ManaType::Red]);
        (ring, shatter)
    });
    make_active(&mut b.runner, P1);
    activate(&mut b.runner, ring, 0);
    assert_eq!(triggers_of(&b.runner, b.nabber), 1, "TRIGGER");
    respond(&mut b.runner, shatter, &[ring]);
    assert_eq!(zone(&b.runner, ring), Zone::Graveyard, "SETUP: destroyed");
    resolve_one_trigger(&mut b.runner, b.nabber);
    assert_no_effect(&b.runner);
}

/// CR 400.7: the artifact that came back is a new object.
#[test]
fn artifact_flickered_in_response_is_not_taken() {
    let (mut b, (ring, flicker, island)) = board(|s| {
        let ring = add(s, P1, "Sol Ring", Zone::Battlefield);
        let flicker = add(s, P1, "Ghostly Flicker", Zone::Hand);
        let island = add(s, P1, "Island", Zone::Battlefield);
        float(s, P1, &[ManaType::Blue, ManaType::Blue, ManaType::Blue]);
        (ring, flicker, island)
    });
    make_active(&mut b.runner, P1);
    activate(&mut b.runner, ring, 0);
    assert_eq!(triggers_of(&b.runner, b.nabber), 1, "TRIGGER");
    let before = incarnation(&b.runner, ring);
    respond(&mut b.runner, flicker, &[ring, island]);
    assert_eq!(zone(&b.runner, ring), Zone::Battlefield);
    assert_ne!(incarnation(&b.runner, ring), before, "SETUP: a new object");
    resolve_one_trigger(&mut b.runner, b.nabber);
    assert_no_effect(&b.runner);
    assert_eq!(controller(&b.runner, ring), P1);
}

#[test]
fn artifact_sacrificed_for_its_mana_is_not_taken() {
    let (mut b, petal) = board(|s| add(s, P1, "Lotus Petal", Zone::Battlefield));
    make_active(&mut b.runner, P1);
    let events = activate(&mut b.runner, petal, 0);
    assert_tapped_for_mana(&events, P1, petal);
    assert_eq!(zone(&b.runner, petal), Zone::Graveyard, "SETUP: sacrificed");
    resolve_one_trigger(&mut b.runner, b.nabber);
    assert_no_effect(&b.runner);
}

/// A control effect pinned on the sacrificed card in the graveyard would follow
/// it back onto the battlefield.
#[test]
fn a_sacrificed_artifact_cast_again_belongs_to_its_owner() {
    let (mut b, (petal, _lurrus)) = board(|s| {
        (
            add(s, P1, "Lotus Petal", Zone::Battlefield),
            add(s, P1, "Lurrus of the Dream-Den", Zone::Battlefield),
        )
    });
    make_active(&mut b.runner, P1);
    activate(&mut b.runner, petal, 0);
    resolve_triggers(&mut b.runner, b.nabber);
    assert_eq!(zone(&b.runner, petal), Zone::Graveyard, "SETUP: sacrificed");
    b.runner.cast(petal).commit();
    b.runner.advance_until_stack_empty();
    assert_eq!(zone(&b.runner, petal), Zone::Battlefield, "SETUP: recast");
    assert_eq!(controller(&b.runner, petal), P1);
}

/// The Treasure is sacrificed as a cost and ceases to exist (CR 111.7).
#[test]
fn treasure_token_is_not_taken() {
    let (mut b, (rich, _mountain)) = board(|s| {
        (
            add(s, P1, "Strike It Rich", Zone::Hand),
            add(s, P1, "Mountain", Zone::Battlefield),
        )
    });
    make_active(&mut b.runner, P1);
    cast(&mut b.runner, rich, CastPaymentMode::Auto);
    b.runner.advance_until_stack_empty();
    let treasure = b
        .runner
        .state()
        .battlefield
        .iter()
        .copied()
        .find(|id| b.runner.state().objects[id].name == "Treasure")
        .expect("SETUP: a Treasure token");
    let events = activate(&mut b.runner, treasure, 0);
    assert_tapped_for_mana(&events, P1, treasure);
    assert!(
        !b.runner.state().battlefield.contains(&treasure),
        "SETUP: Treasure sacrificed"
    );
    resolve_one_trigger(&mut b.runner, b.nabber);
    assert_no_effect(&b.runner);
}

/// Myr Welder borrows Chromatic Sphere's ability, sacrifices itself for mana,
/// and the Sphere's draw from an empty library returns it through Out of the
/// Tombs, all before the Nabber trigger is put on the stack. The returned
/// Welder is a new object (CR 400.7).
#[test]
fn artifact_that_left_and_returned_during_its_mana_ability_is_not_taken() {
    let (mut runner, (nabber, welder, sphere, key)) = table(&[P0, P2], |s| {
        let nabber = add(s, P0, NABBER, Zone::Battlefield);
        let welder = add(s, P1, "Myr Welder", Zone::Battlefield);
        let sphere = add(s, P1, "Chromatic Sphere", Zone::Graveyard);
        let key = add(s, P1, "Voltaic Key", Zone::Battlefield);
        add(s, P1, "Out of the Tombs", Zone::Battlefield);
        float(s, P1, &[ManaType::Colorless, ManaType::Colorless]);
        (nabber, welder, sphere, key)
    });
    make_active(&mut runner, P1);
    runner.activate(welder, 0).target_object(sphere).resolve();
    assert_eq!(zone(&runner, sphere), Zone::Exile, "SETUP: imprinted");
    runner.activate(key, 0).target_object(welder).resolve();
    assert!(!runner.state().objects[&welder].tapped, "SETUP: untapped");
    let borrowed =
        engine::game::mana_sources::activatable_mana_actions_for_player(runner.state(), P1)
            .into_iter()
            .find_map(|action| match action {
                GameAction::ActivateAbility {
                    source_id,
                    ability_index,
                    ..
                } if source_id == welder => Some(ability_index),
                _ => None,
            })
            .expect("SETUP: Welder has Chromatic Sphere's mana ability");
    let before = incarnation(&runner, welder);

    let events = activate(&mut runner, welder, borrowed);

    assert_tapped_for_mana(&events, P1, welder);
    assert_eq!(zone(&runner, welder), Zone::Battlefield, "SETUP: returned");
    assert_ne!(incarnation(&runner, welder), before, "SETUP: a new object");
    let stamp = serde_json::to_value(&events)
        .expect("events serialize")
        .as_array()
        .into_iter()
        .flatten()
        .find(|event| event["type"] == "TappedForMana")
        .and_then(|event| event["data"]["incarnation"].as_u64());
    assert_eq!(stamp, Some(before), "the event stamps the object tapped");
    resolve_one_trigger(&mut runner, nabber);
    assert_no_effect(&runner);
    assert_eq!(controller(&runner, welder), P1);
}

/// An activation saved before the announcement capture existed must not get a
/// stamp made from the live object after its costs are paid.
#[test]
fn resumed_activation_without_a_capture_emits_no_stamp() {
    let (mut b, hound) = board(|s| add(s, P1, "Goldhound", Zone::Battlefield));
    make_active(&mut b.runner, P1);
    act(
        &mut b.runner,
        GameAction::ActivateAbility {
            source_id: hound,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        },
    );
    assert!(
        matches!(
            b.runner.state().waiting_for,
            WaitingFor::ChooseManaColor { .. }
        ),
        "SETUP: parked at the colour choice, got {:?}",
        b.runner.state().waiting_for
    );
    let mut saved = serde_json::to_value(b.runner.state()).expect("state serializes");
    assert!(
        remove_key(&mut saved, "announced_source_incarnation") > 0,
        "SETUP: the parked activation carried a capture"
    );
    *b.runner.state_mut() = serde_json::from_value::<GameState>(saved).expect("restore");
    let events = choose_red(&mut b.runner);
    assert_tapped_for_mana(&events, P1, hound);
    assert_eq!(zone(&b.runner, hound), Zone::Graveyard, "SETUP: sacrificed");
    let emitted = serde_json::to_value(&events).expect("events serialize");
    let tap = emitted
        .as_array()
        .into_iter()
        .flatten()
        .find(|event| event["type"] == "TappedForMana")
        .expect("SETUP: the tap event");
    assert!(tap["data"].get("incarnation").is_none(), "{tap}");
    resolve_one_trigger(&mut b.runner, b.nabber);
    assert_no_effect(&b.runner);
}

fn remove_key(value: &mut Value, key: &str) -> usize {
    match value {
        Value::Object(map) => {
            let here = usize::from(map.remove(key).is_some());
            here + map.values_mut().map(|v| remove_key(v, key)).sum::<usize>()
        }
        Value::Array(items) => items.iter_mut().map(|v| remove_key(v, key)).sum(),
        _ => 0,
    }
}

// ------------------------------------------------------------ controls/seats

#[test]
fn own_tap_does_not_trigger() {
    let (mut b, ring) = board(|s| add(s, P0, "Sol Ring", Zone::Battlefield));
    make_active(&mut b.runner, P0);
    let events = activate(&mut b.runner, ring, 0);
    assert_tapped_for_mana(&events, P0, ring);
    assert_eq!(triggers_of(&b.runner, b.nabber), 0);
}

/// CR 702.126a: improvise taps an artifact without tapping it for mana.
#[test]
fn improvise_does_not_trigger() {
    let (mut b, (ring, spell, islands)) = board(|s| {
        let ring = add(s, P1, "Sol Ring", Zone::Battlefield);
        let spell = add(s, P1, "Kappa Cannoneer", Zone::Hand);
        let islands: Vec<_> = (0..5)
            .map(|_| add(s, P1, "Island", Zone::Battlefield))
            .collect();
        (ring, spell, islands)
    });
    make_active(&mut b.runner, P1);
    let mut events = cast(&mut b.runner, spell, CastPaymentMode::Manual);
    assert!(
        matches!(
            b.runner.state().waiting_for,
            WaitingFor::ManaPayment {
                convoke_mode: Some(ConvokeMode::Improvise),
                ..
            }
        ),
        "SETUP: improvise payment window"
    );
    for island in islands {
        events.extend(tap_land(&mut b.runner, P1, island));
    }
    events.extend(act(
        &mut b.runner,
        GameAction::TapForConvoke {
            object_id: ring,
            mana_type: ManaType::Colorless,
        },
    ));
    events.extend(act(&mut b.runner, GameAction::PassPriority));
    assert!(b.runner.state().objects[&ring].tapped, "SETUP: ring tapped");
    assert_eq!(zone(&b.runner, spell), Zone::Stack, "SETUP: spell cast");
    assert!(tap_events(&events).iter().all(|(_, s, _)| *s != ring));
    assert_eq!(triggers_of(&b.runner, b.nabber), 0);
    assert_eq!(controller(&b.runner, ring), P1);
}

#[test]
fn only_the_tapping_opponents_artifact_is_taken() {
    for tapper in [P1, P2] {
        let (mut b, rings) = board(|s| {
            [
                add(s, P0, "Sol Ring", Zone::Battlefield),
                add(s, P1, "Sol Ring", Zone::Battlefield),
                add(s, P2, "Sol Ring", Zone::Battlefield),
            ]
        });
        make_active(&mut b.runner, tapper);
        let ring = rings[tapper.0 as usize];
        let events = activate(&mut b.runner, ring, 0);
        assert_tapped_for_mana(&events, tapper, ring);
        assert_taken(&mut b, ring);
        for (seat, other) in [P0, P1, P2].into_iter().zip(rings) {
            if seat != tapper {
                assert_eq!(controller(&b.runner, other), seat);
                assert!(!b.runner.state().objects[&other].tapped);
            }
        }
    }
}

// ------------------------------------------------------------- Storm Cauldron

#[test]
fn storm_cauldron_returns_the_tapped_land() {
    let (mut runner, (cauldron, mountain)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Storm Cauldron", Zone::Battlefield),
            add(s, P1, "Mountain", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    tap_land(&mut runner, P1, mountain);
    resolve_one_trigger(&mut runner, cauldron);
    assert_eq!(zone(&runner, mountain), Zone::Hand);
}

/// The Cauldron's ruling: a land sacrificed for its mana is not returned.
#[test]
fn storm_cauldron_leaves_a_land_sacrificed_for_mana_in_the_graveyard() {
    let (mut runner, (cauldron, vein)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Storm Cauldron", Zone::Battlefield),
            add(s, P1, "Crystal Vein", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    let events = activate(&mut runner, vein, 1);
    assert_tapped_for_mana(&events, P1, vein);
    resolve_one_trigger(&mut runner, cauldron);
    assert_eq!(zone(&runner, vein), Zone::Graveyard);
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "no prompt: {:?}",
        runner.state().waiting_for
    );
}

/// A trigger saved without the event's stamp keeps the pin taken when it was
/// collected: a land that left and returned stays, an unmoved one is returned.
#[test]
fn saved_storm_cauldron_trigger_without_a_stamp_keeps_its_pin() {
    for blink in [true, false] {
        let (mut runner, (cauldron, mountain, ring, flicker)) = table(&[P0, P1, P2], |s| {
            let cauldron = add(s, P0, "Storm Cauldron", Zone::Battlefield);
            let mountain = add(s, P1, "Mountain", Zone::Battlefield);
            let ring = add(s, P1, "Sol Ring", Zone::Battlefield);
            let flicker = add(s, P1, "Ghostly Flicker", Zone::Hand);
            float(s, P1, &[ManaType::Blue, ManaType::Blue, ManaType::Blue]);
            (cauldron, mountain, ring, flicker)
        });
        make_active(&mut runner, P1);
        tap_land(&mut runner, P1, mountain);
        assert_eq!(triggers_of(&runner, cauldron), 1, "TRIGGER");

        let mut saved = serde_json::to_value(runner.state()).expect("state serializes");
        strip_tap_stamps(&mut saved);
        *runner.state_mut() = serde_json::from_value::<GameState>(saved).expect("restore");
        let restored = serde_json::to_value(runner.state()).expect("state serializes");
        assert_eq!(tap_stamps(&restored), 0, "SETUP: an unstamped save");
        let pinned = runner.state().stack.iter().any(|entry| match &entry.kind {
            StackEntryKind::TriggeredAbility { ability, .. } => ability
                .target_incarnations
                .iter()
                .any(|pin| pin.object_id == mountain),
            _ => false,
        });
        assert!(pinned, "SETUP: the trigger holds a collection pin");

        if blink {
            respond(&mut runner, flicker, &[mountain, ring]);
            assert_eq!(zone(&runner, mountain), Zone::Battlefield);
        }
        resolve_one_trigger(&mut runner, cauldron);
        let expected = if blink { Zone::Battlefield } else { Zone::Hand };
        assert_eq!(zone(&runner, mountain), expected, "blink={blink}");
    }
}

fn visit_tap_events(value: &mut Value, f: &mut impl FnMut(&mut serde_json::Map<String, Value>)) {
    match value {
        Value::Object(map) => {
            if map.get("type").and_then(Value::as_str) == Some("TappedForMana") {
                if let Some(Value::Object(data)) = map.get_mut("data") {
                    f(data);
                }
            }
            map.values_mut().for_each(|v| visit_tap_events(v, f));
        }
        Value::Array(items) => items.iter_mut().for_each(|v| visit_tap_events(v, f)),
        _ => {}
    }
}

fn strip_tap_stamps(value: &mut Value) {
    visit_tap_events(value, &mut |data| {
        data.remove("incarnation");
    });
}

fn tap_stamps(value: &Value) -> usize {
    let mut found = 0;
    visit_tap_events(&mut value.clone(), &mut |data| {
        found += usize::from(data.contains_key("incarnation"));
    });
    found
}

// ------------------------------------------------- the rest of the trigger class

/// The bonus mana of a land Aura goes to the sacrificed land's controller.
#[test]
fn overgrowth_on_a_sacrificed_land_still_pays_its_controller() {
    let (mut runner, (vein, aura)) = table(&[P0, P1, P2], |s| {
        let vein = add(s, P1, "Crystal Vein", Zone::Battlefield);
        let aura = add(s, P1, "Overgrowth", Zone::Hand);
        float(s, P1, &[ManaType::Green, ManaType::Green, ManaType::Green]);
        (vein, aura)
    });
    make_active(&mut runner, P1);
    runner.cast(aura).target_object(vein).commit();
    runner.advance_until_stack_empty();
    assert_eq!(zone(&runner, aura), Zone::Battlefield, "SETUP: attached");
    activate(&mut runner, vein, 1);
    runner.advance_until_stack_empty();
    let green = runner.state().players[1]
        .mana_pool
        .units()
        .filter(|unit| unit.color == ManaType::Green)
        .count();
    assert_eq!(green, 2);
}

/// The departed land still deals the damage, as the object it was (CR 608.2h).
#[test]
fn barbflare_gremlin_damages_from_the_departed_land() {
    let (mut runner, (gremlin, vein)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Barbflare Gremlin", Zone::Battlefield),
            add(s, P1, "Crystal Vein", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    runner.state_mut().objects.get_mut(&gremlin).unwrap().tapped = true;
    let before = incarnation(&runner, vein);
    let life = runner.state().players[1].life;
    let mut events = activate(&mut runner, vein, 1);
    for _ in 0..6 {
        if runner.state().stack.is_empty() {
            break;
        }
        events.extend(act(&mut runner, GameAction::PassPriority));
    }
    assert_eq!(runner.state().players[1].life, life - 1);
    let dealt = events
        .iter()
        .find_map(|event| match event {
            GameEvent::DamageDealt {
                source_id,
                source_incarnation,
                ..
            } if *source_id == vein => Some(*source_incarnation),
            _ => None,
        })
        .expect("SETUP: damage from the land");
    assert_eq!(dealt, Some(before));
}

#[test]
fn price_of_glory_destroys_that_land() {
    let (mut runner, (price, mountain)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Price of Glory", Zone::Battlefield),
            add(s, P1, "Mountain", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P0);
    pass_to(&mut runner, P1);
    tap_land(&mut runner, P1, mountain);
    resolve_one_trigger(&mut runner, price);
    assert_eq!(zone(&runner, mountain), Zone::Graveyard);
    assert_eq!(zone(&runner, price), Zone::Battlefield);
}

#[test]
fn price_of_glory_moves_nothing_for_a_sacrificed_land() {
    let (mut runner, (price, vein)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Price of Glory", Zone::Battlefield),
            add(s, P1, "Crystal Vein", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P0);
    pass_to(&mut runner, P1);
    let events = activate(&mut runner, vein, 1);
    assert_tapped_for_mana(&events, P1, vein);
    resolve_one_trigger(&mut runner, price);
    assert_eq!(zone(&runner, vein), Zone::Graveyard);
    assert_eq!(zone(&runner, price), Zone::Battlefield);
}

#[test]
fn price_of_glory_spares_a_land_that_left_and_returned() {
    let (mut runner, (price, mountain, ring, flicker)) = table(&[P0, P1, P2], |s| {
        let price = add(s, P0, "Price of Glory", Zone::Battlefield);
        let mountain = add(s, P1, "Mountain", Zone::Battlefield);
        let ring = add(s, P1, "Sol Ring", Zone::Battlefield);
        let flicker = add(s, P1, "Ghostly Flicker", Zone::Hand);
        float(s, P1, &[ManaType::Blue, ManaType::Blue, ManaType::Blue]);
        (price, mountain, ring, flicker)
    });
    make_active(&mut runner, P0);
    pass_to(&mut runner, P1);
    tap_land(&mut runner, P1, mountain);
    assert_eq!(triggers_of(&runner, price), 1, "TRIGGER");
    respond(&mut runner, flicker, &[mountain, ring]);
    resolve_one_trigger(&mut runner, price);
    assert_eq!(zone(&runner, mountain), Zone::Battlefield);
}

#[test]
fn price_of_glory_ignores_a_tap_on_the_players_own_turn() {
    let (mut runner, (price, mountain)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Price of Glory", Zone::Battlefield),
            add(s, P1, "Mountain", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    tap_land(&mut runner, P1, mountain);
    assert_eq!(triggers_of(&runner, price), 0);
}

#[test]
fn vorinclex_keeps_that_land_tapped() {
    let (mut runner, (vorinclex, mountain)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Vorinclex, Voice of Hunger", Zone::Battlefield),
            add(s, P1, "Mountain", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    tap_land(&mut runner, P1, mountain);
    resolve_triggers(&mut runner, vorinclex);
    for _ in 0..3 {
        next_turn(&mut runner);
    }
    assert_eq!(runner.state().active_player, P1, "SETUP: P1 untap passed");
    assert!(runner.state().objects[&mountain].tapped);
}

#[test]
fn winters_night_keeps_that_snow_land_tapped() {
    let (mut runner, (night, island)) = table(&[P0, P1, P2], |s| {
        (
            add(s, P0, "Winter's Night", Zone::Battlefield),
            add(s, P1, "Snow-Covered Island", Zone::Battlefield),
        )
    });
    make_active(&mut runner, P1);
    tap_land(&mut runner, P1, island);
    resolve_triggers(&mut runner, night);
    for _ in 0..3 {
        next_turn(&mut runner);
    }
    assert_eq!(runner.state().active_player, P1, "SETUP: P1 untap passed");
    assert!(runner.state().objects[&island].tapped);
}
