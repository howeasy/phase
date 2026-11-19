use engine::analysis::resource::loop_states_equal_modulo_resources;
use engine::game::combat::{apply_resolved_combat_membership, AttackTarget};
use engine::game::effects::token::apply_resolved_token_creation;
use engine::game::game_object::ObjectIncarnationRefExt;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::types::actions::GameAction;
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, GameState, PersistedGameState, StackEntryKind, WaitingFor,
};
use engine::types::identifiers::{ObjectId, ObjectIncarnationRef};
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::resolved_commands::{ResolvedCombatMembershipEdit, ResolvedRulesCommand};
use engine::types::zones::Zone;

const DRUID: &str = "When this creature dies, if it was blocked this turn, you gain 4 life.";

const HERO: &str = "Banding (Any creatures with banding, and up to one without, can attack in a band. Bands are blocked as a group. If any creatures with banding you control are blocking or being blocked by a creature, you divide that creature's combat damage, not its controller, among any of the creatures it's being blocked by or is blocking.)";
const ARTILLERIST: &str = "Whenever you discard one or more cards, this creature deals that much damage to each opponent.\nCycling {1}{R} ({1}{R}, Discard this card: Draw a card.)\nWhen you cycle this card, it deals 1 damage to each opponent.";
const WALL: &str = "Defender (This creature can't attack.)";
const BLADE: &str = "Destroy target nonblack creature.";
const BEAUTY: &str = "Cast this spell only during the declare blockers step.\nTarget unblocked attacking creature becomes blocked. (This spell works on creatures that can't be blocked.)\nDraw a card at the beginning of the next turn's upkeep.";
const MIRROR: &str = "Cast this spell only during the declare blockers step.\nFor each creature attacking you or a planeswalker you control, create a token that's a copy of that creature and that's blocking that creature. Exile those tokens at end of combat.";
const UNSUMMON: &str = "Return target creature to its owner's hand.";
const MALICE: &str = "Until end of turn, target creature gains \"When this creature dies, return it to the battlefield tapped under its owner's control with a +1/+1 counter on it.\"";
const ASSAULT: &str = "Untap all creatures that attacked this turn. After this main phase, there is an additional combat phase followed by an additional main phase.";

fn cost(generic: u32, shards: &[ManaCostShard]) -> ManaCost {
    ManaCost::Cost {
        generic,
        shards: shards.to_vec(),
    }
}

fn druid(scenario: &mut GameScenario, player: PlayerId) -> ObjectId {
    scenario
        .add_creature_from_oracle(player, "Fyndhorn Druid", 2, 2, DRUID)
        .with_subtypes(vec!["Elf", "Druid"])
        .with_mana_cost(cost(2, &[ManaCostShard::Green]))
        .id()
}

fn wall(scenario: &mut GameScenario) -> ObjectId {
    scenario
        .add_creature_from_oracle(P1, "Wall of Wood", 0, 3, WALL)
        .with_subtypes(vec!["Wall"])
        .with_mana_cost(cost(0, &[ManaCostShard::Green]))
        .id()
}

fn doom_blade(scenario: &mut GameScenario) -> ObjectId {
    scenario
        .add_spell_to_hand_from_oracle(P0, "Doom Blade", true, BLADE)
        .with_mana_cost(cost(1, &[ManaCostShard::Black]))
        .id()
}

fn lands<const N: usize>(
    scenario: &mut GameScenario,
    player: PlayerId,
    color: ManaColor,
) -> [ObjectId; N] {
    std::array::from_fn(|_| scenario.add_basic_land(player, color))
}

fn scenario() -> GameScenario {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.with_library_top(P1, &["Forest", "Forest"]);
    scenario
}

fn pass(runner: &mut GameRunner) -> Vec<GameEvent> {
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "expected priority in {:?}, got {:?}",
        runner.state().phase,
        runner.state().waiting_for
    );
    runner
        .act(GameAction::PassPriority)
        .expect("legal priority pass")
        .events
}

