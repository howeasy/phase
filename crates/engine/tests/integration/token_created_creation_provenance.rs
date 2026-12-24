use engine::analysis::resource::loop_states_equal_modulo_resources;
use engine::game::casting::activated_ability_definitions;
use engine::game::derived_views::derive_filtered_views;
use engine::game::effects::attach::attach_to_player;
use engine::game::game_object::ObjectIncarnationRefExt;
use engine::game::log::resolve_log_entries;
use engine::game::mana_abilities::is_mana_ability;
use engine::game::object_reads::Reader;
use engine::game::replay::ReplayPlayer;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::transform::transform_permanent;
use engine::game::trigger_index::reindex_object_triggers;
use engine::game::visibility::{
    filter_events_for_viewer, filter_state_for_unseated_viewer, filter_state_for_viewer,
};
use engine::game::{apply, start_game_with_starting_player};
use engine::types::ability::{AbilityCost, Effect, TargetRef};
use engine::types::actions::{GameAction, MulliganChoice};
use engine::types::counter::CounterType;
use engine::types::display_only::{rules_projection, DisplayOnly};
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, GameState, ManaChoice, PendingCounterPostAction, PersistedGameState,
    StackEntryKind, StackResolutionEntryFence, TrustedGameStateEnvelope, WaitingFor,
};
use engine::types::identifiers::{ObjectId, ObjectIncarnationRef};
use engine::types::log::LogSegment;
use engine::types::mana::{parse_mtgjson_mana_cost, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::proposed_event::ProposedEvent;
use engine::types::replay::{ReplayHeader, ReplayLog};
use engine::types::resolved_commands::{ResolvedRulesCommand, ResolvedTokenBody};
use engine::types::token_spec::TokenCreationOrigin;
use engine::types::zones::Zone;
use serde_json::{json, Value};

use crate::support::shared_card_db;

fn fund(runner: &mut GameRunner, player: PlayerId, kind: ManaType, count: usize) {
    for _ in 0..count {
        runner
            .state_mut()
            .add_mana_to_pool(player, ManaUnit::new(kind, ObjectId(0), false, vec![]))
            .unwrap();
    }
}

fn pin(runner: &GameRunner, id: ObjectId) -> ObjectIncarnationRef {
    ObjectIncarnationRef::from_object(&runner.state().objects[&id])
}

fn top(runner: &GameRunner) -> ObjectId {
    runner.state().stack.back().expect("stack entry").id
}

fn pass_top(runner: &mut GameRunner) -> Vec<GameEvent> {
    let entry = top(runner);
    let mut events = Vec::new();
    for _ in 0..4 {
        let result = runner.act(GameAction::PassPriority).expect("pass priority");
        events.extend(result.events);
        if runner
            .state()
            .stack
            .back()
            .is_none_or(|top| top.id != entry)
        {
            return events;
        }
    }
    panic!("entry {entry:?} did not leave the stack");
}

fn commit_spell(
    runner: &mut GameRunner,
    spell: ObjectId,
    target: Option<ObjectId>,
) -> (ObjectId, ObjectIncarnationRef) {
    if let Some(target) = target {
        runner.cast(spell).target_object(target).commit();
    } else {
        runner.cast(spell).commit();
    }
    assert_eq!(runner.state().objects[&spell].zone, Zone::Stack);
    assert_eq!(runner.state().stack.back().unwrap().source_id, spell);
    (top(runner), pin(runner, spell))
}

fn token_ability_index(runner: &GameRunner, source: ObjectId) -> usize {
    activated_ability_definitions(runner.state(), source)
        .into_iter()
        .find(|(_, ability)| matches!(*ability.effect, Effect::Token { .. }))
        .expect("a token activation is available")
        .0
}

fn activate_token(runner: &mut GameRunner, source: ObjectId) -> ObjectId {
    let index = token_ability_index(runner, source);
    activate(runner, source, index, None)
}

fn activate(
    runner: &mut GameRunner,
    source: ObjectId,
    index: usize,
    target: Option<ObjectId>,
) -> ObjectId {
    runner
        .act(GameAction::ActivateAbility {
            source_id: source,
            ability_index: index,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate ability");
    if let Some(target) = target {
        // A lone legal target is chosen without a prompt.
        if !matches!(runner.state().waiting_for, WaitingFor::Priority { .. }) {
            choose_target(runner, target);
        }
        let entry = runner.state().stack.back().expect("activated ability");
        assert_eq!(
            entry.ability().expect("ability carrier").targets,
            [TargetRef::Object(target)]
        );
    }
    assert_eq!(runner.state().stack.back().unwrap().source_id, source);
    top(runner)
}

fn choose_target(runner: &mut GameRunner, id: ObjectId) -> Vec<GameEvent> {
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(id)),
        })
        .expect("choose the declared target")
        .events
}

fn choose_replacement(runner: &mut GameRunner, index: usize) -> Vec<GameEvent> {
    runner
        .act(GameAction::ChooseReplacement { index })
        .expect("answer the replacement choice")
        .events
}

fn token_events(events: &[GameEvent]) -> Vec<&GameEvent> {
    events
        .iter()
        .filter(|event| matches!(event, GameEvent::TokenCreated { .. }))
        .collect()
}

fn only_creation(events: &[GameEvent]) -> &GameEvent {
    let created = token_events(events);
    assert_eq!(created.len(), 1, "exactly one token creation: {events:?}");
    created[0]
}

fn assert_creation(
    event: &GameEvent,
    source: ObjectId,
    stack: Option<ObjectId>,
    occurrence: Option<ObjectIncarnationRef>,
) -> ObjectId {
    let GameEvent::TokenCreated { object_id, .. } = event else {
        panic!("expected a creation, got {event:?}");
    };
    let wire = serde_json::to_value(event).unwrap();
    let data = &wire["data"];
    assert_eq!(data["source_id"], json!(source));
    assert_eq!(data.get("stack_entry").cloned(), stack.map(|id| json!(id)));
    assert_eq!(
        data.get("source_incarnation").cloned(),
        occurrence.map(|pin| json!(pin))
    );
    *object_id
}

