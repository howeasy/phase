//! Harm's Way (#4793) and the "next N damage … is dealt to any target instead"
//! redirection class, driven through the production cast / activation pipeline.
//!
//! Timing (CR 115.1a + CR 601.2c): the "any target" recipient is chosen as the
//! spell is cast; the source is chosen as the effect is created, on resolution
//! (CR 609.7a). Zhalfirin Crusader chooses its recipient on activation
//! (CR 115.1c + CR 602.2b). The "any target" domain (CR 115.4) is enforced at
//! cast time and rechecked on resolution (CR 608.2b).

use crate::support::shared_card_db;
use engine::game::combat::AttackTarget;
use engine::game::effects::deal_damage;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::parser::oracle::parse_oracle_text;
use engine::types::ability::{
    AbilityKind, ControllerRef, DamageRedirectTarget, Effect, EffectKind, QuantityExpr,
    ResolvedAbility, TargetFilter, TargetRef,
};
use engine::types::actions::GameAction;
use engine::types::card_type::CoreType;
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::game_state::{CastPaymentMode, GameState, StackEntryKind, WaitingFor};
use engine::types::identifiers::ObjectId;
use engine::types::mana::{ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::zones::Zone;

const HARMS_WAY: &str = "The next 2 damage that a source of your choice would deal to you and/or permanents you control this turn is dealt to any target instead.";
const LIGHTNING_STRIKE: &str = "Lightning Strike deals 3 damage to any target.";
const ZHALFIRIN_CRUSADER: &str = "Flanking (Whenever a creature without flanking blocks this creature, the blocking creature gets -1/-1 until end of turn.)\n{1}{W}: The next 1 damage that would be dealt to this creature this turn is dealt to any target instead.";
const NOMADS_EN_KOR: &str = "{0}: The next 1 damage that would be dealt to this creature this turn is dealt to target creature you control instead.";

/// A real damage event through the engine's `DealDamage` resolver (secondary
/// seam, labelled): the replacement pipeline is reached from that resolver.
fn deal(
    runner: &mut GameRunner,
    source: ObjectId,
    controller: PlayerId,
    target: TargetRef,
    amount: i32,
) {
    let ability = ResolvedAbility::new(
        Effect::DealDamage {
            amount: QuantityExpr::Fixed { value: amount },
            target: TargetFilter::Any,
            damage_source: None,
            excess: None,
        },
        vec![target],
        source,
        controller,
    );
    let mut events = Vec::<GameEvent>::new();
    deal_damage::resolve(runner.state_mut(), &ability, &mut events)
        .expect("the damage event resolves");
}

fn damage_marked(runner: &GameRunner, id: ObjectId) -> u32 {
    runner.state().objects[&id].damage_marked
}

/// Make an object an artifact creature in both its current and base types, so a
/// layer pass cannot restore or remove a type behind the test's back.
fn make_artifact_creature(runner: &mut GameRunner, id: ObjectId) {
    let obj = runner.state_mut().objects.get_mut(&id).unwrap();
    obj.card_types.core_types.push(CoreType::Artifact);
    obj.base_card_types.core_types.push(CoreType::Artifact);
}

/// Strip the Creature type from both the current and base types.
fn strip_creature(state: &mut engine::types::game_state::GameState, id: ObjectId) {
    let obj = state.objects.get_mut(&id).unwrap();
    obj.card_types
        .core_types
        .retain(|t| *t != CoreType::Creature);
    obj.base_card_types
        .core_types
        .retain(|t| *t != CoreType::Creature);
}

/// Resolve Harm's Way (already cast with its target) to its CR 609.7a source
/// choice and pick `source`.
fn choose_source(runner: &mut GameRunner, outcome_wait: &WaitingFor, source: ObjectId) {
    let WaitingFor::DamageSourceChoice {
        player, options, ..
    } = outcome_wait
    else {
        panic!("Harm's Way must stop at its CR 609.7a source choice, got {outcome_wait:?}");
    };
    assert_eq!(*player, P0);
    assert!(
        options.contains(&source),
        "the chosen source must be offered: {options:?}"
    );
    runner
        .act(GameAction::ChooseDamageSource { source })
        .expect("the selected source binds the pending redirection");
}

/// T1 — CR 614.9 + CR 609.7a + CR 115.1a: in real combat, the 2-damage budget
/// splits the chosen attacker's 3 (2 → the chosen player, 1 stays on P0), and the
/// unchosen attacker is untouched. Reverting the player-recipient latch, the
/// production, or the direct spell route leaves P0 at −5 and P1 at 0.
#[test]
fn harms_way_redirects_two_of_the_chosen_attackers_damage_to_the_chosen_player() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::End);
    scenario.with_library_top(P0, &["P0 draw"]);
    scenario.with_library_top(P1, &["P1 draw"]);
    let harms_way = scenario
        .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
        .id();
    let chosen = scenario.add_creature(P1, "Chosen", 3, 3).id();
    let other = scenario.add_creature(P1, "Other", 2, 2).id();
    let mut runner = scenario.build();

    runner.advance_to_phase(Phase::PreCombatMain);
    assert_eq!(runner.state().active_player, P1);
    runner.advance_to_combat();
    runner
        .declare_attackers(&[
            (chosen, AttackTarget::Player(P0)),
            (other, AttackTarget::Player(P0)),
        ])
        .expect("P1 declares both attackers");
    if matches!(runner.state().waiting_for, WaitingFor::Priority { .. }) {
        runner.pass_both_players();
    }
    if matches!(
        runner.state().waiting_for,
        WaitingFor::DeclareBlockers { .. }
    ) {
        runner
            .declare_blockers(&[])
            .expect("P0 declares no blockers");
    }
    runner
        .act(GameAction::PassPriority)
        .expect("P1 passes priority to the defending caster");

    let commit = runner.cast(harms_way).target_player(P1).commit();
    // CR 115.1a + CR 601.2c: the "any target" recipient is fixed at cast.
    assert!(
        commit.state().stack.iter().any(|entry| matches!(
            &entry.kind,
            StackEntryKind::Spell { ability: Some(ability), .. }
                if ability.targets.contains(&TargetRef::Player(P1))
        )),
        "Harm's Way's target must be chosen as it is cast"
    );
    let cast = commit.resolve();
    let WaitingFor::DamageSourceChoice { options, .. } = cast.final_waiting_for() else {
        panic!(
            "expected the source choice, got {:?}",
            cast.final_waiting_for()
        );
    };
    assert!(
        options.contains(&other),
        "every source is offered: {options:?}"
    );
    choose_source(&mut runner, cast.final_waiting_for(), chosen);

    let combat = runner.combat_damage();
    assert_eq!(
        combat.life_delta(P0),
        -3,
        "1 leftover from the chosen attacker + 2 from the unchosen attacker"
    );
    assert_eq!(
        combat.life_delta(P1),
        -2,
        "exactly 2 of the chosen attacker's damage is dealt to the chosen player"
    );
}

