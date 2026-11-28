//! Printed-card gameplay witnesses for the votes: Tyrant's Choice is supported, Bite of the Black
//! Rose has a coverage-gap test plus the runtime sickness (-2/-2) and second-seat witnesses, and
//! Magister of Worth has coverage and partial runtime witnesses.
//!
//! Bite's discard branch is not exercised at runtime: coverage reports it unsupported (ticket 361),
//! so the psychosis-tie witnesses that pinned its discard prompt are gone. Its remaining witnesses
//! drive only the sickness ballot outcome.
//!
//! Each staged card's Oracle text constant is its printed Oracle text (Scryfall / MTGJSON
//! values); `printed_data_of_the_staged_cards` checks Bite's mana cost and type line and the
//! staged creatures' types, power/toughness and ownership. Each spell is cast through
//! `GameRunner::cast` with its printed cost paid by tapping real Swamps (the test asserts the lands
//! are tapped and nothing is left in the pool), every ballot goes through `GameAction::ChooseOption`
//! in turn order from the caster (CR 701.38a), and every decision the supported printed text hands
//! a player (sacrifice a creature) is answered with a deliberately non-default selection and
//! probed once with an illegal one.
//! Battlefield fillers are printed vanilla creatures with their printed subtype and power/toughness;
//! the hand fillers are textless basic lands. Ownership is staged with `CardBuilder::controlled_by`.
//!
//! Rulings used (Scryfall, 2014-05-29, Bite of the Black Rose and Tyrant's Choice): the effect is
//! the same for every opponent however they voted; votes are cast in turn order starting with the
//! caster.

use engine::database::{mtgjson::AtomicCard, synthesis::build_oracle_face};
use engine::game::coverage::{
    card_face_gaps, VOTE_BODY_BATCH_ENTRY_GAP, VOTE_BODY_SCOPED_DISCARD_GAP,
};
use engine::game::scenario::{CardBuilder, GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::card_type::{CoreType, Supertype};
use engine::types::confirmed_misparse::ConfirmedMisparses;
use engine::types::events::GameEvent;
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const P2: PlayerId = PlayerId(2);
const P3: PlayerId = PlayerId(3);

/// Bite of the Black Rose (Sorcery, {3}{B}), verbatim.
const BITE: &str = "Will of the council — Starting with you, each player votes for sickness or psychosis. If sickness gets more votes, creatures your opponents control get -2/-2 until end of turn. If psychosis gets more votes or the vote is tied, each opponent discards two cards.";

/// Tyrant's Choice (Sorcery, {1}{B}), verbatim.
const TYRANTS_CHOICE: &str = "Will of the council — Starting with you, each player votes for death or torture. If death gets more votes, each opponent sacrifices a creature of their choice. If torture gets more votes or the vote is tied, each opponent loses 4 life.";

fn printed_cost(generic: u32) -> ManaCost {
    ManaCost::Cost {
        shards: vec![ManaCostShard::Black],
        generic,
    }
}

fn zone_of(runner: &GameRunner, id: ObjectId) -> Zone {
    runner.state().objects[&id].zone
}

fn controller_of(runner: &GameRunner, id: ObjectId) -> PlayerId {
    runner.state().objects[&id].controller
}

fn owner_of(runner: &GameRunner, id: ObjectId) -> PlayerId {
    runner.state().objects[&id].owner
}

fn pt(runner: &GameRunner, id: ObjectId) -> (Option<i32>, Option<i32>) {
    let o = &runner.state().objects[&id];
    (o.power, o.toughness)
}

fn life(runner: &GameRunner, p: PlayerId) -> i32 {
    runner.state().players[p.0 as usize].life
}

fn graveyard_of(runner: &GameRunner, p: PlayerId) -> Vec<ObjectId> {
    runner.state().players[p.0 as usize]
        .graveyard
        .iter()
        .copied()
        .collect()
}

fn sorted(mut ids: Vec<ObjectId>) -> Vec<ObjectId> {
    ids.sort();
    ids
}

/// T1 + T2: after the last decision the game is back at priority with an empty stack.
fn assert_settled(runner: &GameRunner) {
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "expected Priority after the vote resolves, got {:?}",
        runner.state().waiting_for
    );
    assert!(runner.state().stack.is_empty(), "the stack must be empty");
}

/// Assert the open prompt is `voter`'s vote prompt over exactly `options` (printed order), then
/// cast `choice` through the production action.
fn ballot(
    runner: &mut GameRunner,
    voter: PlayerId,
    options: [&str; 2],
    choice: &str,
) -> Vec<GameEvent> {
    match &runner.state().waiting_for {
        WaitingFor::VoteChoice {
            player,
            options: offered,
            ..
        } => {
            assert_eq!(*player, voter, "the vote prompt must name {voter:?}");
            assert_eq!(
                offered,
                &options.iter().map(|o| o.to_string()).collect::<Vec<_>>(),
                "the printed options, in printed order"
            );
        }
        other => panic!("expected a vote prompt for {voter:?}, got {other:?}"),
    }
    runner
        .act(GameAction::ChooseOption {
            choice: choice.to_string(),
        })
        .unwrap_or_else(|e| panic!("{voter:?} votes {choice}: {e:?}"))
        .events
}

/// The cards the open prompt offers `chooser`, for the card decisions a vote body can raise
/// (Tyrant's Choice's sacrifice).
fn offered_cards(runner: &GameRunner, chooser: PlayerId) -> Vec<ObjectId> {
    match &runner.state().waiting_for {
        WaitingFor::EffectZoneChoice { player, cards, .. }
        | WaitingFor::ChooseFromZoneChoice { player, cards, .. } => {
            assert_eq!(*player, chooser, "the decision belongs to {chooser:?}");
            cards.clone()
        }
        other => panic!("expected {chooser:?}'s card decision, got {other:?}"),
    }
}

/// An illegal selection (a card the prompt did not offer) must be rejected and leave the prompt
/// exactly as it was; a legal answer is not accepted on the strength of this probe. The probe has
/// the prompt's own cardinality (`count`): the unoffered card plus offered cards, so the rejection
/// is decided by the eligibility check and not by the count check that precedes it.
fn assert_rejects_unoffered(
    runner: &mut GameRunner,
    chooser: PlayerId,
    unoffered: ObjectId,
    count: usize,
) {
    let before = runner.state().waiting_for.clone();
    let offered = offered_cards(runner, chooser);
    assert!(
        !offered.contains(&unoffered),
        "reach: {unoffered:?} must really be outside the offered set {offered:?}"
    );
    assert!(
        offered.len() >= count,
        "reach: {count} offered cards exist to fill the rest of the probe"
    );
    let mut probe = vec![unoffered];
    probe.extend(offered.iter().take(count - 1).copied());
    let rejected = runner.act(GameAction::SelectCards { cards: probe });
    let message = format!("{:?}", rejected.as_ref().err());
    assert!(
        message.contains("Selected card not in eligible set"),
        "selecting the unoffered {unoffered:?} must be rejected by the offered-set check, got {rejected:?}"
    );
    assert_eq!(
        runner.state().waiting_for,
        before,
        "a rejected selection leaves the decision open and unchanged"
    );
}

