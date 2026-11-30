//! The engine publishes each seat's start-of-game life total.
//!
//! CR 103.4 + CR 810.4 + CR 904.5 + CR 904.13b: every seat begins the game at
//! its format's starting life (per-format citations live on
//! `FormatConfig::starting_life_for_player`). The value is computed ONCE by
//! `FormatConfig::starting_life_seeds`: `GameState::new` seeds `Player::life`
//! from it and the projection publishes it — `DerivedViews::starting_life` for
//! an individual seat, the side's `shared_life.starting` for a shared-life seat
//! (CR 810.9a) — so a bar is drawn against the same number the engine dealt the
//! seat.
//!
//! These tests drive the production entry points only (`GameState::new`, then
//! `derive_views` / the client envelope) and cover every shape the seeding
//! authority distinguishes: individual seats, shared team life, classic
//! Archenemy, Archenemy Commander, classic Horde (no life total), Boss-Horde
//! seats, and a two-Horde table. Current odd-team deals record the remainder;
//! its absence preserves the floor deal of older games without changing life.

use std::collections::BTreeSet;

use engine::game::derived_views::{
    derive_views, ClientGameStateRef, DerivedViews, SharedLifeView, TurnOwner,
};
use engine::game::effects::life::apply_life_loss;
use engine::game::engine::{apply, start_game};
use engine::types::actions::GameAction;
use engine::types::custom_format::CustomFormatDef;
use engine::types::events::GameEvent;
use engine::types::format::{ChallengeDeck, FormatConfig};
use engine::types::game_state::WaitingFor;
use engine::types::game_state::{GameState, PersistedGameState};
use engine::types::player::PlayerId;

/// The one shared-life side whose plates read `seat`'s total, if any.
fn side_for(views: &DerivedViews, seat: PlayerId) -> Option<&SharedLifeView> {
    views
        .shared_life
        .iter()
        .find(|side| side.members.contains(&seat))
}

/// Every `Life` the engine seeded is published exactly once: individual seats
/// through `starting_life`, member seats of a shared-life side through that
/// side's `starting` (CR 810.9a). Every seat it published nothing for has no
/// life total. This is the single-authority assertion: seeding and publication
/// are one computation, not two that happen to agree today.
fn assert_published_matches_seed(state: &GameState) {
    let views = derive_views(state, None);
    let published = &views.starting_life;
    let shared_seats: BTreeSet<PlayerId> = views
        .shared_life
        .iter()
        .flat_map(|side| side.members.iter().copied())
        .collect();
    for player in &state.players {
        match published.get(&player.id) {
            Some(&life) => {
                assert!(
                    !player.has_no_life_total,
                    "seat {:?}: a no-life-total seat must not be published as a life bar",
                    player.id
                );
                assert!(
                    !shared_seats.contains(&player.id),
                    "seat {:?}: a shared-life plate reads shared_life.starting; its own share must not be published",
                    player.id
                );
                assert_eq!(
                    life, player.life,
                    "seat {:?}: the published starting life must be the seeded life",
                    player.id
                );
            }
            None => assert!(
                player.has_no_life_total || shared_seats.contains(&player.id),
                "seat {:?}: only a no-life-total or shared-life seat may be omitted from the per-seat projection",
                player.id
            ),
        }
    }
    let individual_seats = state
        .players
        .iter()
        .filter(|p| !p.has_no_life_total && !shared_seats.contains(&p.id))
        .count();
    assert_eq!(
        published.len(),
        individual_seats,
        "the projection must publish exactly the seats that draw their own bar"
    );
}

#[test]
fn individual_seats_publish_the_configured_life() {
    let state = GameState::new(FormatConfig::standard(), 2, 42);
    let views = derive_views(&state, None);

    assert_eq!(views.starting_life.get(&PlayerId(0)), Some(&20));
    assert_eq!(views.starting_life.get(&PlayerId(1)), Some(&20));
    assert_published_matches_seed(&state);
}

