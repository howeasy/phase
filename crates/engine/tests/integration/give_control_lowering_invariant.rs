//! "[Player] gains control of [object]" — the recipient is declared only when the card prints "target".
//!
//! CR 115.1: only an ability that says "target" has targets. A declared player recipient
//! (`GiveControl { recipient: Player | Typed { controller: Opponent } }`) is read as a target slot
//! of the ability, so a clause that prints no "target" must never lower to it. CR 608.2d: the
//! opponent in "an opponent of your choice gains control of it" / "you may have an opponent gain
//! control of it" is chosen by the controller while the effect resolves; the chain is
//! `Choose(Opponent)` then `GiveControl` to the chosen player (CR 613.1b: control changes in layer 2).
//!
//! Real cards (Oracle text and rulings fetched from Scryfall, 2026-11-16):
//!
//! * Vislor Turlough — "Deal with the Black Guardian — When Vislor Turlough enters, you may have an
//!   opponent gain control of it. If you do, it's goaded for as long as they control it." Its goad
//!   clause is a separate gap, so the card stays unsupported; only the handoff is asserted.
//! * Khârn the Betrayer — "The Betrayer — If damage would be dealt to Khârn the Betrayer, prevent that
//!   damage and an opponent of your choice gains control of it." Ruling 2022-10-07: "An opponent
//!   gaining control of it is part of the replacement effect and happens immediately".
//! * Harmless Offering — "Target opponent gains control of target permanent you control." (declared:
//!   the opponent is a printed target). The declared-shape sibling: its lowering must not change.
//!   The runtime row is three players and names the second opponent, so it discriminates the
//!   announcement (slot 0) from a unique-opponent fallback.
//! * Akroan Horse — "When this creature enters, an opponent gains control of it." Ruling 2013-09-15:
//!   "doesn't target any opponent. In a multiplayer game, you choose the opponent as the ability
//!   resolves." — the supported chosen-at-resolution sibling, unchanged by this lowering.
//!
//! Isolated reverts (each flips the named tests):
//! R1 `give_control_recipient_binding` returns `Declared` for a player population without a target (the
//! old unconditional rewrite, parse-identical to base): `kharn_*`, `vislor_turlough_accepted_*` and the
//! shape test fail; the declined-Vislor, Akroan and Harmless Offering rows still pass (preserved
//! behavior). R2 `lower_give_control_to_chosen_opponent` returns `None` while the guard stays (the clause
//! becomes `Unimplemented`): `kharn_*`, both Vislor tests and the shape test fail, the siblings pass.

use engine::game::layers::evaluate_layers;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::parser::parse_oracle_text;
use engine::types::actions::GameAction;
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;
use serde_json::Value;

const P2: PlayerId = PlayerId(2);

const VISLOR_TURLOUGH: &str = "Deal with the Black Guardian — When Vislor Turlough enters, you may have an opponent gain control of it. If you do, it's goaded for as long as they control it.\nAt the beginning of your end step, draw a card, then you lose life equal to the number of cards in your hand.\nDoctor's companion (You can have two commanders if the other is the Doctor.)";
const KHARN_THE_BETRAYER: &str = "Berzerker — Khârn the Betrayer attacks or blocks each combat if able.\nSigil of Corruption — When you lose control of Khârn the Betrayer, draw two cards.\nThe Betrayer — If damage would be dealt to Khârn the Betrayer, prevent that damage and an opponent of your choice gains control of it.";
const HARMLESS_OFFERING: &str = "Target opponent gains control of target permanent you control.";
const AKROAN_HORSE: &str = "Defender\nWhen this creature enters, an opponent gains control of it.\nAt the beginning of your upkeep, each opponent creates a 1/1 white Soldier creature token.";
const LIGHTNING_BOLT: &str = "Lightning Bolt deals 3 damage to any target.";

fn three_player_scenario() -> GameScenario {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    for player in [P0, P1, P2] {
        // Fictional padding: these boards need library depth only.
        for _ in 0..6 {
            scenario.add_card_to_library_top(player, "Deck Filler");
        }
    }
    scenario
}

fn controller_of(runner: &mut GameRunner, id: ObjectId) -> PlayerId {
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    runner.state().objects[&id].controller
}

