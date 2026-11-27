//! Dominion Saboteur's copied-counters clone rider, and the copy replacements an
//! entering permanent acquires by becoming a copy.
//!
//! Every card here is a printed card, loaded through `add_real_card` from the
//! integration card fixture except two creatures built from their verbatim Oracle
//! text with their printed subtype and cost (Mirror Image and a Clone on the
//! battlefield, see `mirror_board` and the Warstorm Surge test), so a parser
//! regression breaks these tests:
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
//! or drop any of the three `report_unoffered_acquired_copy_replacement` calls, and the
//! tests named for those behaviours fail.

use crate::support::shared_card_db as load_db;
use engine::game::rehydrate_game_from_card_db;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::ability::TargetRef;
use engine::types::actions::{GameAction, ReplacementAutoChoice};
use engine::types::card_type::{CoreType, Supertype};
use engine::types::counter::CounterType;
use engine::types::game_state::{CastPaymentMode, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaCost, ManaCostShard, ManaType, ManaUnit};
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
const HILL_GIANT: &str = "Hill Giant";
const REANIMATE: &str = "Reanimate";
const WARSTORM_SURGE: &str = "Warstorm Surge";
const MIRROR_IMAGE: &str = "Mirror Image";
/// MTGJSON Oracle text of Mirror Image ({2}{U}, Creature - Shapeshifter, 0/0), built
/// with its printed subtype and cost where it is placed directly on the battlefield.
const MIRROR_IMAGE_TEXT: &str =
    "You may have this creature enter as a copy of a creature you control.";
/// MTGJSON Oracle text of Clone ({3}{U}, Creature - Shapeshifter, 0/0). An uncopied Clone
/// that is already on the battlefield cannot be cast through the entry pipeline in scenario
/// setup, so it is placed with its printed text.
const CLONE_TEXT: &str =
    "You may have this creature enter as a copy of any creature on the battlefield.";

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
const REANIMATE_COST: &[ManaType] = &[ManaType::Black];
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

const ARCHELOS: &str = "Archelos, Lagoon Mystic";
const P2: PlayerId = PlayerId(2);

/// CR 616.1c + CR 616.1e + CR 614.1d: the copy-as-it-enters replacement is chosen
/// before the others, so an untapped Archelos, Lagoon Mystic ("other permanents
/// enter untapped") is applied after the acquired "enter tapped as a copy"
/// replacement and has the last word: the copy enters untapped. Without Archelos
/// the same chain enters tapped
/// (`an_acquired_enter_tapped_as_a_copy_replacement_keeps_its_tap_and_its_granted_trigger`).
#[test]
fn an_untapped_archelos_has_the_last_word_over_the_acquired_enter_tapped_replacement() {
    let db = db!();
    let mut scenario = new_scenario();
    let bears = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    scenario.add_real_card(P1, ARCHELOS, Zone::Battlefield, db);
    let callidus = scenario.add_real_card(P0, CALLIDUS_ASSASSIN, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, callidus, CALLIDUS_COST);

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[callidus, bears], &[saboteur]);
    choose_source(&mut runner, callidus);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[bears], &[saboteur]);
    choose_source(&mut runner, bears);
    // The copy's granted entry trigger asks for its one optional target.
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(bears)),
        })
        .expect("choose the trigger target");
    assert_settled(&mut runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GRIZZLY_BEARS, "the winning copy is Bears");
    assert!(
        !entered.tapped,
        "Archelos's untapped entry replacement is applied after the acquired self-replacement"
    );
}

/// A Dominion Saboteur on the battlefield with one +1/+1 counter, Grizzly Bears
/// owned by P1, a third player P2, and Clone in P0's hand, with Clone's copy of the
/// Saboteur parked at its acquired copy offer.
fn concession_board(db: &engine::database::CardDatabase) -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["Island", "Island", "Island", "Island"]);
    let bears = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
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
    (runner, clone, bears)
}

/// CR 800.4a + CR 616.1f: Clone, a copy of an uncopied Dominion Saboteur, is
/// offered the Saboteur's own enter-as-copy replacement. P1, who controls the
/// other creature, concedes. The parked offer is not delivered as a zone change:
/// it stands, still belongs to P0, and offers the copies that remain.
#[test]
fn a_concession_that_removes_a_donor_leaves_the_acquired_offer_answerable() {
    let db = db!();
    let (mut runner, clone, bears) = concession_board(db);
    let saboteur = runner
        .state()
        .objects
        .values()
        .find(|object| object.name == DOMINION_SABOTEUR && object.zone == Zone::Battlefield)
        .map(|object| object.id)
        .expect("the uncopied Saboteur is on the battlefield");
    runner
        .act(GameAction::Concede { player_id: P1 })
        .expect("P1 concedes");
    assert_ne!(
        runner.state().objects[&bears].zone,
        Zone::Battlefield,
        "P1's Grizzly Bears left with them"
    );
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[saboteur], &[clone, bears]);
    choose_source(&mut runner, saboteur);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);
    let entered = &runner.state().objects[&clone];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, DOMINION_SABOTEUR);
    assert_eq!(
        counters_of(&runner, clone, &CounterType::Plus1Plus1),
        Some(1),
        "the later copy's rider copies the Saboteur's counter"
    );
}

