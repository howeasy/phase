//! Data written by the engine before replay format 13, read by this one. A
//! permanent sacrificed for its own mana used to be returned by Storm Cauldron;
//! it now stays where it went (CR 400.7).
//!
//! The fixtures were written by main at 615558ddd537ebaab52a8aba134f141c13729f95
//! (replay format 12) through its own `ReplayLog` writer and
//! `PersistedGameState::capture`. Never regenerate them with a newer engine:
//! their value is that it is what the older writer wrote.
//!
//! - `tapped_referent_v12_cauldron_vein.json`: P0 casts Storm Cauldron, P1
//!   sacrifices Crystal Vein for mana, and the trigger returns it to hand.
//! - `tapped_referent_v12_cauldron_mountain.json`: the same with a Mountain,
//!   which stays on the battlefield until the trigger returns it.
//! - `tapped_referent_v12_blinked_save.json.gz`: a save with the Cauldron
//!   trigger waiting and the tapped Mountain already flickered.
//!
//! The generator and its output are in
//! `tests/fixtures/tapped_referent_v12.provenance`.

use std::sync::Arc;

use engine::database::{CardDatabase, ComboTable};
use engine::game::replay::{ReplayError, ReplayPlayer};
use engine::game::scenario::GameRunner;
use engine::types::actions::GameAction;
use engine::types::events::GameEvent;
use engine::types::game_state::{PersistedGameState, PersistedRestoreFinalization, StackEntryKind};
use engine::types::identifiers::ObjectId;
use engine::types::replay::ReplayLog;
use engine::types::zones::Zone;

const VEIN: &str = include_str!("../fixtures/tapped_referent_v12_cauldron_vein.json");
const MOUNTAIN: &str = include_str!("../fixtures/tapped_referent_v12_cauldron_mountain.json");
const SAVE: &[u8] = include_bytes!("../fixtures/tapped_referent_v12_blinked_save.json.gz");

/// The land P1 tapped in both recordings.
const TAPPED: ObjectId = ObjectId(77);
/// The flickered Mountain in the save.
const BLINKED: ObjectId = ObjectId(10);

fn db() -> Arc<CardDatabase> {
    Arc::new(CardDatabase::from_integration_fixture().expect("card database"))
}

fn player(recording: &str) -> ReplayPlayer {
    let log: ReplayLog = serde_json::from_str(recording).expect("the recording parses");
    assert_eq!(log.format_version, Some(12), "the older writer's format");
    ReplayPlayer::load(log, Some(&db()), &ComboTable::default()).expect("a supported version loads")
}

/// The recording returns the sacrificed Vein to hand; this engine would leave it
/// in the graveyard, so it stops by name at the tap.
#[test]
fn an_older_recording_that_returned_a_sacrificed_land_is_refused() {
    let mut player = player(VEIN);
    let error = (0..=player.len())
        .find_map(|step| player.seek(step).err())
        .expect("the recording is refused");
    assert!(
        matches!(
            error,
            ReplayError::Desync { ref message, .. }
                if message.contains("replay format version 13")
        ),
        "{error:?}"
    );
}

#[test]
fn an_older_recording_that_returned_a_land_still_on_the_battlefield_replays() {
    let mut player = player(MOUNTAIN);
    let end = player.len();
    let state = player.seek(end).expect("the recording replays");
    assert_eq!(state.objects[&TAPPED].name, "Mountain");
    assert_eq!(
        state.objects[&TAPPED].zone,
        Zone::Hand,
        "the trigger returned it"
    );
    assert!(state.stack.is_empty(), "the trigger resolved");
}

#[test]
fn an_older_save_with_a_blinked_land_loads_and_leaves_it() {
    let state =
        serde_json::from_reader::<_, PersistedGameState>(flate2::read::GzDecoder::new(SAVE))
            .expect("the save parses")
            .prepare_for_restore(PersistedRestoreFinalization::DeferUntilRehydrated)
            .expect("the save is accepted")
            .finalize_after_rehydration(|state| {
                engine::game::rehydrate_game_from_card_db(state, &db());
                Ok(())
            })
            .expect("the save restores");
    let Some(StackEntryKind::TriggeredAbility {
        ability,
        trigger_event,
        ..
    }) = state.stack.last().map(|entry| &entry.kind)
    else {
        panic!("the Cauldron trigger waits: {:?}", state.stack);
    };
    assert!(
        matches!(
            trigger_event,
            Some(GameEvent::TappedForMana { source_id, .. }) if *source_id == BLINKED
        ),
        "the restored trigger keeps its tap event: {trigger_event:?}"
    );
    let pins: Vec<_> = ability
        .target_incarnations
        .iter()
        .filter(|pin| pin.object_id == BLINKED)
        .collect();
    assert!(
        pins.len() == 1 && pins[0].incarnation != state.objects[&BLINKED].incarnation,
        "the restored trigger keeps the pin on the Mountain that left: {pins:?}"
    );
    assert_eq!(state.objects[&BLINKED].name, "Mountain");
    assert_eq!(state.objects[&BLINKED].zone, Zone::Battlefield);
    let mut runner = GameRunner::from_state(state);
    for _ in 0..4 {
        if runner.state().stack.is_empty() {
            break;
        }
        runner.act(GameAction::PassPriority).expect("pass priority");
    }
    assert!(runner.state().stack.is_empty(), "the trigger resolved");
    assert_eq!(runner.state().objects[&BLINKED].zone, Zone::Battlefield);
}
