//! Persisted-restore witnesses for the Alchemy "perpetually" replay boundary.
//!
//! Tests drive real production paths: casts, loyalty activations, and triggered
//! abilities. Restore witnesses capture the game through [`PersistedGameState`],
//! round-trip it through JSON, and rehydrate the printed faces from a
//! `CardDatabase`. Absolute characteristic and edit counts distinguish a
//! missing replay from an additive replay onto an already edited face.
//!
//! Digital-only Alchemy: the Comprehensive Rules have no entry for
//! "perpetually"; the stored base-stat set is CR 208.4a and the layer that
//! consumes it is CR 613.4b.
//!
//! The casting witnesses load intact production-export fixtures. Older replay
//! witnesses also build single faces from verbatim MTGJSON Oracle text.
//! The `isolated_` tests pin primitives and are not gameplay witnesses.

use std::collections::HashSet;

use engine::database::mtgjson::{AtomicCard, AtomicIdentifiers, SetRelatedCards};
use engine::database::synthesis::build_oracle_face;
use engine::database::CardDatabase;
use engine::game::casting::can_cast_object_now;
use engine::game::combat::{has_summoning_sickness, AttackTarget};
use engine::game::effects::prepare::prepare_object;
use engine::game::layers::evaluate_layers;
use engine::game::merge::MergeSide;
use engine::game::perf_counters;
use engine::game::printed_cards::{
    printed_ref_from_face, rehydrate_game_from_card_db,
    rehydrate_game_from_card_db_with_finalization, CardDbRehydrationFinalization,
};
use engine::game::sba::check_state_based_actions;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::targeting::find_legal_targets;
use engine::game::transform::{
    apply_resolved_transform, transform_permanent_with_cause, TransformCause,
};
use engine::game::triggers::drain_order_triggers_with_identity;
use engine::types::ability::{
    AbilityCost, AbilityDefinition, AbilityKind, Effect, PerpetualModification, QuantityExpr,
    TargetFilter, TypeFilter, TypedFilter,
};
use engine::types::actions::{AlternativeCastDecision, GameAction};
use engine::types::card::{CardFace, LayoutKind};
use engine::types::card_type::{CoreType, Supertype};
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::format::FormatConfig;
use engine::types::game_state::{
    CastPaymentMode, CastingVariant, DayNight, GameState, PersistedGameState,
    PersistedRestoreFinalization, StackEntryKind, WaitingFor,
};
use engine::types::identifiers::ObjectId;
use engine::types::keywords::Keyword;
use engine::types::mana::{parse_mtgjson_mana_cost, ManaColor, ManaCost, ManaType, ManaUnit};
use engine::types::object_data::BackFaceData;
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::resolved_commands::ResolvedRulesCommand;
use engine::types::statics::StaticMode;
use engine::types::zones::Zone;
use engine::types::{PtValue, TargetRef};

use crate::support::shared_card_db;

// AtomicCards-verbatim Oracle text, keyed by the export oracle id below.
const BAFFLING_DEFENSES: &str = "Target creature's base power perpetually becomes 0.";
const TEYO_AGIS_ADEPT: &str = "[+1]: Up to one target creature's base power perpetually becomes equal to its toughness. It perpetually gains \"This creature can attack as though it didn't have defender.\"\n[−2]: Conjure a card named Lumbering Lightshield onto the battlefield.\n[−6]: You get an emblem with \"At the beginning of your end step, return target white creature card from your graveyard to the battlefield. You gain life equal to its toughness.\"";
const FORGEFIRE_AUTOMATON: &str = "Prototype {2}{B} — 3/2\nAt the beginning of your upkeep, return target creature card with power less than this creature's power from your graveyard to the battlefield. Its base power perpetually becomes equal to this creature's power.";
const BLOODSPROUT_TALISMAN: &str = "Bloodsprout Talisman enters tapped.\n{T}, Pay 1 life: Choose a nonland card in your hand. It perpetually gains \"This spell costs {1} less to cast.\"";

const VALENTIN: &str = "Valentin, Dean of the Vein";
const LISETTE: &str = "Lisette, Dean of the Root";
const BOULDERBRANCH_GOLEM: &str = "Boulderbranch Golem";
const COMBAT_THRESHER: &str = "Combat Thresher";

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

fn bloodsprout_talisman_face() -> CardFace {
    let mut card = atomic(
        "Bloodsprout Talisman",
        "Artifact",
        &["Artifact"],
        &[],
        &[],
        BLOODSPROUT_TALISMAN,
    );
    card.mana_cost = Some("{B}{G}".to_string());
    card.colors = strings(&["B", "G"]);
    card.color_identity = strings(&["B", "G"]);
    card.mana_value = 2.0;
    build_oracle_face(
        &card,
        Some("761c1f3d-e5e0-43cc-8c27-c4ced68b381b".to_string()),
    )
}

/// The printed single-face fixture cards every test may place, plus the
/// caller's synthetic faces. Keys are the database's lowercase lookup keys.
/// Multi-face cards (Brutal Cathar // Moonrage Brute, Paradox Shaper // Omit
/// Variables) are added as whole pairs by [`card_db_with_layouts`], because the
/// production loader needs the pair's `layout`/`face_index` metadata to
/// reconstruct the other face.
const FIXTURE_CARDS: [&str; 5] = [
    "Grizzly Bears",
    "Wall of Stone",
    "Runeclaw Bear",
    "Tarmogoyf",
    "Lightning Bolt",
];

/// One card-data export record. `layout`/`face_index` are the multi-face
/// metadata `CardDatabase::from_json_str` indexes; single-face cards carry
/// neither.
struct DbEntry {
    key: String,
    face: CardFace,
    layout: Option<&'static str>,
    face_index: Option<usize>,
}

impl DbEntry {
    fn single(face: CardFace) -> Self {
        Self {
            key: face.name.to_lowercase(),
            face,
            layout: None,
            face_index: None,
        }
    }
}

fn fixture_face(fixture: &CardDatabase, name: &str) -> CardFace {
    fixture
        .get_face_by_name(name)
        .unwrap_or_else(|| panic!("the integration fixture is missing {name}"))
        .clone()
}

/// A committed-fixture single face outside [`FIXTURE_CARDS`], added only to the
/// card database of the test that names it. Whole printed pairs must still go
/// through [`card_db_with_layouts`], which keeps the pair metadata a restore
/// needs to reconstruct the other face.
fn extra_fixture_face(name: &str) -> CardFace {
    fixture_face(
        shared_card_db().expect("the committed integration fixture must load"),
        name,
    )
}

/// Both printed faces of a fixture multi-face card, tagged with the layout and
/// face order the export loader reconstructs the pair from.
fn fixture_pair(fixture: &CardDatabase, front: &str, layout: &'static str) -> [DbEntry; 2] {
    let front_face = fixture_face(fixture, front);
    let printed_ref = printed_ref_from_face(&front_face)
        .unwrap_or_else(|| panic!("the fixture card {front} has no oracle id"));
    let back_face = fixture
        .get_other_face_by_printed_ref(&printed_ref)
        .unwrap_or_else(|| panic!("the integration fixture has no sibling face for {front}"))
        .clone();
    [
        DbEntry {
            key: front_face.name.to_lowercase(),
            face: front_face,
            layout: Some(layout),
            face_index: Some(0),
        },
        DbEntry {
            key: back_face.name.to_lowercase(),
            face: back_face,
            layout: Some(layout),
            face_index: Some(1),
        },
    ]
}

fn build_card_db(entries: Vec<DbEntry>) -> CardDatabase {
    let mut records = serde_json::Map::new();
    for entry in entries {
        let mut value = serde_json::to_value(&entry.face).expect("a test card face serializes");
        let object = value
            .as_object_mut()
            .expect("a card face serializes as a JSON object");
        if let Some(layout) = entry.layout {
            object.insert(
                "layout".to_string(),
                serde_json::Value::String(layout.to_string()),
            );
        }
        if let Some(face_index) = entry.face_index {
            object.insert(
                "face_index".to_string(),
                serde_json::Value::from(face_index as u64),
            );
        }
        records.insert(entry.key, value);
    }
    CardDatabase::from_json_str(&serde_json::Value::Object(records).to_string())
        .expect("the test card database parses")
}

fn card_db(extra: &[CardFace]) -> CardDatabase {
    card_db_with_layouts(extra, &[])
}

/// The printed fixture cards, the caller's synthetic single faces, and whole
/// fixture pairs named as `(front face, export layout)`.
fn card_db_with_layouts(extra: &[CardFace], pairs: &[(&str, &'static str)]) -> CardDatabase {
    let fixture = shared_card_db().expect("the committed integration fixture must load");
    let mut entries = fixture_entries(fixture);
    entries.extend(extra.iter().cloned().map(DbEntry::single));
    for &(front, layout) in pairs {
        entries.extend(fixture_pair(fixture, front, layout));
    }
    build_card_db(entries)
}

fn fixture_entries(fixture: &CardDatabase) -> Vec<DbEntry> {
    FIXTURE_CARDS
        .iter()
        .map(|name| DbEntry::single(fixture_face(fixture, name)))
        .collect()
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

/// The object's sole recorded edit, if it sets only base power to a frozen value.
fn set_base_power(state: &GameState, id: ObjectId) -> Option<i32> {
    let modifications = state.objects[&id].perpetual_mods.as_slice();
    if let [PerpetualModification::SetBaseStats {
        power: Some(QuantityExpr::Fixed { value }),
        toughness: None,
    }] = modifications
    {
        Some(*value)
    } else {
        None
    }
}

/// CR 604.3 + CR 205.2a: Tarmogoyf's toughness is 1 plus the number of DISTINCT
/// card types among cards in all graveyards, so it is derived from the live
/// graveyard contents rather than pinned: every spell that resolves into a
/// graveyard can add a type (a resolved Zombify contributes `Sorcery`). Mirrors
/// the engine's `QuantityRef::DistinctCardTypes` scan over the all-graveyards
/// `CardTypeSetSource::Zone` population.
fn goyf_toughness_from_graveyards(state: &GameState) -> i32 {
    let mut seen: HashSet<CoreType> = HashSet::new();
    for player in &state.players {
        for &id in state.graveyard_of(player.id).iter() {
            if let Some(object) = state.objects.get(&id) {
                seen.extend(object.card_types.core_types.iter().copied());
            }
        }
    }
    1 + seen.len() as i32
}

/// The last frozen power-only set recorded on the object, ignoring sibling
/// edits such as Teyo's attack-permission grant.
fn recorded_set_base_power(state: &GameState, id: ObjectId) -> Option<i32> {
    state.objects[&id]
        .perpetual_mods
        .iter()
        .rev()
        .find_map(|modification| {
            let PerpetualModification::SetBaseStats {
                power: Some(QuantityExpr::Fixed { value }),
                toughness: None,
            } = modification
            else {
                return None;
            };
            Some(*value)
        })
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

/// A restore strategy taking a live state and a card database to the restored one.
type RestoreShape = fn(&GameState, &CardDatabase) -> GameState;

/// The production trusted restore: capture -> JSON -> prepare -> rehydrate.
fn restore(state: &GameState, db: &CardDatabase) -> GameState {
    restore_wire(PersistedGameState::capture(state.clone()), db)
}

/// The legacy untrusted `Raw(Box<GameState>)` wire shape.
fn restore_raw(state: &GameState, db: &CardDatabase) -> GameState {
    restore_wire(PersistedGameState::Raw(Box::new(state.clone())), db)
}

fn restore_wire(persisted: PersistedGameState, db: &CardDatabase) -> GameState {
    let mut restored = restore_wire_finalized(persisted, db);
    restored.layers_dirty.mark_full();
    evaluate_layers(&mut restored);
    restored
}

/// Complete production restore without forcing an extra layer pass.
fn restore_wire_finalized(persisted: PersistedGameState, db: &CardDatabase) -> GameState {
    let json = serde_json::to_string(&persisted).expect("a persisted state serializes");
    serde_json::from_str::<PersistedGameState>(&json)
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
        .expect("a persisted state finalizes after rehydration")
}

#[derive(Clone, Copy)]
enum ReplayBranch {
    Live,
    Trusted,
    Raw,
}

impl ReplayBranch {
    const ALL: [Self; 3] = [Self::Live, Self::Trusted, Self::Raw];

    fn open(self, state: &GameState, db: &CardDatabase) -> GameRunner {
        GameRunner::from_state(match self {
            Self::Live => state.clone(),
            Self::Trusted => restore_wire_finalized(PersistedGameState::capture(state.clone()), db),
            Self::Raw => {
                restore_wire_finalized(PersistedGameState::Raw(Box::new(state.clone())), db)
            }
        })
    }
}

fn live_and_wire_branches(state: &GameState, db: &CardDatabase) -> [GameRunner; 3] {
    ReplayBranch::ALL.map(|shape| shape.open(state, db))
}

fn assert_priority(runner: &GameRunner, expected: PlayerId) {
    assert!(runner.state().stack.is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player } if player == expected
    ));
}

fn advance_to_next_main(runner: &mut GameRunner, next: PlayerId) {
    let turn = runner.state().turn_number + 1;
    advance_to_turn_phase(runner, turn, Phase::PreCombatMain);
    assert_eq!(runner.state().active_player, next);
    assert_priority(runner, next);
}

fn advance_to_turn_phase(runner: &mut GameRunner, turn: u32, phase: Phase) {
    for _ in 0..32 {
        if (runner.state().turn_number, runner.state().phase) == (turn, phase) {
            return;
        }
        match &runner.state().waiting_for {
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            WaitingFor::DeclareAttackers { .. } => {
                runner.declare_attackers(&[]).expect("attack with nobody");
            }
            other => panic!("unexpected turn-advance prompt: {other:?}"),
        }
    }
    panic!("did not reach {phase:?} on turn {turn}");
}

fn assert_no_pt(state: &GameState, id: ObjectId, zone: Zone, core_type: CoreType) {
    let object = &state.objects[&id];
    assert_eq!(object.zone, zone);
    assert_eq!(object.card_types.core_types.as_slice(), &[core_type]);
    assert_eq!((object.base_power, object.base_toughness), (None, None));
    assert_eq!(
        (object.layer_base_power, object.layer_base_toughness),
        (None, None)
    );
    assert_eq!((object.power, object.toughness), (None, None));
}

/// Capture the rehydrated state before restore finalization can reapply layers.
fn restore_wire_before_finalization(persisted: PersistedGameState, db: &CardDatabase) -> GameState {
    let json = serde_json::to_string(&persisted).expect("a persisted state serializes");
    let mut pre_finalization = None;
    serde_json::from_str::<PersistedGameState>(&json)
        .expect("a persisted state decodes")
        .prepare_for_restore(PersistedRestoreFinalization::DeferUntilRehydrated)
        .expect("a persisted state prepares for restore")
        .finalize_after_rehydration(|state| {
            rehydrate_game_from_card_db_with_finalization(
                state,
                db,
                CardDbRehydrationFinalization::Defer,
            );
            pre_finalization = Some(state.clone());
            Ok(())
        })
        .expect("a persisted state finalizes after rehydration");
    pre_finalization.expect("the restore captured the rehydrated state")
}

/// The same trusted restore path, stopped at the rehydration boundary.
fn restore_rehydrated_only(state: &GameState, db: &CardDatabase) -> GameState {
    restore_wire_before_finalization(PersistedGameState::capture(state.clone()), db)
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

/// Baffling Defenses: a real cast on a real Grizzly Bears survives trusted and
/// raw snapshots. The card-database reset restores printed 2/2 and the
/// recorded power-only set to 0 must be replayed exactly once on top of it.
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
    assert_eq!(pre.mods, 1, "one recorded base-power set");
    assert_ne!(
        pre.power,
        Some(printed),
        "the pre-restore value must differ from the printed value"
    );
    assert_eq!(
        set_base_power(runner.state(), bear),
        Some(0),
        "the sole recorded edit sets only base power to 0"
    );

    let state = runner.state().clone();
    let shapes: [(&str, RestoreShape); 2] = [("trusted", restore), ("raw", restore_raw)];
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

/// CR 613.2a + CR 613.4b: the edit acts on Mind Stone's copied creature body,
/// not on the artifact face that Unsummon returns to hand (CR 400.7).
#[test]
fn perpetual_copy_on_mind_stone_has_no_power_after_bounce() {
    let db = card_db(&[
        extra_fixture_face("Baffling Defenses"),
        extra_fixture_face("Mind Stone"),
        extra_fixture_face("True Polymorph"),
        extra_fixture_face("Unsummon"),
    ]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let stone = scenario.add_real_card(P0, "Mind Stone", Zone::Battlefield, &db);
    let artifact_donor = scenario.add_real_card(P0, "Mind Stone", Zone::Battlefield, &db);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    let inverse = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    let copy = scenario.add_real_card(P0, "True Polymorph", Zone::Hand, &db);
    let recopy = scenario.add_real_card(P0, "True Polymorph", Zone::Hand, &db);
    let copy_artifact = scenario.add_real_card(P0, "True Polymorph", Zone::Hand, &db);
    let edit = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let edit_inverse = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, &db);
    let mut pool = mana(ManaType::Blue, 7);
    pool.extend(mana(ManaType::White, 2));
    pool.extend(mana(ManaType::Colorless, 16));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    runner.cast(copy).target_objects(&[stone, bears]).resolve();
    let copied = &runner.state().objects[&stone];
    assert_eq!(copied.name, "Grizzly Bears");
    assert_eq!((copied.power, copied.toughness), (Some(2), Some(2)));
    runner.cast(edit).target_object(stone).resolve();

    runner.cast(edit_inverse).target_object(inverse).resolve();
    runner
        .cast(copy_artifact)
        .target_objects(&[inverse, artifact_donor])
        .resolve();
    assert_priority(&runner, P0);

    let assert_copies = |state: &GameState| {
        let creature = &state.objects[&stone];
        assert_eq!(
            (creature.zone, creature.name.as_str()),
            (Zone::Battlefield, "Grizzly Bears")
        );
        assert!(creature.layer1_copy_effect.is_some());
        assert_eq!(
            creature.card_types.core_types.as_slice(),
            &[CoreType::Creature]
        );
        assert_eq!((creature.base_power, creature.base_toughness), (None, None));
        assert_eq!(
            (creature.layer_base_power, creature.layer_base_toughness),
            (Some(0), Some(2))
        );
        assert_eq!((creature.power, creature.toughness), (Some(0), Some(2)));
        assert_eq!(set_base_power(state, stone), Some(0));

        let artifact = &state.objects[&inverse];
        assert_eq!(artifact.name, "Mind Stone");
        assert_eq!(
            artifact.card_types.core_types.as_slice(),
            &[CoreType::Artifact]
        );
        assert_eq!((artifact.power, artifact.toughness), (None, None));
        assert_eq!(set_base_power(state, inverse), Some(0));

        let donor = &state.objects[&bears];
        assert_eq!((donor.power, donor.toughness), (Some(2), Some(2)));
        assert!(donor.perpetual_mods.is_empty());
    };
    let assert_stone = |state: &GameState, zone| {
        assert_no_pt(state, stone, zone, CoreType::Artifact);
        assert_eq!(state.objects[&stone].name, "Mind Stone");
        assert_eq!(set_base_power(state, stone), Some(0));
    };
    for mut branch in live_and_wire_branches(runner.state(), &db) {
        assert_copies(branch.state());
        branch.cast(bounce).target_object(stone).resolve();
        assert_priority(&branch, P0);
        for mut bounced in live_and_wire_branches(branch.state(), &db) {
            assert_stone(bounced.state(), Zone::Hand);
            bounced.cast(stone).resolve();
            assert_stone(bounced.state(), Zone::Battlefield);
            bounced
                .cast(recopy)
                .target_objects(&[stone, bears])
                .resolve();
            assert_priority(&bounced, P0);
            assert_copies(bounced.state());
        }
    }
}

const PARCELBEAST: &str = "Parcelbeast";
const BEARS: &str = "Grizzly Bears";
const GISELA: &str = "Gisela, the Broken Blade";
const BRUNA: &str = "Bruna, the Fading Light";
const BRISELA: &str = "Brisela, Voice of Nightmares";

fn commit_parcelbeast(runner: &mut GameRunner, guest: ObjectId, host: ObjectId) {
    assert_priority(runner, P0);
    let committed = runner
        .cast(guest)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Mutate)
        .target_object(host)
        .commit();
    // CR 702.140a/c: the actual alternate-cost spell targets the host.
    assert_eq!(
        stack_casting_variant(committed.state(), guest),
        Some(CastingVariant::Mutate)
    );
    let spell = committed.state().stack.last().expect("mutate spell");
    assert_eq!((spell.source_id, spell.controller), (guest, P0));
    runner.advance_until_stack_empty();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::MutateMergeChoice {
            player: P0,
            merging_id,
            target_id,
        } if (merging_id, target_id) == (guest, host)
    ));
}