/// Build the CR 115.4 domain fixture and cast `spell` with no preselected
/// targets, returning the single target slot's legal targets and the fixture ids.
fn any_target_slot(name: &str, text: &str) -> (Vec<TargetRef>, [ObjectId; 4]) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, name, true, text)
        .id();
    let land = scenario.add_land_from_oracle(P1, "Probe Land", "").id();
    let artifact = scenario.add_artifact_from_oracle(P1, "Probe Rock", "").id();
    let bear = scenario.add_creature(P1, "Bear", 2, 2).id();
    let walker = scenario
        .add_planeswalker_from_oracle(P1, "Probe Walker", "Jace", 3, "")
        .id();
    let mut runner = scenario.build();

    let card_id = runner.state().objects[&spell].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: spell,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::default(),
        })
        .expect("casting reaches target selection");
    let WaitingFor::TargetSelection { target_slots, .. } = &runner.state().waiting_for else {
        panic!(
            "{name} must ask for its target, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(target_slots.len(), 1, "{name} declares exactly one target");
    (
        target_slots[0].legal_targets.clone(),
        [land, artifact, bear, walker],
    )
}

/// T1b — CR 115.4 + CR 601.2c: the redirect recipient's legal targets are the
/// "any target" domain — players, creatures, planeswalkers, and battles, never a
/// land or a noncreature artifact. Lightning Strike is the sibling guard for the
/// existing `DealDamage` domain. Reverting the role-aware predicate to
/// `DealDamage`-only offers the land and artifact for Harm's Way.
#[test]
fn harms_way_offers_only_the_any_target_domain() {
    for (name, text) in [
        ("Harm's Way", HARMS_WAY),
        ("Lightning Strike", LIGHTNING_STRIKE),
    ] {
        let (legal, [land, artifact, bear, walker]) = any_target_slot(name, text);
        for positive in [
            TargetRef::Player(P0),
            TargetRef::Player(P1),
            TargetRef::Object(bear),
            TargetRef::Object(walker),
        ] {
            assert!(
                legal.contains(&positive),
                "{name}: {positive:?} is a legal 'any target': {legal:?}"
            );
        }
        for negative in [TargetRef::Object(land), TargetRef::Object(artifact)] {
            assert!(
                !legal.contains(&negative),
                "{name}: CR 115.4 — {negative:?} is not a legal 'any target': {legal:?}"
            );
        }
    }
}

/// Scenario with an artifact-creature Golem controlled by P1 and `spell` in P0's
/// hand, at P0's main phase.
fn golem_fixture(name: &str, text: &str) -> (GameRunner, ObjectId, ObjectId) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, name, true, text)
        .id();
    let golem = scenario.add_creature(P1, "Golem", 3, 3).id();
    let mut runner = scenario.build();
    make_artifact_creature(&mut runner, golem);
    (runner, spell, golem)
}

/// T1c — CR 608.2b + CR 115.4: Harm's Way's only target stops being a creature
/// while it is on the stack. It is no longer an "any target", so the spell doesn't
/// resolve: no source choice, no shield. The paired positive casts at the same
/// unmutated Golem and reaches the source choice. Reverting the resolution
/// domain recheck keeps the noncreature artifact legal and halts at the choice.
#[test]
fn harms_way_does_not_resolve_when_its_target_leaves_the_any_target_domain() {
    let (mut runner, harms_way, golem) = golem_fixture("Harm's Way", HARMS_WAY);
    let mut commit = runner.cast(harms_way).target_objects(&[golem]).commit();
    strip_creature(commit.state_mut(), golem);
    let golem_obj = &commit.state().objects[&golem];
    assert_eq!(
        golem_obj.zone,
        Zone::Battlefield,
        "positive guard: still on the battlefield"
    );
    assert!(
        !golem_obj
            .card_types
            .core_types
            .contains(&CoreType::Creature),
        "positive guard: no longer a creature"
    );
    let cast = commit.resolve();
    assert!(
        matches!(cast.final_waiting_for(), WaitingFor::Priority { .. }),
        "an illegal only target means no CR 609.7a choice: {:?}",
        cast.final_waiting_for()
    );
    assert!(cast.state().stack.is_empty());
    assert_eq!(cast.zone_of(harms_way), Zone::Graveyard);
    assert!(
        cast.state().pending_damage_replacements.is_empty(),
        "no Harm's Way shield is installed"
    );

    let (mut runner, harms_way, golem) = golem_fixture("Harm's Way", HARMS_WAY);
    let cast = runner.cast(harms_way).target_objects(&[golem]).resolve();
    assert!(
        matches!(
            cast.final_waiting_for(),
            WaitingFor::DamageSourceChoice { .. }
        ),
        "paired positive: a legal artifact-creature target resolves to the source choice, got {:?}",
        cast.final_waiting_for()
    );
}

/// T1e — CR 608.2b + CR 115.4 for the whole `DealDamage { target: Any }` class:
/// Lightning Strike's only target stops being a creature while it is on the
/// stack, so the spell doesn't resolve and deals no damage. The paired positive
/// deals 3 to the unmutated Golem. Reverting the resolution domain recheck lets
/// the Strike resolve and emit `DamageDealt` to the noncreature artifact.
#[test]
fn lightning_strike_does_not_resolve_when_its_target_leaves_the_any_target_domain() {
    let (mut runner, strike, golem) = golem_fixture("Lightning Strike", LIGHTNING_STRIKE);
    let mut commit = runner.cast(strike).target_objects(&[golem]).commit();
    strip_creature(commit.state_mut(), golem);
    let golem_obj = &commit.state().objects[&golem];
    assert_eq!(
        golem_obj.zone,
        Zone::Battlefield,
        "positive guard: still on the battlefield"
    );
    assert!(
        !golem_obj
            .card_types
            .core_types
            .contains(&CoreType::Creature),
        "positive guard: no longer a creature"
    );
    let cast = commit.resolve();
    assert_eq!(cast.zone_of(strike), Zone::Graveyard);
    assert!(
        !cast.events().iter().any(|event| matches!(
            event,
            GameEvent::DamageDealt { target: TargetRef::Object(id), .. } if *id == golem
        )),
        "an illegal only target is dealt no damage: {:?}",
        cast.events()
    );

    let (mut runner, strike, golem) = golem_fixture("Lightning Strike", LIGHTNING_STRIKE);
    let cast = runner.cast(strike).target_objects(&[golem]).resolve();
    assert_eq!(cast.zone_of(strike), Zone::Graveyard);
    assert_eq!(
        cast.zone_of(golem),
        Zone::Graveyard,
        "paired positive: lethal damage moves the legal target to its graveyard"
    );
    assert!(cast.events().iter().any(|event| matches!(
        event,
        GameEvent::DamageDealt {
            source_id,
            target: TargetRef::Object(id),
            amount: 3,
            is_combat: false,
            ..
        } if *source_id == strike && *id == golem
    )));
}

/// T2 — CR 609.7a: a spell on the stack is a source of your choice. P1 casts
/// Lightning Strike at P0; P0 responds with Harm's Way at P1's Wall and chooses
/// the Strike. The Wall takes 2, P0 takes 1. Reverting the production leaves P0
/// at −3 and the Wall undamaged.
#[test]
fn harms_way_redirects_a_lightning_strike_on_the_stack_to_a_chosen_creature() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::End);
    scenario.with_library_top(P0, &["P0 draw"]);
    scenario.with_library_top(P1, &["P1 draw"]);
    let strike = scenario
        .add_spell_to_hand_from_oracle(P1, "Lightning Strike", true, LIGHTNING_STRIKE)
        .id();
    let harms_way = scenario
        .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
        .id();
    let wall = scenario.add_creature(P1, "Wall", 0, 5).id();
    let mut runner = scenario.build();

    runner.advance_to_phase(Phase::PreCombatMain);
    assert_eq!(runner.state().active_player, P1);

    let mut strike_commit = runner.cast(strike).target_player(P0).commit();
    strike_commit
        .act(GameAction::PassPriority)
        .expect("P1 passes priority to P0");
    let response = strike_commit
        .cast(harms_way)
        .target_objects(&[wall])
        .resolve();
    let WaitingFor::DamageSourceChoice { options, .. } = response.final_waiting_for() else {
        panic!(
            "Harm's Way must stop at its source choice, got {:?}",
            response.final_waiting_for()
        );
    };
    assert!(
        options.contains(&strike),
        "CR 609.7a: the spell on the stack is offered as a source: {options:?}"
    );
    strike_commit
        .act(GameAction::ChooseDamageSource { source: strike })
        .expect("P0 chooses Lightning Strike as the source");

    let outcome = strike_commit.resolve();
    assert_eq!(
        outcome.life_delta(P0),
        -1,
        "1 of the Strike's 3 stays on P0"
    );
    assert_eq!(
        outcome.state().objects[&wall].damage_marked,
        2,
        "2 of the Strike's 3 is dealt to the chosen creature"
    );
    assert_eq!(
        outcome.life_delta(P1),
        0,
        "the Strike's controller takes nothing"
    );
}

