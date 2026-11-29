//! The engine publishes each seat's start-of-game life total.
//!
//! CR 103.4 + CR 810.4 + CR 904.5 + CR 904.13b: every seat begins the game at
//! its format's starting life (per-format citations live on
//! `FormatConfig::starting_life_for_player`). The value is computed ONCE by
//! `FormatConfig::starting_life_seeds`: `GameState::new` seeds `Player::life`
//! from it and `DerivedViews::starting_life` publishes it, so a life bar can be
//! drawn against the same number the engine dealt the seat.
//!
//! These tests drive the production entry points only (`GameState::new`, then
//! `derive_views` / the client envelope) and cover every shape the seeding
//! authority distinguishes: individual seats, shared team life, classic
//! Archenemy, Archenemy Commander, classic Horde (no life total), Boss-Horde
//! seats, and a two-Horde table. A legacy save needs no migration: the channel
//! is a projection over the persisted `format_config` and roster, never a
//! stored field.

use engine::game::derived_views::{derive_views, ClientGameStateRef, DerivedViews};
use engine::types::format::{ChallengeDeck, FormatConfig};
use engine::types::game_state::{GameState, PersistedGameState};
use engine::types::player::PlayerId;

/// Every `Life` the engine seeded is exactly what it published, and every seat
/// it published nothing for is a seat the engine marked as having no life
/// total. This is the single-authority assertion: seeding and publication are
/// one computation, not two that happen to agree today.
fn assert_published_matches_seed(state: &GameState) {
    let published = derive_views(state, None).starting_life;
    for player in &state.players {
        match published.get(&player.id) {
            Some(&life) => {
                assert!(
                    !player.has_no_life_total,
                    "seat {:?}: a no-life-total seat must not be published as a life bar",
                    player.id
                );
                assert_eq!(
                    life, player.life,
                    "seat {:?}: the published starting life must be the seeded life",
                    player.id
                );
            }
            None => assert!(
                player.has_no_life_total,
                "seat {:?}: only a no-life-total seat may be omitted from the projection",
                player.id
            ),
        }
    }
    let life_total_seats =
        state.players.len() - state.players.iter().filter(|p| p.has_no_life_total).count();
    assert_eq!(
        published.len(),
        life_total_seats,
        "the projection must publish exactly the seats that have a life total"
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

#[test]
fn shared_team_life_publishes_the_per_seat_split() {
    // The config carries the shared TEAM total (30); the engine seeds each seat
    // with its share, and that share is what the client must draw against.
    let state = GameState::new(FormatConfig::two_headed_giant(), 4, 42);
    let views = derive_views(&state, None);

    for seat in 0..4 {
        assert_eq!(
            views.starting_life.get(&PlayerId(seat)),
            Some(&15),
            "2HG seat {seat}"
        );
    }
    assert_published_matches_seed(&state);

    // Same shape for the Commander composition (60 shared per team).
    let commander = GameState::new(FormatConfig::two_headed_giant_commander(), 4, 42);
    let commander_views = derive_views(&commander, None);
    for seat in 0..4 {
        assert_eq!(
            commander_views.starting_life.get(&PlayerId(seat)),
            Some(&30),
            "2HG Commander seat {seat}"
        );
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
fn archenemy_commander_publishes_the_archenemy_and_hero_shares() {
    let state = GameState::new(FormatConfig::archenemy_commander(), 3, 42);
    let views = derive_views(&state, None);

    assert_eq!(
        views.starting_life.get(&PlayerId(0)),
        Some(&60),
        "archenemy"
    );
    assert_eq!(views.starting_life.get(&PlayerId(1)), Some(&30), "hero");
    assert_eq!(views.starting_life.get(&PlayerId(2)), Some(&30), "hero");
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
    assert_eq!(views.starting_life.get(&PlayerId(1)), Some(&30), "hero");
    assert_eq!(views.starting_life.get(&PlayerId(2)), Some(&30), "hero");
    assert_eq!(
        state.players[0].life, 60,
        "the seed is the pinned 60, not 80"
    );
    assert_eq!(state.players[1].life, 30);
    assert_eq!(state.players[2].life, 30);
    assert_published_matches_seed(&state);

    // Every legal hero count divides the shared 60 exactly; five seats keep the
    // archenemy at 60 and give each of the four heroes 15.
    let mut five = FormatConfig::archenemy_commander();
    five.starting_life = 80;
    let five_state = GameState::new(five, 5, 42);
    let five_views = derive_views(&five_state, None);
    assert_eq!(five_views.starting_life.get(&PlayerId(0)), Some(&60));
    for seat in 1u8..5 {
        assert_eq!(
            five_views.starting_life.get(&PlayerId(seat)),
            Some(&15),
            "hero seat {seat}"
        );
    }
    assert_published_matches_seed(&five_state);
}

#[test]
fn classic_horde_omits_the_horde_seat_and_splits_the_survivor_total() {
    let state = GameState::new(
        FormatConfig::horde(ChallengeDeck::CybermanHorde.default_ruleset()),
        4,
        42,
    );
    let views = derive_views(&state, None);

    // Cyberman Horde: 100 combined base, −15 per extra survivor, so three
    // survivors share 70; the remainder lands on the first survivor.
    assert_eq!(
        views.starting_life.get(&PlayerId(0)),
        None,
        "the Horde seat"
    );
    assert_eq!(views.starting_life.get(&PlayerId(1)), Some(&24));
    assert_eq!(views.starting_life.get(&PlayerId(2)), Some(&23));
    assert_eq!(views.starting_life.get(&PlayerId(3)), Some(&23));
    assert_eq!(
        views.starting_life.values().sum::<i32>(),
        70,
        "the survivor shares must sum to their shared combined total"
    );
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
    // Two survivors share 85: remainder on the first.
    assert_eq!(views.starting_life.get(&PlayerId(2)), Some(&43));
    assert_eq!(views.starting_life.get(&PlayerId(3)), Some(&42));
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
    assert!(!small.players[0].has_no_life_total);
    assert_published_matches_seed(&small);

    // Four survivors crosses the table-size threshold.
    let large = GameState::new(FormatConfig::horde(ruleset), 5, 42);
    let large_views = derive_views(&large, None);
    assert_eq!(large_views.starting_life.get(&PlayerId(0)), Some(&30));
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
fn a_save_written_before_the_channel_existed_still_publishes_it() {
    let state = GameState::new(FormatConfig::two_headed_giant(), 4, 7);
    let save = serde_json::to_value(PersistedGameState::capture(state))
        .expect("the saved game serializes");
    assert!(
        save["state"].get("starting_life").is_none(),
        "nothing new is written to the save, so no migration is needed"
    );

    // A save must restore to the same players the engine seeded, and the
    // projection recomputes from the persisted config and roster.
    let restored = serde_json::from_value::<PersistedGameState>(save)
        .expect("the save decodes")
        .into_game_state()
        .expect("the save satisfies the checked restore contract");
    let views = derive_views(&restored, None);
    assert_eq!(views.starting_life.len(), 4);
    assert!(views.starting_life.values().all(|life| *life == 15));
    assert_published_matches_seed(&restored);

    // And a `DerivedViews` payload serialized before the channel existed still
    // decodes: `#[serde(default)]` yields an empty map, which the client reads
    // as "no bar" rather than inventing a number.
    let legacy_views: DerivedViews =
        serde_json::from_str("{}").expect("an empty projection decodes");
    assert!(legacy_views.starting_life.is_empty());
}
