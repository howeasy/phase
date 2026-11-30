//! Draft proofs and final declarations use the same real-card rule authorities.
//! Oracle text: MTGJSON AtomicCards 5.3.0+20261102, canonical checkout.

use engine::game::combat::{
    assess_attacker_draft, assess_blocker_draft, get_valid_block_targets_for_player,
    next_defending_player_to_declare_blockers, AttackTarget, DraftVerdict,
};
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::format::FormatConfig;
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaColor, ManaType, ManaUnit};
use engine::types::phase::{Phase, PhaseStop, PhaseStopScope};
use engine::types::player::PlayerId;

const BRUTE: &str = "Menace (This creature can't be blocked except by two or more creatures.)";
const OCHRAN: &str = "Deathtouch\nAll creatures able to block this creature do so.";
const HERO: &str = "Banding (Any creatures with banding, and up to one without, can attack in a band. Bands are blocked as a group. If any creatures with banding you control are blocking or being blocked by a creature, you divide that creature's combat damage, not its controller, among any of the creatures it's being blocked by or is blocking.)";
const WANDERER: &str = "No more than one creature can attack The Eternal Wanderer each combat.\n[+1]: Exile up to one target artifact or creature. Return that card to the battlefield under its owner's control at the beginning of that player's next end step.\n[0]: Create a 2/2 white Samurai creature token with double strike.\n[−4]: For each player, choose a creature that player controls. Each player sacrifices all creatures they control not chosen this way.";
const CHATTERFANG: &str = "Forestwalk (This creature can't be blocked as long as defending player controls a Forest.)\nIf one or more tokens would be created under your control, those tokens plus that many 1/1 green Squirrel creature tokens are created instead.\n{B}, Sacrifice X Squirrels: Target creature gets +X/-X until end of turn.";

fn bear(scenario: &mut GameScenario, player: PlayerId) -> ObjectId {
    // Grizzly Bears is a printed 2/2 with no Oracle rules text.
    scenario
        .add_creature_from_oracle(player, "Grizzly Bears", 2, 2, "")
        .id()
}

fn reach_blockers(runner: &mut GameRunner, attacks: Vec<(ObjectId, AttackTarget)>) {
    runner.advance_to_combat();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::DeclareAttackers { .. }
    ));
    runner
        .act(GameAction::DeclareAttackers {
            attacks,
            bands: vec![],
        })
        .unwrap();
    for _ in 0..64 {
        match &runner.state().waiting_for {
            WaitingFor::DeclareBlockers { .. } => return,
            WaitingFor::Priority { .. } => {
                // CR 805.5b: one representative's pass is not its team's pass.
                runner.pass_holding_team().unwrap();
            }
            other => panic!("unexpected post-attack prompt: {other:?}"),
        }
    }
    panic!("did not reach declare blockers");
}

#[test]
fn printed_block_capacities_retain_pins_and_commit_through_apply() {
    for (name, power, toughness, text, capacity) in [
        ("Grizzly Bears", 2, 2, "", 1),
        (
            "Foriysian Brigade",
            2,
            4,
            "This creature can block an additional creature each combat.",
            2,
        ),
        (
            "Palace Guard",
            1,
            4,
            "This creature can block any number of creatures.",
            3,
        ),
    ] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let attackers: Vec<_> = (0..3).map(|_| bear(&mut scenario, P0)).collect();
        let blocker = scenario
            .add_creature_from_oracle(P1, name, power, toughness, text)
            .id();
        let mut runner = scenario.build();
        reach_blockers(
            &mut runner,
            attackers
                .iter()
                .map(|&id| (id, AttackTarget::Player(P1)))
                .collect(),
        );
        let pins: Vec<_> = attackers
            .iter()
            .take(capacity)
            .map(|&id| (blocker, id))
            .collect();
        let proof = assess_blocker_draft(runner.state(), P1, &pins).unwrap();
        // CR 509.1a: direct capacity; Palace Guard's printed exception is unlimited.
        assert_eq!(proof.verdict, DraftVerdict::Confirmable, "{name}");
        if capacity < attackers.len() {
            assert!(!proof.additions.contains(&(blocker, attackers[capacity])));
            let mut over = pins.clone();
            over.push((blocker, attackers[capacity]));
            assert_eq!(
                assess_blocker_draft(runner.state(), P1, &over)
                    .unwrap()
                    .verdict,
                DraftVerdict::Impossible
            );
            assert!(runner
                .act(GameAction::DeclareBlockers { assignments: over })
                .is_err());
        }
        runner
            .act(GameAction::DeclareBlockers {
                assignments: pins.clone(),
            })
            .unwrap();
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { .. }
        ));
        let combat = runner.state().combat.as_ref().unwrap();
        for (_, attacker) in pins {
            assert!(combat.blocker_assignments[&attacker].contains(&blocker));
        }
    }
}

