use engine::game::derived_views::{derive_views, PassDestination};
use engine::game::engine::apply;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::actions::GameAction;
use engine::types::events::GameEvent;
use engine::types::format::FormatConfig;
use engine::types::game_state::{CastPaymentMode, PriorityPassingMode, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::zones::Zone;
use engine::types::PlayerId;

const P2: PlayerId = PlayerId(2);
const P3: PlayerId = PlayerId(3);
const TOWER: &str = "You have no maximum hand size.\n{T}: Add {C}.";

fn passing_mode(runner: &mut GameRunner, seat: PlayerId, mode: PriorityPassingMode) {
    apply(
        runner.state_mut(),
        seat,
        GameAction::SetPriorityPassingMode { mode },
    )
    .unwrap();
}

fn check_discard(runner: &GameRunner, seat: PlayerId, hand: &[ObjectId], excess: usize) {
    let WaitingFor::DiscardToHandSize {
        player,
        count,
        cards,
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected cleanup choice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!((*player, *count), (seat, excess));
    assert_eq!(cards.as_slice(), hand);
}

#[test]
fn shared_cleanup_uses_each_heads_maximum_and_waits_for_all_choices() {
    let db = crate::support::shared_card_db().unwrap();
    for tower in [false, true] {
        let mut sc = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
        sc.at_phase(Phase::End);
        if tower {
            sc.add_land_from_oracle(P0, "Reliquary Tower", TOWER);
        }
        let first: Vec<_> = (0..9)
            .map(|_| sc.add_real_card(P0, "Island", Zone::Hand, db))
            .collect();
        let second: Vec<_> = (0..8)
            .map(|_| sc.add_real_card(P1, "Island", Zone::Hand, db))
            .collect();
        for _ in 0..9 {
            sc.add_real_card(P2, "Island", Zone::Hand, db);
        }
        let mut runner = sc.build();
        for seat in [P0, P1, P2, P3] {
            passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
        }
        let turn = runner.state().turn_number;
        assert_eq!(
            derive_views(runner.state(), Some(P0)).pass_destination,
            Some(PassDestination::Step(Phase::Cleanup))
        );
        for seat in [P0, P1, P2, P3] {
            apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
        }
        // CR 805.6 + CR 514.1: both hands stay intact while a head is choosing.
        if !tower {
            check_discard(&runner, P0, &first, 2);
            apply(
                runner.state_mut(),
                P0,
                GameAction::SelectCards {
                    cards: first[7..].to_vec(),
                },
            )
            .unwrap();
        }
        check_discard(&runner, P1, &second, 1);
        assert_eq!(runner.state().players[0].hand.len(), 9);
        assert_eq!(runner.state().objects[&second[7]].zone, Zone::Hand);
        apply(
            runner.state_mut(),
            P1,
            GameAction::SelectCards {
                cards: vec![second[7]],
            },
        )
        .unwrap();
        assert_eq!(
            runner.state().players[0].hand.len(),
            if tower { 9 } else { 7 }
        );
        for id in &first[7..] {
            assert_eq!(
                runner.state().objects[id].zone,
                if tower { Zone::Hand } else { Zone::Graveyard }
            );
        }
        assert_eq!(runner.state().objects[&second[7]].zone, Zone::Graveyard);
        assert_eq!(runner.state().players[1].hand.len(), 7);
        assert_eq!(runner.state().players[2].hand.len(), 9);
        assert_eq!(runner.state().active_player, P2);
        assert_eq!(runner.state().turn_number, turn + 1);
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player: P2 }
        ));
    }
}

#[test]
fn end_step_destination_predicts_mandatory_discard_not_uneventful_cleanup() {
    let db = crate::support::shared_card_db().unwrap();
    for tower in [false, true] {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::End);
        let hand: Vec<_> = (0..9)
            .map(|_| sc.add_real_card(P0, "Island", Zone::Hand, db))
            .collect();
        if tower {
            sc.add_land_from_oracle(P0, "Reliquary Tower", TOWER);
        }
        let mut runner = sc.build();
        for seat in [P0, P1] {
            passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
        }
        let destination = derive_views(runner.state(), Some(P0)).pass_destination;
        assert_eq!(
            destination,
            Some(if tower {
                PassDestination::NextTurn
            } else {
                PassDestination::Step(Phase::Cleanup)
            })
        );
        for seat in [P0, P1] {
            apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
        }
        if !tower {
            check_discard(&runner, P0, &hand, 2);
            runner
                .act(GameAction::SelectCards {
                    cards: hand[7..].to_vec(),
                })
                .unwrap();
        }
        assert_eq!(
            runner.state().players[0].hand.len(),
            if tower { 9 } else { 7 }
        );
        assert_eq!(runner.state().active_player, P1);
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player: P1 }
        ));
    }
}