fn assert_parked_origin(runner: &GameRunner, stack: ObjectId, source: ObjectIncarnationRef) {
    let ProposedEvent::CreateToken { spec, .. } = &runner
        .state()
        .pending_replacement
        .as_ref()
        .expect("Jinnie Fay parked the creation")
        .proposed
    else {
        panic!("expected the token proposal");
    };
    assert_eq!(
        *spec.creation_origin.get(),
        TokenCreationOrigin {
            stack_entry: Some(stack),
            source_incarnation: Some(source),
        }
    );
}

fn decline_jinnie(runner: &mut GameRunner) -> Vec<GameEvent> {
    let WaitingFor::ReplacementChoice { candidates, .. } = &runner.state().waiting_for else {
        panic!("expected the optional token replacement");
    };
    let index = candidates
        .iter()
        .position(|choice| choice.description == "Decline")
        .expect("the token replacement can be declined");
    choose_replacement(runner, index)
}

fn trusted_snapshot(state: &GameState) -> Value {
    serde_json::to_value(TrustedGameStateEnvelope::capture(state.clone())).unwrap()
}

fn restore(saved: Value) -> GameState {
    serde_json::from_value::<PersistedGameState>(saved)
        .unwrap()
        .into_game_state()
        .unwrap()
}

fn rosie_prompt_event(state: &GameState, rosie: ObjectId) -> Option<&GameEvent> {
    let WaitingFor::TriggerTargetSelection {
        source_id,
        trigger_event,
        ..
    } = &state.waiting_for
    else {
        panic!("expected Rosie's target prompt: {:?}", state.waiting_for);
    };
    assert_eq!(*source_id, Some(rosie));
    trigger_event.as_ref()
}

fn rosie_stack_event(state: &GameState, rosie: ObjectId) -> Option<&GameEvent> {
    let entry = state.stack.iter().find(|entry| entry.source_id == rosie)?;
    let StackEntryKind::TriggeredAbility { trigger_event, .. } = &entry.kind else {
        panic!("expected Rosie's triggered ability");
    };
    trigger_event.as_ref()
}

fn gond_board() -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let morph = scenario.add_real_card(P0, "Glacial Stalker", Zone::Hand, db);
    let gond = scenario.add_real_card(P0, "Presence of Gond", Zone::Hand, db);
    let rosie = scenario.add_real_card(P0, "Rosie Cotton of South Lane", Zone::Battlefield, db);
    let bounce = scenario.add_real_card(P1, "Unsummon", Zone::Hand, db);
    scenario.add_real_card(P0, "Fervor", Zone::Battlefield, db);
    scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::Colorless, 9);
    fund(&mut runner, P0, ManaType::Green, 1);
    fund(&mut runner, P0, ManaType::Blue, 1);
    fund(&mut runner, P1, ManaType::Blue, 1);
    let card_id = runner.state().objects[&morph].card_id;
    runner
        .act(GameAction::PlayFaceDown {
            object_id: morph,
            card_id,
        })
        .unwrap();
    pass_top(&mut runner);
    assert!(runner.state().objects[&morph].face_down);
    commit_spell(&mut runner, gond, Some(morph));
    pass_top(&mut runner);
    assert_eq!(
        runner.state().objects[&gond].attached_to,
        Some(morph.into())
    );
    (runner, morph, rosie, bounce)
}

fn turn_up(runner: &mut GameRunner, morph: ObjectId) {
    runner
        .act(GameAction::TurnFaceUp {
            object_id: morph,
            x: Some(0),
        })
        .unwrap();
    assert!(!runner.state().objects[&morph].face_down);
}

#[test]
fn face_down_creation_is_viewer_independent_and_not_filled_by_later_turn_up() {
    let (runner, morph, rosie, _) = gond_board();
    let source = pin(&runner, morph);
    let checkpoint = runner.state().clone();
    for face_up in [false, true] {
        let mut runner = GameRunner::from_state(checkpoint.clone());
        let stack = activate_token(&mut runner, morph);
        if face_up {
            turn_up(&mut runner, morph);
            assert_eq!(pin(&runner, morph), source);
        }
        assert!(token_events(&pass_top(&mut runner)).is_empty());
        assert_parked_origin(&runner, stack, source);
        let before = runner.state().clone();
        let events = decline_jinnie(&mut runner);
        let expected = face_up.then_some(source);
        let created = only_creation(&events);
        let token = assert_creation(created, morph, Some(stack), expected);

        let after = runner.state();
        assert_creation(
            rosie_prompt_event(after, rosie).unwrap(),
            morph,
            Some(stack),
            expected,
        );
        let restored = restore(trusted_snapshot(after));
        assert_creation(
            rosie_prompt_event(&restored, rosie).unwrap(),
            morph,
            Some(stack),
            expected,
        );
        for (viewer, view) in [
            (P0, filter_state_for_viewer(after, P0)),
            (P1, filter_state_for_viewer(after, P1)),
            (PlayerId(255), filter_state_for_unseated_viewer(after)),
        ] {
            let projected = filter_events_for_viewer(&events, after, viewer);
            assert_creation(only_creation(&projected), morph, Some(stack), expected);
            let prompt = rosie_prompt_event(&view, rosie);
            if viewer == P0 {
                assert!(prompt.is_some(), "the trigger controller retains its event");
            }
            if let Some(event) = prompt {
                assert_creation(event, morph, Some(stack), expected);
            }
        }

        let log = resolve_log_entries(std::slice::from_ref(created), &before, after);
        let GameEvent::TokenCreated { name, .. } = created else {
            unreachable!();
        };
        assert_eq!(log.len(), 1);
        assert_eq!(
            log[0].segments,
            [
                LogSegment::CardName {
                    name: name.clone(),
                    object_id: token,
                },
                LogSegment::Text(" token is created".into()),
            ]
        );

        runner.choose_first_legal_target().unwrap();
        if !face_up {
            turn_up(&mut runner, morph);
        }
        assert_creation(
            rosie_stack_event(runner.state(), rosie).unwrap(),
            morph,
            Some(stack),
            expected,
        );
        let reopened = restore(trusted_snapshot(runner.state()));
        assert_creation(
            rosie_stack_event(&reopened, rosie).unwrap(),
            morph,
            Some(stack),
            expected,
        );
        for view in [
            filter_state_for_viewer(&reopened, P0),
            filter_state_for_viewer(&reopened, P1),
            filter_state_for_unseated_viewer(&reopened),
        ] {
            if let Some(event) = rosie_stack_event(&view, rosie) {
                assert_creation(event, morph, Some(stack), expected);
            }
        }
    }
}

