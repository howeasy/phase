//! Coverage gaps for vote bodies whose per-player actions are not one simultaneous action.
//!
//! Sail into the West's bodies ("each player returns up to two cards from their graveyard", "each player
//! may discard their hand and draw seven cards") have every player decide, and the printed rulings
//! (2023-06-16) have a later player decide without seeing the effects of an earlier one. The engine's
//! per-player driver applies each seat's cards before the next seat chooses, so those bodies are not
//! supported (CR 101.4 orders simultaneous choices; CR 608.2d). The gap is typed (`VOTE_BODY_SEAT_ORDER_GAP`) and general: it is read from the
//! shape of the vote's body (`effects::player_scope_applies_before_later_decisions`), never from a name.
//!
//! Magister of Worth's grace body needs no decision, but its graveyard returns should be one
//! simultaneous entry event. It reports `VOTE_BODY_BATCH_ENTRY_GAP` instead.
//!
//! Bite of the Black Rose's psychosis body ("each opponent discards two cards") is collected by the
//! scoped-discard coordinator, but delivery lets a later player's replacement discard choice (CR
//! 616.1) pause after earlier discards have landed, where CR 101.4 and CR 608.2e/608.2f want one
//! simultaneous action. It reports `VOTE_BODY_SCOPED_DISCARD_GAP` (ticket 361).
//!
//! The matrix uses printed type lines and verbatim Oracle text from MTGJSON 5.3.0+20261119.
//! The faces carry no confirmed-misparse metadata, so the gaps must come from the parsed bodies.

use engine::game::coverage::{
    card_face_gaps, VOTE_BODY_BATCH_ENTRY_GAP, VOTE_BODY_SCOPED_DISCARD_GAP,
    VOTE_BODY_SEAT_ORDER_GAP,
};
use engine::parser::parse_oracle_text;
use engine::types::ability::{AbilityDefinition, Effect};
use engine::types::card::CardFace;
use engine::types::card_type::{CardType, CoreType, Supertype};

struct Row {
    name: &'static str,
    oracle: &'static str,
    types: &'static [&'static str],
    supertypes: &'static [&'static str],
    subtypes: &'static [&'static str],
    keywords: &'static [&'static str],
}

fn owned(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| (*s).to_string()).collect()
}

fn parsed_face(row: &Row) -> CardFace {
    let parsed = parse_oracle_text(
        row.oracle,
        row.name,
        &owned(row.keywords),
        &owned(row.types),
        &owned(row.subtypes),
    );
    let mut keywords: Vec<engine::types::keywords::Keyword> = row
        .keywords
        .iter()
        .filter_map(|s| s.parse::<engine::types::keywords::Keyword>().ok())
        .filter(|k| !matches!(k, engine::types::keywords::Keyword::Unknown(_)))
        .collect();
    engine::database::synthesis::merge_extracted_keywords(&mut keywords, parsed.extracted_keywords);
    CardFace {
        name: row.name.to_string(),
        card_type: CardType {
            supertypes: row
                .supertypes
                .iter()
                .map(|t| t.parse::<Supertype>().expect("supertype"))
                .collect(),
            core_types: row
                .types
                .iter()
                .map(|t| t.parse::<CoreType>().expect("core type"))
                .collect(),
            subtypes: owned(row.subtypes),
        },
        oracle_text: Some(row.oracle.to_string()),
        keywords,
        abilities: parsed.abilities,
        triggers: parsed.triggers,
        static_abilities: parsed.statics,
        replacements: parsed.replacements,
        additional_cost: parsed.additional_cost,
        parse_warnings: parsed.parse_warnings,
        ..Default::default()
    }
}

fn holds_vote(node: &AbilityDefinition) -> bool {
    matches!(node.effect.as_ref(), Effect::Vote { .. })
        || node.sub_ability.as_deref().is_some_and(holds_vote)
        || node.else_ability.as_deref().is_some_and(holds_vote)
}

fn face_holds_vote(face: &CardFace) -> bool {
    face.abilities.iter().any(holds_vote)
        || face
            .triggers
            .iter()
            .filter_map(|trigger| trigger.execute.as_deref())
            .any(holds_vote)
}

