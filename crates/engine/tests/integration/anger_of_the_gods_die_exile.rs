//! "[noun] dealt damage this way would die this turn, exile it instead" after a
//! MASS damage instruction (phase-rs/phase#10962): Anger of the Gods, Crush the
//! Weak, Yamabushi's Storm, Underworld Fires, Gallifrey Falls and Draconic
//! Intervention.
//!
//! CR 608.2c: “a creature dealt damage this way” names the preceding damage
//! instruction's actual recipients. The rider installs its one-shot, end-of-turn
//! replacement (CR 614.1a, CR 514.2) whether or not the damage was lethal
//! (the Anger of the Gods ruling:
//! "After being dealt damage, if they would die for any reason that turn, they'll
//! be exiled instead.").
//!
//! CR 109.2 + CR 614.1 (phase-rs/phase#11021 review): "a creature dealt damage
//! this way" names creatures only, so the rider's replacement carries the creature
//! noun and a planeswalker that took redirected damage (Gideon's Sacrifice) is put
//! into the graveyard at 0 loyalty rather than exiled. Underworld Fires' "a
//! permanent dealt damage this way" has no such restriction.
//!
//! Targeted damage follows the same rule: redirection can change the host and
//! full prevention leaves no host.
//!
//! Flame Sweep covers mass damage that spares the caster's flyers.

use engine::game::printed_cards::rehydrate_game_from_card_db;
use engine::game::scenario::{CastOutcome, GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::zones::move_to_zone;
use engine::types::ability::{
    DamageInstructionResult, EffectKind, PreventionAmount, ResolvedAbility, ShieldKind, TargetRef,
};
use engine::types::actions::GameAction;
use engine::types::card_type::CoreType;
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, CastingVariant, CastingVariantFace, GameState, PersistedGameState,
    StackEntryKind, WaitingFor,
};
use engine::types::identifiers::ObjectId;
use engine::types::keywords::{Keyword, ProtectionTarget};
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::replacements::ReplacementEvent;
use engine::types::zones::Zone;

use crate::support::shared_card_db;

// Verbatim Oracle text (MTGJSON 5.3.0+20261116).
const ANGER: &str = "Anger of the Gods deals 3 damage to each creature. If a creature dealt damage this way would die this turn, exile it instead.";
const CRUSH_THE_WEAK: &str = "Crush the Weak deals 2 damage to each creature. If a creature dealt damage this way would die this turn, exile it instead.\nForetell {R} (During your turn, you may pay {2} and exile this card from your hand face down. Cast it on a later turn for its foretell cost.)";
const YAMABUSHIS_STORM: &str = "Yamabushi's Storm deals 1 damage to each creature. If a creature dealt damage this way would die this turn, exile it instead.";
const UNDERWORLD_FIRES: &str = "Underworld Fires deals 1 damage to each creature and each planeswalker. If a permanent dealt damage this way would die this turn, exile it instead.";
const TOUCH_OF_THE_VOID: &str = "Devoid (This card has no color.)\nTouch of the Void deals 3 damage to any target. If a creature dealt damage this way would die this turn, exile it instead.";
const LILIANA_OF_THE_VEIL: &str = "[+1]: Each player discards a card.\n[−2]: Target player sacrifices a creature.\n[−6]: Separate all permanents target player controls into two piles. That player sacrifices all permanents in the pile of their choice.";
const PILLAR: &str = "Pillar of Flame deals 2 damage to any target. If a creature dealt damage this way would die this turn, exile it instead.";
const ANNIHILATING_FIRE: &str = "Annihilating Fire deals 3 damage to any target. If a creature dealt damage this way would die this turn, exile it instead.";
const YAMABUSHIS_FLAME: &str = "Yamabushi's Flame deals 3 damage to any target. If a creature dealt damage this way would die this turn, exile it instead.";
const MENDING_HANDS: &str =
    "Prevent the next 4 damage that would be dealt to any target this turn.";
const DOOM_BLADE: &str = "Destroy target nonblack creature.";
const HARMS_WAY: &str = "The next 2 damage that a source of your choice would deal to you and/or permanents you control this turn is dealt to any target instead.";
const FURNACE: &str = "If a source would deal damage to a permanent or player, it deals double that damage to that permanent or player instead.";
const RED_SUN: &str = "Red Sun's Zenith deals X damage to any target. If a creature dealt damage this way would die this turn, exile it instead. Shuffle Red Sun's Zenith into its owner's library.";
const UNSUMMON: &str = "Return target creature to its owner's hand.";
const CLOUDSHIFT: &str = "Exile target creature you control, then return that card to the battlefield under your control.";
const CHANDRA: &str = "This spell can't be countered.\n[+2]: Each opponent gets an emblem with \"At the beginning of your upkeep, this emblem deals 1 damage to you.\"\n[−3]: Chandra deals 3 damage to each non-Elemental creature.\n[−X]: Chandra deals X damage to target creature or planeswalker. If a permanent dealt damage this way would die this turn, exile it instead.";
const WAR_DOCTOR: &str = "Whenever one or more other permanents phase out and whenever one or more other cards are put into exile from anywhere, put a time counter on The War Doctor.\nWhenever The War Doctor attacks, it deals damage equal to the number of time counters on it to any target. If a creature dealt damage this way would die this turn, exile it instead.";
const LAKE: &str = "Still Point in Time — All spells have split second. (As long as a spell with split second is on the stack, players can't cast spells or activate abilities that aren't mana abilities.)\nWhenever chaos ensues, Lake Silencio deals 6 damage to target creature an opponent controls. If a creature dealt damage this way would die this turn, exile it instead.";

fn rest(runner: &GameRunner) {
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert!(runner.state().stack.is_empty());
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

fn hit(events: &[GameEvent], source: ObjectId, victim: ObjectId, dealt: u32) {
    assert!(events.iter().any(|event| matches!(event,
        GameEvent::DamageDealt { source_id, target: TargetRef::Object(id), amount, .. }
            if *source_id == source && *id == victim && *amount == dealt
    )));
}

fn blade(scenario: &mut GameScenario) -> ObjectId {
    scenario
        .add_spell_to_hand_from_oracle(P0, "Doom Blade", true, DOOM_BLADE)
        .id()
}

fn shield(scenario: &mut GameScenario) -> ObjectId {
    scenario
        .add_spell_to_hand_from_oracle(P0, "Mending Hands", true, MENDING_HANDS)
        .id()
}

fn destroy(runner: &mut GameRunner, removal: ObjectId, victim: ObjectId, zone: Zone) {
    if matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P1) {
        runner.act(GameAction::PassPriority).unwrap();
    }
    runner
        .cast(removal)
        .target_object(victim)
        .resolve()
        .assert_zone(&[victim], zone);
    rest(runner);
}

/// CR 615.6 + CR 614.1a: a fully prevented spell cannot install a die-exile
/// rider, but a positively hit survivor still exiles when destroyed later.
#[test]
fn exact_direct_die_exile_requires_positive_damage() {
    for (name, oracle, instant, amount) in [
        ("Pillar of Flame", PILLAR, false, 2),
        ("Annihilating Fire", ANNIHILATING_FIRE, true, 3),
        ("Yamabushi's Flame", YAMABUSHIS_FLAME, true, 3),
        ("Scorching Dragonfire", "Scorching Dragonfire deals 3 damage to target creature or planeswalker. If that creature or planeswalker would die this turn, exile it instead.", true, 3),
    ] {
        for protect in [true, false] {
            let mut scenario = GameScenario::new();
            scenario.at_phase(Phase::PreCombatMain);
            let target = scenario.add_creature(P1, "Victim", 0, 5).id();
            let hands = shield(&mut scenario);
            let removal = blade(&mut scenario);
            let spell = scenario.add_spell_to_hand_from_oracle(P0, name, instant, oracle).id();
            let mut runner = scenario.build();
            if protect {
                runner.cast(hands).target_object(target).resolve();
                rest(&runner);
            }
            let out = runner.cast(spell).target_object(target).resolve();
            if protect {
                assert_eq!(prevented(out.events(), target), amount);
            } else {
                hit(out.events(), spell, target, amount);
            }
            assert_eq!(runner.state().objects[&target].damage_marked, if protect { 0 } else { amount });
            rest(&runner);
            let zone = if protect && name != "Scorching Dragonfire" { Zone::Graveyard } else { Zone::Exile };
            destroy(&mut runner, removal, target, zone);
        }
    }
}

/// CR 614.9: Harm's Way changes the actual recipient without changing the
/// announced target. Redirecting to a player supplies no object receipt.
#[test]
fn pillar_of_flame_follows_redirection_not_the_declared_target() {
    for to_player in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::End);
        scenario.with_library_top(P0, &["Draw"]);
        scenario.with_library_top(P1, &["Draw"]);
        let a = scenario.add_creature(P0, "Announced", 0, 5).id();
        let b = scenario.add_creature(P1, "Redirected", 0, 5).id();
        let c = scenario.add_creature(P1, "Previously damaged", 0, 5).id();
        let bolt = scenario
            .add_spell_to_hand_from_oracle(
                P1,
                "Lightning Bolt",
                true,
                "Lightning Bolt deals 3 damage to any target.",
            )
            .id();
        let pillar = scenario
            .add_spell_to_hand_from_oracle(P1, "Pillar of Flame", false, PILLAR)
            .id();
        let harms = scenario
            .add_spell_to_hand_from_oracle(P0, "Harm's Way", true, HARMS_WAY)
            .id();
        let [kill_a, kill_b, kill_c] = std::array::from_fn(|_| blade(&mut scenario));
        let mut runner = scenario.build();
        runner.advance_to_phase(Phase::PreCombatMain);
        assert_eq!(runner.state().active_player, P1);
        hit(
            runner.cast(bolt).target_object(c).resolve().events(),
            bolt,
            c,
            3,
        );
        rest(&runner);
        let mut commit = runner.cast(pillar).target_object(a).commit();
        commit.act(GameAction::PassPriority).unwrap();
        let response = if to_player {
            commit.cast(harms).target_player(P1).resolve()
        } else {
            commit.cast(harms).target_object(b).resolve()
        };
        assert!(matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&pillar)));
        commit
            .act(GameAction::ChooseDamageSource { source: pillar })
            .unwrap();
        let out = commit.resolve();
        if to_player {
            out.assert_life_delta(P1, -2);
        } else {
            hit(out.events(), pillar, b, 2);
        }
        assert_eq!(runner.state().objects[&a].damage_marked, 0);
        rest(&runner);
        destroy(&mut runner, kill_a, a, Zone::Graveyard);
        destroy(&mut runner, kill_c, c, Zone::Graveyard);
        if !to_player {
            destroy(&mut runner, kill_b, b, Zone::Exile);
        }
    }
}

/// CR 400.7: Cloudshift returns a new permanent. It does not carry the first
/// occurrence's die-exile rider even when it reuses the same object ID.
#[test]
fn pillar_of_flame_rider_does_not_follow_cloudshift() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let a = scenario.add_creature(P0, "Blink", 0, 5).id();
    let b = scenario.add_creature(P1, "No blink", 0, 5).id();
    let blink = scenario
        .add_spell_to_hand_from_oracle(P0, "Cloudshift", true, CLOUDSHIFT)
        .id();
    let [sa, sb] = std::array::from_fn(|_| {
        scenario
            .add_spell_to_hand_from_oracle(P0, "Pillar of Flame", false, PILLAR)
            .id()
    });
    let [ka, kb] = std::array::from_fn(|_| blade(&mut scenario));
    let mut runner = scenario.build();
    for (spell, victim) in [(sa, a), (sb, b)] {
        hit(
            runner.cast(spell).target_object(victim).resolve().events(),
            spell,
            victim,
            2,
        );
        rest(&runner);
    }
    let old = runner.state().objects[&a].incarnation;
    runner
        .cast(blink)
        .target_object(a)
        .resolve()
        .assert_zone(&[a], Zone::Battlefield);
    assert_ne!(runner.state().objects[&a].incarnation, old);
    rest(&runner);
    destroy(&mut runner, ka, a, Zone::Graveyard);
    destroy(&mut runner, kb, b, Zone::Exile);
}

/// CR 120.8 + CR 608.2b: zero damage has no recipients, but a legal spell
/// shuffles itself. If its only target is gone, no instruction resolves.
#[test]
fn red_suns_zenith_zero_positive_and_illegal_target() {
    for (x, legal) in [(0, true), (1, true), (1, false)] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        scenario.with_mana_pool(P0, pool(&[ManaType::Red, ManaType::Red]));
        let a = scenario.add_creature(P1, "Victim", 0, 5).id();
        let spell = scenario
            .add_spell_to_hand(P0, "Red Sun's Zenith", false)
            .with_mana_cost(cost(0, &[ManaCostShard::X, ManaCostShard::Red]))
            .from_oracle_text(RED_SUN)
            .id();
        let bounce = scenario
            .add_spell_to_hand_from_oracle(P1, "Unsummon", true, UNSUMMON)
            .id();
        let removal = blade(&mut scenario);
        let mut runner = scenario.build();
        let mut commit = runner.cast(spell).x(x).target_object(a).commit();
        if !legal {
            commit.act(GameAction::PassPriority).unwrap();
            commit
                .cast(bounce)
                .target_object(a)
                .resolve()
                .assert_zone(&[a], Zone::Hand);
        }
        let out = commit.resolve();
        out.assert_zone(
            &[spell],
            if legal {
                Zone::Library
            } else {
                Zone::Graveyard
            },
        );
        rest(&runner);
        if legal {
            assert_eq!(runner.state().objects[&a].damage_marked, x);
            if x > 0 {
                hit(out.events(), spell, a, x);
            }
            destroy(
                &mut runner,
                removal,
                a,
                if x == 0 { Zone::Graveyard } else { Zone::Exile },
            );
        }
    }
}

fn replacement_order(runner: &GameRunner, source: ObjectId) -> (usize, usize) {
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!("expected a replacement ordering prompt");
    };
    assert_eq!(*player, P1);
    assert_eq!(candidates.len(), 2);
    let first = candidates
        .iter()
        .position(|entry| entry.source_id == source)
        .expect("Furnace is a candidate");
    (first, 1 - first)
}

fn save(state: &GameState) -> serde_json::Value {
    serde_json::to_value(PersistedGameState::capture(state.clone())).unwrap()
}

fn restore(value: serde_json::Value) -> GameRunner {
    GameRunner::from_state(
        serde_json::from_value::<PersistedGameState>(value)
            .unwrap()
            .into_game_state()
            .unwrap(),
    )
}

fn installed(runner: &GameRunner, target: ObjectId) -> usize {
    runner.state().objects[&target]
        .replacement_definitions
        .iter_all()
        .filter(|def| def.event == ReplacementEvent::Moved)
        .count()
}

/// CR 616.1 + CR 615.6: both orders fully prevent Pillar. A parked rider written
/// by the production serializer resumes and completes in either order without
/// corrupting the parked batch.
///
/// This deliberately covers only spell shapes the current parser emits. The
/// previous extra case rewrote the parsed rider's target to `Any` by hand to
/// imitate an old save; no production writer emits that shape, so the rewrite
/// tested a fabricated ability rather than a real migration path. Old-schema
/// compatibility is covered honestly by
/// `pillar_parked_before_any_delivery_keeps_its_empty_reader_across_save_restore`,
/// which strips a field from genuine serializer output.
#[test]
fn pillar_of_flame_ordered_prevention_resumes_from_save() {
    for shield_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let target = scenario.add_creature(P1, "Victim", 0, 5).id();
        let furnace = scenario
            .add_enchantment_from_oracle(P0, "Furnace of Rath", FURNACE)
            .id();
        let hands = shield(&mut scenario);
        let removal = blade(&mut scenario);
        let spell = scenario
            .add_spell_to_hand_from_oracle(P0, "Pillar of Flame", false, PILLAR)
            .id();
        let mut runner = scenario.build();
        runner.cast(hands).target_object(target).resolve();
        rest(&runner);
        runner.cast(spell).target_object(target).resolve();
        assert_eq!(installed(&runner, target), 0);
        let (furnace_index, shield_index) = replacement_order(&runner, furnace);
        let captured = save(runner.state());
        let mut runner = restore(captured);
        let events = runner
            .act(GameAction::ChooseReplacement {
                index: if shield_first {
                    shield_index
                } else {
                    furnace_index
                },
            })
            .unwrap()
            .events;
        assert_eq!(prevented(&events, target), if shield_first { 2 } else { 4 });
        assert_eq!(runner.state().objects[&target].damage_marked, 0);
        rest(&runner);
        destroy(&mut runner, removal, target, Zone::Graveyard);
    }
}

fn counters(runner: &GameRunner, object: ObjectId, kind: CounterType) -> u32 {
    runner.state().objects[&object]
        .counters
        .get(&kind)
        .copied()
        .unwrap_or(0)
}

/// CR 614.1a: Phytohydra's substitute event places counters, not damage.
#[test]
fn pillar_does_not_install_on_phytohydra_after_damage_becomes_counters() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let hydra = scenario
        .add_creature_from_oracle(
            P1,
            "Phytohydra",
            1,
            1,
            "If damage would be dealt to this creature, put that many +1/+1 counters on it instead.",
        )
        .id();
    let removal = blade(&mut scenario);
    let pillar = scenario
        .add_spell_to_hand_from_oracle(P0, "Pillar of Flame", false, PILLAR)
        .id();
    let mut runner = scenario.build();
    runner.cast(pillar).target_object(hydra).resolve();
    rest(&runner);
    assert_eq!(counters(&runner, hydra, CounterType::Plus1Plus1), 2);
    assert_eq!(runner.state().objects[&hydra].damage_marked, 0);
    destroy(&mut runner, removal, hydra, Zone::Graveyard);
}

fn settle_stack(runner: &mut GameRunner) -> Vec<GameEvent> {
    let mut events = Vec::new();
    while !runner.state().stack.is_empty()
        && matches!(runner.state().waiting_for, WaitingFor::Priority { .. })
    {
        events.extend(runner.act(GameAction::PassPriority).unwrap().events);
    }
    events
}

/// CR 614.9 + CR 615.1: drain priority while refusing any damage replacement-order prompt.
/// A damage replacement with a single applicable shield (`Next(n)` redirects such as Nomads
/// en-Kor's) applies automatically; a prompt here means the batch split the leg instead of
/// settling it.
fn drain_without_replacement_choice(runner: &mut GameRunner) -> Vec<GameEvent> {
    let mut events = Vec::new();
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ReplacementChoice { .. } => panic!(
                "an automatic damage redirect must not ask a replacement order: {:?}",
                runner.state().waiting_for
            ),
            WaitingFor::Priority { .. } if !runner.state().stack.is_empty() => {
                events.extend(runner.act(GameAction::PassPriority).unwrap().events);
            }
            WaitingFor::Priority { .. } => return events,
            other => panic!("unexpected prompt while draining: {other:?}"),
        }
    }
    panic!("drain did not settle");
}

/// CR 606.4: −X removes the announced loyalty as a cost, before the damage.
#[test]
fn chandra_minus_x_pays_loyalty_and_exiles_only_the_damaged_walker() {
    for protect in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let chandra = scenario
            .add_planeswalker_from_oracle(P0, "Chandra, Awakened Inferno", "Chandra", 6, CHANDRA)
            .id();
        let victim = scenario
            .add_planeswalker_from_oracle(
                P1,
                "Liliana of the Veil",
                "Liliana",
                2,
                LILIANA_OF_THE_VEIL,
            )
            .id();
        let hands = shield(&mut scenario);
        let removal = scenario
            .add_spell_to_hand_from_oracle(
                P0,
                "Hero's Downfall",
                true,
                "Destroy target creature or planeswalker.",
            )
            .id();
        let mut runner = scenario.build();
        if protect {
            runner.cast(hands).target_object(victim).resolve();
            rest(&runner);
        }
        assert_eq!(counters(&runner, chandra, CounterType::Loyalty), 6);
        runner
            .act(GameAction::ActivateAbility {
                source_id: chandra,
                ability_index: 2,
                payment_mode: CastPaymentMode::Auto,
            })
            .unwrap();
        runner.act(GameAction::ChooseX { value: 2 }).unwrap();
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(victim)),
            })
            .unwrap();
        assert_eq!(runner.state().stack.len(), 1);
        assert_eq!(counters(&runner, chandra, CounterType::Loyalty), 4);
        let events = settle_stack(&mut runner);
        rest(&runner);
        assert_eq!(counters(&runner, chandra, CounterType::Loyalty), 4);
        if protect {
            assert_eq!(prevented(&events, victim), 2);
            assert_eq!(counters(&runner, victim, CounterType::Loyalty), 2);
            destroy(&mut runner, removal, victim, Zone::Graveyard);
        } else {
            hit(&events, chandra, victim, 2);
            assert_eq!(runner.state().objects[&victim].zone, Zone::Exile);
        }
    }
}

fn choose_damage_trigger_target(runner: &mut GameRunner, source: ObjectId, victim: ObjectId) {
    assert!(matches!(&runner.state().waiting_for,
        WaitingFor::TriggerTargetSelection { player, source_id: Some(id), target_slots, .. }
            if *player == P0 && *id == source && target_slots.len() == 1
                && target_slots[0].legal_targets.contains(&TargetRef::Object(victim))));
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(victim)),
        })
        .unwrap();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert_eq!(runner.state().stack.len(), 1);
}

