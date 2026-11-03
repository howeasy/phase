//! Public-API regression rows for CR 508.2 — the declare attackers step's own
//! priority window after the declaration, including an empty one — plus their
//! paired controls (CR 508.8 / CR 511.1 / CR 511.2 / CR 511.3).
//!
//! Rows 1, 2, 3 and 8a are revert-failing: before the fix the empty declaration
//! fabricated an end of combat step, so priority was never available in the
//! declare attackers step and a `DeclareAttackersStep` timing spell was refused.
//! Rows 3a and 4 are their positive controls — the window is *after* attackers
//! are declared, and a non-empty declaration is unchanged.
//!
//! The remaining rows are the pre-existing non-vacuity controls for the
//! in-crate wedge tests:
//!
//! * `start_game_skip_mulligan_with_empty_queue_reaches_upkeep_priority` —
//!   non-vacuity for row A11: the pipeline-free game-start walk reaches
//!   `Upkeep` with an empty stack when nothing is parked.
//! * `cleanup_with_empty_queue_advances_the_turn` — non-vacuity for row A12's
//!   `turn_number == recorded` assertion: an ordinary end-of-turn pass still
//!   advances the turn, so the CR 514.3a pause does not stall normal turns.

use engine::game::combat::AttackTarget;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::events::GameEvent;
use engine::types::game_state::{CastPaymentMode, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

/// Verbatim Scryfall/MTGJSON Oracle text.
const TELEPORT: &str = "Cast this spell only during the declare attackers step.\nTarget creature can't be blocked this turn.";

/// Verbatim Scryfall/MTGJSON Oracle text.
const ALABORN_VETERAN: &str = "{T}: Target creature gets +2/+2 until end of turn. Activate only during your turn, before attackers are declared.";

/// The `PhaseChanged` phases an action batch emitted, in order.
fn phase_changes(events: &[GameEvent]) -> Vec<Phase> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::PhaseChanged { phase } => Some(*phase),
            _ => None,
        })
        .collect()
}

/// Walk from `BeginCombat` (a real priority window) to the live declare
/// attackers prompt, with a legal attacker on the board so the declaration is a
/// genuine choice.
///
/// FIXTURE NOTE: the declaration prompt is installed by walking the real turn
/// machinery from `BeginCombat`, not by `at_phase(Phase::DeclareAttackers)` —
/// `at_phase` sets `waiting_for` to `Priority`, so submitting `DeclareAttackers`
/// there is rejected with `ActionNotAllowed`. Starting the walk at `BeginCombat`
/// also keeps it clear of the draw step, whose empty scenario library would end
/// the game (CR 704.5b).
fn walk_to_declaration_prompt(mut scenario: GameScenario) -> (GameRunner, ObjectId) {
    scenario.at_phase(Phase::BeginCombat);
    let bear = scenario.add_vanilla(P0, 2, 2);
    let mut runner = scenario.build();
    runner.advance_to_phase(Phase::DeclareAttackers);

    assert_eq!(
        runner.state().phase,
        Phase::DeclareAttackers,
        "the walk must reach the declaration step"
    );
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::DeclareAttackers { .. }
        ),
        "CR 508.1: the declaration prompt must be live, got {:?}",
        runner.state().waiting_for
    );
    (runner, bear)
}

