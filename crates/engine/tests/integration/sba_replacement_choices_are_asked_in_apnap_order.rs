//! CR 616.1 + CR 101.4: when simultaneous deaths each need their controller to
//! order replacement effects, those choices are made in APNAP order. The
//! battlefield order in which the deaths were discovered is not that order.

use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::game_state::WaitingFor;
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const REST_IN_PEACE: &str = "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.";
const LEYLINE_OF_THE_VOID: &str = "If this card is in your opening hand, you may begin the game with it on the battlefield.\nIf a card would be put into an opponent's graveyard from anywhere, exile it instead.";
const PYROCLASM: &str = "Pyroclasm deals 2 damage to each creature.";

fn answer_replacement_prompts(runner: &mut GameRunner) {
    for _ in 0..24 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ReplacementChoice { .. } => {
                runner
                    .act(GameAction::ChooseReplacement { index: 0 })
                    .expect("the offered replacement is answerable");
            }
            WaitingFor::ReplacementDecisionOrder { objects, .. } => {
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![objects[0]],
                    })
                    .expect("the held decision is selectable");
            }
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => return,
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("priority passes");
            }
            other => panic!("unexpected prompt: {other:?}"),
        }
    }
    panic!("replacement prompts did not settle");
}

/// P0 is active and controls Rest in Peace and Leyline of the Void. P2's
/// Grizzly Bears entered before P1's, so the SBA population discovers P2's
/// death first, but CR 616.1 + CR 101.4 ask P1 (the APNAP-first affected
/// controller) for their order first.
#[test]
fn sba_replacement_choices_are_asked_in_apnap_order() {
    let p2 = PlayerId(2);
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let rest_in_peace = scenario
        .add_enchantment_from_oracle(P0, "Rest in Peace", REST_IN_PEACE)
        .id();
    let leyline = scenario
        .add_enchantment_from_oracle(P0, "Leyline of the Void", LEYLINE_OF_THE_VOID)
        .id();
    // Battlefield order is the opposite of APNAP order.
    let p2_bears = scenario.add_creature(p2, "Grizzly Bears", 2, 2).id();
    let p1_bears = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let pyroclasm = scenario
        .add_spell_to_hand_from_oracle(P0, "Pyroclasm", false, PYROCLASM)
        .id();
    let mut runner = scenario.build();
    for (id, name) in [
        (rest_in_peace, "Rest in Peace"),
        (leyline, "Leyline of the Void"),
    ] {
        assert!(
            !runner.state().objects[&id]
                .replacement_definitions
                .is_empty(),
            "reach guard: {name} carries its graveyard replacement"
        );
    }

    let paused = runner.cast(pyroclasm).resolve();
    let WaitingFor::ReplacementChoice { player, .. } = paused.final_waiting_for() else {
        panic!(
            "premise: the first simultaneous death asks its controller for the redirect order, got {:?}",
            paused.final_waiting_for()
        );
    };
    assert_eq!(
        *player, P1,
        "CR 616.1 + CR 101.4: P1's choice is made before P2's, whatever the battlefield order"
    );

    answer_replacement_prompts(&mut runner);
    for (id, name) in [(p1_bears, "P1's Bears"), (p2_bears, "P2's Bears")] {
        assert_eq!(
            runner.state().objects[&id].zone,
            Zone::Exile,
            "{name} stays redirected by Rest in Peace / Leyline of the Void"
        );
    }
}