/// CR 608.2h: the Doctor's departed source supplies the last known amount.
#[test]
fn war_doctor_attack_reads_delivered_damage_even_with_departed_source() {
    use engine::game::combat::AttackTarget;
    for protect in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let doctor = scenario
            .add_creature_from_oracle(P0, "The War Doctor", 3, 5, WAR_DOCTOR)
            .id();
        scenario.with_counter(doctor, CounterType::Time, 1);
        let victim = scenario.add_creature(P1, "Victim", 0, 5).id();
        let hands = shield(&mut scenario);
        let bounce = scenario
            .add_spell_to_hand_from_oracle(P1, "Unsummon", true, UNSUMMON)
            .id();
        let removal = blade(&mut scenario);
        let mut runner = scenario.build();
        runner
            .state_mut()
            .objects
            .get_mut(&doctor)
            .unwrap()
            .summoning_sick = false;
        if protect {
            runner.cast(hands).target_object(victim).resolve();
            rest(&runner);
        }
        runner.advance_to_phase(Phase::BeginCombat);
        runner
            .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
            .unwrap();
        choose_damage_trigger_target(&mut runner, doctor, victim);
        let events = if protect {
            settle_stack(&mut runner)
        } else {
            if matches!(runner.state().waiting_for, WaitingFor::Priority { player, .. } if player == P0)
            {
                runner.act(GameAction::PassPriority).unwrap();
            }
            let outcome = runner.cast(bounce).target_object(doctor).resolve();
            outcome.assert_zone(&[doctor], Zone::Hand);
            let mut events = outcome.events().to_vec();
            events.extend(settle_stack(&mut runner));
            events
        };
        rest(&runner);
        if protect {
            assert_eq!(prevented(&events, victim), 1);
            assert_eq!(runner.state().objects[&victim].damage_marked, 0);
        } else {
            hit(&events, doctor, victim, 1);
        }
        destroy(
            &mut runner,
            removal,
            victim,
            if protect {
                Zone::Graveyard
            } else {
                Zone::Exile
            },
        );
    }
}

/// CR 901.9b: the actual chaos trigger announces the victim; prevention still
/// determines whether an object receipt exists.
#[test]
fn lake_silencio_chaos_exiles_only_after_positive_damage() {
    use engine::database::synthesis::synthesize_planechase;
    use engine::game::planechase::PlanarDieFace;
    use engine::game::printed_cards::apply_card_face_to_object;
    use engine::types::card::CardFace;
    use engine::types::format::GameFormat;
    use engine::types::game_state::GameRng;
    use engine::types::identifiers::CardId;
    for protect in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let victim = scenario.add_creature(P1, "Victim", 0, 8).id();
        // CR 603.3d: a second legal target keeps the chaos trigger from auto-targeting.
        scenario.add_creature(P1, "Bystander", 0, 8);
        let shields = [shield(&mut scenario), shield(&mut scenario)];
        let removal = blade(&mut scenario);
        let mut runner = scenario.build();
        let lake = {
            let state = runner.state_mut();
            state.format_config.format = GameFormat::Planechase;
            let lake = engine::game::zones::create_object(
                state,
                CardId(9001),
                P0,
                "Lake Silencio".into(),
                Zone::Command,
            );
            let mut card_type = state.objects[&lake].card_types.clone();
            card_type.core_types.push(CoreType::Plane);
            let parsed = engine::parser::oracle::parse_oracle_text(
                LAKE,
                "Lake Silencio",
                &[],
                &["Plane".into()],
                &["Earth".into()],
            );
            let mut face = CardFace {
                name: "Lake Silencio".into(),
                card_type,
                triggers: parsed.triggers,
                static_abilities: parsed.statics,
                ..Default::default()
            };
            synthesize_planechase(&mut face);
            apply_card_face_to_object(state.objects.get_mut(&lake).unwrap(), &face);
            state.command_zone.push_back(lake);
            state.planar_controller = Some(P0);
            lake
        };
        if protect {
            for hands in shields {
                runner.cast(hands).target_object(victim).resolve();
                rest(&runner);
            }
        }
        let rolled_chaos = |events: &[GameEvent]| {
            events.iter().any(|event| {
                matches!(
                    event,
                    GameEvent::PlanarDieRolled {
                        face: PlanarDieFace::Chaos,
                        ..
                    }
                )
            })
        };
        let seed = (0..512)
            .find(|seed| {
                let mut probe = GameRunner::from_state(runner.state().clone());
                probe.state_mut().rng = GameRng::seed_from_u64(*seed);
                probe
                    .act(GameAction::RollPlanarDie)
                    .is_ok_and(|result| rolled_chaos(&result.events))
            })
            .expect("a chaos roll");
        runner.state_mut().rng = GameRng::seed_from_u64(seed);
        assert!(rolled_chaos(
            &runner.act(GameAction::RollPlanarDie).unwrap().events
        ));
        choose_damage_trigger_target(&mut runner, lake, victim);
        let mut events = settle_stack(&mut runner);
        if protect {
            if let WaitingFor::ReplacementChoice {
                player, candidates, ..
            } = &runner.state().waiting_for
            {
                assert_eq!(*player, P1);
                assert_eq!(candidates.len(), 2);
                events.extend(
                    runner
                        .act(GameAction::ChooseReplacement { index: 0 })
                        .unwrap()
                        .events,
                );
            }
            assert_eq!(prevented(&events, victim), 6);
            assert_eq!(runner.state().objects[&victim].damage_marked, 0);
        } else {
            hit(&events, lake, victim, 6);
        }
        rest(&runner);
        destroy(
            &mut runner,
            removal,
            victim,
            if protect {
                Zone::Graveyard
            } else {
                Zone::Exile
            },
        );
    }
}

fn parked_exact_reader(node: &ResolvedAbility) -> Option<&ResolvedAbility> {
    if node.effect.reads_prior_damage_recipients() {
        return Some(node);
    }
    node.child_links()
        .find_map(|(_, child)| parked_exact_reader(child))
}

fn strip_key(value: &mut serde_json::Value, key: &str) -> usize {
    match value {
        serde_json::Value::Object(map) => {
            usize::from(map.remove(key).is_some())
                + map.values_mut().map(|v| strip_key(v, key)).sum::<usize>()
        }
        serde_json::Value::Array(items) => items.iter_mut().map(|v| strip_key(v, key)).sum(),
        _ => 0,
    }
}

/// CR 616.1 + CR 608.2c + CR 614.9: Pillar of Flame parks on a replacement
/// ordering BEFORE any delivery, so its reader accumulator is `Some([])`. That
/// empty accumulator must survive save/restore (it is the only reader gate), and
/// a save missing the field (still carrying `PriorDamageRecipients`) restores as a
/// non-reader and installs nothing.
#[test]
fn pillar_parked_before_any_delivery_keeps_its_empty_reader_across_save_restore() {
    for field_stripped in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let victim = scenario.add_creature(P1, "Victim", 0, 20).id();
        let db = shared_card_db().expect("integration card fixture must load");
        scenario.add_enchantment_from_oracle(P0, "Furnace of Rath", FURNACE);
        // Torbran is a real legendary 2/4 creature; use its printed face so its
        // types and stats come from card data instead of being invented as an
        // enchantment. Being a creature is irrelevant here: only its static
        // damage modifier is exercised and nothing damages it.
        scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
        let removal = blade(&mut scenario);
        let spell = scenario
            .add_spell_to_hand_from_oracle(P0, "Pillar of Flame", false, PILLAR)
            .with_color(vec![ManaColor::Red])
            .id();
        let mut runner = scenario.build();
        runner.cast(spell).target_object(victim).resolve();
        assert!(
            matches!(
                runner.state().waiting_for,
                WaitingFor::ReplacementChoice {
                    candidate_count: 2,
                    ..
                }
            ),
            "Furnace and Torbran do not commute, so they park an ordering choice before any delivery"
        );
        let mut captured = save(runner.state());
        assert!(captured.to_string().contains("\"exact_recipients\":[]"));
        if field_stripped {
            assert!(strip_key(&mut captured, "exact_recipients") > 0);
        }
        let mut resumed = restore(captured);
        let reader = parked_exact_reader(
            &resumed
                .state()
                .active_ability_continuation()
                .expect("the parked rider chain")
                .chain,
        )
        .expect("the parked reader survives the round trip");
        let Some(DamageInstructionResult::AwaitingDelivery {
            exact_recipients, ..
        }) = &reader.context.direct_damage_result
        else {
            panic!("the reader is parked awaiting delivery");
        };
        if field_stripped {
            assert!(
                exact_recipients.is_none(),
                "a field-stripped save is a non-reader"
            );
        } else {
            assert_eq!(exact_recipients.as_deref().map(Vec::len), Some(0));
        }
        resumed
            .act(GameAction::ChooseReplacement { index: 0 })
            .unwrap();
        rest(&resumed);
        // Positive reach-guard: the damage was delivered through the resumed pause.
        // Furnace then Torbran deals 6; Torbran then Furnace deals 8.
        assert!(matches!(
            resumed.state().objects[&victim].damage_marked,
            6 | 8
        ));
        assert_eq!(installed(&resumed, victim), usize::from(!field_stripped));
        destroy(
            &mut resumed,
            removal,
            victim,
            if field_stripped {
                Zone::Graveyard
            } else {
                Zone::Exile
            },
        );
    }
}

/// CR 616.1 + CR 614.1a: the parked rider retains prior recipients and only
/// admits the newly delivered amount after the affected player's ordering.
#[test]
fn anger_parked_recipient_prefix_round_trips_and_appends_answered_damage() {
    use engine::game::derived_views::ClientGameStateRef;
    use engine::game::visibility::filter_state_for_viewer;
    use engine::types::identifiers::ObjectIncarnationRef;
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let a = scenario.add_creature(P0, "First", 0, 8).id();
    let b = scenario.add_creature(P1, "Second", 0, 8).id();
    let walker = scenario
        .add_planeswalker_from_oracle(P1, "Liliana of the Veil", "Liliana", 4, LILIANA_OF_THE_VEIL)
        .id();
    let bolt = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Lightning Bolt",
            true,
            "Lightning Bolt deals 3 damage to any target.",
        )
        .id();
    let furnace = scenario
        .add_enchantment_to_hand_from_oracle(P0, "Furnace of Rath", FURNACE)
        .id();
    let hands = scenario
        .add_spell_to_hand_from_oracle(P1, "Mending Hands", true, MENDING_HANDS)
        .id();
    let anger = scenario
        .add_spell_to_hand_from_oracle(P0, "Anger of the Gods", false, ANGER)
        .id();
    let walker_kill = scenario
        .add_spell_to_hand_from_oracle(
            P0,
            "Hero's Downfall",
            true,
            "Destroy target creature or planeswalker.",
        )
        .id();
    let [kill_a, kill_b] = std::array::from_fn(|_| blade(&mut scenario));
    let mut runner = scenario.build();
    hit(
        runner.cast(bolt).target_object(walker).resolve().events(),
        bolt,
        walker,
        3,
    );
    rest(&runner);
    runner
        .cast(furnace)
        .resolve()
        .assert_zone(&[furnace], Zone::Battlefield);
    runner.act(GameAction::PassPriority).unwrap();
    runner.cast(hands).target_object(b).resolve();
    rest(&runner);
    let board = &runner.state().battlefield;
    assert!(
        board.iter().position(|id| *id == a).unwrap()
            < board.iter().position(|id| *id == b).unwrap()
    );
    let out = runner.cast(anger).resolve();
    hit(out.events(), anger, a, 6);
    assert_eq!(runner.state().objects[&a].damage_marked, 6);
    assert_eq!(runner.state().objects[&b].damage_marked, 0);
    assert_eq!((installed(&runner, a), installed(&runner, b)), (0, 0));
    let (furnace_index, shield_index) = replacement_order(&runner, furnace);
    let pin = ObjectIncarnationRef {
        object_id: a,
        incarnation: runner.state().objects[&a].incarnation,
    };
    let assert_parked = |runner: &GameRunner| {
        let reader =
            parked_exact_reader(&runner.state().active_ability_continuation().unwrap().chain)
                .unwrap();
        let Some(DamageInstructionResult::AwaitingDelivery {
            exact_recipients: Some(pins),
            ..
        }) = &reader.context.direct_damage_result
        else {
            panic!("the exact reader has not recorded the first delivery");
        };
        assert_eq!(pins.as_slice(), &[pin]);
        reader
            .context
            .damage_delivery_owner
            .expect("private instruction identity")
    };
    let owner = assert_parked(&runner);
    let captured = save(runner.state());
    let view = filter_state_for_viewer(runner.state(), P1);
    assert!(view.active_ability_continuation().is_none());
    assert!(
        matches!(view.waiting_for, WaitingFor::ReplacementChoice { player, candidate_count: 2, .. } if player == P1)
    );
    let wire = serde_json::to_value(ClientGameStateRef::wrap_filtered(
        runner.state(),
        &view,
        Some(P1),
    ))
    .unwrap();
    assert!(wire["state"].get("resolution_stack").is_none());
    assert!(!wire.to_string().contains("exact_recipients"));
    for (index, delivered) in [(shield_index, 0), (furnace_index, 2)] {
        let mut resumed = restore(captured.clone());
        assert_eq!(assert_parked(&resumed), owner);
        let events = resumed
            .act(GameAction::ChooseReplacement { index })
            .unwrap()
            .events;
        assert_eq!(prevented(&events, b), if delivered == 0 { 3 } else { 4 });
        if delivered > 0 {
            hit(&events, anger, b, delivered);
        }
        rest(&resumed);
        assert_eq!(resumed.state().objects[&b].damage_marked, delivered);
        assert_eq!(
            (installed(&resumed, a), installed(&resumed, b)),
            (1, usize::from(delivered > 0))
        );
        destroy(&mut resumed, kill_a, a, Zone::Exile);
        destroy(
            &mut resumed,
            kill_b,
            b,
            if delivered == 0 {
                Zone::Graveyard
            } else {
                Zone::Exile
            },
        );
        destroy(&mut resumed, walker_kill, walker, Zone::Graveyard);
    }
}

/// CR 615.6: the only would-be recipient received no damage and dies normally.
#[test]
fn anger_all_prevented_does_not_install_a_rider() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let victim = scenario.add_creature(P1, "Victim", 0, 5).id();
    let hands = shield(&mut scenario);
    let removal = blade(&mut scenario);
    let anger = scenario
        .add_spell_to_hand_from_oracle(P0, "Anger of the Gods", false, ANGER)
        .id();
    let mut runner = scenario.build();
    runner.cast(hands).target_object(victim).resolve();
    rest(&runner);
    let out = runner.cast(anger).resolve();
    assert_eq!(prevented(out.events(), victim), 3);
    assert_eq!(runner.state().objects[&victim].damage_marked, 0);
    assert_eq!(installed(&runner, victim), 0);
    rest(&runner);
    destroy(&mut runner, removal, victim, Zone::Graveyard);
}

/// CR 608.2c: Fiery Annihilation's demonstrative names the damage slot,
/// not the intervening Equipment slot, even though its 5 damage was prevented in part.
#[test]
fn fiery_annihilation_keeps_its_declared_creature_not_the_equipment_slot() {
    use engine::types::object_data::AttachTarget;
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let victim = scenario.add_creature(P1, "Victim", 0, 8).id();
    let equipment = scenario.add_artifact_from_oracle(P1, "Short Sword",
        "Equipped creature gets +1/+1.\nEquip {1} ({1}: Attach to target creature you control. Equip only as a sorcery.)")
        .with_subtypes(vec!["Equipment"]).id();
    let hands = shield(&mut scenario);
    let removal = blade(&mut scenario);
    let spell = scenario.add_spell_to_hand_from_oracle(P0, "Fiery Annihilation", true,
        "Fiery Annihilation deals 5 damage to target creature. Exile up to one target Equipment attached to that creature. If that creature would die this turn, exile it instead.").id();
    let mut runner = scenario.build();
    runner
        .state_mut()
        .objects
        .get_mut(&equipment)
        .unwrap()
        .attached_to = Some(AttachTarget::Object(victim));
    runner.cast(hands).target_object(victim).resolve();
    rest(&runner);
    let out = runner
        .cast(spell)
        .target_objects(&[victim, equipment])
        .resolve();
    hit(out.events(), spell, victim, 1);
    assert_eq!(prevented(out.events(), victim), 4);
    out.assert_zone(&[equipment], Zone::Exile);
    assert_eq!(
        (installed(&runner, victim), installed(&runner, equipment)),
        (1, 0)
    );
    rest(&runner);
    destroy(&mut runner, removal, victim, Zone::Exile);
}

fn pool(mana: &[ManaType]) -> Vec<ManaUnit> {
    mana.iter()
        .map(|mana| ManaUnit::new(*mana, ObjectId(0), false, vec![]))
        .collect()
}

fn add_mana_to_state_for(state: &mut GameState, player: PlayerId, mana: &[ManaType]) {
    for unit in pool(mana) {
        state
            .players
            .iter_mut()
            .find(|candidate| candidate.id == player)
            .unwrap()
            .mana_pool
            .add(unit);
    }
}

fn add_mana_to_state(state: &mut GameState, mana: &[ManaType]) {
    add_mana_to_state_for(state, P0, mana);
}

fn add_mana(runner: &mut GameRunner, mana: &[ManaType]) {
    add_mana_to_state(runner.state_mut(), mana);
}

/// Seed `player`'s pool at the moment of the cast.
///
/// CR 500.5: unspent mana empties as each step and phase ends, so mana seeded in an earlier
/// step cannot pay for a response cast in combat.
fn add_mana_for(runner: &mut GameRunner, player: PlayerId, mana: &[ManaType]) {
    add_mana_to_state_for(runner.state_mut(), player, mana);
}

fn cost(generic: u32, shards: &[ManaCostShard]) -> ManaCost {
    ManaCost::Cost {
        shards: shards.to_vec(),
        generic,
    }
}

/// One printed mass-damage sorcery: its name, printed mana cost, verbatim text,
/// keyword hints, the damage it deals and the mana that pays for it.
struct MassDamageSpell {
    name: &'static str,
    mana_cost: ManaCost,
    oracle: &'static str,
    keywords: &'static [&'static str],
    damage: u32,
    mana: Vec<ManaType>,
}

fn anger() -> MassDamageSpell {
    MassDamageSpell {
        name: "Anger of the Gods",
        mana_cost: cost(1, &[ManaCostShard::Red, ManaCostShard::Red]),
        oracle: ANGER,
        keywords: &[],
        damage: 3,
        mana: vec![ManaType::Red, ManaType::Red, ManaType::Colorless],
    }
}

fn crush_the_weak() -> MassDamageSpell {
    MassDamageSpell {
        name: "Crush the Weak",
        mana_cost: cost(2, &[ManaCostShard::Red]),
        oracle: CRUSH_THE_WEAK,
        keywords: &["Foretell"],
        damage: 2,
        mana: vec![ManaType::Red, ManaType::Colorless, ManaType::Colorless],
    }
}

fn yamabushis_storm() -> MassDamageSpell {
    MassDamageSpell {
        name: "Yamabushi's Storm",
        mana_cost: cost(1, &[ManaCostShard::Red]),
        oracle: YAMABUSHIS_STORM,
        keywords: &[],
        damage: 1,
        mana: vec![ManaType::Red, ManaType::Colorless],
    }
}

/// CR 608.2c + CR 614.1a: a board with one lethally damaged creature, one
/// survivor and a Murder in P0's hand, after the spell resolved.
struct ResolvedMassDamage {
    runner: GameRunner,
    lethal: ObjectId,
    survivor: ObjectId,
    murder: ObjectId,
}

/// Cast `spell` (P0, from hand, through the production cast pipeline) with a
/// toughness-`damage` creature controlled by P1 and a toughness-`damage + 1`
/// survivor controlled by P0.
fn cast_mass_damage(spell: &MassDamageSpell) -> ResolvedMassDamage {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let lethal = scenario
        .add_creature(P1, "Lethal Victim", 1, spell.damage as i32)
        .id();
    let survivor = scenario
        .add_creature(P0, "Sturdy Survivor", 1, spell.damage as i32 + 1)
        .id();
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&spell.mana));
    let card = scenario
        .add_spell_to_hand(P0, spell.name, false)
        .with_mana_cost(spell.mana_cost.clone())
        .from_oracle_text_with_keywords(spell.keywords, spell.oracle)
        .id();
    let mut runner = scenario.build();

    let outcome = runner.cast(card).resolve();
    let events = outcome.events().to_vec();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "{} must finish resolving: {:?}",
        spell.name,
        outcome.final_waiting_for()
    );
    assert!(runner.state().stack.is_empty());
    // Reach-guard: the damage happened to both creatures before the rider is
    // consulted, so the survivor assertions below are not vacuous.
    for victim in [lethal, survivor] {
        assert!(
            events.iter().any(|event| matches!(
                event,
                GameEvent::DamageDealt {
                    source_id,
                    target: TargetRef::Object(target),
                    amount,
                    ..
                } if *source_id == card && *target == victim && *amount == spell.damage
            )),
            "{} must deal {} damage to {victim:?}",
            spell.name,
            spell.damage
        );
    }
    ResolvedMassDamage {
        runner,
        lethal,
        survivor,
        murder,
    }
}

/// CR 608.2c + CR 120.3e + CR 704.5g + CR 614.1a: Anger of the Gods exiles every
/// creature it dealt lethal damage to, whoever controls it.
#[test]
fn anger_exiles_each_lethally_damaged_creature() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let opposing = scenario.add_creature(P1, "Opposing Three", 1, 3).id();
    let own = scenario.add_creature(P0, "Own Two", 1, 2).id();
    let bystander = scenario.add_creature(P1, "Sturdy Four", 1, 4).id();
    scenario.with_mana_pool(P0, pool(&anger().mana));
    let card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut runner = scenario.build();

    let outcome = runner.cast(card).resolve();

    for victim in [opposing, own, bystander] {
        assert!(
            outcome.events().iter().any(|event| matches!(
                event,
                GameEvent::DamageDealt {
                    target: TargetRef::Object(target),
                    amount: 3,
                    ..
                } if *target == victim
            )),
            "reach-guard: Anger must deal 3 damage to {victim:?}"
        );
    }
    outcome.assert_zone(&[opposing, own], Zone::Exile);
    assert_eq!(outcome.state().objects[&bystander].zone, Zone::Battlefield);
    assert_eq!(outcome.state().objects[&bystander].damage_marked, 3);
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
    assert!(outcome.state().stack.is_empty());
}

