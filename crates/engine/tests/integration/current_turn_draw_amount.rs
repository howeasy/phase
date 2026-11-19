//! CR 121.1 + CR 121.2 + CR 608.2c + CR 608.2h: ordered spells read completed
//! draws for the indicated player when the instruction is applied.

use crate::support::shared_card_db;
use engine::game::ability_utils::declared_targets_in_chain;
use engine::game::scenario::{CastCommit, CastOutcome, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::static_abilities::player_has_hexproof;
use engine::parser::oracle_nom::primitives::parse_mana_cost;
use engine::types::ability::TargetRef;
use engine::types::actions::GameAction;
use engine::types::events::{GameEvent, LossReason};
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::keywords::Keyword;
use engine::types::mana::{ManaColor, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const P2: PlayerId = PlayerId(2);
const FISTS: &str = "Draw a card. Until end of turn, target creature gains trample and gets +1/+0 for each card you've drawn this turn. (A creature with trample can deal excess combat damage to the player or planeswalker it's attacking.)";
const VORTEX: &str = "Target player draws two cards, then Cerebral Vortex deals damage to that player equal to the number of cards they've drawn this turn.";

fn printed(scenario: &mut GameScenario, player: PlayerId, name: &str, zone: Zone) -> ObjectId {
    scenario.add_real_card(
        player,
        name,
        zone,
        shared_card_db().expect("printed control fixture"),
    )
}

fn instant(scenario: &mut GameScenario, name: &str, oracle: &str, cost: &str) -> ObjectId {
    let (rest, mana) = parse_mana_cost(cost).expect("printed cost");
    assert!(rest.is_empty(), "entire printed cost parsed");
    scenario
        .add_spell_to_hand_from_oracle(P0, name, true, oracle)
        .with_mana_cost(mana)
        .id()
}

fn fists(scenario: &mut GameScenario) -> ObjectId {
    instant(scenario, "Fists of Flame", FISTS, "{1}{R}")
}
fn vortex(scenario: &mut GameScenario) -> ObjectId {
    instant(scenario, "Cerebral Vortex", VORTEX, "{1}{U}{R}")
}

fn fund(scenario: &mut GameScenario, player: PlayerId, colors: &[ManaType]) {
    scenario.with_mana_pool(
        player,
        colors
            .iter()
            .map(|&color| ManaUnit::new(color, ObjectId(0), false, vec![]))
            .collect(),
    );
}

fn library(scenario: &mut GameScenario, player: PlayerId) {
    scenario.with_library_top(player, &["Forest"; 7]);
}

fn resolved(outcome: &CastOutcome, spell: ObjectId) {
    outcome.assert_zone(&[spell], Zone::Graveyard);
    assert!(outcome.state().stack.is_empty());
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { player: _ }
    ));
}

fn announced(commit: &CastCommit<'_>, spell: ObjectId, target: TargetRef) {
    let entry = commit.state().stack.last().expect("spell on stack");
    assert_eq!(entry.source_id, spell);
    assert_eq!(
        declared_targets_in_chain(entry.ability().expect("spell ability")),
        [target]
    );
}

fn draw_ordinals(events: &[GameEvent], seat: PlayerId) -> impl Iterator<Item = u32> + '_ {
    events.iter().filter_map(move |event| {
        if let GameEvent::CardDrawn {
            player_id,
            object_id: _,
            nth_in_turn,
            nth_in_step: _,
        } = event
        {
            (*player_id == seat).then_some(*nth_in_turn)
        } else {
            None
        }
    })
}

fn assert_draws(events: &[GameEvent], seat: PlayerId, ordinals: &[u32]) {
    assert!(
        draw_ordinals(events, seat).eq(ordinals.iter().copied()),
        "expected actual draw ordinals {ordinals:?} for {seat:?}"
    );
}

