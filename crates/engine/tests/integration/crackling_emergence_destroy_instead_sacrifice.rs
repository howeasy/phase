//! Crackling Emergence:
//!
//! "Enchant land you control
//!  Enchanted land is a 3/3 red Spirit creature with haste. It's still a land.
//!  If enchanted land would be destroyed, instead sacrifice this Aura and that
//!  land gains indestructible until end of turn."
//!
//! CR 614.1a + CR 614.6: the land's destruction is replaced, so it never
//! happens. The replacing instructions have two distinct referents (CR 608.2c):
//! "this Aura" is the replacement's source and "that land" is the permanent
//! that would have been destroyed.

use engine::game::scenario::{GameScenario, P0};
use engine::types::identifiers::ObjectId;
use engine::types::keywords::Keyword;
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::zones::Zone;

const CRACKLING_EMERGENCE: &str = "Enchant land you control\nEnchanted land is a 3/3 red Spirit creature with haste. It's still a land.\nIf enchanted land would be destroyed, instead sacrifice this Aura and that land gains indestructible until end of turn.";
const STONE_RAIN: &str = "Destroy target land.";
const ARMAGEDDON: &str = "Destroy all lands.";
const LIGHTNING_BOLT: &str = "Lightning Bolt deals 3 damage to any target.";

/// Add a Crackling Emergence to P0's hand with {1}{R} in the pool to cast it.
/// Returns the Aura's id.
fn add_crackling_emergence(scenario: &mut GameScenario) -> ObjectId {
    let aura = scenario
        .add_spell_to_hand(P0, "Crackling Emergence", false)
        .as_enchantment()
        .with_subtypes(vec!["Aura"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red],
        })
        .from_oracle_text_with_keywords(&["enchant"], CRACKLING_EMERGENCE)
        .id();
    scenario.with_mana_pool(
        P0,
        vec![
            ManaUnit::new(ManaType::Red, ObjectId(9_990), false, vec![]),
            ManaUnit::new(ManaType::Colorless, ObjectId(9_991), false, vec![]),
        ],
    );
    aura
}

#[test]
fn aura_is_sacrificed_and_land_survives_indestructible() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let land = scenario.add_basic_land(P0, ManaColor::Red);
    let aura = scenario
        .add_spell_to_hand(P0, "Crackling Emergence", false)
        .as_enchantment()
        .with_subtypes(vec!["Aura"])
        .with_mana_cost(ManaCost::Cost {
            generic: 1,
            shards: vec![ManaCostShard::Red],
        })
        .from_oracle_text_with_keywords(&["enchant"], CRACKLING_EMERGENCE)
        .id();
    let stone_rain = scenario
        .add_spell_to_hand_from_oracle(P0, "Stone Rain", false, STONE_RAIN)
        .id();
    scenario.with_mana_pool(
        P0,
        vec![
            ManaUnit::new(ManaType::Red, ObjectId(9_990), false, vec![]),
            ManaUnit::new(ManaType::Colorless, ObjectId(9_991), false, vec![]),
        ],
    );

    let mut runner = scenario.build();
    runner.cast(aura).target_object(land).resolve();
    runner.advance_until_stack_empty();
    assert_eq!(runner.state().objects[&aura].zone, Zone::Battlefield);
    // Reach guard: the destroy replacement parsed onto the Aura.
    assert!(
        runner.state().objects[&aura]
            .replacement_definitions
            .iter_all()
            .any(|r| r.execute.is_some()),
        "Crackling Emergence must parse its destroy replacement"
    );

    runner.cast(stone_rain).target_object(land).resolve();
    runner.advance_until_stack_empty();

    let state = runner.state();
    assert_eq!(
        state.objects[&aura].zone,
        Zone::Graveyard,
        "\"sacrifice this Aura\" sacrifices the Aura"
    );
    assert_eq!(
        state.objects[&land].zone,
        Zone::Battlefield,
        "the land's destruction never happens"
    );
    assert!(
        state.objects[&land].has_keyword(&Keyword::Indestructible),
        "\"that land\" gains indestructible until end of turn"
    );
}