/// Cast Harm's Way at `target` in P0's main phase and choose `source`.
fn install_harms_way(
    runner: &mut GameRunner,
    harms_way: ObjectId,
    target: TargetRef,
    source: ObjectId,
) {
    let cast = match target {
        TargetRef::Player(player) => runner.cast(harms_way).target_player(player).resolve(),
        TargetRef::Object(id) => runner.cast(harms_way).target_objects(&[id]).resolve(),
    };
    let wait = cast.final_waiting_for().clone();
    choose_source(runner, &wait, source);
}

/// T4 — the "next 2 damage" budget depletes across events: 1 of 1, then 1 of 3,
/// then the shield is spent.
#[test]
fn harms_way_budget_depletes_across_events() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let harms_way = scenario
        .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
        .id();
    let chosen = scenario.add_creature(P1, "Chosen", 3, 3).id();
    let mut runner = scenario.build();
    install_harms_way(&mut runner, harms_way, TargetRef::Player(P1), chosen);

    let (p0, p1) = (runner.life(P0), runner.life(P1));
    deal(&mut runner, chosen, P1, TargetRef::Player(P0), 1);
    assert_eq!(
        (runner.life(P0), runner.life(P1)),
        (p0, p1 - 1),
        "1 of 1 redirected"
    );
    deal(&mut runner, chosen, P1, TargetRef::Player(P0), 3);
    assert_eq!(
        (runner.life(P0), runner.life(P1)),
        (p0 - 2, p1 - 2),
        "the last 1 of the budget redirects; 2 stay"
    );
    deal(&mut runner, chosen, P1, TargetRef::Player(P0), 1);
    assert_eq!(
        (runner.life(P0), runner.life(P1)),
        (p0 - 3, p1 - 2),
        "the spent shield redirects nothing"
    );
}

/// T5 — "you and/or permanents you control": damage to P1's creature is not
/// redirected; damage to P0 and to P0's creature is.
#[test]
fn harms_way_covers_you_and_permanents_you_control_only() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let harms_way = scenario
        .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
        .id();
    let chosen = scenario.add_creature(P1, "Chosen", 3, 3).id();
    let foe = scenario.add_creature(P1, "Foe", 1, 5).id();
    let ward = scenario.add_creature(P0, "Ward", 1, 5).id();
    let mut runner = scenario.build();
    install_harms_way(&mut runner, harms_way, TargetRef::Player(P1), chosen);

    let (p0, p1) = (runner.life(P0), runner.life(P1));
    deal(&mut runner, chosen, P1, TargetRef::Object(foe), 2);
    assert_eq!(
        damage_marked(&runner, foe),
        2,
        "P1's creature is not protected"
    );
    assert_eq!(runner.life(P1), p1, "nothing redirected from P1's creature");

    deal(&mut runner, chosen, P1, TargetRef::Player(P0), 1);
    assert_eq!(
        (runner.life(P0), runner.life(P1)),
        (p0, p1 - 1),
        "reach guard: the shield is still live and redirects damage to P0"
    );

    deal(&mut runner, chosen, P1, TargetRef::Object(ward), 1);
    assert_eq!(
        damage_marked(&runner, ward),
        0,
        "P0's creature is protected"
    );
    assert_eq!(
        runner.life(P1),
        p1 - 2,
        "damage to P0's creature is redirected"
    );
}

/// T6 — CR 614.9: a creature recipient that left the battlefield after
/// resolution makes the redirection do nothing; the damage stays on P0.
#[test]
fn harms_way_does_nothing_when_its_creature_recipient_is_gone() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let harms_way = scenario
        .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
        .id();
    let chosen = scenario.add_creature(P1, "Chosen", 3, 3).id();
    let dest = scenario.add_creature(P1, "Destination", 2, 5).id();
    let mut runner = scenario.build();
    install_harms_way(&mut runner, harms_way, TargetRef::Object(dest), chosen);

    engine::game::zones::move_to_zone(runner.state_mut(), dest, Zone::Graveyard, &mut Vec::new());
    let p0 = runner.life(P0);
    deal(&mut runner, chosen, P1, TargetRef::Player(P0), 3);
    assert_eq!(runner.life(P0), p0 - 3, "the redirection does nothing");
}

/// T7 — CR 514.2: an unused shield ends at cleanup; next turn the chosen source's
/// damage is not redirected and no shield remains.
#[test]
fn harms_way_expires_at_cleanup() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["P0 draw"]);
    scenario.with_library_top(P1, &["P1 draw"]);
    let harms_way = scenario
        .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
        .id();
    let chosen = scenario.add_creature(P1, "Chosen", 3, 3).id();
    let mut runner = scenario.build();
    install_harms_way(&mut runner, harms_way, TargetRef::Player(P1), chosen);
    assert!(
        !runner.state().pending_damage_replacements.is_empty(),
        "positive guard: the shield is installed this turn"
    );

    for _ in 0..40 {
        if runner.state().active_player == P1 && runner.state().phase == Phase::PreCombatMain {
            break;
        }
        runner
            .act(GameAction::PassPriority)
            .expect("priority passing advances into the next turn");
    }
    assert_eq!(runner.state().active_player, P1);
    assert!(
        runner.state().pending_damage_replacements.is_empty(),
        "the shield is pruned at cleanup"
    );
    let p0 = runner.life(P0);
    deal(&mut runner, chosen, P1, TargetRef::Player(P0), 3);
    assert_eq!(runner.life(P0), p0 - 3, "no redirection on a later turn");
}

fn add_white_mana(runner: &mut GameRunner) {
    for mana in [ManaType::White, ManaType::White] {
        let added = runner
            .state_mut()
            .add_mana_to_pool(P0, ManaUnit::new(mana, ObjectId(0), false, vec![]));
        assert!(
            added.is_some(),
            "the priority window accepts activation mana"
        );
    }
}

fn crusader_fixture() -> (GameRunner, ObjectId, [ObjectId; 4]) {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let crusader = {
        let mut builder = scenario.add_creature(P0, "Zhalfirin Crusader", 2, 2);
        builder.from_oracle_text_with_keywords(&["Flanking"], ZHALFIRIN_CRUSADER);
        builder.id()
    };
    let land = scenario.add_land_from_oracle(P1, "Probe Land", "").id();
    let artifact = scenario.add_artifact_from_oracle(P1, "Probe Rock", "").id();
    let bear = scenario.add_creature(P1, "Bear", 2, 2).id();
    let walker = scenario
        .add_planeswalker_from_oracle(P1, "Probe Walker", "Jace", 3, "")
        .id();
    let mut runner = scenario.build();
    add_white_mana(&mut runner);
    (runner, crusader, [land, artifact, bear, walker])
}

