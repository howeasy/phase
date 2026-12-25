//! CR 104.3a + CR 800.4a: players leaving a multiplayer game one after another,
//! as a server removing dropped players one at a time does it, and the query
//! that asks first whether opposing players would remain.
//!
//! That an Abyssal Persecutor's departure settles a zero-life loss at once is
//! covered by `concede_resumed_family_sba::concession_settles_newly_unprevented_player_loss_once`.

use engine::game::elimination::{concede_on_copy, remaining_opposing_players};
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::zones::create_object;
use engine::game::{apply, start_game_with_starting_player};
use engine::types::ability::TargetRef;
use engine::types::actions::GameAction;
use engine::types::format::{ChallengeDeck, FormatConfig};
use engine::types::game_state::{
    AutoPassRequest, CastPaymentMode, GameState, TurnBoundary, WaitingFor,
};
use engine::types::identifiers::{CardId, ObjectId};
use engine::types::mana::ManaColor;
use engine::types::match_config::MatchPhase;
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

use crate::support::shared_card_db;

const P2: PlayerId = PlayerId(2);
const P3: PlayerId = PlayerId(3);

fn main_phase(players: u8) -> GameScenario {
    let mut scenario = GameScenario::new_n_player(players, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario
}

fn concede(runner: &mut GameRunner, player: PlayerId) {
    runner
        .act(GameAction::Concede { player_id: player })
        .expect("a player may concede at any time");
    assert!(runner.state().players[usize::from(player.0)].is_eliminated);
}

fn over(state: &GameState) -> bool {
    matches!(state.waiting_for, WaitingFor::GameOver { .. })
}

/// CR 800.4a: none of `player`'s objects is left in play, on the stack or in
/// hand, and no decision is theirs.
fn assert_gone(state: &GameState, player: PlayerId) {
    assert!(state
        .objects
        .values()
        .filter(|object| object.owner == player)
        .all(|object| !matches!(object.zone, Zone::Battlefield | Zone::Stack | Zone::Hand)));
    assert!(!state.waiting_for.acting_players().contains(&player));
}

fn cast(runner: &mut GameRunner, spell: ObjectId, payment_mode: CastPaymentMode) {
    let card_id = runner.state().objects[&spell].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: spell,
            card_id,
            targets: vec![],
            payment_mode,
        })
        .expect("announce the spell");
}

fn pass_until(runner: &mut GameRunner, reached: impl Fn(&WaitingFor) -> bool) {
    for _ in 0..24 {
        if reached(&runner.state().waiting_for) {
            return;
        }
        runner.act(GameAction::PassPriority).expect("pass priority");
    }
    panic!("never reached: {:?}", runner.state().waiting_for);
}

/// CR 800.4a + CR 117.4: the departure of the last player to pass completes the
/// round for a survivor's standing auto-pass.
#[test]
fn auto_pass_between_two_departures() {
    let mut runner = main_phase(4).build();
    runner
        .act(GameAction::SetAutoPass {
            mode: AutoPassRequest::UntilTurnBoundary {
                until: TurnBoundary::MyNextTurnStart,
                first_pass: Default::default(),
            },
        })
        .expect("the priority holder arms auto-pass");
    for _ in 0..2 {
        runner.act(GameAction::PassPriority).expect("pass priority");
    }
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P3 },
        "reach guard"
    );
    assert_eq!(runner.state().phase, Phase::PreCombatMain);

    concede(&mut runner, P3);
    assert_gone(runner.state(), P3);
    assert!(!over(runner.state()));
    assert_ne!(runner.state().phase, Phase::PreCombatMain, "play advanced");
    let WaitingFor::Priority { player: second } = runner.state().waiting_for else {
        panic!("expected priority, got {:?}", runner.state().waiting_for);
    };
    assert!(second == P1 || second == P2, "got {second:?}");

    concede(&mut runner, second);
    assert_gone(runner.state(), second);
    assert_gone(runner.state(), P3);
    assert!(!over(runner.state()));
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

