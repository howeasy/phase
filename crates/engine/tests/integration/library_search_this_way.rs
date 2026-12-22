//! CR 701.23a + CR 701.24a + CR 608.2c: "If you search your library this way, shuffle."
//!
//! The 37 cards of the class search a zone set that includes the library ("your library and/or
//! graveyard", "your graveyard, hand, and/or library", ...) and then shuffle only if the library
//! was searched. Two cards outside that class (Chandra's Firemaw and Elspeth's Devotee) share the
//! identical chain and keep their shuffle when the library is searched. A `CantSearchLibrary`
//! effect (printed Mindlock Orb) leaves a graveyard find without a library search, so no shuffle.
//! Every ability-bearing card is built from its verbatim MTGJSON Oracle text and driven through the
//! production cast / activate / trigger path; the found card is a real printed card loaded from the
//! card database by name, a textless filler, the printed Rune of Sustenance where the found card's
//! own text matters, or the synthetic `FICTIONAL_CHOICE_AURA` where no printed card's text parses.
//! CR 608.2d: the searcher announces which of the listed zones to search while the effect is being
//! applied. Every member is driven through that election: with the library left out nothing shuffles,
//! although the library could have been searched. The second half of the file drives whole printed
//! cards through the election, the empty find it makes possible (CR 701.23b), departures, hidden
//! information and saved games.
//!
//! Dark Supplicant's row proves its own search and placement; Scion of Darkness, the card it finds,
//! keeps its own `confirmed-misparses.toml` row. Arachnus Spinner is exercised, not claimed.
//! Mishra is not claimed: its trigger has no target for "that spell" to name, so its search finds nothing.
//!
//! Gideon's Resolve, Liberating Combustion and Chandra's Outburst are not claimed either: their
//! printed found planeswalkers (Gideon, Martial Paragon; Chandra, Pyrogenius; Chandra, Bold
//! Pyromancer) carry `Unimplemented` effects in the production card data, so their rows are omitted
//! rather than written against parser-gap cards.

use std::sync::Arc;

use engine::database::{CardDatabase, ComboTable};
use engine::game::combat::AttackTarget;
use engine::game::engine::apply;
use engine::game::game_object::AttachTarget;
use engine::game::object_reads::Reader;
use engine::game::replay::{ReplayError, ReplayPlayer};
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::turn_control::authorized_submitter_for_player;
use engine::game::visibility::filter_state_for_viewer;
use engine::game::zone_pipeline::{move_object_for_test, ZoneMoveRequest};
use engine::types::ability::{AbilityDefinition, AbilityKind, TargetRef};
use engine::types::actions::GameAction;
use engine::types::counter::CounterType;
use engine::types::events::{GameEvent, PlayerActionKind};
use engine::types::game_state::{
    CastPaymentMode, NamedChoicePurpose, NamedChoiceSourceBinding, PersistedGameState,
    PersistedRestoreFinalization, WaitingFor,
};
use engine::types::identifiers::{ObjectId, ObjectIncarnationRef};
use engine::types::keywords::Keyword;
use engine::types::mana::{ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::replay::ReplayLog;
use engine::types::zones::Zone;
use serde_json::Value;

use crate::support::{
    advance_until_stack_empty_and_collect_events, assert_complete, elect_search_zones,
    offered_search_zones, restore_with_card_data, save, shared_card_db,
};

#[derive(Clone, Copy)]
enum Kind {
    Creature(i32, i32),
    Artifact,
    Enchantment,
    Sorcery,
    Instant,
    Planeswalker(u32),
}

#[derive(Clone, Copy)]
enum Flow {
    Cast,
    PW1,
    Targets1,
    Targets2,
    TargetsFury,
    TargetsPlayer,
    TargetsTapped,
    Gate,
    Sanctum,
    LastLight,
}

#[derive(Clone, Copy)]
enum Found {
    /// A printed card loaded from the card database with its own text, types and cost.
    Named(&'static str),
    Filler {
        name: &'static str,
        artifact: bool,
        enchantment: bool,
        subtypes: &'static [&'static str],
        mv: u32,
    },
    /// The printed Rune of Sustenance, built from its own Oracle text. It is the
    /// only printed find: an Aura that can attach to the searching permanent.
    Printed,
    /// A card built from the given inline text: a printed card loaded by its own Oracle text, or a
    /// synthetic card where no printed card's text parses (`FICTIONAL_CHOICE_AURA`).
    Oracle {
        name: &'static str,
        oracle: &'static str,
        printed: PrintedFind,
        generic: u32,
        shards: &'static [ManaCostShard],
        subtypes: &'static [&'static str],
    },
}

/// The printed card type of a `Found::Oracle` find.
#[derive(Clone, Copy)]
enum PrintedFind {
    Creature(i32, i32),
    ArtifactCreature(i32, i32),
    Aura,
}

fn printed_cost(generic: u32, shards: &[ManaCostShard]) -> ManaCost {
    ManaCost::Cost {
        generic,
        shards: shards.to_vec(),
    }
}

#[derive(Clone, Copy)]
struct Spec {
    name: &'static str,
    oracle: &'static str,
    kind: Kind,
    subtypes: &'static [&'static str],
    legendary: bool,
    generic: u32,
    shards: &'static [ManaCostShard],
    flow: Flow,
    found: Found,
    variants: &'static [&'static str],
}

