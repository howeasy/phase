//! CR 702.89a + CR 701.8a: when Umbra armor replaces its host's destruction it
//! destroys the Aura, and that destruction still owes exactly one
//! `CreatureDestroyed` when the Aura's own move pauses on a replacement choice.
//! CR 614.4 + CR 701.8c: the Aura's destruction is its own event, so the
//! Aura's own replacements are consulted first — a regeneration shield (Reknit)
//! replaces it and the armor reports nothing.
//!
//! CR 400.6 + CR 702.89a: simultaneous destructions of the Aura have the
//! result of one destruction in either consultation order. An undecided member
//! is superseded by armor's destruction; an already decided member supplies its
//! result, including regeneration from Reknit (CR 701.19a).

use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::events::GameEvent;
use engine::types::game_state::{PendingDestroyProvenance, PersistedGameState, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::keywords::Keyword;
use engine::types::phase::Phase;
use engine::types::zones::Zone;

const HYENA_UMBRA: &str = "Enchant creature\nEnchanted creature gets +1/+1 and has first strike.\nUmbra armor (If enchanted creature would be destroyed, instead remove all damage from it and destroy this Aura.)";
const REST_IN_PEACE: &str = "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.";
const LEYLINE_OF_THE_VOID: &str = "If this card is in your opening hand, you may begin the game with it on the battlefield.\nIf a card would be put into an opponent's graveyard from anywhere, exile it instead.";
const DAY_OF_JUDGMENT: &str = "Destroy all creatures.";
const REKNIT: &str = "Regenerate target permanent.";

fn destroyed_reports(events: &[GameEvent], id: ObjectId) -> usize {
    events
        .iter()
        .filter(|event| {
            matches!(event, GameEvent::CreatureDestroyed { object_id, .. } if *object_id == id)
        })
        .count()
}

/// P0's Grizzly Bears wears P0's Hyena Umbra. P1 controls Rest in Peace and
/// Leyline of the Void, so the Aura's own graveyard move is a CR 616.1 choice.
/// Day of Judgment destroys the host; the armor destroys the Aura instead. The
/// Aura is exiled after the answer and reports exactly once; the saved host
/// reports nothing.
#[test]
fn paused_nested_umbra_destruction_reports_exactly_once() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let umbra = scenario
        .add_enchantment_from_oracle(P0, "Hyena Umbra", HYENA_UMBRA)
        .with_subtypes(vec!["Aura"])
        .id();
    scenario.add_enchantment_from_oracle(P1, "Rest in Peace", REST_IN_PEACE);
    scenario.add_enchantment_from_oracle(P1, "Leyline of the Void", LEYLINE_OF_THE_VOID);
    let day = scenario
        .add_spell_to_hand_from_oracle(P0, "Day of Judgment", false, DAY_OF_JUDGMENT)
        .id();
    let mut runner = scenario.build();
    engine::game::effects::attach::attach_to(runner.state_mut(), umbra, host);
    engine::game::layers::flush_layers(runner.state_mut());
    // CR 702.89a: umbra armor is a rule-generated replacement keyed on the
    // Aura's `TotemArmor` keyword (`replacement::is_functioning_umbra_armor_aura`),
    // not a stored `ReplacementDefinition`.
    assert!(
        runner.state().objects[&umbra].has_keyword(&Keyword::TotemArmor),
        "reach guard: Hyena Umbra carries its umbra-armor keyword"
    );

    let paused = runner.cast(day).resolve();
    assert!(
        matches!(
            paused.final_waiting_for(),
            WaitingFor::ReplacementChoice { .. }
        ),
        "premise: the Aura's exile move is the CR 616.1 ordering, got {:?}",
        paused.final_waiting_for()
    );
    assert_eq!(
        paused.zone_of(host),
        Zone::Battlefield,
        "the armor saved the host"
    );
    assert_eq!(
        paused.zone_of(umbra),
        Zone::Battlefield,
        "the Aura has not moved yet"
    );
    let mut events = paused.events().to_vec();
    assert_eq!(
        destroyed_reports(&events, umbra),
        0,
        "nothing is delivered before the pause is answered"
    );

    let provenance = PendingDestroyProvenance {
        object_id: umbra,
        source_id: Some(day),
    };
    assert_eq!(
        runner
            .state()
            .pending_replacement
            .as_ref()
            .unwrap()
            .destroy_provenance,
        Some(provenance),
        "the approved Aura destruction owes a report across this pause"
    );
    let saved = serde_json::to_value(PersistedGameState::capture(runner.state().clone()))
        .expect("the nested destruction pause serializes");
    assert_eq!(
        saved["state"]["pending_replacement"]["destroy_provenance"],
        serde_json::to_value(provenance).unwrap()
    );
    *runner.state_mut() = serde_json::from_value::<PersistedGameState>(saved)
        .expect("the nested destruction pause decodes")
        .into_game_state()
        .expect("the nested destruction pause restores");

    let answered = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .expect("the Aura's redirect order is answerable");
    events.extend(answered.events.iter().cloned());
    let state = runner.state();
    assert_eq!(state.objects[&host].zone, Zone::Battlefield);
    assert_eq!(state.objects[&umbra].zone, Zone::Exile);
    assert_eq!(
        destroyed_reports(&events, umbra),
        1,
        "CR 702.89a + CR 701.8a: the armor's destruction of the Aura reports exactly once"
    );
    assert_eq!(
        destroyed_reports(&events, host),
        0,
        "the host's destruction was replaced"
    );
}

