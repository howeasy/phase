//! Plan 4 (narrow): the action-boundary power/toughness presentation event.
//!
//! `GameEvent::PowerToughnessChanged` has two producers, distinguished by
//! `PowerToughnessChangeKind`: the SBA layer re-evaluation (log only) and the
//! action boundary's settled snapshot diff (`BoundaryPresentation`, the client
//! glow). These tests drive the presentation producer through real cards in the
//! production cast/activation/resolve pipeline, then through the three
//! non-ordinary boundaries the engine owns (restored stack session, committed
//! Resolve All prefix, Resolve All auto-pass remainder).
//!
//! Oracle text and costs come from the card database (`add_real_card`); the
//! only synthetic objects are stack entries built with typed `Effect`s, as in
//! `resolve_all_consent.rs`.

use std::collections::{BTreeMap, BTreeSet};

use engine::database::card_db::CardDatabase;
use engine::game::engine::{
    apply, resolve_all_ready_prefix_with, resume_restored_stack_automation, ResolveAllContinuation,
    RestoredStackAutomationOutcome,
};
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::ability::{
    Effect, PtValue, QuantityExpr, ResolvedAbility, TargetFilter, TargetRef,
};
use engine::types::actions::{GameAction, ResolveAllConsentDecision, ResolveAllScope};
use engine::types::events::{GameEvent, PowerToughnessChangeKind};
use engine::types::game_state::{
    AutoPassMode, GameState, StackEntry, StackEntryKind, StackResolutionAutoPassOverlay,
    StackResolutionBudget, StackResolutionEntryFence, StackResolutionPolicy,
    StackResolutionSession, WaitingFor,
};
use engine::types::identifiers::ObjectId;
use engine::types::log::{GameLogEntry, LogSegment};
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

use crate::support::shared_card_db;

fn db() -> Option<&'static CardDatabase> {
    shared_card_db()
}

fn pool(kinds: &[(ManaType, usize)]) -> Vec<ManaUnit> {
    kinds
        .iter()
        .flat_map(|&(kind, count)| std::iter::repeat_n(kind, count))
        .enumerate()
        .map(|(i, kind)| ManaUnit::new(kind, ObjectId(9_900 + i as u64), false, vec![]))
        .collect()
}

fn scenario() -> GameScenario {
    let mut scenario = GameScenario::new_n_player(2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    for player in [P0, P1] {
        scenario.with_library_top(player, &["Draw 1", "Draw 2", "Draw 3", "Draw 4"]);
    }
    scenario
}

/// Materialize layer-derived P/T for a scenario built outside the action
/// pipeline. `GameScenario::build` does not finalize rules state, so a static
/// anthem or an entry with counters is still unmaterialized until an action
/// runs; the presentation diff compares settled values on both sides.
fn settle(runner: &mut GameRunner) {
    engine::game::layers::flush_layers(runner.state_mut());
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Presentation {
    object_id: ObjectId,
    incarnation: u64,
    power: i32,
    toughness: i32,
    power_delta: i64,
    toughness_delta: i64,
}

fn presentations(events: &[GameEvent]) -> Vec<Presentation> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::PowerToughnessChanged {
                object_id,
                incarnation,
                power,
                toughness,
                power_delta,
                toughness_delta,
                kind,
            } if *kind == PowerToughnessChangeKind::BoundaryPresentation => Some(Presentation {
                object_id: *object_id,
                incarnation: *incarnation,
                power: *power,
                toughness: *toughness,
                power_delta: *power_delta,
                toughness_delta: *toughness_delta,
            }),
            _ => None,
        })
        .collect()
}

/// Exactly one presentation event for `object`, with the computed reading and
/// deltas, and an incarnation equal to the object's settled epoch.
fn only_presentation(
    events: &[GameEvent],
    state: &GameState,
    object: ObjectId,
    expected: (i32, i32, i64, i64),
) -> Presentation {
    let all = presentations(events);
    assert_eq!(
        all.len(),
        1,
        "expected exactly one BoundaryPresentation event, got {all:?} from {events:?}"
    );
    let event = all[0];
    assert_eq!(event.object_id, object);
    assert_eq!(
        (
            event.power,
            event.toughness,
            event.power_delta,
            event.toughness_delta
        ),
        expected,
        "presentation reading must be the settled post-action P/T and the settled delta"
    );
    assert_eq!(
        event.incarnation, state.objects[&object].incarnation,
        "the event must name the object's live incarnation"
    );
    event
}

