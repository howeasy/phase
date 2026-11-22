//! Dominion Saboteur's copied-counters clone rider, and the copy replacements an
//! entering permanent acquires by becoming a copy.
//!
//! Every card here is a printed card loaded through `add_real_card` from the
//! integration card fixture, so a parser regression breaks these tests:
//!
//! - Dominion Saboteur {4}{U} Creature — Shapeshifter 3/3: "You may have this
//!   creature enter as a copy of any artifact or creature on the battlefield,
//!   except it isn't legendary. If you do, it enters with additional counters on
//!   it equal to the same number and kinds of counters the copied permanent has
//!   on it."
//! - Sculpting Steel {3} Artifact: "You may have this artifact enter as a copy of
//!   any artifact on the battlefield."
//! - Clone {3}{U} Creature — Shapeshifter 0/0: "You may have this creature enter
//!   as a copy of any creature on the battlefield."
//! - Callidus Assassin {4}{U}{B} Creature — Human Shapeshifter Assassin 3/3:
//!   "Flash\nPolymorphine — You may have this creature enter tapped as a copy of
//!   any creature on the battlefield, except it has \"When this creature enters,
//!   destroy up to one other target creature with the same name as this
//!   creature.\""
//! - Mystic Reflection {1}{U} Instant: "Choose target nonlegendary creature. The
//!   next time one or more creatures or planeswalkers enter this turn, they enter
//!   as copies of the chosen creature.
//!   Foretell {U} (During your turn, you may pay {2} and exile this card from your hand face down.
//!   Cast it on a later turn for its foretell cost.)"
//!
//! REVERT DISCRIMINATORS: drop the copied-counters snapshot in
//! `snapshot_copied_counter_exceptions`, admit only a direct `BecomeCopy` root in
//! `acquired_enter_as_copy_replacement`, drop the tap the accepted offer applies,
//! or drop either `report_unoffered_acquired_copy_replacement` call, and the
//! tests named for those behaviours fail.

use crate::support::shared_card_db as load_db;
use engine::game::rehydrate_game_from_card_db;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::ability::TargetRef;
use engine::types::actions::GameAction;
use engine::types::card_type::{CoreType, Supertype};
use engine::types::counter::CounterType;
use engine::types::game_state::{CastPaymentMode, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

macro_rules! db {
    () => {
        match load_db() {
            Some(db) => db,
            None => {
                eprintln!("skipping: integration card fixture not available");
                return;
            }
        }
    };
}

const DOMINION_SABOTEUR: &str = "Dominion Saboteur";
const SCULPTING_STEEL: &str = "Sculpting Steel";
const CLONE: &str = "Clone";
const CALLIDUS_ASSASSIN: &str = "Callidus Assassin";
const MYSTIC_REFLECTION: &str = "Mystic Reflection";
const CACKLING_COUNTERPART: &str = "Cackling Counterpart";
const ZOMBIFY: &str = "Zombify";
const GOLDEN_EGG: &str = "Golden Egg";
const GRIZZLY_BEARS: &str = "Grizzly Bears";
const ISAMARU: &str = "Isamaru, Hound of Konda";
const GLORIOUS_ANTHEM: &str = "Glorious Anthem";
const THE_MIMEOPLASM: &str = "The Mimeoplasm";

/// The mana each printed cost needs, as the pool units paid at cast.
const DOMINION_COST: &[ManaType] = &[
    ManaType::Blue,
    ManaType::Colorless,
    ManaType::Colorless,
    ManaType::Colorless,
    ManaType::Colorless,
];
const STEEL_COST: &[ManaType] = &[ManaType::Colorless; 3];
const CLONE_COST: &[ManaType] = &[
    ManaType::Blue,
    ManaType::Colorless,
    ManaType::Colorless,
    ManaType::Colorless,
];
const CALLIDUS_COST: &[ManaType] = &[
    ManaType::Blue,
    ManaType::Black,
    ManaType::Colorless,
    ManaType::Colorless,
    ManaType::Colorless,
    ManaType::Colorless,
];
const COUNTERPART_COST: &[ManaType] = &[ManaType::Blue, ManaType::Blue, ManaType::Colorless];
const ZOMBIFY_COST: &[ManaType] = &[
    ManaType::Black,
    ManaType::Colorless,
    ManaType::Colorless,
    ManaType::Colorless,
];
const REFLECTION_COST: &[ManaType] = &[ManaType::Blue, ManaType::Colorless];
const BEARS_COST: &[ManaType] = &[ManaType::Green, ManaType::Colorless];
const ISAMARU_COST: &[ManaType] = &[ManaType::White];
const ANTHEM_COST: &[ManaType] = &[ManaType::White, ManaType::White, ManaType::Colorless];
const MIMEOPLASM_COST: &[ManaType] = &[
    ManaType::Black,
    ManaType::Green,
    ManaType::Blue,
    ManaType::Colorless,
    ManaType::Colorless,
];

/// Precombat main, P0's library stocked so a copied draw trigger stays legal.
fn new_scenario() -> GameScenario {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["Island", "Island", "Island", "Island"]);
    scenario
}

