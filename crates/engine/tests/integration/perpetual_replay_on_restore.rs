//! Persisted-restore witnesses for the Alchemy "perpetually" replay boundary.
//!
//! Every test drives a real production path (a cast, a planeswalker loyalty
//! activation, or Forgefire Automaton's upkeep trigger), captures the game
//! through [`PersistedGameState`], round-trips it through JSON, rehydrates the
//! printed faces from a `CardDatabase`, and restores twice. The second restore
//! must equal the first: a replay that appends to the live list instead of
//! installing once on the reset printed base is visible there.
//!
//! Digital-only Alchemy: the Comprehensive Rules have no entry for
//! "perpetually"; the stored base-stat set is CR 208.4a and the layer that
//! consumes it is CR 613.4b.
//!
//! Card provenance: Baffling Defenses, Teyo, Aegis Adept and Forgefire Automaton
//! are not in the committed integration fixture, so their faces are built by the
//! production MTGJSON -> Oracle path (`build_oracle_face`) from verbatim
//! `AtomicCards` fields and the oracle ids stored in `data/card-data.json`
//! (MTGJSON `5.3.0+20261127`). Grizzly Bears, Wall of Stone, Runeclaw Bear and
//! Heir to Dragonfire are loaded from the committed fixture unchanged. The test
//! database is a subset of those faces only, so a restore either rehydrates the
//! named printed card or the reach guard fails loudly.

use engine::database::mtgjson::{AtomicCard, AtomicIdentifiers, SetRelatedCards};
use engine::database::synthesis::build_oracle_face;
use engine::database::CardDatabase;
use engine::game::layers::evaluate_layers;
use engine::game::printed_cards::{
    rehydrate_game_from_card_db_with_finalization, CardDbRehydrationFinalization,
};
use engine::game::scenario::{GameRunner, GameScenario, P0};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::types::ability::{AbilityCost, PerpetualModification, QuantityExpr};
use engine::types::actions::GameAction;
use engine::types::card::CardFace;
use engine::types::game_state::{
    GameState, PersistedGameState, PersistedRestoreFinalization, WaitingFor,
};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::statics::StaticMode;
use engine::types::zones::Zone;
use engine::types::PtValue;

use crate::support::shared_card_db;

// AtomicCards-verbatim Oracle text, keyed by the export oracle id below.
const BAFFLING_DEFENSES: &str = "Target creature's base power perpetually becomes 0.";
const TEYO_AGIS_ADEPT: &str = "[+1]: Up to one target creature's base power perpetually becomes equal to its toughness. It perpetually gains \"This creature can attack as though it didn't have defender.\"\n[−2]: Conjure a card named Lumbering Lightshield onto the battlefield.\n[−6]: You get an emblem with \"At the beginning of your end step, return target white creature card from your graveyard to the battlefield. You gain life equal to its toughness.\"";
const FORGEFIRE_AUTOMATON: &str = "Prototype {2}{B} — 3/2\nAt the beginning of your upkeep, return target creature card with power less than this creature's power from your graveyard to the battlefield. Its base power perpetually becomes equal to this creature's power.";

const BAFFLING_ORACLE_ID: &str = "108c6fc6-6a6a-4f73-ba2b-ac8803f9801c";
const TEYO_ORACLE_ID: &str = "9febfc66-2c2d-4a53-89eb-9650026abeed";
const FORGEFIRE_ORACLE_ID: &str = "f580bb85-819e-4aef-8e0a-75ad0a88e0a4";

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_string()).collect()
}

/// An MTGJSON `AtomicCard` skeleton; callers fill mana cost, P/T/loyalty and
/// colors from the printed record before handing it to `build_oracle_face`.
fn atomic(
    name: &str,
    type_line: &str,
    types: &[&str],
    subtypes: &[&str],
    supertypes: &[&str],
    oracle_text: &str,
) -> AtomicCard {
    AtomicCard {
        name: name.to_string(),
        mana_cost: None,
        colors: Vec::new(),
        color_identity: Vec::new(),
        power: None,
        toughness: None,
        loyalty: None,
        defense: None,
        text: Some(oracle_text.to_string()),
        layout: "normal".to_string(),
        type_line: Some(type_line.to_string()),
        types: strings(types),
        subtypes: strings(subtypes),
        supertypes: strings(supertypes),
        keywords: None,
        side: None,
        face_name: None,
        mana_value: 0.0,
        legalities: Default::default(),
        leadership_skills: None,
        printings: Vec::new(),
        rulings: Vec::new(),
        is_game_changer: false,
        identifiers: AtomicIdentifiers {
            scryfall_id: None,
            scryfall_oracle_id: None,
        },
        foreign_data: Vec::new(),
        related_cards: SetRelatedCards::default(),
    }
}