#[test]
fn menace_first_drop_needs_a_retaining_completion() {
    for count in [1, 2] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let brute = scenario
            .add_creature(P0, "Boggart Brute", 3, 2)
            .from_oracle_text_with_keywords(&["Menace"], BRUTE)
            .id();
        let bears: Vec<_> = (0..count).map(|_| bear(&mut scenario, P1)).collect();
        let mut runner = scenario.build();
        reach_blockers(&mut runner, vec![(brute, AttackTarget::Player(P1))]);
        let empty = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
        assert_eq!(empty.verdict, DraftVerdict::Confirmable);
        assert_eq!(empty.additions.contains(&(bears[0], brute)), count == 2);
        let first = assess_blocker_draft(runner.state(), P1, &[(bears[0], brute)]).unwrap();
        // CR 702.111b: one blocker is incomplete only if a second can join.
        assert_eq!(
            first.verdict,
            if count == 2 {
                DraftVerdict::Incomplete
            } else {
                DraftVerdict::Impossible
            }
        );
        assert!(runner
            .act(GameAction::DeclareBlockers {
                assignments: vec![(bears[0], brute)]
            })
            .is_err());
        let pins = if count == 2 {
            assert!(first.additions.contains(&(bears[1], brute)));
            vec![(bears[0], brute), (bears[1], brute)]
        } else {
            vec![]
        };
        runner
            .act(GameAction::DeclareBlockers { assignments: pins })
            .unwrap();
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { .. }
        ));
    }
}

#[test]
fn ochran_requirement_cannot_be_stranded_by_an_ordinary_block() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let ochran = scenario
        .add_creature(P0, "Ochran Assassin", 1, 1)
        .from_oracle_text_with_keywords(&["Deathtouch"], OCHRAN)
        .id();
    let plain = bear(&mut scenario, P0);
    let blocker = bear(&mut scenario, P1);
    let mut runner = scenario.build();
    reach_blockers(
        &mut runner,
        vec![
            (ochran, AttackTarget::Player(P1)),
            (plain, AttackTarget::Player(P1)),
        ],
    );
    let empty = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
    // CR 509.1c: the free maximum requires the Ochran block.
    assert_eq!(empty.verdict, DraftVerdict::Incomplete);
    assert_eq!(empty.additions, vec![(blocker, ochran)]);
    assert!(runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(blocker, plain)]
        })
        .is_err());
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(blocker, ochran)],
        })
        .unwrap();
    assert!(
        runner.state().combat.as_ref().unwrap().blocker_assignments[&ochran].contains(&blocker)
    );
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn palace_guard_large_domain_does_not_build_a_powerset() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let attackers: Vec<_> = (0..128).map(|_| bear(&mut scenario, P0)).collect();
    let guard = scenario
        .add_creature_from_oracle(
            P1,
            "Palace Guard",
            1,
            4,
            "This creature can block any number of creatures.",
        )
        .id();
    let mut runner = scenario.build();
    reach_blockers(
        &mut runner,
        attackers
            .iter()
            .map(|&id| (id, AttackTarget::Player(P1)))
            .collect(),
    );
    let empty = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
    assert_eq!(empty.verdict, DraftVerdict::Confirmable);
    for &attacker in &attackers {
        assert!(empty.additions.contains(&(guard, attacker)));
    }
    let pins: Vec<_> = attackers.iter().map(|&id| (guard, id)).collect();
    assert_eq!(
        assess_blocker_draft(runner.state(), P1, &pins)
            .unwrap()
            .verdict,
        DraftVerdict::Confirmable
    );
    runner
        .act(GameAction::DeclareBlockers { assignments: pins })
        .unwrap();
    assert_eq!(
        runner.state().combat.as_ref().unwrap().blocker_to_attacker[&guard],
        attackers
    );
}