fn build(scenario: GameScenario, db: &engine::database::CardDatabase) -> GameRunner {
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);
    engine::game::layers::evaluate_layers(runner.state_mut());
    runner
}

fn give(runner: &mut GameRunner, mana: &[ManaType]) {
    let pool = &mut runner
        .state_mut()
        .players
        .iter_mut()
        .find(|player| player.id == P0)
        .expect("P0 exists")
        .mana_pool;
    for unit in mana {
        pool.add(ManaUnit::new(*unit, ObjectId(0), false, vec![]));
    }
}

/// Pays `cost` from the pool and casts the permanent spell `card`, then runs the
/// stack until a prompt or an empty stack.
fn cast_permanent(runner: &mut GameRunner, card: ObjectId, cost: &[ManaType]) {
    give(runner, cost);
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast the permanent spell");
    runner.advance_until_stack_empty();
}

/// CR 614.12a: the entering permanent's controller is offered its optional
/// "enter as a copy" replacement, with an explicit decline.
fn expect_copy_offer(runner: &GameRunner, chooser: PlayerId, entrant: ObjectId) {
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected the enter-as-copy offer for {entrant:?}, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        *player, chooser,
        "the entering permanent's controller chooses"
    );
    assert_eq!(
        candidates.len(),
        2,
        "the offer includes an explicit decline"
    );
    assert!(
        candidates
            .iter()
            .all(|candidate| candidate.source_id == entrant),
        "the offered replacement belongs to the entering permanent: {candidates:?}"
    );
}

fn answer(runner: &mut GameRunner, index: usize) {
    runner
        .act(GameAction::ChooseReplacement { index })
        .expect("answer the replacement offer");
}

/// The copy-source prompt: `chooser` picks for `entrant` among `legal`, and
/// none of `illegal` is offered.
fn expect_copy_prompt(
    runner: &GameRunner,
    chooser: PlayerId,
    entrant: ObjectId,
    legal: &[ObjectId],
    illegal: &[ObjectId],
) {
    let WaitingFor::CopyTargetChoice {
        player,
        source_id,
        valid_targets,
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected the copy-source prompt for {entrant:?}, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, chooser);
    assert_eq!(*source_id, entrant);
    for donor in legal {
        assert!(valid_targets.contains(donor), "{donor:?} must be offered");
    }
    for donor in illegal {
        assert!(
            !valid_targets.contains(donor),
            "{donor:?} must not be offered"
        );
    }
}

fn choose_source(runner: &mut GameRunner, donor: ObjectId) {
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(donor)),
        })
        .expect("choose the copy source");
}

/// The stack is empty and a player holds priority: nothing is left owed.
fn assert_settled(runner: &mut GameRunner) {
    runner.advance_until_stack_empty();
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "entry did not reach priority: {:?}",
        runner.state().waiting_for
    );
    assert!(runner.state().stack.is_empty(), "the stack must be empty");
}

/// Casts `card`, declines its own copy replacement and settles: the card is on
/// the battlefield as itself, through the real cast path.
fn enter_uncopied(runner: &mut GameRunner, card: ObjectId, cost: &[ManaType]) {
    cast_permanent(runner, card, cost);
    expect_copy_offer(runner, P0, card);
    answer(runner, 1);
    assert_settled(runner);
    assert_eq!(runner.state().objects[&card].zone, Zone::Battlefield);
}

fn put_counters(runner: &mut GameRunner, object: ObjectId, counter: CounterType, count: u32) {
    runner
        .state_mut()
        .objects
        .get_mut(&object)
        .expect("object exists")
        .counters
        .insert(counter, count);
}