/// Row 1 — CR 508.2: after an empty declaration the active player has priority
/// **in** the declare attackers step.
#[test]
fn declare_no_attackers_gets_priority_in_declare_attackers() {
    let (mut runner, _bear) = walk_to_declaration_prompt(GameScenario::new());

    // Reach guard: the prompt offers a real choice, so "declare no attackers"
    // is submitted by the test rather than forced by the engine (CR 508.1a).
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::DeclareAttackers {
                ref valid_attacker_ids,
                ..
            } if !valid_attacker_ids.is_empty()
        ),
        "fixture must offer a legal attacker, got {:?}",
        runner.state().waiting_for
    );

    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![],
            bands: vec![],
        })
        .expect("declaring no attackers must succeed");

    let state = runner.state();
    assert_eq!(
        state.phase,
        Phase::DeclareAttackers,
        "CR 508.2: the empty declaration leaves priority in this step"
    );
    assert!(
        !matches!(state.waiting_for, WaitingFor::DeclareAttackers { .. }),
        "the CR 508.1 prompt must not survive the declaration, got {:?}",
        state.waiting_for
    );
    assert!(
        matches!(state.waiting_for, WaitingFor::Priority { player } if player == state.active_player),
        "CR 508.2: expected Priority for the active player, got {:?}",
        state.waiting_for
    );
    assert!(
        state.stack.is_empty(),
        "nothing was put on the stack, got {:?}",
        state.stack
    );
    assert!(state.combat.is_some(), "the combat is still in progress");
    assert_eq!(
        state.combat.as_ref().map(|combat| combat.attackers.len()),
        Some(0),
        "the committed combat has no attackers"
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::DeclareAttackers),
        1,
        "the declare attackers step began exactly once"
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::EndCombat),
        0,
        "CR 508.2: the declaration must not fabricate an end of combat step"
    );
}

/// Row 1b — CR 508.1 + CR 508.2: the declaration is a perform-once turn-based
/// action, so `auto_advance` must not re-offer it once it has been committed;
/// the step rests in its own priority window.
///
/// Revert-failing: without the `CombatState::attackers_declared` guard the
/// auto-advance arm rebuilds the CR 508.1 declaration prompt here.
#[test]
fn auto_advance_does_not_re_offer_the_declaration() {
    let (mut runner, _bear) = walk_to_declaration_prompt(GameScenario::new());

    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![],
            bands: vec![],
        })
        .expect("declaring no attackers must succeed");
    assert_eq!(
        runner.state().phase,
        Phase::DeclareAttackers,
        "CR 508.2: the timing window is open"
    );
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == runner.state().active_player),
        "CR 508.2: expected Priority for the active player, got {:?}",
        runner.state().waiting_for
    );

    // The engine re-runs its auto-advance loop on every entry; it must see the
    // committed declaration rather than a fresh CR 508.1 prompt.
    let mut events = Vec::new();
    let waiting = engine::game::turns::auto_advance(runner.state_mut(), &mut events);

    assert!(
        matches!(waiting, WaitingFor::Priority { player } if player == runner.state().active_player),
        "CR 508.1: the declaration already happened, so auto-advance must leave \
         the step's priority window alone, got {:?}",
        waiting
    );
    assert_eq!(
        runner.state().phase,
        Phase::DeclareAttackers,
        "the phase must not move while the step's own window is open"
    );
    assert!(
        !events
            .iter()
            .any(|event| matches!(event, GameEvent::AttackersDeclared { .. })),
        "CR 508.1: a turn-based action is performed once, not re-declared, got {:?}",
        events
    );
    assert_eq!(
        runner
            .state()
            .steps_started_this_turn
            .count(Phase::DeclareAttackers),
        1,
        "the declare attackers step began exactly once"
    );
}