#[test]
fn shared_team_landwalk_uses_attacked_head_not_blocker_controller() {
    let p2 = PlayerId(2);
    let p3 = PlayerId(3);
    for forest_controller in [p2, p3] {
        let mut scenario = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
        scenario.at_phase(Phase::PreCombatMain);
        let attacker = scenario
            .add_creature(P0, "Chatterfang, Squirrel General", 3, 3)
            .from_oracle_text_with_keywords(&["Forestwalk"], CHATTERFANG)
            .id();
        let blocker = bear(&mut scenario, p3);
        scenario.add_basic_land(forest_controller, ManaColor::Green);
        let mut runner = scenario.build();
        // Chatterfang's Forestwalk (CR 702.14c) can leave no legal block.
        // CR 509.1a permits choosing none; that forced declaration is normally
        // auto-submitted. Request an explicit stop to test rejection at the
        // declaration prompt rather than depending on an optional UI pause.
        runner.state_mut().phase_stops.insert(
            p2,
            vec![PhaseStop {
                phase: Phase::DeclareBlockers,
                scope: PhaseStopScope::AllTurns,
            }],
        );
        reach_blockers(&mut runner, vec![(attacker, AttackTarget::Player(p2))]);
        assert!(
            matches!(runner.state().waiting_for, WaitingFor::DeclareBlockers { player, .. } if player == p2)
        );
        let valid = get_valid_block_targets_for_player(runner.state(), p2);
        // CR 702.14c + CR 805.10e: only the attacked head's Forest matters.
        assert_eq!(
            valid
                .get(&blocker)
                .is_some_and(|targets| targets.contains(&attacker)),
            forest_controller == p3
        );
        if forest_controller == p2 {
            assert!(runner
                .act(GameAction::DeclareBlockers {
                    assignments: vec![(blocker, attacker)]
                })
                .is_err());
            runner
                .act(GameAction::DeclareBlockers {
                    assignments: vec![],
                })
                .unwrap();
        } else {
            assert_eq!(
                assess_blocker_draft(runner.state(), p2, &[(blocker, attacker)])
                    .unwrap()
                    .verdict,
                DraftVerdict::Confirmable
            );
            runner
                .act(GameAction::DeclareBlockers {
                    assignments: vec![(blocker, attacker)],
                })
                .unwrap();
            assert!(
                runner.state().combat.as_ref().unwrap().blocker_assignments[&attacker]
                    .contains(&blocker)
            );
        }
        // CR 805.10d: both heads have completed their single combined block.
        assert_eq!(
            next_defending_player_to_declare_blockers(runner.state()),
            None
        );
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { .. }
        ));
    }
}

#[test]
fn attacker_selected_sources_and_wanderer_cap_are_joint_constraints() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let wanderer = scenario
        .add_planeswalker_from_oracle(P1, "The Eternal Wanderer", "", 5, WANDERER)
        .id();
    let a = bear(&mut scenario, P0);
    let b = bear(&mut scenario, P0);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::DeclareAttackers { .. }
    ));
    let target = AttackTarget::Planeswalker(wanderer);
    let first = assess_attacker_draft(runner.state(), &[(a, target)], &[b], &[]).unwrap();
    assert_eq!(first.verdict, DraftVerdict::Incomplete);
    assert!(first.additions.contains(&(b, AttackTarget::Player(P1))));
    assert!(!first.additions.contains(&(b, target)));
    let both = vec![(a, target), (b, target)];
    // CR 508.1c: individually supported destinations need not be jointly legal.
    assert_eq!(
        assess_attacker_draft(runner.state(), &both, &[], &[])
            .unwrap()
            .verdict,
        DraftVerdict::Impossible
    );
    assert!(runner
        .act(GameAction::DeclareAttackers {
            attacks: both,
            bands: vec![]
        })
        .is_err());
    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![(a, target), (b, AttackTarget::Player(P1))],
            bands: vec![],
        })
        .unwrap();
    assert_eq!(runner.state().combat.as_ref().unwrap().attackers.len(), 2);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn attack_draft_preserves_band_membership_and_destination() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let hero = scenario
        .add_creature(P0, "Benalish Hero", 1, 1)
        .from_oracle_text_with_keywords(&["Banding"], HERO)
        .id();
    let companion = bear(&mut scenario, P0);
    let other = bear(&mut scenario, P0);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    let pins = vec![
        (hero, AttackTarget::Player(P1)),
        (companion, AttackTarget::Player(P1)),
    ];
    let bands = vec![vec![hero, companion]];
    let invalid_pins = vec![
        (companion, AttackTarget::Player(P1)),
        (other, AttackTarget::Player(P1)),
    ];
    let invalid_bands = vec![vec![companion, other]];
    assert_eq!(
        assess_attacker_draft(runner.state(), &invalid_pins, &[], &invalid_bands)
            .unwrap()
            .verdict,
        DraftVerdict::Impossible,
    );
    assert!(runner
        .act(GameAction::DeclareAttackers {
            attacks: invalid_pins,
            bands: invalid_bands
        })
        .is_err());
    // CR 702.22c-d: one bander plus one nonbander, at a common destination.
    assert_eq!(
        assess_attacker_draft(runner.state(), &pins, &[], &bands)
            .unwrap()
            .verdict,
        DraftVerdict::Confirmable
    );
    runner
        .act(GameAction::DeclareAttackers {
            attacks: pins,
            bands,
        })
        .unwrap();
    let attackers = &runner.state().combat.as_ref().unwrap().attackers;
    assert!(attackers[0].band_id.is_some());
    assert_eq!(attackers[0].band_id, attackers[1].band_id);
}