/// CR 800.4a: two players still to choose a sacrifice leave one after another.
#[test]
fn fleshbag_two_pending_choosers_leave() {
    let Some(db) = shared_card_db() else { return };
    let mut scenario = main_phase(4);
    for _ in 0..3 {
        scenario.add_basic_land(P0, ManaColor::Black);
    }
    let fleshbag = scenario.add_real_card(P0, "Fleshbag Marauder", Zone::Hand, db);
    let creatures: Vec<[ObjectId; 2]> = [P0, P1, P2, P3]
        .into_iter()
        .map(|player| {
            [
                scenario.add_vanilla(player, 1, 1),
                scenario.add_vanilla(player, 2, 2),
            ]
        })
        .collect();
    let mut runner = scenario.build();
    cast(&mut runner, fleshbag, CastPaymentMode::Auto);
    pass_until(&mut runner, |waiting| {
        matches!(waiting, WaitingFor::EffectZoneChoice { .. })
    });
    let choice = |runner: &GameRunner| match &runner.state().waiting_for {
        WaitingFor::EffectZoneChoice { player, .. } => *player,
        other => panic!("expected a sacrifice choice, got {other:?}"),
    };
    assert_eq!(choice(&runner), P0);
    runner
        .act(GameAction::SelectCards {
            cards: vec![creatures[0][0]],
        })
        .expect("P0 chooses");

    for leaver in [P1, P2] {
        assert_eq!(choice(&runner), leaver, "the prompt names the leaver");
        concede(&mut runner, leaver);
        assert_gone(runner.state(), leaver);
        assert!(!over(runner.state()));
    }
    assert_eq!(choice(&runner), P3);
    runner
        .act(GameAction::SelectCards {
            cards: vec![creatures[3][0]],
        })
        .expect("P3 chooses");
    assert_eq!(
        runner.state().objects[&creatures[0][0]].zone,
        Zone::Graveyard
    );
    assert_eq!(
        runner.state().objects[&creatures[3][0]].zone,
        Zone::Graveyard
    );
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

/// CR 800.4a + CR 800.4f: nothing is paid for a payer who has left.
#[test]
fn mana_leak_payer_then_controller_leave() {
    let Some(db) = shared_card_db() else { return };
    let mut scenario = main_phase(4);
    for _ in 0..5 {
        scenario.add_basic_land(P0, ManaColor::Green);
    }
    for _ in 0..2 {
        scenario.add_basic_land(P1, ManaColor::Blue);
    }
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Hand, db);
    let leak = scenario.add_real_card(P1, "Mana Leak", Zone::Hand, db);
    let mut runner = scenario.build();
    cast(&mut runner, bears, CastPaymentMode::Auto);
    runner.act(GameAction::PassPriority).expect("P0 passes");
    cast(&mut runner, leak, CastPaymentMode::Auto);
    pass_until(&mut runner, |waiting| {
        matches!(waiting, WaitingFor::UnlessPayment { .. })
    });
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::UnlessPayment { player: P0, .. }
    ));

    concede(&mut runner, P0);
    assert_gone(runner.state(), P0);
    assert!(!matches!(
        runner.state().waiting_for,
        WaitingFor::UnlessPayment { .. }
    ));
    assert!(runner.state().stack.iter().all(|entry| entry.id != leak));
    assert_eq!(runner.state().objects[&leak].zone, Zone::Graveyard);
    assert!(!over(runner.state()));

    concede(&mut runner, P1);
    assert_gone(runner.state(), P1);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