/// Pass priority (declaring no attackers) until the game reaches `phase` on `min_turn` or later.
fn pass_to(runner: &mut GameRunner, phase: Phase, min_turn: u32) {
    for _ in 0..80 {
        if runner.state().phase == phase && runner.state().turn_number >= min_turn {
            return;
        }
        let action = match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => GameAction::PassPriority,
            WaitingFor::DeclareAttackers { .. } => GameAction::DeclareAttackers {
                attacks: vec![],
                bands: vec![],
            },
            other => panic!("unexpected prompt while passing to {phase:?}: {other:?}"),
        };
        runner.act(action).expect("pass");
    }
    panic!("never reached {phase:?}: at {:?}", runner.state().phase);
}

/// A printed vanilla creature on the battlefield (`name`, `subtype`, `power`/`toughness` are the
/// printed values) owned by `owner` and controlled by `controller`.
#[derive(Clone)]
struct Creature {
    name: &'static str,
    id: ObjectId,
    power: i32,
    toughness: i32,
    owner: PlayerId,
    controller: PlayerId,
}

fn add_creature(
    scenario: &mut GameScenario,
    name: &'static str,
    subtype: &'static str,
    power: i32,
    toughness: i32,
    owner: PlayerId,
    controller: PlayerId,
) -> Creature {
    let mut builder = scenario.add_creature(owner, name, power, toughness);
    builder.with_subtypes(vec![subtype]);
    if controller != owner {
        builder.controlled_by(controller);
    }
    Creature {
        name,
        id: builder.id(),
        power,
        toughness,
        owner,
        controller,
    }
}

/// A textless basic land card in `player`'s hand.
fn add_hand_land(scenario: &mut GameScenario, player: PlayerId, land: &'static str) -> ObjectId {
    let mut builder: CardBuilder<'_> = scenario.add_land_to_hand(player, land);
    builder.with_subtypes(vec![land]);
    builder.id()
}

/// The caster's Swamps (printed cost {…}{B} paid by tapping them).
fn add_swamps(scenario: &mut GameScenario, caster: PlayerId, count: usize) -> Vec<ObjectId> {
    (0..count)
        .map(|_| scenario.add_basic_land(caster, ManaColor::Black))
        .collect()
}

/// Cast `spell` with its printed cost paid from `swamps`, and check the payment really happened:
/// every land is tapped, the pool is empty, and the spell is on the stack until the vote ends.
fn cast_paying_printed_cost(
    runner: &mut GameRunner,
    caster: PlayerId,
    spell: ObjectId,
    swamps: &[ObjectId],
) {
    let outcome = runner.cast(spell).resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::VoteChoice { player, .. } if *player == caster),
        "reach: the vote opens at the caster, got {:?}",
        outcome.final_waiting_for()
    );
    for land in swamps {
        assert!(
            runner.state().objects[land].tapped,
            "the printed cost is paid by tapping {land:?}"
        );
    }
    assert_eq!(
        runner.state().players[caster.0 as usize].mana_pool.total(),
        0,
        "no mana is left over: exactly the printed cost was paid"
    );
    assert_eq!(
        zone_of(runner, spell),
        Zone::Stack,
        "the spell is still resolving while the vote runs"
    );
}

/// The Oracle text constants are the printed text; this fixture test checks Bite's mana cost and
/// type line and the staged creatures' types, power/toughness and ownership
/// (MTGJSON 5.3.0+20261119 AtomicCards; Scryfall agrees).
#[test]
fn printed_data_of_the_staged_cards() {
    let mut scenario = GameScenario::new_n_player(2, 1);
    scenario.at_phase(Phase::PreCombatMain);
    let mut bite =
        scenario.add_spell_to_hand_from_oracle(P0, "Bite of the Black Rose", false, BITE);
    bite.with_mana_cost(printed_cost(3));
    let bite = bite.id();
    let wurm = add_creature(&mut scenario, "Craw Wurm", "Wurm", 6, 4, P0, P0);
    let mass = add_creature(&mut scenario, "Gnarled Mass", "Spirit", 3, 3, P0, P1);
    let swamp = scenario.add_basic_land(P0, ManaColor::Black);
    let runner = scenario.build();

    let spell = &runner.state().objects[&bite];
    assert_eq!(
        spell.card_types.core_types,
        vec![CoreType::Sorcery],
        "printed type line: Sorcery"
    );
    assert!(spell.card_types.subtypes.is_empty() && spell.card_types.supertypes.is_empty());
    assert_eq!(spell.mana_cost, printed_cost(3), "printed cost {{3}}{{B}}");

    let creature = &runner.state().objects[&wurm.id];
    assert_eq!(creature.card_types.core_types, vec![CoreType::Creature]);
    assert_eq!(creature.card_types.subtypes, vec!["Wurm".to_string()]);
    assert_eq!(pt(&runner, wurm.id), (Some(6), Some(4)), "printed 6/4");
    assert_eq!(
        (controller_of(&runner, mass.id), owner_of(&runner, mass.id)),
        (P1, P0),
        "the stolen creature is controlled by P1 and owned by P0"
    );
    let land = &runner.state().objects[&swamp];
    assert_eq!(land.card_types.core_types, vec![CoreType::Land]);
    assert_eq!(land.card_types.supertypes, vec![Supertype::Basic]);
    assert_eq!(land.card_types.subtypes, vec!["Swamp".to_string()]);
}

// ───────────────────────────── Bite of the Black Rose ─────────────────────────────

struct Bite {
    runner: GameRunner,
    caster: PlayerId,
    spell: ObjectId,
    /// Turn order from the caster.
    seats: Vec<PlayerId>,
    creatures: Vec<Creature>,
    /// The cards in each seat's hand (indexed by player id) when the vote opens.
    hands: Vec<Vec<ObjectId>>,
}