fn choose_parcelbeast_side(
    runner: &mut GameRunner,
    guest: ObjectId,
    host: ObjectId,
    side: MergeSide,
) {
    runner
        .act(GameAction::ChooseMutateMergeSide { side })
        .expect("choose Parcelbeast's position");
    assert_priority(runner, P0);
    // CR 730.2a/c: either order keeps the target's identity.
    let order = match side {
        MergeSide::Top => [guest, host],
        MergeSide::Bottom => [host, guest],
    };
    assert_eq!(runner.state().objects[&host].merged_components, order);
    assert!(runner.state().battlefield.contains(&host));
    assert!(runner.state().is_absorbed_merge_component(guest));
}

fn assert_printed_body(
    state: &GameState,
    id: ObjectId,
    zone: Zone,
    name: &str,
    (power, toughness): (i32, i32),
) {
    let obj = &state.objects[&id];
    assert_eq!((obj.zone, obj.name.as_str()), (zone, name));
    assert_eq!(obj.base_name, name);
    assert_eq!(
        obj.base_printed_ref.as_ref().map(|r| r.face_name.as_str()),
        Some(name)
    );
    assert_eq!(obj.printed_ref, obj.base_printed_ref);
    assert_eq!((obj.power, obj.toughness), (Some(power), Some(toughness)));
    assert_eq!(
        (obj.base_power, obj.base_toughness),
        (Some(power), Some(toughness))
    );
}

fn assert_unblocked_damage(runner: &mut GameRunner, attacker: ObjectId, power: i32) {
    drive_to_declare_attackers(runner);
    assert!(valid_attackers(runner).contains(&attacker));
    runner
        .declare_attackers(&[(attacker, AttackTarget::Player(P1))])
        .expect("the mutated permanent can attack");
    for _ in 0..8 {
        if matches!(
            runner.state().waiting_for,
            WaitingFor::DeclareBlockers { player: P1, .. }
        ) {
            runner.declare_blockers(&[]).expect("leave it unblocked");
            break;
        }
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { .. }
        ));
        if runner.state().phase != Phase::DeclareAttackers {
            // No legal blockers; declared automatically.
            break;
        }
        runner
            .act(GameAction::PassPriority)
            .expect("pass to blocks");
    }
    let damage = runner.combat_damage();
    assert!(matches!(
        damage.state().phase,
        Phase::EndCombat | Phase::PostCombatMain
    ));
    // CR 510.1a/b: the unblocked attacker deals its power, or none at zero.
    damage.assert_life_delta(P1, -power);
}

#[derive(Clone, Copy)]
enum ParcelbeastEdit {
    None,
    Baffling,
    Teyo,
    Forgefire,
}

/// The unchanged merge and the three printed producers use the same survivor.
/// In particular, Teyo reads the composite's 4 toughness, not the Bear's 2.
#[test]
fn perpetual_parcelbeast_survivor_uses_recorded_power() {
    for edit in [
        ParcelbeastEdit::None,
        ParcelbeastEdit::Baffling,
        ParcelbeastEdit::Teyo,
        ParcelbeastEdit::Forgefire,
    ] {
        witness_parcelbeast_survivor(edit);
    }
}

fn witness_parcelbeast_survivor(edit: ParcelbeastEdit) {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    let returns_at_upkeep = matches!(edit, ParcelbeastEdit::Forgefire);
    let (phase, host_zone) = if returns_at_upkeep {
        (Phase::Untap, Zone::Graveyard)
    } else {
        (Phase::PreCombatMain, Zone::Battlefield)
    };
    scenario.at_phase(phase);
    let host = scenario.add_real_card(P0, BEARS, host_zone, db);
    let guest = scenario.add_real_card(P0, PARCELBEAST, Zone::Hand, db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, db);
    let producer = match edit {
        ParcelbeastEdit::None => None,
        ParcelbeastEdit::Baffling => {
            Some(scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db))
        }
        ParcelbeastEdit::Teyo => {
            Some(scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, db))
        }
        ParcelbeastEdit::Forgefire => {
            Some(scenario.add_real_card(P0, "Forgefire Automaton", Zone::Battlefield, db))
        }
    };
    let mut lands = Vec::new();
    if returns_at_upkeep {
        for name in ["Forest", "Island"] {
            for _ in 0..4 {
                lands.push(scenario.add_real_card(P0, name, Zone::Battlefield, db));
            }
        }
        for player in [P0, P1, P0] {
            scenario.add_real_card(player, BEARS, Zone::Library, db);
        }
    } else {
        let mut pool = mana(ManaType::Green, 3);
        pool.extend(mana(ManaType::Blue, 3));
        pool.extend(mana(ManaType::White, 1));
        pool.extend(mana(ManaType::Colorless, 2));
        scenario.with_mana_pool(P0, pool);
    }

    let mut runner = scenario.build();
    if returns_at_upkeep {
        let automaton = producer.expect("Forgefire Automaton");
        runner.advance_to_upkeep();
        assert_eq!(runner.state().phase, Phase::Upkeep);
        wait_for_automaton_trigger(&mut runner, automaton);
        if matches!(
            runner.state().waiting_for,
            WaitingFor::TriggerTargetSelection { .. }
        ) {
            runner
                .act(GameAction::ChooseTarget {
                    target: Some(TargetRef::Object(host)),
                })
                .expect("choose the Bear in the graveyard");
        }
        runner.advance_until_stack_empty();
        assert_priority(&runner, P0);
        assert_printed_body(runner.state(), host, Zone::Battlefield, BEARS, (8, 2));
        assert_eq!(set_base_power(runner.state(), host), Some(8));
        runner.advance_to_phase(Phase::PreCombatMain);
        for land in lands {
            runner.activate(land, 0).resolve();
        }
    }

    commit_parcelbeast(&mut runner, guest, host);
    choose_parcelbeast_side(&mut runner, guest, host, MergeSide::Top);
    let before = snapshot(runner.state(), host);
    let pre_edit_power = if returns_at_upkeep { 8 } else { 2 };
    assert_eq!(
        (before.power, before.toughness),
        (Some(pre_edit_power), Some(4))
    );
    let (power, set, grants) = match edit {
        ParcelbeastEdit::None => (2, None, 0),
        ParcelbeastEdit::Baffling => {
            runner.cast(producer.unwrap()).target_object(host).resolve();
            (0, Some(0), 0)
        }
        ParcelbeastEdit::Teyo => {
            let teyo = producer.unwrap();
            let plus_one = loyalty_ability_index(&runner, teyo, 1);
            runner
                .activate(teyo, plus_one)
                .target_object(host)
                .resolve();
            (4, Some(4), 1)
        }
        ParcelbeastEdit::Forgefire => (8, Some(8), 0),
    };
    assert_priority(&runner, P0);

    let assert_merged = |state: &GameState| {
        let obj = &state.objects[&host];
        assert_eq!(
            (obj.zone, obj.name.as_str()),
            (Zone::Battlefield, PARCELBEAST)
        );
        assert_eq!(obj.base_name, BEARS);
        assert_eq!((obj.base_power, obj.base_toughness), (Some(power), Some(2)));
        assert_eq!((obj.power, obj.toughness), (Some(power), Some(4)));
        assert_eq!(obj.merged_components, [guest, host]);
        assert_eq!(recorded_set_base_power(state, host), set);
        assert_eq!(
            obj.perpetual_mods.len(),
            usize::from(set.is_some()) + grants
        );
        let (live_grants, base_grants) = attack_static_counts(state, host);
        assert_eq!(base_grants, grants);
        assert_eq!(live_grants, grants);
        assert!(state.objects[&guest].perpetual_mods.is_empty());
        let creatures = TargetFilter::Typed(TypedFilter::new(TypeFilter::Creature));
        let legal = find_legal_targets(state, &creatures, P0, bounce);
        assert!(legal.contains(&TargetRef::Object(host)));
        assert!(!legal.contains(&TargetRef::Object(guest)));
    };

    for shape in ReplayBranch::ALL {
        let mut branch = shape.open(runner.state(), db);
        assert_merged(branch.state());
        assert_parcelbeast_combat(branch.state(), host, returns_at_upkeep, power);

        // CR 730.3: split into the two own faces, including on restore.
        branch.cast(bounce).target_object(host).resolve();
        assert_priority(&branch, P0);
        assert_parcelbeast_split(branch.state(), db, host, guest, power, set);
        branch.cast(host).resolve();
        assert_priority(&branch, P0);
        commit_parcelbeast(&mut branch, guest, host);
        choose_parcelbeast_side(&mut branch, guest, host, MergeSide::Top);
        for shape in ReplayBranch::ALL {
            assert_merged(shape.open(branch.state(), db).state());
        }
    }
}

fn assert_parcelbeast_combat(
    state: &GameState,
    host: ObjectId,
    returned_at_upkeep: bool,
    power: i32,
) {
    let mut combat = GameRunner::from_state(state.clone());
    if returned_at_upkeep {
        // CR 508.1a: the returned Bear can't attack until P0's next turn.
        assert!(has_summoning_sickness(&combat.state().objects[&host]));
        advance_to_next_main(&mut combat, P1);
        advance_to_next_main(&mut combat, P0);
    }
    assert_unblocked_damage(&mut combat, host, power);
}

fn assert_parcelbeast_split(
    state: &GameState,
    db: &CardDatabase,
    host: ObjectId,
    guest: ObjectId,
    power: i32,
    set: Option<i32>,
) {
    for shape in ReplayBranch::ALL {
        let hand = shape.open(state, db);
        let state = hand.state();
        assert_printed_body(state, host, Zone::Hand, BEARS, (power, 2));
        assert_printed_body(state, guest, Zone::Hand, PARCELBEAST, (2, 4));
        assert_eq!(recorded_set_base_power(state, host), set);
        assert!(state.objects[&guest].perpetual_mods.is_empty());
    }
}

#[test]
fn teyo_defender_grant_is_not_duplicated_by_mutate() {
    let db = shared_card_db().expect("the integration fixture must load");
    for side in [MergeSide::Top, MergeSide::Bottom] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let wall = scenario.add_real_card(P0, "Wall of Stone", Zone::Battlefield, db);
        let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, db);
        let guest = scenario.add_real_card(P0, PARCELBEAST, Zone::Hand, db);
        let mut pool = mana(ManaType::Green, 1);
        pool.extend(mana(ManaType::Blue, 1));
        scenario.with_mana_pool(P0, pool);
        let mut runner = scenario.build();

        let plus_one = loyalty_ability_index(&runner, teyo, 1);
        runner
            .activate(teyo, plus_one)
            .target_object(wall)
            .resolve();
        assert_eq!(attack_static_counts(runner.state(), wall), (1, 1));
        commit_parcelbeast(&mut runner, guest, wall);
        choose_parcelbeast_side(&mut runner, guest, wall, side);
        for shape in ReplayBranch::ALL {
            let branch = shape.open(runner.state(), db);
            assert_eq!(recorded_set_base_power(branch.state(), wall), Some(8));
            assert_eq!(branch.state().objects[&wall].perpetual_mods.len(), 2);
            assert_eq!(attack_static_counts(branch.state(), wall), (1, 1));
        }
    }
}

/// The guest's journal stays with the guest under either top-card choice.
#[test]
fn perpetual_absorbed_parcelbeast_edit_retained_until_split() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_real_card(P0, BEARS, Zone::Battlefield, db);
    let guest = scenario.add_real_card(P0, PARCELBEAST, Zone::Battlefield, db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
    let unmerge = scenario.add_real_card(P0, "Unsummon", Zone::Hand, db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, db);
    let mut pool = mana(ManaType::Blue, 3);
    pool.extend(mana(ManaType::White, 1));
    pool.extend(mana(ManaType::Green, 1));
    pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(guest).resolve();
    assert_printed_body(
        runner.state(),
        guest,
        Zone::Battlefield,
        PARCELBEAST,
        (0, 4),
    );
    runner.cast(bounce).target_object(guest).resolve();
    assert_printed_body(runner.state(), guest, Zone::Hand, PARCELBEAST, (0, 4));
    commit_parcelbeast(&mut runner, guest, host);
    for side in [MergeSide::Top, MergeSide::Bottom] {
        let mut merged = GameRunner::from_state(runner.state().clone());
        choose_parcelbeast_side(&mut merged, guest, host, side);
        for mut branch in live_and_wire_branches(merged.state(), db) {
            let state = branch.state();
            let survivor = &state.objects[&host];
            assert!(state.battlefield.contains(&host));
            assert!(state.is_absorbed_merge_component(guest));
            assert!(survivor.perpetual_mods.is_empty());
            assert_eq!(set_base_power(state, guest), Some(0));
            assert_eq!(survivor.base_name, BEARS);
            match side {
                MergeSide::Top => {
                    assert_eq!(survivor.name, PARCELBEAST);
                    assert_eq!(survivor.toughness, Some(4));
                    // Diagnostic only: Layer 1 can import the guest's stored power.
                    eprintln!("edited Parcelbeast on top: {:?}", survivor.power);
                }
                MergeSide::Bottom => {
                    assert_eq!(survivor.name, BEARS);
                    assert_eq!((survivor.power, survivor.toughness), (Some(2), Some(2)));
                }
            }
            branch.cast(unmerge).target_object(host).resolve();
            assert_priority(&branch, P0);
            for hand in live_and_wire_branches(branch.state(), db) {
                let state = hand.state();
                assert_printed_body(state, host, Zone::Hand, BEARS, (2, 2));
                assert_printed_body(state, guest, Zone::Hand, PARCELBEAST, (0, 4));
                assert!(state.objects[&host].perpetual_mods.is_empty());
                assert_eq!(set_base_power(state, guest), Some(0));
            }
        }
    }
}

#[test]
fn perpetual_brisela_meld_survivor_keeps_edit() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let gisela = scenario.add_real_card(P0, GISELA, Zone::Battlefield, db);
    let bruna = scenario.add_real_card(P0, BRUNA, Zone::Battlefield, db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, db);
    let opposing_bounce = scenario.add_real_card(P1, "Unsummon", Zone::Hand, db);
    let opposing_bear = scenario.add_real_card(P1, BEARS, Zone::Battlefield, db);
    let opposing_island = scenario.add_real_card(P1, "Island", Zone::Battlefield, db);
    let lands = ["Plains", "Island", "Island"]
        .map(|name| scenario.add_real_card(P0, name, Zone::Battlefield, db));

    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);
    let turn = runner.state().turn_number;
    advance_to_turn_phase(&mut runner, turn, Phase::End);
    assert_eq!(runner.state().phase, Phase::End);
    // CR 603.2b + CR 701.42a: Gisela's end-step ability initiates this meld.
    assert!(runner
        .state()
        .stack
        .iter()
        .any(|entry| { entry.source_id == gisela && entry.controller == P0 }));
    runner.advance_until_stack_empty();
    assert_priority(&runner, P0);
    let melded = &runner.state().objects[&gisela];
    assert_eq!(
        (melded.zone, melded.name.as_str()),
        (Zone::Battlefield, BRISELA)
    );
    assert_eq!((melded.power, melded.toughness), (Some(9), Some(10)));
    assert_eq!(melded.merged_components, [gisela, bruna]);

    for land in lands {
        runner.activate(land, 0).resolve();
    }
    runner.cast(baffling).target_object(gisela).resolve();
    assert_priority(&runner, P0);
    for mut branch in live_and_wire_branches(runner.state(), db) {
        let obj = &branch.state().objects[&gisela];
        assert_eq!((obj.zone, obj.name.as_str()), (Zone::Battlefield, BRISELA));
        assert_eq!((obj.power, obj.toughness), (Some(0), Some(10)));
        assert_eq!(
            (obj.base_name.as_str(), obj.base_toughness),
            (GISELA, Some(3))
        );
        assert_eq!(obj.merged_components, [gisela, bruna]);
        assert_eq!(set_base_power(branch.state(), gisela), Some(0));
        // CR 601.3: Brisela bars the opponent's Unsummon in their priority window.
        let mut opponent = GameRunner::from_state(branch.state().clone());
        pass_to_p1(&mut opponent);
        opponent.activate(opposing_island, 0).resolve();
        assert_priority(&opponent, P1);
        assert!(!can_cast_object_now(opponent.state(), P1, opposing_bounce));

        branch.cast(bounce).target_object(gisela).resolve();
        assert_priority(&branch, P0);
        // CR 712.21: the two fronts go to hand, not a Brisela card.
        for mut hand in live_and_wire_branches(branch.state(), db) {
            assert_printed_body(hand.state(), gisela, Zone::Hand, GISELA, (0, 3));
            assert_printed_body(hand.state(), bruna, Zone::Hand, BRUNA, (5, 7));
            assert_eq!(set_base_power(hand.state(), gisela), Some(0));
            assert!(hand.state().objects[&bruna].perpetual_mods.is_empty());
            pass_to_p1(&mut hand);
            hand.activate(opposing_island, 0).resolve();
            assert_priority(&hand, P1);
            assert!(can_cast_object_now(hand.state(), P1, opposing_bounce));
            hand.cast(opposing_bounce)
                .target_object(opposing_bear)
                .resolve();
            assert_eq!(hand.state().objects[&opposing_bear].zone, Zone::Hand);
        }
    }
}

/// CR 111.3 + CR 707.9b: art matching a printed card must not reprint a token.
#[test]
fn perpetual_restore_does_not_reprint_unedited_copy_token() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let beast = scenario.add_real_card(P0, "Questing Beast", Zone::Battlefield, db);
    let helm = scenario.add_real_card(P0, "Helm of the Host", Zone::Battlefield, db);
    scenario.with_mana_pool(P0, mana(ManaType::Colorless, 5));
    let mut runner = scenario.build();
    // CR 702.6a: the real equip activation attaches the Helm before combat.
    runner.activate(helm, 0).target_object(beast).resolve();
    assert_eq!(
        runner.state().objects[&helm].attached_to,
        Some(engine::game::game_object::AttachTarget::Object(beast))
    );
    runner.advance_to_phase(Phase::BeginCombat);
    assert_eq!(runner.state().phase, Phase::BeginCombat);
    runner.advance_until_stack_empty();
    assert_priority(&runner, P0);
    let [token]: [ObjectId; 1] = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| runner.state().objects[id].is_token)
        .collect::<Vec<_>>()
        .try_into()
        .expect("the Helm created exactly one copy token");
    for branch in live_and_wire_branches(runner.state(), db) {
        let state = branch.state();
        let obj = &state.objects[&token];
        assert_eq!(
            (obj.zone, obj.name.as_str()),
            (Zone::Battlefield, "Questing Beast")
        );
        assert!(obj.is_token);
        assert!(obj.perpetual_mods.is_empty());
        assert_eq!((obj.power, obj.toughness), (Some(4), Some(4)));
        assert_eq!(obj.base_printed_ref, state.objects[&beast].base_printed_ref);
        assert!(obj.base_printed_ref.is_some());
        assert!(state.objects[&beast]
            .card_types
            .supertypes
            .contains(&Supertype::Legendary));
        assert!(!obj.card_types.supertypes.contains(&Supertype::Legendary));
        assert!(!obj
            .base_card_types
            .supertypes
            .contains(&Supertype::Legendary));
    }
}