#[test]
fn public_departure_publishes_the_announced_pin_not_the_graveyard_successor() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Sky Skiff", Zone::Battlefield, db);
    let roads = scenario.add_real_card(P0, "Country Roads", Zone::Battlefield, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::White, 2);
    let source = pin(&runner, roads);
    let stack = activate_token(&mut runner, roads);
    assert_eq!(runner.state().objects[&roads].zone, Zone::Graveyard);
    assert_ne!(pin(&runner, roads), source);
    assert_creation(
        only_creation(&pass_top(&mut runner)),
        roads,
        Some(stack),
        Some(source),
    );
}

#[test]
fn departing_face_up_stays_public_even_when_the_successor_is_in_hand() {
    let (mut runner, morph, _, bounce) = gond_board();
    turn_up(&mut runner, morph);
    let source = pin(&runner, morph);
    let stack = activate_token(&mut runner, morph);
    runner.act(GameAction::PassPriority).unwrap();
    commit_spell(&mut runner, bounce, Some(morph));
    assert!(token_events(&pass_top(&mut runner)).is_empty());
    assert_eq!(runner.state().objects[&morph].zone, Zone::Hand);
    assert_ne!(pin(&runner, morph), source);
    assert_eq!(top(&runner), stack);
    assert!(token_events(&pass_top(&mut runner)).is_empty());
    assert_parked_origin(&runner, stack, source);
    assert_creation(
        only_creation(&decline_jinnie(&mut runner)),
        morph,
        Some(stack),
        Some(source),
    );
}

#[test]
fn returned_maker_reaches_every_viewer_alike() {
    let (board, morph, rosie, bounce) = gond_board();
    let checkpoint = board.state().clone();
    for face_up in [false, true] {
        let mut runner = GameRunner::from_state(checkpoint.clone());
        if face_up {
            turn_up(&mut runner, morph);
        }
        let source = pin(&runner, morph);
        let stack = activate_token(&mut runner, morph);
        runner.act(GameAction::PassPriority).unwrap();
        commit_spell(&mut runner, bounce, Some(morph));
        assert!(token_events(&pass_top(&mut runner)).is_empty());
        assert_eq!(runner.state().objects[&morph].zone, Zone::Hand);
        assert!(token_events(&pass_top(&mut runner)).is_empty());
        let events = decline_jinnie(&mut runner);

        // Only a maker that was face up when it left has its occurrence published.
        let expected = face_up.then_some(source);
        assert_creation(only_creation(&events), morph, Some(stack), expected);
        let after = runner.state();
        for (viewer, view) in [
            (P0, filter_state_for_viewer(after, P0)),
            (P1, filter_state_for_viewer(after, P1)),
            (PlayerId(255), filter_state_for_unseated_viewer(after)),
        ] {
            let projected = filter_events_for_viewer(&events, after, viewer);
            assert_creation(only_creation(&projected), morph, Some(stack), expected);
            let prompt = rosie_prompt_event(&view, rosie);
            if viewer == P0 {
                assert!(prompt.is_some(), "the trigger controller retains its event");
            }
            if let Some(event) = prompt {
                assert_creation(event, morph, Some(stack), expected);
            }
        }
    }
}

#[test]
fn delayed_tokens_publish_only_the_same_turn_departure() {
    let db = shared_card_db().expect("integration card fixture");
    for extra_upkeep in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::Untap);
        for player in [P0, P1] {
            scenario.with_library_top(player, &["Forest", "Forest"]);
        }
        let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
        let eagles = scenario.add_real_card(P0, "The Eagles Are Coming!", Zone::Hand, db);
        scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
        let haze = extra_upkeep.then(|| {
            scenario
                .add_enchantment_from_oracle(
                    P0,
                    "Paradox Haze",
                    "Enchant player\nAt the beginning of enchanted player's first upkeep each turn, that player gets an additional upkeep step after this step.",
                )
                .with_subtypes(vec!["Aura"])
                .id()
        });
        let mut runner = scenario.build();
        if let Some(haze) = haze {
            attach_to_player(runner.state_mut(), haze, P0);
            reindex_object_triggers(runner.state_mut(), haze);
        }
        runner.advance_to_upkeep();
        if let Some(haze) = haze {
            assert_eq!(runner.state().stack.back().unwrap().source_id, haze);
            pass_top(&mut runner);
            assert_eq!(runner.state().extra_phases.len(), 1);
        }
        fund(&mut runner, P0, ManaType::White, 2);
        let turn = runner.state().turn_number;
        let (spell_entry, source) = commit_spell(&mut runner, eagles, Some(bear));
        assert!(token_events(&pass_top(&mut runner)).is_empty());
        assert_eq!(runner.state().delayed_triggers.len(), 1);
        assert_eq!(runner.state().objects[&eagles].zone, Zone::Graveyard);
        for _ in 0..64 {
            if runner
                .state()
                .stack
                .back()
                .is_some_and(|entry| entry.source_id == eagles)
            {
                break;
            }
            let action = match runner.state().waiting_for {
                WaitingFor::Priority { .. } => GameAction::PassPriority,
                WaitingFor::DeclareAttackers { .. } => GameAction::DeclareAttackers {
                    attacks: vec![],
                    bands: vec![],
                },
                ref other => panic!("unexpected prompt before the delayed trigger: {other:?}"),
            };
            runner.act(action).unwrap();
        }
        let entry = runner
            .state()
            .stack
            .back()
            .expect("Eagles' delayed trigger");
        assert_eq!(entry.source_id, eagles);
        assert_ne!(entry.id, spell_entry);
        let stack = entry.id;
        assert_eq!(runner.state().phase, Phase::Upkeep);
        assert_eq!(runner.state().turn_number == turn, extra_upkeep);
        assert!(token_events(&pass_top(&mut runner)).is_empty());
        assert_parked_origin(&runner, stack, source);
        assert_creation(
            only_creation(&decline_jinnie(&mut runner)),
            eagles,
            Some(stack),
            extra_upkeep.then_some(source),
        );
    }
}

