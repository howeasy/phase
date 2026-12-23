//! Token-creation origin capture and propagation, mostly observed at production
//! pauses, and for some cards on the `TokenCreated` events themselves.

use engine::game::casting::activated_ability_definitions;
use engine::game::combat::AttackTarget;
use engine::game::deck_loading::momir_emblem_ability;
use engine::game::derived_views::ClientGameStateRef;
use engine::game::effects::create_emblem::grant_emblem;
use engine::game::game_object::ObjectIncarnationRefExt;
use engine::game::merge::MergeSide;
use engine::game::object_reads::Reader;
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::game::transform::transform_permanent;
use engine::game::visibility::{
    filter_events_for_viewer, filter_state_for_unseated_viewer, filter_state_for_viewer,
    filter_state_for_viewer_with_hand_disclosure, HandDisclosure,
};
use engine::types::ability::{
    AbilityCost, CopyTargetPurpose, Effect, PrintedClause, PrintedProducer, PtValue, TargetRef,
};
use engine::types::actions::{AlternativeCastDecision, GameAction, ReplacementAutoChoice};
use engine::types::card::CardFace;
use engine::types::card_type::{CardType, CoreType};
use engine::types::counter::CounterType;
use engine::types::display_only::DisplayOnly;
use engine::types::events::GameEvent;
use engine::types::game_state::{
    CastPaymentMode, CastingVariant, DistributionScope, DistributionUnit, GameState, PayCostKind,
    PendingTriggerOrder, PersistedGameState, ReplacementAutoChoiceId,
    ReplacementAutoChoiceIdentity, ReplacementChoiceKind, TrustedGameStateEnvelope, WaitingFor,
    ZoneOpponentChooserPurpose,
};
use engine::types::identifiers::{ObjectId, ObjectIncarnationRef};
use engine::types::keywords::Keyword;
use engine::types::mana::{ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::proposed_event::ProposedEvent;
use engine::types::resolution::ResolutionFrame;
use engine::types::resolved_commands::{ResolvedRulesCommand, ResolvedTokenBody};
use engine::types::token_spec::TokenCreationOrigin;
use engine::types::zones::Zone;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::support::{install_synthetic_card_db, shared_card_db};

const P2: PlayerId = PlayerId(2);

// Verbatim Oracle text (MTGJSON 5.3.0+20261004).
const HEARTS_DESIRE: &str = "Create a 1/1 white Human creature token. (Then exile this card. You may cast the creature later from exile.)";
const PEREGRIN_TOOK: &str = "If one or more tokens would be created under your control, those tokens plus an additional Food token are created instead. (It's an artifact with \"{2}, {T}, Sacrifice this token: You gain 3 life.\")\nSacrifice three Foods: Draw a card.";
const PARALLEL_LIVES: &str = "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.";
const DOUBLING_SEASON: &str = "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.\nIf an effect would put one or more counters on a permanent you control, it puts twice that many of those counters on that permanent instead.";
const DIVINE_VISITATION: &str = "If one or more creature tokens would be created under your control, that many 4/4 white Angel creature tokens with flying and vigilance are created instead.";
const WORDS_OF_WILDING: &str = "{1}: The next time you would draw a card this turn, create a 2/2 green Bear creature token instead.";
const DIVINATION: &str = "Draw two cards.";
const GOBLIN_INSTIGATOR: &str =
    "When this creature enters, create a 1/1 red Goblin creature token.";
const LAZOTEP_PLATING: &str = "Amass Zombies 1. (Put a +1/+1 counter on an Army you control. It's also a Zombie. If you don't control an Army, create a 0/0 black Zombie Army creature token first.)\nYou and permanents you control gain hexproof until end of turn. (You and they can't be the targets of spells or abilities your opponents control.)";
const WARDEN_ORACLE: &str = "At the beginning of your end step, put a +1/+1 counter on this creature.\nWhenever another nontoken creature you control enters, it endures X, where X is the number of counters on this creature. (Put X +1/+1 counters on the creature that entered or create an X/X white Spirit creature token.)";
const JACES_MACHINATIONS: &str = "Until end of turn, you may activate loyalty abilities of Jace planeswalkers you control on any player's turn any time you could cast an instant.\nEmpower Jace 8. (Put eight loyalty counters on a Jace token you control. If you don't control one, first create a blue Jace planeswalker token with \"[\u{2212}1]: Surveil 1\" and \"[\u{2212}3]: Draw a card.\")";
const NOCTURNAL_HUNGER: &str = "Gift a Food (You may promise an opponent a gift as you cast this spell. If you do, they create a Food token before its other effects. It's an artifact with \"{2}, {T}, Sacrifice this token: You gain 3 life.\")\nDestroy target creature. If the gift wasn't promised, you lose 2 life.";
const DELINA_ORACLE: &str = "Whenever Delina attacks, choose target creature you control, then roll a d20.\n1\u{2014}14 | Create a tapped and attacking token that's a copy of that creature, except it's not legendary and it has \"At end of combat, exile this token.\"\n15\u{2014}20 | Create one of those tokens. You may roll again.";
const WARCHIEF_GIANT_ORACLE: &str = "Haste\nMyriad (Whenever this creature attacks, for each opponent other than defending player, you may create a token copy that's tapped and attacking that player or a planeswalker they control. Exile the tokens at end of combat.)";
const BENTHIC_ANOMALY_ORACLE: &str = "Devoid (This card has no color.)\nWhen you cast this spell, for each opponent, choose a creature that player controls. Create a token that's a copy of one of those creatures, except its power is equal to the total power of those creatures, its toughness is equal to the total toughness of those creatures, and it's a colorless Eldrazi creature.";
const JINNIE_FAY: &str = "If you would create one or more tokens, you may instead create that many 2/2 green Cat creature tokens with haste or that many 3/1 green Dog creature tokens with vigilance.";

fn colorless_mana(count: usize) -> Vec<ManaUnit> {
    (0..count)
        .map(|_| ManaUnit::new(ManaType::Colorless, ObjectId(0), false, vec![]))
        .collect()
}

/// Put Jinnie Fay, Jetmir's Second on `player`'s battlefield. Her optional
/// "you may instead" token replacement pauses any token creation under that
/// player's control (CR 614.1a), so the parked proposal can be inspected.
fn add_jinnie_fay(scenario: &mut GameScenario, player: PlayerId) {
    scenario
        .add_creature_from_oracle(player, "Jinnie Fay, Jetmir's Second", 3, 3, JINNIE_FAY)
        .id();
}

/// Seed Mirror Match's {4}{U}{U} after the precombat-main pool emptied
/// (CR 106.4), at the declare-blockers window where it can be cast.
fn give_mirror_match_mana(runner: &mut GameRunner) {
    let mut mana = vec![
        ManaUnit::new(ManaType::Blue, ObjectId(0), false, vec![]),
        ManaUnit::new(ManaType::Blue, ObjectId(0), false, vec![]),
    ];
    mana.extend(colorless_mana(4));
    for unit in mana {
        let _ = runner.state_mut().add_mana_to_pool(P1, unit);
    }
}

fn proposed_create(runner: &GameRunner) -> &ProposedEvent {
    runner
        .state()
        .pending_replacement
        .as_ref()
        .map(|pending| &pending.proposed)
        .expect("a replacement is parked")
}

fn choose_source(runner: &mut GameRunner, source_name: &str) {
    let WaitingFor::ReplacementChoice { candidates, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected ReplacementChoice for {source_name}, got {:?}",
            runner.state().waiting_for
        );
    };
    let index = candidates
        .iter()
        .position(|candidate| candidate.source_name == source_name)
        .unwrap_or_else(|| {
            panic!(
                "{source_name} offered: {:?}",
                candidates
                    .iter()
                    .map(|candidate| candidate.source_name.as_str())
                    .collect::<Vec<_>>()
            )
        });
    runner
        .act(GameAction::ChooseReplacement { index })
        .expect("replacement choice accepted");
}

fn finish_priority(runner: &mut GameRunner) {
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. }
                if runner.state().stack.is_empty()
                    && runner.state().pending_replacement.is_none() =>
            {
                return;
            }
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("priority pass legal");
            }
            WaitingFor::ReplacementChoice { candidates, .. } => {
                // Decline an optional replacement (Jinnie Fay) so the printed
                // token is created; otherwise take the first ordering offer.
                let index = candidates
                    .iter()
                    .position(|candidate| candidate.description == "Decline")
                    .unwrap_or(0);
                runner
                    .act(GameAction::ChooseReplacement { index })
                    .expect("replacement choice accepted");
            }
            WaitingFor::EmpowerJaceChoice { choices, .. } => {
                let chosen = *choices.first().expect("a Jace token is offered");
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![chosen],
                    })
                    .expect("Jace token choice accepted");
            }
            other => panic!("unexpected decision while settling: {other:?}"),
        }
    }
    panic!("stack did not settle: {:?}", runner.state().waiting_for);
}

/// Decline the live optional replacement prompt (Jinnie Fay's accept/decline),
/// returning its events.
fn decline_replacement(runner: &mut GameRunner) -> Vec<GameEvent> {
    let WaitingFor::ReplacementChoice { candidates, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected Jinnie Fay's optional replacement, got {:?}",
            runner.state().waiting_for
        );
    };
    let index = candidates
        .iter()
        .position(|candidate| candidate.description == "Decline")
        .unwrap_or_else(|| {
            panic!(
                "no Decline option offered: {:?}",
                candidates
                    .iter()
                    .map(|candidate| candidate.description.as_str())
                    .collect::<Vec<_>>()
            )
        });
    runner
        .act(GameAction::ChooseReplacement { index })
        .expect("decline replacement choice accepted")
        .events
}

fn token_count(runner: &GameRunner, subtype: &str) -> usize {
    runner
        .state()
        .battlefield
        .iter()
        .filter(|id| {
            let object = &runner.state().objects[id];
            object.is_token && object.card_types.subtypes.iter().any(|s| s == subtype)
        })
        .count()
}

fn token_named(runner: &GameRunner, name: &str) -> usize {
    runner
        .state()
        .battlefield
        .iter()
        .filter(|id| {
            let object = &runner.state().objects[id];
            object.is_token && object.name == name
        })
        .count()
}

/// P2 + P6: Heart's Desire captures the spell's popped stack entry; Peregrin
/// Took's appended Food carries the replacement host's occurrence with no stack
/// entry; the Parallel Lives / Doubling Season multipliers preserve both
/// origins and double every batch.
#[test]
fn hearts_desire_captures_spell_entry_and_replacement_host_origin() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let peregrin = scenario
        .add_creature_from_oracle(P0, "Peregrin Took", 2, 3, PEREGRIN_TOOK)
        .id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, "Heart's Desire", false, HEARTS_DESIRE)
        .id();
    let mut runner = scenario.build();
    let peregrin_occurrence = ObjectIncarnationRef::from_object(&runner.state().objects[&peregrin]);

    let commit = runner.cast(spell).commit();
    let spell_entry = commit.state().stack.back().expect("spell on stack").id;
    let spell_occurrence = ObjectIncarnationRef::from_object(&commit.state().objects[&spell]);
    drop(commit);
    runner.pass_both_players();

    // First ordering prompt: the Human batch carries the spell entry and
    // occurrence. Jinnie Fay's optional replacement does not commute with
    // Peregrin Took's append, so all four replacements are offered.
    let WaitingFor::ReplacementChoice { candidates, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the first ordering prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        candidates.len(),
        4,
        "Peregrin, Parallel Lives, Doubling Season, Jinnie Fay"
    );
    let ProposedEvent::CreateToken { spec, count, .. } = proposed_create(&runner) else {
        panic!("expected CreateToken");
    };
    let human_origin = *spec.creation_origin.get();
    assert_eq!(human_origin.stack_entry, Some(spell_entry));
    assert_eq!(human_origin.source_incarnation, Some(spell_occurrence));
    assert_eq!(*count, 1);

    // Peregrin Took first applies the append; Parallel Lives and Doubling
    // Season commute, so whichever one CR 616.1e lets the player choose gives the
    // same event and the engine applies them without a prompt; then Jinnie Fay's optional
    // replacement parks the proposal. The appended Food carries the host's
    // occurrence and no stack entry; the multipliers double every batch and
    // preserve both origins.
    choose_source(&mut runner, "Peregrin Took");
    let WaitingFor::ReplacementChoice { candidates, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected Jinnie Fay's optional replacement prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(candidates.len(), 2, "accept and decline Jinnie Fay");
    let ProposedEvent::CreateToken {
        spec,
        appended,
        count,
        ..
    } = proposed_create(&runner)
    else {
        panic!("expected CreateToken");
    };
    assert_eq!(spec.creation_origin.get(), &human_origin);
    assert_eq!(
        *count, 4,
        "Parallel Lives and Doubling Season doubled the Humans"
    );
    assert_eq!(appended.len(), 1, "Peregrin Took appended one Food batch");
    let food_origin = *appended[0].spec.creation_origin.get();
    assert_eq!(food_origin.stack_entry, None);
    assert_eq!(food_origin.source_incarnation, Some(peregrin_occurrence));
    assert_eq!(appended[0].spec.source_id, peregrin);
    assert_eq!(
        appended[0].count, 4,
        "Parallel Lives and Doubling Season doubled the Foods"
    );

    // Decline Jinnie Fay and settle both batches to the battlefield.
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Human"), 4);
    assert_eq!(token_count(&runner, "Food"), 4);
}

/// P6: a substitution batch gets the replacement host's occurrence with no
/// stack entry, while the original modifiers follow existing rules.
#[test]
fn divine_visitation_substitute_carries_host_origin() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let visitation = scenario
        .add_enchantment_from_oracle(P0, "Divine Visitation", DIVINE_VISITATION)
        .id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, "Heart's Desire", false, HEARTS_DESIRE)
        .id();
    let mut runner = scenario.build();

    let commit = runner.cast(spell).commit();
    let spell_entry = commit.state().stack.back().expect("spell on stack").id;
    drop(commit);
    runner.pass_both_players();

    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("expected CreateToken");
    };
    assert_eq!(spec.creation_origin.get().stack_entry, Some(spell_entry));

    choose_source(&mut runner, "Divine Visitation");
    let ProposedEvent::CreateToken { spec, copy, .. } = proposed_create(&runner) else {
        panic!("expected CreateToken after substitution");
    };
    assert!(copy.is_none(), "substitution drops the copy payload");
    assert!(
        spec.characteristics
            .subtypes
            .iter()
            .any(|subtype| subtype == "Angel"),
        "the substitute is an Angel token"
    );
    let substitute_origin = *spec.creation_origin.get();
    assert_eq!(substitute_origin.stack_entry, None);
    assert_eq!(
        substitute_origin
            .source_incarnation
            .map(|source| source.object_id),
        Some(visitation)
    );
    assert_eq!(spec.source_id, visitation);

    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Angel"), 4);
    assert_eq!(token_count(&runner, "Human"), 0);
}

/// P4-Words: an off-stack draw replacement creates the Bear while Divination's
/// resolution carrier is installed; the Bear's origin has no stack entry and
/// names Words of Wilding, never Divination's entry.
#[test]
fn words_of_wilding_off_stack_origin_is_not_the_enclosing_stack_entry() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let words = scenario
        .add_enchantment_from_oracle(P0, "Words of Wilding", WORDS_OF_WILDING)
        .id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    scenario.with_mana_pool(P0, colorless_mana(1));
    scenario.add_card_to_library_top(P0, "P0 Library Top");
    let divination = scenario
        .add_spell_to_hand_from_oracle(P0, "Divination", false, DIVINATION)
        .id();
    let mut runner = scenario.build();

    let words_ability = activated_ability_definitions(runner.state(), words)
        .into_iter()
        .next()
        .expect("Words of Wilding has an activated ability")
        .0;
    runner.activate(words, words_ability).resolve();
    for _ in 0..16 {
        if runner.state().stack.is_empty() {
            break;
        }
        runner.resolve_top();
    }
    assert!(runner.state().stack.is_empty(), "Words activation resolved");

    let commit = runner.cast(divination).commit();
    let divination_entry = commit.state().stack.back().expect("Divination on stack").id;
    drop(commit);
    runner.pass_both_players();

    let WaitingFor::ReplacementChoice { .. } = &runner.state().waiting_for else {
        panic!(
            "expected the Bear creation ReplacementChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("expected CreateToken");
    };
    assert!(
        spec.characteristics
            .subtypes
            .iter()
            .any(|subtype| subtype == "Bear"),
        "the replacement creates a Bear token"
    );
    let origin = *spec.creation_origin.get();
    assert_eq!(
        origin.stack_entry, None,
        "an off-stack replacement carries no stack entry"
    );
    assert_eq!(
        origin.source_incarnation.map(|source| source.object_id),
        Some(words)
    );

    // Reach-guard: Divination's resolution carrier is installed and stamped
    // with its own stack entry.
    let carrier = runner
        .state()
        .resolving_stack_entry
        .as_ref()
        .expect("Divination's resolution carrier is installed");
    let carrier_ability = carrier.ability().expect("spell ability carrier");
    assert_eq!(
        carrier_ability.creation_origin.get().stack_entry,
        Some(divination_entry)
    );

    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Bear"), 4);
}

/// P2: an enters-the-battlefield trigger's popped stack entry is captured on
/// the token it creates.
#[test]
fn goblin_instigator_trigger_entry_is_captured() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let instigator = {
        let mut builder = scenario.add_creature_to_hand(P0, "Goblin Instigator", 1, 1);
        builder
            .from_oracle_text_with_keywords(&[], GOBLIN_INSTIGATOR)
            .with_subtypes(vec!["Goblin"]);
        builder.id()
    };
    let mut runner = scenario.build();

    let commit = runner.cast(instigator).commit();
    drop(commit);
    runner.pass_both_players();
    assert!(
        matches!(runner.state().objects[&instigator].zone, Zone::Battlefield),
        "Goblin Instigator resolved onto the battlefield"
    );
    let trigger_entry = runner
        .state()
        .stack
        .back()
        .expect("the ETB trigger is on the stack")
        .id;
    runner.pass_both_players();

    let WaitingFor::ReplacementChoice { .. } = &runner.state().waiting_for else {
        panic!(
            "expected the Goblin replacement choice, got {:?}",
            runner.state().waiting_for
        );
    };
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("expected CreateToken");
    };
    let origin = *spec.creation_origin.get();
    assert_eq!(origin.stack_entry, Some(trigger_entry));
    assert_eq!(
        origin.source_incarnation.map(|source| source.object_id),
        Some(instigator)
    );

    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Goblin"), 4);
}