/// CR 115.1: no target selection is offered, and nothing on the stack carries a player target.
fn assert_no_player_target_slot(runner: &GameRunner, what: &str) {
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. } | WaitingFor::TriggerTargetSelection { .. }
        ),
        "{what}: a clause that prints no \"target\" must not offer a target slot, got {:?}",
        runner.state().waiting_for
    );
    for entry in runner.state().stack.iter() {
        assert!(
            entry.ability().is_none_or(|ability| ability
                .targets
                .iter()
                .all(|t| !matches!(t, engine::types::ability::TargetRef::Player(_)))),
            "{what}: a stack entry carries a player target"
        );
    }
}

/// CR 608.2d: the controller is asked to choose among the opponents only.
fn assert_opponent_choice(runner: &GameRunner, chooser: PlayerId, what: &str) {
    match &runner.state().waiting_for {
        WaitingFor::NamedChoice {
            player, options, ..
        } => {
            assert_eq!(*player, chooser, "{what}: the controller chooses");
            assert!(
                options.iter().any(|option| option == "1")
                    && options.iter().any(|option| option == "2"),
                "{what}: both opponents are offered, got {options:?}"
            );
            assert!(
                !options.iter().any(|option| option == "0"),
                "{what}: the controller is not an opponent, got {options:?}"
            );
        }
        other => panic!("{what}: expected the opponent choice, got {other:?}"),
    }
}

/// Every `GiveControl` effect under a serialized parse tree (abilities, triggers, replacements).
fn give_control_recipients(tree: &Value, out: &mut Vec<Value>) {
    match tree {
        Value::Object(map) => {
            if map.get("type").and_then(Value::as_str) == Some("GiveControl") {
                out.push(map["recipient"].clone());
            }
            map.values().for_each(|v| give_control_recipients(v, out));
        }
        Value::Array(items) => items.iter().for_each(|v| give_control_recipients(v, out)),
        _ => {}
    }
}

fn recipients_of(oracle: &str, name: &str, types: &[&str]) -> Vec<Value> {
    let types: Vec<String> = types.iter().map(|s| s.to_string()).collect();
    let parsed = parse_oracle_text(oracle, name, &[], &types, &[]);
    let tree = serde_json::to_value((&parsed.abilities, &parsed.triggers, &parsed.replacements))
        .expect("parse tree serializes");
    let mut out = Vec::new();
    give_control_recipients(&tree, &mut out);
    out
}

fn is_declared_player_recipient(recipient: &Value) -> bool {
    recipient.get("type").and_then(Value::as_str) == Some("Player")
        || (recipient.get("type").and_then(Value::as_str) == Some("Typed")
            && recipient.get("controller").and_then(Value::as_str) == Some("Opponent")
            && recipient["type_filters"]
                .as_array()
                .is_some_and(Vec::is_empty)
            && recipient["properties"]
                .as_array()
                .is_some_and(Vec::is_empty))
}

fn is_chosen_player_recipient(recipient: &Value) -> bool {
    recipient["controller"]["ChosenPlayer"]["index"] == 0
}

/// SHAPE (CR 115.1): the non-targeted wordings never carry the declared recipient shape; the
/// reach guard in each leg is the positive shape it lowers to instead.
#[test]
fn only_printed_target_wordings_lower_to_the_declared_recipient() {
    let vislor = recipients_of(VISLOR_TURLOUGH, "Vislor Turlough", &["Creature"]);
    assert_eq!(vislor.len(), 1, "Vislor lowers one handoff, got {vislor:?}");
    assert!(
        !is_declared_player_recipient(&vislor[0]) && is_chosen_player_recipient(&vislor[0]),
        "\"you may have an opponent gain control of it\" binds the chosen opponent: {vislor:?}"
    );

    let kharn = recipients_of(KHARN_THE_BETRAYER, "Khârn the Betrayer", &["Creature"]);
    assert_eq!(kharn.len(), 1, "Khârn lowers one handoff, got {kharn:?}");
    assert!(
        !is_declared_player_recipient(&kharn[0]) && is_chosen_player_recipient(&kharn[0]),
        "\"an opponent of your choice gains control of it\" binds the chosen opponent: {kharn:?}"
    );

    // Declared sibling: "Target opponent gains control of ..." keeps the declared shape.
    let offering = recipients_of(HARMLESS_OFFERING, "Harmless Offering", &["Sorcery"]);
    assert_eq!(offering.len(), 1);
    assert!(
        is_declared_player_recipient(&offering[0]),
        "\"Target opponent gains control of ...\" stays a declared recipient: {offering:?}"
    );
}

