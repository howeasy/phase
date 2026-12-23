//! "That player or that planeswalker's controller" after "target player or
//! planeswalker": a targeted planeswalker's controller does what the sentence
//! says (CR 109.4 + CR 608.2c). The planeswalker is owned by P1 and controlled by
//! P2, so its controller is neither the caster nor its owner.

use engine::game::object_reads::Reader;
use engine::game::players::teammates;
use engine::game::scenario::{CastCommit, GameRunner, GameScenario, P0, P1};
use engine::parser::oracle::parse_oracle_text;
use engine::types::ability::{
    AbilityDefinition, ControllerRef, Effect, TargetFilter, TargetRef, TypedFilter,
};
use engine::types::actions::GameAction;
use engine::types::confirmed_misparse::ConfirmedMisparses;
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::format::FormatConfig;
use engine::types::game_state::{CastPaymentMode, GameState, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{parse_mtgjson_mana_cost, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const P2: PlayerId = PlayerId(2);
const P3: PlayerId = PlayerId(3);

const BOLAS_NAME: &str = "Nicol Bolas, Planeswalker";
const BOLAS: &str = "[+3]: Destroy target noncreature permanent.\n[\u{2212}2]: Gain control of target creature.\n[\u{2212}9]: Nicol Bolas deals 7 damage to target player or planeswalker. That player or that planeswalker's controller discards seven cards, then sacrifices seven permanents of their choice.";
const BLIGHTNING: &str = "Blightning deals 3 damage to target player or planeswalker. That player or that planeswalker's controller discards two cards.";
const RAKDOS_RETURN: &str = "Rakdos's Return deals X damage to target opponent or planeswalker. That player or that planeswalker's controller discards X cards.";
const WORD_OF_SEIZING: &str = "Split second (As long as this spell is on the stack, players can't cast spells or activate abilities that aren't mana abilities.)\nUntap target permanent and gain control of it until end of turn. It gains haste until end of turn.";
const HEALING_SALVE: &str = "Choose one \u{2014}\n\u{2022} Target player gains 3 life.\n\u{2022} Prevent the next 3 damage that would be dealt to any target this turn.";
const HARMS_WAY: &str = "The next 2 damage that a source of your choice would deal to you and/or permanents you control this turn is dealt to any target instead.";
const HEROS_DOWNFALL: &str = "Destroy target creature or planeswalker.";

/// A planeswalker owned by P1 and controlled by P2.
fn borrowed_walker(scenario: &mut GameScenario, loyalty: u32) -> ObjectId {
    scenario
        .add_planeswalker_from_oracle(P1, "Chandra Nalaar", "Chandra", loyalty, "")
        .controlled_by(P2)
        .id()
}

fn hand(scenario: &mut GameScenario, player: PlayerId, count: usize) -> Vec<ObjectId> {
    (0..count)
        .map(|_| scenario.add_card_to_hand(player, "Filler"))
        .collect()
}

fn black_red(scenario: &mut GameScenario, red: usize, black: usize) {
    let mut pool = vec![ManaUnit::new(ManaType::Red, ObjectId(0), false, vec![]); red];
    pool.extend(vec![
        ManaUnit::new(
            ManaType::Black,
            ObjectId(0),
            false,
            vec![]
        );
        black
    ]);
    scenario.with_mana_pool(P0, pool);
}

fn blightning(scenario: &mut GameScenario) -> ObjectId {
    black_red(scenario, 2, 1);
    scenario
        .add_spell_to_hand_from_oracle(P0, "Blightning", false, BLIGHTNING)
        .with_mana_cost(parse_mtgjson_mana_cost("{1}{B}{R}"))
        .id()
}

fn rakdos_return(scenario: &mut GameScenario) -> ObjectId {
    black_red(scenario, 4, 1);
    scenario
        .add_spell_to_hand_from_oracle(P0, "Rakdos's Return", false, RAKDOS_RETURN)
        .with_mana_cost(parse_mtgjson_mana_cost("{X}{B}{R}"))
        .id()
}

fn loyalty(state: &GameState, walker: ObjectId) -> u32 {
    state.objects[&walker]
        .counters(Reader::Outside)
        .get(&CounterType::Loyalty)
        .copied()
        .unwrap_or(0)
}

/// Reach guard: the planeswalker is borrowed, so its owner and controller differ.
fn assert_borrowed(state: &GameState, walker: ObjectId) {
    let object = &state.objects[&walker];
    assert_eq!((object.owner, object.controller), (P1, P2));
}

/// Reach guard: `response` has resolved and `spell` still waits on the stack.
fn assert_response_resolved(state: &GameState, response: ObjectId, spell: ObjectId) {
    assert_eq!(zone(state, response), Zone::Graveyard);
    let waiting: Vec<ObjectId> = state.stack.iter().map(|entry| entry.source_id).collect();
    assert_eq!(waiting, [spell]);
}

fn life(state: &GameState, player: PlayerId) -> i32 {
    state.players[usize::from(player.0)].life
}

fn zone(state: &GameState, id: ObjectId) -> Zone {
    state.objects[&id].zone
}

fn assert_all_in(state: &GameState, cards: &[ObjectId], expected: Zone) {
    for id in cards {
        assert_eq!(zone(state, *id), expected, "card {id:?}");
    }
}

/// The stack is empty and somebody has priority: nothing is left half-resolved.
fn assert_settled(state: &GameState) {
    assert!(state.stack.is_empty(), "stack: {:?}", state.stack);
    assert!(
        matches!(state.waiting_for, WaitingFor::Priority { .. }),
        "waiting for {:?}",
        state.waiting_for
    );
}

fn assert_discard_prompt(state: &GameState, expected: PlayerId, expected_count: usize) {
    let WaitingFor::DiscardChoice { player, count, .. } = &state.waiting_for else {
        panic!("expected a discard prompt, got {:?}", state.waiting_for);
    };
    assert_eq!((*player, *count), (expected, expected_count));
}

fn select(runner: &mut GameRunner, cards: &[ObjectId]) {
    runner
        .act(GameAction::SelectCards {
            cards: cards.to_vec(),
        })
        .expect("the named player chooses");
}

/// The named player is asked for `count` cards, picks the first ones, and
/// exactly those leave the hand.
fn discard_first(runner: &mut GameRunner, player: PlayerId, held: &[ObjectId], count: usize) {
    assert_discard_prompt(runner.state(), player, count);
    select(runner, &held[..count]);
    assert_all_in(runner.state(), &held[..count], Zone::Graveyard);
    assert_all_in(runner.state(), &held[count..], Zone::Hand);
}

/// Blightning at the borrowed planeswalker, or at P1 as a player.
fn blightning_case(at_walker: bool) {
    let mut scenario = GameScenario::new_n_player(3, 7);
    scenario.at_phase(Phase::PreCombatMain);
    let spell = blightning(&mut scenario);
    let walker = borrowed_walker(&mut scenario, 10);
    let mine = hand(&mut scenario, P0, 2);
    let owners = hand(&mut scenario, P1, 4);
    let theirs = hand(&mut scenario, P2, 4);
    let mut runner = scenario.build();
    assert_borrowed(runner.state(), walker);
    let before = [P0, P1, P2].map(|player| life(runner.state(), player));

    let cast = runner.cast(spell);
    let cast = if at_walker {
        cast.target_object(walker)
    } else {
        cast.target_player(P1)
    };
    cast.resolve();

    let (victim, victims_hand, untouched) = if at_walker {
        (P2, &theirs, &owners)
    } else {
        (P1, &owners, &theirs)
    };
    // Reach guard: the spell resolved and dealt its damage to the declared target.
    let damage = if at_walker { [0, 0, 0] } else { [0, -3, 0] };
    for (seat, player) in [P0, P1, P2].into_iter().enumerate() {
        assert_eq!(life(runner.state(), player), before[seat] + damage[seat]);
    }
    assert_eq!(
        loyalty(runner.state(), walker),
        if at_walker { 7 } else { 10 }
    );

    discard_first(&mut runner, victim, victims_hand, 2);
    let state = runner.state();
    assert_settled(state);
    // The same numbers after the resume: the damage was applied once.
    for (seat, player) in [P0, P1, P2].into_iter().enumerate() {
        assert_eq!(life(state, player), before[seat] + damage[seat]);
    }
    assert_eq!(loyalty(state, walker), if at_walker { 7 } else { 10 });
    assert_eq!(zone(state, spell), Zone::Graveyard);
    assert_all_in(state, &mine, Zone::Hand);
    assert_all_in(state, untouched, Zone::Hand);
}

#[test]
fn blightning_on_a_player_makes_that_player_discard() {
    blightning_case(false);
}

#[test]
fn blightning_on_a_planeswalker_makes_its_controller_discard() {
    blightning_case(true);
}

/// Rakdos's Return for X against a hand of five.
fn rakdos_case(at_walker: bool, x: u32) {
    let mut scenario = GameScenario::new_n_player(3, 7);
    scenario.at_phase(Phase::PreCombatMain);
    let spell = rakdos_return(&mut scenario);
    let walker = borrowed_walker(&mut scenario, 10);
    let mine = hand(&mut scenario, P0, 2);
    let owners = hand(&mut scenario, P1, 5);
    let theirs = hand(&mut scenario, P2, 5);
    let mut runner = scenario.build();
    assert_borrowed(runner.state(), walker);
    let before = life(runner.state(), P1);

    let cast = runner.cast(spell).x(x);
    let cast = if at_walker {
        cast.target_object(walker)
    } else {
        cast.target_player(P1)
    };
    cast.resolve();

    let (victim, victims_hand, untouched) = if at_walker {
        (P2, &theirs, &owners)
    } else {
        (P1, &owners, &theirs)
    };
    // Reach guard: the spell resolved and dealt X to the declared target.
    if at_walker {
        assert_eq!(loyalty(runner.state(), walker), 10 - x);
        assert_eq!(life(runner.state(), P1), before);
    } else {
        assert_eq!(loyalty(runner.state(), walker), 10);
        assert_eq!(life(runner.state(), P1), before - x as i32);
    }

    discard_first(&mut runner, victim, victims_hand, x as usize);
    let state = runner.state();
    assert_settled(state);
    // The same numbers after the resume: the damage was applied once.
    if at_walker {
        assert_eq!(loyalty(state, walker), 10 - x);
        assert_eq!(life(state, P1), before);
    } else {
        assert_eq!(loyalty(state, walker), 10);
        assert_eq!(life(state, P1), before - x as i32);
    }
    assert_eq!(zone(state, spell), Zone::Graveyard);
    assert_all_in(state, &mine, Zone::Hand);
    assert_all_in(state, untouched, Zone::Hand);
}

#[test]
fn rakdos_return_on_a_player_makes_that_player_discard_x() {
    rakdos_case(false, 2);
}

#[test]
fn rakdos_return_on_a_planeswalker_makes_its_controller_discard_two() {
    rakdos_case(true, 2);
}

#[test]
fn rakdos_return_on_a_planeswalker_makes_its_controller_discard_three() {
    rakdos_case(true, 3);
}

/// Resolve Bolas's −9 and answer both prompts as the player the sentence names.
fn bolas_case(at_walker: bool, walker_loyalty: u32) {
    let mut scenario = GameScenario::new_n_player(3, 7);
    scenario.at_phase(Phase::PreCombatMain);
    let bolas = scenario
        .add_planeswalker_from_oracle(P0, BOLAS_NAME, "Bolas", 10, BOLAS)
        .id();
    let walker = borrowed_walker(&mut scenario, walker_loyalty);
    let (victim, bystander) = if at_walker { (P2, P1) } else { (P1, P2) };
    let cards = hand(&mut scenario, victim, 9);
    let permanents: Vec<ObjectId> = (0..8).map(|_| scenario.add_vanilla(victim, 1, 1)).collect();
    let mine = [scenario.add_vanilla(P0, 1, 1)];
    let my_hand = hand(&mut scenario, P0, 2);
    let their_hand = hand(&mut scenario, bystander, 2);
    let mut runner = scenario.build();
    assert_borrowed(runner.state(), walker);
    let before = life(runner.state(), victim);

    let activation = runner.activate(bolas, 2);
    let activation = if at_walker {
        activation.target_object(walker)
    } else {
        activation.target_player(victim)
    };
    activation.resolve();

    let state = runner.state();
    assert_eq!(loyalty(state, bolas), 1);
    // CR 704.3: a planeswalker at 0 loyalty is still there while the ability resolves.
    assert_eq!(zone(state, walker), Zone::Battlefield);
    // Reach guard: the damage hit the declared target before anything is asked.
    if at_walker {
        assert_eq!(loyalty(state, walker), walker_loyalty.saturating_sub(7));
    } else {
        assert_eq!(life(state, victim), before - 7);
    }

    // CR 608.2c: the discard comes first, then (CR 701.21a) the sacrifice of
    // permanents the same player controls.
    discard_first(&mut runner, victim, &cards, 7);
    let WaitingFor::EffectZoneChoice {
        player,
        count,
        cards: offered,
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected a sacrifice prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!((*player, *count), (victim, 7));
    assert!(mine.iter().all(|id| !offered.contains(id)));
    select(&mut runner, &permanents[..7]);

    let state = runner.state();
    assert_settled(state);
    assert_all_in(state, &permanents[..7], Zone::Graveyard);
    assert_all_in(state, &permanents[7..], Zone::Battlefield);
    assert_all_in(state, &mine, Zone::Battlefield);
    assert_all_in(state, &my_hand, Zone::Hand);
    assert_all_in(state, &their_hand, Zone::Hand);
    if !at_walker {
        assert_eq!(life(state, victim), before - 7);
        assert_eq!(loyalty(state, walker), walker_loyalty);
    } else if walker_loyalty > 7 {
        assert_eq!(loyalty(state, walker), walker_loyalty - 7);
        assert_eq!(life(state, victim), before);
    } else {
        assert_eq!(zone(state, walker), Zone::Graveyard);
        assert_eq!(life(state, victim), before);
    }
}

#[test]
fn bolas_on_a_player_makes_that_player_discard_and_sacrifice() {
    bolas_case(false, 10);
}

#[test]
fn bolas_on_a_planeswalker_makes_its_controller_discard_and_sacrifice() {
    bolas_case(true, 10);
}

#[test]
fn bolas_killing_the_planeswalker_still_asks_its_controller_twice() {
    bolas_case(true, 5);
}

/// Pass priority on a committed spell until `response` has left the stack, or a
/// resolution choice is raised.
fn resolve_response(cast: &mut CastCommit<'_>, response: ObjectId) {
    for _ in 0..12 {
        let on_stack = cast
            .state()
            .stack
            .iter()
            .any(|entry| entry.source_id == response);
        if !on_stack || !matches!(cast.state().waiting_for, WaitingFor::Priority { .. }) {
            return;
        }
        cast.act(GameAction::PassPriority).expect("pass priority");
    }
    panic!("the response did not resolve");
}

struct Board {
    runner: GameRunner,
    spell: ObjectId,
    response: ObjectId,
    walker: ObjectId,
    mine: Vec<ObjectId>,
    owners: Vec<ObjectId>,
    theirs: Vec<ObjectId>,
}

/// Blightning aimed at the borrowed planeswalker, with one instant in `holder`'s hand.
fn response_board(holder: PlayerId, name: &str, oracle: &str) -> Board {
    let mut scenario = GameScenario::new_n_player(3, 7);
    scenario.at_phase(Phase::PreCombatMain);
    let spell = blightning(&mut scenario);
    let walker = borrowed_walker(&mut scenario, 10);
    let mine = hand(&mut scenario, P0, 2);
    let owners = hand(&mut scenario, P1, 4);
    let theirs = hand(&mut scenario, P2, 4);
    // A leading keyword line is only read as a keyword when it is named.
    let response = if oracle == WORD_OF_SEIZING {
        scenario
            .add_spell_to_hand(holder, name, true)
            .from_oracle_text_with_keywords(&["Split second"], oracle)
            .id()
    } else {
        scenario
            .add_spell_to_hand_from_oracle(holder, name, true, oracle)
            .id()
    };
    let runner = scenario.build();
    assert_borrowed(runner.state(), walker);
    Board {
        runner,
        spell,
        response,
        walker,
        mine,
        owners,
        theirs,
    }
}

/// CR 608.2c: the controller is read as the spell resolves, not at announcement.
#[test]
fn a_controller_change_in_response_moves_the_discard() {
    let mut board = response_board(P1, "Word of Seizing", WORD_OF_SEIZING);
    let mut cast = board
        .runner
        .cast(board.spell)
        .target_object(board.walker)
        .commit();
    cast.act(GameAction::PassPriority).expect("P0 passes");
    cast.cast(board.response)
        .target_object(board.walker)
        .commit();
    resolve_response(&mut cast, board.response);
    assert_response_resolved(cast.state(), board.response, board.spell);
    assert_eq!(cast.state().objects[&board.walker].controller, P1);
    cast.resolve();

    assert_eq!(loyalty(board.runner.state(), board.walker), 7);
    discard_first(&mut board.runner, P1, &board.owners, 2);
    let state = board.runner.state();
    assert_settled(state);
    // The same numbers after the resume: the damage was applied once.
    assert_eq!(loyalty(state, board.walker), 7);
    assert_all_in(state, &board.mine, Zone::Hand);
    assert_all_in(state, &board.theirs, Zone::Hand);
}

/// The discard does not depend on the damage being dealt.
#[test]
fn prevented_damage_still_makes_the_controller_discard() {
    let mut board = response_board(P0, "Healing Salve", HEALING_SALVE);
    let mut cast = board
        .runner
        .cast(board.spell)
        .target_object(board.walker)
        .commit();
    cast.cast(board.response)
        .modes(&[1])
        .target_object(board.walker)
        .commit();
    resolve_response(&mut cast, board.response);
    assert_response_resolved(cast.state(), board.response, board.spell);
    let outcome = cast.resolve();

    // Reach guard: the damage was prevented, not merely absent.
    assert!(
        outcome.events().iter().any(|event| matches!(
            event,
            GameEvent::DamagePrevented {
                target: TargetRef::Object(id),
                amount: 3,
                ..
            } if *id == board.walker
        )),
        "{:?}",
        outcome.events()
    );
    assert_eq!(loyalty(board.runner.state(), board.walker), 10);
    discard_first(&mut board.runner, P2, &board.theirs, 2);
    let state = board.runner.state();
    assert_settled(state);
    // The same numbers after the resume: the damage was applied once.
    assert_eq!(loyalty(state, board.walker), 10);
    assert_all_in(state, &board.mine, Zone::Hand);
    assert_all_in(state, &board.owners, Zone::Hand);
}

/// CR 614.9: redirected damage moves, the instruction's player does not.
#[test]
fn redirected_damage_does_not_move_the_discard() {
    let mut board = response_board(P2, "Harm's Way", HARMS_WAY);
    let before = life(board.runner.state(), P0);
    let mut cast = board
        .runner
        .cast(board.spell)
        .target_object(board.walker)
        .commit();
    cast.act(GameAction::PassPriority).expect("P0 passes");
    cast.act(GameAction::PassPriority).expect("P1 passes");
    cast.cast(board.response).target_player(P0).commit();
    resolve_response(&mut cast, board.response);
    assert!(
        matches!(
            cast.state().waiting_for,
            WaitingFor::DamageSourceChoice { player: P2, .. }
        ),
        "expected a source choice, got {:?}",
        cast.state().waiting_for
    );
    cast.act(GameAction::ChooseDamageSource {
        source: board.spell,
    })
    .expect("Blightning is the chosen source");
    assert_response_resolved(cast.state(), board.response, board.spell);
    cast.resolve();

    // Reach guard: two damage moved to P0 and one stayed on the planeswalker.
    assert_eq!(life(board.runner.state(), P0), before - 2);
    assert_eq!(loyalty(board.runner.state(), board.walker), 9);
    discard_first(&mut board.runner, P2, &board.theirs, 2);
    let state = board.runner.state();
    assert_settled(state);
    // The same numbers after the resume: the damage was applied once.
    assert_eq!(life(state, P0), before - 2);
    assert_eq!(loyalty(state, board.walker), 9);
    assert_all_in(state, &board.mine, Zone::Hand);
    assert_all_in(state, &board.owners, Zone::Hand);
}

/// CR 608.2b: with its only target gone the spell does not resolve.
#[test]
fn a_planeswalker_leaving_in_response_means_nobody_discards() {
    let mut board = response_board(P0, "Hero's Downfall", HEROS_DOWNFALL);
    let mut cast = board
        .runner
        .cast(board.spell)
        .target_object(board.walker)
        .commit();
    cast.cast(board.response)
        .target_object(board.walker)
        .commit();
    resolve_response(&mut cast, board.response);
    assert_response_resolved(cast.state(), board.response, board.spell);
    assert_eq!(zone(cast.state(), board.walker), Zone::Graveyard);
    let outcome = cast.resolve();

    assert!(
        !outcome
            .events()
            .iter()
            .any(|event| matches!(event, GameEvent::DamageDealt { .. })),
        "{:?}",
        outcome.events()
    );
    let state = board.runner.state();
    assert_settled(state);
    assert_eq!(zone(state, board.spell), Zone::Graveyard);
    assert_all_in(state, &board.mine, Zone::Hand);
    assert_all_in(state, &board.owners, Zone::Hand);
    assert_all_in(state, &board.theirs, Zone::Hand);
}

fn two_headed_giant() -> GameScenario {
    let mut scenario = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario
}

#[test]
fn two_headed_giant_rakdos_return_is_not_offered_the_teammate() {
    let mut scenario = two_headed_giant();
    let spell = rakdos_return(&mut scenario);
    let mut runner = scenario.build();
    assert_eq!(teammates(runner.state(), P0), [P1]);
    let card_id = runner.state().objects[&spell].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: spell,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Rakdos's Return");
    if matches!(runner.state().waiting_for, WaitingFor::ChooseXValue { .. }) {
        runner
            .act(GameAction::ChooseX { value: 2 })
            .expect("choose X");
    }
    let WaitingFor::TargetSelection { target_slots, .. } = &runner.state().waiting_for else {
        panic!(
            "expected target selection, got {:?}",
            runner.state().waiting_for
        );
    };
    let legal = &target_slots[0].legal_targets;
    assert!(legal.contains(&TargetRef::Player(P2)), "{legal:?}");
    assert!(legal.contains(&TargetRef::Player(P3)), "{legal:?}");
    assert!(!legal.contains(&TargetRef::Player(P1)), "{legal:?}");

    let choose = |player| GameAction::ChooseTarget {
        target: Some(TargetRef::Player(player)),
    };
    runner
        .act(choose(P1))
        .expect_err("the teammate is rejected");
    runner.act(choose(P2)).expect("an opponent is accepted");
}

#[test]
fn two_headed_giant_a_teammates_planeswalker_makes_the_teammate_discard() {
    let mut scenario = two_headed_giant();
    let spell = rakdos_return(&mut scenario);
    let walker = scenario
        .add_planeswalker_from_oracle(P1, "Chandra Nalaar", "Chandra", 10, "")
        .id();
    let mine = hand(&mut scenario, P0, 2);
    let teammates_hand = hand(&mut scenario, P1, 4);
    let others = [hand(&mut scenario, P2, 2), hand(&mut scenario, P3, 2)];
    let mut runner = scenario.build();
    assert_eq!(teammates(runner.state(), P0), [P1]);
    assert_eq!(runner.state().objects[&walker].controller, P1);

    runner.cast(spell).x(2).target_object(walker).resolve();

    assert_eq!(loyalty(runner.state(), walker), 8);
    discard_first(&mut runner, P1, &teammates_hand, 2);
    let state = runner.state();
    assert_settled(state);
    // The same numbers after the resume: the damage was applied once.
    assert_eq!(loyalty(state, walker), 8);
    assert_all_in(state, &mine, Zone::Hand);
    for held in &others {
        assert_all_in(state, held, Zone::Hand);
    }
}

fn chain(definition: &AbilityDefinition) -> Vec<&AbilityDefinition> {
    std::iter::successors(Some(definition), |node| node.sub_ability.as_deref()).collect()
}

/// The damage-and-discard chain of one of the three riders.
fn rider_chain(text: &str, name: &str, card_type: &str) -> Vec<AbilityDefinition> {
    let parsed = parse_oracle_text(text, name, &[], &[card_type.to_string()], &[]);
    let damage = parsed
        .abilities
        .iter()
        .find(|definition| matches!(&*definition.effect, Effect::DealDamage { .. }))
        .expect("a damage ability");
    chain(damage).into_iter().cloned().collect()
}

/// The committed fixture row of Bolas holds the same −9 effects as the parser.
fn assert_fixture_matches(parsed: &[AbilityDefinition]) {
    let raw = engine::database::integration_fixture::json().expect("the fixture loads");
    let cards: serde_json::Value = serde_json::from_str(&raw).expect("the fixture is JSON");
    let card = &cards["nicol bolas, planeswalker"];
    assert!(card.is_object(), "the fixture holds Bolas");
    assert!(card["metadata"]["confirmed_misparse"].is_null());
    let mut node = &card["abilities"][2];
    for definition in parsed {
        assert_eq!(
            node["effect"],
            serde_json::to_value(&definition.effect).expect("an effect serializes")
        );
        node = &node["sub_ability"];
    }
    assert!(node.is_null());
}

/// CR 109.4: the riders read the damage target's controller, which is the
/// player themself for a player target.
#[test]
fn the_three_riders_name_the_parent_targets_controller() {
    for (text, name, card_type) in [
        (BLIGHTNING, "Blightning", "Sorcery"),
        (RAKDOS_RETURN, "Rakdos's Return", "Sorcery"),
        (BOLAS, BOLAS_NAME, "Planeswalker"),
    ] {
        let nodes = rider_chain(text, name, card_type);
        let discard = nodes
            .iter()
            .find_map(|node| match &*node.effect {
                Effect::Discard { target, .. } => Some(target),
                _ => None,
            })
            .expect("a discard node");
        assert_eq!(*discard, TargetFilter::ParentTargetController, "{name}");
        if name == BOLAS_NAME {
            let sacrificed = nodes
                .iter()
                .find_map(|node| match &*node.effect {
                    Effect::Sacrifice {
                        target: TargetFilter::Typed(TypedFilter { controller, .. }),
                        ..
                    } => Some(controller),
                    _ => None,
                })
                .expect("a sacrifice node");
            assert_eq!(*sacrificed, Some(ControllerRef::ParentTargetController));
            assert_fixture_matches(&nodes);
        }
    }
}

/// Every other card printing the compound, with its printed text, keywords, types
/// and subtypes, and how often its parse holds each of [`REFERENCES`]. The numbers
/// are those of the parse before the compound was excluded from the anaphor.
type Unrelated = (
    &'static str,
    &'static str,
    &'static [&'static str],
    &'static [&'static str],
    &'static [&'static str],
    [usize; 6],
);