/// P4-GristMinusSix: Grist's -6 copy proposals carry the loyalty ability's
/// stack entry and Grist's occurrence, while each donor stays a distinct
/// graveyard card and never becomes the creator origin.
#[test]
fn grist_minus_six_copy_proposal_keeps_entry_and_donor_distinct() {
    let db = shared_card_db().expect("shared card db");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let grist = scenario.add_real_card(P0, "Grist, Voracious Larva", Zone::Battlefield, db);
    let donors = [
        scenario.add_real_card(P0, "Hornet Nest", Zone::Graveyard, db),
        scenario.add_real_card(P0, "Ornithopter", Zone::Graveyard, db),
    ];
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let mut runner = scenario.build();
    runner.state_mut().all_creature_types = db.creature_type_vocabulary().to_vec();
    // Starting board: Grist turned over some turns ago and has been activated since.
    transform_permanent(runner.state_mut(), grist, &mut Vec::new())
        .expect("transform Grist to its planeswalker face");
    {
        let object = runner.state_mut().objects.get_mut(&grist).unwrap();
        object
            .counters_mut(Reader::Outside)
            .insert(CounterType::Loyalty, 7);
        object.set_loyalty(Some(7));
    }
    let ability_index = runner.state().objects[&grist]
        .abilities
        .iter()
        .position(|ability| ability.cost == Some(AbilityCost::Loyalty { amount: -6 }))
        .expect("Grist's -6 loyalty ability");
    runner
        .act(GameAction::ActivateAbility {
            source_id: grist,
            ability_index,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Grist's -6");
    let minus_six_entry = runner
        .state()
        .stack
        .back()
        .expect("loyalty ability on stack")
        .id;
    let grist_occurrence = runner.state().objects[&grist].incarnation;
    runner.pass_both_players();

    let mut donors_seen: Vec<ObjectId> = Vec::new();
    for _ in 0..64 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ReplacementChoice { .. } => {
                let ProposedEvent::CreateToken { copy, appended, .. } = proposed_create(&runner)
                else {
                    panic!("expected the -6 CreateToken copy proposal");
                };
                // CR 614.1a: Grist's -6 proposes one compound CreateToken event
                // whose first batch is the event's own `copy` and whose later
                // donors are appended copy batches. Inspect every copy batch.
                let copies: Vec<_> = copy
                    .as_deref()
                    .into_iter()
                    .chain(appended.iter().filter_map(|batch| batch.copy.as_deref()))
                    .collect();
                assert_eq!(
                    copies.len(),
                    2,
                    "both graveyard creature cards are copy batches of the -6 event"
                );
                for copy in copies {
                    let origin = *copy.creation_origin.get();
                    assert_eq!(
                        origin.stack_entry,
                        Some(minus_six_entry),
                        "each copy batch carries the -6 ability's stack entry"
                    );
                    assert_eq!(
                        origin.source_incarnation.map(|source| source.incarnation),
                        Some(grist_occurrence),
                        "creator occurrence is Grist, not the donor"
                    );
                    let donor = copy.donor.expect("copy proposal keeps its donor");
                    assert_ne!(donor.object_id, grist, "the donor is not the creator");
                    assert!(
                        donors.contains(&donor.object_id),
                        "the donor is one of the graveyard creature cards"
                    );
                    if !donors_seen.contains(&donor.object_id) {
                        donors_seen.push(donor.object_id);
                    }
                    assert_eq!(
                        runner.state().objects[&donor.object_id].zone,
                        Zone::Graveyard,
                        "the donor card remains in the graveyard while copying"
                    );
                }
                decline_replacement(&mut runner);
            }
            WaitingFor::Priority { .. }
                if runner.state().stack.is_empty()
                    && runner.state().pending_replacement.is_none() =>
            {
                break;
            }
            WaitingFor::Priority { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("priority pass legal");
            }
            other => panic!("unexpected decision while settling Grist: {other:?}"),
        }
    }
    assert_eq!(
        donors_seen.len(),
        2,
        "both graveyard creature cards produced a copy proposal"
    );
    for donor in donors {
        assert_eq!(runner.state().objects[&donor].zone, Zone::Graveyard);
    }
    assert!(
        runner
            .state()
            .battlefield
            .iter()
            .any(|id| runner.state().objects[id].is_token),
        "the -6 created copy tokens"
    );

    // Negative: an empty graveyard produces no copy proposal and no token.
    let mut empty = GameScenario::new();
    empty.at_phase(Phase::PreCombatMain);
    let empty_grist = empty.add_real_card(P0, "Grist, Voracious Larva", Zone::Battlefield, db);
    empty.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    empty.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let mut runner = empty.build();
    runner.state_mut().all_creature_types = db.creature_type_vocabulary().to_vec();
    // Starting board: Grist turned over some turns ago and has been activated since.
    transform_permanent(runner.state_mut(), empty_grist, &mut Vec::new())
        .expect("transform Grist to its planeswalker face");
    {
        let object = runner.state_mut().objects.get_mut(&empty_grist).unwrap();
        object
            .counters_mut(Reader::Outside)
            .insert(CounterType::Loyalty, 7);
        object.set_loyalty(Some(7));
    }
    let ability_index = runner.state().objects[&empty_grist]
        .abilities
        .iter()
        .position(|ability| ability.cost == Some(AbilityCost::Loyalty { amount: -6 }))
        .expect("Grist's -6 loyalty ability");
    runner
        .act(GameAction::ActivateAbility {
            source_id: empty_grist,
            ability_index,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Grist's -6 with an empty graveyard");
    runner.pass_both_players();
    finish_priority(&mut runner);
    assert!(
        runner
            .state()
            .objects
            .values()
            .all(|object| !object.is_token),
        "an empty graveyard creates no copy tokens"
    );
}

/// P5-Amass: Lazotep Plating's Amass instruction creates an Army token whose
/// origin is the spell's popped stack entry; with an Army already controlled
/// the same instruction only adds counters and raises no token proposal.
#[test]
fn lazotep_plating_amass_token_inherits_spell_origin() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, "Lazotep Plating", false, LAZOTEP_PLATING)
        .id();
    let mut runner = scenario.build();

    let commit = runner.cast(spell).commit();
    let spell_entry = commit.state().stack.back().expect("spell on stack").id;
    let spell_occurrence = commit
        .state()
        .objects
        .get(&spell)
        .map(|obj| obj.incarnation);
    drop(commit);
    runner.pass_both_players();

    let WaitingFor::ReplacementChoice { .. } = &runner.state().waiting_for else {
        panic!(
            "expected the Army token ReplacementChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("expected the Army CreateToken");
    };
    let origin = *spec.creation_origin.get();
    assert_eq!(origin.stack_entry, Some(spell_entry));
    assert_eq!(
        origin.source_incarnation.map(|source| source.object_id),
        Some(spell)
    );
    if let Some(incarnation) = spell_occurrence {
        assert_eq!(
            origin.source_incarnation.map(|source| source.incarnation),
            Some(incarnation)
        );
    }
    finish_priority(&mut runner);
    assert!(token_count(&runner, "Army") > 0);

    // Negative: a controlled Army takes the counters instead of a token.
    let mut with_army = GameScenario::new();
    with_army.at_phase(Phase::PreCombatMain);
    with_army.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    with_army.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let army = {
        // CR 704.5f: a 0/0 fixture would die to state-based actions before the
        // spell resolves; give the pre-existing Army nonzero toughness so amass
        // adds its counters to this object.
        let mut builder = with_army.add_creature(P0, "Zombie Army", 2, 2);
        builder.with_subtypes(vec!["Zombie", "Army"]);
        builder.id()
    };
    let spell = with_army
        .add_spell_to_hand_from_oracle(P0, "Lazotep Plating", false, LAZOTEP_PLATING)
        .id();
    let mut runner = with_army.build();
    runner.cast(spell).commit();
    runner.pass_both_players();
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ),
        "an existing Army creates no token proposal"
    );
    finish_priority(&mut runner);
    assert_eq!(
        runner.state().objects[&army]
            .counters(Reader::Outside)
            .get(&CounterType::Plus1Plus1)
            .copied(),
        Some(2),
        "Doubling Season doubled amass's one +1/+1 counter"
    );
    assert_eq!(token_count(&runner, "Army"), 0);
}

/// P5-Endure: Warden of the Grove's parked `ChooseOneOfBranch` carries the
/// trigger entry, the token branch's Spirit proposal carries the same entry
/// and Warden occurrence, and picking the counters branch creates no Spirit.
#[test]
fn warden_endure_parked_choice_and_spirit_token_carry_trigger_origin() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let warden = scenario
        .add_creature_from_oracle(P0, "Warden of the Grove", 2, 2, WARDEN_ORACLE)
        .id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let bear = scenario
        .add_creature_to_hand(P0, "Grizzly Bears", 2, 2)
        .id();
    let mut mana = colorless_mana(1);
    mana.push(ManaUnit::new(ManaType::Green, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner
        .state_mut()
        .objects
        .get_mut(&warden)
        .expect("warden on battlefield")
        .counters_mut(Reader::Outside)
        .insert(CounterType::Plus1Plus1, 2);
    let card_id = runner.state().objects[&bear].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: bear,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin casting Grizzly Bears");

    let mut trigger_entry = None;
    let mut saw_branch = false;
    let mut saw_spirit_proposal = false;
    for _ in 0..80 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if trigger_entry.is_none()
                    && runner.state().objects[&bear].zone == Zone::Battlefield
                {
                    if let Some(top) = runner.state().stack.back() {
                        trigger_entry = Some(top.id);
                    }
                }
                if saw_spirit_proposal
                    && runner.state().stack.is_empty()
                    && runner.state().pending_replacement.is_none()
                {
                    break;
                }
                if runner.act(GameAction::PassPriority).is_err() {
                    break;
                }
            }
            WaitingFor::ChooseOneOfBranch {
                branches,
                creation_origin,
                ..
            } => {
                let entry = trigger_entry.expect("Warden trigger entry recorded");
                assert_eq!(creation_origin.get().stack_entry, Some(entry));
                assert_eq!(
                    creation_origin
                        .get()
                        .source_incarnation
                        .map(|source| source.object_id),
                    Some(warden)
                );
                let token_index = branches
                    .iter()
                    .position(|branch| {
                        !matches!(
                            &*branch.effect,
                            engine::types::ability::Effect::PutCounter { .. }
                        )
                    })
                    .expect("token branch present");
                runner
                    .act(GameAction::ChooseBranch { index: token_index })
                    .expect("choosing the Spirit token branch succeeds");
                saw_branch = true;
            }
            WaitingFor::ReplacementChoice { .. } => {
                let entry = trigger_entry.expect("Warden trigger entry recorded");
                let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
                    panic!("expected the Spirit CreateToken proposal");
                };
                let origin = *spec.creation_origin.get();
                assert_eq!(origin.stack_entry, Some(entry));
                assert_eq!(
                    origin.source_incarnation.map(|source| source.object_id),
                    Some(warden)
                );
                saw_spirit_proposal = true;
                decline_replacement(&mut runner);
            }
            other => panic!("unexpected decision while resolving Endure: {other:?}"),
        }
    }
    assert!(saw_branch, "Warden endure raised ChooseOneOfBranch");
    assert!(
        saw_spirit_proposal,
        "token branch raised a Spirit token proposal"
    );
    assert!(token_count(&runner, "Spirit") > 0);
}

/// P5-EmpowerJace: Jace's Machinations' created Jace token carries the spell's
/// popped stack entry; with a Jace token already controlled, the same spell
/// adds loyalty counters and raises no token proposal.
#[test]
fn empower_jace_token_inherits_spell_origin() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, "Jace's Machinations", false, JACES_MACHINATIONS)
        .id();
    let mut runner = scenario.build();
    let commit = runner.cast(spell).commit();
    let spell_entry = commit.state().stack.back().expect("spell on stack").id;
    let spell_occurrence = commit
        .state()
        .objects
        .get(&spell)
        .map(|obj| obj.incarnation);
    drop(commit);
    runner.pass_both_players();
    let WaitingFor::ReplacementChoice { .. } = &runner.state().waiting_for else {
        panic!(
            "expected the Jace token ReplacementChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("expected the Jace token CreateToken");
    };
    let origin = *spec.creation_origin.get();
    assert_eq!(origin.stack_entry, Some(spell_entry));
    assert_eq!(
        origin.source_incarnation.map(|source| source.object_id),
        Some(spell)
    );
    if let Some(incarnation) = spell_occurrence {
        assert_eq!(
            origin.source_incarnation.map(|source| source.incarnation),
            Some(incarnation)
        );
    }
    finish_priority(&mut runner);

    // Negative: a second spell with a Jace token already controlled adds
    // loyalty counters and creates no token.
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let first = scenario
        .add_spell_to_hand_from_oracle(P0, "Jace's Machinations", false, JACES_MACHINATIONS)
        .id();
    let second = scenario
        .add_spell_to_hand_from_oracle(P0, "Jace's Machinations", false, JACES_MACHINATIONS)
        .id();
    let mut runner = scenario.build();
    runner.cast(first).commit();
    runner.pass_both_players();
    finish_priority(&mut runner);
    let jace = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .find(|id| {
            let object = &runner.state().objects[id];
            object.is_token && object.card_types.subtypes.iter().any(|s| s == "Jace")
        })
        .expect("first spell created the Jace token");
    let loyalty_before = runner.state().objects[&jace]
        .loyalty(Reader::Outside)
        .unwrap_or(0);
    runner.cast(second).commit();
    runner.pass_both_players();
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ),
        "an existing Jace token creates no token proposal"
    );
    finish_priority(&mut runner);
    assert_eq!(
        runner
            .state()
            .battlefield
            .iter()
            .filter(|id| {
                let object = &runner.state().objects[id];
                object.is_token && object.card_types.subtypes.iter().any(|s| s == "Jace")
            })
            .count(),
        1,
        "no second Jace token was created"
    );
    assert_eq!(
        runner.state().objects[&jace].loyalty(Reader::Outside),
        Some(loyalty_before + 8),
        "Empower Jace added eight loyalty counters"
    );
}

/// P5-Gift: Nocturnal Hunger's promised Gift creates P1's Food token from the
/// spell's popped stack entry, with the spell as source occurrence.
#[test]
fn gift_food_token_inherits_nocturnal_hunger_spell_origin() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let target = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    scenario.add_enchantment_from_oracle(P1, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P1, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses P1's token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P1);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, "Nocturnal Hunger", true, NOCTURNAL_HUNGER)
        .id();
    let mut runner = scenario.build();
    let commit = runner
        .cast(spell)
        .accept_optional()
        .target_object(target)
        .commit();
    let spell_entry = commit.state().stack.back().expect("spell on stack").id;
    let spell_occurrence = commit
        .state()
        .objects
        .get(&spell)
        .map(|obj| obj.incarnation);
    drop(commit);
    runner.pass_both_players();

    let WaitingFor::ReplacementChoice { player, .. } = &runner.state().waiting_for else {
        panic!(
            "expected P1's Food ReplacementChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P1, "P1's Jinnie Fay replacement is offered to P1");
    let ProposedEvent::CreateToken { spec, owner, .. } = proposed_create(&runner) else {
        panic!("expected the Food CreateToken");
    };
    assert_eq!(*owner, PlayerId(1));
    let origin = *spec.creation_origin.get();
    assert_eq!(origin.stack_entry, Some(spell_entry));
    assert_eq!(
        origin.source_incarnation.map(|source| source.object_id),
        Some(spell)
    );
    if let Some(incarnation) = spell_occurrence {
        assert_eq!(
            origin.source_incarnation.map(|source| source.incarnation),
            Some(incarnation)
        );
    }
    finish_priority(&mut runner);
    assert!(token_count(&runner, "Food") > 0);
}

/// P5-Populate: Rootborn Defenses' parked `PopulateChoice` carries the spell's
/// entry, and the resumed copy command carries the same entry and the spell
/// occurrence. With no creature tokens, populate raises no choice or copy.
#[test]
fn populate_choice_and_copy_carry_spell_origin() {
    const TWO_SOLDIERS: &str = "Create two 1/1 white Soldier creature tokens.";
    const ROOTBORN_DEFENSES: &str = "Populate. Creatures you control gain indestructible until end of turn. (To populate, create a token that's a copy of a creature token you control.)";

    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let soldiers = scenario
        .add_spell_to_hand_from_oracle(P0, "Raise the Alarm", false, TWO_SOLDIERS)
        .id();
    let populate = scenario
        .add_spell_to_hand_from_oracle(P0, "Rootborn Defenses", false, ROOTBORN_DEFENSES)
        .id();
    let mut runner = scenario.build();
    runner.cast(soldiers).commit();
    runner.pass_both_players();
    finish_priority(&mut runner);
    assert!(token_count(&runner, "Soldier") >= 2);

    let commit = runner.cast(populate).commit();
    let populate_entry = commit.state().stack.back().expect("spell on stack").id;
    let populate_occurrence = commit
        .state()
        .objects
        .get(&populate)
        .map(|obj| obj.incarnation);
    drop(commit);
    runner.pass_both_players();

    let WaitingFor::PopulateChoice {
        valid_tokens,
        creation_origin,
        source_id,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected PopulateChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(source_id, populate);
    assert_eq!(creation_origin.get().stack_entry, Some(populate_entry));
    assert_eq!(
        creation_origin
            .get()
            .source_incarnation
            .map(|source| source.object_id),
        Some(populate)
    );
    if let Some(incarnation) = populate_occurrence {
        assert_eq!(
            creation_origin
                .get()
                .source_incarnation
                .map(|source| source.incarnation),
            Some(incarnation)
        );
    }
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(valid_tokens[0])),
        })
        .expect("populate choice accepted");

    // Pre-existing defect (known limitation): the Populate resume calls
    // `finish_with_continuation` unconditionally, so a replacement prompt
    // raised while creating the copy (Jinnie Fay) is overwritten before it is
    // observable. This drive therefore has no pausing replacement; the resumed
    // copy's origin is asserted from its journaled token-creation command.
    let mut saw_copy = false;
    for entry in runner.state().resolved_rules_journal.entries() {
        let Some(ResolvedRulesCommand::TokenCreation(command)) = entry.command.as_ref() else {
            continue;
        };
        let ResolvedTokenBody::Copy { copy, .. } = &command.body else {
            continue;
        };
        let origin = *copy.creation_origin.get();
        assert_eq!(
            origin.stack_entry,
            Some(populate_entry),
            "the resumed populate copy keeps the spell entry"
        );
        assert_eq!(
            origin.source_incarnation.map(|source| source.object_id),
            Some(populate),
            "the resumed populate copy names the spell"
        );
        if let Some(incarnation) = populate_occurrence {
            assert_eq!(
                origin.source_incarnation.map(|source| source.incarnation),
                Some(incarnation),
                "the resumed populate copy names the spell occurrence"
            );
        }
        saw_copy = true;
    }
    assert!(
        saw_copy,
        "reach guard: the resumed populate copy token birth is journaled"
    );
    finish_priority(&mut runner);
    assert!(token_count(&runner, "Soldier") >= 2);

    // Negative: no creature tokens raises no PopulateChoice and no copy.
    let mut empty = GameScenario::new();
    empty.at_phase(Phase::PreCombatMain);
    empty.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    empty.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let populate = empty
        .add_spell_to_hand_from_oracle(P0, "Rootborn Defenses", false, ROOTBORN_DEFENSES)
        .id();
    let mut runner = empty.build();
    runner.cast(populate).commit();
    runner.pass_both_players();
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::PopulateChoice { .. }
        ),
        "no creature tokens raises no PopulateChoice"
    );
    finish_priority(&mut runner);
    assert!(
        runner
            .state()
            .objects
            .values()
            .all(|object| !object.is_token),
        "no copy token is created without a creature token to populate"
    );
}

/// P5-Tivit: the vote prompt and each per-ballot token build carry Tivit's
/// ETB trigger origin across the `VoteChoice` resume; evidence makes Clues,
/// bribery makes Treasures, and a bribery-only vote creates no Clue.
#[test]
fn tivit_vote_tally_tokens_carry_the_trigger_origin() {
    let db = shared_card_db().expect("shared card db");
    let drive = |votes: &[&str], jinnie: bool| -> (usize, usize) {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let tivit = scenario.add_real_card(P0, "Tivit, Seller of Secrets", Zone::Hand, db);
        scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
        scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
        if jinnie {
            // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
            add_jinnie_fay(&mut scenario, P0);
        }
        let mut mana = vec![
            ManaUnit::new(ManaType::White, ObjectId(0), false, vec![]),
            ManaUnit::new(ManaType::Blue, ObjectId(0), false, vec![]),
            ManaUnit::new(ManaType::Black, ObjectId(0), false, vec![]),
        ];
        mana.extend(colorless_mana(3));
        scenario.with_mana_pool(P0, mana);
        let mut runner = scenario.build();
        runner.cast(tivit).commit();
        runner.pass_both_players();
        assert_eq!(
            runner.state().objects[&tivit].zone,
            Zone::Battlefield,
            "reach guard: Tivit resolved onto the battlefield"
        );
        let trigger_entry = runner
            .state()
            .stack
            .back()
            .expect("Tivit's ETB trigger is on the stack")
            .id;
        let tivit_occurrence = runner.state().objects[&tivit].incarnation;
        let mut ballots = votes.iter();
        let mut saw_treasure_proposal = false;
        for _ in 0..256 {
            match runner.state().waiting_for.clone() {
                WaitingFor::VoteChoice {
                    creation_origin,
                    remaining_votes,
                    ..
                } => {
                    assert_eq!(
                        creation_origin.get().stack_entry,
                        Some(trigger_entry),
                        "the parked vote prompt keeps Tivit's trigger entry"
                    );
                    let origin = *creation_origin.get();
                    assert_eq!(
                        origin.source_incarnation.map(|source| source.object_id),
                        Some(tivit)
                    );
                    assert_eq!(
                        origin.source_incarnation.map(|source| source.incarnation),
                        Some(tivit_occurrence)
                    );
                    assert!(remaining_votes >= 1);
                    let choice = ballots.next().expect("a ballot for each prompt");
                    runner
                        .act(GameAction::ChooseOption {
                            choice: choice.to_string(),
                        })
                        .expect("the ballot is accepted");
                }
                WaitingFor::ReplacementChoice { .. } => {
                    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
                        panic!("expected a token proposal from the vote tally");
                    };
                    let origin = *spec.creation_origin.get();
                    assert_eq!(
                        origin.stack_entry,
                        Some(trigger_entry),
                        "each per-ballot token keeps Tivit's trigger entry"
                    );
                    assert_eq!(
                        origin.source_incarnation.map(|source| source.object_id),
                        Some(tivit),
                        "each per-ballot token names Tivit"
                    );
                    assert_eq!(
                        origin.source_incarnation.map(|source| source.incarnation),
                        Some(tivit_occurrence),
                        "each per-ballot token names Tivit's occurrence"
                    );
                    assert!(
                        spec.characteristics
                            .subtypes
                            .iter()
                            .any(|subtype| subtype == "Treasure"),
                        "the paused per-ballot token is a Treasure"
                    );
                    saw_treasure_proposal = true;
                    decline_replacement(&mut runner);
                }
                WaitingFor::Priority { .. } => {
                    if runner.state().stack.is_empty()
                        && runner.state().pending_replacement.is_none()
                    {
                        break;
                    }
                    runner
                        .act(GameAction::PassPriority)
                        .expect("priority pass legal while the tally resolves");
                }
                other => panic!("unexpected decision while resolving Tivit: {other:?}"),
            }
        }
        assert!(ballots.next().is_none(), "all declared ballots were cast");
        if jinnie {
            assert!(
                saw_treasure_proposal,
                "reach guard: a bribery vote paused on its Treasure proposal"
            );
        } else {
            // A mixed vote's first per-ballot build can pause before the later
            // choice's ballots run (the vote-ballot resume drains only the
            // paused choice). Without the pause, every per-ballot build reaches
            // its journaled token command, which carries the same origin.
            let mut saw_clue = false;
            let mut saw_treasure = false;
            for entry in runner.state().resolved_rules_journal.entries() {
                let Some(ResolvedRulesCommand::TokenCreation(command)) = entry.command.as_ref()
                else {
                    continue;
                };
                let ResolvedTokenBody::Spec { spec, .. } = &command.body else {
                    continue;
                };
                let is_clue = spec
                    .characteristics
                    .subtypes
                    .iter()
                    .any(|subtype| subtype == "Clue");
                let is_treasure = spec
                    .characteristics
                    .subtypes
                    .iter()
                    .any(|subtype| subtype == "Treasure");
                if !is_clue && !is_treasure {
                    continue;
                }
                let origin = *spec.creation_origin.get();
                assert_eq!(
                    origin.stack_entry,
                    Some(trigger_entry),
                    "each per-ballot token command keeps Tivit's trigger entry"
                );
                assert_eq!(
                    origin.source_incarnation.map(|source| source.object_id),
                    Some(tivit),
                    "each per-ballot token command names Tivit"
                );
                assert_eq!(
                    origin.source_incarnation.map(|source| source.incarnation),
                    Some(tivit_occurrence),
                    "each per-ballot token command names Tivit's occurrence"
                );
                if is_clue {
                    saw_clue = true;
                }
                if is_treasure {
                    saw_treasure = true;
                }
            }
            assert!(
                saw_clue,
                "reach guard: an evidence vote created a Clue token"
            );
            assert!(
                saw_treasure,
                "reach guard: a bribery vote created a Treasure token"
            );
        }
        (
            token_count(&runner, "Clue"),
            token_count(&runner, "Treasure"),
        )
    };

    // Tivit grants its controller an extra vote: P0 evidence + P0 bribery +
    // P1 bribery = one evidence vote and two bribery votes. The no-pause board
    // measures both tokens and every per-ballot command's origin.
    let (clues, treasures) = drive(&["evidence", "bribery", "bribery"], false);
    assert_eq!(clues, 4, "one evidence vote, doubled twice");
    assert_eq!(treasures, 8, "one Treasure per bribery vote, doubled twice");

    // With Jinnie Fay pausing the first nonzero choice, the per-ballot Treasure
    // build pauses on a Treasure proposal; only bribery votes create no Clue.
    let (clues, treasures) = drive(&["bribery", "bribery", "bribery"], true);
    assert_eq!(clues, 0, "only bribery votes create no Clue");
    assert_eq!(treasures, 12, "three bribery votes doubled twice");
}

