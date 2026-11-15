//! Ticket 23 census pilot: runtime tests for the four census rows both blind readers called PARSE-RIGHT.
//! Oracle text is verbatim from card-data.json (see results/23/REPORT.md for the source file).
use engine::game::combat::AttackTarget;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::game_state::WaitingFor;
use engine::types::identifiers::ObjectId;
use engine::types::phase::Phase;
use engine::types::zones::Zone;

const ARM_WITH_AETHER: &str = "Until end of turn, creatures you control gain \"Whenever this creature deals damage to an opponent, you may return target creature that player controls to its owner's hand.\"";
const ENTANGLER: &str = "Enchant creature\nEnchanted creature can block any number of creatures.";
const LOST_DAYS: &str = "The owner of target creature or enchantment puts it into their library second from the top or on the bottom. You create a Clue token. (It's an artifact with \"{2}, Sacrifice this token: Draw a card.\")";
const RAL: &str = "Whenever you cast a noncreature spell, put a loyalty counter on Ral.\n[+1]: Create a 1/1 blue and red Otter creature token with prowess.\n[−3]: Draw three cards, then discard two cards.\n[−10]: Draw three cards. You get an emblem with \"Instant and sorcery spells you cast have storm.\" (Whenever you cast an instant or sorcery spell, copy it for each spell cast before it this turn.)";

fn pass_to(runner: &mut GameRunner, want: fn(&WaitingFor) -> bool) {
    for _ in 0..40 {
        if want(&runner.state().waiting_for) {
            return;
        }
        match &runner.state().waiting_for {
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass");
            }
            o => panic!("unexpected {o:?}"),
        }
    }
    panic!("did not reach wanted state: {:?}", runner.state().waiting_for);
}


fn arm_scenario() -> (GameRunner, ObjectId, ObjectId, ObjectId, ObjectId) {
    let mut s = GameScenario::new();
    s.at_phase(Phase::PreCombatMain);
    let a = s.add_creature(P0, "Attacker A", 2, 2).id();
    let b = s.add_creature(P0, "Attacker B", 3, 3).id();
    let victim = s.add_creature(P1, "Victim", 1, 1).id();
    let spell = s.add_spell_to_hand_from_oracle(P0, "Arm with Aether", false, ARM_WITH_AETHER).id();
    (s.build(), a, b, victim, spell)
}

fn arm_to_trigger(r: &mut GameRunner, a: ObjectId, spell: ObjectId) {
    let o = r.cast(spell).resolve();
    assert!(matches!(o.final_waiting_for(), WaitingFor::Priority { .. }));
    pass_to(r, |w| matches!(w, WaitingFor::DeclareAttackers { .. }));
    r.act(GameAction::DeclareAttackers { attacks: vec![(a, AttackTarget::Player(P1))], bands: vec![] }).unwrap();
    pass_to(r, |w| matches!(w, WaitingFor::DeclareBlockers { .. }));
    r.declare_blockers(&[]).unwrap();
    r.combat_damage();
}

/// Arm with Aether: the granted trigger fires on combat damage to an opponent, asks (optional), and on accept
/// returns the opponent's creature to ITS OWNER's hand (CR 603.1, CR 608.2d, CR 611.2c).
#[test]
fn arm_with_aether_accept_returns_victim() {
    let (mut r, a, _b, victim, spell) = arm_scenario();
    arm_to_trigger(&mut r, a, spell);
    assert!(matches!(r.state().waiting_for, WaitingFor::OptionalEffectChoice { player: P0, .. }), "{:?}", r.state().waiting_for);
    assert_eq!(r.state().objects[&victim].zone, Zone::Battlefield, "reach guard: nothing returned before the choice");
    r.act(GameAction::DecideOptionalEffect { accept: true }).unwrap();
    r.advance_until_stack_empty();
    assert_eq!(r.state().objects[&victim].zone, Zone::Hand, "victim returned to hand");
    assert!(r.state().players[1].hand.contains(&victim), "in its owner's (P1) hand");
    assert_eq!(r.life(P1), 18, "reach guard: the 2 combat damage was dealt");
}

#[test]
fn arm_with_aether_decline_keeps_victim() {
    let (mut r, a, _b, victim, spell) = arm_scenario();
    arm_to_trigger(&mut r, a, spell);
    assert!(matches!(r.state().waiting_for, WaitingFor::OptionalEffectChoice { player: P0, .. }));
    r.act(GameAction::DecideOptionalEffect { accept: false }).unwrap();
    r.advance_until_stack_empty();
    assert_eq!(r.state().objects[&victim].zone, Zone::Battlefield);
    assert_eq!(r.life(P1), 18);
}