/// CR 710.1b: the flip uses Tomoya's own printed characteristics.
/// The recorded set survives without overlaying this vetoed alternate body.
#[test]
fn perpetual_flipped_body_retains_veto() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario =
        GameScenario::new_with_format(FormatConfig::standard().with_sandbox(), 2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let jushi = scenario.add_real_card(P0, "Jushi Apprentice", Zone::Battlefield, db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
    for _ in 0..8 {
        scenario.add_real_card(P0, BEARS, Zone::Hand, db);
    }
    scenario.add_real_card(P0, BEARS, Zone::Library, db);
    let mut pool = mana(ManaType::Colorless, 3);
    pool.extend(mana(ManaType::Blue, 1));
    pool.extend(mana(ManaType::White, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(jushi).resolve();
    assert_printed_body(
        runner.state(),
        jushi,
        Zone::Battlefield,
        "Jushi Apprentice",
        (0, 2),
    );
    assert_eq!(set_base_power(runner.state(), jushi), Some(0));
    assert_eq!(runner.state().players[0].hand.len(), 8);
    runner.activate(jushi, 0).resolve().assert_hand_drawn(P0, 1);
    assert_priority(&runner, P0);

    for branch in live_and_wire_branches(runner.state(), db) {
        let state = branch.state();
        assert_eq!(state.players[0].hand.len(), 9);
        assert!(state.objects[&jushi].flipped);
        assert_printed_body(
            state,
            jushi,
            Zone::Battlefield,
            "Tomoya the Revealer",
            (2, 3),
        );
        assert_eq!(set_base_power(state, jushi), Some(0));
    }
}

/// CR 710.1b: the flipped face is showing. Without face-local edit
/// attribution, fence the set at application rather than lose it on load.
#[test]
fn perpetual_base_set_on_already_flipped_face_is_fenced_live_and_on_restore() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario =
        GameScenario::new_with_format(FormatConfig::standard().with_sandbox(), 2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let jushi = scenario.add_real_card(P0, "Jushi Apprentice", Zone::Battlefield, db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
    for _ in 0..7 {
        scenario.add_real_card(P0, BEARS, Zone::Hand, db);
    }
    scenario.add_real_card(P0, BEARS, Zone::Library, db);
    let mut pool = mana(ManaType::Colorless, 3);
    pool.extend(mana(ManaType::Blue, 1));
    pool.extend(mana(ManaType::White, 1));
    scenario.with_mana_pool(P0, pool);
    let mut runner = scenario.build();

    runner.activate(jushi, 0).resolve().assert_hand_drawn(P0, 1);
    assert!(runner.state().objects[&jushi].flipped);
    assert_eq!(runner.state().objects[&jushi].name, "Tomoya the Revealer");
    runner.cast(baffling).target_object(jushi).resolve();
    assert_eq!(runner.state().objects[&baffling].zone, Zone::Graveyard);
    for shape in ReplayBranch::ALL {
        let branch = shape.open(runner.state(), db);
        let state = branch.state();
        assert!(state.objects[&jushi].flipped);
        assert_printed_body(
            state,
            jushi,
            Zone::Battlefield,
            "Tomoya the Revealer",
            (2, 3),
        );
        assert!(state.objects[&jushi].perpetual_mods.is_empty());
    }
}

#[derive(Debug, Clone, Copy)]
enum CloneDonorProbe {
    EditedBear,
    EditedSoldier,
    EditedLisette,
    UneditedLisette,
    TeyoWall,
    DeltaBear,
}

/// Diagnostic only: do not make donor P/T or the copied static a contract.
/// The stored-delta leg probes the same copy boundary as the new set legs.
#[test]
#[ignore = "diagnostic: record donor leakage without asserting copied values"]
fn perpetual_clone_donor_diagnostic() {
    let db = shared_card_db().expect("the integration fixture must load");
    for probe in [
        CloneDonorProbe::EditedBear,
        CloneDonorProbe::EditedSoldier,
        CloneDonorProbe::EditedLisette,
        CloneDonorProbe::UneditedLisette,
        CloneDonorProbe::TeyoWall,
        CloneDonorProbe::DeltaBear,
    ] {
        probe_clone_donor(db, probe);
    }
}

fn probe_clone_donor(db: &CardDatabase, probe: CloneDonorProbe) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let clone = scenario.add_real_card(P0, "Clone", Zone::Hand, db);
    if matches!(
        probe,
        CloneDonorProbe::EditedLisette | CloneDonorProbe::UneditedLisette
    ) {
        // CR 704.5j: Mirror Gallery keeps both legendary Lisettes on the
        // battlefield so the diagnostic can compare the donor and the copy.
        scenario.add_real_card(P0, "Mirror Gallery", Zone::Battlefield, db);
    }
    let (source_name, source_zone) = match probe {
        CloneDonorProbe::EditedBear | CloneDonorProbe::DeltaBear => (BEARS, Zone::Battlefield),
        CloneDonorProbe::EditedSoldier => ("Raise the Alarm", Zone::Hand),
        CloneDonorProbe::EditedLisette => (VALENTIN, Zone::Battlefield),
        CloneDonorProbe::UneditedLisette => (VALENTIN, Zone::Hand),
        CloneDonorProbe::TeyoWall => ("Wall of Stone", Zone::Battlefield),
    };
    let source = scenario.add_real_card(P0, source_name, source_zone, db);
    let (edit_name, edit_zone) = match probe {
        CloneDonorProbe::TeyoWall => ("Teyo, Aegis Adept", Zone::Battlefield),
        CloneDonorProbe::DeltaBear => ("Valiant Emberkin", Zone::Hand),
        CloneDonorProbe::EditedBear
        | CloneDonorProbe::EditedSoldier
        | CloneDonorProbe::EditedLisette
        | CloneDonorProbe::UneditedLisette => ("Baffling Defenses", Zone::Hand),
    };
    let edit = scenario.add_real_card(P0, edit_name, edit_zone, db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, db);
    let mut pool = mana(ManaType::Colorless, 8);
    pool.extend(mana(ManaType::White, 2));
    pool.extend(mana(ManaType::Blue, 2));
    pool.extend(mana(ManaType::Green, 2));
    pool.extend(mana(ManaType::Red, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    let (donor, donor_name, donor_pt, records) = match probe {
        CloneDonorProbe::EditedBear => {
            runner.cast(edit).target_object(source).resolve();
            assert_eq!(set_base_power(runner.state(), source), Some(0));
            (source, BEARS, (0, 2), 1)
        }
        CloneDonorProbe::EditedSoldier => {
            runner.cast(source).resolve();
            let soldiers: Vec<_> = runner
                .state()
                .battlefield
                .iter()
                .copied()
                .filter(|id| {
                    let obj = &runner.state().objects[id];
                    obj.is_token && obj.controller == P0 && obj.name == "Soldier"
                })
                .collect();
            assert_eq!(soldiers.len(), 2, "Raise the Alarm made both Soldiers");
            let donor = soldiers[0];
            runner.cast(edit).target_object(donor).resolve();
            assert_eq!(set_base_power(runner.state(), donor), Some(0));
            (donor, "Soldier", (0, 1), 1)
        }
        CloneDonorProbe::EditedLisette => {
            runner.cast(edit).target_object(source).resolve();
            runner.cast(bounce).target_object(source).resolve();
            assert_printed_body(runner.state(), source, Zone::Hand, VALENTIN, (0, 1));
            runner.cast(source).modal_face(true).resolve();
            assert_eq!(set_base_power(runner.state(), source), Some(0));
            (source, LISETTE, (0, 4), 1)
        }
        CloneDonorProbe::UneditedLisette => {
            runner.cast(source).modal_face(true).resolve();
            (source, LISETTE, (4, 4), 0)
        }
        CloneDonorProbe::TeyoWall => {
            let plus_one = loyalty_ability_index(&runner, edit, 1);
            runner
                .activate(edit, plus_one)
                .target_object(source)
                .resolve();
            assert_eq!(recorded_set_base_power(runner.state(), source), Some(8));
            assert_eq!(attack_static_counts(runner.state(), source), (1, 1));
            (source, "Wall of Stone", (8, 8), 2)
        }
        CloneDonorProbe::DeltaBear => {
            cast_and_drive_enters_trigger(&mut runner, edit, source);
            (source, BEARS, (3, 2), 1)
        }
    };
    assert_priority(&runner, P0);
    let donor_state = &runner.state().objects[&donor];
    assert_eq!(
        (donor_state.zone, donor_state.name.as_str()),
        (Zone::Battlefield, donor_name)
    );
    assert_eq!(
        (donor_state.power, donor_state.toughness),
        (Some(donor_pt.0), Some(donor_pt.1))
    );
    assert_eq!(donor_state.perpetual_mods.len(), records);
    runner
        .cast(clone)
        .replacement_choice(0)
        .copy_target(donor)
        .resolve();
    assert_priority(&runner, P0);
    for (wire, branch) in ["live", "trusted", "raw"]
        .into_iter()
        .zip(live_and_wire_branches(runner.state(), db))
    {
        let state = branch.state();
        let original = &state.objects[&donor];
        assert_eq!(
            (original.zone, original.name.as_str()),
            (Zone::Battlefield, donor_name),
            "{probe:?} {wire}: the donor must still be on the battlefield"
        );
        let copy = &state.objects[&clone];
        assert_eq!(
            (copy.zone, copy.name.as_str()),
            (Zone::Battlefield, donor_name)
        );
        assert!(copy.layer1_copy_effect.is_some());
        assert!(
            copy.perpetual_mods.is_empty(),
            "a copy does not take the donor's journal"
        );
        eprintln!(
            "{probe:?} {wire}: {donor_name} {donor:?} {:?} -> Clone {clone:?} {:?}",
            snapshot(state, donor),
            snapshot(state, clone)
        );
    }
}

enum MutavaultEdit {
    Baffling,
    Teyo,
}

#[test]
fn perpetual_mutavault_baffling_does_not_install_power() {
    witness_mutavault_perpetual(MutavaultEdit::Baffling);
}

#[test]
fn perpetual_mutavault_teyo_freezes_two_without_printed_power() {
    witness_mutavault_perpetual(MutavaultEdit::Teyo);
}

fn witness_mutavault_perpetual(edit: MutavaultEdit) {
    let (producer, zone, frozen, grants) = match edit {
        MutavaultEdit::Baffling => ("Baffling Defenses", Zone::Hand, 0, 0),
        MutavaultEdit::Teyo => ("Teyo, Aegis Adept", Zone::Battlefield, 2, 1),
    };
    let db = card_db(&[
        extra_fixture_face(producer),
        extra_fixture_face("Mutavault"),
        extra_fixture_face("Unsummon"),
    ]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let vault = scenario.add_real_card(P0, "Mutavault", Zone::Battlefield, &db);
    let producer = scenario.add_real_card(P0, producer, zone, &db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, &db);
    for player in [P0, P1] {
        scenario.add_real_card(player, "Grizzly Bears", Zone::Library, &db);
    }
    let mut pool = mana(ManaType::White, 1);
    pool.extend(mana(ManaType::Blue, 1));
    pool.extend(mana(ManaType::Colorless, 2));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    assert_no_pt(runner.state(), vault, Zone::Battlefield, CoreType::Land);
    let animate = runner.state().objects[&vault]
        .abilities
        .iter()
        .position(|ability| {
            ability.cost
                == Some(AbilityCost::Mana {
                    cost: ManaCost::generic(1),
                })
        })
        .expect("Mutavault's {1} animation");
    let assert_animated = |state: &GameState| {
        let object = &state.objects[&vault];
        assert_eq!(
            (object.zone, object.name.as_str()),
            (Zone::Battlefield, "Mutavault")
        );
        let types = &object.card_types.core_types;
        assert_eq!(types.len(), 2);
        assert!(types.contains(&CoreType::Land));
        assert!(types.contains(&CoreType::Creature));
        assert_eq!((object.base_power, object.base_toughness), (None, None));
        // CR 613.4b: the ordinary animation setter runs after the journal overlay.
        assert_eq!((object.power, object.toughness), (Some(2), Some(2)));
        assert_eq!(
            (object.layer_base_power, object.layer_base_toughness),
            (Some(2), Some(2))
        );
    };
    let assert_records = |state: &GameState| {
        assert_eq!(recorded_set_base_power(state, vault), Some(frozen));
        assert_eq!(state.objects[&vault].perpetual_mods.len(), 1 + grants);
        assert_eq!(attack_static_counts(state, vault), (grants, grants));
    };

    runner.activate(vault, animate).resolve();
    assert_animated(runner.state());
    assert!(!has_summoning_sickness(&runner.state().objects[&vault]));
    match edit {
        MutavaultEdit::Baffling => {
            runner.cast(producer).target_object(vault).resolve();
        }
        MutavaultEdit::Teyo => {
            let plus_one = loyalty_ability_index(&runner, producer, 1);
            runner
                .activate(producer, plus_one)
                .target_object(vault)
                .resolve();
        }
    }
    assert_priority(&runner, P0);

    for shape in ReplayBranch::ALL {
        let mut branch = shape.open(runner.state(), &db);
        assert_animated(branch.state());
        assert_records(branch.state());
        assert_mutavault_bounce(branch.state(), &db, vault, bounce, &assert_records);

        // CR 514.2: cleanup expires the animation without moving the land.
        advance_to_next_main(&mut branch, P1);
        for shape in ReplayBranch::ALL {
            let mut expired = shape.open(branch.state(), &db);
            assert_no_pt(expired.state(), vault, Zone::Battlefield, CoreType::Land);
            assert_records(expired.state());
            expired
                .act(GameAction::PassPriority)
                .expect("P1 passes to P0");
            expired.activate(vault, 0).resolve();
            expired.activate(vault, animate).resolve();
            assert_animated(expired.state());
            assert_records(expired.state());
        }
    }
}

fn assert_mutavault_bounce(
    state: &GameState,
    db: &CardDatabase,
    vault: ObjectId,
    bounce: ObjectId,
    assert_records: &impl Fn(&GameState),
) {
    let mut bounced = GameRunner::from_state(state.clone());
    bounced.cast(bounce).target_object(vault).resolve();
    assert_priority(&bounced, P0);
    for shape in ReplayBranch::ALL {
        let hand = shape.open(bounced.state(), db);
        assert_no_pt(hand.state(), vault, Zone::Hand, CoreType::Land);
        assert_records(hand.state());
    }
}

/// Isolated unit-style replay probe; the synthetic spell injects `Become`
/// directly and does not establish that any printed card produces it.
/// CR 208.3a + CR 208.4a: Become adds Creature and both base axes to Sol Ring.
#[test]
fn isolated_become_perpetual_replays_on_artifact() {
    let name = "Synthetic Animator";
    let mut card = atomic(
        name,
        "Sorcery",
        &["Sorcery"],
        &[],
        &[],
        "Target artifact perpetually becomes a creature with base power and toughness 4/4 and gains haste.",
    );
    card.mana_cost = Some("{3}{R}{R}".to_string());
    card.colors = strings(&["R"]);
    card.color_identity = strings(&["R"]);
    card.mana_value = 5.0;
    let mut animator = build_oracle_face(&card, None);
    animator.abilities = vec![AbilityDefinition::new(
        AbilityKind::Spell,
        Effect::ApplyPerpetual {
            target: TargetFilter::Typed(TypedFilter::new(TypeFilter::Artifact)),
            modification: PerpetualModification::Become {
                creature_subtypes: vec![],
                power: 4,
                toughness: 4,
                keywords: vec![Keyword::Haste],
            },
        },
    )];
    let db = card_db(&[animator, extra_fixture_face("Sol Ring")]);

    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let spell = scenario.add_real_card(P0, name, Zone::Hand, &db);
    let ring = scenario.add_real_card(P0, "Sol Ring", Zone::Battlefield, &db);
    scenario.with_mana_pool(P0, mana(ManaType::Red, 5));
    let mut runner = scenario.build();
    let before = &runner.state().objects[&ring];
    assert!(before.card_types.core_types.contains(&CoreType::Artifact));
    assert!(!before.card_types.core_types.contains(&CoreType::Creature));
    assert_eq!((before.base_power, before.base_toughness), (None, None));
    assert_eq!((before.power, before.toughness), (None, None));

    runner.cast(spell).target_object(ring).resolve();
    let assert_animated = |state: &GameState| {
        let object = &state.objects[&ring];
        assert_eq!(object.zone, Zone::Battlefield);
        assert!(object.card_types.core_types.contains(&CoreType::Artifact));
        assert!(object.card_types.core_types.contains(&CoreType::Creature));
        assert_eq!(
            (object.base_power, object.base_toughness),
            (Some(4), Some(4))
        );
        assert_eq!((object.power, object.toughness), (Some(4), Some(4)));
        assert!(object.has_keyword(&Keyword::Haste));
    };
    assert_animated(runner.state());
    assert_animated(&restore(runner.state(), &db));
}

#[test]
fn saved_game_decodes_legacy_perpetual_base_stats() {
    use serde_json::json;

    let db = card_db(&[]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    let runner = scenario.build();
    let bear_key = bear.0.to_string();

    for (power, toughness, incoming, canonical) in [
        (
            2,
            Some(3),
            json!({"kind": "SetBasePowerToughness", "power": 2, "toughness": 3}),
            json!({
                "kind": "SetBaseStats",
                "power": {"type": "Fixed", "value": 2},
                "toughness": {"type": "Fixed", "value": 3}
            }),
        ),
        (
            0,
            None,
            json!({"kind": "SetBaseStats", "power": 0}),
            json!({"kind": "SetBaseStats", "power": {"type": "Fixed", "value": 0}}),
        ),
    ] {
        let modification = PerpetualModification::SetBaseStats {
            power: Some(QuantityExpr::Fixed { value: power }),
            toughness: toughness.map(|value| QuantityExpr::Fixed { value }),
        };
        let mut state = runner.state().clone();
        state
            .objects
            .get_mut(&bear)
            .expect("the Grizzly Bears object exists")
            .apply_perpetual_modification(&modification, &[]);
        let mut wire = serde_json::to_value(PersistedGameState::Raw(Box::new(state)))
            .expect("a raw save serializes");
        let entry = &mut wire["objects"][bear_key.as_str()]["perpetual_mods"][0];
        assert_eq!(*entry, canonical);
        *entry = incoming;

        let persisted = serde_json::from_value::<PersistedGameState>(wire)
            .expect("raw saves accept bare-integer perpetual base stats");
        let restored = restore_wire(persisted, &db);
        let object = &restored.objects[&bear];
        assert_eq!(object.perpetual_mods, [modification]);
        assert_eq!(
            (object.power, object.toughness),
            (Some(power), toughness.or(Some(2)))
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
    assert_eq!(pre.mods, 2, "base-power set plus the sibling grant");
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
/// by the card database and the recorded base-power set to 8 is replayed once.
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
        "the sole recorded edit sets only base power to 8"
    );

    let state = runner.state().clone();
    let first = restore(&state, &db);
    assert_eq!(snapshot(&first, bear), pre);
    let second = restore(&first, &db);
    assert_eq!(snapshot(&second, bear), snapshot(&first, bear));
}

/// `ModifyPowerToughness` is not additive across a restore: Valiant Emberkin's
/// real enters trigger installs its printed `+1/+0` once on Runeclaw Bear.
/// The database reset produces the Bear's printed 2/2, then installs the
/// recorded delta once — never on top of its own previous result (4/2).
///
/// Printed card provenance: Valiant Emberkin's `EntersOrAttacks` trigger parses
/// to `ApplyPerpetual` with a `ModifyPowerToughness { +1/+0 }` modification in
/// the committed integration fixture (`v.jsonl`), so this edit comes from the
/// real trigger resolver, not a hand-applied `GameObject` call.
/// This is a delta-only control; it does not exercise the separate
/// extra-target static (marked `condition_wrong` in the export).
#[test]
fn modify_pt_restore_is_not_double_applied() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_real_card(P0, "Runeclaw Bear", Zone::Battlefield, db);
    let emberkin = scenario.add_real_card(P0, "Valiant Emberkin", Zone::Hand, db);
    let mut pool = mana(ManaType::Red, 1);
    pool.extend(mana(ManaType::White, 1));
    pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    cast_and_drive_enters_trigger(&mut runner, emberkin, bear);
    assert_priority(&runner, P0);

    assert_eq!(
        runner.state().objects[&emberkin].power,
        Some(1),
        "the enters trigger must target the declared Bear, not its own source"
    );
    assert_eq!(printed_power(db, "Runeclaw Bear"), 2);
    let pre = snapshot(runner.state(), bear);
    assert_eq!((pre.base_power, pre.power), (Some(3), Some(3)));
    assert_eq!((pre.base_toughness, pre.toughness), (Some(2), Some(2)));
    assert_eq!(pre.mods, 1);

    let first = restore_wire_finalized(PersistedGameState::capture(runner.state().clone()), db);
    assert_eq!(snapshot(&first, bear), pre);
    let second = restore_wire_finalized(PersistedGameState::capture(first), db);
    assert_eq!(snapshot(&second, bear), pre);
}

/// Cast `spell` and answer its enters-trigger target prompt with `prefer`,
/// passing priority until the stack is empty.
///
/// The declared `.target_object(prefer)` is unused by the creature spell (it
/// has no target slot) and is reused by the scenario driver for the CR 603.3d
/// trigger slot, so the two legal creatures never make the target choice
/// ambiguous.
fn cast_and_drive_enters_trigger(runner: &mut GameRunner, spell: ObjectId, prefer: ObjectId) {
    runner.cast(spell).target_object(prefer).resolve();
    for _ in 0..16 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection { .. } => {
                runner
                    .act(GameAction::ChooseTarget {
                        target: Some(engine::types::TargetRef::Object(prefer)),
                    })
                    .expect("the perpetual +1/+0 trigger must accept the preferred creature");
            }
            WaitingFor::OrderTriggers { .. } => {
                drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => return,
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected wait while resolving the enters trigger: {other:?}"),
        }
    }
    panic!("the enters trigger did not settle");
}

/// Pass priority once from the active player to P1 (two-player game).
fn pass_to_p1(runner: &mut GameRunner) {
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P0),
        "P0 must hold priority before passing, got {:?}",
        runner.state().waiting_for
    );
    runner.act(GameAction::PassPriority).expect("pass priority");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P1),
        "P1 must hold priority after the pass, got {:?}",
        runner.state().waiting_for
    );
}

/// The casting variant recorded on the stack entry for `id`, if it is a spell.
fn stack_casting_variant(state: &GameState, id: ObjectId) -> Option<CastingVariant> {
    state
        .stack
        .iter()
        .find(|entry| entry.id == id)
        .and_then(|entry| match entry.kind {
            StackEntryKind::Spell {
                card_id: _,
                ability: _,
                casting_variant,
                actual_mana_spent: _,
            } => Some(casting_variant),
            StackEntryKind::ActivatedAbility { .. }
            | StackEntryKind::TriggeredAbility { .. }
            | StackEntryKind::KeywordAction { .. }
            | StackEntryKind::CombatDamage { .. } => None,
        })
}

/// Activate Scroll of Fate's `{T}: Manifest a card from your hand` and manifest
/// `card` with it, passing priority until the ability has resolved and the
/// stack is empty.
fn manifest_with_scroll_of_fate(runner: &mut GameRunner, scroll: ObjectId, card: ObjectId) {
    let index = runner.state().objects[&scroll]
        .abilities
        .iter()
        .position(|ability| ability.cost.is_some())
        .expect("Scroll of Fate must carry its {T} activated ability");
    runner
        .act(GameAction::ActivateAbility {
            source_id: scroll,
            ability_index: index,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Scroll of Fate's {T} ability must be activatable");
    for _ in 0..16 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ChooseFromZoneChoice { .. } => {
                runner
                    .act(GameAction::SelectCards { cards: vec![card] })
                    .expect("the card to manifest must be selectable from hand");
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize the tap cost");
            }
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => return,
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected wait while manifesting with Scroll of Fate: {other:?}"),
        }
    }
    panic!("the Scroll of Fate activation did not settle");
}

/// The one linked exile copy of `donor`'s prepare spell (CR 722.3c).
fn prepared_copy_id(state: &GameState, donor: ObjectId) -> ObjectId {
    let mut ids: Vec<ObjectId> = state
        .objects
        .iter()
        .filter(|(_, obj)| obj.prepared_copy_source == Some(donor))
        .map(|(id, _)| *id)
        .collect();
    ids.sort_unstable();
    assert_eq!(ids.len(), 1, "exactly one linked prepare copy, got {ids:?}");
    ids[0]
}

/// Prototype: a prototyped Forgefire Automaton is the {2}{B} 3/2 alternative
/// set (CR 702.160a + CR 718.3b). Baffling Defenses' perpetual base-power set
/// wins layer 7b over the prototype's alternative characteristics under
/// CR 718.3b (CR 208.4a + CR 613.4b), leaving live 0/2 and base 0; a card-database reset must re-install
/// the prototype form and replay the recorded set once.
///
/// Discriminating: without the 7b override the live power is the prototype's 3
/// both before and after the restore; without the face reset/replay the restored
/// base power returns to the printed 8 and the live power to the prototype's 3.
/// The prototype-form reach guard keeps a non-prototype cast (printed 8/5) from
/// passing this test.
#[test]
fn prototype_set_survives_restore() {
    let db = card_db(&[baffling_defenses_face(), forgefire_automaton_face()]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let forgefire = scenario.add_real_card(P0, "Forgefire Automaton", Zone::Hand, &db);
    let baffling = scenario.add_real_card(P1, "Baffling Defenses", Zone::Hand, &db);
    let mut p0_pool = mana(ManaType::Black, 1);
    p0_pool.extend(mana(ManaType::Colorless, 2));
    scenario.with_mana_pool(P0, p0_pool);
    let mut p1_pool = mana(ManaType::White, 1);
    p1_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P1, p1_pool);

    let mut runner = scenario.build();
    runner
        .cast(forgefire)
        .casting_variant(CastingVariant::Prototype)
        .resolve();
    flush_layers(&mut runner);

    let (zone, prototype_used, power, toughness) = {
        let obj = &runner.state().objects[&forgefire];
        (
            obj.zone,
            obj.prototype_form.is_some(),
            obj.power,
            obj.toughness,
        )
    };
    assert_eq!(zone, Zone::Battlefield);
    assert!(
        prototype_used,
        "reach guard: the cast really took the prototype alternative cost"
    );
    assert_eq!(
        (power, toughness),
        (Some(3), Some(2)),
        "CR 718.3b: the permanent has the alternative 3/2 characteristics"
    );

    pass_to_p1(&mut runner);
    runner.cast(baffling).target_object(forgefire).resolve();
    flush_layers(&mut runner);

    let printed = printed_power(&db, "Forgefire Automaton");
    assert_eq!(printed, 8, "the normal printed power is the control value");
    let pre = snapshot(runner.state(), forgefire);
    assert_eq!(
        (pre.base_power, pre.base_toughness, pre.power, pre.toughness),
        (Some(0), Some(5), Some(0), Some(2)),
        "the 7b set overwrites the prototype's live power; the prototype form \
         still supplies the live toughness while the printed base toughness is 5"
    );
    assert_eq!(pre.mods, 1, "one recorded base-power set");
    assert_ne!(pre.power, Some(printed));
    assert_eq!(set_base_power(runner.state(), forgefire), Some(0));

    let state = runner.state().clone();
    let restored = restore(&state, &db);
    assert_eq!(snapshot(&restored, forgefire), pre);
    assert!(
        restored.objects[&forgefire].prototype_form.is_some(),
        "the prototype form must survive the card-database reset"
    );
    assert_eq!(set_base_power(&restored, forgefire), Some(0));
    let second = restore(&restored, &db);
    assert_eq!(snapshot(&second, forgefire), snapshot(&restored, forgefire));
}

/// Prototype + perpetual set entered through the INCREMENTAL flush: a
/// prototyped Forgefire Automaton carrying Baffling Defenses' frozen
/// base-power set to 0 is bounced by Unsummon, then recast prototyped. The
/// Stack -> Battlefield entry marks `EnteredObjects` (no CDA, no counters, no
/// attachments, no zone-membership static on the empty board), so
/// `apply_layers_incremental` seeds the entrant from its prototype 3/2
/// baseline, and only the incremental SetPT step re-asserts the recorded 0.
///
/// Discriminating: delete `apply_perpetual_base_pt_overrides` from
/// `apply_layers_incremental` and the live power is the prototype's 3 (the
/// assertion fails). The counter assertion records that the entry really took
/// the incremental arm; a CDA entrant or a board static reading the zone
/// membership would escalate to the full pass and hide this hunk.
#[test]
fn prototype_set_reasserted_on_incremental_entry() {
    let db = card_db(&[
        baffling_defenses_face(),
        forgefire_automaton_face(),
        extra_fixture_face("Unsummon"),
    ]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let forgefire = scenario.add_real_card(P0, "Forgefire Automaton", Zone::Hand, &db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, &db);
    let mut pool = mana(ManaType::Black, 2);
    pool.extend(mana(ManaType::White, 1));
    pool.extend(mana(ManaType::Colorless, 5));
    scenario.with_mana_pool(P0, pool);
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 1));

    let mut runner = scenario.build();
    // CR 718.3 + CR 702.160a: the eight-mana pool pays both the printed {7}
    // and the prototype {2}{B}, so the engine asks which cost to pay; electing
    // the alternative (prototype) cost is this test's premise.
    runner
        .cast(forgefire)
        .casting_variant(CastingVariant::Prototype)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .resolve();
    flush_layers(&mut runner);
    {
        let obj = &runner.state().objects[&forgefire];
        assert_eq!(obj.zone, Zone::Battlefield);
        assert!(
            obj.prototype_form.is_some(),
            "reach guard: the first cast really took the prototype cost"
        );
        assert_eq!((obj.power, obj.toughness), (Some(3), Some(2)));
    }

    runner.cast(baffling).target_object(forgefire).resolve();
    flush_layers(&mut runner);
    assert_eq!(
        set_base_power(runner.state(), forgefire),
        Some(0),
        "reach guard: the real Baffling Defenses cast recorded a base-power set to 0"
    );

    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(forgefire).resolve();
    {
        let obj = &runner.state().objects[&forgefire];
        assert_eq!(obj.zone, Zone::Hand, "Unsummon really returned the card");
        assert!(
            obj.prototype_form.is_none(),
            "the prototype form ends on the zone change"
        );
        assert_eq!(
            obj.base_power,
            Some(0),
            "the recorded set follows the card to hand"
        );
        assert_eq!(obj.perpetual_mods.len(), 1);
    }

    perf_counters::reset();
    runner
        .cast(forgefire)
        .casting_variant(CastingVariant::Prototype)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .resolve();
    let perf = perf_counters::snapshot();
    assert!(
        perf.layers_incremental >= 1,
        "reach guard: the entry must settle through the incremental arm or this test \
         cannot witness that hunk (escalated={}, full={})",
        perf.layers_escalated,
        perf.layers_full_eval
    );

    // No forced full pass here: the entry's own flush is the authority this
    // test witnesses. A full pass would re-apply the same override and mask a
    // missing incremental step.
    assert_eq!(runner.state().objects[&forgefire].zone, Zone::Battlefield);
    assert!(runner.state().objects[&forgefire].prototype_form.is_some());
    let entered = snapshot(runner.state(), forgefire);
    assert_eq!(
        entered.power,
        Some(0),
        "the incremental SetPT step must re-assert the frozen set over the prototype's 3"
    );
    assert_eq!(entered.base_power, Some(0));
    assert_eq!(
        entered.toughness,
        Some(2),
        "the prototype form still supplies the live toughness"
    );
    assert_eq!(entered.mods, 1);
}

fn assert_printed_prototype(db: &CardDatabase, name: &str, cost: &str, pt: (i32, i32)) {
    let face = db.get_face_by_name(name).expect("printed prototype card");
    assert!(face.keywords.contains(&Keyword::Prototype {
        cost: parse_mtgjson_mana_cost(cost),
        power: Some(pt.0),
        toughness: Some(pt.1),
    }));
}

/// CR 718.3b + CR 208.4b: Bess must see the untouched prototype toughness
/// alongside Teyo's recorded power when her printed attack trigger resolves.
#[test]
fn teyo_edited_combat_thresher_still_qualifies_for_bess_attack_pump() {
    let db = shared_card_db().expect("the integration fixture must load");
    assert_printed_prototype(db, COMBAT_THRESHER, "{2}{W}", (1, 1));
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let thresher = scenario.add_real_card(P0, COMBAT_THRESHER, Zone::Hand, db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, db);
    let bess = scenario.add_real_card(P0, "Bess, Soul Nourisher", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P0, BEARS, Zone::Battlefield, db);
    scenario.with_counter(bess, CounterType::Plus1Plus1, 1);
    scenario.add_real_card(P0, BEARS, Zone::Library, db);
    let mut pool = mana(ManaType::White, 1);
    pool.extend(mana(ManaType::Colorless, 2));
    scenario.with_mana_pool(P0, pool);
    let mut runner = scenario.build();

    runner
        .cast(thresher)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Prototype)
        .resolve();
    runner.advance_until_stack_empty();
    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(thresher)
        .resolve();
    assert_priority(&runner, P0);
    assert_eq!(recorded_set_base_power(runner.state(), thresher), Some(1));

    for shape in ReplayBranch::ALL {
        let mut branch = shape.open(runner.state(), db);
        let state = branch.state();
        let creature = &state.objects[&thresher];
        assert_eq!(creature.zone, Zone::Battlefield);
        assert!(creature.prototype_form.is_some());
        assert_eq!((creature.power, creature.toughness), (Some(1), Some(1)));
        let counters = state.objects[&bess].counters[&CounterType::Plus1Plus1];
        let pumped = Some(1 + i32::try_from(counters).expect("small counter count"));
        drive_to_declare_attackers(&mut branch);
        branch
            .declare_attackers(&[(bess, AttackTarget::Player(P1))])
            .expect("Bess attacks");
        assert_eq!(
            branch.state().stack.len(),
            1,
            "Bess's printed attack trigger"
        );
        branch.advance_until_stack_empty();
        let creature = &branch.state().objects[&thresher];
        assert_eq!((creature.power, creature.toughness), (pumped, pumped));
        assert_eq!(
            (creature.layer_base_power, creature.layer_base_toughness),
            (Some(1), Some(1))
        );
        let bear = &branch.state().objects[&bear];
        assert_eq!((bear.power, bear.toughness), (Some(2), Some(2)));
    }
}

