//! Whole-card runtime witness for "Golbez, Crystal Collector" ({U}{B} legendary
//! creature — Human Wizard, 1/4), printed Oracle text verbatim:
//!
//! > Whenever an artifact you control enters, surveil 1.
//! > At the beginning of your end step, if you control four or more artifacts,
//! > return target creature card from your graveyard to your hand. Then if you
//! > control eight or more artifacts, each opponent loses life equal to that
//! > card's power.
//!
//! Every card is the printed card loaded from the committed integration
//! fixture through `add_real_card` (Golbez, Sol Ring, Grizzly Bears, Hill
//! Giant, Island fillers) and every action runs through the public
//! `GameRunner` actions, so a green run is direct evidence the engine already
//! plays the card correctly and the `wrong_player` census row can be deleted.
//! The end-step trigger's prompt is asserted (actor and offered set) before it
//! is answered, and every assertion is falsifiable through a control: counts one
//! below each guard, hostile artifact counts, resolution-time guard rechecks
//! (CR 603.4), an illegal-target recheck (CR 608.2b), an opponent's turn and
//! opponent-cast artifacts (CR 109.5), and the chosen card's power as the drain
//! amount (CR 608.2c).

use engine::database::card_db::CardDatabase;
use engine::game::coverage::card_face_gaps;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::zones::move_to_zone;
use engine::types::ability::{EffectKind, TargetRef};
use engine::types::actions::GameAction;
use engine::types::events::{GameEvent, PlayerActionKind};
use engine::types::game_state::{CastPaymentMode, TargetSelectionSlot, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

use crate::support::shared_card_db;

/// Third seat of the three-player table (`GameScenario::new_n_player(3, 42)`).
const P2: PlayerId = PlayerId(2);

/// Islands per player in every library so turn-walking tests never deck anyone.
const LIBRARY_FILLERS: usize = 5;

fn db() -> &'static CardDatabase {
    shared_card_db().expect("the committed integration card fixture is present")
}

/// Table size: a duel (`GameScenario::new()`) or the seeded three-player table.
#[derive(Clone, Copy)]
enum Table {
    Duel,
    ThreePlayer,
}

/// Golbez on P0's battlefield, the given Sol Ring counts on each player's
/// battlefield, Grizzly Bears and Hill Giant in P0's graveyard, and
/// `LIBRARY_FILLERS` Islands in every library. P0 to act in the precombat main
/// phase of their own turn. Returns the runner, P0's Sol Ring ids, Bears, and
/// Hill Giant.
fn golbez_table(
    table: Table,
    p0_artifacts: usize,
    p1_artifacts: usize,
    p2_artifacts: usize,
) -> (GameRunner, Vec<ObjectId>, ObjectId, ObjectId) {
    let mut scenario = match table {
        Table::Duel => GameScenario::new(),
        Table::ThreePlayer => GameScenario::new_n_player(3, 42),
    };
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Golbez, Crystal Collector", Zone::Battlefield, db());
    let mut sol_rings = Vec::new();
    for _ in 0..p0_artifacts {
        sol_rings.push(scenario.add_real_card(P0, "Sol Ring", Zone::Battlefield, db()));
    }
    for _ in 0..p1_artifacts {
        scenario.add_real_card(P1, "Sol Ring", Zone::Battlefield, db());
    }
    if let Table::ThreePlayer = table {
        for _ in 0..p2_artifacts {
            scenario.add_real_card(P2, "Sol Ring", Zone::Battlefield, db());
        }
    }
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, db());
    let giant = scenario.add_real_card(P0, "Hill Giant", Zone::Graveyard, db());
    add_hostile_graveyard_cards(&mut scenario);
    let players: Vec<PlayerId> = match table {
        Table::Duel => vec![P0, P1],
        Table::ThreePlayer => vec![P0, P1, P2],
    };
    for player in players {
        for _ in 0..LIBRARY_FILLERS {
            scenario.add_real_card(player, "Island", Zone::Library, db());
        }
    }
    (scenario.build(), sol_rings, bears, giant)
}