/// B4: "you may have an opponent gain control of it" — accepted, the controller chooses P2 while the
/// ETB trigger resolves (CR 608.2d); P2 controls Vislor Turlough (CR 613.1b). No player target slot
/// exists at any point (CR 115.1; the trigger prints no "target").
#[test]
fn vislor_turlough_accepted_etb_hands_it_to_the_chosen_opponent() {
    let mut scenario = three_player_scenario();
    let vislor = scenario
        .add_creature_to_hand_from_oracle(P0, "Vislor Turlough", 2, 5, VISLOR_TURLOUGH)
        .with_mana_cost(ManaCost::Cost {
            generic: 3,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    // Printed {3}{B}: four real untapped lands pay through the production
    // auto-tap path.
    for _ in 0..4 {
        scenario.add_basic_land(P0, ManaColor::Black);
    }
    let mut runner = scenario.build();

    let outcome = runner.cast(vislor).commit().stop_at_optional().resolve();
    let WaitingFor::OptionalEffectChoice { player, .. } = outcome.final_waiting_for().clone()
    else {
        panic!(
            "expected the optional \"you may have an opponent gain control\" prompt, got {:?}",
            outcome.final_waiting_for()
        );
    };
    assert_eq!(player, P0, "the controller decides whether to hand it over");
    assert_no_player_target_slot(&runner, "Vislor Turlough ETB");

    runner
        .act(GameAction::DecideOptionalEffect { accept: true })
        .expect("accepting the optional effect is legal");
    assert_opponent_choice(&runner, P0, "Vislor Turlough");
    assert_no_player_target_slot(&runner, "Vislor Turlough choice");

    runner
        .act(GameAction::ChooseOption {
            choice: "2".to_string(),
        })
        .expect("choosing P2 is legal");
    for _ in 0..4 {
        if runner.state().stack.is_empty() {
            break;
        }
        runner.pass_both_players();
    }
    assert_eq!(
        controller_of(&mut runner, vislor),
        P2,
        "the chosen opponent (P2, not P1) gains control of Vislor Turlough"
    );
    assert_eq!(runner.state().objects[&vislor].zone, Zone::Battlefield);
}

/// B4d (declined branch, reach guard for the leg above): declining keeps control and asks no choice.
#[test]
fn vislor_turlough_declined_etb_keeps_control_and_asks_no_choice() {
    let mut scenario = three_player_scenario();
    let vislor = scenario
        .add_creature_to_hand_from_oracle(P0, "Vislor Turlough", 2, 5, VISLOR_TURLOUGH)
        .with_mana_cost(ManaCost::Cost {
            generic: 3,
            shards: vec![ManaCostShard::Black],
        })
        .id();
    // Printed {3}{B}: four real untapped lands pay through the production
    // auto-tap path.
    for _ in 0..4 {
        scenario.add_basic_land(P0, ManaColor::Black);
    }
    let mut runner = scenario.build();

    let outcome = runner.cast(vislor).commit().stop_at_optional().resolve();
    assert!(
        matches!(
            outcome.final_waiting_for(),
            WaitingFor::OptionalEffectChoice { .. }
        ),
        "the optional prompt is the reach guard for the decline branch, got {:?}",
        outcome.final_waiting_for()
    );
    runner
        .act(GameAction::DecideOptionalEffect { accept: false })
        .expect("declining the optional effect is legal");
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::NamedChoice { .. }
                | WaitingFor::TargetSelection { .. }
                | WaitingFor::TriggerTargetSelection { .. }
        ),
        "declining asks no opponent choice and offers no target, got {:?}",
        runner.state().waiting_for
    );
    assert_eq!(controller_of(&mut runner, vislor), P0);
}