/// Both players' real opening hands from ten-card libraries, with P1 on the play. The first
/// shuffle that deals P0 the Chancellor, Gemstone Caverns and Brainstorm is used.
fn opening_hand_with_chancellor() -> (GameRunner, [ObjectId; 3]) {
    let db = shared_card_db().expect("integration card fixture");
    for seed in 0..256 {
        let mut scenario = GameScenario::new_n_player(2, seed);
        let chancellor = scenario
            .add_creature_to_library_top(P0, "Chancellor of the Forge", 5, 5)
            .with_mana_cost(parse_mtgjson_mana_cost("{4}{R}{R}{R}"))
            .with_subtypes(vec!["Phyrexian", "Giant"])
            .from_oracle_text_with_keywords(
                &[],
                "You may reveal this card from your opening hand. If you do, at the beginning of the first upkeep, create a 1/1 red Phyrexian Goblin creature token with haste.\nWhen this creature enters, create X 1/1 red Phyrexian Goblin creature tokens with haste, where X is the number of creatures you control.",
            )
            .id();
        let caverns = scenario.add_real_card(P0, "Gemstone Caverns", Zone::Library, db);
        let brainstorm = scenario.add_real_card(P0, "Brainstorm", Zone::Library, db);
        for (player, forests) in [(P0, 7), (P1, 10)] {
            for _ in 0..forests {
                scenario.add_real_card(player, "Forest", Zone::Library, db);
            }
        }
        let mut runner = scenario.build();
        let state = runner.state_mut();
        state.waiting_for = start_game_with_starting_player(state, P1).waiting_for;
        let wanted = [chancellor, caverns, brainstorm];
        if wanted
            .iter()
            .all(|id| runner.state().objects[id].zone == Zone::Hand)
        {
            return (runner, wanted);
        }
    }
    panic!("no shuffle dealt the three cards");
}

fn last_token_command_origin(state: &GameState) -> TokenCreationOrigin {
    state
        .resolved_rules_journal
        .entries()
        .iter()
        .filter_map(|entry| match entry.command.as_ref()? {
            ResolvedRulesCommand::TokenCreation(command) => match &command.body {
                ResolvedTokenBody::Spec { spec, .. } => Some(*spec.creation_origin.get()),
                ResolvedTokenBody::Copy { .. } => None,
            },
            _ => None,
        })
        .next_back()
        .expect("the token's creation is journaled")
}

/// CR 103.6 + CR 400.2: the Chancellor's card is still in a hidden zone when its token is made.
/// The engine knows which occurrence made it, and the event leaves that out for everyone.
/// `source_id` still carries the card's bare object id, as it did before these fields.
#[test]
fn revealed_opening_hand_occurrence_is_withheld_in_hand_or_after_brainstorm() {
    let (mut runner, [chancellor, caverns, brainstorm]) = opening_hand_with_chancellor();
    for _ in 0..2 {
        let WaitingFor::MulliganDecision { pending, .. } = &runner.state().waiting_for else {
            panic!("expected opening hands to be kept");
        };
        let player = pending[0].player;
        apply(
            runner.state_mut(),
            player,
            GameAction::MulliganDecision {
                choice: MulliganChoice::Keep,
            },
        )
        .unwrap();
    }
    // Reveal the Chancellor, and begin with Gemstone Caverns by exiling a Forest.
    let mut accepted = Vec::new();
    for _ in 0..3 {
        let action = match &runner.state().waiting_for {
            WaitingFor::OptionalEffectChoice { source_id, .. } => {
                accepted.push(*source_id);
                GameAction::DecideOptionalEffect { accept: true }
            }
            WaitingFor::EffectZoneChoice { cards, .. } => GameAction::SelectCards {
                cards: vec![*cards
                    .iter()
                    .find(|id| runner.state().objects[id].name == "Forest")
                    .expect("a Forest to exile")],
            },
            other => panic!("unexpected prompt before the game begins: {other:?}"),
        };
        runner.act(action).unwrap();
    }
    accepted.sort();
    assert_eq!(accepted, [chancellor, caverns]);
    assert_eq!(runner.state().objects[&caverns].zone, Zone::Battlefield);
    if runner.state().phase != Phase::Upkeep {
        runner.advance_to_upkeep();
    }
    assert_eq!(runner.state().active_player, P1);
    let entry = runner
        .state()
        .stack
        .back()
        .expect("opening-hand delayed trigger");
    assert_eq!(entry.source_id, chancellor);
    let stack = entry.id;
    let hand = pin(&runner, chancellor);
    assert_eq!(runner.state().objects[&chancellor].zone, Zone::Hand);
    let checkpoint = runner.state().clone();
    for move_to_library in [false, true] {
        let mut runner = GameRunner::from_state(checkpoint.clone());
        if move_to_library {
            // P1 has priority first in their own upkeep.
            runner.act(GameAction::PassPriority).unwrap();
            assert_eq!(
                runner.state().waiting_for,
                WaitingFor::Priority { player: P0 }
            );
            let ability_index = runner.state().objects[&caverns]
                .abilities
                .iter()
                .position(is_mana_ability)
                .expect("Gemstone Caverns' mana ability");
            runner
                .act(GameAction::ActivateAbility {
                    source_id: caverns,
                    ability_index,
                    payment_mode: CastPaymentMode::Auto,
                })
                .unwrap();
            runner
                .act(GameAction::ChooseManaColor {
                    choice: ManaChoice::SingleColor(ManaType::Blue),
                    count: 1,
                })
                .unwrap();
            commit_spell(&mut runner, brainstorm, None);
            pass_top(&mut runner);
            let WaitingFor::EffectZoneChoice { cards, .. } = &runner.state().waiting_for else {
                panic!("Brainstorm asks for two hand cards");
            };
            assert!(cards.contains(&chancellor));
            let second = *cards.iter().find(|&&id| id != chancellor).unwrap();
            runner
                .act(GameAction::SelectCards {
                    cards: vec![chancellor, second],
                })
                .unwrap();
            assert_eq!(runner.state().objects[&chancellor].zone, Zone::Library);
            assert_ne!(pin(&runner, chancellor), hand);
        }
        assert_eq!(top(&runner), stack);
        let events = pass_top(&mut runner);
        assert_eq!(
            last_token_command_origin(runner.state()),
            TokenCreationOrigin {
                stack_entry: Some(stack),
                source_incarnation: Some(hand),
            },
            "reach: the engine knows the card in hand"
        );
        assert_creation(only_creation(&events), chancellor, Some(stack), None);
    }
}

