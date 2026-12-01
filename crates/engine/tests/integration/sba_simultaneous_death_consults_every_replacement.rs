//! CR 704.3 + CR 614.4: one state-based death check is a single simultaneous
//! event, so every co-dying replacement source is still on the battlefield
//! while each member's replacement is consulted. A pause answers one member's
//! order; it never delivers that member before the rest are consulted.

use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::{AlternativeCastDecision, GameAction};
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const ETCHING: &str =
    "Haste\nIf a creature dealt damage this turn by a source you controlled would die, exile it instead.";
const SAMURAI: &str = "Bushido 1 (Whenever this creature blocks or becomes blocked, it gets +1/+1 until end of turn.)\nIf a permanent would be put into a graveyard, exile it instead.";
const PYROCLASM: &str = "Pyroclasm deals 2 damage to each creature.";
const KALITAS: &str = "Lifelink\nIf a nontoken creature an opponent controls would die, instead exile that card and create a 2/2 black Zombie creature token.";
const MAGMA_SPRAY: &str = "Magma Spray deals 2 damage to target creature. If that creature would die this turn, exile it instead.";
const ELECTRICKERY: &str = "Electrickery deals 1 damage to target creature you don't control.\nOverload {1}{R} (You may cast this spell for its overload cost. If you do, change \"target\" in its text to \"each.\")";

/// Answer every replacement prompt in APNAP order until the stack is empty.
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

/// Etching of Kumano and Samurai of the Pale Curtain are both dying to
/// Pyroclasm together with a Grizzly Bears. Etching's replacement ("If a
/// creature dealt damage this turn by a source you controlled would die, exile
/// it instead") and Samurai's replacement ("If a permanent would be put into a
/// graveyard, exile it instead") both apply to every one of those deaths.
/// Answering Etching's order must not deliver it before the Bears is consulted,
/// so the Bears is exiled while both redirect sources are still present.
#[test]
fn sba_simultaneous_deaths_consult_every_co_dying_replacement() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let etching = scenario
        .add_creature_from_oracle(P0, "Etching of Kumano", 2, 2, ETCHING)
        .id();
    let samurai = scenario
        .add_creature_from_oracle(P1, "Samurai of the Pale Curtain", 2, 2, SAMURAI)
        .id();
    let bears = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let pyroclasm = scenario
        .add_spell_to_hand_from_oracle(P0, "Pyroclasm", false, PYROCLASM)
        .id();
    let mut runner = scenario.build();
    assert!(
        !runner.state().objects[&etching]
            .replacement_definitions
            .is_empty(),
        "reach guard: Etching of Kumano carries its would-die replacement"
    );
    assert!(
        !runner.state().objects[&samurai]
            .replacement_definitions
            .is_empty(),
        "reach guard: Samurai of the Pale Curtain carries its graveyard replacement"
    );

    let paused = runner.cast(pyroclasm).resolve();
    let WaitingFor::ReplacementChoice { player, .. } = paused.final_waiting_for() else {
        panic!(
            "premise: the first member's two competing redirects ask for an order, got {:?}",
            paused.final_waiting_for()
        );
    };
    assert_eq!(
        *player, P0,
        "CR 616.1: Etching of Kumano's controller orders its own death first (CR 101.4)"
    );

    // CR 704.3 + CR 614.4: the answer chooses one order for one member. No
    // member has been delivered yet, because the other co-dying choices are
    // still outstanding.
    runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .expect("Etching's order is answerable");
    {
        let state = runner.state();
        assert!(
            !matches!(state.waiting_for, WaitingFor::Priority { .. }),
            "the remaining co-dying choices are still asked, got {:?}",
            state.waiting_for
        );
        for (id, name) in [(etching, "Etching"), (samurai, "Samurai"), (bears, "Bears")] {
            assert_eq!(
                state.objects[&id].zone,
                Zone::Battlefield,
                "CR 704.3: {name} must not be delivered before every simultaneous death is consulted"
            );
        }
    }

    answer_replacement_prompts(&mut runner);
    for (id, name) in [(etching, "Etching"), (samurai, "Samurai"), (bears, "Bears")] {
        assert_eq!(
            runner.state().objects[&id].zone,
            Zone::Exile,
            "CR 614.4: {name} must be exiled by a replacement that still existed when the death event happened"
        );
    }
}