static SPECS: &[Spec] = &[
    Spec {
        name: "Ashiok's Forerunner",
        oracle: r####"Flash
When this creature enters, you may search your library and/or graveyard for a card named Ashiok, Sculptor of Fears, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 3),
        subtypes: &["Human", "Wizard"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Black],
        flow: Flow::Cast,
        found: Found::Named("Ashiok, Sculptor of Fears"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Niambi, Faithful Healer",
        oracle: r####"When Niambi enters, you may search your library and/or graveyard for a card named Teferi, Timebender, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(2, 2),
        subtypes: &["Human", "Cleric"],
        legendary: true,
        generic: 1,
        shards: &[ManaCostShard::White, ManaCostShard::Blue],
        flow: Flow::Cast,
        found: Found::Named("Teferi, Timebender"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Runed Crown",
        oracle: r####"When this Equipment enters, you may search your library, hand, and/or graveyard for a Rune card and put it onto the battlefield attached to this Equipment. If you search your library this way, shuffle.
Equipped creature gets +1/+1.
Equip {2}"####,
        kind: Kind::Artifact,
        subtypes: &["Equipment"],
        legendary: false,
        generic: 3,
        shards: &[],
        flow: Flow::Cast,
        found: Found::Printed,
        variants: &["G", "H", "L", "GM"],
    },
    Spec {
        name: "Sun-Blessed Mount",
        oracle: r####"When this creature enters, you may search your library and/or graveyard for a card named Huatli, Dinosaur Knight, reveal it, then put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(4, 4),
        subtypes: &["Dinosaur"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Red, ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Named("Huatli, Dinosaur Knight"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Vraska's Stoneglare",
        oracle: r####"Destroy target creature. You gain life equal to its toughness. You may search your library and/or graveyard for a card named Vraska, Regal Gorgon, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 4,
        shards: &[ManaCostShard::Black, ManaCostShard::Green],
        flow: Flow::Targets1,
        found: Found::Named("Vraska, Regal Gorgon"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Fang-Druid Summoner",
        oracle: r####"Reach
When this creature enters, you may search your library and/or graveyard for a creature card with no abilities, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(2, 4),
        subtypes: &["Ape", "Druid"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Green],
        flow: Flow::Cast,
        found: Found::Filler {
            name: "Vanilla Bear",
            artifact: false,
            enchantment: false,
            subtypes: &[],
            mv: 0,
        },
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Grand Master of Flowers",
        oracle: r####"As long as Grand Master of Flowers has seven or more loyalty counters on him, he's a 7/7 Dragon God creature with flying and indestructible.
[+1]: Target creature without first strike, double strike, or vigilance can't attack or block until your next turn.
[+1]: Search your library and/or graveyard for a card named Monk of the Open Hand, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Planeswalker(3),
        subtypes: &["Bahamut"],
        legendary: true,
        generic: 2,
        shards: &[ManaCostShard::White, ManaCostShard::White],
        flow: Flow::PW1,
        found: Found::Named("Monk of the Open Hand"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Visage of Bolas",
        oracle: r####"When this artifact enters, you may search your library and/or graveyard for a card named Nicol Bolas, the Deceiver, reveal it, and put it into your hand. If you search your library this way, shuffle.
{T}: Add {U}, {B}, or {R}."####,
        kind: Kind::Artifact,
        subtypes: &[],
        legendary: false,
        generic: 4,
        shards: &[],
        flow: Flow::Cast,
        found: Found::Named("Nicol Bolas, the Deceiver"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Liliana's Scorn",
        oracle: r####"Destroy target creature. You may search your library and/or graveyard for a card named Liliana, Death Mage, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Black, ManaCostShard::Black],
        flow: Flow::Targets1,
        found: Found::Named("Liliana, Death Mage"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Runeforge Champion",
        oracle: r####"When this creature enters, you may search your library and/or graveyard for a Rune card, reveal it, and put it into your hand. If you search your library this way, shuffle.
You may pay {1} rather than pay the mana cost for Rune spells you cast."####,
        kind: Kind::Creature(2, 3),
        subtypes: &["Dwarf", "Warrior"],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Printed,
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Oko's Hospitality",
        oracle: r####"Creatures you control have base power and toughness 3/3 until end of turn. You may search your library and/or graveyard for a card named Oko, the Trickster, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Instant,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Green, ManaCostShard::Blue],
        flow: Flow::Cast,
        found: Found::Named("Oko, the Trickster"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Sorin's Guide",
        oracle: r####"When this creature enters, you may search your library and/or graveyard for a card named Sorin, Vampire Lord, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(4, 2),
        subtypes: &["Vampire"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Black, ManaCostShard::Black],
        flow: Flow::Cast,
        found: Found::Named("Sorin, Vampire Lord"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Goldmane Griffin",
        oracle: r####"Flying, vigilance
When this creature enters, you may search your library and/or graveyard for a card named Ajani, Inspiring Leader, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 2),
        subtypes: &["Griffin"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::White, ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Named("Ajani, Inspiring Leader"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Domri's Nodorog",
        oracle: r####"Trample
When this creature enters, you may search your library and/or graveyard for a card named Domri, City Smasher, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(5, 2),
        subtypes: &["Beast"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Red, ManaCostShard::Green],
        flow: Flow::Cast,
        found: Found::Named("Domri, City Smasher"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Last Light of Durin's Day",
        oracle: r####"Whenever a Mountain you control enters, put a quest counter on this enchantment. If it has six or more quest counters on it, sacrifice it. If you do, search your hand and/or library for a Dragon card and put it onto the battlefield. If you search your library this way, shuffle.
Mountaincycling {2} ({2}, Discard this card: Search your library for a Mountain card, reveal it, put it into your hand, then shuffle.)"####,
        kind: Kind::Enchantment,
        subtypes: &[],
        legendary: false,
        generic: 1,
        shards: &[ManaCostShard::Red],
        flow: Flow::LastLight,
        found: Found::Filler {
            name: "Dragon Filler",
            artifact: false,
            enchantment: false,
            subtypes: &["Dragon"],
            mv: 0,
        },
        variants: &["H", "L", "HM"],
    },
    Spec {
        name: "Gate to the Afterlife",
        oracle: r####"Whenever a nontoken creature you control dies, you gain 1 life. Then you may draw a card. If you do, discard a card.
{2}, {T}, Sacrifice this artifact: Search your graveyard, hand, and/or library for a card named God-Pharaoh's Gift and put it onto the battlefield. If you search your library this way, shuffle. Activate only if there are six or more creature cards in your graveyard."####,
        kind: Kind::Artifact,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[],
        flow: Flow::Gate,
        found: Found::Named("God-Pharaoh's Gift"),
        variants: &["G", "H", "L", "GM"],
    },
    Spec {
        name: "Delivery Moogle",
        oracle: r####"Flying
When this creature enters, search your library and/or graveyard for an artifact card with mana value 2 or less, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 2),
        subtypes: &["Moogle"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Filler {
            name: "Cheap Artifact",
            artifact: true,
            enchantment: false,
            subtypes: &[],
            mv: 2,
        },
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Angrath's Fury",
        oracle: r####"Destroy target creature. Angrath's Fury deals 3 damage to target player or planeswalker. You may search your library and/or graveyard for a card named Angrath, Minotaur Pirate, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Black, ManaCostShard::Red],
        flow: Flow::TargetsFury,
        found: Found::Named("Angrath, Minotaur Pirate"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Sanctum of All",
        oracle: r####"At the beginning of your upkeep, you may search your library and/or graveyard for a Shrine card and put it onto the battlefield. If you search your library this way, shuffle.
If a triggered ability of another Shrine you control triggers while you control six or more Shrines, that ability triggers an additional time."####,
        kind: Kind::Enchantment,
        subtypes: &["Shrine"],
        legendary: true,
        generic: 0,
        shards: &[
            ManaCostShard::White,
            ManaCostShard::Blue,
            ManaCostShard::Black,
            ManaCostShard::Red,
            ManaCostShard::Green,
        ],
        flow: Flow::Sanctum,
        found: Found::Filler {
            name: "Shrine Filler",
            artifact: false,
            enchantment: true,
            subtypes: &["Shrine"],
            mv: 0,
        },
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Dovin's Dismissal",
        oracle: r####"Put up to one target tapped creature on top of its owner's library. You may search your library and/or graveyard for a card named Dovin, Architect of Law, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Instant,
        subtypes: &[],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::White, ManaCostShard::Blue],
        flow: Flow::TargetsTapped,
        found: Found::Named("Dovin, Architect of Law"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Gideon's Battle Cry",
        oracle: r####"Put a +1/+1 counter on each creature you control. You may search your library and/or graveyard for a card named Gideon, the Oathsworn, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::White, ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Named("Gideon, the Oathsworn"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Boonweaver Giant",
        oracle: r####"When this creature enters, you may search your graveyard, hand, and/or library for an Aura card and put it onto the battlefield attached to this creature. If you search your library this way, shuffle."####,
        kind: Kind::Creature(4, 4),
        subtypes: &["Giant", "Monk"],
        legendary: false,
        generic: 6,
        shards: &[ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Printed,
        variants: &["G", "H", "L", "GM"],
    },
    Spec {
        name: "Ethereal Elk",
        oracle: r####"Trample
When this creature enters, you may search your library and/or graveyard for a card named Vivien, Nature's Avenger, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 3),
        subtypes: &["Elk", "Spirit"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Green, ManaCostShard::Green],
        flow: Flow::Cast,
        found: Found::Named("Vivien, Nature's Avenger"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Rowan's Stalwarts",
        oracle: r####"When this creature enters, you may search your library and/or graveyard for a card named Rowan, Fearless Sparkmage, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(5, 2),
        subtypes: &["Human", "Knight"],
        legendary: false,
        generic: 4,
        shards: &[ManaCostShard::Red],
        flow: Flow::Cast,
        found: Found::Named("Rowan, Fearless Sparkmage"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Basri's Aegis",
        oracle: r####"Put a +1/+1 counter on each of up to two target creatures. You may search your library and/or graveyard for a card named Basri, Devoted Paladin, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::White, ManaCostShard::White],
        flow: Flow::Targets2,
        found: Found::Named("Basri, Devoted Paladin"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Grasping Current",
        oracle: r####"Return up to two target creatures to their owner's hand.
Search your library and/or graveyard for a card named Jace, Ingenious Mind-Mage, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 4,
        shards: &[ManaCostShard::Blue],
        flow: Flow::Targets2,
        found: Found::Named("Jace, Ingenious Mind-Mage"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Ral's Dispersal",
        oracle: r####"Return target creature to its owner's hand. You may search your library and/or graveyard for a card named Ral, Caller of Storms, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Instant,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Blue],
        flow: Flow::Targets1,
        found: Found::Named("Ral, Caller of Storms"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Vraska's Scorn",
        oracle: r####"Target opponent loses 4 life. You may search your library and/or graveyard for a card named Vraska, Scheming Gorgon, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::Black, ManaCostShard::Black],
        flow: Flow::TargetsPlayer,
        found: Found::Named("Vraska, Scheming Gorgon"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Tale of Momo",
        oracle: r####"This spell costs {2} less to cast if a creature left the battlefield under your control this turn.
Search your library and/or graveyard for an Ally creature card, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Filler {
            name: "Ally Filler",
            artifact: false,
            enchantment: false,
            subtypes: &["Ally"],
            mv: 0,
        },
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Garruk's Warsteed",
        oracle: r####"Vigilance
When this creature enters, you may search your library and/or graveyard for a card named Garruk, Savage Herald, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 5),
        subtypes: &["Rhino"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Green, ManaCostShard::Green],
        flow: Flow::Cast,
        found: Found::Named("Garruk, Savage Herald"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Tower Winder",
        oracle: r####"Reach, deathtouch
When this creature enters, search your library and/or graveyard for a card named Command Tower, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(1, 1),
        subtypes: &["Snake"],
        legendary: false,
        generic: 1,
        shards: &[ManaCostShard::Green],
        flow: Flow::Cast,
        found: Found::Named("Command Tower"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Jace's Ruse",
        oracle: r####"Return up to two target creatures to their owner's hand. You may search your library and/or graveyard for a card named Jace, Arcane Strategist, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Blue],
        flow: Flow::Targets2,
        found: Found::Named("Jace, Arcane Strategist"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Raven Clan War-Axe",
        oracle: r####"When this Equipment enters, you may search your library and/or graveyard for a card named Eivor, Battle-Ready, reveal it, and put it into your hand. If you search your library this way, shuffle.
Equipped creature gets +2/+0 and has trample.
Equip {2}"####,
        kind: Kind::Artifact,
        subtypes: &["Equipment"],
        legendary: false,
        generic: 1,
        shards: &[ManaCostShard::Red, ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Named("Eivor, Battle-Ready"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Rhythmic Water Vortex",
        oracle: r####"Return up to two target creatures to their owner's hand.
Search your library and/or graveyard for a card named Mu Yanling, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Blue],
        flow: Flow::Targets2,
        found: Found::Named("Mu Yanling"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Teferi's Wavecaster",
        oracle: r####"Flash
When this creature enters, you may search your library and/or graveyard for a card named Teferi, Timeless Voyager, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 3),
        subtypes: &["Merfolk", "Wizard"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Blue],
        flow: Flow::Cast,
        found: Found::Named("Teferi, Timeless Voyager"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Tezzeret's Betrayal",
        oracle: r####"Destroy target creature. You may search your library and/or graveyard for a card named Tezzeret, Master of Metal, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Sorcery,
        subtypes: &[],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Black],
        flow: Flow::Targets1,
        found: Found::Named("Tezzeret, Master of Metal"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Yanling's Harbinger",
        oracle: r####"Flying
When this creature enters, you may search your library and/or graveyard for a card named Mu Yanling, Celestial Wind, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(2, 4),
        subtypes: &["Bird"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Blue, ManaCostShard::Blue],
        flow: Flow::Cast,
        found: Found::Named("Mu Yanling, Celestial Wind"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Chandra's Firemaw",
        oracle: r####"Haste
When this creature enters, you may search your library and/or graveyard for a card named Chandra, Flame's Catalyst, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(4, 2),
        subtypes: &["Hellion"],
        legendary: false,
        generic: 3,
        shards: &[ManaCostShard::Red, ManaCostShard::Red],
        flow: Flow::Cast,
        found: Found::Named("Chandra, Flame's Catalyst"),
        variants: &["G", "L", "GM"],
    },
    Spec {
        name: "Elspeth's Devotee",
        oracle: r####"When this creature enters, you may search your library and/or graveyard for a card named Elspeth, Undaunted Hero, reveal it, and put it into your hand. If you search your library this way, shuffle."####,
        kind: Kind::Creature(3, 3),
        subtypes: &["Human", "Soldier"],
        legendary: false,
        generic: 2,
        shards: &[ManaCostShard::White, ManaCostShard::White],
        flow: Flow::Cast,
        found: Found::Named("Elspeth, Undaunted Hero"),
        variants: &["G", "L", "GM"],
    },
];

const MINDLOCK: &str = r####"Players can't search libraries."####;
const RUNE: (&str, &str) = (
    "Rune of Sustenance",
    r####"Enchant permanent
When this Aura enters, draw a card.
As long as enchanted permanent is a creature, it has lifelink.
As long as enchanted permanent is an Equipment, it has "Equipped creature has lifelink.""####,
);
const GDK: &str = r####"Flying
As Glorious Dragon-Kin enters the battlefield, choose a color.
Artifact creatures and Dragons you control have protection from the chosen color."####;
const FROSTKITE: &str = r####"Flying
You may have this creature enter as a copy of a creature you control with power 4 or greater, except it's a Dragon in addition to its other types and it has flying."####;
/// SYNTHETIC: a fictional Aura; no printed card has this name. The printed Chromatic Armor this
/// witness replaces has unparsed clauses (its prevention effect and re-choice are `Unimplemented`
/// in the production card data), so only the parsed as-enters choice is kept here.
const FICTIONAL_CHOICE_AURA: (&str, &str) = (
    "Fictional Choice Aura",
    r####"Enchant creature
As this Aura enters, choose a color."####,
);

fn pool() -> Vec<ManaUnit> {
    let mut v = Vec::new();
    for t in [
        ManaType::White,
        ManaType::Blue,
        ManaType::Black,
        ManaType::Red,
        ManaType::Green,
    ] {
        for _ in 0..4 {
            v.push(ManaUnit::new(t, ObjectId(0), false, vec![]));
        }
    }
    for _ in 0..40 {
        v.push(ManaUnit::new(
            ManaType::Colorless,
            ObjectId(0),
            false,
            vec![],
        ));
    }
    v
}

fn add_found(scn: &mut GameScenario, f: Found) -> ObjectId {
    match f {
        Found::Named(n) => scn.add_real_card(
            P0,
            n,
            Zone::Hand,
            shared_card_db().expect("integration card fixture"),
        ),
        Found::Filler {
            name,
            artifact,
            enchantment,
            subtypes,
            mv,
        } => {
            let mut b = scn.add_creature_to_hand(P0, name, 1, 1);
            if artifact {
                b.as_artifact();
            }
            if enchantment {
                b.as_enchantment();
            }
            if !subtypes.is_empty() {
                b.with_subtypes(subtypes.to_vec());
            }
            if mv > 0 {
                b.with_mana_cost(ManaCost::generic(mv));
            }
            b.id()
        }
        Found::Oracle {
            name,
            oracle,
            printed,
            generic,
            shards,
            subtypes,
        } => match printed {
            PrintedFind::Aura => scn
                .add_enchantment_to_hand_from_oracle(P0, name, oracle)
                .with_subtypes(subtypes.to_vec())
                .with_mana_cost(printed_cost(generic, shards))
                .id(),
            PrintedFind::Creature(power, toughness) => scn
                .add_creature_to_hand_from_oracle(P0, name, power, toughness, oracle)
                .with_subtypes(subtypes.to_vec())
                .with_mana_cost(printed_cost(generic, shards))
                .id(),
            PrintedFind::ArtifactCreature(power, toughness) => scn
                .add_creature_to_hand_from_oracle(P0, name, power, toughness, oracle)
                .as_artifact()
                .with_subtypes(subtypes.to_vec())
                .with_mana_cost(printed_cost(generic, shards))
                .id(),
        },
        Found::Printed => scn
            .add_enchantment_to_hand_from_oracle(P0, RUNE.0, RUNE.1)
            .with_subtypes(vec!["Aura", "Rune"])
            .with_mana_cost(printed_cost(1, &[ManaCostShard::White]))
            .id(),
    }
}

fn mana_cost(spec: &Spec) -> ManaCost {
    ManaCost::Cost {
        generic: spec.generic,
        shards: spec.shards.to_vec(),
    }
}

#[derive(Default, Debug, Clone)]
struct Obs {
    found_zone: Option<Zone>,
    pick_offered: bool,
    offered: usize,
    prompts: Vec<String>,
    shuffles: usize,
    searched: usize,
    moves_of_found: usize,
    stuck: Option<String>,
    moves: Vec<String>,
    /// Some(accept) once the engine ACCEPTED the decision action; a rejected decline would pass the negatives vacuously.
    decision: Option<bool>,
    /// Set only when `drive` exits at priority with an empty game stack AND an empty resolution
    /// stack: the resolution completed, not the iteration cap.
    completed: bool,
    /// Resolution frames still pending when `drive` exited with an empty game stack but a non-empty
    /// resolution stack: the continuation never drained. Zero whenever `completed` is set.
    leftover_resolution_frames: usize,
    /// Shuffle count when the first entry-choice prompt (CopyTargetChoice or NamedChoice) was reached;
    /// None if none.
    shuffles_before_choice: Option<usize>,
    /// Resolution stack depth when the state was saved and restored at the copy choice.
    frames_at_choice: Option<usize>,
    /// Whether `drive` serialized and restored the state at the copy choice.
    restored: bool,
    /// The zone combinations the election offered; `None` when no election was asked.
    zones_offered: Option<Vec<String>>,
}

fn variant_name(w: &WaitingFor) -> String {
    format!("{w:?}")
        .split(|c: char| !c.is_alphanumeric())
        .next()
        .unwrap_or("")
        .to_string()
}

fn count_events(obs: &mut Obs, events: &[GameEvent], found: ObjectId) {
    for e in events {
        if let GameEvent::PlayerPerformedAction {
            player_id, action, ..
        } = e
        {
            if *player_id == P0 && *action == PlayerActionKind::ShuffledLibrary {
                obs.shuffles += 1;
            } else if *player_id == P0 && *action == PlayerActionKind::SearchedLibrary {
                obs.searched += 1;
            }
        } else if let GameEvent::ZoneChanged {
            object_id,
            from,
            to,
            ..
        } = e
        {
            if *object_id == found {
                obs.moves_of_found += 1;
                obs.moves.push(format!("{from:?}->{to:?}"));
            }
        }
    }
}

/// The engine's own save/restore pipeline (`PersistedGameState`), not a bare
/// `serde_json::from_str::<GameState>`.
fn round_trip(runner: &GameRunner) -> GameRunner {
    let json = serde_json::to_string(&PersistedGameState::capture(runner.state().clone()))
        .expect("state serializes");
    let state = serde_json::from_str::<PersistedGameState>(&json)
        .expect("persisted state decodes")
        .prepare_for_restore(PersistedRestoreFinalization::DeferUntilRehydrated)
        .expect("persisted state is admissible")
        .finalize_after_rehydration(|_| Ok(()))
        .expect("restored state is publishable");
    GameRunner::from_state(state)
}

/// Answer every prompt the way a player who wants the found card would (or declines the optional search when
/// `accept` is false), and the zone election with `zones`. When `restore_at_choice` is true the state is
/// serialized and restored at the copy choice, before the choice is answered.
fn drive(
    runner: &mut GameRunner,
    found: ObjectId,
    obs: &mut Obs,
    zones: &str,
    accept: bool,
    restore_at_choice: bool,
) {
    for _ in 0..60 {
        let w = runner.state().waiting_for.clone();
        let name = variant_name(&w);
        // Recorded on the action's Ok only: a rejected decline would pass the negative assertions vacuously.
        let deciding = matches!(w, WaitingFor::OptionalEffectChoice { player: P0, .. });
        let res = match w {
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => {
                if runner.state().resolution_stack.is_empty() {
                    obs.completed = true;
                } else {
                    obs.leftover_resolution_frames = runner.state().resolution_stack.len();
                }
                break;
            }
            WaitingFor::Priority { .. } => runner.act(GameAction::PassPriority),
            WaitingFor::OptionalEffectChoice { player: P0, .. } => {
                obs.prompts.push(name);
                runner.act(GameAction::DecideOptionalEffect { accept })
            }
            WaitingFor::SearchChoice { cards, .. } => {
                obs.prompts.push(name);
                obs.offered = cards.len();
                obs.pick_offered = cards.contains(&found);
                let pick = if obs.pick_offered {
                    vec![found]
                } else {
                    vec![]
                };
                runner.act(GameAction::SelectCards { cards: pick })
            }
            WaitingFor::ReplacementChoice { .. } => {
                obs.prompts.push(name);
                runner.act(GameAction::ChooseReplacement { index: 0 })
            }
            WaitingFor::CopyTargetChoice { valid_targets, .. } => {
                obs.prompts.push(name);
                obs.shuffles_before_choice.get_or_insert(obs.shuffles);
                if restore_at_choice {
                    obs.frames_at_choice = Some(runner.state().resolution_stack.len());
                    *runner = round_trip(runner);
                    obs.restored = true;
                }
                runner.act(GameAction::ChooseTarget {
                    target: valid_targets.first().map(|t| TargetRef::Object(*t)),
                })
            }
            WaitingFor::NamedChoice {
                player: P0,
                purpose: Some(NamedChoicePurpose::SearchZones),
                options,
                ..
            } => {
                obs.prompts.push("SearchZones".to_string());
                obs.zones_offered = Some(options);
                runner.act(GameAction::ChooseOption {
                    choice: zones.to_string(),
                })
            }
            WaitingFor::NamedChoice { .. } => {
                obs.prompts.push(name);
                obs.shuffles_before_choice.get_or_insert(obs.shuffles);
                runner.act(GameAction::ChooseOption {
                    choice: "Red".to_string(),
                })
            }
            other => {
                obs.stuck = Some(variant_name(&other));
                break;
            }
        };
        match res {
            Ok(r) => {
                if deciding {
                    obs.decision = Some(accept);
                }
                count_events(obs, &r.events, found);
            }
            Err(e) => {
                obs.stuck = Some(format!("ERR {e:?}").chars().take(120).collect());
                break;
            }
        }
    }
    obs.found_zone = runner.state().objects.get(&found).map(|o| o.zone);
}

fn run_case(spec: &Spec, variant: &str) -> Obs {
    run_case_deciding(spec, variant, true, false)
}

/// The `run_case` route with a save/restore at the copy choice.
fn run_case_restoring(spec: &Spec, variant: &str) -> Obs {
    run_case_deciding(spec, variant, true, true)
}

/// `variant`: first letter G(raveyard) / H(and) / L(ibrary) / X (exile: no zone the search can see) holds
/// the found card; a trailing M puts a printed Mindlock Orb on the battlefield. The zone holding the
/// card is the one elected (the library for X), when the search asks.
fn run_case_deciding(spec: &Spec, variant: &str, accept: bool, restore_at_choice: bool) -> Obs {
    let mut scn = GameScenario::new();
    // The Sanctum flow's witness is a beginning-of-upkeep trigger (CR 503.1a + CR 500.6): it starts
    // one step earlier so the engine's own turn structure puts the trigger on the stack; every other
    // flow starts in the precombat main of P0's own turn.
    if matches!(spec.flow, Flow::Sanctum) {
        scn.at_phase(Phase::Untap);
    } else {
        scn.at_phase(Phase::PreCombatMain);
    }
    let muzzled = variant.ends_with('M');
    let zone = match variant.chars().next().unwrap() {
        'G' => Zone::Graveyard,
        'H' => Zone::Hand,
        'X' => Zone::Exile,
        _ => Zone::Library,
    };
    scn.add_card_to_library_top(P0, "Cover One");
    scn.add_card_to_library_top(P0, "Cover Two");
    scn.add_card_to_library_top(P1, "Their Cover");
    let found = add_found(&mut scn, spec.found);
    if let Found::Oracle {
        name: "Deceptive Frostkite",
        ..
    } = spec.found
    {
        scn.add_creature(P0, "Power Four Bear", 4, 4);
    }
    if muzzled {
        scn.add_artifact_from_oracle(P1, "Mindlock Orb", MINDLOCK);
    }
    let opp = |scn: &mut GameScenario, n: &str| scn.add_creature(P1, n, 2, 2).id();
    // (source id, how to start)
    enum Start {
        Cast {
            targets: Vec<ObjectId>,
            player: bool,
        },
        Activate {
            idx: usize,
            targets: Vec<ObjectId>,
            pay: Vec<ObjectId>,
        },
        Upkeep,
        PlayLand(ObjectId),
    }
    let mut tapped_target = None;
    let (src, start) = match spec.flow {
        Flow::Cast
        | Flow::Targets1
        | Flow::Targets2
        | Flow::TargetsFury
        | Flow::TargetsPlayer
        | Flow::TargetsTapped => {
            let mut b = match spec.kind {
                Kind::Creature(p, t) => {
                    scn.add_creature_to_hand_from_oracle(P0, spec.name, p, t, spec.oracle)
                }
                Kind::Artifact => scn.add_artifact_to_hand_from_oracle(P0, spec.name, spec.oracle),
                Kind::Enchantment => {
                    scn.add_enchantment_to_hand_from_oracle(P0, spec.name, spec.oracle)
                }
                Kind::Sorcery => {
                    scn.add_spell_to_hand_from_oracle(P0, spec.name, false, spec.oracle)
                }
                Kind::Instant => {
                    scn.add_spell_to_hand_from_oracle(P0, spec.name, true, spec.oracle)
                }
                Kind::Planeswalker(_) => unreachable!(),
            };
            if !spec.subtypes.is_empty() {
                b.with_subtypes(spec.subtypes.to_vec());
            }
            if spec.legendary {
                b.as_legendary();
            }
            b.with_mana_cost(mana_cost(spec));
            let id = b.id();
            let (targets, player) = match spec.flow {
                Flow::Targets1 => (vec![opp(&mut scn, "Opp Bear")], false),
                Flow::Targets2 => (
                    vec![opp(&mut scn, "Opp Bear"), opp(&mut scn, "Opp Cub")],
                    false,
                ),
                Flow::TargetsFury => (vec![opp(&mut scn, "Opp Bear")], true),
                Flow::TargetsPlayer => (vec![], true),
                Flow::TargetsTapped => {
                    let t = opp(&mut scn, "Opp Bear");
                    tapped_target = Some(t);
                    (vec![t], false)
                }
                Flow::Cast => (vec![], false),
                Flow::PW1 | Flow::Gate | Flow::Sanctum | Flow::LastLight => {
                    unreachable!("started below, not cast")
                }
            };
            (id, Start::Cast { targets, player })
        }
        Flow::PW1 => {
            let sub = spec.subtypes[0];
            let Kind::Planeswalker(l) = spec.kind else {
                unreachable!()
            };
            let mut pw = scn.add_planeswalker_from_oracle(P0, spec.name, sub, l, spec.oracle);
            if spec.legendary {
                pw.as_legendary();
            }
            let id = pw.id();
            let t = opp(&mut scn, "Opp Bear");
            (
                id,
                Start::Activate {
                    idx: 1,
                    targets: vec![t],
                    pay: vec![],
                },
            )
        }
        Flow::Gate => {
            let id = scn
                .add_artifact_from_oracle(P0, spec.name, spec.oracle)
                .id();
            for i in 0..6 {
                scn.add_creature_to_graveyard(P0, &format!("Graveyard Filler {i}"), 1, 1);
            }
            (
                id,
                Start::Activate {
                    idx: 0,
                    targets: vec![],
                    pay: vec![],
                },
            )
        }
        Flow::Sanctum => {
            let id = scn
                .add_enchantment_from_oracle(P0, spec.name, spec.oracle)
                .as_legendary()
                .with_subtypes(spec.subtypes.to_vec())
                .id();
            (id, Start::Upkeep)
        }
        Flow::LastLight => {
            let id = scn
                .add_enchantment_from_oracle(P0, spec.name, spec.oracle)
                .id();
            scn.with_counter(id, CounterType::Generic("quest".to_string()), 5);
            // The real printed Mountain carries the Mountain land subtype (CR 305.6); a hand-built
            // card without it would not trigger "Whenever a Mountain you control enters".
            let mountain = scn.add_real_card(
                P0,
                "Mountain",
                Zone::Hand,
                shared_card_db().expect("integration card fixture"),
            );
            (id, Start::PlayLand(mountain))
        }
    };
    scn.with_mana_pool(P0, pool());
    let mut runner = scn.build();
    runner.state_mut().active_player = P0;
    if let Some(t) = tapped_target {
        runner.state_mut().objects.get_mut(&t).unwrap().tapped = true;
    }
    if zone != Zone::Hand {
        assert!(!move_object_for_test(
            runner.state_mut(),
            ZoneMoveRequest::pregame(found, zone),
            &mut Vec::new()
        ));
    }
    let mut obs = Obs::default();
    match start {
        Start::Cast { targets, player } => {
            let mut c = runner.cast(src);
            for t in targets {
                c = c.target_object(t);
            }
            if player {
                c = c.target_player(P1);
            }
            let _ = c.commit();
        }
        Start::Activate { idx, targets, pay } => {
            let mut a = runner.activate(src, idx).stop_at_optional();
            for t in targets {
                a = a.target_object(t);
            }
            if !pay.is_empty() {
                a = a.pay_with(&pay);
            }
            let outcome = a.resolve();
            count_events(&mut obs, outcome.events(), found);
        }
        // CR 503.1a + CR 500.6: the engine's own turn structure puts the beginning-of-upkeep
        // trigger on the stack — the event is never fabricated by the test.
        Start::Upkeep => {
            runner.advance_to_upkeep();
            // Reach guard: P0's upkeep through the production turn progression,
            // with Sanctum of All's trigger on the stack.
            assert_eq!(
                runner.state().phase,
                Phase::Upkeep,
                "the turn structure reached P0's upkeep"
            );
            assert!(
                runner
                    .state()
                    .stack
                    .iter()
                    .any(|entry| entry.source_id == src),
                "Sanctum of All's upkeep trigger is on the stack"
            );
        }
        Start::PlayLand(land) => {
            let card_id = runner.state().objects[&land].card_id;
            let r = runner
                .act(GameAction::PlayLand {
                    object_id: land,
                    card_id,
                })
                .expect("play Mountain");
            count_events(&mut obs, &r.events, found);
        }
    }
    let zones = match zone {
        Zone::Graveyard => "Graveyard",
        Zone::Hand => "Hand",
        _ => "Library",
    };
    drive(
        &mut runner,
        found,
        &mut obs,
        zones,
        accept,
        restore_at_choice,
    );
    obs
}

/// The zones `spec` prints, by the variants that place its card in each of them.
fn printed_zone_count(spec: &Spec) -> usize {
    ["G", "H", "L"]
        .iter()
        .filter(|zone| spec.variants.contains(zone))
        .count()
}

fn spec_named(n: &str) -> &'static Spec {
    SPECS.iter().find(|s| s.name == n).unwrap()
}

/// CR 608.2d + CR 701.24a + CR 608.2c: the library is searchable, and the searcher leaves it out. Nothing
/// is searched "this way" that would shuffle. Every nonempty combination of the printed zones is offered.
#[test]
fn electing_only_a_zone_other_than_the_library_does_not_shuffle_for_any_member() {
    let mut failures = Vec::new();
    for spec in SPECS {
        for zone in ["G", "H"] {
            if !spec.variants.contains(&zone) {
                continue;
            }
            let o = run_case(spec, zone);
            let offered = o.zones_offered.as_ref().map_or(0, Vec::len);
            let found_it =
                o.pick_offered && matches!(o.found_zone, Some(Zone::Hand | Zone::Battlefield));
            if o.stuck.is_some()
                || !o.completed
                || offered != (1 << printed_zone_count(spec)) - 1
                || !found_it
                || o.moves_of_found == 0
                || o.searched != 0
                || o.shuffles != 0
            {
                failures.push(format!("{} {zone}: {o:?}", spec.name));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

/// CR 701.23a + CR 701.24a + CR 608.2c: with a printed Mindlock Orb ("Players can't search libraries.") the
/// graveyard is the only zone searched, so "if you search your library this way" is false and nothing shuffles.
/// CR 101.2: one searchable zone left is forced and is not asked about; two are, and the library is not among
/// them.
#[test]
fn muzzled_search_does_not_shuffle_for_every_member() {
    let mut failures = Vec::new();
    for spec in SPECS {
        let muzzled = spec
            .variants
            .iter()
            .find(|variant| variant.ends_with('M'))
            .expect("every member has a muzzled variant");
        let o = run_case(spec, muzzled);
        // Reach guard: the search offered the found card and it left its start zone.
        let found_it = o.pick_offered
            && o.moves_of_found >= 1
            && matches!(o.found_zone, Some(Zone::Hand | Zone::Battlefield));
        let library_searched = o.searched != 0;
        let zones = o.zones_offered.as_deref().map(|z| z.join(", "));
        let asked_as_expected = match printed_zone_count(spec) {
            3 => zones.as_deref() == Some("Graveyard, Hand, Graveyard + Hand"),
            _ => zones.is_none(),
        };
        if o.stuck.is_some()
            || !o.completed
            || !found_it
            || !asked_as_expected
            || library_searched
            || o.shuffles != 0
        {
            failures.push(format!("{}: {o:?}", spec.name));
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

/// CR 701.24a: the same members with the card in the library search the library and shuffle exactly once
/// (hostile control: the guard must not suppress a real library search).
#[test]
fn library_search_shuffles_once_for_every_member() {
    let mut failures = Vec::new();
    for spec in SPECS.iter().filter(|s| s.variants.contains(&"L")) {
        let o = run_case(spec, "L");
        let found_elsewhere = matches!(o.found_zone, Some(Zone::Hand | Zone::Battlefield));
        let search_counted = o.searched == 1;
        if o.stuck.is_some()
            || !o.completed
            || !found_elsewhere
            || !search_counted
            || o.shuffles != 1
        {
            failures.push(format!("{}: {o:?}", spec.name));
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

/// CR 701.23b + CR 701.24a: a library search that finds no card is still a search of the library, so the
/// shuffle stays (the found card is exiled, outside every searchable zone).
#[test]
fn library_search_that_finds_nothing_still_shuffles() {
    let o = run_case(spec_named("Ashiok's Forerunner"), "X");
    assert_eq!(o.searched, 1, "the library was searched: {o:?}");
    assert_eq!(
        o.shuffles, 1,
        "a failed library search still shuffles: {o:?}"
    );
    assert_eq!(o.found_zone, Some(Zone::Exile), "{o:?}");
}

/// CR 608.2c: a declined "you may search" performs no search, so the gated shuffle does not happen.
#[test]
fn declined_optional_search_does_not_shuffle() {
    let o = run_case_deciding(spec_named("Ashiok's Forerunner"), "L", false, false);
    // Reach guard: the optional prompt was shown and declined, so the negatives below are not vacuous.
    assert!(
        o.prompts.iter().any(|p| p == "OptionalEffectChoice"),
        "the optional search prompt was reached: {o:?}"
    );
    // CR 608.2d: nobody announces zones for a search that is not made.
    assert_eq!(o.zones_offered, None, "{o:?}");
    // The decline must have been accepted by the engine and the resolution completed
    // before the negatives below mean anything.
    assert_eq!(
        o.decision,
        Some(false),
        "the engine accepted the decline: {o:?}"
    );
    assert!(o.stuck.is_none(), "{o:?}");
    assert!(
        o.completed,
        "the resolution finished back at priority with an empty stack: {o:?}"
    );
    assert_eq!(o.searched, 0, "{o:?}");
    assert_eq!(o.shuffles, 0, "{o:?}");
    assert_eq!(o.found_zone, Some(Zone::Library), "{o:?}");
}

fn last_light_finding(found: Found) -> Spec {
    let mut spec = *spec_named("Last Light of Durin's Day");
    spec.found = found;
    spec
}

/// Last Light of Durin's Day finding Deceptive Frostkite: the found permanent enters through a copy
/// choice of a power-4 creature.
fn frostkite_spec() -> Spec {
    last_light_finding(Found::Oracle {
        name: "Deceptive Frostkite",
        oracle: FROSTKITE,
        printed: PrintedFind::Creature(1, 1),
        generic: 0,
        shards: &[ManaCostShard::Blue, ManaCostShard::Blue],
        subtypes: &["Dragon"],
    })
}

/// CR 614.1c + CR 707.9a + CR 608.2c: the found permanent enters through a copy choice (Deceptive Frostkite
/// enters as a copy of a power-4 creature), whose completion runs a nested top-level chain between the search
/// and the printed shuffle. That chain clears the per-resolution action ledger; the shuffle must still happen.
#[test]
fn copy_choice_entry_between_search_and_shuffle_keeps_the_shuffle() {
    let spec = frostkite_spec();
    let o = run_case(&spec, "L");
    assert!(
        o.prompts.iter().any(|p| p == "CopyTargetChoice"),
        "the copy choice was reached: {o:?}"
    );
    assert!(o.completed, "the resolution completed: {o:?}");
    assert_eq!(o.found_zone, Some(Zone::Battlefield), "{o:?}");
    assert_eq!(o.searched, 1, "{o:?}");
    assert_eq!(
        o.shuffles_before_choice,
        Some(0),
        "the shuffle runs after the copy choice: {o:?}"
    );
    assert_eq!(o.shuffles, 1, "{o:?}");
}

/// The same copy-choice route with the library muzzled: the found card comes from the hand and the
/// shuffle must not happen even though a nested chain ran.
#[test]
fn copy_choice_entry_with_muzzled_library_does_not_shuffle() {
    let spec = frostkite_spec();
    let o = run_case(&spec, "HM");
    assert!(
        o.prompts.iter().any(|p| p == "CopyTargetChoice"),
        "the copy choice was reached: {o:?}"
    );
    assert!(o.completed, "the resolution completed: {o:?}");
    assert_eq!(o.found_zone, Some(Zone::Battlefield), "{o:?}");
    assert_eq!(
        o.shuffles_before_choice,
        Some(0),
        "no shuffle ran before the copy choice: {o:?}"
    );
    assert_eq!(o.shuffles, 0, "{o:?}");
}

/// The same copy-choice route saved and restored at the choice: the pending shuffle continuation
/// must survive serialization (the continuation was parked in the resolution stack when saved), and
/// the shuffle must still happen exactly once after the restored choice.
#[test]
fn restored_copy_choice_entry_keeps_the_pending_shuffle() {
    let spec = frostkite_spec();
    let o = run_case_restoring(&spec, "L");
    assert!(
        o.restored,
        "the state was restored at the copy choice: {o:?}"
    );
    assert!(
        matches!(o.frames_at_choice, Some(n) if n > 0),
        "the continuation was parked in the resolution stack when saved: {o:?}"
    );
    assert!(o.completed, "the resolution completed: {o:?}");
    assert_eq!(o.leftover_resolution_frames, 0, "{o:?}");
    assert_eq!(o.found_zone, Some(Zone::Battlefield), "{o:?}");
    assert_eq!(o.searched, 1, "{o:?}");
    assert_eq!(
        o.shuffles_before_choice,
        Some(0),
        "the shuffle runs after the restored copy choice: {o:?}"
    );
    assert_eq!(o.shuffles, 1, "{o:?}");
}

/// The same save/restore with the library muzzled: the restored choice must not resurrect a
/// shuffle.
#[test]
fn restored_copy_choice_entry_with_muzzled_library_does_not_shuffle() {
    let spec = frostkite_spec();
    let o = run_case_restoring(&spec, "HM");
    assert!(
        o.restored,
        "the state was restored at the copy choice: {o:?}"
    );
    assert!(
        matches!(o.frames_at_choice, Some(n) if n > 0),
        "the continuation was parked in the resolution stack when saved: {o:?}"
    );
    assert!(o.completed, "the resolution completed: {o:?}");
    assert_eq!(o.found_zone, Some(Zone::Battlefield), "{o:?}");
    assert_eq!(
        o.shuffles_before_choice,
        Some(0),
        "no shuffle ran before the restored copy choice: {o:?}"
    );
    assert_eq!(o.shuffles, 0, "{o:?}");
}

/// As-enters choices ("As this enters, choose a color") run no nested top-level chain; the shuffle stays.
#[test]
fn as_enters_choice_entry_between_search_and_shuffle_keeps_the_shuffle() {
    let dragon_kin = last_light_finding(Found::Oracle {
        name: "Glorious Dragon-Kin",
        oracle: GDK,
        printed: PrintedFind::ArtifactCreature(6, 6),
        generic: 7,
        shards: &[],
        subtypes: &["Dragon"],
    });
    // Synthetic Aura: no printed card is used because the printed Chromatic Armor has unparsed
    // clauses (see `FICTIONAL_CHOICE_AURA`).
    let mut boonweaver = *spec_named("Boonweaver Giant");
    boonweaver.found = Found::Oracle {
        name: FICTIONAL_CHOICE_AURA.0,
        oracle: FICTIONAL_CHOICE_AURA.1,
        printed: PrintedFind::Aura,
        generic: 1,
        shards: &[ManaCostShard::White, ManaCostShard::Blue],
        subtypes: &["Aura"],
    };
    for spec in [dragon_kin, boonweaver] {
        let o = run_case(&spec, "L");
        assert!(
            o.prompts.iter().any(|p| p == "NamedChoice"),
            "{}: the as-enters choice was reached: {o:?}",
            spec.name
        );
        assert!(
            o.completed,
            "{}: the resolution completed: {o:?}",
            spec.name
        );
        assert_eq!(
            o.found_zone,
            Some(Zone::Battlefield),
            "{}: {o:?}",
            spec.name
        );
        assert_eq!(
            o.shuffles_before_choice,
            Some(0),
            "{}: the shuffle runs after the as-enters choice: {o:?}",
            spec.name
        );
        assert_eq!(o.shuffles, 1, "{}: {o:?}", spec.name);
    }
}

// ─────────────────────── Whole printed cards through the election ───────────────────────

const P2: PlayerId = PlayerId(2);
/// CR 608.2d: every nonempty combination of a three-zone list, the full set last.
const THREE_ZONE_ELECTIONS: [&str; 7] = [
    "Graveyard",
    "Hand",
    "Graveyard + Hand",
    "Library",
    "Graveyard + Library",
    "Hand + Library",
    "Graveyard + Hand + Library",
];

/// A printed card from the card database, with its own text, types and cost.
fn printed(scn: &mut GameScenario, player: PlayerId, name: &str, zone: Zone) -> ObjectId {
    scn.add_real_card(
        player,
        name,
        zone,
        shared_card_db().expect("integration card fixture"),
    )
}

/// P0's precombat main phase with three textless cards in each library.
fn unfunded_board(players: u8) -> GameScenario {
    let mut scn = if players == 2 {
        GameScenario::new()
    } else {
        GameScenario::new_n_player(players, 42)
    };
    scn.at_phase(Phase::PreCombatMain);
    for seat in 0..players {
        scn.with_library_top(PlayerId(seat), &["Cover One", "Cover Two", "Cover Three"]);
    }
    scn
}

/// [`unfunded_board`] with mana of every color floating for P0.
fn printed_board(players: u8) -> GameScenario {
    let mut scn = unfunded_board(players);
    scn.with_mana_pool(P0, pool());
    scn
}

fn zone_of(runner: &GameRunner, id: ObjectId) -> Zone {
    runner.state().objects[&id].zone
}

fn act(runner: &mut GameRunner, action: GameAction) -> Vec<GameEvent> {
    runner
        .act(action)
        .expect("the prompt accepts the answer")
        .events
}

fn take(runner: &mut GameRunner, cards: &[ObjectId]) -> Vec<GameEvent> {
    act(
        runner,
        GameAction::SelectCards {
            cards: cards.to_vec(),
        },
    )
}

/// Cast `spell` and resolve until the stack empties or a choice is asked.
fn cast_to_prompt(runner: &mut GameRunner, spell: ObjectId) -> Vec<GameEvent> {
    runner.cast(spell).resolve().events().to_vec()
}

fn activated_index(runner: &GameRunner, id: ObjectId) -> usize {
    runner.state().objects[&id]
        .abilities
        .iter()
        .position(|ability| ability.kind == AbilityKind::Activated)
        .expect("a printed activated ability")
}

fn performed(events: &[GameEvent], player: PlayerId, wanted: PlayerActionKind) -> usize {
    events
        .iter()
        .filter(|event| {
            matches!(
                event,
                GameEvent::PlayerPerformedAction { player_id, action, .. }
                    if *player_id == player && *action == wanted
            )
        })
        .count()
}

/// (searches of a library, shuffles) `player` performed.
fn library_actions(events: &[GameEvent], player: PlayerId) -> (usize, usize) {
    (
        performed(events, player, PlayerActionKind::SearchedLibrary),
        performed(events, player, PlayerActionKind::ShuffledLibrary),
    )
}

fn moves_of(events: &[GameEvent], id: ObjectId) -> Vec<(Option<Zone>, Zone)> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::ZoneChanged {
                object_id,
                from,
                to,
                ..
            } if *object_id == id => Some((*from, *to)),
            _ => None,
        })
        .collect()
}

/// `searcher` is choosing exactly one card out of exactly `expected`.
fn assert_offered(runner: &GameRunner, searcher: PlayerId, expected: &[ObjectId]) {
    let WaitingFor::SearchChoice {
        player,
        cards,
        count,
        ..
    } = &runner.state().waiting_for
    else {
        panic!("expected a search, got {:?}", runner.state().waiting_for);
    };
    assert_eq!((*player, *count), (searcher, 1));
    assert_eq!(
        cards.len(),
        expected.len(),
        "{cards:?} against {expected:?}"
    );
    assert!(
        expected.iter().all(|id| cards.contains(id)),
        "{cards:?} against {expected:?}"
    );
}

/// `actor` submitting `action` is refused and changes nothing.
fn assert_refused(runner: &mut GameRunner, actor: PlayerId, action: GameAction) {
    let before = runner.state().clone();
    assert!(
        apply(runner.state_mut(), actor, action.clone()).is_err(),
        "{action:?} by {actor:?} must be refused"
    );
    assert!(
        *runner.state() == before,
        "{action:?} by {actor:?} changed the game"
    );
}

/// Dark Supplicant with three other Clerics to sacrifice and a Scion of Darkness in each of `zones`.
struct Supplicant {
    runner: GameRunner,
    supplicant: ObjectId,
    clerics: Vec<ObjectId>,
    scions: Vec<(Zone, ObjectId)>,
}

fn supplicant(mut scn: GameScenario, zones: &[Zone]) -> Supplicant {
    let supplicant = printed(&mut scn, P0, "Dark Supplicant", Zone::Battlefield);
    let clerics = (0..3)
        .map(|_| printed(&mut scn, P0, "Shrine Keeper", Zone::Battlefield))
        .collect();
    let scions = zones
        .iter()
        .map(|zone| (*zone, printed(&mut scn, P0, "Scion of Darkness", *zone)))
        .collect();
    Supplicant {
        runner: scn.build(),
        supplicant,
        clerics,
        scions,
    }
}

impl Supplicant {
    /// Pay the printed cost with the three Clerics and resolve up to the election.
    fn activate(&mut self) -> Vec<GameEvent> {
        let index = activated_index(&self.runner, self.supplicant);
        let events = self
            .runner
            .activate(self.supplicant, index)
            .pay_with(&self.clerics)
            .resolve()
            .events()
            .to_vec();
        for cleric in &self.clerics {
            assert_eq!(zone_of(&self.runner, *cleric), Zone::Graveyard);
        }
        let source = &self.runner.state().objects[&self.supplicant];
        assert!(source.zone == Zone::Battlefield && source.tapped);
        events
    }

    fn scion_in(&self, zone: Zone) -> ObjectId {
        self.scions
            .iter()
            .find_map(|(held, id)| (*held == zone).then_some(*id))
            .expect("a Scion was placed there")
    }
}

/// CR 608.2d + CR 701.23a + CR 701.24a: Dark Supplicant, activated for its full cost, searches exactly the
/// elected zones, puts the found Scion of Darkness onto the battlefield once, and shuffles exactly when the
/// library was one of them. "Graveyard" and "Graveyard + Library" take the same card and differ only in that.
#[test]
fn dark_supplicant_searches_exactly_the_elected_zones() {
    const ZONES: [(Zone, &str); 3] = [
        (Zone::Graveyard, "Graveyard"),
        (Zone::Hand, "Hand"),
        (Zone::Library, "Library"),
    ];
    for election in THREE_ZONE_ELECTIONS {
        let mut scn = printed_board(2);
        let theirs = printed(&mut scn, P1, "Scion of Darkness", Zone::Graveyard);
        let mut case = supplicant(scn, &ZONES.map(|(zone, _)| zone));
        let mut events = case.activate();
        assert_eq!(
            offered_search_zones(case.runner.state(), P0),
            THREE_ZONE_ELECTIONS
        );
        events.extend(elect_search_zones(&mut case.runner, P0, election));

        let elected: Vec<ObjectId> = election
            .split(" + ")
            .map(|label| {
                let (zone, _) = ZONES
                    .iter()
                    .find(|(_, name)| *name == label)
                    .expect("a printed zone");
                case.scion_in(*zone)
            })
            .collect();
        assert_offered(&case.runner, P0, &elected);
        let found = elected[0];
        let from = zone_of(&case.runner, found);
        events.extend(take(&mut case.runner, &[found]));
        assert_complete(case.runner.state());

        assert_eq!(
            moves_of(&events, found),
            [(Some(from), Zone::Battlefield)],
            "{election}"
        );
        for (zone, scion) in &case.scions {
            if *scion != found {
                assert_eq!(zone_of(&case.runner, *scion), *zone, "{election}");
            }
        }
        assert_eq!(zone_of(&case.runner, theirs), Zone::Graveyard);
        let library = usize::from(elected.contains(&case.scion_in(Zone::Library)));
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
        assert_eq!(library_actions(&events, P1), (0, 0), "{election}");
    }
}

/// CR 608.2d + CR 701.23b: what the zones contain changes neither the question nor the shuffle. The Library's
/// Scion stays put when only the Graveyard is searched, and a Scion in the hand need not be found.
#[test]
fn a_zone_that_holds_no_match_can_be_elected() {
    // Graveyard only: no Scion there, so nothing is offered and nothing shuffles.
    let mut case = supplicant(printed_board(2), &[Zone::Library]);
    let mut events = case.activate();
    assert_eq!(
        offered_search_zones(case.runner.state(), P0),
        THREE_ZONE_ELECTIONS
    );
    events.extend(elect_search_zones(&mut case.runner, P0, "Graveyard"));
    assert_complete(case.runner.state());
    assert_eq!(
        zone_of(&case.runner, case.scion_in(Zone::Library)),
        Zone::Library
    );
    assert_eq!(library_actions(&events, P0), (0, 0));

    // Hand only: the public Scion was not searched for, so the private one may be left unfound.
    let mut case = supplicant(printed_board(2), &[Zone::Hand, Zone::Graveyard]);
    let mut events = case.activate();
    events.extend(elect_search_zones(&mut case.runner, P0, "Hand"));
    let (in_hand, in_graveyard) = (case.scion_in(Zone::Hand), case.scion_in(Zone::Graveyard));
    assert_offered(&case.runner, P0, &[in_hand]);
    assert_refused(
        &mut case.runner,
        P0,
        GameAction::SelectCards {
            cards: vec![in_graveyard],
        },
    );
    events.extend(take(&mut case.runner, &[]));
    assert_complete(case.runner.state());
    assert_eq!(zone_of(&case.runner, in_hand), Zone::Hand);
    assert_eq!(zone_of(&case.runner, in_graveyard), Zone::Graveyard);
    assert_eq!(library_actions(&events, P0), (0, 0));

    // CR 701.24a: an empty library that was searched is still shuffled.
    let mut case = supplicant(printed_board(2), &[]);
    case.runner.state_mut().players[0].library.clear();
    let mut events = case.activate();
    events.extend(elect_search_zones(&mut case.runner, P0, "Library"));
    assert_complete(case.runner.state());
    assert_eq!(library_actions(&events, P0), (1, 1));
}

/// CR 101.2: with a printed Mindlock Orb the library is not among the zones offered, and naming it anyway,
/// or answering for another player, is refused without touching the game.
#[test]
fn an_election_accepts_only_the_searchers_offered_zones() {
    let mut scn = printed_board(2);
    printed(&mut scn, P1, "Mindlock Orb", Zone::Battlefield);
    let mut case = supplicant(scn, &[Zone::Hand, Zone::Library]);
    let mut events = case.activate();
    assert_eq!(
        offered_search_zones(case.runner.state(), P0),
        ["Graveyard", "Hand", "Graveyard + Hand"]
    );
    for (actor, choice) in [
        (P0, "Library"),
        (P0, "Hand + Graveyard"),
        (P0, ""),
        (P1, "Hand"),
    ] {
        assert_refused(
            &mut case.runner,
            actor,
            GameAction::ChooseOption {
                choice: choice.to_string(),
            },
        );
    }
    events.extend(elect_search_zones(&mut case.runner, P0, "Graveyard + Hand"));
    let in_hand = case.scion_in(Zone::Hand);
    assert_offered(&case.runner, P0, &[in_hand]);
    events.extend(take(&mut case.runner, &[in_hand]));
    assert_complete(case.runner.state());
    assert_eq!(zone_of(&case.runner, in_hand), Zone::Battlefield);
    assert_eq!(library_actions(&events, P0), (0, 0));
}

/// Finale of Devastation in P0's hand on `scn`.
fn finale(mut scn: GameScenario) -> (GameRunner, ObjectId) {
    let spell = printed(&mut scn, P0, "Finale of Devastation", Zone::Hand);
    (scn.build(), spell)
}

fn cast_finale(runner: &mut GameRunner, spell: ObjectId, x: u32) -> Vec<GameEvent> {
    runner.cast(spell).x(x).resolve().events().to_vec()
}

fn power_toughness_haste(runner: &GameRunner, id: ObjectId) -> (Option<i32>, Option<i32>, bool) {
    let object = &runner.state().objects[&id];
    (
        object.power(Reader::Outside),
        object.toughness(Reader::Outside),
        object.has_keyword(&Keyword::Haste),
    )
}

/// CR 202.3e + CR 608.2c + CR 701.23b: Finale of Devastation keeps its announced X through the election and
/// the search. Primordial Hydra's printed {X} counts as 0, Emrakul is above X, and at X = 10 the found card is
/// already on the battlefield when creatures get +10/+10, before anybody could act. The bonus does not need a find.
#[test]
fn finale_of_devastation_resolves_whole_for_either_zone() {
    let board = || {
        let mut scn = printed_board(2);
        let bears = printed(&mut scn, P0, "Grizzly Bears", Zone::Battlefield);
        let hydra = printed(&mut scn, P0, "Primordial Hydra", Zone::Library);
        let emrakul = printed(&mut scn, P0, "Emrakul, the Aeons Torn", Zone::Library);
        let elves = printed(&mut scn, P0, "Llanowar Elves", Zone::Graveyard);
        let (runner, spell) = finale(scn);
        (runner, spell, bears, hydra, emrakul, elves)
    };

    // X = 9, graveyard: no shuffle and no bonus.
    let (mut runner, spell, bears, _, _, elves) = board();
    let mut events = cast_finale(&mut runner, spell, 9);
    assert_eq!(
        offered_search_zones(runner.state(), P0),
        ["Graveyard", "Library", "Graveyard + Library"]
    );
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard"));
    assert_offered(&runner, P0, &[elves]);
    events.extend(take(&mut runner, &[elves]));
    assert_complete(runner.state());
    assert_eq!(
        moves_of(&events, elves),
        [(Some(Zone::Graveyard), Zone::Battlefield)]
    );
    assert_eq!(library_actions(&events, P0), (0, 0));
    assert_eq!(
        power_toughness_haste(&runner, bears),
        (Some(2), Some(2), false)
    );

    // X = 10, library: the found 0/0 survives because the bonus reaches it in the same resolution.
    let (mut runner, spell, bears, hydra, emrakul, _) = board();
    let mut events = cast_finale(&mut runner, spell, 10);
    events.extend(elect_search_zones(&mut runner, P0, "Library"));
    assert_offered(&runner, P0, &[hydra]);
    events.extend(take(&mut runner, &[hydra]));
    assert_complete(runner.state());
    assert_eq!(
        moves_of(&events, hydra),
        [(Some(Zone::Library), Zone::Battlefield)]
    );
    assert_eq!(zone_of(&runner, emrakul), Zone::Library);
    assert_eq!(library_actions(&events, P0), (1, 1));
    for (creature, size) in [(hydra, 10), (bears, 12)] {
        assert_eq!(
            power_toughness_haste(&runner, creature),
            (Some(size), Some(size), true)
        );
    }

    // X = 10, graveyard only: the bonus does not depend on the shuffle that is skipped.
    let (mut runner, spell, bears, _, _, elves) = board();
    let mut events = cast_finale(&mut runner, spell, 10);
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard"));
    assert_offered(&runner, P0, &[elves]);
    events.extend(take(&mut runner, &[elves]));
    assert_complete(runner.state());
    assert_eq!(
        moves_of(&events, elves),
        [(Some(Zone::Graveyard), Zone::Battlefield)]
    );
    assert_eq!(library_actions(&events, P0), (0, 0));
    for (creature, size) in [(elves, 11), (bears, 12)] {
        assert_eq!(
            power_toughness_haste(&runner, creature),
            (Some(size), Some(size), true)
        );
    }

    // X = 10, library, nothing found although the Hydra was there.
    let (mut runner, spell, bears, hydra, _, _) = board();
    let mut events = cast_finale(&mut runner, spell, 10);
    events.extend(elect_search_zones(&mut runner, P0, "Library"));
    assert_offered(&runner, P0, &[hydra]);
    events.extend(take(&mut runner, &[]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, hydra), Zone::Library);
    assert_eq!(library_actions(&events, P0), (1, 1));
    assert_eq!(
        power_toughness_haste(&runner, bears),
        (Some(12), Some(12), true)
    );
}

/// CR 701.23b + CR 400.2: a match lying in a searched public zone means a card must be found, though not that
/// one. The same card in a graveyard that was not searched demands nothing.
#[test]
fn a_public_match_must_be_answered_only_when_its_zone_was_elected() {
    let board = || {
        let mut scn = printed_board(2);
        let in_graveyard = printed(&mut scn, P0, "Llanowar Elves", Zone::Graveyard);
        let in_library = printed(&mut scn, P0, "Llanowar Elves", Zone::Library);
        let (mut runner, spell) = finale(scn);
        let events = cast_finale(&mut runner, spell, 1);
        (runner, events, in_graveyard, in_library)
    };

    let (mut runner, mut events, in_graveyard, in_library) = board();
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard + Library"));
    assert_offered(&runner, P0, &[in_graveyard, in_library]);
    assert_refused(&mut runner, P0, GameAction::SelectCards { cards: vec![] });
    events.extend(take(&mut runner, &[in_library]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, in_library), Zone::Battlefield);
    assert_eq!(zone_of(&runner, in_graveyard), Zone::Graveyard);
    assert_eq!(library_actions(&events, P0), (1, 1));

    let (mut runner, mut events, in_graveyard, in_library) = board();
    events.extend(elect_search_zones(&mut runner, P0, "Library"));
    assert_offered(&runner, P0, &[in_library]);
    events.extend(take(&mut runner, &[]));
    assert_complete(runner.state());
    assert!(moves_of(&events, in_library).is_empty());
    assert!(moves_of(&events, in_graveyard).is_empty());
    assert_eq!(library_actions(&events, P0), (1, 1));

    // Both zones searched, but the graveyard holds no creature card to find.
    let mut scn = printed_board(2);
    let forest = printed(&mut scn, P0, "Forest", Zone::Graveyard);
    let elves = printed(&mut scn, P0, "Llanowar Elves", Zone::Library);
    let (mut runner, spell) = finale(scn);
    let mut events = cast_finale(&mut runner, spell, 1);
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard + Library"));
    assert_offered(&runner, P0, &[elves]);
    events.extend(take(&mut runner, &[]));
    assert_complete(runner.state());
    assert!(moves_of(&events, elves).is_empty());
    assert!(moves_of(&events, forest).is_empty());
    assert_eq!(library_actions(&events, P0), (1, 1));
}

/// CR 701.23f: under Aven Mindcensor a search of the library sees its top four cards. The library is still
/// elected, still searched, and still shuffled.
#[test]
fn a_capped_library_search_is_still_a_library_search() {
    let mut scn = printed_board(2);
    printed(&mut scn, P1, "Aven Mindcensor", Zone::Battlefield);
    let near = printed(&mut scn, P0, "Llanowar Elves", Zone::Library);
    let far = printed(&mut scn, P0, "Llanowar Elves", Zone::Library);
    let (mut runner, spell) = finale(scn);
    let covers: Vec<ObjectId> = runner.state().players[0]
        .library
        .iter()
        .copied()
        .filter(|id| *id != near && *id != far)
        .collect();
    assert_eq!(covers.len(), 3);
    runner.state_mut().players[0].library = vec![near, covers[0], covers[1], covers[2], far].into();

    let mut events = cast_finale(&mut runner, spell, 1);
    assert_eq!(
        offered_search_zones(runner.state(), P0),
        ["Graveyard", "Library", "Graveyard + Library"]
    );
    events.extend(elect_search_zones(&mut runner, P0, "Library"));
    assert_offered(&runner, P0, &[near]);
    events.extend(take(&mut runner, &[near]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, near), Zone::Battlefield);
    assert_eq!(zone_of(&runner, far), Zone::Library);
    assert_eq!(library_actions(&events, P0), (1, 1));
}

/// CR 608.2d + CR 701.23a: Agency Outfitter's zone list is elected like any other. Its two named cards stay one
/// disjunction that finds a single card, the gap its `wrong_count` row records.
#[test]
fn agency_outfitter_elects_zones_and_keeps_its_recorded_gap() {
    let mut scn = printed_board(2);
    let outfitter = printed(&mut scn, P0, "Agency Outfitter", Zone::Hand);
    let glass = printed(&mut scn, P0, "Magnifying Glass", Zone::Graveyard);
    let cap = printed(&mut scn, P0, "Thinking Cap", Zone::Library);
    let mut runner = scn.build();
    let mut events = runner
        .cast(outfitter)
        .accept_optional()
        .resolve()
        .events()
        .to_vec();
    assert_eq!(
        offered_search_zones(runner.state(), P0),
        THREE_ZONE_ELECTIONS
    );
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard"));
    assert_offered(&runner, P0, &[glass]);
    events.extend(take(&mut runner, &[glass]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, glass), Zone::Battlefield);
    assert_eq!(zone_of(&runner, cap), Zone::Library);
    assert_eq!(library_actions(&events, P0), (0, 0));
}

/// CR 608.2d + CR 701.24a: Vision Quest asks for its zones, delivers the found artifact creature and shuffles
/// only for a searched library. What it does with the found card's counters is its `missing_effect` row, not
/// asserted here.
#[test]
fn vision_quest_resolves_for_every_election() {
    for (election, from_library, library) in [
        ("Graveyard", false, 0),
        ("Library", true, 1),
        ("Graveyard + Library", false, 1),
        ("Graveyard + Library", true, 1),
    ] {
        let mut scn = printed_board(2);
        let quest = printed(&mut scn, P0, "Vision Quest", Zone::Hand);
        let in_graveyard = printed(&mut scn, P0, "Ornithopter", Zone::Graveyard);
        let in_library = printed(&mut scn, P0, "Darksteel Myr", Zone::Library);
        // Not an artifact creature, and one above X.
        printed(&mut scn, P0, "Grizzly Bears", Zone::Library);
        printed(&mut scn, P0, "Darksteel Colossus", Zone::Graveyard);
        let mut runner = scn.build();
        let mut events = runner.cast(quest).x(4).resolve().events().to_vec();
        assert_eq!(
            offered_search_zones(runner.state(), P0),
            ["Graveyard", "Library", "Graveyard + Library"]
        );
        events.extend(elect_search_zones(&mut runner, P0, election));
        let expected: &[ObjectId] = match election {
            "Graveyard" => &[in_graveyard],
            "Library" => &[in_library],
            _ => &[in_graveyard, in_library],
        };
        assert_offered(&runner, P0, expected);
        let (found, other, other_home) = if from_library {
            (in_library, in_graveyard, Zone::Graveyard)
        } else {
            (in_graveyard, in_library, Zone::Library)
        };
        events.extend(take(&mut runner, &[found]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, quest), Zone::Graveyard, "{election}");
        assert_eq!(zone_of(&runner, found), Zone::Battlefield, "{election}");
        assert_eq!(zone_of(&runner, other), other_home, "{election}");
        // Known defect, not asserted: X is 4, so the found card should gain haste (CR 608.2c), but the haste
        // rider is lost.
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }
}

/// CR 701.23b would let these find nothing in the library too. The engine does not offer that yet, because their
/// later instructions are about "it" (into the hand, haste, attached to the source): a card must still be found.
#[test]
fn a_search_with_more_to_do_with_the_find_must_find_a_card() {
    for (name, x, wanted) in [
        ("Tower Winder", None, "Command Tower"),
        ("Vision Quest", Some(4), "Darksteel Myr"),
        ("Boonweaver Giant", None, "Pacifism"),
        ("Runed Crown", None, "Rune of Might"),
    ] {
        let mut scn = printed_board(2);
        let card = printed(&mut scn, P0, wanted, Zone::Library);
        let source = printed(&mut scn, P0, name, Zone::Hand);
        let mut runner = scn.build();
        let cast = runner.cast(source).accept_optional();
        match x {
            Some(x) => cast.x(x).resolve(),
            None => cast.resolve(),
        };
        elect_search_zones(&mut runner, P0, "Library");
        assert_offered(&runner, P0, &[card]);
        assert_refused(&mut runner, P0, GameAction::SelectCards { cards: vec![] });
        take(&mut runner, &[card]);
        assert_ne!(zone_of(&runner, card), Zone::Library, "{name}");
    }
}

/// CR 608.2c: "this way" is this search. A library searched earlier in the turn does not shuffle for a second
/// Finale of Devastation that leaves the library out.
#[test]
fn an_earlier_library_search_does_not_shuffle_for_a_later_graveyard_search() {
    let mut scn = printed_board(2);
    let in_library = printed(&mut scn, P0, "Llanowar Elves", Zone::Library);
    let in_graveyard = printed(&mut scn, P0, "Llanowar Elves", Zone::Graveyard);
    let first = printed(&mut scn, P0, "Finale of Devastation", Zone::Hand);
    let (mut runner, second) = finale(scn);
    for (spell, zones, found, expected) in [
        (first, "Library", in_library, (1, 1)),
        (second, "Graveyard", in_graveyard, (0, 0)),
    ] {
        let mut events = cast_finale(&mut runner, spell, 1);
        events.extend(elect_search_zones(&mut runner, P0, zones));
        events.extend(take(&mut runner, &[found]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, found), Zone::Battlefield);
        assert_eq!(library_actions(&events, P0), expected, "{zones}");
    }
}

/// CR 602.5 + CR 601.2h + CR 701.23a: Gate to the Afterlife. Its first ability gains 1 life and loots when a
/// creature dies; the sixth creature card in the graveyard then admits the search, whose election outlives the
/// Gate sacrificed to pay for it.
#[test]
fn gate_to_the_afterlife_loots_then_finds_the_gift_in_an_elected_zone() {
    for (zone, election, library) in [
        (Zone::Graveyard, "Graveyard", 0),
        (Zone::Hand, "Hand", 0),
        (Zone::Library, "Library", 1),
    ] {
        let mut scn = printed_board(2);
        let gate = printed(&mut scn, P0, "Gate to the Afterlife", Zone::Battlefield);
        for _ in 0..5 {
            printed(&mut scn, P0, "Grizzly Bears", Zone::Graveyard);
        }
        let sixth = printed(&mut scn, P0, "Grizzly Bears", Zone::Battlefield);
        let bolt = printed(&mut scn, P0, "Lightning Bolt", Zone::Hand);
        let gift = printed(&mut scn, P0, "God-Pharaoh's Gift", zone);
        let mut runner = scn.build();
        let ability_index = activated_index(&runner, gate);
        assert!(
            runner
                .act(GameAction::ActivateAbility {
                    source_id: gate,
                    ability_index,
                    payment_mode: CastPaymentMode::Auto,
                })
                .is_err(),
            "five creature cards are too few"
        );
        assert!(!runner.state().objects[&gate].tapped);

        let _ = runner.cast(bolt).target_object(sixth).commit();
        let drawn = runner.state().players[0].library[0];
        let mut looted = Vec::new();
        for _ in 0..8 {
            looted.extend(advance_until_stack_empty_and_collect_events(&mut runner));
            match runner.state().waiting_for.clone() {
                WaitingFor::OptionalEffectChoice { player: P0, .. } => looted.extend(act(
                    &mut runner,
                    GameAction::DecideOptionalEffect { accept: true },
                )),
                WaitingFor::DiscardChoice {
                    player: P0, cards, ..
                } => {
                    assert!(cards.contains(&drawn));
                    looted.extend(take(&mut runner, &[drawn]));
                }
                _ => break,
            }
        }
        assert_complete(runner.state());
        assert_eq!(runner.state().players[0].life, 21);
        assert_eq!(
            moves_of(&looted, drawn),
            [
                (Some(Zone::Library), Zone::Hand),
                (Some(Zone::Hand), Zone::Graveyard)
            ],
            "{election}"
        );

        let mut events = runner
            .activate(gate, ability_index)
            .resolve()
            .events()
            .to_vec();
        assert_eq!(zone_of(&runner, gate), Zone::Graveyard);
        assert_eq!(
            offered_search_zones(runner.state(), P0),
            THREE_ZONE_ELECTIONS
        );
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[gift]);
        events.extend(take(&mut runner, &[gift]));
        assert_complete(runner.state());
        assert_eq!(
            moves_of(&events, gift),
            [(Some(zone), Zone::Battlefield)],
            "{election}"
        );
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }
}

/// Last Light of Durin's Day with `counters` quest counters, a Mountain in hand and a Shivan Dragon in the hand
/// and the library; the Mountain has been played and the trigger waits on the stack.
fn last_light_triggered(counters: u32) -> (GameRunner, ObjectId, [ObjectId; 2], ObjectId) {
    let mut scn = printed_board(2);
    let last_light = printed(&mut scn, P0, "Last Light of Durin's Day", Zone::Battlefield);
    scn.with_counter(
        last_light,
        CounterType::Generic("quest".to_string()),
        counters,
    );
    let mountain = printed(&mut scn, P0, "Mountain", Zone::Hand);
    let dragons =
        [Zone::Hand, Zone::Library].map(|zone| printed(&mut scn, P0, "Shivan Dragon", zone));
    let disenchant = printed(&mut scn, P0, "Disenchant", Zone::Hand);
    let mut runner = scn.build();
    let card_id = runner.state().objects[&mountain].card_id;
    act(
        &mut runner,
        GameAction::PlayLand {
            object_id: mountain,
            card_id,
        },
    );
    assert_eq!(runner.state().stack.len(), 1, "the Mountain triggers");
    (runner, last_light, dragons, disenchant)
}

/// CR 608.2c + CR 608.2d: the sixth quest counter sacrifices Last Light of Durin's Day once, and only then is
/// its controller asked which zones to search. Five counters, or a Last Light already gone, ask nothing.
#[test]
fn last_light_of_durins_day_searches_only_after_its_sacrifice() {
    for (election, index, library) in [("Hand", 0, 0), ("Library", 1, 1)] {
        let (mut runner, last_light, dragons, _) = last_light_triggered(5);
        let mut events = advance_until_stack_empty_and_collect_events(&mut runner);
        assert_eq!(
            moves_of(&events, last_light),
            [(Some(Zone::Battlefield), Zone::Graveyard)]
        );
        assert_eq!(
            offered_search_zones(runner.state(), P0),
            ["Hand", "Library", "Hand + Library"]
        );
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[dragons[index]]);
        events.extend(take(&mut runner, &[dragons[index]]));
        assert_complete(runner.state());
        assert_eq!(moves_of(&events, dragons[index]).len(), 1, "{election}");
        assert_eq!(zone_of(&runner, dragons[index]), Zone::Battlefield);
        assert!(moves_of(&events, dragons[1 - index]).is_empty());
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }

    let (mut runner, last_light, dragons, _) = last_light_triggered(4);
    let events = advance_until_stack_empty_and_collect_events(&mut runner);
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, last_light), Zone::Battlefield);
    assert!(dragons.iter().all(|id| moves_of(&events, *id).is_empty()));

    let (mut runner, last_light, dragons, disenchant) = last_light_triggered(5);
    let _ = runner.cast(disenchant).target_object(last_light).commit();
    let events = advance_until_stack_empty_and_collect_events(&mut runner);
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, last_light), Zone::Graveyard);
    assert!(dragons.iter().all(|id| moves_of(&events, *id).is_empty()));
    assert_eq!(library_actions(&events, P0), (0, 0));
}

/// CR 702.29e: Mountaincycling searches the library, whatever else the card searches for.
#[test]
fn last_lights_mountaincycling_asks_no_zones() {
    let mut scn = printed_board(2);
    let last_light = printed(&mut scn, P0, "Last Light of Durin's Day", Zone::Hand);
    let mountain = printed(&mut scn, P0, "Mountain", Zone::Library);
    let mut runner = scn.build();
    let index = activated_index(&runner, last_light);
    let mut events = runner
        .activate(last_light, index)
        .resolve()
        .events()
        .to_vec();
    assert_offered(&runner, P0, &[mountain]);
    events.extend(take(&mut runner, &[mountain]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, last_light), Zone::Graveyard);
    assert_eq!(zone_of(&runner, mountain), Zone::Hand);
    assert_eq!(library_actions(&events, P0), (1, 1));
}

/// P0's upkeep with Sanctum of All, Honden of Cleansing Fire and `others` more Shrines, whose triggers wait on
/// the stack. The Shrine to be found lies in `zone`. Returns also how often each of the two triggered.
fn sanctum_upkeep(others: usize, zone: Zone) -> (GameRunner, ObjectId, [usize; 2]) {
    const OTHERS: [&str; 4] = [
        "Sanctum of Tranquil Light",
        "Sanctum of Stone Fangs",
        "Sanctum of Shattered Heights",
        "Sanctum of Fruitful Harvest",
    ];
    let mut scn = printed_board(2);
    scn.at_phase(Phase::Untap);
    let sanctum = printed(&mut scn, P0, "Sanctum of All", Zone::Battlefield);
    let honden = printed(&mut scn, P0, "Honden of Cleansing Fire", Zone::Battlefield);
    for name in &OTHERS[..others] {
        printed(&mut scn, P0, name, Zone::Battlefield);
    }
    let found = printed(&mut scn, P0, "Honden of Infinite Rage", zone);
    let mut runner = scn.build();
    runner.state_mut().active_player = P0;
    runner.advance_to_upkeep();
    if let WaitingFor::OrderTriggers { triggers, .. } = runner.state().waiting_for.clone() {
        act(
            &mut runner,
            GameAction::OrderTriggers {
                order: (0..triggers.len()).collect(),
            },
        );
    }
    let triggered = [sanctum, honden].map(|source| {
        runner
            .state()
            .stack
            .iter()
            .filter(|entry| entry.source_id == source)
            .count()
    });
    (runner, found, triggered)
}

/// CR 603.2 + CR 603.2d: Sanctum of All puts the found Shrine onto the battlefield during the upkeep, too late
/// for that Shrine's own upkeep trigger. At six Shrines another Shrine's trigger doubles and Sanctum's does not.
#[test]
fn sanctum_of_all_finds_a_shrine_that_misses_this_upkeep() {
    for (others, zone, election, library) in [
        (3, Zone::Graveyard, "Graveyard", 0),
        (4, Zone::Library, "Library", 1),
    ] {
        let (mut runner, found, triggered) = sanctum_upkeep(others, zone);
        assert_eq!(triggered, [1, if others == 4 { 2 } else { 1 }]);
        let mut events = advance_until_stack_empty_and_collect_events(&mut runner);
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::OptionalEffectChoice { player: P0, .. }
        ));
        events.extend(act(
            &mut runner,
            GameAction::DecideOptionalEffect { accept: true },
        ));
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[found]);
        events.extend(take(&mut runner, &[found]));
        assert_eq!(moves_of(&events, found), [(Some(zone), Zone::Battlefield)]);
        assert!(
            !runner
                .state()
                .stack
                .iter()
                .any(|entry| entry.source_id == found),
            "the found Shrine does not trigger this upkeep"
        );
        events.extend(advance_until_stack_empty_and_collect_events(&mut runner));
        assert_complete(runner.state());
        assert_eq!(runner.state().phase, Phase::Upkeep);
        assert_eq!(library_actions(&events, P0), (library, library));
    }

    let (mut runner, found, _) = sanctum_upkeep(3, Zone::Library);
    let mut events = advance_until_stack_empty_and_collect_events(&mut runner);
    events.extend(act(
        &mut runner,
        GameAction::DecideOptionalEffect { accept: false },
    ));
    events.extend(advance_until_stack_empty_and_collect_events(&mut runner));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, found), Zone::Library);
    assert_eq!(library_actions(&events, P0), (0, 0));
}

/// CR 701.23a: "graveyard, hand, and library" asks nothing and searches all three, and the library is shuffled
/// wherever the card was. CR 701.23b would allow
/// finding nothing in a hidden zone; the engine does not offer that here yet.
#[test]
fn conjunctive_searches_look_through_every_zone() {
    for (searcher, wanted) in [
        ("Kassandra, Eagle Bearer", "The Spear of Leonidas"),
        ("Shaun & Rebecca, Agents", "The Animus"),
    ] {
        for zone in [Zone::Graveyard, Zone::Hand, Zone::Library] {
            let mut scn = printed_board(2);
            let creature = printed(&mut scn, P0, searcher, Zone::Hand);
            let card = printed(&mut scn, P0, wanted, zone);
            let mut runner = scn.build();
            let mut events = cast_to_prompt(&mut runner, creature);
            assert_offered(&runner, P0, &[card]);
            assert_refused(&mut runner, P0, GameAction::SelectCards { cards: vec![] });
            events.extend(take(&mut runner, &[card]));
            assert_complete(runner.state());
            assert_eq!(
                zone_of(&runner, card),
                Zone::Battlefield,
                "{searcher} {zone:?}"
            );
            assert_eq!(library_actions(&events, P0), (1, 1), "{searcher} {zone:?}");
        }
    }
}

// ─────────────────────── Searches that put the card into the hand ───────────────────────

/// Liliana's Scorn at `victim` (a permanent of P1), with a Liliana, Death Mage in P0's library and graveyard,
/// resolved up to the election.
fn scorn(victim: &str) -> (GameRunner, Vec<GameEvent>, ObjectId, [ObjectId; 2]) {
    let mut scn = printed_board(2);
    let victim = printed(&mut scn, P1, victim, Zone::Battlefield);
    let spell = printed(&mut scn, P0, "Liliana's Scorn", Zone::Hand);
    let lilianas = [Zone::Graveyard, Zone::Library]
        .map(|zone| printed(&mut scn, P0, "Liliana, Death Mage", zone));
    let mut runner = scn.build();
    let events = runner
        .cast(spell)
        .target_object(victim)
        .accept_optional()
        .resolve()
        .events()
        .to_vec();
    (runner, events, victim, lilianas)
}

/// CR 608.2c: Liliana's Scorn puts the found card, and only it, into the hand.
#[test]
fn lilianas_scorn_delivers_only_the_found_card() {
    const DESTROYED: [(Option<Zone>, Zone); 1] = [(Some(Zone::Battlefield), Zone::Graveyard)];
    for (election, index, library) in [("Graveyard", 0, 0), ("Library", 1, 1)] {
        let (mut runner, mut events, bears, lilianas) = scorn("Grizzly Bears");
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[lilianas[index]]);
        events.extend(take(&mut runner, &[lilianas[index]]));
        assert_complete(runner.state());
        let arrivals = moves_of(&events, lilianas[index])
            .into_iter()
            .filter(|(from, to)| *from != Some(*to))
            .collect::<Vec<_>>();
        assert_eq!(arrivals.len(), 1, "{election}: {arrivals:?}");
        assert_eq!(arrivals[0].1, Zone::Hand, "{election}");
        assert!(moves_of(&events, lilianas[1 - index]).is_empty());
        assert_eq!(moves_of(&events, bears), DESTROYED);
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }
}

/// CR 608.2b + CR 702.12b: a target that cannot be destroyed is still legal and the search is still made; a
/// target that is gone stops the whole spell; a declined search asks no zones.
#[test]
fn lilianas_scorn_asks_for_zones_only_when_it_searches() {
    let (runner, _, myr, _) = scorn("Darksteel Myr");
    assert_eq!(zone_of(&runner, myr), Zone::Battlefield);
    assert_eq!(
        offered_search_zones(runner.state(), P0),
        ["Graveyard", "Library", "Graveyard + Library"]
    );

    for remove_the_target in [true, false] {
        let mut scn = printed_board(2);
        let bears = printed(&mut scn, P1, "Grizzly Bears", Zone::Battlefield);
        let spell = printed(&mut scn, P0, "Liliana's Scorn", Zone::Hand);
        let bolt = printed(&mut scn, P0, "Lightning Bolt", Zone::Hand);
        let liliana = printed(&mut scn, P0, "Liliana, Death Mage", Zone::Library);
        let mut runner = scn.build();
        let mut commit = runner.cast(spell).target_object(bears).commit();
        if remove_the_target {
            let _ = commit.cast(bolt).target_object(bears).commit();
        }
        let mut events = advance_until_stack_empty_and_collect_events(&mut runner);
        if !remove_the_target {
            assert!(matches!(
                runner.state().waiting_for,
                WaitingFor::OptionalEffectChoice { player: P0, .. }
            ));
            events.extend(act(
                &mut runner,
                GameAction::DecideOptionalEffect { accept: false },
            ));
        }
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, bears), Zone::Graveyard);
        assert_eq!(zone_of(&runner, liliana), Zone::Library);
        assert_eq!(library_actions(&events, P0), (0, 0));
    }
}

/// CR 701.23a: Captain Kirk, entering or attacking, may find a basic land card or Starship Enterprise, never a
/// nonbasic land, in the elected zone.
#[test]
fn captain_kirk_finds_either_named_or_basic_card() {
    let board = |kirk_in: Zone| {
        let mut scn = printed_board(2);
        let kirk = printed(&mut scn, P0, "Captain Kirk, Boldly Going", kirk_in);
        let forest = printed(&mut scn, P0, "Forest", Zone::Library);
        printed(&mut scn, P0, "Evolving Wilds", Zone::Library);
        let enterprise = printed(&mut scn, P0, "Starship Enterprise", Zone::Graveyard);
        printed(&mut scn, P0, "Evolving Wilds", Zone::Graveyard);
        (scn.build(), kirk, forest, enterprise)
    };

    let (mut runner, kirk, forest, _) = board(Zone::Hand);
    let mut events = cast_to_prompt(&mut runner, kirk);
    events.extend(elect_search_zones(&mut runner, P0, "Library"));
    assert_offered(&runner, P0, &[forest]);
    events.extend(take(&mut runner, &[forest]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, forest), Zone::Hand);
    assert_eq!(library_actions(&events, P0), (1, 1));

    let (mut runner, kirk, forest, enterprise) = board(Zone::Battlefield);
    runner.advance_to_combat();
    let mut events = runner
        .declare_attackers(&[(kirk, AttackTarget::Player(P1))])
        .expect("Kirk attacks")
        .events;
    events.extend(advance_until_stack_empty_and_collect_events(&mut runner));
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard"));
    assert_offered(&runner, P0, &[enterprise]);
    events.extend(take(&mut runner, &[enterprise]));
    assert_eq!(zone_of(&runner, enterprise), Zone::Hand);
    assert_eq!(zone_of(&runner, forest), Zone::Library);
    assert_eq!(library_actions(&events, P0), (0, 0));
}

/// CR 601.2f + CR 701.23a: The First Doctor's mandatory entry search, and Tale of Momo cast for its reduced
/// cost, both ask for zones and deliver to the hand.
#[test]
fn mandatory_hand_searches_deliver_from_the_elected_zone() {
    for (zone, election, library) in [
        (Zone::Graveyard, "Graveyard", 0),
        (Zone::Library, "Library", 1),
    ] {
        let mut scn = printed_board(2);
        let doctor = printed(&mut scn, P0, "The First Doctor", Zone::Hand);
        let tardis = printed(&mut scn, P0, "TARDIS", zone);
        let mut runner = scn.build();
        let mut events = cast_to_prompt(&mut runner, doctor);
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[tardis]);
        events.extend(take(&mut runner, &[tardis]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, tardis), Zone::Hand);
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );

        // One white mana is left for Tale of Momo ({2}{W}), so only the reduction lets it be cast.
        let mut scn = unfunded_board(2);
        scn.with_mana_pool(
            P0,
            vec![
                ManaUnit::new(ManaType::Red, ObjectId(0), false, vec![]),
                ManaUnit::new(ManaType::White, ObjectId(0), false, vec![]),
            ],
        );
        let bears = printed(&mut scn, P0, "Grizzly Bears", Zone::Battlefield);
        let bolt = printed(&mut scn, P0, "Lightning Bolt", Zone::Hand);
        let tale = printed(&mut scn, P0, "Tale of Momo", Zone::Hand);
        let ally = printed(&mut scn, P0, "Hada Freeblade", zone);
        let mut runner = scn.build();
        let _ = runner.cast(bolt).target_object(bears).resolve();
        assert_eq!(zone_of(&runner, bears), Zone::Graveyard);
        let mut events = cast_to_prompt(&mut runner, tale);
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[ally]);
        events.extend(take(&mut runner, &[ally]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, ally), Zone::Hand);
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }
}

// ─────────────────────── Searches with an announced target or a paid amount ───────────────────────

/// CR 303.4i + CR 608.2c: Arachnus Spinner puts the found Web onto the battlefield attached to its target.
#[test]
fn arachnus_spinner_attaches_the_found_web_to_its_target() {
    let mut scn = printed_board(2);
    let spinner = printed(&mut scn, P0, "Arachnus Spinner", Zone::Battlefield);
    let payer = printed(&mut scn, P0, "Giant Spider", Zone::Battlefield);
    let bears = printed(&mut scn, P1, "Grizzly Bears", Zone::Battlefield);
    let web = printed(&mut scn, P0, "Arachnus Web", Zone::Library);
    let mut runner = scn.build();
    let index = activated_index(&runner, spinner);
    let mut events = runner
        .activate(spinner, index)
        .target_object(bears)
        .pay_with(&[payer])
        .resolve()
        .events()
        .to_vec();
    assert!(runner.state().objects[&payer].tapped);
    assert!(!runner.state().objects[&spinner].tapped);
    events.extend(elect_search_zones(&mut runner, P0, "Library"));
    assert_offered(&runner, P0, &[web]);
    events.extend(take(&mut runner, &[web]));
    assert_complete(runner.state());
    assert_eq!(library_actions(&events, P0), (1, 1));
    assert_eq!(zone_of(&runner, web), Zone::Battlefield);
    assert_eq!(
        runner.state().objects[&web].attached_to,
        Some(AttachTarget::Object(bears))
    );
}

/// CR 107.3m + CR 701.23a: Invasion of Ikoria's enters trigger uses the X paid for the Siege after the
/// election, and never offers a Human.
#[test]
fn invasion_of_ikoria_keeps_its_paid_x_through_the_election() {
    for (zone, election, library) in [
        (Zone::Graveyard, "Graveyard", 0),
        (Zone::Library, "Library", 1),
    ] {
        let mut scn = printed_board(2);
        let siege = printed(&mut scn, P0, "Invasion of Ikoria", Zone::Hand);
        let bears = printed(&mut scn, P0, "Grizzly Bears", zone);
        printed(&mut scn, P0, "Shrine Keeper", zone);
        printed(&mut scn, P0, "Giant Spider", zone);
        let mut runner = scn.build();
        let mut events = runner.cast(siege).x(2).resolve().events().to_vec();
        // CR 310.12a: the Siege's protector is chosen as it enters.
        let WaitingFor::NamedChoice {
            player: P0,
            purpose: None,
            options,
            ..
        } = runner.state().waiting_for.clone()
        else {
            panic!(
                "expected the protector choice, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(options.len(), 1, "one opponent");
        events.extend(act(
            &mut runner,
            GameAction::ChooseOption {
                choice: options[0].clone(),
            },
        ));
        events.extend(advance_until_stack_empty_and_collect_events(&mut runner));
        assert_eq!(zone_of(&runner, siege), Zone::Battlefield);
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[bears]);
        events.extend(take(&mut runner, &[bears]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, bears), Zone::Battlefield);
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }
}

/// CR 701.17a: Say Its Name's spell half mills three cards and asks for no zones. Its graveyard ability is not
/// exercised: the cost "two other cards named Say Its Name" does not parse, so it can't be activated.
#[test]
fn say_its_name_mills_without_an_election() {
    for take_back in [false, true] {
        let mut scn = printed_board(2);
        let bears = printed(&mut scn, P0, "Grizzly Bears", Zone::Graveyard);
        let forest = printed(&mut scn, P0, "Forest", Zone::Graveyard);
        // Neither a creature nor a land.
        let bolt = printed(&mut scn, P0, "Lightning Bolt", Zone::Graveyard);
        let spell = printed(&mut scn, P0, "Say Its Name", Zone::Hand);
        let mut runner = scn.build();
        let milled: Vec<ObjectId> = runner.state().players[0].library.iter().copied().collect();
        assert_eq!(milled.len(), 3);
        let cast = runner.cast(spell);
        let mut events = if take_back {
            cast.accept_optional().resolve()
        } else {
            cast.decline_optional().resolve()
        }
        .events()
        .to_vec();
        if take_back {
            let WaitingFor::EffectZoneChoice { player, cards, .. } =
                runner.state().waiting_for.clone()
            else {
                panic!("which card to return: {:?}", runner.state().waiting_for);
            };
            assert_eq!(player, P0);
            assert!(cards.contains(&bears) && cards.contains(&forest) && !cards.contains(&bolt));
            events.extend(take(&mut runner, &[forest]));
        }
        assert_complete(runner.state());
        for id in milled {
            assert_eq!(
                moves_of(&events, id),
                [(Some(Zone::Library), Zone::Graveyard)]
            );
        }
        assert_eq!(zone_of(&runner, spell), Zone::Graveyard);
        assert_eq!(zone_of(&runner, bears), Zone::Graveyard);
        assert_eq!(zone_of(&runner, bolt), Zone::Graveyard);
        assert_eq!(
            zone_of(&runner, forest),
            if take_back {
                Zone::Hand
            } else {
                Zone::Graveyard
            }
        );
        assert_eq!(library_actions(&events, P0), (0, 0));
    }
}

/// CR 606.4 + CR 701.23a: Elspeth, Undaunted Hero pays two loyalty once and puts Sunlit Hoplite onto the
/// battlefield from the elected zone.
#[test]
fn elspeth_finds_a_hoplite_in_an_elected_zone() {
    for (zone, election, library) in [
        (Zone::Graveyard, "Graveyard", 0),
        (Zone::Library, "Library", 1),
    ] {
        let mut scn = printed_board(2);
        let elspeth = printed(&mut scn, P0, "Elspeth, Undaunted Hero", Zone::Battlefield);
        let hoplite = printed(&mut scn, P0, "Sunlit Hoplite", zone);
        let mut runner = scn.build();
        let loyalty = |runner: &GameRunner| {
            runner.state().objects[&elspeth]
                .counters(Reader::Outside)
                .get(&CounterType::Loyalty)
                .copied()
                .unwrap_or(0)
        };
        let before = loyalty(&runner);
        // The second loyalty ability, −2.
        let mut events = runner.activate(elspeth, 1).resolve().events().to_vec();
        assert_eq!(loyalty(&runner), before - 2);
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_offered(&runner, P0, &[hoplite]);
        events.extend(take(&mut runner, &[hoplite]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, hoplite), Zone::Battlefield);
        assert_eq!(loyalty(&runner), before - 2);
        assert_eq!(
            library_actions(&events, P0),
            (library, library),
            "{election}"
        );
    }
}

/// Elect the library and find nothing although `unfound` is there: the election and the empty answer move no
/// card at all, and the library is shuffled once.
fn assert_library_find_declined(runner: &mut GameRunner, unfound: ObjectId) {
    let homes = |runner: &GameRunner| {
        let mut homes: Vec<_> = runner
            .state()
            .objects
            .iter()
            .map(|(id, object)| (*id, object.zone))
            .collect();
        homes.sort_by_key(|(id, _)| id.0);
        homes
    };
    let before = homes(runner);
    let mut events = elect_search_zones(runner, P0, "Library");
    assert_offered(runner, P0, &[unfound]);
    events.extend(take(runner, &[]));
    assert_complete(runner.state());
    assert_eq!(homes(runner), before);
    assert!(!events
        .iter()
        .any(|event| matches!(event, GameEvent::ZoneChanged { .. })));
    assert_eq!(zone_of(runner, unfound), Zone::Library);
    assert_eq!(library_actions(&events, P0), (1, 1));
}

/// CR 701.23b + CR 701.24a: Elspeth's −2 may leave a Sunlit Hoplite in the library unfound.
#[test]
fn elspeth_may_find_nothing_in_the_library() {
    let mut scn = printed_board(2);
    let elspeth = printed(&mut scn, P0, "Elspeth, Undaunted Hero", Zone::Battlefield);
    let hoplite = printed(&mut scn, P0, "Sunlit Hoplite", Zone::Library);
    let mut runner = scn.build();
    runner.activate(elspeth, 1).resolve();
    assert_library_find_declined(&mut runner, hoplite);
    assert_eq!(zone_of(&runner, elspeth), Zone::Battlefield);
}

/// CR 701.23b + CR 701.24a: Agency Outfitter may leave a named card in the library unfound.
#[test]
fn agency_outfitter_may_find_nothing_in_the_library() {
    let mut scn = printed_board(2);
    let outfitter = printed(&mut scn, P0, "Agency Outfitter", Zone::Hand);
    let cap = printed(&mut scn, P0, "Thinking Cap", Zone::Library);
    let mut runner = scn.build();
    runner.cast(outfitter).accept_optional().resolve();
    assert_library_find_declined(&mut runner, cap);
    assert_eq!(zone_of(&runner, outfitter), Zone::Battlefield);
}

/// CR 701.23b + CR 701.24a: Invasion of Ikoria may leave a creature card in the library unfound.
#[test]
fn invasion_of_ikoria_may_find_nothing_in_the_library() {
    let mut scn = printed_board(2);
    let siege = printed(&mut scn, P0, "Invasion of Ikoria", Zone::Hand);
    let bears = printed(&mut scn, P0, "Grizzly Bears", Zone::Library);
    let mut runner = scn.build();
    runner.cast(siege).x(2).resolve();
    let WaitingFor::NamedChoice {
        purpose: None,
        options,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the protector choice, got {:?}",
            runner.state().waiting_for
        );
    };
    act(
        &mut runner,
        GameAction::ChooseOption {
            choice: options[0].clone(),
        },
    );
    advance_until_stack_empty_and_collect_events(&mut runner);
    assert_library_find_declined(&mut runner, bears);
    assert_eq!(zone_of(&runner, siege), Zone::Battlefield);
}

// ─────────────────────── Departures, other players, hidden cards, saved games ───────────────────────

/// Pass priority and answer the entry of `clone` as a copy of `copied`, up to an empty stack or the next
/// other question.
fn settle_entering_as_a_copy(runner: &mut GameRunner, copied: ObjectId) {
    for _ in 0..16 {
        let action = match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => return,
            WaitingFor::Priority { .. } => GameAction::PassPriority,
            WaitingFor::ReplacementChoice { .. } => GameAction::ChooseReplacement { index: 0 },
            WaitingFor::CopyTargetChoice { valid_targets, .. } => {
                assert!(valid_targets.contains(&copied));
                GameAction::ChooseTarget {
                    target: Some(TargetRef::Object(copied)),
                }
            }
            _ => return,
        };
        act(runner, action);
    }
    panic!("no stable point: {:?}", runner.state().waiting_for);
}

/// CR 113.7a + CR 400.7 + CR 400.2: P0's Clone, a copy of Dark Supplicant, leaves in response to the ability it
/// activated. Cloudshift returns it as a Grizzly Bears; Oblation shuffles it away and draws two cards. The
/// election is still Dark Supplicant's, named by the object that activated it. Neither the Bears nor the
/// card now hidden in a library or hand is its source, and no player is told that it is a Clone.
#[test]
fn an_election_names_the_source_that_activated_it() {
    for response in ["Cloudshift", "Oblation"] {
        let mut scn = printed_board(2);
        let theirs = printed(&mut scn, P1, "Dark Supplicant", Zone::Battlefield);
        let bears = printed(&mut scn, P1, "Grizzly Bears", Zone::Battlefield);
        let clerics: Vec<ObjectId> = (0..3)
            .map(|_| printed(&mut scn, P0, "Shrine Keeper", Zone::Battlefield))
            .collect();
        let clone = printed(&mut scn, P0, "Clone", Zone::Hand);
        let response_card = printed(&mut scn, P0, response, Zone::Hand);
        let mut runner = scn.build();
        let _ = runner.cast(clone).commit();
        settle_entering_as_a_copy(&mut runner, theirs);
        let copy = runner.state_mut().objects.get_mut(&clone).unwrap();
        assert_eq!(
            (copy.name.as_str(), copy.zone),
            ("Dark Supplicant", Zone::Battlefield)
        );
        copy.summoning_sick = false;
        let activated = ObjectIncarnationRef {
            object_id: clone,
            incarnation: copy.incarnation,
        };

        let ability_index = activated_index(&runner, clone);
        act(
            &mut runner,
            GameAction::ActivateAbility {
                source_id: clone,
                ability_index,
                payment_mode: CastPaymentMode::Auto,
            },
        );
        act(&mut runner, GameAction::SelectCards { cards: clerics });
        assert_eq!(runner.state().stack.len(), 1);
        let _ = runner.cast(response_card).target_object(clone).commit();
        settle_entering_as_a_copy(&mut runner, bears);

        assert_eq!(
            offered_search_zones(runner.state(), P0),
            THREE_ZONE_ELECTIONS
        );
        let successor = &runner.state().objects[&clone];
        assert_ne!(successor.incarnation, activated.incarnation, "{response}");
        if response == "Cloudshift" {
            assert_eq!(
                (successor.name.as_str(), successor.zone),
                ("Grizzly Bears", Zone::Battlefield)
            );
        } else {
            assert!(matches!(successor.zone, Zone::Library | Zone::Hand));
        }
        for viewer in [None, Some(P0), Some(P1)] {
            let waiting = match viewer {
                None => runner.state().waiting_for.clone(),
                Some(viewer) => filter_state_for_viewer(runner.state(), viewer).waiting_for,
            };
            let WaitingFor::NamedChoice {
                source: Some(source),
                ..
            } = waiting
            else {
                panic!("{response} {viewer:?}: a source-bound election, got {waiting:?}");
            };
            assert_eq!(source.prompt.identity.reference, activated, "{response}");
            assert_eq!(
                source.prompt.identity.expected_zone,
                Zone::Battlefield,
                "{response}"
            );
            assert_eq!(source.prompt.display_name, "Dark Supplicant", "{response}");
            assert_eq!(source.prompt.controller, P0, "{response}");
        }

        let events = elect_search_zones(&mut runner, P0, "Graveyard");
        assert_complete(runner.state());
        assert_eq!(library_actions(&events, P0), (0, 0), "{response}");
    }
}

/// Three players; P0's Finale of Devastation (X = 1) has reached its election with Llanowar Elves in P0's
/// graveyard and library.
fn three_player_finale(agent_for_p1: bool) -> (GameRunner, Vec<GameEvent>, [ObjectId; 2]) {
    let mut scn = printed_board(3);
    if agent_for_p1 {
        printed(&mut scn, P1, "Opposition Agent", Zone::Battlefield);
    }
    let elves =
        [Zone::Graveyard, Zone::Library].map(|zone| printed(&mut scn, P0, "Llanowar Elves", zone));
    let (mut runner, spell) = finale(scn);
    let events = cast_finale(&mut runner, spell, 1);
    assert_eq!(
        offered_search_zones(runner.state(), P0),
        ["Graveyard", "Library", "Graveyard + Library"]
    );
    (runner, events, elves)
}

fn concede(runner: &mut GameRunner, player: PlayerId) -> Vec<GameEvent> {
    apply(
        runner.state_mut(),
        player,
        GameAction::Concede { player_id: player },
    )
    .expect("a concession is accepted")
    .events
}

/// The election is gone with nothing searched, and a player still in the game decides next.
fn assert_election_abandoned(runner: &GameRunner, events: &[GameEvent], left: PlayerId) {
    assert!(runner.state().players[usize::from(left.0)].is_eliminated);
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::NamedChoice { .. } | WaitingFor::SearchChoice { .. }
        ),
        "a stranded prompt: {:?}",
        runner.state().waiting_for
    );
    let next = runner.state().waiting_for.acting_player();
    assert!(next.is_some_and(|player| player != left), "{next:?}");
    assert!(
        runner.state().resolution_stack.is_empty(),
        "stranded work: {:?}",
        runner.state().resolution_stack
    );
    for seat in [P0, P1, P2] {
        assert_eq!(library_actions(events, seat), (0, 0), "{seat:?}");
    }
}

/// CR 800.4a: the searching caster leaves with the spell and its unanswered election; a bystander's departure
/// leaves both in place.
#[test]
fn a_departing_searcher_takes_the_election_along() {
    let (mut runner, _, _) = three_player_finale(false);
    let events = concede(&mut runner, P0);
    assert_election_abandoned(&runner, &events, P0);

    let (mut runner, mut events, elves) = three_player_finale(false);
    events.extend(concede(&mut runner, P2));
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard"));
    events.extend(take(&mut runner, &[elves[0]]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, elves[0]), Zone::Battlefield);
    assert_eq!(library_actions(&events, P0), (0, 0));
}

/// SYNTHETIC: Auditore Ambush, whose printed "their library and/or graveyard" keeps searching both zones, with
/// only its zone policy changed to an election, so that the chooser (P1) is not the caster (P0). It shows whose
/// departure ends the prompt; it is not a claim about Auditore Ambush, and is never resolved.
fn auditore_ambush_with_an_election() -> GameRunner {
    fn elect(value: &mut serde_json::Value) {
        match value {
            serde_json::Value::Object(map) => {
                if map.contains_key("source_zones") {
                    map.insert("zone_policy".to_string(), "ChooseSubset".into());
                }
                map.values_mut().for_each(elect);
            }
            serde_json::Value::Array(items) => items.iter_mut().for_each(elect),
            _ => {}
        }
    }
    let mut scn = printed_board(3);
    let spell = printed(&mut scn, P0, "Auditore Ambush", Zone::Hand);
    printed(&mut scn, P1, "Ezio, Blade of Vengeance", Zone::Library);
    let mut runner = scn.build();
    let object = runner.state_mut().objects.get_mut(&spell).unwrap();
    let mut json = serde_json::to_value(&*object.abilities).unwrap();
    assert!(!json.to_string().contains("ChooseSubset"));
    elect(&mut json);
    assert!(json.to_string().contains("ChooseSubset"));
    let abilities: Vec<AbilityDefinition> = serde_json::from_value(json).unwrap();
    object.abilities = Arc::new(abilities.clone());
    object.base_abilities = Arc::new(abilities);
    let _ = runner.cast(spell).modes(&[1]).target_player(P1).resolve();
    let WaitingFor::NamedChoice {
        player,
        purpose: Some(NamedChoicePurpose::SearchZones),
        source: Some(source),
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected a source-bound election, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!((*player, source.prompt.controller), (P1, P0));
    assert_eq!(source.binding, NamedChoiceSourceBinding::ResolutionContext);
    assert_eq!(source.prompt.identity.reference.object_id, spell);
    runner
}

/// CR 800.4a: an election belongs both to the player choosing and to the controller of the search.
#[test]
fn an_election_ends_with_either_its_chooser_or_its_controller() {
    for leaver in [P0, P1] {
        let mut runner = auditore_ambush_with_an_election();
        let events = concede(&mut runner, leaver);
        assert_election_abandoned(&runner, &events, leaver);
    }
}

/// CR 723.5 + CR 701.23a: Opposition Agent's controller decides for an opponent searching a library, not for the
/// announcement of zones before it, and not for a search that leaves the library out.
#[test]
fn opposition_agent_takes_over_only_the_library_search() {
    let submitter = |runner: &GameRunner| authorized_submitter_for_player(runner.state(), P0);

    let (mut runner, mut events, elves) = three_player_finale(true);
    assert_eq!(submitter(&runner), P0, "the searcher announces the zones");
    events.extend(elect_search_zones(&mut runner, P0, "Graveyard"));
    assert_offered(&runner, P0, &[elves[0]]);
    assert_eq!(submitter(&runner), P0);
    events.extend(take(&mut runner, &[elves[0]]));
    assert_complete(runner.state());
    assert_eq!(zone_of(&runner, elves[0]), Zone::Battlefield);
    assert_eq!(library_actions(&events, P0), (0, 0));

    for (election, found) in [("Library", 1), ("Graveyard + Library", 0)] {
        let (mut runner, mut events, elves) = three_player_finale(true);
        events.extend(elect_search_zones(&mut runner, P0, election));
        assert_eq!(submitter(&runner), P1, "{election}");
        assert_refused(
            &mut runner,
            P0,
            GameAction::SelectCards {
                cards: vec![elves[found]],
            },
        );
        events.extend(take(&mut runner, &[elves[found]]));
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, elves[found]), Zone::Exile, "{election}");
        assert_eq!(library_actions(&events, P0), (1, 1), "{election}");
    }
}

/// CR 400.2 + CR 701.23a: the election shows nobody a hidden card. Only an elected library is then shown, and
/// only to its searcher.
#[test]
fn an_election_reveals_no_hidden_zone() {
    let sees = |runner: &GameRunner, viewer: PlayerId, id: ObjectId| {
        filter_state_for_viewer(runner.state(), viewer)
            .objects
            .get(&id)
            .is_some_and(|object| object.name == "Llanowar Elves")
    };
    for (election, searcher_sees_library) in [("Graveyard", false), ("Library", true)] {
        let (mut runner, _, elves) = three_player_finale(false);
        for viewer in [P0, P1, P2] {
            assert!(sees(&runner, viewer, elves[0]), "a graveyard is public");
            assert!(!sees(&runner, viewer, elves[1]), "{viewer:?}");
        }
        elect_search_zones(&mut runner, P0, election);
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::SearchChoice { player: P0, .. }
        ));
        assert_eq!(sees(&runner, P0, elves[1]), searcher_sees_library);
        for viewer in [P1, P2] {
            assert!(!sees(&runner, viewer, elves[1]), "{election} {viewer:?}");
        }
    }
}

/// CR 608.2d: a game saved at the election, and again at the search it opens, resumes where it was. The first
/// asks the same question; the second does not ask it again.
#[test]
fn a_saved_election_resumes_exactly_once() {
    let mut scn = printed_board(2);
    let theirs = printed(&mut scn, P1, "Scion of Darkness", Zone::Graveyard);
    let mut case = supplicant(scn, &[Zone::Graveyard, Zone::Library]);
    case.activate();
    let found = case.scion_in(Zone::Library);
    let reload = |runner: &GameRunner| {
        let state = restore_with_card_data(&save(runner)).expect("the saved game is admissible");
        assert!(state.waiting_for == runner.state().waiting_for);
        GameRunner::from_state(state)
    };

    let mut restored = reload(&case.runner);
    let mut finished = Vec::new();
    for runner in [&mut case.runner, &mut restored] {
        assert_eq!(
            offered_search_zones(runner.state(), P0),
            THREE_ZONE_ELECTIONS
        );
        for (actor, choice) in [(P0, "Library + Graveyard"), (P1, "Library")] {
            assert_refused(
                runner,
                actor,
                GameAction::ChooseOption {
                    choice: choice.to_string(),
                },
            );
        }
        let elected = elect_search_zones(runner, P0, "Library");
        assert_offered(runner, P0, &[found]);
        let mut again = reload(&*runner);
        assert_offered(&again, P0, &[found]);
        for runner in [runner, &mut again] {
            let mut events = elected.clone();
            events.extend(take(runner, &[found]));
            assert_complete(runner.state());
            assert_eq!(library_actions(&events, P0), (1, 1));
            assert_eq!(
                moves_of(&events, found),
                [(Some(Zone::Library), Zone::Battlefield)]
            );
            assert_eq!(zone_of(runner, theirs), Zone::Graveyard);
            finished.push(events.len());
        }
    }
    assert!(finished.windows(2).all(|pair| pair[0] == pair[1]));
}

/// Written by the engine before the election existed; see
/// `tests/fixtures/legacy_saves/pre_zone_election.provenance`.
const OLD_TOWER_WINDER_REPLAY: &[u8] =
    include_bytes!("../fixtures/pre_zone_election_v12_tower_winder.json");
const OLD_VERDANT_CRESCENDO_REPLAY: &[u8] =
    include_bytes!("../fixtures/pre_zone_election_v12_verdant_crescendo.json");
const OLD_TOWER_WINDER_SAVE: &[u8] =
    include_bytes!("../fixtures/legacy_saves/pre_zone_election/tower_winder_search.json.gz");
const OLD_VERDANT_CRESCENDO_SAVE: &[u8] =
    include_bytes!("../fixtures/legacy_saves/pre_zone_election/verdant_crescendo_search.json.gz");

fn old_recording(json: &[u8]) -> ReplayLog {
    let log: ReplayLog = serde_json::from_slice(json).expect("the old recording decodes");
    assert_eq!(log.format_version, Some(12));
    log
}

fn load_recording(log: ReplayLog) -> ReplayPlayer {
    let db = CardDatabase::from_integration_fixture().expect("integration card fixture");
    ReplayPlayer::load(log, Some(&Arc::new(db)), &ComboTable::default())
        .expect("the old recording loads")
}

/// CR 608.2d + CR 701.23a: the older engine opened Tower Winder's card choice without asking for its zones.
/// Its recording replays up to the action that opened the choice and is rejected there: when the replay
/// stops on that action, runs on to the recorded pick, or finds a concession next.
#[test]
fn an_old_recording_is_rejected_where_its_search_would_now_elect() {
    const OPENING: u32 = 39;
    let recorded = old_recording(OLD_TOWER_WINDER_REPLAY);
    assert_eq!(recorded.actions.len(), 41);
    let mut conceded = recorded.clone();
    conceded.actions.truncate(OPENING as usize + 1);
    conceded.push_action(P0, GameAction::Concede { player_id: P0 });
    for (log, target) in [
        (recorded.clone(), OPENING + 1),
        (recorded, 41),
        (conceded, OPENING + 2),
    ] {
        let mut player = load_recording(log);
        let before = player.seek(OPENING).expect("the unaffected prefix replays");
        assert_eq!(before.stack.len(), 1);
        let source = before.stack[0].source_id;
        assert_eq!(before.objects[&source].name, "Tower Winder");
        let error = player.seek(target).expect_err("the election is new");
        assert!(
            matches!(
                &error,
                ReplayError::Desync { index: OPENING, message }
                    if message.contains("replay format version 13")
                        && message.contains("which zones an \"and/or\" search looked through")
            ),
            "{error:?}"
        );
    }
}

/// CR 701.23a: Verdant Crescendo's "library and graveyard" asks nothing, so its old recording still replays
/// to the end the older engine reached.
#[test]
fn an_old_recording_of_a_fixed_search_still_replays() {
    let mut player = load_recording(old_recording(OLD_VERDANT_CRESCENDO_REPLAY));
    assert_eq!(player.len(), 100);
    let end = player.seek(100).expect("the whole recording replays");
    assert_complete(end);
    assert_eq!(end.objects[&ObjectId(53)].name, "Nissa, Nature's Artisan");
    assert_eq!(end.objects[&ObjectId(53)].zone, Zone::Hand);
    assert_eq!(end.players[0].library.len(), 48);
}

/// CR 608.2c + CR 608.2h: the older engine shuffled the caster's library after Surgical Extraction found
/// nothing, whoever owned the target. That recording is rejected at the empty pick, not before it; the one
/// where the caster owned the target replays to its end. See `tests/fixtures/empty_find_v12.provenance`.
#[test]
fn an_old_recording_is_rejected_at_an_empty_find_that_shuffled_the_wrong_library() {
    const PICK: u32 = 37;
    let recorded = old_recording(include_bytes!(
        "../fixtures/empty_find_v12_opponents_card.json"
    ));
    assert_eq!(recorded.actions.len(), 63);
    assert_eq!(
        recorded.actions[PICK as usize].action,
        GameAction::SelectCards { cards: vec![] }
    );
    for target in [PICK + 1, 63] {
        let mut player = load_recording(recorded.clone());
        let before = player.seek(PICK).expect("the unaffected prefix replays");
        assert!(matches!(
            before.waiting_for,
            WaitingFor::SearchChoice { player: P0, .. }
        ));
        let error = player
            .seek(target)
            .expect_err("another library is shuffled now");
        assert!(
            matches!(
                &error,
                ReplayError::Desync { index: PICK, message }
                    if message.contains("replay format version 13")
                        && message.contains("a search that found nothing")
            ),
            "{error:?}"
        );
    }

    let mut player = load_recording(old_recording(include_bytes!(
        "../fixtures/empty_find_v12_own_card.json"
    )));
    assert_eq!(player.len(), 94);
    // P0's library as the engine that wrote the recording had it right after the empty pick, action 68.
    const SHUFFLED: [u64; 51] = [
        3, 38, 32, 36, 16, 6, 8, 24, 35, 34, 44, 19, 54, 17, 13, 40, 15, 53, 51, 60, 45, 57, 30,
        52, 25, 50, 47, 37, 39, 12, 14, 27, 28, 18, 31, 20, 43, 23, 2, 56, 55, 9, 41, 26, 5, 42,
        10, 22, 58, 48, 1,
    ];
    let after_pick = player.seek(69).expect("the empty pick replays");
    assert!(after_pick.players[0]
        .library
        .iter()
        .copied()
        .eq(SHUFFLED.map(ObjectId)));
    player.seek(94).expect("the same library is shuffled");
}

/// CR 608.2d: saves the older engine wrote at a card choice load with current card data and finish from the
/// choice they hold. Neither goes back to ask for zones.
#[test]
fn old_saves_at_a_search_finish_from_their_stored_choice() {
    for (gz, name) in [
        (OLD_TOWER_WINDER_SAVE, "Command Tower"),
        (OLD_VERDANT_CRESCENDO_SAVE, "Nissa, Nature's Artisan"),
    ] {
        let saved: Value =
            serde_json::from_reader(flate2::read::GzDecoder::new(gz)).expect("the old save");
        let text = saved.to_string();
        assert!(!text.contains("zone_policy") && !text.contains("SearchZones"));
        let state = restore_with_card_data(&saved).expect("the old save is admissible");
        let mut runner = GameRunner::from_state(state);
        let found = ObjectId(53);
        assert_eq!(runner.state().objects[&found].name, name);
        assert_eq!(zone_of(&runner, found), Zone::Library);
        assert!(
            matches!(
                &runner.state().waiting_for,
                WaitingFor::SearchChoice { player: P0, cards, .. } if cards.contains(&found)
            ),
            "{name}: {:?}",
            runner.state().waiting_for
        );
        let events = take(&mut runner, &[found]);
        assert_complete(runner.state());
        assert_eq!(zone_of(&runner, found), Zone::Hand, "{name}");
        assert_eq!(
            performed(&events, P0, PlayerActionKind::ShuffledLibrary),
            1,
            "{name}"
        );
    }
}

/// CR 701.23a: a saved search that asks no zones carries neither new field, the shape every earlier version
/// wrote, and finishes from its own stored prompt.
#[test]
fn a_saved_conjunctive_search_needs_no_election_fields() {
    let mut scn = printed_board(2);
    let kassandra = printed(&mut scn, P0, "Kassandra, Eagle Bearer", Zone::Hand);
    let spear = printed(&mut scn, P0, "The Spear of Leonidas", Zone::Library);
    let mut runner = scn.build();
    cast_to_prompt(&mut runner, kassandra);
    assert_offered(&runner, P0, &[spear]);
    let saved = save(&runner);
    let text = saved.to_string();
    assert!(!text.contains("zone_policy") && !text.contains("SearchZones"));
    let mut restored = GameRunner::from_state(restore_with_card_data(&saved).expect("admissible"));
    let events = take(&mut restored, &[spear]);
    assert_complete(restored.state());
    assert_eq!(zone_of(&restored, spear), Zone::Battlefield);
    assert_eq!(performed(&events, P0, PlayerActionKind::ShuffledLibrary), 1);
}
