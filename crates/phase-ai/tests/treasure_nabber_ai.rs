//! The computer opponent taps an artifact for mana and Treasure Nabber takes it. Driven
//! through `run_ai_actions_bounded`, the batch entry point the hosts use.

use std::collections::{HashMap, HashSet};

use engine::database::CardDatabase;
use engine::game::scenario::{GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::events::GameEvent;
use engine::types::game_state::{StackEntryKind, WaitingFor};
use engine::types::phase::Phase;
use engine::types::zones::Zone;
use phase_ai::auto_play::run_ai_actions_bounded;
use phase_ai::config::{create_config_for_players, AiDifficulty, Platform};
use phase_ai::session::AiSession;
use rand::{rngs::SmallRng, SeedableRng};

/// The spell has to be worth more to the AI than the artifact it loses: with only
/// Sol Ring and a Mind Stone to cast it rightly passes, because the search sees
/// Nabber take the Ring. Wurmcoil Engine needs the Ring here (four Mountains) and
/// is worth it. Measurement mode keeps the wall clock out of the choice.
#[test]
fn ai_opponent_auto_tap_is_taken_by_nabber() {
    let db = CardDatabase::from_integration_fixture_cached().expect("integration card fixture");
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    for seat in [P0, P1, engine::types::player::PlayerId(2)] {
        scenario.with_library_top(seat, &["Filler"; 12]);
    }
    let nabber = scenario.add_real_card(P0, "Treasure Nabber", Zone::Battlefield, &db);
    let ring = scenario.add_real_card(P1, "Sol Ring", Zone::Battlefield, &db);
    for _ in 0..4 {
        scenario.add_real_card(P1, "Mountain", Zone::Battlefield, &db);
    }
    scenario.add_real_card(P1, "Wurmcoil Engine", Zone::Hand, &db);
    let mut runner = scenario.build();
    {
        let state = runner.state_mut();
        state.active_player = P1;
        state.priority_player = P1;
        state.waiting_for = WaitingFor::Priority { player: P1 };
    }

    let ai_players = HashSet::from([P1]);
    let configs = HashMap::from([(
        P1,
        create_config_for_players(AiDifficulty::VeryHard, Platform::Native, 3).into_measurement(42),
    )]);
    let session = AiSession::arc_from_game(runner.state());
    let mut rng = SmallRng::seed_from_u64(42);

    let mut events = Vec::new();
    let mut actions = Vec::new();
    for _ in 0..6 {
        let run = run_ai_actions_bounded(
            runner.state_mut(),
            &ai_players,
            &configs,
            &mut rng,
            &session,
            1,
        );
        for result in run {
            actions.push(result.action);
            events.extend(result.events);
        }
        if runner.state().objects[&ring].tapped {
            break;
        }
    }

    assert!(
        runner.state().objects[&ring].tapped,
        "SETUP: the AI must tap Sol Ring"
    );
    assert!(
        matches!(
            actions.last(),
            Some(engine::types::actions::GameAction::CastSpell { .. })
        ),
        "SETUP: casting the spell must be what tapped Sol Ring, actions={actions:?}"
    );
    assert!(
        events.iter().any(|event| matches!(
            event,
            GameEvent::TappedForMana { player_id, source_id, produced, .. }
                if *player_id == P1 && *source_id == ring && !produced.is_empty()
        )),
        "SETUP: TappedForMana from Sol Ring by the AI, events={events:?}"
    );
    let on_stack = runner
        .state()
        .stack
        .iter()
        .filter(|entry| {
            entry.source_id == nabber
                && matches!(entry.kind, StackEntryKind::TriggeredAbility { .. })
        })
        .count();
    assert_eq!(on_stack, 1, "TRIGGER: stack={:?}", runner.state().stack);
    for _ in 0..12 {
        if !runner.state().stack.iter().any(|e| e.source_id == nabber) {
            break;
        }
        runner
            .act(engine::types::actions::GameAction::PassPriority)
            .expect("pass priority");
    }
    let effects: Vec<_> = runner
        .state()
        .transient_continuous_effects
        .iter()
        .map(|tce| (tce.source_id, tce.controller, tce.affected.clone()))
        .collect();
    assert_eq!(
        runner.state().objects[&ring].controller,
        P0,
        "RESOLUTION: trigger fired and resolved but P0 did not take the artifact: \
         nabber={nabber:?} artifact={ring:?} control_effects={effects:?}"
    );
}

/// Sol Ring is the only mana source and Mind Stone the only card in hand. Next to a
/// plain 3/2 the AI casts it. Next to an opposing Nabber the same cast would hand
/// over the Ring, which Mind Stone is not worth, so the AI passes.
#[test]
fn ai_leaves_sol_ring_untapped_when_the_spell_is_not_worth_losing_it() {
    let db = CardDatabase::from_integration_fixture_cached().expect("integration card fixture");
    for opposing_nabber in [false, true] {
        let mut scenario = GameScenario::new_n_player(3, 42);
        scenario.at_phase(Phase::PreCombatMain);
        for seat in [P0, P1, engine::types::player::PlayerId(2)] {
            scenario.with_library_top(seat, &["Filler"; 12]);
        }
        if opposing_nabber {
            scenario.add_real_card(P0, "Treasure Nabber", Zone::Battlefield, &db);
        } else {
            scenario.add_creature(P0, "Vanilla", 3, 2);
        }
        let ring = scenario.add_real_card(P1, "Sol Ring", Zone::Battlefield, &db);
        let stone = scenario.add_real_card(P1, "Mind Stone", Zone::Hand, &db);
        let mut runner = scenario.build();
        {
            let state = runner.state_mut();
            state.active_player = P1;
            state.priority_player = P1;
            state.waiting_for = WaitingFor::Priority { player: P1 };
        }
        let legal = engine::ai_support::legal_actions(runner.state());
        assert!(
            legal.iter().any(|action| matches!(
                action,
                engine::types::actions::GameAction::CastSpell { object_id, .. }
                    if *object_id == stone
            )),
            "SETUP: casting Mind Stone must be offered (nabber={opposing_nabber}): {legal:?}"
        );

        let ai_players = HashSet::from([P1]);
        let configs = HashMap::from([(
            P1,
            create_config_for_players(AiDifficulty::VeryHard, Platform::Native, 3)
                .into_measurement(42),
        )]);
        let session = AiSession::arc_from_game(runner.state());
        let mut rng = SmallRng::seed_from_u64(42);
        let actions: Vec<_> = run_ai_actions_bounded(
            runner.state_mut(),
            &ai_players,
            &configs,
            &mut rng,
            &session,
            1,
        )
        .into_iter()
        .map(|result| result.action)
        .collect();

        let ring_now = &runner.state().objects[&ring];
        if opposing_nabber {
            assert_eq!(
                actions,
                vec![engine::types::actions::GameAction::PassPriority],
                "the AI must pass rather than lose Sol Ring"
            );
            assert!(!ring_now.tapped, "Sol Ring must stay untapped");
            assert_eq!(ring_now.controller, P1);
        } else {
            assert!(
                matches!(
                    actions.as_slice(),
                    [engine::types::actions::GameAction::CastSpell { object_id, .. }]
                        if *object_id == stone
                ),
                "CONTROL: without Nabber the AI casts Mind Stone: {actions:?}"
            );
            assert!(ring_now.tapped, "CONTROL: the cast taps Sol Ring");
        }
    }
}