fn assert_damage(outcome: &CastOutcome, source: ObjectId, seat: PlayerId, amount: u32) -> usize {
    let mut hits = outcome
        .events()
        .iter()
        .enumerate()
        .filter_map(|(index, event)| {
            if let GameEvent::DamageDealt {
                source_id,
                target,
                amount,
                is_combat,
                excess: _,
                source_incarnation: _,
            } = event
            {
                Some((index, *source_id, target, *amount, *is_combat))
            } else {
                None
            }
        });
    let (index, actual_source, target, actual_amount, combat) =
        hits.next().expect("the spell dealt damage");
    assert_eq!(
        (actual_source, target, actual_amount, combat),
        (source, &TargetRef::Player(seat), amount, false)
    );
    assert!(hits.next().is_none(), "one damage event only");
    outcome.assert_life_delta(seat, -(amount as i32));
    index
}

fn resolve_response(pending: &mut CastCommit<'_>, response: ObjectId) {
    for _ in 0..3 {
        if pending.state().objects[&response].zone == Zone::Graveyard {
            break;
        }
        pending
            .act(GameAction::PassPriority)
            .expect("resolve response");
    }
    assert_eq!(pending.state().objects[&response].zone, Zone::Graveyard);
}

/// CR 121.5 + CR 608.2h + CR 611.2a + CR 611.2d + CR 514.2: Impulse's
/// hand placement does not count. Fists counts its own draw and locks the
/// bonus on the one announced creature through cleanup.
#[test]
fn fists_counts_actual_draws_once_and_expires_at_cleanup() {
    use ManaType::{Blue, Colorless, Red};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::End);
    fund(
        &mut scenario,
        P0,
        &[
            Blue, Blue, Blue, Red, Colorless, Colorless, Colorless, Colorless,
        ],
    );
    library(&mut scenario, P0);
    library(&mut scenario, P1);
    let earlier = printed(&mut scenario, P0, "Vision Skeins", Zone::Hand);
    let later = printed(&mut scenario, P0, "Vision Skeins", Zone::Hand);
    let impulse = printed(&mut scenario, P0, "Impulse", Zone::Hand);
    let spell = fists(&mut scenario);
    let target = scenario.add_vanilla(P1, 2, 3);
    let other = scenario.add_vanilla(P0, 2, 3);
    let mut runner = scenario.build();

    let out = runner.cast(earlier).resolve();
    resolved(&out, earlier);
    for seat in [P0, P1] {
        assert_draws(out.events(), seat, &[1, 2]);
    }

    let out = runner.cast(impulse).resolve();
    let WaitingFor::DigChoice { player, cards, .. } = out.final_waiting_for() else {
        panic!("Impulse must ask which card to take");
    };
    assert_eq!((*player, cards.len()), (P0, 4));
    let keep = cards[1];
    assert_draws(out.events(), P0, &[]);
    let choice = runner
        .act(GameAction::SelectCards { cards: vec![keep] })
        .expect("take a looked-at card");
    assert_draws(&choice.events, P0, &[]);
    if let WaitingFor::DigRestSplitChoice {
        player,
        cards,
        top_count,
        ..
    } = choice.waiting_for
    {
        assert_eq!((player, top_count), (P0, 0));
        let bottom = runner
            .act(GameAction::SelectCards {
                cards: cards.into_iter().rev().collect(),
            })
            .expect("order the rest on the bottom");
        assert_draws(&bottom.events, P0, &[]);
    }
    assert_eq!(runner.state().objects[&keep].zone, Zone::Hand);
    assert_eq!(runner.state().objects[&impulse].zone, Zone::Graveyard);
    assert!(runner.state().stack.is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    ));

    let committed = runner.cast(spell).target_object(target).commit();
    announced(&committed, spell, TargetRef::Object(target));
    assert_eq!(committed.state().objects[&target].power, Some(2));
    let out = committed.resolve();
    resolved(&out, spell);
    assert_draws(out.events(), P0, &[3]);
    assert_draws(out.events(), P1, &[]);
    assert!(out.state().objects[&target].has_keyword(&Keyword::Trample));
    out.assert_power_toughness(other, 2, 3);
    assert!(!out.state().objects[&other].has_keyword(&Keyword::Trample));
    let power_at_resolution = out.power_toughness(target);

    let out = runner.cast(later).resolve();
    resolved(&out, later);
    assert_draws(out.events(), P0, &[4, 5]);
    assert_eq!(
        out.power_toughness(target),
        power_at_resolution,
        "later draws cannot change the bonus"
    );
    assert!(out.state().objects[&target].has_keyword(&Keyword::Trample));
    let prior_turn = runner.state().turn_number;
    runner.advance_to_upkeep();
    assert_eq!(
        (runner.state().turn_number, runner.state().phase),
        (prior_turn + 1, Phase::Upkeep)
    );
    let creature = &runner.state().objects[&target];
    assert_eq!((creature.power, creature.toughness), (Some(2), Some(3)));
    assert!(!creature.has_keyword(&Keyword::Trample));
    assert_eq!(
        power_at_resolution,
        (5, 3),
        "three draws, not the other seat or the card put into hand"
    );
}