fn announce(runner: &mut GameRunner, player: PlayerId, spell: ObjectId) {
    let card_id = runner.state().objects[&spell].card_id;
    apply(
        runner.state_mut(),
        player,
        GameAction::CastSpell {
            object_id: spell,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        },
    )
    .unwrap();
}

#[test]
fn ordering_own_cast_triggers_preserves_the_priority_to_respond() {
    let db = crate::support::shared_card_db().unwrap();
    let mut sc = GameScenario::new_with_format(FormatConfig::commander(), 4, 42);
    sc.at_phase(Phase::PreCombatMain);
    let spider = sc.add_real_card(P1, "Dragonlair Spider", Zone::Battlefield, db);
    let ammit = sc.add_real_card(P1, "Ammit Eternal", Zone::Battlefield, db);
    let spell = sc.add_real_card(P0, "Revitalize", Zone::Hand, db);
    let response = sc.add_real_card(P1, "Revitalize", Zone::Hand, db);
    for seat in [P0, P1] {
        sc.with_mana_pool(
            seat,
            vec![ManaUnit::new(ManaType::White, ObjectId(0), false, vec![]); 2],
        );
    }
    let mut runner = sc.build();
    for seat in [P0, P2, P3] {
        passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
    }
    passing_mode(&mut runner, P1, PriorityPassingMode::AutoPass);
    announce(&mut runner, P0, spell);
    // CR 117.5 + CR 603.3b: both opponent-cast triggers need placement before priority.
    let WaitingFor::OrderTriggers {
        player: P1,
        triggers,
    } = &runner.state().waiting_for
    else {
        panic!("opponent cast did not ask P1 to order their triggers");
    };
    let sources: Vec<_> = triggers.iter().map(|t| t.source_id).collect();
    assert!(sources == [spider, ammit] || sources == [ammit, spider]);
    apply(
        runner.state_mut(),
        P1,
        GameAction::OrderTriggers { order: vec![1, 0] },
    )
    .unwrap();
    assert!(
        runner.state().priority_passing_interrupted(P1),
        "choosing trigger order did not offer a chance to cast the response"
    );
    assert_eq!(
        runner
            .state()
            .stack
            .iter()
            .map(|e| e.source_id)
            .collect::<Vec<_>>(),
        [spell, sources[1], sources[0]]
    );
    apply(runner.state_mut(), P0, GameAction::PassPriority).unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P1 }
    ));
    announce(&mut runner, P1, response);
    assert_eq!(runner.state().stack.back().unwrap().source_id, response);
    assert_eq!(runner.state().stack.len(), 4);
    assert!(!runner.state().priority_passing_interrupted(P1));
    assert_eq!(
        runner.state().priority_passing_mode(P1),
        PriorityPassingMode::AutoPass
    );
}

#[test]
fn shared_cleanup_finishes_both_hands_across_discard_replacements() {
    let db = crate::support::shared_card_db().unwrap();
    let mut sc = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
    sc.at_phase(Phase::End);
    for seat in [P2, P3] {
        sc.add_enchantment_from_oracle(
            seat,
            "Rest in Peace",
            "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.",
        );
    }
    let mut picks = Vec::new();
    for seat in [P0, P1] {
        for _ in 0..7 {
            sc.add_real_card(seat, "Island", Zone::Hand, db);
        }
        picks.push(sc.add_real_card(seat, "Island", Zone::Hand, db));
    }
    let mut runner = sc.build();
    for seat in [P0, P1, P2, P3] {
        passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
    }
    for seat in [P0, P1, P2, P3] {
        apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
    }
    for (&id, seat) in picks.iter().zip([P0, P1]) {
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::DiscardToHandSize { player, count: 1, .. } if player == seat
        ));
        apply(
            runner.state_mut(),
            seat,
            GameAction::SelectCards { cards: vec![id] },
        )
        .unwrap();
    }
    // CR 616.1: each card's owner chooses between the two graveyard redirects.
    for (&id, seat) in picks.iter().zip([P0, P1]) {
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { player, .. } if player == seat
        ));
        let result = apply(
            runner.state_mut(),
            seat,
            GameAction::ChooseReplacement { index: 0 },
        )
        .unwrap();
        assert_eq!(
            result
                .events
                .iter()
                .filter(|event| matches!(
                    event,
                    GameEvent::Discarded { player_id, object_id, .. }
                        if *player_id == seat && *object_id == id
                ))
                .count(),
            1
        );
        assert_eq!(runner.state().objects[&id].zone, Zone::Exile);
    }
    assert_eq!(runner.state().active_player, P2);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P2 }
    ));
}