fn counters_of(runner: &GameRunner, object: ObjectId, counter: &CounterType) -> Option<u32> {
    runner.state().objects[&object]
        .counters
        .get(counter)
        .copied()
}

fn oracle_id_of(runner: &GameRunner, object: ObjectId) -> String {
    runner.state().objects[&object]
        .printed_ref
        .as_ref()
        .expect("a printed card has a printed ref")
        .oracle_id
        .clone()
}

/// Whether the run recorded unsupported behaviour for the printed card `card`.
fn reported_unsupported(runner: &GameRunner, card: ObjectId) -> bool {
    runner
        .state()
        .unimplemented_oracle_ids
        .contains(&oracle_id_of(runner, card))
}

// ── The rider: "it enters with additional counters equal to the copied permanent's" ──

/// CR 707.9b + CR 707.2 + CR 122.6: the copy is not legendary, and enters with
/// the donor's counters, which are not copiable values.
#[test]
fn copying_a_legendary_creature_drops_legendary_and_mirrors_its_counters() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P1, ISAMARU, Zone::Battlefield, db);
    scenario.with_counter(donor, CounterType::Plus1Plus1, 2);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[donor], &[saboteur]);
    choose_source(&mut runner, donor);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, ISAMARU);
    assert!(
        !entered
            .card_types
            .supertypes
            .contains(&Supertype::Legendary),
        "CR 707.9b: the copy exception removes legendary"
    );
    assert_eq!(
        counters_of(&runner, saboteur, &CounterType::Plus1Plus1),
        Some(2),
        "the copy enters with the donor's two +1/+1 counters"
    );
    assert_eq!(entered.counters.len(), 1);
    assert_eq!((entered.power, entered.toughness), (Some(4), Some(4)));
    // The donor keeps its counters; the rider adds, it does not move.
    assert_eq!(
        counters_of(&runner, donor, &CounterType::Plus1Plus1),
        Some(2)
    );
    assert_eq!(runner.state().objects[&donor].zone, Zone::Battlefield);
}

/// CR 122.6: every kind of counter on the donor is mirrored, and the copied
/// entry trigger observes the entry once.
#[test]
fn copying_an_artifact_mirrors_every_counter_kind() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P0, GOLDEN_EGG, Zone::Battlefield, db);
    let charge = CounterType::Generic("charge".to_string());
    scenario.with_counter(donor, charge.clone(), 3);
    scenario.with_counter(donor, CounterType::Plus1Plus1, 1);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    let hand_before = runner.state().players[0].hand.len();

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[donor], &[]);
    choose_source(&mut runner, donor);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GOLDEN_EGG);
    assert!(entered.card_types.core_types.contains(&CoreType::Artifact));
    assert!(!entered.card_types.core_types.contains(&CoreType::Creature));
    assert_eq!(counters_of(&runner, saboteur, &charge), Some(3));
    assert_eq!(
        counters_of(&runner, saboteur, &CounterType::Plus1Plus1),
        Some(1)
    );
    assert_eq!(entered.counters.len(), 2);
    // Dominion left the hand to cast (-1) and Golden Egg's copied trigger drew one (+1).
    assert_eq!(
        runner.state().players[0].hand.len(),
        hand_before,
        "the copied \"When this artifact enters, draw a card\" fires exactly once"
    );
}

/// CR 608.2c: "If you do" — declining the copy puts none of the donor's counters
/// on Dominion Saboteur, which enters as itself.
#[test]
fn declining_the_copy_enters_a_plain_creature_without_counters() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P1, ISAMARU, Zone::Battlefield, db);
    scenario.with_counter(donor, CounterType::Plus1Plus1, 2);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);

    enter_uncopied(&mut runner, saboteur, DOMINION_COST);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.name, DOMINION_SABOTEUR);
    assert!(
        entered.counters.is_empty(),
        "\"If you do\": no counters without the copy, got {:?}",
        entered.counters
    );
    assert_eq!((entered.power, entered.toughness), (Some(3), Some(3)));
    assert_eq!(
        counters_of(&runner, donor, &CounterType::Plus1Plus1),
        Some(2)
    );
}