fn priority(runner: &mut GameRunner, player: PlayerId) {
    if !matches!(runner.state().waiting_for, WaitingFor::Priority { player: p } if p == player) {
        pass(runner);
    }
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player: p } if p == player)
    );
}

fn tap(runner: &mut GameRunner, lands: &[ObjectId]) {
    for &source_id in lands {
        runner
            .act(GameAction::ActivateAbility {
                source_id,
                ability_index: 0,
                payment_mode: CastPaymentMode::Auto,
            })
            .expect("activate basic land mana ability");
    }
}

fn attack_and_block(runner: &mut GameRunner, attacker: ObjectId, blocks: &[(ObjectId, ObjectId)]) {
    runner.advance_to_combat();
    assert_eq!(runner.state().phase, Phase::DeclareAttackers);
    runner
        .declare_attackers(&[(attacker, AttackTarget::Player(P1))])
        .expect("declare attacker");
    submit_blocks(runner, blocks);
}

fn submit_blocks(runner: &mut GameRunner, blocks: &[(ObjectId, ObjectId)]) {
    for _ in 0..8 {
        match runner.state().waiting_for {
            WaitingFor::DeclareBlockers { player: P1, .. } => {
                runner
                    .declare_blockers(blocks)
                    .expect("legal blocker declaration");
                assert_eq!(runner.state().phase, Phase::DeclareBlockers);
                return;
            }
            WaitingFor::Priority { .. } if runner.state().phase == Phase::DeclareBlockers => {
                assert!(
                    blocks.is_empty(),
                    "engine skipped a required blocker prompt"
                );
                return;
            }
            WaitingFor::Priority { .. } => {
                pass(runner);
            }
            ref other => panic!("unexpected prompt before blocker declaration: {other:?}"),
        }
    }
    panic!("did not reach declare blockers");
}

// `advance_to_phase` calls auto_advance on the current phase before passing,
// which opens blocker declaration again when attackers are still present.
fn pass_to_phase(runner: &mut GameRunner, phase: Phase) {
    for _ in 0..40 {
        if runner.state().phase == phase {
            return;
        }
        pass(runner);
    }
    panic!("priority passes did not reach {phase:?}");
}

fn assert_block(state: &GameState, attacker: ObjectId, blocked: bool, blockers: &[ObjectId]) {
    let combat = state.combat.as_ref().expect("in combat");
    let entry = combat
        .attackers
        .iter()
        .find(|entry| entry.object_id == attacker)
        .expect("declared attacker is present");
    assert_eq!(entry.blocked, blocked);
    assert_eq!(
        combat
            .blocker_assignments
            .get(&attacker)
            .map_or(&[][..], Vec::as_slice),
        blockers
    );
}

fn life(runner: &GameRunner, player: PlayerId) -> i32 {
    runner
        .state()
        .players
        .iter()
        .find(|p| p.id == player)
        .expect("player")
        .life
}

fn kill(
    runner: &mut GameRunner,
    blade: ObjectId,
    victim: ObjectId,
    swamps: &[ObjectId],
) -> ObjectIncarnationRef {
    let old = ObjectIncarnationRef::from_object(&runner.state().objects[&victim]);
    priority(runner, P0);
    tap(runner, swamps);
    runner.cast(blade).target_object(victim).commit();
    assert_eq!(
        runner
            .state()
            .stack
            .last()
            .expect("Doom Blade on stack")
            .source_id,
        blade
    );
    let mut events = pass(runner);
    events.extend(pass(runner));
    assert!(events.iter().any(|event| matches!(event, GameEvent::ZoneChanged {
        object_id, from: Some(Zone::Battlefield), to: Zone::Graveyard, record,
    } if *object_id == victim && record.trigger_source_context().is_some_and(|context| context.identity.reference == old))));
    assert_eq!(
        runner.state().objects[&victim].zone,
        Zone::Graveyard,
        "Doom Blade killed the intended creature"
    );
    assert_ne!(runner.state().objects[&victim].incarnation, old.incarnation);
    assert_eq!(
        runner.state().lki_by_incarnation[&victim][&old.incarnation].name,
        "Fyndhorn Druid"
    );
    old
}