/// CR 608.2c: an empty population completes cleanly. A COMPLETION row (it also
/// passes at base): the empty damaged set must not leave the resolution hanging
/// or shadow a later creature, which is a new object (CR 400.7).
#[test]
fn anger_on_an_empty_battlefield_completes_cleanly() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let late = scenario
        .add_creature_to_hand(P1, "Late Creature", 2, 2)
        .id();
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    let card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut runner = scenario.build();

    let outcome = runner.cast(card).resolve();
    assert!(!outcome
        .events()
        .iter()
        .any(|event| matches!(event, GameEvent::DamageDealt { .. })));
    outcome.assert_zone(&[card], Zone::Graveyard);
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
    assert!(runner.state().stack.is_empty());

    let mut events = Vec::new();
    move_to_zone(runner.state_mut(), late, Zone::Battlefield, &mut events);
    add_mana(
        &mut runner,
        &[ManaType::Black, ManaType::Black, ManaType::Colorless],
    );
    runner.cast(murder).target_object(late).resolve();
    assert_eq!(runner.state().objects[&late].zone, Zone::Graveyard);
}

/// CR 608.2c + CR 614.1a: the same rider on the printed Anger of the Gods, Crush
/// the Weak and Yamabushi's Storm.
#[test]
fn die_exile_rider_exiles_for_each_printed_mass_damage_spell() {
    for spell in [anger(), crush_the_weak(), yamabushis_storm()] {
        let board = cast_mass_damage(&spell);
        assert_eq!(
            board.runner.state().objects[&board.lethal].zone,
            Zone::Exile,
            "{}: the lethally damaged creature is exiled",
            spell.name
        );
        let survivor = &board.runner.state().objects[&board.survivor];
        assert_eq!(survivor.zone, Zone::Battlefield, "{}", spell.name);
        assert_eq!(survivor.damage_marked, spell.damage, "{}", spell.name);
    }
}

/// CR 614.1a + CR 700.4: ruling for Anger of the Gods and Crush the Weak:
/// creatures need not be dealt lethal damage to be exiled; after being dealt
/// damage, if they would die for any reason that turn, they are exiled instead.
#[test]
fn a_damaged_survivor_that_dies_later_this_turn_is_exiled() {
    for spell in [anger(), crush_the_weak()] {
        let mut board = cast_mass_damage(&spell);
        add_mana(
            &mut board.runner,
            &[ManaType::Black, ManaType::Black, ManaType::Colorless],
        );
        board
            .runner
            .cast(board.murder)
            .target_object(board.survivor)
            .resolve();
        assert_eq!(
            board.runner.state().objects[&board.survivor].zone,
            Zone::Exile,
            "{}: a damaged survivor destroyed later this turn is exiled instead",
            spell.name
        );
        assert_eq!(
            board.runner.state().objects[&board.lethal].zone,
            Zone::Exile
        );
    }
}

/// CR 615.6 + CR 702.16e: a creature that was NOT dealt damage (protection from
/// red prevents all of it) is not in the damaged set, so it dies normally later.
/// Reach-guard: the unprotected creature of the same cast is exiled, proving the
/// rider and the damaged-set publication both fired.
#[test]
fn a_creature_not_dealt_damage_is_not_exiled() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let protected = scenario
        .add_creature(P1, "Protected Creature", 1, 2)
        .with_keyword(Keyword::Protection(ProtectionTarget::Color(ManaColor::Red)))
        .id();
    let unprotected = scenario.add_creature(P1, "Unprotected Creature", 1, 2).id();
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    let card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut runner = scenario.build();

    runner.cast(card).resolve();
    assert_eq!(
        runner.state().objects[&unprotected].zone,
        Zone::Exile,
        "reach-guard: the unprotected creature was dealt damage and exiled"
    );
    assert_eq!(runner.state().objects[&protected].damage_marked, 0);
    assert_eq!(runner.state().objects[&protected].zone, Zone::Battlefield);

    add_mana(
        &mut runner,
        &[ManaType::Black, ManaType::Black, ManaType::Colorless],
    );
    runner.cast(murder).target_object(protected).resolve();
    assert_eq!(
        runner.state().objects[&protected].zone,
        Zone::Graveyard,
        "a creature never dealt damage is not named by 'dealt damage this way'"
    );
}

/// CR 400.7: a creature that enters after the spell resolved is a new object the
/// anaphor never named. Reach-guard: the creature damaged by the same Anger is
/// exiled.
#[test]
fn a_creature_entering_after_the_spell_is_not_exiled_by_it() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let damaged = scenario.add_creature(P1, "Damaged Creature", 1, 3).id();
    let late = scenario
        .add_creature_to_hand(P1, "Late Creature", 2, 2)
        .id();
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    let card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut runner = scenario.build();

    runner.cast(card).resolve();
    assert_eq!(
        runner.state().objects[&damaged].zone,
        Zone::Exile,
        "reach-guard: the damaged creature was exiled"
    );
    let mut events = Vec::new();
    move_to_zone(runner.state_mut(), late, Zone::Battlefield, &mut events);
    add_mana(
        &mut runner,
        &[ManaType::Black, ManaType::Black, ManaType::Colorless],
    );
    runner.cast(murder).target_object(late).resolve();
    assert_eq!(runner.state().objects[&late].zone, Zone::Graveyard);
}

/// CR 120.3c + CR 704.5i + CR 614.1a: Underworld Fires' set covers a creature
/// AND a planeswalker; a loyalty-1 planeswalker loses its last counter and is
/// exiled instead of going to the graveyard (ruling: "Creatures and
/// planeswalkers don't necessarily have to be dealt lethal damage ... to be
/// exiled").
#[test]
fn underworld_fires_exiles_creature_and_planeswalker() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let creature = scenario.add_creature(P1, "One Toughness", 1, 1).id();
    let walker = scenario
        .add_planeswalker_from_oracle(P1, "Liliana of the Veil", "Liliana", 1, LILIANA_OF_THE_VEIL)
        .id();
    let artifact = scenario
        .add_creature(P1, "Undamaged Artifact", 0, 0)
        .as_artifact()
        .id();
    scenario.with_mana_pool(P0, pool(&[ManaType::Red, ManaType::Colorless]));
    let card = scenario
        .add_spell_to_hand(P0, "Underworld Fires", false)
        .with_mana_cost(cost(1, &[ManaCostShard::Red]))
        .from_oracle_text(UNDERWORLD_FIRES)
        .id();
    let mut runner = scenario.build();

    let outcome = runner.cast(card).resolve();

    assert!(
        outcome.events().iter().any(|event| matches!(
            event,
            GameEvent::DamageDealt {
                target: TargetRef::Object(target),
                amount: 1,
                ..
            } if *target == walker
        )),
        "reach-guard: the planeswalker was dealt 1 damage"
    );
    outcome.assert_zone(&[creature, walker], Zone::Exile);
    assert_eq!(outcome.state().objects[&artifact].zone, Zone::Battlefield);
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
}

#[test]
fn flame_sweep_spares_only_flyers_controlled_by_the_caster() {
    const FLAME_SWEEP: &str =
        "Flame Sweep deals 2 damage to each creature except for creatures you control with flying.";

    // The spell also resolves when every creature is exempt (CR 608.2b and CR 115.10a).
    for mixed_board in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let friendly_flyer = scenario
            .add_creature(P0, "Friendly Flyer", 1, 3)
            .flying()
            .id();
        let mut damaged = Vec::new();
        if mixed_board {
            damaged.push(scenario.add_creature(P0, "Friendly Ground", 1, 3).id());
            damaged.push(scenario.add_creature(P1, "Opposing Ground", 1, 3).id());
            damaged.push(
                scenario
                    .add_creature(P1, "Opposing Flyer", 1, 3)
                    .flying()
                    .id(),
            );
        }
        let spell = scenario
            .add_spell_to_hand_from_oracle(P0, "Flame Sweep", true, FLAME_SWEEP)
            .with_mana_cost(cost(2, &[ManaCostShard::Red]))
            .id();
        scenario.with_mana_pool(
            P0,
            pool(&[ManaType::Colorless, ManaType::Colorless, ManaType::Red]),
        );
        let mut runner = scenario.build();
        let outcome = runner.cast(spell).resolve();

        // CR 608.2n: The resolving instant finishes in the graveyard.
        outcome.assert_zone(&[spell], Zone::Graveyard);
        assert!(outcome.state().stack.is_empty());
        assert!(matches!(
            outcome.final_waiting_for(),
            WaitingFor::Priority { .. }
        ));
        // CR 109.5 + CR 120.3e: Only the caster's flyer escapes marked damage.
        outcome.assert_zone(&[friendly_flyer], Zone::Battlefield);
        assert_eq!(outcome.damage_marked(friendly_flyer), 0);
        outcome.assert_zone(&damaged, Zone::Battlefield);
        for creature in damaged {
            assert_eq!(
                outcome.damage_marked(creature),
                2,
                "{}",
                outcome.state().objects[&creature].name
            );
        }
    }
}

/// CR 514.2: the replacement ends at cleanup. A survivor destroyed the same turn
/// is exiled; a survivor of the same cast destroyed on the NEXT turn goes to the
/// graveyard.
#[test]
fn the_die_exile_replacement_expires_at_cleanup() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P0, &["P0 cleanup fixture"; 12]);
    scenario.with_library_top(P1, &["P1 cleanup fixture"; 12]);
    let same_turn = scenario.add_creature(P1, "Survivor Same Turn", 1, 4).id();
    let next_turn = scenario.add_creature(P1, "Survivor Next Turn", 1, 4).id();
    let murder_same_turn = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    let murder_next_turn = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    let card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut runner = scenario.build();

    runner.cast(card).resolve();
    for survivor in [same_turn, next_turn] {
        assert_eq!(
            runner.state().objects[&survivor].damage_marked,
            3,
            "reach-guard: Anger damaged {survivor:?} without killing it"
        );
        assert_eq!(runner.state().objects[&survivor].zone, Zone::Battlefield);
    }

    add_mana(
        &mut runner,
        &[ManaType::Black, ManaType::Black, ManaType::Colorless],
    );
    runner
        .cast(murder_same_turn)
        .target_object(same_turn)
        .resolve();
    assert_eq!(runner.state().objects[&same_turn].zone, Zone::Exile);

    let ending_turn = runner.state().turn_number;
    runner.advance_to_combat();
    runner
        .declare_attackers(&[])
        .expect("P0 declares no attackers before cleanup");
    runner.advance_to_end_step();
    assert_eq!(runner.state().phase, Phase::End);
    runner
        .act(GameAction::PassPriority)
        .expect("the active player passes the End step priority window");
    runner
        .act(GameAction::PassPriority)
        .expect("both players pass and the real cleanup step executes");
    assert!(
        runner.state().turn_number > ending_turn,
        "the End-step passes must cross the real cleanup boundary"
    );
    assert_eq!(runner.state().objects[&next_turn].damage_marked, 0);

    runner.advance_to_phase(Phase::PreCombatMain);
    if !matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P0 }
    ) {
        runner
            .act(GameAction::PassPriority)
            .expect("the active player passes so P0 receives priority");
    }
    // CR 106.4: mana pools empty at the end of every step and phase.
    add_mana(
        &mut runner,
        &[ManaType::Black, ManaType::Black, ManaType::Colorless],
    );
    runner
        .cast(murder_next_turn)
        .target_object(next_turn)
        .resolve();
    assert_eq!(
        runner.state().objects[&next_turn].zone,
        Zone::Graveyard,
        "the replacement lapsed at cleanup (CR 514.2)"
    );
}

/// CR 118.8 + CR 202.3 + CR 601.2h + CR 608.2c + CR 614.1a: Draconic Intervention
/// exiles an instant or sorcery card from the caster's graveyard as an additional
/// cost, deals X (that card's mana value) damage to each non-Dragon creature, and
/// exiles the creatures that die. The spell then exiles itself.
#[test]
fn draconic_intervention_exiles_lethal_non_dragons_and_itself() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let draconic = scenario.add_real_card(P0, "Draconic Intervention", Zone::Hand, db);
    // Murder is an instant with mana value 3 ({1}{B}{B}); its text is not used.
    let murder = scenario.add_real_card(P0, "Murder", Zone::Graveyard, db);
    let lethal = scenario.add_creature(P1, "Three Toughness", 1, 3).id();
    let sturdy = scenario.add_creature(P0, "Five Toughness", 1, 5).id();
    let dragon = scenario.add_real_card(P1, "Shivan Dragon", Zone::Battlefield, db);
    scenario.with_mana_pool(
        P0,
        pool(&[
            ManaType::Red,
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
        ]),
    );
    let mut runner = scenario.build();

    let outcome = runner.cast(draconic).pay_cost_with(&[murder]).resolve();

    // Reach-guard for X (independent of the die-exile rider): the toughness-5
    // creature was dealt exactly the exiled card's mana value.
    assert_eq!(
        outcome.state().objects[&sturdy].damage_marked,
        3,
        "X must equal the exiled card's mana value (3)"
    );
    assert_eq!(outcome.state().objects[&sturdy].zone, Zone::Battlefield);
    // The Dragon is not a legal recipient of "each non-Dragon creature".
    assert_eq!(outcome.state().objects[&dragon].damage_marked, 0);
    assert_eq!(outcome.state().objects[&dragon].zone, Zone::Battlefield);
    outcome.assert_zone(&[lethal], Zone::Exile);
    outcome.assert_zone(&[murder], Zone::Exile);
    outcome.assert_zone(&[draconic], Zone::Exile);
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
    assert!(outcome.state().stack.is_empty());
}

/// Real Gallifrey Falls // No More with a P1 creature of toughness 2, a P0
/// creature of toughness 2, a P0 creature of toughness 2 that No More targets
/// when fused, and a P1 creature of toughness 5.
struct GallifreyBoard {
    runner: GameRunner,
    card: ObjectId,
    lethal_opposing: ObjectId,
    lethal_own: ObjectId,
    sturdy: ObjectId,
    targeted: ObjectId,
    bounce: ObjectId,
}

fn gallifrey_board(mana: &[ManaType]) -> GallifreyBoard {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let card = scenario.add_real_card(P0, "Gallifrey Falls", Zone::Hand, db);
    let lethal_opposing = scenario.add_creature(P1, "Opposing Two", 1, 2).id();
    let lethal_own = scenario.add_creature(P0, "Own Two", 1, 2).id();
    let targeted = scenario.add_creature(P0, "Phase Out Two", 1, 2).id();
    let sturdy = scenario.add_creature(P1, "Sturdy Five", 1, 5).id();
    let bounce = scenario
        .add_spell_to_hand_from_oracle(P1, "Unsummon", true, UNSUMMON)
        .id();
    scenario.with_mana_pool(P0, pool(mana));
    let mut runner = scenario.build();
    engine::game::rehydrate_game_from_card_db(runner.state_mut(), db);
    assert_eq!(runner.state().objects[&card].name, "Gallifrey Falls");
    assert_eq!(
        runner.state().objects[&card]
            .back_face
            .as_ref()
            .map(|face| face.name.as_str()),
        Some("No More"),
        "the real database fixture must retain No More as the split half"
    );
    GallifreyBoard {
        runner,
        card,
        lethal_opposing,
        lethal_own,
        sturdy,
        targeted,
        bounce,
    }
}

/// CR 709.3a + CR 709.3b + CR 614.1a: cast as its LEFT half only, Gallifrey Falls
/// deals 4 damage to each creature and exiles the ones that die. Only the left
/// half's {4}{R}{R} is paid and no creature phases out (ruling: on the stack an
/// unfused split spell has only that half's characteristics).
#[test]
fn gallifrey_falls_left_half_exiles_lethal_creatures() {
    let mut board = gallifrey_board(&[
        ManaType::Red,
        ManaType::Red,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
    ]);

    let commit = board
        .runner
        .cast(board.card)
        .casting_variant_face(CastingVariant::Normal, CastingVariantFace::Left)
        .commit();
    let StackEntryKind::Spell {
        casting_variant,
        actual_mana_spent,
        ..
    } = &commit
        .state()
        .stack
        .last()
        .expect("the left half is on the stack")
        .kind
    else {
        panic!("expected the split card to be a spell stack entry");
    };
    assert_eq!(*casting_variant, CastingVariant::Normal);
    assert_eq!(
        *actual_mana_spent, 6,
        "only the left half's {{4}}{{R}}{{R}} is paid"
    );
    let outcome = commit.resolve();

    assert_eq!(
        outcome.state().objects[&board.sturdy].damage_marked,
        4,
        "reach-guard: the left half dealt 4 damage to the toughness-5 creature"
    );
    assert_eq!(
        outcome.state().objects[&board.sturdy].zone,
        Zone::Battlefield
    );
    outcome.assert_zone(
        &[board.lethal_opposing, board.lethal_own, board.targeted],
        Zone::Exile,
    );
    assert!(!outcome.state().objects[&board.sturdy].is_phased_out());
    assert_eq!(outcome.state().players[0].mana_pool.total(), 0);
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
}

/// CR 702.102a + CR 702.102c + CR 702.102d + CR 709.4d + CR 702.26b + CR 704.3 + CR 608.2c: cast FUSED, the left half
/// resolves first: every creature is dealt 4 damage and the rider installs; then
/// No More phases out the targeted creature, which is neither destroyed nor
/// exiled ("the targeted creatures will be dealt 4 damage first and then be
/// phased out, even if they had less than 4 toughness"). Untargeted lethal
/// creatures are exiled.
#[test]
fn fused_gallifrey_falls_deals_damage_then_phases_out_targeted_creature() {
    let mut board = gallifrey_board(&[
        ManaType::Red,
        ManaType::Red,
        ManaType::White,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
    ]);

    let commit = board
        .runner
        .cast(board.card)
        .casting_variant(CastingVariant::Fuse)
        .target_object(board.targeted)
        .commit();
    let selected = commit
        .selected_casting_variant()
        .expect("fuse is selected through CastingVariantChoice");
    assert_eq!(selected.variant, CastingVariant::Fuse);
    assert_eq!(
        selected.mana_cost.mana_value(),
        9,
        "CR 702.102c: {{4}}{{R}}{{R}} + {{2}}{{W}}"
    );
    let outcome = commit.resolve();

    let targeted = &outcome.state().objects[&board.targeted];
    assert_eq!(targeted.zone, Zone::Battlefield);
    assert!(targeted.is_phased_out(), "No More phased it out");
    assert_eq!(
        targeted.damage_marked, 4,
        "dealt 4 damage first, even with toughness 2"
    );
    // The untargeted creatures of toughness 2 are exiled by the rider that the
    // left half's chain installed, although No More's targets sit in the same
    // merged chain.
    outcome.assert_zone(&[board.lethal_opposing, board.lethal_own], Zone::Exile);
    assert_eq!(outcome.state().objects[&board.sturdy].damage_marked, 4);
    assert_eq!(outcome.state().players[0].mana_pool.total(), 0);
    assert!(matches!(
        outcome.final_waiting_for(),
        WaitingFor::Priority { .. }
    ));
    assert!(outcome.state().stack.is_empty());
}

/// CR 608.2b + CR 702.102d: an illegal right-half target neither stops the left
/// half with another legal target nor becomes a damage receipt.
#[test]
fn fused_gallifrey_falls_distinguishes_partial_and_total_target_loss() {
    let mana = [
        ManaType::Red,
        ManaType::Red,
        ManaType::White,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::Colorless,
    ];
    for keep_other in [true, false] {
        let mut board = gallifrey_board(&mana);
        let targets = if keep_other {
            vec![board.targeted, board.lethal_own]
        } else {
            vec![board.targeted]
        };
        let mut commit = board
            .runner
            .cast(board.card)
            .casting_variant(CastingVariant::Fuse)
            .target_objects(&targets)
            .commit();
        // No More can target only creatures we control. Respond with a printed
        // Unsummon from the opponent instead of mutating target legality.
        commit.act(GameAction::PassPriority).unwrap();
        let response = commit
            .cast(board.bounce)
            .target_object(board.targeted)
            .resolve();
        response.assert_zone(&[board.targeted], Zone::Hand);
        let out = commit.resolve();
        if keep_other {
            let mut events = response.events().to_vec();
            events.extend_from_slice(out.events());
            hit(&events, board.card, board.lethal_opposing, 4);
            assert!(out.state().objects[&board.lethal_own].is_phased_out());
            out.assert_zone(&[board.lethal_opposing], Zone::Exile);
        } else {
            out.assert_zone(
                &[board.lethal_opposing, board.lethal_own],
                Zone::Battlefield,
            );
            assert_eq!(out.state().objects[&board.lethal_opposing].damage_marked, 0);
        }
        rest(&board.runner);
    }
}

/// P1's half of the redirected-damage rows: real Gideon's Sacrifice in hand with
/// its {W}, and the permanents it shields.
struct RedirectBoard {
    runner: GameRunner,
    anger: ObjectId,
    sacrifice: ObjectId,
}

/// Cast Anger of the Gods as P0 and answer it as P1 with the real Gideon's
/// Sacrifice choosing `chosen`, through the production cast pipeline, then let the
/// whole stack resolve (the review's sequence for phase-rs/phase#11021).
fn anger_answered_by_gideons_sacrifice(board: &mut RedirectBoard, chosen: ObjectId) -> CastOutcome {
    let mut commit = board.runner.cast(board.anger).commit();
    commit
        .act(GameAction::PassPriority)
        .expect("P0 passes priority with Anger on the stack so P1 may respond");
    assert!(
        matches!(commit.state().waiting_for, WaitingFor::Priority { player } if player == P1),
        "P1 must hold priority to respond: {:?}",
        commit.state().waiting_for
    );
    let outcome = commit.cast(board.sacrifice).target_object(chosen).resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "the whole stack must finish resolving: {:?}",
        outcome.final_waiting_for()
    );
    assert!(outcome.state().stack.is_empty());
    outcome
}