/// One Delina attack through `apply()`, returning the d20 result, whether
/// every copy proposal carried the attack-trigger origin, and the Bear copy
/// token count.
fn run_delina_attack(seed: u64) -> (u32, bool, usize) {
    let mut scenario = GameScenario::new_n_player(2, seed);
    scenario.at_phase(Phase::PreCombatMain);
    let delina = scenario
        .add_creature_from_oracle(P0, "Delina, Wild Mage", 3, 2, DELINA_ORACLE)
        .id();
    let target = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let mut runner = scenario.build();
    let delina_occurrence = runner.state().objects[&delina].incarnation;
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(delina, AttackTarget::Player(P1))])
        .expect("Delina attacks");
    let mut trigger_entry = None;
    let mut events = Vec::new();
    let mut origin_ok = true;
    let mut saw_proposal = false;
    for _ in 0..120 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if trigger_entry.is_none() {
                    if let Some(entry) = runner
                        .state()
                        .stack
                        .iter()
                        .find(|entry| entry.source_id == delina)
                    {
                        trigger_entry = Some(entry.id);
                    }
                }
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                let result = runner
                    .act(GameAction::PassPriority)
                    .expect("priority pass legal while Delina resolves");
                events.extend(result.events);
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            WaitingFor::TriggerTargetSelection { .. } | WaitingFor::TargetSelection { .. } => {
                let result = runner
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Object(target)),
                    })
                    .expect("Delina's target is accepted");
                events.extend(result.events);
            }
            WaitingFor::EntryAttackTargetChoice { valid_targets, .. } => {
                let result = runner
                    .act(GameAction::ChooseEntryAttackTarget {
                        target: valid_targets[0],
                    })
                    .expect("the entering token's attack target is accepted");
                events.extend(result.events);
            }
            WaitingFor::OptionalEffectChoice { .. } => {
                let result = runner
                    .act(GameAction::DecideOptionalEffect { accept: false })
                    .expect("decline to roll again");
                events.extend(result.events);
            }
            WaitingFor::ReplacementChoice { .. } => {
                let entry = trigger_entry.expect("the attack trigger entry is recorded");
                let ProposedEvent::CreateToken { copy, .. } = proposed_create(&runner) else {
                    panic!("expected Delina's copy CreateToken");
                };
                let copy = copy.as_deref().expect("Delina creates a copy token");
                let origin = *copy.creation_origin.get();
                saw_proposal = true;
                origin_ok &= origin.stack_entry == Some(entry)
                    && origin.source_incarnation
                        == Some(engine::types::identifiers::ObjectIncarnationRef::of(
                            delina,
                            delina_occurrence,
                        ));
                events.extend(decline_replacement(&mut runner));
            }
            other => panic!("unexpected decision while resolving Delina: {other:?}"),
        }
    }
    assert!(saw_proposal, "reach guard: Delina raised a copy proposal");
    let rolled = events
        .iter()
        .find_map(|event| match event {
            GameEvent::DieRolled {
                result, sides: 20, ..
            } => result.map(u32::from),
            _ => None,
        })
        .expect("Delina rolled a d20");
    (rolled, origin_ok, token_named(&runner, "Grizzly Bears"))
}

/// P5-Delina: both d20 result branches inherit the attack-trigger origin, and
/// the result is read from `DieRolled` in 1..=20 before the proposal.
#[test]
fn delina_d20_copy_branches_inherit_attack_trigger_origin() {
    let mut low_branch = 0usize;
    let mut high_branch = 0usize;
    for seed in 1..=64 {
        let (rolled, origin_ok, bear_tokens) = run_delina_attack(seed);
        assert!(
            (1..=20).contains(&rolled),
            "seed {seed}: d20 result out of range: {rolled}"
        );
        assert!(origin_ok, "seed {seed}: copy origin is the attack trigger");
        assert!(
            bear_tokens > 0,
            "seed {seed}: Delina created a Bear copy token"
        );
        if rolled <= 14 {
            low_branch += 1;
        } else {
            high_branch += 1;
        }
        if low_branch > 0 && high_branch > 0 {
            break;
        }
    }
    assert!(low_branch > 0, "the seed loop reached the 1-14 branch");
    assert!(high_branch > 0, "the seed loop reached the 15-20 branch");
}

/// P5-Delina negative (CR 608.2b): removing the only target before the attack
/// trigger resolves fizzles it before any roll or copy proposal.
#[test]
fn delina_attack_trigger_fizzles_when_its_target_is_removed() {
    let mut scenario = GameScenario::new_n_player(2, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let delina = scenario
        .add_creature_from_oracle(P0, "Delina, Wild Mage", 3, 2, DELINA_ORACLE)
        .id();
    let target = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let removal = scenario
        .add_spell_to_hand_from_oracle(P0, "Murder", true, "Destroy target creature.")
        .id();
    let mut runner = scenario.build();
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(delina, AttackTarget::Player(P1))])
        .expect("Delina attacks");
    for _ in 0..20 {
        match runner.state().waiting_for.clone() {
            WaitingFor::TriggerTargetSelection { .. } | WaitingFor::TargetSelection { .. } => {
                runner
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Object(target)),
                    })
                    .expect("Delina's target is chosen");
                break;
            }
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            other => panic!("unexpected decision before Delina's target: {other:?}"),
        }
    }
    let trigger_entry = runner
        .state()
        .stack
        .iter()
        .find(|entry| entry.source_id == delina)
        .expect("reach guard: Delina's attack trigger is on the stack")
        .id;
    // The active player gets priority on the trigger; cast removal in response
    // only after P0 holds it.
    for _ in 0..8 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { player } if player == P0 => break,
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            other => panic!("unexpected decision with Delina's trigger waiting: {other:?}"),
        }
    }
    let commit = runner.cast(removal).target_object(target).commit();
    drop(commit);
    let mut events = Vec::new();
    for _ in 0..80 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                let result = runner.act(GameAction::PassPriority).expect("pass priority");
                events.extend(result.events);
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            WaitingFor::ReplacementChoice { .. } => {
                panic!("a fizzled Delina trigger must not raise a copy proposal");
            }
            other => panic!("unexpected decision while fizzling Delina: {other:?}"),
        }
    }
    assert_eq!(
        runner.state().objects[&target].zone,
        Zone::Graveyard,
        "reach guard: removal destroyed Delina's target"
    );
    assert!(
        !runner
            .state()
            .stack
            .iter()
            .any(|entry| entry.id == trigger_entry),
        "the fizzled trigger left the stack"
    );
    assert!(
        !events
            .iter()
            .any(|event| matches!(event, GameEvent::DieRolled { .. })),
        "a fizzled trigger rolls no d20"
    );
    assert_eq!(
        token_named(&runner, "Grizzly Bears"),
        0,
        "a fizzled trigger creates no copy token"
    );
}

/// P5-Gift negative: declining the promised gift resolves destroy and life
/// loss but creates no Food token or token proposal.
#[test]
fn declining_the_gift_promises_no_food_token() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let target = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    scenario.add_enchantment_from_oracle(P1, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P1, "Doubling Season", DOUBLING_SEASON);
    let spell = scenario
        .add_spell_to_hand_from_oracle(P0, "Nocturnal Hunger", true, NOCTURNAL_HUNGER)
        .id();
    let mut runner = scenario.build();
    let commit = runner.cast(spell).target_object(target).commit();
    let spell_entry = commit.state().stack.back().expect("spell on stack").id;
    drop(commit);
    runner.pass_both_players();
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ),
        "a declined gift raises no Food token proposal"
    );
    finish_priority(&mut runner);
    assert_eq!(
        runner.state().objects[&target].zone,
        Zone::Graveyard,
        "reach guard: the destroy effect still resolved for spell entry {spell_entry:?}"
    );
    assert_eq!(
        runner
            .state()
            .players
            .iter()
            .find(|player| player.id == P0)
            .map(|player| player.life),
        Some(18),
        "declining the gift loses 2 life"
    );
    assert_eq!(
        token_count(&runner, "Food"),
        0,
        "no Food without the promised gift"
    );
}

/// P5-Endure negative: the counters branch adds the doubled X +1/+1 counters
/// and creates no Spirit token.
#[test]
fn warden_endure_counters_branch_adds_counters_and_creates_no_spirit() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let warden = scenario
        .add_creature_from_oracle(P0, "Warden of the Grove", 2, 2, WARDEN_ORACLE)
        .id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let bear = scenario
        .add_creature_to_hand(P0, "Grizzly Bears", 2, 2)
        .id();
    let mut mana = colorless_mana(1);
    mana.push(ManaUnit::new(ManaType::Green, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner
        .state_mut()
        .objects
        .get_mut(&warden)
        .expect("warden on battlefield")
        .counters_mut(Reader::Outside)
        .insert(CounterType::Plus1Plus1, 2);
    let card_id = runner.state().objects[&bear].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: bear,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("begin casting Grizzly Bears");
    let mut trigger_entry = None;
    let mut saw_branch = false;
    for _ in 0..80 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if trigger_entry.is_none()
                    && runner.state().objects[&bear].zone == Zone::Battlefield
                {
                    trigger_entry = runner.state().stack.back().map(|entry| entry.id);
                }
                if saw_branch
                    && runner.state().stack.is_empty()
                    && runner.state().pending_replacement.is_none()
                {
                    break;
                }
                if runner.act(GameAction::PassPriority).is_err() {
                    break;
                }
            }
            WaitingFor::ChooseOneOfBranch {
                branches,
                creation_origin,
                ..
            } => {
                let entry = trigger_entry.expect("Warden trigger entry recorded");
                assert_eq!(creation_origin.get().stack_entry, Some(entry));
                let counters_index = branches
                    .iter()
                    .position(|branch| matches!(&*branch.effect, Effect::PutCounter { .. }))
                    .expect("the counters branch is present");
                runner
                    .act(GameAction::ChooseBranch {
                        index: counters_index,
                    })
                    .expect("choosing the counters branch succeeds");
                saw_branch = true;
            }
            WaitingFor::ReplacementChoice { .. } => {
                panic!("the counters branch must not create a Spirit token")
            }
            other => panic!("unexpected decision while resolving Endure counters: {other:?}"),
        }
    }
    assert!(saw_branch, "Warden Endure raised ChooseOneOfBranch");
    assert_eq!(
        runner.state().objects[&bear]
            .counters(Reader::Outside)
            .get(&CounterType::Plus1Plus1)
            .copied(),
        Some(4),
        "X=2 counters doubled by Doubling Season landed on the entering creature"
    );
    assert_eq!(
        token_count(&runner, "Spirit"),
        0,
        "the counters branch creates no Spirit token"
    );
}

/// Pass from the declared attack to P1's priority in the declare blockers step.
fn pass_to_p1_declare_blockers_priority(runner: &mut GameRunner) {
    for _ in 0..20 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { player }
                if player == P1 && runner.state().phase == Phase::DeclareBlockers =>
            {
                return;
            }
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("order triggers");
            }
            WaitingFor::DeclareBlockers { .. } => {
                runner
                    .act(GameAction::DeclareBlockers {
                        assignments: Vec::new(),
                    })
                    .expect("declare no blockers");
            }
            other => panic!("unexpected decision before Mirror Match: {other:?}"),
        }
    }
    panic!("P1 never received priority in the declare blockers step");
}

/// P5-Mirror: Mirror Match's blocking copy carries the spell's popped stack
/// entry and occurrence, and the copies block their attacker.
#[test]
fn mirror_match_blocking_copy_inherits_spell_origin() {
    let db = shared_card_db().expect("shared card db");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let attacker = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let mirror = scenario.add_real_card(P1, "Mirror Match", Zone::Hand, db);
    scenario.add_enchantment_from_oracle(P1, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P1, "Doubling Season", DOUBLING_SEASON);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(attacker, AttackTarget::Player(P1))])
        .expect("Grizzly Bears attacks");
    pass_to_p1_declare_blockers_priority(&mut runner);
    // Seed Mirror Match's mana after the precombat-main pool emptied (CR 106.4).
    give_mirror_match_mana(&mut runner);
    let commit = runner.cast(mirror).commit();
    let spell_entry = commit
        .state()
        .stack
        .back()
        .expect("Mirror Match is on the stack")
        .id;
    let spell_occurrence = commit
        .state()
        .objects
        .get(&mirror)
        .map(|object| object.incarnation);
    drop(commit);
    for _ in 0..80 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Mirror Match resolves");
            }
            other => panic!("unexpected decision while resolving Mirror Match: {other:?}"),
        }
    }
    // No replacement pauses here: the journaled copy commands carry the spell
    // origin and every created copy blocks the attacker.
    let mut saw_copy = false;
    for entry in runner.state().resolved_rules_journal.entries() {
        let Some(ResolvedRulesCommand::TokenCreation(command)) = entry.command.as_ref() else {
            continue;
        };
        let ResolvedTokenBody::Copy { copy, .. } = &command.body else {
            continue;
        };
        let origin = *copy.creation_origin.get();
        assert_eq!(origin.stack_entry, Some(spell_entry));
        assert_eq!(
            origin.source_incarnation.map(|source| source.object_id),
            Some(mirror)
        );
        if let Some(incarnation) = spell_occurrence {
            assert_eq!(
                origin.source_incarnation.map(|source| source.incarnation),
                Some(incarnation)
            );
        }
        saw_copy = true;
    }
    assert!(
        saw_copy,
        "reach guard: Mirror Match's blocking copy token birth is journaled"
    );
    let combat = runner.state().combat.as_ref().expect("combat is active");
    let blocking_copies: Vec<ObjectId> = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| {
            let object = &runner.state().objects[id];
            object.is_token && object.name == "Grizzly Bears"
        })
        .collect();
    assert_eq!(
        blocking_copies.len(),
        4,
        "Parallel Lives and Doubling Season doubled the blocking copy twice"
    );
    assert_eq!(
        token_named(&runner, "Grizzly Bears"),
        4,
        "Parallel Lives and Doubling Season doubled the blocking copy twice"
    );
    for copy in blocking_copies {
        assert_eq!(
            combat.blocker_to_attacker.get(&copy).map(Vec::as_slice),
            Some(&[attacker][..]),
            "the copy enters blocking the attacker"
        );
    }
}

/// CR 509.4 + CR 614.1a: Queen Allenal adds a Soldier to Mirror Match's two
/// copies, and creation pauses while its controller chooses which attacker the
/// Soldier blocks. After the answer the Soldier still names Queen Allenal, with
/// no stack entry, and each copy names Mirror Match, not the attacker it copies.
#[test]
fn a_token_paused_on_its_blocking_choice_still_names_its_own_maker() {
    let db = shared_card_db().expect("shared card db");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let ox = scenario.add_real_card(P0, "Yoked Ox", Zone::Battlefield, db);
    let walker = scenario.add_real_card(P0, "Phyrexian Walker", Zone::Battlefield, db);
    let queen = scenario.add_real_card(P1, "Queen Allenal of Ruadach", Zone::Battlefield, db);
    let mirror = scenario.add_real_card(P1, "Mirror Match", Zone::Hand, db);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    runner
        .declare_attackers(&[
            (ox, AttackTarget::Player(P1)),
            (walker, AttackTarget::Player(P1)),
        ])
        .expect("both creatures attack");
    pass_to_p1_declare_blockers_priority(&mut runner);
    give_mirror_match_mana(&mut runner);
    let commit = runner.cast(mirror).commit();
    let spell_entry = commit
        .state()
        .stack
        .back()
        .expect("Mirror Match is on the stack")
        .id;
    let spell = ObjectIncarnationRef::of(mirror, commit.state().objects[&mirror].incarnation);
    drop(commit);
    let queen_pin = ObjectIncarnationRef::of(queen, runner.state().objects[&queen].incarnation);

    let mut events = Vec::new();
    let mut soldier = None;
    for _ in 0..80 {
        let action = match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } if runner.state().stack.is_empty() => break,
            WaitingFor::Priority { .. } => GameAction::PassPriority,
            WaitingFor::EntryBlockingAttackerChoice { object_id, .. } => {
                assert_eq!(soldier.replace(object_id), None, "one token asks, once");
                assert!(
                    !events.iter().any(|event| matches!(
                        event,
                        GameEvent::TokenCreated { object_id: created, .. } if *created == object_id
                    )),
                    "the Soldier is announced only after the answer"
                );
                GameAction::ChooseTarget {
                    target: Some(TargetRef::Object(walker)),
                }
            }
            other => panic!("unexpected decision while resolving Mirror Match: {other:?}"),
        };
        events.extend(runner.act(action).expect("Mirror Match resolves").events);
    }
    let soldier = soldier.expect("reach guard: creation paused on the Soldier's blocking choice");

    let mut soldiers = 0;
    let mut copies = 0;
    for event in &events {
        let GameEvent::TokenCreated {
            object_id,
            stack_entry,
            source_incarnation,
            ..
        } = event
        else {
            continue;
        };
        if *object_id == soldier {
            soldiers += 1;
            assert_eq!(
                (*stack_entry.get(), *source_incarnation.get()),
                (None, Some(queen_pin))
            );
        } else {
            copies += 1;
            assert_eq!(
                (*stack_entry.get(), *source_incarnation.get()),
                (Some(spell_entry), Some(spell))
            );
        }
    }
    assert_eq!((copies, soldiers), (2, 1), "every token is announced once");
}

