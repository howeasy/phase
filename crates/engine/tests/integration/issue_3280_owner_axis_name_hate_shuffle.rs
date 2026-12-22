//! Regression for #3280 (partial): owner-axis mandatory "all cards" name-hate must
//! exile every same-name copy from the parent target's owner's graveyard, hand,
//! and library, then shuffle that player's library.
//!
//! The printed cards at the end pin the pooled searches of another player's
//! zones: Eradicate takes all of them, Surgical Extraction any number, none
//! included.
//!
//! https://github.com/phase-rs/phase/issues/3280

use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::events::{GameEvent, PlayerActionKind};
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaCost, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const OWNER_AXIS_ALL_CARDS_NAME_HATE_ORACLE: &str = "Choose target card in a graveyard. Search its owner's graveyard, hand, and library for all cards with the same name as that card and exile them. Then that player shuffles.";

fn floating_mana(n: usize, ty: ManaType) -> Vec<ManaUnit> {
    (0..n)
        .map(|_| ManaUnit::new(ty, ObjectId(0), false, vec![]))
        .collect()
}

#[test]
fn owner_axis_name_hate_exiles_all_same_name_cards_and_shuffles_owner_library() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);

    let target_bolt = scenario
        .add_spell_to_graveyard(P1, "Lightning Bolt", true)
        .id();
    let other_bolt_gy = scenario
        .add_spell_to_graveyard(P1, "Lightning Bolt", true)
        .id();
    let bolt_hand = scenario.add_spell_to_hand(P1, "Lightning Bolt", true).id();
    let filler_lib = scenario
        .add_spell_to_library_top(P1, "Counterspell", true)
        .id();
    let bolt_lib = scenario
        .add_spell_to_library_top(P1, "Lightning Bolt", true)
        .id();
    let counterspell_gy = scenario
        .add_spell_to_graveyard(P1, "Counterspell", true)
        .id();

    let spell = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Owner-Axis Name Hate",
            true,
            OWNER_AXIS_ALL_CARDS_NAME_HATE_ORACLE,
        )
        .id();
    scenario.with_mana_pool(P0, floating_mana(1, ManaType::Black));

    let mut runner = scenario.build();
    let lib_before = runner.state().players[1].library.len();
    let outcome = runner.cast(spell).target_objects(&[target_bolt]).resolve();

    for &id in &[target_bolt, other_bolt_gy, bolt_hand, bolt_lib] {
        outcome.assert_zone(&[id], Zone::Exile);
    }
    outcome.assert_zone(&[counterspell_gy], Zone::Graveyard);
    outcome.assert_zone(&[filler_lib], Zone::Library);
    assert_eq!(
        runner.state().players[1].graveyard,
        vec![counterspell_gy].into(),
        "only non-matching graveyard cards may remain after same-name exile"
    );
    assert_eq!(
        runner.state().players[1].library.len(),
        lib_before - 1,
        "matching library cards must be exiled before shuffle; non-matching cards remain"
    );
}

/// Verbatim Oracle text (Eradicate).
const ERADICATE: &str = "Exile target nonblack creature. Search its controller's graveyard, hand, and library for all cards with the same name as that creature and exile them. Then that player shuffles.";
/// Verbatim Oracle text (Surgical Extraction).
const SURGICAL_EXTRACTION: &str = "({B/P} can be paid with either {B} or 2 life.)\nChoose target card in a graveyard other than a basic land card. Search its owner's graveyard, hand, and library for any number of cards with the same name as that card and exile them. Then that player shuffles.";
const P2: PlayerId = PlayerId(2);

/// Three players, each with a Grizzly Bears in the graveyard, hand and library and a Counterspell in the
/// library, P1 with one more Bears on the battlefield, and `text` castable by P0 for free. `copies[seat]` lists
/// graveyard, hand, library.
fn name_hate_board(
    name: &str,
    instant: bool,
    text: &str,
) -> (GameRunner, ObjectId, ObjectId, [[ObjectId; 3]; 3]) {
    const BEARS: &str = "Grizzly Bears";
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let copies = [P0, P1, P2].map(|seat| {
        scenario.add_card_to_library_top(seat, "Counterspell");
        [
            scenario.add_creature_to_graveyard(seat, BEARS, 2, 2).id(),
            scenario.add_creature_to_hand(seat, BEARS, 2, 2).id(),
            scenario.add_creature_to_library_top(seat, BEARS, 2, 2).id(),
        ]
    });
    let in_play = scenario.add_creature(P1, BEARS, 2, 2).id();
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, name, instant, text)
        .with_mana_cost(ManaCost::zero())
        .id();
    (scenario.build(), spell, in_play, copies)
}

/// Only `searched` shuffled, once, and only that player's `exiled` Bears left their zones.
fn assert_only_searched_player_affected(
    runner: &GameRunner,
    events: &[GameEvent],
    copies: &[[ObjectId; 3]; 3],
    searched: PlayerId,
    exiled: &[ObjectId],
) {
    for (seat, cards) in [P0, P1, P2].into_iter().zip(copies) {
        let shuffles = events
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    GameEvent::PlayerPerformedAction {
                        player_id,
                        action: PlayerActionKind::ShuffledLibrary,
                        ..
                    } if *player_id == seat
                )
            })
            .count();
        assert_eq!(shuffles, usize::from(seat == searched), "{seat:?}");
        for (card, home) in cards
            .iter()
            .zip([Zone::Graveyard, Zone::Hand, Zone::Library])
        {
            let expected = if exiled.contains(card) {
                Zone::Exile
            } else {
                home
            };
            assert_eq!(runner.state().objects[card].zone, expected, "{seat:?}");
        }
    }
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert!(runner.state().stack.is_empty());
}

/// CR 701.23a: Eradicate exiles its target, takes every card of that name out of all three of its controller's
/// zones and shuffles that player's library. Nothing is chosen, no zones are elected, and nobody else is searched.
#[test]
fn eradicate_exiles_every_namesake_of_its_targets_controller_only() {
    let (mut runner, spell, in_play, copies) = name_hate_board("Eradicate", false, ERADICATE);
    let events = runner
        .cast(spell)
        .target_object(in_play)
        .resolve()
        .events()
        .to_vec();
    assert_eq!(runner.state().objects[&in_play].zone, Zone::Exile);
    assert_only_searched_player_affected(&runner, &events, &copies, P1, &copies[1]);
}

/// CR 107.1c + CR 701.23a: Surgical Extraction takes any number, none included, although one copy lies in a
/// public zone, and its target's owner shuffles.
#[test]
fn surgical_extraction_finds_any_number_and_its_targets_owner_shuffles() {
    for found in [0usize, 1, 3] {
        let (mut runner, spell, in_play, copies) =
            name_hate_board("Surgical Extraction", true, SURGICAL_EXTRACTION);
        let mut events = runner
            .cast(spell)
            .target_object(copies[1][0])
            .resolve()
            .events()
            .to_vec();
        let WaitingFor::SearchChoice { cards, .. } = &runner.state().waiting_for else {
            panic!(
                "expected SearchChoice, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(cards.len(), 3);
        assert!(copies[1].iter().all(|id| cards.contains(id)));
        let exiled = &copies[1][..found];
        events.extend(
            runner
                .act(GameAction::SelectCards {
                    cards: exiled.to_vec(),
                })
                .expect("any number is legal")
                .events,
        );
        assert_only_searched_player_affected(&runner, &events, &copies, P1, exiled);
        assert_eq!(runner.state().objects[&in_play].zone, Zone::Battlefield);
    }
}