/// Khârn's own replacement shape: the damage replacement for Khârn the Betrayer carries a chosen
/// continuation (no target). Lightning Bolt deals 3 damage to Khârn (5/1); the damage is prevented,
/// the controller chooses P2 as the replacement applies (CR 608.2d, ruling 2022-10-07), P2 gains
/// control (CR 613.1b) and Khârn stays on the battlefield (the damage was prevented, CR 615.1).
#[test]
fn kharn_the_betrayer_replacement_hands_it_to_the_chosen_opponent() {
    let mut scenario = three_player_scenario();
    let kharn = scenario
        .add_creature_from_oracle(P0, "Khârn the Betrayer", 5, 1, KHARN_THE_BETRAYER)
        .id();
    let bolt = scenario
        .add_spell_to_hand_from_oracle(P0, "Lightning Bolt", true, LIGHTNING_BOLT)
        .with_mana_cost(ManaCost::Cost {
            generic: 0,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    // Printed {R}: one real untapped land pays through the production auto-tap
    // path.
    scenario.add_basic_land(P0, ManaColor::Red);
    let mut runner = scenario.build();

    let outcome = runner.cast(bolt).target_object(kharn).commit().resolve();
    assert_opponent_choice(&runner, P0, "Khârn the Betrayer replacement");
    assert_no_player_target_slot(&runner, "Khârn the Betrayer replacement");
    drop(outcome);

    runner
        .act(GameAction::ChooseOption {
            choice: "2".to_string(),
        })
        .expect("choosing P2 is legal");
    for _ in 0..4 {
        if runner.state().stack.is_empty() {
            break;
        }
        runner.pass_both_players();
    }
    assert_eq!(runner.state().objects[&kharn].zone, Zone::Battlefield);
    assert_eq!(
        controller_of(&mut runner, kharn),
        P2,
        "the opponent the controller chose (P2, not P1) gains control of Khârn"
    );
    assert_eq!(
        runner.state().objects[&kharn].damage_marked,
        0,
        "the damage was prevented by the same replacement"
    );
}

/// Declared sibling (CR 115.1, CR 102.3, CR 601.2c): "Target opponent gains control of target
/// permanent you control" announces the recipient as target slot 0 and the permanent as slot 1.
/// Three players make the row discriminating: P2 is the second opponent, so a unique-opponent
/// fallback cannot elect it, and only the announced player slot can.
#[test]
fn harmless_offering_three_players_hands_it_to_the_chosen_opponent() {
    let mut scenario = three_player_scenario();
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let offering = scenario
        .add_spell_to_hand_from_oracle(P0, "Harmless Offering", false, HARMLESS_OFFERING)
        .with_mana_cost(ManaCost::Cost {
            generic: 2,
            shards: vec![ManaCostShard::Red],
        })
        .id();
    // Printed {2}{R}: three real untapped lands pay through the production
    // auto-tap path.
    for _ in 0..3 {
        scenario.add_basic_land(P0, ManaColor::Red);
    }
    let mut runner = scenario.build();

    let outcome = runner
        .cast(offering)
        .target_player(P2)
        .target_object(bears)
        .resolve();
    drop(outcome);
    assert_eq!(
        controller_of(&mut runner, bears),
        P2,
        "the declared recipient (P2, not P1) gains control of the chosen permanent"
    );
}

/// Supported chosen-at-resolution sibling: Akroan Horse's ETB hands it to the chosen opponent in
/// a three-player game and offers no player target.
#[test]
fn akroan_horse_etb_still_hands_it_to_the_chosen_opponent_in_three_players() {
    let mut scenario = three_player_scenario();
    let horse = scenario
        .add_creature_to_hand_from_oracle(P0, "Akroan Horse", 0, 4, AKROAN_HORSE)
        .as_artifact_creature()
        .with_subtypes(vec!["Horse"])
        .with_mana_cost(ManaCost::generic(4))
        .id();
    // Printed {4}: four real untapped lands pay through the production
    // auto-tap path.
    for _ in 0..4 {
        scenario.add_basic_land(P0, ManaColor::White);
    }
    let mut runner = scenario.build();

    let outcome = runner.cast(horse).choose_option("2").resolve();
    drop(outcome);
    assert_eq!(controller_of(&mut runner, horse), P2);
}
