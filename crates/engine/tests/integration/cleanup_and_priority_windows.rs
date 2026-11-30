use engine::game::derived_views::{derive_views, PassDestination};
use engine::game::engine::apply;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::actions::GameAction;
use engine::types::events::GameEvent;
use engine::types::format::FormatConfig;
use engine::types::game_state::{
    CastPaymentMode, GameState, PersistedGameState, PriorityPassingMode, WaitingFor,
};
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

fn choose_head(state: &mut GameState, first: PlayerId) {
    let WaitingFor::NamedChoice {
        player, options, ..
    } = &state.waiting_for
    else {
        panic!("expected team choice order, got {:?}", state.waiting_for)
    };
    assert_eq!(*player, P0);
    assert_eq!(options.len(), 2);
    assert!(["0", "1"]
        .iter()
        .all(|seat| options.iter().any(|option| option == *seat)));
    apply(
        state,
        P0,
        GameAction::ChooseOption {
            choice: first.0.to_string(),
        },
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
    for (tower, legacy) in [(false, true), (false, false), (true, false)] {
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
            choose_head(runner.state_mut(), P0);
            check_discard(&runner, P0, &first, 2);
            let mut order = first.clone();
            order.reverse();
            apply(
                runner.state_mut(),
                P0,
                GameAction::ReorderHand {
                    order: order.clone(),
                },
            )
            .expect("rearrange the hand without changing the offer");
            check_discard(&runner, P0, &first, 2);
            assert!(runner.state().players[0].hand.iter().eq(&order));
            let mut wire =
                serde_json::to_value(PersistedGameState::capture(runner.state().clone())).unwrap();
            let restore = |value| {
                serde_json::from_value::<PersistedGameState>(value)
                    .expect("well-formed save")
                    .into_game_state()
            };
            if legacy {
                wire["state"]["resolution_state_version"] = 17.into();
                assert!(wire["state"]
                    .as_object_mut()
                    .unwrap()
                    .remove("pending_cleanup_discards")
                    .is_some());
            }
            let mut duplicate = wire.clone();
            let cards = duplicate["state"]["waiting_for"]["data"]["cards"]
                .as_array_mut()
                .unwrap();
            cards[0] = cards[1].clone();
            assert!(
                restore(duplicate).is_err(),
                "a duplicate cannot stand in for a missing Island"
            );
            *runner.state_mut() = restore(wire).expect("reordered multi-hand cleanup save");
            check_discard(&runner, P0, &first, 2);
            assert!(runner.state().players[0].hand.iter().eq(&order));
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
fn cleanup_sba_without_a_trigger_opens_priority_with_or_without_discard() {
    let db = crate::support::shared_card_db().unwrap();
    for hand_size in [0, 8] {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::End);
        let elves = sc.add_real_card(P0, "Llanowar Elves", Zone::Battlefield, db);
        let growth = sc.add_real_card(P0, "Giant Growth", Zone::Hand, db);
        let scar = sc.add_real_card(P0, "Scar", Zone::Hand, db);
        let hand: Vec<_> = (0..hand_size)
            .map(|_| sc.add_real_card(P0, "Forest", Zone::Hand, db))
            .collect();
        sc.with_mana_pool(
            P0,
            [ManaType::Green, ManaType::Black]
                .map(|color| ManaUnit::new(color, elves, false, Vec::new()))
                .to_vec(),
        );
        let mut runner = sc.build();
        for seat in [P0, P1] {
            passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
        }
        for spell in [growth, scar] {
            runner.cast(spell).target_object(elves).resolve();
        }
        let turn = runner.state().turn_number;
        assert_eq!(runner.state().objects[&elves].toughness, Some(3));
        for seat in [P0, P1] {
            apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
        }
        if !hand.is_empty() {
            check_discard(&runner, P0, &hand, 1);
            runner
                .act(GameAction::SelectCards {
                    cards: vec![hand[0]],
                })
                .unwrap();
        }
        assert_eq!(runner.state().phase, Phase::Cleanup);
        assert_eq!(runner.state().turn_number, turn);
        assert_eq!(runner.state().objects[&elves].zone, Zone::Graveyard);
        assert!(runner.state().stack.is_empty());
        assert_eq!(
            runner.state().waiting_for,
            WaitingFor::Priority { player: P0 }
        );
        for seat in [P0, P1] {
            apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
        }
        assert_eq!(runner.state().turn_number, turn + 1);
        assert_eq!(runner.state().active_player, P1);
    }
}

#[test]
fn waylay_repeated_cleanup_drains_mana_before_the_second_exile_trigger() {
    let db = crate::support::shared_card_db().unwrap();
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::End);
    let first = sc.add_real_card(P0, "Waylay", Zone::Hand, db);
    let second = sc.add_real_card(P0, "Waylay", Zone::Hand, db);
    for _ in 0..7 {
        sc.add_real_card(P0, "Plains", Zone::Battlefield, db);
    }
    let tap_plains = |runner: &mut GameRunner| {
        let tap =
            engine::game::mana_sources::activatable_mana_actions_for_player(runner.state(), P0)
                .into_iter()
                .find(|action| matches!(action, GameAction::TapLandForMana { .. }))
                .expect("an untapped Plains");
        runner.act(tap).unwrap();
    };
    let mut runner = sc.build();
    for seat in [P0, P1] {
        passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
    }
    for _ in 0..3 {
        tap_plains(&mut runner);
    }
    runner.cast(first).resolve();
    let turn = runner.state().turn_number;
    for seat in [P0, P1] {
        apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
    }
    assert_eq!(runner.state().phase, Phase::Cleanup);
    assert_eq!(runner.state().stack.back().unwrap().source_id, first);
    runner.advance_until_stack_empty();
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    );
    for _ in 0..3 {
        tap_plains(&mut runner);
    }
    runner.cast(second).resolve();
    assert!(runner.state().stack.is_empty());
    tap_plains(&mut runner);
    assert_eq!(runner.state().players[0].mana_pool.total(), 1);
    for seat in [P0, P1] {
        apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
    }
    assert_eq!(runner.state().turn_number, turn);
    assert_eq!(runner.state().phase, Phase::Cleanup);
    assert_eq!(runner.state().stack.back().unwrap().source_id, second);
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    );
    // CR 500.5 + CR 514.3a: the second exile trigger cannot be answered with the first step's mana.
    assert_eq!(runner.state().players[0].mana_pool.total(), 0);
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