fn assert_trigger(state: &GameState, source: ObjectIncarnationRef, controller: PlayerId) {
    let entry = state
        .stack
        .last()
        .expect("blocked Druid dies trigger missing from stack");
    assert_eq!(entry.source_id, source.object_id);
    assert_eq!(entry.controller, controller);
    assert!(matches!(
        entry.kind,
        StackEntryKind::TriggeredAbility { .. }
    ));
    let context = entry
        .ability()
        .and_then(|a| a.trigger_source.as_ref())
        .expect("dies trigger must carry LKI");
    assert_eq!(context.identity.reference, source);
}

fn dies(
    runner: &mut GameRunner,
    blade: ObjectId,
    victim: ObjectId,
    swamps: &[ObjectId],
    controller: PlayerId,
    gain: i32,
) {
    let before = [life(runner, P0), life(runner, P1)];
    let old = kill(runner, blade, victim, swamps);
    if gain == 0 {
        // CR 603.4: an unblocked incarnation must not put its trigger on the stack.
        assert!(
            runner.state().stack.is_empty(),
            "unblocked Druid incorrectly triggered"
        );
    } else {
        assert_trigger(runner.state(), old, controller);
        assert_eq!(
            [life(runner, P0), life(runner, P1)],
            before,
            "life gain must wait for resolution"
        );
        runner.advance_until_stack_empty();
    }
    assert!(runner.state().stack.is_empty());
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert_eq!(
        life(runner, P0) - before[0],
        if controller == P0 { gain } else { 0 }
    );
    assert_eq!(
        life(runner, P1) - before[1],
        if controller == P1 { gain } else { 0 }
    );
}

#[test]
fn declared_block_persists_after_combat() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    attack_and_block(&mut runner, druid, &[(wall, druid)]);
    assert_block(runner.state(), druid, true, &[wall]);
    pass_to_phase(&mut runner, Phase::PostCombatMain);
    assert!(runner.state().combat.is_none());
    dies(&mut runner, blade, druid, &swamps, P0, 4);
}

#[test]
fn a_declared_blocker_was_not_itself_blocked() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P1);
    let attacker = setup
        .add_creature(P0, "Grizzly Bears", 2, 2)
        .with_subtypes(vec!["Bear"])
        .with_mana_cost(cost(1, &[ManaCostShard::Green]))
        .id();
    let blade = doom_blade(&mut setup);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    attack_and_block(&mut runner, attacker, &[(druid, attacker)]);
    assert_block(runner.state(), attacker, true, &[druid]);
    dies(&mut runner, blade, druid, &swamps, P1, 0);
}

#[test]
fn removing_a_blocker_before_damage_does_not_erase_the_attackers_history() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let unsummon = setup
        .add_spell_to_hand_from_oracle(P0, "Unsummon", true, UNSUMMON)
        .with_mana_cost(cost(0, &[ManaCostShard::Blue]))
        .id();
    let island = lands::<1>(&mut setup, P0, ManaColor::Blue);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    attack_and_block(&mut runner, druid, &[(wall, druid)]);
    priority(&mut runner, P0);
    tap(&mut runner, &island);
    runner
        .cast(unsummon)
        .target_object(wall)
        .resolve()
        .assert_zone(&[wall], Zone::Hand);
    assert_eq!(runner.state().phase, Phase::DeclareBlockers);
    assert_block(runner.state(), druid, true, &[]);
    let defending_life = life(&runner, P1);
    pass_to_phase(&mut runner, Phase::PostCombatMain);
    assert_eq!(
        life(&runner, P1),
        defending_life,
        "CR 510.1c: no combat damage through the removed blocker"
    );
    dies(&mut runner, blade, druid, &swamps, P0, 4);
}