fn settled_power_toughness(state: &GameState, object: ObjectId) -> (Option<i32>, Option<i32>) {
    (
        state.objects[&object].power,
        state.objects[&object].toughness,
    )
}

fn layer_reports(events: &[GameEvent]) -> usize {
    events
        .iter()
        .filter(|event| {
            matches!(
                event,
                GameEvent::PowerToughnessChanged {
                    kind: PowerToughnessChangeKind::LayerReevaluation,
                    ..
                }
            )
        })
        .count()
}

fn log_entries_with_pt_text(entries: &[GameLogEntry]) -> usize {
    entries
        .iter()
        .filter(|entry| {
            entry
                .segments
                .iter()
                .any(|segment| matches!(segment, LogSegment::Text(text) if text.contains("is now")))
        })
        .count()
}

// ---------------------------------------------------------------------------
// Acceptance rows (real cards)
// ---------------------------------------------------------------------------

#[test]
fn a1_giant_growth_presents_one_pump() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let elves = s.add_real_card(P0, "Llanowar Elves", Zone::Battlefield, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    assert_eq!(
        settled_power_toughness(runner.state(), elves),
        (Some(1), Some(1))
    );

    let outcome = runner.cast(growth).target_objects(&[elves]).resolve();

    only_presentation(outcome.events(), outcome.state(), elves, (4, 4, 3, 3));
    assert_eq!(
        settled_power_toughness(runner.state(), elves),
        (Some(4), Some(4)),
        "the settled post-action value is the presentation event's value"
    );
}

#[test]
fn a2_anthem_then_pump_presents_only_the_pump() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    s.add_real_card(P0, "Glorious Anthem", Zone::Battlefield, db);
    let shield_wall = s.add_real_card(P0, "Shield Wall", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::White, 1), (ManaType::Colorless, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    assert_eq!(
        settled_power_toughness(runner.state(), bears),
        (Some(3), Some(3)),
        "the anthem is already settled before the action"
    );

    let outcome = runner.cast(shield_wall).target_objects(&[bears]).resolve();

    only_presentation(outcome.events(), outcome.state(), bears, (3, 5, 0, 2));
}

#[test]
fn a3_overrun_presents_one_event_per_creature_in_one_client_step() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let elves = s.add_real_card(P0, "Llanowar Elves", Zone::Battlefield, db);
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let overrun = s.add_real_card(P0, "Overrun", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Green, 3), (ManaType::Colorless, 2)]));
    let mut runner = s.build();
    settle(&mut runner);

    let outcome = runner.cast(overrun).resolve();

    let mut all = presentations(outcome.events());
    all.sort_by_key(|event| event.object_id);
    assert_eq!(
        all.iter()
            .map(|event| (
                event.object_id,
                event.power,
                event.toughness,
                event.power_delta,
                event.toughness_delta
            ))
            .collect::<Vec<_>>(),
        vec![(elves, 4, 4, 3, 3), (bears, 5, 5, 3, 3)],
        "both creatures get their own settled event; the client groups them into one step"
    );
}

#[test]
fn a4_infest_presents_a_shrink_that_leaves_the_creature_alive() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let carp = s.add_real_card(P1, "Ancient Carp", Zone::Battlefield, db);
    let infest = s.add_real_card(P0, "Infest", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Black, 2), (ManaType::Colorless, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    assert_eq!(
        settled_power_toughness(runner.state(), carp),
        (Some(2), Some(5))
    );

    let outcome = runner.cast(infest).resolve();

    only_presentation(outcome.events(), outcome.state(), carp, (0, 3, -2, -2));
    assert_eq!(outcome.zone_of(carp), Zone::Battlefield, "0/3 survives");
}

#[test]
fn a5_inside_out_on_a_2_2_changes_nothing_and_presents_nothing() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let inside_out = s.add_real_card(P0, "Inside Out", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Red, 1), (ManaType::Colorless, 1)]));
    let mut runner = s.build();
    settle(&mut runner);

    let outcome = runner.cast(inside_out).target_objects(&[bears]).resolve();

    assert_eq!(
        outcome.zone_of(inside_out),
        Zone::Graveyard,
        "reach guard: Inside Out resolved"
    );
    assert!(
        presentations(outcome.events()).is_empty(),
        "2/2 switched is still 2/2: no settled change, no glow"
    );
    assert_eq!(
        settled_power_toughness(runner.state(), bears),
        (Some(2), Some(2))
    );
}