/// Row 2 — CR 508.8 + CR 511.1: all-passing skips declare blockers **and**
/// combat damage and lands in end of combat with exactly one priority window.
#[test]
fn declare_no_attackers_all_pass_skips_blockers_and_damage() {
    let (mut runner, _bear) = walk_to_declaration_prompt(GameScenario::new());

    let declaration = runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![],
            bands: vec![],
        })
        .expect("declaring no attackers must succeed");
    // Row 2 collects `PhaseChanged` from the declaration action onward: the
    // walk before it necessarily contains this step's own entry event.
    let mut changes = phase_changes(&declaration.events);

    let first_pass = runner
        .act(GameAction::PassPriority)
        .expect("the active player may pass in the declare attackers step");
    changes.extend(phase_changes(&first_pass.events));
    assert_eq!(
        runner.state().phase,
        Phase::DeclareAttackers,
        "CR 508.2 + CR 117.3a: the first pass passes within the step"
    );
    assert!(matches!(
        first_pass.waiting_for,
        WaitingFor::Priority {
            player: PlayerId(1)
        }
    ));

    let second_pass = runner
        .act(GameAction::PassPriority)
        .expect("the second pass closes the declare attackers step");
    changes.extend(phase_changes(&second_pass.events));

    let state = runner.state();
    assert_eq!(state.phase, Phase::EndCombat, "CR 508.8 + CR 511.1");
    assert!(
        matches!(second_pass.waiting_for, WaitingFor::Priority { player } if player == state.active_player),
        "CR 511.1: expected Priority for the active player, got {:?}",
        second_pass.waiting_for
    );
    assert_eq!(
        changes,
        vec![Phase::EndCombat],
        "CR 500.11: a step that never begins emits no PhaseChanged; only the skipped-to EndCombat begins"
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::DeclareBlockers),
        0,
        "CR 508.8: the declare blockers step is skipped"
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::CombatDamage),
        0,
        "CR 508.8: the combat damage step is skipped"
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::EndCombat),
        1,
        "CR 511.1: the end of combat step still begins exactly once"
    );

    runner
        .act(GameAction::PassPriority)
        .expect("passing the end of combat window must succeed");
    runner
        .act(GameAction::PassPriority)
        .expect("the second end of combat pass must succeed");

    let state = runner.state();
    assert_eq!(state.phase, Phase::PostCombatMain);
    assert!(state.combat.is_none(), "CR 511.3: the combat is over");
    assert!(
        state.deferred_triggers.is_empty(),
        "nothing was parked, so nothing may be queued"
    );
}

/// Row 3 — the `DeclareAttackersStep` casting restriction is satisfiable in the
/// window: Teleport (`{U}{U}{U}`, CR 508.2's step) is cast and resolves.
#[test]
fn declare_attackers_step_timing_spell_is_castable_after_an_empty_declaration() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::BeginCombat);
    let bear = scenario.add_vanilla(P0, 2, 2);
    let teleport = scenario
        .add_spell_to_hand_from_oracle(P0, "Teleport", true, TELEPORT)
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Blue; 3],
            generic: 0,
        })
        .id();
    let islands: Vec<ObjectId> = (0..3)
        .map(|_| scenario.add_basic_land(P0, ManaColor::Blue))
        .collect();
    let mut runner = scenario.build();
    runner.advance_to_phase(Phase::DeclareAttackers);

    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![],
            bands: vec![],
        })
        .expect("declaring no attackers must succeed");
    assert_eq!(
        runner.state().phase,
        Phase::DeclareAttackers,
        "CR 508.2: the timing window is open"
    );

    let outcome = runner
        .cast(teleport)
        .target_objects(&[bear])
        .try_resolve()
        .expect("Teleport is legal in the declare attackers step (CR 508.2)");

    outcome.assert_zone(&[teleport], Zone::Graveyard);
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "the spell resolved and returned priority, got {:?}",
        outcome.final_waiting_for()
    );
    for island in islands {
        assert!(
            outcome.state().objects[&island].tapped,
            "the blue mana was really paid (island {island:?} tapped)"
        );
    }
}