/// CR 119.1 + CR 810.4: a team_based custom format is not a Two-Headed Giant
/// game, so its teams pool no life. A four-seat 2HG lobby saved as a custom
/// format still deals each seat 15, and the published per-seat starting life
/// must be that dealt share — never the 30-point bank the seats do not share.
#[test]
fn custom_team_format_publishes_the_seat_share_it_dealt() {
    let source = FormatConfig::two_headed_giant();
    let def = CustomFormatDef::from_lobby_config("House Two-Headed".to_string(), &source)
        .expect("Two-Headed Giant is saveable as a custom format");
    let config = FormatConfig::for_custom_rules(&def.rules);
    assert!(config.team_based, "the saved configuration keeps its teams");

    let state = GameState::new(config, 4, 42);
    assert_eq!(
        state.players.iter().map(|p| p.life).collect::<Vec<_>>(),
        [15, 15, 15, 15],
        "construction deals the 30-point team total across its two seats"
    );
    for seat in 0..4u8 {
        assert_eq!(
            state.starting_life_total(PlayerId(seat)),
            15,
            "seat {seat}: its own starting life total is the dealt share, not the team bank"
        );
    }
    let views = derive_views(&state, None);
    for seat in 0..4u8 {
        assert_eq!(
            views.starting_life.get(&PlayerId(seat)),
            Some(&15),
            "seat {seat}: the published denominator is the dealt share"
        );
    }
    assert!(
        views.shared_life.is_empty(),
        "the seats pool no life, so there is no shared side to publish"
    );
    assert_published_matches_seed(&state);
}

#[test]
fn shared_team_life_publishes_one_side_total_and_no_per_seat_share() {
    // The config carries the shared TEAM total (30); every plate on a side
    // reads that total, so the engine publishes one side entry — never the
    // per-seat 15 share, which no plate shows.
    let state = GameState::new(FormatConfig::two_headed_giant(), 4, 42);
    let views = derive_views(&state, None);

    assert!(
        views.starting_life.is_empty(),
        "every 2HG seat is on a shared side: the per-seat share is not a bar the client draws"
    );
    assert_eq!(views.shared_life.len(), 2, "one entry per shared side");
    for seat in 0..4 {
        let side = side_for(&views, PlayerId(seat)).expect("every 2HG seat reads a side total");
        assert_eq!(side.current, 30, "2HG seat {seat}");
        assert_eq!(side.starting, 30, "2HG seat {seat}");
    }
    assert_published_matches_seed(&state);

    // Same shape for the Commander composition (60 shared per team).
    let commander = GameState::new(FormatConfig::two_headed_giant_commander(), 4, 42);
    let commander_views = derive_views(&commander, None);
    assert!(commander_views.starting_life.is_empty());
    assert_eq!(commander_views.shared_life.len(), 2);
    for seat in 0..4 {
        let side =
            side_for(&commander_views, PlayerId(seat)).expect("every 2HG seat reads a side total");
        assert_eq!(side.current, 60, "2HG Commander seat {seat}");
        assert_eq!(side.starting, 60, "2HG Commander seat {seat}");
    }
    assert_published_matches_seed(&commander);
}

#[test]
fn classic_archenemy_publishes_the_rules_constants_per_seat() {
    let state = GameState::new(FormatConfig::archenemy(), 3, 42);
    let views = derive_views(&state, None);

    assert_eq!(
        views.starting_life.get(&PlayerId(0)),
        Some(&40),
        "archenemy"
    );
    assert_eq!(views.starting_life.get(&PlayerId(1)), Some(&20), "hero");
    assert_eq!(views.starting_life.get(&PlayerId(2)), Some(&20), "hero");
    assert_published_matches_seed(&state);
}

#[test]
fn archenemy_commander_publishes_the_archenemy_seed_and_the_heroes_side_total() {
    let state = GameState::new(FormatConfig::archenemy_commander(), 3, 42);
    let views = derive_views(&state, None);

    assert_eq!(
        views.starting_life.get(&PlayerId(0)),
        Some(&60),
        "the archenemy draws their own bar"
    );
    assert_eq!(
        views.starting_life.get(&PlayerId(1)),
        None,
        "a hero's bar reads the heroes' side total, not a 30 share"
    );
    let heroes = side_for(&views, PlayerId(1)).expect("the heroes pool (CR 904.13b)");
    assert_eq!(heroes.current, 60);
    assert_eq!(heroes.starting, 60);
    assert_eq!(heroes.members, vec![PlayerId(1), PlayerId(2)]);
    assert_published_matches_seed(&state);
}