#[test]
fn a6_inside_out_switches_an_asymmetric_creature_and_presents_the_swap() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let carp = s.add_real_card(P0, "Ancient Carp", Zone::Battlefield, db);
    let inside_out = s.add_real_card(P0, "Inside Out", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Red, 1), (ManaType::Colorless, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    assert_eq!(
        settled_power_toughness(runner.state(), carp),
        (Some(2), Some(5))
    );

    let outcome = runner.cast(inside_out).target_objects(&[carp]).resolve();

    only_presentation(outcome.events(), outcome.state(), carp, (5, 2, 3, -3));
}

#[test]
fn a7_triskelion_entry_presents_nothing_and_the_pump_presents_the_settled_base() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let triskelion = s.add_real_card(P0, "Triskelion", Zone::Hand, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Colorless, 6), (ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);

    let entry = runner.cast(triskelion).resolve();
    assert!(
        presentations(entry.events()).is_empty(),
        "an entry has no pre-action object to pair with: {:#?}",
        presentations(entry.events())
    );
    assert_eq!(
        settled_power_toughness(runner.state(), triskelion),
        (Some(4), Some(4)),
        "1/1 + three +1/+1 counters"
    );

    let outcome = runner.cast(growth).target_objects(&[triskelion]).resolve();
    only_presentation(outcome.events(), outcome.state(), triskelion, (7, 7, 3, 3));
}

#[test]
fn a8_hardened_scales_adds_a_counter_and_the_pump_presents_8_8() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    s.add_real_card(P0, "Hardened Scales", Zone::Battlefield, db);
    let triskelion = s.add_real_card(P0, "Triskelion", Zone::Hand, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Colorless, 6), (ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);

    let entry = runner.cast(triskelion).resolve();
    assert!(presentations(entry.events()).is_empty());
    assert_eq!(
        settled_power_toughness(runner.state(), triskelion),
        (Some(5), Some(5)),
        "Hardened Scales makes four +1/+1 counters: 1/1 + 4"
    );

    let outcome = runner.cast(growth).target_objects(&[triskelion]).resolve();
    only_presentation(outcome.events(), outcome.state(), triskelion, (8, 8, 3, 3));
}

#[test]
fn a9_karns_touch_presents_no_animation_and_the_later_pump_does() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let sol_ring = s.add_real_card(P0, "Sol Ring", Zone::Battlefield, db);
    let karns_touch = s.add_real_card(P0, "Karn's Touch", Zone::Hand, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Blue, 2), (ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);

    let animation = runner
        .cast(karns_touch)
        .target_objects(&[sol_ring])
        .resolve();
    assert!(
        presentations(animation.events()).is_empty(),
        "Sol Ring was not a creature before the action, so no pair exists"
    );
    assert_eq!(
        settled_power_toughness(runner.state(), sol_ring),
        (Some(1), Some(1)),
        "mana value 1"
    );

    let outcome = runner.cast(growth).target_objects(&[sol_ring]).resolve();
    only_presentation(outcome.events(), outcome.state(), sol_ring, (4, 4, 3, 3));
}

#[test]
fn a10_cyber_conversion_presents_the_face_down_2_2() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let willbender = s.add_real_card(P0, "Willbender", Zone::Battlefield, db);
    let conversion = s.add_real_card(P0, "Cyber Conversion", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Blue, 2)]));
    let mut runner = s.build();
    settle(&mut runner);

    let outcome = runner
        .cast(conversion)
        .target_objects(&[willbender])
        .resolve();

    only_presentation(outcome.events(), outcome.state(), willbender, (2, 2, 1, 0));
}

#[test]
fn a11_cyber_conversion_on_an_already_face_down_creature_is_a_no_op() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let willbender = s.add_real_card(P0, "Willbender", Zone::Battlefield, db);
    let first = s.add_real_card(P0, "Cyber Conversion", Zone::Hand, db);
    let second = s.add_real_card(P0, "Cyber Conversion", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Blue, 4)]));
    let mut runner = s.build();
    settle(&mut runner);

    runner.cast(first).target_objects(&[willbender]).resolve();
    let outcome = runner.cast(second).target_objects(&[willbender]).resolve();

    assert_eq!(
        outcome.zone_of(second),
        Zone::Graveyard,
        "reach guard: the second Cyber Conversion resolved"
    );
    assert!(outcome.state().objects[&willbender].face_down);
    assert!(
        presentations(outcome.events()).is_empty(),
        "CR 708.2b: turning an already face-down permanent face down is a no-op"
    );
    assert_eq!(
        settled_power_toughness(runner.state(), willbender),
        (Some(2), Some(2))
    );
}