#[test]
fn silent_arbiter_rejects_two_selected_unassigned_sources() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_artifact_from_oracle(P1, "Silent Arbiter",
        "No more than one creature can attack each combat.\nNo more than one creature can block each combat.");
    let a = bear(&mut scenario, P0);
    let b = bear(&mut scenario, P0);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    // CR 508.1c: selected sources are mandatory, even before destinations exist.
    assert_eq!(
        assess_attacker_draft(runner.state(), &[], &[a], &[])
            .unwrap()
            .verdict,
        DraftVerdict::Incomplete
    );
    assert_eq!(
        assess_attacker_draft(runner.state(), &[], &[a, b], &[])
            .unwrap()
            .verdict,
        DraftVerdict::Impossible
    );
    assert!(runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![(a, AttackTarget::Player(P1)), (b, AttackTarget::Player(P1))],
            bands: vec![],
        })
        .is_err());
    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![(a, AttackTarget::Player(P1))],
            bands: vec![],
        })
        .unwrap();
    assert_eq!(
        runner.state().combat.as_ref().unwrap().attackers[0].object_id,
        a
    );
}

#[test]
fn optional_zero_block_tax_is_not_certified_by_a_payment_pause() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let a = bear(&mut scenario, P0);
    let blocker = bear(&mut scenario, P1);
    let cadence = scenario.add_enchantment_from_oracle(P0, "War Cadence",
        "{X}{R}: This turn, creatures can't block unless their controller pays {X} for each blocking creature they control.").id();
    scenario.with_mana_pool(
        P0,
        vec![ManaUnit::new(ManaType::Red, ObjectId(0), false, vec![])],
    );
    let mut runner = scenario.build();
    let outcome = runner.activate(cadence, 0).x(0).resolve();
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
    assert_eq!(runner.state().players[0].mana_pool.total(), 0);
    reach_blockers(&mut runner, vec![(a, AttackTarget::Player(P1))]);
    assert!(get_valid_block_targets_for_player(runner.state(), P1)
        .get(&blocker)
        .is_some_and(|targets| targets.contains(&a)));
    // CR 118.5: War Cadence's printed {0} still requires consent; this
    // cannot invalidate the empty declaration (CR 509.1a/c).
    assert_eq!(
        assess_blocker_draft(runner.state(), P1, &[])
            .unwrap()
            .verdict,
        DraftVerdict::Confirmable
    );
    assert_eq!(
        assess_blocker_draft(runner.state(), P1, &[(blocker, a)])
            .unwrap()
            .verdict,
        DraftVerdict::PayableUnproved
    );
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(blocker, a)],
        })
        .unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::CombatTaxPayment { player: P1, .. }
    ));
    let mut accepting = GameRunner::from_state(runner.state().clone());
    accepting
        .act(GameAction::PayCombatTax { accept: true })
        .unwrap();
    assert!(accepting
        .state()
        .combat
        .as_ref()
        .unwrap()
        .blocker_assignments[&a]
        .contains(&blocker));
    assert!(matches!(
        accepting.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    runner
        .act(GameAction::PayCombatTax { accept: false })
        .unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::DeclareBlockers { .. }
    ));
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![],
        })
        .unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn repeated_must_block_requirements_are_scored_as_occurrences() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let attacker = bear(&mut scenario, P0);
    let twice = bear(&mut scenario, P1);
    let once = bear(&mut scenario, P1);
    scenario.add_creature_from_oracle(P1, "Silent Arbiter", 1, 5,
        "No more than one creature can attack each combat.\nNo more than one creature can block each combat.");
    let provocateurs: Vec<_> = (0..3).map(|_| {
        scenario.add_creature_from_oracle(P0, "Courtly Provocateur", 1, 1,
            "{T}: Target creature attacks this turn if able.\n{T}: Target creature blocks this turn if able.").id()
    }).collect();
    let mut runner = scenario.build();
    for (source, target) in provocateurs.into_iter().zip([twice, twice, once]) {
        let outcome = runner.activate(source, 1).target_object(target).resolve();
        assert!(matches!(
            outcome.final_waiting_for(),
            WaitingFor::Priority { .. }
        ));
    }
    reach_blockers(&mut runner, vec![(attacker, AttackTarget::Player(P1))]);
    let proof = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
    // CR 509.1c: Silent Arbiter allows one blocker; satisfying two independent
    // Courtly Provocateur requirements beats satisfying just one.
    assert_eq!(proof.verdict, DraftVerdict::Incomplete);
    assert_eq!(proof.additions, vec![(twice, attacker)]);
    assert!(runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(once, attacker)]
        })
        .is_err());
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(twice, attacker)],
        })
        .unwrap();
    assert!(
        runner.state().combat.as_ref().unwrap().blocker_assignments[&attacker].contains(&twice)
    );
}