#[test]
fn marked_blocked_by_effect_without_any_blocker_and_its_replay() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let _eligible_but_undeclared = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let beauty = setup
        .add_spell_to_hand_from_oracle(P1, "Dazzling Beauty", true, BEAUTY)
        .with_mana_cost(cost(2, &[ManaCostShard::White]))
        .id();
    let plains = lands::<3>(&mut setup, P1, ManaColor::White);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    attack_and_block(&mut runner, druid, &[]);
    assert_block(runner.state(), druid, false, &[]);
    let before = runner.state().clone();
    let journal_len = before.resolved_rules_journal.entries().len();
    priority(&mut runner, P1);
    tap(&mut runner, &plains);
    runner
        .cast(beauty)
        .target_object(druid)
        .resolve()
        .assert_zone(&[beauty], Zone::Graveyard);
    assert_eq!(runner.state().phase, Phase::DeclareBlockers);
    assert_block(runner.state(), druid, true, &[]);
    let command = runner
        .state()
        .resolved_rules_journal
        .entries()
        .iter()
        .skip(journal_len)
        .filter_map(|entry| {
            let Some(ResolvedRulesCommand::CombatMembership(command)) = &entry.command else {
                return None;
            };
            Some(command)
        })
        .find(|command| command.edit == ResolvedCombatMembershipEdit::MarkBlocked)
        .expect("Dazzling Beauty recorded a blocked transition");
    assert_eq!(
        command.object,
        ObjectIncarnationRef::from_object(&before.objects[&druid])
    );
    let mut replay = before.clone();
    apply_resolved_combat_membership(&mut replay, command)
        .expect("recorded blocked transition replays");
    assert_block(&replay, druid, true, &[]);
    dies(&mut runner, blade, druid, &swamps, P0, 4);
    dies(
        &mut GameRunner::from_state(replay),
        blade,
        druid,
        &swamps,
        P0,
        4,
    );
    dies(
        &mut GameRunner::from_state(before),
        blade,
        druid,
        &swamps,
        P0,
        0,
    );
}

#[test]
fn a_creature_entering_blocking_makes_the_attacker_blocked() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let _eligible_but_undeclared = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let mirror = setup
        .add_spell_to_hand_from_oracle(P1, "Mirror Match", true, MIRROR)
        .with_mana_cost(cost(4, &[ManaCostShard::Blue, ManaCostShard::Blue]))
        .id();
    let islands = lands::<6>(&mut setup, P1, ManaColor::Blue);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    attack_and_block(&mut runner, druid, &[]);
    assert_block(runner.state(), druid, false, &[]);
    let mut replay = runner.state().clone();
    let journal_len = replay.resolved_rules_journal.entries().len();
    priority(&mut runner, P1);
    tap(&mut runner, &islands);
    runner
        .cast(mirror)
        .resolve()
        .assert_zone(&[mirror], Zone::Graveyard);
    assert_eq!(runner.state().phase, Phase::DeclareBlockers);
    let blockers = &runner.state().combat.as_ref().unwrap().blocker_assignments[&druid];
    let &[token] = blockers.as_slice() else {
        panic!("Mirror Match must put exactly one token in as blocker")
    };
    assert!(runner.state().objects[&token].is_token);
    assert_eq!(runner.state().objects[&token].controller, P1);
    assert!(!runner.state().creatures_blocked_this_turn.contains(&token));
    assert_block(runner.state(), druid, true, &[token]);
    // Replay the actual creation and placement on the pre-cast state, which
    // has no opportunity to inherit a live write to history.
    let entries = || {
        runner
            .state()
            .resolved_rules_journal
            .entries()
            .iter()
            .skip(journal_len)
    };
    let creation = entries()
        .filter_map(|entry| {
            let Some(ResolvedRulesCommand::TokenCreation(command)) = &entry.command else {
                return None;
            };
            Some(command)
        })
        .find(|command| command.object.object_id == token)
        .expect("Mirror Match recorded the token's creation");
    let placement = entries()
        .filter_map(|entry| {
            let Some(ResolvedRulesCommand::CombatMembership(command)) = &entry.command else {
                return None;
            };
            Some(command)
        })
        .find(|command| command.object.object_id == token)
        .expect("Mirror Match recorded the token's placement");
    assert_eq!(
        placement.edit,
        ResolvedCombatMembershipEdit::Block {
            resulting_attacker: druid,
            expected_attacker_blocked: false,
        }
    );
    apply_resolved_token_creation(&mut replay, creation).expect("replay real token creation");
    apply_resolved_combat_membership(&mut replay, placement).expect("replay real token placement");
    assert_block(&replay, druid, true, &[token]);
    dies(&mut runner, blade, druid, &swamps, P0, 4);
    dies(
        &mut GameRunner::from_state(replay),
        blade,
        druid,
        &swamps,
        P0,
        4,
    );
}