/// P5-Mirror negative: Mirror Match cast while the only attacker attacks a
/// different opponent creates no copy.
#[test]
fn mirror_match_creates_no_copy_when_nothing_attacks_its_caster() {
    let db = shared_card_db().expect("shared card db");
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let attacker = scenario.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let mirror = scenario.add_real_card(P1, "Mirror Match", Zone::Hand, db);
    scenario.add_enchantment_from_oracle(P1, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P1, "Doubling Season", DOUBLING_SEASON);
    let mut runner = scenario.build();
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(attacker, AttackTarget::Player(P2))])
        .expect("Grizzly Bears attacks the other opponent");
    for _ in 0..30 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { player }
                if player == P1 && runner.state().phase == Phase::DeclareBlockers =>
            {
                break;
            }
            WaitingFor::Priority { .. } => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("order triggers");
            }
            WaitingFor::DeclareBlockers { .. } => {
                runner
                    .act(GameAction::DeclareBlockers {
                        assignments: Vec::new(),
                    })
                    .expect("declare no blockers");
            }
            other => panic!("unexpected decision before the negative Mirror Match: {other:?}"),
        }
    }
    // Seed Mirror Match's mana after the precombat-main pool emptied (CR 106.4).
    give_mirror_match_mana(&mut runner);
    let commit = runner.cast(mirror).commit();
    let spell_entry = commit
        .state()
        .stack
        .back()
        .expect("Mirror Match is on the stack")
        .id;
    drop(commit);
    for _ in 0..60 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Mirror Match resolves");
            }
            WaitingFor::ReplacementChoice { .. } => {
                panic!("no creature attacks P1, so Mirror Match must raise no copy proposal");
            }
            other => {
                panic!("unexpected decision while resolving the negative Mirror Match: {other:?}")
            }
        }
    }
    assert_eq!(
        runner.state().objects[&mirror].zone,
        Zone::Graveyard,
        "reach guard: Mirror Match resolved for spell entry {spell_entry:?}"
    );
    assert_eq!(
        token_named(&runner, "Grizzly Bears"),
        0,
        "no copy is created for an attacker that does not attack the caster"
    );
}

/// P5-Encore: Eumidian Wastewaker's Encore token copy carries the activated
/// ability's entry and the exiled card's occurrence; without activation no
/// token is created.
#[test]
fn eumidian_encore_copy_inherits_activated_ability_origin() {
    let db = shared_card_db().expect("shared card db");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let wastewaker = scenario.add_real_card(P0, "Eumidian Wastewaker", Zone::Graveyard, db);
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let mut mana = vec![
        ManaUnit::new(ManaType::Black, ObjectId(0), false, vec![]),
        ManaUnit::new(ManaType::Black, ObjectId(0), false, vec![]),
    ];
    mana.extend(colorless_mana(6));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    let ability_index = activated_ability_definitions(runner.state(), wastewaker)
        .into_iter()
        .find(|(_, ability)| matches!(&*ability.effect, Effect::Encore))
        .map(|(index, _)| index)
        .expect("Eumidian Wastewaker has an Encore activated ability");
    runner
        .act(GameAction::ActivateAbility {
            source_id: wastewaker,
            ability_index,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Encore");
    let mut encore_entry = None;
    let mut saw_proposal = false;
    for _ in 0..120 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("finalize mana payment");
            }
            WaitingFor::PayCost { .. } => {
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![wastewaker],
                    })
                    .expect("pay the Encore exile cost");
            }
            WaitingFor::Priority { .. } => {
                if encore_entry.is_none() {
                    if let Some(entry) = runner
                        .state()
                        .stack
                        .iter()
                        .find(|entry| entry.source_id == wastewaker)
                    {
                        encore_entry = Some(entry.id);
                    }
                }
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Encore resolves");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            WaitingFor::EntryAttackTargetChoice { valid_targets, .. } => {
                runner
                    .act(GameAction::ChooseEntryAttackTarget {
                        target: valid_targets[0],
                    })
                    .expect("attack target accepted");
            }
            WaitingFor::ReplacementChoice { .. } => {
                let entry = encore_entry.expect("the Encore activated entry is recorded");
                let ProposedEvent::CreateToken { copy, .. } = proposed_create(&runner) else {
                    panic!("expected Encore's copy proposal");
                };
                let copy = copy.as_deref().expect("Encore copies the exiled card");
                let origin = *copy.creation_origin.get();
                assert_eq!(origin.stack_entry, Some(entry));
                assert_eq!(
                    origin.source_incarnation.map(|source| source.object_id),
                    Some(wastewaker)
                );
                assert_eq!(copy.values.name, "Eumidian Wastewaker");
                saw_proposal = true;
                decline_replacement(&mut runner);
            }
            other => panic!("unexpected decision while resolving Encore: {other:?}"),
        }
    }
    assert!(saw_proposal, "reach guard: Encore raised a copy proposal");
    let tokens: Vec<ObjectId> = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| {
            let object = &runner.state().objects[id];
            object.is_token && object.name == "Eumidian Wastewaker"
        })
        .collect();
    assert_eq!(tokens.len(), 4, "one opponent, doubled by both multipliers");
    for token in tokens {
        assert!(
            runner.state().objects[&token].has_keyword(&Keyword::Haste),
            "the Encore token gains haste"
        );
    }

    // Negative: the card in the graveyard without the activation creates nothing.
    let mut quiet = GameScenario::new();
    quiet.at_phase(Phase::PreCombatMain);
    let card = quiet.add_real_card(P0, "Eumidian Wastewaker", Zone::Graveyard, db);
    quiet.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    quiet.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let runner = quiet.build();
    assert_eq!(runner.state().objects[&card].zone, Zone::Graveyard);
    assert_eq!(
        token_named(&runner, "Eumidian Wastewaker"),
        0,
        "without the Encore activation no token is created"
    );
}

/// P5-Myriad: a Warchief Giant attack in a three-player game raises a Myriad
/// copy proposal whose origin is the attacking-trigger entry and the Giant's
/// occurrence; in a two-player game no copy is created.
#[test]
fn myriad_copy_inherits_attack_trigger_origin_in_three_player_game() {
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let giant = scenario
        .add_creature(P0, "Warchief Giant", 5, 3)
        .from_oracle_text_with_keywords(&["Haste", "Myriad"], WARCHIEF_GIANT_ORACLE)
        .id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let mut runner = scenario.build();
    let giant_occurrence = runner.state().objects[&giant].incarnation;
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(giant, AttackTarget::Player(P1))])
        .expect("Warchief Giant attacks P1");
    let mut trigger_entry = None;
    let mut saw_proposal = false;
    for _ in 0..100 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if trigger_entry.is_none() {
                    if let Some(entry) = runner
                        .state()
                        .stack
                        .iter()
                        .find(|entry| entry.source_id == giant)
                    {
                        trigger_entry = Some(entry.id);
                    }
                }
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Myriad resolves");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            WaitingFor::OptionalEffectChoice { .. } => {
                runner
                    .act(GameAction::DecideOptionalEffect { accept: true })
                    .expect("accept the Myriad copy");
            }
            WaitingFor::ReplacementChoice { .. } => {
                let entry = trigger_entry.expect("the Myriad trigger entry is recorded");
                let ProposedEvent::CreateToken { copy, .. } = proposed_create(&runner) else {
                    panic!("expected Myriad's copy proposal");
                };
                let copy = copy.as_deref().expect("Myriad creates a copy token");
                let origin = *copy.creation_origin.get();
                assert_eq!(origin.stack_entry, Some(entry));
                assert_eq!(
                    origin.source_incarnation,
                    Some(engine::types::identifiers::ObjectIncarnationRef::of(
                        giant,
                        giant_occurrence,
                    ))
                );
                assert!(copy.tapped, "the Myriad copy enters tapped");
                saw_proposal = true;
                decline_replacement(&mut runner);
            }
            other => panic!("unexpected decision while resolving Myriad: {other:?}"),
        }
    }
    assert!(
        saw_proposal,
        "reach guard: the three-player attack raised a Myriad copy proposal"
    );
    assert_eq!(
        token_named(&runner, "Warchief Giant"),
        4,
        "the declined Myriad batch creates one copy per other opponent, doubled twice"
    );

    // Control: without the replacement pause, Myriad's post-creation seating
    // puts each created copy into combat attacking the other opponent.
    let mut control = GameScenario::new_n_player(3, 42);
    control.at_phase(Phase::PreCombatMain);
    control
        .add_creature(P0, "Warchief Giant", 5, 3)
        .from_oracle_text_with_keywords(&["Haste", "Myriad"], WARCHIEF_GIANT_ORACLE);
    control.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    control.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let mut runner = control.build();
    let control_giant = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .find(|id| runner.state().objects[id].name == "Warchief Giant")
        .expect("Warchief Giant on the battlefield");
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(control_giant, AttackTarget::Player(P1))])
        .expect("Warchief Giant attacks P1");
    for _ in 0..80 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Myriad resolves");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            WaitingFor::OptionalEffectChoice { .. } => {
                runner
                    .act(GameAction::DecideOptionalEffect { accept: true })
                    .expect("accept the Myriad copy");
            }
            other => panic!("unexpected decision in the unpaused Myriad control: {other:?}"),
        }
    }
    let combat = runner.state().combat.as_ref().expect("combat is active");
    let attacking_p2 = combat
        .attackers
        .iter()
        .filter(|info| {
            let object = runner.state().objects.get(&info.object_id);
            info.attack_target == AttackTarget::Player(P2)
                && object.is_some_and(|object| object.is_token && object.name == "Warchief Giant")
        })
        .count();
    assert_eq!(
        attacking_p2, 4,
        "each Myriad copy attacks the other opponent"
    );

    // Negative: a two-player attack has no opponent other than defending player.
    let mut duel = GameScenario::new();
    duel.at_phase(Phase::PreCombatMain);
    duel.add_creature(P0, "Warchief Giant", 5, 3)
        .from_oracle_text_with_keywords(&["Haste", "Myriad"], WARCHIEF_GIANT_ORACLE);
    duel.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    duel.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    let mut runner = duel.build();
    let duel_giant = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .find(|id| runner.state().objects[id].name == "Warchief Giant")
        .expect("Warchief Giant on the battlefield");
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(duel_giant, AttackTarget::Player(P1))])
        .expect("Warchief Giant attacks P1");
    for _ in 0..60 {
        match runner.state().waiting_for.clone() {
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("pass priority while Myriad resolves");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            WaitingFor::OptionalEffectChoice { .. } => {
                runner
                    .act(GameAction::DecideOptionalEffect { accept: true })
                    .expect("accept the Myriad optional");
            }
            WaitingFor::ReplacementChoice { .. } => {
                panic!("a two-player attack must create no Myriad copy proposal");
            }
            other => panic!("unexpected decision in the two-player Myriad negative: {other:?}"),
        }
    }
    assert_eq!(
        token_named(&runner, "Warchief Giant"),
        0,
        "no Myriad copy exists in a two-player game"
    );
}

fn synthetic_creature_face(name: &str, mana_value: u32) -> CardFace {
    CardFace {
        name: name.to_string(),
        mana_cost: ManaCost::Cost {
            shards: vec![],
            generic: mana_value,
        },
        card_type: CardType {
            supertypes: vec![],
            core_types: vec![CoreType::Creature],
            subtypes: vec!["Beast".to_string()],
        },
        power: Some(PtValue::Fixed(mana_value as i32)),
        toughness: Some(PtValue::Fixed(mana_value as i32)),
        ..Default::default()
    }
}

/// P5-Momir: the Momir emblem's pool-copy token carries the activated ability's
/// popped entry and the emblem source occurrence; an X with no matching
/// creature creates no token.
#[test]
fn momir_emblem_pool_copy_inherits_ability_origin() {
    let run = |faces: &[CardFace]| -> (Vec<TokenCreationOrigin>, usize, usize) {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
        scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
        // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
        add_jinnie_fay(&mut scenario, P0);
        let discard = scenario.add_card_to_hand(P0, "Plains");
        scenario.with_mana_pool(P0, colorless_mana(3));
        let mut runner = scenario.build();
        let emblem = grant_emblem(
            runner.state_mut(),
            P0,
            Vec::new(),
            Vec::new(),
            vec![momir_emblem_ability()],
        );
        let _db = install_synthetic_card_db(runner.state_mut(), faces);
        runner
            .act(GameAction::ActivateAbility {
                source_id: emblem,
                ability_index: 0,
                payment_mode: CastPaymentMode::Auto,
            })
            .expect("activate the Momir emblem");
        let mut ability_entry = None;
        let mut origins = Vec::new();
        let mut proposals = 0usize;
        for _ in 0..80 {
            match runner.state().waiting_for.clone() {
                WaitingFor::ChooseXValue { .. } => {
                    runner
                        .act(GameAction::ChooseX { value: 3 })
                        .expect("ChooseX accepted");
                }
                WaitingFor::PayCost {
                    kind: PayCostKind::Discard,
                    ..
                } => {
                    runner
                        .act(GameAction::SelectCards {
                            cards: vec![discard],
                        })
                        .expect("discard paid");
                }
                WaitingFor::ManaPayment { .. } => {
                    runner
                        .act(GameAction::PassPriority)
                        .expect("mana payment finalized");
                }
                WaitingFor::Priority { .. } => {
                    if ability_entry.is_none() {
                        if let Some(entry) = runner
                            .state()
                            .stack
                            .iter()
                            .find(|entry| entry.source_id == emblem)
                        {
                            ability_entry = Some(entry.id);
                        }
                    }
                    if runner.state().stack.is_empty()
                        && runner.state().pending_replacement.is_none()
                    {
                        break;
                    }
                    runner
                        .act(GameAction::PassPriority)
                        .expect("pass priority while the Momir ability resolves");
                }
                WaitingFor::ReplacementChoice { .. } => {
                    let entry = ability_entry.expect("the emblem ability entry is recorded");
                    let ProposedEvent::CreateToken { copy, .. } = proposed_create(&runner) else {
                        panic!("expected the pool-copy proposal");
                    };
                    let copy = copy.as_deref().expect("the pool creates a copy token");
                    let origin = *copy.creation_origin.get();
                    assert_eq!(origin.stack_entry, Some(entry));
                    assert_eq!(
                        origin.source_incarnation.map(|source| source.object_id),
                        Some(emblem)
                    );
                    origins.push(origin);
                    proposals += 1;
                    decline_replacement(&mut runner);
                }
                other => panic!("unexpected decision while activating Momir: {other:?}"),
            }
        }
        (origins, proposals, token_named(&runner, "Hill Giant"))
    };

    let (origins, proposals, tokens) = run(&[synthetic_creature_face("Hill Giant", 3)]);
    assert!(
        proposals > 0 && !origins.is_empty(),
        "reach guard: the MV-3 pool created a proposal"
    );
    assert_eq!(tokens, 4, "one copy token doubled twice");

    // Negative: no creature with mana value 3 creates no token and no proposal.
    let (_, proposals, tokens) = run(&[synthetic_creature_face("Gray Ogre", 2)]);
    assert_eq!(proposals, 0, "no matching creature raises no copy proposal");
    assert_eq!(tokens, 0, "no matching creature creates no token");
}

fn add_benthic_anomaly(scenario: &mut GameScenario) -> ObjectId {
    let mut builder = scenario.add_creature_to_hand(P0, "Benthic Anomaly", 7, 8);
    builder
        .from_oracle_text_with_keywords(&["Devoid"], BENTHIC_ANOMALY_ORACLE)
        .with_subtypes(vec!["Eldrazi", "Serpent"])
        .with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::Blue],
            generic: 6,
        });
    builder.id()
}

fn cast_benthic(runner: &mut GameRunner, spell: ObjectId) -> ObjectId {
    let pool = &mut runner
        .state_mut()
        .players
        .iter_mut()
        .find(|player| player.id == P0)
        .expect("P0 exists")
        .mana_pool;
    for _ in 0..6 {
        pool.add(ManaUnit::new(
            ManaType::Colorless,
            ObjectId(0),
            false,
            vec![],
        ));
    }
    pool.add(ManaUnit::new(ManaType::Blue, ObjectId(0), false, vec![]));
    let card_id = runner.state().objects[&spell].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: spell,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("Benthic Anomaly is cast");
    runner
        .state()
        .stack
        .back()
        .expect("the cast trigger is on the stack")
        .id
}

fn drive_benthic(
    runner: &mut GameRunner,
    trigger_entry: ObjectId,
    anomaly: ObjectId,
) -> (usize, usize) {
    let mut selections = 0usize;
    let mut proposals = 0usize;
    for _ in 0..160 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ChooseFromZoneOpponentChooser {
                candidates,
                purpose: ZoneOpponentChooserPurpose::PerPlayerChoiceOrder,
                ..
            } => {
                runner
                    .act(GameAction::ChooseZoneOpponentChooser {
                        opponent: candidates[0],
                    })
                    .expect("opponent order choice accepted");
            }
            WaitingFor::ChooseFromZoneChoice { player, cards, .. } => {
                assert_eq!(player, P0, "the caster chooses for each opponent");
                runner
                    .act(GameAction::SelectCards {
                        cards: vec![cards[0]],
                    })
                    .expect("per-opponent creature chosen");
            }
            WaitingFor::EachPlayerCopyChosenSelection {
                player,
                eligible,
                creation_origin,
                ..
            } => {
                assert_eq!(player, P0, "the caster picks the copy source");
                assert_eq!(
                    creation_origin.get().stack_entry,
                    Some(trigger_entry),
                    "the selection prompt carries the cast trigger entry"
                );
                let chosen = eligible
                    .iter()
                    .find_map(|target| match target {
                        TargetRef::Object(id)
                            if runner
                                .state()
                                .objects
                                .get(id)
                                .is_some_and(|object| object.name == "Grizzly Bears") =>
                        {
                            Some(*id)
                        }
                        _ => None,
                    })
                    .or_else(|| {
                        eligible.iter().find_map(|target| match target {
                            TargetRef::Object(id) => Some(*id),
                            _ => None,
                        })
                    })
                    .expect("an object is offered");
                selections += 1;
                runner
                    .act(GameAction::SelectTargets {
                        targets: vec![TargetRef::Object(chosen)],
                    })
                    .expect("copy pick accepted");
            }
            WaitingFor::ReplacementChoice { .. } => {
                let ProposedEvent::CreateToken { copy, .. } = proposed_create(runner) else {
                    panic!("expected Benthic's copy CreateToken");
                };
                let copy = copy.as_deref().expect("Benthic creates a copy token");
                let origin = *copy.creation_origin.get();
                assert_eq!(
                    origin.stack_entry,
                    Some(trigger_entry),
                    "the copy proposal carries the cast trigger entry"
                );
                let Some(carrier) = runner
                    .state()
                    .resolving_stack_entry
                    .as_ref()
                    .and_then(|entry| entry.ability())
                else {
                    panic!("the cast trigger is the resolving carrier");
                };
                let carrier_origin = *carrier.creation_origin.get();
                assert_eq!(
                    carrier_origin.stack_entry,
                    Some(trigger_entry),
                    "the resolving trigger carries the popped entry"
                );
                assert_eq!(
                    origin.source_incarnation, carrier_origin.source_incarnation,
                    "the copy origin source occurrence matches the resolving trigger's captured source"
                );
                assert_eq!(
                    origin.source_incarnation.map(|source| source.object_id),
                    Some(anomaly),
                    "the copy origin names Benthic Anomaly, the spell on the stack"
                );
                // The copy-owner child frame is parked above the APNAP walk
                // while the replacement choice is open; inspect the parked
                // EachPlayerCopyChosen frame itself rather than the top frame.
                let pending = runner
                    .state()
                    .resolution_stack
                    .iter()
                    .find_map(|frame| match frame {
                        ResolutionFrame::EachPlayerCopyChosen(pending) => Some(pending),
                        _ => None,
                    })
                    .expect(
                        "the pending EachPlayerCopyChosen frame is parked under the copy owner",
                    );
                assert_eq!(
                    pending.creation_origin.get().stack_entry,
                    Some(trigger_entry),
                    "the parked EachPlayerCopyChosen frame carries the cast trigger entry"
                );
                proposals += 1;
                decline_replacement(runner);
            }
            WaitingFor::Priority { .. } => {
                if runner.state().stack.is_empty() && runner.state().pending_replacement.is_none() {
                    break;
                }
                runner
                    .act(GameAction::PassPriority)
                    .expect("priority pass legal while Benthic resolves");
            }
            WaitingFor::OrderTriggers { triggers, .. } => {
                runner
                    .act(GameAction::OrderTriggers {
                        order: (0..triggers.len()).collect(),
                    })
                    .expect("trigger order accepted");
            }
            other => panic!("unexpected decision while resolving Benthic: {other:?}"),
        }
    }
    (selections, proposals)
}