/// `players` seats, `caster` is the active player. Every seat controls printed creatures; across the
/// table Gnarled Mass is owned by the caster but controlled by the first opponent (an opponent's
/// creature for "creatures your opponents control") and Trained Armodon is owned by that opponent
/// but controlled by the caster (not an opponent's creature). Hands, in seat order from the caster:
/// 2, 4, 3, 1 cards, so the sickness witness proves every opponent keeps theirs; the discard branch
/// is not driven (coverage gap, ticket 361).
fn bite_board(players: u8, caster: PlayerId) -> Bite {
    let mut scenario = GameScenario::new_n_player(players, 17);
    scenario.at_phase(Phase::PreCombatMain);
    let order: Vec<PlayerId> = (0..players)
        .map(|k| PlayerId((caster.0 + k) % players))
        .collect();
    let others = order[1..].to_vec();
    let first_opp = others[0];

    let mut creatures = vec![add_creature(
        &mut scenario,
        "Craw Wurm",
        "Wurm",
        6,
        4,
        caster,
        caster,
    )];
    creatures.push(add_creature(
        &mut scenario,
        "Hill Giant",
        "Giant",
        3,
        3,
        first_opp,
        first_opp,
    ));
    creatures.push(add_creature(
        &mut scenario,
        "Grizzly Bears",
        "Bear",
        2,
        2,
        first_opp,
        first_opp,
    ));
    if let Some(second) = others.get(1) {
        creatures.push(add_creature(
            &mut scenario,
            "Pillarfield Ox",
            "Ox",
            2,
            4,
            *second,
            *second,
        ));
    }
    if let Some(third) = others.get(2) {
        creatures.push(add_creature(
            &mut scenario,
            "Runeclaw Bear",
            "Bear",
            2,
            2,
            *third,
            *third,
        ));
    }
    creatures.push(add_creature(
        &mut scenario,
        "Gnarled Mass",
        "Spirit",
        3,
        3,
        caster,
        first_opp,
    ));
    creatures.push(add_creature(
        &mut scenario,
        "Trained Armodon",
        "Elephant",
        3,
        3,
        first_opp,
        caster,
    ));

    let hand_lands: [&[&str]; 4] = [
        &["Forest", "Island"],
        &["Forest", "Island", "Swamp", "Mountain"],
        &["Mountain", "Plains", "Forest"],
        &["Swamp"],
    ];
    let mut hands: Vec<Vec<ObjectId>> = vec![Vec::new(); players as usize];
    for (rank, player) in order.iter().enumerate() {
        for land in hand_lands[rank] {
            hands[player.0 as usize].push(add_hand_land(&mut scenario, *player, land));
        }
    }
    let swamps = add_swamps(&mut scenario, caster, 4);
    let spell = {
        let mut builder =
            scenario.add_spell_to_hand_from_oracle(caster, "Bite of the Black Rose", false, BITE);
        builder.with_mana_cost(printed_cost(3));
        builder.id()
    };
    let mut runner = scenario.build();
    // Turn state only: the scenario starts with P0 active; a second-seat caster is made the
    // active player holding priority, as it would be on its own turn.
    {
        let state = runner.state_mut();
        state.active_player = caster;
        state.priority_player = caster;
        state.waiting_for = WaitingFor::Priority { player: caster };
    }
    cast_paying_printed_cost(&mut runner, caster, spell, &swamps);
    Bite {
        runner,
        caster,
        spell,
        seats: order,
        creatures,
        hands,
    }
}

fn bite_vote(b: &mut Bite, ballots: &[&str]) {
    assert_eq!(ballots.len(), b.seats.len());
    for (seat, choice) in b.seats.clone().into_iter().zip(ballots) {
        ballot(&mut b.runner, seat, ["sickness", "psychosis"], choice);
    }
}

/// Sickness wins: every creature an opponent of the caster CONTROLS gets -2/-2 (the stolen Gnarled
/// Mass shrinks, the 2/2 dies and goes to its owner's graveyard; the caster's own creatures and the
/// Trained Armodon the caster controls are untouched), nobody discards.
fn assert_sickness_effect(b: &Bite) {
    for c in &b.creatures {
        let opponent_controls = c.controller != b.caster;
        let shrunk = (c.power - 2, c.toughness - 2);
        if !opponent_controls {
            assert_eq!(
                pt(&b.runner, c.id),
                (Some(c.power), Some(c.toughness)),
                "{} ({:?} controls it) is unaffected",
                c.name,
                c.controller
            );
            assert_eq!(zone_of(&b.runner, c.id), Zone::Battlefield, "{}", c.name);
        } else if shrunk.1 <= 0 {
            assert_eq!(zone_of(&b.runner, c.id), Zone::Graveyard, "{} dies", c.name);
            assert!(
                graveyard_of(&b.runner, c.owner).contains(&c.id),
                "{} is in its OWNER's graveyard",
                c.name
            );
        } else {
            assert_eq!(
                pt(&b.runner, c.id),
                (Some(shrunk.0), Some(shrunk.1)),
                "{} ({:?} controls it) gets -2/-2",
                c.name,
                c.controller
            );
        }
    }
    for (seat, hand) in b.hands.iter().enumerate() {
        for id in hand {
            assert_eq!(
                zone_of(&b.runner, *id),
                Zone::Hand,
                "seat {seat} keeps {id:?}"
            );
        }
    }
}

/// Three players, ballots P0 psychosis, P1 sickness, P2 sickness: sickness wins 2 to 1 although the
/// caster voted against it. Both opponents' creatures shrink (the stolen one too), the caster's do
/// not, nobody discards; the effect lasts through the end step and ends in the cleanup step.
#[test]
fn bite_sickness_wins_shrinks_opposing_creatures_and_expires() {
    let mut b = bite_board(3, P0);
    bite_vote(&mut b, &["psychosis", "sickness", "sickness"]);
    assert!(
        !matches!(
            b.runner.state().waiting_for,
            WaitingFor::DiscardChoice { .. }
        ),
        "sickness winning offers no discard"
    );
    assert_settled(&b.runner);
    assert_sickness_effect(&b);
    assert_eq!(
        zone_of(&b.runner, b.spell),
        Zone::Graveyard,
        "the sorcery goes to its owner's graveyard"
    );

    let turn = b.runner.state().turn_number;
    pass_to(&mut b.runner, Phase::End, turn);
    let giant = b
        .creatures
        .iter()
        .find(|c| c.name == "Hill Giant")
        .unwrap()
        .id;
    assert_eq!(
        pt(&b.runner, giant),
        (Some(1), Some(1)),
        "-2/-2 lasts through the end step"
    );
    pass_to(&mut b.runner, Phase::Upkeep, turn + 1);
    for c in &b.creatures {
        if zone_of(&b.runner, c.id) == Zone::Battlefield {
            assert_eq!(
                pt(&b.runner, c.id),
                (Some(c.power), Some(c.toughness)),
                "{} is back to its printed P/T after the turn ends",
                c.name
            );
        }
    }
    let dead: Vec<&str> = b
        .creatures
        .iter()
        .filter(|c| zone_of(&b.runner, c.id) == Zone::Graveyard)
        .map(|c| c.name)
        .collect();
    assert_eq!(
        dead,
        vec!["Grizzly Bears"],
        "only the 2/2 died; it does not come back"
    );
}