/// The three unsupported votes and the supported votes used to distinguish their body shapes.
const ROWS: &[Row] = &[
    Row {
        name: BITE,
        oracle: "Will of the council — Starting with you, each player votes for sickness or psychosis. If sickness gets more votes, creatures your opponents control get -2/-2 until end of turn. If psychosis gets more votes or the vote is tied, each opponent discards two cards.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the council"],
    },
    Row {
        name: MAGISTER,
        oracle: "Flying\nWill of the council — When this creature enters, starting with you, each player votes for grace or condemnation. If grace gets more votes, each player returns each creature card from their graveyard to the battlefield. If condemnation gets more votes or the vote is tied, destroy all creatures other than this creature.",
        types: &["Creature"],
        supertypes: &[],
        subtypes: &["Angel"],
        keywords: &["Flying", "Will of the council"],
    },
    Row {
        name: "Path of the Animist",
        oracle: "Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.\nWill of the Planeswalkers — Starting with you, each player votes for planeswalk or chaos. If planeswalk gets more votes, planeswalk. If chaos gets more votes or the vote is tied, chaos ensues.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the Planeswalkers"],
    },
    Row {
        name: "Path of the Enigma",
        oracle: "Target player draws four cards.\nWill of the Planeswalkers — Starting with you, each player votes for planeswalk or chaos. If planeswalk gets more votes, planeswalk. If chaos gets more votes or the vote is tied, chaos ensues.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the Planeswalkers"],
    },
    Row {
        name: "Path of the Ghosthunter",
        oracle: "Create X 1/1 white Spirit creature tokens with flying.\nWill of the Planeswalkers — Starting with you, each player votes for planeswalk or chaos. If planeswalk gets more votes, planeswalk. If chaos gets more votes or the vote is tied, chaos ensues.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the Planeswalkers"],
    },
    Row {
        name: "Path of the Pyromancer",
        oracle: "Discard all the cards in your hand. Add {R} for each card discarded this way, then draw that many cards plus one.\nWill of the Planeswalkers — Starting with you, each player votes for planeswalk or chaos. If planeswalk gets more votes, planeswalk. If chaos gets more votes or the vote is tied, chaos ensues.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the Planeswalkers"],
    },
    Row {
        name: "Path of the Schemer",
        oracle: "Each player mills two cards. Then you put a creature card from a graveyard onto the battlefield under your control. It's an artifact in addition to its other types.\nWill of the Planeswalkers — Starting with you, each player votes for planeswalk or chaos. If planeswalk gets more votes, planeswalk. If chaos gets more votes or the vote is tied, chaos ensues.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Mill", "Will of the Planeswalkers"],
    },
    Row {
        name: "Plea for Power",
        oracle: "Will of the council — Starting with you, each player votes for time or knowledge. If time gets more votes, take an extra turn after this one. If knowledge gets more votes or the vote is tied, draw three cards.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the council"],
    },
    Row {
        name: SAIL,
        oracle: "Will of the council — Starting with you, each player votes for return or embark. If return gets more votes, each player returns up to two cards from their graveyard to their hand, then you exile Sail into the West. If embark gets more votes or the vote is tied, each player may discard their hand and draw seven cards.",
        types: &["Instant"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the council"],
    },
    Row {
        name: "Tyrant's Choice",
        oracle: "Will of the council — Starting with you, each player votes for death or torture. If death gets more votes, each opponent sacrifices a creature of their choice. If torture gets more votes or the vote is tied, each opponent loses 4 life.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the council"],
    },
    Row {
        name: "Capital Punishment",
        oracle: "Council's dilemma — Starting with you, each player votes for death or taxes. Each opponent sacrifices a creature of their choice for each death vote and discards a card for each taxes vote.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Council's dilemma"],
    },
    Row {
        name: "Coercive Portal",
        oracle: "Will of the council — At the beginning of your upkeep, starting with you, each player votes for carnage or homage. If carnage gets more votes, sacrifice this artifact and destroy all nonland permanents. If homage gets more votes or the vote is tied, draw a card.",
        types: &["Artifact"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the council"],
    },
    Row {
        name: "Council Guardian",
        oracle: "Will of the council — When this creature enters, starting with you, each player votes for blue, black, red, or green. This creature gains protection from each color with the most votes or tied for most votes.",
        types: &["Creature"],
        supertypes: &[],
        subtypes: &["Giant", "Soldier"],
        keywords: &["Will of the council"],
    },
    Row {
        name: "Council's Judgment",
        oracle: "Will of the council — Starting with you, each player votes for a nonland permanent you don't control. Exile each permanent with the most votes or tied for most votes.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Will of the council"],
    },
    Row {
        name: "Emissary Green",
        oracle: "Whenever Emissary Green attacks, starting with you, each player votes for profit or security. You create a number of Treasure tokens equal to twice the number of profit votes. Put a number of +1/+1 counters on each creature you control equal to the number of security votes.",
        types: &["Creature"],
        supertypes: &["Legendary"],
        subtypes: &["Human", "Advisor"],
        keywords: &["Treasure"],
    },
    Row {
        name: "Orchard Elemental",
        oracle: "Council's dilemma — When this creature enters, starting with you, each player votes for sprout or harvest. Put two +1/+1 counters on this creature for each sprout vote. You gain 3 life for each harvest vote.",
        types: &["Creature"],
        supertypes: &[],
        subtypes: &["Elemental"],
        keywords: &["Council's dilemma"],
    },
    Row {
        name: "Truth or Consequences",
        oracle: "Secret council — Each player secretly votes for truth or consequences, then those votes are revealed. You draw cards equal to the number of truth votes. Then choose an opponent at random. Truth or Consequences deals 3 damage to that player for each consequences vote.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &["Secret council"],
    },
];