/// P5-Benthic: Benthic Anomaly's EachPlayerCopyChosen copy carries the
/// cast-trigger origin across the selection and pending frames and through
/// the replacement resume; with eligible creatures and no multipliers one copy
/// is made with the same origin, and with no eligible opponent creatures no
/// selection or copy is produced.
#[test]
fn benthic_each_player_copy_chosen_inherits_cast_trigger_origin() {
    // Positive with both multipliers: the copy pauses on a ReplacementChoice.
    let mut scenario = GameScenario::new_n_player(3, 300);
    scenario.at_phase(Phase::PreCombatMain);
    let bear = scenario.add_creature(P1, "Grizzly Bears", 2, 2).id();
    let _wurm = scenario.add_creature(P2, "Craw Wurm", 6, 4).id();
    scenario.add_enchantment_from_oracle(P0, "Parallel Lives", PARALLEL_LIVES);
    scenario.add_enchantment_from_oracle(P0, "Doubling Season", DOUBLING_SEASON);
    // Jinnie Fay's optional "you may instead" replacement pauses token creation (CR 614.1a).
    add_jinnie_fay(&mut scenario, P0);
    let anomaly = add_benthic_anomaly(&mut scenario);
    let mut runner = scenario.build();
    runner.state_mut().all_creature_types =
        ["Bear", "Wurm", "Eldrazi", "Serpent", "Golem", "Human"]
            .into_iter()
            .map(String::from)
            .collect();
    let trigger_entry = cast_benthic(&mut runner, anomaly);
    let (selections, proposals) = drive_benthic(&mut runner, trigger_entry, anomaly);
    assert_eq!(selections, 1, "reach guard: one copy pick was offered");
    assert!(proposals > 0, "reach guard: the copy paused on a proposal");
    assert_eq!(
        token_named(&runner, "Grizzly Bears"),
        4,
        "the chosen Bear copy was doubled twice"
    );
    assert_eq!(
        runner.state().objects[&anomaly].zone,
        Zone::Battlefield,
        "Benthic Anomaly itself resolved"
    );

    // Positive control without multipliers: exactly one copy, origin read from
    // the journaled token command.
    let mut plain = GameScenario::new_n_player(3, 300);
    plain.at_phase(Phase::PreCombatMain);
    plain.add_creature(P1, "Grizzly Bears", 2, 2);
    plain.add_creature(P2, "Craw Wurm", 6, 4);
    let anomaly = add_benthic_anomaly(&mut plain);
    let mut runner = plain.build();
    runner.state_mut().all_creature_types =
        ["Bear", "Wurm", "Eldrazi", "Serpent", "Golem", "Human"]
            .into_iter()
            .map(String::from)
            .collect();
    let trigger_entry = cast_benthic(&mut runner, anomaly);
    let (selections, proposals) = drive_benthic(&mut runner, trigger_entry, anomaly);
    assert_eq!(
        selections, 1,
        "reach guard: one copy pick without multipliers"
    );
    assert_eq!(proposals, 0, "no replacement pause without multipliers");
    assert_eq!(
        token_named(&runner, "Grizzly Bears"),
        1,
        "without Parallel Lives and Doubling Season one copy is created"
    );
    let journal_origin = runner
        .state()
        .resolved_rules_journal
        .entries()
        .iter()
        .filter_map(|entry| match entry.command.as_ref()? {
            ResolvedRulesCommand::TokenCreation(command) => match &command.body {
                ResolvedTokenBody::Copy { copy, .. } => Some(*copy.creation_origin.get()),
                _ => None,
            },
            _ => None,
        })
        .next_back()
        .expect("the copy token birth is journaled");
    assert_eq!(
        journal_origin.stack_entry,
        Some(trigger_entry),
        "the single copy carries the cast trigger's entry"
    );
    assert_eq!(
        journal_origin
            .source_incarnation
            .map(|source| source.object_id),
        Some(anomaly),
        "the single copy names Benthic Anomaly's occurrence"
    );

    // Negative: no eligible opponent creatures raises no selection prompt and
    // no copy proposal.
    let mut empty = GameScenario::new_n_player(3, 300);
    empty.at_phase(Phase::PreCombatMain);
    let anomaly = add_benthic_anomaly(&mut empty);
    let mut runner = empty.build();
    runner.state_mut().all_creature_types =
        ["Bear", "Wurm", "Eldrazi", "Serpent", "Golem", "Human"]
            .into_iter()
            .map(String::from)
            .collect();
    let trigger_entry = cast_benthic(&mut runner, anomaly);
    let (selections, proposals) = drive_benthic(&mut runner, trigger_entry, anomaly);
    assert_eq!(
        selections, 0,
        "no eligible opponent creatures raises no selection"
    );
    assert_eq!(
        proposals, 0,
        "no eligible opponent creatures raises no copy proposal"
    );
    assert_eq!(
        runner.state().objects[&anomaly].zone,
        Zone::Battlefield,
        "reach guard: Benthic Anomaly itself still resolved"
    );
    assert_eq!(
        token_named(&runner, "Grizzly Bears"),
        0,
        "no copy token exists without eligible opponent creatures"
    );
    let _ = bear;
}

fn viewer_json(state: &GameState) -> [(&'static str, Value); 4] {
    [
        ("P0", filter_state_for_viewer(state, P0)),
        ("P1", filter_state_for_viewer(state, P1)),
        ("unseated", filter_state_for_unseated_viewer(state)),
        (
            "debug P1",
            filter_state_for_viewer_with_hand_disclosure(state, P1, HandDisclosure::DebugRevealAll),
        ),
    ]
    .map(|(viewer, state)| {
        (
            viewer,
            serde_json::to_value(state).expect("filtered state serializes"),
        )
    })
}

fn find_creation_origin_keys(value: &Value, path: &str, found: &mut Vec<String>) {
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                let path = format!("{path}/{key}");
                if key == "creation_origin" {
                    found.push(path);
                } else {
                    find_creation_origin_keys(value, &path, found);
                }
            }
        }
        Value::Array(values) => {
            for (index, value) in values.iter().enumerate() {
                find_creation_origin_keys(value, &format!("{path}/{index}"), found);
            }
        }
        _ => {}
    }
}

#[test]
fn parked_trigger_resume_creation_origin_is_retained_only_by_trusted_serialization() {
    let mut runner = GameScenario::new().build();
    let origin = TokenCreationOrigin {
        stack_entry: Some(ObjectId(41)),
        source_incarnation: Some(ObjectIncarnationRef::of(ObjectId(42), 3)),
    };
    // Put together by hand to cover this field; it is not a position from play. The viewer's
    // typed WaitingFor reset does not visit this suspended prompt.
    runner.state_mut().pending_trigger_order = Some(PendingTriggerOrder {
        groups: Vec::new(),
        resume_after_ordering: Some(Box::new(WaitingFor::PopulateChoice {
            player: P0,
            source_id: ObjectId(42),
            valid_tokens: Vec::new(),
            creation_origin: DisplayOnly::new(origin),
        })),
    });
    let state = runner.state();
    let resume = "/pending_trigger_order/resume_after_ordering";
    let origin_path = format!("{resume}/data/creation_origin");

    let raw = serde_json::to_value(state).expect("trusted full state serializes");
    let expected_origin = serde_json::to_value(origin).unwrap();
    assert_eq!(raw.pointer(&origin_path), Some(&expected_origin));

    let assert_redacted = |viewer: &str, projected: &Value| {
        let prompt = projected.pointer(resume).expect("suspended prompt remains");
        assert_eq!(prompt["type"], "PopulateChoice", "{viewer}");
        let mut found = Vec::new();
        find_creation_origin_keys(projected, viewer, &mut found);
        assert!(found.is_empty(), "viewer JSON exposes {found:#?}");
    };
    for (viewer, projected) in viewer_json(state) {
        assert_redacted(viewer, &projected);
    }
    let envelope = serde_json::to_value(ClientGameStateRef::wrap(state, Some(P0)))
        .expect("client envelope serializes");
    assert_redacted("client envelope", &envelope["state"]);

    let saved = serde_json::to_value(TrustedGameStateEnvelope::capture(state.clone()))
        .expect("trusted save serializes");
    assert_eq!(saved["state"].pointer(&origin_path), Some(&expected_origin));
    let restored = serde_json::from_value::<TrustedGameStateEnvelope>(saved)
        .expect("trusted save deserializes")
        .into_game_state();
    let Some(WaitingFor::PopulateChoice {
        creation_origin, ..
    }) = restored
        .pending_trigger_order
        .as_ref()
        .and_then(|order| order.resume_after_ordering.as_deref())
    else {
        panic!("trusted save restores the suspended prompt");
    };
    assert_eq!(*creation_origin.get(), origin);
}

// Cards in these scenarios come from the committed MTGJSON integration fixture;
// no replacement definitions, token specs or pending prompts are synthesized.
fn test_of_faith_damage_board() -> (GameRunner, ObjectId, ObjectId) {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Furnace of Rath", Zone::Battlefield, db);
    let creature = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let faith = scenario.add_real_card(P0, "Test of Faith", Zone::Hand, db);
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
    let mut mana = colorless_mana(1);
    mana.extend(
        [ManaType::White, ManaType::Red]
            .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner.state_mut().debug_mode = true;
    runner.state_mut().debug_permitted.insert(P1);

    runner.cast(faith).target_object(creature).resolve();
    assert_eq!(runner.state().objects[&faith].zone, Zone::Graveyard);
    (runner, bolt, creature)
}

fn bolt_damage_prompt(
    runner: &mut GameRunner,
    bolt: ObjectId,
    creature: ObjectId,
) -> ReplacementAutoChoice {
    runner.cast(bolt).target_object(creature).commit();
    runner.pass_both_players();

    let WaitingFor::ReplacementChoice {
        player,
        candidates,
        remember_identity: Some(key),
        ..
    } = &runner.state().waiting_for
    else {
        panic!("P1 must get a rememberable damage replacement order");
    };
    assert_eq!(
        (*player, candidates.len(), key.candidates.len()),
        (P1, 2, 2)
    );
    let furnace = candidates
        .iter()
        .position(|candidate| candidate.source_name == "Furnace of Rath")
        .expect("Furnace of Rath is one of the two choices");
    ReplacementAutoChoice::Order {
        order: vec![1 - furnace, furnace],
    }
}

#[test]
fn replacement_preference_creation_origin_is_absent_from_every_viewer() {
    let (mut runner, bolt, creature) = test_of_faith_damage_board();
    let choice = bolt_damage_prompt(&mut runner, bolt, creature);
    let prompt = viewer_json(runner.state());
    runner
        .act(GameAction::ChooseReplacementAndRemember { choice })
        .expect("P1 orders the replacements and remembers the choice");
    finish_priority(&mut runner);
    assert_eq!(runner.state().replacement_auto_choices.len(), 1);
    let remembered = viewer_json(runner.state());

    let mut found = Vec::new();
    for (stage, views, record_pointer) in [
        (
            "prompt",
            prompt,
            "/waiting_for/data/remember_identity/candidates",
        ),
        (
            "remembered",
            remembered,
            "/replacement_auto_choices/0/key/candidates",
        ),
    ] {
        for (viewer, value) in views {
            if matches!(viewer, "P1" | "debug P1") {
                let candidates = value
                    .pointer(record_pointer)
                    .and_then(Value::as_array)
                    .unwrap_or_else(|| panic!("{stage}: {viewer} sees the replacement identity"));
                assert_eq!(candidates.len(), 2, "{stage}: {viewer}");
                assert!(
                    candidates
                        .iter()
                        .any(|candidate| candidate["data"]["rider"].is_object()),
                    "{stage}: {viewer} sees the Test of Faith rider"
                );
            }
            find_creation_origin_keys(&value, &format!("{stage}/{viewer}"), &mut found);
        }
    }
    assert!(found.is_empty(), "viewer JSON exposes {found:#?}");
}

#[test]
fn replacement_preference_id_ignores_the_riders_creation_origin() {
    let (mut stamped, bolt, creature) = test_of_faith_damage_board();
    let mut blank = GameRunner::from_state(stamped.state().clone());
    // No game action can alter only provenance. Change that field on the
    // installed rider before Bolt constructs either prompt and identity.
    let arena = &mut blank.state_mut().replacement_continuations;
    assert_eq!(arena.len(), 1, "only Test of Faith installs a rider");
    let rider = arena.get_mut(0).expect("Test of Faith's installed rider");
    assert!(!rider.creation_origin.get().is_empty());
    rider.creation_origin = Default::default();

    let remember = |runner: &mut GameRunner| -> ReplacementAutoChoiceId {
        let choice = bolt_damage_prompt(runner, bolt, creature);
        runner
            .act(GameAction::ChooseReplacementAndRemember { choice })
            .expect("remember the replacement order");
        let [record] = runner.state().replacement_auto_choices.as_slice() else {
            panic!("exactly one remembered choice");
        };
        record.id.clone()
    };
    assert_eq!(
        remember(&mut stamped),
        remember(&mut blank),
        "the same remembered replacement order has the same selector"
    );
}

#[test]
fn replacement_preference_id_preserves_the_base_bytes_for_an_origin_free_rider() {
    let (mut runner, bolt, creature) = test_of_faith_damage_board();
    let rider = runner
        .state_mut()
        .replacement_continuations
        .get_mut(0)
        .expect("Test of Faith's installed rider");
    rider.creation_origin = DisplayOnly::default();
    rider.printed_clause = DisplayOnly::new(Some(Box::new(PrintedClause {
        face_name: "Test of Faith".into(),
        producer: PrintedProducer::Spell(0),
        depth: 1,
        fragment: "put a +1/+1 counter on that creature".into(),
    })));
    let original_rider = rider.clone();

    let choice = bolt_damage_prompt(&mut runner, bolt, creature);
    let WaitingFor::ReplacementChoice {
        remember_identity: Some(mut base_key),
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!("P1 gets a rememberable replacement order");
    };
    let mut riders = base_key.candidates.iter_mut().filter_map(|candidate| {
        if let ReplacementAutoChoiceIdentity::Definition {
            rider: Some(rider), ..
        } = candidate
        {
            Some(rider.as_mut())
        } else {
            None
        }
    });
    let inline_rider = riders.next().expect("Test of Faith's rider");
    assert!(riders.next().is_none(), "only Test of Faith has a rider");
    // Base hashes the ordinary key JSON with the arena rider copied by value,
    // including its printed clause. Do not take the expected rider from the prompt.
    *inline_rider = original_rider;
    let mut base_json = serde_json::to_value(&base_key).expect("base key serializes");
    assert!(
        strip_maker_record(&mut base_json).1 > 0,
        "reach: the plain key has a field the base never wrote"
    );
    let mut bytes = serde_json::to_string(&base_key).expect("base key serializes");
    bytes = bytes.replace("\"stack_creation_source\":\"AbilitySource\",", "");
    assert!(!bytes.contains("stack_creation_source") && !bytes.contains("creation_origin"));
    let expected = ReplacementAutoChoiceId(format!("r{:x}", Sha256::digest(bytes)));

    runner
        .act(GameAction::ChooseReplacementAndRemember { choice })
        .expect("remember the replacement order");
    assert_eq!(runner.state().replacement_auto_choices[0].id, expected);
}

#[test]
fn resolution_damage_division_creation_origin_is_absent_from_every_viewer() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let master = scenario.add_real_card(P0, "Master of the Wild Hunt", Zone::Battlefield, db);
    let nighthawk = scenario.add_real_card(P1, "Vampire Nighthawk", Zone::Battlefield, db);
    let unsummon = scenario.add_real_card(P0, "Unsummon", Zone::Hand, db);
    let wolves = ["First Wolf", "Second Wolf"].map(|name| {
        scenario
            .add_creature(P0, name, 1, 2)
            .with_subtypes(vec!["Wolf"])
            .id()
    });
    scenario.with_mana_pool(
        P0,
        vec![ManaUnit::new(ManaType::Blue, ObjectId(0), false, vec![])],
    );
    let mut runner = scenario.build();
    runner.state_mut().debug_mode = true;
    runner.state_mut().debug_permitted.insert(P1);

    let battlefield_master = ObjectIncarnationRef::from_object(&runner.state().objects[&master]);
    runner
        .act(GameAction::ActivateAbility {
            source_id: master,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Master");
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(nighthawk)),
        })
        .expect("target Vampire Nighthawk");
    let entry = runner.state().stack.back().expect("Master on stack").id;
    runner.cast(unsummon).target_object(master).commit();
    runner.pass_both_players();
    assert_eq!(runner.state().objects[&master].zone, Zone::Hand);
    assert_eq!(
        runner.state().stack.back().map(|entry| entry.id),
        Some(entry)
    );
    runner.pass_both_players();

    let WaitingFor::DistributeAmong {
        player,
        total,
        targets,
        unit,
        scope: DistributionScope::ResolutionCandidates { pending_effect },
    } = &runner.state().waiting_for
    else {
        panic!("expected Nighthawk's resolution-time damage division");
    };
    assert_eq!((*player, *total), (P1, 2));
    assert_eq!(unit, &DistributionUnit::Damage);
    assert_eq!(targets.len(), wolves.len());
    assert!(wolves
        .iter()
        .all(|&wolf| targets.contains(&TargetRef::Object(wolf))));
    assert_eq!(
        *pending_effect.creation_origin.get(),
        TokenCreationOrigin {
            stack_entry: Some(entry),
            source_incarnation: Some(battlefield_master),
        }
    );

    let authoritative = serde_json::to_value(runner.state()).expect("trusted state serializes");
    let mut found = Vec::new();
    for (viewer, value) in viewer_json(runner.state()) {
        assert_eq!(value["waiting_for"]["type"], "DistributeAmong", "{viewer}");
        find_creation_origin_keys(&value, viewer, &mut found);
    }
    assert_eq!(
        serde_json::to_value(runner.state()).expect("trusted state serializes"),
        authoritative,
        "filtering does not mutate the authoritative state"
    );
    runner
        .act(GameAction::DistributeAmong {
            distribution: wolves.map(|wolf| (TargetRef::Object(wolf), 1)).to_vec(),
        })
        .expect("P1 can resume the damage division");
    assert!(found.is_empty(), "viewer JSON exposes {found:#?}");
}

fn words_of_wilding_waiting_after_naturalize() -> (GameRunner, ObjectId, ObjectIncarnationRef) {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let words = scenario.add_real_card(P0, "Words of Wilding", Zone::Battlefield, db);
    let naturalize = scenario.add_real_card(P0, "Naturalize", Zone::Hand, db);
    let divination = scenario.add_real_card(P0, "Divination", Zone::Hand, db);
    scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    scenario.add_card_to_library_top(P0, "Divination's remaining draw");
    let mut mana = colorless_mana(4);
    mana.extend(
        [ManaType::Green, ManaType::Blue]
            .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    let battlefield_words = ObjectIncarnationRef::from_object(&runner.state().objects[&words]);

    runner.activate(words, 0).resolve();
    runner.cast(naturalize).target_object(words).resolve();
    let object = &runner.state().objects[&words];
    assert_eq!(object.zone, Zone::Graveyard);
    assert_ne!(ObjectIncarnationRef::from_object(object), battlefield_words);
    (runner, divination, battlefield_words)
}

#[test]
fn words_of_wilding_creation_origin_never_uses_its_graveyard_occurrence() {
    let (mut runner, divination, battlefield_words) = words_of_wilding_waiting_after_naturalize();
    runner.cast(divination).resolve();
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("Words of Wilding replaces a draw with token creation");
    };
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Bear"));
    let origin = *spec.creation_origin.get();
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Bear"), 1);
    assert_eq!(origin.stack_entry, None);
    assert_eq!(origin.source_incarnation, Some(battlefield_words));
}

#[test]
fn inkshield_combat_rider_creation_origin_has_no_stack_entry() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let inkshield = scenario.add_real_card(P1, "Inkshield", Zone::Hand, db);
    let attacker = scenario.add_creature(P0, "Attacker", 3, 3).id();
    add_jinnie_fay(&mut scenario, P1);
    let mut mana = colorless_mana(3);
    mana.extend(
        [ManaType::White, ManaType::Black]
            .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P1, mana);
    let mut runner = scenario.build();

    runner
        .act(GameAction::PassPriority)
        .expect("give P1 priority");
    runner.cast(inkshield).commit();
    let inkshield_entry = runner.state().stack.back().expect("Inkshield on stack").id;
    let inkshield_source = ObjectIncarnationRef::from_object(&runner.state().objects[&inkshield]);
    runner.pass_both_players();
    assert_eq!(runner.state().objects[&inkshield].zone, Zone::Graveyard);
    assert!(runner.state().stack.is_empty());

    let life = runner.life(P1);
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(attacker, AttackTarget::Player(P1))])
        .expect("attack P1 with the 3/3");
    runner
        .act(GameAction::PassPriority)
        .expect("P0 passes after declaring attackers");
    runner
        .act(GameAction::PassPriority)
        .expect("P1 passes to blockers");
    runner
        .declare_blockers(&[])
        .expect("leave the 3/3 unblocked");
    runner.pass_both_players();

    let mut origins = Vec::new();
    while matches!(
        runner.state().waiting_for,
        WaitingFor::ReplacementChoice { .. }
    ) {
        let ProposedEvent::CreateToken { spec, appended, .. } = proposed_create(&runner) else {
            panic!("Inkshield's prevention rider proposes Inklings");
        };
        for spec in std::iter::once(spec).chain(appended.iter().map(|batch| &batch.spec)) {
            assert!(spec.characteristics.subtypes.iter().any(|s| s == "Inkling"));
            origins.push(*spec.creation_origin.get());
        }
        decline_replacement(&mut runner);
    }
    assert!(!origins.is_empty(), "reached an Inkling token proposal");
    finish_priority(&mut runner);
    assert_eq!(runner.life(P1), life);
    assert_eq!(token_count(&runner, "Inkling"), 3);
    assert!(
        origins.iter().all(|origin| origin.stack_entry.is_none()),
        "off-stack Inkling origins must not name the spent {inkshield_entry:?}; got {origins:?}"
    );
    assert!(
        origins
            .iter()
            .all(|origin| origin.source_incarnation == Some(inkshield_source)),
        "Inkling origins must name Inkshield's stack occurrence; got {origins:?}"
    );
}