fn baffling_defenses_face() -> CardFace {
    let mut card = atomic(
        "Baffling Defenses",
        "Instant",
        &["Instant"],
        &[],
        &[],
        BAFFLING_DEFENSES,
    );
    card.mana_cost = Some("{1}{W}".to_string());
    card.colors = strings(&["W"]);
    card.color_identity = strings(&["W"]);
    card.mana_value = 2.0;
    build_oracle_face(&card, Some(BAFFLING_ORACLE_ID.to_string()))
}

fn teyo_agis_adept_face() -> CardFace {
    let mut card = atomic(
        "Teyo, Aegis Adept",
        "Legendary Planeswalker — Teyo",
        &["Planeswalker"],
        &["Teyo"],
        &["Legendary"],
        TEYO_AGIS_ADEPT,
    );
    card.mana_cost = Some("{2}{W}{W}".to_string());
    card.colors = strings(&["W"]);
    card.color_identity = strings(&["W"]);
    card.loyalty = Some("4".to_string());
    card.mana_value = 4.0;
    build_oracle_face(&card, Some(TEYO_ORACLE_ID.to_string()))
}

fn forgefire_automaton_face() -> CardFace {
    let mut card = atomic(
        "Forgefire Automaton",
        "Artifact Creature — Construct",
        &["Artifact", "Creature"],
        &["Construct"],
        &[],
        FORGEFIRE_AUTOMATON,
    );
    card.mana_cost = Some("{7}".to_string());
    card.color_identity = strings(&["B"]);
    card.power = Some("8".to_string());
    card.toughness = Some("5".to_string());
    card.mana_value = 7.0;
    build_oracle_face(&card, Some(FORGEFIRE_ORACLE_ID.to_string()))
}

/// The printed fixture cards every test may place, plus the caller's synthetic
/// faces. Keys are the database's lowercase lookup keys.
const FIXTURE_CARDS: [&str; 4] = [
    "Grizzly Bears",
    "Wall of Stone",
    "Runeclaw Bear",
    "Heir to Dragonfire",
];

fn card_db(extra: &[CardFace]) -> CardDatabase {
    let fixture = shared_card_db().expect("the committed integration fixture must load");
    let mut records = serde_json::Map::new();
    for name in FIXTURE_CARDS {
        let face = fixture
            .get_face_by_name(name)
            .unwrap_or_else(|| panic!("the integration fixture is missing {name}"));
        records.insert(
            name.to_lowercase(),
            serde_json::to_value(face).expect("a fixture face serializes"),
        );
    }
    for face in extra {
        records.insert(
            face.name.to_lowercase(),
            serde_json::to_value(face).expect("a synthetic face serializes"),
        );
    }
    CardDatabase::from_json_str(&serde_json::Value::Object(records).to_string())
        .expect("the test card database parses")
}

fn printed_power(db: &CardDatabase, name: &str) -> i32 {
    let face = db
        .get_face_by_name(name)
        .unwrap_or_else(|| panic!("the test database is missing {name}"));
    match &face.power {
        Some(PtValue::Fixed(value)) => *value,
        Some(PtValue::Variable(_)) | Some(PtValue::Quantity(_)) => {
            panic!("the printed power of {name} is not a fixed number")
        }
        None => panic!("{name} has no printed power"),
    }
}

/// The frozen value of the object's sole `SetBasePower` edit, or `None` when
/// its recorded list is not exactly that one edit.
fn set_base_power(state: &GameState, id: ObjectId) -> Option<i32> {
    let modifications = state.objects[&id].perpetual_mods.as_slice();
    if let [PerpetualModification::SetBasePower {
        power: QuantityExpr::Fixed { value },
    }] = modifications
    {
        Some(*value)
    } else {
        None
    }
}