/// CR 614.1a + CR 614.6: one destroy-all effect replaced on two lands. Each
/// replaced destruction carries out its own replacing instructions, so both
/// Auras are sacrificed and both lands survive with indestructible.
#[test]
fn armageddon_runs_each_replacement_for_two_enchanted_lands() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let land_a = scenario.add_basic_land(P0, ManaColor::Red);
    let land_b = scenario.add_basic_land(P0, ManaColor::Red);
    let aura_a = add_crackling_emergence(&mut scenario);
    let aura_b = add_crackling_emergence(&mut scenario);
    let armageddon = scenario
        .add_spell_to_hand_from_oracle(P0, "Armageddon", false, ARMAGEDDON)
        .id();

    let mut runner = scenario.build();
    for (aura, land) in [(aura_a, land_a), (aura_b, land_b)] {
        runner.cast(aura).target_object(land).resolve();
        runner.advance_until_stack_empty();
        assert_eq!(runner.state().objects[&aura].zone, Zone::Battlefield);
    }

    runner.cast(armageddon).resolve();
    runner.advance_until_stack_empty();

    let state = runner.state();
    for (aura, land) in [(aura_a, land_a), (aura_b, land_b)] {
        assert_eq!(
            state.objects[&aura].zone,
            Zone::Graveyard,
            "{aura:?}: each Aura is sacrificed"
        );
        assert_eq!(
            state.objects[&land].zone,
            Zone::Battlefield,
            "{land:?}: each land's destruction never happens"
        );
        assert!(
            state.objects[&land].has_keyword(&Keyword::Indestructible),
            "{land:?}: each land gains indestructible"
        );
    }
}

/// CR 704.5g: the enchanted land is a 3/3 creature, so 3 damage destroys it as
/// a state-based action. That destruction is replaced too: the Aura is
/// sacrificed and the land survives with indestructible.
#[test]
fn land_creature_with_lethal_damage_survives_and_aura_is_sacrificed() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let land = scenario.add_basic_land(P0, ManaColor::Red);
    let aura = add_crackling_emergence(&mut scenario);
    let bolt = scenario
        .add_spell_to_hand_from_oracle(P0, "Lightning Bolt", true, LIGHTNING_BOLT)
        .id();

    let mut runner = scenario.build();
    runner.cast(aura).target_object(land).resolve();
    runner.advance_until_stack_empty();
    assert_eq!(runner.state().objects[&aura].zone, Zone::Battlefield);

    runner.cast(bolt).target_object(land).resolve();
    runner.advance_until_stack_empty();

    let state = runner.state();
    assert_eq!(
        state.objects[&aura].zone,
        Zone::Graveyard,
        "Aura sacrificed"
    );
    assert_eq!(
        state.objects[&land].zone,
        Zone::Battlefield,
        "land survives"
    );
    assert!(state.objects[&land].has_keyword(&Keyword::Indestructible));
}

const AKROMAS_VENGEANCE: &str = "Destroy all artifacts, creatures, and enchantments.\nCycling {3} ({3}, Discard this card: Draw a card.)";

/// CR 614.1a + CR 614.6 + CR 701.8a: Akroma's Vengeance destroys the Aura and
/// the land it animates at once. The Aura is still on the battlefield when the
/// land's destruction is consulted, so that destruction is replaced: the Aura
/// is sacrificed and the land gains indestructible. By the time the Aura's
/// own destruction is consulted or delivered, it is already in the graveyard
/// (CR 400.7: a new object), so it is not moved a second time.
#[test]
fn akromas_vengeance_sacrifices_the_aura_once_and_spares_the_land() {
    use engine::types::events::GameEvent;

    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let land = scenario.add_basic_land(P0, ManaColor::Red);
    let aura = add_crackling_emergence(&mut scenario);
    let vengeance = scenario
        .add_spell_to_hand_from_oracle(P0, "Akroma's Vengeance", false, AKROMAS_VENGEANCE)
        .id();

    let mut runner = scenario.build();
    runner.cast(aura).target_object(land).resolve();
    runner.advance_until_stack_empty();
    assert_eq!(runner.state().objects[&aura].zone, Zone::Battlefield);
    assert!(
        runner.state().objects[&land]
            .card_types
            .core_types
            .contains(&engine::types::card_type::CoreType::Creature),
        "reach guard: the Aura animates the land, so the spell destroys it too"
    );

    let outcome = runner.cast(vengeance).resolve();
    let aura_moves = outcome
        .events()
        .iter()
        .filter(|e| matches!(e, GameEvent::ZoneChanged { object_id, .. } if *object_id == aura))
        .count();
    let aura_destroyed = outcome
        .events()
        .iter()
        .any(|e| matches!(e, GameEvent::CreatureDestroyed { object_id, .. } if *object_id == aura));
    runner.advance_until_stack_empty();

    let state = runner.state();
    assert_eq!(
        state.objects[&aura].zone,
        Zone::Graveyard,
        "Aura sacrificed"
    );
    assert_eq!(
        aura_moves, 1,
        "the Aura leaves the battlefield exactly once"
    );
    assert!(!aura_destroyed, "the Aura was sacrificed, not destroyed");
    assert_eq!(
        state.objects[&land].zone,
        Zone::Battlefield,
        "the land's destruction never happens"
    );
    assert!(state.objects[&land].has_keyword(&Keyword::Indestructible));
}