/// F1 (phase-rs/phase#11021 review). CR 109.2 + CR 614.1 + CR 704.5i + CR 120.3c:
/// P0 casts Anger of the Gods and P1 responds with Gideon's Sacrifice choosing
/// Liliana of the Veil. The redirect makes Liliana a recipient of the damage, so
/// she is in the "dealt damage this way" set, but she was never a creature: at 0
/// loyalty she is put into the graveyard by the state-based action and the
/// "a creature ... would die" rider does not exile her. A creature of the same
/// cast that the shield does not cover is exiled (the rider is live).
#[test]
fn anger_of_the_gods_redirected_damage_does_not_exile_a_planeswalker() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    // P1 controls the shielded permanents: Bears (covered by the redirect) and the
    // planeswalker the redirect lands on.
    let shielded_bears = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let liliana = scenario.add_real_card(P1, "Liliana of the Veil", Zone::Battlefield, db);
    let sacrifice = scenario.add_real_card(P1, "Gideon's Sacrifice", Zone::Hand, db);
    // P0 controls a creature the shield does not cover.
    let exposed_bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let anger_card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut board = RedirectBoard {
        runner: scenario.build(),
        anger: anger_card,
        sacrifice,
    };
    // Reach-guard for the fixture: the real planeswalker starts at 3 loyalty (counters
    // and field), so Anger's redirected 3 damage is exactly lethal to her (CR 120.3c).
    let starting = &board.runner.state().objects[&liliana];
    assert_eq!(starting.loyalty, Some(3));
    assert_eq!(starting.counters.get(&CounterType::Loyalty), Some(&3));

    let outcome = anger_answered_by_gideons_sacrifice(&mut board, liliana);
    let dealt_to = |target: ObjectId| -> Vec<u32> {
        outcome
            .events()
            .iter()
            .filter_map(|event| match event {
                GameEvent::DamageDealt {
                    source_id,
                    target: TargetRef::Object(object),
                    amount,
                    ..
                } if *source_id == anger_card && *object == target => Some(*amount),
                _ => None,
            })
            .collect()
    };

    // Reach-guards, asserted before the discriminating outcome:
    // (a) the redirect fired and Liliana was dealt Anger's damage;
    assert_eq!(
        dealt_to(liliana),
        vec![3],
        "the redirect must deal Anger's 3 damage to Liliana"
    );
    // (b) the shield covered the Bears it protects: nothing dealt, nothing marked;
    assert!(dealt_to(shielded_bears).is_empty());
    let shielded = &outcome.state().objects[&shielded_bears];
    assert_eq!(shielded.zone, Zone::Battlefield);
    assert_eq!(shielded.damage_marked, 0);
    // (c) the rider is live: the creature the shield does not cover was dealt 3 and
    // exiled, so Liliana's destination below is the creature gate, not a missing
    // rider;
    assert_eq!(dealt_to(exposed_bears), vec![3]);
    assert_eq!(outcome.state().objects[&exposed_bears].zone, Zone::Exile);

    // CR 704.5i + CR 109.2: a planeswalker with 0 loyalty goes to the graveyard; the
    // rider names creatures only.
    assert_eq!(
        outcome.state().objects[&liliana].zone,
        Zone::Graveyard,
        "Liliana was never a creature, so the creature-only rider must not exile her"
    );
}

/// F1 sibling, the creature half of the type gate. Rulings for Annihilating Fire
/// and Pillar of Flame: a creature dealt damage "even if it wasn't the target
/// (because the damage was redirected somehow)" is exiled. CR 700.4 + CR 614.1a:
/// P1 shields two Grizzly Bears with Gideon's Sacrifice choosing Bears B; B takes
/// both 3-damage events (its own and the redirected one) and dies, and is exiled;
/// Bears A, whose damage was redirected away, is untouched. The creature conjunct
/// must not be inverted or swapped for another card type.
#[test]
fn anger_of_the_gods_exiles_a_creature_that_received_redirected_damage() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let redirected_away = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let recipient = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let sacrifice = scenario.add_real_card(P1, "Gideon's Sacrifice", Zone::Hand, db);
    let exposed_bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let anger_card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut board = RedirectBoard {
        runner: scenario.build(),
        anger: anger_card,
        sacrifice,
    };

    let outcome = anger_answered_by_gideons_sacrifice(&mut board, recipient);

    // Reach-guards: the redirect fired (the recipient was dealt both events, the
    // shielded Bears none) and the rider is live (the exposed Bears is exiled).
    let dealt_to = |target: ObjectId| -> Vec<u32> {
        outcome
            .events()
            .iter()
            .filter_map(|event| match event {
                GameEvent::DamageDealt {
                    source_id,
                    target: TargetRef::Object(object),
                    amount,
                    ..
                } if *source_id == anger_card && *object == target => Some(*amount),
                _ => None,
            })
            .collect()
    };
    assert_eq!(
        dealt_to(recipient),
        vec![3, 3],
        "the chosen Bears is dealt its own damage and the redirected damage"
    );
    assert!(dealt_to(redirected_away).is_empty());
    let away = &outcome.state().objects[&redirected_away];
    assert_eq!(away.zone, Zone::Battlefield);
    assert_eq!(away.damage_marked, 0);
    assert_eq!(outcome.state().objects[&exposed_bears].zone, Zone::Exile);

    assert_eq!(
        outcome.state().objects[&recipient].zone,
        Zone::Exile,
        "a creature that took redirected damage is still 'dealt damage this way'"
    );
}

/// F1 sibling on the single-target route (the eight "any target" faces share the
/// detector). CR 109.2 + CR 704.5i + CR 120.3c: Touch of the Void dealing 3 damage
/// to Liliana of the Veil (loyalty 3) leaves her in the graveyard, since she is not
/// "a creature"; a second Touch of the Void on a Grizzly Bears exiles it, which is
/// the positive reach-guard that the rider is live on this route. Touch of the Void
/// is built from its verbatim Oracle text (as Anger is).
#[test]
fn touch_of_the_void_on_a_planeswalker_does_not_exile_it() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let liliana = scenario.add_real_card(P1, "Liliana of the Veil", Zone::Battlefield, db);
    let bears = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let touch_of_the_void = |scenario: &mut GameScenario| {
        scenario
            .add_spell_to_hand(P0, "Touch of the Void", false)
            .with_mana_cost(cost(2, &[ManaCostShard::Red]))
            .from_oracle_text_with_keywords(&["Devoid"], TOUCH_OF_THE_VOID)
            .id()
    };
    let at_planeswalker = touch_of_the_void(&mut scenario);
    let at_creature = touch_of_the_void(&mut scenario);
    let touch_mana = [ManaType::Red, ManaType::Colorless, ManaType::Colorless];
    scenario.with_mana_pool(P0, pool(&touch_mana));
    let mut runner = scenario.build();

    let outcome = runner
        .cast(at_planeswalker)
        .target_object(liliana)
        .resolve();
    // Reach-guard: Liliana was dealt exactly her loyalty.
    assert!(
        outcome.events().iter().any(|event| matches!(
            event,
            GameEvent::DamageDealt {
                source_id,
                target: TargetRef::Object(target),
                amount: 3,
                ..
            } if *source_id == at_planeswalker && *target == liliana
        )),
        "Touch of the Void must deal 3 damage to Liliana"
    );
    assert_eq!(
        runner.state().objects[&liliana].zone,
        Zone::Graveyard,
        "Liliana was never a creature, so the creature-only rider must not exile her"
    );

    add_mana(&mut runner, &touch_mana);
    runner.cast(at_creature).target_object(bears).resolve();
    assert_eq!(
        runner.state().objects[&bears].zone,
        Zone::Exile,
        "reach-guard: the same rider exiles a creature it dealt lethal damage to"
    );
}

/// F1 timing (derived, not ruled): CR 614.1 + CR 613.1d + CR 700.4 + CR 109.2. A
/// replacement effect reads its noun when the event would happen, so a damaged
/// creature that is no longer a creature when it would die is not "a creature
/// ... would die". Anger of the Gods damages two Pillarfield Oxen (toughness 4,
/// both survive); Song of the Dryads makes one a Forest land, Suffering destroys
/// it and it goes to the graveyard, while Murder on the other (still a creature)
/// exiles it.
#[test]
fn anger_of_the_gods_rider_does_not_exile_a_damaged_creature_that_is_no_longer_a_creature() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let forested = scenario.add_real_card(P1, "Pillarfield Ox", Zone::Battlefield, db);
    let control = scenario.add_real_card(P1, "Pillarfield Ox", Zone::Battlefield, db);
    let song = scenario.add_real_card(P0, "Song of the Dryads", Zone::Hand, db);
    let suffering = scenario.add_real_card(P0, "Suffering", Zone::Hand, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&anger().mana));
    let anger_card = scenario
        .add_spell_to_hand(P0, "Anger of the Gods", false)
        .with_mana_cost(anger().mana_cost)
        .from_oracle_text(ANGER)
        .id();
    let mut runner = scenario.build();

    runner.cast(anger_card).resolve();
    for ox in [forested, control] {
        let object = &runner.state().objects[&ox];
        assert_eq!(object.zone, Zone::Battlefield);
        assert_eq!(
            object.damage_marked, 3,
            "reach-guard: Anger damaged {ox:?} without killing it"
        );
    }

    add_mana(
        &mut runner,
        &[ManaType::Green, ManaType::Colorless, ManaType::Colorless],
    );
    runner.cast(song).target_object(forested).resolve();
    {
        // Reach-guards, before the discriminating destroy: the Aura made it a
        // noncreature (layer-evaluated types), it is still damaged, and the rider
        // is installed on it.
        let object = &runner.state().objects[&forested];
        assert_eq!(object.zone, Zone::Battlefield);
        assert!(
            !object.card_types.core_types.contains(&CoreType::Creature),
            "Song of the Dryads must make the Ox a noncreature: {:?}",
            object.card_types
        );
        assert_eq!(object.damage_marked, 3);
        assert!(object
            .replacement_definitions
            .iter_all()
            .any(|def| def.event == ReplacementEvent::Moved));
    }

    add_mana(
        &mut runner,
        &[
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
        ],
    );
    runner
        .cast(suffering)
        .modal_back_face(false)
        .target_object(forested)
        .resolve();
    assert_eq!(
        runner.state().objects[&forested].zone,
        Zone::Graveyard,
        "an Ox that is no longer a creature is not 'a creature ... would die'"
    );

    add_mana(
        &mut runner,
        &[ManaType::Black, ManaType::Black, ManaType::Colorless],
    );
    runner.cast(murder).target_object(control).resolve();
    assert_eq!(
        runner.state().objects[&control].zone,
        Zone::Exile,
        "reach-guard: the rider is live and its creature conjunct passes for a creature"
    );
}

/// CR 614.9 + CR 616.1 + CR 608.2c: the part of Pillar of Flame's damage that Harm's Way
/// redirects is still Pillar's damage. When that redirected hit needs a replacement-order
/// choice (Torbran's +2 against a resolved "prevent the next 3"), the choice is asked, the
/// damage is delivered with the chosen order, and "dealt damage this way" binds to the
/// creature that actually took it.
#[test]
fn pillar_of_flame_redirected_damage_asks_its_replacement_order_and_binds_the_recipient() {
    let db = shared_card_db().expect("integration card fixture must load");
    for torbran_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let announced = scenario.add_creature(P0, "Announced Ox", 0, 5).id();
        let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
        let torbran =
            scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
        let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
        let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
        let pillar = scenario.add_real_card(P0, "Pillar of Flame", Zone::Hand, db);
        let kill = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
        scenario.with_mana_pool(
            P0,
            pool(&[
                ManaType::Red,
                ManaType::Colorless,
                ManaType::Black,
                ManaType::White,
            ]),
        );
        scenario.with_mana_pool(P1, pool(&[ManaType::White]));
        let mut runner = scenario.build();

        // P1's shield is already resolved when Pillar is cast.
        runner.act(GameAction::PassPriority).unwrap();
        runner
            .cast(salve)
            .target_object(redirected)
            .modes(&[1])
            .resolve();
        rest(&runner);

        let mut commit = runner.cast(pillar).target_object(announced).commit();
        let response = commit.cast(harms).target_object(redirected).resolve();
        assert!(matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&pillar)));
        commit
            .act(GameAction::ChooseDamageSource { source: pillar })
            .unwrap();
        // Reach-guard: the redirected hit stops on the affected player's order prompt
        // instead of silently dropping the damage.
        commit.resolve();
        let (first, second) = match &runner.state().waiting_for {
            WaitingFor::ReplacementChoice {
                player, candidates, ..
            } => {
                assert_eq!(*player, P1);
                assert_eq!(candidates.len(), 2);
                let t = candidates
                    .iter()
                    .position(|entry| entry.source_id == torbran)
                    .expect("Torbran is a candidate");
                (t, 1 - t)
            }
            other => panic!("expected P1's replacement order prompt, got {other:?}"),
        };
        let events = runner
            .act(GameAction::ChooseReplacement {
                index: if torbran_first { first } else { second },
            })
            .unwrap()
            .events;
        let expected = if torbran_first { 1 } else { 0 };
        let dealt: u32 = events
            .iter()
            .filter_map(|event| match event {
                GameEvent::DamageDealt {
                    source_id,
                    target: TargetRef::Object(id),
                    amount,
                    ..
                } if *source_id == pillar && *id == redirected => Some(*amount),
                _ => None,
            })
            .sum();
        assert_eq!(dealt, expected);
        assert_eq!(runner.state().objects[&redirected].damage_marked, expected);
        assert_eq!(runner.state().objects[&announced].damage_marked, 0);
        rest(&runner);
        destroy(
            &mut runner,
            kill,
            redirected,
            if torbran_first {
                Zone::Exile
            } else {
                Zone::Graveyard
            },
        );
    }
}

/// CR 614.9 + CR 616.1 + CR 608.2c + CR 119.9 + CR 702.15b: a capped redirect splits one
/// damage instruction into two portions (Harm's Way's next 2 of a 3-damage hit). Here it is the
/// hit's only replacement, so it applies without an order prompt: 2 goes to P1's Ox and 1 stays
/// on P0's. CR 120.4b + CR 120.4c: every part of the event finishes replacement before any part
/// is processed into its results, so the split's own damage order -- Torbran against the resolved
/// "prevent the next 3" -- is asked FIRST and the remainder is delivered only after it. The
/// remainder's lifelink share is deferred onto the split (CR 702.15b + CR 120.4c), so the
/// source's one life-gain event settles when that split is dealt, at the total damage dealt
/// (1 + 1 = 2), and its two "you gain twice that much life" replacements ask P0's order once.
/// One gain event is one Ajani's Pridemate trigger (CR 119.9).
///
/// Arithmetic: Goblin Guide is 2/2 with Shadowspear's +1/+1, so it is a 3-power lifelink source
/// and Soul's Fire deals 3. Harm's Way splits 2 to P1's Ox, leaving 1 on P0's. Torbran turns the
/// redirected 2 into 4; Healing Salve prevents 3, so 1 is dealt there. Total dealt by the Guide:
/// 1 + 1 = 2. Two Boon Reflections double the single 2-life gain twice: 2 -> 4 -> 8, so P0 goes
/// from 20 to 28.
#[test]
fn partial_redirect_settles_lifelink_once_when_the_remainder_pauses() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    // Real Goblin Guide (2/2) + Shadowspear: power 3 with lifelink, so the remainder's share is
    // deferred onto the split and settles with it (CR 702.15b + CR 120.4c).
    let source = scenario.add_real_card(P0, "Goblin Guide", Zone::Battlefield, db);
    let equipment = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let target = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    // Two copies of one life-gain doubler: two applicable GainLife replacements, so the combined
    // gain needs the affected player's order (CR 616.1).
    let boon_a = scenario.add_real_card(P0, "Boon Reflection", Zone::Battlefield, db);
    let boon_b = scenario.add_real_card(P0, "Boon Reflection", Zone::Battlefield, db);
    // CR 119.9: one life-gain event puts exactly one +1/+1 counter on this observer.
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let fire = scenario.add_real_card(P0, "Soul's Fire", Zone::Hand, db);
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2};
    // `activated_ability_index` would pick 0, so name the index explicitly.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: equipment,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. }
        ),
        "Equip must ask for its target, got {:?}",
        runner.state().waiting_for
    );
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(source)],
        })
        .expect("the Guide is a legal equip target");
    runner.advance_until_stack_empty();
    assert_eq!(
        runner.state().objects[&source].power,
        Some(3),
        "Shadowspear's +1/+1 on the Guide"
    );
    assert!(
        runner.state().objects[&source].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants the Guide lifelink"
    );
    add_mana(
        &mut runner,
        &[
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::White,
        ],
    );

    // P1's shield is already resolved on the redirect target when the damage starts.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(redirected)
        .modes(&[1])
        .resolve();
    rest(&runner);

    // P0: the 3/3 source deals 3 to P0's own Ox; Harm's Way, cast in response, redirects the
    // next 2 of that damage to P1's Ox.
    let mut commit = runner.cast(fire).target_objects(&[source, target]).commit();
    let response = commit.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&source)
        ),
        "Harm's Way must name the creature that deals the damage, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source })
        .unwrap();

    // The redirect is the hit's only replacement, so it applies unprompted: the 2-damage split
    // portion is queued and the remainder's own replacement is complete, but CR 120.4b + 120.4c
    // defer its results until the split has finished its replacement too. The split's own damage
    // order -- not a life-gain prompt -- is what stands now, and nothing is delivered yet.
    let outcome = commit.resolve();
    let mut events: Vec<GameEvent> = outcome.events().to_vec();
    assert_eq!(runner.state().objects[&target].damage_marked, 0);
    assert_eq!(
        runner.state().objects[&redirected].damage_marked,
        0,
        "the redirected portion waits for its own order; the remainder waits with it"
    );
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the split-off 2 must ask P1's damage order before any lifelink gain, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the redirect target's controller orders its replacements"
    );
    assert_eq!(candidates.len(), 2);
    let torbran_index = candidates
        .iter()
        .position(|entry| entry.source_id == torbran)
        .expect("Torbran is a candidate");
    assert!(
        candidates.iter().any(|entry| entry.source_id != torbran),
        "the resolved prevent shield must compete with Torbran, got {candidates:?}"
    );

    // Torbran first: 2 + 2 = 4, then "prevent the next 3" leaves 1 dealt to P1's Ox.
    let answer = runner
        .act(GameAction::ChooseReplacement {
            index: torbran_index,
        })
        .unwrap();
    events.extend(answer.events);
    assert_eq!(
        runner.state().objects[&redirected].damage_marked,
        1,
        "Torbran-first: 4 damage, 3 prevented, 1 dealt"
    );
    // CR 120.4b + CR 120.4c: with the split's replacement answered, the remainder's results are
    // now processed first (Phase C), before this split is dealt.
    assert_eq!(runner.state().objects[&target].damage_marked, 1);
    hit(&events, source, target, 1);

    // CR 702.15b + CR 120.4c: the remainder's 1 and this split's 1 are one damage event from one
    // source, so they cause ONE 2-life gain. Its two doublers ask P0's order exactly once.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the combined 2-life gain must pause on P0's replacements, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P0,
        "the gaining player orders the life-gain replacements"
    );
    assert_eq!(candidates.len(), 2);
    let boon_index = candidates
        .iter()
        .position(|entry| entry.source_id == boon_a)
        .expect("the first Boon Reflection is a candidate");
    assert!(
        candidates.iter().any(|entry| entry.source_id == boon_b),
        "the second Boon Reflection must compete, got {candidates:?}"
    );
    let answer = runner
        .act(GameAction::ChooseReplacement { index: boon_index })
        .unwrap();
    events.extend(answer.events);
    runner.advance_until_stack_empty();
    rest(&runner);

    // One 2-life gain, doubled twice: 2 -> 4 -> 8, so P0 gains 8.
    assert_eq!(runner.life(P0), 28);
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
        vec![8],
        "one source's one damage event causes one life-gain event"
    );
    // CR 119.9: that one gain event is one "whenever you gain life" trigger.
    assert_eq!(
        counters(&runner, pridemate, CounterType::Plus1Plus1),
        1,
        "Ajani's Pridemate must see exactly one life-gain event"
    );
    assert_eq!(runner.state().objects[&target].damage_marked, 1);
    assert_eq!(runner.state().objects[&redirected].damage_marked, 1);
    hit(&events, source, redirected, 1);
    assert_eq!(
        prevented(&events, redirected),
        3,
        "the shield spends its full 3 on the doubled damage"
    );
}

/// CR 614.9 + CR 616.1 + CR 608.2c: the recipient of a halted redirect portion is the event as
/// every applied redirect left it. Pillar of Flame hits P0's Ox; Harm's Way sends the next 2
/// damage to P0; Pariah sends P0's damage on to the enchanted 5/5. The portion that pauses on
/// Torbran vs Healing Salve must target the 5/5, not Harm's Way's intermediate recipient (P0).
#[test]
fn second_redirect_keeps_the_modified_recipient_when_it_pauses() {
    let db = shared_card_db().expect("integration card fixture must load");
    for torbran_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let ox = scenario.add_creature(P0, "Ox", 0, 6).id();
        let five = scenario.add_creature(P1, "Five", 5, 5).id();
        let torbran =
            scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
        let pariah = scenario.add_real_card(P0, "Pariah", Zone::Hand, db);
        let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
        let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
        let pillar = scenario.add_real_card(P0, "Pillar of Flame", Zone::Hand, db);
        let doom = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
        scenario.with_mana_pool(P1, pool(&[ManaType::White]));
        let mut runner = scenario.build();

        // (1) Pariah enchants P1's 5/5, so P0's damage is dealt there.
        add_mana(
            &mut runner,
            &[ManaType::Colorless, ManaType::Colorless, ManaType::White],
        );
        runner.cast(pariah).target_object(five).resolve();
        assert!(
            runner.state().objects[&five].attachments.contains(&pariah),
            "Pariah must resolve onto the 5/5"
        );
        rest(&runner);

        // (2) P1's shield is already resolved on the redirect target.
        runner.act(GameAction::PassPriority).unwrap();
        runner.cast(salve).target_object(five).modes(&[1]).resolve();
        rest(&runner);

        // (3) Pillar at the Ox; Harm's Way (to P0) in response names Pillar as its source.
        add_mana(&mut runner, &[ManaType::Red]);
        let mut commit = runner.cast(pillar).target_object(ox).commit();
        add_mana_to_state(commit.state_mut(), &[ManaType::White]);
        let response = commit.cast(harms).target_player(P0).resolve();
        assert!(
            matches!(response.final_waiting_for(),
                WaitingFor::DamageSourceChoice { player, options, .. }
                    if *player == P0 && options.contains(&pillar)),
            "Harm's Way must name Pillar, got {:?}",
            response.final_waiting_for()
        );
        commit
            .act(GameAction::ChooseDamageSource { source: pillar })
            .unwrap();
        commit.resolve();
        // The chain Ox -> (Harm's Way) P0 -> (Pariah) the 5/5 pauses on the 5/5's own
        // replacements (Torbran + Salve), not on P0.
        let (first, second) = match &runner.state().waiting_for {
            WaitingFor::ReplacementChoice {
                player, candidates, ..
            } => {
                assert_eq!(*player, P1);
                assert_eq!(candidates.len(), 2, "Torbran + Salve: {candidates:?}");
                let t = candidates
                    .iter()
                    .position(|entry| entry.source_id == torbran)
                    .expect("Torbran is a candidate");
                (t, 1 - t)
            }
            other => panic!("expected P1's replacement order prompt on the 5/5, got {other:?}"),
        };

        // (4) Torbran first: 2 + 2 = 4, Salve takes 3, 1 is dealt. Salve first: 2 prevented.
        let events = runner
            .act(GameAction::ChooseReplacement {
                index: if torbran_first { first } else { second },
            })
            .unwrap()
            .events;
        let expected = if torbran_first { 1 } else { 0 };
        assert_eq!(runner.state().objects[&five].damage_marked, expected);
        assert_eq!(
            runner.state().objects[&ox].damage_marked,
            0,
            "the redirected damage never stays on the Ox"
        );
        assert_eq!(prevented(&events, five), if torbran_first { 3 } else { 2 });
        if torbran_first {
            hit(&events, pillar, five, 1);
        }
        assert_eq!(runner.life(P0), 20);
        rest(&runner);

        // (5) The printed Pillar rider binds to the 5/5 only when it took damage.
        add_mana(&mut runner, &[ManaType::Colorless, ManaType::Black]);
        destroy(
            &mut runner,
            doom,
            five,
            if torbran_first {
                Zone::Exile
            } else {
                Zone::Graveyard
            },
        );
    }
}