/// Cards the end-step trigger must never offer: a creature card in an OPPONENT'S
/// graveyard ("your graveyard", CR 109.5) and a noncreature card in P0's own
/// graveyard ("creature card"). The prompt assertion fails if either is offered.
fn add_hostile_graveyard_cards(scenario: &mut GameScenario) {
    scenario.add_real_card(P1, "Hill Giant", Zone::Graveyard, db());
    scenario.add_real_card(P0, "Sol Ring", Zone::Graveyard, db());
}

fn zone_of(r: &GameRunner, id: ObjectId) -> Zone {
    r.state().objects[&id].zone
}

/// The run finished: nothing is left on the stack and someone holds priority.
fn assert_settled(r: &GameRunner, what: &str) {
    assert!(
        r.state().stack.is_empty(),
        "{what}: the stack is empty, found {:?}",
        r.state().stack
    );
    assert!(
        matches!(r.state().waiting_for, WaitingFor::Priority { .. }),
        "{what}: waiting for priority, found {:?}",
        r.state().waiting_for
    );
}

fn pass_empty_attackers(r: &mut GameRunner) {
    r.act(GameAction::DeclareAttackers {
        attacks: vec![],
        bands: vec![],
    })
    .expect("declare no attackers");
}

/// CR 109.5: "your end step" / "your graveyard" mean Golbez's controller. The
/// prompt's actor is P0 and the offered set is exactly the creature cards in
/// P0's graveyard.
fn assert_end_step_prompt(
    r: &GameRunner,
    player: PlayerId,
    target_slots: &[TargetSelectionSlot],
    bears: ObjectId,
    giant: ObjectId,
) {
    assert!(
        r.state().phase == Phase::End,
        "the end-step prompt opened in {:?}, not the end phase",
        r.state().phase
    );
    assert_eq!(
        player, P0,
        "the end-step trigger is controlled by P0, prompt was offered to {:?}",
        player
    );
    assert_eq!(target_slots.len(), 1, "one target slot: {target_slots:?}");
    let mut legal: Vec<ObjectId> = target_slots[0]
        .legal_targets
        .iter()
        .map(|t| match t {
            TargetRef::Object(id) => *id,
            TargetRef::Player(p) => panic!("graveyard-card slot offered a player: {p:?}"),
        })
        .collect();
    legal.sort_by_key(|o| o.0);
    let mut expected = vec![bears, giant];
    expected.sort_by_key(|o| o.0);
    assert_eq!(
        legal, expected,
        "the legal targets are exactly P0's two graveyard creatures"
    );
}