/// CR 800.4a + CR 616.1f: P0's Dominion Saboteur copies P1's Sculpting Steel (two
/// +1/+1 counters), the only artifact on the battlefield besides the entrant, and is
/// offered the "any artifact" copy replacement it acquired. P1 concedes, so Steel
/// leaves and the offer has no legal copy: the Saboteur finishes as the Steel copy it
/// already is with the copied counters, and it is not re-entered (its incarnation is
/// unchanged, nothing parked).
#[test]
fn a_concession_that_removes_the_last_donor_finishes_the_entry_as_the_first_copy() {
    let db = db!();
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["Island", "Island", "Island", "Island"]);
    let steel = scenario.add_real_card(P1, SCULPTING_STEEL, Zone::Battlefield, db);
    scenario.with_counter(steel, CounterType::Plus1Plus1, 2);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[steel], &[saboteur]);
    choose_source(&mut runner, steel);
    expect_copy_offer(&runner, P0, saboteur);
    let incarnation = runner.state().objects[&saboteur].incarnation;

    runner
        .act(GameAction::Concede { player_id: P1 })
        .expect("P1 concedes");
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);
    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert_eq!(
        entered.incarnation, incarnation,
        "the closed offer delivers nothing: the permanent is not re-entered"
    );
    assert_eq!(
        counters_of(&runner, saboteur, &CounterType::Plus1Plus1),
        Some(2),
        "the declined offer keeps the first copy's counters"
    );
}

/// An unrelated concession leaves the offer standing: P2 owns nothing, so the offer
/// is still legal and still answerable.
#[test]
fn an_unrelated_concession_leaves_the_acquired_offer_standing() {
    let db = db!();
    let (mut runner, clone, bears) = concession_board(db);
    runner
        .act(GameAction::Concede { player_id: P2 })
        .expect("P2 concedes");
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[bears], &[clone]);
    choose_source(&mut runner, bears);
    assert_settled(&mut runner);
    assert_eq!(runner.state().objects[&clone].name, GRIZZLY_BEARS);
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

/// CR 118.3 + CR 614.12a: with no creature card in any graveyard, The Mimeoplasm's
/// "you may exile two creature cards from graveyards" cannot be paid, so only the
/// decline remains. A Saboteur copying it owes no choice: it is neither offered the
/// replacement nor reported as unsupported (the payable case above is reported).
#[test]
fn a_copy_of_an_uncopied_mimeoplasm_with_nothing_to_exile_reports_nothing() {
    let db = db!();
    let mut scenario = new_scenario();
    let anthem = scenario.add_real_card(P0, GLORIOUS_ANTHEM, Zone::Hand, db);
    let mimeoplasm = scenario.add_real_card(P0, THE_MIMEOPLASM, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    cast_permanent(&mut runner, anthem, ANTHEM_COST);
    assert_settled(&mut runner);
    // The unpayable cost is declined without a prompt; the 0/0 survives under the Anthem.
    cast_permanent(&mut runner, mimeoplasm, MIMEOPLASM_COST);
    assert_settled(&mut runner);
    assert_eq!(runner.state().objects[&mimeoplasm].zone, Zone::Battlefield);

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[mimeoplasm], &[saboteur]);
    choose_source(&mut runner, mimeoplasm);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);
    assert_eq!(runner.state().objects[&saboteur].name, THE_MIMEOPLASM);
    assert!(
        !reported_unsupported(&runner, mimeoplasm),
        "an unpayable cost with no decline branch is nothing to offer and nothing unmodeled"
    );
}

const GRUMGULLY: &str = "Grumgully, the Generous";
const HARDENED_SCALES: &str = "Hardened Scales";

/// P0 controls Grumgully, the Generous ("each other non-Human creature you control
/// enters with an additional +1/+1 counter"), optionally Hardened Scales, and casts
/// Dominion Saboteur copying P1's Grizzly Bears with two +1/+1 counters. Returns
/// whether the run recorded an unsupported behaviour for Dominion Saboteur.
fn saboteur_copies_bears_under_grumgully(
    db: &engine::database::CardDatabase,
    scales: bool,
) -> bool {
    let mut scenario = new_scenario();
    let bears = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    scenario.with_counter(bears, CounterType::Plus1Plus1, 2);
    scenario.add_real_card(P0, GRUMGULLY, Zone::Battlefield, db);
    if scales {
        scenario.add_real_card(P0, HARDENED_SCALES, Zone::Battlefield, db);
    }
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    choose_source(&mut runner, bears);
    assert_settled(&mut runner);
    assert_eq!(runner.state().objects[&saboteur].name, GRIZZLY_BEARS);
    reported_unsupported(&runner, saboteur)
}