/// The caster is the second seat (P1 is active), so turn order starts at P1: P1, P2, P0.
/// P1 sickness, P2 sickness, P0 psychosis: sickness wins 2 to 1. The caster P1's creatures are
/// safe; P0's and P2's shrink.
#[test]
fn bite_cast_by_the_second_seat_votes_from_the_caster_and_spares_its_creatures() {
    let mut b = bite_board(3, P1);
    assert_eq!(b.seats, vec![P1, P2, P0], "turn order from the caster");
    bite_vote(&mut b, &["sickness", "sickness", "psychosis"]);
    assert!(!matches!(
        b.runner.state().waiting_for,
        WaitingFor::DiscardChoice { .. }
    ));
    assert_settled(&b.runner);
    assert_sickness_effect(&b);
}

// ───────────────────────────── Tyrant's Choice ─────────────────────────────

struct Tyrant {
    runner: GameRunner,
    /// Printed creatures; the stolen ones are the ownership guard.
    caster_own: ObjectId,
    /// Owned by P1, controlled by the caster: not P1's to sacrifice.
    stolen_by_caster: ObjectId,
    /// (seat, the creatures that seat controls).
    opponents: Vec<(PlayerId, Vec<ObjectId>)>,
    /// Owned by the caster, controlled by P1: P1 may sacrifice it, and it goes to the caster's graveyard.
    stolen_by_p1: ObjectId,
}

fn tyrant_board() -> Tyrant {
    let mut scenario = GameScenario::new_n_player(3, 23);
    scenario.at_phase(Phase::PreCombatMain);
    let caster_own = add_creature(&mut scenario, "Craw Wurm", "Wurm", 6, 4, P0, P0).id;
    let p1_own = add_creature(&mut scenario, "Grizzly Bears", "Bear", 2, 2, P1, P1).id;
    let stolen_by_p1 = add_creature(&mut scenario, "Gnarled Mass", "Spirit", 3, 3, P0, P1).id;
    let stolen_by_caster =
        add_creature(&mut scenario, "Trained Armodon", "Elephant", 3, 3, P1, P0).id;
    let p2_a = add_creature(&mut scenario, "Pillarfield Ox", "Ox", 2, 4, P2, P2).id;
    let p2_b = add_creature(&mut scenario, "Runeclaw Bear", "Bear", 2, 2, P2, P2).id;
    let swamps = add_swamps(&mut scenario, P0, 2);
    let spell = {
        let mut builder =
            scenario.add_spell_to_hand_from_oracle(P0, "Tyrant's Choice", false, TYRANTS_CHOICE);
        builder.with_mana_cost(printed_cost(1));
        builder.id()
    };
    let mut runner = scenario.build();
    cast_paying_printed_cost(&mut runner, P0, spell, &swamps);
    Tyrant {
        runner,
        caster_own,
        stolen_by_caster,
        opponents: vec![(P1, vec![p1_own, stolen_by_p1]), (P2, vec![p2_a, p2_b])],
        stolen_by_p1,
    }
}

fn tyrant_ballot(runner: &mut GameRunner, voter: PlayerId, choice: &str) {
    ballot(runner, voter, ["death", "torture"], choice);
}

/// Death wins 2 to 1 (P0 death, P1 death, P2 torture): BOTH opponents choose a creature they control to
/// sacrifice, in seat order, each from exactly the creatures they control (P1's offer includes the
/// creature it controls but does not own, and excludes the one it owns but does not control). P1 picks
/// the stolen creature, which goes to ITS OWNER's graveyard; P2 picks the second-listed one. The caster's
/// creatures and every life total are untouched.
#[test]
fn tyrants_choice_death_makes_each_opponent_sacrifice_a_creature_they_control() {
    let mut t = tyrant_board();
    tyrant_ballot(&mut t.runner, P0, "death");
    tyrant_ballot(&mut t.runner, P1, "death");
    tyrant_ballot(&mut t.runner, P2, "torture");

    let mut sacrificed = Vec::new();
    for (seat, controlled) in t.opponents.clone() {
        let offered = offered_cards(&t.runner, seat);
        assert_eq!(
            sorted(offered.clone()),
            sorted(controlled.clone()),
            "{seat:?} is offered exactly the creatures they control"
        );
        // Illegal answers: the caster's creature, the other opponent's creature, and the creature
        // this opponent owns but the caster controls.
        assert_rejects_unoffered(&mut t.runner, seat, t.caster_own, 1);
        assert_rejects_unoffered(&mut t.runner, seat, t.stolen_by_caster, 1);
        let bystander = t
            .opponents
            .iter()
            .find(|(other, _)| *other != seat)
            .map(|(_, ids)| ids[0])
            .unwrap();
        assert_rejects_unoffered(&mut t.runner, seat, bystander, 1);
        // The choice, not the offer order, decides: P1 sacrifices the stolen creature, P2 the
        // creature that is not first in its list.
        let pick = if seat == P1 {
            t.stolen_by_p1
        } else {
            controlled[1]
        };
        assert_ne!(pick, controlled[0], "reach: not the first-listed creature");
        t.runner
            .act(GameAction::SelectCards { cards: vec![pick] })
            .expect("sacrifice decision");
        sacrificed.push(pick);
        if sacrificed.len() < t.opponents.len() {
            assert_eq!(
                zone_of(&t.runner, pick),
                Zone::Battlefield,
                "an earlier seat's sacrifice is applied only after every opponent has chosen"
            );
        }
    }
    assert_settled(&t.runner);

    for (_, controlled) in &t.opponents {
        for id in controlled {
            let expected = if sacrificed.contains(id) {
                Zone::Graveyard
            } else {
                Zone::Battlefield
            };
            assert_eq!(zone_of(&t.runner, *id), expected, "{id:?}");
        }
    }
    assert!(
        graveyard_of(&t.runner, P0).contains(&t.stolen_by_p1),
        "the creature P1 sacrificed is in its owner P0's graveyard"
    );
    assert!(!graveyard_of(&t.runner, P1).contains(&t.stolen_by_p1));
    for id in [t.caster_own, t.stolen_by_caster] {
        assert_eq!(
            zone_of(&t.runner, id),
            Zone::Battlefield,
            "the caster's creatures are untouched"
        );
        assert_eq!(controller_of(&t.runner, id), P0);
    }
    for p in [P0, P1, P2] {
        assert_eq!(
            life(&t.runner, p),
            20,
            "{p:?} loses no life when death wins"
        );
    }
}

/// Grudge Keeper (Creature — Zombie Wizard, {1}{B}, 2/1), verbatim.
const GRUDGE_KEEPER: &str =
    "Whenever players finish voting, each opponent who voted for a choice you didn't vote for loses 2 life.";

struct TyrantObserver {
    runner: GameRunner,
    /// P1's "Whenever players finish voting" observer; it must stay on the battlefield.
    keeper: ObjectId,
    /// P1's other creature, the one P1 sacrifices.
    p1_other: ObjectId,
    /// P2's only creature, the one P2 sacrifices.
    p2_creature: ObjectId,
}