#[test]
fn ordinary_batches_keep_the_spell_and_replacement_host_origins_separate() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let took = scenario.add_real_card(P0, "Peregrin Took", Zone::Battlefield, db);
    let desire = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Heart's Desire",
            false,
            "Create a 1/1 white Human creature token. (Then exile this card. You may cast the creature later from exile.)",
        )
        .id();
    let instigator = scenario.add_real_card(P0, "Goblin Instigator", Zone::Hand, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::Red, 2);
    let took_pin = pin(&runner, took);
    let (entry, spell_pin) = commit_spell(&mut runner, desire, None);
    let events = pass_top(&mut runner);
    let creations = token_events(&events);
    assert_eq!(creations.len(), 2);
    let named = |wanted: &str| {
        creations
            .iter()
            .copied()
            .find(|event| matches!(event, GameEvent::TokenCreated { name, .. } if name == wanted))
            .expect("both the printed token and the additional Food are created")
    };
    assert_creation(named("Human"), desire, Some(entry), Some(spell_pin));
    assert_creation(named("Food"), took, None, Some(took_pin));

    let (cast_entry, _) = commit_spell(&mut runner, instigator, None);
    assert!(token_events(&pass_top(&mut runner)).is_empty());
    let trigger_entry = top(&runner);
    assert_ne!(trigger_entry, cast_entry);
    let creature_pin = pin(&runner, instigator);
    let events = pass_top(&mut runner);
    let creations = token_events(&events);
    assert_eq!(creations.len(), 2);
    let goblin = creations
        .iter()
        .find(|event| matches!(event, GameEvent::TokenCreated { name, .. } if name == "Goblin"))
        .expect("the Instigator trigger made a Goblin");
    assert_creation(goblin, instigator, Some(trigger_entry), Some(creature_pin));
}

fn assert_redirected(
    events: &[GameEvent],
    count: usize,
    source: ObjectId,
    entry: ObjectId,
    origin: ObjectIncarnationRef,
) {
    let created = token_events(events);
    assert_eq!(created.len(), count);
    for event in created {
        let token = assert_creation(event, source, Some(entry), Some(origin));
        let zones: Vec<_> = events
            .iter()
            .filter_map(|event| match event {
                GameEvent::ZoneChanged {
                    object_id,
                    from,
                    to,
                    ..
                } if *object_id == token => Some((*from, *to)),
                _ => None,
            })
            .collect();
        assert_eq!(
            zones,
            [(None, Zone::Exile)],
            "the token was created in exile"
        );
    }
}

#[test]
fn redirected_tokens_keep_the_creator_from_ordinary_liminal_and_direct_copy_batches() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["Forest", "Forest"]);
    let moonlight = scenario.add_real_card(P0, "Hallowed Moonlight", Zone::Hand, db);
    let recruit = scenario.add_real_card(P0, "Recruit the Worthy", Zone::Hand, db);
    let rite = scenario.add_real_card(P0, "Rite of Replication", Zone::Hand, db);
    let watchdog = scenario.add_real_card(P0, "Faithful Watchdog", Zone::Battlefield, db);
    let feldon = scenario.add_real_card(P0, "Feldon of the Third Path", Zone::Battlefield, db);
    let metamorph = scenario.add_real_card(P0, "Phyrexian Metamorph", Zone::Graveyard, db);
    let vat = scenario.add_real_card(P0, "Mimic Vat", Zone::Battlefield, db);
    scenario.add_real_card(P0, "March of the Machines", Zone::Battlefield, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::White, 3);
    fund(&mut runner, P0, ManaType::Red, 3);
    commit_spell(&mut runner, moonlight, None);
    pass_top(&mut runner);

    let (entry, origin) = commit_spell(&mut runner, recruit, None);
    assert_redirected(&pass_top(&mut runner), 1, recruit, entry, origin);

    let feldon_pin = pin(&runner, feldon);
    let entry = activate(&mut runner, feldon, 0, Some(metamorph));
    assert!(token_events(&pass_top(&mut runner)).is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ));
    assert!(token_events(&choose_replacement(&mut runner, 0)).is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::CopyTargetChoice { .. }
    ));
    let events = choose_target(&mut runner, vat);
    assert!(matches!(
        only_creation(&events),
        GameEvent::TokenCreated { name, .. } if name == "Mimic Vat"
    ));
    assert_redirected(&events, 1, feldon, entry, feldon_pin);

    // A copy that seeds its own entry counters is created without a liminal entry.
    fund(&mut runner, P0, ManaType::Blue, 4);
    let (entry, origin) = commit_spell(&mut runner, rite, Some(watchdog));
    assert_redirected(&pass_top(&mut runner), 1, rite, entry, origin);
}