#[test]
fn a12_giant_growth_on_a_face_down_creature_presents_public_values() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let willbender = s.add_real_card(P0, "Willbender", Zone::Battlefield, db);
    let conversion = s.add_real_card(P0, "Cyber Conversion", Zone::Hand, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Blue, 2), (ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);

    runner
        .cast(conversion)
        .target_objects(&[willbender])
        .resolve();
    let outcome = runner.cast(growth).target_objects(&[willbender]).resolve();

    only_presentation(outcome.events(), outcome.state(), willbender, (5, 5, 3, 3));
}

// A13 uses Cyber Conversion rather than Ixidron: Ixidron's "turn all other
// nontoken creatures face down" as-enters clause parses to `Unimplemented`, so
// the card cannot exercise a face-down P/T decrease yet.
#[test]
fn a13_turning_a_4_4_face_down_presents_the_decrease_and_no_bystander() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let packleader = s.add_real_card(P0, "Garruk's Packleader", Zone::Battlefield, db);
    let conversion = s.add_real_card(P0, "Cyber Conversion", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Blue, 2)]));
    let mut runner = s.build();
    settle(&mut runner);

    let outcome = runner
        .cast(conversion)
        .target_objects(&[packleader])
        .resolve();

    only_presentation(
        outcome.events(),
        outcome.state(),
        packleader,
        (2, 2, -2, -2),
    );
    assert!(outcome.state().objects[&packleader].face_down);
    assert_eq!(
        settled_power_toughness(outcome.state(), bears),
        (Some(2), Some(2))
    );
}

#[test]
fn a14_phasing_out_is_not_a_power_toughness_change() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    let ripple = s.add_real_card(P0, "Reality Ripple", Zone::Hand, db);
    let protection = s.add_real_card(P0, "Teferi's Protection", Zone::Hand, db);
    s.with_mana_pool(
        P0,
        pool(&[
            (ManaType::Green, 1),
            (ManaType::Blue, 1),
            (ManaType::White, 1),
            (ManaType::Colorless, 3),
        ]),
    );
    let mut runner = s.build();
    settle(&mut runner);

    let pumped = runner.cast(growth).target_objects(&[bears]).resolve();
    only_presentation(pumped.events(), pumped.state(), bears, (5, 5, 3, 3));

    let ripple_outcome = runner.cast(ripple).target_objects(&[bears]).resolve();
    assert!(
        presentations(ripple_outcome.events()).is_empty(),
        "phasing out is not a P/T change of a permanent that exists (CR 702.26b)"
    );
    assert!(!runner.state().objects[&bears].is_phased_in());

    let protection_outcome = runner.cast(protection).resolve();
    assert!(
        presentations(protection_outcome.events()).is_empty(),
        "Teferi's Protection phasing the already phased-out bear out changes no P/T"
    );
}

#[test]
fn a15_unsummon_after_a_pump_presents_only_the_pump() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    let unsummon = s.add_real_card(P0, "Unsummon", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Green, 1), (ManaType::Blue, 1)]));
    let mut runner = s.build();
    settle(&mut runner);

    let pumped = runner.cast(growth).target_objects(&[bears]).resolve();
    only_presentation(pumped.events(), pumped.state(), bears, (5, 5, 3, 3));

    let departure = runner.cast(unsummon).target_objects(&[bears]).resolve();
    assert!(
        presentations(departure.events()).is_empty(),
        "a departure has no post-action object to pair with; no departure glow"
    );
    assert_eq!(departure.zone_of(bears), Zone::Hand);
}