/// CR 613.2a + CR 730.2a: the top component supplies both prototype or
/// ordinary baseline axes before the survivor's recorded set overlays power.
#[test]
fn perpetual_edited_prototype_mutate_uses_top_components_baseline() {
    let db = shared_card_db().expect("the integration fixture must load");
    for (side, name, toughness) in [
        (MergeSide::Top, PARCELBEAST, 4),
        (MergeSide::Bottom, BOULDERBRANCH_GOLEM, 3),
    ] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let golem = scenario.add_real_card(P0, BOULDERBRANCH_GOLEM, Zone::Hand, db);
        let guest = scenario.add_real_card(P0, PARCELBEAST, Zone::Hand, db);
        let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
        let mut pool = mana(ManaType::Green, 2);
        pool.extend(mana(ManaType::Blue, 1));
        pool.extend(mana(ManaType::White, 1));
        pool.extend(mana(ManaType::Colorless, 4));
        scenario.with_mana_pool(P0, pool);
        let mut runner = scenario.build();
        runner
            .cast(golem)
            .alternative_cast(AlternativeCastDecision::Alternative)
            .casting_variant(CastingVariant::Prototype)
            .resolve();
        assert!(runner.state().objects[&golem].prototype_form.is_some());
        runner.cast(baffling).target_object(golem).resolve();
        assert_eq!(set_base_power(runner.state(), golem), Some(0));
        commit_parcelbeast(&mut runner, guest, golem);
        choose_parcelbeast_side(&mut runner, guest, golem, side);

        for shape in ReplayBranch::ALL {
            let branch = shape.open(runner.state(), db);
            let object = &branch.state().objects[&golem];
            assert_eq!(object.name, name);
            assert_eq!((object.power, object.toughness), (Some(0), Some(toughness)));
            assert_eq!(
                (object.layer_base_power, object.layer_base_toughness),
                (Some(0), Some(toughness))
            );
        }
    }
}

fn assert_prototype_stack(
    state: &GameState,
    id: ObjectId,
    name: &str,
    (power, toughness): (i32, i32),
) {
    let spell = &state.objects[&id];
    assert_eq!((spell.zone, spell.name.as_str()), (Zone::Stack, name));
    assert_eq!(spell.cast_origin_zone(), Some(Zone::Hand));
    assert_eq!(
        state.stack.last().map(|entry| (entry.id, entry.controller)),
        Some((id, P0))
    );
    assert_eq!(
        stack_casting_variant(state, id),
        Some(CastingVariant::Prototype)
    );
    assert!(spell.prototype_form.is_some());
    assert_eq!(
        (spell.power, spell.toughness),
        (Some(power), Some(toughness))
    );
}

/// CR 718.3b: Prototype supplies the 3/3 baseline; only recorded power
/// changes. Both untreated forms are beyond Stern Scolding's target range.
#[test]
fn perpetual_boulderbranch_prototype_allows_stern_scolding() {
    let db = shared_card_db().expect("the integration fixture must load");
    assert_printed_prototype(db, BOULDERBRANCH_GOLEM, "{3}{G}", (3, 3));
    for (variant, edited, pt, life_gain) in [
        (CastingVariant::Normal, false, (6, 5), 6),
        (CastingVariant::Prototype, false, (3, 3), 3),
        (CastingVariant::Prototype, true, (0, 3), 0),
    ] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let golem = scenario.add_real_card(
            P0,
            BOULDERBRANCH_GOLEM,
            if edited {
                Zone::Battlefield
            } else {
                Zone::Hand
            },
            db,
        );
        let scolding = scenario.add_real_card(P1, "Stern Scolding", Zone::Hand, db);
        let mut pool = if variant == CastingVariant::Normal {
            mana(ManaType::Colorless, 7)
        } else {
            let mut pool = mana(ManaType::Colorless, 3);
            pool.extend(mana(ManaType::Green, 1));
            pool
        };
        let editing_spells = if edited {
            pool.extend(mana(ManaType::Colorless, 1));
            pool.extend(mana(ManaType::White, 1));
            Some((
                scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db),
                scenario.add_real_card(P1, "Unsummon", Zone::Hand, db),
            ))
        } else {
            None
        };
        scenario.with_mana_pool(P0, pool);
        scenario.with_mana_pool(P1, mana(ManaType::Blue, if edited { 2 } else { 1 }));
        let mut runner = scenario.build();
        assert!(!runner.state().objects[&golem].has_unimplemented_mechanics());
        if let Some((baffling, unsummon)) = editing_spells {
            runner.cast(baffling).target_object(golem).resolve();
            assert_eq!(set_base_power(runner.state(), golem), Some(0));
            pass_to_p1(&mut runner);
            runner.cast(unsummon).target_object(golem).resolve();
            assert_printed_body(
                runner.state(),
                golem,
                Zone::Hand,
                BOULDERBRANCH_GOLEM,
                (0, 5),
            );
        }

        let life_before = runner.life(P0);
        let decision = if variant == CastingVariant::Normal {
            AlternativeCastDecision::Normal
        } else {
            AlternativeCastDecision::Alternative
        };
        runner
            .cast(golem)
            .casting_variant(variant)
            .alternative_cast(decision)
            .commit();
        pass_to_p1(&mut runner);
        if variant == CastingVariant::Normal {
            assert_printed_body(runner.state(), golem, Zone::Stack, BOULDERBRANCH_GOLEM, pt);
            assert_eq!(
                stack_casting_variant(runner.state(), golem),
                Some(CastingVariant::Normal)
            );
        } else {
            assert_prototype_stack(runner.state(), golem, BOULDERBRANCH_GOLEM, pt);
        }

        if edited {
            // Each branch gets the same unused counter and saved P1 priority.
            for mut branch in live_and_wire_branches(runner.state(), db) {
                assert_prototype_stack(branch.state(), golem, BOULDERBRANCH_GOLEM, pt);
                resolve_stern_scolding(&mut branch, scolding, golem);
                assert_printed_body(
                    branch.state(),
                    golem,
                    Zone::Graveyard,
                    BOULDERBRANCH_GOLEM,
                    (0, 5),
                );
                assert_eq!(set_base_power(branch.state(), golem), Some(0));
                assert!(branch.state().objects[&golem].prototype_form.is_none());
                assert_eq!(branch.life(P0), life_before);
            }
        } else {
            assert_stern_scolding_rejected(&mut runner, scolding, golem);
        }
        // Let the original creature spell resolve to exercise the real ETB.
        runner.advance_until_stack_empty();
        assert_priority(&runner, P0);
        let permanent = &runner.state().objects[&golem];
        assert_eq!(
            (permanent.zone, permanent.power, permanent.toughness),
            (Zone::Battlefield, Some(pt.0), Some(pt.1))
        );
        assert_eq!(runner.life(P0) - life_before, life_gain);
    }
}