const REFERENCES: [&str; 6] = [
    "\"TriggeringPlayer\"",
    "\"ParentTargetController\"",
    "DeclaredPlayer",
    "\"declares_chosen_group\"",
    "\"Unimplemented\"",
    "\"ParentTarget\"",
];

const UNRELATED: &[Unrelated] = &[
    (
        "Angrath, Minotaur Pirate",
        "[+2]: Angrath deals 1 damage to target opponent or planeswalker and each creature that player or that planeswalker's controller controls.\n[\u{2212}3]: Return target Pirate card from your graveyard to the battlefield.\n[\u{2212}11]: Destroy all creatures target opponent controls. Angrath deals damage to that player equal to their total power.",
        &[],
        &["Planeswalker"],
        &["Angrath"],
        [0, 1, 0, 1, 1, 0],
    ),
    (
        "Bonfire of the Damned",
        "Bonfire of the Damned deals X damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.\nMiracle {X}{R} (You may cast this card for its miracle cost when you draw it if it's the first card you drew this turn.)",
        &["Miracle"],
        &["Sorcery"],
        &[],
        [0, 1, 0, 1, 0, 0],
    ),
    (
        "Chandra Nalaar",
        "[+1]: Chandra Nalaar deals 1 damage to target player or planeswalker.\n[\u{2212}X]: Chandra Nalaar deals X damage to target creature.\n[\u{2212}8]: Chandra Nalaar deals 10 damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.",
        &[],
        &["Planeswalker"],
        &["Chandra"],
        [0, 1, 0, 2, 0, 0],
    ),
    (
        "Chandra's Fury",
        "Chandra's Fury deals 4 damage to target player or planeswalker and 1 damage to each creature that player or that planeswalker's controller controls.",
        &[],
        &["Instant"],
        &[],
        [0, 1, 0, 1, 0, 0],
    ),
    (
        "Chandra, Pyrogenius",
        "[+2]: Chandra deals 2 damage to each opponent.\n[\u{2212}3]: Chandra deals 4 damage to target creature.\n[\u{2212}10]: Chandra deals 6 damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.",
        &[],
        &["Planeswalker"],
        &["Chandra"],
        [0, 1, 0, 1, 0, 0],
    ),
    (
        "Chandra, Pyromaster",
        "[+1]: Chandra deals 1 damage to target player or planeswalker and 1 damage to up to one target creature that player or that planeswalker's controller controls. That creature can't block this turn.\n[0]: Exile the top card of your library. You may play it this turn.\n[\u{2212}7]: Exile the top ten cards of your library. Choose an instant or sorcery card exiled this way and copy it three times. You may cast the copies without paying their mana costs.",
        &[],
        &["Planeswalker"],
        &["Chandra"],
        [0, 0, 0, 1, 1, 1],
    ),
    (
        "Flame Wave",
        "Flame Wave deals 4 damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.",
        &[],
        &["Sorcery"],
        &[],
        [0, 1, 0, 1, 0, 0],
    ),
    (
        "Flames of the Blood Hand",
        "Flames of the Blood Hand deals 4 damage to target player or planeswalker. The damage can't be prevented. If that player or that planeswalker's controller would gain life this turn, that player gains no life instead.",
        &[],
        &["Instant"],
        &[],
        [0, 0, 0, 1, 1, 0],
    ),
    (
        "Flaming Gambit",
        "Flaming Gambit deals X damage to target player or planeswalker. That player or that planeswalker's controller may choose a creature they control and have Flaming Gambit deal that damage to it instead.\nFlashback {X}{R}{R} (You may cast this card from your graveyard for its flashback cost. Then exile it.)",
        &["Flashback"],
        &["Instant"],
        &[],
        [0, 1, 0, 2, 1, 0],
    ),
    (
        "Heart of Bogardan",
        "Cumulative upkeep {2} (At the beginning of your upkeep, put an age counter on this permanent, then sacrifice it unless you pay its upkeep cost for each age counter on it.)\nWhen a player doesn't pay this enchantment's cumulative upkeep, this enchantment deals X damage to target player or planeswalker and each creature that player or that planeswalker's controller controls, where X is twice the number of age counters on this enchantment minus 2.",
        &["Cumulative upkeep"],
        &["Enchantment"],
        &[],
        [0, 0, 0, 0, 1, 0],
    ),
    (
        "Ravager of the Fells",
        "Trample\nWhenever this creature transforms into Ravager of the Fells, it deals 2 damage to target opponent or planeswalker and 2 damage to up to one target creature that player or that planeswalker's controller controls.\nAt the beginning of each upkeep, if a player cast two or more spells last turn, transform this creature.",
        &["Trample", "Transform"],
        &["Creature"],
        &["Werewolf"],
        [0, 0, 0, 1, 0, 0],
    ),
    (
        "Lavalanche",
        "Lavalanche deals X damage to target player or planeswalker and each creature that player or that planeswalker's controller controls.",
        &[],
        &["Sorcery"],
        &[],
        [0, 1, 0, 1, 0, 0],
    ),
    (
        "Pulse of the Forge",
        "Pulse of the Forge deals 4 damage to target player or planeswalker. Then if that player or that planeswalker's controller has more life than you, return Pulse of the Forge to its owner's hand.",
        &[],
        &["Instant"],
        &[],
        [0, 0, 0, 1, 0, 0],
    ),
    (
        "Quenchable Fire",
        "Quenchable Fire deals 3 damage to target player or planeswalker. It deals an additional 3 damage to that player or planeswalker at the beginning of your next upkeep step unless that player or that planeswalker's controller pays {U} before that step.",
        &[],
        &["Sorcery"],
        &[],
        [0, 0, 0, 1, 1, 0],
    ),
    (
        "Searing Blaze",
        "Searing Blaze deals 1 damage to target player or planeswalker and 1 damage to target creature that player or that planeswalker's controller controls.\nLandfall \u{2014} If you had a land enter the battlefield under your control this turn, Searing Blaze deals 3 damage to that player or planeswalker and 3 damage to that creature instead.",
        &["Landfall"],
        &["Instant"],
        &[],
        [1, 0, 0, 1, 0, 1],
    ),
    (
        "Soul of Shandalar",
        "First strike\n{3}{R}{R}: This creature deals 3 damage to target player or planeswalker and 3 damage to up to one target creature that player or that planeswalker's controller controls.\n{3}{R}{R}, Exile this card from your graveyard: It deals 3 damage to target player or planeswalker and 3 damage to up to one target creature that player or that planeswalker's controller controls.",
        &["First strike"],
        &["Creature"],
        &["Avatar"],
        [0, 0, 0, 2, 0, 0],
    ),
    (
        "Which of You Burns Brightest?",
        "When you set this scheme in motion, you may pay {X}. If you do, this scheme deals X damage to target opponent or planeswalker and each creature that player or that planeswalker's controller controls.",
        &[],
        &["Scheme"],
        &[],
        [0, 1, 0, 1, 0, 0],
    ),
];