fn mana(color: ManaType, count: usize) -> Vec<ManaUnit> {
    (0..count)
        .map(|_| ManaUnit::new(color, ObjectId(0), false, vec![]))
        .collect()
}

/// Force the layer pass the perpetual installer marks dirty, so live P/T and
/// the installed self-statics are the values a rules consumer would read.
fn flush_layers(runner: &mut GameRunner) {
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
}

/// The indexed loyalty ability with the given cost (CR 606.4: `[+N]` adds).
fn loyalty_ability_index(runner: &GameRunner, source: ObjectId, amount: i32) -> usize {
    runner.state().objects[&source]
        .abilities
        .iter()
        .position(|ability| ability.cost == Some(AbilityCost::Loyalty { amount }))
        .unwrap_or_else(|| panic!("{source:?} must have a [{amount}] loyalty ability"))
}

/// Count the "can attack as though it didn't have defender" self-static in the
/// live and persistent base definition lists. CR 609.4 applies the permission
/// to the defender restriction in CR 702.3b.
fn attack_static_counts(state: &GameState, id: ObjectId) -> (usize, usize) {
    let obj = &state.objects[&id];
    let live = obj
        .static_definitions
        .iter_all()
        .filter(|definition| definition.mode == StaticMode::CanAttackWithDefender)
        .count();
    let base = obj
        .base_static_definitions
        .iter()
        .filter(|definition| definition.mode == StaticMode::CanAttackWithDefender)
        .count();
    (live, base)
}

/// The characteristics a restore must reproduce. Static counts make a double
/// application visible even when the P/T values would coincidentally agree.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Snapshot {
    base_power: Option<i32>,
    base_toughness: Option<i32>,
    power: Option<i32>,
    toughness: Option<i32>,
    mods: usize,
    static_live: usize,
    static_base: usize,
}

fn snapshot(state: &GameState, id: ObjectId) -> Snapshot {
    let obj = &state.objects[&id];
    let (static_live, static_base) = attack_static_counts(state, id);
    Snapshot {
        base_power: obj.base_power,
        base_toughness: obj.base_toughness,
        power: obj.power,
        toughness: obj.toughness,
        mods: obj.perpetual_mods.len(),
        static_live,
        static_base,
    }
}

/// The production trusted restore: capture -> JSON -> prepare -> rehydrate.
fn restore(state: &GameState, db: &CardDatabase) -> GameState {
    restore_wire(PersistedGameState::capture(state.clone()), db)
}

/// The legacy untrusted `Raw(Box<GameState>)` wire shape.
fn restore_raw(state: &GameState, db: &CardDatabase) -> GameState {
    restore_wire(PersistedGameState::Raw(Box::new(state.clone())), db)
}

fn restore_wire(persisted: PersistedGameState, db: &CardDatabase) -> GameState {
    let json = serde_json::to_string(&persisted).expect("a persisted state serializes");
    let mut restored = serde_json::from_str::<PersistedGameState>(&json)
        .expect("a persisted state decodes")
        .prepare_for_restore(PersistedRestoreFinalization::DeferUntilRehydrated)
        .expect("a persisted state prepares for restore")
        .finalize_after_rehydration(|state| {
            rehydrate_game_from_card_db_with_finalization(
                state,
                db,
                CardDbRehydrationFinalization::Defer,
            );
            Ok(())
        })
        .expect("a persisted state finalizes after rehydration");
    restored.layers_dirty.mark_full();
    evaluate_layers(&mut restored);
    restored
}

/// Wait until the Automaton's upkeep trigger is presented. With exactly one
/// legal assignment the engine auto-selects it (`auto_select_targets_for_ability`,
/// CR 601.2c + CR 603.3d) and pushes the trigger straight onto the stack, so the
/// trigger may never raise `TriggerTargetSelection`. Panics if the trigger never
/// fired or never reached the stack — the reach guard for this witness.
fn wait_for_automaton_trigger(runner: &mut GameRunner, automaton: ObjectId) {
    for _ in 0..16 {
        match &runner.state().waiting_for {
            WaitingFor::TriggerTargetSelection { .. } => return,
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. }
                if runner
                    .state()
                    .stack
                    .iter()
                    .any(|entry| entry.source_id == automaton) =>
            {
                return;
            }
            other => panic!(
                "the Automaton's upkeep trigger never reached the stack or a target prompt: {other:?}"
            ),
        }
    }
    panic!("the Automaton's upkeep trigger did not settle within the window budget");
}