fn combat_offer(
    runner: &mut GameRunner,
    actor: PlayerId,
) -> engine::types::interaction::InteractionOpportunity {
    use engine::game::interaction::{bind_interaction_authority, derive_viewer_interaction};
    use engine::game::visibility::filter_state_for_viewer;
    use engine::types::interaction::{
        InteractionOpportunityResponse, InteractionResponseSpec, InteractionSessionId,
    };
    bind_interaction_authority(
        runner.state_mut(),
        InteractionSessionId("combat-draft-test".into()),
    )
    .unwrap();
    let filtered = filter_state_for_viewer(runner.state(), actor);
    derive_viewer_interaction(runner.state(), &filtered, actor)
        .opportunities
        .into_iter()
        .find(|offer| {
            matches!(
                &offer.response,
                InteractionOpportunityResponse::Schema {
                    spec: InteractionResponseSpec::Relations { .. },
                    ..
                }
            )
        })
        .expect("live combat relation offer")
}

fn combat_choice(
    offer: &engine::types::interaction::InteractionOpportunity,
    role: engine::types::interaction::InteractionRoleCode,
    id: ObjectId,
) -> engine::types::interaction::InteractionChoiceId {
    use engine::types::interaction::{
        InteractionOpportunityResponse, InteractionPresentationSurface,
    };
    let InteractionOpportunityResponse::Schema { candidates, .. } = &offer.response else {
        panic!("schema");
    };
    candidates
        .iter()
        .find(|choice| {
            choice.surfaces.iter().any(|surface| {
                matches!(surface,
                    InteractionPresentationSurface::Object { role: found, reference, .. }
                        if *found == role && reference == &id.0.to_string()
                )
            })
        })
        .expect("opaque object choice")
        .id
        .clone()
}