#[test]
fn country_roads_pilot_creation_origin_uses_its_activation_not_the_graveyard() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    scenario.add_real_card(P0, "Sky Skiff", Zone::Battlefield, db);
    let roads = scenario.add_real_card(P0, "Country Roads", Zone::Battlefield, db);
    add_jinnie_fay(&mut scenario, P0);
    let mut mana = colorless_mana(1);
    mana.push(ManaUnit::new(ManaType::White, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    let battlefield_roads = ObjectIncarnationRef::from_object(&runner.state().objects[&roads]);
    assert!(
        !runner.state().objects[&roads].tapped,
        "P0 controls a Vehicle"
    );
    let ability_index = activated_ability_definitions(runner.state(), roads)
        .into_iter()
        .find(|(_, ability)| matches!(*ability.effect, Effect::Token { .. }))
        .expect("Country Roads has a Pilot ability")
        .0;

    runner
        .act(GameAction::ActivateAbility {
            source_id: roads,
            ability_index,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Country Roads' Pilot ability");
    let object = &runner.state().objects[&roads];
    assert_eq!(object.zone, Zone::Graveyard, "sacrificed to pay the cost");
    let graveyard_roads = ObjectIncarnationRef::from_object(object);
    assert_ne!(graveyard_roads, battlefield_roads);
    let entry = runner.state().stack.back().expect("Pilot ability on stack");
    assert_eq!(entry.source_id, roads);
    let entry = entry.id;

    runner.pass_both_players();
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("Country Roads' ability proposes a Pilot");
    };
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Pilot"));
    let origin = *spec.creation_origin.get();
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Pilot"), 1);
    assert_eq!(origin.stack_entry, Some(entry));
    assert_eq!(origin.source_incarnation, Some(battlefield_roads));
}

#[test]
fn copied_spell_token_origin_names_the_copy() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let raise = scenario.add_real_card(P0, "Raise the Alarm", Zone::Hand, db);
    let twincast = scenario.add_real_card(P0, "Twincast", Zone::Hand, db);
    scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    let mut mana = colorless_mana(1);
    mana.extend(
        [ManaType::White, ManaType::Blue, ManaType::Blue]
            .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner.cast(raise).commit();
    let original = runner
        .state()
        .stack
        .back()
        .expect("Raise the Alarm on stack")
        .id;
    runner.cast(twincast).target_object(raise).commit();
    runner.pass_both_players();

    assert_eq!(runner.state().stack.len(), 2, "copy and original on stack");
    let copy = runner.state().stack.back().expect("copy on stack");
    assert_ne!(copy.id, original);
    assert_ne!(copy.source_id, raise);
    let expected = TokenCreationOrigin {
        stack_entry: Some(copy.id),
        source_incarnation: Some(ObjectIncarnationRef::from_object(
            &runner.state().objects[&copy.source_id],
        )),
    };
    runner.pass_both_players();
    let ProposedEvent::CreateToken { spec, count, .. } = proposed_create(&runner) else {
        panic!("the copied spell proposes Soldier tokens");
    };
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Soldier"));
    assert_eq!(*count, 2);
    assert_eq!(*spec.creation_origin.get(), expected);
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Soldier"), 4);
}

#[test]
fn copied_trigger_token_origin_names_the_copy_entry_and_original_host() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let goblin = scenario.add_real_card(P0, "Goblin Instigator", Zone::Hand, db);
    let resonator = scenario.add_real_card(P0, "Strionic Resonator", Zone::Battlefield, db);
    scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    let mut mana = colorless_mana(3);
    mana.push(ManaUnit::new(ManaType::Red, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner.cast(goblin).commit();
    runner.pass_both_players();
    let trigger = runner
        .state()
        .stack
        .back()
        .expect("Instigator trigger on stack");
    assert_eq!(trigger.source_id, goblin);
    let original = trigger.id;
    let battlefield_goblin = ObjectIncarnationRef::from_object(&runner.state().objects[&goblin]);

    runner
        .act(GameAction::ActivateAbility {
            source_id: resonator,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Strionic Resonator");
    if matches!(
        runner.state().waiting_for,
        WaitingFor::TargetSelection { .. }
    ) {
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(original)),
            })
            .expect("target the Instigator trigger");
    }
    runner.pass_both_players();

    assert_eq!(runner.state().stack.len(), 2, "copy and original on stack");
    let copy = runner
        .state()
        .stack
        .back()
        .expect("copied trigger on stack");
    assert_ne!(copy.id, original);
    assert_eq!(copy.source_id, goblin);
    let entry = copy.id;
    runner.pass_both_players();
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("the copied trigger proposes a Goblin token");
    };
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Goblin"));
    assert_eq!(
        *spec.creation_origin.get(),
        TokenCreationOrigin {
            stack_entry: Some(entry),
            source_incarnation: Some(battlefield_goblin),
        },
    );
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Goblin"), 2);
}

fn occurrence(runner: &GameRunner, id: ObjectId) -> ObjectIncarnationRef {
    ObjectIncarnationRef::from_object(&runner.state().objects[&id])
}

fn assert_replacement_applied(events: &[GameEvent], source: ObjectId) {
    assert!(
        events.iter().any(|event| matches!(
            event, GameEvent::ReplacementApplied { source_id, .. } if *source_id == source
        )),
        "{source:?} applied a replacement: {events:#?}"
    );
}

fn assert_token_origin_events(
    runner: &GameRunner,
    events: &[GameEvent],
    subtype: &str,
    count: usize,
    source: ObjectId,
    maker: Option<ObjectIncarnationRef>,
) {
    let mut created = 0;
    for event in events {
        if let GameEvent::TokenCreated {
            object_id,
            source_id,
            stack_entry,
            source_incarnation,
            ..
        } = event
        {
            let object = &runner.state().objects[object_id];
            assert!(object.is_token && object.card_types.subtypes.iter().any(|s| s == subtype));
            assert_eq!(*source_id, source);
            assert_eq!(*stack_entry.get(), None);
            assert_eq!(*source_incarnation.get(), maker);
            created += 1;
        }
    }
    assert_eq!(created, count, "{subtype} creation events");
}

fn pass_until_choice_or_rest(runner: &mut GameRunner, events: &mut Vec<GameEvent>) {
    for _ in 0..32 {
        if !matches!(runner.state().waiting_for, WaitingFor::Priority { .. })
            || runner.state().stack.is_empty()
        {
            return;
        }
        events.extend(
            runner
                .act(GameAction::PassPriority)
                .expect("pass priority")
                .events,
        );
    }
    panic!("spell did not settle or reach a choice");
}

fn choose_replacement_host(runner: &mut GameRunner, host: ObjectId) -> Vec<GameEvent> {
    let WaitingFor::ReplacementChoice {
        kind: ReplacementChoiceKind::Order,
        candidates,
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected a replacement order, got {:?}",
            runner.state().waiting_for
        );
    };
    let index = candidates
        .iter()
        .position(|candidate| candidate.source_id == host)
        .expect("selected host is offered");
    runner
        .act(GameAction::ChooseReplacement { index })
        .expect("choose a replacement to apply")
        .events
}

fn give_mana(scenario: &mut GameScenario, generic: usize, colored: &[ManaType]) {
    let mut mana = colorless_mana(generic);
    mana.extend(
        colored
            .iter()
            .map(|&color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
}

#[test]
fn kalitas_zombie_names_the_replacement_host_instead_of_the_victim() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    let mut mana = colorless_mana(1);
    mana.extend(
        [ManaType::Black, ManaType::Black]
            .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![])),
    );
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, kalitas);
    runner.cast(murder).target_object(bear).commit();
    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);

    let ProposedEvent::CreateToken { spec, owner, .. } = proposed_create(&runner) else {
        panic!("Jinnie Fay pauses Kalitas's Zombie proposal");
    };
    assert_eq!(*owner, P0);
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Zombie"));
    assert_eq!(spec.source_id, bear);
    assert_eq!(
        *spec.creation_origin.get(),
        TokenCreationOrigin {
            stack_entry: None,
            source_incarnation: Some(maker),
        }
    );
    events.extend(decline_replacement(&mut runner));
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert_token_origin_events(&runner, &events, "Zombie", 1, bear, Some(maker));
    assert_eq!(runner.state().objects[&bear].zone, Zone::Exile);
    assert_eq!(token_count(&runner, "Zombie"), 1);
}

#[test]
fn each_kalitas_names_only_the_occurrence_selected_for_that_death() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let first = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let second = scenario.add_real_card(P1, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let victims =
        [(); 2].map(|()| scenario.add_real_card(P2, "Grizzly Bears", Zone::Battlefield, db));
    let spells = [(); 2].map(|()| scenario.add_real_card(P0, "Murder", Zone::Hand, db));
    give_mana(&mut scenario, 2, &[ManaType::Black; 4]);
    let mut runner = scenario.build();

    for ((victim, murder), chosen) in victims.into_iter().zip(spells).zip([first, second]) {
        let maker = occurrence(&runner, chosen);
        runner.cast(murder).target_object(victim).commit();
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut runner, &mut events);
        events.extend(choose_replacement_host(&mut runner, chosen));
        pass_until_choice_or_rest(&mut runner, &mut events);
        assert_replacement_applied(&events, chosen);
        assert_token_origin_events(&runner, &events, "Zombie", 1, victim, Some(maker));
        assert_eq!(runner.state().objects[&victim].zone, Zone::Exile);
    }
    assert_eq!(token_count(&runner, "Zombie"), 2);
}

#[test]
fn clone_of_kalitas_names_its_own_occurrence_when_its_replacement_applies() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let original = scenario.add_real_card(P1, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let clone = scenario.add_real_card(P0, "Clone", Zone::Hand, db);
    let bear = scenario.add_real_card(P2, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(
        &mut scenario,
        4,
        &[ManaType::Blue, ManaType::Black, ManaType::Black],
    );
    let mut runner = scenario.build();

    runner
        .cast(clone)
        .replacement_choice(0)
        .accept_optional()
        .copy_target(original)
        .resolve();
    let copy = &runner.state().objects[&clone];
    assert_eq!(copy.zone, Zone::Battlefield);
    assert_eq!(copy.name, runner.state().objects[&original].name);
    let maker = occurrence(&runner, clone);

    runner.cast(murder).target_object(bear).commit();
    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert!(matches!(
        &runner.state().waiting_for,
        WaitingFor::ReplacementChoice { candidates, .. }
            if candidates.iter().any(|candidate| candidate.source_id == original)
    ));
    events.extend(choose_replacement_host(&mut runner, clone));
    pass_until_choice_or_rest(&mut runner, &mut events);

    assert_replacement_applied(&events, clone);
    assert_eq!(runner.state().objects[&original].zone, Zone::Battlefield);
    assert_eq!(runner.state().objects[&bear].zone, Zone::Exile);
    assert_token_origin_events(&runner, &events, "Zombie", 1, bear, Some(maker));
}

#[test]
fn departing_kalitas_names_its_battlefield_occurrence() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let wipe = scenario.add_real_card(P0, "Day of Judgment", Zone::Hand, db);
    give_mana(&mut scenario, 2, &[ManaType::White; 2]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, kalitas);

    let result = runner.cast(wipe).resolve();
    let events = result.events();
    assert_replacement_applied(events, kalitas);
    let departure = events
        .iter()
        .position(|event| matches!(
            event,
            GameEvent::ZoneChanged { object_id, to: Zone::Graveyard, .. } if *object_id == kalitas
        ))
        .expect("Kalitas departed in the wipe");
    let creation = events
        .iter()
        .position(|event| matches!(event, GameEvent::TokenCreated { .. }))
        .expect("the replacement made a Zombie");
    assert!(departure < creation);
    assert_ne!(occurrence(&runner, kalitas), maker);
    assert_eq!(runner.state().objects[&bear].zone, Zone::Exile);
    assert_token_origin_events(&runner, events, "Zombie", 1, bear, Some(maker));
}

#[test]
fn stolen_kalitas_names_kalitas_and_creates_for_its_new_controller() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = scenario.add_real_card(P1, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let magic = scenario.add_real_card(P0, "Control Magic", Zone::Hand, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(
        &mut scenario,
        3,
        &[
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Black,
            ManaType::Black,
        ],
    );
    let mut runner = scenario.build();
    let maker = occurrence(&runner, kalitas);
    runner.cast(magic).target_object(kalitas).resolve();
    assert_eq!(runner.state().objects[&kalitas].owner, P1);
    assert_eq!(runner.state().objects[&kalitas].controller, P0);

    let result = runner.cast(murder).target_object(bear).resolve();
    assert_replacement_applied(result.events(), kalitas);
    assert_token_origin_events(&runner, result.events(), "Zombie", 1, bear, Some(maker));
    assert!(result.events().iter().any(|event| matches!(
        event,
        GameEvent::TokenCreated { object_id, .. }
            if runner.state().objects[object_id].controller == P0
    )));
}

#[test]
fn face_down_kalitas_cannot_apply_or_create_a_zombie() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let conversion = scenario.add_real_card(P0, "Cyber Conversion", Zone::Hand, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(
        &mut scenario,
        1,
        &[
            ManaType::Blue,
            ManaType::Blue,
            ManaType::Black,
            ManaType::Black,
        ],
    );
    let mut runner = scenario.build();
    runner.cast(conversion).target_object(kalitas).resolve();
    assert!(runner.state().objects[&kalitas].face_down);

    let result = runner.cast(murder).target_object(bear).resolve();
    assert_eq!(runner.state().objects[&bear].zone, Zone::Graveyard);
    assert!(!result.events().iter().any(|event| matches!(
        event, GameEvent::ReplacementApplied { source_id, .. } if *source_id == kalitas
    )));
    assert!(!result
        .events()
        .iter()
        .any(|event| matches!(event, GameEvent::TokenCreated { .. })));
}

#[test]
fn kalitas_origin_depends_on_which_death_replacement_applies() {
    let db = shared_card_db().expect("integration card fixture");
    for kalitas_first in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
        let rest = scenario.add_real_card(P0, "Rest in Peace", Zone::Battlefield, db);
        let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
        let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
        give_mana(&mut scenario, 1, &[ManaType::Black; 2]);
        let mut runner = scenario.build();
        let maker = occurrence(&runner, kalitas);

        runner.cast(murder).target_object(bear).commit();
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut runner, &mut events);
        let chosen = if kalitas_first { kalitas } else { rest };
        events.extend(choose_replacement_host(&mut runner, chosen));
        pass_until_choice_or_rest(&mut runner, &mut events);
        assert_replacement_applied(&events, chosen);
        assert_eq!(runner.state().objects[&bear].zone, Zone::Exile);
        assert_token_origin_events(
            &runner,
            &events,
            "Zombie",
            usize::from(kalitas_first),
            bear,
            Some(maker),
        );
    }
}

#[test]
fn parallel_lives_preserves_kalitas_as_the_maker_of_both_zombies() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let lives = scenario.add_real_card(P0, "Parallel Lives", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(&mut scenario, 1, &[ManaType::Black; 2]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, kalitas);

    let result = runner.cast(murder).target_object(bear).resolve();
    assert_replacement_applied(result.events(), kalitas);
    assert_replacement_applied(result.events(), lives);
    assert_token_origin_events(&runner, result.events(), "Zombie", 2, bear, Some(maker));
}

#[test]
fn jinnie_replaces_kalitas_as_maker_only_when_her_substitute_is_accepted() {
    let db = shared_card_db().expect("integration card fixture");
    for accept in [true, false] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
        let jinnie =
            scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
        let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
        let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
        give_mana(&mut scenario, 1, &[ManaType::Black; 2]);
        let mut runner = scenario.build();
        let kalitas_maker = occurrence(&runner, kalitas);
        let jinnie_maker = occurrence(&runner, jinnie);
        runner.cast(murder).target_object(bear).commit();
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut runner, &mut events);
        assert_optional_substitute(&runner, jinnie);
        let (subtype, source, maker) = if accept {
            accept_substitute(&mut runner, jinnie);
            events.extend(
                runner
                    .act(GameAction::ChooseBranch { index: 0 })
                    .expect("choose the Cat substitute")
                    .events,
            );
            assert_replacement_applied(&events, jinnie);
            ("Cat", jinnie, jinnie_maker)
        } else {
            events.extend(decline_replacement(&mut runner));
            ("Zombie", bear, kalitas_maker)
        };
        pass_until_choice_or_rest(&mut runner, &mut events);
        assert_eq!(runner.state().objects[&bear].zone, Zone::Exile);
        assert_token_origin_events(&runner, &events, subtype, 1, source, Some(maker));
    }
}

#[test]
fn head_of_the_hunt_names_itself_after_exiling_the_creature() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let head = scenario.add_real_card(P0, "Head of the Hunt", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(&mut scenario, 1, &[ManaType::Black; 2]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, head);

    // "When you do" is its own triggered ability, so the Wolf has a stack entry too.
    runner.cast(murder).target_object(bear).commit();
    let mut events = Vec::new();
    while runner.state().objects[&bear].zone != Zone::Exile {
        events.extend(
            runner
                .act(GameAction::PassPriority)
                .expect("resolve the removal spell")
                .events,
        );
    }
    let entry = runner.state().stack.back().expect("the reflexive trigger");
    let entry = entry.id;
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert_replacement_applied(&events, head);
    let created: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            GameEvent::TokenCreated {
                source_id,
                stack_entry,
                source_incarnation,
                ..
            } => Some((*source_id, *stack_entry.get(), *source_incarnation.get())),
            _ => None,
        })
        .collect();
    assert_eq!(created, [(bear, Some(entry), Some(maker))]);
    assert_eq!(token_count(&runner, "Wolf"), 1);
}

fn token_creation_origins(
    events: &[GameEvent],
) -> Vec<(ObjectId, Option<ObjectId>, Option<ObjectIncarnationRef>)> {
    events
        .iter()
        .filter_map(|event| match event {
            GameEvent::TokenCreated {
                source_id,
                stack_entry,
                source_incarnation,
                ..
            } => Some((*source_id, *stack_entry.get(), *source_incarnation.get())),
            _ => None,
        })
        .collect()
}

fn replacement_reflexive_on_stack(
    mut scenario: GameScenario,
    host: &str,
) -> (GameRunner, ObjectId, ObjectIncarnationRef, ObjectId) {
    let db = shared_card_db().expect("integration card fixture");
    scenario.at_phase(Phase::PreCombatMain);
    let host = scenario.add_real_card(P0, host, Zone::Battlefield, db);
    let bear = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(&mut scenario, 3, &[ManaType::Black; 2]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, host);

    runner.cast(murder).target_object(bear).commit();
    let mut events = runner.pass_holding_team().expect("pass priority on Murder");
    events.extend(runner.pass_holding_team().expect("resolve Murder"));
    assert_replacement_applied(&events, host);
    assert_eq!(runner.state().objects[&bear].zone, Zone::Exile);
    assert_eq!(runner.state().stack.len(), 1, "only the reflexive is left");
    let entry = runner.state().stack.back().expect("reflexive trigger").id;
    (runner, bear, maker, entry)
}

#[test]
fn restored_reflexive_with_no_recorded_maker_does_not_name_the_exiled_creature() {
    let (runner, bear, maker, entry) =
        replacement_reflexive_on_stack(GameScenario::new(), "Head of the Hunt");
    for (viewer, view) in viewer_json(runner.state()) {
        assert!(
            !view.to_string().contains("\"stack_creation_source\""),
            "{viewer} must not receive the private source policy"
        );
    }

    let saved = trusted_snapshot(&runner);
    let mut missing_maker = saved.clone();
    let ability = &mut missing_maker["state"]["stack"][0]["kind"]["data"]["ability"];
    assert!(
        ability
            .as_object_mut()
            .expect("saved trigger ability")
            .remove("creation_origin")
            .is_some(),
        "the trusted save recorded Head as the maker"
    );
    // A save from before the maker was recorded has no record at all.
    let mut older = saved.clone();
    assert!(strip_maker_record(&mut older).0 > 0);
    for (snapshot, expected) in [(saved, Some(maker)), (missing_maker, None), (older, None)] {
        let mut restored = checked_restore(snapshot);
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut restored, &mut events);
        assert_eq!(
            token_creation_origins(&events),
            [(bear, Some(entry), expected)]
        );
        assert_eq!(token_count(&restored, "Wolf"), 1);
    }
}