/// Passes priority (declaring no attackers) until the end-step trigger's
/// target prompt opens; asserts the prompt and leaves it open for the caller.
fn walk_to_end_step_prompt(r: &mut GameRunner, bears: ObjectId, giant: ObjectId) {
    for _ in 0..240 {
        let waiting = r.state().waiting_for.clone();
        match waiting {
            WaitingFor::DeclareAttackers { .. } => pass_empty_attackers(r),
            WaitingFor::TriggerTargetSelection {
                player,
                trigger_controller,
                trigger_event: _,
                trigger_events: _,
                target_slots,
                mode_labels: _,
                target_constraints: _,
                selection: _,
                source_id,
                description: _,
            } => {
                assert_eq!(
                    trigger_controller,
                    Some(P0),
                    "the end-step trigger is controlled by Golbez's controller"
                );
                assert_eq!(
                    source_id
                        .and_then(|id| r.state().objects.get(&id))
                        .map(|object| object.name.as_str()),
                    Some("Golbez, Crystal Collector"),
                    "the end-step trigger's source is Golbez"
                );
                assert_end_step_prompt(r, player, &target_slots, bears, giant);
                return;
            }
            WaitingFor::Priority { .. } => {
                if r.state().phase == Phase::End && r.state().stack.is_empty() {
                    panic!("P0's end step settled before the trigger's target prompt opened");
                }
                r.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected prompt while walking to P0's end step: {other:?}"),
        }
    }
    panic!("P0's end step never arrived");
}

/// Passes priority (declaring no attackers) through P0's turn until the end
/// step settles. Panics if the end-step trigger's target prompt (or any
/// prompt besides DeclareAttackers/Priority) opens: the guard under test never
/// fired.
fn settle_own_end_step(r: &mut GameRunner) {
    for _ in 0..240 {
        let waiting = r.state().waiting_for.clone();
        match waiting {
            WaitingFor::DeclareAttackers { .. } => pass_empty_attackers(r),
            WaitingFor::TriggerTargetSelection { .. } => {
                panic!("no end-step trigger expected, got a target prompt: {waiting:?}")
            }
            WaitingFor::Priority { .. } => {
                if r.state().phase == Phase::End && r.state().stack.is_empty() {
                    return;
                }
                r.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected prompt while settling P0's end step: {other:?}"),
        }
    }
    panic!("P0's end step never settled");
}

/// Answers the open end-step prompt with `choose`, optionally applies
/// `on_stack` once while the trigger is still on the stack (the
/// resolution-time recheck witness, CR 603.4 / CR 608.2b), then passes
/// priority until the end step settles.
fn answer_and_settle(
    r: &mut GameRunner,
    choose: ObjectId,
    on_stack: Option<&dyn Fn(&mut GameRunner)>,
) {
    r.act(GameAction::ChooseTarget {
        target: Some(TargetRef::Object(choose)),
    })
    .expect("answer the end-step trigger's target prompt");
    let mut mutated = false;
    for _ in 0..240 {
        let waiting = r.state().waiting_for.clone();
        match waiting {
            WaitingFor::DeclareAttackers { .. } => pass_empty_attackers(r),
            WaitingFor::TriggerTargetSelection { .. } => {
                panic!("a second trigger-target prompt opened during the end step: {waiting:?}")
            }
            WaitingFor::Priority { .. } => {
                let in_end = r.state().phase == Phase::End;
                if in_end && r.state().stack.is_empty() {
                    return;
                }
                if !mutated && in_end && !r.state().stack.is_empty() {
                    mutated = true;
                    if let Some(mutate) = on_stack {
                        mutate(r);
                    }
                }
                r.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected prompt while settling the end step: {other:?}"),
        }
    }
    panic!("the end step never settled");
}

/// Passes priority (declaring no attackers) from a settled earlier end step
/// until the `active` player's own end step settles. Panics if any
/// trigger-target prompt opens along the way: Golbez must not fire on another
/// player's end step (CR 109.5).
fn settle_opponent_end_step(r: &mut GameRunner, active: PlayerId) {
    for _ in 0..400 {
        let waiting = r.state().waiting_for.clone();
        match waiting {
            WaitingFor::DeclareAttackers { .. } => pass_empty_attackers(r),
            WaitingFor::TriggerTargetSelection { .. } => panic!(
                "no trigger-target prompt expected before {active:?}'s end step: {waiting:?}"
            ),
            WaitingFor::Priority { .. } => {
                if r.state().phase == Phase::End
                    && r.state().stack.is_empty()
                    && r.state().active_player == active
                {
                    return;
                }
                r.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected prompt while walking to {active:?}'s end step: {other:?}"),
        }
    }
    panic!("{active:?}'s end step never settled");
}

/// CR 608.2c: chose Grizzly Bears (power 2) with eight artifacts — Bears is
/// returned, Hill Giant is kept, each opponent lost exactly 2, P0 lost nothing.
fn assert_chose_bears_outcome(r: &GameRunner, table: Table, bears: ObjectId, giant: ObjectId) {
    assert_eq!(
        zone_of(r, bears),
        Zone::Hand,
        "Grizzly Bears returned to P0's hand"
    );
    assert_eq!(
        zone_of(r, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard"
    );
    assert_eq!(r.life(P0), 20, "P0 lost no life");
    assert_eq!(r.life(P1), 18, "P1 lost 2, the chosen Grizzly Bears' power");
    match table {
        Table::Duel => {}
        Table::ThreePlayer => {
            assert_eq!(r.life(P2), 18, "P2 lost 2, the chosen Grizzly Bears' power")
        }
    }
}

/// CR 608.2c: with eight artifacts each opponent loses life equal to the
/// CHOSEN card's power. Hill Giant (power 3) is chosen.
#[test]
fn three_players_eight_artifacts_choosing_hill_giant() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, giant, None);
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Hand,
        "Hill Giant returned to P0's hand"
    );
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Graveyard,
        "Grizzly Bears stayed in the graveyard"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(
        runner.life(P1),
        17,
        "P1 lost 3, the chosen Hill Giant's power"
    );
    assert_eq!(
        runner.life(P2),
        17,
        "P2 lost 3, the chosen Hill Giant's power"
    );
    assert_settled(&runner, "three players, choosing Hill Giant");
}

/// CR 608.2c: choosing Grizzly Bears drains 2, not the other graveyard card's
/// power and not the top library card's. Also run on a state rehydrated
/// through the production client path right after the build.
#[test]
fn three_players_eight_artifacts_choosing_bears() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_chose_bears_outcome(&runner, Table::ThreePlayer, bears, giant);
    assert_settled(&runner, "three players, choosing Bears");

    // Client path: rehydrate the built state from the card database (the
    // helper does nothing after `scenario.build()`, so this is directly after
    // the build) and drive the whole card again.
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    engine::game::rehydrate_game_from_card_db(runner.state_mut(), db());
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_chose_bears_outcome(&runner, Table::ThreePlayer, bears, giant);
    assert_settled(&runner, "three players, choosing Bears, rehydrated");
}

/// Same witness at a duel table: one opponent still loses the chosen card's
/// power.
#[test]
fn duel_eight_artifacts() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::Duel, 8, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_chose_bears_outcome(&runner, Table::Duel, bears, giant);
    assert_settled(&runner, "duel, choosing Bears");
}