/// Three players, P0 casts Tyrant's Choice. P1 controls Grudge Keeper plus one other creature; P2
/// controls one creature. P0 and P2 vote death, P1 votes torture, so death wins and both opponents
/// must sacrifice a creature of their choice.
fn tyrant_observer_board() -> TyrantObserver {
    let mut scenario = GameScenario::new_n_player(3, 23);
    scenario.at_phase(Phase::PreCombatMain);
    let keeper = {
        let mut builder =
            scenario.add_creature_from_oracle(P1, "Grudge Keeper", 2, 1, GRUDGE_KEEPER);
        builder.with_subtypes(vec!["Zombie", "Wizard"]);
        builder.id()
    };
    let p1_other = add_creature(&mut scenario, "Grizzly Bears", "Bear", 2, 2, P1, P1).id;
    let p2_creature = add_creature(&mut scenario, "Pillarfield Ox", "Ox", 2, 4, P2, P2).id;
    let swamps = add_swamps(&mut scenario, P0, 2);
    let spell = {
        let mut builder =
            scenario.add_spell_to_hand_from_oracle(P0, "Tyrant's Choice", false, TYRANTS_CHOICE);
        builder.with_mana_cost(printed_cost(1));
        builder.id()
    };
    let mut runner = scenario.build();
    cast_paying_printed_cost(&mut runner, P0, spell, &swamps);
    TyrantObserver {
        runner,
        keeper,
        p1_other,
        p2_creature,
    }
}