/// CR 614.9 + CR 616.1 + CR 608.2c: two successive answered ordering prompts each split one
/// damage instruction. Red Sun's Zenith (X=6) hits P0's Ox while two Harm's Ways (P0's, each
/// naming the Zenith) and Furnace of Rath compete on that event. Answering the first prompt with
/// a Harm's Way redirects 2 of the 6 to one shielded creature and leaves 4 on the Ox; the 4 is
/// itself a material order, and answering that second prompt with the other Harm's Way redirects
/// another 2. Each redirected part lands on a creature with its own resolved Healing Salve, so
/// each split portion needs its own order (Furnace vs Salve) and is parked, not dealt inline.
/// Neither prompt belongs to a batch already awaiting a portion, so both answers park a
/// `ResumeDamageBatch` carrier under the instruction's single delivery owner. The batch delivers
/// its survivors only after every portion's replacements are answered (CR 120.4b), so the first
/// split's 1 is dealt together with the second split's, not at its own answer.
///
/// A save taken while the first parked split's order prompt stands must round-trip (CR 608.2c:
/// the parked batch is part of the resumable state), and the restored game must deal each split
/// exactly once, bind "a creature dealt damage this way" to the split recipient, and shuffle the
/// Zenith back. Reproducer for `normalize_damage_delivery_owners` rejecting the two parked
/// batches with "unrelated parked damage batches share an owner" on restore.
#[test]
fn red_suns_zenith_two_redirect_answers_save_restore_and_settle_once() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 10).id();
    let split_a = scenario.add_creature(P0, "Split A", 0, 5).id();
    let split_b = scenario.add_creature(P1, "Split B", 0, 5).id();
    let furnace = scenario.add_real_card(P0, "Furnace of Rath", Zone::Battlefield, db);
    let harms_a = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let harms_b = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let salve_a = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let salve_b = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let doom = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
    // `Red Sun's Zenith` is not in the integration card fixture; build it from its verbatim
    // printed text and printed {X}{R} cost, as `red_suns_zenith_zero_positive_and_illegal_target`
    // does.
    let zenith = scenario
        .add_spell_to_hand(P0, "Red Sun's Zenith", false)
        .with_mana_cost(cost(0, &[ManaCostShard::X, ManaCostShard::Red]))
        .from_oracle_text(RED_SUN)
        .id();
    scenario.with_mana_pool(
        P0,
        pool(&[
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::White,
            ManaType::White,
        ]),
    );
    scenario.with_mana_pool(P1, pool(&[ManaType::White, ManaType::White]));
    let mut runner = scenario.build();

    // Both future split recipients are already shielded, so a redirected part has a material
    // order (Furnace vs Salve) and must be parked for its own prompt instead of dealt inline.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve_a)
        .target_object(split_a)
        .modes(&[1])
        .resolve();
    rest(&runner);
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve_b)
        .target_object(split_b)
        .modes(&[1])
        .resolve();
    rest(&runner);

    // Zenith (X=6) at P0's own Ox; both Harm's Ways name it, each redirecting its next 2.
    let mut commit = runner.cast(zenith).x(6).target_object(announced).commit();
    let response = commit.cast(harms_a).target_object(split_a).resolve();
    assert!(
        matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&zenith)),
        "the first Harm's Way must name Red Sun's Zenith, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source: zenith })
        .unwrap();
    let response = commit.cast(harms_b).target_object(split_b).resolve();
    assert!(
        matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&zenith)),
        "the second Harm's Way must name Red Sun's Zenith, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source: zenith })
        .unwrap();
    commit.resolve();

    // Prompt 1: the Ox's 6 orders Furnace against both shields. A Harm's Way first redirects 2.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the first order prompt on the Ox, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0, "the Ox's controller orders its replacements");
    assert_eq!(
        candidates.len(),
        3,
        "Furnace + two Harm's Ways: {candidates:?}"
    );
    let harms_index = candidates
        .iter()
        .position(|entry| entry.source_id != furnace)
        .expect("a Harm's Way is a candidate");
    runner
        .act(GameAction::ChooseReplacement { index: harms_index })
        .unwrap();

    // Prompt 2: the 4 left on the Ox is a fresh material order (Furnace vs the other shield).
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the second order prompt on the Ox's remainder, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0);
    assert_eq!(
        candidates.len(),
        2,
        "Furnace + the remaining Harm's Way: {candidates:?}"
    );
    let harms_index = candidates
        .iter()
        .position(|entry| entry.source_id != furnace)
        .expect("the remaining Harm's Way is a candidate");
    runner
        .act(GameAction::ChooseReplacement { index: harms_index })
        .unwrap();

    // Prompt 3: the split parked by the second answer now orders Furnace against its Salve. Both
    // answered splits are parked here, so this state must survive persistence.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected a parked split's order prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        candidates.len(),
        2,
        "Furnace + Salve on the split: {candidates:?}"
    );
    let first_split = if player == P0 { split_a } else { split_b };
    let second_split = if first_split == split_a {
        split_b
    } else {
        split_a
    };
    let saved = save(runner.state());
    let mut runner = restore(saved);
    let WaitingFor::ReplacementChoice {
        player: restored,
        candidates,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the restored runner must still ask the split's order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(restored, player, "the same player still orders the split");
    assert_eq!(
        candidates.len(),
        2,
        "Furnace + Salve after restore: {candidates:?}"
    );
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace is a candidate");
    let mut events = runner
        .act(GameAction::ChooseReplacement {
            index: furnace_index,
        })
        .unwrap()
        .events;
    // CR 120.4b: the batch delivers every survivor at once, after the last portion's
    // replacements are answered, so the first split is not dealt yet even though its own order
    // was just answered.
    assert_eq!(
        runner.state().objects[&first_split].damage_marked,
        0,
        "the batch has not delivered while the other split still waits: {events:?}"
    );
    assert!(
        !events.iter().any(|event| matches!(event,
            GameEvent::DamageDealt { target: TargetRef::Object(id), .. } if *id == first_split
        )),
        "no damage event for the first split before the batch finishes: {events:?}"
    );

    // Prompt 4: the other parked split's own order; answering it lets the batch deliver both.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the other parked split's order prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, if second_split == split_a { P0 } else { P1 });
    assert_eq!(
        candidates.len(),
        2,
        "Furnace + Salve on the other split: {candidates:?}"
    );
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: furnace_index,
            })
            .unwrap()
            .events,
    );
    rest(&runner);
    // Every portion's replacements are answered, so the batch delivers both survivors. Furnace
    // first on each: 2 -> 4, its Salve prevents 3, 1 is dealt once.
    for split in [first_split, second_split] {
        assert_eq!(runner.state().objects[&split].damage_marked, 1);
        assert_eq!(prevented(&events, split), 3);
        hit(&events, zenith, split, 1);
    }

    // The Ox kept what the two capped redirects left (2), doubled by Furnace; neither split is
    // dealt twice, and nothing touched life totals.
    assert_eq!(runner.state().objects[&announced].damage_marked, 4);
    let mut split_damage: Vec<u32> = [split_a, split_b]
        .iter()
        .map(|id| runner.state().objects[id].damage_marked)
        .collect();
    split_damage.sort_unstable();
    assert_eq!(split_damage, vec![1, 1], "each split portion is dealt once");
    assert_eq!(runner.life(P0), 20);
    assert_eq!(runner.life(P1), 20);
    assert_eq!(
        runner.state().objects[&zenith].zone,
        Zone::Library,
        "the Zenith shuffles itself back"
    );

    // The restored split leg is "a creature dealt damage this way": destroying it exiles it, and
    // the other split recipient (Graveyard-eligible) stays on the battlefield untouched.
    assert_eq!(
        runner.state().objects[&second_split].zone,
        Zone::Battlefield
    );
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Black]);
    destroy(&mut runner, doom, second_split, Zone::Exile);
}

/// CR 614.9 + CR 120.4b + CR 120.4c: an answered redirect's split and the answered leg's
/// surviving remainder are parts of one damage event, so neither is dealt while any part still
/// has a replacement choice outstanding.
///
/// Red Sun's Zenith (X=3) hits P0's own Ox under P0's Furnace of Rath. P0's Harm's Way names the
/// Zenith and redirects 2 to P1's Ox, which a resolved Healing Salve shields. Answering the first
/// order with Harm's Way leaves a remainder 1 that Furnace doubles to 2; the redirected 2 still
/// orders Furnace against Salve. At that prompt the announced Ox must show no damage — both
/// portions settle only after the answer (Furnace first: the split 2 becomes 4, Salve prevents 3,
/// 1 is dealt).
#[test]
fn red_suns_zenith_answered_redirect_settles_split_and_remainder_together() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 10).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let furnace = scenario.add_real_card(P0, "Furnace of Rath", Zone::Battlefield, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let zenith = scenario
        .add_spell_to_hand(P0, "Red Sun's Zenith", false)
        .with_mana_cost(cost(0, &[ManaCostShard::X, ManaCostShard::Red]))
        .from_oracle_text(RED_SUN)
        .id();
    scenario.with_mana_pool(
        P0,
        pool(&[
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::White,
        ]),
    );
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();

    // P1's shield is already resolved on the future redirect recipient.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(redirected)
        .modes(&[1])
        .resolve();
    rest(&runner);

    // Zenith (X=3) at P0's own Ox; Harm's Way names it and redirects its next 2.
    let mut commit = runner.cast(zenith).x(3).target_object(announced).commit();
    let response = commit.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&zenith)
        ),
        "Harm's Way must name Red Sun's Zenith, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source: zenith })
        .unwrap();
    commit.resolve();

    // Prompt 1: the Ox's 3 orders Furnace against Harm's Way. Harm's Way first redirects 2 and
    // leaves 1, which Furnace doubles to 2.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the Ox's order prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0, "the Ox's controller orders its replacements");
    assert_eq!(candidates.len(), 2, "Furnace + Harm's Way: {candidates:?}");
    let harms_index = candidates
        .iter()
        .position(|entry| entry.source_id != furnace)
        .expect("Harm's Way is a candidate");
    let mut events = runner
        .act(GameAction::ChooseReplacement { index: harms_index })
        .unwrap()
        .events;

    // Prompt 2: the redirected 2 orders Furnace against its Salve. The remainder belongs to the
    // same damage event, so it must not be dealt while this choice is outstanding.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the redirected split's order prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the redirect target's controller orders its replacements"
    );
    assert_eq!(candidates.len(), 2, "Furnace + Salve: {candidates:?}");
    assert_eq!(
        runner.state().objects[&announced].damage_marked,
        0,
        "the answered leg's remainder waits for the split's replacement: {events:?}"
    );
    assert_eq!(
        runner.state().objects[&redirected].damage_marked,
        0,
        "the redirected split waits for its own replacement"
    );
    assert!(
        !events.iter().any(|event| matches!(event,
            GameEvent::DamageDealt { target: TargetRef::Object(id), .. } if *id == announced
        )),
        "no damage event for the Ox before the split's choice: {events:?}"
    );

    // Furnace first: 2 -> 4, Salve prevents 3, 1 is dealt. Both portions settle after this.
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: furnace_index,
            })
            .unwrap()
            .events,
    );
    rest(&runner);
    assert_eq!(runner.state().objects[&announced].damage_marked, 2);
    assert_eq!(runner.state().objects[&redirected].damage_marked, 1);
    assert_eq!(prevented(&events, redirected), 3);
    hit(&events, zenith, announced, 2);
    hit(&events, zenith, redirected, 1);
}

/// CR 614.9 + CR 616.1 + CR 608.2c + CR 614.7a: Draconic Intervention's X damage to each
/// non-Dragon is a `DamageAll` batch; Harm's Way splits the first P0 recipient's 3 into 2 to
/// P1's Dragon and 1 left behind. The `Applied` arm must run the split so the Dragon still
/// orders Torbran against Salve and the "dealt damage this way" rider binds to it.
#[test]
fn draconic_intervention_split_redirect_asks_order_and_binds_rider() {
    let db = shared_card_db().expect("integration card fixture must load");
    for torbran_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let torbran =
            scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
        let a = scenario.add_creature(P0, "Zero Five A", 0, 5).id();
        let b = scenario.add_creature(P0, "Zero Five B", 0, 5).id();
        let dragon = scenario.add_real_card(P1, "Shivan Dragon", Zone::Battlefield, db);
        let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
        let draconic = scenario.add_real_card(P0, "Draconic Intervention", Zone::Hand, db);
        let murder = scenario.add_real_card(P0, "Murder", Zone::Graveyard, db);
        let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
        let doom = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
        scenario.with_mana_pool(P1, pool(&[ManaType::White]));
        let mut runner = scenario.build();

        // P1's shield is already resolved on the Dragon.
        runner.act(GameAction::PassPriority).unwrap();
        runner
            .cast(salve)
            .target_object(dragon)
            .modes(&[1])
            .resolve();
        rest(&runner);

        add_mana(
            &mut runner,
            &[
                ManaType::Colorless,
                ManaType::Colorless,
                ManaType::Red,
                ManaType::Red,
            ],
        );
        let mut commit = runner.cast(draconic).pay_cost_with(&[murder]).commit();
        add_mana_to_state(commit.state_mut(), &[ManaType::White]);
        let response = commit.cast(harms).target_object(dragon).resolve();
        assert!(
            matches!(response.final_waiting_for(),
                WaitingFor::DamageSourceChoice { player, options, .. }
                    if *player == P0 && options.contains(&draconic)),
            "Harm's Way must name Draconic Intervention, got {:?}",
            response.final_waiting_for()
        );
        commit
            .act(GameAction::ChooseDamageSource { source: draconic })
            .unwrap();
        commit.resolve();
        let (first, second) = match &runner.state().waiting_for {
            WaitingFor::ReplacementChoice {
                player, candidates, ..
            } => {
                assert_eq!(*player, P1);
                assert_eq!(candidates.len(), 2, "Torbran + Salve: {candidates:?}");
                let t = candidates
                    .iter()
                    .position(|entry| entry.source_id == torbran)
                    .expect("Torbran is a candidate");
                (t, 1 - t)
            }
            other => panic!("expected P1's order prompt on the Dragon, got {other:?}"),
        };

        // CR 120.4b + CR 120.4c: every part of the batch's damage event finishes replacement
        // before any part is processed into results. The Dragon's own order is outstanding, so
        // neither the redirected split nor the damaged non-Dragon whose 3 became its 1
        // remainder may carry damage yet.
        for id in [torbran, a, b] {
            assert_eq!(
                runner.state().objects[&id].damage_marked,
                0,
                "a non-Dragon takes no damage while the split's order is pending: {id:?}"
            );
        }
        assert_eq!(
            runner.state().objects[&dragon].damage_marked,
            0,
            "the redirected split waits for its own replacement"
        );

        // Torbran first: 2 + 2 = 4, Salve takes 3, 1 marked. Salve first: 2 prevented.
        let events = runner
            .act(GameAction::ChooseReplacement {
                index: if torbran_first { first } else { second },
            })
            .unwrap()
            .events;
        assert_eq!(
            runner.state().objects[&dragon].damage_marked,
            if torbran_first { 1 } else { 0 }
        );
        assert_eq!(
            prevented(&events, dragon),
            if torbran_first { 3 } else { 2 }
        );
        // The remainder recipient is battlefield-order dependent: one non-Dragon keeps 1, the
        // other two take the full 3.
        let mut marked: Vec<u32> = [torbran, a, b]
            .iter()
            .map(|id| runner.state().objects[id].damage_marked)
            .collect();
        marked.sort_unstable();
        assert_eq!(marked, vec![1, 3, 3], "P0's three non-Dragons");
        for id in [torbran, a, b] {
            assert_eq!(
                runner.state().objects[&id].zone,
                Zone::Battlefield,
                "the non-Dragons survive"
            );
        }
        assert_eq!(runner.life(P0), 20);
        assert_eq!(runner.state().objects[&draconic].zone, Zone::Exile);
        assert_eq!(runner.state().objects[&murder].zone, Zone::Exile);
        rest(&runner);

        // The Dragon took redirected damage this way iff it was marked.
        add_mana(&mut runner, &[ManaType::Colorless, ManaType::Black]);
        destroy(
            &mut runner,
            doom,
            dragon,
            if torbran_first {
                Zone::Exile
            } else {
                Zone::Graveyard
            },
        );
    }
}

/// CR 608.2c + CR 616.1: a continuation node's deliveries before its split batch parks are the
/// instruction's receipts, not the batch's. Draconic Intervention's first recipient (P1's
/// creature) stops on Torbran vs Healing Salve BEFORE delivery, so the remaining P0 creature
/// resumes as its own continuation node. Harm's Way is that creature's only replacement: its 2
/// redirected damage stops on the Dragon's Torbran vs Salve order before any delivery, and CR
/// 120.4b + CR 120.4c deliver the remainder's 1 only after that order is answered. The parked
/// split batch must not drop the continuation node's receipt: the
/// "creature dealt damage this way" rider binds the remainder creature as well as the redirect
/// recipient, so Doom Blade exiles both.
#[test]
fn second_pause_split_keeps_damaged_creature_in_exile_rider() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    // Battlefield order is recipient order: the P1 creature pauses first, so the P0
    // remainder created below resumes as a continuation node of the same DamageAll.
    let first = scenario.add_creature(P1, "First Recipient", 0, 7).id();
    let remainder = scenario.add_creature(P0, "Remainder", 0, 5).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let dragon = scenario.add_real_card(P1, "Shivan Dragon", Zone::Battlefield, db);
    let salve_first = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let salve_dragon = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let draconic = scenario.add_real_card(P0, "Draconic Intervention", Zone::Hand, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Graveyard, db);
    let doom_a = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
    let doom_b = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
    scenario.with_mana_pool(P1, pool(&[ManaType::White, ManaType::White]));
    let mut runner = scenario.build();

    // Both future order stops carry a resolved shield.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve_first)
        .target_object(first)
        .modes(&[1])
        .resolve();
    rest(&runner);
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve_dragon)
        .target_object(dragon)
        .modes(&[1])
        .resolve();
    rest(&runner);

    add_mana(
        &mut runner,
        &[
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Red,
            ManaType::Red,
        ],
    );
    let mut commit = runner.cast(draconic).pay_cost_with(&[murder]).commit();
    add_mana_to_state(commit.state_mut(), &[ManaType::White]);
    let response = commit.cast(harms).target_object(dragon).resolve();
    assert!(
        matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&draconic)),
        "Harm's Way must name Draconic Intervention, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source: draconic })
        .unwrap();

    let torbran_index = |runner: &GameRunner| match &runner.state().waiting_for {
        WaitingFor::ReplacementChoice {
            player, candidates, ..
        } => {
            assert_eq!(
                *player, P1,
                "the damaged permanent's controller orders its replacements"
            );
            assert_eq!(candidates.len(), 2, "Torbran + Salve: {candidates:?}");
            candidates
                .iter()
                .position(|entry| entry.source_id == torbran)
                .expect("Torbran is a candidate")
        }
        other => panic!("expected a replacement order, got {other:?}"),
    };

    // Prompt 1: the first recipient orders Torbran against its shield before any delivery.
    commit.resolve();
    let index = torbran_index(&runner);
    runner.act(GameAction::ChooseReplacement { index }).unwrap();

    // The first recipient's delivery completed. The remainder's own redirect split is parked
    // before any delivery, so CR 120.4b + CR 120.4c leave its 1 unapplied: the Dragon is also
    // still undamaged, so prompt 2 is the parked split's own order, not a first-recipient pause.
    assert_eq!(
        runner.state().objects[&first].damage_marked,
        2,
        "reach-guard: the batch delivered, 5 damage with the shield preventing 3"
    );
    assert_eq!(
        runner.state().objects[&remainder].damage_marked,
        0,
        "the remainder's 1 waits until the parked split's order is answered"
    );
    assert_eq!(
        runner.state().objects[&dragon].damage_marked,
        0,
        "reach-guard: the redirected 2 waits for its own order"
    );

    // Prompt 2: the redirected 2 stops on the Dragon's own Torbran vs Salve order. A dropped
    // continuation receipt never loses this prompt; it only drops the remainder creature from
    // the rider below.
    let index = torbran_index(&runner);
    runner.act(GameAction::ChooseReplacement { index }).unwrap();

    // CR 120.4b + CR 120.4c: with the parked split's replacement answered, the remainder's
    // results are processed before the split itself is dealt.
    assert_eq!(
        runner.state().objects[&remainder].damage_marked,
        1,
        "reach-guard: the remainder's 1 is applied once the split's order is answered"
    );
    rest(&runner);

    assert_eq!(
        runner.state().objects[&first].damage_marked,
        2,
        "Torbran-first: 5 damage, the shield prevents 3"
    );
    assert_eq!(
        runner.state().objects[&remainder].damage_marked,
        1,
        "the remainder keeps the 1 the split's answer released"
    );
    assert_eq!(
        runner.state().objects[&dragon].damage_marked,
        1,
        "reach-guard: the redirected 2 became 4, the shield prevented 3"
    );

    add_mana(
        &mut runner,
        &[
            ManaType::Colorless,
            ManaType::Black,
            ManaType::Colorless,
            ManaType::Black,
        ],
    );
    destroy(&mut runner, doom_a, remainder, Zone::Exile);
    destroy(&mut runner, doom_b, dragon, Zone::Exile);
}