/// Reviewer witness: P0's Grizzly Bears wears Hyena Umbra; Reknit
/// ("Regenerate target permanent.") shields the Aura; P1 controls Rest in Peace
/// and Leyline of the Void. Day of Judgment destroys the host, and the armor
/// destroys the Aura instead. CR 614.4 + CR 701.8c: the Aura's destruction is
/// its own destruction event, so its own regeneration shield is consulted
/// before it counts as destroyed; the shield replaces it (CR 701.19a) and the
/// armor owes no `CreatureDestroyed`. The Aura stays on the battlefield, tapped,
/// and the graveyard redirects are never reached.
#[test]
fn reknit_regenerates_the_aura_and_the_armor_reports_nothing() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let umbra = scenario
        .add_enchantment_from_oracle(P0, "Hyena Umbra", HYENA_UMBRA)
        .with_subtypes(vec!["Aura"])
        .id();
    scenario.add_enchantment_from_oracle(P1, "Rest in Peace", REST_IN_PEACE);
    scenario.add_enchantment_from_oracle(P1, "Leyline of the Void", LEYLINE_OF_THE_VOID);
    let reknit = scenario
        .add_spell_to_hand_from_oracle(P0, "Reknit", true, REKNIT)
        .id();
    let day = scenario
        .add_spell_to_hand_from_oracle(P0, "Day of Judgment", false, DAY_OF_JUDGMENT)
        .id();
    let mut runner = scenario.build();
    engine::game::effects::attach::attach_to(runner.state_mut(), umbra, host);
    engine::game::layers::flush_layers(runner.state_mut());
    assert!(
        runner.state().objects[&umbra].has_keyword(&Keyword::TotemArmor),
        "reach guard: Hyena Umbra carries its umbra-armor keyword"
    );

    // CR 616.1: Reknit's own card leaves the stack for a graveyard, and both
    // Rest in Peace and Leyline of the Void replace that move with exile, so P0
    // orders them before the cast can finish.
    runner
        .cast(reknit)
        .target_object(umbra)
        .replacement_choice(0)
        .resolve();
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the Reknit graveyard redirect is answered before the next cast, got {:?}",
        runner.state().waiting_for
    );
    assert!(
        runner.state().objects[&umbra]
            .replacement_definitions
            .as_slice()
            .iter()
            .any(|replacement| replacement.shield_kind.is_shield()),
        "reach guard: Reknit installed its regeneration shield on the Aura"
    );

    // CR 616.1: Day of Judgment's own card also leaves the stack for a graveyard,
    // so P0 orders the two exile effects once more; the assertions below still
    // require that neither the Aura nor its host moved.
    let resolved = runner.cast(day).replacement_choice(0).resolve();
    assert!(
        matches!(resolved.final_waiting_for(), WaitingFor::Priority { .. }),
        "the Aura's destruction is prevented before its graveyard move, got {:?}",
        resolved.final_waiting_for()
    );
    let events = resolved.events().to_vec();
    let state = runner.state();
    assert_eq!(
        state.objects[&umbra].zone,
        Zone::Battlefield,
        "CR 701.8c + CR 701.19a: regeneration replaces the Aura's destruction"
    );
    assert!(
        state.objects[&umbra].tapped,
        "CR 701.19a: the regenerated Aura taps"
    );
    assert_eq!(
        state.objects[&host].zone,
        Zone::Battlefield,
        "CR 702.89a: the armor still saved the host"
    );
    assert!(
        events.iter().any(
            |event| matches!(event, GameEvent::Regenerated { object_id } if *object_id == umbra)
        ),
        "reach guard: the Aura's own destruction was the event the shield replaced"
    );
    assert_eq!(
        destroyed_reports(&events, umbra),
        0,
        "CR 614.6: a replaced destruction never happens, so it reports nothing"
    );
    assert_eq!(destroyed_reports(&events, host), 0);
}

const PLANAR_CLEANSING: &str = "Destroy all nonland permanents.";