/// The vote's own `VoteResolved` observation is parked while the winning tally pauses on its
/// sacrifice prompt and reaches the stack only once the action settles: Grudge Keeper's trigger
/// must survive the pause, not be lost with the unparked vote events. Only P1 is prompted; P2
/// controls a single creature, so its sacrifice is automatic and raises no prompt — P1's answer is
/// the pause's last input.
///
/// Grudge Keeper's body ("each opponent who voted for a choice you didn't vote for loses 2 life")
/// parses to `Effect::Unimplemented { name: "unbound_subject", .. }` at this head (see
/// `tests/fixtures/integration_cards/g.jsonl`, key `grudge keeper`), so the trigger reaches the
/// stack but resolves to nothing. Its life loss is therefore not asserted here; the reach below is
/// what the pause used to lose.
#[test]
fn tyrants_choice_vote_finished_trigger_waits_for_the_sacrifice_to_settle() {
    let mut t = tyrant_observer_board();
    tyrant_ballot(&mut t.runner, P0, "death");
    tyrant_ballot(&mut t.runner, P1, "torture");
    tyrant_ballot(&mut t.runner, P2, "death");

    // P1's sacrifice prompt is open; the vote's own events are parked, not on the stack.
    assert_eq!(
        sorted(offered_cards(&t.runner, P1)),
        sorted(vec![t.keeper, t.p1_other]),
        "P1 is offered exactly the creatures it controls"
    );
    assert!(
        t.runner.state().stack.is_empty(),
        "the pause skips the post-action scan: no trigger is on the stack yet"
    );

    // Keep the observer alive: sacrifice the other creature.
    t.runner
        .act(GameAction::SelectCards {
            cards: vec![t.p1_other],
        })
        .expect("P1 sacrifices the non-Keeper creature");
    // P1's answer is the pause's last input: P2's lone creature is sacrificed without a prompt,
    // so the resolution settles here.
    assert!(
        matches!(t.runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the vote settles to priority, got {:?}",
        t.runner.state().waiting_for
    );
    assert_eq!(
        zone_of(&t.runner, t.p1_other),
        Zone::Graveyard,
        "P1's chosen creature is sacrificed"
    );
    assert_eq!(
        zone_of(&t.runner, t.p2_creature),
        Zone::Graveyard,
        "P2's lone creature is sacrificed without a prompt"
    );
    assert_eq!(
        zone_of(&t.runner, t.keeper),
        Zone::Battlefield,
        "Grudge Keeper is the creature P1 keeps"
    );
    assert_eq!(
        t.runner.state().stack.len(),
        1,
        "exactly the Grudge Keeper trigger is on the stack"
    );
    assert_eq!(
        t.runner.state().stack[0].source_id,
        t.keeper,
        "the stack entry is Grudge Keeper's trigger"
    );

    t.runner.advance_until_stack_empty();
    assert!(
        t.runner.state().stack.is_empty(),
        "the trigger resolves off the stack"
    );
    assert!(
        matches!(t.runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the game returns to priority, got {:?}",
        t.runner.state().waiting_for
    );
}

/// Torture wins 2 to 1 (P0 and P1 torture, P2 death), so no sacrifice prompt opens: the
/// `VoteResolved` observation latched at the tally must still reach the stack exactly once when
/// the spell settles, and nobody is sacrificed.
#[test]
fn tyrants_choice_vote_finished_trigger_reaches_the_stack_without_a_pause() {
    let mut t = tyrant_observer_board();
    tyrant_ballot(&mut t.runner, P0, "torture");
    tyrant_ballot(&mut t.runner, P1, "torture");
    tyrant_ballot(&mut t.runner, P2, "death");

    assert!(
        matches!(t.runner.state().waiting_for, WaitingFor::Priority { .. }),
        "a torture win settles to priority, got {:?}",
        t.runner.state().waiting_for
    );
    assert_eq!(
        (
            life(&t.runner, P0),
            life(&t.runner, P1),
            life(&t.runner, P2)
        ),
        (20, 16, 16),
        "the torture branch ran"
    );
    for id in [t.keeper, t.p1_other, t.p2_creature] {
        assert_eq!(
            zone_of(&t.runner, id),
            Zone::Battlefield,
            "nobody sacrifices"
        );
    }
    assert_eq!(
        t.runner.state().stack.len(),
        1,
        "the Keeper trigger is on the stack exactly once"
    );
    assert_eq!(
        t.runner.state().stack[0].source_id,
        t.keeper,
        "the stack entry is Grudge Keeper's trigger"
    );
}

/// Kalitas, Traitor of Ghet (Creature — Vampire Warrior, 3/4), printed Oracle text, verbatim.
const KALITAS: &str = "Lifelink\nIf a nontoken creature an opponent controls would die, instead exile that card and create a 2/2 black Zombie creature token.\n{2}{B}, Sacrifice another Vampire or Zombie: Put two +1/+1 counters on Kalitas.";

/// Esix, Fractal Bloom (Legendary Creature — Fractal, 4/4), printed Oracle text, verbatim.
const ESIX: &str = "Flying\nThe first time you would create one or more tokens during each of your turns, you may instead choose a creature other than Esix and create that many tokens that are copies of that creature.";

/// The vote's own `VoteResolved` observation has to be latched while Grudge Keeper is still on the
/// battlefield. Here the winning death sacrifice exiles it through Kalitas, Traitor of Ghet and
/// then pauses on Esix, Fractal Bloom's optional token substitution: a scan that first runs after
/// the winning body has paused finds neither the exiled Keeper nor a departure event to look back
/// through, so the trigger would be lost. P0 controls Kalitas and Esix; P1 controls only Keeper and
/// P2 only Pillarfield Ox, so both sacrifices are mandatory and choiceless. P0 and P2 vote death,
/// P1 votes torture.
#[test]
fn tyrants_choice_vote_finished_trigger_survives_its_source_being_exiled_by_the_win() {
    let mut scenario = GameScenario::new_n_player(3, 23);
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = {
        let mut builder = scenario.add_creature(P0, "Kalitas, Traitor of Ghet", 3, 4);
        builder
            .with_subtypes(vec!["Vampire", "Warrior"])
            .from_oracle_text_with_keywords(&["Lifelink"], KALITAS);
        builder.id()
    };
    let esix = {
        let mut builder = scenario.add_creature(P0, "Esix, Fractal Bloom", 4, 4);
        builder
            .as_legendary()
            .with_subtypes(vec!["Fractal"])
            .from_oracle_text_with_keywords(&["Flying"], ESIX);
        builder.id()
    };
    let keeper = {
        let mut builder =
            scenario.add_creature_from_oracle(P1, "Grudge Keeper", 2, 1, GRUDGE_KEEPER);
        builder.with_subtypes(vec!["Zombie", "Wizard"]);
        builder.id()
    };
    let ox = add_creature(&mut scenario, "Pillarfield Ox", "Ox", 2, 4, P2, P2).id;
    let swamps = add_swamps(&mut scenario, P0, 2);
    let spell = {
        let mut builder =
            scenario.add_spell_to_hand_from_oracle(P0, "Tyrant's Choice", false, TYRANTS_CHOICE);
        builder.with_mana_cost(printed_cost(1));
        builder.id()
    };
    let mut runner = scenario.build();
    assert_eq!(
        runner.state().active_player,
        P0,
        "reach: P0 casts the sorcery on its own turn, so Esix's window is open"
    );
    cast_paying_printed_cost(&mut runner, P0, spell, &swamps);

    tyrant_ballot(&mut runner, P0, "death");
    tyrant_ballot(&mut runner, P1, "torture");
    tyrant_ballot(&mut runner, P2, "death");

    // The winning body has exiled the sacrificed Keeper through Kalitas and paused on Esix's
    // optional substitution before priority.
    match &runner.state().waiting_for {
        WaitingFor::ReplacementChoice { player, .. } => assert_eq!(
            *player, P0,
            "Esix's controller answers its own token substitution"
        ),
        other => panic!("expected Esix's replacement prompt, got {other:?}"),
    }
    assert!(
        runner.state().stack.is_empty(),
        "the vote trigger is queued, not on the stack, while the replacement prompt is open"
    );
    assert!(
        runner
            .state()
            .pending_player_scope_sacrifice_choice
            .is_some(),
        "reach: the winning sacrifice batch is still parked at the prompt"
    );
    assert_eq!(
        zone_of(&runner, keeper),
        Zone::Exile,
        "Kalitas exiled the sacrificed Keeper before Esix's prompt opened"
    );
    assert_eq!(zone_of(&runner, kalitas), Zone::Battlefield);
    assert_eq!(zone_of(&runner, esix), Zone::Battlefield);

    // Decline: the original Zombie tokens are created and the second sacrifice settles.
    runner
        .act(GameAction::ChooseReplacement { index: 1 })
        .expect("decline Esix's substitution");

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the sacrifice batch settles to priority, got {:?}",
        runner.state().waiting_for
    );
    assert!(
        runner
            .state()
            .pending_player_scope_sacrifice_choice
            .is_none(),
        "the sacrifice batch is complete"
    );
    assert_eq!(
        zone_of(&runner, ox),
        Zone::Exile,
        "Kalitas exiled the second sacrificed creature too"
    );
    assert_eq!(
        runner.state().stack.len(),
        1,
        "exactly one trigger is on the stack, so the latched occurrence is not collected twice"
    );
    assert_eq!(
        runner.state().stack[0].source_id,
        keeper,
        "the stack entry is the Keeper's vote-finished trigger, which no longer has a live source"
    );
}

/// Torture wins 2 to 1 (P0 torture, P1 torture, P2 death): each of the two opponents loses 4, the
/// caster loses nothing, and nobody sacrifices anything. This is the torture case of the
/// tally-prompt guard: a torture win leaves no sacrifice prompt pending.
#[test]
fn tyrants_choice_torture_costs_each_opponent_four_life() {
    let mut t = tyrant_board();
    tyrant_ballot(&mut t.runner, P0, "torture");
    tyrant_ballot(&mut t.runner, P1, "torture");
    tyrant_ballot(&mut t.runner, P2, "death");
    assert_settled(&t.runner);
    assert!(
        t.runner
            .state()
            .pending_player_scope_sacrifice_choice
            .is_none(),
        "a torture or tied win leaves no sacrifice prompt pending"
    );
    assert_eq!(
        (
            life(&t.runner, P0),
            life(&t.runner, P1),
            life(&t.runner, P2)
        ),
        (20, 16, 16)
    );
    for (_, controlled) in &t.opponents {
        for id in controlled {
            assert_eq!(zone_of(&t.runner, *id), Zone::Battlefield);
        }
    }
    for id in [t.caster_own, t.stolen_by_caster] {
        assert_eq!(zone_of(&t.runner, id), Zone::Battlefield);
    }
}

/// Four players, ballots P0 death, P1 torture, P2 death, P3 torture: the tie takes the torture
/// branch — each of the three opponents loses 4, the caster loses nothing, and nobody sacrifices
/// (the card's text: "or the vote is tied"). This is the tie case of the tally-prompt guard: a
/// tied win leaves no sacrifice prompt pending.
#[test]
fn tyrants_choice_tied_ballot_costs_each_opponent_four_life() {
    let mut scenario = GameScenario::new_n_player(4, 23);
    scenario.at_phase(Phase::PreCombatMain);
    let opponents = [
        (P1, "Grizzly Bears", "Bear", 2, 2),
        (P2, "Pillarfield Ox", "Ox", 2, 4),
        (P3, "Runeclaw Bear", "Bear", 2, 2),
    ];
    let mut creatures = Vec::new();
    for (owner, name, subtype, power, toughness) in opponents {
        creatures
            .push(add_creature(&mut scenario, name, subtype, power, toughness, owner, owner).id);
    }
    let swamps = add_swamps(&mut scenario, P0, 2);
    let spell = {
        let mut builder =
            scenario.add_spell_to_hand_from_oracle(P0, "Tyrant's Choice", false, TYRANTS_CHOICE);
        builder.with_mana_cost(printed_cost(1));
        builder.id()
    };
    let mut runner = scenario.build();
    cast_paying_printed_cost(&mut runner, P0, spell, &swamps);

    for (voter, choice) in [
        (P0, "death"),
        (P1, "torture"),
        (P2, "death"),
        (P3, "torture"),
    ] {
        tyrant_ballot(&mut runner, voter, choice);
    }
    assert_settled(&runner);
    assert!(
        runner
            .state()
            .pending_player_scope_sacrifice_choice
            .is_none(),
        "a torture or tied win leaves no sacrifice prompt pending"
    );
    assert_eq!(
        (
            life(&runner, P0),
            life(&runner, P1),
            life(&runner, P2),
            life(&runner, P3)
        ),
        (20, 16, 16, 16),
        "a tied ballot loses 4 life for each opponent and nothing for the caster"
    );
    for id in creatures {
        assert_eq!(
            zone_of(&runner, id),
            Zone::Battlefield,
            "{id:?} is not sacrificed when the vote is tied"
        );
    }
}

/// Darksteel Colossus (Artifact Creature — Golem, {11}, 11/11), current Oracle text, verbatim.
const DARKSTEEL_COLOSSUS: &str = "Trample, indestructible\nIf Darksteel Colossus would be put into a graveyard from anywhere, reveal Darksteel Colossus and shuffle it into its owner's library instead.";

/// Rest in Peace (Enchantment, {1}{W}), current Oracle text, verbatim.
const REST_IN_PEACE: &str = "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.";

/// CR 616.1 + CR 101.4: P2 controls exactly one creature — Darksteel Colossus (printed Artifact
/// Creature, {11}), owned by P0, which carries its own graveyard redirect — and P1 controls
/// exactly one other; Rest in Peace competes on P2's sacrifice and is the only redirect on P1's.
/// Both sacrifices are mandatory and choiceless (one creature each), so the deciding ballot (P2's
/// torture against P0's and P1's death) resolves straight into the ordering prompt: P2's Colossus
/// move has two applicable redirects and P1's has one. P2, the controller, orders the Colossus'
/// own redirect first, so it goes to its owner P0's library while P1's creature is exiled by Rest
/// in Peace.
#[test]
fn tyrants_choice_replacement_prompt_on_the_deciding_ballot_is_answered_before_priority() {
    let mut scenario = GameScenario::new_n_player(3, 23);
    scenario.at_phase(Phase::PreCombatMain);
    let colossus = {
        // P0 owns the Colossus, P2 controls it: the ordering choice is the controller's and the
        // redirected card goes to its OWNER's library.
        let mut builder = scenario.add_creature(P0, "Darksteel Colossus", 11, 11);
        // "Trample, indestructible" is one multi-keyword line: the scenario harness needs the
        // explicit keyword names to split it (scenario.rs `from_oracle_text_with_keywords`).
        builder
            .as_artifact_creature()
            .controlled_by(P2)
            .with_subtypes(vec!["Golem"])
            .with_mana_cost(ManaCost::generic(11))
            .from_oracle_text_with_keywords(&["Trample", "Indestructible"], DARKSTEEL_COLOSSUS);
        builder.id()
    };
    let p1_creature = add_creature(&mut scenario, "Pillarfield Ox", "Ox", 2, 4, P1, P1).id;
    scenario.add_enchantment_from_oracle(P0, "Rest in Peace", REST_IN_PEACE);
    let swamps = add_swamps(&mut scenario, P0, 2);
    let spell = {
        let mut builder =
            scenario.add_spell_to_hand_from_oracle(P0, "Tyrant's Choice", false, TYRANTS_CHOICE);
        builder.with_mana_cost(printed_cost(1));
        builder.id()
    };
    let mut runner = scenario.build();
    cast_paying_printed_cost(&mut runner, P0, spell, &swamps);

    tyrant_ballot(&mut runner, P0, "death");
    tyrant_ballot(&mut runner, P1, "death");
    tyrant_ballot(&mut runner, P2, "torture");

    // CR 616.1: the ordering choice belongs to the affected permanent's controller.
    let mut prompts = 0;
    while matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ) {
        assert!(prompts < 4, "the replacement prompts must settle");
        let (player, index) = match &runner.state().waiting_for {
            WaitingFor::ReplacementChoice {
                player, candidates, ..
            } => (
                *player,
                candidates
                    .iter()
                    .position(|candidate| candidate.source_id == colossus)
                    .expect("the Colossus' own redirect is a selectable ordering candidate"),
            ),
            other => panic!("guarded by the loop condition, got {other:?}"),
        };
        assert_eq!(player, P2, "P2 controls the Colossus");
        // CR 101.4 + CR 616.1: every announced sacrifice is consulted before any is delivered,
        // so neither creature has left the battlefield while the order is unresolved.
        assert_eq!(
            zone_of(&runner, colossus),
            Zone::Battlefield,
            "the prompt pauses delivery of the Colossus"
        );
        assert_eq!(
            zone_of(&runner, p1_creature),
            Zone::Battlefield,
            "the earlier seat's simultaneous sacrifice is delivered only after the order is \
             resolved"
        );
        runner
            .act(GameAction::ChooseReplacement { index })
            .expect("P2 puts the Colossus' own redirect first");
        prompts += 1;
    }

    assert_settled(&runner);
    assert_eq!(
        prompts, 1,
        "only the Colossus' two-way redirect is an ordering choice; Rest in Peace alone \
         applies to P1's creature without a prompt"
    );
    assert_eq!(
        zone_of(&runner, colossus),
        Zone::Library,
        "the Colossus' own redirect moves it to a library, not exile"
    );
    assert_eq!(owner_of(&runner, colossus), P0);
    assert!(
        runner.state().players[P0.0 as usize]
            .library
            .contains(&colossus),
        "the Colossus is in its owner P0's library"
    );
    assert!(
        !runner.state().players[P2.0 as usize]
            .library
            .contains(&colossus),
        "the Colossus is not in the controller P2's library"
    );
    assert_eq!(
        zone_of(&runner, p1_creature),
        Zone::Exile,
        "Rest in Peace exiles P1's sacrificed creature"
    );
    assert_eq!(owner_of(&runner, p1_creature), P1);
    assert!(
        graveyard_of(&runner, P1).is_empty() && graveyard_of(&runner, P2).is_empty(),
        "neither sacrifice reached a graveyard"
    );
}