/// CR 702.89a + CR 616.1: choosing umbra armor over a shield immediately
/// destroys the Aura. Its own graveyard-move choice is open when the original
/// destruction returns Prevented, before Wrath may finish its other member.
#[test]
fn wrath_keeps_the_umbras_nested_graveyard_move_choice() {
    // With a shield, the Aura is chosen by a replacement answer. Without a
    // shield, it opens the same child prompt in the original Wrath consult.
    for shield in [true, false] {
        wrath_with_umbra(shield, None);
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum DepartingAuraChooser {
    Owner,
    StealEnchantmentController,
}

#[test]
fn conceding_at_the_umbras_child_move_finishes_wrath() {
    for chooser in [
        DepartingAuraChooser::Owner,
        DepartingAuraChooser::StealEnchantmentController,
    ] {
        wrath_with_umbra(true, Some(chooser));
    }
}

fn wrath_with_umbra(shield: bool, concession: Option<DepartingAuraChooser>) {
    use engine::game::effects::attach::attach_to;
    use engine::game::layers::evaluate_layers;
    use engine::game::scenario::{GameRunner, P1};
    use engine::types::ability::EffectKind;
    use engine::types::actions::GameAction;
    use engine::types::counter::CounterType;
    use engine::types::events::GameEvent;
    use engine::types::game_state::WaitingFor;
    use engine::types::resolution::ResolutionFrame;

    fn choose(
        runner: &mut GameRunner,
        object: ObjectId,
        source: ObjectId,
        other: ObjectId,
    ) -> Vec<GameEvent> {
        assert_eq!(
            runner
                .state()
                .pending_replacement
                .as_ref()
                .and_then(|pending| pending.proposed.affected_object_id()),
            Some(object),
            "the prompt must belong to this particular move or destruction"
        );
        let WaitingFor::ReplacementChoice { candidates, .. } = &runner.state().waiting_for else {
            panic!("expected a replacement choice for {object:?}");
        };
        assert!(candidates
            .iter()
            .any(|candidate| candidate.source_id == other));
        let index = candidates
            .iter()
            .position(|candidate| candidate.source_id == source)
            .unwrap();
        runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap()
            .events
    }

    let mut scenario = if concession.is_some() {
        GameScenario::new_n_player(3, 42)
    } else {
        GameScenario::new()
    };
    let survivor = if concession.is_some() {
        engine::types::player::PlayerId(2)
    } else {
        P1
    };
    scenario.at_phase(Phase::PreCombatMain);
    let bears = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    if shield {
        scenario.with_counter(bears, CounterType::Shield, 1);
    }
    let lion = scenario.add_creature(survivor, "Savannah Lions", 2, 1).id();
    let owner = if concession == Some(DepartingAuraChooser::Owner) {
        P1
    } else {
        P0
    };
    let mut aura = if concession.is_some() {
        scenario.add_enchantment_from_oracle(owner, "Hyena Umbra", "")
    } else {
        let mut aura = scenario.add_spell_to_hand(owner, "Hyena Umbra", false);
        aura.as_enchantment();
        aura
    };
    let umbra = aura.with_subtypes(vec!["Aura"]).from_oracle_text_with_keywords(&["enchant", "umbra armor"], "Enchant creature\nEnchanted creature gets +1/+1 and has first strike.\nUmbra armor (If enchanted creature would be destroyed, instead remove all damage from it and destroy this Aura.)").id();
    let steal = (concession == Some(DepartingAuraChooser::StealEnchantmentController)).then(|| {
        scenario
            .add_enchantment_from_oracle(P1, "Steal Enchantment", "")
            .with_subtypes(vec!["Aura"])
            .from_oracle_text_with_keywords(
                &["enchant"],
                "Enchant enchantment\nYou control enchanted enchantment.",
            )
            .id()
    });
    let rest = scenario.add_enchantment_from_oracle(survivor, "Rest in Peace",
        "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead.").id();
    let leyline = scenario.add_enchantment_from_oracle(survivor, "Leyline of the Void",
        "If this card is in your opening hand, you may begin the game with it on the battlefield.\nIf a card would be put into an opponent's graveyard from anywhere, exile it instead.").id();
    let wrath = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Wrath of God",
            false,
            "Destroy all creatures. They can't be regenerated.",
        )
        .id();
    let mut runner = scenario.build();
    if concession.is_some() {
        attach_to(runner.state_mut(), umbra, bears);
        if let Some(steal) = steal {
            attach_to(runner.state_mut(), steal, umbra);
        }
        evaluate_layers(runner.state_mut());
        assert_eq!(runner.state().objects[&umbra].controller, P1);
    } else {
        runner.cast(umbra).target_object(bears).resolve();
        runner.advance_until_stack_empty();
    }
    assert!(runner.state().objects[&umbra].has_keyword(&Keyword::TotemArmor));
    let wrath_resolutions = |events: &[GameEvent]| {
        events.iter().filter(|event| matches!(event,
            GameEvent::EffectResolved { kind: EffectKind::DestroyAll, source_id, .. } if *source_id == wrath
        )).count()
    };
    let mut events = runner.cast(wrath).commit().resolve().events().to_vec();
    if shield {
        events.extend(choose(&mut runner, bears, umbra, bears));
    }
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ) && runner
            .state()
            .pending_replacement
            .as_ref()
            .and_then(|pending| pending.proposed.affected_object_id())
            == Some(umbra),
        "expected the Umbra's own prompt, got {:?} on {:?}",
        runner.state().waiting_for,
        runner
            .state()
            .pending_replacement
            .as_ref()
            .and_then(|pending| pending.proposed.affected_object_id())
    );
    assert_eq!(runner.state().objects[&lion].zone, Zone::Battlefield);
    assert_eq!(wrath_resolutions(&events), 0);
    let mut events = Vec::new();
    if let Some(chooser) = concession {
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { player: P1, .. }
        ));
        events.extend(
            runner
                .act(GameAction::Concede { player_id: P1 })
                .unwrap()
                .events,
        );
        if chooser == DepartingAuraChooser::StealEnchantmentController {
            assert_eq!(runner.state().objects[&umbra].controller, P0);
            assert!(matches!(
                runner.state().waiting_for,
                WaitingFor::ReplacementChoice { player: P0, .. }
            ));
            assert_eq!(runner.state().objects[&lion].zone, Zone::Battlefield);
            assert_eq!(wrath_resolutions(&events), 0);
        }
    }
    if concession != Some(DepartingAuraChooser::Owner) {
        events.extend(choose(&mut runner, umbra, leyline, rest));
    }
    assert_eq!(
        runner.state().objects[&lion].zone,
        Zone::Exile,
        "the surviving member must finish during the answer or concession, before priority"
    );
    if matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ) {
        // The spell itself is also a P0 card being put into a graveyard.
        events.extend(choose(&mut runner, wrath, leyline, rest));
    }
    runner.advance_until_stack_empty();
    let state = runner.state();
    assert_eq!(state.objects[&umbra].zone, Zone::Exile);
    assert_eq!(state.objects[&bears].zone, Zone::Battlefield);
    assert_eq!(
        state.objects[&bears].counters.get(&CounterType::Shield),
        shield.then_some(&1)
    );
    assert_eq!(state.objects[&lion].zone, Zone::Exile);
    assert_eq!(wrath_resolutions(&events), 1);
    assert!(!state
        .resolution_stack
        .iter()
        .any(|frame| matches!(frame, ResolutionFrame::SimultaneousDeparture(_))));
    assert!(state.pending_replacement.is_none() && state.stack.is_empty());
    assert!(matches!(state.waiting_for, WaitingFor::Priority { .. }));
}