#[test]
fn custom_archenemy_commander_publishes_the_pinned_seed_not_the_configured_total() {
    // CR 904.13b pins this format's lives: 60 for the archenemy (seat 0, the
    // config's `archenemy_player`) and an even split of the heroes' shared 60.
    // A host-supplied `starting_life` therefore does not change the seed, and
    // the published value must be what was actually seeded, not the configured
    // total (any client arithmetic here would draw the wrong bar).
    let mut config = FormatConfig::archenemy_commander();
    config.starting_life = 80;

    let state = GameState::new(config, 3, 42);
    let views = derive_views(&state, None);

    assert_eq!(
        views.starting_life.get(&PlayerId(0)),
        Some(&60),
        "archenemy"
    );
    let heroes = side_for(&views, PlayerId(1)).expect("the heroes pool (CR 904.13b)");
    assert_eq!(heroes.current, 60, "the pinned heroes' total");
    assert_eq!(heroes.starting, 60);
    assert_eq!(
        state.players[0].life, 60,
        "the seed is the pinned 60, not 80"
    );
    assert_eq!(state.players[1].life, 30);
    assert_eq!(state.players[2].life, 30);
    assert_published_matches_seed(&state);

    // Every legal hero count divides the shared 60 exactly; five seats keep the
    // archenemy at 60, give each of the four heroes 15, and publish ONE 60.
    let mut five = FormatConfig::archenemy_commander();
    five.starting_life = 80;
    let five_state = GameState::new(five, 5, 42);
    let five_views = derive_views(&five_state, None);
    assert_eq!(five_views.starting_life.get(&PlayerId(0)), Some(&60));
    assert_eq!(
        five_views.starting_life.get(&PlayerId(1)),
        None,
        "no hero share on the wire"
    );
    for seat in 1u8..5 {
        let hero = five_state
            .players
            .iter()
            .find(|player| player.id == PlayerId(seat))
            .expect("every hero seat exists");
        assert_eq!(hero.life, 15, "hero seat {seat}'s seed");
    }
    let five_heroes = side_for(&five_views, PlayerId(1)).expect("the heroes pool");
    assert_eq!(five_heroes.current, 60);
    assert_eq!(five_heroes.starting, 60);
    assert_eq!(
        five_heroes.members,
        vec![PlayerId(1), PlayerId(2), PlayerId(3), PlayerId(4)]
    );
    assert_published_matches_seed(&five_state);
}

#[test]
fn classic_horde_omits_the_horde_seat_and_publishes_the_survivor_total() {
    let state = GameState::new(
        FormatConfig::horde(ChallengeDeck::CybermanHorde.default_ruleset()),
        4,
        42,
    );
    let views = derive_views(&state, None);

    // Cyberman Horde: 100 combined base, −15 per extra survivor, so three
    // survivors share 70; the remainder lands on the first survivor. The
    // per-seat split stays internal — every survivor plate reads the 70.
    assert_eq!(
        views.starting_life.get(&PlayerId(0)),
        None,
        "the Horde seat"
    );
    assert!(
        views.starting_life.is_empty(),
        "survivors draw their bar against the shared side, not a per-seat share"
    );
    assert_eq!(state.players[1].life, 24, "the remainder lands on seat 1");
    assert_eq!(state.players[2].life, 23);
    assert_eq!(state.players[3].life, 23);
    // CR 810.9a: the survivors pool, so their plates read the side's 70. The
    // Horde seat has no life side at all.
    let survivors = side_for(&views, PlayerId(1)).expect("a survivor reads the pooled side");
    assert_eq!(survivors.current, 70);
    assert_eq!(survivors.starting, 70);
    assert_eq!(
        survivors.members,
        vec![PlayerId(1), PlayerId(2), PlayerId(3)]
    );
    assert_eq!(
        views.shared_life.len(),
        1,
        "one side, not one entry per member"
    );
    assert_eq!(side_for(&views, PlayerId(0)), None, "the Horde seat");
    assert!(state.players[0].has_no_life_total);
    assert_published_matches_seed(&state);
}

#[test]
fn two_horde_seats_are_both_omitted_from_the_projection() {
    // The shipped two-Horde ruleset: Sauron in seat 0, Saruman in seat 1.
    let state = GameState::new(
        FormatConfig::horde(ChallengeDeck::LotrTwoTowersHorde.default_ruleset()),
        4,
        42,
    );
    let views = derive_views(&state, None);

    assert_eq!(views.starting_life.get(&PlayerId(0)), None);
    assert_eq!(views.starting_life.get(&PlayerId(1)), None);
    assert!(
        views.starting_life.is_empty(),
        "the two survivors pool, so neither publishes a per-seat share"
    );
    // Two survivors share 85: remainder on the first.
    assert_eq!(state.players[2].life, 43);
    assert_eq!(state.players[3].life, 42);
    let survivors = side_for(&views, PlayerId(2)).expect("the survivors pool");
    assert_eq!(survivors.current, 85);
    assert_eq!(survivors.starting, 85);
    assert_eq!(survivors.members, vec![PlayerId(2), PlayerId(3)]);
    assert_published_matches_seed(&state);
}