/// CR 614.5 + CR 122.6: the entry's own counters (Grumgully's) are placed before the
/// copy is chosen and the copied counters after, so Hardened Scales would apply to
/// each placement instead of once to their combination. That ordering is the entry
/// pipeline's for every enter-as-copy permanent; it is reported as unsupported when
/// a counter replacement applies to both placements, and not otherwise.
#[test]
fn a_counter_replacement_over_split_entry_counter_placements_is_reported() {
    let db = db!();
    assert!(
        saboteur_copies_bears_under_grumgully(db, true),
        "Hardened Scales over Grumgully's and the copied counters must be reported"
    );
    assert!(
        !saboteur_copies_bears_under_grumgully(db, false),
        "without a counter replacement the two placements sum correctly"
    );
}

// ── Further witnesses: counters, chain end, effect-made entry, routes ──
//
// Every expected value below is derived from the printed Oracle text and the
// Comprehensive Rules (cited per test), not from observed behaviour.

fn charge() -> CounterType {
    CounterType::Generic("charge".to_string())
}

/// Nothing is parked once an entry is finished: no pending replacement choice and
/// no suspended resolution frame (a leftover owner or counter-queue frame would
/// strand the entry).
fn assert_nothing_parked(runner: &GameRunner) {
    assert!(
        runner.state().pending_replacement.is_none(),
        "a replacement prompt is still parked: {:?}",
        runner.state().pending_replacement
    );
    assert!(
        runner.state().resolution_stack.is_empty(),
        "a resolution frame is still parked"
    );
}

/// CR 707.9b + CR 704.5j: the copy of a legendary permanent a player already
/// controls is not legendary, so the legend rule removes neither. Both Isamaru stay.
#[test]
fn copying_your_own_legendary_creature_keeps_both_after_the_legend_rule() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P0, ISAMARU, Zone::Battlefield, db);
    scenario.with_counter(donor, CounterType::Plus1Plus1, 2);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[donor], &[saboteur]);
    choose_source(&mut runner, donor);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let entered = &runner.state().objects[&saboteur];
    // Reach guard: the copy happened.
    assert_eq!(entered.name, ISAMARU);
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(
        runner.state().objects[&donor].zone,
        Zone::Battlefield,
        "CR 704.5j: the legend rule must not remove the donor"
    );
    assert!(!entered
        .card_types
        .supertypes
        .contains(&Supertype::Legendary));
    assert_eq!(
        counters_of(&runner, saboteur, &CounterType::Plus1Plus1),
        Some(2)
    );
}

/// CR 122.6: "the same number and kinds of counters" of a permanent with no
/// counters is none, and nothing is reported unsupported (reach guard: the copy
/// happened, the name is the donor's).
#[test]
fn copying_a_permanent_without_counters_adds_none() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[donor], &[saboteur]);
    choose_source(&mut runner, donor);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.name, GRIZZLY_BEARS);
    assert!(entered.counters.is_empty(), "got {:?}", entered.counters);
    assert_eq!((entered.power, entered.toughness), (Some(2), Some(2)));
    assert!(runner.state().unimplemented_oracle_ids.is_empty());
}

/// CR 614.12a + CR 608.2c on the token route: declining the token's own optional
/// copy leaves a plain Dominion Saboteur token with no counters, although the
/// artifact on the battlefield carries three (reach guard: the offer appeared and
/// exactly one token exists).
#[test]
fn a_token_copy_that_declines_its_replacement_stays_a_plain_saboteur() {
    let db = db!();
    let mut scenario = new_scenario();
    let donor = scenario.add_real_card(P1, GOLDEN_EGG, Zone::Battlefield, db);
    scenario.with_counter(donor, charge(), 3);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let counterpart = scenario.add_real_card(P0, CACKLING_COUNTERPART, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);

    give(&mut runner, COUNTERPART_COST);
    let _ = runner.cast(counterpart).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    let token = expect_token_copy_offer(&runner);
    answer(&mut runner, 1);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let tokens: Vec<_> = runner
        .state()
        .objects
        .values()
        .filter(|object| object.is_token && object.zone == Zone::Battlefield)
        .collect();
    assert_eq!(tokens.len(), 1, "exactly one token copy enters");
    assert_eq!(tokens[0].id, token);
    assert_eq!(tokens[0].name, DOMINION_SABOTEUR);
    assert!(
        tokens[0].counters.is_empty(),
        "got {:?}",
        tokens[0].counters
    );
    assert_eq!((tokens[0].power, tokens[0].toughness), (Some(3), Some(3)));
    assert_eq!(counters_of(&runner, donor, &charge()), Some(3));
}