#[test]
fn new_incarnation_does_not_inherit_history_but_the_original_trigger_still_resolves() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let blade_again = doom_blade(&mut setup);
    let malice = setup
        .add_spell_to_hand_from_oracle(P0, "Undying Malice", true, MALICE)
        .with_mana_cost(cost(0, &[ManaCostShard::Black]))
        .id();
    let swamps = lands::<5>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    attack_and_block(&mut runner, druid, &[(wall, druid)]);
    pass_to_phase(&mut runner, Phase::PostCombatMain);
    priority(&mut runner, P0);
    tap(&mut runner, &swamps[..1]);
    runner.cast(malice).target_object(druid).resolve();
    assert_eq!(runner.state().phase, Phase::PostCombatMain);

    let before = life(&runner, P0);
    let old = kill(&mut runner, blade, druid, &swamps[1..3]);
    // CR 603.3b: The same controller puts the life trigger below the return.
    let WaitingFor::OrderTriggers {
        player: P0,
        triggers,
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected both dies triggers: {:?}",
            runner.state().waiting_for
        )
    };
    assert_eq!(triggers.len(), 2);
    assert!(triggers.iter().all(|entry| entry.source_id == druid));
    let gain_index = triggers
        .iter()
        .position(|entry| entry.description.contains("4 life"))
        .expect("printed life-gain trigger offered");
    runner
        .act(GameAction::OrderTriggers {
            order: vec![gain_index, 1 - gain_index],
        })
        .expect("order return above gain");
    assert_eq!(runner.state().stack.len(), 2);
    let original_entry = runner.state().stack[0].id;
    for _ in 0..2 {
        pass(&mut runner);
    }

    // CR 400.7 + CR 608.2h: The same card is back, but the old stack entry
    // must recheck against the exact departed incarnation.
    assert_eq!(runner.state().objects[&druid].zone, Zone::Battlefield);
    assert!(runner.state().objects[&druid].tapped);
    let new = ObjectIncarnationRef::from_object(&runner.state().objects[&druid]);
    assert_ne!(new, old);
    assert_eq!(runner.state().stack.len(), 1);
    assert_eq!(runner.state().stack[0].id, original_entry);
    assert_trigger(runner.state(), old, P0);
    assert_eq!(life(&runner, P0), before);
    // The pending trigger makes the departed stamp observable to a loop
    // comparison. A removal-only control cannot be distinguished by any
    // replacement's live history if pruning loses the departed stamp.
    let mut wrong_epoch = runner.state().clone();
    assert!(loop_states_equal_modulo_resources(
        runner.state(),
        &wrong_epoch
    ));
    assert!(wrong_epoch.attackers_blocked_this_turn.remove(&old));
    assert!(
        !loop_states_equal_modulo_resources(runner.state(), &wrong_epoch),
        "loop projection dropped the pending trigger's departed blocked attacker"
    );
    assert!(wrong_epoch.attackers_blocked_this_turn.insert(new));
    assert!(!loop_states_equal_modulo_resources(
        runner.state(),
        &wrong_epoch
    ));
    // Cross the real save/restore boundary with the new incarnation already
    // live and the old trigger still pending.
    let saved = serde_json::to_vec(&PersistedGameState::capture(runner.state().clone()))
        .expect("encode live game");
    let persisted: PersistedGameState = serde_json::from_slice(&saved).expect("decode live game");
    let mut restored =
        GameRunner::from_state(persisted.into_game_state().expect("restore live game"));
    assert_trigger(restored.state(), old, P0);
    restored.advance_until_stack_empty();
    assert_eq!(life(&restored, P0), before + 4);
    let mut dies_again_while_old_pending = GameRunner::from_state(runner.state().clone());
    // Let r1 die above r0's old trigger. Generic latest LKI now describes r1.
    let new_death = kill(
        &mut dies_again_while_old_pending,
        blade_again,
        druid,
        &swamps[3..],
    );
    assert_eq!(new_death, new);
    let later_state = dies_again_while_old_pending.state();
    assert_eq!(
        later_state.lki_cache[&druid]
            .counters
            .get(&CounterType::Plus1Plus1),
        Some(&1)
    );
    assert!(!later_state.lki_by_incarnation[&druid][&old.incarnation]
        .counters
        .contains_key(&CounterType::Plus1Plus1));
    assert_eq!(dies_again_while_old_pending.state().stack.len(), 1);
    assert_eq!(
        dies_again_while_old_pending.state().stack[0].id,
        original_entry
    );
    assert_trigger(dies_again_while_old_pending.state(), old, P0);
    dies_again_while_old_pending.advance_until_stack_empty();
    assert_eq!(life(&dies_again_while_old_pending, P0), before + 4);
    runner.advance_until_stack_empty();
    assert_eq!(life(&runner, P0), before + 4);
    dies(&mut runner, blade_again, druid, &swamps[3..], P0, 0);
}