#[test]
fn boss_horde_publishes_the_boss_stage_life_instead_of_omitting_it() {
    // The shipped Turtle Team-Up boss deck: 20 Boss life with 2–3 heroes, 30
    // with four.
    let ruleset = ChallengeDeck::TurtleTeamUpHorde.default_ruleset();

    // Three survivors keeps the Boss on its small-table stage life.
    let small = GameState::new(FormatConfig::horde(ruleset.clone()), 4, 42);
    let small_views = derive_views(&small, None);
    assert_eq!(small_views.starting_life.get(&PlayerId(0)), Some(&20));
    assert_eq!(small.starting_life_total(PlayerId(0)), 20);
    assert!(!small.players[0].has_no_life_total);
    assert_published_matches_seed(&small);

    // Four survivors crosses the table-size threshold.
    let large = GameState::new(FormatConfig::horde(ruleset), 5, 42);
    let large_views = derive_views(&large, None);
    assert_eq!(large_views.starting_life.get(&PlayerId(0)), Some(&30));
    assert_eq!(large.starting_life_total(PlayerId(0)), 30);
    assert!(!large.players[0].has_no_life_total);
    assert_published_matches_seed(&large);
}

#[test]
fn the_client_wire_carries_the_published_value_as_a_derived_view() {
    let state = GameState::new(FormatConfig::standard(), 2, 42);
    let wire = serde_json::to_value(ClientGameStateRef::wrap(&state, None))
        .expect("the client envelope serializes");

    let derived = wire
        .get("derived")
        .expect("the envelope carries the derived sibling");
    assert_eq!(derived["starting_life"]["0"], serde_json::json!(20));
    assert_eq!(derived["starting_life"]["1"], serde_json::json!(20));
    assert!(
        wire["state"].get("starting_life").is_none(),
        "the channel is a projection, never a field on the persisted player/state schema"
    );
}

#[test]
fn current_checked_save_preserves_distinct_side_reading_and_denominator() {
    let mut state = GameState::new(FormatConfig::two_headed_giant(), 4, 7);
    apply_life_loss(&mut state, PlayerId(0), 3, &mut Vec::new()).unwrap();
    let save = serde_json::to_value(PersistedGameState::capture(state))
        .expect("the saved game serializes");
    assert!(
        save["state"].get("starting_life").is_none(),
        "an ordinary deal does not store a second starting-life total"
    );

    // A save must restore to the same players the engine seeded, and the
    // projection recomputes from the persisted config and roster.
    let restored = serde_json::from_value::<PersistedGameState>(save)
        .expect("the save decodes")
        .into_game_state()
        .expect("the save satisfies the checked restore contract");
    let views = derive_views(&restored, None);
    assert!(
        views.starting_life.is_empty(),
        "2HG publishes sides, not shares"
    );
    assert_eq!(views.shared_life.len(), 2);
    assert!(views.shared_life.iter().all(|side| side.starting == 30));
    assert_eq!(views.shared_life[0].current, 27);
    assert_published_matches_seed(&restored);

    // And a `DerivedViews` payload serialized before the channel existed still
    // decodes: `#[serde(default)]` yields an empty list, which the client reads
    // as "no shared side" rather than inventing one.
    let legacy_views: DerivedViews =
        serde_json::from_str("{}").expect("an empty projection decodes");
    assert!(legacy_views.starting_life.is_empty());
}