#[test]
fn a16_maro_presents_the_announce_read_and_the_counter_read() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let maro = s.add_real_card(P0, "Maro", Zone::Battlefield, db);
    s.with_cards_in_hand(P0, &["Hand 1", "Hand 2"]);
    let growth = s.add_real_card(P0, "Battlegrowth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    assert_eq!(
        settled_power_toughness(runner.state(), maro),
        (Some(3), Some(3)),
        "Maro reads the three cards in hand"
    );

    let outcome = runner.cast(growth).target_objects(&[maro]).resolve();

    // Casting takes Battlegrowth out of the hand (3/3 -> 2/2); resolving puts
    // the +1/+1 counter on Maro (2/2 -> 3/3). Each is its own boundary.
    let read: Vec<_> = presentations(outcome.events())
        .iter()
        .map(|e| {
            (
                e.object_id,
                e.power,
                e.toughness,
                e.power_delta,
                e.toughness_delta,
            )
        })
        .collect();
    assert_eq!(read, vec![(maro, 2, 2, -1, -1), (maro, 3, 3, 1, 1)]);
    assert_eq!(
        settled_power_toughness(runner.state(), maro),
        (Some(3), Some(3))
    );
}

#[test]
fn a17_tarmogoyf_grows_when_lightning_bolt_reaches_the_graveyard() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let goyf = s.add_real_card(P0, "Tarmogoyf", Zone::Battlefield, db);
    s.add_real_card(P0, "Duress", Zone::Graveyard, db);
    let bolt = s.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Red, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    assert_eq!(
        settled_power_toughness(runner.state(), goyf),
        (Some(1), Some(2)),
        "one card type (sorcery) in the graveyard"
    );

    let outcome = runner.cast(bolt).target_player(P1).resolve();

    only_presentation(outcome.events(), outcome.state(), goyf, (2, 3, 1, 1));
}

#[test]
fn a19_mass_pump_reports_every_creature_without_halting_on_the_event_ceiling() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let creatures: Vec<ObjectId> = (0..30)
        .map(|_| s.add_real_card(P0, "Llanowar Elves", Zone::Battlefield, db))
        .collect();
    let overrun = s.add_real_card(P0, "Overrun", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Green, 3), (ManaType::Colorless, 2)]));
    let mut runner = s.build();
    settle(&mut runner);

    let outcome = runner.cast(overrun).resolve();

    let events = presentations(outcome.events());
    assert_eq!(events.len(), creatures.len(), "one event per creature");
    assert!(
        events.iter().all(|event| (
            event.power,
            event.toughness,
            event.power_delta,
            event.toughness_delta
        ) == (4, 4, 3, 3)),
        "each 1/1 becomes a settled 4/4"
    );
    assert!(
        !outcome
            .events()
            .iter()
            .any(|event| matches!(event, GameEvent::ResolutionHalted { .. })),
        "presentation events are appended after the auto-pass drive, so the ceiling never counts them"
    );
}

/// Plan §7.6: the presentation diff has no persisted baseline, so the same
/// action replayed from the same snapshot must publish the identical list.
#[test]
fn replaying_the_same_action_presents_identical_events() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let elves = s.add_real_card(P0, "Llanowar Elves", Zone::Battlefield, db);
    let growth = s.add_real_card(P0, "Giant Growth", Zone::Hand, db);
    s.with_mana_pool(P0, pool(&[(ManaType::Green, 1)]));
    let mut runner = s.build();
    settle(&mut runner);
    let pre = runner.state().clone();

    let first = GameRunner::from_state(pre.clone())
        .cast(growth)
        .target_objects(&[elves])
        .resolve();
    let second = GameRunner::from_state(pre)
        .cast(growth)
        .target_objects(&[elves])
        .resolve();

    only_presentation(first.events(), first.state(), elves, (4, 4, 3, 3));
    assert_eq!(
        presentations(first.events()),
        presentations(second.events())
    );
    assert_eq!(
        settled_power_toughness(first.state(), elves),
        settled_power_toughness(second.state(), elves)
    );
}

// ---------------------------------------------------------------------------
// Route tests: the three boundaries that bypass `finish_action_boundary`
// ---------------------------------------------------------------------------

fn no_op_entry(id: u64, controller: PlayerId) -> StackEntry {
    StackEntry {
        id: ObjectId(id),
        source_id: ObjectId(id),
        controller,
        kind: StackEntryKind::ActivatedAbility {
            source_id: ObjectId(id),
            ability: Box::new(ResolvedAbility::new(
                Effect::NoOp,
                vec![],
                ObjectId(id),
                controller,
            )),
        },
    }
}

