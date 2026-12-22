//! Recordings written by main before `TokenCreated` named a token's maker (replay format 12),
//! replayed to their end. The maker is only recorded and shown, so an older recording ends as it
//! was played and the format stays the same.
//!
//! How they were made, with the generator, is in
//! `tests/fixtures/token_maker_recordings_v12.provenance`. Never regenerate them with a newer
//! engine.

use std::collections::BTreeMap;
use std::sync::Arc;

use engine::database::{CardDatabase, ComboTable};
use engine::game::object_reads::Reader;
use engine::game::replay::ReplayPlayer;
use engine::types::game_state::GameState;
use engine::types::player::PlayerId;
use engine::types::replay::ReplayLog;

/// The same line that the generator printed for the game it recorded.
fn facts(state: &GameState) -> String {
    let board = |player: PlayerId| {
        let mut names = BTreeMap::<String, usize>::new();
        for object in state
            .battlefield
            .iter()
            .map(|id| &state.objects[id])
            .filter(|object| object.controller == player)
        {
            let size = object
                .power(Reader::Outside)
                .zip(object.toughness(Reader::Outside))
                .map_or(String::new(), |(power, toughness)| {
                    format!(" {power}/{toughness}")
                });
            let token = if object.is_token { " token" } else { "" };
            *names
                .entry(format!("{}{size}{token}", object.name))
                .or_default() += 1;
        }
        names
            .into_iter()
            .map(|(name, count)| format!("{count} {name}"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    format!(
        "turn {} {:?}; life {}-{}; P0: {}; P1: {}; exile {}; graveyards {}-{}",
        state.turn_number,
        state.phase,
        state.players[0].life,
        state.players[1].life,
        board(PlayerId(0)),
        board(PlayerId(1)),
        state.exile.len(),
        state.players[0].graveyard.len(),
        state.players[1].graveyard.len(),
    )
}

/// CR 614.1a + CR 616.1: how many tokens are made, which ones, for whom and in what order the
/// replacements apply is what it was. Doubling Season and Jinnie Fay change Raise the Alarm's
/// tokens; Kalitas makes a Zombie for each creature Murder would put into a graveyard.
#[test]
fn recordings_made_before_tokens_named_their_maker_end_as_they_were_played() {
    let db = Arc::new(CardDatabase::from_integration_fixture().expect("integration card database"));
    for (recording, end) in [
        (
            &include_bytes!("../fixtures/doubling_season_main_v12.json")[..],
            "turn 15 PreCombatMain; life 20-20; P0: 24 Dog 3/1 token, 2 Doubling Season, 4 Forest, 1 Jinnie Fay, Jetmir's Second 3/3, 3 Plains; P1: 7 Island; exile 0; graveyards 3-0",
        ),
        (
            &include_bytes!("../fixtures/kalitas_main_v12.json")[..],
            "turn 11 PreCombatMain; life 20-20; P0: 1 Kalitas, Traitor of Ghet 3/4, 6 Swamp, 3 Zombie 2/2 token; P1: 5 Plains, 1 Savannah Lions 2/1; exile 3; graveyards 3-0",
        ),
    ] {
        let log: ReplayLog = serde_json::from_slice(recording).expect("decode the recording");
        assert_eq!(log.format_version, Some(12), "the format main wrote");
        let mut player =
            ReplayPlayer::load(log, Some(&db), &ComboTable::default()).expect("load the recording");
        let last = player.len();
        assert_eq!(facts(player.seek(last).expect("it replays")), end);
    }
}