/// CR 603.4: seven artifacts — the first sentence's guard holds, the "Then if
/// eight" does not, so the card returns and nobody loses life.
#[test]
fn seven_artifacts_returns_without_life_loss() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 7, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Hand,
        "Grizzly Bears returned to P0's hand"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(runner.life(P1), 20, "P1 lost no life");
    assert_eq!(runner.life(P2), 20, "P2 lost no life");
    assert_settled(&runner, "seven artifacts");
}

/// CR 603.4 boundary: exactly four artifacts — the intervening "four or more"
/// holds, the card returns, nobody loses life.
#[test]
fn four_artifacts_returns_without_life_loss() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 4, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Hand,
        "Grizzly Bears returned to P0's hand"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(runner.life(P1), 20, "P1 lost no life");
    assert_eq!(runner.life(P2), 20, "P2 lost no life");
    assert_settled(&runner, "four artifacts");
}

/// CR 603.4: three artifacts — the intervening "if" fails at trigger time, the
/// ability never goes on the stack: no target prompt, nothing on the stack,
/// both graveyard cards stay, nobody loses life.
#[test]
fn fewer_than_four_artifacts_never_triggers() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 3, 0, 0);
    // Panics if the end-step trigger's target prompt ever opens.
    settle_own_end_step(&mut runner);
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Graveyard,
        "Grizzly Bears stayed in the graveyard"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(runner.life(P1), 20, "P1 lost no life");
    assert_eq!(runner.life(P2), 20, "P2 lost no life");
    assert_settled(&runner, "three artifacts never trigger");
}