fn pump_entry(
    id: u64,
    controller: PlayerId,
    source: ObjectId,
    target: ObjectId,
    power: i32,
    toughness: i32,
) -> StackEntry {
    StackEntry {
        id: ObjectId(id),
        source_id: source,
        controller,
        kind: StackEntryKind::ActivatedAbility {
            source_id: source,
            ability: Box::new(ResolvedAbility::new(
                Effect::Pump {
                    power: PtValue::Fixed(power),
                    toughness: PtValue::Fixed(toughness),
                    target: TargetFilter::SpecificObject { id: target },
                },
                vec![TargetRef::Object(target)],
                source,
                controller,
            )),
        },
    }
}

/// A +3/+3 pump followed by an optional instruction. CR 608.2d: the optional
/// instruction pauses resolution for its prompt, a non-priority wait.
fn pump_then_optional_gain_life_entry(
    id: u64,
    controller: PlayerId,
    target: ObjectId,
) -> StackEntry {
    let mut follow_up = ResolvedAbility::new(
        Effect::GainLife {
            amount: QuantityExpr::Fixed { value: 1 },
            player: TargetFilter::Controller,
        },
        vec![],
        target,
        controller,
    );
    follow_up.optional = true;
    let mut entry = pump_entry(id, controller, target, target, 3, 3);
    let StackEntryKind::ActivatedAbility { ability, .. } = &mut entry.kind else {
        unreachable!("pump_entry builds an activated ability");
    };
    ability.sub_ability = Some(Box::new(follow_up));
    entry
}

fn creature_and_state(db: &CardDatabase) -> (ObjectId, GameState) {
    let mut s = scenario();
    let bears = s.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let runner = s.build();
    let mut state = runner.state().clone();
    engine::game::layers::flush_layers(&mut state);
    assert_eq!(
        state.objects[&bears].power,
        Some(2),
        "the pre-action snapshot must already be settled"
    );
    (bears, state)
}

/// `resume_restored_stack_automation` -> `resume_stack_resolution_session_runner`.
#[test]
fn restored_stack_session_route_presents_the_settled_pump() {
    let Some(db) = db() else { return };
    let (bears, mut state) = creature_and_state(db);
    state.stack.clear();
    state.stack.push_back(no_op_entry(1, P0));
    state.stack.push_back(pump_entry(2, P1, bears, bears, 3, 3));

    let baseline: BTreeMap<_, _> = BTreeSet::from([P0])
        .into_iter()
        .map(|player| {
            (
                player,
                AutoPassMode::UntilTurnBoundary {
                    until: Default::default(),
                },
            )
        })
        .collect();
    let representatives = BTreeSet::from([P0, P1]);
    let entries = state
        .stack
        .iter()
        .rev()
        .map(StackResolutionEntryFence::capture)
        .collect();
    state.stack_resolution_session = Some(StackResolutionSession {
        entries,
        cursor: 0,
        representatives: representatives.clone(),
        verified_pass_owners: BTreeSet::new(),
        budget: StackResolutionBudget::from_legacy_max_resolutions(1),
        policy: StackResolutionPolicy::Committed,
        auto_pass_overlay: StackResolutionAutoPassOverlay { baseline },
    });
    for representative in representatives {
        state.auto_pass.insert(
            representative,
            AutoPassMode::UntilStackEmpty {
                initial_stack_len: state.stack.len(),
                policy: StackResolutionPolicy::Committed,
            },
        );
    }
    state
        .stack_resolution_session
        .as_mut()
        .expect("fixture has a session")
        .auto_pass_overlay
        .baseline
        .clear();

    let resumed = resume_restored_stack_automation(&mut state)
        .expect("the fixture's restore resume is representable");
    assert_eq!(
        resumed.presentation.outcome,
        RestoredStackAutomationOutcome::Progressed,
        "a coherent session must enter the ordinary runner"
    );
    let result = resumed.action_result();
    assert_eq!(
        result
            .events
            .iter()
            .filter(|event| matches!(event, GameEvent::StackResolved { .. }))
            .count(),
        1,
        "the saved budget limits ordinary runner resolution"
    );
    only_presentation(&result.events, &state, bears, (5, 5, 3, 3));
    assert_eq!(
        settled_power_toughness(&state, bears),
        (Some(5), Some(5)),
        "the restored runner finalizes rules state, so this route needs no extra flush"
    );
    assert_eq!(
        log_entries_with_pt_text(&result.log_entries),
        layer_reports(&result.events),
        "the presentation event must add no log entry"
    );
}