// ───────────────────────────── Vote coverage witnesses ─────────────────────────────

#[test]
fn bite_of_the_black_rose_reports_scoped_discard_gap() {
    let card: AtomicCard = serde_json::from_value(serde_json::json!({
        "name": "Bite of the Black Rose",
        "manaCost": "{3}{B}",
        "manaValue": 4.0,
        "colors": ["B"],
        "colorIdentity": ["B"],
        "layout": "normal",
        "type": "Sorcery",
        "types": ["Sorcery"],
        "subtypes": [],
        "keywords": ["Will of the council"],
        "text": BITE,
        "identifiers": {},
    }))
    .unwrap();
    let mut face = build_oracle_face(&card, None);
    ConfirmedMisparses::committed().stamp_all([("bite of the black rose", &mut face)]);
    let gaps = card_face_gaps(&face);
    assert!(
        gaps.iter().any(|gap| gap == VOTE_BODY_SCOPED_DISCARD_GAP),
        "{gaps:?}"
    );
    assert!(gaps.iter().any(|gap| gap == "Misparse:other"), "{gaps:?}");
}

#[test]
fn tyrants_choice_reports_no_coverage_gap() {
    let card: AtomicCard = serde_json::from_value(serde_json::json!({
        "name": "Tyrant's Choice",
        "manaCost": "{1}{B}",
        "manaValue": 2.0,
        "colors": ["B"],
        "colorIdentity": ["B"],
        "layout": "normal",
        "type": "Sorcery",
        "types": ["Sorcery"],
        "subtypes": [],
        "keywords": ["Will of the council"],
        "text": TYRANTS_CHOICE,
        "identifiers": {},
    }))
    .unwrap();
    let mut face = build_oracle_face(&card, None);
    ConfirmedMisparses::committed().stamp_all([("tyrant's choice", &mut face)]);
    let gaps = card_face_gaps(&face);
    assert!(gaps.is_empty(), "{gaps:?}");
}