/// CR 109.5: "you" is the ability's controller. Opponents' artifacts never
/// count toward P0's eight, so the second sentence stays off even with eight
/// hostile Sol Rings on each opponent's battlefield, while the first sentence
/// (P0 has seven) still returns the card.
#[test]
fn opponents_artifacts_do_not_enable_the_second_sentence() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 7, 8, 8);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Hand,
        "Grizzly Bears returned to P0's hand"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(
        runner.life(P1),
        20,
        "P1 lost no life despite controlling eight artifacts"
    );
    assert_eq!(
        runner.life(P2),
        20,
        "P2 lost no life despite controlling eight artifacts"
    );
    assert_settled(&runner, "opponents' artifacts do not enable the drain");
}

/// CR 603.4: the intervening "if" is rechecked on resolution. Four Sol Rings
/// leave the battlefield while the trigger is on the stack (four remain): the
/// first sentence still returns the card, the "Then if eight" does not fire.
#[test]
fn resolution_rechecks_the_guards_four_artifacts_remaining_returns_without_life_loss() {
    let (mut runner, sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    let remove_four = |r: &mut GameRunner| {
        let mut events = Vec::new();
        for id in sol_rings.iter().take(4) {
            move_to_zone(r.state_mut(), *id, Zone::Graveyard, &mut events);
        }
    };
    answer_and_settle(&mut runner, bears, Some(&remove_four));
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Hand,
        "Grizzly Bears returned to P0's hand"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(
        runner.life(P1),
        20,
        "P1 lost no life: four artifacts remain"
    );
    assert_eq!(
        runner.life(P2),
        20,
        "P2 lost no life: four artifacts remain"
    );
    assert_settled(&runner, "resolution recheck, four remaining");
}

/// CR 603.4: five Sol Rings leave the battlefield while the trigger is on the
/// stack (three remain): the intervening "if four or more" fails on
/// resolution and the whole ability does nothing.
#[test]
fn resolution_rechecks_the_guards_three_artifacts_remaining_does_nothing() {
    let (mut runner, sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    let remove_five = |r: &mut GameRunner| {
        let mut events = Vec::new();
        for id in sol_rings.iter().take(5) {
            move_to_zone(r.state_mut(), *id, Zone::Graveyard, &mut events);
        }
    };
    answer_and_settle(&mut runner, bears, Some(&remove_five));
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Graveyard,
        "Grizzly Bears stayed in the graveyard: the ability did nothing"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard: the ability did nothing"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(runner.life(P1), 20, "P1 lost no life");
    assert_eq!(runner.life(P2), 20, "P2 lost no life");
    assert_settled(&runner, "resolution recheck, three remaining");
}

/// CR 608.2b: the chosen target is exiled while the trigger is on the stack
/// (all eight artifacts remain): every target is illegal at resolution, the
/// ability does nothing — no return, no drain.
#[test]
fn resolution_rechecks_the_guards_illegal_target_does_nothing() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    walk_to_end_step_prompt(&mut runner, bears, giant);
    let exile_bears = |r: &mut GameRunner| {
        let mut events = Vec::new();
        move_to_zone(r.state_mut(), bears, Zone::Exile, &mut events);
    };
    answer_and_settle(&mut runner, bears, Some(&exile_bears));
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Exile,
        "the chosen target stayed in exile"
    );
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "Hill Giant stayed in the graveyard: the illegal-target ability did nothing"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(runner.life(P1), 20, "P1 lost no life");
    assert_eq!(runner.life(P2), 20, "P2 lost no life");
    assert_settled(&runner, "resolution recheck, illegal target");
}