/// CR 608.2b: losing the only target stops the earlier untargeted draw too.
#[test]
fn fists_does_not_draw_if_its_only_target_is_illegal() {
    use ManaType::{Colorless, Red};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    fund(&mut scenario, P0, &[Red, Red, Colorless]);
    library(&mut scenario, P0);
    let spell = fists(&mut scenario);
    let shock = printed(&mut scenario, P0, "Shock", Zone::Hand);
    let target = scenario.add_vanilla(P1, 2, 2);
    let mut runner = scenario.build();
    let mut pending = runner.cast(spell).target_object(target).commit();
    announced(&pending, spell, TargetRef::Object(target));
    drop(pending.cast(shock).target_object(target).commit());
    resolve_response(&mut pending, shock);
    assert_eq!(pending.state().objects[&target].zone, Zone::Graveyard);
    assert_eq!(
        pending
            .state()
            .stack
            .last()
            .expect("Fists still to resolve")
            .source_id,
        spell
    );
    let library_before = pending.state().players[0].library.len();
    let out = pending.resolve();
    resolved(&out, spell);
    assert_eq!(out.state().players[0].library.len(), library_before);
    assert_draws(out.events(), P0, &[]);
}

/// CR 101.2 + CR 609.3: Maralen prevents the draw, not the independent keyword grant.
#[test]
fn fists_grants_trample_at_zero_actual_draws() {
    use ManaType::{Colorless, Red};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    fund(&mut scenario, P0, &[Red, Colorless]);
    library(&mut scenario, P0);
    printed(
        &mut scenario,
        P1,
        "Maralen of the Mornsong",
        Zone::Battlefield,
    );
    let spell = fists(&mut scenario);
    let target = scenario.add_vanilla(P0, 2, 3);
    let mut runner = scenario.build();
    let out = runner.cast(spell).target_object(target).resolve();
    resolved(&out, spell);
    assert_draws(out.events(), P0, &[]);
    assert!(out.state().objects[&target].has_keyword(&Keyword::Trample));
    out.assert_power_toughness(target, 2, 3);
}