/// Row 3a — paired control for row 3: the window is *after* attackers are
/// declared, so a "before attackers are declared" ability stays illegal in it.
#[test]
fn a_before_attackers_declared_ability_stays_illegal_in_the_window() {
    // Positive reach-guard, same fixture: the ability is legal in the precombat
    // main phase (CR 505.6), so the refusal below is not a broken fixture.
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let veteran = scenario
        .add_creature_from_oracle(P0, "Alaborn Veteran", 2, 2, ALABORN_VETERAN)
        .id();
    let _pump_target = scenario.add_vanilla(P0, 1, 1);
    let mut runner = scenario.build();

    let positive = engine::game::apply(
        runner.state_mut(),
        P0,
        GameAction::ActivateAbility {
            source_id: veteran,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        },
    )
    .expect("CR 505.6: the ability is legal in the precombat main phase");
    assert!(
        matches!(
            positive.waiting_for,
            WaitingFor::TargetSelection { player, .. } if player == P0
        ),
        "the activation must reach target selection, got {:?}",
        positive.waiting_for
    );

    // Negative: the same activation in the post-declaration window.
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::BeginCombat);
    let veteran = scenario
        .add_creature_from_oracle(P0, "Alaborn Veteran", 2, 2, ALABORN_VETERAN)
        .id();
    let _pump_target = scenario.add_vanilla(P0, 1, 1);
    let mut runner = scenario.build();
    runner.advance_to_phase(Phase::DeclareAttackers);

    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![],
            bands: vec![],
        })
        .expect("declaring no attackers must succeed");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P0),
        "CR 508.2: the window must be open before the refusal is meaningful, got {:?}",
        runner.state().waiting_for
    );

    // The fluent builder panics on rejection, so the refusal goes through
    // `apply` directly.
    let negative = engine::game::apply(
        runner.state_mut(),
        P0,
        GameAction::ActivateAbility {
            source_id: veteran,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        },
    );
    let error = negative.expect_err(
        "CR 508.2: the window is AFTER attackers are declared, so a \
         before-attackers ability is illegal there",
    );
    assert!(
        format!("{error:?}").contains("BeforeAttackersDeclared"),
        "the refusal must name the before-attackers restriction, got {error:?}"
    );
}

/// Row 4 — the positive control that keeps rows 1/2 honest: a non-empty
/// declaration keeps its CR 508.2 window and still reaches declare blockers.
#[test]
fn non_empty_declaration_still_reaches_declare_blockers_priority() {
    let (mut runner, bear) = walk_to_declaration_prompt(GameScenario::new());

    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![(bear, AttackTarget::Player(P1))],
            bands: vec![],
        })
        .expect("declaring a legal attacker must succeed");
    assert_eq!(runner.state().phase, Phase::DeclareAttackers);
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == runner.state().active_player),
        "CR 508.2: expected Priority for the active player, got {:?}",
        runner.state().waiting_for
    );

    runner
        .act(GameAction::PassPriority)
        .expect("the active player may pass");
    let second_pass = runner
        .act(GameAction::PassPriority)
        .expect("the second pass closes the declare attackers step");

    let state = runner.state();
    assert_eq!(state.phase, Phase::DeclareBlockers, "CR 509.1");
    assert!(
        phase_changes(&second_pass.events).contains(&Phase::DeclareBlockers),
        "CR 509.1: the declare blockers step really begins, got {:?}",
        phase_changes(&second_pass.events)
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::DeclareBlockers),
        1
    );
}