/// T8 — Zhalfirin Crusader (U4) through activation: its "any target" recipient
/// slot offers the CR 115.4 domain only, and choosing a player moves 1 of the
/// next damage dealt to the Crusader to that player.
#[test]
fn zhalfirin_crusader_redirects_one_damage_to_any_target() {
    let (mut runner, crusader, [land, artifact, bear, walker]) = crusader_fixture();
    runner
        .act(GameAction::ActivateAbility {
            source_id: crusader,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activation reaches target selection");
    let WaitingFor::TargetSelection { target_slots, .. } = &runner.state().waiting_for else {
        panic!(
            "Zhalfirin Crusader must ask for its target, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(target_slots.len(), 1, "exactly one redirect-recipient slot");
    let legal = &target_slots[0].legal_targets;
    for positive in [
        TargetRef::Player(P0),
        TargetRef::Player(P1),
        TargetRef::Object(bear),
        TargetRef::Object(walker),
    ] {
        assert!(
            legal.contains(&positive),
            "{positive:?} is a legal 'any target': {legal:?}"
        );
    }
    for negative in [TargetRef::Object(land), TargetRef::Object(artifact)] {
        assert!(
            !legal.contains(&negative),
            "CR 115.4 — {negative:?} is not a legal 'any target': {legal:?}"
        );
    }

    let (mut runner, crusader, [_, _, bear, _]) = crusader_fixture();
    runner.activate(crusader, 0).target_player(P1).resolve();
    let p1 = runner.life(P1);
    deal(&mut runner, bear, P1, TargetRef::Object(crusader), 2);
    assert_eq!(
        runner.state().objects[&crusader].zone,
        Zone::Battlefield,
        "the Crusader survives"
    );
    assert_eq!(
        damage_marked(&runner, crusader),
        1,
        "1 of 2 stays on the Crusader"
    );
    assert_eq!(runner.life(P1), p1 - 1, "1 is dealt to the chosen player");

    // Negative sibling: the en-Kor text keeps its typed "target creature you
    // control" recipient; positive guard is the same `ChosenTarget` recipient.
    let nomads = parse_oracle_text(
        NOMADS_EN_KOR,
        "Nomads en-Kor",
        &[],
        &["Creature".into()],
        &[],
    );
    let effect = nomads
        .abilities
        .iter()
        .find(|ability| matches!(ability.kind, AbilityKind::Activated))
        .map(|ability| ability.effect.as_ref())
        .expect("Nomads en-Kor has an activated ability");
    assert!(
        matches!(
            effect,
            Effect::CreateDamageReplacement {
                redirect_to: Some(DamageRedirectTarget::ChosenTarget),
                redirect_object_filter: Some(TargetFilter::Typed(typed)),
                ..
            } if typed.controller == Some(ControllerRef::You)
        ),
        "Nomads en-Kor keeps its typed creature-you-control recipient: {effect:?}"
    );
}

/// T13 — route SHAPE (labelled): Harm's Way is one spell ability whose effect is
/// the redirection, and no static replacement stub claims the line. Reverting
/// the direct spell route leaves the detail-less `DamageDone` replacement.
#[test]
fn harms_way_routes_to_a_spell_redirection_not_a_static_stub() {
    let parsed = parse_oracle_text(HARMS_WAY, "Harm's Way", &[], &["Instant".into()], &[]);
    let spells: Vec<_> = parsed
        .abilities
        .iter()
        .filter(|ability| matches!(ability.kind, AbilityKind::Spell))
        .collect();
    assert_eq!(
        spells.len(),
        1,
        "exactly one spell ability: {:?}",
        parsed.abilities
    );
    assert!(
        matches!(
            spells[0].effect.as_ref(),
            Effect::CreateDamageReplacement {
                redirect_to: Some(DamageRedirectTarget::ChosenTarget),
                redirect_object_filter: Some(TargetFilter::Any),
                ..
            }
        ),
        "Harm's Way must be a chosen-target redirection: {:?}",
        spells[0].effect
    );
    assert!(
        parsed.replacements.is_empty(),
        "no static replacement stub claims the line: {:?}",
        parsed.replacements
    );
}

fn rest(runner: &GameRunner) {
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert!(runner.state().stack.is_empty());
}

fn pool(mana: &[ManaType]) -> Vec<ManaUnit> {
    mana.iter()
        .map(|mana| ManaUnit::new(*mana, ObjectId(0), false, vec![]))
        .collect()
}

fn add_mana(runner: &mut GameRunner, mana: &[ManaType]) {
    for unit in pool(mana) {
        runner
            .state_mut()
            .players
            .iter_mut()
            .find(|player| player.id == P0)
            .unwrap()
            .mana_pool
            .add(unit);
    }
}

fn prevented(events: &[GameEvent], victim: ObjectId) -> u32 {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::DamagePrevented {
                target: TargetRef::Object(id),
                amount,
                ..
            } if *id == victim => Some(*amount),
            _ => None,
        })
        .sum()
}

/// T5 — CR 614.9 + CR 616.1 + CR 608.2c: Electrolyze divides 2 damage 1/1 between P1's A and
/// P0. Harm's Way (P1) sends the 1 to A on to B. Torbran-first applies on A's hit before the
/// redirect, so B's portion carries the applied Torbran and Salve absorbs it silently.
/// Harm's Way first splits the 1 at A, and B still orders Torbran vs Salve — the answer-path
/// split. In both rows the stashed P0 half and the draw must survive.
#[test]
fn electrolyze_split_redirect_keeps_remaining_target_and_tail() {
    let db = shared_card_db().expect("integration card fixture must load");
    for torbran_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        scenario.with_library_top(P0, &["P0 draw"]);
        let torbran =
            scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
        let a = scenario.add_creature(P1, "A", 5, 5).id();
        let b = scenario.add_creature(P1, "B", 5, 5).id();
        let electrolyze = scenario.add_real_card(P0, "Electrolyze", Zone::Hand, db);
        let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
        let harms = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
        scenario.with_mana_pool(P1, pool(&[ManaType::White, ManaType::White]));
        let mut runner = scenario.build();
        add_mana(
            &mut runner,
            &[ManaType::Blue, ManaType::Red, ManaType::Colorless],
        );

        // (1) Salve shields B.
        runner.act(GameAction::PassPriority).unwrap();
        runner.cast(salve).target_object(b).modes(&[1]).resolve();
        rest(&runner);

        // (2) Raw cast Electrolyze (the 5145 slot-by-slot shape): A gets 1 and P0 gets 1.
        let card_id = runner.state().objects[&electrolyze].card_id;
        runner
            .act(GameAction::CastSpell {
                object_id: electrolyze,
                card_id,
                targets: vec![],
                payment_mode: CastPaymentMode::Auto,
            })
            .expect("casting Electrolyze reaches target selection");
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. }
        ));
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(a)),
            })
            .expect("first target (A)");
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Player(P0)),
            })
            .expect("second target (P0)");
        // The 5145 tail: an optional third slot is skipped explicitly if the engine asks.
        if matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. }
        ) {
            runner
                .act(GameAction::ChooseTarget { target: None })
                .expect("skipping the optional target tail");
        }
        let WaitingFor::DistributeAmong { total, targets, .. } = runner.state().waiting_for.clone()
        else {
            panic!(
                "expected DistributeAmong after Electrolyze's targets, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(total, 2, "Electrolyze's damage pool");
        assert_eq!(targets.len(), 2, "both chosen targets participate");
        runner
            .act(GameAction::DistributeAmong {
                distribution: vec![(TargetRef::Object(a), 1), (TargetRef::Player(P0), 1)],
            })
            .expect("1/1 distribution");
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player: P0 }
        ));
        assert!(runner.state().stack.iter().any(|entry| matches!(
            &entry.kind,
            StackEntryKind::Spell { ability: Some(ability), .. }
                if ability.source_id == electrolyze
        )));

        // (3) Harm's Way in response, then resolve Electrolyze to its first order prompt.
        runner
            .act(GameAction::PassPriority)
            .expect("P0 passes to P1");
        let response = runner.cast(harms).target_object(b).resolve();
        assert!(
            matches!(response.final_waiting_for(),
                WaitingFor::DamageSourceChoice { player, options, .. }
                    if *player == P1 && options.contains(&electrolyze)),
            "Harm's Way must name Electrolyze, got {:?}",
            response.final_waiting_for()
        );
        runner
            .act(GameAction::ChooseDamageSource {
                source: electrolyze,
            })
            .expect("P1 chooses Electrolyze");
        runner.pass_both_players();

        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = &runner.state().waiting_for
        else {
            panic!(
                "expected P1's order prompt on A, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(*player, P1, "A's controller orders its replacements");
        assert_eq!(candidates.len(), 2, "Torbran + Harm's Way: {candidates:?}");
        let torbran_index = candidates
            .iter()
            .position(|entry| entry.source_id == torbran)
            .expect("Torbran is a candidate");
        let harms_index = 1 - torbran_index;

        // The draw is the spell's last instruction: nothing else changes P0's hand or library
        // between this snapshot and the resolution's completion.
        let p0_hand_before = runner
            .state()
            .players
            .iter()
            .find(|player| player.id == P0)
            .expect("P0 exists")
            .hand
            .len();
        let p0_library_before = runner.state().library_of(P0).len();

        let events;

        if torbran_first {
            // A's 1 + 2 = 3, Harm's Way takes 2 to B, where the applied Torbran leaves only
            // Salve: silent prevention, no second prompt.
            events = runner
                .act(GameAction::ChooseReplacement {
                    index: torbran_index,
                })
                .unwrap()
                .events;
            assert_eq!(runner.state().objects[&a].damage_marked, 1);
            assert_eq!(runner.state().objects[&b].damage_marked, 0);
            assert_eq!(prevented(&events, b), 2);
        } else {
            // Harm's Way first sends A's whole 1 to B; B still orders Torbran vs Salve.
            runner
                .act(GameAction::ChooseReplacement { index: harms_index })
                .unwrap();
            let WaitingFor::ReplacementChoice {
                player, candidates, ..
            } = &runner.state().waiting_for
            else {
                panic!(
                    "the answered split must ask B's order, got {:?}",
                    runner.state().waiting_for
                );
            };
            assert_eq!(*player, P1);
            assert_eq!(candidates.len(), 2, "Torbran + Salve: {candidates:?}");
            let torbran_index = candidates
                .iter()
                .position(|entry| entry.source_id == torbran)
                .expect("Torbran is a candidate");
            events = runner
                .act(GameAction::ChooseReplacement {
                    index: torbran_index,
                })
                .unwrap()
                .events;
            assert_eq!(runner.state().objects[&a].damage_marked, 0);
            assert_eq!(runner.state().objects[&b].damage_marked, 0);
            assert_eq!(prevented(&events, b), 3, "1 + Torbran's 2, all prevented");
        }

        // The stashed P0 half and the draw followed the split — exactly once each.
        assert_eq!(runner.life(P0), 19);
        let p0_hand: Vec<ObjectId> = runner
            .state()
            .players
            .iter()
            .find(|player| player.id == P0)
            .expect("P0 exists")
            .hand
            .iter()
            .copied()
            .collect();
        assert_eq!(
            p0_hand.len(),
            p0_hand_before + 1,
            "exactly one card drawn: {p0_hand:?}"
        );
        assert_eq!(
            runner.state().library_of(P0).len(),
            p0_library_before - 1,
            "exactly one card left the library"
        );
        let drawn: Vec<ObjectId> = p0_hand
            .iter()
            .copied()
            .filter(|id| runner.state().objects[id].name == "P0 draw")
            .collect();
        assert_eq!(
            drawn.len(),
            1,
            "the drawn card is in hand exactly once: {p0_hand:?}"
        );
        let card_draws = events
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    GameEvent::CardDrawn { player_id, object_id, .. }
                        if *player_id == P0 && *object_id == drawn[0]
                )
            })
            .count();
        assert_eq!(card_draws, 1, "one CardDrawn event: {events:#?}");
        let draw_completions = events
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    GameEvent::EffectResolved {
                        kind: EffectKind::Draw,
                        source_id,
                        ..
                    } if *source_id == electrolyze
                )
            })
            .count();
        assert_eq!(draw_completions, 1, "one Draw completion: {events:#?}");
        let damage_completions = events
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    GameEvent::EffectResolved {
                        kind: EffectKind::DealDamage,
                        source_id,
                        ..
                    } if *source_id == electrolyze
                )
            })
            .count();
        assert_eq!(
            damage_completions, 1,
            "one DealDamage completion for Electrolyze: {events:#?}"
        );
        let stack_resolutions = events
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    GameEvent::StackResolved { object_id } if *object_id == electrolyze
                )
            })
            .count();
        assert_eq!(
            stack_resolutions, 1,
            "one StackResolved for Electrolyze: {events:#?}"
        );
        rest(&runner);
    }
}