/// `resolve_all_ready_prefix_with(.., StopAtPriority)` -> per-item
/// `apply_action_boundary_with_stack_limit`.
#[test]
fn committed_resolve_all_prefix_presents_each_settled_item() {
    let Some(db) = db() else { return };
    let (bears, mut state) = creature_and_state(db);
    state.waiting_for = WaitingFor::Priority { player: P0 };
    state.priority_player = P0;
    state.stack.clear();
    state.stack.push_back(no_op_entry(1, P0));
    state.stack.push_back(pump_entry(2, P0, bears, bears, 3, 3));
    state.stack.push_back(no_op_entry(3, P0));

    apply(
        &mut state,
        P0,
        GameAction::BeginResolveAll {
            max_resolutions: 2,
            scope: ResolveAllScope::Shared,
        },
    )
    .expect("priority holder may begin Resolve All consent");
    let WaitingFor::ResolveAllConsent { epoch, .. } = state.waiting_for else {
        panic!(
            "expected a queued consent prompt, got {:?}",
            state.waiting_for
        );
    };
    state
        .resolve_all_consent_run
        .as_mut()
        .expect("fresh pending run exists")
        .auto_pass_baseline = None;
    apply(
        &mut state,
        P1,
        GameAction::RespondResolveAllConsent {
            epoch,
            decision: ResolveAllConsentDecision::Grant,
        },
    )
    .expect("the second representative may grant");
    assert!(matches!(
        state.waiting_for,
        WaitingFor::ResolveAllReady { .. }
    ));

    let result =
        resolve_all_ready_prefix_with(&mut state, P0, ResolveAllContinuation::StopAtPriority)
            .expect("the fixture's prefix is representable");

    assert_eq!(
        result.items_resolved,
        2,
        "both above the pump must collapse; waiting={:?}, stack_len={}",
        state.waiting_for,
        state.stack.len()
    );
    only_presentation(&result.events, &state, bears, (5, 5, 3, 3));
    assert_eq!(settled_power_toughness(&state, bears), (Some(5), Some(5)));
    assert_eq!(
        log_entries_with_pt_text(&result.log_entries),
        layer_reports(&result.events),
        "the prefix's per-item presentation events add no log entries"
    );
    assert!(
        state.stack.len() == 1,
        "the prefix leaves the entry below the pump live"
    );
    assert!(
        matches!(state.waiting_for, WaitingFor::Priority { .. }),
        "StopAtPriority hands the remainder back at ordinary priority, found {:?}",
        state.waiting_for
    );
}

/// `ResolveAllContinuation::AutoPassRemainder` -> `resume_auto_pass_after_resolve_all`.
///
/// The prefix commits the top no-op, then refuses the pump because its optional
/// follow-up instruction (CR 608.2d) leaves the proof clone on a non-priority
/// prompt. The refusal installs the `UntilStackEmpty` fallback, so the pump
/// resolves inside the remainder, which parks on that prompt. The test fails if
/// the remainder's presentation emission is removed.
#[test]
fn resolve_all_remainder_presents_the_pump_before_its_non_priority_exit() {
    let Some(db) = db() else { return };
    let (bears, mut state) = creature_and_state(db);
    state.waiting_for = WaitingFor::Priority { player: P0 };
    state.priority_player = P0;
    state.stack.clear();
    state
        .stack
        .push_back(pump_then_optional_gain_life_entry(1, P0, bears));
    state.stack.push_back(no_op_entry(2, P0));

    apply(
        &mut state,
        P0,
        GameAction::BeginResolveAll {
            max_resolutions: 2,
            scope: ResolveAllScope::Shared,
        },
    )
    .expect("priority holder may begin Resolve All consent");
    let WaitingFor::ResolveAllConsent { epoch, .. } = state.waiting_for else {
        panic!(
            "expected a queued consent prompt, got {:?}",
            state.waiting_for
        );
    };
    state
        .resolve_all_consent_run
        .as_mut()
        .expect("fresh pending run exists")
        .auto_pass_baseline = None;
    apply(
        &mut state,
        P1,
        GameAction::RespondResolveAllConsent {
            epoch,
            decision: ResolveAllConsentDecision::Grant,
        },
    )
    .expect("the second representative may grant");
    assert!(matches!(
        state.waiting_for,
        WaitingFor::ResolveAllReady { .. }
    ));
    // Control: stopping at priority after the same proof leaves the pump
    // unresolved, so everything asserted below happens in the remainder.
    let mut stopped = state.clone();
    let prefix =
        resolve_all_ready_prefix_with(&mut stopped, P0, ResolveAllContinuation::StopAtPriority)
            .expect("the fixture's prefix is representable");
    assert_eq!(prefix.items_resolved, 1);
    assert_eq!(settled_power_toughness(&stopped, bears), (Some(2), Some(2)));
    assert!(presentations(&prefix.events).is_empty());

    let result =
        resolve_all_ready_prefix_with(&mut state, P0, ResolveAllContinuation::AutoPassRemainder)
            .expect("the fixture's remainder is representable");

    assert!(
        matches!(state.waiting_for, WaitingFor::OptionalEffectChoice { .. }),
        "the remainder must end on the non-priority prompt, found {:?}",
        state.waiting_for
    );
    only_presentation(&result.events, &state, bears, (5, 5, 3, 3));
    assert_eq!(
        settled_power_toughness(&state, bears),
        (Some(5), Some(5)),
        "the pump is materialized when the remainder returns on the prompt"
    );
    assert_eq!(
        log_entries_with_pt_text(&result.log_entries),
        layer_reports(&result.events),
        "the remainder's presentation event adds no log entry"
    );
}