/// CR 117.3d + CR 605.3: tapping a land for mana is not a meaningful priority
/// decision, so it must not acknowledge an AutoPass interruption. An opposing
/// Lightning Bolt interrupts P1's AutoPass; tapping the first Island to prepare
/// Counterspell must leave P1's window standing so the second Island can pay.
#[test]
fn mana_preparation_does_not_acknowledge_an_autopass_interruption() {
    let db = crate::support::shared_card_db().unwrap();
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let bolt = sc.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
    let counterspell = sc.add_real_card(P1, "Counterspell", Zone::Hand, db);
    for _ in 0..2 {
        sc.add_real_card(P1, "Island", Zone::Battlefield, db);
    }
    sc.with_mana_pool(
        P0,
        vec![ManaUnit::new(ManaType::Red, ObjectId(0), false, vec![])],
    );
    let mut runner = sc.build();
    passing_mode(&mut runner, P0, PriorityPassingMode::FullControl);
    passing_mode(&mut runner, P1, PriorityPassingMode::AutoPass);

    runner.cast(bolt).target_player(P1).commit();
    runner.act(GameAction::PassPriority).unwrap();
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P1 }
    );
    assert!(
        runner.state().priority_passing_interrupted(P1),
        "the opposing Bolt interrupted P1's AutoPass"
    );

    let tap_island = |runner: &mut GameRunner| {
        let tap =
            engine::game::mana_sources::activatable_mana_actions_for_player(runner.state(), P1)
                .into_iter()
                .find(|action| matches!(action, GameAction::TapLandForMana { .. }))
                .expect("an untapped Island");
        runner.act(tap).unwrap();
    };
    tap_island(&mut runner);
    assert!(
        runner.state().priority_passing_interrupted(P1),
        "preparing mana must not consent to pass the interrupted window"
    );
    assert_eq!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P1 },
        "P1 still holds the window after the first mana ability"
    );

    tap_island(&mut runner);
    runner.cast(counterspell).target_object(bolt).commit();
    runner.resolve_top();
    runner.advance_until_stack_empty();
    assert_eq!(runner.life(P1), 20, "the Bolt was countered");
    assert_eq!(runner.state().objects[&bolt].zone, Zone::Graveyard);
}