/// Two printed Sculpting Steels, one with two charge counters and one with one,
/// and Dominion Saboteur in hand: two different replacement-effect sources with
/// identical text (CR 614.5 gives each its own opportunity).
struct TwoSteelBoard {
    runner: GameRunner,
    saboteur: ObjectId,
    steel_a: ObjectId,
    steel_b: ObjectId,
}

fn two_steel_board(db: &engine::database::CardDatabase) -> TwoSteelBoard {
    let mut scenario = new_scenario();
    let steel_a = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let steel_b = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    // The first Steel has no artifact to copy (CR 614.12a: the replacement offers
    // a choice among artifacts already on the battlefield), so it enters with no
    // prompt; the second one is offered the copy and declines it.
    cast_permanent(&mut runner, steel_a, STEEL_COST);
    assert_settled(&mut runner);
    enter_uncopied(&mut runner, steel_b, STEEL_COST);
    put_counters(&mut runner, steel_a, charge(), 2);
    put_counters(&mut runner, steel_b, charge(), 1);
    TwoSteelBoard {
        runner,
        saboteur,
        steel_a,
        steel_b,
    }
}

/// Dominion Saboteur copies Steel A and is offered the replacement it acquired.
fn copy_steel_a_and_reach_offer(board: &mut TwoSteelBoard) {
    cast_permanent(&mut board.runner, board.saboteur, DOMINION_COST);
    expect_copy_offer(&board.runner, P0, board.saboteur);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.steel_a, board.steel_b],
        &[board.saboteur],
    );
    choose_source(&mut board.runner, board.steel_a);
    expect_copy_offer(&board.runner, P0, board.saboteur);
}

/// CR 707.9e + CR 707.2 + CR 614.5 (multi-authority): Saboteur copies Steel A
/// (two charge counters), applies the replacement acquired from A to copy Steel B
/// (one charge counter) and is offered B's replacement as a different effect;
/// declining it, the final permanent is a Sculpting Steel with NO charge counters:
/// A's were retired by the later copy (CR 707.9e) and a copy never copies counters
/// (CR 707.2; the Sculpting Steel ruling), so B's one counter is not added either.
#[test]
fn a_second_distinct_steel_is_offered_and_the_earlier_counters_are_dropped() {
    let db = db!();
    let mut board = two_steel_board(db);
    copy_steel_a_and_reach_offer(&mut board);
    answer(&mut board.runner, 0);
    expect_copy_prompt(
        &board.runner,
        P0,
        board.saboteur,
        &[board.steel_a, board.steel_b],
        &[board.saboteur],
    );
    choose_source(&mut board.runner, board.steel_b);
    // CR 614.5: Steel B's replacement is a different effect from Steel A's, so it
    // has its own opportunity.
    expect_copy_offer(&board.runner, P0, board.saboteur);
    answer(&mut board.runner, 1);
    assert_settled(&mut board.runner);
    assert_nothing_parked(&board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert_eq!(
        counters_of(&board.runner, board.saboteur, &charge()),
        None,
        "CR 707.9e: A's counters are dropped by the later copy; got {:?}",
        entered.counters
    );
    assert!(entered.counters.is_empty());
    // Neither source's counters moved.
    assert_eq!(
        counters_of(&board.runner, board.steel_a, &charge()),
        Some(2)
    );
    assert_eq!(
        counters_of(&board.runner, board.steel_b, &charge()),
        Some(1)
    );
}

/// CR 707.9e: declining the replacement acquired from Steel A keeps the first copy
/// and Saboteur's rider counters, which are Steel A's two charge counters (the
/// donor the copy was made from), not Steel B's one.
#[test]
fn declining_at_the_first_of_two_steels_keeps_the_chosen_steels_counters() {
    let db = db!();
    let mut board = two_steel_board(db);
    copy_steel_a_and_reach_offer(&mut board);
    answer(&mut board.runner, 1);
    assert_settled(&mut board.runner);
    assert_nothing_parked(&board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert_eq!(
        counters_of(&board.runner, board.saboteur, &charge()),
        Some(2),
        "the rider reads the copied Steel A, not Steel B"
    );
    assert_eq!(entered.counters.len(), 1);
}

/// CR 614.5 chain end: Saboteur copies A, accepts, copies B, accepts B's
/// replacement and copies A again. A's replacement already had its opportunity on
/// this entry, so no fourth prompt appears. Paired positive: both earlier offers
/// DID appear.
#[test]
fn returning_to_the_first_steel_ends_the_acquired_copy_chain() {
    let db = db!();
    let mut board = two_steel_board(db);
    copy_steel_a_and_reach_offer(&mut board); // first offer (from A)
    answer(&mut board.runner, 0);
    expect_copy_prompt(&board.runner, P0, board.saboteur, &[board.steel_b], &[]);
    choose_source(&mut board.runner, board.steel_b);
    expect_copy_offer(&board.runner, P0, board.saboteur); // second offer (from B)
    answer(&mut board.runner, 0);
    expect_copy_prompt(&board.runner, P0, board.saboteur, &[board.steel_a], &[]);
    choose_source(&mut board.runner, board.steel_a);
    assert_settled(&mut board.runner);
    assert_nothing_parked(&board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert!(entered.counters.is_empty(), "got {:?}", entered.counters);
}

/// A board for CR 609.3 with a controller-scoped filter: P1 controls its own
/// Glorious Anthem and an uncopied Mirror Image (a 1/1 under that Anthem, so it
/// survives CR 704.5f), and P0 controls its own Glorious Anthem, which keeps a
/// copied Mirror Image of Clone's alive. Clone is in P0's hand.
fn mirror_board(
    db: &engine::database::CardDatabase,
    p0_bears: bool,
) -> (GameRunner, ObjectId, ObjectId, Option<ObjectId>) {
    let mut scenario = new_scenario();
    scenario.add_real_card(P0, GLORIOUS_ANTHEM, Zone::Battlefield, db);
    scenario.add_real_card(P1, GLORIOUS_ANTHEM, Zone::Battlefield, db);
    let mirror = scenario
        .add_creature_from_oracle(P1, MIRROR_IMAGE, 0, 0, MIRROR_IMAGE_TEXT)
        .with_subtypes(vec!["Shapeshifter"])
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Blue],
            generic: 2,
        })
        .id();
    let bears = p0_bears.then(|| scenario.add_real_card(P0, GRIZZLY_BEARS, Zone::Battlefield, db));
    let clone = scenario.add_real_card(P0, CLONE, Zone::Hand, db);
    let runner = build(scenario, db);
    // Positive reach guard: the uncopied Mirror Image is on the battlefield as a 1/1.
    let image = &runner.state().objects[&mirror];
    assert_eq!(image.zone, Zone::Battlefield);
    assert_eq!((image.power, image.toughness), (Some(1), Some(1)));
    (runner, clone, mirror, bears)
}