/// Attach an Equipment through the public announce / choose-target / payment
/// pipeline and resolve the equip ability.
fn equip(runner: &mut GameRunner, equipment: ObjectId, target: ObjectId) {
    let action = GameAction::Equip {
        equipment_id: equipment,
        target_id: target,
    };
    runner.act(action.clone()).expect("announce equip");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::EquipTarget { .. }),
        "equip must ask for its target, got {:?}",
        runner.state().waiting_for
    );
    runner.act(action).expect("choose equip target");
    runner.pass_both_players();
    assert!(
        runner.state().objects[&target]
            .attachments
            .contains(&equipment),
        "reach-guard: the equip ability attached the Equipment"
    );
}

/// Reach-guard for the gate under test: the equipped source really does carry
/// the granted lifelink the split rule reads.
fn assert_lifelink_source(runner: &mut GameRunner, source: ObjectId) {
    engine::game::layers::flush_layers(runner.state_mut());
    assert!(
        engine::game::keywords::object_has_effective_keyword_kind(
            runner.state(),
            source,
            engine::types::keywords::KeywordKind::Lifelink,
        ),
        "reach-guard: the source has lifelink"
    );
}

/// PIN (known limitation): a live lifelink source's parked redirect portion is
/// dropped, not carried as a split leg. This test pins main's behaviour so a
/// future fix — the rules would still deal the redirected damage — must change
/// it deliberately. Soul's Fire (printed: "Target creature
/// you control deals damage equal to its power to any target.") has P0's
/// Shadowspear-equipped Leyline Tyrant (printed 4/4 red Dragon; Shadowspear:
/// "Equipped creature gets +1/+1 and has trample and lifelink.") deal 5 to P0.
/// Harm's Way redirects 2 of that to P1's creature, where Torbran ("... it deals
/// that much damage plus 2 instead.") and Twinflame Tyrant ("... it deals double
/// that damage instead.") both apply, so the redirected portion parks a CR 616.1
/// replacement order. That portion is dropped: the new recipient takes nothing
/// and the source's only lifelink settlement is the remaining leg, so Ajani's
/// Pridemate ("Whenever you gain life, put a +1/+1 counter on this creature.")
/// receives exactly one counter.
#[test]
fn harms_way_drops_a_lifelink_sources_parked_redirect_portion() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let source = scenario.add_real_card(P0, "Leyline Tyrant", Zone::Battlefield, db);
    let spear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let _torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let _twinflame = scenario.add_real_card(P0, "Twinflame Tyrant", Zone::Battlefield, db);
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    // Synthetic recipient: the test only needs a creature P1 controls.
    let dummy = scenario.add_creature(P1, "Redirect Dummy", 0, 10).id();
    let souls_fire = scenario.add_real_card(P0, "Soul's Fire", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    // {W} Harm's Way + {2}{R} Soul's Fire + {2} Shadowspear's equip.
    scenario.with_mana_pool(
        P0,
        pool(&[
            ManaType::White,
            ManaType::Red,
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
        ]),
    );
    let mut runner = scenario.build();

    equip(&mut runner, spear, source);
    assert_lifelink_source(&mut runner, source);
    install_harms_way(&mut runner, harms, TargetRef::Object(dummy), source);

    let cast = runner
        .cast(souls_fire)
        .target_object(source)
        .target_player(P0)
        .resolve();
    assert!(
        matches!(cast.final_waiting_for(), WaitingFor::Priority { .. }),
        "a lifelink source's parked redirect must be dropped without a prompt, got {:?}",
        cast.final_waiting_for()
    );
    assert_eq!(
        damage_marked(&runner, dummy),
        0,
        "the redirected portion is not delivered to the new recipient"
    );

    runner.advance_until_stack_empty();
    let counters = runner.state().objects[&pridemate]
        .counters
        .get(&CounterType::Plus1Plus1)
        .copied()
        .unwrap_or(0);
    assert_eq!(
        counters, 1,
        "one lifelink settlement for the source's remaining leg means one Pridemate trigger"
    );
    assert_eq!(
        runner.life(P0),
        20,
        "3 of the 5 damage stays on P0 and its lifelink gains 3 back"
    );
}