/// Entangler: the Aura is cast through the pipeline onto P1's creature; it can then block three attackers,
/// while an unenchanted P1 creature is limited to one (CR 509.1a, CR 509.1b).
#[test]
fn entangler_lets_enchanted_creature_block_three() {
    let mut s = GameScenario::new();
    s.at_phase(Phase::PreCombatMain);
    let atk: Vec<ObjectId> = (0..3).map(|i| s.add_creature(P0, &format!("Insect {i}"), 1, 1).id()).collect();
    let host = s.add_creature(P1, "Host", 1, 6).id();
    let plain = s.add_creature(P1, "Plain", 1, 6).id();
    let aura = s
        .add_spell_to_hand_from_oracle(P0, "Entangler", false, ENTANGLER)
        .as_enchantment()
        .with_subtypes(vec!["Aura"])
        // card-data.json carries the "Enchant creature" line as a keywords entry; the builder does not derive it.
        .with_keyword(engine::types::keywords::Keyword::Enchant(engine::types::ability::TargetFilter::Typed(
            engine::types::ability::TypedFilter::creature(),
        )))
        .id();
    let mut r = s.build();
    let o = r.cast(aura).target_object(host).resolve();
    assert!(o.state().battlefield.contains(&aura), "reach guard: Aura resolved");
    assert_eq!(
        o.state().objects[&aura].attached_to,
        Some(engine::game::game_object::AttachTarget::Object(host)),
        "reach guard: attached to Host"
    );
    pass_to(&mut r, |w| matches!(w, WaitingFor::DeclareAttackers { .. }));
    r.act(GameAction::DeclareAttackers { attacks: atk.iter().map(|i| (*i, AttackTarget::Player(P1))).collect(), bands: vec![] }).unwrap();
    pass_to(&mut r, |w| matches!(w, WaitingFor::DeclareBlockers { .. }));
    match &r.state().waiting_for {
        WaitingFor::DeclareBlockers { block_capacities, .. } => {
            assert_eq!(block_capacities.get(&host), Some(&None), "enchanted: any number");
            assert_eq!(block_capacities.get(&plain), Some(&Some(1)), "control: unenchanted limited to one");
        }
        o => panic!("{o:?}"),
    }
    assert!(engine::game::combat::validate_blockers_for_player(r.state(), P1, &[(plain, atk[0]), (plain, atk[1])]).is_err(), "control rejected");
    r.declare_blockers(&[(host, atk[0]), (host, atk[1]), (host, atk[2])]).expect("three blocks accepted");
    let c = r.state().combat.as_ref().unwrap();
    for i in &atk {
        assert_eq!(c.blocker_assignments.get(i), Some(&vec![host]), "each attacker blocked by Host");
    }
}

fn lost_days_run(top: bool) {
    let mut s = GameScenario::new();
    s.at_phase(Phase::PreCombatMain);
    let c = s.add_creature(P0, "Stolen", 2, 2).id();
    s.add_card_to_library_top(P1, "L1");
    s.add_card_to_library_top(P1, "L2");
    s.add_card_to_library_top(P1, "L3");
    let spell = s.add_spell_to_hand_from_oracle(P0, "Lost Days", true, LOST_DAYS).id();
    let mut r = s.build();
    // P0 controls the creature but P1 owns it: "the owner ... puts it" must make P1 the chooser (CR 108.3, CR 608.2d).
    r.state_mut().objects.get_mut(&c).unwrap().owner = P1;
    let o = r.cast(spell).target_object(c).resolve();
    match o.final_waiting_for() {
        WaitingFor::TopOrBottomChoice { player, object_id, .. } => {
            assert_eq!(*player, P1, "owner chooses, not the caster");
            assert_eq!(*object_id, c);
        }
        w => panic!("expected TopOrBottomChoice, got {w:?}"),
    }
    r.act(GameAction::ChooseTopOrBottom { top }).unwrap();
    r.advance_until_stack_empty();
    let lib = &r.state().players[1].library;
    assert_eq!(lib.len(), 4, "creature now in P1's library");
    if top {
        assert_eq!(lib[1], c, "second from the top (CR 401.7)");
    } else {
        assert_eq!(*lib.last().unwrap(), c, "on the bottom");
    }
    assert!(!r.state().battlefield.contains(&c));
    let clues = r.state().battlefield.iter().filter(|i| { let o = &r.state().objects[*i]; o.name == "Clue" && o.controller == P0 }).count();
    assert_eq!(clues, 1, "caster creates one Clue");
    assert!(matches!(r.state().waiting_for, WaitingFor::Priority { .. }) && r.state().stack.is_empty());
}

#[test]
fn lost_days_second_from_top() { lost_days_run(true); }
#[test]
fn lost_days_bottom() { lost_days_run(false); }

/// Ral, Crackling Wit -10: the emblem grants storm to P0's instants and sorceries (CR 702.40a, CR 114.1).
#[test]
fn ral_emblem_gives_storm() {
    let mut s = GameScenario::new();
    s.at_phase(Phase::PreCombatMain);
    for n in ["x1", "x2", "x3", "x4"] { s.add_card_to_library_top(P0, n); }
    // loyalty 10 so that the -10 is payable; printed loyalty is 4 (fixture setup only).
    let ral = s.add_planeswalker_from_oracle(P0, "Ral, Crackling Wit", "Ral", 10, RAL).id();
    let a = s.add_spell_to_hand_from_oracle(P0, "Gain A", true, "You gain 1 life.").id();
    let b = s.add_spell_to_hand_from_oracle(P0, "Gain B", true, "You gain 1 life.").id();
    let c = s.add_spell_to_hand_from_oracle(P0, "Gain C", false, "You gain 1 life.").id();
    let mut r = s.build();
    let hand_before = r.state().players[0].hand.len();
    let res = r.activate(ral, 2).resolve();
    assert!(matches!(res.state().waiting_for, WaitingFor::Priority { .. }));
    assert_eq!(res.state().players[0].hand.len(), hand_before + 3, "drew three cards");
    let emblems: Vec<_> = res.state().objects.values().filter(|o| o.is_emblem && o.zone == Zone::Command && o.controller == P0).collect();
    assert_eq!(emblems.len(), 1, "one emblem under P0's control");
    let base = r.life(P0);
    r.cast(a).resolve();
    assert_eq!(r.life(P0), base + 1, "first spell: storm count 0, no copy");
    r.cast(b).resolve();
    assert_eq!(r.life(P0), base + 1 + 2, "second spell: one prior spell, one copy");
    r.cast(c).resolve();
    assert_eq!(r.life(P0), base + 1 + 2 + 3, "sorcery too: two prior spells, two copies");
}