/// CR 109.5 + CR 609.3: Mirror Image's "a creature you control" is read
/// for the entering Clone's controller. (i) With a creature of its own to copy
/// Clone is offered the acquired replacement, and the opponent's Mirror Image (the
/// donor) is not a legal choice; (ii) with none the replacement has nothing to
/// choose, no prompt is raised and the entrant stays a copy of Mirror Image.
#[test]
fn an_acquired_controller_scoped_copy_is_offered_only_with_a_legal_choice() {
    let db = db!();

    // (i) P0 controls Grizzly Bears.
    let (mut runner, clone, mirror, bears) = mirror_board(db, true);
    let bears = bears.expect("(i) has a Grizzly Bears");
    cast_permanent(&mut runner, clone, CLONE_COST);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[mirror, bears], &[clone]);
    choose_source(&mut runner, mirror);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    let WaitingFor::CopyTargetChoice { valid_targets, .. } = &runner.state().waiting_for else {
        panic!(
            "expected the acquired copy-source prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        valid_targets,
        &vec![bears],
        "\"a creature you control\": the opponent's Mirror Image is not a legal choice"
    );
    choose_source(&mut runner, bears);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);
    assert_eq!(runner.state().objects[&clone].name, GRIZZLY_BEARS);

    // (ii) P0 controls no other creature.
    let (mut runner, clone, mirror, _) = mirror_board(db, false);
    cast_permanent(&mut runner, clone, CLONE_COST);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[mirror], &[clone]);
    choose_source(&mut runner, mirror);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);
    let entered = &runner.state().objects[&clone];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(
        entered.name, MIRROR_IMAGE,
        "the entrant copied Mirror Image"
    );
    assert_eq!(
        (entered.power, entered.toughness),
        (Some(1), Some(1)),
        "P0's Anthem keeps the 0/0 copy alive, so the copy is observable"
    );
    assert!(
        runner.state().unimplemented_oracle_ids.is_empty(),
        "a replacement with nothing to choose is not an unsupported route"
    );
}

/// CR 616.1: `ChooseReplacementAndRemember` cannot stand in for the acquired offer:
/// accepting it carries a further choice (which permanent), so a saved accept could
/// not be replayed. The action is refused before any mutation and stores nothing;
/// the plain accept on the same prompt (paired positive) works.
#[test]
fn a_remembered_answer_is_refused_at_the_acquired_offer() {
    let db = db!();
    let mut board = steel_board(db);
    copy_steel_and_reach_acquired_offer(&mut board);

    let refused = board.runner.act(GameAction::ChooseReplacementAndRemember {
        choice: ReplacementAutoChoice::Optional { index: 0 },
    });
    assert!(refused.is_err(), "the remembered answer must be refused");
    assert!(
        board.runner.state().replacement_auto_choices.is_empty(),
        "nothing is remembered"
    );
    assert!(board.runner.state().pending_replacement.is_some());
    expect_copy_offer(&board.runner, P0, board.saboteur);

    // Paired positive: the prompt is live and answerable.
    answer(&mut board.runner, 0);
    expect_copy_prompt(&board.runner, P0, board.saboteur, &[board.egg], &[]);
}