/// CR 120.2 + CR 608.2h: P2 alone takes damage from Vortex, after both draws.
#[test]
fn vortex_counts_only_its_chosen_seat_including_its_own_two_draws() {
    use ManaType::{Black, Blue, Colorless, Red};
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    fund(
        &mut scenario,
        P0,
        &[Black, Black, Black, Black, Blue, Red, Colorless],
    );
    for seat in [P0, P1, P2] {
        library(&mut scenario, seat);
    }
    let first = printed(&mut scenario, P0, "Sign in Blood", Zone::Hand);
    let second = printed(&mut scenario, P0, "Sign in Blood", Zone::Hand);
    let spell = vortex(&mut scenario);
    let mut runner = scenario.build();
    for (card, seat) in [(first, P1), (second, P2)] {
        let out = runner.cast(card).target_player(seat).resolve();
        resolved(&out, card);
        assert_draws(out.events(), seat, &[1, 2]);
        out.assert_life_delta(seat, -2);
    }
    let committed = runner.cast(spell).target_player(P2).commit();
    announced(&committed, spell, TargetRef::Player(P2));
    let out = committed.resolve();
    resolved(&out, spell);
    for seat in [P0, P1] {
        assert_draws(out.events(), seat, &[]);
        out.assert_life_delta(seat, 0);
    }
    assert_draws(out.events(), P2, &[3, 4]);
    let hit = assert_damage(&out, spell, P2, 4);
    assert_draws(&out.events()[..hit], P2, &[3, 4]);
}

/// CR 608.2b + CR 702.11c: Surge makes Vortex's lone target illegal before either instruction.
#[test]
fn vortex_neither_draws_nor_damages_a_player_made_illegal() {
    use ManaType::{Blue, Colorless, Red, White};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    fund(&mut scenario, P0, &[Blue, Red, Colorless]);
    fund(&mut scenario, P1, &[White]);
    library(&mut scenario, P1);
    let spell = vortex(&mut scenario);
    let surge = printed(&mut scenario, P1, "Surge of Salvation", Zone::Hand);
    let mut runner = scenario.build();
    let mut pending = runner.cast(spell).target_player(P1).commit();
    announced(&pending, spell, TargetRef::Player(P1));
    pending
        .act(GameAction::PassPriority)
        .expect("let the targeted player respond");
    assert!(matches!(
        pending.state().waiting_for,
        WaitingFor::Priority { player: P1 }
    ));
    drop(pending.cast(surge).commit());
    resolve_response(&mut pending, surge);
    assert!(player_has_hexproof(pending.state(), P1));
    announced(&pending, spell, TargetRef::Player(P1));
    let library_before = pending.state().players[1].library.len();
    let out = pending.resolve();
    resolved(&out, spell);
    assert_eq!(out.state().players[1].library.len(), library_before);
    assert_draws(out.events(), P1, &[]);
    out.assert_life_delta(P1, 0);
}

/// CR 614.6: redirected draws count only for the player who actually drew.
#[test]
fn vortex_uses_actual_draws_after_notion_thief_redirects_its_instruction() {
    use ManaType::{Black, Blue, Colorless, Red};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    fund(
        &mut scenario,
        P0,
        &[
            Black, Black, Black, Blue, Blue, Blue, Red, Colorless, Colorless, Colorless,
        ],
    );
    for seat in [P0, P1] {
        library(&mut scenario, seat);
    }
    let reach = printed(&mut scenario, P0, "Reach Through Mists", Zone::Hand);
    let sign = printed(&mut scenario, P0, "Sign in Blood", Zone::Hand);
    let thief = printed(&mut scenario, P0, "Notion Thief", Zone::Hand);
    let spell = vortex(&mut scenario);
    let mut runner = scenario.build();
    let out = runner.cast(reach).resolve();
    resolved(&out, reach);
    assert_draws(out.events(), P0, &[1]);
    let out = runner.cast(sign).target_player(P1).resolve();
    resolved(&out, sign);
    assert_draws(out.events(), P1, &[1, 2]);
    let out = runner.cast(thief).resolve();
    out.assert_zone(&[thief], Zone::Battlefield);
    assert!(out.state().stack.is_empty());
    let out = runner.cast(spell).target_player(P1).resolve();
    resolved(&out, spell);
    assert_draws(out.events(), P0, &[2, 3]);
    assert_draws(out.events(), P1, &[]);
    out.assert_life_delta(P0, 0);
    assert_damage(&out, spell, P1, 2);
}