#[test]
fn odd_deal_receipt_distinguishes_old_and_new_played_games_across_restore() {
    let mut config = FormatConfig::two_headed_giant();
    config.starting_life = 31;
    let mut state = GameState::new(config, 4, 7);
    apply_life_loss(&mut state, PlayerId(0), 3, &mut Vec::new()).unwrap();
    let current = serde_json::to_value(PersistedGameState::capture(state)).unwrap();
    let mut legacy = current.clone();
    let payload = legacy["state"].as_object_mut().unwrap();
    assert!(payload.remove("fixed_team_seed_remainder").is_some());
    // 15+15 on each side, with P0 having already lost three, as an old
    // writer would have saved it. Do not turn this synthetic row into a claim
    // about the provenance of the separate four-seat archive.
    payload["players"][0]["life"] = 12.into();
    payload["players"][2]["life"] = 15.into();
    for (mut wire, start, remaining) in [(legacy, 30, 27), (current, 31, 28)] {
        for _ in 0..2 {
            let state = serde_json::from_value::<PersistedGameState>(wire)
                .unwrap()
                .into_game_state()
                .unwrap();
            let views = derive_views(&state, None);
            let side = side_for(&views, PlayerId(0)).unwrap();
            assert_eq!((side.current, side.starting), (remaining, start));
            assert_eq!(state.starting_life_total(PlayerId(1)), start);
            wire = serde_json::to_value(PersistedGameState::capture(state)).unwrap();
        }
    }
}

/// CR 810.9a: a shared-life seat's plate reads its side's total, so the engine
/// publishes that total beside the seats that read it — and the fixed starting
/// denominator is the sum of the same per-seat seeds `Player::life` came from.
#[test]
fn shared_team_life_publishes_the_side_total_and_its_starting_total() {
    let state = GameState::new(FormatConfig::two_headed_giant(), 4, 42);
    let views = derive_views(&state, None);

    assert_eq!(
        views.shared_life.len(),
        2,
        "one entry per side, not one per member"
    );
    for seat in 0..2u8 {
        let side = side_for(&views, PlayerId(seat)).expect("team A publishes its shared side");
        assert_eq!(side.current, 30, "seat {seat}: the side's 15 + 15");
        assert_eq!(side.starting, 30);
        assert_eq!(side.members, vec![PlayerId(0), PlayerId(1)]);
    }
    for seat in 2..4u8 {
        let side = side_for(&views, PlayerId(seat)).expect("team B publishes its shared side");
        assert_eq!(side.current, 30, "seat {seat}: the side's 15 + 15");
        assert_eq!(side.starting, 30);
        assert_eq!(side.members, vec![PlayerId(2), PlayerId(3)]);
    }
    // The per-seat seed is not published for a shared seat: the side entry is
    // the one bar denominator every member reads.
    assert!(views.starting_life.is_empty());
}

#[test]
fn individual_and_archenemy_seats_publish_no_shared_life() {
    let standard = GameState::new(FormatConfig::standard(), 2, 42);
    assert!(derive_views(&standard, None).shared_life.is_empty());

    // Default Archenemy shares turns but not life (CR 904.5).
    let archenemy = GameState::new(FormatConfig::archenemy(), 3, 42);
    assert!(derive_views(&archenemy, None).shared_life.is_empty());

    // Archenemy Commander: the heroes pool (CR 904.13b), the archenemy does not.
    let commander = GameState::new(FormatConfig::archenemy_commander(), 3, 42);
    let views = derive_views(&commander, None);
    assert_eq!(side_for(&views, PlayerId(0)), None, "the archenemy");
    assert_eq!(views.shared_life.len(), 1, "the heroes are one side");
    for hero in 1..3u8 {
        let side = side_for(&views, PlayerId(hero)).expect("a hero reads the heroes' shared 60");
        assert_eq!(side.current, 60);
        assert_eq!(side.starting, 60);
        assert_eq!(side.members, vec![PlayerId(1), PlayerId(2)]);
    }
}

/// CR 810.9a: one member's loss moves every member's plate. The event carries
/// the same reading, so a mid-animation tick and the committed snapshot agree.
#[test]
fn a_shared_loss_publishes_the_new_side_total_on_every_member_and_the_event() {
    let mut state = GameState::new(FormatConfig::two_headed_giant(), 4, 42);
    let mut events = Vec::new();
    apply_life_loss(&mut state, PlayerId(0), 3, &mut events)
        .expect("an unreplaced life loss settles");

    let views = derive_views(&state, None);
    for seat in 0..2u8 {
        let side = side_for(&views, PlayerId(seat)).expect("team A");
        assert_eq!(side.current, 27, "seat {seat} shows the side's 30 - 3");
        assert_eq!(side.starting, 30, "the denominator never moves");
    }
    assert_eq!(
        side_for(&views, PlayerId(2)).map(|side| side.current),
        Some(30),
        "the other side is untouched"
    );

    let event = events
        .iter()
        .find(|event| matches!(event, GameEvent::LifeChanged { .. }))
        .expect("the loss emitted LifeChanged");
    match event {
        GameEvent::LifeChanged { new_total, .. } => assert_eq!(
            new_total.0,
            Some(27),
            "the event reports the shared reading the plate shows"
        ),
        _ => unreachable!(),
    }
}