#[test]
fn a_second_unblocked_combat_does_not_erase_the_first_block() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let assault = setup
        .add_spell_to_hand_from_oracle(P0, "Relentless Assault", false, ASSAULT)
        .with_mana_cost(cost(2, &[ManaCostShard::Red, ManaCostShard::Red]))
        .id();
    let mountains = lands::<4>(&mut setup, P0, ManaColor::Red);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    let turn = runner.state().turn_number;
    attack_and_block(&mut runner, druid, &[(wall, druid)]);
    assert_block(runner.state(), druid, true, &[wall]);
    pass_to_phase(&mut runner, Phase::PostCombatMain);
    assert!(runner.state().objects[&druid].tapped);
    priority(&mut runner, P0);
    tap(&mut runner, &mountains);
    runner
        .cast(assault)
        .resolve()
        .assert_zone(&[assault], Zone::Graveyard);
    assert!(!runner.state().objects[&druid].tapped);
    attack_and_block(&mut runner, druid, &[]);
    assert_eq!(
        runner.state().turn_number,
        turn,
        "CR 500.8: additional combat is in the same turn"
    );
    assert_block(runner.state(), druid, false, &[]);
    dies(&mut runner, blade, druid, &swamps, P0, 4);
}

#[test]
fn blocked_history_does_not_survive_the_turn_boundary() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    let old = ObjectIncarnationRef::from_object(&runner.state().objects[&druid]);
    let turn = runner.state().turn_number;
    attack_and_block(&mut runner, druid, &[(wall, druid)]);
    assert_block(runner.state(), druid, true, &[wall]);
    pass_to_phase(&mut runner, Phase::Upkeep);
    assert_eq!(runner.state().phase, Phase::Upkeep);
    assert_eq!(runner.state().active_player, P1);
    assert_eq!(runner.state().turn_number, turn + 1);
    assert_eq!(
        ObjectIncarnationRef::from_object(&runner.state().objects[&druid]),
        old
    );
    dies(&mut runner, blade, druid, &swamps, P0, 0);
}