/// CR 718.3b: the return rider is 8 from the normal Automaton, not the
/// returned Thresher's 3 or the raw prototype power of 1.
#[test]
fn perpetual_forgefire_returned_prototype_keeps_set() {
    let db = shared_card_db().expect("the integration fixture must load");
    assert_printed_prototype(db, "Forgefire Automaton", "{2}{B}", (3, 2));
    assert_printed_prototype(db, COMBAT_THRESHER, "{2}{W}", (1, 1));

    let mut control = GameScenario::new();
    control.at_phase(Phase::PreCombatMain);
    let bare_thresher = control.add_real_card(P0, COMBAT_THRESHER, Zone::Hand, db);
    let control_draw = control.add_real_card(P0, "Grizzly Bears", Zone::Library, db);
    let mut pool = mana(ManaType::Colorless, 2);
    pool.extend(mana(ManaType::White, 1));
    control.with_mana_pool(P0, pool);
    let mut control = control.build();
    let bare_cast = control
        .cast(bare_thresher)
        .casting_variant(CastingVariant::Prototype)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .commit();
    assert_prototype_stack(bare_cast.state(), bare_thresher, COMBAT_THRESHER, (1, 1));
    bare_cast.resolve().assert_hand_drawn(P0, 1);
    assert_eq!(control.state().objects[&control_draw].zone, Zone::Hand);
    assert_priority(&control, P0);

    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let forgefire = scenario.add_real_card(P0, "Forgefire Automaton", Zone::Hand, db);
    let thresher = scenario.add_real_card(P0, COMBAT_THRESHER, Zone::Graveyard, db);
    let bear = scenario.add_real_card(P0, "Runeclaw Bear", Zone::Graveyard, db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, db);
    let drawn = scenario.add_real_card(P0, "Grizzly Bears", Zone::Library, db);
    let turn_draw = scenario.add_real_card(P0, "Grizzly Bears", Zone::Library, db);
    let recast_draw = scenario.add_real_card(P0, "Grizzly Bears", Zone::Library, db);
    scenario.add_real_card(P1, "Grizzly Bears", Zone::Library, db);
    for _ in 0..3 {
        scenario.add_basic_land(P0, ManaColor::White);
    }
    scenario.add_basic_land(P1, ManaColor::Blue);
    scenario.with_mana_pool(P0, mana(ManaType::Colorless, 7));
    let mut runner = scenario.build();
    assert!(!runner.state().objects[&forgefire].has_unimplemented_mechanics());
    assert!(!runner.state().objects[&thresher].has_unimplemented_mechanics());
    assert_printed_body(
        runner.state(),
        thresher,
        Zone::Graveyard,
        COMBAT_THRESHER,
        (3, 3),
    );
    let cast = runner
        .cast(forgefire)
        .casting_variant(CastingVariant::Normal)
        .alternative_cast(AlternativeCastDecision::Normal)
        .commit();
    assert_eq!(
        stack_casting_variant(cast.state(), forgefire),
        Some(CastingVariant::Normal)
    );
    cast.resolve();
    assert_printed_body(
        runner.state(),
        forgefire,
        Zone::Battlefield,
        "Forgefire Automaton",
        (8, 5),
    );

    advance_to_next_main(&mut runner, P1);
    let turn = runner.state().turn_number + 1;
    advance_to_turn_phase(&mut runner, turn, Phase::Upkeep);
    assert_eq!(
        (runner.state().active_player, runner.state().phase),
        (P0, Phase::Upkeep)
    );
    assert!(matches!(
        &runner.state().waiting_for,
        WaitingFor::TriggerTargetSelection {
            player, source_id: Some(source), target_slots, selection, ..
        } if *player == P0 && *source == forgefire
            && target_slots[selection.current_slot].legal_targets.contains(&TargetRef::Object(thresher))
            && target_slots[selection.current_slot].legal_targets.contains(&TargetRef::Object(bear))
    ));
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(thresher)),
        })
        .expect("choose Combat Thresher for the upkeep return");
    runner.advance_until_stack_empty();
    assert_priority(&runner, P0);
    assert_printed_body(
        runner.state(),
        thresher,
        Zone::Battlefield,
        COMBAT_THRESHER,
        (8, 3),
    );
    assert_eq!(set_base_power(runner.state(), thresher), Some(8));
    assert!(runner.state().objects[&forgefire].perpetual_mods.is_empty());
    assert_eq!(runner.state().objects[&bear].zone, Zone::Graveyard);
    assert_eq!(runner.state().objects[&drawn].zone, Zone::Hand);
    assert_eq!(runner.state().objects[&turn_draw].zone, Zone::Library);

    runner.advance_to_phase(Phase::PreCombatMain);
    assert_priority(&runner, P0);
    assert_eq!(runner.state().objects[&turn_draw].zone, Zone::Hand);
    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(thresher).resolve();
    assert_printed_body(
        runner.state(),
        thresher,
        Zone::Hand,
        COMBAT_THRESHER,
        (8, 3),
    );
    runner
        .cast(thresher)
        .casting_variant(CastingVariant::Prototype)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .commit();
    pass_to_p1(&mut runner);
    for mut branch in live_and_wire_branches(runner.state(), db) {
        assert_prototype_stack(branch.state(), thresher, COMBAT_THRESHER, (8, 1));
        assert_eq!(set_base_power(branch.state(), thresher), Some(8));
        assert_eq!(branch.state().objects[&thresher].base_toughness, Some(3));
        assert_eq!(branch.state().objects[&recast_draw].zone, Zone::Library);
        branch.advance_until_stack_empty();
        assert_priority(&branch, P0);
        let permanent = &branch.state().objects[&thresher];
        assert_eq!(
            (permanent.zone, permanent.power, permanent.toughness),
            (Zone::Battlefield, Some(8), Some(1))
        );
        assert_eq!(branch.state().objects[&recast_draw].zone, Zone::Hand);
    }
}

/// CR 604.3 + CR 613.4a: Tarmogoyf's printed variable axes are present even
/// though its unmodified 2/3 comes from the CDA rather than its stored 0/0.
#[test]
fn perpetual_tarmogoyf_star_is_printed_pt() {
    let db = card_db(&[
        extra_fixture_face("Teyo, Aegis Adept"),
        extra_fixture_face("Veteran Charger"),
        extra_fixture_face("Unsummon"),
    ]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let goyf = scenario.add_real_card(P0, "Tarmogoyf", Zone::Hand, &db);
    let charger = scenario.add_real_card(P0, "Veteran Charger", Zone::Hand, &db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, &db);
    scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, &db);
    scenario.add_real_card(P1, "Lightning Bolt", Zone::Graveyard, &db);
    let mut pool = mana(ManaType::Green, 2);
    pool.extend(mana(ManaType::Blue, 1));
    pool.extend(mana(ManaType::Colorless, 3));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    let printed = snapshot(runner.state(), goyf);
    assert_eq!(
        (printed.base_power, printed.base_toughness),
        (Some(0), Some(0))
    );
    assert_eq!(printed.mods, 0);

    let mut delta = GameRunner::from_state(runner.state().clone());
    delta.cast(charger).resolve();
    choose_perpetual_hand_card(&mut delta, charger, goyf);
    assert_priority(&delta, P0);
    let edited = snapshot(delta.state(), goyf);
    assert_eq!(
        (edited.base_power, edited.base_toughness),
        (Some(2), Some(2))
    );
    assert_eq!(edited.mods, 1);
    delta.cast(goyf).resolve();
    assert_eq!(delta.state().objects[&goyf].zone, Zone::Battlefield);
    let settled = snapshot(delta.state(), goyf);
    // Keep the existing delta-only behavior over a CDA; no 7b set exists.
    assert_eq!((settled.power, settled.toughness), (Some(2), Some(3)));
    delta.cast(bounce).target_object(goyf).resolve();
    assert_priority(&delta, P0);
    for branch in live_and_wire_branches(delta.state(), &db) {
        let again = restore_rehydrated_only(branch.state(), &db);
        for state in [branch.state(), &again] {
            let card = &state.objects[&goyf];
            assert_eq!(card.zone, Zone::Hand);
            assert_eq!((card.base_power, card.base_toughness), (Some(2), Some(2)));
            assert_eq!(card.perpetual_mods.len(), 1);
        }
    }

    runner.cast(goyf).resolve();
    assert_eq!(runner.state().objects[&goyf].zone, Zone::Battlefield);
    let control = snapshot(runner.state(), goyf);
    assert_eq!((control.power, control.toughness), (Some(2), Some(3)));
    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(goyf)
        .resolve();
    assert_priority(&runner, P0);
    for mut branch in live_and_wire_branches(runner.state(), &db) {
        let settled = snapshot(branch.state(), goyf);
        assert_eq!(
            (settled.base_power, settled.base_toughness),
            (Some(3), Some(0))
        );
        assert_eq!((settled.power, settled.toughness), (Some(3), Some(3)));
        assert_eq!(recorded_set_base_power(branch.state(), goyf), Some(3));
        assert_eq!(settled.mods, 2);
        branch.cast(bounce).target_object(goyf).resolve();
        assert_priority(&branch, P0);
        let early = restore_rehydrated_only(branch.state(), &db);
        let card = &early.objects[&goyf];
        assert_eq!(card.zone, Zone::Hand);
        assert_eq!((card.base_power, card.power), (Some(3), Some(3)));
        assert_eq!(card.perpetual_mods.len(), 2);
        for hand in live_and_wire_branches(branch.state(), &db) {
            let card = &hand.state().objects[&goyf];
            assert_eq!(card.zone, Zone::Hand);
            assert_eq!(card.base_power, Some(3));
            assert_eq!(recorded_set_base_power(hand.state(), goyf), Some(3));
        }
    }
}

/// CDA: Tarmogoyf's printed `*`/`1+*` is a characteristic-defining ability
/// (CR 604.3) that functions in every zone. With a creature and an instant in
/// the graveyards the live body is 2/3; Baffling Defenses' perpetual set wins
/// layer 7b for power only (CR 208.4a + CR 613.4b), so live 0/3 and base 0, and
/// the CDA is overwritten again after a restore.
///
/// Discriminating: without the 7b override the live power is the CDA's 2 before
/// and after the restore; without the face reset/replay the restored base is the
/// printed `*`-as-0 and the live power re-derives to 2. The pre-edit 2/3 reach
/// guard proves the CDA was actually doing the work.
#[test]
fn tarmogoyf_cda_set_pre_and_post_restore() {
    let db = card_db(&[baffling_defenses_face()]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let goyf = scenario.add_real_card(P0, "Tarmogoyf", Zone::Hand, &db);
    let baffling = scenario.add_real_card(P1, "Baffling Defenses", Zone::Hand, &db);
    scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, &db);
    scenario.add_real_card(P1, "Lightning Bolt", Zone::Graveyard, &db);
    let mut p0_pool = mana(ManaType::Green, 1);
    p0_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, p0_pool);
    let mut p1_pool = mana(ManaType::White, 1);
    p1_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P1, p1_pool);

    let mut runner = scenario.build();
    runner.cast(goyf).resolve();
    flush_layers(&mut runner);

    let (zone, cda_power, cda_toughness, printed_base) = {
        let obj = &runner.state().objects[&goyf];
        (obj.zone, obj.power, obj.toughness, obj.base_power)
    };
    assert_eq!(zone, Zone::Battlefield);
    assert_eq!(
        (cda_power, cda_toughness),
        (Some(2), Some(3)),
        "reach guard: two card types in the graveyards give the CDA 2/3"
    );
    assert_ne!(
        cda_power, printed_base,
        "the live power must be layer-derived, not the printed base"
    );

    pass_to_p1(&mut runner);
    runner.cast(baffling).target_object(goyf).resolve();
    flush_layers(&mut runner);

    let pre = snapshot(runner.state(), goyf);
    assert_eq!(
        (pre.base_power, pre.power),
        (Some(0), Some(0)),
        "the 7b set overwrites the CDA's live power"
    );
    assert_eq!(
        pre.toughness,
        Some(3),
        "toughness is still the CDA value (two card types + 1)"
    );
    assert_eq!(pre.mods, 1, "one recorded base-power set");
    assert_eq!(set_base_power(runner.state(), goyf), Some(0));

    let state = runner.state().clone();
    let restored = restore(&state, &db);
    assert_eq!(snapshot(&restored, goyf), pre);
    assert_eq!(set_base_power(&restored, goyf), Some(0));
    let second = restore(&restored, &db);
    assert_eq!(snapshot(&second, goyf), snapshot(&restored, goyf));
}

/// Graveyard: a perpetually set base power follows the card across the
/// battlefield-to-graveyard move (CR 400.7 creates a new game object
/// represented by the same card; the digital-only "perpetually" edit follows
/// the card and has no CR entry, modelled on CR 208.4a + CR 613.4b). The edit is Teyo's real `[+1]`, which freezes the
/// target's toughness as its base power: a Tarmogoyf with a creature and an
/// instant among the graveyards has CDA toughness 3 (CR 604.3), so the recorded
/// set is to 3. The card then really dies to Lightning Bolt
/// (CR 704.5g).
///
/// Discriminating: the printed `*` parses to `base_power = Some(0)` (`parse_pt`
/// maps a dynamic value to 0), so a missing replay restores 0 while the frozen
/// non-zero set restores 3. The `2/3` pre-edit reach guard proves the CDA was
/// live when Teyo resolved, and the pre-restore `3` proves the freeze was not
/// already the printed value.
///
/// Tarmogoyf's CDA and the 7b pass can reach it; the hand witness isolates replay.
#[test]
fn graveyard_cda_base_set_survives_restore() {
    let db = card_db(&[teyo_agis_adept_face()]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let goyf = scenario.add_real_card(P0, "Tarmogoyf", Zone::Battlefield, &db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, &db);
    // CR 604.3: one creature and one instant among all graveyards make the
    // characteristic-defining ability 2/3 (its toughness is the count plus 1).
    scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, &db);
    scenario.add_real_card(P1, "Lightning Bolt", Zone::Graveyard, &db);
    scenario.with_mana_pool(P0, mana(ManaType::Red, 1));

    let mut runner = scenario.build();
    flush_layers(&mut runner);
    let cda = {
        let obj = &runner.state().objects[&goyf];
        (obj.power, obj.toughness)
    };
    assert_eq!(
        cda,
        (Some(2), Some(3)),
        "reach guard: two card types in the graveyards give the CDA 2/3"
    );

    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(goyf)
        .resolve();
    flush_layers(&mut runner);

    let edited = snapshot(runner.state(), goyf);
    assert_eq!(
        (edited.base_power, edited.power),
        (Some(3), Some(3)),
        "Teyo freezes the target's toughness (3) as the target's base power"
    );
    assert_eq!(edited.toughness, Some(3), "the set touches only power");
    assert_eq!(edited.mods, 2, "base-power set to 3 plus the sibling grant");
    assert_eq!(recorded_set_base_power(runner.state(), goyf), Some(3));

    runner.cast(bolt).target_object(goyf).resolve();
    // CR 704.5g: lethal damage destroys the creature as a state-based action.
    check_state_based_actions(runner.state_mut(), &mut Vec::new());

    let dead = &runner.state().objects[&goyf];
    assert_eq!(
        dead.zone,
        Zone::Graveyard,
        "the 3 damage must kill the 3-toughness creature"
    );
    assert_eq!(
        dead.base_power,
        Some(3),
        "the frozen set follows the card off the battlefield"
    );
    assert_eq!(
        dead.power,
        Some(3),
        "the frozen set is also the live power off the battlefield"
    );
    assert_eq!(dead.perpetual_mods.len(), 2);

    let state = runner.state().clone();
    let restored = restore(&state, &db);
    let card = &restored.objects[&goyf];
    assert_eq!(card.zone, Zone::Graveyard);
    assert_eq!(
        card.base_power,
        Some(3),
        "a missing replay leaves the printed `*`-as-0 base power"
    );
    assert_eq!(
        card.power,
        Some(3),
        "the live power must be the replayed set, not the printed `*`-as-0"
    );
    assert_eq!(
        card.perpetual_mods.len(),
        2,
        "both recorded edits survive the zone move and restore"
    );
    assert_eq!(recorded_set_base_power(&restored, goyf), Some(3));
    assert_eq!(
        attack_static_counts(&restored, goyf),
        (1, 1),
        "the sibling attack-permission grant replays into the live and base lists"
    );

    let second = restore(&restored, &db);
    assert_eq!(
        second.objects[&goyf].perpetual_mods, card.perpetual_mods,
        "a second restore must not duplicate the recorded edit"
    );
    assert_eq!(second.objects[&goyf].base_power, Some(3));
    assert_eq!(
        second.objects[&goyf].power,
        Some(3),
        "a second restore must keep the live power at the frozen set"
    );
}

/// Hand: a plain Grizzly Bears carrying Baffling Defenses' recorded set is
/// bounced by Unsummon, so no layer pass has a reason to derive its P/T. A
/// card-database restore installs the printed 2/2 base and then replays the
/// recorded edit onto it (CR 400.7 creates a new game object represented by
/// the same card; the digital-only "perpetually" edit follows the card).
///
/// The assertion runs at the rehydration boundary, before the final layer
/// flush: there the printed power is still live until
/// `replay_perpetual_mods`' live-P/T sync copies the replayed base into it.
/// Discriminating: deleting that sync leaves `power == Some(2)` at the
/// boundary and fails, while the flushed assertions pin that the later full
/// pass agrees.
#[test]
fn hand_plain_card_replay_sync_sets_live_power() {
    let db = card_db(&[baffling_defenses_face(), extra_fixture_face("Unsummon")]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, &db);
    let mut p0_pool = mana(ManaType::White, 1);
    p0_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, p0_pool);
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 1));

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(bears).resolve();
    flush_layers(&mut runner);
    assert_eq!(set_base_power(runner.state(), bears), Some(0));

    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(bears).resolve();
    {
        let card = &runner.state().objects[&bears];
        assert_eq!(card.zone, Zone::Hand, "Unsummon really returned the card");
        assert_eq!(card.base_power, Some(0));
        assert_eq!(card.perpetual_mods.len(), 1);
    }

    let pre_finalization = restore_rehydrated_only(runner.state(), &db);
    let card = &pre_finalization.objects[&bears];
    assert_eq!(card.zone, Zone::Hand);
    assert_eq!(
        (card.base_power, card.power),
        (Some(0), Some(0)),
        "the replay authority itself must make the live power agree with the \
         replayed base on a card with no layer-driven P/T"
    );
    assert_eq!(
        (card.base_toughness, card.toughness),
        (Some(2), Some(2)),
        "the set touches only power"
    );

    let restored = restore(&runner.state().clone(), &db);
    let card = &restored.objects[&bears];
    assert_eq!(card.zone, Zone::Hand);
    assert_eq!((card.base_power, card.power), (Some(0), Some(0)));
    assert_eq!(card.perpetual_mods.len(), 1);
}