/// CR 614.1c + CR 614.12a: the replacement applies however the creature enters,
/// not only when it is cast. Returned from the graveyard by Zombify, it still
/// copies the chosen permanent and its counters.
#[test]
fn returned_from_the_graveyard_it_still_copies_the_counters() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P1, ISAMARU, Zone::Battlefield, db);
    scenario.with_counter(donor, CounterType::Plus1Plus1, 2);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Graveyard, db);
    let zombify = scenario.add_real_card(P0, ZOMBIFY, Zone::Hand, db);
    let mut runner = build(scenario, db);

    give(&mut runner, ZOMBIFY_COST);
    let _ = runner.cast(zombify).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[donor], &[]);
    choose_source(&mut runner, donor);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, ISAMARU);
    assert!(!entered
        .card_types
        .supertypes
        .contains(&Supertype::Legendary));
    assert_eq!(
        counters_of(&runner, saboteur, &CounterType::Plus1Plus1),
        Some(2)
    );
    assert_eq!(entered.counters.len(), 1);
    assert_eq!((entered.power, entered.toughness), (Some(4), Some(4)));
}

/// The copy replacement offered to the token a Cackling Counterpart is creating:
/// returns the token's id after asserting the offer.
fn expect_token_copy_offer(runner: &GameRunner) -> ObjectId {
    let WaitingFor::ReplacementChoice { candidates, .. } = &runner.state().waiting_for else {
        panic!(
            "the token copy offers Saboteur's replacement, got {:?}",
            runner.state().waiting_for
        );
    };
    let token = candidates[0].source_id;
    expect_copy_offer(runner, P0, token);
    token
}

/// CR 707.2 + CR 614.1c: a token copy of an uncopied Dominion Saboteur has its
/// enter-as-copy ability as it enters, so the token may itself enter as a copy of
/// another permanent, with that permanent's counters.
#[test]
fn a_token_copy_created_by_an_effect_copies_the_counters() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P1, GOLDEN_EGG, Zone::Battlefield, db);
    let charge = CounterType::Generic("charge".to_string());
    scenario.with_counter(donor, charge.clone(), 3);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let counterpart = scenario.add_real_card(P0, CACKLING_COUNTERPART, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);

    give(&mut runner, COUNTERPART_COST);
    let _ = runner.cast(counterpart).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    let token = expect_token_copy_offer(&runner);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, token, &[donor], &[]);
    choose_source(&mut runner, donor);
    assert_settled(&mut runner);

    let tokens: Vec<_> = runner
        .state()
        .objects
        .values()
        .filter(|object| object.is_token && object.zone == Zone::Battlefield)
        .collect();
    assert_eq!(tokens.len(), 1, "exactly one token copy enters");
    assert_eq!(tokens[0].id, token);
    assert_eq!(tokens[0].name, GOLDEN_EGG);
    assert_eq!(
        tokens[0].counters.get(&charge).copied(),
        Some(3),
        "the token enters with the copied artifact's three charge counters"
    );
    assert_eq!(tokens[0].counters.len(), 1);
    // The uncopied Saboteur the token copied is untouched.
    let original = &runner.state().objects[&saboteur];
    assert_eq!(original.name, DOMINION_SABOTEUR);
    assert!(original.counters.is_empty());
}

/// CR 614.5 + CR 616.1f: a token copy of an uncopied Dominion Saboteur has
/// Saboteur's replacement because it copies that Saboteur. Using it to copy that
/// same Saboteur acquires no new replacement — the one it would acquire already
/// applied — so the entry completes with the copied Saboteur's counters and
/// nothing is reported unsupported.
#[test]
fn a_token_copying_the_saboteur_it_copies_is_not_offered_that_replacement_again() {
    let db = db!();
    let mut scenario = new_scenario();
    // A legal copy source, or Saboteur's own offer would be a dominated choice.
    scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let counterpart = scenario.add_real_card(P0, CACKLING_COUNTERPART, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);
    put_counters(&mut runner, saboteur, CounterType::Plus1Plus1, 1);

    give(&mut runner, COUNTERPART_COST);
    let _ = runner.cast(counterpart).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    let token = expect_token_copy_offer(&runner);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, token, &[saboteur], &[]);
    choose_source(&mut runner, saboteur);
    assert_settled(&mut runner);

    let tokens: Vec<_> = runner
        .state()
        .objects
        .values()
        .filter(|object| object.is_token && object.zone == Zone::Battlefield)
        .collect();
    assert_eq!(tokens.len(), 1, "exactly one token copy enters");
    assert_eq!(tokens[0].name, DOMINION_SABOTEUR);
    assert_eq!(
        tokens[0].counters.get(&CounterType::Plus1Plus1).copied(),
        Some(1),
        "the copied Saboteur's counter is added by the one applied rider"
    );
    assert_eq!(tokens[0].counters.len(), 1);
    assert!(
        !reported_unsupported(&runner, saboteur),
        "no acquired replacement was left unoffered"
    );
}