fn regenerated_reports(events: &[GameEvent], id: ObjectId) -> usize {
    events
        .iter()
        .filter(|event| matches!(event, GameEvent::Regenerated { object_id } if *object_id == id))
        .count()
}

struct PlanarCleansingBoard {
    runner: GameRunner,
    host: ObjectId,
    umbra: ObjectId,
    cleansing: ObjectId,
}

/// The review witness for `Planar Cleansing` ("Destroy all nonland
/// permanents."): P0's Grizzly Bears wears P0's Hyena Umbra, P1 controls Rest
/// in Peace and Leyline of the Void (so the Aura's own graveyard move is a
/// CR 616.1 choice if that destruction ever proceeds), and, when requested,
/// Reknit has already shielded the Aura.
///
/// `aura_first` controls which announced member the staged destruction
/// consults first. CR 400.6 gives the two simultaneous destructions the result
/// of one destruction, including when its regeneration was consulted first.
fn planar_cleansing_board(aura_first: bool, with_reknit: bool) -> PlanarCleansingBoard {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let (umbra, host) = if aura_first {
        let umbra = scenario
            .add_enchantment_from_oracle(P0, "Hyena Umbra", HYENA_UMBRA)
            .with_subtypes(vec!["Aura"])
            .id();
        let host = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
        (umbra, host)
    } else {
        let host = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let umbra = scenario
            .add_enchantment_from_oracle(P0, "Hyena Umbra", HYENA_UMBRA)
            .with_subtypes(vec!["Aura"])
            .id();
        (umbra, host)
    };
    scenario.add_enchantment_from_oracle(P1, "Rest in Peace", REST_IN_PEACE);
    scenario.add_enchantment_from_oracle(P1, "Leyline of the Void", LEYLINE_OF_THE_VOID);
    let reknit = with_reknit.then(|| {
        scenario
            .add_spell_to_hand_from_oracle(P0, "Reknit", true, REKNIT)
            .id()
    });
    let cleansing = scenario
        .add_spell_to_hand_from_oracle(P0, "Planar Cleansing", false, PLANAR_CLEANSING)
        .id();
    let mut runner = scenario.build();
    engine::game::effects::attach::attach_to(runner.state_mut(), umbra, host);
    engine::game::layers::flush_layers(runner.state_mut());

    if let Some(reknit) = reknit {
        // Reknit's own card leaves the stack for a graveyard while the two
        // exile replacements are still on the battlefield.
        runner
            .cast(reknit)
            .target_object(umbra)
            .replacement_choice(0)
            .resolve();
        assert!(
            matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
            "the Reknit graveyard redirect is answered before the next cast, got {:?}",
            runner.state().waiting_for
        );
        assert!(
            runner.state().objects[&umbra]
                .replacement_definitions
                .as_slice()
                .iter()
                .any(|replacement| replacement.shield_kind.is_shield()),
            "reach guard: Reknit installed its regeneration shield on the Aura"
        );
    }

    PlanarCleansingBoard {
        runner,
        host,
        umbra,
        cleansing,
    }
}

fn assert_consult_order(board: &PlanarCleansingBoard, umbra_first: bool) {
    let battlefield = &board.runner.state().battlefield;
    let umbra = battlefield
        .iter()
        .position(|id| *id == board.umbra)
        .expect("the Aura is on the battlefield");
    let host = battlefield
        .iter()
        .position(|id| *id == board.host)
        .expect("the host is on the battlefield");
    assert_eq!(
        umbra < host,
        umbra_first,
        "premise: announcement order is the population's consultation order"
    );
}

/// CR 101.4c + CR 616.1: drive the cast to priority. The mass destruction also
/// destroys Rest in Peace and Leyline of the Void, so the caster's opponent can
/// hold more than one ordering decision; the cast driver stops at that
/// `ReplacementDecisionOrder`, so this witness answers it and the remaining
/// replacement choices through the live reducer.
fn cast_planar_cleansing(board: &mut PlanarCleansingBoard) -> Vec<GameEvent> {
    let cleansing = board.cleansing;
    let resolved = board.runner.cast(cleansing).replacement_choice(0).resolve();
    let mut events = resolved.events().to_vec();
    for _ in 0..64 {
        match board.runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if board.runner.state().stack.is_empty() {
                    return events;
                }
                events.extend(
                    board
                        .runner
                        .act(GameAction::PassPriority)
                        .expect("priority passes while the spell resolves")
                        .events,
                );
            }
            WaitingFor::ReplacementChoice { .. } => {
                events.extend(
                    board
                        .runner
                        .act(GameAction::ChooseReplacement { index: 0 })
                        .expect("the replacement ordering is answerable")
                        .events,
                );
            }
            WaitingFor::ReplacementDecisionOrder { objects, .. } => {
                events.extend(
                    board
                        .runner
                        .act(GameAction::SelectCards {
                            cards: vec![objects[0]],
                        })
                        .expect("the multi-decision order is answerable")
                        .events,
                );
            }
            other => panic!("unexpected prompt while Planar Cleansing resolves: {other:?}"),
        }
    }
    panic!("Planar Cleansing did not settle to priority");
}