/// Graveyard return: a Tarmogoyf carrying Teyo's frozen base-power set to 3 dies
/// and is returned by Zombify, a real printed reanimation spell. The base power
/// after entry must be the recorded set (3), and a card-database restore must
/// reproduce it. Resolving Zombify puts its own sorcery card into a graveyard,
/// so the CDA counts a third card type and the live toughness becomes 4; the
/// expected toughness is therefore derived from the live graveyard contents
/// instead of pinned to the pre-Zombify 3.
///
/// Layer path: the entry settles a FULL pass, not the incremental flush.
/// `zones.rs` marks a full pass because a live static reads the Graveyard zone
/// membership (Tarmogoyf's own CDA), and `entered_object_blocks_incremental`
/// (guard 2: a CDA source) would escalate a CDA entrant anyway. The counter
/// assertion below records that. This therefore witnesses the full-pass SetPT
/// step on the reanimation entry path; the incremental step's discriminator is
/// a prototype form's alternative characteristics under CR 718.3b, witnessed
/// separately by [`prototype_set_reasserted_on_incremental_entry`].
#[test]
fn zombify_returned_cda_set_live_power_after_entry_and_restore() {
    let db = card_db(&[teyo_agis_adept_face(), extra_fixture_face("Zombify")]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let goyf = scenario.add_real_card(P0, "Tarmogoyf", Zone::Battlefield, &db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, &db);
    let zombify = scenario.add_real_card(P0, "Zombify", Zone::Hand, &db);
    // CR 604.3: one creature and one instant among all graveyards make the
    // characteristic-defining ability 2/3 (its toughness is the count plus 1).
    scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, &db);
    scenario.add_real_card(P1, "Lightning Bolt", Zone::Graveyard, &db);
    let mut pool = mana(ManaType::Black, 1);
    pool.extend(mana(ManaType::Colorless, 3));
    pool.extend(mana(ManaType::Red, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    flush_layers(&mut runner);
    let cda = {
        let obj = &runner.state().objects[&goyf];
        (obj.power, obj.toughness)
    };
    assert_eq!(
        cda,
        (Some(2), Some(3)),
        "reach guard: two card types in the graveyards give the CDA 2/3"
    );

    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(goyf)
        .resolve();
    flush_layers(&mut runner);
    assert_eq!(
        recorded_set_base_power(runner.state(), goyf),
        Some(3),
        "reach guard: Teyo really froze toughness 3 as the base power"
    );

    runner.cast(bolt).target_object(goyf).resolve();
    // CR 704.5g: lethal damage destroys the creature as a state-based action.
    check_state_based_actions(runner.state_mut(), &mut Vec::new());
    assert_eq!(
        runner.state().objects[&goyf].zone,
        Zone::Graveyard,
        "reach guard: the creature really died before the return"
    );

    assert_eq!(
        runner.state().objects[&zombify].zone,
        Zone::Hand,
        "reach guard: the printed reanimation spell is in hand, not pre-applied"
    );
    perf_counters::reset();
    runner.cast(zombify).target_object(goyf).resolve();
    engine::game::layers::flush_layers(runner.state_mut());
    assert_eq!(
        runner.state().objects[&zombify].zone,
        Zone::Graveyard,
        "reach guard: Zombify really was cast and resolved"
    );
    let perf = perf_counters::snapshot();
    assert_eq!(
        perf.layers_incremental, 0,
        "a CDA entrant cannot settle through the incremental flush"
    );
    assert!(
        perf.layers_full_eval > 0,
        "the reanimation entry must settle a full layer pass"
    );

    flush_layers(&mut runner);
    let entered = snapshot(runner.state(), goyf);
    assert_eq!(
        runner.state().objects[&goyf].zone,
        Zone::Battlefield,
        "Zombify must return the card to the battlefield"
    );
    assert_eq!(entered.base_power, Some(3));
    assert_eq!(
        entered.power,
        Some(3),
        "live power must be the frozen set (after Zombify the CDA's own count is \
         also 3, so the base_power assertion above is what pins the replay)"
    );
    let toughness_now = goyf_toughness_from_graveyards(runner.state());
    assert_eq!(
        toughness_now, 4,
        "reach guard: the resolved Zombify adds a sorcery to the graveyards, so \
         the CDA counts creature + instant + sorcery"
    );
    assert_eq!(
        entered.toughness,
        Some(toughness_now),
        "CR 604.3: the live toughness is 1 + the distinct card types in all graveyards"
    );
    assert_eq!(entered.mods, 2);
    assert_eq!(recorded_set_base_power(runner.state(), goyf), Some(3));

    let state = runner.state().clone();
    let restored = restore(&state, &db);
    assert_eq!(restored.objects[&goyf].zone, Zone::Battlefield);
    let card = snapshot(&restored, goyf);
    assert_eq!(card.base_power, Some(3));
    assert_eq!(
        card.power,
        Some(3),
        "the restore must keep the live power at the recorded set"
    );
    assert_eq!(
        goyf_toughness_from_graveyards(&restored),
        4,
        "reach guard: the restore keeps the same three card types in the graveyards"
    );
    assert_eq!(
        card.toughness,
        Some(goyf_toughness_from_graveyards(&restored)),
        "the restore must reproduce the CDA toughness derived from the graveyard contents"
    );
    assert_eq!(card.mods, 2);
    assert_eq!(recorded_set_base_power(&restored, goyf), Some(3));

    let second = restore(&restored, &db);
    assert_eq!(snapshot(&second, goyf), card);
}

/// Isolated unit-style transform/restore probe using the printed Cathar faces.
/// It forces day/night and invokes the swap directly (CR 701.27a + CR 702.145b);
/// it does not witness natural day/night transitions.
///
/// The second edit is applied while the front face is stashed, so the
/// apply-time stash patch must install it on the hidden Brutal Cathar as well;
/// the front then carries both base-power sets (0 then 3) and the granted
/// self-static. Discriminating: without the transform replay the Brute is the
/// printed 3/3; without the rehydrate/scratch replay the restored transformed
/// object loses the set; without the apply-time stash patch the front returns
/// with only the first set (base 0, live 0/2).
#[test]
fn isolated_brutal_cathar_transform_restore_and_second_edit() {
    let db = card_db_with_layouts(
        &[baffling_defenses_face(), teyo_agis_adept_face()],
        &[("Brutal Cathar", "transform")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let cathar = scenario.add_real_card(P0, "Brutal Cathar", Zone::Battlefield, &db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P1, "Baffling Defenses", Zone::Hand, &db);
    let mut p1_pool = mana(ManaType::White, 1);
    p1_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P1, p1_pool);

    let mut runner = scenario.build();
    assert_eq!(runner.state().objects[&cathar].name, "Brutal Cathar");
    pass_to_p1(&mut runner);
    runner.cast(baffling).target_object(cathar).resolve();
    flush_layers(&mut runner);
    let front = snapshot(runner.state(), cathar);
    assert_eq!(
        (
            front.base_power,
            front.base_toughness,
            front.power,
            front.toughness
        ),
        (Some(0), Some(2), Some(0), Some(2))
    );
    assert_eq!(front.mods, 1);

    runner.state_mut().day_night = Some(DayNight::Day);
    transform_permanent_with_cause(
        runner.state_mut(),
        cathar,
        TransformCause::DayNightDesignation,
        &mut Vec::new(),
    )
    .expect("the daybound permanent must transform into its nightbound face");
    runner.state_mut().day_night = Some(DayNight::Night);
    flush_layers(&mut runner);

    let pre = snapshot(runner.state(), cathar);
    let transformed = &runner.state().objects[&cathar];
    assert_eq!(transformed.name, "Moonrage Brute");
    assert!(transformed.transformed);
    assert_eq!(
        (pre.base_power, pre.base_toughness, pre.power, pre.toughness),
        (Some(0), Some(3), Some(0), Some(3)),
        "the printed 3/3 back face keeps the replayed set"
    );
    assert_eq!(pre.mods, 1);

    let state = runner.state().clone();
    let restored = restore(&state, &db);
    assert_eq!(snapshot(&restored, cathar), pre);
    let restored_obj = &restored.objects[&cathar];
    assert_eq!(restored_obj.name, "Moonrage Brute");
    assert!(restored_obj.transformed);
    assert_eq!(
        restored_obj
            .back_face
            .as_ref()
            .expect("the front face is stashed while transformed")
            .power,
        Some(0),
        "the stashed Brutal Cathar carries the recorded edit"
    );

    let mut runner = GameRunner::from_state(restored);
    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(cathar)
        .resolve();
    flush_layers(&mut runner);

    let second = snapshot(runner.state(), cathar);
    assert_eq!(
        (second.base_power, second.power),
        (Some(3), Some(3)),
        "Teyo freezes the Brute's toughness (3) as the target's base power"
    );
    assert_eq!(
        (second.base_toughness, second.toughness),
        (Some(3), Some(3))
    );
    assert_eq!(
        second.mods, 3,
        "Baffling, Teyo's set and Teyo's sibling grant"
    );
    assert_eq!(attack_static_counts(runner.state(), cathar), (1, 1));

    runner.state_mut().day_night = Some(DayNight::Day);
    transform_permanent_with_cause(
        runner.state_mut(),
        cathar,
        TransformCause::DayNightDesignation,
        &mut Vec::new(),
    )
    .expect("the nightbound permanent must transform back into its daybound face");
    flush_layers(&mut runner);

    let front = &runner.state().objects[&cathar];
    assert_eq!(front.name, "Brutal Cathar");
    assert!(!front.transformed);
    let post = snapshot(runner.state(), cathar);
    assert_eq!(
        (post.base_power, post.power),
        (Some(3), Some(3)),
        "the returned front carries both base-power sets (0 then 3)"
    );
    assert_eq!((post.base_toughness, post.toughness), (Some(2), Some(2)));
    assert_eq!(post.mods, 3);
    assert_eq!(
        attack_static_counts(runner.state(), cathar),
        (1, 1),
        "Teyo's sibling grant is in the stash the transform turns up"
    );
}

/// Isolated unit-style journal probe; its forced transform is not a natural
/// day/night gameplay witness.
///
/// Journal replay: the transform is recorded as an exact resolved command and
/// re-applying it with `apply_resolved_transform` rebuilds the same face, live
/// and base P/T, and the recorded edit exactly once (CR 701.27a; the journal is
/// the engine's resolved rules journal, with no CR entry).
///
/// Discriminating: removing the printed-incoming replay in
/// `swap_object_faces_replaying_printed_incoming` makes the journal-built state
/// the printed 3/3 with no set applied; a list replay that appends instead of
/// installing once leaves two base-power sets.
///
/// The comparison is also anchored absolutely, not only by `original` vs
/// `replayed`: both the live transform and the journal replay must read base
/// power 0 and live power 0 against the printed back face's 3. A replay removed
/// from the engine changes `original` and the replay alike, so the relative
/// assertions alone would still agree; the absolute values pin which state the
/// replay produced.
#[test]
fn isolated_transform_journal_replay_is_deterministic() {
    let db = card_db_with_layouts(
        &[baffling_defenses_face()],
        &[("Brutal Cathar", "transform")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let cathar = scenario.add_real_card(P0, "Brutal Cathar", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P1, "Baffling Defenses", Zone::Hand, &db);
    let mut p1_pool = mana(ManaType::White, 1);
    p1_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P1, p1_pool);

    let mut runner = scenario.build();
    pass_to_p1(&mut runner);
    runner.cast(baffling).target_object(cathar).resolve();
    flush_layers(&mut runner);

    let pre_transform = runner.state().clone();
    transform_permanent_with_cause(
        runner.state_mut(),
        cathar,
        TransformCause::DayNightDesignation,
        &mut Vec::new(),
    )
    .expect("the daybound permanent must transform");
    flush_layers(&mut runner);
    let printed_brute_power = printed_power(&db, "Moonrage Brute");
    assert_eq!(
        printed_brute_power, 3,
        "reach control: the database's printed Moonrage Brute is 3/3"
    );
    let original = runner.state().objects[&cathar].clone();
    assert_eq!(original.name, "Moonrage Brute");
    assert_eq!(
        original.base_power,
        Some(0),
        "the live transform must carry the recorded set on the printed back face"
    );
    assert_eq!(
        original.power,
        Some(0),
        "layer 7b must read the recorded set as the live power"
    );
    assert_ne!(
        original.power,
        Some(printed_brute_power),
        "absolute anchor: the recorded set is not the printed back-face power"
    );
    assert_eq!(
        original
            .perpetual_mods
            .iter()
            .filter(|modification| matches!(
                modification,
                PerpetualModification::SetBaseStats {
                    power: Some(_),
                    toughness: None,
                }
            ))
            .count(),
        1,
        "the original carries exactly one power-only set"
    );
    assert_eq!(
        set_base_power(runner.state(), cathar),
        Some(0),
        "the original's sole recorded edit sets only base power to 0"
    );

    let command = runner
        .state()
        .resolved_rules_journal
        .entries()
        .iter()
        .rev()
        .filter_map(|entry| entry.command.clone())
        .find_map(|command| {
            let ResolvedRulesCommand::ObjectTransform(command) = command else {
                return None;
            };
            (command.object.object_id == cathar).then_some(command)
        })
        .expect("reach guard: the transform is journaled as a resolved command");
    assert!(
        !command.expected_old_transformed && command.resulting_transformed,
        "the recorded transition is front face -> back face"
    );

    let mut replay = pre_transform;
    apply_resolved_transform(&mut replay, &command)
        .expect("the recorded transform replays against its captured predecessor");
    replay.layers_dirty.mark_full();
    evaluate_layers(&mut replay);
    let replayed = &replay.objects[&cathar];

    assert_eq!(replayed.name, original.name);
    assert_eq!(replayed.transformed, original.transformed);
    assert_eq!(
        replayed.base_power,
        Some(0),
        "the replayed back face must carry the recorded set, not the printed 3"
    );
    assert_eq!(
        replayed.power,
        Some(0),
        "the replayed live power must read the recorded set"
    );
    assert_ne!(
        replayed.power,
        Some(printed_brute_power),
        "absolute anchor: without the transform replay the printed 3 comes back"
    );
    assert_eq!(
        (replayed.base_power, replayed.power, replayed.toughness),
        (original.base_power, original.power, original.toughness),
        "replay must reproduce the base and live body"
    );
    assert_eq!(
        replayed.perpetual_mods, original.perpetual_mods,
        "replay must not append a second recorded edit"
    );
    assert_eq!(
        replayed
            .perpetual_mods
            .iter()
            .filter(|modification| matches!(
                modification,
                PerpetualModification::SetBaseStats {
                    power: Some(_),
                    toughness: None,
                }
            ))
            .count(),
        1,
        "exactly one replayed power-only set"
    );
    assert_eq!(set_base_power(&replay, cathar), Some(0));
}

/// Disturb cast: a card carrying Baffling Defenses' base-power set to 0 while it
/// was a creature on the battlefield is cast from the graveyard transformed
/// (CR 702.146a + CR 712.8c). The cast-time face swap installs the printed
/// Luminous Phantom 1/1 (CR 712.8c), so the recorded set must be replayed onto
/// that face; a persisted restore must agree with the live permanent (CR 712.8e).
///
/// Discriminating: without the `Disturb | MoreThanMeetsTheEye` cast-swap replay
/// the live back face keeps the printed power 1, so `(base_power, power)` is
/// `(1, 1)` and the absolute assertions fail. Deleting only the restore-side
/// replay makes the restored value disagree with the live one.
#[test]
fn disturb_cast_replays_recorded_set_base_power() {
    let db = card_db_with_layouts(
        &[baffling_defenses_face()],
        &[("Lunarch Veteran", "transform")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let veteran = scenario.add_real_card(P0, "Lunarch Veteran", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, &db);
    // Baffling Defenses {1}{W}, Lightning Bolt {R} and Disturb {1}{W} are all
    // paid from this one pool; the spare red keeps Bolt fundable even when
    // Baffling Defenses' generic half is paid with a red unit.
    let mut pool = mana(ManaType::White, 4);
    pool.extend(mana(ManaType::Red, 2));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(veteran).resolve();
    flush_layers(&mut runner);
    assert_eq!(
        snapshot(runner.state(), veteran).base_power,
        Some(0),
        "reach guard: Baffling Defenses recorded a base-power set to 0"
    );

    runner.cast(bolt).target_object(veteran).resolve();
    check_state_based_actions(runner.state_mut(), &mut Vec::new());

    let dead = &runner.state().objects[&veteran];
    assert_eq!(
        dead.zone,
        Zone::Graveyard,
        "the 3 damage must kill the 0/1 Lunarch Veteran"
    );
    assert_eq!(
        dead.base_power,
        Some(0),
        "the frozen set follows the card into the graveyard"
    );
    assert_eq!(recorded_set_base_power(runner.state(), veteran), Some(0));

    let printed_front_power = printed_power(&db, "Lunarch Veteran");
    let printed_back_power = printed_power(&db, "Luminous Phantom");
    assert_eq!(
        printed_front_power, 1,
        "reach control: the front face is 1/1"
    );
    assert_eq!(
        printed_back_power, 1,
        "reach control: the printed back face is a 1/1"
    );

    runner
        .cast(veteran)
        .casting_variant(CastingVariant::Disturb)
        .resolve();
    flush_layers(&mut runner);

    let live = snapshot(runner.state(), veteran);
    let permanent = &runner.state().objects[&veteran];
    assert_eq!(
        (permanent.zone, permanent.name.as_str()),
        (Zone::Battlefield, "Luminous Phantom"),
        "the disturb cast resolves with the back face up"
    );
    assert_eq!(
        (live.base_power, live.power),
        (Some(0), Some(0)),
        "the cast swap must replay the recorded set onto the printed 1/1"
    );
    assert_eq!(
        (live.base_toughness, live.toughness),
        (Some(1), Some(1)),
        "the recorded set touches only power"
    );
    assert_eq!(live.mods, 1, "replay must not append another recording");
    assert_ne!(
        live.power,
        Some(printed_back_power),
        "absolute anchor: the live power is the recorded 0, not the printed 1"
    );
    assert_eq!(recorded_set_base_power(runner.state(), veteran), Some(0));

    let state = runner.state().clone();
    let restored = restore(&state, &db);
    assert_eq!(
        snapshot(&restored, veteran),
        live,
        "live and restored back face must carry the same recorded set"
    );
    assert_eq!(restored.objects[&veteran].name, "Luminous Phantom");
    assert_eq!(restored.objects[&veteran].base_power, Some(0));

    let second = restore(&restored, &db);
    assert_eq!(
        snapshot(&second, veteran),
        snapshot(&restored, veteran),
        "a second restore must not append a second base-power set"
    );
}

fn assert_back_face_spell(state: &GameState, card: ObjectId, name: &str) {
    let spell = &state.objects[&card];
    assert_eq!((spell.zone, spell.name.as_str()), (Zone::Stack, name));
    assert!(
        spell.modal_back_face,
        "the alternative face must be showing"
    );
    assert!(stack_casting_variant(state, card).is_some());
}

fn assert_swapped_face_in_hand<'a>(
    state: &'a GameState,
    card: ObjectId,
    front: &str,
    back: &str,
    layout: LayoutKind,
) -> &'a BackFaceData {
    let object = &state.objects[&card];
    assert_eq!((object.zone, object.name.as_str()), (Zone::Hand, front));
    assert!(!object.modal_back_face);
    let stash = object
        .back_face
        .as_ref()
        .expect("the other half is stashed");
    assert_eq!(stash.name, back);
    assert_eq!(stash.layout_kind, Some(layout));
    assert!(stash.is_swap_snapshot, "Remand must stash the cast face");
    stash
}

fn assert_lisette_spell(
    state: &GameState,
    card: ObjectId,
    (base_power, power, toughness): (i32, i32, i32),
    mods: usize,
    statics: (usize, usize),
) {
    assert_back_face_spell(state, card, LISETTE);
    assert_eq!(state.stack.last().map(|entry| entry.controller), Some(P0));
    assert_eq!(
        stack_casting_variant(state, card),
        Some(CastingVariant::Normal)
    );
    assert_eq!(state.objects[&card].cast_origin_zone(), Some(Zone::Hand));
    let spell = &state.objects[&card];
    assert_eq!(
        (spell.base_power, spell.power, spell.toughness),
        (Some(base_power), Some(power), Some(toughness))
    );
    assert_eq!(spell.perpetual_mods.len(), mods);
    assert_eq!(attack_static_counts(state, card), statics);
}

fn choose_perpetual_hand_card(runner: &mut GameRunner, source: ObjectId, card: ObjectId) {
    assert!(
        matches!(
            &runner.state().waiting_for,
            WaitingFor::ChooseFromZoneChoice { player, cards, count: 1, source_id, .. }
                if *player == P0 && *source_id == source && cards.contains(&card)
        ),
        "the resolving ability must offer the card in hand, got {:?}",
        runner.state().waiting_for
    );
    runner
        .act(GameAction::SelectCards { cards: vec![card] })
        .expect("the perpetual edit must accept the chosen card");
    runner.advance_until_stack_empty();
    assert!(runner.state().stack.is_empty());
}

fn assert_p1_response_window(runner: &GameRunner, scolding: ObjectId, target: ObjectId) {
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player } if player == P1
    ));
    let card = &runner.state().objects[&scolding];
    assert_eq!((card.zone, card.owner), (Zone::Hand, P1));
    assert_eq!(runner.state().objects[&target].zone, Zone::Stack);
}

fn assert_stern_scolding_rejected(runner: &mut GameRunner, scolding: ObjectId, target: ObjectId) {
    assert_p1_response_window(runner, scolding, target);
    assert!(!can_cast_object_now(runner.state(), P1, scolding));
    assert!(runner
        .cast(scolding)
        .target_object(target)
        .try_resolve()
        .is_err());
    assert_p1_response_window(runner, scolding, target);
}

fn resolve_stern_scolding(runner: &mut GameRunner, scolding: ObjectId, target: ObjectId) {
    assert_p1_response_window(runner, scolding, target);
    assert!(can_cast_object_now(runner.state(), P1, scolding));
    let cast = runner.cast(scolding).target_object(target).commit();
    let top = cast.state().stack.last().expect("Scolding is on the stack");
    assert_eq!((top.id, top.controller), (scolding, P1));
    assert_eq!(
        top.ability()
            .expect("Scolding's counter effect")
            .live_object_targets(cast.state()),
        [TargetRef::Object(target)]
    );
    let outcome = cast.resolve();
    outcome.assert_zone(&[scolding, target], Zone::Graveyard);
    assert!(outcome.events().iter().any(|event| matches!(
        event,
        GameEvent::SpellCountered { object_id, countered_by, countered_by_controller }
            if (*object_id, *countered_by, *countered_by_controller) == (target, scolding, P1)
    )));
    assert_priority(runner, P0);
}

/// CR 712.11b: Lisette is the elected face. Baffling Defenses makes the
/// printed 4/4 a legal Scolding target in the live and saved priority window.
#[test]
fn perpetual_lisette_allows_stern_scolding_live_and_restored() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let valentin = scenario.add_real_card(P0, VALENTIN, Zone::Battlefield, db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, db);
    let scolding = scenario.add_real_card(P1, "Stern Scolding", Zone::Hand, db);
    let mut pool = mana(ManaType::Colorless, 3);
    pool.extend(mana(ManaType::White, 1));
    pool.extend(mana(ManaType::Green, 2));
    scenario.with_mana_pool(P0, pool);
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 2));
    let initial = scenario.build();
    assert!(!initial.state().objects[&valentin].has_unimplemented_mechanics());

    for edited in [false, true] {
        let mut runner = GameRunner::from_state(initial.state().clone());
        if edited {
            runner.cast(baffling).target_object(valentin).resolve();
            assert_eq!(set_base_power(runner.state(), valentin), Some(0));
        }
        pass_to_p1(&mut runner);
        runner.cast(unsummon).target_object(valentin).resolve();
        let card = &runner.state().objects[&valentin];
        assert_eq!((card.zone, card.name.as_str()), (Zone::Hand, VALENTIN));
        let back = card.back_face.as_ref().expect("printed Lisette face");
        assert_eq!(back.name, LISETTE);
        assert_eq!((back.power, back.toughness), (Some(4), Some(4)));
        assert!(!back.is_swap_snapshot);

        runner.cast(valentin).modal_face(true).commit();
        pass_to_p1(&mut runner);
        assert!(!runner.state().objects[&valentin].has_unimplemented_mechanics());
        if !edited {
            assert_lisette_spell(runner.state(), valentin, (4, 4, 4), 0, (0, 0));
            assert_stern_scolding_rejected(&mut runner, scolding, valentin);
            runner.advance_until_stack_empty();
            assert_priority(&runner, P0);
            assert_printed_body(runner.state(), valentin, Zone::Battlefield, LISETTE, (4, 4));
            continue;
        }

        for mut branch in live_and_wire_branches(runner.state(), db) {
            assert_lisette_spell(branch.state(), valentin, (0, 0, 4), 1, (0, 0));
            resolve_stern_scolding(&mut branch, scolding, valentin);
            assert_printed_body(branch.state(), valentin, Zone::Graveyard, VALENTIN, (0, 1));
            assert_eq!(set_base_power(branch.state(), valentin), Some(0));
        }
    }
}