/// CR 616.1f + CR 614.12a + CR 603.6a: declining the acquired replacement finishes
/// the entry as the first copy, and the entry is replayed once for a watching
/// trigger. P0's Warstorm Surge ("Whenever a creature you control enters, it deals
/// damage equal to its power to any target") sees Saboteur enter as a copy of an
/// uncopied Clone with one +1/+1 counter: a 1/1 (0/0 + the rider's one counter), so
/// it deals exactly 1 damage once.
#[test]
fn declining_the_acquired_offer_replays_the_entry_for_a_watching_trigger() {
    let db = db!();
    let mut scenario = new_scenario();
    scenario.add_real_card(P0, WARSTORM_SURGE, Zone::Battlefield, db);
    let donor = scenario
        .add_creature_from_oracle(P0, CLONE, 0, 0, CLONE_TEXT)
        .with_subtypes(vec!["Shapeshifter"])
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Blue],
            generic: 3,
        })
        .id();
    scenario.with_counter(donor, CounterType::Plus1Plus1, 1);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let mut runner = build(scenario, db);
    let life_before = runner.state().players[1].life;

    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[donor], &[saboteur]);
    choose_source(&mut runner, donor);
    // Reach guard: the first copy completed and Clone's replacement is offered.
    assert_eq!(runner.state().objects[&saboteur].name, CLONE);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 1);

    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::TriggerTargetSelection { .. }
        ),
        "the replayed entry must raise Warstorm Surge's target prompt, got {:?}",
        runner.state().waiting_for
    );
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Player(P1)),
        })
        .expect("target the opponent");
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let entered = &runner.state().objects[&saboteur];
    assert_eq!(entered.name, CLONE);
    assert_eq!(
        counters_of(&runner, saboteur, &CounterType::Plus1Plus1),
        Some(1),
        "the surviving first copy keeps the rider's counter"
    );
    assert_eq!((entered.power, entered.toughness), (Some(1), Some(1)));
    assert_eq!(
        runner.state().players[1].life,
        life_before - 1,
        "exactly one Warstorm Surge trigger, for the 1 power it entered with"
    );
    // CR 707.2: the donor's counter was not moved.
    assert_eq!(
        counters_of(&runner, donor, &CounterType::Plus1Plus1),
        Some(1)
    );
}

/// An effect-made entry: P0's Reanimate puts the Dominion Saboteur card in
/// P0's graveyard onto the battlefield under P0's control, over an
/// uncopied Sculpting Steel with two charge counters and a Golden Egg.
struct ReanimateBoard {
    runner: GameRunner,
    saboteur: ObjectId,
    steel: ObjectId,
    egg: ObjectId,
}

fn reanimate_board(db: &engine::database::CardDatabase) -> ReanimateBoard {
    let mut scenario = new_scenario();
    let egg = scenario.add_real_card(P1, GOLDEN_EGG, Zone::Battlefield, db);
    let steel = scenario.add_real_card(P0, SCULPTING_STEEL, Zone::Hand, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Graveyard, db);
    let reanimate = scenario.add_real_card(P0, REANIMATE, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, steel, STEEL_COST);
    put_counters(&mut runner, steel, charge(), 2);

    give(&mut runner, REANIMATE_COST);
    let _ = runner.cast(reanimate).target_object(saboteur).commit();
    runner.advance_until_stack_empty();
    // Saboteur's own optional copy, then its copy source, then the acquired offer.
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, saboteur, &[steel, egg], &[saboteur]);
    choose_source(&mut runner, steel);
    expect_copy_offer(&runner, P0, saboteur);
    ReanimateBoard {
        runner,
        saboteur,
        steel,
        egg,
    }
}

/// CR 614.12 + CR 616.1f + CR 707.9e on an entry made by an effect: Reanimate puts
/// Dominion Saboteur onto the battlefield; it copies an uncopied Sculpting Steel
/// (rider: two charge counters), accepts the replacement it acquired and copies
/// Golden Egg, which retires the first copy's counters. Reanimate's own life loss
/// is furniture and is not asserted; the settled state is the evidence its tail ran.
#[test]
fn a_reanimated_saboteur_is_offered_the_acquired_replacement_and_drops_the_counters() {
    let db = db!();
    let mut board = reanimate_board(db);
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
    assert_nothing_parked(&board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.controller, P0);
    assert_eq!(entered.name, GOLDEN_EGG);
    assert!(
        entered.counters.is_empty(),
        "CR 707.9e: the later copy retires the first copy's two charge counters; got {:?}",
        entered.counters
    );
    assert_eq!(counters_of(&board.runner, board.steel, &charge()), Some(2));
}