#[test]
fn a_declaration_against_another_band_member_blocks_the_druid() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let hero = setup
        .add_creature(P0, "Benalish Hero", 1, 1)
        .from_oracle_text_with_keywords(&["Banding"], HERO)
        .with_subtypes(vec!["Human", "Soldier"])
        .with_mana_cost(cost(0, &[ManaCostShard::White]))
        .id();
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    runner.advance_to_combat();
    // CR 702.22c + CR 702.22h: Declare the band, then declare a block against
    // only the Hero; the Druid is blocked by propagation.
    runner
        .act(GameAction::DeclareAttackers {
            attacks: vec![
                (hero, AttackTarget::Player(P1)),
                (druid, AttackTarget::Player(P1)),
            ],
            bands: vec![vec![hero, druid]],
        })
        .expect("declare legal attacking band");
    submit_blocks(&mut runner, &[(wall, hero)]);
    assert_block(runner.state(), hero, true, &[wall]);
    assert_block(runner.state(), druid, true, &[wall]);
    dies(&mut runner, blade, druid, &swamps, P0, 4);
}

#[test]
fn history_is_visible_during_cleanup_priority_before_the_next_turn() {
    let mut setup = scenario();
    let druid = druid(&mut setup, P0);
    let wall = wall(&mut setup);
    let blade = doom_blade(&mut setup);
    let artillerist = setup
        .add_creature(P0, "Magmakin Artillerist", 1, 4)
        .from_oracle_text_with_keywords(&["Cycling"], ARTILLERIST)
        .with_subtypes(vec!["Elemental", "Pirate"])
        .with_mana_cost(cost(2, &[ManaCostShard::Red]))
        .id();
    let discard = setup
        .add_land_to_hand(P0, "Forest")
        .with_subtypes(vec!["Forest"])
        .id();
    setup.with_cards_in_hand(P0, &["Forest"; 6]);
    let swamps = lands::<2>(&mut setup, P0, ManaColor::Black);
    let mut runner = setup.build();
    let turn = runner.state().turn_number;
    attack_and_block(&mut runner, druid, &[(wall, druid)]);
    pass_to_phase(&mut runner, Phase::Cleanup);
    assert_eq!(runner.state().phase, Phase::Cleanup);
    assert_eq!(runner.state().turn_number, turn);
    // CR 514.1 + CR 514.3a: the eighth card forces a discard. Its
    // printed trigger creates priority during this same cleanup step.
    let WaitingFor::DiscardToHandSize {
        player: P0,
        count: 1,
        cards,
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected one cleanup discard: {:?}",
            runner.state().waiting_for
        )
    };
    assert!(cards.contains(&discard));
    runner
        .act(GameAction::SelectCards {
            cards: vec![discard],
        })
        .expect("choose the Forest to discard");
    assert_eq!(runner.state().objects[&discard].zone, Zone::Graveyard);
    assert_eq!(runner.state().phase, Phase::Cleanup);
    assert_eq!(
        runner
            .state()
            .stack
            .last()
            .expect("pending discard trigger")
            .source_id,
        artillerist
    );
    let before = life(&runner, P0);
    let old = kill(&mut runner, blade, druid, &swamps);
    assert_trigger(runner.state(), old, P0);
    for _ in 0..2 {
        pass(&mut runner);
    }
    assert_eq!(life(&runner, P0), before + 4);
    assert_eq!(runner.state().turn_number, turn);
    assert_eq!(runner.state().phase, Phase::Cleanup);
    assert_eq!(
        runner
            .state()
            .stack
            .last()
            .expect("discard trigger still pending")
            .source_id,
        artillerist
    );
    let defending_life = life(&runner, P1);
    runner.advance_until_stack_empty();
    assert_eq!(life(&runner, P1), defending_life - 1);
}