/// Veteran Charger's delta makes Valentin a 3/3 before Teyo freezes its power
/// at 3. Remand then leaves Lisette's already edited face stashed in hand.
fn remanded_lisette() -> (GameRunner, ObjectId, ObjectId) {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let valentin = scenario.add_real_card(P0, VALENTIN, Zone::Hand, db);
    let charger = scenario.add_real_card(P0, "Veteran Charger", Zone::Hand, db);
    let second_charger = scenario.add_real_card(P0, "Veteran Charger", Zone::Hand, db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, db);
    let remand = scenario.add_real_card(P1, "Remand", Zone::Hand, db);
    let drawn = scenario.add_real_card(P1, "Grizzly Bears", Zone::Library, db);
    // Both Charger casts, Valentin, and two casts of Lisette.
    let mut pool = mana(ManaType::Colorless, 8);
    pool.extend(mana(ManaType::Green, 6));
    pool.extend(mana(ManaType::Black, 1));
    scenario.with_mana_pool(P0, pool);
    let mut response_pool = mana(ManaType::Colorless, 1);
    response_pool.extend(mana(ManaType::Blue, 2));
    scenario.with_mana_pool(P1, response_pool);

    let mut runner = scenario.build();
    runner.cast(charger).resolve();
    choose_perpetual_hand_card(&mut runner, charger, valentin);
    assert!(matches!(
        runner.state().objects[&valentin].perpetual_mods.as_slice(),
        [PerpetualModification::ModifyPowerToughness {
            power: QuantityExpr::Fixed { value: 2 },
            toughness: QuantityExpr::Fixed { value: 2 },
            ..
        }]
    ));

    runner.cast(valentin).modal_face(false).resolve();
    assert_printed_body(
        runner.state(),
        valentin,
        Zone::Battlefield,
        VALENTIN,
        (3, 3),
    );
    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(valentin)
        .resolve();
    assert_eq!(recorded_set_base_power(runner.state(), valentin), Some(3));
    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(valentin).resolve();
    assert_eq!(runner.state().objects[&valentin].zone, Zone::Hand);

    runner.cast(valentin).modal_face(true).commit();
    pass_to_p1(&mut runner);
    assert_lisette_spell(runner.state(), valentin, (3, 3, 6), 3, (1, 1));
    runner.cast(remand).target_object(valentin).resolve();
    assert_priority(&runner, P0);
    assert_eq!(runner.state().objects[&drawn].zone, Zone::Hand);
    assert_swapped_face_in_hand(
        runner.state(),
        valentin,
        VALENTIN,
        LISETTE,
        LayoutKind::Modal,
    );

    (runner, valentin, second_charger)
}

#[test]
fn remanded_lisette_recast_does_not_double_apply() {
    let (mut runner, valentin, _) = remanded_lisette();
    runner.cast(valentin).modal_face(true).commit();
    assert_lisette_spell(runner.state(), valentin, (3, 3, 6), 3, (1, 1));
}

#[test]
fn remanded_lisette_recast_keeps_new_hand_edit_once() {
    let (mut runner, valentin, charger) = remanded_lisette();
    runner.cast(charger).resolve();
    choose_perpetual_hand_card(&mut runner, charger, valentin);
    assert_eq!(runner.state().objects[&valentin].perpetual_mods.len(), 4);

    runner.cast(valentin).modal_face(true).commit();
    assert_lisette_spell(runner.state(), valentin, (5, 5, 8), 4, (1, 1));
}

#[test]
fn remanded_lisette_recast_after_hand_restore_keeps_edits_once() {
    let (runner, valentin, _) = remanded_lisette();
    let db = shared_card_db().expect("the integration fixture must load");
    let mut restored = GameRunner::from_state(restore_wire_finalized(
        PersistedGameState::capture(runner.state().clone()),
        db,
    ));
    assert_priority(&restored, P0);
    assert_swapped_face_in_hand(
        restored.state(),
        valentin,
        VALENTIN,
        LISETTE,
        LayoutKind::Modal,
    );
    restored.cast(valentin).modal_face(true).commit();
    assert_lisette_spell(restored.state(), valentin, (3, 3, 6), 3, (1, 1));
}

fn assert_reduced_death_cast(runner: &mut GameRunner, split: ObjectId, bears: ObjectId) {
    // CR 601.2f: the printed {1}{B} cost cannot be paid from this pool unless
    // Death's own reduction survived. Life's {G} is also unpayable.
    let pool = &runner.state().players[0].mana_pool;
    assert_eq!((pool.total(), pool.count_color(ManaType::Black)), (1, 1));
    runner
        .cast(split)
        .modal_face(true)
        .target_object(bears)
        .commit();
    assert_back_face_spell(runner.state(), split, "Death");
    assert!(runner.state().players[0].mana_pool.is_empty());
    let spell = &runner.state().objects[&split];
    assert_eq!(spell.perpetual_mods.len(), 1);
    let live = spell
        .static_definitions
        .iter_all()
        .filter(|def| matches!(def.mode, StaticMode::ModifyCost { .. }))
        .count();
    let base = spell
        .base_static_definitions
        .iter()
        .filter(|def| matches!(def.mode, StaticMode::ModifyCost { .. }))
        .count();
    assert_eq!((live, base), (1, 1));
}

/// CR 709.3b: Only Death's characteristics exist on the stack. The edit made
/// while Life is showing in hand must reach the stashed Death exactly once.
#[test]
fn remanded_death_recast_keeps_one_cost_reduction_live_and_restored() {
    let db = card_db_with_layouts(
        &[bloodsprout_talisman_face(), extra_fixture_face("Remand")],
        &[("Life", "split")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let split = scenario.add_real_card(P0, "Life", Zone::Hand, &db);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Graveyard, &db);
    let talisman = scenario.add_real_card(P0, "Bloodsprout Talisman", Zone::Battlefield, &db);
    let remand = scenario.add_real_card(P1, "Remand", Zone::Hand, &db);
    let drawn = scenario.add_real_card(P1, "Grizzly Bears", Zone::Library, &db);
    scenario.with_mana_pool(P0, mana(ManaType::Black, 3));
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 2));

    let mut runner = scenario.build();
    // The pre-existing Talisman has already untapped since it entered.
    runner
        .state_mut()
        .objects
        .get_mut(&talisman)
        .unwrap()
        .tapped = false;
    runner
        .cast(split)
        .modal_face(true)
        .target_object(bears)
        .commit();
    assert_back_face_spell(runner.state(), split, "Death");
    assert!(runner.state().objects[&split].perpetual_mods.is_empty());
    pass_to_p1(&mut runner);
    runner.cast(remand).target_object(split).resolve();
    assert!(runner.state().stack.is_empty());
    assert_eq!(runner.state().objects[&bears].zone, Zone::Graveyard);
    assert_eq!(runner.state().objects[&drawn].zone, Zone::Hand);
    assert_swapped_face_in_hand(runner.state(), split, "Life", "Death", LayoutKind::Split);

    let life = runner.state().players[0].life;
    let ability = runner.state().objects[&talisman]
        .abilities
        .iter()
        .position(|ability| ability.cost.is_some())
        .expect("Bloodsprout Talisman must have its printed activated ability");
    runner.activate(talisman, ability).resolve();
    choose_perpetual_hand_card(&mut runner, talisman, split);
    assert!(runner.state().objects[&talisman].tapped);
    assert_eq!(runner.state().players[0].life, life - 1);
    assert_eq!(runner.state().objects[&split].perpetual_mods.len(), 1);
    let stash =
        assert_swapped_face_in_hand(runner.state(), split, "Life", "Death", LayoutKind::Split);
    assert_eq!(
        stash
            .static_definitions
            .iter_all()
            .filter(|def| matches!(def.mode, StaticMode::ModifyCost { .. }))
            .count(),
        1
    );

    let saved = runner.state().clone();
    assert_reduced_death_cast(&mut runner, split, bears);
    let mut restored = GameRunner::from_state(restore(&saved, &db));
    assert_swapped_face_in_hand(restored.state(), split, "Life", "Death", LayoutKind::Split);
    assert_reduced_death_cast(&mut restored, split, bears);
}

/// Prepare: the exile copy of a prepared permanent's prepare spell has only
/// that spell's characteristics (CR 722.3c), so it must not inherit the donor's
/// recorded perpetual edit, while the donor keeps its base 0 across a restore.
/// Paradox Shaper's prepare spell is the printed sorcery Omit Variables (no
/// P/T); the copy is created through the production `prepare_object` authority.
///
/// Discriminating: reverting the `strip_non_copiable_state` clear leaves the
/// donor's base-power set to 0 on the copy (`perpetual_mods` non-empty).
#[test]
fn prepare_copy_does_not_inherit_mods() {
    let db = card_db_with_layouts(
        &[baffling_defenses_face()],
        &[("Paradox Shaper", "prepare")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let shaper = scenario.add_real_card(P0, "Paradox Shaper", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P1, "Baffling Defenses", Zone::Hand, &db);
    let mut p1_pool = mana(ManaType::White, 1);
    p1_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P1, p1_pool);

    let mut runner = scenario.build();
    pass_to_p1(&mut runner);
    runner.cast(baffling).target_object(shaper).resolve();
    flush_layers(&mut runner);

    let pre = snapshot(runner.state(), shaper);
    assert_eq!((pre.base_power, pre.power), (Some(0), Some(0)));
    assert_eq!(pre.mods, 1);

    prepare_object(runner.state_mut(), shaper, &mut Vec::new());
    flush_layers(&mut runner);
    assert!(
        runner.state().objects[&shaper].prepared.is_some(),
        "reach guard: the Shaper really became prepared"
    );

    let copy = &runner.state().objects[&prepared_copy_id(runner.state(), shaper)];
    assert_eq!(copy.zone, Zone::Exile);
    assert_eq!(copy.name, "Omit Variables");
    assert!(
        copy.perpetual_mods.is_empty(),
        "CR 722.3c: the prepare-spell copy has only its own characteristics"
    );
    assert_eq!(
        (copy.power, copy.toughness),
        (None, None),
        "the prepare spell has no printed power or toughness"
    );
    let donor = &runner.state().objects[&shaper];
    assert_eq!(donor.base_power, Some(0));
    assert_eq!(donor.perpetual_mods.len(), 1);

    let restored = restore(&runner.state().clone(), &db);
    let restored_copy = prepared_copy_id(&restored, shaper);
    let copy = &restored.objects[&restored_copy];
    assert_eq!(copy.zone, Zone::Exile);
    assert_eq!(copy.name, "Omit Variables");
    assert!(copy.perpetual_mods.is_empty());
    assert_eq!((copy.power, copy.toughness), (None, None));
    let donor = &restored.objects[&shaper];
    assert_eq!(donor.base_power, Some(0));
    assert_eq!(donor.perpetual_mods.len(), 1);
}

/// Adventure face gate: an edit recorded on the creature card is not applied to
/// its Adventure spell half. Bonecrusher Giant really takes Baffling Defenses'
/// base-power set to 0 on the battlefield, is really bounced by Unsummon, and is
/// then really cast as Stomp (CR 715.3a). The Stomp object on the stack has no
/// printed P/T and no Creature type (CR 715.3b), so the spell face must keep
/// `None` base P/T while the recorded edit stays in `perpetual_mods`.
///
/// The installer's P/T eligibility check (CR 208.3 / CR 208.3a) also keeps
/// these P/T values unset. These pins do not distinguish removal of the
/// Adventure face gate; a non-P/T edit would be needed to isolate that gate.
#[test]
fn adventure_stomp_restore_does_not_modify_spell_face() {
    let db = card_db_with_layouts(
        &[baffling_defenses_face(), extra_fixture_face("Unsummon")],
        &[("Bonecrusher Giant", "adventure")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let giant = scenario.add_real_card(P0, "Bonecrusher Giant", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, &db);
    let mut p0_pool = mana(ManaType::White, 1);
    p0_pool.extend(mana(ManaType::Colorless, 2));
    p0_pool.extend(mana(ManaType::Red, 1));
    scenario.with_mana_pool(P0, p0_pool);
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 1));

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(giant).resolve();
    flush_layers(&mut runner);
    assert_eq!(
        set_base_power(runner.state(), giant),
        Some(0),
        "reach guard: the real cast recorded a base-power set to 0"
    );

    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(giant).resolve();
    assert_eq!(runner.state().objects[&giant].zone, Zone::Hand);
    assert_eq!(
        runner.state().objects[&giant].perpetual_mods.len(),
        1,
        "the recorded edit follows the card to its owner's hand"
    );

    {
        let commit = runner
            .cast(giant)
            .adventure_face(false)
            .target_player(P1)
            .commit();
        assert_eq!(
            stack_casting_variant(commit.state(), giant),
            Some(CastingVariant::Adventure),
            "reach guard: the cast really took the Adventure spell face"
        );
        let spell = &commit.state().objects[&giant];
        assert_eq!(spell.name, "Stomp");
        assert_eq!(
            (
                spell.base_power,
                spell.base_toughness,
                spell.power,
                spell.toughness
            ),
            (None, None, None, None),
            "the live spell face has no P/T before any restore"
        );
        assert_eq!(set_base_power(commit.state(), giant), Some(0));
    }

    let restored = restore(&runner.state().clone(), &db);
    let spell = &restored.objects[&giant];
    assert_eq!(spell.zone, Zone::Stack);
    assert_eq!(spell.name, "Stomp");
    assert_eq!(
        (spell.base_power, spell.base_toughness),
        (None, None),
        "the Adventure spell face must not receive the recorded base-power set"
    );
    assert_eq!((spell.power, spell.toughness), (None, None));
    assert!(
        !spell.card_types.core_types.contains(&CoreType::Creature),
        "CR 715.3b: the spell has only the Adventure face's types"
    );
    assert!(spell.card_types.core_types.contains(&CoreType::Instant));
    assert_eq!(
        set_base_power(&restored, giant),
        Some(0),
        "the edit stays recorded on the card; only its application is gated"
    );
    assert_eq!(
        stack_casting_variant(&restored, giant),
        Some(CastingVariant::Adventure)
    );
    let second = restore(&restored, &db);
    assert_eq!(
        (
            second.objects[&giant].base_power,
            second.objects[&giant].base_toughness
        ),
        (None, None)
    );

    // CR 715.3d: resolving the Adventure exiles the card instead of putting it
    // into its owner's graveyard, and the card then shows its normal creature
    // face. The restored creature stash must carry the same edit as the live
    // one, so both paths exile a 0-power Giant (the `Single` marker's stash is
    // the in-use creature face, not the spell face).
    runner.advance_until_stack_empty();
    let live_exiled = &runner.state().objects[&giant];
    assert_eq!(
        (live_exiled.zone, live_exiled.name.as_str()),
        (Zone::Exile, "Bonecrusher Giant"),
        "reach guard: the resolved Adventure exiles the card's normal face"
    );
    assert_eq!(
        (live_exiled.base_power, live_exiled.power),
        (Some(0), Some(0)),
        "live: the exiled Giant keeps Baffling Defenses' recorded set"
    );

    let mut restored_runner = GameRunner::from_state(restored);
    restored_runner.advance_until_stack_empty();
    let restored_exiled = &restored_runner.state().objects[&giant];
    assert_eq!(
        (restored_exiled.zone, restored_exiled.name.as_str()),
        (Zone::Exile, "Bonecrusher Giant")
    );
    assert_eq!(
        (
            restored_exiled.base_power,
            restored_exiled.base_toughness,
            restored_exiled.power
        ),
        (
            live_exiled.base_power,
            live_exiled.base_toughness,
            live_exiled.power
        ),
        "a mid-stack restore must resolve Stomp into the same edited Giant"
    );
}

/// MDFC land face gate: a spell//land modal card carrying a recorded base-power
/// set must keep no P/T when played as its land face. The card is the fixture's
/// real Kazandu Mammoth // Kazandu Valley pair: edited on the battlefield by
/// Baffling Defenses, bounced by Unsummon, then played as the land face (the
/// production `PlayLand` route auto-elects the land back face of a
/// creature//land MDFC).
///
/// Shatterskull Smashing // Shatterskull, the Hammer Pass is deliberately not
/// used: its front face is a sorcery, and Baffling Defenses and Teyo both target
/// creatures, so no production path can record a perpetual set on it before the
/// land face is played. Kazandu Mammoth reaches the same
/// `CopiedFaceUp::ModalBack` gate through a real path.
///
/// Discriminating: the installer skips the P/T write because the land face
/// has no base P/T and is not a creature. Dropping that check would leave a
/// stored base-power set on the restored land face.
#[test]
fn mdfc_land_face_restore_has_no_pt() {
    let db = card_db_with_layouts(
        &[baffling_defenses_face(), extra_fixture_face("Unsummon")],
        &[("Kazandu Mammoth", "modal_dfc")],
    );
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let mammoth = scenario.add_real_card(P0, "Kazandu Mammoth", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, &db);
    let mut p0_pool = mana(ManaType::White, 1);
    p0_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, p0_pool);
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 1));

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(mammoth).resolve();
    flush_layers(&mut runner);
    assert_eq!(set_base_power(runner.state(), mammoth), Some(0));

    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(mammoth).resolve();
    assert_eq!(runner.state().objects[&mammoth].zone, Zone::Hand);
    assert_eq!(runner.state().objects[&mammoth].perpetual_mods.len(), 1);

    let card_id = runner.state().objects[&mammoth].card_id;
    runner
        .act(GameAction::PlayLand {
            object_id: mammoth,
            card_id,
        })
        .expect("the modal land face must be playable from hand");
    flush_layers(&mut runner);
    let land = &runner.state().objects[&mammoth];
    assert_eq!(land.zone, Zone::Battlefield);
    assert_eq!(land.name, "Kazandu Valley");
    assert_eq!(
        (land.base_power, land.base_toughness),
        (None, None),
        "reach guard: the land face is installed before the restore"
    );
    assert_eq!(land.perpetual_mods.len(), 1);

    let restored = restore(&runner.state().clone(), &db);
    let land = &restored.objects[&mammoth];
    assert_eq!(land.zone, Zone::Battlefield);
    assert_eq!(land.name, "Kazandu Valley");
    assert_eq!(
        (
            land.base_power,
            land.base_toughness,
            land.power,
            land.toughness
        ),
        (None, None, None, None),
        "the land face must not receive the recorded base-power set"
    );
    assert_eq!(set_base_power(&restored, mammoth), Some(0));
    let second = restore(&restored, &db);
    assert_eq!(
        (
            second.objects[&mammoth].base_power,
            second.objects[&mammoth].power
        ),
        (None, None)
    );
}