/// CR 616.1f + CR 614.5 on the effect route: declining the acquired replacement keeps
/// the Steel copy and the two charge counters Saboteur's rider added.
#[test]
fn a_reanimated_saboteur_that_declines_keeps_the_steel_copy_and_its_counters() {
    let db = db!();
    let mut board = reanimate_board(db);
    answer(&mut board.runner, 1);
    assert_settled(&mut board.runner);
    assert_nothing_parked(&board.runner);

    let entered = &board.runner.state().objects[&board.saboteur];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, SCULPTING_STEEL);
    assert_eq!(
        counters_of(&board.runner, board.saboteur, &charge()),
        Some(2)
    );
    assert_eq!(entered.counters.len(), 1);
}

/// CR 616.1f + CR 614.12 + CR 707.9e: a Clone copies an uncopied Dominion Saboteur
/// (carrying one oil counter): the first copy adds no counters, since Clone's text
/// has no rider and counters are not copied (CR 707.2); the acquired replacement is
/// offered; declining it leaves Clone a copy of Saboteur with no counters.
#[test]
fn clone_copying_an_uncopied_saboteur_gets_no_counters_and_may_decline() {
    let db = db!();
    let mut scenario = new_scenario();
    scenario.add_real_card(P0, ISAMARU, Zone::Battlefield, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let clone = scenario.add_real_card(P0, CLONE, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);
    let oil = CounterType::Generic("oil".to_string());
    put_counters(&mut runner, saboteur, oil.clone(), 1);

    cast_permanent(&mut runner, clone, CLONE_COST);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    choose_source(&mut runner, saboteur);
    // Step 1: the copy is a Saboteur with no counters, and the acquired offer is pending.
    expect_copy_offer(&runner, P0, clone);
    assert_eq!(runner.state().objects[&clone].name, DOMINION_SABOTEUR);
    assert!(runner.state().objects[&clone].counters.is_empty());
    answer(&mut runner, 1);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let entered = &runner.state().objects[&clone];
    assert_eq!(entered.name, DOMINION_SABOTEUR);
    assert!(entered.counters.is_empty(), "got {:?}", entered.counters);
    assert_eq!((entered.power, entered.toughness), (Some(3), Some(3)));
    assert_eq!(counters_of(&runner, saboteur, &oil), Some(1));
}

/// CR 707.9b + CR 704.5j + CR 122.6: Clone copies an uncopied Saboteur (one oil
/// counter), accepts the acquired Saboteur replacement and copies P0's own
/// Isamaru, Hound of Konda with one +1/+1 counter: the later copy is not
/// legendary (so the legend rule removes neither) and enters with Isamaru's
/// counter, not the oil counter of the Saboteur it copied first.
#[test]
fn an_acquired_saboteur_replacement_removes_legendary_and_copies_the_chosen_counters() {
    let db = db!();
    let mut scenario = new_scenario();
    let isamaru = scenario.add_real_card(P0, ISAMARU, Zone::Battlefield, db);
    scenario.with_counter(isamaru, CounterType::Plus1Plus1, 1);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let clone = scenario.add_real_card(P0, CLONE, Zone::Hand, db);
    let mut runner = build(scenario, db);
    enter_uncopied(&mut runner, saboteur, DOMINION_COST);
    let oil = CounterType::Generic("oil".to_string());
    put_counters(&mut runner, saboteur, oil.clone(), 1);

    cast_permanent(&mut runner, clone, CLONE_COST);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    choose_source(&mut runner, saboteur);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[isamaru], &[clone]);
    choose_source(&mut runner, isamaru);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let entered = &runner.state().objects[&clone];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, ISAMARU);
    assert!(!entered
        .card_types
        .supertypes
        .contains(&Supertype::Legendary));
    assert_eq!(runner.state().objects[&isamaru].zone, Zone::Battlefield);
    assert_eq!(
        counters_of(&runner, clone, &CounterType::Plus1Plus1),
        Some(1)
    );
    assert_eq!(counters_of(&runner, clone, &oil), None);
    assert_eq!(entered.counters.len(), 1);
}