fn zone_of(runner: &GameRunner, id: ObjectId) -> Zone {
    runner.state().objects[&id].zone
}

/// Start `player`'s priority window without advancing the phase. When the
/// active player passes, the next player in turn order receives priority
/// (CR 117.3d); the instant-speed setup below is cast in that main-phase window.
fn hold_priority(runner: &mut GameRunner, player: PlayerId) {
    runner.state_mut().priority_player = player;
    runner.state_mut().waiting_for = WaitingFor::Priority { player };
}

/// Electrickery's overload cost is {1}{R}; both pips may be paid with red.
fn give_red(runner: &mut GameRunner, player: PlayerId, count: usize) {
    let dummy = ObjectId(0);
    let pool = &mut runner
        .state_mut()
        .players
        .iter_mut()
        .find(|p| p.id == player)
        .unwrap()
        .mana_pool;
    for _ in 0..count {
        pool.add(ManaUnit::new(ManaType::Red, dummy, false, vec![]));
    }
}

/// CR 109.5: the Zombie Kalitas creates belongs to its controller (P1).
fn zombie_controllers(runner: &GameRunner) -> Vec<PlayerId> {
    runner
        .state()
        .battlefield
        .iter()
        .filter_map(|id| runner.state().objects.get(id))
        .filter(|object| {
            object.is_token
                && object
                    .card_types
                    .subtypes
                    .iter()
                    .any(|subtype| subtype == "Zombie")
        })
        .map(|object| object.controller)
        .collect()
}