/// CR 109.5: "your end step" is the ability controller's, so P0 never gets the
/// trigger on P1's end step. There is no scenario shortcut to start in P1's
/// turn (`at_phase` keeps P0 active), so P1's turn is derived the production
/// way: passing priority out of P0's own end step (whose trigger is answered
/// there) through P1's turn, with Island fillers so nobody decks.
#[test]
fn opponents_end_step_does_not_trigger() {
    let (mut runner, _sol_rings, bears, giant) = golbez_table(Table::ThreePlayer, 8, 0, 0);
    // P0's own end step: the trigger fires (prompt asserted inside the
    // walker), Bears is chosen, each opponent loses 2.
    walk_to_end_step_prompt(&mut runner, bears, giant);
    answer_and_settle(&mut runner, bears, None);
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Hand,
        "Grizzly Bears returned on P0's end step"
    );

    // P1's turn. The walker panics if any trigger-target prompt opens; the
    // auto-select escape (exactly one legal target remaining, Hill Giant) is
    // covered by the zone and life assertions below.
    settle_opponent_end_step(&mut runner, P1);
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Graveyard,
        "nothing was returned on P1's end step"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(
        runner.life(P1),
        18,
        "P1's life still reflects only P0's own end step"
    );
    assert_eq!(
        runner.life(P2),
        18,
        "P2's life still reflects only P0's own end step"
    );
    assert_settled(&runner, "opponent's end step");
}

/// The printed first line: casting P0's own Sol Ring surveils 1, because the
/// artifact enters under Golbez's controller. The surveil prompt is asserted
/// with its actor and options (exactly one card, the top of P0's library: the
/// count of "surveil 1"), then answered by putting that card into the graveyard
/// (CR 701.25a).
#[test]
fn own_artifact_entering_surveils_one() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Golbez, Crystal Collector", Zone::Battlefield, db());
    let sol_ring = scenario.add_real_card(P0, "Sol Ring", Zone::Hand, db());
    let islands: Vec<ObjectId> = (0..3)
        .map(|_| scenario.add_real_card(P0, "Island", Zone::Library, db()))
        .collect();
    scenario.with_mana_pool(
        P0,
        vec![ManaUnit::new(
            ManaType::Colorless,
            ObjectId(9000),
            false,
            vec![],
        )],
    );
    let mut runner = scenario.build();
    let library_top = |r: &GameRunner| {
        r.state()
            .players
            .iter()
            .find(|p| p.id == P0)
            .and_then(|p| p.library.front().copied())
    };
    assert_eq!(
        library_top(&runner),
        Some(islands[0]),
        "the first Island added is the top of P0's library"
    );
    let card_id = runner.state().objects[&sol_ring].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: sol_ring,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Sol Ring");
    let mut offered = None;
    for _ in 0..12 {
        let waiting = runner.state().waiting_for.clone();
        match waiting {
            WaitingFor::SurveilChoice { player, cards } => {
                offered = Some((player, cards));
                break;
            }
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected prompt while resolving Sol Ring: {other:?}"),
        }
    }
    let (player, cards) = offered.expect("Golbez's surveil prompt opened");
    assert_eq!(
        player, P0,
        "the surveil prompt belongs to Golbez's controller"
    );
    assert_eq!(
        cards,
        vec![islands[0]],
        "surveil 1 offers exactly the top card of P0's library"
    );
    assert_eq!(
        zone_of(&runner, sol_ring),
        Zone::Battlefield,
        "Sol Ring entered the battlefield before the surveil"
    );
    // Keep nothing on top: the looked-at card goes to the graveyard.
    runner
        .act(GameAction::SelectCards { cards: vec![] })
        .expect("answer the surveil prompt");
    for _ in 0..4 {
        if runner.state().stack.is_empty() {
            break;
        }
        runner.act(GameAction::PassPriority).expect("pass priority");
    }
    assert_eq!(
        zone_of(&runner, islands[0]),
        Zone::Graveyard,
        "the surveilled card was put into the graveyard"
    );
    assert_eq!(
        library_top(&runner),
        Some(islands[1]),
        "only one card was looked at: the next Island is the new top"
    );
    assert_settled(&runner, "own artifact surveils");
}