#[test]
fn a_vanilla_copy_publishes_the_spell_origin_in_the_liminal_commit() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let counterpart = scenario.add_real_card(P0, "Cackling Counterpart", Zone::Hand, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::Blue, 3);

    let (entry, origin) = commit_spell(&mut runner, counterpart, Some(bear));
    let events = pass_top(&mut runner);
    let token = assert_creation(
        only_creation(&events),
        counterpart,
        Some(entry),
        Some(origin),
    );
    assert_eq!(runner.state().objects[&token].name, "Grizzly Bears");
    assert_eq!(runner.state().objects[&token].zone, Zone::Battlefield);
    assert!(runner.state().pending_token_battlefield_entry.is_none());
}

fn clear_saved_origins(value: &mut Value) -> usize {
    match value {
        Value::Object(fields) => {
            let removed = usize::from(fields.remove("creation_origin").is_some());
            removed + fields.values_mut().map(clear_saved_origins).sum::<usize>()
        }
        Value::Array(values) => values.iter_mut().map(clear_saved_origins).sum(),
        _ => 0,
    }
}

#[test]
fn parked_embalm_copy_emits_only_after_its_color_choice_and_uses_its_saved_origin() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let vizier = scenario.add_real_card(P0, "Vizier of Many Faces", Zone::Graveyard, db);
    let painter = scenario.add_real_card(P0, "Painter's Servant", Zone::Battlefield, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::Blue, 5);
    let source = pin(&runner, vizier);
    let index = runner.state().objects[&vizier]
        .abilities
        .iter()
        .position(|ability| matches!(*ability.effect, Effect::CopyTokenOf { .. }))
        .expect("Embalm ability");
    let entry = activate(&mut runner, vizier, index, None);
    assert!(token_events(&pass_top(&mut runner)).is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ));
    assert!(token_events(&choose_replacement(&mut runner, 0)).is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::CopyTargetChoice { .. }
    ));
    assert!(token_events(&choose_target(&mut runner, painter)).is_empty());

    let WaitingFor::NamedChoice { options, .. } = &runner.state().waiting_for else {
        panic!("the Painter's Servant token is waiting for a color");
    };
    let choice = options[0].clone();
    let parked = runner
        .state()
        .pending_token_battlefield_entry
        .as_ref()
        .unwrap();
    assert_eq!(parked.source_id, vizier);
    assert_eq!(parked.creation_origin.get().stack_entry, Some(entry));
    assert_eq!(
        parked.creation_origin.get().source_incarnation,
        Some(source)
    );

    let saved = trusted_snapshot(runner.state());
    for had_origin in [true, false] {
        let mut snapshot = saved.clone();
        if !had_origin {
            assert!(clear_saved_origins(&mut snapshot) > 0);
        }
        let mut reopened = GameRunner::from_state(restore(snapshot));
        assert_eq!(
            reopened
                .state()
                .pending_token_battlefield_entry
                .as_ref()
                .unwrap()
                .creation_origin
                .get()
                .is_empty(),
            !had_origin,
        );
        let events = reopened
            .act(GameAction::ChooseOption {
                choice: choice.clone(),
            })
            .unwrap()
            .events;
        assert_creation(
            only_creation(&events),
            vizier,
            had_origin.then_some(entry),
            had_origin.then_some(source),
        );
        assert!(reopened.state().pending_token_battlefield_entry.is_none());
    }
}

#[test]
fn nonliminal_copy_with_seeded_counters_attributes_creation_to_grist_not_the_donor() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let grist = scenario.add_real_card(P0, "Grist, Voracious Larva", Zone::Battlefield, db);
    let watchdog = scenario.add_real_card(P0, "Faithful Watchdog", Zone::Graveyard, db);
    let mut runner = scenario.build();
    // Starting board: Grist turned over some turns ago and has been activated since.
    transform_permanent(runner.state_mut(), grist, &mut Vec::new()).unwrap();
    let object = runner.state_mut().objects.get_mut(&grist).unwrap();
    object
        .counters_mut(Reader::Outside)
        .insert(CounterType::Loyalty, 7);
    object.set_loyalty(Some(7));
    let index = object
        .abilities
        .iter()
        .position(|ability| ability.cost == Some(AbilityCost::Loyalty { amount: -6 }))
        .expect("Grist's -6");
    let source = pin(&runner, grist);
    let entry = activate(&mut runner, grist, index, None);

    let events = pass_top(&mut runner);
    let token = assert_creation(only_creation(&events), grist, Some(entry), Some(source));
    let copy = &runner.state().objects[&token];
    assert_eq!(copy.name, "Faithful Watchdog");
    assert_eq!(
        copy.counters(Reader::Outside).get(&CounterType::Plus1Plus1),
        Some(&3)
    );
    assert_eq!(runner.state().objects[&watchdog].zone, Zone::Graveyard);
}

fn add_counter_pair(scenario: &mut GameScenario) {
    let db = shared_card_db().expect("integration card fixture");
    for name in ["Hardened Scales", "Branching Evolution"] {
        scenario.add_real_card(P0, name, Zone::Battlefield, db);
    }
}

fn counter_scenario() -> GameScenario {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    add_counter_pair(&mut scenario);
    scenario
}