/// CR 500.5 + CR 616.1: leaving End with unspent mana and two step-end mana
/// handlers that order differently opens a replacement choice before cleanup,
/// so a pass has no settled destination. Omnath, Locus of All makes the mana
/// black instead and Horizon Stone makes it colorless instead; either order
/// reaches a different pool, so the affected player chooses.
#[test]
fn end_step_destination_reports_unknown_when_step_end_mana_ordering_can_intervene() {
    let db = crate::support::shared_card_db().unwrap();
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::End);
    sc.add_real_card(P0, "Omnath, Locus of All", Zone::Battlefield, db);
    sc.add_real_card(P0, "Horizon Stone", Zone::Battlefield, db);
    sc.with_mana_pool(
        P0,
        vec![ManaUnit::new(ManaType::Green, ObjectId(0), false, vec![])],
    );
    let mut runner = sc.build();
    for seat in [P0, P1] {
        passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
    }
    assert_eq!(
        derive_views(runner.state(), Some(P0)).pass_destination,
        Some(PassDestination::Unknown),
        "the displayed destination must not promise a transition the choice interrupts"
    );
    for seat in [P0, P1] {
        apply(runner.state_mut(), seat, GameAction::PassPriority).unwrap();
    }
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { player: P0, .. }
        ),
        "reach: the actual passes open the step-end mana ordering choice, found {:?}",
        runner.state().waiting_for
    );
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
fn shared_priority_records_only_the_head_that_recommended_passing() {
    use engine::ai_support::{auto_pass_recommended_for_viewer, legal_actions_full};
    use engine::game::interaction::{bind_interaction_authority, derive_viewer_interaction};
    use engine::game::visibility::filter_state_for_viewer;
    use engine::types::interaction::InteractionSessionId;

    let db = crate::support::shared_card_db().unwrap();
    for (passing, holding) in [(P0, P1), (P1, P0)] {
        let mut sc = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
        sc.at_phase(Phase::PreCombatMain);
        let spell = sc.add_real_card(holding, "Revitalize", Zone::Hand, db);
        sc.with_mana_pool(
            holding,
            vec![ManaUnit::new(ManaType::White, ObjectId(0), false, vec![]); 2],
        );
        let mut runner = sc.build();
        bind_interaction_authority(runner.state_mut(), InteractionSessionId("two-heads".into()))
            .unwrap();
        for seat in [holding, P2, P3] {
            passing_mode(&mut runner, seat, PriorityPassingMode::FullControl);
        }
        passing_mode(&mut runner, passing, PriorityPassingMode::AutoPass);
        let state = runner.state();
        let (actions, _, _) = legal_actions_full(state);
        for (seat, expected) in [(passing, true), (holding, false)] {
            let filtered = filter_state_for_viewer(state, seat);
            assert_eq!(
                auto_pass_recommended_for_viewer(state, seat, &actions),
                expected
            );
            assert_eq!(
                derive_viewer_interaction(state, &filtered, seat).auto_pass_recommended,
                expected
            );
        }
        announce(&mut runner, holding, spell);
        assert_eq!(runner.state().stack.back().unwrap().source_id, spell);
        assert_eq!(
            runner
                .state()
                .priority_passes
                .iter()
                .copied()
                .collect::<Vec<_>>(),
            [passing]
        );
        assert!(!runner.state().priority_passing_interrupted(passing));
        apply(runner.state_mut(), holding, GameAction::PassPriority).unwrap();
        assert_eq!(
            runner.state().waiting_for,
            WaitingFor::Priority { player: P2 }
        );
    }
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
    let encoded = serde_json::to_vec(&PersistedGameState::capture(runner.state().clone())).unwrap();
    let restored = serde_json::from_slice::<PersistedGameState>(&encoded)
        .unwrap()
        .into_game_state()
        .unwrap();
    assert_eq!(restored.waiting_for, runner.state().waiting_for);
    assert_eq!(restored.stack, runner.state().stack);
    assert!(restored.priority_passing_interrupted(P1));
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
    let start = runner.state().clone();
    for [first, second] in [[P0, P1], [P1, P0]] {
        let mut state = start.clone();
        choose_head(&mut state, first);
        for seat in [first, second] {
            let id = picks[usize::from(seat.0)];
            assert!(matches!(state.waiting_for,
                WaitingFor::DiscardToHandSize { player, count: 1, .. } if player == seat));
            apply(
                &mut state,
                seat,
                GameAction::SelectCards { cards: vec![id] },
            )
            .unwrap();
            assert!(picks.iter().all(|id| state.objects[id].zone == Zone::Hand));
        }
        // Choose the opposite order for the replacement decisions.
        choose_head(&mut state, second);
        assert!(matches!(state.waiting_for,
            WaitingFor::ReplacementChoice { player, .. } if player == second));
        let partial = apply(
            &mut state,
            second,
            GameAction::ChooseReplacement { index: 0 },
        )
        .unwrap();
        assert!(partial.events.iter().all(|event| !matches!(
            event,
            GameEvent::ZoneChanged { .. } | GameEvent::Discarded { .. }
        )));
        assert!(picks.iter().all(|id| state.objects[id].zone == Zone::Hand));
        for viewer in [P2, P3] {
            let view = engine::game::visibility::filter_state_for_viewer(&state, viewer);
            for id in &picks {
                assert!(view.objects.get(id).is_none_or(|obj| obj.name != "Island"));
            }
            assert!(serde_json::to_value(&view)
                .unwrap()
                .get("pending_cleanup_discards")
                .is_none_or(serde_json::Value::is_null));
        }
        let mut abandoned = state.clone();
        let leave = apply(
            &mut abandoned,
            second,
            GameAction::Concede { player_id: second },
        )
        .unwrap();
        assert!(matches!(leave.waiting_for, WaitingFor::GameOver { .. }));
        assert!(!leave
            .events
            .iter()
            .any(|event| matches!(event, GameEvent::Discarded { .. })));

        let save = serde_json::to_vec(&PersistedGameState::capture(state.clone())).unwrap();
        let mut restored = serde_json::from_slice::<PersistedGameState>(&save)
            .unwrap()
            .into_game_state()
            .expect("restore while the last head is choosing");
        let finish = |state: &mut GameState| {
            assert!(matches!(state.waiting_for,
                WaitingFor::ReplacementChoice { player, .. } if player == first));
            let result = apply(state, first, GameAction::ChooseReplacement { index: 1 }).unwrap();
            for (id, seat) in picks.iter().zip([P0, P1]) {
                assert_eq!(state.objects[id].zone, Zone::Exile);
                assert_eq!(state.players[usize::from(seat.0)].hand.len(), 7);
                assert_eq!(
                    result
                        .events
                        .iter()
                        .filter(|event| matches!(event,
                    GameEvent::Discarded { player_id, object_id, .. }
                        if *player_id == seat && object_id == id))
                        .count(),
                    1
                );
            }
            assert_eq!(state.active_player, P2);
            assert!(matches!(
                state.waiting_for,
                WaitingFor::Priority { player: P2 }
            ));
            result.events
        };
        assert_eq!(finish(&mut state), finish(&mut restored));
    }
}