// ── Acquired enter-as-copy replacements (CR 614.12 + CR 616.1f + CR 707.9e) ──

/// An uncopied Sculpting Steel with two +1/+1 counters (it entered through the
/// real cast path and declined its own copy), a Golden Egg with three charge
/// counters, and Dominion Saboteur in hand.
struct SteelBoard {
    runner: GameRunner,
    saboteur: ObjectId,
    steel: ObjectId,
    egg: ObjectId,
}

fn steel_board(db: &engine::database::CardDatabase) -> SteelBoard {
    let mut scenario = new_scenario();
    let egg = scenario.add_real_card(P1, GOLDEN_EGG, Zone::Battlefield, db);
    scenario.with_counter(egg, CounterType::Generic("charge".to_string()), 3);
    let steel = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, steel, STEEL_COST);
    put_counters(&mut runner, steel, CounterType::Plus1Plus1, 2);
    SteelBoard {
        runner,
        saboteur,
        steel,
        egg,
    }
}

/// Dominion Saboteur copies the uncopied Steel and is offered the replacement it
/// acquired.
fn copy_steel_and_reach_acquired_offer(board: &mut SteelBoard) {
    cast_permanent(&mut board.runner, board.saboteur, DOMINION_COST);
    expect_copy_offer(&board.runner, P0, board.saboteur);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.steel, board.egg],
        &[],
    );
    choose_source(&mut board.runner, board.steel);
    // The copied Steel's own "enter as a copy" replacement, offered to the entrant.
    expect_copy_offer(&board.runner, P0, board.saboteur);
}

/// CR 616.1c + CR 616.1f + CR 707.9e: Dominion Saboteur copies an uncopied
/// Sculpting Steel, then applies the copy replacement it acquired from Steel to
/// copy Golden Egg. The later copy retires the Saboteur exception's additional
/// counters, and Steel's own replacement copies no counters.
#[test]
fn copying_an_uncopied_sculpting_steel_offers_its_copy_replacement_too() {
    let db = db!();
    let mut board = steel_board(db);
    let hand_before = board.runner.state().players[0].hand.len();
    copy_steel_and_reach_acquired_offer(&mut board);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.egg],
        &[board.saboteur],
    );
    choose_source(&mut board.runner, board.egg);
    assert_settled(&mut board.runner);

    let SteelBoard {
        runner, saboteur, ..
    } = &board;
    assert_eq!(
        runner.state().players[0].hand.len(),
        hand_before,
        "CR 614.12a + CR 603.6a: the entry is observed once, as the final copy — \
         Golden Egg's copied entry trigger draws exactly one card (-1 cast, +1 draw)"
    );
    let entered = &runner.state().objects[saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GOLDEN_EGG, "the winning copy is Golden Egg");
    assert!(
        entered.counters.is_empty(),
        "CR 707.9e: the later copy retires Saboteur's copied counters, and \
         Steel's replacement copies none; got {:?}",
        entered.counters
    );
    assert!(
        entered.replacement_definitions.is_empty(),
        "the Golden Egg copy carries no enter-as-copy replacement"
    );
}

/// CR 707.9e: declining the acquired replacement leaves the first
/// copy standing, so Saboteur's exception still adds Steel's counters.
#[test]
fn declining_the_acquired_copy_replacement_keeps_the_first_copy_and_its_counters() {
    let db = db!();
    let mut board = steel_board(db);
    copy_steel_and_reach_acquired_offer(&mut board);
    answer(&mut board.runner, 1);
    assert_settled(&mut board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert_eq!(
        counters_of(&board.runner, board.saboteur, &CounterType::Plus1Plus1),
        Some(2),
        "the surviving first copy keeps Saboteur's copied counters"
    );
    assert_eq!(entered.counters.len(), 1);
}

/// CR 614.5 + CR 616.1f: the replacement acquired from a given copy source
/// applies to this entry once. Copying that same Sculpting Steel again ends the
/// chain instead of offering its replacement a second time.
#[test]
fn copying_the_same_steel_again_ends_the_acquired_copy_chain() {
    let db = db!();
    let mut board = steel_board(db);
    copy_steel_and_reach_acquired_offer(&mut board);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.steel],
        &[board.saboteur],
    );
    choose_source(&mut board.runner, board.steel);
    assert_settled(&mut board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert!(
        entered.counters.is_empty(),
        "CR 707.9e: the second copy retired Saboteur's copied counters; got {:?}",
        entered.counters
    );
}