/// CR 614.9 + CR 616.1 + CR 608.2c: the answer path's split. Pillar's 2 damage to O is a plain
/// prevention/order choice (Furnace of Rath vs Harm's Way) with no awaiting batch; answering
/// Harm's Way sends the 2 to B and parks the split where B still orders Furnace vs Salve. A
/// dropped split never raises the second prompt; a misbound rider sends the marked B to the
/// wrong zone.
#[test]
fn answered_redirect_split_still_asks_its_order() {
    let db = shared_card_db().expect("integration card fixture must load");
    for furnace_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let furnace = scenario.add_real_card(P0, "Furnace of Rath", Zone::Battlefield, db);
        let o = scenario.add_creature(P0, "O", 0, 5).id();
        let b = scenario.add_creature(P1, "B", 5, 5).id();
        let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
        let pillar = scenario.add_real_card(P0, "Pillar of Flame", Zone::Hand, db);
        let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
        let doom = scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db);
        scenario.with_mana_pool(P1, pool(&[ManaType::White]));
        let mut runner = scenario.build();

        runner.act(GameAction::PassPriority).unwrap();
        runner.cast(salve).target_object(b).modes(&[1]).resolve();
        rest(&runner);

        add_mana(&mut runner, &[ManaType::Red]);
        let mut commit = runner.cast(pillar).target_object(o).commit();
        add_mana_to_state(commit.state_mut(), &[ManaType::White]);
        let response = commit.cast(harms).target_object(b).resolve();
        assert!(
            matches!(response.final_waiting_for(),
                WaitingFor::DamageSourceChoice { player, options, .. }
                    if *player == P0 && options.contains(&pillar)),
            "Harm's Way must name Pillar, got {:?}",
            response.final_waiting_for()
        );
        commit
            .act(GameAction::ChooseDamageSource { source: pillar })
            .unwrap();
        commit.resolve();

        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = &runner.state().waiting_for
        else {
            panic!(
                "expected P0's order prompt on O, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(*player, P0);
        assert_eq!(candidates.len(), 2, "Furnace + Harm's Way: {candidates:?}");
        let harms_index = candidates
            .iter()
            .position(|entry| entry.source_id != furnace)
            .expect("Harm's Way competes with Furnace");
        runner
            .act(GameAction::ChooseReplacement { index: harms_index })
            .unwrap();

        // The answered redirect split parks where B orders Furnace vs Salve.
        let (furnace_index, salve_index) = match &runner.state().waiting_for {
            WaitingFor::ReplacementChoice {
                player, candidates, ..
            } => {
                assert_eq!(*player, P1, "the redirect target's controller orders");
                assert_eq!(candidates.len(), 2, "Furnace + Salve: {candidates:?}");
                let f = candidates
                    .iter()
                    .position(|entry| entry.source_id == furnace)
                    .expect("Furnace is a candidate");
                (f, 1 - f)
            }
            other => panic!("expected P1's order prompt on B, got {other:?}"),
        };
        let events = runner
            .act(GameAction::ChooseReplacement {
                index: if furnace_first {
                    furnace_index
                } else {
                    salve_index
                },
            })
            .unwrap()
            .events;
        assert_eq!(runner.state().objects[&o].damage_marked, 0);
        assert_eq!(
            runner.state().objects[&b].damage_marked,
            if furnace_first { 1 } else { 0 }
        );
        assert_eq!(prevented(&events, b), if furnace_first { 3 } else { 2 });
        assert_eq!(runner.life(P0), 20);
        rest(&runner);

        add_mana(&mut runner, &[ManaType::Colorless, ManaType::Black]);
        destroy(
            &mut runner,
            doom,
            b,
            if furnace_first {
                Zone::Exile
            } else {
                Zone::Graveyard
            },
        );
    }
}

/// CR 608.2c + CR 614.9 + CR 616.1e: Draconic Intervention's `DamageAll` pauses on the first
/// non-Dragon's Furnace of Rath vs Harm's Way order, and answering Harm's Way sends that
/// recipient's 2 damage to a shielded Dragon. The split carrier settles before the instruction's
/// stashed remainder, so the remainder's continuation — the one that finishes the whole
/// instruction — publishes the single `DamageAll` completion, after the last delivery. A carrier
/// that publishes too reports the same instruction twice, the first time before the remaining
/// creatures were dealt damage.
#[test]
fn answered_redirect_split_publishes_one_damage_all_completion() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let furnace = scenario.add_real_card(P0, "Furnace of Rath", Zone::Battlefield, db);
    // Battlefield order makes this the first recipient, so its order prompt opens the split.
    let first = scenario.add_creature(P0, "Zero Nine A", 0, 9).id();
    let other = scenario.add_creature(P0, "Zero Nine B", 0, 9).id();
    let dragon = scenario.add_real_card(P1, "Shivan Dragon", Zone::Battlefield, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let draconic = scenario.add_real_card(P0, "Draconic Intervention", Zone::Hand, db);
    // Doom Blade is an instant with mana value 2 ({1}{B}), so X = 2: Harm's Way redirects the
    // first recipient's whole hit and the remaining creature takes 2.
    let doom = scenario.add_real_card(P0, "Doom Blade", Zone::Graveyard, db);
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();

    // P1's shield is already resolved on the Dragon.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(dragon)
        .modes(&[1])
        .resolve();
    rest(&runner);

    add_mana(
        &mut runner,
        &[
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::Red,
            ManaType::Red,
        ],
    );
    let mut commit = runner.cast(draconic).pay_cost_with(&[doom]).commit();
    add_mana_to_state(commit.state_mut(), &[ManaType::White]);
    let response = commit.cast(harms).target_object(dragon).resolve();
    assert!(
        matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&draconic)),
        "Harm's Way must name Draconic Intervention, got {:?}",
        response.final_waiting_for()
    );
    // Every action this resolution takes, from the source choice through the Dragon's answer.
    let mut events = commit
        .act(GameAction::ChooseDamageSource { source: draconic })
        .unwrap()
        .events;
    events.extend(commit.resolve().events().to_vec());

    // Prompt 1: the first recipient orders Furnace against Harm's Way. Harm's Way first
    // redirects the whole 2 onto the Dragon, so the stashed remainder holds only the other
    // creature.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected P0's order prompt on the first recipient, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P0);
    assert_eq!(candidates.len(), 2, "Furnace + Harm's Way: {candidates:?}");
    let harms_index = candidates
        .iter()
        .position(|entry| entry.source_id != furnace)
        .expect("Harm's Way competes with Furnace");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: harms_index })
            .unwrap()
            .events,
    );

    // Prompt 2: the parked split orders Furnace against the Dragon's Salve. The remaining
    // creature has not been dealt damage yet, so this answer carries the instruction's last
    // delivery and its completion.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected P1's order prompt on the Dragon, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P1);
    assert_eq!(candidates.len(), 2, "Furnace + Salve: {candidates:?}");
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: furnace_index,
            })
            .unwrap()
            .events,
    );
    rest(&runner);

    assert_eq!(
        runner.state().objects[&first].damage_marked,
        0,
        "Harm's Way first: the whole 2 is redirected"
    );
    assert_eq!(
        runner.state().objects[&other].damage_marked,
        4,
        "reach-guard: the remaining recipient takes its doubled 2 after the split"
    );
    assert_eq!(
        runner.state().objects[&dragon].damage_marked,
        1,
        "Furnace first on the split: 4 dealt, the Salve prevents 3"
    );

    let completions: Vec<usize> = events
        .iter()
        .enumerate()
        .filter_map(|(index, event)| match event {
            GameEvent::EffectResolved {
                kind: EffectKind::DamageAll,
                ..
            } => Some(index),
            _ => None,
        })
        .collect();
    assert_eq!(
        completions.len(),
        1,
        "one DamageAll completion per instruction; got events = {events:#?}"
    );
    let last_delivery = events
        .iter()
        .rposition(|event| matches!(event, GameEvent::DamageDealt { .. }))
        .expect("the instruction dealt damage");
    assert!(
        completions[0] > last_delivery,
        "the completion follows the last delivery; got events = {events:#?}"
    );
}

/// CR 614.9 + CR 616.1 + CR 120.3: Flame Rift's `DamageEachPlayer` loop must drain a capped
/// redirect a player's portion split off. Harm's Way sends 2 of P1's 4 to B, where two resolved
/// Salves make an order prompt; the loop's `Applied` arm must run the split batch instead of
/// dropping it with the batch ledger.
#[test]
fn flame_rift_split_redirect_drains_on_the_each_player_loop() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let flame_rift = scenario.add_real_card(P0, "Flame Rift", Zone::Hand, db);
    let b = scenario.add_creature(P1, "B", 5, 5).id();
    let salve_a = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let salve_b = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    scenario.with_mana_pool(P0, pool(&[ManaType::Red, ManaType::Colorless]));
    scenario.with_mana_pool(
        P1,
        pool(&[ManaType::White, ManaType::White, ManaType::White]),
    );
    let mut runner = scenario.build();

    // (1) Both shields resolve on B before Flame Rift: distinct sources, so the later order
    // prompt has two candidates.
    runner.act(GameAction::PassPriority).unwrap();
    runner.cast(salve_a).target_object(b).modes(&[1]).resolve();
    rest(&runner);
    runner.act(GameAction::PassPriority).unwrap();
    runner.cast(salve_b).target_object(b).modes(&[1]).resolve();
    rest(&runner);

    // (2) Flame Rift, with Harm's Way in response (P1 redirects its own 4's next 2 to B).
    let mut commit = runner.cast(flame_rift).commit();
    commit
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    let response = commit.cast(harms).target_object(b).resolve();
    assert!(
        matches!(response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P1 && options.contains(&flame_rift)),
        "Harm's Way must name Flame Rift, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source: flame_rift })
        .unwrap();
    commit.resolve();

    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected B's two-shield order prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P1, "B's controller orders its shields");
    assert_eq!(
        candidates.len(),
        2,
        "the two resolved Salves must compete: {candidates:?}"
    );
    // CR 608.2h: both players' amounts were fixed when Flame Rift resolved. CR 120.4b +
    // CR 120.4c: P1's whole leg finishes replacement before any of it is processed into
    // its life loss, so only P0's settled leg has changed life at this prompt.
    assert_eq!(runner.life(P0), 16);
    assert_eq!(
        runner.life(P1),
        20,
        "P1's leg must not lose life while the redirected split's order is pending"
    );

    // (3) Either shield absorbs the redirected 2; the other keeps its full 3.
    let events = runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap()
        .events;
    assert_eq!(
        runner.life(P1),
        18,
        "the answered split releases P1's remaining 2"
    );
    assert_eq!(runner.state().objects[&b].damage_marked, 0);
    assert_eq!(prevented(&events, b), 2);
    // CR 615 + CR 611.2a: a creature-targeted "prevent the next N" is RECIPIENT-scoped, so each
    // resolved Salve lives in B's own `replacement_definitions`, not in the floating
    // `pending_damage_replacements` registry (play-scoped delays do not exist on either object).
    let mut remaining: Vec<u32> = runner.state().objects[&b]
        .replacement_definitions
        .iter_all()
        .filter_map(|shield| match &shield.shield_kind {
            ShieldKind::Prevention {
                amount: PreventionAmount::Next(n),
            } => Some(*n),
            _ => None,
        })
        .collect();
    remaining.sort_unstable();
    assert_eq!(remaining, vec![1, 3], "the chosen shield spent 2 of its 3");
    rest(&runner);
    assert_eq!(runner.life(P0), 16);
    assert_eq!(runner.life(P1), 18);
}

/// CR 614.9 + CR 616.1 + CR 608.2c + CR 702.15b + CR 614.1a: F1. The War Doctor attacks with
/// three time counters (so its trigger deals 3) and Shadowspear (lifelink). It aims at P0's own
/// creature; Harm's Way redirects the next 2 to P1's creature, which has a resolved Healing
/// Salve and still orders Torbran against it. CR 120.4b + CR 120.4c: the redirected 2 finishes
/// its replacement before the remainder is processed into its results, so it orders Torbran
/// against the resolved Healing Salve first and the remainder 1 is delivered only after that.
/// The remainder's lifelink share rides the split (CR 702.15b + CR 120.4c), and the source's one
/// combined 2-life gain asks its two Boon Reflections once afterwards. The split park already
/// stashed the trigger's die-exile rider, so
/// parking the split batch must not make the chain place the same rider a second time: the save
/// at this prompt must restore
/// (the bug rejected it with "unrelated waiting damage results share an owner"), the rider must
/// install once per recipient, and both damaged creatures must be exiled when they die later.
///
/// Shared by the round-trip gate (the F1 save/restore) and the no-restore variant that isolates
/// the parked split's ordering from persistence: the split batch must resume BEFORE the stashed
/// rider, or the rider finalizes its awaiting delivery from the remainder alone and the saved
/// redirect leg's receipt can never join it.
fn war_doctor_split_redirect_rider_exiles_both_recipients(round_trip: bool) {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let equipment = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    // Two copies of one life-gain doubler: the combined 2-life gain needs P0's order (CR 616.1).
    let boon_a = scenario.add_real_card(P0, "Boon Reflection", Zone::Battlefield, db);
    let boon_b = scenario.add_real_card(P0, "Boon Reflection", Zone::Battlefield, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let [doom_a, doom_b] =
        std::array::from_fn(|_| scenario.add_real_card(P0, "Doom Blade", Zone::Hand, db));
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: equipment,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants The War Doctor lifelink"
    );

    // P1 shields the future redirect recipient before combat.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(redirected)
        .modes(&[1])
        .resolve();
    rest(&runner);

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, announced);

    // Harm's Way names The War Doctor and redirects the next 2 of its 3 damage.
    add_mana(&mut runner, &[ManaType::White]);
    let response = runner.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();
    let mut events = settle_stack(&mut runner);
    // CR 120.4b + CR 120.4c: the split's replacement is not finished, so the remainder is not
    // delivered yet.
    assert_eq!(
        runner.state().objects[&announced].damage_marked,
        0,
        "the remainder waits for the split's own replacement"
    );
    assert_eq!(
        runner.state().objects[&redirected].damage_marked,
        0,
        "the redirected 2 waits for its own order"
    );

    // CR 702.15b + CR 120.4c: the remainder's 1 did not settle its own lifelink; its share rode
    // the split, so the redirected 2's damage order is asked first. This is the F1 save point:
    // the trigger's die-exile rider is already stashed here.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the parked split must ask its order first, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the redirect target's controller orders its replacements"
    );
    assert_eq!(candidates.len(), 2, "Torbran + Salve: {candidates:?}");
    assert!(
        candidates.iter().any(|entry| entry.source_id == torbran),
        "Torbran is a candidate: {candidates:?}"
    );
    // CR 615 + CR 611.2a: a creature-targeted "prevent the next 3" shield is RECIPIENT-scoped, so
    // its candidate names the shield's HOST (the redirect target), not Healing Salve's card id.
    // The list must therefore be exactly Torbran plus that host's prevention shield.
    let salve_shield = candidates
        .iter()
        .find(|entry| entry.source_id != torbran)
        .expect("the resolved Healing Salve must compete");
    assert_eq!(
        salve_shield.source_id, redirected,
        "the resolved Healing Salve is the redirect host's prevention shield: {candidates:?}"
    );
    assert_eq!(
        salve_shield.source_name, "Redirected Ox",
        "the shield's display source is its host: {candidates:?}"
    );
    assert_eq!(
        salve_shield.description, "Prevent damage",
        "the shield carries the prevention outcome label: {candidates:?}"
    );

    let saved = save(runner.state());
    if round_trip {
        runner = restore(saved);
        let WaitingFor::ReplacementChoice {
            player: restored_player,
            candidates,
            ..
        } = runner.state().waiting_for.clone()
        else {
            panic!(
                "the restored runner must still ask the split's order, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(
            restored_player, P1,
            "the same player still orders the split"
        );
        assert_eq!(candidates.len(), 2, "Torbran + Salve after restore");
    }
    let WaitingFor::ReplacementChoice { candidates, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the split's order must still stand, got {:?}",
            runner.state().waiting_for
        );
    };
    let torbran_index = candidates
        .iter()
        .position(|entry| entry.source_id == torbran)
        .expect("Torbran is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: torbran_index,
            })
            .unwrap()
            .events,
    );

    // Torbran first: 2 + 2 = 4, Salve prevents 3, 1 is dealt. The source's one gain -- the
    // deferred remainder 1 plus this split's 1 -- now asks P0's two Boons once.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the combined 2-life gain must pause, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0);
    assert_eq!(candidates.len(), 2, "two Boon Reflections: {candidates:?}");
    assert!(candidates.iter().any(|entry| entry.source_id == boon_a));
    assert!(candidates.iter().any(|entry| entry.source_id == boon_b));
    let boon_index = candidates
        .iter()
        .position(|entry| entry.source_id == boon_a)
        .expect("the first Boon Reflection is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: boon_index })
            .unwrap()
            .events,
    );
    rest(&runner);

    assert_eq!(runner.state().objects[&announced].damage_marked, 1);
    assert_eq!(runner.state().objects[&redirected].damage_marked, 1);
    assert_eq!(prevented(&events, redirected), 3);
    hit(&events, doctor, redirected, 1);
    // The remainder's delivery came with the split's answer (Phase C after every replacement).
    hit(&events, doctor, announced, 1);
    // One 2-life gain, doubled twice: 2 -> 4 -> 8, so P0 gains 8.
    assert_eq!(runner.life(P0), 28);
    assert_eq!(runner.life(P1), 20);
    // The rider installs exactly once per damaged recipient; a double park would install twice.
    assert_eq!(installed(&runner, announced), 1);
    assert_eq!(installed(&runner, redirected), 1);

    // Both recipients die later this turn: the single rider exiles each.
    add_mana(
        &mut runner,
        &[
            ManaType::Colorless,
            ManaType::Black,
            ManaType::Colorless,
            ManaType::Black,
        ],
    );
    runner
        .cast(doom_a)
        .target_object(announced)
        .resolve()
        .assert_zone(&[announced], Zone::Exile);
    // The Doctor observes the card put into exile (its first trigger); let it resolve.
    settle_stack(&mut runner);
    rest(&runner);
    runner
        .cast(doom_b)
        .target_object(redirected)
        .resolve()
        .assert_zone(&[redirected], Zone::Exile);
    settle_stack(&mut runner);
    rest(&runner);
}

/// F1: the delivery pause's save must restore and the single die-exile rider must install on
/// both damaged recipients across the parked split.
#[test]
fn war_doctor_split_redirect_rider_round_trips_and_exiles_both_recipients() {
    war_doctor_split_redirect_rider_exiles_both_recipients(true);
}

/// F1 without persistence: the same parked split must resume before the stashed rider, so this
/// variant isolates the ordering from the save/restore round trip.
#[test]
fn war_doctor_split_redirect_rider_without_restore_exiles_both_recipients() {
    war_doctor_split_redirect_rider_exiles_both_recipients(false);
}

/// CR 614.9 + CR 702.15b: an unpaused redirect delivers both legs of one damage instruction.
/// Harm's Way sends the next 2 of one 3-damage instruction from a lifelink source to P1's Ox;
/// with no Torbran, no prevention shield and no life-gain replacement, the redirect is the
/// hit's only replacement and applies without an order prompt. The redirect applier's
/// `ReplacementResult::Execute` arm in `replacement.rs` is unchanged from base 149eda4545: it
/// delivers the redirected 2 inline, and the delivery loop then deals the remaining 1.
///
/// This test does not pin how many life-gain events those legs settle in — a later change may
/// coalesce them into the source's one gain (CR 702.15b + CR 120.4c) without touching the
/// redirect applier. It pins only that both legs are dealt and the controller gains the
/// source's power in total.
#[test]
fn unpaused_redirect_delivers_both_legs_and_gains_the_sources_lifelink() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    // Goblin Guide (2/2) + Shadowspear: power 3 with lifelink.
    let source = scenario.add_real_card(P0, "Goblin Guide", Zone::Battlefield, db);
    let equipment = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let target = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let fire = scenario.add_real_card(P0, "Soul's Fire", Zone::Hand, db);
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2};
    // `activated_ability_index` would pick 0, so name the index explicitly.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: equipment,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::TargetSelection { .. }
        ),
        "Equip must ask for its target, got {:?}",
        runner.state().waiting_for
    );
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(source)],
        })
        .expect("the Guide is a legal equip target");
    runner.advance_until_stack_empty();
    assert_eq!(
        runner.state().objects[&source].power,
        Some(3),
        "Shadowspear's +1/+1 on the Guide"
    );
    assert!(
        runner.state().objects[&source].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants the Guide lifelink"
    );
    add_mana(
        &mut runner,
        &[
            ManaType::Red,
            ManaType::Colorless,
            ManaType::Colorless,
            ManaType::White,
        ],
    );

    // P0: the 3/3 source deals 3 to P0's own Ox; Harm's Way, cast in response, redirects the
    // next 2 of that damage to P1's Ox.
    let mut commit = runner.cast(fire).target_objects(&[source, target]).commit();
    let response = commit.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&source)
        ),
        "Harm's Way must name the creature that deals the damage, got {:?}",
        response.final_waiting_for()
    );
    commit
        .act(GameAction::ChooseDamageSource { source })
        .unwrap();

    // The redirect is the hit's only replacement and neither leg's lifelink has anything to
    // pause on, so the whole instruction settles without surfacing a prompt.
    let outcome = commit.resolve();
    assert!(
        matches!(outcome.final_waiting_for(), WaitingFor::Priority { .. }),
        "an unpaused redirect must settle without a prompt, got {:?}",
        outcome.final_waiting_for()
    );
    rest(&runner);

    // 2 redirected to P1's Ox, 1 dealt to P0's Ox.
    assert_eq!(runner.state().objects[&redirected].damage_marked, 2);
    assert_eq!(runner.state().objects[&target].damage_marked, 1);
    hit(outcome.events(), source, redirected, 2);
    hit(outcome.events(), source, target, 1);

    // The Execute arm delivers the redirected leg inline and the remainder follows; how many
    // gain events the legs settle in is deliberately not pinned here. The controller must gain
    // the source's power in total.
    let total_gain: i32 = outcome
        .events()
        .iter()
        .filter_map(|event| match event {
            GameEvent::LifeChanged {
                player_id, amount, ..
            } if *player_id == P0 && *amount > 0 => Some(*amount),
            _ => None,
        })
        .sum();
    let power = runner.state().objects[&source]
        .power
        .expect("the Guide has a power");
    assert_eq!(
        total_gain, power,
        "the source's controller gains its power in total, in one event or more"
    );
    assert_eq!(runner.life(P0), 23, "20 + the source's lifelink");
}