/// PIN (known limitation): a source that left the battlefield before its parked
/// redirect portion would be delivered does not carry that portion as a split
/// leg either. This test pins main's behaviour so a future fix — the rules would
/// answer the departed source from its last known information and still deal the
/// redirected damage — must change it deliberately. Fanatical Firebrand
/// (printed: "Haste\n{T},
/// Sacrifice this creature: It deals 1 damage to any target.") sacrifices itself
/// to pay its own damage ability, so the live object at its id is already the
/// graveyard incarnation when Harm's Way's redirect parks: the portion is
/// dropped, the new recipient takes nothing, and the departing source's last
/// known lifelink is never re-read from the card in the graveyard.
#[test]
fn harms_way_drops_a_departed_sources_parked_redirect_portion() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let source = scenario.add_real_card(P0, "Fanatical Firebrand", Zone::Battlefield, db);
    let spear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let _torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let _twinflame = scenario.add_real_card(P0, "Twinflame Tyrant", Zone::Battlefield, db);
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    // Synthetic recipient: the test only needs a creature P1 controls.
    let dummy = scenario.add_creature(P1, "Redirect Dummy", 0, 10).id();
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    // {W} Harm's Way + {2} Shadowspear's equip; the damage ability costs no mana.
    scenario.with_mana_pool(
        P0,
        pool(&[ManaType::White, ManaType::Colorless, ManaType::Colorless]),
    );
    let mut runner = scenario.build();

    equip(&mut runner, spear, source);
    assert_lifelink_source(&mut runner, source);
    install_harms_way(&mut runner, harms, TargetRef::Object(dummy), source);

    let outcome = runner.activate(source, 0).target_player(P0).resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "a departed source's parked redirect must be dropped without a prompt, got {:?}",
        outcome.final_waiting_for()
    );
    assert_eq!(
        runner.state().objects[&source].zone,
        Zone::Graveyard,
        "reach-guard: the sacrifice cost moved the source off the battlefield"
    );
    assert_eq!(
        damage_marked(&runner, dummy),
        0,
        "the redirected portion is not delivered from the graveyard card"
    );
    assert_eq!(
        runner.life(P0),
        20,
        "no remaining leg and no graveyard re-read of the last known lifelink"
    );

    runner.advance_until_stack_empty();
    let counters = runner.state().objects[&pridemate]
        .counters
        .get(&CounterType::Plus1Plus1)
        .copied()
        .unwrap_or(0);
    assert_eq!(
        counters, 0,
        "the dropped redirect produces no life-gain event for the Pridemate"
    );
}

/// F5 — CR 614.9 + CR 120.4b + CR 702.15b: a lifelink creature's fight damage
/// redirected inside a two-phase batch is carried as that batch's split portion,
/// not dropped. Prey Upon (printed: "Target creature you control fights target
/// creature you don't control. (Each deals damage equal to its power to the
/// other.)") has P0's Child of Night (printed 2/1 with lifelink) fight P1's
/// Colossal Dreadmaw (printed 6/6 with trample). P1's Harm's Way redirects the
/// full 2 damage to P1's Shivan Dragon, where Furnace of Rath (printed: "If a
/// source would deal damage to a permanent or player, it deals double that
/// damage to that permanent or player instead.") and Healing Salve (mode 1:
/// prevent the next 3) both apply, so the redirected leg asks its own CR 616.1
/// order. Gating the held-riders split on `can_split_redirect` (which excludes
/// lifelink sources) drops that leg silently. Save at the order prompt, restore,
/// answer Furnace first, and assert the Dragon takes the post-prevention 1 while
/// P0 gains exactly that 1 from lifelink.
#[test]
fn prey_upon_redirects_a_lifelink_creatures_fight_damage_through_its_own_order() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let child = scenario.add_real_card(P0, "Child of Night", Zone::Battlefield, db);
    let dreadmaw = scenario.add_real_card(P1, "Colossal Dreadmaw", Zone::Battlefield, db);
    let dragon = scenario.add_real_card(P1, "Shivan Dragon", Zone::Battlefield, db);
    let furnace = scenario.add_real_card(P1, "Furnace of Rath", Zone::Battlefield, db);
    let prey = scenario.add_real_card(P0, "Prey Upon", Zone::Hand, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    // {G} Prey Upon; {W}{W} Healing Salve + Harm's Way.
    scenario.with_mana_pool(P0, pool(&[ManaType::Green]));
    scenario.with_mana_pool(P1, pool(&[ManaType::White, ManaType::White]));
    let mut runner = scenario.build();

    // Healing Salve (prevent 3) shields the Dragon before the fight.
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    runner
        .cast(salve)
        .target_object(dragon)
        .modes(&[1])
        .resolve();
    rest(&runner);

    // Harm's Way names Child of Night as its source; it waits for the fight.
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    let response = runner.cast(harms).target_object(dragon).resolve();
    let WaitingFor::DamageSourceChoice {
        player, options, ..
    } = response.final_waiting_for()
    else {
        panic!(
            "Harm's Way must stop at its source choice, got {:?}",
            response.final_waiting_for()
        );
    };
    assert_eq!(*player, P1);
    assert!(
        options.contains(&child),
        "Child of Night must be offered as the source: {options:?}"
    );
    runner
        .act(GameAction::ChooseDamageSource { source: child })
        .expect("P1 names Child of Night");
    rest(&runner);

    // The fight's first order: the 2 damage to the Dreadmaw meets Furnace of
    // Rath and Harm's Way. Redirect first, so Harm's Way carries the full 2.
    let fight = runner
        .cast(prey)
        .target_objects(&[child, dreadmaw])
        .resolve();
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected the Dreadmaw portion's order prompt, got {:?}",
            fight.final_waiting_for()
        );
    };
    assert_eq!(
        *player, P1,
        "the Dreadmaw's controller orders its replacements"
    );
    assert_eq!(candidates.len(), 2, "Furnace + Harm's Way: {candidates:?}");
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace of Rath is a candidate");
    let harms_index = 1 - furnace_index;
    runner
        .act(GameAction::ChooseReplacement { index: harms_index })
        .expect("Harm's Way first redirects the full 2");

    // The redirected leg is the Dragon's own damage event: it must ask its
    // order rather than be dropped as an ungated split.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "the redirected leg must ask the Dragon's order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P1);
    assert_eq!(
        candidates.len(),
        2,
        "Furnace + Healing Salve: {candidates:?}"
    );

    // Persist the parked split at the choice and continue on the restored game.
    let json = serde_json::to_string(runner.state()).expect("serialize the parked split");
    *runner.state_mut() = serde_json::from_str::<GameState>(&json).expect("restore");
    let WaitingFor::ReplacementChoice { candidates, .. } = &runner.state().waiting_for else {
        panic!(
            "the parked split must survive save/restore, got {:?}",
            runner.state().waiting_for
        );
    };
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace of Rath remains a candidate after restore");

    let events = runner
        .act(GameAction::ChooseReplacement {
            index: furnace_index,
        })
        .expect("Furnace first doubles the redirected 2 before Salve")
        .events;

    rest(&runner);
    assert_eq!(
        damage_marked(&runner, dragon),
        1,
        "2 doubled by Furnace to 4, Healing Salve prevents 3, the Dragon takes 1"
    );
    assert_eq!(
        damage_marked(&runner, dreadmaw),
        0,
        "the whole 2 was redirected off the Dreadmaw"
    );
    assert_eq!(
        runner.life(P0),
        21,
        "lifelink gains exactly the 1 damage the leg actually dealt"
    );
    let gains: Vec<i32> = events
        .iter()
        .filter_map(|event| match event {
            GameEvent::LifeChanged {
                player_id, amount, ..
            } if *player_id == P0 && *amount > 0 => Some(*amount),
            _ => None,
        })
        .collect();
    assert_eq!(
        gains,
        vec![1],
        "one lifelink settlement for the redirected leg: {events:#?}"
    );
}