/// CR 707.9e (Altered Ego / Clone example) for the Clone family itself: a cast
/// Sculpting Steel that copies an uncopied Sculpting Steel may then copy another
/// artifact with the replacement it acquired.
#[test]
fn a_sculpting_steel_copying_an_uncopied_steel_may_copy_again() {
    let db = db!();
    let mut scenario = new_scenario();
    let egg = scenario.add_real_card(P1, GOLDEN_EGG, Zone::Battlefield, db);
    let resident = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let entering = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, resident, STEEL_COST);

    cast_permanent(&mut runner, entering, STEEL_COST);
    expect_copy_offer(&runner, P0, entering);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, entering, &[resident, egg], &[entering]);
    choose_source(&mut runner, resident);
    expect_copy_offer(&runner, P0, entering);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, entering, &[egg], &[entering]);
    choose_source(&mut runner, egg);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&entering];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GOLDEN_EGG);
}

/// CR 616.1f + CR 707.9e (second half): Clone copies an uncopied Dominion
/// Saboteur and so acquires Saboteur's replacement; applying it to copy Grizzly
/// Bears, that later copy's own exception adds the Bears' counters.
#[test]
fn clone_copying_an_uncopied_saboteur_then_copies_with_the_saboteur_rider() {
    let db = db!();
    let mut scenario = new_scenario();
    let bears = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    scenario.with_counter(bears, CounterType::Plus1Plus1, 2);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let clone = scenario.add_real_card(P0, CLONE, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);
    put_counters(&mut runner, saboteur, CounterType::Plus1Plus1, 1);

    cast_permanent(&mut runner, clone, CLONE_COST);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[saboteur, bears], &[clone]);
    choose_source(&mut runner, saboteur);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[bears], &[clone]);
    choose_source(&mut runner, bears);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&clone];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GRIZZLY_BEARS);
    assert_eq!(
        counters_of(&runner, clone, &CounterType::Plus1Plus1),
        Some(2),
        "the later copy's own exception adds the Bears' two counters, and \
         Clone's copy of Saboteur placed none"
    );
    assert_eq!(entered.counters.len(), 1);
    assert_eq!((entered.power, entered.toughness), (Some(4), Some(4)));
}

// ── A composed acquired replacement: "enter tapped as a copy" (Callidus Assassin) ──

/// A Callidus Assassin that entered through the real cast path and declined its
/// own copy (a 3/3 with one +1/+1 counter), a lone Grizzly Bears, and Dominion
/// Saboteur in hand.
struct CallidusBoard {
    runner: GameRunner,
    saboteur: ObjectId,
    callidus: ObjectId,
    bears: ObjectId,
}

fn callidus_board(db: &engine::database::CardDatabase) -> CallidusBoard {
    let mut scenario = new_scenario();
    let bears = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    let callidus = scenario.add_real_card(P0, CALLIDUS_ASSASSIN, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, callidus, CALLIDUS_COST);
    put_counters(&mut runner, callidus, CounterType::Plus1Plus1, 1);
    CallidusBoard {
        runner,
        saboteur,
        callidus,
        bears,
    }
}

/// Dominion Saboteur copies the uncopied Callidus Assassin and is offered the
/// "enter tapped as a copy" replacement it acquired.
fn copy_callidus_and_reach_acquired_offer(board: &mut CallidusBoard) {
    cast_permanent(&mut board.runner, board.saboteur, DOMINION_COST);
    expect_copy_offer(&board.runner, P0, board.saboteur);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.callidus, board.bears],
        &[board.saboteur],
    );
    choose_source(&mut board.runner, board.callidus);
    expect_copy_offer(&board.runner, P0, board.saboteur);
}