/// CR 103.5 + CR 800.4a: two players still deciding their mulligan leave.
#[test]
fn two_mulligan_deciders_leave() {
    let mut state = GameState::new(FormatConfig::standard(), 4, 42);
    let mut next_card = 1;
    for player in [P0, P1, P2, P3] {
        for _ in 0..10 {
            create_object(
                &mut state,
                CardId(next_card),
                player,
                "Forest".to_string(),
                Zone::Library,
            );
            next_card += 1;
        }
    }
    let result = start_game_with_starting_player(&mut state, P0);
    state.waiting_for = result.waiting_for;
    let deciding = |state: &GameState| -> Vec<PlayerId> {
        match &state.waiting_for {
            WaitingFor::MulliganDecision { pending, .. } => {
                pending.iter().map(|entry| entry.player).collect()
            }
            _ => Vec::new(),
        }
    };
    assert!(deciding(&state).contains(&P1) && deciding(&state).contains(&P2));

    for leaver in [P1, P2] {
        apply(
            &mut state,
            leaver,
            GameAction::Concede { player_id: leaver },
        )
        .expect("a player may concede during mulligans");
        assert!(!deciding(&state).contains(&leaver));
        assert_gone(&state, leaver);
        assert!(!over(&state));
    }
    while let Some(&seat) = deciding(&state).first() {
        apply(
            &mut state,
            seat,
            GameAction::MulliganDecision {
                choice: engine::types::actions::MulliganChoice::Keep,
            },
        )
        .expect("keep");
    }
    assert!(!over(&state));
    assert!(!matches!(
        state.waiting_for,
        WaitingFor::MulliganDecision { .. }
    ));
}

/// Four players; P0 has cast Murder with two legal creatures to choose between.
fn murder_board(payment_mode: CastPaymentMode) -> Option<(GameRunner, ObjectId, ObjectId)> {
    let db = shared_card_db()?;
    let mut scenario = main_phase(4);
    for _ in 0..3 {
        scenario.add_basic_land(P0, ManaColor::Black);
    }
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    let victim = scenario.add_vanilla(P2, 2, 2);
    scenario.add_vanilla(P3, 2, 2);
    let mut runner = scenario.build();
    cast(&mut runner, murder, payment_mode);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::TargetSelection { player: P0, .. }
    ));
    Some((runner, murder, victim))
}

/// CR 800.4a: the leaver's announced cast is gone for good.
fn caster_leaves_then_next(mut runner: GameRunner, murder: ObjectId) {
    concede(&mut runner, P0);
    assert_gone(runner.state(), P0);
    assert!(runner.act(GameAction::CancelCast).is_err());
    assert!(!matches!(
        runner
            .state()
            .objects
            .get(&murder)
            .map(|object| object.zone),
        Some(Zone::Hand | Zone::Stack)
    ));
    concede(&mut runner, P1);
    assert_gone(runner.state(), P1);
    assert!(!over(runner.state()));
}

#[test]
fn murder_mid_target_caster_leaves() {
    let Some((runner, murder, _)) = murder_board(CastPaymentMode::Auto) else {
        return;
    };
    caster_leaves_then_next(runner, murder);
}

#[test]
fn murder_mid_payment_cast_undo_leaves() {
    let Some((mut runner, murder, victim)) = murder_board(CastPaymentMode::Manual) else {
        return;
    };
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(victim)],
        })
        .expect("choose the target");
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ManaPayment { player: P0, .. }
    ));
    caster_leaves_then_next(runner, murder);
}

/// CR 104.3a: nothing that stops a player losing stops them conceding.
#[test]
fn platinum_angel_controller_can_concede() {
    let Some(db) = shared_card_db() else { return };
    let mut scenario = main_phase(3);
    let angel = scenario.add_real_card(P1, "Platinum Angel", Zone::Battlefield, db);
    let mut runner = scenario.build();
    assert_eq!(runner.state().objects[&angel].zone, Zone::Battlefield);

    concede(&mut runner, P1);
    assert_gone(runner.state(), P1);
    assert!(!over(runner.state()));
}

/// Three players: `controller` has an Abyssal Persecutor, with its printed
/// cost, abilities and size loaded from the card database.
fn persecutor_board(controller: PlayerId) -> Option<GameScenario> {
    let db = shared_card_db()?;
    let mut scenario = main_phase(3);
    scenario.add_real_card(controller, "Abyssal Persecutor", Zone::Battlefield, db);
    Some(scenario)
}