/// F5 — pins a known limitation for spell damage with lifelink redirected
/// to a recipient with multiple applicable replacement effects.
/// Judith, Carnage Connoisseur (printed Oracle text, read
/// back from the fixture: "Whenever you cast an instant or sorcery spell,
/// choose one —\n• That spell gains deathtouch and lifelink.\n• Create a 2/2 red
/// Imp creature token with \"When this token dies, it deals 2 damage to each
/// opponent.\"") grants mode 0 to P0's Annihilating Fire (printed: "Annihilating
/// Fire deals 3 damage to any target. If a creature dealt damage this way would
/// die this turn, exile it instead."). P0 aims the Fire at P1's Colossal
/// Dreadmaw (printed: "Trample"); P1's Harm's Way (printed: "The next 2 damage
/// that a source of your choice would deal to you and/or permanents you
/// control this turn is dealt to any target instead.") redirects it to P1's
/// Shivan Dragon (printed: "Flying\n{R}: This creature gets +1/+0 until end of
/// turn."), where Furnace of Rath (printed: "If a source would deal damage to a
/// permanent or player, it deals double that damage to that permanent or player
/// instead.") and a resolved Healing Salve (printed: "Choose one —\n• Target
/// player gains 3 life.\n• Prevent the next 3 damage that would be dealt to any
/// target this turn.", prevent-3 mode) would both apply to damage to the Dragon.
///
/// Judith's trigger is modal, so it pauses at `AbilityModeChoice` as the spell
/// is cast (CR 603.3c + CR 700.2b); this drives the cast through the public
/// actions instead of the fluent cast driver. Every replacement order prompt
/// is answered at index 0, passing priority until the stack resolves.
///
/// With lifelink granted by Judith, the redirected portion is not delivered to
/// Shivan Dragon, and there is no second replacement order prompt. The measured
/// result matches main (`9dbb36ec83`) with Annihilating Fire's exile rider removed
/// from the fixture, except that Dreadmaw ends in exile here and in the graveyard
/// on main. This pins current engine behavior, not a rules claim. A future fix
/// that delivers the redirected portion must deliberately update these assertions.
#[test]
fn annihilating_fire_given_lifelink_by_judith_redirect_to_ordered_recipient_board() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let _judith = scenario.add_real_card(P0, "Judith, Carnage Connoisseur", Zone::Battlefield, db);
    let dreadmaw = scenario.add_real_card(P1, "Colossal Dreadmaw", Zone::Battlefield, db);
    let dragon = scenario.add_real_card(P1, "Shivan Dragon", Zone::Battlefield, db);
    let _furnace = scenario.add_real_card(P1, "Furnace of Rath", Zone::Battlefield, db);
    let fire = scenario.add_real_card(P0, "Annihilating Fire", Zone::Hand, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    // {1}{R}{R} Annihilating Fire; {W} Healing Salve and {W} Harm's Way.
    scenario.with_mana_pool(
        P0,
        pool(&[ManaType::Red, ManaType::Red, ManaType::Colorless]),
    );
    scenario.with_mana_pool(P1, pool(&[ManaType::White, ManaType::White]));
    let mut runner = scenario.build();
    let start_p0 = runner.life(P0);
    let mut prompts: Vec<(&'static str, usize)> = Vec::new();

    // P1 shields the future redirect recipient before the Fire is cast.
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    runner
        .cast(salve)
        .target_object(dragon)
        .modes(&[1])
        .resolve();
    rest(&runner);

    // P0 casts Annihilating Fire at P1's Dreadmaw. Judith's modal cast trigger
    // surfaces its mode choice during the cast, so drive the public actions.
    let fire_card_id = runner.state().objects[&fire].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: fire,
            card_id: fire_card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("P0 casts Annihilating Fire");
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TargetSelection { .. } => {
                runner
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Object(dreadmaw)),
                    })
                    .expect("Annihilating Fire targets the Dreadmaw");
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("pay for Annihilating Fire");
            }
            WaitingFor::AbilityModeChoice { modal, .. } => {
                prompts.push(("AbilityModeChoice", modal.mode_count));
                runner
                    .act(GameAction::SelectModes { indices: vec![0] })
                    .expect("Judith grants the spell deathtouch and lifelink");
            }
            WaitingFor::TriggerTargetSelection { .. } => {
                runner
                    .choose_first_legal_target()
                    .expect("Judith's mode targets the triggering spell");
            }
            WaitingFor::OrderTriggers { .. } => {
                engine::game::triggers::drain_order_triggers_with_identity(runner.state_mut());
            }
            WaitingFor::Priority { .. } => break,
            other => panic!("unexpected Annihilating Fire cast prompt: {other:?}"),
        }
    }

    // Hand priority to P1 for the response; answer a deferred Judith mode
    // choice here if the engine dispenses it only after the cast returns.
    for _ in 0..8 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { player } if player == P1 => break,
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority to P1");
            }
            WaitingFor::AbilityModeChoice { modal, .. } => {
                prompts.push(("AbilityModeChoice", modal.mode_count));
                runner
                    .act(GameAction::SelectModes { indices: vec![0] })
                    .expect("Judith grants the spell deathtouch and lifelink");
            }
            other => panic!("unexpected state while handing priority to P1: {other:?}"),
        }
    }
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player } if player == P1
        ),
        "P1 must hold priority for the response, got {:?}",
        runner.state().waiting_for
    );

    // P1 redirects 2 of the Fire's damage to the shielded Dragon.
    let response = runner.cast(harms).target_object(dragon).resolve();
    let WaitingFor::DamageSourceChoice {
        player, options, ..
    } = response.final_waiting_for()
    else {
        panic!(
            "Harm's Way must stop at its CR 609.7a source choice, got {:?}",
            response.final_waiting_for()
        );
    };
    prompts.push(("DamageSourceChoice", options.len()));
    assert_eq!(*player, P1, "P1 controls the redirection");
    assert!(
        options.contains(&fire),
        "Annihilating Fire must be offered as the source: {options:?}"
    );
    runner
        .act(GameAction::ChooseDamageSource { source: fire })
        .expect("P1 names Annihilating Fire as the redirected source");

    // Answer every remaining order prompt at index 0, passing priority until
    // the stack resolves and priority returns.
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority to resolve the stack");
            }
            WaitingFor::ReplacementChoice { candidates, .. } => {
                prompts.push(("ReplacementChoice", candidates.len()));
                runner
                    .act(GameAction::ChooseReplacement { index: 0 })
                    .expect("order the replacements at index 0");
            }
            WaitingFor::AbilityModeChoice { modal, .. } => {
                prompts.push(("AbilityModeChoice", modal.mode_count));
                runner
                    .act(GameAction::SelectModes { indices: vec![0] })
                    .expect("mode 0");
            }
            WaitingFor::OrderTriggers { .. } => {
                engine::game::triggers::drain_order_triggers_with_identity(runner.state_mut());
            }
            other => panic!("unexpected resolution prompt: {other:?}"),
        }
    }
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "priority must return after the stack resolves, got {:?}",
        runner.state().waiting_for
    );
    assert!(
        runner.state().stack.is_empty(),
        "the stack must be empty when priority returns"
    );

    for (variant, candidates) in &prompts {
        eprintln!("F5-EVIDENCE prompt {variant} candidates={candidates}");
    }
    eprintln!("F5-EVIDENCE P0 life {}", runner.life(P0));
    eprintln!("F5-EVIDENCE P1 life {}", runner.life(P1));
    eprintln!(
        "F5-EVIDENCE original target (Colossal Dreadmaw) damage_marked {}",
        damage_marked(&runner, dreadmaw)
    );
    eprintln!(
        "F5-EVIDENCE Shivan Dragon damage_marked {}",
        damage_marked(&runner, dragon)
    );
    eprintln!(
        "F5-EVIDENCE original target (Colossal Dreadmaw) zone {:?}",
        runner.state().objects[&dreadmaw].zone
    );
    eprintln!(
        "F5-EVIDENCE Shivan Dragon zone {:?}",
        runner.state().objects[&dragon].zone
    );
    eprintln!(
        "F5-EVIDENCE Judith lifelink gain {}",
        runner.life(P0) - start_p0
    );

    assert_eq!(
        prompts.as_slice(),
        &[
            ("AbilityModeChoice", 2),
            ("DamageSourceChoice", 5),
            ("ReplacementChoice", 2),
        ],
        "the Dragon does not get a second replacement order prompt"
    );
    assert_eq!(runner.life(P0), 24, "P0 life");
    assert_eq!(runner.life(P1), 20, "P1 life");
    assert_eq!(damage_marked(&runner, dreadmaw), 0, "Dreadmaw damage");
    assert_eq!(runner.state().objects[&dreadmaw].zone, Zone::Exile);
    assert_eq!(damage_marked(&runner, dragon), 0, "Dragon damage");
    assert_eq!(runner.state().objects[&dragon].zone, Zone::Battlefield);
    assert_eq!(runner.life(P0) - start_p0, 4, "Judith lifelink gain");
}