/// CR 614.12 + CR 616.1c + CR 616.1f + CR 707.9e + CR 614.1c: Dominion Saboteur
/// copies an uncopied Callidus Assassin, applies the composed "enter tapped as a
/// copy" replacement it acquired to copy Grizzly Bears, and so enters tapped as
/// Bears, with the granted "destroy up to one other creature with the same name"
/// trigger, and without the first copy's counters.
#[test]
fn an_acquired_enter_tapped_as_a_copy_replacement_keeps_its_tap_and_its_granted_trigger() {
    let db = db!();
    let mut board = callidus_board(db);
    copy_callidus_and_reach_acquired_offer(&mut board);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.bears],
        &[board.saboteur],
    );
    choose_source(&mut board.runner, board.bears);

    // The copy's granted entry trigger asks its controller for its one optional target.
    let WaitingFor::TriggerTargetSelection {
        player,
        target_slots,
        selection,
        ..
    } = board.runner.state().waiting_for.clone()
    else {
        panic!(
            "the granted entry trigger must ask for its target, got {:?}",
            board.runner.state().waiting_for
        );
    };
    assert_eq!(player, P0);
    let legal = &target_slots[selection.current_slot].legal_targets;
    assert_eq!(
        legal,
        &vec![TargetRef::Object(board.bears)],
        "only the other creature with the same name is legal"
    );
    board
        .runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(board.bears)),
        })
        .expect("choose the trigger target");
    assert_settled(&mut board.runner);

    let state = board.runner.state();
    let entered = &state.objects[&board.saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(
        entered.name, GRIZZLY_BEARS,
        "the winning copy is Grizzly Bears"
    );
    assert!(
        entered.tapped,
        "CR 614.1d: the acquired \"enter tapped as a copy\" replacement enters it tapped"
    );
    assert!(
        entered.counters.is_empty(),
        "CR 707.9e: the later copy retires the first copy's counters; got {:?}",
        entered.counters
    );
    assert_eq!((entered.power, entered.toughness), (Some(2), Some(2)));
    assert_eq!(
        state.objects[&board.bears].zone,
        Zone::Graveyard,
        "the granted trigger destroyed the other Grizzly Bears"
    );
    // The uncopied Callidus the Saboteur copied is untouched.
    let original = &state.objects[&board.callidus];
    assert_eq!(original.name, CALLIDUS_ASSASSIN);
    assert!(!original.tapped);
    assert_eq!(
        original.counters.get(&CounterType::Plus1Plus1).copied(),
        Some(1)
    );
}

/// CR 707.9e: declining the acquired replacement leaves the first
/// copy standing — untapped, since the entry modifier belongs to the declined
/// replacement — and keeps Saboteur's copied counter.
#[test]
fn declining_the_acquired_enter_tapped_replacement_keeps_the_callidus_copy_untapped() {
    let db = db!();
    let mut board = callidus_board(db);
    copy_callidus_and_reach_acquired_offer(&mut board);
    answer(&mut board.runner, 1);
    assert_settled(&mut board.runner);

    let state = board.runner.state();
    let entered = &state.objects[&board.saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, CALLIDUS_ASSASSIN);
    assert!(!entered.tapped, "the declined replacement taps nothing");
    assert_eq!(
        entered.counters.get(&CounterType::Plus1Plus1).copied(),
        Some(1),
        "the surviving first copy keeps the copied counter"
    );
    assert_eq!((entered.power, entered.toughness), (Some(4), Some(4)));
    assert_eq!(state.objects[&board.bears].zone, Zone::Battlefield);
}

// ── Copy routes that cannot raise the acquired replacement report it ──

/// CR 614.12 + CR 616.1f: Mystic Reflection's predetermined copy source enters
/// the next creature as a copy of an uncopied Dominion Saboteur, which acquires
/// Saboteur's optional copy replacement. That route cannot offer it, so it is
/// reported as unsupported behaviour for Dominion Saboteur rather than finished
/// silently.
#[test]
fn a_predetermined_copy_of_an_uncopied_saboteur_reports_the_unoffered_replacement() {
    let db = db!();
    let mut scenario = new_scenario();
    // A legal copy source, or Saboteur's own offer would be a dominated choice.
    scenario.add_real_card(P1, ISAMARU, Zone::Battlefield, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let reflection = scenario.add_real_card(P0, MYSTIC_REFLECTION, Zone::Hand, db);
    let bears = scenario.add_real_card(P0, GRIZZLY_BEARS, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);

    give(&mut runner, REFLECTION_COST);
    let _ = runner.cast(reflection).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    assert_settled(&mut runner);
    assert!(
        !reported_unsupported(&runner, saboteur),
        "nothing is reported before the copy installs"
    );

    cast_permanent(&mut runner, bears, BEARS_COST);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&bears];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(
        entered.name, DOMINION_SABOTEUR,
        "the entering creature became a copy of the chosen Saboteur"
    );
    assert!(
        reported_unsupported(&runner, saboteur),
        "the copy replacement the entrant acquired was not offered, and must be reported"
    );
}