#[test]
fn copied_reflexive_keeps_the_replacement_maker_and_gets_its_own_entry() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    let resonator = scenario.add_real_card(P0, "Strionic Resonator", Zone::Battlefield, db);
    let (mut runner, bear, maker, original) =
        replacement_reflexive_on_stack(scenario, "Head of the Hunt");

    runner
        .act(GameAction::ActivateAbility {
            source_id: resonator,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Strionic Resonator");
    if matches!(
        runner.state().waiting_for,
        WaitingFor::TargetSelection { .. }
    ) {
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(original)),
            })
            .expect("target the reflexive");
    }
    runner
        .pass_holding_team()
        .expect("pass priority on Resonator");
    runner.pass_holding_team().expect("resolve Resonator");
    assert_eq!(
        runner.state().stack.len(),
        2,
        "copy and original are on the stack"
    );
    let copy = runner.state().stack.back().expect("reflexive copy").id;
    assert_ne!(copy, original);

    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert_eq!(
        token_creation_origins(&events),
        [
            (bear, Some(copy), Some(maker)),
            (bear, Some(original), Some(maker))
        ]
    );
    assert_eq!(token_count(&runner, "Wolf"), 2);
}

#[test]
fn caesar_modal_reflexive_names_caesar_and_its_own_stack_entry() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let caesar = scenario.add_real_card(P0, "Caesar, Legion's Emperor", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, caesar);
    runner.advance_to_combat();
    runner
        .declare_attackers(&[(caesar, AttackTarget::Player(P1))])
        .expect("attack with Caesar");
    let original = runner
        .state()
        .stack
        .back()
        .expect("Caesar's attack trigger")
        .id;

    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::OptionalEffectChoice { player: P0, .. }
    ));
    events.extend(
        runner
            .act(GameAction::DecideOptionalEffect { accept: true })
            .expect("accept the sacrifice")
            .events,
    );
    if matches!(
        runner.state().waiting_for,
        WaitingFor::EffectZoneChoice { .. }
    ) {
        events.extend(
            runner
                .act(GameAction::SelectCards { cards: vec![bear] })
                .expect("sacrifice the Bear")
                .events,
        );
    }
    assert_eq!(runner.state().objects[&bear].zone, Zone::Graveyard);
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::AbilityModeChoice { player: P0, .. }
    ));
    let entry = runner.state().stack.back().expect("Caesar's reflexive").id;
    assert_ne!(entry, original);
    events.extend(
        runner
            .act(GameAction::SelectModes {
                indices: vec![0, 2],
            })
            .expect("choose the Soldier and damage modes")
            .events,
    );
    if matches!(
        runner.state().waiting_for,
        WaitingFor::TriggerTargetSelection { .. }
    ) {
        events.extend(
            runner
                .act(GameAction::SelectTargets {
                    targets: vec![TargetRef::Player(P1)],
                })
                .expect("target the opponent with Caesar's damage mode")
                .events,
        );
    }
    pass_until_choice_or_rest(&mut runner, &mut events);

    assert_eq!(
        token_creation_origins(&events),
        [(caesar, Some(entry), Some(maker)); 2]
    );
    assert_eq!(token_count(&runner, "Soldier"), 2);
}

#[test]
fn hullbreacher_names_itself_for_each_substituted_draw() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let hullbreacher = scenario.add_real_card(P0, "Hullbreacher", Zone::Battlefield, db);
    let inspiration = scenario.add_real_card(P0, "Inspiration", Zone::Hand, db);
    scenario.with_library_top(P1, &["Island", "Island"]);
    give_mana(&mut scenario, 3, &[ManaType::Blue]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, hullbreacher);
    let hand_before = runner.state().players[1].hand.len();

    let result = runner.cast(inspiration).target_player(P1).resolve();
    assert_replacement_applied(result.events(), hullbreacher);
    assert_eq!(runner.state().players[1].hand.len(), hand_before);
    assert_token_origin_events(
        &runner,
        result.events(),
        "Treasure",
        2,
        hullbreacher,
        Some(maker),
    );
}

const HOSTILITY: &str = "Haste\nIf a spell you control would deal damage to an opponent, prevent that damage. Create a 3/1 red Elemental Shaman creature token with haste for each 1 damage prevented this way.\nWhen Hostility is put into a graveyard from anywhere, shuffle it into its owner's library.";

#[test]
fn hostility_names_itself_for_a_single_prevented_hit() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let hostility = scenario
        .add_creature_from_oracle(P0, "Hostility", 6, 6, HOSTILITY)
        .id();
    let bolt = scenario.add_real_card(P0, "Lightning Bolt", Zone::Hand, db);
    give_mana(&mut scenario, 0, &[ManaType::Red]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, hostility);

    let result = runner.cast(bolt).target_player(P1).resolve();
    assert_replacement_applied(result.events(), hostility);
    assert_eq!(runner.life(P1), 20);
    assert_token_origin_events(
        &runner,
        result.events(),
        "Elemental",
        3,
        hostility,
        Some(maker),
    );
}

#[test]
fn hostility_names_itself_for_each_opponent_after_a_damage_multiplier() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new_n_player(3, 42);
    scenario.at_phase(Phase::PreCombatMain);
    let hostility = scenario
        .add_creature_from_oracle(P0, "Hostility", 6, 6, HOSTILITY)
        .id();
    let dictate = scenario.add_real_card(P0, "Dictate of the Twin Gods", Zone::Battlefield, db);
    let rift = scenario.add_real_card(P0, "Flame Rift", Zone::Hand, db);
    give_mana(&mut scenario, 1, &[ManaType::Red]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, hostility);

    runner.cast(rift).commit();
    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);
    for opponent in [P1, P2] {
        assert!(matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { player, .. } if player == opponent
        ));
        events.extend(choose_replacement_host(&mut runner, dictate));
        pass_until_choice_or_rest(&mut runner, &mut events);
    }
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { .. }
    ));
    assert_replacement_applied(&events, dictate);
    assert_replacement_applied(&events, hostility);
    assert_eq!(
        (runner.life(P0), runner.life(P1), runner.life(P2)),
        (12, 20, 20)
    );
    let first_token = events
        .iter()
        .position(|event| matches!(event, GameEvent::TokenCreated { .. }))
        .expect("the prevented damage creates tokens");
    assert!(events[..first_token].iter().any(|event| matches!(
        event,
        GameEvent::DamageDealt { source_id, target: TargetRef::Player(P0), amount: 8, .. }
            if *source_id == rift
    )));
    for opponent in [P1, P2] {
        assert!(events.iter().any(|event| matches!(
            event,
            GameEvent::DamagePrevented { target: TargetRef::Player(player), amount: 8, .. }
                if *player == opponent
        )));
    }
    assert_token_origin_events(&runner, &events, "Elemental", 16, hostility, Some(maker));
}

fn raise_the_alarm_with_jinnie() -> (GameScenario, ObjectId, ObjectId) {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let jinnie = scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    let alarm = scenario.add_real_card(P0, "Raise the Alarm", Zone::Hand, db);
    (scenario, jinnie, alarm)
}

fn cast_alarm_to_substitute_order(runner: &mut GameRunner, alarm: ObjectId) {
    runner.cast(alarm).commit();
    let entry = runner
        .state()
        .stack
        .back()
        .expect("Raise the Alarm on stack")
        .id;
    let spell = ObjectIncarnationRef::from_object(&runner.state().objects[&alarm]);
    runner.pass_both_players();
    assert!(matches!(
        &runner.state().waiting_for,
        WaitingFor::ReplacementChoice {
            player: P0,
            kind: ReplacementChoiceKind::Order,
            ..
        }
    ));
    let ProposedEvent::CreateToken {
        spec,
        copy: None,
        count,
        ..
    } = proposed_create(runner)
    else {
        panic!("the ordering prompt parks Raise the Alarm's Soldiers");
    };
    assert_eq!(*count, 2);
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Soldier"));
    assert_eq!(
        *spec.creation_origin.get(),
        TokenCreationOrigin {
            stack_entry: Some(entry),
            source_incarnation: Some(spell),
        }
    );
}

fn assert_optional_substitute(runner: &GameRunner, source: ObjectId) {
    let WaitingFor::ReplacementChoice {
        player: P0,
        kind: ReplacementChoiceKind::OptionalBranch,
        candidates,
        ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected optional substitute from {source:?}, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(candidates.len(), 2);
    assert!(candidates
        .iter()
        .all(|candidate| candidate.source_id == source));
}

fn accept_substitute(runner: &mut GameRunner, source: ObjectId) {
    assert_optional_substitute(runner, source);
    runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .expect("accept the optional substitute");
}

fn esix_and_jinnie_origin_board() -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    let (mut scenario, jinnie, alarm) = raise_the_alarm_with_jinnie();
    let db = shared_card_db().expect("integration card fixture");
    let esix = scenario.add_real_card(P0, "Esix, Fractal Bloom", Zone::Battlefield, db);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let mut mana = colorless_mana(1);
    mana.push(ManaUnit::new(ManaType::White, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    cast_alarm_to_substitute_order(&mut runner, alarm);
    (runner, jinnie, esix, bears)
}

fn jinnie_first_origin_prompt() -> (GameRunner, ObjectIncarnationRef, ObjectId) {
    let (mut runner, jinnie, esix, _) = esix_and_jinnie_origin_board();
    let host = ObjectIncarnationRef::from_object(&runner.state().objects[&jinnie]);
    choose_source(&mut runner, "Jinnie Fay, Jetmir's Second");
    assert_optional_substitute(&runner, jinnie);
    (runner, host, esix)
}

fn assert_jinnie_cat_origin(mut runner: GameRunner, host: ObjectIncarnationRef, esix: ObjectId) {
    accept_substitute(&mut runner, host.object_id);
    assert!(matches!(
        &runner.state().waiting_for,
        WaitingFor::ChooseOneOfBranch { source_id, .. } if *source_id == host.object_id
    ));
    runner
        .act(GameAction::ChooseBranch { index: 0 })
        .expect("choose Jinnie Fay's Cat branch");

    // Esix pauses the rewritten proposal before any tokens enter.
    assert_optional_substitute(&runner, esix);
    let ProposedEvent::CreateToken {
        spec,
        copy: None,
        count,
        ..
    } = proposed_create(&runner)
    else {
        panic!("Esix pauses the substituted Cat proposal");
    };
    assert_eq!(*count, 2);
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Cat"));
    assert_eq!(
        *spec.creation_origin.get(),
        TokenCreationOrigin {
            stack_entry: None,
            source_incarnation: Some(host),
        }
    );
    decline_replacement(&mut runner);
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Cat"), 2);
    assert_eq!(token_count(&runner, "Soldier"), 0);
}

#[test]
fn jinnie_fay_cat_substitute_names_its_replacement_host() {
    let (runner, host, esix) = jinnie_first_origin_prompt();
    assert_jinnie_cat_origin(runner, host, esix);
}

#[test]
fn restored_jinnie_fay_accept_prompt_preserves_cat_substitute_origin() {
    let (runner, host, esix) = jinnie_first_origin_prompt();
    let restored = checked_restore(trusted_snapshot(&runner));
    assert_jinnie_cat_origin(restored, host, esix);
}

fn assert_bear_copy_substitute_origin(
    mut runner: GameRunner,
    jinnie: ObjectId,
    host: ObjectIncarnationRef,
    bears: ObjectIncarnationRef,
) {
    // Declining Jinnie delivers this copy batch unchanged.
    assert_optional_substitute(&runner, jinnie);
    let ProposedEvent::CreateToken {
        spec,
        copy: Some(copy),
        count,
        ..
    } = proposed_create(&runner)
    else {
        panic!("Jinnie Fay pauses the substituted Bears proposal");
    };
    let expected = TokenCreationOrigin {
        stack_entry: None,
        source_incarnation: Some(host),
    };
    assert_eq!(*count, 2);
    assert_eq!(copy.values.name, "Grizzly Bears");
    assert_eq!(copy.donor, Some(bears));
    assert_eq!(*spec.creation_origin.get(), expected);
    assert_eq!(*copy.creation_origin.get(), expected);
    decline_replacement(&mut runner);
    finish_priority(&mut runner);
    assert_eq!(token_named(&runner, "Grizzly Bears"), 2);
    assert_eq!(token_count(&runner, "Soldier"), 0);
}

#[test]
fn esix_chosen_copy_substitute_names_its_replacement_host_not_the_donor() {
    let (mut runner, jinnie, esix, bears) = esix_and_jinnie_origin_board();
    let host = ObjectIncarnationRef::from_object(&runner.state().objects[&esix]);
    let donor = ObjectIncarnationRef::from_object(&runner.state().objects[&bears]);
    choose_source(&mut runner, "Esix, Fractal Bloom");
    accept_substitute(&mut runner, esix);

    let WaitingFor::CopyTargetChoice {
        source_id,
        valid_targets,
        purpose: CopyTargetPurpose::CopyTokenSource,
        ..
    } = &runner.state().waiting_for
    else {
        panic!("Esix asks for the copy donor");
    };
    assert_eq!(*source_id, esix);
    assert!(valid_targets.contains(&bears));
    runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Object(bears)),
        })
        .expect("choose Grizzly Bears as Esix's copy donor");

    assert_bear_copy_substitute_origin(runner, jinnie, host, donor);
}

#[test]
fn moonlit_meditation_fixed_copy_substitute_names_the_aura_not_its_host() {
    let (mut scenario, jinnie, alarm) = raise_the_alarm_with_jinnie();
    let db = shared_card_db().expect("integration card fixture");
    let moonlit = scenario.add_real_card(P0, "Moonlit Meditation", Zone::Hand, db);
    let bears = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    let mut mana = colorless_mana(2);
    mana.push(ManaUnit::new(ManaType::Blue, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner.cast(moonlit).target_object(bears).resolve();
    assert_eq!(runner.state().objects[&moonlit].zone, Zone::Battlefield);
    let aura = ObjectIncarnationRef::from_object(&runner.state().objects[&moonlit]);
    let donor = ObjectIncarnationRef::from_object(&runner.state().objects[&bears]);

    for color in [ManaType::Colorless, ManaType::White] {
        let _ = runner
            .state_mut()
            .add_mana_to_pool(P0, ManaUnit::new(color, ObjectId(0), false, vec![]));
    }
    cast_alarm_to_substitute_order(&mut runner, alarm);
    choose_source(&mut runner, "Moonlit Meditation");
    accept_substitute(&mut runner, moonlit);
    assert_bear_copy_substitute_origin(runner, jinnie, aura, donor);
}

fn trusted_snapshot(runner: &GameRunner) -> Value {
    serde_json::to_value(TrustedGameStateEnvelope::capture(runner.state().clone()))
        .expect("trusted save serializes")
}

fn checked_restore(saved: Value) -> GameRunner {
    let restored = serde_json::from_value::<PersistedGameState>(saved)
        .expect("trusted save decodes")
        .into_game_state()
        .expect("trusted save passes checked restore");
    GameRunner::from_state(restored)
}

#[test]
fn saved_ready_kalitas_drain_keeps_its_maker_but_an_older_save_does_not_invent_one() {
    use engine::types::display_only::rules_projection;
    use engine::types::game_state::DrainStatus;

    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let kalitas = scenario.add_real_card(P0, "Kalitas, Traitor of Ghet", Zone::Battlefield, db);
    let rest = scenario.add_real_card(P0, "Rest in Peace", Zone::Battlefield, db);
    let first = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let second = scenario.add_real_card(P1, "Grizzly Bears", Zone::Battlefield, db);
    let wipe = scenario.add_real_card(P0, "Day of Judgment", Zone::Hand, db);
    give_mana(&mut scenario, 2, &[ManaType::White; 2]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, kalitas);
    runner.cast(wipe).commit();
    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);
    let WaitingFor::ReplacementDecisionOrder {
        player: P1,
        objects,
    } = &runner.state().waiting_for
    else {
        panic!("both creatures should need a replacement decision");
    };
    assert_eq!(objects.len(), 2);
    assert!(objects.contains(&first) && objects.contains(&second));
    runner
        .act(GameAction::SelectCards { cards: vec![first] })
        .expect("choose which creature's decision to answer first");
    events.extend(choose_replacement_host(&mut runner, kalitas));
    assert_eq!(
        runner
            .state()
            .pending_replacement
            .as_ref()
            .and_then(|pending| pending.proposed.affected_object_id()),
        Some(second),
        "the second creature still awaits its replacement decision"
    );
    let batch = runner
        .state()
        .resolution_stack
        .active_batch_delivery_or_post_replacement_child()
        .expect("the wipe owns the approval");
    let drain = batch
        .staged
        .as_ref()
        .expect("staged wipe")
        .members
        .iter()
        .find(|member| member.identity.object_id == first)
        .and_then(|member| member.approved_post_replacement.as_ref())
        .and_then(|drains| drains.resident())
        .expect("the first creature still owes its token");
    assert!(matches!(drain.status, DrainStatus::Ready(_)));
    assert_eq!(drain.source, Some(first));
    let origin = TokenCreationOrigin {
        stack_entry: None,
        source_incarnation: Some(maker),
    };
    assert_eq!(*drain.creation_origin.get(), origin);
    assert_eq!(token_count(&runner, "Zombie"), 0);
    assert_token_origin_events(&runner, &events, "Zombie", 0, first, None);

    for (viewer, view) in viewer_json(runner.state()) {
        let mut origins = Vec::new();
        find_creation_origin_keys(&view, "", &mut origins);
        assert!(origins.is_empty(), "{viewer} receives origins: {origins:?}");
    }
    let saved = trusted_snapshot(&runner);
    let mut legacy = saved.clone();
    let live_frames = &mut legacy["state"]["resolution_frames"];
    let mut paths = Vec::new();
    find_creation_origin_keys(live_frames, "", &mut paths);
    // The wipe's own stamped origin sits beside the drain's.
    paths.retain(|path| path.contains("/approved_post_replacement/drains/"));
    let [path] = paths.as_slice() else {
        panic!("expected exactly the live drain's origin, got {paths:?}");
    };
    assert_eq!(
        live_frames.pointer(path),
        Some(&serde_json::to_value(origin).expect("origin serializes"))
    );
    let (parent, field) = path.rsplit_once('/').expect("path ends in a field");
    live_frames
        .pointer_mut(parent)
        .and_then(Value::as_object_mut)
        .expect("the drain is an object")
        .remove(field)
        .expect("remove only the retained drain's new field");

    let mut current = checked_restore(saved);
    let mut legacy = checked_restore(legacy);
    assert_eq!(current.state().waiting_for, legacy.state().waiting_for);
    assert_eq!(
        current.state().active_interaction_slots,
        legacy.state().active_interaction_slots
    );
    assert_eq!(
        rules_projection(current.state()).unwrap(),
        rules_projection(legacy.state()).unwrap()
    );
    for (runner, expected) in [(&mut current, Some(maker)), (&mut legacy, None)] {
        let mut resumed = choose_replacement_host(runner, rest);
        pass_until_choice_or_rest(runner, &mut resumed);
        assert_replacement_applied(&resumed, rest);
        assert_eq!(runner.state().objects[&first].zone, Zone::Exile);
        assert_eq!(runner.state().objects[&second].zone, Zone::Exile);
        assert_token_origin_events(runner, &resumed, "Zombie", 1, first, expected);
    }
    assert_eq!(
        rules_projection(current.state()).unwrap(),
        rules_projection(legacy.state()).unwrap()
    );
}

/// Turns a save into one from before token makers were recorded. Returns how many
/// recorded origins and how many source policies it held.
fn strip_maker_record(value: &mut Value) -> (usize, usize) {
    let (mut origins, mut policies) = (0, 0);
    if let Value::Object(fields) = value {
        origins += usize::from(fields.remove("creation_origin").is_some());
        policies += usize::from(fields.remove("stack_creation_source").is_some());
    }
    let children: Vec<&mut Value> = match value {
        Value::Object(fields) => fields.values_mut().collect(),
        Value::Array(values) => values.iter_mut().collect(),
        _ => vec![],
    };
    for child in children {
        let inner = strip_maker_record(child);
        origins += inner.0;
        policies += inner.1;
    }
    (origins, policies)
}

/// A trigger waiting in a save keeps its maker. In an older save nothing says
/// whether its source made the token, so none is named.
#[test]
fn a_waiting_trigger_names_its_maker_only_if_the_save_recorded_how() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let instigator = scenario.add_real_card(P0, "Goblin Instigator", Zone::Hand, db);
    give_mana(&mut scenario, 1, &[ManaType::Red]);
    let mut runner = scenario.build();
    runner.cast(instigator).commit();
    for _ in 0..2 {
        runner.act(GameAction::PassPriority).expect("it enters");
    }
    let maker = occurrence(&runner, instigator);
    let entry = runner.state().stack.back().expect("its trigger").id;

    let saved = trusted_snapshot(&runner);
    let mut older = saved.clone();
    let (origins, policies) = strip_maker_record(&mut older);
    assert_eq!(origins, 0, "the trigger has not resolved yet");
    assert!(policies > 0, "the save says its source is the maker");
    for (snapshot, expected) in [(saved, Some(maker)), (older, None)] {
        let mut restored = checked_restore(snapshot);
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut restored, &mut events);
        assert_eq!(
            token_creation_origins(&events),
            [(instigator, Some(entry), expected)]
        );
    }
}