/// CR 104.2a: the last player standing wins, though at 0 life.
#[test]
fn persecutor_leaves_second_zero_life_player_wins() {
    let Some(mut scenario) = persecutor_board(P1) else {
        return;
    };
    scenario.with_life(P2, 0);
    let mut runner = scenario.build();

    concede(&mut runner, P0);
    assert!(!over(runner.state()));
    assert!(!runner.state().players[2].is_eliminated);
    concede(&mut runner, P1);
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::GameOver { winner: Some(P2) }
    );
}

/// CR 104.2a: it overrides "you can't win the game".
#[test]
fn persecutor_controller_wins_when_opponents_leave() {
    let Some(scenario) = persecutor_board(P0) else {
        return;
    };
    let mut runner = scenario.build();

    concede(&mut runner, P1);
    assert!(!over(runner.state()));
    concede(&mut runner, P2);
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::GameOver { winner: Some(P0) }
    );
}

/// The copy the query asks is the concessions themselves: the same ones on the
/// asked state end in the same state, random number state included.
#[test]
fn concede_on_copy_matches_the_concessions_themselves() {
    let Some((mut runner, _, _)) = murder_board(CastPaymentMode::Auto) else {
        return;
    };
    let before = runner.state().clone();
    let copy = concede_on_copy(runner.state(), &[P0, P1]).expect("the game goes on");
    assert!(runner.state() == &before, "the asked state is untouched");
    // Cards left and the caster's choice passed on.
    assert_gone(&copy, P0);
    assert_gone(&copy, P1);
    assert!(!matches!(
        copy.waiting_for,
        WaitingFor::TargetSelection { .. }
    ));

    concede(&mut runner, P0);
    concede(&mut runner, P1);
    assert!(runner.state() == &copy);
    assert_eq!(runner.state().rng.get_word_pos(), copy.rng.get_word_pos());
}

/// CR 704.5a: a departure can end the game through a state-based action.
#[test]
fn no_remaining_opponents_when_a_departure_settles_a_loss() {
    let Some(mut scenario) = persecutor_board(P1) else {
        return;
    };
    scenario.with_life(P2, 0);
    let runner = scenario.build();
    // P1's Persecutor leaves with P1: P2 loses and P0 wins.
    assert_eq!(remaining_opposing_players(runner.state(), &[P1]), None);
    // The trial itself ends the game, not only the query's opponent check.
    assert!(concede_on_copy(runner.state(), &[P1]).is_none());
    // It stays when P0 leaves, so P2 is still in.
    assert_eq!(
        remaining_opposing_players(runner.state(), &[P0]),
        Some(vec![P1, P2])
    );
    assert!(runner.state().eliminated_players.is_empty(), "only asked");
}

/// A Resolve All that is ready to run has no actor, so the engine refuses a
/// concession there.
#[test]
fn no_remaining_opponents_when_a_concession_is_refused() {
    let mut state = GameState::new(FormatConfig::free_for_all(), 4, 42);
    assert!(remaining_opposing_players(&state, &[P1, P2]).is_some());
    state.waiting_for = WaitingFor::ResolveAllReady { epoch: 1 };
    assert_eq!(remaining_opposing_players(&state, &[P1, P2]), None);
}