/// CR 732.2a + CR 810.9a: every plate on a shared-life side reads the same
/// total, so a rising side is `∞` on every living member's plate — not only on
/// the seat the loop's axis names. Without the member expansion the teammate's
/// plate showed a finite number beside its side's `∞`.
#[test]
fn a_rising_shared_life_side_is_unbounded_on_every_member() {
    use engine::analysis::resource::ResourceAxis;
    use engine::game::derived_views::DisplayMagnitude;

    let mut state = GameState::new(FormatConfig::two_headed_giant(), 4, 42);
    let axis = ResourceAxis::Life(PlayerId(0));
    state.mark_unbounded_loop(PlayerId(1), &[axis], &[axis]);

    let views = derive_views(&state, None);
    for seat in 0..2u8 {
        assert_eq!(
            views.life_magnitude.get(&PlayerId(seat)),
            Some(&DisplayMagnitude::Unbounded),
            "team A seat {seat} reads the side's rising total"
        );
    }
    for seat in 2..4u8 {
        assert_eq!(
            views.life_magnitude.get(&PlayerId(seat)),
            None,
            "team B seat {seat} is untouched"
        );
    }
}

/// CR 805.4a: a shared team turn is published as the team; an individual turn
/// names its one seat. This is the fact the label reads, so the client never
/// rebuilds team membership from the format.
#[test]
fn the_turn_view_publishes_a_team_or_a_single_seat() {
    for (format, count, chosen, expected) in [
        (
            FormatConfig::two_headed_giant(),
            4,
            PlayerId(2),
            TurnOwner::Team(vec![PlayerId(2), PlayerId(3)]),
        ),
        (
            FormatConfig::standard(),
            2,
            PlayerId(1),
            TurnOwner::Individual(PlayerId(1)),
        ),
        (
            FormatConfig::commander(),
            6,
            PlayerId(5),
            TurnOwner::Individual(PlayerId(5)),
        ),
    ] {
        format.validate_for_player_count(count).unwrap();
        let mut scenario = engine::game::scenario::GameScenario::new_with_format(format, count, 42);
        for seat in 0..count {
            scenario.with_library_top(PlayerId(seat), &["Forest"; 10]);
        }
        let mut runner = scenario.build();
        let state = runner.state_mut();
        let contest = start_game(state);
        let WaitingFor::ChooseStartingPlayer { player, candidates } = contest.waiting_for else {
            panic!("opening choice")
        };
        assert!(candidates.contains(&chosen));
        let wire = serde_json::to_value(ClientGameStateRef::wrap(state, None)).unwrap();
        assert!(wire["derived"].get("turn").is_none());
        apply(
            state,
            player,
            GameAction::ChooseStartingPlayer { player: chosen },
        )
        .unwrap();
        assert_eq!(
            derive_views(state, None).turn.unwrap().owner,
            Some(expected)
        );
    }
}

/// CR 800.4j: a turn whose active player has left the game continues without
/// one. The view must say so explicitly — `owner: null` on a present view — so
/// the client cannot mistake it for a save that predates the channel.
#[test]
fn a_turn_whose_active_player_left_publishes_an_explicit_no_owner() {
    let mut scenario =
        engine::game::scenario::GameScenario::new_with_format(FormatConfig::free_for_all(), 3, 42);
    scenario.at_phase(engine::types::phase::Phase::PreCombatMain);
    let mut runner = scenario.build();
    let state = runner.state_mut();
    let active = state.active_player;
    apply(state, active, GameAction::Concede { player_id: active }).unwrap();

    let turn = derive_views(state, None)
        .turn
        .expect("the turn continues without an active player");
    assert_eq!(turn.owner, None);

    let wire = serde_json::to_value(ClientGameStateRef::wrap(state, None))
        .expect("the client envelope serializes");
    assert!(wire["derived"]["turn"].is_object());
    assert_eq!(
        wire["derived"]["turn"].get("owner"),
        Some(&serde_json::Value::Null)
    );
}