// ───────────────────────────── Magister of Worth ─────────────────────────────

/// Magister of Worth (Creature — Angel, {4}{W}{B}, 4/4, Flying), verbatim.
const MAGISTER_OF_WORTH: &str = "Flying\nWill of the council — When this creature enters, starting with you, each player votes for grace or condemnation. If grace gets more votes, each player returns each creature card from their graveyard to the battlefield. If condemnation gets more votes or the vote is tied, destroy all creatures other than this creature.";

#[test]
fn magister_of_worth_reports_batch_entry_gap() {
    let card: AtomicCard = serde_json::from_value(serde_json::json!({
        "name": "Magister of Worth",
        "manaCost": "{4}{W}{B}",
        "manaValue": 6.0,
        "colors": ["W", "B"],
        "colorIdentity": ["W", "B"],
        "power": "4",
        "toughness": "4",
        "layout": "normal",
        "type": "Creature — Angel",
        "types": ["Creature"],
        "subtypes": ["Angel"],
        "keywords": ["Flying", "Will of the council"],
        "text": MAGISTER_OF_WORTH,
        "identifiers": {},
    }))
    .unwrap();
    let mut face = build_oracle_face(&card, None);
    ConfirmedMisparses::committed().stamp_all([("magister of worth", &mut face)]);
    let gaps = card_face_gaps(&face);
    assert!(
        gaps.iter().any(|gap| gap == VOTE_BODY_BATCH_ENTRY_GAP),
        "{gaps:?}"
    );
    assert!(gaps.iter().any(|gap| gap == "Misparse:other"), "{gaps:?}");
}

struct Magister {
    runner: GameRunner,
    magister: ObjectId,
    lands: Vec<ObjectId>,
    p0_grave: ObjectId,
    p1_grave: ObjectId,
    p0_bear: ObjectId,
    p1_ox: ObjectId,
}

/// P0 casts the printed Magister of Worth, paying {4}{W}{B} from one Plains and five Swamps, and
/// stops at P0's vote prompt of the real enters trigger. Each player has a creature card in their
/// graveyard and a creature on the battlefield.
fn magister_at_first_prompt() -> Magister {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let p0_grave = scenario
        .add_creature_to_graveyard(P0, "Grizzly Bears", 2, 2)
        .id();
    let p1_grave = scenario
        .add_creature_to_graveyard(P1, "Hill Giant", 3, 3)
        .id();
    let p0_bear = scenario.add_creature(P0, "Runeclaw Bear", 2, 2).id();
    let p1_ox = scenario.add_creature(P1, "Pillarfield Ox", 2, 4).id();
    let mut lands = vec![scenario.add_basic_land(P0, ManaColor::White)];
    lands.extend((0..5).map(|_| scenario.add_basic_land(P0, ManaColor::Black)));
    let mut builder = scenario.add_creature_to_hand(P0, "Magister of Worth", 4, 4);
    builder
        .with_subtypes(vec!["Angel"])
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::White, ManaCostShard::Black],
            generic: 4,
        })
        .from_oracle_text_with_keywords(&["Flying", "Will of the council"], MAGISTER_OF_WORTH);
    let magister = builder.id();
    let mut runner = scenario.build();
    let outcome = runner.cast(magister).resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::VoteChoice { player, .. } if *player == P0),
        "reach: the enters trigger opens P0's vote prompt, got {:?}",
        outcome.final_waiting_for()
    );
    for land in &lands {
        assert!(
            runner.state().objects[land].tapped,
            "the printed cost is paid by tapping {land:?}"
        );
    }
    assert_eq!(
        runner.state().players[P0.0 as usize].mana_pool.total(),
        0,
        "exactly the printed cost was paid"
    );
    Magister {
        runner,
        magister,
        lands,
        p0_grave,
        p1_grave,
        p0_bear,
        p1_ox,
    }
}

fn magister_vote(b: &mut Magister, p0: &str, p1: &str) {
    ballot(&mut b.runner, P0, ["grace", "condemnation"], p0);
    ballot(&mut b.runner, P1, ["grace", "condemnation"], p1);
    assert_settled(&b.runner);
    assert_eq!(b.lands.len(), 6);
    assert_eq!(zone_of(&b.runner, b.magister), Zone::Battlefield);
}

/// One vote each ties and destroys every other creature. The source has not changed zones.
#[test]
fn magister_of_worth_tie_destroys_all_other_creatures() {
    let mut b = magister_at_first_prompt();
    magister_vote(&mut b, "grace", "condemnation");
    for id in [b.p0_bear, b.p1_ox] {
        assert_eq!(zone_of(&b.runner, id), Zone::Graveyard, "{id:?}");
    }
    // The tie takes the condemnation branch, never grace's graveyard return.
    for id in [b.p0_grave, b.p1_grave] {
        assert_eq!(zone_of(&b.runner, id), Zone::Graveyard, "{id:?}");
    }
}

/// Two condemnation votes resolve the same as the tie on the unchanged source.
#[test]
fn magister_of_worth_condemnation_wins_destroys_all_other_creatures() {
    let mut b = magister_at_first_prompt();
    magister_vote(&mut b, "condemnation", "condemnation");
    for id in [b.p0_bear, b.p1_ox] {
        assert_eq!(zone_of(&b.runner, id), Zone::Graveyard, "{id:?}");
    }
}