fn counter_post_actions(runner: &GameRunner) -> &[PendingCounterPostAction] {
    let WaitingFor::ReplacementChoice { candidates, .. } = &runner.state().waiting_for else {
        panic!("the token entry must park the counter ordering choice");
    };
    assert_eq!(candidates.len(), 2);
    &runner
        .state()
        .active_counter_additions()
        .expect("parked counter additions")
        .completion
        .as_ref()
        .expect("parked token entry completion")
        .post_actions
}

fn assert_counter_origin(
    origin: &TokenCreationOrigin,
    stack: ObjectId,
    source: ObjectIncarnationRef,
) {
    assert_eq!(origin.stack_entry, Some(stack));
    assert_eq!(origin.source_incarnation, Some(source));
}

#[test]
fn copying_with_an_additional_entry_counter_keeps_the_origin_across_modification_resume() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = counter_scenario();
    let lake = scenario.add_real_card(P0, "Littjara Mirrorlake", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let mut runner = scenario.build();
    runner.state_mut().objects.get_mut(&lake).unwrap().tapped = false;
    fund(&mut runner, P0, ManaType::Green, 4);
    fund(&mut runner, P0, ManaType::Blue, 1);
    let source = pin(&runner, lake);
    let index = activated_ability_definitions(runner.state(), lake)
        .into_iter()
        .find(|(_, ability)| matches!(*ability.effect, Effect::CopyTokenOf { .. }))
        .expect("Mirrorlake's copy ability")
        .0;
    let entry = activate(&mut runner, lake, index, Some(bear));
    assert_eq!(runner.state().objects[&lake].zone, Zone::Graveyard);

    assert!(token_events(&pass_top(&mut runner)).is_empty());
    let origin = counter_post_actions(&runner)
        .iter()
        .find_map(|action| match action {
            PendingCounterPostAction::ApplyCopyTokenModificationsAndFinalize {
                creation_origin,
                ..
            } => Some(creation_origin.get()),
            _ => None,
        })
        .expect("the paused counter is a copy modification, not a seeded counter");
    assert_counter_origin(origin, entry, source);
    assert_creation(
        only_creation(&choose_replacement(&mut runner, 0)),
        lake,
        Some(entry),
        Some(source),
    );
}

#[test]
fn a_counter_paused_ordinary_token_emits_once_with_its_trigger_origin() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = counter_scenario();
    let ooze = scenario.add_real_card(P0, "Printlifter Ooze", Zone::Hand, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::Green, 7);
    let card_id = runner.state().objects[&ooze].card_id;
    runner
        .act(GameAction::PlayFaceDown {
            object_id: ooze,
            card_id,
        })
        .unwrap();
    pass_top(&mut runner);
    assert!(runner.state().objects[&ooze].face_down);
    let source = pin(&runner, ooze);
    turn_up(&mut runner, ooze);
    let entry = top(&runner);

    assert!(token_events(&pass_top(&mut runner)).is_empty());
    let origin = counter_post_actions(&runner)
        .iter()
        .find_map(|action| match action {
            PendingCounterPostAction::FinalizeTokenEntry {
                creation_origin, ..
            } => Some(creation_origin.get()),
            _ => None,
        })
        .expect("the ordinary token entry is parked");
    assert_counter_origin(origin, entry, source);
    assert_creation(
        only_creation(&choose_replacement(&mut runner, 0)),
        ooze,
        Some(entry),
        Some(source),
    );
}

#[test]
fn a_copy_paused_on_seeded_counters_emits_once_with_its_spell_origin() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let watchdog = scenario.add_real_card(P0, "Faithful Watchdog", Zone::Battlefield, db);
    add_counter_pair(&mut scenario);
    let rite = scenario.add_real_card(P0, "Rite of Replication", Zone::Hand, db);
    let mut runner = scenario.build();
    fund(&mut runner, P0, ManaType::Blue, 4);
    let (entry, source) = commit_spell(&mut runner, rite, Some(watchdog));

    assert!(token_events(&pass_top(&mut runner)).is_empty());
    let origin = counter_post_actions(&runner)
        .iter()
        .find_map(|action| match action {
            PendingCounterPostAction::FinalizeCopyTokenEntry {
                creation_origin, ..
            } => Some(creation_origin.get()),
            _ => None,
        })
        .expect("seeded counters parked the copy entry");
    assert_counter_origin(origin, entry, source);
    assert_creation(
        only_creation(&choose_replacement(&mut runner, 0)),
        rite,
        Some(entry),
        Some(source),
    );
}

fn record_action(
    runner: &mut GameRunner,
    log: &mut ReplayLog,
    action: GameAction,
) -> Vec<GameEvent> {
    let actor = runner
        .state()
        .waiting_for
        .acting_player()
        .expect("an acting player");
    let events = runner.act(action.clone()).unwrap().events;
    log.push_action_with_events(actor, action, &events);
    events
}

fn record_rosie_prompt(
    checkpoint: &GameState,
    morph: ObjectId,
    face_up: bool,
) -> (GameRunner, ReplayLog, Vec<GameEvent>, ObjectId) {
    let mut runner = GameRunner::from_state(checkpoint.clone());
    let mut log = ReplayLog::new(ReplayHeader {
        accepted_registrations: None,
        format_config: checkpoint.format_config.clone(),
        match_config: Default::default(),
        player_count: 2,
        first_player: Some(0),
        seed: 42,
        deck_data: None,
    });
    let ability_index = token_ability_index(&runner, morph);
    record_action(
        &mut runner,
        &mut log,
        GameAction::ActivateAbility {
            source_id: morph,
            ability_index,
            payment_mode: CastPaymentMode::Auto,
        },
    );
    let stack = top(&runner);
    if face_up {
        record_action(
            &mut runner,
            &mut log,
            GameAction::TurnFaceUp {
                object_id: morph,
                x: Some(0),
            },
        );
    }
    for _ in 0..4 {
        if !matches!(runner.state().waiting_for, WaitingFor::Priority { .. }) {
            break;
        }
        let events = record_action(&mut runner, &mut log, GameAction::PassPriority);
        assert!(token_events(&events).is_empty());
    }
    let source = ObjectIncarnationRef::from_object(&checkpoint.objects[&morph]);
    assert_parked_origin(&runner, stack, source);
    let WaitingFor::ReplacementChoice { candidates, .. } = &runner.state().waiting_for else {
        panic!("expected Jinnie Fay's optional choice");
    };
    let index = candidates
        .iter()
        .position(|choice| choice.description == "Decline")
        .unwrap();
    let events = record_action(
        &mut runner,
        &mut log,
        GameAction::ChooseReplacement { index },
    );
    (runner, log, events, stack)
}