/// Baffling Defenses: a real cast on a real Grizzly Bears survives both wire
/// shapes. The card-database reset restores printed 2/2 and the recorded
/// `SetBasePower(0)` must be replayed exactly once on top of it.
///
/// Discriminating: without the rehydrate replay, the post-restore base/live
/// power is the printed 2/2; an additive replay would still read 0 here (a set
/// is idempotent), so the mod-count and second-restore equality catch a
/// double-record instead.
#[test]
fn baffling_defenses_restore_both_wire_shapes() {
    let db = card_db(&[baffling_defenses_face()]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    scenario.with_mana_pool(P0, mana(ManaType::White, 2));

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(bear).resolve();
    flush_layers(&mut runner);

    let printed = printed_power(&db, "Grizzly Bears");
    assert_eq!(printed, 2, "the printed base power is the control value");
    let pre = snapshot(runner.state(), bear);
    assert_eq!((pre.base_power, pre.power), (Some(0), Some(0)));
    assert_eq!(pre.base_toughness, Some(2));
    assert_eq!(pre.mods, 1, "one recorded SetBasePower, got {:?}", pre.mods);
    assert_ne!(
        pre.power,
        Some(printed),
        "the pre-restore value must differ from the printed value"
    );
    assert_eq!(
        set_base_power(runner.state(), bear),
        Some(0),
        "the sole recorded edit must be the frozen SetBasePower(0)"
    );

    let state = runner.state().clone();
    let shapes: [(&str, fn(&GameState, &CardDatabase) -> GameState); 2] =
        [("trusted", restore), ("raw", restore_raw)];
    for (shape, restore_once) in shapes {
        let first = restore_once(&state, &db);
        assert_eq!(
            snapshot(&first, bear),
            pre,
            "{shape}: the first restore must reproduce the pre-restore object"
        );
        let second = restore_once(&first, &db);
        assert_eq!(
            snapshot(&second, bear),
            snapshot(&first, bear),
            "{shape}: a second restore must equal the first"
        );
    }
}

/// Teyo `[+1]`: the Wall's base/live power is 8 and the Defender-ignoring
/// static is installed exactly once in both the live and persistent base lists.
/// A card-database reset must replay both recorded edits once.
///
/// Discriminating: without the replay, the wall returns to printed 0 power and
/// the static disappears; a replay that appends instead of resetting leaves two
/// copies in `static_definitions`, which the exact counts catch.
#[test]
fn teyo_base_and_defender_static_survive_two_restores() {
    let db = card_db(&[teyo_agis_adept_face()]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    let wall = scenario.add_real_card(P0, "Wall of Stone", Zone::Battlefield, &db);

    let mut runner = scenario.build();
    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(wall)
        .resolve();
    flush_layers(&mut runner);

    let printed = printed_power(&db, "Wall of Stone");
    assert_eq!(printed, 0, "the printed base power is the control value");
    assert_eq!(
        attack_static_counts(runner.state(), wall),
        (1, 1),
        "exactly one live and one base Defender-ignoring static after [+1]"
    );
    let pre = snapshot(runner.state(), wall);
    assert_eq!((pre.base_power, pre.power), (Some(8), Some(8)));
    assert_eq!(pre.base_toughness, Some(8));
    assert_eq!(pre.mods, 2, "SetBasePower plus the sibling grant");
    assert_ne!(pre.base_power, Some(printed));

    let state = runner.state().clone();
    let first = restore(&state, &db);
    assert_eq!(snapshot(&first, wall), pre);
    assert_eq!(
        attack_static_counts(&first, wall),
        (1, 1),
        "the first restore must not duplicate or drop the static"
    );
    let second = restore(&first, &db);
    assert_eq!(snapshot(&second, wall), snapshot(&first, wall));
    assert_eq!(
        attack_static_counts(&second, wall),
        (1, 1),
        "the second restore must not duplicate or drop the static"
    );
}

/// Forgefire Automaton: the returned Runeclaw Bear keeps the Automaton's power
/// as its base power across a restore. The returned card's printed 2/2 is reset
/// by the card database and the recorded `SetBasePower(8)` is replayed once.
///
/// Discriminating: without the replay the Bear returns to 2/2; applying the
/// list twice would still be 8 (a set), so the mod count and the second-restore
/// equality are the double-application guards.
#[test]
fn forgefire_returned_card_keeps_base_power_after_restore() {
    let db = card_db(&[forgefire_automaton_face()]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::Untap);
    let automaton = scenario.add_real_card(P0, "Forgefire Automaton", Zone::Battlefield, &db);
    let bear = scenario.add_real_card(P0, "Runeclaw Bear", Zone::Graveyard, &db);

    let mut runner = scenario.build();
    flush_layers(&mut runner);
    assert_eq!(
        runner.state().objects[&automaton].power,
        Some(8),
        "the source must be the printed 8-power artifact creature"
    );

    runner.advance_to_upkeep();
    wait_for_automaton_trigger(&mut runner, automaton);
    let needs_target = matches!(
        &runner.state().waiting_for,
        WaitingFor::TriggerTargetSelection { .. }
    );
    if needs_target {
        runner
            .act(GameAction::ChooseTarget {
                target: Some(engine::types::TargetRef::Object(bear)),
            })
            .expect("choosing the returned creature card must be accepted");
    }
    runner.advance_until_stack_empty();
    flush_layers(&mut runner);

    assert_eq!(runner.state().objects[&bear].zone, Zone::Battlefield);
    let printed = printed_power(&db, "Runeclaw Bear");
    assert_eq!(printed, 2);
    let pre = snapshot(runner.state(), bear);
    assert_eq!((pre.base_power, pre.power), (Some(8), Some(8)));
    assert_eq!(pre.base_toughness, Some(2));
    assert_eq!(pre.mods, 1);
    assert_ne!(pre.base_power, Some(printed));
    assert_eq!(
        set_base_power(runner.state(), bear),
        Some(8),
        "the sole recorded edit must be the frozen SetBasePower(8)"
    );

    let state = runner.state().clone();
    let first = restore(&state, &db);
    assert_eq!(snapshot(&first, bear), pre);
    let second = restore(&first, &db);
    assert_eq!(snapshot(&second, bear), snapshot(&first, bear));
}

/// `ModifyPowerToughness` is not additive across a restore: the database reset
/// prints the Heir at 2/2, and the recorded +3/+3 must install once, never on
/// top of its own previous result (8/8).
///
/// No printed card is claimed by this test: Heir to Dragonfire's own perpetual
/// clause is still `Unimplemented` at this head, so the edit is installed
/// through the public `GameObject` authority rather than a resolver. The card
/// still supplies a real printed face and printed cost/P/T for the restore.
#[test]
fn modify_pt_restore_is_not_double_applied() {
    let db = card_db(&[]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let heir = scenario.add_real_card(P0, "Heir to Dragonfire", Zone::Battlefield, &db);

    let mut runner = scenario.build();
    let all_creature_types = runner.state().all_creature_types.clone();
    runner
        .state_mut()
        .objects
        .get_mut(&heir)
        .expect("the Heir is on the battlefield")
        .apply_perpetual_modification(
            &PerpetualModification::ModifyPowerToughness {
                power: QuantityExpr::Fixed { value: 3 },
                toughness: QuantityExpr::Fixed { value: 3 },
                keywords: Vec::new(),
            },
            &all_creature_types,
        );
    flush_layers(&mut runner);

    let printed = printed_power(&db, "Heir to Dragonfire");
    assert_eq!(printed, 2);
    let pre = snapshot(runner.state(), heir);
    assert_eq!((pre.base_power, pre.power), (Some(5), Some(5)));
    assert_eq!((pre.base_toughness, pre.toughness), (Some(5), Some(5)));
    assert_eq!(pre.mods, 1);
    assert_ne!(pre.base_power, Some(printed));
    assert_ne!(
        pre.base_power,
        Some(printed + 6),
        "the delta must not have been applied twice before the restore"
    );

    let state = runner.state().clone();
    let first = restore(&state, &db);
    assert_eq!(snapshot(&first, heir), pre);
    assert_ne!(
        snapshot(&first, heir).base_power,
        Some(printed + 6),
        "the restore must not add the recorded delta on top of its previous result"
    );
    let second = restore(&first, &db);
    assert_eq!(snapshot(&second, heir), snapshot(&first, heir));
}