/// CR 102.2 + CR 102.3 + CR 800.4a.
#[test]
fn remaining_opposing_players_by_topology() {
    let remaining = |state: &GameState, departing: &[u8]| {
        let departing: Vec<PlayerId> = departing.iter().copied().map(PlayerId).collect();
        remaining_opposing_players(state, &departing)
    };
    let game = |config: FormatConfig| {
        let state = GameState::new(config, 4, 42);
        assert_eq!(state.match_phase, MatchPhase::InGame);
        state
    };

    let mut free_for_all = game(FormatConfig::free_for_all());
    assert_eq!(remaining(&free_for_all, &[0, 1]), Some(vec![P2, P3]));
    assert_eq!(remaining(&free_for_all, &[0, 1, 2]), None);
    assert_eq!(remaining(&free_for_all, &[0, 1, 2, 3]), None);
    // A player already out does not count.
    free_for_all.players[3].is_eliminated = true;
    assert_eq!(remaining(&free_for_all, &[0]), Some(vec![P1, P2]));
    assert_eq!(remaining(&free_for_all, &[0, 1]), None);

    // Archenemy: a hero leaves alone, and heroes are not each other's
    // opponents however many remain.
    let archenemy = game(FormatConfig::archenemy());
    assert_eq!(remaining(&archenemy, &[1, 2]), Some(vec![P0, P3]));
    assert_eq!(remaining(&archenemy, &[0]), None);
    assert_eq!(remaining(&archenemy, &[1, 2, 3]), None);

    // One seat takes its whole side: a Two-Headed Giant team, the Archenemy
    // Commander heroes, the Horde's survivors.
    for (config, seats) in [
        (FormatConfig::two_headed_giant(), &[0, 1, 2, 3][..]),
        (FormatConfig::archenemy_commander(), &[1, 2, 3][..]),
        (
            FormatConfig::horde(ChallengeDeck::DndHorde.default_ruleset()),
            &[1, 2, 3][..],
        ),
    ] {
        let state = game(config);
        assert_eq!(
            remaining(&state, &[]),
            Some(vec![P0, P1, P2, P3]),
            "reach guard"
        );
        for &seat in seats {
            assert_eq!(remaining(&state, &[seat]), None, "seat {seat}");
        }
    }

    // Hand-made: no play in a format the engine supports leaves one side's
    // teammates as the only living seats without ending the game, but the
    // opponent check is the safeguard that keeps such a state from going on.
    let mut one_side_left = game(FormatConfig::two_headed_giant());
    one_side_left.players[0].is_eliminated = true;
    one_side_left.players[1].is_eliminated = true;
    assert!(
        concede_on_copy(&one_side_left, &[]).is_some(),
        "reach guard: the game has not ended"
    );
    assert_eq!(remaining(&one_side_left, &[]), None);
}

/// Wall time of the query on a large four-player board: 63 permanents, 7 cards in
/// hand and 60 in the library each, one and two seats departing. A
/// measurement, not a gate:
///
/// ```text
/// cargo test --release -p phase-engine --features test-support \
///     --test integration_5 remaining_opposing_players_wall_time -- --ignored --nocapture
/// ```
#[test]
#[ignore = "perf measurement; run manually"]
fn remaining_opposing_players_wall_time() {
    let Some(db) = shared_card_db() else {
        return;
    };
    let mut scenario = main_phase(4);
    for player in [P0, P1, P2, P3] {
        for (zone, cards) in [
            (
                Zone::Battlefield,
                &[
                    ("Forest", 20),
                    ("Grizzly Bears", 20),
                    ("Llanowar Elves", 10),
                    ("Serra Angel", 10),
                    ("Glorious Anthem", 1),
                    ("Soul Warden", 1),
                    ("Blood Artist", 1),
                ][..],
            ),
            (Zone::Hand, &[("Murder", 7)][..]),
            (Zone::Library, &[("Forest", 60)][..]),
        ] {
            for &(name, count) in cards {
                for _ in 0..count {
                    scenario.add_real_card(player, name, zone, db);
                }
            }
        }
    }
    let runner = scenario.build();
    assert_eq!(runner.state().battlefield.len(), 4 * 63, "reach guard");
    for departing in [&[P1][..], &[P1, P2][..]] {
        let mut runs: Vec<_> = (0..21)
            .map(|_| {
                let started = std::time::Instant::now();
                let remaining = remaining_opposing_players(runner.state(), departing);
                let elapsed = started.elapsed();
                assert_eq!(remaining.map(|left| left.len()), Some(4 - departing.len()));
                elapsed
            })
            .collect();
        runs.sort();
        eprintln!(
            "departure trial, {} departing: median {:?}, slowest {:?}",
            departing.len(),
            runs[runs.len() / 2],
            runs[runs.len() - 1]
        );
    }
}