fn creation_wire(event: &GameEvent) -> Value {
    assert!(matches!(event, GameEvent::TokenCreated { .. }));
    serde_json::to_value(event).unwrap()
}

#[test]
fn action_replay_preserves_the_emitted_and_retained_creation_data() {
    let (runner, morph, rosie, _) = gond_board();
    let source = pin(&runner, morph);
    let checkpoint = runner.state();
    for face_up in [false, true] {
        let (live, log, events, stack) = record_rosie_prompt(checkpoint, morph, face_up);
        let emitted = only_creation(&events);
        assert_creation(emitted, morph, Some(stack), face_up.then_some(source));
        let wire = creation_wire(emitted);
        let encoded = serde_json::to_string(&log).unwrap();
        let decoded: ReplayLog = serde_json::from_str(&encoded).unwrap();
        let mut reapplied = checkpoint.clone();
        let mut reapplied_events = Vec::new();
        for recorded in &decoded.actions {
            reapplied_events.extend(
                apply(&mut reapplied, recorded.actor, recorded.action.clone())
                    .unwrap()
                    .events,
            );
        }
        assert_eq!(creation_wire(only_creation(&reapplied_events)), wire);

        let mut player = ReplayPlayer::from_test_checkpoint(decoded, checkpoint.clone());
        let count = player.len();
        let replayed = player.seek(count).unwrap();
        let retained = rosie_prompt_event(replayed, rosie).unwrap();
        let live_retained = rosie_prompt_event(live.state(), rosie).unwrap();
        assert_eq!(creation_wire(live_retained), wire);
        assert_eq!(creation_wire(retained), creation_wire(live_retained));

        let mut mismatched = retained.clone();
        let GameEvent::TokenCreated {
            source_incarnation, ..
        } = &mut mismatched
        else {
            unreachable!();
        };
        *source_incarnation = DisplayOnly::new((!face_up).then_some(source));
        assert_eq!(
            retained, &mismatched,
            "event equality is not a wire comparison"
        );
        assert_ne!(creation_wire(retained), creation_wire(&mismatched));
    }
}

#[derive(Clone, Copy)]
enum CreationEdit {
    StackEntry,
    SourceOccurrence,
    RulesSource,
}

impl CreationEdit {
    fn apply(self, event: &mut GameEvent) {
        let GameEvent::TokenCreated {
            source_id,
            stack_entry,
            source_incarnation,
            ..
        } = event
        else {
            panic!("expected a retained creation");
        };
        match self {
            Self::StackEntry => *stack_entry = DisplayOnly::default(),
            Self::SourceOccurrence => *source_incarnation = DisplayOnly::default(),
            Self::RulesSource => *source_id = ObjectId(0),
        }
    }
}

#[test]
fn retained_creation_origin_does_not_identify_a_prompt_or_its_stack_fence() {
    let (runner, morph, rosie, _) = gond_board();
    let (live, _, events, stack) = record_rosie_prompt(runner.state(), morph, true);
    let prompt = live.state();
    assert_creation(
        only_creation(&events),
        morph,
        Some(stack),
        Some(pin(&live, morph)),
    );
    let prompt_id = |state: &GameState| {
        let projected = filter_state_for_viewer(state, P0);
        derive_filtered_views(state, &projected, Some(P0))
            .waiting_for_identity
            .expect("the prompt has a delivered identity")
    };
    let rules = rules_projection(&prompt.waiting_for).unwrap();
    let original = rosie_prompt_event(prompt, rosie).unwrap();
    let id = prompt_id(prompt);

    let mut stacked = GameRunner::from_state(prompt.clone());
    stacked.choose_first_legal_target().unwrap();
    let entry = stacked.state().stack.back().expect("Rosie is on the stack");
    let fence = StackResolutionEntryFence::capture(entry);
    assert!(fence.matches_captured_entry(entry));
    for edit in [
        CreationEdit::StackEntry,
        CreationEdit::SourceOccurrence,
        CreationEdit::RulesSource,
    ] {
        let display_only = !matches!(edit, CreationEdit::RulesSource);
        let mut changed = prompt.clone();
        let WaitingFor::TriggerTargetSelection {
            trigger_event: Some(event),
            ..
        } = &mut changed.waiting_for
        else {
            panic!("Rosie's prompt retained the creation");
        };
        edit.apply(event);
        assert_ne!(creation_wire(event), creation_wire(original));
        assert_eq!(prompt_id(&changed) == id, display_only);
        assert_eq!(
            rules_projection(&changed.waiting_for).unwrap() == rules,
            display_only
        );
        if display_only {
            assert_eq!(
                prompt.loop_fingerprint_for_test(),
                changed.loop_fingerprint_for_test()
            );
            assert!(loop_states_equal_modulo_resources(prompt, &changed));
        }

        let mut edited_entry = entry.clone();
        let StackEntryKind::TriggeredAbility {
            trigger_event: Some(event),
            ..
        } = &mut edited_entry.kind
        else {
            panic!("Rosie's stack entry retained the creation");
        };
        edit.apply(event);
        assert_eq!(fence.matches_captured_entry(&edited_entry), display_only);
    }
}