/// CR 104.3a + CR 608.2c + CR 800.4a: the announced player can leave while
/// Notion Thief's substitute draw is paused on another player's Abundance.
#[test]
fn vortex_finishes_without_damage_if_its_target_concedes_during_the_draw() {
    use ManaType::{Black, Blue, Colorless, Red};
    let seats = [P0, P1, P2];
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    fund(
        &mut scenario,
        P0,
        &[Black, Black, Blue, Blue, Colorless, Red],
    );
    fund(&mut scenario, P2, &[Black, Blue, Colorless, Colorless]);
    for seat in seats {
        library(&mut scenario, seat);
    }
    let reach = printed(&mut scenario, P0, "Reach Through Mists", Zone::Hand);
    let sign = printed(&mut scenario, P0, "Sign in Blood", Zone::Hand);
    let thief = printed(&mut scenario, P2, "Notion Thief", Zone::Hand);
    let abundance = printed(&mut scenario, P2, "Abundance", Zone::Battlefield);
    let spell = vortex(&mut scenario);
    let mut runner = scenario.build();

    // Both P1 and a wrongly substituted P0 already have draws to count.
    let out = runner.cast(reach).resolve();
    resolved(&out, reach);
    assert_draws(out.events(), P0, &[1]);
    let out = runner.cast(sign).target_player(P1).resolve();
    resolved(&out, sign);
    assert_draws(out.events(), P1, &[1, 2]);
    for _ in 0..2 {
        runner
            .act(GameAction::PassPriority)
            .expect("pass priority to P2");
    }
    let out = runner.cast(thief).resolve();
    out.assert_zone(&[thief], Zone::Battlefield);

    let mut pending = runner.cast(spell).target_player(P1).commit();
    announced(&pending, spell, TargetRef::Player(P1));
    let life_before = seats.map(|seat| pending.state().players[seat.0 as usize].life);
    let mut events = Vec::new();
    for _ in 0..2 {
        events.extend(
            pending
                .act(GameAction::PassPriority)
                .expect("pass priority")
                .events,
        );
    }
    let paused = pending
        .act(GameAction::PassPriority)
        .expect("begin resolving Cerebral Vortex");
    let WaitingFor::ReplacementChoice {
        player: P2,
        candidates,
        ..
    } = &paused.waiting_for
    else {
        panic!(
            "Notion Thief must give P2 an Abundance prompt: {:?}",
            paused.waiting_for
        );
    };
    let decline = candidates
        .iter()
        .position(|option| option.source_id == abundance && option.description == "Decline")
        .expect("P2 can decline Abundance");
    assert_eq!(pending.state().objects[&spell].zone, Zone::Stack);

    let departure = pending
        .act(GameAction::Concede { player_id: P1 })
        .expect("P1 may concede while P2 has the choice");
    assert_eq!(departure.waiting_for, paused.waiting_for);
    events.extend(paused.events);
    events.extend(departure.events);
    events.extend(
        pending
            .act(GameAction::ChooseReplacement { index: decline })
            .expect("P2 declines Abundance and finishes the draw")
            .events,
    );

    let mut ordered = events.iter().filter(|event| {
        matches!(
            event,
            GameEvent::PlayerEliminated { .. }
                | GameEvent::CardDrawn { .. }
                | GameEvent::StackResolved { .. }
        )
    });
    assert!(matches!(
        ordered.next(),
        Some(GameEvent::PlayerEliminated { player_id: P1 })
    ));
    assert!(matches!(
        ordered.next(),
        Some(GameEvent::CardDrawn {
            player_id: P2,
            nth_in_turn: 1,
            ..
        })
    ));
    assert!(matches!(
        ordered.next(),
        Some(GameEvent::StackResolved { object_id }) if *object_id == spell
    ));
    assert!(ordered.next().is_none(), "no second draw or resolution");
    assert!(!events.iter().any(|event| matches!(
        event,
        GameEvent::DamageDealt { .. } | GameEvent::LifeChanged { .. }
    )));
    let state = pending.state();
    assert_eq!(state.players[P1.0 as usize].cards_drawn_this_turn, 2);
    assert_eq!(
        seats.map(|seat| state.players[seat.0 as usize].life),
        life_before
    );
    assert_eq!(state.objects[&spell].zone, Zone::Graveyard);
    assert!(state.stack.is_empty());
    assert!(matches!(
        state.waiting_for,
        WaitingFor::Priority { player: P0 | P2 }
    ));
}