#[test]
fn combat_preview_preserves_rejected_incomplete_frontier_and_submits_opaque_relations() {
    use engine::game::interaction::{
        preview_interaction, preview_interaction_with_rejection, submit_interaction,
    };
    use engine::types::interaction::{
        InteractionDraftVerdict, InteractionPreviewRequest, InteractionPreviewStatus,
        InteractionRelation, InteractionResponse, InteractionRoleCode, InteractionSubmission,
        PreviewRequestId,
    };
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let brute = scenario
        .add_creature(P0, "Boggart Brute", 3, 2)
        .from_oracle_text_with_keywords(&["Menace"], BRUTE)
        .id();
    let a = bear(&mut scenario, P1);
    let b = bear(&mut scenario, P1);
    let mut runner = scenario.build();
    reach_blockers(&mut runner, vec![(brute, AttackTarget::Player(P1))]);
    let offer = combat_offer(&mut runner, P1);
    let target = combat_choice(&offer, InteractionRoleCode::Blocked, brute);
    let edge = |id| InteractionRelation {
        source_id: combat_choice(&offer, InteractionRoleCode::Blocker, id),
        target_id: target.clone(),
        group: None,
    };
    let first = edge(a);
    let second = edge(b);
    let mut request = InteractionPreviewRequest {
        request_id: PreviewRequestId("menace-preview".into()),
        interaction_id: offer.interaction_id.clone(),
        response: InteractionResponse::Relations {
            relations: vec![first.clone()],
            sources: vec![],
        },
    };
    let plain = preview_interaction(runner.state(), P1, &request);
    let rich = preview_interaction_with_rejection(runner.state(), P1, &request).unwrap();
    assert_eq!(plain, rich);
    assert!(matches!(
        rich.status,
        InteractionPreviewStatus::Rejected { .. }
    ));
    let draft = rich
        .draft
        .expect("rejected partial preview must retain draft");
    // CR 509.1b + CR 702.111b: retain the first blocker; offer the second.
    assert_eq!(draft.verdict, InteractionDraftVerdict::Incomplete);
    assert_eq!(draft.additions, vec![second.clone()]);
    assert!(submit_interaction(
        runner.state_mut(),
        P1,
        InteractionSubmission {
            interaction_id: offer.interaction_id.clone(),
            response: request.response.clone(),
        }
    )
    .is_err());
    request.response = InteractionResponse::Relations {
        relations: vec![first, second],
        sources: vec![],
    };
    let ready = preview_interaction_with_rejection(runner.state(), P1, &request).unwrap();
    assert_eq!(ready.status, InteractionPreviewStatus::Confirmable);
    assert_eq!(
        ready.draft.unwrap().verdict,
        InteractionDraftVerdict::Confirmable
    );
    submit_interaction(
        runner.state_mut(),
        P1,
        InteractionSubmission {
            interaction_id: offer.interaction_id,
            response: request.response,
        },
    )
    .unwrap();
    let assigned = &runner.state().combat.as_ref().unwrap().blocker_assignments[&brute];
    assert!(assigned.contains(&a) && assigned.contains(&b));
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn attacking_archangel_tax_keeps_empty_draft_and_payment_continuation_available() {
    const ANGEL: &str = "Flying\nAs long as this creature is untapped, creatures can't attack you or planeswalkers you control unless their controller pays {1} for each of those creatures.\nAs long as this creature is attacking, creatures can't block unless their controller pays {1} for each of those creatures.";
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let angel = scenario
        .add_creature(P0, "Archangel of Tithes", 3, 5)
        .from_oracle_text_with_keywords(&["Flying"], ANGEL)
        .id();
    let attacker = bear(&mut scenario, P0);
    let blocker = bear(&mut scenario, P1);
    scenario.add_basic_land(P1, ManaColor::Green);
    let mut runner = scenario.build();
    reach_blockers(
        &mut runner,
        vec![
            (angel, AttackTarget::Player(P1)),
            (attacker, AttackTarget::Player(P1)),
        ],
    );
    let empty = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
    assert_eq!(empty.verdict, DraftVerdict::Confirmable);
    assert!(
        !empty.additions.contains(&(blocker, attacker)),
        "unproved payment must not be offered as a free placement"
    );
    let pins = vec![(blocker, attacker)];
    assert_eq!(
        assess_blocker_draft(runner.state(), P1, &pins)
            .unwrap()
            .verdict,
        DraftVerdict::PayableUnproved
    );
    runner
        .act(GameAction::DeclareBlockers { assignments: pins })
        .unwrap();
    // CR 509.1d-f: a structurally legal declaration asks for payment before commit.
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::CombatTaxPayment { player: P1, .. }
    ));
    assert!(runner
        .state()
        .combat
        .as_ref()
        .unwrap()
        .blocker_to_attacker
        .is_empty());
    runner
        .act(GameAction::PayCombatTax { accept: true })
        .unwrap();
    assert!(
        runner.state().combat.as_ref().unwrap().blocker_assignments[&attacker].contains(&blocker)
    );
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn tromokratis_tapped_cohort_is_rejected_without_subset_enumeration() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let attacker = scenario.add_creature_from_oracle(P0, "Tromokratis", 8, 8,
        "Tromokratis has hexproof unless it's attacking or blocking.\nTromokratis can't be blocked unless all creatures defending player controls block it. (If any creature that player controls doesn't block this creature, it can't be blocked.)").id();
    let blockers: Vec<_> = (0..20).map(|_| bear(&mut scenario, P1)).collect();
    let tapped = bear(&mut scenario, P1);
    let mut runner = scenario.build();
    runner.state_mut().objects.get_mut(&tapped).unwrap().tapped = true;
    reach_blockers(&mut runner, vec![(attacker, AttackTarget::Player(P1))]);
    let empty = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
    assert_eq!(empty.verdict, DraftVerdict::Confirmable);
    assert!(empty.additions.is_empty());
    for blocker in blockers {
        assert_eq!(
            assess_blocker_draft(runner.state(), P1, &[(blocker, attacker)])
                .unwrap()
                .verdict,
            DraftVerdict::Impossible
        );
    }
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![],
        })
        .unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn attacker_preview_decodes_selected_sources_and_joint_caps_in_four_player_game() {
    use engine::game::interaction::{preview_interaction_with_rejection, submit_interaction};
    use engine::types::interaction::{
        InteractionDraftVerdict, InteractionPreviewRequest, InteractionRelation,
        InteractionResponse, InteractionRoleCode, InteractionSubmission, PreviewRequestId,
    };
    let mut scenario = GameScenario::new_n_player(4, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let wanderer = scenario
        .add_planeswalker_from_oracle(P1, "The Eternal Wanderer", "", 5, WANDERER)
        .id();
    let a = bear(&mut scenario, P0);
    let b = bear(&mut scenario, P0);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    let offer = combat_offer(&mut runner, P0);
    let edge = |id| InteractionRelation {
        source_id: combat_choice(&offer, InteractionRoleCode::Attacker, id),
        target_id: combat_choice(&offer, InteractionRoleCode::AttackTarget, wanderer),
        group: None,
    };
    let mut request = InteractionPreviewRequest {
        request_id: PreviewRequestId("wanderer-joint".into()),
        interaction_id: offer.interaction_id.clone(),
        response: InteractionResponse::Relations {
            relations: vec![edge(a)],
            sources: vec![combat_choice(&offer, InteractionRoleCode::Attacker, b)],
        },
    };
    let partial = preview_interaction_with_rejection(runner.state(), P0, &request)
        .unwrap()
        .draft
        .unwrap();
    assert_eq!(partial.verdict, InteractionDraftVerdict::Incomplete);
    assert!(!partial.additions.contains(&edge(b)));
    assert!(
        !partial.additions.is_empty(),
        "the selected source can attack one of the players instead"
    );
    request.response = InteractionResponse::Relations {
        relations: vec![edge(a), edge(b)],
        sources: vec![],
    };
    assert_eq!(
        preview_interaction_with_rejection(runner.state(), P0, &request)
            .unwrap()
            .draft
            .unwrap()
            .verdict,
        InteractionDraftVerdict::Impossible
    );
    request.response = InteractionResponse::Relations {
        relations: vec![edge(a)],
        sources: vec![],
    };
    assert_eq!(
        preview_interaction_with_rejection(runner.state(), P0, &request)
            .unwrap()
            .draft
            .unwrap()
            .verdict,
        InteractionDraftVerdict::Confirmable
    );
    submit_interaction(
        runner.state_mut(),
        P0,
        InteractionSubmission {
            interaction_id: offer.interaction_id,
            response: request.response,
        },
    )
    .unwrap();
    assert_eq!(
        runner.state().combat.as_ref().unwrap().attackers[0].object_id,
        a
    );
}

#[test]
fn unavailable_combat_preview_is_explicit_and_does_not_disable_authoritative_decline() {
    use engine::game::interaction::{preview_interaction_with_rejection, submit_interaction};
    use engine::types::interaction::{
        InteractionDraftVerdict, InteractionPreviewRequest, InteractionResponse,
        InteractionSubmission, PreviewRequestId,
    };
    for block_step in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let attacker = bear(&mut scenario, P0);
        for _ in 0..513 {
            bear(&mut scenario, if block_step { P1 } else { P0 });
        }
        let mut runner = scenario.build();
        if block_step {
            reach_blockers(&mut runner, vec![(attacker, AttackTarget::Player(P1))]);
        } else {
            runner.advance_to_combat();
        }
        let actor = if block_step { P1 } else { P0 };
        let offer = combat_offer(&mut runner, actor);
        let request = InteractionPreviewRequest {
            request_id: PreviewRequestId("bounded-combat".into()),
            interaction_id: offer.interaction_id.clone(),
            response: InteractionResponse::Relations {
                relations: vec![],
                sources: vec![],
            },
        };
        let first = preview_interaction_with_rejection(runner.state(), actor, &request).unwrap();
        assert_eq!(
            first,
            preview_interaction_with_rejection(runner.state(), actor, &request).unwrap()
        );
        let draft = first.draft.unwrap();
        assert_eq!(draft.verdict, InteractionDraftVerdict::Unavailable);
        assert!(draft.additions.is_empty());
        submit_interaction(
            runner.state_mut(),
            actor,
            InteractionSubmission {
                interaction_id: offer.interaction_id,
                response: request.response,
            },
        )
        .unwrap();
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { .. }
        ));
    }
}