/// LOW review finding — CR 608.2c + CR 614.9 + CR 616.1: a divided `DealDamage`
/// instruction whose remaining target's own portion also parks on a CR 616.1
/// replacement order settles both targets and still draws once; the damage
/// completion count is deliberately not asserted here (a paused damage node
/// publishes no `EffectResolved { DealDamage }` after its answer on this engine,
/// redirect or not). Electrolyze (printed: "Electrolyze deals 2 damage
/// divided as you choose among one or two targets.\nDraw a card.") targets P1's
/// A and B with 1 each. Harm's Way (P1) sends A's point to B, and P0's Torbran
/// (printed: "If a red source you control would deal damage to an opponent or a
/// permanent an opponent controls, it deals that much damage plus 2 instead.")
/// is ordered first on A's hit, so the redirect spends Harm's Way's full budget
/// and carries Torbran into B. B's own remaining 1 then meets Torbran and its
/// Healing Salve shield (prevent 3) as a second order prompt. Both legs resolve;
/// B takes 2, A takes 1, and the stashed draw survives.
#[test]
fn electrolyze_remaining_targets_own_order_choice_settles_both_targets_and_draws_once() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["P0 draw"]);
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let a = scenario.add_creature(P1, "A", 5, 5).id();
    let b = scenario.add_creature(P1, "B", 5, 5).id();
    let electrolyze = scenario.add_real_card(P0, "Electrolyze", Zone::Hand, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    scenario.with_mana_pool(P1, pool(&[ManaType::White, ManaType::White]));
    let mut runner = scenario.build();
    add_mana(
        &mut runner,
        &[ManaType::Blue, ManaType::Red, ManaType::Colorless],
    );

    // (1) Healing Salve (prevent 3) shields B.
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    runner.cast(salve).target_object(b).modes(&[1]).resolve();
    rest(&runner);

    // (2) Electrolyze divides 1 to A and 1 to B.
    let card_id = runner.state().objects[&electrolyze].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: electrolyze,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("casting Electrolyze reaches target selection");
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::TargetSelection { .. }
    ));
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(a)),
        })
        .expect("first target (A)");
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(b)),
        })
        .expect("second target (B)");
    if matches!(
        runner.state().waiting_for,
        WaitingFor::TargetSelection { .. }
    ) {
        runner
            .act(GameAction::ChooseTarget { target: None })
            .expect("skipping the optional target tail");
    }
    let WaitingFor::DistributeAmong { total, targets, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected DistributeAmong after Electrolyze's targets, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(total, 2, "Electrolyze's damage pool");
    assert_eq!(targets.len(), 2, "both chosen targets participate");
    runner
        .act(GameAction::DistributeAmong {
            distribution: vec![(TargetRef::Object(a), 1), (TargetRef::Object(b), 1)],
        })
        .expect("1/1 distribution");
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    ));

    // (3) Harm's Way in response, naming Electrolyze and B as the recipient.
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    let response = runner.cast(harms).target_object(b).resolve();
    assert!(
        matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P1 && options.contains(&electrolyze)),
        "Harm's Way must name Electrolyze, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource {
            source: electrolyze,
        })
        .expect("P1 chooses Electrolyze");
    runner.pass_both_players();

    // First order: A's 1 meets Torbran and Harm's Way. Torbran first, so the
    // redirect spends the whole 2-damage budget carrying Torbran to B.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected P1's order prompt on A, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P1, "A's controller orders its replacements");
    assert_eq!(candidates.len(), 2, "Torbran + Harm's Way: {candidates:?}");
    let torbran_index = candidates
        .iter()
        .position(|entry| entry.source_id == torbran)
        .expect("Torbran is a candidate");
    let harms_index = 1 - torbran_index;
    assert_ne!(
        candidates[harms_index].source_id, torbran,
        "the second candidate is Harm's Way"
    );
    let mut events = runner
        .act(GameAction::ChooseReplacement {
            index: torbran_index,
        })
        .expect("Torbran first on A")
        .events;

    // The remaining target B's own 1 must ask its order (Torbran + Salve).
    let mut second_changes = 0;
    while matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ) {
        second_changes += 1;
        assert!(second_changes < 5, "no runaway replacement prompts");
        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = runner.state().waiting_for.clone()
        else {
            unreachable!();
        };
        assert_eq!(player, P1, "B's controller orders its replacements");
        assert_eq!(
            candidates.len(),
            2,
            "Torbran + Healing Salve: {candidates:?}"
        );
        let torbran_index = candidates
            .iter()
            .position(|entry| entry.source_id == torbran)
            .expect("Torbran is a candidate");
        events.extend(
            runner
                .act(GameAction::ChooseReplacement {
                    index: torbran_index,
                })
                .expect("Torbran first on B")
                .events,
        );
    }
    assert_eq!(
        second_changes, 1,
        "the remaining target's own damage parks exactly once"
    );
    rest(&runner);
    assert_eq!(
        runner.state().objects[&a].damage_marked,
        1,
        "A keeps the 1 Torbran did not cover"
    );
    assert_eq!(
        runner.state().objects[&b].damage_marked,
        2,
        "B's own 1 is prevented in full; the redirected 2 remains after Salve"
    );

    // A paused damage node publishes no `EffectResolved { DealDamage }`
    // completion after its answer on this engine regardless of redirects
    // (pre-existing: the same holds for a plain paused single-target damage
    // spell), so the completion count is deliberately not asserted here.
    let draw_completions = events
        .iter()
        .filter(|event| {
            matches!(
                event,
                GameEvent::EffectResolved {
                    kind: EffectKind::Draw,
                    source_id,
                    ..
                } if *source_id == electrolyze
            )
        })
        .count();
    assert_eq!(
        draw_completions, 1,
        "the stashed draw ran once: {events:#?}"
    );
}