/// A remainder resolution that ends the game: the state-based loss removes the
/// loser's Elesh Norn, and the winner's creature is presented at its settled
/// reading on the `GameOver` wait. The test fails if the remainder's emission is
/// removed.
#[test]
fn resolve_all_remainder_presents_the_change_a_game_ending_loss_causes() {
    let Some(db) = db() else { return };
    let mut s = scenario();
    let packleader = s.add_real_card(P0, "Garruk's Packleader", Zone::Battlefield, db);
    s.add_real_card(P1, "Elesh Norn, Grand Cenobite", Zone::Battlefield, db);
    let mut runner = s.build();
    settle(&mut runner);
    let mut state = runner.state().clone();
    assert_eq!(
        settled_power_toughness(&state, packleader),
        (Some(2), Some(2)),
        "reach guard: the opposing Elesh Norn shrinks the 4/4"
    );
    state.waiting_for = WaitingFor::Priority { player: P0 };
    state.priority_player = P0;
    state.stack.clear();
    state.stack.push_back(StackEntry {
        id: ObjectId(1),
        source_id: packleader,
        controller: P0,
        kind: StackEntryKind::ActivatedAbility {
            source_id: packleader,
            ability: Box::new(ResolvedAbility::new(
                Effect::LoseLife {
                    amount: QuantityExpr::Fixed { value: 20 },
                    target: Some(TargetFilter::Player),
                },
                vec![TargetRef::Player(P1)],
                packleader,
                P0,
            )),
        },
    });
    state.stack.push_back(no_op_entry(2, P0));

    apply(
        &mut state,
        P0,
        GameAction::BeginResolveAll {
            max_resolutions: 2,
            scope: ResolveAllScope::Shared,
        },
    )
    .expect("priority holder may begin Resolve All consent");
    let WaitingFor::ResolveAllConsent { epoch, .. } = state.waiting_for else {
        panic!(
            "expected a queued consent prompt, got {:?}",
            state.waiting_for
        );
    };
    state
        .resolve_all_consent_run
        .as_mut()
        .expect("fresh pending run exists")
        .auto_pass_baseline = None;
    apply(
        &mut state,
        P1,
        GameAction::RespondResolveAllConsent {
            epoch,
            decision: ResolveAllConsentDecision::Grant,
        },
    )
    .expect("the second representative may grant");

    let result =
        resolve_all_ready_prefix_with(&mut state, P0, ResolveAllContinuation::AutoPassRemainder)
            .expect("the fixture's remainder is representable");

    assert!(
        matches!(
            state.waiting_for,
            WaitingFor::GameOver {
                winner: Some(winner)
            } if winner == P0
        ),
        "the remainder ends the game, found {:?}",
        state.waiting_for
    );
    only_presentation(&result.events, &state, packleader, (4, 4, 2, 2));
    assert_eq!(
        settled_power_toughness(&state, packleader),
        (Some(4), Some(4))
    );
}