fn assert_one_shield_saved_the_aura(board: &PlanarCleansingBoard, events: &[GameEvent]) {
    let state = board.runner.state();
    assert_eq!(
        state.objects[&board.umbra].zone,
        Zone::Battlefield,
        "CR 400.6 + CR 701.19a: the one destruction of the Aura is replaced by its one shield"
    );
    assert!(
        state.objects[&board.umbra].tapped,
        "CR 701.19a: the regenerated Aura taps"
    );
    assert_eq!(
        state.objects[&board.host].zone,
        Zone::Battlefield,
        "CR 702.89a: the armor still saved the host"
    );
    assert_eq!(
        regenerated_reports(events, board.umbra),
        1,
        "one destruction consumes exactly one regeneration shield"
    );
    let shield_armed = state.objects[&board.umbra]
        .replacement_definitions
        .as_slice()
        .iter()
        .any(|replacement| replacement.shield_kind.is_shield() && !replacement.is_consumed);
    assert!(
        !shield_armed,
        "the shield Reknit installed is consumed, not left armed"
    );
    assert_eq!(
        destroyed_reports(events, board.umbra),
        0,
        "CR 614.6: a replaced destruction never happens, so it reports nothing"
    );
    assert_eq!(destroyed_reports(events, board.host), 0);
}

fn assert_one_destruction_reported(board: &PlanarCleansingBoard, events: &[GameEvent]) {
    let state = board.runner.state();
    assert_eq!(
        state.objects[&board.umbra].zone,
        Zone::Exile,
        "CR 701.8a + Rest in Peace: the Aura's single destruction is redirected to exile"
    );
    assert_eq!(
        state.objects[&board.host].zone,
        Zone::Battlefield,
        "CR 702.89a: the armor still saved the host"
    );
    assert_eq!(
        destroyed_reports(events, board.umbra),
        1,
        "CR 400.6: the two simultaneous destroy instructions report one destruction"
    );
    assert_eq!(
        regenerated_reports(events, board.umbra),
        0,
        "no shield was installed, so nothing regenerates"
    );
    assert_eq!(destroyed_reports(events, board.host), 0);
}

/// CR 400.6 + CR 702.89a: the host is consulted first, so the armor applies
/// before the Aura's announced member. Its nested destruction supersedes that
/// member and Reknit's one shield replaces it once.
#[test]
fn planar_cleansing_reknit_saves_the_aura_in_host_first_order() {
    let mut board = planar_cleansing_board(false, true);
    assert_consult_order(&board, false);
    let events = cast_planar_cleansing(&mut board);
    assert_one_shield_saved_the_aura(&board, &events);
}

/// CR 400.6 + CR 701.19a: the Aura's original destruction regenerates before
/// armor applies. The armor's simultaneous destruction shares that result, so
/// one shield saves both Aura and host, with no destruction report.
#[test]
fn planar_cleansing_reknit_saves_the_aura_in_aura_first_order() {
    let mut board = planar_cleansing_board(true, true);
    assert_consult_order(&board, true);
    let events = cast_planar_cleansing(&mut board);
    assert_one_shield_saved_the_aura(&board, &events);
    let state = board.runner.state();
    assert_eq!(
        events
            .iter()
            .filter(|event| matches!(
                event,
                GameEvent::ZoneChanged {
                    object_id,
                    from: Some(Zone::Battlefield),
                    to: Zone::Exile,
                    ..
                }
                    if *object_id == board.umbra
            ))
            .count(),
        0
    );
    assert!(state.pending_replacement.is_none());
    assert!(state.resolution_stack.is_empty());
}

/// CR 400.6 + CR 701.8a: without a shield, the host-first consultation still
/// owes exactly one destruction (and one report) for the Aura; the armor's
/// "destroy this Aura" is that same destruction, not a second one.
#[test]
fn planar_cleansing_reports_the_aura_once_in_host_first_order() {
    let mut board = planar_cleansing_board(false, false);
    assert_consult_order(&board, false);
    let events = cast_planar_cleansing(&mut board);
    assert_one_destruction_reported(&board, &events);
}

/// CR 400.6 + CR 701.8a: the aura-first consultation order reports the same
/// single destruction.
#[test]
fn planar_cleansing_reports_the_aura_once_in_aura_first_order() {
    let mut board = planar_cleansing_board(true, false);
    assert_consult_order(&board, true);
    let events = cast_planar_cleansing(&mut board);
    assert_one_destruction_reported(&board, &events);
}