const BITE: &str = "Bite of the Black Rose";
const MAGISTER: &str = "Magister of Worth";
const SAIL: &str = "Sail into the West";

/// Bite, Magister and Sail report distinct typed gaps; the other fourteen votes report no gap.
#[test]
fn only_bite_magister_and_sail_report_vote_body_gaps() {
    let mut red = Vec::new();
    for row in ROWS {
        let face = parsed_face(row);
        assert!(
            face_holds_vote(&face),
            "{} parses without an Effect::Vote",
            row.name
        );
        let gaps = card_face_gaps(&face);
        let expected: &[&str] = match row.name {
            BITE => &[VOTE_BODY_SCOPED_DISCARD_GAP],
            SAIL => &[VOTE_BODY_SEAT_ORDER_GAP],
            MAGISTER => &[VOTE_BODY_BATCH_ENTRY_GAP],
            _ => &[],
        };
        let vote_gaps: Vec<&str> = gaps
            .iter()
            .map(String::as_str)
            .filter(|gap| {
                [
                    VOTE_BODY_SCOPED_DISCARD_GAP,
                    VOTE_BODY_SEAT_ORDER_GAP,
                    VOTE_BODY_BATCH_ENTRY_GAP,
                ]
                .contains(gap)
            })
            .collect();
        assert_eq!(vote_gaps.as_slice(), expected, "{}", row.name);
        if !vote_gaps.is_empty() {
            red.push(row.name);
        }
    }
    assert_eq!(
        red,
        vec![BITE, MAGISTER, SAIL],
        "reach: exactly three votes are red"
    );
}

/// The seat-order gap classifier covers top-votes tallies only. Per-vote tallies keep their dispatch as
/// on main, so Virtus's Maneuver (Battlebond friend-or-foe, a `PerVote` vote that was supported before
/// this change) stays supported. This test checks the gap list only; it says nothing about how the
/// resolver orders its decisions. Found by the whole-pool coverage diff, which listed it as newly
/// unsupported.
#[test]
fn a_per_vote_friend_or_foe_body_is_not_in_the_gap() {
    let virtus = Row {
        name: "Virtus's Maneuver",
        oracle: "For each player, choose friend or foe. Each friend returns a creature card from their graveyard to their hand. Each foe sacrifices a creature of their choice.",
        types: &["Sorcery"],
        supertypes: &[],
        subtypes: &[],
        keywords: &[],
    };
    assert_eq!(card_face_gaps(&parsed_face(&virtus)), Vec::<String>::new());
}