#[test]
fn blocker_frontier_observes_per_attacker_maximum() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let tiger = scenario
        .add_creature_from_oracle(
            P0,
            "Stalking Tiger",
            3,
            3,
            "This creature can't be blocked by more than one creature.",
        )
        .id();
    let a = bear(&mut scenario, P1);
    let b = bear(&mut scenario, P1);
    let mut runner = scenario.build();
    reach_blockers(&mut runner, vec![(tiger, AttackTarget::Player(P1))]);
    let first = assess_blocker_draft(runner.state(), P1, &[(a, tiger)]).unwrap();
    assert_eq!(first.verdict, DraftVerdict::Confirmable);
    assert!(!first.additions.contains(&(b, tiger)));
    assert_eq!(
        assess_blocker_draft(runner.state(), P1, &[(a, tiger), (b, tiger)])
            .unwrap()
            .verdict,
        DraftVerdict::Impossible
    );
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![(a, tiger)],
        })
        .unwrap();
    assert!(runner.state().combat.as_ref().unwrap().blocker_assignments[&tiger].contains(&a));
}

#[test]
fn blocker_work_exhaustion_is_unavailable_not_impossible_and_decline_still_commits() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_enchantment_from_oracle(P0, "Goblin War Drums",
        "Creatures you control have menace. (They can't be blocked except by two or more creatures.)");
    let attackers: Vec<_> = (0..10)
        .map(|_| {
            scenario
                .add_creature_from_oracle(
                    P0,
                    "Stalking Tiger",
                    3,
                    3,
                    "This creature can't be blocked by more than one creature.",
                )
                .id()
        })
        .collect();
    for _ in 0..10 {
        bear(&mut scenario, P1);
    }
    let mut runner = scenario.build();
    reach_blockers(
        &mut runner,
        attackers
            .iter()
            .map(|&id| (id, AttackTarget::Player(P1)))
            .collect(),
    );
    // Reach guard: the pair-only domain is nonempty, below the domain limit,
    // but CR 509.1b makes every nonempty complete declaration illegal.
    assert_eq!(
        get_valid_block_targets_for_player(runner.state(), P1)
            .values()
            .map(Vec::len)
            .sum::<usize>(),
        100
    );
    let proof = assess_blocker_draft(runner.state(), P1, &[]).unwrap();
    assert_eq!(proof.verdict, DraftVerdict::Unavailable);
    assert!(proof.additions.is_empty());
    assert_eq!(
        proof,
        assess_blocker_draft(runner.state(), P1, &[]).unwrap()
    );
    runner
        .act(GameAction::DeclareBlockers {
            assignments: vec![],
        })
        .unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn attacker_work_exhaustion_through_preview_preserves_manual_validation() {
    use engine::game::interaction::{preview_interaction_with_rejection, submit_interaction};
    use engine::types::interaction::{
        InteractionDraftVerdict, InteractionOpportunityResponse, InteractionPresentationSurface,
        InteractionPreviewRequest, InteractionRelation, InteractionResponse, InteractionRoleCode,
        InteractionSubmission, PreviewRequestId,
    };
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let attackers: Vec<_> = (0..10).map(|_| bear(&mut scenario, P0)).collect();
    let sources: Vec<_> = (0..10).map(|_| scenario.add_creature_from_oracle(P0, "Courtly Provocateur", 1, 1,
        "{T}: Target creature attacks this turn if able.\n{T}: Target creature blocks this turn if able.").id()).collect();
    let mut runner = scenario.build();
    for (source, &attacker) in sources.into_iter().zip(&attackers) {
        let outcome = runner.activate(source, 0).target_object(attacker).resolve();
        assert!(matches!(
            outcome.final_waiting_for(),
            WaitingFor::Priority { .. }
        ));
    }
    runner.advance_to_combat();
    let offer = combat_offer(&mut runner, P0);
    let mut request = InteractionPreviewRequest {
        request_id: PreviewRequestId("attack-work-budget".into()),
        interaction_id: offer.interaction_id.clone(),
        response: InteractionResponse::Relations {
            relations: vec![],
            sources: vec![],
        },
    };
    let proof = preview_interaction_with_rejection(runner.state(), P0, &request).unwrap();
    assert_eq!(
        proof,
        preview_interaction_with_rejection(runner.state(), P0, &request).unwrap()
    );
    let draft = proof.draft.unwrap();
    assert_eq!(draft.verdict, InteractionDraftVerdict::Unavailable);
    assert!(draft.additions.is_empty());
    let InteractionOpportunityResponse::Schema { candidates, .. } = &offer.response else {
        panic!("schema");
    };
    let target = candidates.iter().find(|choice| choice.surfaces.iter().any(|surface| matches!(surface,
        InteractionPresentationSurface::Player { role: InteractionRoleCode::AttackTarget, seat, .. } if *seat == P1.0
    ))).expect("player attack target").id.clone();
    request.response = InteractionResponse::Relations {
        relations: attackers
            .iter()
            .map(|&id| InteractionRelation {
                source_id: combat_choice(&offer, InteractionRoleCode::Attacker, id),
                target_id: target.clone(),
                group: None,
            })
            .collect(),
        sources: vec![],
    };
    submit_interaction(
        runner.state_mut(),
        P0,
        InteractionSubmission {
            interaction_id: offer.interaction_id,
            response: request.response,
        },
    )
    .unwrap();
    // CR 508.1d: manual validation obeys all ten printed free requirements;
    // unavailable preview work must neither waive them nor prevent submission.
    assert_eq!(runner.state().combat.as_ref().unwrap().attackers.len(), 10);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
}