/// An edit made before manifesting still overlays the face-down creature
/// without changing the synthetic 2/2 profile (CR 708.2 + CR 613.4b).
#[test]
fn face_down_2_2_profile_is_unchanged_by_recorded_set() {
    let db = card_db(&[
        baffling_defenses_face(),
        extra_fixture_face("Unsummon"),
        extra_fixture_face("Scroll of Fate"),
    ]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    let scroll = scenario.add_real_card(P0, "Scroll of Fate", Zone::Battlefield, &db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, &db);
    let mut p0_pool = mana(ManaType::White, 1);
    p0_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, p0_pool);
    scenario.with_mana_pool(P1, mana(ManaType::Blue, 1));

    let mut runner = scenario.build();
    runner.cast(baffling).target_object(bears).resolve();
    flush_layers(&mut runner);
    assert_eq!(set_base_power(runner.state(), bears), Some(0));

    pass_to_p1(&mut runner);
    runner.cast(unsummon).target_object(bears).resolve();
    assert_eq!(runner.state().objects[&bears].zone, Zone::Hand);
    assert_eq!(runner.state().objects[&bears].perpetual_mods.len(), 1);

    manifest_with_scroll_of_fate(&mut runner, scroll, bears);
    flush_layers(&mut runner);

    let manifested = &runner.state().objects[&bears];
    assert_eq!(manifested.zone, Zone::Battlefield);
    assert!(
        manifested.face_down,
        "reach guard: Scroll of Fate manifested the card face down"
    );
    assert_eq!(
        manifested.perpetual_mods.len(),
        1,
        "the recorded set stays on the card under the face-down profile"
    );
    assert_eq!(set_base_power(runner.state(), bears), Some(0));
    assert_eq!(
        (manifested.base_power, manifested.base_toughness),
        (Some(2), Some(2))
    );
    assert_eq!((manifested.power, manifested.toughness), (Some(0), Some(2)));
}

/// CR 708.2 + CR 730.2e: the layer-7b set can affect the face-up pile
/// without rewriting the face-down survivor's stored manifest profile.
#[test]
fn perpetual_base_set_does_not_write_buried_manifest_profile() {
    let db = shared_card_db().expect("the integration fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let scroll = scenario.add_real_card(P0, "Scroll of Fate", Zone::Battlefield, db);
    let stone = scenario.add_real_card(P0, "Mind Stone", Zone::Hand, db);
    let guest = scenario.add_real_card(P0, PARCELBEAST, Zone::Hand, db);
    let baffling = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, db);
    let mut pool = mana(ManaType::Green, 1);
    pool.extend(mana(ManaType::Blue, 1));
    pool.extend(mana(ManaType::White, 1));
    pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, pool);
    let mut runner = scenario.build();
    manifest_with_scroll_of_fate(&mut runner, scroll, stone);
    commit_parcelbeast(&mut runner, guest, stone);
    choose_parcelbeast_side(&mut runner, guest, stone, MergeSide::Top);
    runner.cast(baffling).target_object(stone).resolve();
    assert_eq!(set_base_power(runner.state(), stone), Some(0));
    let survivor = &runner.state().objects[&stone];
    assert!(!survivor.face_down && survivor.is_face_down_component());
    assert_eq!((survivor.power, survivor.toughness), (Some(0), Some(4)));
    assert_eq!(
        (survivor.base_power, survivor.base_toughness),
        (Some(2), Some(2))
    );
    let stash = survivor
        .back_face
        .as_ref()
        .expect("the manifested card is stashed");
    assert_eq!(stash.name, "Mind Stone");
    assert_eq!((stash.power, stash.toughness), (None, None));
}

/// CR 701.62a + CR 701.40b: an edit made while manifested changes the creature
/// at 7b and patches its concealed own face, not the synthetic 2/2 baseline.
#[test]
fn perpetual_manifest_and_phase_in_rederive_set() {
    let db = card_db(&[
        extra_fixture_face("Baffling Defenses"),
        extra_fixture_face("Manifest Dread"),
        extra_fixture_face("Mind Stone"),
        extra_fixture_face("Slip Out the Back"),
        extra_fixture_face("Unsummon"),
    ]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let manifest = scenario.add_real_card(P0, "Manifest Dread", Zone::Hand, &db);
    let edit = scenario.add_real_card(P0, "Baffling Defenses", Zone::Hand, &db);
    let slip = scenario.add_real_card(P0, "Slip Out the Back", Zone::Hand, &db);
    let bounce = scenario.add_real_card(P0, "Unsummon", Zone::Hand, &db);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Library, &db);
    let stone = scenario.add_real_card(P0, "Mind Stone", Zone::Library, &db);
    scenario.add_real_card(P0, "Grizzly Bears", Zone::Library, &db);
    scenario.add_real_card(P1, "Grizzly Bears", Zone::Library, &db);
    let control = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, &db);
    let mut pool = mana(ManaType::Green, 2);
    pool.extend(mana(ManaType::White, 1));
    pool.extend(mana(ManaType::Blue, 1));
    pool.extend(mana(ManaType::Colorless, 3));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    runner.cast(manifest).resolve();
    let WaitingFor::ManifestDreadChoice {
        player,
        cards,
        source_id,
    } = &runner.state().waiting_for
    else {
        panic!("Manifest Dread must offer a card to manifest");
    };
    assert_eq!(*player, P0);
    assert_eq!(*source_id, manifest);
    assert_eq!(cards.as_slice(), &[bear, stone]);
    let manifest_then_edit = |branch: &mut GameRunner, chosen, other| {
        branch
            .act(GameAction::SelectCards {
                cards: vec![chosen],
            })
            .expect("choose the card to manifest");
        branch.advance_until_stack_empty();
        assert_priority(branch, P0);
        assert_eq!(branch.state().objects[&other].zone, Zone::Graveyard);
        let before = &branch.state().objects[&chosen];
        assert_eq!(before.zone, Zone::Battlefield);
        assert!(before.face_down);
        assert_eq!((before.power, before.toughness), (Some(2), Some(2)));
        branch.cast(edit).target_object(chosen).resolve();
        assert_priority(branch, P0);
    };
    let assert_manifest = |state: &GameState, chosen, name, stashed_pt| {
        let object = &state.objects[&chosen];
        assert_eq!(object.zone, Zone::Battlefield);
        assert!(object.face_down);
        assert_eq!(
            (object.base_power, object.base_toughness),
            (Some(2), Some(2))
        );
        assert_eq!((object.power, object.toughness), (Some(0), Some(2)));
        assert_eq!(set_base_power(state, chosen), Some(0));
        let stash = object.back_face.as_ref().expect("the own face is stashed");
        assert_eq!(stash.name, name);
        assert_eq!((stash.power, stash.toughness), stashed_pt);
    };

    let mut noncreature = GameRunner::from_state(runner.state().clone());
    manifest_then_edit(&mut noncreature, stone, bear);
    for mut branch in live_and_wire_branches(noncreature.state(), &db) {
        assert_manifest(branch.state(), stone, "Mind Stone", (None, None));
        branch.cast(bounce).target_object(stone).resolve();
        assert_priority(&branch, P0);
        assert_no_pt(branch.state(), stone, Zone::Hand, CoreType::Artifact);
        assert_eq!(set_base_power(branch.state(), stone), Some(0));
    }

    manifest_then_edit(&mut runner, bear, stone);
    for mut branch in live_and_wire_branches(runner.state(), &db) {
        assert_manifest(branch.state(), bear, "Grizzly Bears", (Some(0), Some(2)));
        branch
            .act(GameAction::TurnFaceUp {
                object_id: bear,
                x: 0,
            })
            .expect("pay Grizzly Bears' mana cost to turn it face up");
        if matches!(branch.state().waiting_for, WaitingFor::ManaPayment { .. }) {
            branch
                .act(GameAction::PassPriority)
                .expect("pay the face-up cost");
        }
        assert_priority(&branch, P0);
        let revealed = &branch.state().objects[&bear];
        assert!(!revealed.face_down);
        assert_eq!(revealed.name, "Grizzly Bears");
        assert_eq!(
            (revealed.base_power, revealed.base_toughness),
            (Some(0), Some(2))
        );
        assert_eq!((revealed.power, revealed.toughness), (Some(0), Some(2)));
        assert_eq!(set_base_power(branch.state(), bear), Some(0));

        branch.cast(slip).target_object(bear).resolve();
        assert_priority(&branch, P0);
        // CR 702.26b: the phased-out Bear is not a legal creature target.
        assert!(!branch.state().objects[&bear].phase_status.is_phased_in());
        let filter = TargetFilter::Typed(TypedFilter::new(TypeFilter::Creature));
        assert_eq!(
            find_legal_targets(branch.state(), &filter, P0, bounce),
            vec![TargetRef::Object(control)]
        );
        advance_to_next_main(&mut branch, P1);
        assert!(!branch.state().objects[&bear].phase_status.is_phased_in());
        advance_to_next_main(&mut branch, P0);
        let returned = &branch.state().objects[&bear];
        assert!(returned.phase_status.is_phased_in());
        assert_eq!(returned.zone, Zone::Battlefield);
        assert_eq!((returned.power, returned.toughness), (Some(1), Some(3)));
        assert_eq!(set_base_power(branch.state(), bear), Some(0));
    }
}

/// Face-down stash attribution: a manifested Wall of Stone really takes Teyo's
/// `[+1]` while face down (a 2/2 face-down creature). The edit includes the
/// "can attack as though it didn't have defender" static, which the face-down
/// profile itself carries; turning the card face up (CR 701.40b) installs the
/// stashed real Wall of Stone (CR 708.2a), so the stash must have been patched
/// when the edit was applied or the revealed Wall loses the permission
/// (CR 609.4 applies it to CR 702.3b's defender restriction).
///
/// Discriminating: narrowing `perpetual_stash_is_own_face` back to
/// Transform-only stops the apply-time patch; the revealed Wall then reports
/// `(0, 0)` static counts.
#[test]
fn face_down_edit_reaches_revealed_creature() {
    let db = card_db(&[teyo_agis_adept_face(), extra_fixture_face("Scroll of Fate")]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let wall = scenario.add_real_card(P0, "Wall of Stone", Zone::Hand, &db);
    let scroll = scenario.add_real_card(P0, "Scroll of Fate", Zone::Battlefield, &db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    let mut pool = mana(ManaType::Red, 2);
    pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    manifest_with_scroll_of_fate(&mut runner, scroll, wall);
    flush_layers(&mut runner);
    assert!(
        runner.state().objects[&wall].face_down,
        "reach guard: Scroll of Fate manifested the Wall face down"
    );

    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(wall)
        .resolve();
    flush_layers(&mut runner);
    assert_eq!(
        attack_static_counts(runner.state(), wall),
        (1, 1),
        "the face-down body has the granted attack permission live"
    );

    runner
        .act(GameAction::TurnFaceUp {
            object_id: wall,
            x: 0,
        })
        .expect("the manifested Wall of Stone must be turnable face up");
    for _ in 0..16 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize the turn-face-up mana payment");
            }
            WaitingFor::Priority { .. } => break,
            other => panic!("unexpected wait while turning {other:?} face up"),
        }
    }
    let revealed = &runner.state().objects[&wall];
    assert!(!revealed.face_down, "reach guard: the Wall turned face up");
    assert_eq!(revealed.name, "Wall of Stone");
    assert_eq!(
        attack_static_counts(runner.state(), wall),
        (1, 1),
        "the reveal must restore the stashed Wall WITH Teyo's attack permission"
    );
}

/// Layer-1 copy with a later recorded set: the copy's characteristics are
/// applied in layer 1a (CR 613.2a), but Baffling Defenses' base-power set is a
/// layer-7b effect (CR 613.4b) and wins over the copied body. The Clone copying
/// Grizzly Bears is really cast, then really takes the set; the Clone must read
/// live 0/2 while the Grizzly Bears donor it copied stays a 2/2.
///
/// Discriminating: restoring the `obj.layer1_copy_effect.is_some()` skip in
/// `apply_perpetual_base_pt_overrides` leaves the copied 2 power live, so the
/// `power == Some(0)` assertion fails. The donor assertions pin that the write
/// lands on the copy object only.
#[test]
fn layer1_copy_receives_recorded_set_without_touching_donor() {
    let db = card_db(&[baffling_defenses_face(), extra_fixture_face("Clone")]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, &db);
    let clone = scenario.add_real_card(P0, "Clone", Zone::Hand, &db);
    let baffling = scenario.add_real_card(P1, "Baffling Defenses", Zone::Hand, &db);
    let mut p0_pool = mana(ManaType::Colorless, 3);
    p0_pool.extend(mana(ManaType::Blue, 1));
    scenario.with_mana_pool(P0, p0_pool);
    let mut p1_pool = mana(ManaType::White, 1);
    p1_pool.extend(mana(ManaType::Colorless, 1));
    scenario.with_mana_pool(P1, p1_pool);

    let mut runner = scenario.build();
    runner
        .cast(clone)
        .replacement_choice(0)
        .copy_target(bears)
        .resolve();
    flush_layers(&mut runner);
    assert_eq!(runner.state().objects[&clone].zone, Zone::Battlefield);
    assert_eq!(runner.state().objects[&clone].name, "Grizzly Bears");
    assert!(
        runner.state().objects[&clone].layer1_copy_effect.is_some(),
        "reach guard: the layer-1 copy effect is active"
    );

    pass_to_p1(&mut runner);
    runner.cast(baffling).target_object(clone).resolve();
    flush_layers(&mut runner);

    let copied = &runner.state().objects[&clone];
    assert!(
        copied.layer1_copy_effect.is_some(),
        "reach guard: the copy effect still applies after the edit"
    );
    assert_eq!(
        set_base_power(runner.state(), clone),
        Some(0),
        "the Clone received its own base-power set to 0"
    );
    // Clone has an intrinsic 0/0, not an absent P/T baseline.
    assert_eq!(copied.base_power, Some(0));
    assert_eq!(
        (copied.power, copied.toughness),
        (Some(0), Some(2)),
        "CR 613.4b: the later set wins over the copied layer-1a body"
    );
    let donor = &runner.state().objects[&bears];
    assert_eq!(
        (
            donor.base_power,
            donor.base_toughness,
            donor.power,
            donor.toughness
        ),
        (Some(2), Some(2), Some(2), Some(2)),
        "the copied body's donor keeps its own 2/2"
    );
    assert!(
        donor.perpetual_mods.is_empty(),
        "the recorded edit belongs to the Clone, not the donor"
    );
}

/// CR 707.2: the copied characteristics replace Clone's baseline, not the
/// attack permission Teyo granted to Clone itself. The donor stays unchanged.
#[test]
fn layer1_copy_keeps_teyo_static_live_and_after_restore() {
    let db = card_db(&[teyo_agis_adept_face(), extra_fixture_face("Clone")]);
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let wall = scenario.add_real_card(P0, "Wall of Stone", Zone::Battlefield, &db);
    let clone = scenario.add_real_card(P0, "Clone", Zone::Hand, &db);
    let teyo = scenario.add_real_card(P0, "Teyo, Aegis Adept", Zone::Battlefield, &db);
    for player in [P0, P1] {
        scenario.add_real_card(player, "Grizzly Bears", Zone::Library, &db);
    }
    let mut pool = mana(ManaType::Colorless, 3);
    pool.extend(mana(ManaType::Blue, 1));
    scenario.with_mana_pool(P0, pool);

    let mut runner = scenario.build();
    runner
        .cast(clone)
        .replacement_choice(0)
        .copy_target(wall)
        .resolve();
    flush_layers(&mut runner);
    assert!(has_summoning_sickness(&runner.state().objects[&clone]));

    // CR 508.1a: Clone needs to start its controller's turn on the battlefield.
    let cast_turn = runner.state().turn_number;
    for next_player in [P1, P0] {
        // With no legal attackers, the engine auto-declares none and leaves
        // DeclareAttackers before advance_to_combat can observe that step.
        let turn = runner.state().turn_number;
        runner.advance_to_end_step();
        assert_eq!(
            (runner.state().turn_number, runner.state().phase),
            (turn, Phase::End),
            "must reach the end step without advancing to another turn"
        );
        for _ in 0..16 {
            let state = runner.state();
            if state.phase == Phase::PreCombatMain {
                break;
            }
            assert!(
                matches!(state.waiting_for, WaitingFor::Priority { .. }),
                "expected priority on the way to {next_player:?}'s precombat main, got {:?} in {:?}",
                state.waiting_for,
                state.phase,
            );
            runner
                .act(GameAction::PassPriority)
                .expect("pass priority on the way to the next precombat main");
        }
        assert_eq!(
            runner.state().phase,
            Phase::PreCombatMain,
            "did not reach {next_player:?}'s precombat main within 16 passes",
        );
        assert_eq!(runner.state().active_player, next_player);
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player } if player == next_player
        ));
        assert!(
            runner.state().stack.is_empty(),
            "main phase stack must be empty"
        );
    }
    assert_eq!(runner.state().turn_number, cast_turn + 2);
    let copied = &runner.state().objects[&clone];
    assert_eq!(copied.zone, Zone::Battlefield);
    assert_eq!(copied.controller, P0);
    assert!(!has_summoning_sickness(copied));

    let plus_one = loyalty_ability_index(&runner, teyo, 1);
    runner
        .activate(teyo, plus_one)
        .target_object(clone)
        .resolve();
    flush_layers(&mut runner);
    let restored = restore(runner.state(), &db);

    assert_layer1_copy_defender_attack(&mut runner, clone, wall);
    assert_layer1_copy_defender_attack(&mut GameRunner::from_state(restored), clone, wall);
}

fn assert_layer1_copy_defender_attack(runner: &mut GameRunner, clone: ObjectId, wall: ObjectId) {
    let copied = &runner.state().objects[&clone];
    assert_eq!(copied.name, "Wall of Stone");
    assert!(copied.layer1_copy_effect.is_some());
    assert_eq!(attack_static_counts(runner.state(), clone), (1, 1));
    assert_eq!(attack_static_counts(runner.state(), wall), (0, 0));

    drive_to_declare_attackers(runner);
    // CR 508.1a + CR 702.3b: both are attack-ready except for defender.
    // CR 609.4: only the copy can attack as though it didn't have defender.
    for id in [clone, wall] {
        let creature = &runner.state().objects[&id];
        assert_eq!(creature.zone, Zone::Battlefield);
        assert_eq!(creature.controller, P0);
        assert!(creature.has_keyword(&Keyword::Defender));
        assert!(!creature.tapped);
        assert!(!has_summoning_sickness(creature));
    }
    let valid = valid_attackers(runner);
    assert!(valid.contains(&clone), "Clone must be offered: {valid:?}");
    assert!(
        !valid.contains(&wall),
        "Wall must not be offered: {valid:?}"
    );
    assert!(runner
        .declare_attackers(&[(wall, AttackTarget::Player(P1))])
        .is_err());
    runner
        .declare_attackers(&[(clone, AttackTarget::Player(P1))])
        .expect("Clone can attack despite defender");
}

/// Drive the precombat main into the declare-attackers step (CR 508).
fn drive_to_declare_attackers(runner: &mut GameRunner) {
    runner.advance_to_combat();
    for _ in 0..32 {
        match &runner.state().waiting_for {
            WaitingFor::DeclareAttackers { .. } => return,
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("passing priority should reach declare attackers");
            }
            other => panic!("expected priority or declare attackers, got {other:?}"),
        }
    }
    panic!("did not reach the declare-attackers prompt");
}

/// `WaitingFor::DeclareAttackers::valid_attacker_ids`.
fn valid_attackers(runner: &GameRunner) -> Vec<ObjectId> {
    match &runner.state().waiting_for {
        WaitingFor::DeclareAttackers {
            valid_attacker_ids, ..
        } => valid_attacker_ids.clone(),
        other => panic!("expected the declare-attackers prompt, got {other:?}"),
    }
}