#[test]
fn the_other_users_of_the_compound_keep_their_player_references() {
    let owned = |items: &[&str]| items.iter().map(ToString::to_string).collect::<Vec<_>>();
    let mut wrong = Vec::new();
    for &(name, text, keywords, types, subtypes, expected) in UNRELATED {
        let parsed = parse_oracle_text(
            text,
            name,
            &owned(keywords),
            &owned(types),
            &owned(subtypes),
        );
        let json = [
            serde_json::to_string(&parsed.abilities),
            serde_json::to_string(&parsed.triggers),
            serde_json::to_string(&parsed.statics),
            serde_json::to_string(&parsed.replacements),
        ]
        .map(|part| part.expect("a parse serializes"))
        .concat();
        let found = REFERENCES.map(|reference| json.matches(reference).count());
        if found != expected {
            wrong.push((name, expected, found));
        }
    }
    assert!(wrong.is_empty(), "{wrong:?}");
}

/// A bare "that player" still names the announced player, and a returned
/// permanent's "that player" its owner.
#[test]
fn a_bare_that_player_keeps_its_reading() {
    for (text, name, declared) in [
        (
            "Carnage deals 3 damage to target opponent. That player discards two cards.",
            "Carnage",
            true,
        ),
        (
            "Return target permanent to its owner's hand. Then that player discards a card.",
            "Recoil",
            false,
        ),
    ] {
        let parsed = parse_oracle_text(text, name, &[], &["Sorcery".to_string()], &[]);
        let first = parsed.abilities.first().expect("a spell ability");
        let discard = chain(first)
            .into_iter()
            .find_map(|node| match &*node.effect {
                Effect::Discard { target, .. } => Some(target),
                _ => None,
            })
            .expect("a discard node");
        if declared {
            let group = first.declares_chosen_group.expect("a declared group");
            assert_eq!(*discard, TargetFilter::DeclaredPlayer { group }, "{name}");
        } else {
            assert_eq!(*discard, TargetFilter::ParentTargetOwner, "{name}");
        }
    }
}

/// The parse is right now, so the census no longer marks Bolas as misparsed.
#[test]
fn bolas_census_row_is_released() {
    assert_eq!(
        ConfirmedMisparses::committed().class_of("nicol bolas, planeswalker"),
        None
    );
}