/// Ruling (Clone, "If the chosen creature is copying something else ... enters as
/// whatever the chosen creature copied") + CR 707.2: a Dominion Saboteur that is
/// already a copy of Grizzly Bears has no copy replacement left to acquire, so a
/// Clone copying it enters as Grizzly Bears with no second prompt. Reach guard: the
/// donor really is a Bears copy before Clone is cast, and Clone's own prompt appears.
#[test]
fn a_clone_copying_a_saboteur_that_is_a_bears_copy_gets_no_second_offer() {
    let db = db!();
    let mut scenario = new_scenario();
    let bears = scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    let saboteur = scenario.add_real_card(P0, DOMINION_SABOTEUR, Zone::Hand, db);
    let clone = scenario.add_real_card(P0, CLONE, Zone::Hand, db);
    let mut runner = build(scenario, db);
    cast_permanent(&mut runner, saboteur, DOMINION_COST);
    expect_copy_offer(&runner, P0, saboteur);
    answer(&mut runner, 0);
    choose_source(&mut runner, bears);
    assert_settled(&mut runner);
    assert_eq!(runner.state().objects[&saboteur].name, GRIZZLY_BEARS);

    cast_permanent(&mut runner, clone, CLONE_COST);
    expect_copy_offer(&runner, P0, clone);
    answer(&mut runner, 0);
    expect_copy_prompt(&runner, P0, clone, &[saboteur, bears], &[clone]);
    choose_source(&mut runner, saboteur);
    assert_settled(&mut runner);
    assert_nothing_parked(&runner);

    let entered = &runner.state().objects[&clone];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(entered.name, GRIZZLY_BEARS);
    assert!(runner.state().unimplemented_oracle_ids.is_empty());
}

/// The Mimeoplasm enters exiling the card `copied` and a Hill Giant from the
/// graveyards (a third creature card keeps the choice interactive), so it enters as
/// a copy of `copied` with three +1/+1 counters (Hill Giant's power), over a
/// Grizzly Bears that gives an acquired Clone-style replacement a legal choice.
fn mimeoplasm_exiling(
    db: &engine::database::CardDatabase,
    copied: &str,
) -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = new_scenario();
    scenario.add_real_card(P1, GRIZZLY_BEARS, Zone::Battlefield, db);
    let first = scenario.add_real_card(P0, copied, Zone::Graveyard, db);
    let second = scenario.add_real_card(P0, HILL_GIANT, Zone::Graveyard, db);
    scenario.add_real_card(P0, ISAMARU, Zone::Graveyard, db);
    let mimeoplasm = scenario.add_real_card(P0, THE_MIMEOPLASM, Zone::Hand, db);
    let mut runner = build(scenario, db);

    cast_permanent(&mut runner, mimeoplasm, MIMEOPLASM_COST);
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ),
        "The Mimeoplasm's own optional exile cost is offered, got {:?}",
        runner.state().waiting_for
    );
    answer(&mut runner, 0);
    let WaitingFor::EffectZoneChoice { cards, .. } = &runner.state().waiting_for else {
        panic!(
            "expected the exile choice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert!(cards.contains(&first) && cards.contains(&second));
    runner
        .act(GameAction::SelectCards {
            cards: vec![first, second],
        })
        .expect("exile the two creature cards");
    assert_settled(&mut runner);
    (runner, mimeoplasm, first)
}

/// CR 614.12 + CR 616.1f + CR 707.9e on The Mimeoplasm's paid copy: it exiles a Clone
/// card and Hill Giant and enters as a copy of Clone with three +1/+1 counters
/// (ruling: any "as enters" abilities of the chosen card also work). Clone's "you
/// may have this creature enter as a copy of any creature" replacement is therefore
/// applicable; this route has no copy-source prompt to offer it, so it is reported as
/// unsupported behaviour for Clone. Negative (same board, only the copied card
/// differs): copying Grizzly Bears acquires nothing and reports nothing; the copy and
/// the counters guard that both entries became copies.
#[test]
fn a_mimeoplasm_that_copies_a_clone_card_reports_the_unoffered_replacement() {
    let db = db!();

    let (runner, mimeoplasm, clone_card) = mimeoplasm_exiling(db, CLONE);
    let entered = &runner.state().objects[&mimeoplasm];
    assert_eq!(entered.zone, Zone::Battlefield);
    assert_eq!(
        entered.name, CLONE,
        "it entered as a copy of the exiled Clone card"
    );
    assert_eq!(
        counters_of(&runner, mimeoplasm, &CounterType::Plus1Plus1),
        Some(3),
        "Hill Giant's power is the number of additional counters"
    );
    assert!(
        reported_unsupported(&runner, clone_card),
        "the copy replacement the entrant acquired was not offered, and must be reported"
    );

    let (runner, mimeoplasm, bears_card) = mimeoplasm_exiling(db, GRIZZLY_BEARS);
    let entered = &runner.state().objects[&mimeoplasm];
    assert_eq!(entered.name, GRIZZLY_BEARS);
    assert_eq!(
        counters_of(&runner, mimeoplasm, &CounterType::Plus1Plus1),
        Some(3)
    );
    assert!(!reported_unsupported(&runner, bears_card));
    assert!(runner.state().unimplemented_oracle_ids.is_empty());
}