/// F3: a split-off redirect's resumed read is the source incarnation the redirect observed.
///
/// CR 400.7 + CR 608.2h + CR 702.15c + CR 614.9: The War Doctor attacks with three time
/// counters (so its trigger deals 3) and Shadowspear (lifelink); its trigger targets P0's own
/// creature. Harm's Way names the Doctor, and Unsummon returns it to hand before the trigger
/// resolves, so only the equipped battlefield incarnation had lifelink. Harm's Way is ordered
/// before Furnace of Rath on the 3-damage hit: 2 is split to P1's creature, the remainder 1 is
/// doubled to 2 on P0's. The split hit then orders Furnace before a resolved Healing Salve: 2 is
/// doubled to 4, Salve prevents 3, 1 is dealt. The event causes ONE combined life gain of 3 (the
/// doubled remainder 2 plus the redirected 1, CR 702.15b + CR 120.4c), credited to the
/// departed equipped incarnation, never the unequipped card in hand (which would gain nothing,
/// leaving P0 on 20).
///
/// The redirected leg's order prompt is the F3 save point: the split portion is carried across it
/// only as `SplitDamagePortion`/`DeferredDamageChoice` data, so a save/restore there must keep the
/// pinned incarnation too. Covered with and without the round trip.
fn war_doctor_split_redirect_departed_lifelink(round_trip: bool) {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let equipment = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let furnace = scenario.add_real_card(P0, "Furnace of Rath", Zone::Battlefield, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let unsummon = scenario.add_real_card(P1, "Unsummon", Zone::Hand, db);
    // Healing Salve's {W} is paid in the precombat main. CR 500.5: unspent mana empties as that
    // phase ends, so the blue for P1's combat-step Unsummon is seeded at its cast below.
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: equipment,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants The War Doctor lifelink"
    );

    // P1 shields the future redirect recipient before combat.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(redirected)
        .modes(&[1])
        .resolve();
    rest(&runner);

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, announced);

    // Harm's Way names the Doctor as the source whose next 2 damage it redirects.
    add_mana(&mut runner, &[ManaType::White]);
    let response = runner.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    // The trigger is still on the stack: Unsummon returns the Doctor to hand first.
    if matches!(runner.state().waiting_for, WaitingFor::Priority { player, .. } if player == P0) {
        runner.act(GameAction::PassPriority).unwrap();
    }
    add_mana_for(&mut runner, P1, &[ManaType::Blue]);
    let bounced = runner.cast(unsummon).target_object(doctor).resolve();
    bounced.assert_zone(&[doctor], Zone::Hand);
    assert!(
        !runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "the card in hand is no longer equipped and has no lifelink"
    );

    // The 3-damage hit asks P0's order first: Harm's Way before Furnace of Rath.
    let mut events = settle_stack(&mut runner);
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the 3-damage hit must ask P0's redirect-vs-Furnace order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0);
    assert_eq!(candidates.len(), 2, "Harm's Way + Furnace: {candidates:?}");
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace of Rath is a candidate");
    let harms_index = 1 - furnace_index;
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: harms_index })
            .unwrap()
            .events,
    );

    // The split-off 2 now asks its own order: Furnace of Rath before Healing Salve.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the split-off 2 must ask P1's Furnace-vs-Salve order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P1, "the redirect target's controller orders it");
    assert_eq!(candidates.len(), 2, "Furnace + Salve: {candidates:?}");
    assert!(
        candidates.iter().any(|entry| entry.source_id == furnace),
        "Furnace of Rath must compete: {candidates:?}"
    );
    assert!(
        candidates.iter().any(|entry| entry.source_id != furnace),
        "the resolved Healing Salve must compete: {candidates:?}"
    );
    let saved = save(runner.state());
    if round_trip {
        runner = restore(saved);
        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = runner.state().waiting_for.clone()
        else {
            panic!(
                "the restored runner must still ask the split's order, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(player, P1, "the same player still orders the split");
        assert_eq!(candidates.len(), 2, "Furnace + Salve after restore");
    }
    let WaitingFor::ReplacementChoice { candidates, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the split's order must still stand, got {:?}",
            runner.state().waiting_for
        );
    };
    let furnace_index = candidates
        .iter()
        .position(|entry| entry.source_id == furnace)
        .expect("Furnace of Rath is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: furnace_index,
            })
            .unwrap()
            .events,
    );
    rest(&runner);

    assert_eq!(
        runner.state().objects[&announced].damage_marked,
        2,
        "Furnace doubles the remainder 1"
    );
    assert_eq!(
        runner.state().objects[&redirected].damage_marked,
        1,
        "2 doubled by Furnace, 3 prevented by Healing Salve"
    );
    assert_eq!(prevented(&events, redirected), 3);
    hit(&events, doctor, announced, 2);
    hit(&events, doctor, redirected, 1);

    let mut gains: Vec<i32> = events
        .iter()
        .filter_map(|event| match event {
            GameEvent::LifeChanged {
                player_id, amount, ..
            } if *player_id == P0 && *amount > 0 => Some(*amount),
            _ => None,
        })
        .collect();
    gains.sort_unstable();
    // CR 702.15b + CR 120.4c: one source's one damage event causes ONE life gain for the total
    // it dealt. The remainder 1 was doubled to 2 by Furnace before delivery; the split dealt 1
    // (its 2 doubled to 4, Salve prevented 3). The combined gain is 2 + 1 = 3, credited to the
    // departed equipped incarnation. A resumed split that read the unequipped card in hand (no
    // lifelink) would gain nothing at all, leaving P0 on 20.
    assert_eq!(
        gains,
        vec![3],
        "the event's total dealt by the pinned equipped incarnation: 2 + 1"
    );
    assert_eq!(runner.life(P0), 23, "20 + 3");
    assert_eq!(runner.life(P1), 20);
}

/// F3: the split-off redirect's order prompt survives a save/restore and the departed
/// incarnation's lifelink still gains on resume.
#[test]
fn war_doctor_split_redirect_departed_incarnation_round_trips() {
    war_doctor_split_redirect_departed_lifelink(true);
}

/// F3 without persistence: the split must read the pinned incarnation on its resumed path.
#[test]
fn war_doctor_split_redirect_departed_incarnation_without_restore() {
    war_doctor_split_redirect_departed_lifelink(false);
}

/// CR 702.80a + CR 702.90c + CR 702.15b + CR 120.4c: the wither/infect remainder of a split
/// damage event settles its lifelink through the same authority as every other leg, so the
/// split's own damage order is asked before any life-gain prompt and the event gains once.
///
/// The War Doctor (three time counters, so its attack trigger deals 3) is equipped with
/// Shadowspear (lifelink) and Grafted Exoskeleton ("Equipped creature gets +2/+2 and has
/// infect"), so the trigger's damage to creatures is dealt as -1/-1 counters. It targets P0's
/// own Ox; Harm's Way splits the next 2 onto P1's Ox, which has a resolved Healing Salve and
/// still orders Torbran against it. CR 120.4b + CR 120.4c: every part of the event finishes
/// replacement before any part is processed into its results, so the split's order prompt comes
/// BEFORE the remainder's infect result is applied (its -1/-1 counter is placed only after that
/// answer). The remainder's lifelink share rides the split: P1 orders Torbran against the Salve
/// first; then the split's 1 dealt (2 + Torbran's 2, minus Salve's 3) plus the remainder's 1 are
/// ONE 2-life gain, doubled twice to 8, seen once by Ajani's Pridemate.
#[test]
fn infect_remainder_defers_its_lifelink_to_the_redirect_split() {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let shadowspear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let exoskeleton = scenario.add_real_card(P0, "Grafted Exoskeleton", Zone::Battlefield, db);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    // Two copies of one life-gain doubler: the combined 2-life gain needs P0's order (CR 616.1).
    let boon_a = scenario.add_real_card(P0, "Boon Reflection", Zone::Battlefield, db);
    let boon_b = scenario.add_real_card(P0, "Boon Reflection", Zone::Battlefield, db);
    // CR 119.9: one life-gain event puts exactly one +1/+1 counter on this observer.
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2};
    // Grafted Exoskeleton's only activated ability is its Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: shadowspear,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();

    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: exoskeleton,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Grafted Exoskeleton's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert_eq!(
        runner.state().objects[&doctor].power,
        Some(6),
        "Shadowspear's +1/+1 and Grafted Exoskeleton's +2/+2 on the Doctor"
    );
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants the Doctor lifelink"
    );
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Infect),
        "Grafted Exoskeleton grants the Doctor infect"
    );

    // P1 shields the future redirect recipient before combat.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(redirected)
        .modes(&[1])
        .resolve();
    rest(&runner);

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, announced);

    // Harm's Way names the Doctor and redirects the next 2 of its 3 damage.
    add_mana(&mut runner, &[ManaType::White]);
    let response = runner.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();
    let mut events = settle_stack(&mut runner);

    // CR 120.4b + CR 120.4c: every part of the event finishes replacement before any part is
    // processed into its results, so the split's own damage order stands now and the
    // remainder's -1/-1 counter is not placed yet. Its lifelink share still rode the split, so
    // no life-gain order has been asked either.
    assert_eq!(
        counters(&runner, announced, CounterType::Minus1Minus1),
        0,
        "the infect remainder's counter waits for the split's damage order"
    );
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the infect remainder must not settle lifelink before the split's damage order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the redirect target's controller orders its damage replacements"
    );
    assert!(
        candidates.iter().any(|entry| entry.source_id == torbran),
        "Torbran is a candidate: {candidates:?}"
    );
    assert!(
        candidates
            .iter()
            .all(|entry| entry.source_id != boon_a && entry.source_id != boon_b),
        "no Boon Reflection may compete for a damage order: {candidates:?}"
    );

    // Torbran first: 2 + 2 = 4, then "prevent the next 3" leaves 1 dealt to P1's Ox.
    let torbran_index = candidates
        .iter()
        .position(|entry| entry.source_id == torbran)
        .expect("Torbran is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: torbran_index,
            })
            .unwrap()
            .events,
    );
    assert_eq!(
        counters(&runner, redirected, CounterType::Minus1Minus1),
        1,
        "Torbran-first: 4 damage, 3 prevented, 1 dealt as a -1/-1 counter"
    );

    // The event's single gain — the remainder's 1 plus the split's 1 — asks P0's two Boons once.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the combined 2-life gain must pause on P0's replacements, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P0,
        "the gaining player orders the life-gain replacements"
    );
    assert_eq!(
        candidates.len(),
        2,
        "one gain prompt, two Boon Reflections: {candidates:?}"
    );
    assert!(candidates.iter().any(|entry| entry.source_id == boon_a));
    assert!(candidates.iter().any(|entry| entry.source_id == boon_b));
    let boon_index = candidates
        .iter()
        .position(|entry| entry.source_id == boon_a)
        .expect("the first Boon Reflection is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: boon_index })
            .unwrap()
            .events,
    );
    runner.advance_until_stack_empty();
    rest(&runner);

    // One 2-life gain, doubled twice: 2 -> 4 -> 8, so P0 gains 8.
    assert_eq!(runner.life(P0), 28);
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
        vec![8],
        "one source's one damage event causes one life-gain event"
    );
    // CR 119.9: that one gain event is one "whenever you gain life" trigger.
    assert_eq!(
        counters(&runner, pridemate, CounterType::Plus1Plus1),
        1,
        "Ajani's Pridemate must see exactly one life-gain event"
    );
    assert_eq!(counters(&runner, announced, CounterType::Minus1Minus1), 1);
    assert_eq!(counters(&runner, redirected, CounterType::Minus1Minus1), 1);
    assert_eq!(
        runner.state().objects[&announced].damage_marked,
        0,
        "infect deals to the creature as counters, not marked damage"
    );
    assert_eq!(runner.state().objects[&redirected].damage_marked, 0);
    assert_eq!(prevented(&events, redirected), 3);
    hit(&events, doctor, announced, 1);
    hit(&events, doctor, redirected, 1);
}

/// CR 120.4b + CR 120.4c + CR 614.9 + CR 616.1: every part of a split damage event finishes
/// its replacement before any part is processed into its results, so the redirect target's
/// damage order is asked before the original recipient's counter-placement order.
///
/// The War Doctor (three time counters) is equipped with Shadowspear (lifelink) and Grafted
/// Exoskeleton (infect), so its 3-damage attack trigger deals -1/-1 counters. It targets P0's
/// own Ox; Harm's Way splits the next 2 onto P1's Ox, which has a resolved Healing Salve and
/// still orders Torbran against it. P0 controls Winding Constrictor and Doubling Season, so
/// the remainder 1's -1/-1 counter placement needs P0's order too. The split's damage order
/// must come first: only after it is answered is the remainder processed into its counter,
/// which then asks P0. Constrictor first gives (1 + 1) x 2 = 4 counters.
#[test]
fn war_doctor_redirected_damage_choice_precedes_remainders_counter_choice() {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let shadowspear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let exoskeleton = scenario.add_real_card(P0, "Grafted Exoskeleton", Zone::Battlefield, db);
    // Toughness 6: the remainder's counter becomes (1 + 1) x 2 = 4 without dying to SBAs.
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 6).id();
    let redirected = scenario.add_creature(P1, "Redirected Ox", 0, 5).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let constrictor = scenario.add_real_card(P0, "Winding Constrictor", Zone::Battlefield, db);
    let season = scenario.add_real_card(P0, "Doubling Season", Zone::Battlefield, db);
    let salve = scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db);
    let harms = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    scenario.with_mana_pool(P1, pool(&[ManaType::White]));
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2};
    // Grafted Exoskeleton's only activated ability is its Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: shadowspear,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();

    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: exoskeleton,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Grafted Exoskeleton's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants the Doctor lifelink"
    );
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Infect),
        "Grafted Exoskeleton grants the Doctor infect"
    );

    // P1 shields the future redirect recipient before combat.
    runner.act(GameAction::PassPriority).unwrap();
    runner
        .cast(salve)
        .target_object(redirected)
        .modes(&[1])
        .resolve();
    rest(&runner);

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, announced);

    // Harm's Way names the Doctor and redirects the next 2.
    add_mana(&mut runner, &[ManaType::White]);
    let response = runner.cast(harms).target_object(redirected).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();
    let mut events = settle_stack(&mut runner);

    // CR 120.4b + CR 120.4c: the split's own damage order is asked before the remainder is
    // processed into its results, so its -1/-1 counter is not placed yet.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the split's damage order must be asked before the remainder's counter choice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the redirect target's controller orders its damage replacements"
    );
    assert!(
        candidates.iter().any(|entry| entry.source_id == torbran),
        "Torbran is a candidate: {candidates:?}"
    );
    assert!(
        candidates.iter().any(|entry| entry.source_id != torbran),
        "the resolved Healing Salve is a candidate: {candidates:?}"
    );
    assert_eq!(
        counters(&runner, announced, CounterType::Minus1Minus1),
        0,
        "the remainder's counter waits for the split's damage order"
    );

    // Torbran first: 2 + 2 = 4, then "prevent the next 3" leaves 1 dealt to P1's Ox.
    let torbran_index = candidates
        .iter()
        .position(|entry| entry.source_id == torbran)
        .expect("Torbran is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: torbran_index,
            })
            .unwrap()
            .events,
    );

    // CR 616.1: only now, with every part replaced, does the remainder's counter placement ask
    // P0's order between Winding Constrictor and Doubling Season.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the remainder's counter placement must ask P0 after the split's damage order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0, "the counter's controller orders its placement");
    assert!(
        candidates
            .iter()
            .any(|entry| entry.source_id == constrictor),
        "Winding Constrictor is a candidate: {candidates:?}"
    );
    assert!(
        candidates.iter().any(|entry| entry.source_id == season),
        "Doubling Season is a candidate: {candidates:?}"
    );
    assert_eq!(
        counters(&runner, announced, CounterType::Minus1Minus1),
        0,
        "the counter is not placed before its order is answered"
    );
    let constrictor_index = candidates
        .iter()
        .position(|entry| entry.source_id == constrictor)
        .expect("Winding Constrictor is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: constrictor_index,
            })
            .unwrap()
            .events,
    );
    runner.advance_until_stack_empty();
    rest(&runner);

    // Constrictor first: 1 + 1 = 2, then Doubling Season twice = 4.
    assert_eq!(
        counters(&runner, announced, CounterType::Minus1Minus1),
        4,
        "the remainder's 1 counter is plus one, then doubled"
    );
    assert_eq!(
        counters(&runner, redirected, CounterType::Minus1Minus1),
        1,
        "Torbran-first: 4 damage, 3 prevented, 1 dealt as a -1/-1 counter"
    );
    assert_eq!(prevented(&events, redirected), 3);
    hit(&events, doctor, announced, 1);
    hit(&events, doctor, redirected, 1);
    // CR 702.15b + CR 120.4c: the event's one lifelink gain is the remainder's 1 plus the
    // split's 1, credited to the split (the last-dealt portion).
    assert_eq!(runner.life(P0), 22, "20 + the event's total dealt (2)");
}