/// CR 121.2b: only the first of Vortex's two draws is allowed by Spirit.
#[test]
fn vortex_does_not_count_a_prevented_draw() {
    use ManaType::{Blue, Colorless, Red};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    fund(&mut scenario, P0, &[Blue, Red, Colorless]);
    library(&mut scenario, P1);
    printed(
        &mut scenario,
        P0,
        "Spirit of the Labyrinth",
        Zone::Battlefield,
    );
    let spell = vortex(&mut scenario);
    let mut runner = scenario.build();
    let out = runner.cast(spell).target_player(P1).resolve();
    resolved(&out, spell);
    assert_draws(out.events(), P1, &[1]);
    out.assert_hand_drawn(P1, 1);
    assert_damage(&out, spell, P1, 1);
}

/// CR 121.4 + CR 704.5b: Vortex deals damage for the successful draw before
/// state-based actions eliminate the player whose second draw failed.
#[test]
fn vortex_does_not_count_a_failed_empty_library_draw() {
    use ManaType::{Blue, Colorless, Red};
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    fund(&mut scenario, P0, &[Blue, Red, Colorless]);
    scenario.with_library_top(P1, &["Forest"]);
    let spell = vortex(&mut scenario);
    let mut runner = scenario.build();
    let out = runner.cast(spell).target_player(P1).resolve();
    resolved(&out, spell);
    assert_draws(out.events(), P1, &[1]);
    let loss = out.events().iter().position(|event| matches!(event, GameEvent::PlayerLost { player_id: P1, reasons } if reasons.contains(&LossReason::DrewFromEmptyLibrary))).expect("the second draw attempt empties the player's chance to continue");
    let hit = assert_damage(&out, spell, P1, 1);
    assert!(
        hit < loss,
        "damage is part of the spell, before the state-based loss"
    );
}

/// CR 608.2h: the count resets at a real turn boundary, before the new draw step.
#[test]
fn vortex_excludes_prior_turns_draws() {
    use ManaType::{Blue, Colorless};
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::End);
    fund(&mut scenario, P0, &[Blue, Colorless]);
    for seat in [P0, P1] {
        library(&mut scenario, seat);
    }
    for color in [ManaColor::Blue, ManaColor::Red, ManaColor::White] {
        scenario.add_basic_land(P0, color);
    }
    let earlier = printed(&mut scenario, P0, "Vision Skeins", Zone::Hand);
    let spell = vortex(&mut scenario);
    let mut runner = scenario.build();
    let out = runner.cast(earlier).resolve();
    resolved(&out, earlier);
    assert_draws(out.events(), P1, &[1, 2]);
    let prior_turn = runner.state().turn_number;
    runner.advance_to_upkeep();
    let state = runner.state();
    assert_eq!(
        (state.turn_number, state.phase, state.active_player),
        (prior_turn + 1, Phase::Upkeep, P1)
    );
    assert!(matches!(
        state.waiting_for,
        WaitingFor::Priority { player: P1 }
    ));
    runner
        .act(GameAction::PassPriority)
        .expect("P1 passes upkeep priority to P0");
    let out = runner.cast(spell).target_player(P1).resolve();
    resolved(&out, spell);
    assert_draws(out.events(), P1, &[1, 2]);
    assert_damage(&out, spell, P1, 2);
}