/// CR 109.5 negative: an artifact entering under an OPPONENT'S control does
/// not surveil for P0's Golbez. P1 casts their own Sol Ring, taking priority
/// by making P1 the active player with priority.
#[test]
fn opponents_artifact_entering_does_not_surveil() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Golbez, Crystal Collector", Zone::Battlefield, db());
    let sol_ring = scenario.add_real_card(P1, "Sol Ring", Zone::Hand, db());
    for _ in 0..3 {
        scenario.add_real_card(P0, "Island", Zone::Library, db());
    }
    scenario.with_mana_pool(
        P1,
        vec![ManaUnit::new(
            ManaType::Colorless,
            ObjectId(9000),
            false,
            vec![],
        )],
    );
    let mut runner = scenario.build();
    // Setup: P1 is the active player and holds priority, so the cast is P1's own.
    runner.state_mut().active_player = P1;
    runner.state_mut().priority_player = P1;
    runner.state_mut().waiting_for = WaitingFor::Priority { player: P1 };
    let outcome = runner.cast(sol_ring).resolve();
    assert_eq!(
        zone_of(&runner, sol_ring),
        Zone::Battlefield,
        "P1's Sol Ring entered the battlefield"
    );
    assert!(
        !outcome.events().iter().any(|event| matches!(
            event,
            GameEvent::PlayerPerformedAction {
                player_id: _,
                action: PlayerActionKind::Surveil,
                look_count: _,
                scry_bottom_count: _,
                scry_top_count: _,
            }
        )),
        "nobody surveilled when P1's artifact entered: {:?}",
        outcome.events()
    );
    assert!(
        !outcome.events().iter().any(|event| matches!(
            event,
            GameEvent::EffectResolved {
                kind: EffectKind::Surveil,
                source_id: _,
                subject: _,
            }
        )),
        "no surveil effect resolved: {:?}",
        outcome.events()
    );
    assert_settled(&runner, "opponent's artifact does not surveil");
}

/// With exactly one legal target the engine auto-commits it without opening
/// the trigger-target prompt: the end step
/// still returns the card and drains the returned card's power, and no prompt
/// ever opens (the walker panics if one does).
#[test]
fn single_graveyard_target_is_auto_selected_without_a_prompt() {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Golbez, Crystal Collector", Zone::Battlefield, db());
    for _ in 0..8 {
        scenario.add_real_card(P0, "Sol Ring", Zone::Battlefield, db());
    }
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, db());
    add_hostile_graveyard_cards(&mut scenario);
    for player in [P0, P1, P2] {
        for _ in 0..LIBRARY_FILLERS {
            scenario.add_real_card(player, "Island", Zone::Library, db());
        }
    }
    let mut runner = scenario.build();
    settle_own_end_step(&mut runner);
    assert_eq!(
        zone_of(&runner, bears),
        Zone::Hand,
        "the lone graveyard creature was auto-selected and returned"
    );
    assert_eq!(runner.life(P0), 20, "P0 lost no life");
    assert_eq!(runner.life(P1), 18, "P1 lost 2, the returned Bears' power");
    assert_eq!(runner.life(P2), 18, "P2 lost 2, the returned Bears' power");
    assert_settled(&runner, "single graveyard target auto-selected");
}

/// Census row release: the fixture face carries no confirmed-misparse marker
/// and the coverage gap analysis reports nothing unsupported (the
/// `wrong_player` row of `confirmed-misparses.toml` is released).
#[test]
fn golbez_is_a_supported_card_without_a_census_marker() {
    let face = db()
        .get_face_by_name("Golbez, Crystal Collector")
        .expect("Golbez is in the committed integration fixture");
    assert!(
        face.metadata.confirmed_misparse.is_none(),
        "the wrong_player census row must be deleted from the fixture"
    );
    let gaps = card_face_gaps(face);
    assert!(
        gaps.is_empty(),
        "coverage reports no unsupported clause on the printed card: {gaps:?}"
    );
}