/// Control for the report above: a predetermined copy of a creature with no copy
/// replacement of its own reports nothing.
#[test]
fn a_predetermined_copy_of_a_plain_creature_reports_nothing() {
    let db = db!();
    let mut scenario = new_scenario();
    let resident = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    let reflection = scenario.add_real_card(P0, MYSTIC_REFLECTION, Zone::Hand, db);
    let entering = scenario.add_real_card(P0, ISAMARU, Zone::Hand, db);
    let mut runner = build(scenario, db);

    give(&mut runner, REFLECTION_COST);
    let _ = runner.cast(reflection).target_object(resident).commit();
    runner.advance_until_stack_empty();
    assert_settled(&mut runner);
    cast_permanent(&mut runner, entering, ISAMARU_COST);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&entering];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GRIZZLY_BEARS);
    assert!(!reported_unsupported(&runner, resident));
    assert!(runner.state().unimplemented_oracle_ids.is_empty());
}

/// CR 614.12 + CR 616.1f on the token route: a token copy of an uncopied Dominion
/// Saboteur enters as a copy of an uncopied Sculpting Steel and acquires Steel's
/// copy replacement, which the liminal-token route cannot offer; it is reported
/// as unsupported behaviour for Sculpting Steel.
#[test]
fn a_token_copy_of_an_uncopied_steel_reports_the_unoffered_replacement() {
    let db = db!();
    let mut scenario = new_scenario();
    // A legal artifact copy source, or Steel's own offer would be a dominated choice.
    scenario.add_real_card(P1, GOLDEN_EGG, Zone::Battlefield, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let steel = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let counterpart = scenario.add_real_card(P0, CACKLING_COUNTERPART, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, steel, STEEL_COST);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);

    give(&mut runner, COUNTERPART_COST);
    let _ = runner.cast(counterpart).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    let token = expect_token_copy_offer(&runner);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, token, &[steel], &[token]);
    choose_source(&mut runner, steel);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&token];
    assert!(entered.is_token);
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert!(
        reported_unsupported(&runner, steel),
        "the copy replacement the token acquired from Steel was not offered, and must be reported"
    );
}

/// CR 614.12a + CR 118.12 on the interactive route: Dominion Saboteur copies an
/// uncopied The Mimeoplasm (kept alive by Glorious Anthem after it declined to
/// exile two creature cards) and so acquires its cost-paying copy replacement,
/// which the acquired offer does not pay. It is reported as unsupported
/// behaviour for The Mimeoplasm, and the entry completes as the copy.
#[test]
fn a_copy_of_an_uncopied_mimeoplasm_reports_its_unmodeled_cost_replacement() {
    let db = db!();
    let mut scenario = new_scenario();
    scenario.add_real_card(P1, ISAMARU, Zone::Graveyard, db);
    scenario.add_real_card(P1, ISAMARU, Zone::Graveyard, db);
    let anthem = scenario.add_real_card(P0, GLORIOUS_ANTHEM, Zone::Hand, db);
    let mimeoplasm = scenario.add_real_card(P0, THE_MIMEOPLASM, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    cast_permanent(&mut runner, anthem, ANTHEM_COST);
    assert_settled(&mut runner);
    // The Mimeoplasm declines its own cost-paying copy and survives as a 0/0 under the Anthem.
    enter_uncopied(&mut runner, mimeoplasm, MIMEOPLASM_COST);
    assert!(
        !reported_unsupported(&runner, mimeoplasm),
        "nothing is reported before a copy acquires its replacement"
    );

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[mimeoplasm], &[saboteur]);
    choose_source(&mut runner, mimeoplasm);
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, THE_MIMEOPLASM);
    assert!(
        reported_unsupported(&runner, mimeoplasm),
        "the cost-paying copy replacement the entrant acquired was not offered, and must be reported"
    );
}