/// CR 614.1a: Academy Manufactor adds the kinds that are missing. The token that
/// was already being made keeps its maker; the added ones name Manufactor.
#[test]
fn academy_manufactor_names_itself_only_for_the_tokens_it_adds() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let manufactor = scenario.add_real_card(P0, "Academy Manufactor", Zone::Battlefield, db);
    let dockside = scenario.add_real_card(P0, "Dockside Extortionist", Zone::Hand, db);
    scenario.add_real_card(P1, "Sol Ring", Zone::Battlefield, db);
    give_mana(&mut scenario, 1, &[ManaType::Red]);
    let mut runner = scenario.build();
    runner.cast(dockside).commit();
    let mut events = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut events);

    let mut created: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            GameEvent::TokenCreated {
                name,
                stack_entry,
                source_incarnation,
                ..
            } => Some((
                name.as_str(),
                stack_entry.get().is_some(),
                *source_incarnation.get(),
            )),
            _ => None,
        })
        .collect();
    created.sort_by_key(|(name, ..)| *name);
    let (added, first) = (
        occurrence(&runner, manufactor),
        occurrence(&runner, dockside),
    );
    assert_eq!(
        created,
        [
            ("Clue", false, Some(added)),
            ("Food", false, Some(added)),
            ("Treasure", true, Some(first)),
        ]
    );
}

fn restore_without_creation_origins(runner: &GameRunner) -> GameRunner {
    let mut saved = trusted_snapshot(runner);
    assert!(
        strip_maker_record(&mut saved).0 > 0,
        "checkpoint contained creation origins"
    );
    checked_restore(saved)
}

#[test]
fn legacy_words_of_wilding_replacement_leaves_bear_origin_blank() {
    let (runner, divination, _) = words_of_wilding_waiting_after_naturalize();
    let mut runner = restore_without_creation_origins(&runner);
    runner.cast(divination).resolve();
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("restored Words of Wilding still replaces a draw with a token");
    };
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Bear"));
    assert!(spec.creation_origin.get().is_empty());
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Bear"), 1);
}

#[test]
fn legacy_warden_endure_choice_leaves_spirit_origin_blank() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let warden = scenario.add_real_card(P0, "Warden of the Grove", Zone::Battlefield, db);
    let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Hand, db);
    scenario.add_real_card(P0, "Jinnie Fay, Jetmir's Second", Zone::Battlefield, db);
    let mut mana = colorless_mana(1);
    mana.push(ManaUnit::new(ManaType::Green, ObjectId(0), false, vec![]));
    scenario.with_mana_pool(P0, mana);
    let mut runner = scenario.build();
    runner
        .state_mut()
        .objects
        .get_mut(&warden)
        .expect("Warden on the battlefield")
        .counters_mut(Reader::Outside)
        .insert(CounterType::Plus1Plus1, 2);
    runner.cast(bear).commit();
    runner.pass_both_players();
    runner.pass_both_players();
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::ChooseOneOfBranch { .. }
    ));

    let mut runner = restore_without_creation_origins(&runner);
    let WaitingFor::ChooseOneOfBranch { branches, .. } = &runner.state().waiting_for else {
        panic!("restore retains the parked Endure choice");
    };
    let index = branches
        .iter()
        .position(|branch| matches!(&*branch.effect, Effect::Token { .. }))
        .expect("choose the Spirit branch");
    runner
        .act(GameAction::ChooseBranch { index })
        .expect("Endure choice accepted");
    let ProposedEvent::CreateToken { spec, .. } = proposed_create(&runner) else {
        panic!("the restored Endure choice proposes a Spirit");
    };
    assert!(spec.characteristics.subtypes.iter().any(|s| s == "Spirit"));
    assert!(spec.creation_origin.get().is_empty());
    finish_priority(&mut runner);
    assert_eq!(token_count(&runner, "Spirit"), 1);
}

/// CR 702.140e + CR 730.2e: a face-up pile is named by its top card. The event
/// names the pile, and nothing sent with it tells what the card underneath is.
#[test]
fn a_pile_that_makes_tokens_does_not_name_the_hidden_card_underneath() {
    const HIDDEN: &str = "Grizzly Bears";
    const CUBWARDEN: &str = "Mutate {2}{W}{W} (If you cast this spell for its mutate cost, put it over or under target non-Human creature you own. They mutate into the creature on top plus all abilities from under it.)\nLifelink\nWhenever this creature mutates, create two 1/1 white Cat creature tokens with lifelink.";
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let hidden = scenario.add_real_card(P0, HIDDEN, Zone::Library, db);
    let coat = scenario.add_real_card(P0, "Cryptic Coat", Zone::Hand, db);
    let cubwarden = {
        let mut card = scenario.add_creature_to_hand_from_oracle(P0, "Cubwarden", 3, 5, CUBWARDEN);
        card.with_mana_cost(ManaCost::Cost {
            shards: vec![ManaCostShard::White],
            generic: 3,
        });
        card.id()
    };
    give_mana(&mut scenario, 2, &[ManaType::Blue]);
    let mut runner = scenario.build();

    runner.cast(coat).commit();
    pass_until_choice_or_rest(&mut runner, &mut Vec::new());
    let cloaked = &runner.state().objects[&hidden];
    assert_eq!((cloaked.zone, cloaked.face_down), (Zone::Battlefield, true));

    for color in [
        ManaType::Colorless,
        ManaType::Colorless,
        ManaType::White,
        ManaType::White,
    ] {
        runner.state_mut().players[0].mana_pool.add(ManaUnit::new(
            color,
            ObjectId(0),
            false,
            vec![],
        ));
    }
    let mut events = runner
        .cast(cubwarden)
        .alternative_cast(AlternativeCastDecision::Alternative)
        .casting_variant(CastingVariant::Mutate)
        .target_object(hidden)
        .commit()
        .events()
        .to_vec();
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::MutateMergeChoice { player: P0, .. }
        ),
        "{:?}",
        runner.state().waiting_for
    );
    events.extend(
        runner
            .act(GameAction::ChooseMutateMergeSide {
                side: MergeSide::Top,
            })
            .expect("put Cubwarden on top")
            .events,
    );
    let pile = &runner.state().objects[&hidden];
    assert_eq!(pile.merged_components.as_slice(), &[cubwarden, hidden]);
    assert_eq!(
        (pile.face_down, pile.component_face_down),
        (false, Some(true)),
        "a face-up pile over a hidden card"
    );
    let pile = occurrence(&runner, hidden);
    let trigger = runner.state().stack.last().expect("mutate trigger").id;
    let mut created = Vec::new();
    pass_until_choice_or_rest(&mut runner, &mut created);
    assert_eq!(token_count(&runner, "Cat"), 2);

    for viewer in [P0, P1, PlayerId(u8::MAX)] {
        let sent = filter_events_for_viewer(&created, runner.state(), viewer);
        assert_eq!(
            token_creation_origins(&sent),
            [(hidden, Some(trigger), Some(pile)); 2],
            "{viewer:?}"
        );
    }
    events.extend(created);
    assert!(
        serde_json::to_string(runner.state())
            .unwrap()
            .contains(HIDDEN),
        "reach: the engine still knows the card underneath"
    );
    for (viewer, state) in [
        (P1, filter_state_for_viewer(runner.state(), P1)),
        (
            PlayerId(u8::MAX),
            filter_state_for_unseated_viewer(runner.state()),
        ),
    ] {
        assert_eq!(state.objects[&hidden].name, "Cubwarden", "{viewer:?}");
        let projected = serde_json::to_string(&state).unwrap();
        assert!(!projected.contains(HIDDEN), "{viewer:?}: {projected}");
        let sent = filter_events_for_viewer(&events, runner.state(), viewer);
        let sent = serde_json::to_string(&sent).unwrap();
        assert!(!sent.contains(HIDDEN), "{viewer:?}: {sent}");
    }
}

/// CR 603.10a + CR 113.7a: the permanent that died made the token, not the
/// card it became in the graveyard. CR 603.7e: a delayed trigger it creates
/// keeps the same source.
#[test]
fn a_death_trigger_names_the_permanent_that_died() {
    assert_death_trigger_maker(
        "Doomed Traveler",
        (1, 1),
        "When this creature dies, create a 1/1 white Spirit creature token with flying.",
        "Spirit",
        false,
    );
}

#[test]
fn a_delayed_trigger_from_a_death_names_the_permanent_that_died() {
    assert_death_trigger_maker(
        "Rukh Egg",
        (0, 3),
        "When this creature dies, create a 4/4 red Bird creature token with flying at the beginning of the next end step.",
        "Bird",
        true,
    );
}

/// CR 113.7a + CR 400.7e: the trigger can find and return the card, but the
/// permanent that died is still its source. The return can come before the
/// token (Fake Your Own Death) or, on a made-up card, after it.
#[test]
fn a_death_trigger_that_returns_its_creature_names_the_permanent_that_died() {
    for trigger in [
        "When this creature dies, return it to the battlefield tapped under its owner's control and you create a Treasure token.",
        "When this creature dies, create a Treasure token, then return this card from your graveyard to the battlefield.",
    ] {
        let db = shared_card_db().expect("integration card fixture");
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let bear = scenario.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
        let grant = format!("Until end of turn, target creature gets +2/+0 and gains \"{trigger}\"");
        let fake = scenario
            .add_spell_to_hand_from_oracle(P0, "Fake Your Own Death", true, &grant)
            .id();
        let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
        give_mana(&mut scenario, 1, &[ManaType::Black; 2]);
        let mut runner = scenario.build();
        let maker = occurrence(&runner, bear);
        runner.cast(fake).target_object(bear).resolve();

        runner.cast(murder).target_object(bear).commit();
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut runner, &mut events);
        assert_eq!(
            runner.state().objects[&bear].zone,
            Zone::Battlefield,
            "{trigger}"
        );
        assert_ne!(occurrence(&runner, bear), maker, "reach guard: it returned");
        assert_eq!(token_count(&runner, "Treasure"), 1);
        let created = token_creation_origins(&events);
        let [(_, Some(_), named)] = created[..] else {
            panic!("{created:?}");
        };
        assert_eq!(named, Some(maker), "{trigger}");
    }
}

/// CR 702.110b + CR 603.10a: the permanent that exploited made the Zombies,
/// also when it sacrificed itself.
#[test]
fn an_exploiting_creature_is_named_even_when_it_sacrifices_itself() {
    const GRAVECALLER: &str = "Exploit (When this creature enters, you may sacrifice a creature.)\nWhen this creature exploits a creature, create two 2/2 black Zombie creature tokens.";
    for itself in [false, true] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let other = scenario.add_creature(P0, "Runeclaw Bear", 2, 2).id();
        let gravecaller = scenario
            .add_creature_to_hand_from_oracle(P0, "Rakshasa Gravecaller", 3, 6, GRAVECALLER)
            .id();
        let mut runner = scenario.build();

        let mut commit = runner.cast(gravecaller).accept_optional().commit();
        for _ in 0..2 {
            commit.act(GameAction::PassPriority).expect("it enters");
        }
        let maker = ObjectIncarnationRef::from_object(&commit.state().objects[&gravecaller]);
        let subject = if itself { gravecaller } else { other };
        commit
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(subject)),
            })
            .expect("choose what to exploit");
        let outcome = commit.resolve();

        assert_eq!(outcome.state().objects[&subject].zone, Zone::Graveyard);
        assert_eq!(
            ObjectIncarnationRef::from_object(&outcome.state().objects[&gravecaller]) == maker,
            !itself,
            "reach guard: a card in the graveyard is a new object"
        );
        let named: Vec<_> = token_creation_origins(outcome.events())
            .into_iter()
            .map(|(_, _, maker)| maker)
            .collect();
        assert_eq!(named, [Some(maker); 2], "exploited itself: {itself}");
    }
}

/// CR 400.7 + CR 113.7: Skull Skaab watches any exploit. Blinked while its own
/// exploit waits, the new Skaab sees the old one exploit and makes the Zombie.
#[test]
fn a_blinked_exploiter_names_the_permanent_that_saw_the_exploit() {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PreCombatMain);
    let skaab = scenario.add_real_card(P0, "Skull Skaab", Zone::Hand, db);
    let cloudshift = scenario.add_real_card(P0, "Cloudshift", Zone::Hand, db);
    let victim = scenario.add_creature(P0, "Runeclaw Bear", 2, 2).id();
    scenario.with_mana_pool(
        P0,
        [
            ManaType::Colorless,
            ManaType::Blue,
            ManaType::Black,
            ManaType::White,
        ]
        .map(|color| ManaUnit::new(color, ObjectId(0), false, vec![]))
        .to_vec(),
    );
    let mut runner = scenario.build();
    let choose_victim = |runner: &mut GameRunner| {
        assert!(
            matches!(
                runner.state().waiting_for,
                WaitingFor::TriggerTargetSelection { .. }
            ),
            "{:?}",
            runner.state().waiting_for
        );
        runner
            .act(GameAction::ChooseTarget {
                target: Some(TargetRef::Object(victim)),
            })
            .expect("choose what to exploit");
    };

    runner.cast(skaab).commit();
    for _ in 0..2 {
        runner.act(GameAction::PassPriority).expect("it enters");
    }
    let old = occurrence(&runner, skaab);
    choose_victim(&mut runner);
    runner.cast(cloudshift).target_object(skaab).commit();
    for _ in 0..2 {
        runner.act(GameAction::PassPriority).expect("it blinks");
    }
    let new = occurrence(&runner, skaab);
    assert_ne!(old, new);
    choose_victim(&mut runner);

    // The new Skaab's exploit resolves first and is declined.
    let mut events = Vec::new();
    for accept in [false, true] {
        pass_until_choice_or_rest(&mut runner, &mut events);
        events.extend(
            runner
                .act(GameAction::DecideOptionalEffect { accept })
                .expect("answer the exploit")
                .events,
        );
    }
    pass_until_choice_or_rest(&mut runner, &mut events);
    assert_eq!(runner.state().objects[&victim].zone, Zone::Graveyard);
    let exploiters: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            GameEvent::CreatureExploited {
                exploiter_incarnation,
                ..
            } => *exploiter_incarnation,
            _ => None,
        })
        .collect();
    assert_eq!(exploiters, [old.incarnation], "reach guard");
    let created = token_creation_origins(&events);
    let [(_, Some(_), named)] = created[..] else {
        panic!("{created:?}");
    };
    assert_eq!(named, Some(new));
}

fn assert_death_trigger_maker(
    name: &str,
    (power, toughness): (i32, i32),
    oracle: &str,
    token: &str,
    delayed: bool,
) {
    let db = shared_card_db().expect("integration card fixture");
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PostCombatMain);
    scenario.with_library_top(P0, &["Forest", "Forest"]);
    scenario.with_library_top(P1, &["Forest", "Forest"]);
    let traveler = scenario
        .add_creature_from_oracle(P0, name, power, toughness, oracle)
        .id();
    let murder = scenario.add_real_card(P0, "Murder", Zone::Hand, db);
    give_mana(&mut scenario, 1, &[ManaType::Black; 2]);
    let mut runner = scenario.build();
    let maker = occurrence(&runner, traveler);

    runner.cast(murder).target_object(traveler).commit();
    let mut events = Vec::new();
    for _ in 0..24 {
        if token_count(&runner, token) == 1 {
            break;
        }
        events.extend(
            runner
                .act(GameAction::PassPriority)
                .expect("pass priority")
                .events,
        );
    }
    assert_eq!(runner.state().objects[&traveler].zone, Zone::Graveyard);
    assert_ne!(occurrence(&runner, traveler), maker, "{name}");
    assert_eq!(
        runner.state().phase == Phase::End,
        delayed,
        "{name}: reach guard for when the token is made"
    );
    let created = token_creation_origins(&events);
    let [(source, Some(_), named)] = created[..] else {
        panic!("{name}: {created:?}");
    };
    assert_eq!((source, named), (traveler, Some(maker)), "{name}");
}

/// CR 614.12: Mystic Reflection changes what the tokens enter as. The spell
/// that creates them stays their maker, whether it makes them outright or as
/// copies of something else.
#[test]
fn tokens_reshaped_by_mystic_reflection_keep_the_spell_that_made_them() {
    const REFLECTION: &str = "Choose target nonlegendary creature. The next time one or more creatures or planeswalkers enter this turn, they enter as copies of the chosen creature.\nForetell {U} (During your turn, you may pay {2} and exile this card from your hand face down. Cast it on a later turn for its foretell cost.)";
    for (name, oracle, targets_bear, count) in [
        (
            "Raise the Alarm",
            "Create two 1/1 white Soldier creature tokens.",
            false,
            2,
        ),
        (
            "Cackling Counterpart",
            "Create a token that's a copy of target creature you control.",
            true,
            1,
        ),
    ] {
        let mut scenario = GameScenario::new();
        scenario.at_phase(Phase::PreCombatMain);
        let chosen = scenario
            .add_creature(P0, "Colossal Dreadmaw", 6, 6)
            .with_subtypes(vec!["Dinosaur"])
            .id();
        let bear = scenario.add_creature(P0, "Runeclaw Bear", 2, 2).id();
        let reflection = scenario
            .add_spell_to_hand_from_oracle(P0, "Mystic Reflection", true, REFLECTION)
            .id();
        let maker = scenario
            .add_spell_to_hand_from_oracle(P0, name, true, oracle)
            .id();
        let mut runner = scenario.build();

        runner.cast(reflection).target_object(chosen).resolve();
        let before = token_named(&runner, "Colossal Dreadmaw");
        let cast = runner.cast(maker);
        if targets_bear {
            cast.target_object(bear).commit();
        } else {
            cast.commit();
        }
        let spell = occurrence(&runner, maker);
        let entry = runner.state().stack.last().expect("the token spell").id;
        let mut events = Vec::new();
        pass_until_choice_or_rest(&mut runner, &mut events);

        assert_eq!(
            token_named(&runner, "Colossal Dreadmaw") - before,
            count,
            "{name}: reach guard, the tokens entered as Dreadmaws"
        );
        let created: Vec<_> = token_creation_origins(&events)
            .into_iter()
            .map(|(_, entry, maker)| (entry, maker))
            .collect();
        assert_eq!(created, vec![(Some(entry), Some(spell)); count], "{name}");
    }
}

/// CR 605.3b + CR 400.7: a mana ability records no maker for a delayed trigger
/// it creates. The token then names none, never the card its cost put into the
/// graveyard. The card is made up; the nearest printed one is Barbed Sextant
/// ("Draw a card at the beginning of the next turn's upkeep.").
#[test]
fn a_delayed_token_from_a_sacrificed_mana_source_does_not_name_its_graveyard_card() {
    let mut scenario = GameScenario::new();
    scenario.at_phase(Phase::PostCombatMain);
    scenario.with_library_top(P0, &["Forest", "Forest"]);
    scenario.with_library_top(P1, &["Forest", "Forest"]);
    let relic = scenario
        .add_creature_from_oracle(
            P0,
            "Muster Relic",
            0,
            1,
            "{T}, Sacrifice this artifact: Add {G}. At the beginning of the next end step, create a 1/1 white Soldier creature token.",
        )
        .as_artifact()
        .id();
    let mut runner = scenario.build();
    let mut events = runner
        .act(GameAction::ActivateAbility {
            source_id: relic,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate the mana ability")
        .events;
    assert_eq!(runner.state().objects[&relic].zone, Zone::Graveyard);
    assert!(
        runner.state().stack.is_empty(),
        "reach guard: a mana ability does not use the stack"
    );
    for _ in 0..24 {
        if token_count(&runner, "Soldier") == 1 {
            break;
        }
        events.extend(
            runner
                .act(GameAction::PassPriority)
                .expect("pass priority")
                .events,
        );
    }
    let created = token_creation_origins(&events);
    let [(source, Some(_), None)] = created[..] else {
        panic!("{created:?}");
    };
    assert_eq!(source, relic);
}