#[test]
fn the_client_wire_carries_shared_life_and_the_turn_owner() {
    let mut state = GameState::new(FormatConfig::two_headed_giant(), 4, 42);
    engine::game::engine::start_game_with_starting_player(&mut state, PlayerId(0));
    let wire = serde_json::to_value(ClientGameStateRef::wrap(&state, None))
        .expect("the client envelope serializes");
    let derived = &wire["derived"];

    assert!(
        derived["shared_life"].is_array(),
        "one wire entry per side, not one per member"
    );
    assert_eq!(derived["shared_life"][0]["current"], serde_json::json!(30));
    assert_eq!(derived["shared_life"][0]["starting"], serde_json::json!(30));
    assert_eq!(
        derived["shared_life"][0]["members"],
        serde_json::json!([0, 1])
    );
    assert!(
        derived["turn"].get("seat").is_none(),
        "the seat is GameState::active_player, never repeated on the turn view"
    );
    assert_eq!(
        derived["turn"]["owner"],
        serde_json::json!({ "type": "Team", "data": [0, 1] })
    );
    assert!(
        wire["state"].get("shared_life").is_none(),
        "the channel is a projection, never a persisted field"
    );

    // A legacy payload without the channels decodes to empty/absent, which the
    // client reads as "individual seat" rather than inventing team facts.
    let legacy: DerivedViews = serde_json::from_str("{}").expect("an empty projection decodes");
    assert!(legacy.shared_life.is_empty());
    assert!(legacy.turn.is_none());
}

#[test]
fn archenemy_and_last_living_hero_still_take_team_turns() {
    use engine::game::scenario::{GameScenario, P0, P1};
    use engine::types::phase::Phase;
    let mut s = GameScenario::new_with_format(FormatConfig::archenemy(), 3, 7);
    s.at_phase(Phase::End);
    for seat in [P0, P1, PlayerId(2)] {
        s.with_library_top(seat, &["Swamp", "Forest", "Island"]);
    }
    let mut runner = s.build();
    let owner = |s: &GameState| derive_views(s, None).turn.unwrap().owner.unwrap();
    assert_eq!(owner(runner.state()), TurnOwner::Team(vec![P0]));
    runner.advance_to_phase(Phase::PreCombatMain);
    assert_eq!(
        owner(runner.state()),
        TurnOwner::Team(vec![P1, PlayerId(2)])
    );
    apply(
        runner.state_mut(),
        P1,
        GameAction::Concede { player_id: P1 },
    )
    .unwrap();
    assert_eq!(owner(runner.state()), TurnOwner::Team(vec![PlayerId(2)]));
}

#[test]
fn horde_rejects_overflow_at_admission_and_checked_decode() {
    let config = FormatConfig::horde(ChallengeDeck::CybermanHorde.default_ruleset());
    let state = GameState::new(config.clone(), 4, 7);
    let mut saved = serde_json::to_value(PersistedGameState::capture(state)).unwrap();
    saved["state"]["format_config"]["horde_ruleset"]["per_extra_survivor_life_delta"] =
        i32::MAX.into();
    let decoded: Result<PersistedGameState, _> = serde_json::from_value(saved);
    assert!(decoded.map_or(true, |archive| archive.into_game_state().is_err()));
    let mut config = config;
    config
        .horde_ruleset
        .as_mut()
        .unwrap()
        .per_extra_survivor_life_delta = i32::MAX;
    assert!(config.validate_for_player_count(4).is_err());
    let mut edge = ChallengeDeck::TurtleTeamUpHorde.default_ruleset();
    edge.combined_base_life = engine::types::format::MAX_STARTING_LIFE;
    edge.per_extra_survivor_life_delta = 0;
    edge.boss_stages.as_mut().unwrap().life_base = 1;
    let admitted = FormatConfig::horde(edge.clone());
    admitted.validate_for_player_count(4).unwrap();
    let state = GameState::new(admitted, 4, 7);
    assert_eq!(
        state.starting_life_total(PlayerId(1)),
        engine::types::format::MAX_STARTING_LIFE
    );
    assert_eq!(state.starting_life_total(PlayerId(0)), 1);
    edge.boss_stages.as_mut().unwrap().life_base = 0;
    assert!(FormatConfig::horde(edge)
        .validate_for_player_count(4)
        .is_err());
}