/// Row 8a — the engine's own forced-empty submission (CR 508.1a) stops in the
/// declare attackers step's priority window (CR 508.2), and one all-pass from
/// there reaches end of combat.
///
/// Creatureless board, no phase stop, no auto-pass mode: the second
/// beginning-of-combat pass is what submits the declaration.
#[test]
fn forced_empty_declaration_auto_submits_and_stops_in_the_step() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::BeginCombat);
    scenario.add_basic_land(P0, ManaColor::White);
    let mut runner = scenario.build();

    assert_eq!(runner.state().phase, Phase::BeginCombat);
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P0),
        "CR 507.2: the beginning of combat window must be live, got {:?}",
        runner.state().waiting_for
    );

    runner
        .act(GameAction::PassPriority)
        .expect("the active player's beginning-of-combat pass must succeed");
    assert_eq!(runner.state().phase, Phase::BeginCombat);

    let submitting = runner
        .act(GameAction::PassPriority)
        .expect("the opponent's pass must submit the forced empty declaration");
    assert!(
        submitting
            .events
            .iter()
            .any(|event| matches!(event, GameEvent::AttackersDeclared { .. })),
        "CR 508.1a: this action is the one that auto-submits the declaration, got {:?}",
        submitting.events
    );

    let state = runner.state();
    assert_eq!(
        state.phase,
        Phase::DeclareAttackers,
        "CR 508.2: the stop point is the step's own priority window"
    );
    assert!(
        matches!(state.waiting_for, WaitingFor::Priority { player } if player == P0),
        "CR 508.2: expected Priority for the active player, got {:?}",
        state.waiting_for
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::DeclareAttackers),
        1
    );
    assert_eq!(
        state.steps_started_this_turn.count(Phase::EndCombat),
        0,
        "CR 508.2: the submission must not fabricate an end of combat step"
    );

    runner
        .act(GameAction::PassPriority)
        .expect("the active player may pass");
    let closing = runner
        .act(GameAction::PassPriority)
        .expect("the second pass closes the declare attackers step");

    let state = runner.state();
    assert_eq!(state.phase, Phase::EndCombat, "CR 508.8 + CR 511.1");
    assert!(matches!(
        closing.waiting_for,
        WaitingFor::Priority {
            player: PlayerId(0)
        }
    ));
    assert_eq!(
        phase_changes(&closing.events),
        vec![Phase::EndCombat],
        "CR 500.11: only the step that really begins emits PhaseChanged"
    );
}

/// Row A11's negative sibling — non-vacuity for the game-start walk.
///
/// With no parked queue, `start_game_skip_mulligan` reaches the first upkeep
/// with `Priority` and an EMPTY stack (CR 501.1, CR 502.4, CR 503.1).
#[test]
fn start_game_skip_mulligan_with_empty_queue_reaches_upkeep_priority() {
    let scenario = GameScenario::new();
    let mut runner = scenario.build();

    let result = engine::game::start_game_skip_mulligan(runner.state_mut());

    let state = runner.state();
    assert_eq!(state.phase, Phase::Upkeep, "CR 501.1 + CR 502.4");
    assert!(
        matches!(result.waiting_for, WaitingFor::Priority { player } if player == state.active_player),
        "CR 503.1: expected Priority for the active player, got {:?}",
        result.waiting_for
    );
    assert!(
        state.stack.is_empty(),
        "nothing was parked, so the stack must stay empty, got {:?}",
        state.stack
    );
    assert!(state.deferred_triggers.is_empty());
}

/// Row A13 — A12's negative sibling.
///
/// An end-of-turn pass with an EMPTY deferred queue advances the turn exactly as
/// it does today. This proves A12's `turn_number == recorded` assertion is not
/// trivially satisfiable, and that the CR 514.3a cleanup pause does not stall
/// ordinary turns.
///
/// FIXTURE NOTE: placed directly at the end step with `at_phase(Phase::End)`
/// rather than walked there — a `GameScenario` library is empty, so a walk that
/// crosses the draw step ends the game (CR 704.5b) and no seat can submit.
#[test]
fn cleanup_with_empty_queue_advances_the_turn() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::End);
    // A noncreature permanent only: a legal attacker could park a combat walk
    // at `Phase::DeclareAttackers`.
    scenario.add_basic_land(P0, ManaColor::White);
    let mut runner = scenario.build();

    let turn_before = runner.state().turn_number;
    assert_eq!(runner.state().phase, Phase::End);
    assert!(runner.state().deferred_triggers.is_empty());

    // Pass until the turn rolls over.
    for _ in 0..8 {
        if runner.state().turn_number > turn_before {
            break;
        }
        if !matches!(runner.state().waiting_for, WaitingFor::Priority { .. }) {
            break;
        }
        runner
            .act(GameAction::PassPriority)
            .expect("passing priority must succeed");
    }

    let state = runner.state();
    assert_eq!(
        state.turn_number,
        turn_before + 1,
        "an ordinary end-of-turn pass must advance the turn"
    );
    assert_eq!(
        state.active_player, P1,
        "the turn must pass to the other seat"
    );
    assert!(state.deferred_triggers.is_empty());
}