/// Reviewer witness: P1 controls Etching of Kumano, a Hill Giant and Kalitas,
/// Traitor of Ghet. P0's two Grizzly Bears each took 1 from P1's overloaded
/// Electrickery; P0's Magma Spray dealt 2 to the Giant and its one-shot "exile
/// instead" rider is spent when the Giant's destruction is approved. P0's
/// Pyroclasm then kills the Etching, the Giant and both Bears in one state-based
/// action event.
///
/// CR 704.3: all of those deaths are one simultaneous event. The approved
/// prefix (Etching, then the Giant whose approval spent the Magma Spray rider)
/// must stay on the battlefield while P0 answers the Bears' Etching/Kalitas
/// choices, so Etching is still an applicable replacement (CR 614.4) and P0 can
/// choose it for both Bears. Delivering it early would leave Kalitas as the only
/// option and give P1 two Zombies.
#[test]
fn consumed_one_shot_approval_does_not_deliver_etching_before_the_bears_choice() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let etching = scenario
        .add_creature_from_oracle(P1, "Etching of Kumano", 2, 2, ETCHING)
        .id();
    let giant = scenario.add_creature(P1, "Hill Giant", 3, 3).id();
    let kalitas = scenario
        .add_creature_from_oracle(P1, "Kalitas, Traitor of Ghet", 3, 4, KALITAS)
        .id();
    let bears = [
        scenario.add_creature(P0, "Grizzly Bears", 2, 2).id(),
        scenario.add_creature(P0, "Grizzly Bears", 2, 2).id(),
    ];
    let electrickery = {
        let mut builder = scenario.add_spell_to_hand(P1, "Electrickery", true);
        builder.from_oracle_text_with_keywords(&["Overload"], ELECTRICKERY);
        builder.id()
    };
    let magma_spray = scenario
        .add_spell_to_hand_from_oracle(P0, "Magma Spray", true, MAGMA_SPRAY)
        .id();
    let pyroclasm = scenario
        .add_spell_to_hand_from_oracle(P0, "Pyroclasm", false, PYROCLASM)
        .id();
    let mut runner = scenario.build();
    assert!(
        !runner.state().objects[&etching]
            .replacement_definitions
            .is_empty(),
        "reach guard: Etching of Kumano carries its would-die replacement"
    );
    assert!(
        !runner.state().objects[&kalitas]
            .replacement_definitions
            .is_empty(),
        "reach guard: Kalitas carries its would-die replacement"
    );

    // P1's overloaded Electrickery damages each creature P1 doesn't control.
    give_red(&mut runner, P1, 2);
    hold_priority(&mut runner, P1);
    runner
        .cast(electrickery)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .resolve();
    for (index, bear) in bears.iter().enumerate() {
        assert_eq!(
            zone_of(&runner, *bear),
            Zone::Battlefield,
            "reach guard: Bear {index} survives Electrickery's 1 damage"
        );
        assert_eq!(
            runner.state().objects[bear].damage_marked,
            1,
            "reach guard: Bear {index} was dealt damage this turn by P1's source"
        );
    }

    // P0's Magma Spray installs the one-shot die-exile rider on the Giant.
    hold_priority(&mut runner, P0);
    runner.cast(magma_spray).target_object(giant).resolve();
    assert!(
        runner.state().objects[&giant]
            .replacement_definitions
            .as_slice()
            .iter()
            .any(|replacement| replacement.consume_on_apply),
        "reach guard: Magma Spray's would-die rider is installed and one-shot"
    );

    // P0's Pyroclasm kills Etching, Giant and both Bears in one SBA check.
    hold_priority(&mut runner, P0);
    let paused = runner.cast(pyroclasm).resolve();
    assert!(
        !matches!(paused.final_waiting_for(), WaitingFor::Priority { .. }),
        "premise: the co-dying Etching/Kalitas choices pause the population, got {:?}",
        paused.final_waiting_for()
    );
    assert_eq!(
        zone_of(&runner, etching),
        Zone::Battlefield,
        "CR 704.3 + CR 614.4: Etching of Kumano must not be delivered while the Bears' replacement choices are outstanding"
    );

    let mut etching_choices = 0usize;
    for _ in 0..32 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ReplacementDecisionOrder { objects, .. } => {
                assert_eq!(
                    zone_of(&runner, etching),
                    Zone::Battlefield,
                    "CR 704.3 + CR 614.4: Etching of Kumano is still a replacement source while each Bear chooses"
                );
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![objects[0]],
                    })
                    .expect("the held decision is selectable");
            }
            WaitingFor::ReplacementChoice { candidates, .. } => {
                assert_eq!(
                    zone_of(&runner, etching),
                    Zone::Battlefield,
                    "CR 704.3 + CR 614.4: Etching of Kumano is still a replacement source while each Bear chooses"
                );
                let index = candidates
                    .iter()
                    .position(|candidate| candidate.source_id == etching)
                    .unwrap_or_else(|| {
                        panic!(
                            "CR 614.4: Etching must be offered for each Bear's death, got {candidates:?}"
                        )
                    });
                runner
                    .act(GameAction::ChooseReplacement { index })
                    .expect("Etching's exile redirect is answerable");
                etching_choices += 1;
            }
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => break,
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("priority passes");
            }
            other => panic!("unexpected prompt: {other:?}"),
        }
    }

    assert_eq!(
        etching_choices, 2,
        "CR 616.1: both Bears' deaths are offered the still-present Etching of Kumano"
    );
    for (index, bear) in bears.iter().enumerate() {
        assert_eq!(
            zone_of(&runner, *bear),
            Zone::Exile,
            "CR 614.6: Bear {index}'s death was replaced by Etching's exile"
        );
    }
    assert_eq!(
        zone_of(&runner, giant),
        Zone::Exile,
        "the consumed Magma Spray redirect stayed on its approved event and was delivered when the population settled"
    );
    assert_eq!(zone_of(&runner, etching), Zone::Graveyard);
    assert_eq!(zone_of(&runner, kalitas), Zone::Battlefield);
    assert!(
        zombie_controllers(&runner).is_empty(),
        "P1 creates no Zombie: Kalitas never replaced a Bear's death"
    );
}