/// CR 614.9 + CR 702.15b + CR 120.4c + CR 119.9: F5. A damage split that is redirected a
/// second time hands the event's deferred lifelink to the newer split, so the source's one
/// damage event causes one life-gain event, in EITHER replacement order.
///
/// The War Doctor (three time counters, so its attack trigger deals 3) is equipped with
/// Shadowspear (lifelink) and attacks; its trigger targets P0's own Ox. P0's Harm's Way names
/// the Doctor and redirects the next 2 to P1's Ox. P1's Harm's Way names the Doctor again and
/// redirects that split's next 2 to a second Ox P0 controls. On the middle hit P1 orders the two
/// applicable replacements (Torbran, and P1's Harm's Way):
///
/// - Harm's Way first: the whole 2 is redirected again, so the Doctor deals 1 (announced Ox)
///   and 2 (second Ox) and P0 gains 3 in ONE gain event.
/// - Torbran first: the hit grows to 4, Harm's Way redirects 2, and 2 survives on the middle Ox.
///   The Doctor deals 1 + 2 + 2 = 5 and P0 gains 5 in ONE gain event: the survivor's own share
///   must ride the newest split (the last-dealt portion, CR 120.4c), not gain beside it.
///
/// Ajani's Pridemate sees exactly one gain either way.
///
/// `salves` resolved Healing Salves (mode 1, "prevent the next 3") shield the middle Ox before
/// combat. With two, the Harm's Way answer leaves a second order prompt (CR 616.1f), and the
/// Salve answered there prevents the surviving 2 outright: the split the Harm's Way answer
/// parked is the event's last-dealt portion, so it must take the carried share (F5). With one,
/// that same answer absorbs the only remaining shield, which isolates the extra prompt as the
/// trigger. `restore_at_answer` saves and restores the state at that Salve prompt, so the fix
/// must survive serialization.
fn war_doctor_second_redirect_hands_deferred_lifelink(
    torbran_first: bool,
    salves: u8,
    restore_at_answer: bool,
) {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let shadowspear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let middle = scenario.add_creature(P1, "Middle Ox", 0, 5).id();
    let final_ox = scenario.add_creature(P0, "Final Ox", 0, 4).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    // CR 119.9: one life-gain event is one "whenever you gain life" trigger.
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    let harms_p0 = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let harms_p1 = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    let resolved_salves: Vec<ObjectId> = (0..salves)
        .map(|_| scenario.add_real_card(P1, "Healing Salve", Zone::Hand, db))
        .collect();
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: shadowspear,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants The War Doctor lifelink"
    );

    // CR 615: resolved "prevent the next 3" shields, cast in mode 1 (prevention; mode 0 would
    // gain life instead), on the middle Ox.
    for salve in resolved_salves {
        if matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player, .. } if player == P0
        ) {
            runner.act(GameAction::PassPriority).unwrap();
        }
        add_mana_for(&mut runner, P1, &[ManaType::White]);
        runner
            .cast(salve)
            .target_object(middle)
            .modes(&[1])
            .resolve();
        rest(&runner);
    }

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, announced);

    // P0's Harm's Way names the Doctor and redirects the next 2 to P1's Ox.
    add_mana(&mut runner, &[ManaType::White]);
    let response = runner.cast(harms_p0).target_object(middle).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "P0's Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    // P1's Harm's Way names the Doctor again and redirects that split's next 2 to P0's Ox.
    if matches!(runner.state().waiting_for, WaitingFor::Priority { player, .. } if player == P0) {
        runner.act(GameAction::PassPriority).unwrap();
    }
    add_mana_for(&mut runner, P1, &[ManaType::White]);
    let response = runner.cast(harms_p1).target_object(final_ox).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P1 && options.contains(&doctor)
        ),
        "P1's Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    // CR 120.4b + CR 120.4c: the redirected 2's own order is asked before the remainder 1 is
    // processed into its result, so nothing is marked yet.
    let mut events = settle_stack(&mut runner);
    assert_eq!(
        runner.state().objects[&announced].damage_marked,
        0,
        "the remainder waits for the split's own replacement"
    );
    assert_eq!(
        runner.state().objects[&middle].damage_marked,
        0,
        "the redirected 2 waits for its own order"
    );
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the parked split must ask its order first, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the middle hit's controller orders its replacements"
    );
    assert_eq!(
        candidates.len(),
        2 + salves as usize,
        "Torbran + Harm's Way + {salves} Salve(s): {candidates:?}"
    );
    let torbran_index = candidates
        .iter()
        .position(|entry| entry.source_id == torbran)
        .expect("Torbran is a candidate");
    // CR 616.1: the order decides whether Torbran grows the middle hit before P1's Harm's Way
    // redirects it. Harm's Way first leaves nothing on P1's Ox; Torbran first grows the hit to 4,
    // Harm's Way redirects 2, and 2 survives on the middle Ox.
    let chosen = if torbran_first {
        torbran_index
    } else {
        assert_eq!(salves, 0, "the Salve scenarios order Torbran first");
        1 - torbran_index
    };
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: chosen })
            .unwrap()
            .events,
    );
    if salves > 0 {
        // CR 616.1f: the engine applies the chosen replacement and re-asks for what is still
        // applicable. P1's Harm's Way is the only redirect candidate; a resolved Salve's
        // candidate names its host (CR 615 + CR 611.2a) and carries the "Prevent damage" label.
        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = runner.state().waiting_for.clone()
        else {
            panic!(
                "the shields must defer the Harm's Way order, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(player, P1);
        assert_eq!(
            candidates.len(),
            1 + salves as usize,
            "Harm's Way + {salves} Salve(s): {candidates:?}"
        );
        let harms_index = candidates
            .iter()
            .position(|entry| entry.description != "Prevent damage")
            .expect("Harm's Way is the only redirect candidate");
        events.extend(
            runner
                .act(GameAction::ChooseReplacement { index: harms_index })
                .unwrap()
                .events,
        );
        if salves > 1 {
            // CR 616.1f: two distinct shields still applicable to the surviving 2 ask their own
            // order on the Harm's Way answer.
            let WaitingFor::ReplacementChoice {
                player, candidates, ..
            } = runner.state().waiting_for.clone()
            else {
                panic!(
                    "the two Salves must ask their order, got {:?}",
                    runner.state().waiting_for
                );
            };
            assert_eq!(player, P1);
            assert_eq!(
                candidates.len(),
                salves as usize,
                "the resolved Salves must compete: {candidates:?}"
            );
            assert!(
                candidates
                    .iter()
                    .all(|entry| entry.description == "Prevent damage"),
                "each Salve candidate is its host's prevention shield: {candidates:?}"
            );
            if restore_at_answer {
                runner = restore(save(runner.state()));
                events = Vec::new();
                let WaitingFor::ReplacementChoice { candidates, .. } =
                    runner.state().waiting_for.clone()
                else {
                    panic!(
                        "the restored runner must still ask the Salve order, got {:?}",
                        runner.state().waiting_for
                    );
                };
                assert_eq!(
                    candidates.len(),
                    salves as usize,
                    "two resolved Salves after restore: {candidates:?}"
                );
            }
            events.extend(
                runner
                    .act(GameAction::ChooseReplacement { index: 0 })
                    .unwrap()
                    .events,
            );
        }
    }
    runner.advance_until_stack_empty();
    rest(&runner);

    // 1 to P0's announced Ox, 2 to the second Ox P0 controls (Torbran does not grow damage dealt
    // to P0's own permanent), and the middle hit's survivor only without a Salve.
    assert_eq!(runner.state().objects[&announced].damage_marked, 1);
    assert_eq!(runner.state().objects[&final_ox].damage_marked, 2);
    hit(&events, doctor, announced, 1);
    hit(&events, doctor, final_ox, 2);
    let total = if salves > 0 {
        // CR 615: the Salve answer prevents the surviving 2 outright; the Doctor deals 1 + 2.
        assert_eq!(
            runner.state().objects[&middle].damage_marked,
            0,
            "the Salve prevents the Harm's Way survivor"
        );
        assert_eq!(prevented(&events, middle), 2);
        3
    } else if torbran_first {
        assert_eq!(runner.state().objects[&middle].damage_marked, 2);
        hit(&events, doctor, middle, 2);
        5
    } else {
        assert_eq!(
            runner.state().objects[&middle].damage_marked,
            0,
            "Harm's Way first redirects the whole 2"
        );
        3
    };

    // CR 702.15b + CR 120.4c: the source's one damage event causes one life gain of its total.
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
        vec![total],
        "one event, one gain of the event's total dealt, in either replacement order"
    );
    assert_eq!(runner.life(P0), 20 + total);
    // CR 119.9: that one gain event is one "whenever you gain life" trigger.
    assert_eq!(
        counters(&runner, pridemate, CounterType::Plus1Plus1),
        1,
        "Ajani's Pridemate must see exactly one life-gain event"
    );
}

#[test]
fn war_doctor_second_redirect_hands_deferred_lifelink_to_new_split() {
    for torbran_first in [true, false] {
        war_doctor_second_redirect_hands_deferred_lifelink(torbran_first, 0, false);
    }
}

/// CR 614.9 + CR 702.15b + CR 120.4c + CR 119.9: F5. When a second shield of the same damage
/// event prevents the Harm's Way survivor outright, that answer appends no split of its own;
/// the split the Harm's Way answer parked is still the event's last-dealt portion, so it must
/// take the carried share and keep the source's one gain event. One Salve is the control: that
/// answer absorbs the only remaining shield, so it hands its share to a split it created itself
/// and the fix does not come into play.
#[test]
fn war_doctor_second_redirect_hands_deferred_lifelink_to_earlier_split() {
    for restore_at_answer in [false, true] {
        war_doctor_second_redirect_hands_deferred_lifelink(true, 2, restore_at_answer);
    }
    war_doctor_second_redirect_hands_deferred_lifelink(true, 1, false);
}

/// CR 614.9 + CR 702.15b + CR 120.4c + CR 119.9: F5's Execute-arm twin. A partial-prevention
/// answer that leaves positive damage and appends no split is not the event's last-dealt
/// portion; the split an earlier answer of the same delivery parked is. Folding the survivor's
/// own share and the carried bonus onto that split keeps the source's one gain event.
///
/// The War Doctor (three time counters, so its attack trigger deals 3) is equipped with
/// Shadowspear (lifelink) and attacks; its trigger targets P0's own Ox. P0's Harm's Way sends
/// the next 2 to P1's middle Ox. Two resolved Heals shield the middle Ox ("prevent the next 1
/// damage"), and Torbran plus Mechanized Warfare grow the middle hit to 5. P1's Harm's Way then
/// sends 2 of it to P0's final Ox, leaving 3 on the middle Ox; the two Heals prevent 2 of that,
/// so 1 is dealt. The Doctor deals 1 + 2 + 1 = 4 and P0 gains 4 in ONE gain event: the
/// survivor's share must ride the final Ox's split, not gain beside it.
#[test]
fn war_doctor_partial_prevention_hands_deferred_lifelink_to_earlier_split() {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let shadowspear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let announced = scenario.add_creature(P0, "Announced Ox", 0, 4).id();
    let middle = scenario.add_creature(P1, "Middle Ox", 0, 5).id();
    let final_ox = scenario.add_creature(P0, "Final Ox", 0, 4).id();
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let warfare = scenario.add_real_card(P0, "Mechanized Warfare", Zone::Battlefield, db);
    // CR 119.9: one life-gain event is one "whenever you gain life" trigger.
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    let harms_p0 = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let harms_p1 = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    let heals: Vec<ObjectId> = (0..2)
        .map(|_| scenario.add_real_card(P1, "Heal", Zone::Hand, db))
        .collect();
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: shadowspear,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants The War Doctor lifelink"
    );

    // CR 615: two resolved "prevent the next 1" shields on the middle Ox.
    for heal in heals {
        if matches!(
            runner.state().waiting_for,
            WaitingFor::Priority { player, .. } if player == P0
        ) {
            runner.act(GameAction::PassPriority).unwrap();
        }
        add_mana_for(&mut runner, P1, &[ManaType::White]);
        runner.cast(heal).target_object(middle).resolve();
        rest(&runner);
    }

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, announced);

    // P0's Harm's Way names the Doctor and redirects the next 2 to P1's Ox.
    add_mana(&mut runner, &[ManaType::White]);
    let response = runner.cast(harms_p0).target_object(middle).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "P0's Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    // P1's Harm's Way names the Doctor again and redirects that split's next 2 to P0's Ox.
    if matches!(runner.state().waiting_for, WaitingFor::Priority { player, .. } if player == P0) {
        runner.act(GameAction::PassPriority).unwrap();
    }
    add_mana_for(&mut runner, P1, &[ManaType::White]);
    let response = runner.cast(harms_p1).target_object(final_ox).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P1 && options.contains(&doctor)
        ),
        "P1's Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    let mut events = settle_stack(&mut runner);
    assert_eq!(
        runner.state().objects[&announced].damage_marked,
        0,
        "the remainder waits for the split's own replacement"
    );
    assert_eq!(
        runner.state().objects[&middle].damage_marked,
        0,
        "the redirected 2 waits for its own order"
    );

    // CR 616.1f: the middle hit's 2 orders Torbran, Mechanized Warfare, P1's Harm's Way, and the
    // two Heal shields.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the middle hit must ask its order first, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the middle hit's controller orders its replacements"
    );
    assert_eq!(
        candidates.len(),
        5,
        "Torbran + Mechanized Warfare + Harm's Way + two Heals: {candidates:?}"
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
            .unwrap()
            .events,
    );

    // Prompt 2: Mechanized Warfare, P1's Harm's Way, and the two Heals. Torbran and Mechanized
    // Warfare add +2 and +1 to the middle hit, so P1's Harm's Way redirects 2 of the 5.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "Mechanized Warfare must defer the Harm's Way order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P1);
    assert_eq!(
        candidates.len(),
        4,
        "Mechanized Warfare + Harm's Way + two Heals: {candidates:?}"
    );
    let warfare_index = candidates
        .iter()
        .position(|entry| entry.source_id == warfare)
        .expect("Mechanized Warfare is a candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement {
                index: warfare_index,
            })
            .unwrap()
            .events,
    );

    // Prompt 3: P1's Harm's Way and the two Heals.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "Harm's Way must ask its order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P1);
    assert_eq!(
        candidates.len(),
        3,
        "Harm's Way + two Heals: {candidates:?}"
    );
    let harms_index = candidates
        .iter()
        .position(|entry| entry.description != "Prevent damage")
        .expect("Harm's Way is the only redirect candidate");
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: harms_index })
            .unwrap()
            .events,
    );

    // Prompt 4: the surviving 3 on the middle Ox and its two Heal shields. The answer leaves
    // 3 - 1 - 1 = 1 damage and appends no split.
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "the two Heals must ask their order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P1);
    assert_eq!(
        candidates.len(),
        2,
        "the resolved Heals must compete: {candidates:?}"
    );
    assert!(
        candidates
            .iter()
            .all(|entry| entry.description == "Prevent damage"),
        "each Heal candidate is its host's prevention shield: {candidates:?}"
    );
    events.extend(
        runner
            .act(GameAction::ChooseReplacement { index: 0 })
            .unwrap()
            .events,
    );
    runner.advance_until_stack_empty();
    rest(&runner);

    // 1 to P0's announced Ox, 2 to P0's final Ox, 1 to the middle Ox.
    assert_eq!(runner.state().objects[&announced].damage_marked, 1);
    assert_eq!(runner.state().objects[&final_ox].damage_marked, 2);
    assert_eq!(runner.state().objects[&middle].damage_marked, 1);
    hit(&events, doctor, announced, 1);
    hit(&events, doctor, final_ox, 2);
    hit(&events, doctor, middle, 1);
    assert_eq!(prevented(&events, middle), 2);

    // CR 702.15b + CR 120.4c + CR 119.9: one damage event, one gain of its total dealt.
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
        vec![4],
        "one event, one gain of the event's total dealt (1 + 2 + 1)"
    );
    assert_eq!(runner.life(P0), 24);
    assert_eq!(
        counters(&runner, pridemate, CounterType::Plus1Plus1),
        1,
        "Ajani's Pridemate must see exactly one life-gain event"
    );
}

/// CR 702.15b + CR 120.4c + CR 614.9 + CR 615.1: F5. A split portion can be redirected
/// again automatically — Nomads en-Kor's `{0}` shield asks no order — so the newest
/// portion is the event's last-dealt portion and must settle the source's one life-gain
/// event. The survivor of the earlier divide must not gain beside it.
///
/// The War Doctor (three time counters, so its attack trigger deals 3) is equipped with
/// Shadowspear (lifelink) and attacks. Its trigger targets P0's first Grizzly Bears. P0's
/// Harm's Way names the Doctor and sends the next 2 of that damage to P1's Colossal
/// Dreadmaw; P1's Harm's Way names the Doctor again and sends the next 2 of the Dreadmaw
/// hit to Nomads en-Kor, whose resolved shield feeds its next 1 damage to P0's second
/// Grizzly Bears. On the middle hit P1 orders P0's Torbran first, so the Dreadmaw hit grows
/// to 4 and 2 of it follows P1's Harm's Way to Nomads, 1 of which follows Nomads' shield to
/// the second Bears.
///
/// The Doctor deals 5 (first Bears 1, Dreadmaw 2, Nomads 1, second Bears 1) and P0 gains 5
/// in ONE gain event. Ajani's Pridemate sees exactly one gain.
#[test]
fn nomads_en_kor_automatic_resplit_hands_deferred_lifelink() {
    use engine::game::combat::AttackTarget;

    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let doctor = scenario.add_real_card(P0, "The War Doctor", Zone::Battlefield, db);
    scenario.with_counter(doctor, CounterType::Time, 3);
    let shadowspear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let shield_bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let nomads = scenario.add_real_card(P0, "Nomads en-Kor", Zone::Battlefield, db);
    // Nomads en-Kor is 1/1; the counter keeps it on the battlefield so its marked damage is
    // observable after the settle (CR 400.7 clears marked damage on a battlefield exit).
    scenario.with_counter(nomads, CounterType::Plus1Plus1, 1);
    // CR 119.9: one life-gain event is one "whenever you gain life" trigger.
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    // Torbran is P0's: it grows P0's red source's damage to P1's permanent.
    let torbran = scenario.add_real_card(P0, "Torbran, Thane of Red Fell", Zone::Battlefield, db);
    let harms_p0 = scenario.add_real_card(P0, "Harm's Way", Zone::Hand, db);
    let dreadmaw = scenario.add_real_card(P1, "Colossal Dreadmaw", Zone::Battlefield, db);
    let harms_p1 = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's fixture order is index 0 = {1} hexproof/indestructible, index 1 = Equip {2}.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: shadowspear,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(doctor)],
        })
        .expect("The War Doctor is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&doctor].has_keyword(&Keyword::Lifelink),
        "Shadowspear grants The War Doctor lifelink"
    );

    // Nomads en-Kor's one activated ability is {0}: its shield sends the next 1 damage it
    // would be dealt to the second Grizzly Bears.
    runner
        .act(GameAction::ActivateAbility {
            source_id: nomads,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Nomads en-Kor's {0} ability begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(shield_bears)],
        })
        .expect("the second Grizzly Bears is a legal redirect target");
    runner.advance_until_stack_empty();

    runner.advance_to_phase(Phase::BeginCombat);
    runner
        .declare_attackers(&[(doctor, AttackTarget::Player(P1))])
        .unwrap();
    choose_damage_trigger_target(&mut runner, doctor, bears);

    // P0's Harm's Way names the Doctor and sends the next 2 to P1's Dreadmaw.
    add_mana_for(&mut runner, P0, &[ManaType::White]);
    let response = runner.cast(harms_p0).target_object(dreadmaw).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P0 && options.contains(&doctor)
        ),
        "P0's Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    // P1's Harm's Way names the Doctor again and sends the next 2 of the Dreadmaw hit to
    // P0's Nomads en-Kor.
    if matches!(runner.state().waiting_for, WaitingFor::Priority { player, .. } if player == P0) {
        runner.act(GameAction::PassPriority).unwrap();
    }
    add_mana_for(&mut runner, P1, &[ManaType::White]);
    let response = runner.cast(harms_p1).target_object(nomads).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P1 && options.contains(&doctor)
        ),
        "P1's Harm's Way must name The War Doctor, got {:?}",
        response.final_waiting_for()
    );
    runner
        .act(GameAction::ChooseDamageSource { source: doctor })
        .unwrap();

    // CR 120.4b + CR 120.4c: the middle hit's own order (Torbran + P1's Harm's Way) is asked
    // before the remainder is processed into its results.
    let mut events = settle_stack(&mut runner);
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the Dreadmaw hit's order prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        player, P1,
        "the Dreadmaw's controller orders its replacements"
    );
    assert_eq!(
        candidates.len(),
        2,
        "Torbran + P1's Harm's Way: {candidates:?}"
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
            .unwrap()
            .events,
    );
    // The Nomads en-Kor shield is a single automatic `Next(1)` redirect: it must settle the
    // event's lifelink with no order prompt of its own.
    events.extend(drain_without_replacement_choice(&mut runner));
    rest(&runner);

    // CR 702.15b + CR 120.4c: the source's one damage event causes one life gain of its
    // total dealt.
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
        vec![5],
        "one event, one gain of the event's total dealt"
    );
    assert_eq!(runner.life(P0), 25);
    assert_eq!(runner.state().objects[&nomads].damage_marked, 1);
    assert_eq!(runner.state().objects[&bears].damage_marked, 1);
    assert_eq!(
        runner.state().objects[&shield_bears].damage_marked,
        1,
        "Nomads' shield sends its next 1 here"
    );
    assert_eq!(runner.state().objects[&dreadmaw].damage_marked, 2);
    // CR 119.9: that one gain event is one "whenever you gain life" trigger.
    assert_eq!(
        counters(&runner, pridemate, CounterType::Plus1Plus1),
        1,
        "Ajani's Pridemate must see exactly one life-gain event"
    );
}

/// CR 702.15b + CR 120.4c + CR 614.9: F5's bonus-0 widening. A fight is one batch, so the
/// lifelink source's damage is replaced inside Phase B: P1's Harm's Way splits 2 of the 3
/// damage off to a second Hill Giant and 1 survives on the fighter. The surviving leg has
/// no deferred bonus (`lifelink_bonus == 0`) yet must still hand its own share to the newer
/// split, or the source's one damage event settles two life-gain events.
///
/// Vampire Nighthawk (printed lifelink and deathtouch) is equipped with Shadowspear, so it
/// deals 3 and survives Hill Giant's 3. P0 casts Prey Upon; P1's Harm's Way names the
/// Nighthawk and sends the next 2 to P1's second Hill Giant. P0 gains 3 in ONE gain event;
/// Ajani's Pridemate sees exactly one gain.
#[test]
fn prey_upon_fight_hands_lifelink_to_an_automatic_resplit() {
    let db = shared_card_db().expect("integration card fixture must load");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let nighthawk = scenario.add_real_card(P0, "Vampire Nighthawk", Zone::Battlefield, db);
    let spear = scenario.add_real_card(P0, "Shadowspear", Zone::Battlefield, db);
    let pridemate = scenario.add_real_card(P0, "Ajani's Pridemate", Zone::Battlefield, db);
    let prey = scenario.add_real_card(P0, "Prey Upon", Zone::Hand, db);
    let giant = scenario.add_real_card(P1, "Hill Giant", Zone::Battlefield, db);
    let other_giant = scenario.add_real_card(P1, "Hill Giant", Zone::Battlefield, db);
    let harms = scenario.add_real_card(P1, "Harm's Way", Zone::Hand, db);
    let mut runner = scenario.build();
    rehydrate_game_from_card_db(runner.state_mut(), db);

    // Shadowspear's Equip {2} is the second activated ability.
    add_mana(&mut runner, &[ManaType::Colorless, ManaType::Colorless]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: spear,
            ability_index: 1,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Shadowspear's Equip {2} begins");
    runner
        .act(GameAction::SelectTargets {
            targets: vec![TargetRef::Object(nighthawk)],
        })
        .expect("Vampire Nighthawk is a legal equip target");
    runner.advance_until_stack_empty();
    assert!(
        runner.state().objects[&nighthawk].has_keyword(&Keyword::Lifelink),
        "Vampire Nighthawk has printed lifelink"
    );

    // P0 casts Prey Upon; P1 answers with Harm's Way naming the Nighthawk.
    add_mana(&mut runner, &[ManaType::Green]);
    let mut prey_cast = runner
        .cast(prey)
        .target_objects(&[nighthawk, giant])
        .commit();
    add_mana_to_state_for(prey_cast.state_mut(), P1, &[ManaType::White]);
    prey_cast
        .act(GameAction::PassPriority)
        .expect("P0 passes to P1");
    let response = prey_cast.cast(harms).target_object(other_giant).resolve();
    assert!(
        matches!(
            response.final_waiting_for(),
            WaitingFor::DamageSourceChoice { player, options, .. }
                if *player == P1 && options.contains(&nighthawk)
        ),
        "P1's Harm's Way must name Vampire Nighthawk, got {:?}",
        response.final_waiting_for()
    );
    prey_cast
        .act(GameAction::ChooseDamageSource { source: nighthawk })
        .unwrap();
    let outcome = prey_cast.resolve();
    let events = outcome.events().to_vec();
    runner.advance_until_stack_empty();
    rest(&runner);

    // CR 702.15b + CR 120.4c: the source's one damage event causes one life gain of its
    // total dealt (1 to the fighter plus 2 redirected).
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
        vec![3],
        "one event, one gain of the event's total dealt"
    );
    assert_eq!(runner.life(P0), 23);
    hit(&events, nighthawk, giant, 1);
    hit(&events, nighthawk, other_giant, 2);
    // CR 119.9: that one gain event is one "whenever you gain life" trigger.
    assert_eq!(
        counters(&runner, pridemate, CounterType::Plus1Plus1),
        1,
        "Ajani's Pridemate must see exactly one life-gain event"
    );
}
