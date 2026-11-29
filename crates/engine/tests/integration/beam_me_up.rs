//! Beam me up (TRK): Marooned's "can't be beamed up" prohibition (CR 101.2 +
//! CR 604.1 + CR 611.3a) and the beam me up graveyard cast route. Beam me up
//! (Wizards 2026-11-06 keyword entry; absent from the project rules pin) is an
//! alternative cost (CR 118.9) that
//! includes returning a creature you control to its owner's hand (CR 400.3,
//! paid per CR 601.2h): the keyword is the CR 601.3 permission to cast the
//! card from your graveyard (CR 109.5), and the spell is exiled whenever it
//! would leave the stack — on resolution, when countered (CR 701.6a) and
//! when every target is illegal (CR 608.2b). CR 101.2 + CR 611.3a: a creature that
//! can't be beamed up can't be returned this way. Citation edition note:
//! the 2026-11-06 keyword entry is absent from the project rules pin (the
//! 2026-09-25 edition). Oracle text verbatim from MTGJSON /
//! Scryfall.

use std::collections::BTreeSet;

use engine::ai_support::{candidate_actions, legal_actions};
use engine::game::casting::{can_cast_modal_face_now, current_casting_variant_choice_options};
use engine::game::engine::{apply, EngineError};
use engine::game::filter::{matches_target_filter, FilterContext};
use engine::game::game_object::{AttachTarget, ObjectIncarnationRefExt};
use engine::game::keywords::{
    beam_me_up_granted_by, beam_me_up_instances, can_be_beamed_up, effective_beam_me_up_cost,
    object_has_effective_keyword_kind, BeamMeUpInstance,
};
use engine::game::layers::{evaluate_layers, flush_layers};
use engine::game::scenario::{GameRunner, GameScenario, P0, P1};
use engine::game::scenario_db::GameScenarioDbExt;
use engine::types::ability::{
    AbilityCost, CastingPermission, ContinuousModification, DigRestOrder, Duration, Effect,
    ExileGrantCostProvenance, FilterProp, StaticCondition, TargetFilter, TargetRef, TypedFilter,
};
use engine::types::actions::GameAction;
use engine::types::card_type::{CoreType, Supertype};
use engine::types::counter::CounterType;
use engine::types::events::GameEvent;
use engine::types::format::FormatConfig;
use engine::types::game_state::{
    CastOfferKind, CastPaymentMode, CastingVariant, CastingVariantChoiceOption, ConvokeMode,
    ManaChoice, PayCostKind, PersistedGameState, PersistedRestoreFinalization, StackEntryKind,
    WaitingFor,
};
use engine::types::game_state_kinds::InsetSpellFace;
use engine::types::identifiers::{ObjectId, ObjectIncarnationRef};
use engine::types::keywords::{Keyword, KeywordKind};
use engine::types::mana::{ManaColor, ManaCost, ManaCostShard, ManaType, ManaUnit};
use engine::types::phase::Phase;
use engine::types::player::PlayerId;
use engine::types::resolved_commands::ResolvedRulesCommand;
use engine::types::statics::{BeamMeUpProhibitionScope, StaticMode};
use engine::types::zones::Zone;

use engine::database::CardDatabase;

use crate::support::shared_card_db;

/// Marooned's blanket prohibition (every beam me up cast).
const MAROONED_PROHIBITION: StaticMode = StaticMode::CantBeBeamedUp {
    scope: BeamMeUpProhibitionScope::AnyCast,
};

/// CR 303.4b: attach `attachment` to `host` and re-derive the board.
fn attach(runner: &mut GameRunner, attachment: ObjectId, host: ObjectId) {
    runner
        .state_mut()
        .objects
        .get_mut(&attachment)
        .unwrap()
        .attached_to = Some(AttachTarget::Object(host));
    let host_obj = runner.state_mut().objects.get_mut(&host).unwrap();
    if !host_obj.attachments.contains(&attachment) {
        host_obj.attachments.push(attachment);
    }
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
}

/// Undo `attach`: the Aura is unattached and the host no longer lists it.
fn detach(runner: &mut GameRunner, attachment: ObjectId, host: ObjectId) {
    runner
        .state_mut()
        .objects
        .get_mut(&attachment)
        .unwrap()
        .attached_to = None;
    runner
        .state_mut()
        .objects
        .get_mut(&host)
        .unwrap()
        .attachments
        .retain(|id| *id != attachment);
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
}

/// The beam me up eligibility probe: "creature … that can be beamed up".
fn beamable_creature() -> TargetFilter {
    TargetFilter::Typed(
        TypedFilter::creature().properties(vec![FilterProp::CanBeBeamedUp { granted_by: None }]),
    )
}

fn probe_admits(runner: &GameRunner, source: ObjectId, id: ObjectId) -> bool {
    let state = runner.state();
    matches_target_filter(
        state,
        id,
        &beamable_creature(),
        &FilterContext::from_source(state, source),
    )
}

struct Board {
    runner: GameRunner,
    a: ObjectId,
    b: ObjectId,
    aura: ObjectId,
}

/// Put `id` on the battlefield unattached, for a printed Aura loaded through
/// `add_real_card(Zone::Graveyard)`: the database load is the production path,
/// the unattached placement is test staging (the same raw zone primitive
/// `send_to_graveyard` uses), and `attach()` binds the host where the test
/// wants one.
fn place_unattached_on_battlefield(runner: &mut GameRunner, id: ObjectId) {
    engine::game::zones::move_to_zone(runner.state_mut(), id, Zone::Battlefield, &mut Vec::new());
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
}

/// P0 controls Grizzly Bears (A) and Savannah Lions (B); `aura_controller`
/// controls the printed Aura `aura` (loaded from the card database), staged
/// unattached on the battlefield: `add_real_card` routes a battlefield Aura
/// through the CR 303.4f host choice (auto-attaching to the sole legal host, or
/// refusing the entry), and these boards stage the Aura unattached, so the card
/// is loaded into the graveyard and raw-moved onto the battlefield after the
/// build; `attach()` binds the host where each test wants one.
fn board(aura_controller: PlayerId, aura: &'static str) -> Board {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let a = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let b = sc.add_creature(P0, "Savannah Lions", 2, 1).id();
    let db = shared_card_db().expect("the integration card database");
    let aura = sc.add_real_card(aura_controller, aura, Zone::Graveyard, db);
    let mut runner = sc.build();
    place_unattached_on_battlefield(&mut runner, aura);
    Board { runner, a, b, aura }
}

fn has_static(runner: &GameRunner, id: ObjectId, mode: &StaticMode) -> bool {
    runner.state().objects[&id]
        .static_definitions
        .iter_all()
        .any(|def| def.mode == *mode)
}

/// P1-R5: on a real Marooned board the reader excludes Marooned's host and admits
/// another creature. An opponent's (P1's) Marooned on P0's creature is the
/// realistic case. Reach control: before `attach`, the same board admits A, so
/// the exclusion comes from the host binding (`EnchantedBy`), not from
/// Marooned's mere presence.
#[test]
fn marooned_host_cannot_be_beamed_up_but_another_creature_can() {
    let Board {
        mut runner,
        a,
        b,
        aura,
    } = board(P1, "Marooned");
    assert!(
        has_static(&runner, aura, &MAROONED_PROHIBITION),
        "REACH: Marooned must carry the parsed CantBeBeamedUp static"
    );

    // Reach control: unattached Marooned names no host.
    assert!(can_be_beamed_up(runner.state(), a, None));
    assert!(probe_admits(&runner, a, a));

    attach(&mut runner, aura, a);

    assert!(
        !can_be_beamed_up(runner.state(), a, None),
        "Marooned's host can't be beamed up"
    );
    assert!(
        !probe_admits(&runner, a, a),
        "FilterProp::CanBeBeamedUp must reject Marooned's host"
    );
    // Paired positive: the evaluator runs and answers true for another creature.
    assert!(can_be_beamed_up(runner.state(), b, None));
    assert!(probe_admits(&runner, a, b));
}

/// P1-R6: the prohibition is keyed on the `CantBeBeamedUp` static, not on the
/// Aura's other static or its attachment. Claustrophobia carries the identical
/// `CantUntap` on the enchanted permanent but prints no beam me up clause.
#[test]
fn claustrophobia_host_can_still_be_beamed_up() {
    let Board {
        mut runner,
        a,
        b,
        aura,
    } = board(P1, "Claustrophobia");
    assert!(
        has_static(&runner, aura, &StaticMode::CantUntap),
        "REACH: Claustrophobia must carry its parsed CantUntap static"
    );
    assert!(!has_static(&runner, aura, &MAROONED_PROHIBITION));

    attach(&mut runner, aura, a);

    assert!(can_be_beamed_up(runner.state(), a, None));
    assert!(probe_admits(&runner, a, a));
    assert!(can_be_beamed_up(runner.state(), b, None));
}

/// P1-R7a (CR 611.3a): the binding is live and source-relative. Moving Marooned
/// from A to B moves the prohibition with it; no latched id survives.
#[test]
fn moving_marooned_moves_the_prohibition() {
    let Board {
        mut runner,
        a,
        b,
        aura,
    } = board(P1, "Marooned");
    attach(&mut runner, aura, a);
    assert!(!can_be_beamed_up(runner.state(), a, None));
    assert!(can_be_beamed_up(runner.state(), b, None));

    detach(&mut runner, aura, a);
    attach(&mut runner, aura, b);

    assert!(
        can_be_beamed_up(runner.state(), a, None),
        "A is no longer enchanted by Marooned"
    );
    assert!(probe_admits(&runner, a, a));
    assert!(
        !can_be_beamed_up(runner.state(), b, None),
        "Marooned's new host can't be beamed up"
    );
    assert!(!probe_admits(&runner, a, b));
}

/// P1-R7b: Marooned's text has no controller clause, so a Marooned controlled by
/// the host's own controller (P0) still blocks its host.
#[test]
fn own_marooned_still_blocks_its_host() {
    let Board {
        mut runner,
        a,
        b,
        aura,
    } = board(P0, "Marooned");
    attach(&mut runner, aura, a);

    assert!(!can_be_beamed_up(runner.state(), a, None));
    assert!(!probe_admits(&runner, a, a));
    assert!(can_be_beamed_up(runner.state(), b, None));
}

fn cost(generic: u32, shards: &[ManaCostShard]) -> ManaCost {
    ManaCost::Cost {
        shards: shards.to_vec(),
        generic,
    }
}

fn mana(color: ManaType, count: usize) -> Vec<ManaUnit> {
    vec![ManaUnit::new(color, ObjectId(0), false, vec![]); count]
}

fn offers_cast_of(runner: &GameRunner, object: ObjectId) -> bool {
    legal_actions(runner.state()).iter().any(
        |action| matches!(action, GameAction::CastSpell { object_id, .. } if *object_id == object),
    )
}

/// Whether the legal action list offers any activation of `source`.
fn offers_activation_of(runner: &GameRunner, source: ObjectId) -> bool {
    legal_actions(runner.state()).iter().any(|action| {
        matches!(
            action,
            GameAction::ActivateAbility { source_id, .. } if *source_id == source
        )
    })
}

/// Stage a printed beam me up card in `owner`'s graveyard, loaded from the
/// integration card database through the production path.
fn sorcery_in_graveyard(
    sc: &mut GameScenario,
    owner: PlayerId,
    name: &str,
    db: &CardDatabase,
) -> ObjectId {
    sc.add_real_card(owner, name, Zone::Graveyard, db)
}

fn zone(runner: &GameRunner, id: ObjectId) -> Zone {
    runner.state().objects[&id].zone
}

fn pool_total(runner: &GameRunner, player: PlayerId) -> usize {
    runner.state().players[player.0 as usize].mana_pool.total()
}

fn hand(runner: &GameRunner, player: PlayerId) -> Vec<ObjectId> {
    runner.state().players[player.0 as usize]
        .hand
        .iter()
        .copied()
        .collect()
}

fn library(runner: &GameRunner, player: PlayerId) -> Vec<ObjectId> {
    runner.state().players[player.0 as usize]
        .library
        .iter()
        .copied()
        .collect()
}

fn set(ids: &[ObjectId]) -> BTreeSet<ObjectId> {
    ids.iter().copied().collect()
}

/// Set a library card's printed types after the board is built.
fn retype(
    runner: &mut GameRunner,
    id: ObjectId,
    core: &[CoreType],
    supertypes: &[Supertype],
    subtypes: &[&str],
) {
    let obj = runner.state_mut().objects.get_mut(&id).unwrap();
    obj.card_types.core_types = core.to_vec();
    obj.card_types.supertypes = supertypes.to_vec();
    obj.card_types.subtypes = subtypes.iter().map(|s| s.to_string()).collect();
    obj.base_card_types = obj.card_types.clone();
}

/// What the cast pipeline asked for while `cast_with` drove it.
#[derive(Debug, Default)]
struct CastRecord {
    /// `WaitingFor::PayCost { kind: ReturnToHand }` choices, if raised.
    return_choices: Option<Vec<ObjectId>>,
    /// `WaitingFor::CastingVariantChoice` options, if raised.
    variant_options: Option<Vec<CastingVariantChoiceOption>>,
    /// Whether a target was declared before the return prompt (CR 601.2c
    /// before CR 601.2h).
    targets_before_return: Option<bool>,
}

/// How `cast_with` answers each cast-time prompt.
struct CastIntent<'a> {
    targets: &'a [TargetRef],
    /// The creature returned for a `ReturnToHand` cost prompt.
    returned: Option<ObjectId>,
    distribution: Option<Vec<(TargetRef, u32)>>,
    /// Elects a `CastingVariantChoice` option. `None`: the prompt must not
    /// appear.
    variant: Option<fn(&CastingVariant) -> bool>,
}

impl<'a> CastIntent<'a> {
    /// No target, no returned creature, no menu: the cast must need none.
    fn default_choices() -> Self {
        CastIntent {
            targets: &[],
            returned: None,
            distribution: None,
            variant: None,
        }
    }

    fn returning(returned: ObjectId) -> Self {
        CastIntent {
            targets: &[],
            returned: Some(returned),
            distribution: None,
            variant: None,
        }
    }

    fn targeting(mut self, targets: &'a [TargetRef]) -> Self {
        self.targets = targets;
        self
    }

    /// Elects the beam me up option when the menu offers more than one legal
    /// route for the same inset face (a granted flashback, CR 715.3a +
    /// CR 702.34a). A menu is raised only while such a choice exists.
    fn elect_beam_me_up(mut self) -> Self {
        self.variant = Some(|variant| matches!(variant, CastingVariant::BeamMeUp { .. }));
        self
    }

    /// Elects Lier's flashback grant when the menu offers it beside the beam
    /// route for the same inset face (CR 702.34a + CR 715.3a).
    fn elect_flashback(mut self) -> Self {
        self.variant = Some(|variant| matches!(variant, CastingVariant::Flashback));
        self
    }

    /// Elects Underworld Breach's escape grant when the menu offers it beside
    /// the beam route for the same inset face (CR 702.138a + CR 715.3a).
    fn elect_escape(mut self) -> Self {
        self.variant = Some(|variant| matches!(variant, CastingVariant::Escape));
        self
    }
}

/// Submit `GameAction::CastSpell` for `card` and answer every cast-time prompt
/// through `apply()` until the spell is on the stack (CR 601.2a-i).
fn cast_with(runner: &mut GameRunner, card: ObjectId, intent: CastIntent<'_>) -> CastRecord {
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .unwrap_or_else(|err| panic!("cast {card:?}: {err:?}"));
    drive_cast(runner, card, intent)
}

/// Answer every cast-time prompt of the cast of `card` already begun, through
/// `apply()`, until the spell is on the stack (CR 601.2b-i).
fn drive_cast(runner: &mut GameRunner, card: ObjectId, intent: CastIntent<'_>) -> CastRecord {
    let mut record = CastRecord::default();
    let caster = runner.state().waiting_for.acting_player();
    let mut remaining_targets: Vec<TargetRef> = intent.targets.to_vec();
    let mut targeted = false;
    for _ in 0..32 {
        let waiting = runner.state().waiting_for.clone();
        let action = match waiting {
            WaitingFor::CastingVariantChoice { options, .. } => {
                let elect = intent.variant.unwrap_or_else(|| {
                    panic!("unexpected CastingVariantChoice (U-3): {options:?}")
                });
                let index = options
                    .iter()
                    .position(|option| elect(&option.variant))
                    .unwrap_or_else(|| panic!("no elected option in {options:?}"));
                record.variant_options = Some(options);
                GameAction::ChooseCastingVariant { index }
            }
            WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                // CR 601.2c: one declared target per slot, in written order; an
                // optional slot with nothing declared is left empty.
                let target = match remaining_targets
                    .iter()
                    .position(|t| slot.legal_targets.contains(t))
                {
                    Some(pos) => Some(remaining_targets.remove(pos)),
                    None if slot.optional => None,
                    None => panic!("no declared target is legal: {:?}", slot.legal_targets),
                };
                targeted |= target.is_some();
                GameAction::ChooseTarget { target }
            }
            WaitingFor::MultiTargetSelection { legal_targets, .. } => {
                let cards: Vec<ObjectId> = remaining_targets
                    .iter()
                    .filter_map(|t| match t {
                        TargetRef::Object(id) if legal_targets.contains(id) => Some(*id),
                        _ => None,
                    })
                    .collect();
                remaining_targets.clear();
                targeted = true;
                GameAction::SelectCards { cards }
            }
            WaitingFor::DistributeAmong { .. } => GameAction::DistributeAmong {
                distribution: intent
                    .distribution
                    .clone()
                    .expect("DistributeAmong needs a declared distribution"),
            },
            WaitingFor::PayCost {
                player,
                kind: PayCostKind::ReturnToHand,
                choices,
                count,
                min_count,
                ..
            } => {
                assert_eq!(Some(player), caster, "the caster pays the return");
                assert_eq!((count, min_count), (1, 1), "exactly one creature");
                assert!(
                    record.return_choices.is_none(),
                    "one return prompt per cast"
                );
                record.return_choices = Some(choices.clone());
                record.targets_before_return = Some(targeted);
                let returned = intent
                    .returned
                    .expect("a return prompt needs a declared creature");
                assert!(
                    choices.contains(&returned),
                    "{returned:?} is not a return choice: {choices:?}"
                );
                GameAction::SelectCards {
                    cards: vec![returned],
                }
            }
            // CR 702.138a + CR 601.2h: escape's "exile N other cards from your
            // graveyard" additional cost. The prompt's eligible set already
            // excludes the escaping card, so its first `count` entries pay it.
            WaitingFor::PayCost {
                player,
                kind: PayCostKind::ExileFromZone { .. },
                choices,
                count,
                ..
            } => {
                assert_eq!(Some(player), caster, "the caster pays the escape exile");
                let cards: Vec<ObjectId> = choices.iter().copied().take(count).collect();
                assert_eq!(
                    cards.len(),
                    count,
                    "the zone offers enough cards for the escape exile cost"
                );
                GameAction::SelectCards { cards }
            }
            WaitingFor::ManaPayment { .. } => GameAction::PassPriority,
            WaitingFor::Priority { .. } => return record,
            other => panic!("cast_with does not handle {other:?}"),
        };
        runner
            .act(action)
            .unwrap_or_else(|err| panic!("cast step for {card:?}: {err:?}"));
    }
    panic!("the cast of {card:?} never reached priority");
}

/// Drive a started cast of `card` until the X announcement and return its
/// range, answering the target and beam me up return prompts that precede it
/// (CR 601.2b–h). Panics when the cast reaches payment or priority without
/// asking for X, so "the alternative cost still announces X" is a REACH
/// assertion rather than an assumption.
fn probe_x_prompt(runner: &GameRunner, card: ObjectId, returned: ObjectId) -> (u32, u32) {
    let mut probe = GameRunner::from_state(runner.state().clone());
    let card_id = probe.state().objects[&card].card_id;
    probe
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("the reach cast is accepted");
    for _ in 0..8 {
        match probe.state().waiting_for.clone() {
            WaitingFor::ChooseXValue {
                player, min, max, ..
            } => {
                assert_eq!(player, P0);
                return (min, max);
            }
            WaitingFor::CastingVariantChoice { options, .. } => {
                let index = options
                    .iter()
                    .position(|option| matches!(option.variant, CastingVariant::BeamMeUp { .. }))
                    .expect("the beam me up option is offered");
                probe
                    .act(GameAction::ChooseCastingVariant { index })
                    .expect("elect beam me up");
            }
            WaitingFor::TargetSelection {
                target_slots,
                selection,
                ..
            } => {
                let slot = &target_slots[selection.current_slot];
                assert!(
                    slot.legal_targets.contains(&TargetRef::Player(P1)),
                    "P1 is a legal target: {:?}",
                    slot.legal_targets
                );
                probe
                    .act(GameAction::ChooseTarget {
                        target: Some(TargetRef::Player(P1)),
                    })
                    .expect("declare P1");
            }
            WaitingFor::PayCost {
                kind: PayCostKind::ReturnToHand,
                choices,
                count,
                min_count,
                ..
            } => {
                assert_eq!((count, min_count), (1, 1), "exactly one creature");
                assert!(
                    choices.contains(&returned),
                    "{returned:?} is a return choice"
                );
                probe
                    .act(GameAction::SelectCards {
                        cards: vec![returned],
                    })
                    .expect("return the creature");
            }
            other => panic!("the X announcement must precede payment, got {other:?}"),
        }
    }
    panic!("the cast never asked for X");
}

/// Pass priority until the stack is empty or a non-priority prompt is up.
fn pass_until_prompt(runner: &mut GameRunner) {
    for _ in 0..16 {
        match runner.state().waiting_for {
            WaitingFor::Priority { .. } if !runner.state().stack.is_empty() => {
                runner.act(GameAction::PassPriority).expect("pass priority");
            }
            _ => return,
        }
    }
    panic!("the stack did not settle: {:?}", runner.state().stack);
}

/// Completion: empty stack and a priority window (card-test).
fn assert_settled(runner: &GameRunner) {
    assert!(runner.state().stack.is_empty(), "stack must be empty");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "expected priority, got {:?}",
        runner.state().waiting_for
    );
}

fn select(runner: &mut GameRunner, cards: Vec<ObjectId>) {
    runner
        .act(GameAction::SelectCards { cards })
        .expect("selection accepted");
}

/// R1 (CR 601.3 + CR 109.5 + CR 118.3): beam me up is offered from your
/// graveyard only with the beam me up mana and a creature you control that
/// can be beamed up; a hand copy still casts for its printed cost and goes to
/// the graveyard (CR 608.2n). Each negative is the positive board minus one
/// fact.
#[test]
fn beam_me_up_is_offered_from_the_graveyard_only_with_mana_and_a_returnable_creature() {
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum OfferBoard {
        Positive,
        NoCreature,
        ShortMana,
        OpponentsGraveyard,
        MaroonedOnlyCreature,
    }
    fn stage(board: OfferBoard) -> (GameRunner, ObjectId) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        let owner = if board == OfferBoard::OpponentsGraveyard {
            P1
        } else {
            P0
        };
        let card = sorcery_in_graveyard(&mut sc, owner, "Open Communications", db);
        let bear = (board != OfferBoard::NoCreature)
            .then(|| sc.add_creature(P0, "Grizzly Bears", 2, 2).id());
        if board == OfferBoard::OpponentsGraveyard {
            sc.add_creature(P1, "Savannah Lions", 2, 1);
        }
        let aura = (board == OfferBoard::MaroonedOnlyCreature)
            .then(|| sc.add_real_card(P1, "Marooned", Zone::Graveyard, db));
        sc.add_card_to_library_top(P0, "Library Card");
        let blue = if board == OfferBoard::ShortMana { 2 } else { 3 };
        sc.with_mana_pool(P0, mana(ManaType::Blue, blue));
        let mut runner = sc.build();
        if let Some(aura) = aura {
            place_unattached_on_battlefield(&mut runner, aura);
            if let Some(bear) = bear {
                attach(&mut runner, aura, bear);
            }
        }
        (runner, card)
    }

    let (runner, card) = stage(OfferBoard::Positive);
    // Reach guard (U-5): the real graveyard object exposes its printed cost
    // through the off-zone keyword read.
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), card),
        Some(cost(2, &[ManaCostShard::Blue])),
        "REACH: effective beam me up cost"
    );
    assert!(
        offers_cast_of(&runner, card),
        "the beam me up cast is offered"
    );

    for board in [
        OfferBoard::NoCreature,
        OfferBoard::ShortMana,
        OfferBoard::OpponentsGraveyard,
        OfferBoard::MaroonedOnlyCreature,
    ] {
        let (runner, card) = stage(board);
        assert!(
            !offers_cast_of(&runner, card),
            "{board:?}: no beam me up cast is offered"
        );
    }

    // Sibling: a hand copy casts for its printed {U} and goes to the graveyard.
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    sc.add_creature(P0, "Grizzly Bears", 2, 2);
    let in_hand = sc.add_real_card(P0, "Open Communications", Zone::Hand, db);
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 1));
    let mut runner = sc.build();
    let outcome = runner.cast(in_hand).resolve();
    assert_eq!(
        outcome.hand_drawn(P0),
        1,
        "Open Communications draws a card"
    );
    assert_eq!(
        outcome.zone_of(in_hand),
        Zone::Graveyard,
        "a hand cast goes to its owner's graveyard, not exile"
    );
}

/// R2 (CR 118.9 + CR 601.2h): the return is part of the alternative cost and
/// arrives as a real `PayCost` prompt; the mana paid is the beam me up cost,
/// and the spell is exiled.
#[test]
fn beam_me_up_returns_the_chosen_creature_and_exiles_the_spell() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
    let a = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let b = sc.add_creature(P0, "Savannah Lions", 2, 1).id();
    let top = sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
    let mut runner = sc.build();

    let record = cast_with(&mut runner, card, CastIntent::returning(b));
    assert_eq!(
        record.return_choices.as_deref().map(set),
        Some(set(&[a, b])),
        "the return prompt offers each creature P0 controls"
    );
    assert!(record.variant_options.is_none(), "U-3: no method menu");
    assert_eq!(zone(&runner, b), Zone::Hand, "the chosen creature returned");
    assert_eq!(zone(&runner, a), Zone::Battlefield, "the other stays");
    assert_eq!(
        pool_total(&runner, P0),
        0,
        "all three blue paid ({{2}}{{U}}, not the printed {{U}})"
    );

    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        set(&hand(&runner, P0)),
        set(&[b, top]),
        "B returned, one drawn"
    );
    assert_eq!(zone(&runner, card), Zone::Exile, "then exile this spell");
}

/// R3 (CR 400.3): "to its owner's hand" — a creature P0 controls but P1 owns
/// goes to P1's hand.
#[test]
fn beam_me_up_returns_a_stolen_creature_to_its_owners_hand() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
    let a = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let stolen = sc
        .add_creature(P1, "Savannah Lions", 2, 1)
        .controlled_by(P0)
        .id();
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
    let mut runner = sc.build();

    let record = cast_with(&mut runner, card, CastIntent::returning(stolen));
    assert_eq!(
        record.return_choices.as_deref().map(set),
        Some(set(&[a, stolen])),
        "REACH: the stolen creature is controlled by P0, so it is a choice"
    );
    assert!(hand(&runner, P1).contains(&stolen), "owner's hand");
    assert!(
        !hand(&runner, P0).contains(&stolen),
        "not the caster's hand"
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Energize: the opponent's creature returns to its owner's hand.
#[test]
fn energize_cast_with_beam_me_up_bounces_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Energize", db);
    let mine = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let theirs = sc.add_creature(P1, "Savannah Lions", 2, 1).id();
    sc.with_mana_pool(P0, mana(ManaType::Blue, 4));
    let mut runner = sc.build();

    let targets = [TargetRef::Object(theirs)];
    let record = cast_with(
        &mut runner,
        card,
        CastIntent::returning(mine).targeting(&targets),
    );
    assert_eq!(record.return_choices.as_deref(), Some(&[mine][..]));
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(hand(&runner, P1).contains(&theirs), "bounced to P1's hand");
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Pure Energy: two +1/+1 counters distributed 1 + 1 over two targets.
#[test]
fn pure_energy_cast_with_beam_me_up_distributes_counters_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Pure Energy", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let first = sc.add_creature(P0, "Savannah Lions", 2, 1).id();
    let second = sc.add_creature(P1, "Elite Vanguard", 2, 1).id();
    sc.with_mana_pool(P0, mana(ManaType::White, 3));
    let mut runner = sc.build();

    let targets = [TargetRef::Object(first), TargetRef::Object(second)];
    let mut intent = CastIntent::returning(returned).targeting(&targets);
    intent.distribution = Some(vec![
        (TargetRef::Object(first), 1),
        (TargetRef::Object(second), 1),
    ]);
    cast_with(&mut runner, card, intent);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    let p1p1 = |id: ObjectId| {
        runner.state().objects[&id]
            .counters
            .get(&CounterType::Plus1Plus1)
            .copied()
            .unwrap_or(0)
    };
    assert_eq!((p1p1(first), p1p1(second)), (1, 1), "1 + 1 distributed");
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Pure Energy (CR 608.2b): the creature returned as the beam me up cost is
/// also one of the two targets. It is an illegal target on resolution, so only
/// the legal target gets its counter and the card in hand gets none.
#[test]
fn pure_energy_cast_with_beam_me_up_gives_no_counter_to_the_returned_target() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Pure Energy", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let first = sc.add_creature(P0, "Savannah Lions", 2, 1).id();
    sc.with_mana_pool(P0, mana(ManaType::White, 3));
    let mut runner = sc.build();

    let targets = [TargetRef::Object(returned), TargetRef::Object(first)];
    let mut intent = CastIntent::returning(returned).targeting(&targets);
    intent.distribution = Some(vec![
        (TargetRef::Object(returned), 1),
        (TargetRef::Object(first), 1),
    ]);
    cast_with(&mut runner, card, intent);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    let p1p1 = |id: ObjectId| {
        runner.state().objects[&id]
            .counters
            .get(&CounterType::Plus1Plus1)
            .copied()
            .unwrap_or(0)
    };
    assert_eq!(
        zone(&runner, returned),
        Zone::Hand,
        "REACH: returned as the cost"
    );
    assert_eq!(p1p1(first), 1, "the legal target gets its counter");
    assert_eq!(p1p1(returned), 0, "the returned (illegal) target gets none");
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Final Frontier: a basic land from the library enters tapped, then the
/// library is shuffled.
#[test]
fn final_frontier_cast_with_beam_me_up_fetches_a_tapped_basic_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    // SYNTHETIC stand-in library cards: textless fillers, and the "Synthetic
    // Forest stand-in" below is retyped to a Basic Land — Forest for the type
    // filter only (no abilities). Neither is a printed card.
    for name in ["Filler A", "Filler B", "Filler C"] {
        sc.add_card_to_library_top(P0, name);
    }
    let forest = sc.add_card_to_library_top(P0, "Synthetic Forest stand-in");
    sc.with_mana_pool(P0, mana(ManaType::Green, 2));
    let mut runner = sc.build();
    retype(
        &mut runner,
        forest,
        &[CoreType::Land],
        &[Supertype::Basic],
        &["Forest"],
    );

    cast_with(&mut runner, card, CastIntent::returning(returned));
    pass_until_prompt(&mut runner);
    let WaitingFor::SearchChoice { cards, .. } = runner.state().waiting_for.clone() else {
        panic!(
            "expected SearchChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(cards, vec![forest], "only the basic land is findable");
    let before = runner.state().rng.get_word_pos();
    select(&mut runner, vec![forest]);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, forest), Zone::Battlefield);
    assert!(runner.state().objects[&forest].tapped, "enters tapped");
    assert_ne!(
        runner.state().rng.get_word_pos(),
        before,
        "then shuffle consumes entropy"
    );
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Adversary by Algorithm: one 3/3 colorless Illusion artifact creature
/// token.
#[test]
fn adversary_by_algorithm_cast_with_beam_me_up_makes_an_illusion_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Adversary by Algorithm", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.with_mana_pool(P0, mana(ManaType::Green, 4));
    let mut runner = sc.build();

    cast_with(&mut runner, card, CastIntent::returning(returned));
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    let tokens: Vec<_> = runner
        .state()
        .battlefield
        .iter()
        .map(|id| &runner.state().objects[id])
        .filter(|obj| obj.is_token)
        .collect();
    assert_eq!(tokens.len(), 1, "one token");
    let token = tokens[0];
    assert_eq!((token.power, token.toughness), (Some(3), Some(3)));
    assert!(token.color.is_empty(), "colorless");
    assert!(token.card_types.core_types.contains(&CoreType::Artifact));
    assert!(token.card_types.core_types.contains(&CoreType::Creature));
    assert!(token.card_types.subtypes.iter().any(|s| s == "Illusion"));
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4-Coffee (CR 608.2c + CR 401.4): There's Coffee in that Nebula reveals a
/// Plains card or a nonland permanent card with mana value 3 or less, and puts
/// the rest on the bottom in a random order (CR 101.1: the card's instruction
/// overrides the owner's arrangement).
#[test]
fn coffee_cast_with_beam_me_up_digs_and_randomizes_the_rest() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "There's Coffee in that Nebula", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    // Library, top first: Synthetic Plains stand-in, MV-4 creature, MV-2
    // creature, Synthetic Island stand-in, sorcery; marker below them. Every
    // card below is a SYNTHETIC textless stand-in staged for the dig filter
    // only (no abilities), not a printed card.
    // SYNTHETIC stand-in library card: textless filler, the dig's bottom marker.
    let marker = sc.add_card_to_library_top(P0, "Bottom Marker");
    // SYNTHETIC stand-in library card: textless sorcery, costed for the MV
    // filter only.
    let sorcery = sc
        .add_spell_to_library_top(P0, "Synthetic library sorcery", false)
        .with_mana_cost(cost(1, &[]))
        .id();
    // SYNTHETIC stand-in library card: plain basic-land stand-in, not loaded
    // from the card database.
    let island = sc
        .add_land_to_library_top(P0, "Synthetic Island stand-in")
        .with_subtypes(vec!["Island"])
        .id();
    // SYNTHETIC stand-in library card: textless, typed and costed for the dig
    // filter only (no abilities).
    let two_drop = sc
        .add_spell_to_library_top(P0, "Synthetic two-drop", false)
        .as_creature()
        .with_mana_cost(cost(2, &[]))
        .id();
    // SYNTHETIC stand-in library card: textless, typed and costed for the dig
    // filter only (no abilities).
    let four_drop = sc
        .add_spell_to_library_top(P0, "Synthetic four-drop", false)
        .as_creature()
        .with_mana_cost(cost(4, &[]))
        .id();
    // SYNTHETIC stand-in library card: plain basic-land stand-in, not loaded
    // from the card database.
    let plains = sc
        .add_land_to_library_top(P0, "Synthetic Plains stand-in")
        .with_subtypes(vec!["Plains"])
        .id();
    sc.with_mana_pool(P0, mana(ManaType::White, 3));
    let mut runner = sc.build();
    assert!(
        matches!(
            &*runner.state().objects[&card].abilities[0].effect,
            Effect::Dig {
                rest_order: DigRestOrder::Random,
                ..
            }
        ),
        "the printed rest order is random: {:?}",
        runner.state().objects[&card].abilities[0].effect
    );

    cast_with(&mut runner, card, CastIntent::returning(returned));
    pass_until_prompt(&mut runner);
    let WaitingFor::DigChoice {
        cards,
        selectable_cards,
        rest_order,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!("expected DigChoice, got {:?}", runner.state().waiting_for);
    };
    assert_eq!(
        set(&cards),
        set(&[plains, four_drop, two_drop, island, sorcery])
    );
    assert_eq!(set(&selectable_cards), set(&[plains, two_drop]), "filter");
    assert_eq!(rest_order, DigRestOrder::Random, "the rest are randomized");

    let before = runner.state().rng.get_word_pos();
    select(&mut runner, vec![plains]);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(
        runner.state().rng.get_word_pos() > before,
        "a random order consumes entropy"
    );
    assert!(hand(&runner, P0).contains(&plains), "the Plains is in hand");
    let lib = library(&runner, P0);
    assert_eq!(lib.len(), 5);
    assert_eq!(lib[0], marker, "the rest went under the marker");
    assert_eq!(set(&lib[1..]), set(&[four_drop, two_drop, island, sorcery]));
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Boarding Action: one 2/1 red Klingon Warrior token with haste.
#[test]
fn boarding_action_cast_with_beam_me_up_makes_a_klingon_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Boarding Action", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.with_mana_pool(P0, mana(ManaType::Red, 3));
    let mut runner = sc.build();

    cast_with(&mut runner, card, CastIntent::returning(returned));
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    let tokens: Vec<_> = runner
        .state()
        .battlefield
        .iter()
        .map(|id| &runner.state().objects[id])
        .filter(|obj| obj.is_token)
        .collect();
    assert_eq!(tokens.len(), 1, "one token");
    let token = tokens[0];
    assert_eq!((token.power, token.toughness), (Some(2), Some(1)));
    assert_eq!(token.color, vec![ManaColor::Red]);
    assert!(token.card_types.subtypes.iter().any(|s| s == "Klingon"));
    assert!(token.card_types.subtypes.iter().any(|s| s == "Warrior"));
    assert!(token.has_keyword(&Keyword::Haste), "haste");
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Federation Resupply: an Equipment card from the library to hand.
#[test]
fn federation_resupply_cast_with_beam_me_up_tutors_equipment_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Federation Resupply", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    // Stand-in library cards: textless fillers; not printed cards.
    for name in ["Filler A", "Filler B"] {
        sc.add_card_to_library_top(P0, name);
    }
    // Stand-in library card: textless "Equipment Stand-in", retyped below to
    // Artifact — Equipment for the type filter only, without the printed
    // card's abilities; not the printed card.
    let equipment = sc.add_card_to_library_top(P0, "Equipment Stand-in");
    sc.with_mana_pool(P0, mana(ManaType::White, 4));
    let mut runner = sc.build();
    retype(
        &mut runner,
        equipment,
        &[CoreType::Artifact],
        &[],
        &["Equipment"],
    );

    cast_with(&mut runner, card, CastIntent::returning(returned));
    pass_until_prompt(&mut runner);
    let WaitingFor::SearchChoice { cards, .. } = runner.state().waiting_for.clone() else {
        panic!(
            "expected SearchChoice, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(cards, vec![equipment], "only the Equipment is findable");
    select(&mut runner, vec![equipment]);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(hand(&runner, P0).contains(&equipment), "Equipment to hand");
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Pattern Buffer Preservation: of the top two, the chosen one to hand and
/// the other to the graveyard.
#[test]
fn pattern_buffer_preservation_cast_with_beam_me_up_splits_two_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Pattern Buffer Preservation", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.add_card_to_library_top(P0, "Third Card");
    let second = sc.add_card_to_library_top(P0, "Second Card");
    let first = sc.add_card_to_library_top(P0, "First Card");
    sc.with_mana_pool(P0, mana(ManaType::Black, 2));
    let mut runner = sc.build();

    cast_with(&mut runner, card, CastIntent::returning(returned));
    pass_until_prompt(&mut runner);
    let WaitingFor::DigChoice { cards, .. } = runner.state().waiting_for.clone() else {
        panic!("expected DigChoice, got {:?}", runner.state().waiting_for);
    };
    assert_eq!(set(&cards), set(&[first, second]));
    // Non-identity pick: the second card, not the top one.
    select(&mut runner, vec![second]);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, second), Zone::Hand);
    assert_eq!(zone(&runner, first), Zone::Graveyard);
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R4 Transporter Malfunction: 3 damage to any target (here P1).
#[test]
fn transporter_malfunction_cast_with_beam_me_up_deals_three_and_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Transporter Malfunction", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.with_mana_pool(P0, mana(ManaType::Red, 6));
    let mut runner = sc.build();
    let life = runner.life(P1);

    let targets = [TargetRef::Player(P1)];
    cast_with(
        &mut runner,
        card,
        CastIntent::returning(returned).targeting(&targets),
    );
    assert_eq!(pool_total(&runner, P0), 0, "{{3}}{{R}}{{R}}{{R}} paid");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(runner.life(P1), life - 3);
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R5 (CR 701.6a): a countered beam me up spell is exiled; the same card
/// hand-cast and countered goes to the graveyard, so the exile is bound to the
/// method.
#[test]
fn countered_beam_me_up_spell_is_exiled() {
    fn countered(from_graveyard: bool) -> (GameRunner, ObjectId, i32) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        let card = if from_graveyard {
            sorcery_in_graveyard(&mut sc, P0, "Transporter Malfunction", db)
        } else {
            sc.add_real_card(P0, "Transporter Malfunction", Zone::Hand, db)
        };
        let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let counterspell = sc.add_real_card(P1, "Counterspell", Zone::Hand, db);
        sc.with_mana_pool(P0, mana(ManaType::Red, 6));
        sc.with_mana_pool(P1, mana(ManaType::Blue, 2));
        let mut runner = sc.build();
        let life = runner.life(P1);

        let targets = [TargetRef::Player(P1)];
        let intent = if from_graveyard {
            CastIntent::returning(returned).targeting(&targets)
        } else {
            CastIntent {
                targets: &targets,
                returned: None,
                distribution: None,
                variant: None,
            }
        };
        cast_with(&mut runner, card, intent);
        runner.act(GameAction::PassPriority).expect("P0 passes");
        assert!(
            matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P1),
            "P1 holds priority"
        );
        let spell_target = [TargetRef::Object(card)];
        cast_with(
            &mut runner,
            counterspell,
            CastIntent {
                targets: &spell_target,
                returned: None,
                distribution: None,
                variant: None,
            },
        );
        pass_until_prompt(&mut runner);
        assert_settled(&runner);
        assert_eq!(zone(&runner, counterspell), Zone::Graveyard, "REACH");
        (runner, card, life)
    }

    let (runner, card, life) = countered(true);
    assert_eq!(
        zone(&runner, card),
        Zone::Exile,
        "countered beam me up exiles"
    );
    assert_eq!(runner.life(P1), life, "countered: no damage");

    let (runner, card, life) = countered(false);
    assert_eq!(
        zone(&runner, card),
        Zone::Graveyard,
        "a countered hand cast goes to the graveyard"
    );
    assert_eq!(runner.life(P1), life);
}

fn cast_opposing_response(runner: &mut GameRunner, response: ObjectId, targets: &[TargetRef]) {
    runner.act(GameAction::PassPriority).expect("P0 passes");
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::Priority { player: P1 }
    ));
    cast_with(
        runner,
        response,
        CastIntent::default_choices().targeting(targets),
    );
}

#[test]
fn commit_exiles_paid_beam_me_up_and_flashback_spells_but_tucks_a_normal_spell() {
    let db = shared_card_db().expect("the integration card database");
    for (name, origin, mana_paid, expected_zone) in [
        ("Open Communications", Zone::Graveyard, 3, Zone::Exile),
        ("Think Twice", Zone::Graveyard, 3, Zone::Exile),
        ("Open Communications", Zone::Hand, 1, Zone::Library),
    ] {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let spell = sc.add_real_card(P0, name, origin, db);
        let commit = sc.add_real_card(P1, "Commit", Zone::Hand, db);
        let returned = (name == "Open Communications" && origin == Zone::Graveyard)
            .then(|| sc.add_creature(P0, "Grizzly Bears", 2, 2).id());
        let bottom = sc.add_card_to_library_top(P0, "L3");
        let middle = sc.add_card_to_library_top(P0, "L2");
        let top = sc.add_card_to_library_top(P0, "L1");
        sc.with_mana_pool(P0, mana(ManaType::Blue, mana_paid));
        sc.with_mana_pool(P1, mana(ManaType::Blue, 4));
        let mut runner = sc.build();

        cast_with(
            &mut runner,
            spell,
            returned.map_or_else(CastIntent::default_choices, CastIntent::returning),
        );
        assert_eq!(mana_spent_on(&runner, spell) as usize, mana_paid);
        let hand_after_cast = hand(&runner, P0);
        let rng_after_cast = runner.state().rng.get_word_pos();
        cast_opposing_response(&mut runner, commit, &[TargetRef::Object(spell)]);
        pass_until_prompt(&mut runner);
        assert_settled(&runner);

        assert_eq!(
            zone(&runner, spell),
            expected_zone,
            "{name} from {origin:?}"
        );
        let expected_library = if expected_zone == Zone::Library {
            vec![top, spell, middle, bottom]
        } else {
            vec![top, middle, bottom]
        };
        assert_eq!(library(&runner, P0), expected_library);
        assert_eq!(
            runner.state().rng.get_word_pos(),
            rng_after_cast,
            "no shuffle"
        );
        assert_eq!(
            hand(&runner, P0),
            hand_after_cast,
            "the draw did not resolve"
        );
    }
}

#[test]
fn glen_elendras_answer_counts_beam_me_up_normal_spells_and_abilities_once_each() {
    let db = shared_card_db().expect("the integration card database");
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let beam = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
    let normal = sc.add_real_card(P0, "Open Communications", Zone::Hand, db);
    let answer = sc.add_real_card(P1, "Glen Elendra's Answer", Zone::Hand, db);
    // Leyline lets the second sorcery be cast while the first is on the stack.
    sc.add_real_card(P0, "Leyline of Anticipation", Zone::Battlefield, db);
    let sailor = sc.add_real_card(P0, "Spectral Sailor", Zone::Battlefield, db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let top = sc.add_card_to_library_top(P0, "Draw witness");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 8));
    sc.with_mana_pool(P1, mana(ManaType::Blue, 4));
    let mut runner = sc.build();

    cast_with(&mut runner, beam, CastIntent::returning(returned));
    cast_with(&mut runner, normal, CastIntent::default_choices());
    runner
        .act(GameAction::ActivateAbility {
            source_id: sailor,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Spectral Sailor's draw");
    if matches!(runner.state().waiting_for, WaitingFor::ManaPayment { .. }) {
        runner
            .act(GameAction::PassPriority)
            .expect("pay for the draw");
    }
    let ability = runner.state().stack.back().expect("Sailor's ability");
    assert_eq!(ability.source_id, sailor);
    assert!(matches!(
        ability.kind,
        StackEntryKind::ActivatedAbility { .. }
    ));
    let ability_id = ability.id;
    assert_eq!(zone(&runner, beam), Zone::Stack);
    assert_eq!(zone(&runner, normal), Zone::Stack);
    cast_opposing_response(&mut runner, answer, &[]);

    runner.act(GameAction::PassPriority).expect("P1 passes");
    let result = runner
        .act(GameAction::PassPriority)
        .expect("Answer resolves");
    assert_settled(&runner);
    let countered: Vec<_> = result
        .events
        .iter()
        .filter_map(|event| match event {
            GameEvent::SpellCountered { object_id, .. } => Some(*object_id),
            _ => None,
        })
        .collect();
    assert_eq!(countered.len(), 3);
    assert_eq!(set(&countered), set(&[beam, normal, ability_id]));
    assert_eq!(zone(&runner, beam), Zone::Exile);
    assert_eq!(zone(&runner, normal), Zone::Graveyard);
    assert_eq!(zone(&runner, top), Zone::Library);
    let faeries = runner
        .state()
        .battlefield
        .iter()
        .filter_map(|id| runner.state().objects.get(id))
        .filter(|obj| obj.is_token && obj.controller == P1 && obj.name == "Faerie")
        .count();
    assert_eq!(faeries, 3);
}

#[test]
fn unsubstantiate_and_remand_return_normal_spells_but_exile_paid_beam_me_up() {
    let db = shared_card_db().expect("the integration card database");
    for response_name in ["Unsubstantiate", "Remand"] {
        for origin in [Zone::Graveyard, Zone::Hand] {
            let mut sc = GameScenario::new();
            sc.at_phase(Phase::PreCombatMain);
            let spell = sc.add_real_card(P0, "Open Communications", origin, db);
            let response = sc.add_real_card(P1, response_name, Zone::Hand, db);
            let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
            let p0_draw = sc.add_card_to_library_top(P0, "P0 draw witness");
            let p1_draw = sc.add_card_to_library_top(P1, "P1 draw witness");
            sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
            sc.with_mana_pool(P1, mana(ManaType::Blue, 2));
            let mut runner = sc.build();

            let (intent, expected_zone) = if origin == Zone::Graveyard {
                (CastIntent::returning(returned), Zone::Exile)
            } else {
                (CastIntent::default_choices(), Zone::Hand)
            };
            cast_with(&mut runner, spell, intent);
            cast_opposing_response(&mut runner, response, &[TargetRef::Object(spell)]);
            pass_until_prompt(&mut runner);
            assert_settled(&runner);

            assert_eq!(
                zone(&runner, spell),
                expected_zone,
                "{response_name} from {origin:?}"
            );
            assert_eq!(zone(&runner, p0_draw), Zone::Library);
            let expected_draw_zone = if response_name == "Remand" {
                Zone::Hand
            } else {
                Zone::Library
            };
            assert_eq!(zone(&runner, p1_draw), expected_draw_zone);
        }
    }
}

/// R6 (CR 601.2c + CR 601.2h + CR 400.7 + CR 608.2b): Pure Energy targets
/// only bear A, then A is returned as the cost; on resolution its only target
/// is illegal, so no counter is placed and the spell is exiled.
#[test]
fn fizzled_beam_me_up_spell_is_exiled() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Pure Energy", db);
    let a = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let b = sc.add_creature(P0, "Savannah Lions", 2, 1).id();
    sc.with_mana_pool(P0, mana(ManaType::White, 3));
    let mut runner = sc.build();

    let targets = [TargetRef::Object(a)];
    let mut intent = CastIntent::returning(a).targeting(&targets);
    intent.distribution = Some(vec![(TargetRef::Object(a), 2)]);
    let record = cast_with(&mut runner, card, intent);
    assert_eq!(
        record.targets_before_return,
        Some(true),
        "U-2: targets (CR 601.2c) are chosen before the return is paid (CR 601.2h)"
    );
    assert_eq!(zone(&runner, a), Zone::Hand, "REACH: A was returned");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        runner.state().objects[&b]
            .counters
            .get(&CounterType::Plus1Plus1)
            .copied()
            .unwrap_or(0),
        0,
        "no counters anywhere"
    );
    assert_eq!(
        zone(&runner, card),
        Zone::Exile,
        "fizzled beam me up exiles"
    );
}

/// R7 (CR 601.2b + CR 118.9a): with Kess, Dissident Mage, a graveyard sorcery
/// offers both its beam me up cast and Kess's printed-cost cast; the elected
/// method binds its own cost, prompt and permission slot.
#[test]
fn kess_offers_printed_and_beam_me_up_casts_of_a_graveyard_sorcery() {
    struct KessBoard {
        runner: GameRunner,
        energize: ObjectId,
        open_communications: ObjectId,
        kess: ObjectId,
        bear: ObjectId,
        theirs: ObjectId,
    }
    fn stage() -> KessBoard {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        let energize = sorcery_in_graveyard(&mut sc, P0, "Energize", db);
        let open_communications = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
        let kess = sc.add_real_card(P0, "Kess, Dissident Mage", Zone::Battlefield, db);
        let bear = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let theirs = sc.add_creature(P1, "Savannah Lions", 2, 1).id();
        let mut pool = mana(ManaType::Blue, 2);
        pool.extend(mana(ManaType::Colorless, 4));
        sc.with_mana_pool(P0, pool);
        KessBoard {
            runner: sc.build(),
            energize,
            open_communications,
            kess,
            bear,
            theirs,
        }
    }
    fn kess_option(options: &[CastingVariantChoiceOption], kess: ObjectId) -> usize {
        options
            .iter()
            .filter(|o| {
                matches!(o.variant, CastingVariant::GraveyardPermission { source, .. } if source == kess)
            })
            .count()
    }

    // Run 1: Kess's printed-cost cast — no return prompt, {1}{U} paid.
    let KessBoard {
        mut runner,
        energize,
        open_communications,
        kess,
        bear,
        theirs,
    } = stage();
    let targets = [TargetRef::Object(theirs)];
    let record = cast_with(
        &mut runner,
        energize,
        CastIntent {
            targets: &targets,
            returned: None,
            distribution: None,
            variant: Some(|v| matches!(v, CastingVariant::GraveyardPermission { .. })),
        },
    );
    let options = record.variant_options.expect("a method menu");
    assert_eq!(options.len(), 2, "two methods: {options:?}");
    let beam: Vec<_> = options
        .iter()
        .filter(|o| {
            matches!(
                o.variant,
                CastingVariant::BeamMeUp {
                    granted_by: None,
                    ..
                }
            )
        })
        .collect();
    assert_eq!(beam.len(), 1, "one beam me up option");
    assert_eq!(beam[0].mana_cost, cost(3, &[ManaCostShard::Blue]));
    assert_eq!(kess_option(&options, kess), 1, "one Kess option");
    let printed = options
        .iter()
        .find(|o| matches!(o.variant, CastingVariant::GraveyardPermission { .. }))
        .unwrap();
    assert_eq!(printed.mana_cost, cost(1, &[ManaCostShard::Blue]));
    assert!(
        record.return_choices.is_none(),
        "Kess's cast returns nothing"
    );
    assert_eq!(zone(&runner, bear), Zone::Battlefield);
    assert_eq!(pool_total(&runner, P0), 4, "{{1}}{{U}} paid");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(hand(&runner, P1).contains(&theirs), "bounced");
    assert_eq!(zone(&runner, energize), Zone::Exile, "Kess's rider");
    // Kess's once-per-turn slot is spent: the paired negative for run 2.
    assert_eq!(
        kess_option(
            &current_casting_variant_choice_options(runner.state(), P0, open_communications),
            kess
        ),
        0,
        "Kess's slot was used"
    );

    // Run 2: the beam me up cast — the return prompt, {3}{U} paid, Kess's slot
    // untouched.
    let KessBoard {
        mut runner,
        energize,
        open_communications,
        kess,
        bear,
        theirs,
    } = stage();
    let targets = [TargetRef::Object(theirs)];
    let record = cast_with(
        &mut runner,
        energize,
        CastIntent {
            targets: &targets,
            returned: Some(bear),
            distribution: None,
            variant: Some(|v| {
                matches!(
                    v,
                    CastingVariant::BeamMeUp {
                        granted_by: None,
                        ..
                    }
                )
            }),
        },
    );
    assert_eq!(
        record.return_choices.as_deref().map(set),
        Some(set(&[bear, kess])),
        "the beam me up return prompt"
    );
    assert_eq!(zone(&runner, bear), Zone::Hand);
    assert_eq!(pool_total(&runner, P0), 2, "{{3}}{{U}} paid");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(hand(&runner, P1).contains(&theirs), "bounced");
    assert_eq!(zone(&runner, energize), Zone::Exile);
    assert_eq!(
        kess_option(
            &current_casting_variant_choice_options(runner.state(), P0, open_communications),
            kess
        ),
        1,
        "the beam me up cast did not use Kess's slot"
    );
}

/// R8 (CR 101.2 + CR 611.3a): Marooned's host is not a beam me up return
/// choice, whoever controls Marooned; unattached, it is. Familiar's Ruse's
/// return-a-creature cost is not beam me up, so it may still return the host.
#[test]
fn marooned_host_is_not_a_beam_me_up_choice() {
    struct MaroonedBoard {
        runner: GameRunner,
        card: ObjectId,
        a: ObjectId,
        b: ObjectId,
    }
    fn stage(aura_controller: PlayerId, attached: bool) -> MaroonedBoard {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        let card = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
        let a = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let b = sc.add_creature(P0, "Savannah Lions", 2, 1).id();
        let aura = sc.add_real_card(aura_controller, "Marooned", Zone::Graveyard, db);
        sc.add_card_to_library_top(P0, "Library Card");
        sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
        let mut runner = sc.build();
        place_unattached_on_battlefield(&mut runner, aura);
        if attached {
            attach(&mut runner, aura, a);
        }
        MaroonedBoard { runner, card, a, b }
    }

    // An opponent's Marooned on A: only B can be returned.
    let MaroonedBoard {
        mut runner,
        card,
        a,
        b,
    } = stage(P1, true);
    let record = cast_with(&mut runner, card, CastIntent::returning(b));
    assert_eq!(
        record.return_choices,
        Some(vec![b]),
        "Marooned's host is excluded"
    );
    assert_eq!(zone(&runner, a), Zone::Battlefield);

    // Paired positive: unattached Marooned names no host.
    let MaroonedBoard {
        mut runner,
        card,
        a,
        b,
    } = stage(P1, false);
    let record = cast_with(&mut runner, card, CastIntent::returning(a));
    let choices = set(&record.return_choices.expect("a return prompt"));
    assert!(choices.contains(&a) && choices.contains(&b), "{choices:?}");

    // Multi-authority: P0's own Marooned still blocks its host.
    let MaroonedBoard {
        mut runner,
        card,
        b,
        ..
    } = stage(P0, true);
    let record = cast_with(&mut runner, card, CastIntent::returning(b));
    assert_eq!(
        record.return_choices,
        Some(vec![b]),
        "own Marooned blocks too"
    );

    // Scope hostile: Familiar's Ruse's return cost may return Marooned's host.
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let a = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.add_creature(P0, "Savannah Lions", 2, 1);
    let aura = sc.add_real_card(P1, "Marooned", Zone::Graveyard, db);
    let open_communications = sc.add_real_card(P0, "Open Communications", Zone::Hand, db);
    let ruse = sc.add_real_card(P0, "Familiar's Ruse", Zone::Hand, db);
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
    let mut runner = sc.build();
    place_unattached_on_battlefield(&mut runner, aura);
    attach(&mut runner, aura, a);
    assert!(
        !can_be_beamed_up(runner.state(), a, None),
        "REACH: A is Marooned's host"
    );
    cast_with(
        &mut runner,
        open_communications,
        CastIntent {
            targets: &[],
            returned: None,
            distribution: None,
            variant: None,
        },
    );
    let spell_target = [TargetRef::Object(open_communications)];
    let record = cast_with(
        &mut runner,
        ruse,
        CastIntent::returning(a).targeting(&spell_target),
    );
    assert!(
        record
            .return_choices
            .expect("Familiar's Ruse's return prompt")
            .contains(&a),
        "Familiar's Ruse may return Marooned's host"
    );
    assert_eq!(zone(&runner, a), Zone::Hand);
}

/// The mana actually spent on `spell` while it is on the stack (CR 601.2h).
fn mana_spent_on(runner: &GameRunner, spell: ObjectId) -> u32 {
    runner
        .state()
        .stack
        .iter()
        .find_map(|entry| match &entry.kind {
            StackEntryKind::Spell {
                actual_mana_spent, ..
            } if entry.id == spell => Some(*actual_mana_spent),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{spell:?} is not a spell on the stack"))
}

fn activate_for_mana(runner: &mut GameRunner, source: ObjectId) {
    runner
        .act(GameAction::ActivateAbility {
            source_id: source,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .unwrap_or_else(|err| panic!("activate {source:?} for mana: {err:?}"));
}

/// Final Frontier in P0's graveyard with Llanowar Elves and one Forest: the
/// Elf's {G} and the Forest's mana pay {1}{G} only if the Elf can tap for mana
/// before it is returned.
fn final_frontier_with_elf_and_forest() -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    let elf = sc.add_real_card(P0, "Llanowar Elves", Zone::Battlefield, db);
    let forest = sc.add_basic_land(P0, ManaColor::Green);
    sc.add_card_to_library_top(P0, "Library Card");
    (sc.build(), card, elf, forest)
}

/// R9 (CR 601.2g + CR 601.2h): mana abilities are activated before costs are
/// paid, so the creature returned for beam me up can first tap for mana. The
/// automatic payment taps the Elf and the Forest, then returns the Elf.
#[test]
fn beam_me_up_returned_elf_taps_for_mana_first_on_auto_payment() {
    let (mut runner, card, elf, forest) = final_frontier_with_elf_and_forest();
    assert!(
        offers_cast_of(&runner, card),
        "REACH: the Elf and the Forest can pay {{1}}{{G}}"
    );

    let record = cast_with(&mut runner, card, CastIntent::returning(elf));
    assert_eq!(record.return_choices, Some(vec![elf]));
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(mana_spent_on(&runner, card), 2, "{{1}}{{G}} was paid");
    assert_eq!(zone(&runner, elf), Zone::Hand, "then the Elf is returned");
    assert!(runner.state().objects[&forest].tapped, "the Forest paid");
    assert_eq!(pool_total(&runner, P0), 0);
}

/// R9 (CR 601.2g + CR 601.2h): with manual payment the selected Elf stays on
/// the battlefield through the mana-ability window, taps for {G} through the
/// public action, and is returned only when the payment commits.
#[test]
fn beam_me_up_returned_elf_stays_through_the_mana_window() {
    let (mut runner, card, elf, forest) = final_frontier_with_elf_and_forest();
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Manual,
        })
        .expect("cast Final Frontier with beam me up");
    let WaitingFor::PayCost {
        kind: PayCostKind::ReturnToHand,
        choices,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the return prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(choices, vec![elf]);
    select(&mut runner, vec![elf]);

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ManaPayment { .. }),
        "the mana window follows the selection: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(
        zone(&runner, elf),
        Zone::Battlefield,
        "the selected Elf stays on the battlefield during the mana window"
    );
    activate_for_mana(&mut runner, elf);
    activate_for_mana(&mut runner, forest);
    assert_eq!(
        pool_total(&runner, P0),
        2,
        "{{G}} from the Elf, one from the Forest"
    );
    runner
        .act(GameAction::PassPriority)
        .expect("the payment commits");

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(mana_spent_on(&runner, card), 2);
    assert_eq!(
        zone(&runner, elf),
        Zone::Hand,
        "returned at the payment commit"
    );
    assert_eq!(pool_total(&runner, P0), 0);
}

/// Final Frontier in P0's graveyard with one Forest and Wild Cantor
/// ("Sacrifice this creature: Add one mana of any color") — the only creature
/// and, besides the Forest, the only mana. `extra` stages a second creature
/// that can be returned instead of the Cantor.
fn final_frontier_with_wild_cantor(
    extra: Option<&str>,
) -> (GameRunner, ObjectId, ObjectId, Option<ObjectId>) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    let cantor = sc.add_real_card(P0, "Wild Cantor", Zone::Battlefield, db);
    sc.add_basic_land(P0, ManaColor::Green);
    let extra = extra.map(|name| sc.add_real_card(P0, name, Zone::Battlefield, db));
    sc.add_card_to_library_top(P0, "Library Card");
    (sc.build(), card, cantor, extra)
}

/// R18 (CR 118.3 + CR 601.2g-h): Wild Cantor is the only creature to return
/// and the only way to cover the {1} the Forest can't, so the two costs
/// contend for it. One creature can't both be sacrificed for mana and returned,
/// so no legal action offers the cast.
#[test]
fn beam_me_up_is_not_offered_when_the_only_returnable_creature_must_be_sacrificed_for_mana() {
    let (runner, card, _cantor, _extra) = final_frontier_with_wild_cantor(None);
    assert!(
        !offers_cast_of(&runner, card),
        "Wild Cantor can't pay the sacrifice mana and be the returned creature"
    );
}

/// R18 (CR 118.3 + CR 601.2g-h): a second returnable creature lets the Cantor
/// be sacrificed for the {1}; the returned creature is the other one, so the
/// cast is legal again. The mana probe must reserve the creature the return
/// actually holds, not the only creature on the board.
#[test]
fn beam_me_up_is_offered_when_another_creature_can_be_returned() {
    let (runner, card, cantor, extra) = final_frontier_with_wild_cantor(Some("Grizzly Bears"));
    let bears = extra.expect("the staged second creature");
    assert_ne!(bears, cantor);
    assert!(
        offers_cast_of(&runner, card),
        "the Cantor pays {{1}} and the Bears are returnable"
    );
}

/// R18 reach control (CR 118.3 + CR 601.2h): with the {1} covered by a second
/// Forest, the same Cantor-only board is offered — so the negative above is
/// about the two costs contending for one creature, not about the beam gate.
#[test]
fn beam_me_up_is_offered_when_the_cantor_is_not_needed_for_mana() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    sc.add_real_card(P0, "Wild Cantor", Zone::Battlefield, db);
    sc.add_basic_land(P0, ManaColor::Green);
    sc.add_basic_land(P0, ManaColor::Green);
    sc.add_card_to_library_top(P0, "Library Card");
    let runner = sc.build();

    assert!(
        offers_cast_of(&runner, card),
        "two Forests pay {{1}}{{G}} without sacrificing the returnable Cantor"
    );
}

/// R18 follow-up (CR 118.3 + CR 601.2g-h): the return prompt lists only
/// creatures the cast can still pay for. With one Forest, Wild Cantor must be
/// sacrificed for the {1}, so the prompt offers the Bears alone — and the auto
/// payment still completes by sacrificing the Cantor. The Manual cast walks the
/// same prompt, pays with the Cantor and the Forest, and returns the Bears.
#[test]
fn beam_me_up_return_prompt_offers_only_a_creature_that_leaves_the_mana_payable() {
    // Auto: the prompt is filtered, and the auto payer still finishes the cast.
    let (mut runner, card, cantor, extra) = final_frontier_with_wild_cantor(Some("Grizzly Bears"));
    let bears = extra.expect("the staged second creature");
    assert_ne!(bears, cantor);
    let record = cast_with(&mut runner, card, CastIntent::returning(bears));
    assert_eq!(
        record.return_choices,
        Some(vec![bears]),
        "the Cantor pays the {{1}}, so it can't be the returned creature"
    );
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the auto payment completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(
        zone(&runner, cantor),
        Zone::Graveyard,
        "the auto payment sacrificed the Cantor for mana"
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, card), Zone::Exile, "the beam spell is exiled");
    assert_eq!(zone(&runner, bears), Zone::Hand, "the Bears returned");

    // Manual: same prompt, then the explicit mana payment and commit.
    let (mut runner, card, cantor, extra) = final_frontier_with_wild_cantor(Some("Grizzly Bears"));
    let bears = extra.expect("the staged second creature");
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Manual,
        })
        .expect("cast Final Frontier with beam me up");
    let WaitingFor::PayCost {
        kind: PayCostKind::ReturnToHand,
        choices,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the return prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        choices,
        vec![bears],
        "Manual: the Cantor pays the {{1}}, so it can't be the returned creature"
    );
    select(&mut runner, vec![bears]);
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ManaPayment { .. }),
        "the mana window follows the return selection: {:?}",
        runner.state().waiting_for
    );
    // CR 601.2g: the Cantor is sacrificed for mana before the return is paid;
    // the Forest covers the {G}.
    activate_for_mana(&mut runner, cantor);
    runner
        .act(GameAction::ChooseManaColor {
            choice: ManaChoice::SingleColor(ManaType::Green),
            count: 1,
        })
        .expect("Wild Cantor adds {G}");
    assert_eq!(zone(&runner, cantor), Zone::Graveyard, "the Cantor paid");
    let forest = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .find(|id| {
            runner.state().objects[id]
                .card_types
                .core_types
                .contains(&CoreType::Land)
        })
        .expect("the staged Forest");
    activate_for_mana(&mut runner, forest);
    runner
        .act(GameAction::PassPriority)
        .expect("the payment commits");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(zone(&runner, bears), Zone::Hand, "returned at the commit");
    assert_eq!(pool_total(&runner, P0), 0, "the mana was spent");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, card), Zone::Exile, "the beam spell is exiled");

    // Control (CR 118.3): with two Forests the {1} is covered without the
    // Cantor, so the only creature is still a legal return choice.
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    let cantor = sc.add_real_card(P0, "Wild Cantor", Zone::Battlefield, db);
    sc.add_basic_land(P0, ManaColor::Green);
    sc.add_basic_land(P0, ManaColor::Green);
    sc.add_card_to_library_top(P0, "Library Card");
    let mut runner = sc.build();
    assert!(offers_cast_of(&runner, card), "REACH: the cast is offered");
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Final Frontier with beam me up");
    let WaitingFor::PayCost {
        kind: PayCostKind::ReturnToHand,
        choices,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the return prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert!(
        choices.contains(&cantor),
        "two Forests leave the Cantor returnable: {choices:?}"
    );
}

/// Scotty (grants beam me up at the spell's own mana cost) with Final Showdown
/// ({W}, Spree) in the graveyard, one Plains and Wild Cantor. `extra_creature`
/// stages a Grizzly Bears, `extra_land` a second Plains.
fn scotty_spree_board(extra_creature: bool, extra_land: bool) -> (GameRunner, ObjectId) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Showdown", db);
    sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
    sc.add_real_card(P0, "Wild Cantor", Zone::Battlefield, db);
    sc.add_basic_land(P0, ManaColor::White);
    if extra_creature {
        sc.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db);
    }
    if extra_land {
        sc.add_basic_land(P0, ManaColor::White);
    }
    sc.add_card_to_library_top(P0, "Library Card");
    let mut runner = sc.build();
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    (runner, card)
}

/// R19 (CR 118.3 + CR 601.2g-h): a Spree mode's additional cost is part of the
/// total the beam me up mana must cover, so the return creature is held against
/// it exactly as the non-modal path holds it. Scotty can't be beamed up, so with
/// Wild Cantor the only returnable creature and — beside one Plains — the only
/// way to cover the mode's {1}, the two costs contend for it: no mode is
/// affordable and the cast is not offered.
#[test]
fn beam_me_up_spree_mode_is_not_offered_when_the_cantor_must_pay_for_it() {
    let (runner, card) = scotty_spree_board(false, false);
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), card),
        Some(cost(0, &[ManaCostShard::White])),
        "REACH: the beam me up cost is Final Showdown's own {{W}}"
    );
    assert!(
        !offers_cast_of(&runner, card),
        "Wild Cantor can't pay the +{{1}} and be the returned creature"
    );
}

/// R19 (CR 118.3 + CR 601.2g-h): an independent creature or land breaks the
/// contention — the Cantor pays the {1} while the Bears are returned, or the
/// second Plains pays it while the Cantor is returned — so the Spree cast is
/// offered.
#[test]
fn beam_me_up_spree_mode_is_offered_when_another_creature_or_land_pays() {
    for (extra_creature, extra_land) in [(true, false), (false, true)] {
        let (runner, card) = scotty_spree_board(extra_creature, extra_land);
        assert!(
            offers_cast_of(&runner, card),
            "extra_creature={extra_creature}, extra_land={extra_land}: the +{{1}} is covered"
        );
    }
}

/// Scotty, Final Showdown in the graveyard, a 0/3 synthetic mana creature
/// carrying Tinder Wall's printed "Sacrifice this creature: Add {R}{R}." and
/// four untapped Plains. `extra_creature` stages a Grizzly Bears as a second
/// returnable creature. The cheap Spree modes cost {W}+{1}, the expensive one
/// {W}+{3}{W}{W} = six mana, payable only by sacrificing the mana creature for
/// {R}{R} — which the return leg would hold.
///
/// SYNTHETIC: the mana creature is a 0/3 stand-in for Tinder Wall's printed
/// sacrifice ability, not the printed card.
fn scotty_showdown_board(
    extra_creature: bool,
) -> (GameRunner, ObjectId, ObjectId, Option<ObjectId>) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Showdown", db);
    sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
    let tinder = sc
        .add_creature_from_oracle(
            P0,
            "Synthetic Tinder Wall stand-in",
            0,
            3,
            "Sacrifice this creature: Add {R}{R}.",
        )
        .id();
    for _ in 0..4 {
        sc.add_basic_land(P0, ManaColor::White);
    }
    let extra =
        extra_creature.then(|| sc.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db));
    sc.add_card_to_library_top(P0, "Library Card");
    let mut runner = sc.build();
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    (runner, card, tinder, extra)
}

/// Final Showdown's +{3}{W}{W} Spree mode.
const DESTROY_ALL_MODE: usize = 2;

/// The mode selections offered at a `ModeChoice`, from candidate generation
/// (`candidate_actions`, unfiltered) or the exact legal-action list.
fn mode_selections(runner: &GameRunner, validated: bool) -> Vec<Vec<usize>> {
    let actions: Vec<GameAction> = if validated {
        legal_actions(runner.state())
    } else {
        candidate_actions(runner.state())
            .into_iter()
            .map(|candidate| candidate.action)
            .collect()
    };
    actions
        .into_iter()
        .filter_map(|action| match action {
            GameAction::SelectModes { indices } => Some(indices),
            _ => None,
        })
        .collect()
}

fn begin_showdown_cast(runner: &mut GameRunner, card: ObjectId) {
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Final Showdown with beam me up");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ModeChoice { .. }),
        "expected the mode choice, got {:?}",
        runner.state().waiting_for
    );
}

/// Answer the beam return prompt with `returned` and commit the auto payment.
fn finish_beam_return(runner: &mut GameRunner, returned: ObjectId) {
    let WaitingFor::PayCost {
        kind: PayCostKind::ReturnToHand,
        choices,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the return prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert!(
        choices.contains(&returned),
        "{returned:?} is not a return choice: {choices:?}"
    );
    select(runner, vec![returned]);
    for _ in 0..8 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("the payment commits");
            }
            WaitingFor::Priority { .. } => return,
            other => panic!("unexpected prompt after the return: {other:?}"),
        }
    }
    panic!("the cast never reached priority");
}

/// R20 (CR 118.3 + CR 601.2g-h + CR 702.172a): the Spree mode's additional
/// cost is part of the total the beam me up mana must cover, so the same return
/// creature the cast offer reserves is held against the selection. The
/// synthetic mana creature is the only returnable creature and the only way to
/// reach six mana, so the +{3}{W}{W} mode is neither generated nor accepted,
/// while the cheap +{1} modes stay selectable and castable.
#[test]
fn beam_me_up_spree_expensive_mode_is_rejected_when_the_return_creature_must_pay_for_it() {
    let (mut runner, card, tinder, extra) = scotty_showdown_board(false);
    assert!(extra.is_none());
    assert!(
        offers_cast_of(&runner, card),
        "REACH: the cheap Spree modes are affordable"
    );
    begin_showdown_cast(&mut runner, card);

    for validated in [false, true] {
        let offered = mode_selections(&runner, validated);
        assert!(
            offered.iter().any(|indices| indices == &[0]),
            "validated={validated}: the cheap mode stays selectable: {offered:?}"
        );
        assert!(
            offered.iter().any(|indices| indices == &[1]),
            "validated={validated}: the second cheap mode stays selectable: {offered:?}"
        );
        assert!(
            offered
                .iter()
                .all(|indices| !indices.contains(&DESTROY_ALL_MODE)),
            "validated={validated}: the +{{3}}{{W}}{{W}} mode needs the synthetic stand-in's own sacrifice: {offered:?}"
        );
    }

    // Dispatch rejects the unpayable mode before the selection advances; the
    // pre-fix path only failed while building the return-cost prompt for the
    // already-locked six-mana total.
    match runner.act(GameAction::SelectModes {
        indices: vec![DESTROY_ALL_MODE],
    }) {
        Err(EngineError::InvalidAction(_)) => {}
        other => panic!("expected the mode rejection, got {other:?}"),
    }
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ModeChoice { .. }),
        "the selection is rejected before advancing: {:?}",
        runner.state().waiting_for
    );

    // A cheap mode still completes, returning the synthetic stand-in.
    runner
        .act(GameAction::SelectModes { indices: vec![0] })
        .expect("the cheap mode is accepted");
    finish_beam_return(&mut runner, tinder);
    assert_eq!(mana_spent_on(&runner, card), 2, "{{W}} plus the +{{1}}");
    assert_eq!(
        zone(&runner, tinder),
        Zone::Hand,
        "Synthetic Tinder Wall stand-in returned"
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, card), Zone::Exile, "the beam spell is exiled");
}

/// R20 (CR 118.3 + CR 601.2g-h + CR 702.172a): with a second returnable
/// creature the expensive mode is selectable — the Bears are returned while
/// the synthetic mana creature is sacrificed for {R}{R} — and the cast
/// completes.
#[test]
fn beam_me_up_spree_expensive_mode_is_selectable_when_another_creature_can_be_returned() {
    let (mut runner, card, tinder, extra) = scotty_showdown_board(true);
    let bears = extra.expect("the staged second creature");
    assert!(offers_cast_of(&runner, card), "REACH: the cast is offered");
    begin_showdown_cast(&mut runner, card);
    assert!(
        mode_selections(&runner, false)
            .iter()
            .any(|indices| indices == &[DESTROY_ALL_MODE]),
        "the +{{3}}{{W}}{{W}} mode is offered: {:?}",
        mode_selections(&runner, false)
    );

    runner
        .act(GameAction::SelectModes {
            indices: vec![DESTROY_ALL_MODE],
        })
        .expect("the expensive mode is accepted");

    // The return prompt holds the synthetic mana creature against the six
    // mana: only the Bears leave the payment payable.
    let WaitingFor::PayCost {
        kind: PayCostKind::ReturnToHand,
        choices,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the return prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(
        choices,
        vec![bears],
        "Synthetic Tinder Wall stand-in pays the six mana, so it can't be the returned creature"
    );
    finish_beam_return(&mut runner, bears);
    assert_eq!(mana_spent_on(&runner, card), 6, "{{W}} + {{3}}{{W}}{{W}}");
    assert_eq!(
        zone(&runner, tinder),
        Zone::Graveyard,
        "Synthetic Tinder Wall stand-in was sacrificed for {{R}}{{R}}"
    );
    assert_eq!(zone(&runner, bears), Zone::Hand, "the Bears were returned");

    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, card), Zone::Exile, "the beam spell is exiled");
}

/// CR 601.2f + CR 702.172a: a Spree mode's additional cost joins the
/// announcement-time base BEFORE the reductions, exactly as the cast lock
/// prices it. Goblin Electromancer's {1} reduction covers the +{1} mode, so
/// with Scotty, one Plains and no other mana the cast is offered and the {W}
/// total is paid while the Electromancer is returned.
#[test]
fn beam_me_up_spree_mode_surcharge_is_reduced_before_reservation() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Showdown", db);
    sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
    let electromancer = sc.add_real_card(P0, "Goblin Electromancer", Zone::Battlefield, db);
    let plains = sc.add_basic_land(P0, ManaColor::White);
    sc.add_card_to_library_top(P0, "Library Card");
    let mut runner = sc.build();
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());

    assert!(
        offers_cast_of(&runner, card),
        "REACH: {{W}} + {{1}} minus the Electromancer's {{1}} is one Plains"
    );

    begin_showdown_cast(&mut runner, card);
    assert!(
        mode_selections(&runner, true)
            .iter()
            .any(|indices| indices == &[0]),
        "the +{{1}} mode is accepted: {:?}",
        mode_selections(&runner, true)
    );
    runner
        .act(GameAction::SelectModes { indices: vec![0] })
        .expect("the +{1} mode is accepted");

    finish_beam_return(&mut runner, electromancer);
    assert_eq!(mana_spent_on(&runner, card), 1, "{{W}} after the reduction");
    assert_eq!(pool_total(&runner, P0), 0, "the mana was spent");
    assert_eq!(
        zone(&runner, electromancer),
        Zone::Hand,
        "the Electromancer pays for the cast by returning"
    );
    assert_eq!(
        zone(&runner, plains),
        Zone::Battlefield,
        "the Plains paid the {{W}}"
    );

    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, card), Zone::Exile, "the beam spell is exiled");
}

/// R10 (CR 601.2f + CR 601.2g + CR 601.2h): the total cost is locked in with
/// Goblin Electromancer's reduction while the Electromancer chosen for the
/// return is still on the battlefield; it leaves only when the locked {1}{U}
/// is paid, so two Islands pay {2}{U} minus {1}.
///
/// Only the zone assertion in the mana window discriminates the ordering. The
/// cost and mana assertions also held when the return was paid at selection:
/// the total was already computed while the Electromancer was on the
/// battlefield, and the lock kept it because no cost modifier remained to
/// recompute it.
#[test]
fn beam_me_up_returned_electromancer_keeps_its_cost_reduction() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
    let electromancer = sc.add_real_card(P0, "Goblin Electromancer", Zone::Battlefield, db);
    let islands = [
        sc.add_basic_land(P0, ManaColor::Blue),
        sc.add_basic_land(P0, ManaColor::Blue),
    ];
    let top = sc.add_card_to_library_top(P0, "Library Card");
    let mut runner = sc.build();
    assert!(
        offers_cast_of(&runner, card),
        "REACH: the reduced {{1}}{{U}} is payable with two Islands"
    );

    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Manual,
        })
        .expect("cast Open Communications with beam me up");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::PayCost {
                kind: PayCostKind::ReturnToHand,
                ..
            }
        ),
        "expected the return prompt, got {:?}",
        runner.state().waiting_for
    );
    select(&mut runner, vec![electromancer]);

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ManaPayment { .. }),
        "the mana window follows the selection: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(
        zone(&runner, electromancer),
        Zone::Battlefield,
        "the Electromancer stays until the locked total is paid"
    );
    assert_eq!(
        runner.state().pending_cast.as_ref().map(|p| p.cost.clone()),
        Some(cost(1, &[ManaCostShard::Blue])),
        "the locked total keeps the Electromancer's {{1}} reduction"
    );
    for island in islands {
        activate_for_mana(&mut runner, island);
    }
    runner
        .act(GameAction::PassPriority)
        .expect("the payment commits");

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(mana_spent_on(&runner, card), 2, "{{2}}{{U}} minus {{1}}");
    assert_eq!(
        zone(&runner, electromancer),
        Zone::Hand,
        "returned at the commit"
    );

    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        set(&hand(&runner, P0)),
        set(&[electromancer, top]),
        "the Electromancer returned, one card drawn"
    );
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// R11 (CR 601.2g + CR 601.2h): the class — Familiar's Ruse's printed
/// "return a creature you control" additional cost also waits for the mana
/// window, so Birds of Paradise taps for {U} before it is returned.
#[test]
fn familiars_ruse_returned_birds_taps_for_mana_first() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let open_communications = sc.add_real_card(P0, "Open Communications", Zone::Hand, db);
    let ruse = sc.add_real_card(P0, "Familiar's Ruse", Zone::Hand, db);
    let birds = sc.add_real_card(P0, "Birds of Paradise", Zone::Battlefield, db);
    let island = sc.add_basic_land(P0, ManaColor::Blue);
    let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 1));
    let mut runner = sc.build();

    cast_with(
        &mut runner,
        open_communications,
        CastIntent {
            targets: &[],
            returned: None,
            distribution: None,
            variant: None,
        },
    );
    assert_eq!(pool_total(&runner, P0), 0, "REACH: the pool paid the {{U}}");

    let spell_target = [TargetRef::Object(open_communications)];
    let record = cast_with(
        &mut runner,
        ruse,
        CastIntent::returning(birds).targeting(&spell_target),
    );
    assert_eq!(
        record.return_choices.as_deref().map(set),
        Some(set(&[birds, bears]))
    );
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(mana_spent_on(&runner, ruse), 2, "{{U}}{{U}} was paid");
    assert!(runner.state().objects[&island].tapped, "the Island paid");
    assert_eq!(zone(&runner, birds), Zone::Hand, "then the Birds returned");
    assert_eq!(zone(&runner, bears), Zone::Battlefield);

    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        zone(&runner, open_communications),
        Zone::Graveyard,
        "countered"
    );
}

/// R12 (CR 601.2g + CR 601.2h): cancelling the cast in the mana window,
/// before the total is paid, leaves the selected Elf on the battlefield and
/// the card in the graveyard; nothing was returned.
#[test]
fn beam_me_up_cancelled_in_the_mana_window_returns_nothing() {
    let (mut runner, card, elf, _forest) = final_frontier_with_elf_and_forest();
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Manual,
        })
        .expect("cast Final Frontier with beam me up");
    select(&mut runner, vec![elf]);
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::ManaPayment { .. }),
        "REACH: the mana window is open: {:?}",
        runner.state().waiting_for
    );
    activate_for_mana(&mut runner, elf);

    runner
        .act(GameAction::CancelCast)
        .expect("the cast can be cancelled before payment");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "{:?}",
        runner.state().waiting_for
    );
    assert!(runner.state().stack.is_empty());
    assert_eq!(
        zone(&runner, elf),
        Zone::Battlefield,
        "nothing was returned"
    );
    assert_eq!(zone(&runner, card), Zone::Graveyard);
}

/// R13 (CR 601.2h + CR 903.9b + CR 616.1): the deferred return still meets
/// replacement effects when it is paid. A commander returned for beam me up
/// offers its owner the command zone; the cast completes after the choice.
#[test]
fn beam_me_up_returned_commander_offers_the_command_zone_at_the_commit() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    // SYNTHETIC commander stand-in: textless 2/2, not a printed card.
    let commander = sc.add_creature(P0, "Synthetic commander", 2, 2).id();
    sc.with_commander(commander);
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Green, 2));
    let mut runner = sc.build();
    runner.state_mut().format_config.command_zone = true;
    // Fixture: the commander starts on the battlefield (it was cast earlier).
    engine::game::zones::move_to_zone(
        runner.state_mut(),
        commander,
        Zone::Battlefield,
        &mut Vec::new(),
    );
    let commander = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .find(|id| runner.state().objects[id].is_commander)
        .expect("REACH: the commander is on the battlefield");

    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Final Frontier with beam me up");
    select(&mut runner, vec![commander]);

    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ),
        "the commander's return offers CR 903.9b: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(pool_total(&runner, P0), 0, "the mana was paid first");
    assert_eq!(
        zone(&runner, commander),
        Zone::Battlefield,
        "the return stays proposed until the choice"
    );
    runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .expect("accept the command zone");

    assert_eq!(zone(&runner, commander), Zone::Command);
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes after the choice: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(mana_spent_on(&runner, card), 2);
}

/// Tap `artifact` for improvise through the live mana window's public action.
fn improvise_with(runner: &mut GameRunner, artifact: ObjectId) {
    let action = legal_actions(runner.state())
        .into_iter()
        .find(|action| {
            matches!(action, GameAction::TapForConvoke { object_id, .. } if *object_id == artifact)
        })
        .unwrap_or_else(|| panic!("{artifact:?} is not offered for improvise"));
    runner
        .act(action)
        .unwrap_or_else(|err| panic!("improvise with {artifact:?}: {err:?}"));
}

/// R14 (CR 601.2g + CR 702.126a): the kept return does not change how the
/// mana window opens. Inspiring Statuary gives Final Frontier improvise, so
/// the window offers the Statuary's tap for {1} and the Forest pays {G}; the
/// Bears return at the commit.
#[test]
fn beam_me_up_mana_window_keeps_a_granted_improvise() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    let statuary = sc.add_real_card(P0, "Inspiring Statuary", Zone::Battlefield, db);
    let forest = sc.add_basic_land(P0, ManaColor::Green);
    let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.add_card_to_library_top(P0, "Library Card");
    let mut runner = sc.build();
    assert!(
        offers_cast_of(&runner, card),
        "REACH: improvise pays the {{1}}"
    );

    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Final Frontier with beam me up");
    select(&mut runner, vec![bears]);
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ManaPayment {
                convoke_mode: Some(ConvokeMode::Improvise),
                ..
            }
        ),
        "the mana window carries the granted improvise: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(zone(&runner, bears), Zone::Battlefield);
    improvise_with(&mut runner, statuary);
    activate_for_mana(&mut runner, forest);
    runner
        .act(GameAction::PassPriority)
        .expect("the payment commits");

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(zone(&runner, card), Zone::Stack);
    assert!(
        runner.state().objects[&statuary].tapped,
        "improvise paid {{1}}"
    );
    assert!(
        runner.state().objects[&forest].tapped,
        "the Forest paid {{G}}"
    );
    assert_eq!(zone(&runner, bears), Zone::Hand, "returned at the commit");
}

/// R15 (CR 601.2g + CR 702.126a): the same mana window for a kept sacrifice.
/// Tinker's sacrificed artifact can first be tapped for improvise: two
/// Inspiring Statuaries pay {2}, an Island pays {U}, then one Statuary is
/// sacrificed.
#[test]
fn tinker_sacrificed_artifact_can_improvise_first() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let tinker = sc.add_real_card(P0, "Tinker", Zone::Hand, db);
    let kept = sc.add_real_card(P0, "Inspiring Statuary", Zone::Battlefield, db);
    let sacrificed = sc.add_real_card(P0, "Inspiring Statuary", Zone::Battlefield, db);
    let island = sc.add_basic_land(P0, ManaColor::Blue);
    let mut runner = sc.build();

    let card_id = runner.state().objects[&tinker].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: tinker,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Tinker");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::PayCost {
                kind: PayCostKind::Sacrifice,
                ..
            }
        ),
        "expected the sacrifice prompt, got {:?}",
        runner.state().waiting_for
    );
    select(&mut runner, vec![sacrificed]);
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ManaPayment {
                convoke_mode: Some(ConvokeMode::Improvise),
                ..
            }
        ),
        "the mana window carries the granted improvise: {:?}",
        runner.state().waiting_for
    );
    improvise_with(&mut runner, kept);
    improvise_with(&mut runner, sacrificed);
    activate_for_mana(&mut runner, island);
    runner
        .act(GameAction::PassPriority)
        .expect("the payment commits");

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the cast completes: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(zone(&runner, tinker), Zone::Stack);
    assert!(runner.state().objects[&kept].tapped);
    assert!(runner.state().objects[&island].tapped);
    assert_eq!(
        zone(&runner, sacrificed),
        Zone::Graveyard,
        "tapped for improvise, then sacrificed"
    );
}

/// Final Frontier in P0's graveyard with Grizzly Bears to return, a Forest, a
/// printed Lotus Petal on the battlefield, and (when `second_land`) an
/// Island.
fn final_frontier_with_lotus_petal(
    second_land: bool,
) -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Final Frontier", db);
    let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.add_basic_land(P0, ManaColor::Green);
    if second_land {
        sc.add_basic_land(P0, ManaColor::Blue);
    }
    let lotus_petal = sc.add_real_card(P0, "Lotus Petal", Zone::Battlefield, db);
    sc.add_card_to_library_top(P0, "Library Card");
    (sc.build(), card, bears, lotus_petal)
}

/// Cast `card` with beam me up under `AutoExceptSacrificialMana`, returning
/// `returned`.
fn cast_sparing_sacrificial_mana(runner: &mut GameRunner, card: ObjectId, returned: ObjectId) {
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::AutoExceptSacrificialMana,
        })
        .expect("cast Final Frontier with beam me up");
    select(runner, vec![returned]);
}

/// R16 (CR 601.2g + CR 601.2h): a kept return keeps the caster's sacrificial
/// mana preference. The Forest and the Island pay {1}{G}, the Lotus Petal is
/// not sacrificed, and the Bears return at the commit.
#[test]
fn beam_me_up_sparing_sacrificial_mana_taps_only_the_lands() {
    let (mut runner, card, bears, lotus_petal) = final_frontier_with_lotus_petal(true);
    cast_sparing_sacrificial_mana(&mut runner, card, bears);

    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { .. }),
        "the lands pay without a prompt: {:?}",
        runner.state().waiting_for
    );
    assert_eq!(zone(&runner, card), Zone::Stack);
    let lands: Vec<ObjectId> = runner
        .state()
        .battlefield
        .iter()
        .copied()
        .filter(|id| {
            runner.state().objects[id]
                .card_types
                .core_types
                .contains(&CoreType::Land)
        })
        .collect();
    assert_eq!(lands.len(), 2, "REACH: the Forest and the Island");
    assert!(
        lands.iter().all(|id| runner.state().objects[id].tapped),
        "both lands paid"
    );
    assert_eq!(
        zone(&runner, lotus_petal),
        Zone::Battlefield,
        "the Lotus Petal is spared"
    );
    assert!(!runner.state().objects[&lotus_petal].tapped);
    assert_eq!(zone(&runner, bears), Zone::Hand, "returned at the commit");
}

/// R17 (CR 601.2g): when only the Lotus Petal can cover the shortfall, the
/// cast asks for the sacrificial source, and the creature kept for the
/// return is still on the battlefield. Final Frontier's beam me up cost is
/// {1}{G}; the lone Forest pays only the {G}, and the Lotus Petal — one mana
/// of any color, like a Treasure — is offered for the {1}.
#[test]
fn beam_me_up_sparing_sacrificial_mana_offers_the_lotus_petal_for_the_shortfall() {
    let (mut runner, card, bears, lotus_petal) = final_frontier_with_lotus_petal(false);
    cast_sparing_sacrificial_mana(&mut runner, card, bears);

    let WaitingFor::ManaSourceSelection {
        player, options, ..
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected the sacrificial source prompt, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0);
    assert!(
        options
            .iter()
            .any(|option| option.source.object_id == lotus_petal),
        "the Lotus Petal is offered: {options:?}"
    );
    assert_eq!(
        zone(&runner, bears),
        Zone::Battlefield,
        "the kept creature has not been returned yet"
    );
    assert_eq!(zone(&runner, lotus_petal), Zone::Battlefield);
}

// ---------------------------------------------------------------------------
// Scotty, Miracle Worker: a granted beam me up (CR 613.1f grant of a keyword to
// graveyard cards, CR 113.6b), gated to your main phase (CR 505.1 + CR 109.5),
// at the spell's own mana cost (CR 118.9), only for instants and sorceries, and
// never returning Scotty itself ("Scotty can't be beamed up to cast a spell this
// way"; CR 101.2). Beam me up is an alternative cost (CR 118.9 + CR 601.2h);
// its "can't be beamed up" prohibition is CR 101.2 + CR 611.3a.
// ---------------------------------------------------------------------------

struct ScottyBoard {
    runner: GameRunner,
    scotty: ObjectId,
    bears: Option<ObjectId>,
    sorcery: ObjectId,
    instant: ObjectId,
    creature_card: ObjectId,
}

/// P0 controls Scotty (full Oracle text through the production parser) and,
/// when `with_bears`, Grizzly Bears. P0's graveyard holds Divination ({2}{U}
/// sorcery), Quick Study ({2}{U} instant) and a Grizzly Bears creature card
/// ({1}{G}) — none with a printed beam me up. P0 has `blue` blue mana and two
/// green.
fn scotty_board(phase: Phase, with_bears: bool, blue: usize) -> ScottyBoard {
    let mut sc = GameScenario::new();
    sc.at_phase(phase);
    let db = shared_card_db().expect("the integration card database");
    let scotty = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
    let bears = with_bears.then(|| sc.add_creature(P0, "Grizzly Bears", 2, 2).id());
    let sorcery = sorcery_in_graveyard(&mut sc, P0, "Divination", db);
    let instant = sc.add_real_card(P0, "Quick Study", Zone::Graveyard, db);
    let creature_card = sc
        .add_creature_to_graveyard(P0, "Grizzly Bears", 2, 2)
        .with_mana_cost(cost(1, &[ManaCostShard::Green]))
        .id();
    sc.add_card_to_library_top(P0, "Library Card A");
    sc.add_card_to_library_top(P0, "Library Card B");
    let mut pool = mana(ManaType::Blue, blue);
    pool.extend(mana(ManaType::Green, 2));
    sc.with_mana_pool(P0, pool);
    let mut runner = sc.build();
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    ScottyBoard {
        runner,
        scotty,
        bears,
        sorcery,
        instant,
        creature_card,
    }
}

/// S1 (CR 118.9 + CR 601.2h + CR 400.3): during your main phase a graveyard
/// sorcery is cast for its own mana cost by returning another creature; Scotty
/// is not a return choice, and the spell is exiled after it resolves.
#[test]
fn scotty_casts_a_graveyard_sorcery_for_its_mana_cost_returning_another_creature() {
    let ScottyBoard {
        mut runner,
        scotty,
        bears,
        sorcery,
        ..
    } = scotty_board(Phase::PreCombatMain, true, 3);
    let bears = bears.unwrap();
    let scotty_ref = ObjectIncarnationRef::of(scotty, runner.state().objects[&scotty].incarnation);
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), sorcery),
        Some(cost(2, &[ManaCostShard::Blue])),
        "the beam me up cost is the spell's own mana cost"
    );
    assert_eq!(
        beam_me_up_granted_by(runner.state(), sorcery),
        Some(scotty_ref),
        "the grant is Scotty's"
    );
    assert!(offers_cast_of(&runner, sorcery), "Divination is offered");

    let record = cast_with(&mut runner, sorcery, CastIntent::returning(bears));
    assert_eq!(
        record.return_choices,
        Some(vec![bears]),
        "Scotty can't be beamed up to cast a spell this way"
    );
    assert_eq!(zone(&runner, bears), Zone::Hand, "Bears returned");
    assert_eq!(zone(&runner, scotty), Zone::Battlefield, "Scotty stays");
    assert_eq!(
        pool_total(&runner, P0),
        2,
        "exactly {{2}}{{U}} paid: three blue gone, two green left"
    );

    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(hand(&runner, P0).len(), 3, "Bears plus two drawn cards");
    assert_eq!(zone(&runner, sorcery), Zone::Exile, "then exile that spell");
}

fn scotty_divination_board(
    mut scenario: GameScenario,
    holder: PlayerId,
) -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    scenario.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let scotty = scenario.add_real_card(holder, SCOTTY, Zone::Battlefield, db);
    let bears = scenario.add_real_card(holder, "Grizzly Bears", Zone::Battlefield, db);
    let divination = sorcery_in_graveyard(&mut scenario, holder, "Divination", db);
    scenario.add_card_to_library_top(holder, "Library Card A");
    scenario.add_card_to_library_top(holder, "Library Card B");
    scenario.with_mana_pool(holder, mana(ManaType::Blue, 3));
    let mut runner = scenario.build();
    set_main_phase_window(&mut runner, P0);
    let state = runner.state_mut();
    state.layers_dirty.mark_full();
    evaluate_layers(state);
    (runner, scotty, bears, divination)
}

/// CR 505.1 + CR 805.4a + CR 805.5a: P1 can use the main-phase graveyard
/// grant and cast on the team's turn even when P0 represents the active team.
#[test]
fn scotty_teammate_grants_beam_me_up_on_the_shared_team_turn() {
    let scenario = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
    let (mut runner, scotty, bears, divination) = scotty_divination_board(scenario, P1);
    let state = runner.state();
    assert_eq!(state.active_player, P0);
    assert!(matches!(
        state.waiting_for,
        WaitingFor::Priority { player: P0 }
    ));
    let grant = state.objects[&scotty]
        .base_static_definitions
        .iter()
        .find(|def| {
            def.modifications.iter().any(|modification| {
                matches!(
                    modification,
                    ContinuousModification::AddKeyword {
                        keyword: Keyword::BeamMeUp(_)
                    }
                )
            })
        })
        .expect("Scotty's beam me up grant definition");
    assert_eq!(
        grant.condition,
        Some(StaticCondition::PhaseOnActiveTurn {
            phases: vec![Phase::PreCombatMain, Phase::PostCombatMain],
        }),
        "REACH: the committed fixture carries the phase-form team-aware lowering"
    );
    let scotty_ref = ObjectIncarnationRef::of(scotty, state.objects[&scotty].incarnation);
    assert_eq!(
        effective_beam_me_up_cost(state, divination),
        Some(cost(2, &[ManaCostShard::Blue]))
    );
    assert_eq!(beam_me_up_granted_by(state, divination), Some(scotty_ref));

    let card_id = state.objects[&divination].card_id;
    apply(
        runner.state_mut(),
        P1,
        GameAction::CastSpell {
            object_id: divination,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        },
    )
    .expect("P1 can cast Divination on the shared team turn");
    assert!(matches!(
        runner.state().waiting_for,
        WaitingFor::PayCost {
            player: P1,
            kind: PayCostKind::ReturnToHand,
            ..
        }
    ));
    let record = drive_cast(&mut runner, divination, CastIntent::returning(bears));
    assert_eq!(record.return_choices, Some(vec![bears]));
    assert!(hand(&runner, P1).contains(&bears));
    runner.resolve_top();
    assert_settled(&runner);
    assert_eq!(hand(&runner, P1).len(), 3, "Bears plus two drawn cards");
    assert_eq!(zone(&runner, divination), Zone::Exile);
    assert_eq!(zone(&runner, scotty), Zone::Battlefield);
}

#[test]
fn scotty_grant_is_off_on_the_opposing_team_turn() {
    let scenario = GameScenario::new_with_format(FormatConfig::two_headed_giant(), 4, 42);
    let (mut runner, _, _, divination) = scotty_divination_board(scenario, P1);
    assert!(effective_beam_me_up_cost(runner.state(), divination).is_some());

    set_main_phase_window(&mut runner, PlayerId(2));
    let state = runner.state_mut();
    state.layers_dirty.mark_full();
    evaluate_layers(state);
    assert_eq!(effective_beam_me_up_cost(state, divination), None);
    assert_eq!(beam_me_up_granted_by(state, divination), None);

    set_main_phase_window(&mut runner, P0);
    let state = runner.state_mut();
    state.phase = Phase::End;
    state.layers_dirty.mark_full();
    evaluate_layers(state);
    assert_eq!(effective_beam_me_up_cost(state, divination), None);
}

#[test]
fn scotty_grant_stays_player_scoped_in_two_player_and_free_for_all() {
    for (scenario, opponent) in [
        (GameScenario::new(), P1),
        (GameScenario::new_n_player(4, 42), PlayerId(2)),
    ] {
        let (mut runner, _, _, divination) = scotty_divination_board(scenario, P0);
        assert!(offers_cast_of(&runner, divination));

        set_main_phase_window(&mut runner, opponent);
        let state = runner.state_mut();
        state.layers_dirty.mark_full();
        evaluate_layers(state);
        assert_eq!(effective_beam_me_up_cost(state, divination), None);
    }
}

/// S2 (CR 505.1 + CR 109.5): the grant applies only during your main phase —
/// both main phases offer the graveyard instant; your end step and an
/// opponent's main phase do not, and the card then has no beam me up at all.
#[test]
fn scotty_grant_applies_only_during_your_main_phase() {
    for phase in [Phase::PreCombatMain, Phase::PostCombatMain] {
        let board = scotty_board(phase, true, 3);
        assert!(
            offers_cast_of(&board.runner, board.instant),
            "{phase:?}: Quick Study is offered"
        );
    }

    let board = scotty_board(Phase::End, true, 3);
    assert!(
        effective_beam_me_up_cost(board.runner.state(), board.instant).is_none(),
        "no beam me up outside your main phase"
    );
    assert!(
        !offers_cast_of(&board.runner, board.instant),
        "your end step: not offered"
    );

    // An opponent's precombat main phase, P0 holding priority.
    let mut board = scotty_board(Phase::PreCombatMain, true, 3);
    let state = board.runner.state_mut();
    state.active_player = P1;
    state.priority_player = P0;
    state.waiting_for = WaitingFor::Priority { player: P0 };
    state.layers_dirty.mark_full();
    evaluate_layers(state);
    assert!(
        effective_beam_me_up_cost(board.runner.state(), board.instant).is_none(),
        "an opponent's main phase is not your main phase"
    );
    assert!(
        !offers_cast_of(&board.runner, board.instant),
        "an opponent's main phase: not offered"
    );
}

/// S3 (Scotty's reminder text: "Only instant and sorcery spells can be cast
/// this way."; the beam me up keyword entry, Wizards 2026-11-06, is absent from
/// the project rules pin, so no CR number is cited): every card in your
/// graveyard has beam me up, but a creature card can't be cast with it.
#[test]
fn scotty_grant_casts_only_instants_and_sorceries() {
    let board = scotty_board(Phase::PreCombatMain, true, 3);
    assert_eq!(
        effective_beam_me_up_cost(board.runner.state(), board.creature_card),
        Some(cost(1, &[ManaCostShard::Green])),
        "REACH: the creature card has beam me up too"
    );
    assert!(
        !offers_cast_of(&board.runner, board.creature_card),
        "a creature card is not cast with beam me up"
    );
    assert!(
        offers_cast_of(&board.runner, board.sorcery),
        "paired positive: the sorcery is"
    );
}

/// S4 (CR 118.3 + CR 101.2): with Scotty as your only creature the cost can't
/// be paid — Scotty is never the returned creature — so nothing is offered;
/// short on blue mana for the spell's {2}{U}, it is unpayable too.
#[test]
fn scotty_alone_or_short_mana_offers_nothing() {
    let board = scotty_board(Phase::PreCombatMain, false, 3);
    assert!(
        !can_be_beamed_up(
            board.runner.state(),
            board.scotty,
            beam_me_up_granted_by(board.runner.state(), board.sorcery)
        ),
        "Scotty can't be beamed up through its own grant"
    );
    assert!(
        !offers_cast_of(&board.runner, board.sorcery),
        "no other creature"
    );
    assert!(
        !offers_cast_of(&board.runner, board.instant),
        "no other creature"
    );

    // Two green and no blue can't pay {2}{U}.
    let board = scotty_board(Phase::PreCombatMain, true, 0);
    assert!(
        !offers_cast_of(&board.runner, board.sorcery),
        "short of {{2}}{{U}}"
    );
}

/// S5 (CR 101.2 + CR 400.7): Scotty's prohibition is scoped to its own grant.
/// A printed beam me up or another object's grant may return Scotty, and a
/// stale incarnation of the granter binds nothing.
#[test]
fn scotty_prohibition_binds_only_casts_through_scottys_grant() {
    let board = scotty_board(Phase::PreCombatMain, true, 3);
    let state = board.runner.state();
    let scotty_ref =
        ObjectIncarnationRef::of(board.scotty, state.objects[&board.scotty].incarnation);
    assert!(!can_be_beamed_up(state, board.scotty, Some(scotty_ref)));
    assert!(
        can_be_beamed_up(state, board.scotty, None),
        "a printed beam me up may return Scotty"
    );
    assert!(
        can_be_beamed_up(state, board.bears.unwrap(), Some(scotty_ref)),
        "another creature may be returned through Scotty's grant"
    );
    let stale = ObjectIncarnationRef::of(board.scotty, scotty_ref.incarnation + 1);
    assert!(
        can_be_beamed_up(state, board.scotty, Some(stale)),
        "a different incarnation is not the granter"
    );
}

/// S6 (CR 101.2): Marooned's blanket prohibition composes with Scotty's
/// "this way" one: with Marooned on Bears, Scotty excluded and no third
/// creature, nothing is offered; adding Savannah Lions makes it the only
/// return choice.
#[test]
fn scotty_and_marooned_prohibitions_compose() {
    fn stage(with_lions: bool) -> (GameRunner, ObjectId, Option<ObjectId>) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
        let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let lions = with_lions.then(|| sc.add_creature(P0, "Savannah Lions", 2, 1).id());
        let aura = sc.add_real_card(P1, "Marooned", Zone::Graveyard, db);
        let sorcery = sorcery_in_graveyard(&mut sc, P0, "Divination", db);
        sc.add_card_to_library_top(P0, "Library Card A");
        sc.add_card_to_library_top(P0, "Library Card B");
        sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
        let mut runner = sc.build();
        place_unattached_on_battlefield(&mut runner, aura);
        attach(&mut runner, aura, bears);
        (runner, sorcery, lions)
    }

    let (runner, sorcery, _) = stage(false);
    assert!(
        !offers_cast_of(&runner, sorcery),
        "Marooned's host and Scotty are both excluded"
    );

    let (mut runner, sorcery, lions) = stage(true);
    let lions = lions.unwrap();
    let record = cast_with(&mut runner, sorcery, CastIntent::returning(lions));
    assert_eq!(record.return_choices, Some(vec![lions]));
}

/// Remove `id` from the battlefield to its owner's graveyard the way a
/// destroy effect would (CR 400.7: it becomes a new object), then recompute
/// layers so the off-zone grant is re-derived.
fn send_to_graveyard(runner: &mut GameRunner, id: ObjectId) {
    let mut events = Vec::new();
    engine::game::zones::move_to_zone(runner.state_mut(), id, Zone::Graveyard, &mut events);
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
}

/// S7 (CR 400.7 + CR 601.2a-b + CR 601.2g-h + CR 608.2n): the grant is
/// latched at announcement. Scotty leaving the battlefield after Divination is
/// announced via its grant but before the return is moved does not undo the
/// cast: the return is still paid with a creature you control, the spell
/// resolves, and then "exile that spell" applies. The granter leaves through
/// the public route — the return is selected first, then Scotty is sacrificed
/// to Phyrexian Altar's mana ability in the mana-payment window (CR 601.2g),
/// and the payment commit moves Bears (CR 601.2h) — so the test also drives the
/// mana-payment continuation. The latched incarnation is stale, so it binds
/// nothing, and a new Scotty incarnation is not the granter.
#[test]
fn scotty_leaving_before_the_return_is_paid_leaves_the_cast_intact() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let scotty = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
    let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let altar = sc.add_real_card(P0, "Phyrexian Altar", Zone::Battlefield, db);
    let sorcery = sorcery_in_graveyard(&mut sc, P0, "Divination", db);
    let instant = sc.add_real_card(P0, "Quick Study", Zone::Graveyard, db);
    sc.add_card_to_library_top(P0, "Library Card A");
    sc.add_card_to_library_top(P0, "Library Card B");
    let mut pool = mana(ManaType::Blue, 2);
    pool.extend(mana(ManaType::Green, 2));
    sc.with_mana_pool(P0, pool);
    let mut runner = sc.build();
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());

    let scotty_ref = ObjectIncarnationRef::of(scotty, runner.state().objects[&scotty].incarnation);
    let card_id = runner.state().objects[&sorcery].card_id;
    // CR 601.2g: Manual keeps the mana-ability window open even though the
    // pool already covers {2}{U}; Auto would finalize the cast from the pool at
    // the return selection and never reach the Altar.
    runner
        .act(GameAction::CastSpell {
            object_id: sorcery,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Manual,
        })
        .expect("announce the granted beam me up");

    // CR 601.2g-h: the return is selected first; the mana window follows, and
    // the granter pays through Phyrexian Altar — a legal mana ability — before
    // the payment commit moves the selected creature.
    let mut altar_sacrifice_paid = false;
    let mut answered_return = false;
    for _ in 0..16 {
        match runner.state().waiting_for.clone() {
            WaitingFor::ManaPayment { .. } if !altar_sacrifice_paid => {
                assert!(
                    answered_return,
                    "the return is selected before the mana window"
                );
                activate_for_mana(&mut runner, altar);
                select(&mut runner, vec![scotty]);
                runner
                    .act(GameAction::ChooseManaColor {
                        choice: ManaChoice::SingleColor(ManaType::Blue),
                        count: 1,
                    })
                    .expect("Phyrexian Altar adds {U}");
                altar_sacrifice_paid = true;
                assert_eq!(
                    zone(&runner, scotty),
                    Zone::Graveyard,
                    "the granter paid the Altar's sacrifice"
                );
                assert_eq!(
                    zone(&runner, bears),
                    Zone::Battlefield,
                    "the returnable creature is not the sacrifice"
                );
                assert!(
                    !scotty_ref.is_current(runner.state()),
                    "the latched granter incarnation is stale"
                );
            }
            WaitingFor::ManaPayment { .. } => {
                runner
                    .act(GameAction::PassPriority)
                    .expect("commit the mana payment");
            }
            WaitingFor::PayCost {
                kind: PayCostKind::ReturnToHand,
                choices,
                count,
                ..
            } => {
                assert_eq!(count, 1, "exactly one creature");
                assert_eq!(choices, vec![bears], "Scotty is never a return choice");
                select(&mut runner, vec![bears]);
                answered_return = true;
            }
            WaitingFor::Priority { .. } => break,
            other => panic!("unexpected prompt while casting Divination: {other:?}"),
        }
    }
    assert!(
        altar_sacrifice_paid,
        "the Altar activation paid for the cast"
    );
    assert!(answered_return, "the return cost was paid with Bears");

    assert_eq!(zone(&runner, bears), Zone::Hand, "Bears returned");
    assert_eq!(
        zone(&runner, scotty),
        Zone::Graveyard,
        "Scotty paid the Altar"
    );
    assert_eq!(
        pool_total(&runner, P0),
        2,
        "two blue and two green plus the Altar's blue leave two after {{2}}{{U}}"
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(hand(&runner, P0).len(), 3, "Bears plus two drawn cards");
    assert_eq!(zone(&runner, sorcery), Zone::Exile, "then exile that spell");

    // With Scotty gone, no other card in the graveyard keeps a beam me up.
    assert!(
        effective_beam_me_up_cost(runner.state(), instant).is_none(),
        "the grant ended with its source"
    );
}

/// S8 (CR 400.7 + CR 608.2n): Scotty leaving after the cast is complete (the
/// spell is on the stack, return paid) does not stop the spell resolving, and
/// it is still exiled afterward.
#[test]
fn scotty_leaving_with_the_spell_on_the_stack_still_exiles_it() {
    let ScottyBoard {
        mut runner,
        scotty,
        bears,
        sorcery,
        ..
    } = scotty_board(Phase::PreCombatMain, true, 3);
    cast_with(&mut runner, sorcery, CastIntent::returning(bears.unwrap()));
    send_to_graveyard(&mut runner, scotty);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(hand(&runner, P0).len(), 3, "Bears plus two drawn cards");
    assert_eq!(zone(&runner, sorcery), Zone::Exile, "then exile that spell");
}

/// S9 (CR 613.1f + CR 113.2c + CR 601.2b): two Scottys. Each grants its own
/// beam me up instance with the same cost, so a card is offered exactly once
/// and the cast raises no variant choice; each Scotty is barred from being
/// returned only through its own grant, so the return prompt offers both and
/// either may be chosen, latching the other Scotty's grant; and when one
/// leaves, the other's grant keeps the card castable. Mirror Gallery ("The
/// \"legend rule\" doesn't apply.") is the printed permanent that keeps both
/// legendary Scottys on the battlefield (CR 704.5j).
#[test]
fn two_scottys_grant_once_and_one_leaving_keeps_the_other_grant() {
    fn stage() -> (GameRunner, ObjectId, ObjectId, ObjectId) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        // Mirror Gallery switches the legend rule off (CR 704.5j), so the two
        // legendary Scottys coexist as two real granters.
        sc.add_real_card(P0, "Mirror Gallery", Zone::Battlefield, db);
        let first = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
        let second = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
        let sorcery = sorcery_in_graveyard(&mut sc, P0, "Divination", db);
        sc.add_card_to_library_top(P0, "Library Card A");
        sc.add_card_to_library_top(P0, "Library Card B");
        sc.with_mana_pool(P0, mana(ManaType::Blue, 6));
        let mut runner = sc.build();
        runner.state_mut().layers_dirty.mark_full();
        evaluate_layers(runner.state_mut());
        (runner, first, second, sorcery)
    }

    // Each Scotty grants its own instance (CR 113.2c): through one Scotty's
    // grant the other is returnable, so the single return prompt offers both,
    // and choosing either latches the grant that makes that return legal.
    for returned_index in [0, 1] {
        let (mut runner, first, second, sorcery) = stage();
        let pair = [first, second];
        let returned = pair[returned_index];
        let kept = pair[1 - returned_index];
        assert_eq!(
            effective_beam_me_up_cost(runner.state(), sorcery),
            Some(cost(2, &[ManaCostShard::Blue])),
            "one beam me up cost, not two"
        );
        assert_eq!(
            beam_me_up_instances(runner.state(), sorcery).len(),
            2,
            "each Scotty grants its own instance"
        );
        let casts = legal_actions(runner.state())
            .iter()
            .filter(
                |a| matches!(a, GameAction::CastSpell { object_id, .. } if *object_id == sorcery),
            )
            .count();
        assert_eq!(casts, 1, "the cast is offered exactly once");
        let record = cast_with(&mut runner, sorcery, CastIntent::returning(returned));
        assert_eq!(
            record.return_choices.as_deref().map(set),
            Some(set(&pair)),
            "either Scotty is returnable through the other's grant"
        );
        assert!(record.variant_options.is_none(), "no variant choice raised");
        let kept_ref = ObjectIncarnationRef::of(kept, runner.state().objects[&kept].incarnation);
        let latched = runner
            .state()
            .stack
            .iter()
            .find_map(|entry| match entry.kind {
                StackEntryKind::Spell {
                    casting_variant: CastingVariant::BeamMeUp { granted_by, .. },
                    ..
                } if entry.id == sorcery => Some(granted_by),
                _ => None,
            });
        assert_eq!(
            latched,
            Some(Some(kept_ref)),
            "the cast latched the grant of the Scotty that stayed"
        );
        pass_until_prompt(&mut runner);
        assert_settled(&runner);
        assert_eq!(zone(&runner, sorcery), Zone::Exile);
        assert_eq!(zone(&runner, returned), Zone::Hand);
        assert_eq!(zone(&runner, kept), Zone::Battlefield);
    }

    // One granter leaves: the other's grant stays in place.
    for leaving_index in [0, 1] {
        let (mut runner, first, second, sorcery) = stage();
        let pair = [first, second];
        let leaving = pair[leaving_index];
        let remaining = pair[1 - leaving_index];
        send_to_graveyard(&mut runner, leaving);
        let granter = beam_me_up_granted_by(runner.state(), sorcery)
            .expect("the remaining Scotty still grants beam me up");
        assert_eq!(granter.object_id, remaining);
        assert_eq!(
            effective_beam_me_up_cost(runner.state(), sorcery),
            Some(cost(2, &[ManaCostShard::Blue]))
        );
        // The remaining Scotty is its own grant's only creature, so nothing is
        // returnable and the cast is not offered.
        assert!(
            !offers_cast_of(&runner, sorcery),
            "the sole remaining Scotty cannot be returned through its own grant"
        );
    }
}

/// S10 (CR 113.2c + CR 118.9 + CR 601.2b + CR 601.2f): a card with a printed
/// beam me up and Scotty's grant has two beam me up instances with different
/// costs, and each is its own alternative cost. Transporter Malfunction's
/// printed {3}{R}{R}{R} and Scotty's {1}{R} (its mana cost) are both offered,
/// each showing its own engine-provided cost, and the AI's legal actions name
/// both. Scotty's option pays {1}{R} and returns another creature (Scotty
/// can't be beamed up to cast a spell this way); the printed option pays
/// {3}{R}{R}{R} and may return Scotty, whose prohibition binds only its own
/// grant.
#[test]
fn printed_and_scotty_beam_me_up_costs_are_both_offered() {
    fn stage() -> (GameRunner, ObjectId, ObjectId, ObjectId) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        let scotty = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
        let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let card = sorcery_in_graveyard(&mut sc, P0, "Transporter Malfunction", db);
        sc.with_mana_pool(P0, mana(ManaType::Red, 6));
        let mut runner = sc.build();
        runner.state_mut().layers_dirty.mark_full();
        evaluate_layers(runner.state_mut());
        (runner, scotty, bears, card)
    }
    let printed_cost = cost(3, &[ManaCostShard::Red; 3]);
    let scotty_cost = cost(1, &[ManaCostShard::Red]);

    // The method menu: one option per cost, each carrying its own cost.
    let (mut runner, scotty, _, card) = stage();
    let scotty_ref = ObjectIncarnationRef::of(scotty, runner.state().objects[&scotty].incarnation);
    let card_id = runner.state().objects[&card].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: card,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Transporter Malfunction");
    let WaitingFor::CastingVariantChoice { options, .. } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected a method menu, got {:?}",
            runner.state().waiting_for
        );
    };
    let offered: Vec<_> = options
        .iter()
        .map(|o| (o.variant, o.mana_cost.clone()))
        .collect();
    assert_eq!(
        offered,
        vec![
            (
                CastingVariant::BeamMeUp {
                    granted_by: None,
                    inset: None
                },
                printed_cost.clone()
            ),
            (
                CastingVariant::BeamMeUp {
                    granted_by: Some(scotty_ref),
                    inset: None,
                },
                scotty_cost.clone()
            ),
        ],
        "both beam me up costs are offered, each with its own cost"
    );
    let ai_choices: BTreeSet<usize> = legal_actions(runner.state())
        .iter()
        .filter_map(|a| match a {
            GameAction::ChooseCastingVariant { index } => Some(*index),
            _ => None,
        })
        .collect();
    assert_eq!(
        ai_choices,
        BTreeSet::from([0, 1]),
        "legal actions name both"
    );

    // Scotty's option: {1}{R}, and Scotty is not a return choice.
    let (mut runner, scotty, bears, card) = stage();
    let life = runner.life(P1);
    let targets = [TargetRef::Player(P1)];
    let record = cast_with(
        &mut runner,
        card,
        CastIntent {
            targets: &targets,
            returned: Some(bears),
            distribution: None,
            variant: Some(|v| {
                matches!(
                    v,
                    CastingVariant::BeamMeUp {
                        granted_by: Some(_),
                        ..
                    }
                )
            }),
        },
    );
    assert_eq!(record.variant_options.map(|o| o.len()), Some(2));
    assert_eq!(
        record.return_choices,
        Some(vec![bears]),
        "Scotty can't be beamed up to cast a spell this way"
    );
    assert_eq!(pool_total(&runner, P0), 4, "{{1}}{{R}} paid");
    assert_eq!(zone(&runner, bears), Zone::Hand);
    assert_eq!(zone(&runner, scotty), Zone::Battlefield);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(runner.life(P1), life - 3);
    assert_eq!(zone(&runner, card), Zone::Exile);

    // The printed option: {3}{R}{R}{R}, and Scotty may be returned.
    let (mut runner, scotty, bears, card) = stage();
    let life = runner.life(P1);
    let record = cast_with(
        &mut runner,
        card,
        CastIntent {
            targets: &targets,
            returned: Some(scotty),
            distribution: None,
            variant: Some(|v| {
                matches!(
                    v,
                    CastingVariant::BeamMeUp {
                        granted_by: None,
                        ..
                    }
                )
            }),
        },
    );
    assert_eq!(
        record.return_choices.as_deref().map(set),
        Some(set(&[scotty, bears])),
        "Scotty's prohibition binds only casts through its grant"
    );
    assert_eq!(pool_total(&runner, P0), 0, "{{3}}{{R}}{{R}}{{R}} paid");
    assert_eq!(zone(&runner, scotty), Zone::Hand);
    assert_eq!(zone(&runner, bears), Zone::Battlefield);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(runner.life(P1), life - 3);
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// P0 controls Scotty (full Oracle text) and Grizzly Bears, has `pool` in its
/// mana pool, and it is P0's precombat main phase. `graveyard` stages P0's
/// graveyard; `rehydrate` rehydrates real cards (CR 712.8a back faces) before
/// layers are evaluated.
fn scotty_board_with(
    pool: Vec<ManaUnit>,
    rehydrate: Option<&CardDatabase>,
    graveyard: impl FnOnce(&mut GameScenario) -> Vec<ObjectId>,
) -> (GameRunner, ObjectId, ObjectId, Vec<ObjectId>) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let scotty = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
    let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    let cards = graveyard(&mut sc);
    sc.add_card_to_library_top(P0, "Library Card A");
    sc.add_card_to_library_top(P0, "Library Card B");
    sc.with_mana_pool(P0, pool);
    let mut runner = sc.build();
    if let Some(db) = rehydrate {
        engine::game::rehydrate_game_from_card_db(runner.state_mut(), db);
    }
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    (runner, scotty, bears, cards)
}

/// S11 (CR 712.8a + CR 712.11b + CR 712.11c): Blex, Vexing Pest is a creature
/// card in the graveyard, but its modal back
/// face, Search for Blex, is a sorcery. Scotty's beam me up casts only instant
/// and sorcery spells and "the beam me up cost is equal to that spell's mana
/// cost", so the card is offered, only the Search for Blex face may be chosen,
/// and it is cast for Search for Blex's own {2}{B}{B} — not the front face's
/// {2}{G} — returning another creature, then exiled after it resolves.
#[test]
fn scotty_casts_a_modal_dfc_sorcery_back_face_for_that_faces_mana_cost() {
    let db = shared_card_db().expect("the integration card database");
    // Five mana, enough for either face: the creature face is refused for its
    // type, not its cost.
    let mut pool = mana(ManaType::Black, 2);
    pool.extend(mana(ManaType::Green, 3));
    let (mut runner, scotty, bears, cards) = scotty_board_with(pool, Some(db), |sc| {
        vec![sc.add_real_card(P0, "Blex, Vexing Pest", Zone::Graveyard, db)]
    });
    let blex = cards[0];

    // REACH: in the graveyard the card has only its creature front face, and
    // Scotty's grant reads that face's {2}{G}.
    let front = &runner.state().objects[&blex];
    assert_eq!(front.name, "Blex, Vexing Pest");
    assert!(front.card_types.core_types.contains(&CoreType::Creature));
    assert_eq!(
        front.back_face.as_ref().map(|back| back.name.as_str()),
        Some("Search for Blex"),
        "the modal back face is hydrated"
    );
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), blex),
        Some(cost(2, &[ManaCostShard::Green]))
    );

    assert!(offers_cast_of(&runner, blex), "Search for Blex is offered");
    assert!(
        can_cast_modal_face_now(runner.state(), P0, blex, true),
        "the sorcery back face can be cast with beam me up"
    );
    assert!(
        !can_cast_modal_face_now(runner.state(), P0, blex, false),
        "the creature front face can't be cast with beam me up"
    );

    let card_id = runner.state().objects[&blex].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: blex,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Blex // Search for Blex");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ModalFaceChoice { .. }
        ),
        "the caster chooses the face: {:?}",
        runner.state().waiting_for
    );
    let actions = legal_actions(runner.state());
    assert!(actions.contains(&GameAction::ChooseModalFace { back_face: true }));
    assert!(
        !actions.contains(&GameAction::ChooseModalFace { back_face: false }),
        "the creature face is not a legal choice: {actions:?}"
    );
    runner
        .act(GameAction::ChooseModalFace { back_face: true })
        .expect("choose Search for Blex");

    let record = drive_cast(&mut runner, blex, CastIntent::returning(bears));
    assert_eq!(
        record.return_choices,
        Some(vec![bears]),
        "Scotty can't be beamed up to cast a spell this way"
    );
    assert_eq!(zone(&runner, bears), Zone::Hand, "Bears returned");
    assert_eq!(zone(&runner, scotty), Zone::Battlefield, "Scotty stays");
    assert_eq!(
        pool_total(&runner, P0),
        1,
        "exactly Search for Blex's {{2}}{{B}}{{B}} paid out of five"
    );

    // Search for Blex resolves: look at the top five cards (two here), put any
    // number of them into your hand and the rest into your graveyard, then lose
    // 3 life for each card put into your hand this way.
    pass_until_prompt(&mut runner);
    let WaitingFor::DigChoice {
        cards,
        selectable_cards,
        ..
    } = runner.state().waiting_for.clone()
    else {
        panic!("expected DigChoice, got {:?}", runner.state().waiting_for);
    };
    let looked_at = library(&runner, P0);
    assert_eq!(set(&cards), set(&looked_at), "the top five, two here");
    assert_eq!(
        set(&selectable_cards),
        set(&looked_at),
        "any number of them may be put into hand"
    );
    let kept = cards[0];
    let rest = cards[1];
    let life = runner.life(P0);
    select(&mut runner, vec![kept]);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(hand(&runner, P0).contains(&kept), "one card into hand");
    assert_eq!(
        zone(&runner, rest),
        Zone::Graveyard,
        "the rest into your graveyard"
    );
    assert_eq!(
        runner.life(P0),
        life - 3,
        "you lose 3 life for each card you put into your hand this way"
    );
    assert_eq!(zone(&runner, blex), Zone::Exile, "then exile that spell");
}

/// S14 (CR 712.11c + CR 601.2a): choosing Blex's creature front face at the
/// face prompt of a beam me up cast is refused by `apply()` itself, not only
/// left out of the legal actions, and the refusal changes nothing: the card
/// stays in the graveyard, no creature is returned and no mana is spent.
#[test]
fn scotty_refuses_the_modal_dfc_creature_face_through_apply() {
    let db = shared_card_db().expect("the integration card database");
    // Five mana, enough for either face: the creature face is refused for its
    // type, not its cost.
    let mut pool = mana(ManaType::Black, 2);
    pool.extend(mana(ManaType::Green, 3));
    let (mut runner, _scotty, bears, cards) = scotty_board_with(pool, Some(db), |sc| {
        vec![sc.add_real_card(P0, "Blex, Vexing Pest", Zone::Graveyard, db)]
    });
    let blex = cards[0];

    let card_id = runner.state().objects[&blex].card_id;
    runner
        .act(GameAction::CastSpell {
            object_id: blex,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("cast Blex // Search for Blex");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ModalFaceChoice { .. }
        ),
        "REACH: the face prompt is up: {:?}",
        runner.state().waiting_for
    );
    let pool_before = pool_total(&runner, P0);

    let refused = runner.act(GameAction::ChooseModalFace { back_face: false });
    assert!(
        refused.is_err(),
        "the creature face can't be cast with beam me up: {refused:?}"
    );
    assert_eq!(zone(&runner, blex), Zone::Graveyard, "Blex stays put");
    assert_eq!(zone(&runner, bears), Zone::Battlefield, "nothing returned");
    assert_eq!(pool_total(&runner, P0), pool_before, "no mana spent");
    assert!(runner.state().stack.is_empty(), "nothing was cast");
    assert!(
        matches!(
            runner.state().waiting_for,
            WaitingFor::ModalFaceChoice { .. }
        ),
        "the face prompt is still up: {:?}",
        runner.state().waiting_for
    );
}

/// S12 (CR 118.6 + CR 202.1b): Scotty's grant on Ancestral Vision, which has no
/// mana cost, is based on the mana cost of an object with no mana cost, so it
/// is unpayable and Ancestral Vision is not cast for free. A {0} mana cost is
/// payable: Pact of the Titan is cast for {0}.
#[test]
fn scotty_grant_on_a_card_with_no_mana_cost_is_unpayable() {
    let db = shared_card_db().expect("the integration card database");
    let (mut runner, _scotty, bears, cards) =
        scotty_board_with(mana(ManaType::Blue, 3), None, |sc| {
            let vision = sc.add_real_card(P0, "Ancestral Vision", Zone::Graveyard, db);
            let pact = sc.add_real_card(P0, "Pact of the Titan", Zone::Graveyard, db);
            vec![vision, pact]
        });
    let (vision, pact) = (cards[0], cards[1]);

    assert!(
        object_has_effective_keyword_kind(runner.state(), vision, KeywordKind::BeamMeUp),
        "REACH: Scotty grants Ancestral Vision beam me up"
    );
    assert!(
        beam_me_up_instances(runner.state(), vision).is_empty(),
        "its only instance costs an unpayable mana cost"
    );
    assert_eq!(effective_beam_me_up_cost(runner.state(), vision), None);
    assert!(
        !offers_cast_of(&runner, vision),
        "Ancestral Vision is not cast for free"
    );

    assert_eq!(
        effective_beam_me_up_cost(runner.state(), pact),
        Some(cost(0, &[])),
        "a {{0}} mana cost is a payable beam me up cost"
    );
    assert!(
        offers_cast_of(&runner, pact),
        "Pact of the Titan is offered"
    );
    let record = cast_with(&mut runner, pact, CastIntent::returning(bears));
    assert_eq!(record.return_choices, Some(vec![bears]));
    assert_eq!(pool_total(&runner, P0), 3, "nothing paid for {{0}}");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, pact), Zone::Exile, "then exile that spell");
    assert!(
        runner
            .state()
            .battlefield
            .iter()
            .any(|id| runner.state().objects[id].name == "Giant"),
        "Pact of the Titan resolved"
    );
}

/// S13 (CR 118.6 + CR 113.2c): dropping Scotty's unpayable instance leaves an
/// independent printed beam me up on the same card. SYNTHETIC: no printed card
/// has both no mana cost and beam me up; this object starts from the printed
/// Open Communications loaded from the card database, but its mana cost is
/// removed and it is renamed, so it no longer claims to be that card.
#[test]
fn unpayable_scotty_grant_leaves_a_printed_beam_me_up() {
    let (mut runner, _scotty, bears, cards) =
        scotty_board_with(mana(ManaType::Blue, 3), None, |sc| {
            let db = shared_card_db().expect("the integration card database");
            vec![sorcery_in_graveyard(sc, P0, "Open Communications", db)]
        });
    let card = cards[0];
    let object = runner.state_mut().objects.get_mut(&card).unwrap();
    object.mana_cost = ManaCost::NoCost;
    object.name = "Synthetic costless beam sorcery".to_string();
    object.base_name = "Synthetic costless beam sorcery".to_string();
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());

    assert_eq!(
        beam_me_up_instances(runner.state(), card),
        vec![BeamMeUpInstance {
            cost: cost(2, &[ManaCostShard::Blue]),
            granted_by: None,
        }],
        "only the printed instance remains"
    );
    assert!(offers_cast_of(&runner, card), "the printed cost is offered");
    let record = cast_with(&mut runner, card, CastIntent::returning(bears));
    assert_eq!(record.variant_options, None, "one beam me up option");
    assert_eq!(pool_total(&runner, P0), 0, "{{2}}{{U}} paid");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(hand(&runner, P0).len(), 2, "Bears plus the drawn card");
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// S15 (CR 107.3a + CR 118.9c + CR 202.3e + CR 107.3g): Scotty's grant is the
/// card's own printed mana cost, so Blaze's {X}{R} reaches the cast still
/// carrying {X}: the cast announces X, pays the announced {3}{R}, and the
/// spell on the stack counts the announced X (mana value 4). The same card off
/// the stack treats {X} as 0, so its printed mana value stays 1.
#[test]
fn scotty_beam_me_up_of_blaze_prompts_for_x_and_keeps_printed_mana_value() {
    let db = shared_card_db().expect("the integration card database");
    let stage = || {
        let (runner, scotty, bears, cards) =
            scotty_board_with(mana(ManaType::Red, 4), None, |sc| {
                vec![sorcery_in_graveyard(sc, P0, "Blaze", db)]
            });
        (runner, scotty, bears, cards[0])
    };

    // REACH: the grant is Blaze's printed {{X}}{{R}}, still carrying X, and
    // CR 107.3g + CR 202.3e make X 0 off the stack.
    let (runner, _scotty, _bears, blaze) = stage();
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), blaze),
        Some(cost(0, &[ManaCostShard::X, ManaCostShard::Red])),
        "Scotty's cost is Blaze's printed {{X}}{{R}}"
    );
    assert_eq!(
        runner.state().objects[&blaze].effective_mana_value(),
        1,
        "CR 202.3e + CR 107.3g: X is 0 in the graveyard, so {{X}}{{R}} is mana value 1"
    );

    // CR 601.2b + CR 107.3a: the cast demands X before any payment. Four red
    // mana buy the announced {3}{R}.
    let (mut runner, scotty, bears, blaze) = stage();
    let (_min, max) = probe_x_prompt(&runner, blaze, bears);
    assert!(max >= 3, "four red mana can pay for X=3, got max {max}");

    // The real cast: X=3, Blaze's one target, and Bears returned for the
    // beam me up additional cost.
    let life = runner.life(P1);
    let scotty_ref = ObjectIncarnationRef::of(scotty, runner.state().objects[&scotty].incarnation);
    let commit = runner
        .cast(blaze)
        .x(3)
        .target_player(P1)
        .pay_cost_with(&[bears])
        .casting_variant(CastingVariant::BeamMeUp {
            granted_by: Some(scotty_ref),
            inset: None,
        })
        .commit();
    assert_eq!(
        commit.state().objects[&bears].zone,
        Zone::Hand,
        "the beam me up return cost was paid with Bears"
    );
    assert_eq!(
        commit.state().players[P0.0 as usize].mana_pool.total(),
        0,
        "the announced {{3}}{{R}} was paid"
    );
    assert_eq!(
        commit.state().objects[&blaze].effective_mana_value(),
        4,
        "CR 202.3e: {{3}}{{R}} on the stack is mana value 4"
    );
    let stack_variant = commit
        .state()
        .stack
        .iter()
        .find_map(|entry| match &entry.kind {
            StackEntryKind::Spell {
                casting_variant, ..
            } if entry.id == blaze => Some(*casting_variant),
            _ => None,
        });
    assert_eq!(
        stack_variant,
        Some(CastingVariant::BeamMeUp {
            granted_by: Some(scotty_ref),
            inset: None,
        }),
        "the cast was announced through Scotty's grant"
    );

    commit.resolve();
    assert_eq!(runner.life(P1), life - 3, "X=3 dealt 3 damage");
    assert_eq!(zone(&runner, blaze), Zone::Exile, "then exile that spell");
    assert_eq!(
        runner.state().objects[&blaze].effective_mana_value(),
        1,
        "off the stack X is 0 again, so the printed mana value is 1"
    );
}

/// S16 (CR 613.1f + CR 613.7 + CR 613.7a): Scotty's beam me up grant and
/// Yixlid Jailer's "Cards in graveyards lose all abilities" are both layer-6
/// continuous effects, applied in timestamp order. The same board therefore
/// offers the graveyard sorcery or loses the grant depending only on which
/// permanent entered last.
#[test]
fn scotty_grant_survives_or_is_removed_by_yixlid_jailer_by_timestamp() {
    fn stage(jailer_enters_last: bool) -> (GameRunner, ObjectId, ObjectId, ObjectId, ObjectId) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        let (scotty, jailer) = if jailer_enters_last {
            let scotty = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
            let jailer = sc.add_real_card(P0, "Yixlid Jailer", Zone::Battlefield, db);
            (scotty, jailer)
        } else {
            let jailer = sc.add_real_card(P0, "Yixlid Jailer", Zone::Battlefield, db);
            let scotty = sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
            (scotty, jailer)
        };
        let bears = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
        let sorcery = sorcery_in_graveyard(&mut sc, P0, "Divination", db);
        sc.add_card_to_library_top(P0, "Library Card A");
        sc.add_card_to_library_top(P0, "Library Card B");
        sc.with_mana_pool(P0, mana(ManaType::Blue, 4));
        let mut runner = sc.build();
        runner.state_mut().layers_dirty.mark_full();
        evaluate_layers(runner.state_mut());
        (runner, scotty, jailer, sorcery, bears)
    }

    // Jailer entered last: its layer-6 removal is applied after Scotty's
    // grant, so the sorcery has no beam me up.
    let (mut runner, scotty, jailer, sorcery, bears) = stage(true);
    assert!(
        runner.state().objects[&jailer].timestamp > runner.state().objects[&scotty].timestamp,
        "REACH: Jailer has the later timestamp"
    );
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), sorcery),
        None,
        "CR 613.1f + CR 613.7: the later removal strips Scotty's grant"
    );
    assert!(
        !offers_cast_of(&runner, sorcery),
        "the stripped card is not offered"
    );
    // The board otherwise satisfies every beam me up condition, so the
    // negative is not vacuous; removing the only difference restores the
    // grant.
    assert_eq!(zone(&runner, scotty), Zone::Battlefield);
    assert_eq!(
        zone(&runner, bears),
        Zone::Battlefield,
        "a returnable creature"
    );
    assert!(pool_total(&runner, P0) >= 3, "enough mana for {{2}}{{U}}");
    assert_eq!(runner.state().phase, Phase::PreCombatMain);
    send_to_graveyard(&mut runner, jailer);
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), sorcery),
        Some(cost(2, &[ManaCostShard::Blue])),
        "with Jailer gone Scotty's grant functions"
    );
    assert!(offers_cast_of(&runner, sorcery), "and the cast is offered");

    // Scotty entered last: its layer-6 grant is applied after the removal, so
    // the sorcery keeps beam me up and the cast runs end to end.
    let (mut runner, scotty, jailer, sorcery, bears) = stage(false);
    assert!(
        runner.state().objects[&scotty].timestamp > runner.state().objects[&jailer].timestamp,
        "REACH: Scotty has the later timestamp"
    );
    assert_eq!(zone(&runner, jailer), Zone::Battlefield);
    assert_eq!(
        effective_beam_me_up_cost(runner.state(), sorcery),
        Some(cost(2, &[ManaCostShard::Blue])),
        "CR 613.7: Scotty's later grant survives the earlier removal"
    );
    assert!(offers_cast_of(&runner, sorcery), "the cast is offered");
    let record = cast_with(&mut runner, sorcery, CastIntent::returning(bears));
    // CR 601.2h: Yixlid Jailer is a creature P0 controls and is a legal return.
    // Scotty is not — its grant returns "another creature", so the granter
    // can't be beamed up to cast this spell.
    let return_choices = set(&record.return_choices.expect("a return prompt"));
    assert_eq!(return_choices, set(&[jailer, bears]));
    assert!(
        !return_choices.contains(&scotty),
        "Scotty is not a return choice for the cast it grants"
    );
    assert_eq!(pool_total(&runner, P0), 1, "{{2}}{{U}} paid out of four");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(zone(&runner, sorcery), Zone::Exile);
    assert_eq!(zone(&runner, bears), Zone::Hand);
    assert_eq!(hand(&runner, P0).len(), 3, "Bears plus two drawn cards");
    assert_eq!(zone(&runner, scotty), Zone::Battlefield);
}

/// CR 613.1f + CR 400.7 + CR 601.2a: the cast-side counterpart of S16. Yixlid
/// Jailer's layer-6 "Cards in graveyards lose all abilities" must keep hiding a
/// graveyard card's ACTIVATED abilities while the card sits there, even though a
/// spell cast out of that graveyard reads its printed spell ability (the
/// cast-side fix in `combined_spell_ability_def`). Jack-o'-Lantern's
/// "{1}, Exile this card from your graveyard: Add one mana of any color." is
/// offered without Jailer and withheld under it; the control board is the reach
/// guard that keeps the negative from being vacuous.
#[test]
fn yixlid_jailer_hides_a_graveyard_activated_ability() {
    fn stage(with_jailer: bool) -> (GameRunner, ObjectId) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        if with_jailer {
            sc.add_real_card(P0, "Yixlid Jailer", Zone::Battlefield, db);
        }
        let lantern = sc.add_real_card(P0, "Jack-o'-Lantern", Zone::Graveyard, db);
        // The ability's {1} is payable from this pool, so affordability cannot
        // be what withholds it under Jailer.
        sc.with_mana_pool(P0, mana(ManaType::Colorless, 1));
        let mut runner = sc.build();
        runner.state_mut().layers_dirty.mark_full();
        evaluate_layers(runner.state_mut());
        (runner, lantern)
    }

    // Control: without Jailer the printed graveyard mana ability is offered.
    let (runner, lantern) = stage(false);
    assert_eq!(zone(&runner, lantern), Zone::Graveyard);
    assert!(
        offers_activation_of(&runner, lantern),
        "REACH: the printed graveyard activation is offered without Jailer"
    );

    let (runner, lantern) = stage(true);
    assert_eq!(zone(&runner, lantern), Zone::Graveyard);
    assert!(
        !offers_activation_of(&runner, lantern),
        "CR 613.1f: Jailer's layer-6 removal empties the graveyard card's abilities, \
         so its activated ability is not offered"
    );
}

/// S17 (CR 709.3a + CR 709.3b + CR 709.4b + CR 202.3d + CR 118.9c): Scotty's
/// grant on split card Fire // Ice is the chosen half's own mana cost. Only
/// the half the staged pool can pay is offered — Fire's {1}{R} from a
/// mono-red pool, Ice's {1}{U} from a mono-blue one — and each run chooses
/// one half, so the spell on the stack has only that half's mana value (2),
/// while the card off the stack has the combined 4.
#[test]
fn scotty_beam_me_up_of_fire_ice_costs_the_chosen_face() {
    fn stage(pool: Vec<ManaUnit>) -> (GameRunner, ObjectId, ObjectId, ObjectId, ObjectId) {
        let db = shared_card_db().expect("the integration card database");
        let (runner, scotty, bears, cards) = scotty_board_with(pool, Some(db), |sc| {
            let split = sc.add_real_card(P0, "Fire", Zone::Graveyard, db);
            let target = sc.add_creature(P1, "Grizzly Bears", 2, 2).id();
            vec![split, target]
        });
        (runner, scotty, bears, cards[0], cards[1])
    }

    fn cast_half(
        back_face: bool,
        pool: Vec<ManaUnit>,
    ) -> (
        GameRunner,
        ObjectId,
        ObjectId,
        ObjectId,
        ObjectId,
        CastRecord,
    ) {
        let (mut runner, scotty, bears, split, target) = stage(pool);
        // CR 709.4b + CR 202.3d: off the stack the split card has the combined
        // characteristics of both halves.
        assert_eq!(
            runner.state().objects[&split].effective_mana_value(),
            4,
            "Fire {{1}}{{R}} + Ice {{1}}{{U}} combine to mana value 4 in the graveyard"
        );
        let card_id = runner.state().objects[&split].card_id;
        runner
            .act(GameAction::CastSpell {
                object_id: split,
                card_id,
                targets: vec![],
                payment_mode: CastPaymentMode::Auto,
            })
            .expect("cast Fire // Ice");
        assert!(
            matches!(
                runner.state().waiting_for,
                WaitingFor::ModalFaceChoice { .. }
            ),
            "the caster chooses the half: {:?}",
            runner.state().waiting_for
        );
        // CR 709.3a + CR 601.2h: only the chosen half is evaluated for
        // castability and unpayable costs can't be paid, so the half whose
        // colored pip the staged pool can't pay is not offered. Fire's {R} is
        // unpayable from a mono-blue pool and Ice's {U} from a mono-red one,
        // leaving exactly the chosen half as a legal action.
        let actions = legal_actions(runner.state());
        assert!(
            actions.contains(&GameAction::ChooseModalFace { back_face }),
            "the chosen half is offered: {actions:?}"
        );
        assert!(
            !actions.contains(&GameAction::ChooseModalFace {
                back_face: !back_face
            }),
            "the other half's colored pip is unpayable, so it is not offered: {actions:?}"
        );
        runner
            .act(GameAction::ChooseModalFace { back_face })
            .expect("choose the half");
        let targets = [TargetRef::Object(target)];
        let distribution = (!back_face).then(|| vec![(TargetRef::Object(target), 2)]);
        let record = drive_cast(
            &mut runner,
            split,
            CastIntent {
                targets: &targets,
                returned: Some(bears),
                distribution,
                variant: Some(|variant| matches!(variant, CastingVariant::BeamMeUp { .. })),
            },
        );
        (runner, scotty, bears, split, target, record)
    }

    // Fire: {1}{R}, paid from a mono-red pool, so the Ice face's {U} cannot
    // have been charged instead.
    let (mut runner, scotty, bears, split, target, record) =
        cast_half(false, mana(ManaType::Red, 3));
    assert_eq!(record.return_choices, Some(vec![bears]));
    assert_eq!(
        pool_total(&runner, P0),
        1,
        "three red minus the two paid for Fire's {{1}}{{R}}"
    );
    assert_eq!(runner.state().objects[&split].name, "Fire");
    assert_eq!(
        runner.state().objects[&split].effective_mana_value(),
        2,
        "CR 709.3b: only the chosen Fire half's {{1}}{{R}} exists on the stack"
    );
    let scotty_ref = ObjectIncarnationRef::of(scotty, runner.state().objects[&scotty].incarnation);
    let stack_variant = runner
        .state()
        .stack
        .iter()
        .find_map(|entry| match &entry.kind {
            StackEntryKind::Spell {
                casting_variant, ..
            } if entry.id == split => Some(*casting_variant),
            _ => None,
        });
    assert_eq!(
        stack_variant,
        Some(CastingVariant::BeamMeUp {
            granted_by: Some(scotty_ref),
            inset: None,
        }),
        "the cast was announced through Scotty's grant"
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        zone(&runner, target),
        Zone::Graveyard,
        "2 damage kills the 2/2"
    );
    assert_eq!(zone(&runner, split), Zone::Exile);
    assert_eq!(zone(&runner, scotty), Zone::Battlefield);
    assert_eq!(
        hand(&runner, P0),
        vec![bears],
        "Bears returned; Fire draws nothing"
    );

    // Ice: {1}{U}, paid from a mono-blue pool, so the Fire face's {R} cannot
    // have been charged instead.
    let (mut runner, scotty, bears, split, target, record) =
        cast_half(true, mana(ManaType::Blue, 3));
    assert_eq!(record.return_choices, Some(vec![bears]));
    assert_eq!(
        pool_total(&runner, P0),
        1,
        "three blue minus the two paid for Ice's {{1}}{{U}}"
    );
    assert_eq!(runner.state().objects[&split].name, "Ice");
    assert_eq!(
        runner.state().objects[&split].effective_mana_value(),
        2,
        "CR 709.3b: only the chosen Ice half's {{1}}{{U}} exists on the stack"
    );
    let scotty_ref = ObjectIncarnationRef::of(scotty, runner.state().objects[&scotty].incarnation);
    let stack_variant = runner
        .state()
        .stack
        .iter()
        .find_map(|entry| match &entry.kind {
            StackEntryKind::Spell {
                casting_variant, ..
            } if entry.id == split => Some(*casting_variant),
            _ => None,
        });
    assert_eq!(
        stack_variant,
        Some(CastingVariant::BeamMeUp {
            granted_by: Some(scotty_ref),
            inset: None,
        }),
        "the cast was announced through Scotty's grant"
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert!(
        runner.state().objects[&target].tapped,
        "Ice tapped the target permanent"
    );
    assert_eq!(zone(&runner, target), Zone::Battlefield);
    assert_eq!(zone(&runner, split), Zone::Exile);
    assert_eq!(zone(&runner, scotty), Zone::Battlefield);
    assert_eq!(hand(&runner, P0).len(), 2, "Bears plus the drawn card");
    assert!(hand(&runner, P0).contains(&bears));
}

// ---------------------------------------------------------------------------
// A milled card's play grant and a free resolution cast (maintainer review of
// #10654: the printed-cost cast stays offered under an object-attached
// `PlayFromExile` grant, and a cast bound to a resolution offer's grant never
// elects the card's own beam me up cost, CR 118.9a + CR 608.2g).
// ---------------------------------------------------------------------------

/// P0 holds Ark of Hunger ("{T}: Mill a card. You may play that card this
/// turn.") and Open Communications on top of the library, with `blue` blue
/// mana floating and, when `with_bears`, a Grizzly Bears to return.
fn ark_board(with_bears: bool, blue: usize) -> (GameRunner, ObjectId, ObjectId, Option<ObjectId>) {
    let db = crate::support::shared_card_db().expect("the integration card database");
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let ark = sc.add_real_card(P0, "Ark of Hunger", Zone::Battlefield, db);
    let bears = with_bears.then(|| sc.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db));
    sc.add_card_to_library_top(P0, "Library Card");
    let card = sc.add_real_card(P0, "Open Communications", Zone::Library, db);
    sc.with_mana_pool(P0, mana(ManaType::Blue, blue));
    let mut runner = sc.build();
    // `add_real_card` puts a library card at the bottom; Ark mills the top.
    let library = &mut runner.state_mut().players[0].library;
    library.retain(|&id| id != card);
    library.insert(0, card);
    (runner, ark, card, bears)
}

/// Activate Ark of Hunger and resolve it: the milled card is in the graveyard
/// with the play grant.
fn mill_with_ark(runner: &mut GameRunner, ark: ObjectId, card: ObjectId) {
    assert_eq!(
        runner.state().players[0].library.iter().next().copied(),
        Some(card),
        "REACH: Open Communications is the top card Ark mills"
    );
    runner
        .act(GameAction::ActivateAbility {
            source_id: ark,
            ability_index: 0,
            payment_mode: CastPaymentMode::Auto,
        })
        .expect("activate Ark of Hunger");
    runner.act(GameAction::PassPriority).expect("P0 passes");
    runner.act(GameAction::PassPriority).expect("P1 passes");
    assert_eq!(
        zone(runner, card),
        Zone::Graveyard,
        "REACH: the milled card is in the graveyard"
    );
    assert!(
        runner.state().objects[&card]
            .casting_permissions
            .iter()
            .any(|p| matches!(p, CastingPermission::PlayFromExile { .. })),
        "REACH: the milled card carries Ark's play grant"
    );
}

/// F3, CR 601.2a: with no creature to return, the beam me up cost
/// is unpayable (CR 118.3 / CR 601.2h: unpayable costs can't be paid), but
/// the play grant still lets the card be cast for its printed {U}: the
/// printed-cost cast is its own option.
#[test]
fn ark_milled_beam_me_up_card_still_casts_for_its_printed_cost_without_a_creature() {
    let (mut runner, ark, card, _) = ark_board(false, 3);
    mill_with_ark(&mut runner, ark, card);
    assert!(
        offers_cast_of(&runner, card),
        "the printed-cost cast is offered with no creature to return"
    );
    let options = current_casting_variant_choice_options(runner.state(), P0, card);
    assert_eq!(
        options.len(),
        1,
        "exactly the printed-cost option: {options:?}"
    );
    assert!(matches!(options[0].variant, CastingVariant::Normal));

    let record = cast_with(&mut runner, card, CastIntent::default_choices());
    assert!(record.variant_options.is_none(), "one option: no menu");
    assert!(record.return_choices.is_none(), "no creature is returned");
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(pool_total(&runner, P0), 2, "only {{U}} of three was paid");
    assert_eq!(
        zone(&runner, card),
        Zone::Graveyard,
        "a printed-cost cast resolves to the graveyard (no beam me up exile)"
    );
    assert_eq!(hand(&runner, P0).len(), 1, "Draw a card resolved");
}

/// F3: with a creature to return, both authorities are offered side by side
/// (CR 601.2b: the player announces one), and each runs its own cost.
#[test]
fn ark_milled_beam_me_up_card_offers_the_printed_cost_and_beam_me_up_side_by_side() {
    let (mut runner, ark, card, bears) = ark_board(true, 3);
    let bears = bears.expect("a creature to return");
    mill_with_ark(&mut runner, ark, card);
    let options = current_casting_variant_choice_options(runner.state(), P0, card);
    assert_eq!(options.len(), 2, "printed cost and beam me up: {options:?}");
    assert!(options
        .iter()
        .any(|o| matches!(o.variant, CastingVariant::Normal)));
    let beam = options
        .iter()
        .find(|o| matches!(o.variant, CastingVariant::BeamMeUp { .. }))
        .expect("the beam me up option");
    assert!(
        matches!(
            beam.additional_cost,
            Some(AbilityCost::ReturnToHand { count: 1, .. })
        ),
        "the beam me up option's residual is the ReturnToHand creature return with count 1 (CR 601.2h + CR 400.3): {beam:?}"
    );
    assert!(options
        .iter()
        .find(|o| matches!(o.variant, CastingVariant::Normal))
        .is_some_and(|o| o.additional_cost.is_none()));

    // The printed-cost option: {U} paid, nothing returned, no exile.
    let record = cast_with(
        &mut runner,
        card,
        CastIntent {
            variant: Some(|v| matches!(v, CastingVariant::Normal)),
            ..CastIntent::default_choices()
        },
    );
    assert_eq!(
        record.variant_options.as_ref().map(Vec::len),
        Some(2),
        "the menu offered both authorities"
    );
    assert!(record.return_choices.is_none());
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(pool_total(&runner, P0), 2, "only {{U}} of three was paid");
    assert_eq!(zone(&runner, bears), Zone::Battlefield);
    assert_eq!(zone(&runner, card), Zone::Graveyard);
}

/// F3: electing the beam me up option under the same grant still returns the
/// creature, pays {2}{U} and exiles the spell (CR 118.9; exile-on-leave:
/// CR 614.1a + CR 614.6, analogous to CR 702.34a (flashback)).
#[test]
fn ark_milled_beam_me_up_card_elected_through_beam_me_up_returns_and_exiles() {
    let (mut runner, ark, card, bears) = ark_board(true, 3);
    let bears = bears.expect("a creature to return");
    mill_with_ark(&mut runner, ark, card);
    let record = cast_with(
        &mut runner,
        card,
        CastIntent {
            returned: Some(bears),
            variant: Some(|v| matches!(v, CastingVariant::BeamMeUp { .. })),
            ..CastIntent::default_choices()
        },
    );
    assert_eq!(
        record.variant_options.as_ref().map(Vec::len),
        Some(2),
        "the menu offered both authorities"
    );
    assert_eq!(record.return_choices, Some(vec![bears]));
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(pool_total(&runner, P0), 0, "{{2}}{{U}} was paid");
    assert_eq!(zone(&runner, bears), Zone::Hand);
    assert_eq!(zone(&runner, card), Zone::Exile);
}

/// F3 outside beam me up: Ark's play grant on a milled card with printed
/// Flashback (Think Twice, {1}{U}, Flashback {2}{U}) leaves both authorities
/// offered: the printed cost beside the flashback cost, each its own price.
#[test]
fn ark_milled_flashback_card_offers_the_printed_cost_beside_flashback() {
    let db = crate::support::shared_card_db().expect("the integration card database");
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let ark = sc.add_real_card(P0, "Ark of Hunger", Zone::Battlefield, db);
    sc.add_card_to_library_top(P0, "Library Card");
    let card = sc.add_real_card(P0, "Think Twice", Zone::Library, db);
    sc.with_mana_pool(P0, mana(ManaType::Blue, 5));
    let mut runner = sc.build();
    let library = &mut runner.state_mut().players[0].library;
    library.retain(|&id| id != card);
    library.insert(0, card);
    mill_with_ark(&mut runner, ark, card);

    let options = current_casting_variant_choice_options(runner.state(), P0, card);
    assert_eq!(options.len(), 2, "printed cost and flashback: {options:?}");
    assert!(options
        .iter()
        .any(|o| matches!(o.variant, CastingVariant::Normal)));
    assert!(options
        .iter()
        .any(|o| matches!(o.variant, CastingVariant::Flashback)));

    let mut intent = CastIntent::default_choices();
    intent.variant = Some(|variant| matches!(variant, CastingVariant::Normal));
    cast_with(&mut runner, card, intent);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        pool_total(&runner, P0),
        3,
        "the printed {{1}}{{U}} was paid"
    );
    assert_eq!(
        zone(&runner, card),
        Zone::Graveyard,
        "a printed-cost cast resolves to the graveyard, not exile"
    );
}

/// P0 holds Invoke Calamity in hand and Open Communications in the graveyard,
/// with five red mana for Invoke Calamity ({1}{R}{R}{R}{R}) and three blue
/// floating: the free cast must leave the blue pool untouched.
fn invoke_board(with_bears: bool) -> (GameRunner, ObjectId, ObjectId, Option<ObjectId>) {
    let db = crate::support::shared_card_db().expect("the integration card database");
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let invoke = sc.add_real_card(P0, "Invoke Calamity", Zone::Hand, db);
    let card = sc.add_real_card(P0, "Open Communications", Zone::Graveyard, db);
    let bears = with_bears.then(|| sc.add_real_card(P0, "Grizzly Bears", Zone::Battlefield, db));
    sc.add_card_to_library_top(P0, "Library Card");
    // Invoke Calamity's own {1}{R}{R}{R}{R} is paid from the red pool; the
    // three blue mana make the "no mana is paid" claim falsifiable.
    let mut pool = mana(ManaType::Red, 5);
    pool.extend(mana(ManaType::Blue, 3));
    sc.with_mana_pool(P0, pool);
    (sc.build(), invoke, card, bears)
}

/// F4, CR 608.2g + CR 118.9a: Invoke Calamity's free cast is bound to its own
/// offer; it never elects Open Communications' beam me up cost, so no creature
/// is returned and no mana is paid (CR 118.9a: one alternative cost per spell).
fn free_cast_open_communications(with_bears: bool) {
    let (mut runner, invoke, card, bears) = invoke_board(with_bears);
    cast_with(&mut runner, invoke, CastIntent::default_choices());
    runner.act(GameAction::PassPriority).expect("P0 passes");
    runner.act(GameAction::PassPriority).expect("P1 passes");
    let WaitingFor::CastOffer {
        player,
        kind: CastOfferKind::FreeCastWindow { candidates, .. },
    } = runner.state().waiting_for.clone()
    else {
        panic!(
            "expected Invoke Calamity's free-cast window, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(player, P0);
    assert_eq!(
        candidates,
        vec![card],
        "REACH: the graveyard sorcery is the free-cast candidate"
    );
    runner
        .act(GameAction::FreeCastWindowChoice {
            selection: Some(card),
        })
        .expect("the free cast");
    assert!(
        !matches!(
            runner.state().waiting_for,
            WaitingFor::PayCost {
                kind: PayCostKind::ReturnToHand,
                ..
            }
        ),
        "a free cast returns no creature: {:?}",
        runner.state().waiting_for
    );
    runner.advance_until_stack_empty();
    assert_settled(&runner);
    assert_eq!(
        runner.state().players[0]
            .mana_pool
            .count_color(ManaType::Blue),
        3,
        "the free cast paid no mana: the blue pool is untouched"
    );
    assert_eq!(
        pool_total(&runner, P0),
        3,
        "only the three blue mana remain"
    );
    if let Some(bears) = bears {
        assert_eq!(
            zone(&runner, bears),
            Zone::Battlefield,
            "the creature was not returned"
        );
    }
    assert_eq!(hand(&runner, P0).len(), 1, "Draw a card resolved");
    assert_eq!(
        zone(&runner, card),
        Zone::Exile,
        "Invoke Calamity exiles the spells it cast instead of the graveyard"
    );
}

#[test]
fn a_free_cast_of_a_beam_me_up_card_returns_no_creature() {
    free_cast_open_communications(true);
}

#[test]
fn a_free_cast_of_a_beam_me_up_card_needs_no_creature_at_all() {
    free_cast_open_communications(false);
}

const SCOTTY: &str = "Scotty, Miracle Worker";
const LIER: &str = "Lier, Disciple of the Drowned";
const UNDERWORLD_BREACH: &str = "Underworld Breach";
const KESS: &str = "Kess, Dissident Mage";
const KARADOR: &str = "Karador, Ghost Chieftain";
const REST_IN_PEACE: &str = "Rest in Peace";
const GIANT: &str = "Bonecrusher Giant";
const TWINMAW: &str = "Twinmaw Stormbrood";

struct InsetBoard {
    runner: GameRunner,
    card: ObjectId,
    returned: Option<ObjectId>,
    target: ObjectId,
    counterspell: ObjectId,
}

fn inset_board(name: &str, origin: Zone, supports: &[&str], with_return: bool) -> InsetBoard {
    inset_board_vs(name, origin, supports, with_return, "Counterspell", 2)
}

/// `inset_board` with the opponent's held response card (and its blue mana) chosen.
fn inset_board_vs(
    name: &str,
    origin: Zone,
    supports: &[&str],
    with_return: bool,
    response: &str,
    response_mana: usize,
) -> InsetBoard {
    inset_board_full(
        name,
        origin,
        supports,
        with_return,
        response,
        response_mana,
        &[],
    )
}

/// `inset_board` with `fodder` textless cards staged in P0's graveyard, for an
/// escape cast's "exile three other cards from your graveyard" additional cost
/// (CR 702.138a).
fn inset_board_with_graveyard(
    name: &str,
    origin: Zone,
    supports: &[&str],
    with_return: bool,
    fodder: &[&str],
) -> InsetBoard {
    inset_board_full(
        name,
        origin,
        supports,
        with_return,
        "Counterspell",
        2,
        fodder,
    )
}

fn inset_board_full(
    name: &str,
    origin: Zone,
    supports: &[&str],
    with_return: bool,
    response: &str,
    response_mana: usize,
    fodder: &[&str],
) -> InsetBoard {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    for &support in supports {
        let controller = if support == REST_IN_PEACE { P1 } else { P0 };
        sc.add_real_card(controller, support, Zone::Battlefield, db);
    }
    let card = sc.add_real_card(P0, name, origin, db);
    let returned = with_return.then(|| sc.add_creature(P0, "Grizzly Bears", 2, 2).id());
    // SYNTHETIC 1/6 omen target stand-in: textless, not a printed card.
    let target = sc.add_creature(P1, "Synthetic 1/6 omen target", 1, 6).id();
    let counterspell = sc.add_real_card(P1, response, Zone::Hand, db);
    for name in ["Library A", "Library B", "Library C", "Library D"] {
        sc.add_card_to_library_top(P0, name);
    }
    let pool = if supports.contains(&KARADOR) {
        let mut pool = mana(ManaType::White, 5);
        pool.extend(mana(ManaType::Red, 1));
        pool
    } else {
        mana(ManaType::Red, 2)
    };
    sc.with_mana_pool(P0, pool);
    sc.with_mana_pool(P1, mana(ManaType::Blue, response_mana));
    sc.with_graveyard(P0, fodder);
    InsetBoard {
        runner: sc.build(),
        card,
        returned,
        target,
        counterspell,
    }
}

fn inset_cast_action(runner: &GameRunner, card: ObjectId) -> GameAction {
    GameAction::CastSpell {
        object_id: card,
        card_id: runner.state().objects[&card].card_id,
        targets: vec![],
        payment_mode: CastPaymentMode::Auto,
    }
}

fn offer_inset(runner: &mut GameRunner, card: ObjectId) -> WaitingFor {
    assert!(
        offers_cast_of(runner, card),
        "the public action list offers the card"
    );
    runner
        .act(inset_cast_action(runner, card))
        .expect("cast offer");
    let waiting = runner.state().waiting_for.clone();
    assert!(matches!(
        waiting,
        WaitingFor::CastOffer {
            player: P0,
            kind: CastOfferKind::Adventure { object_id, .. },
        } if object_id == card
    ));
    waiting
}

fn choose_inset(runner: &mut GameRunner) {
    runner
        .act(GameAction::ChooseAdventureFace { creature: false })
        .expect("choose the offered inset spell");
}

fn cast_beam_inset(board: &mut InsetBoard, face: InsetSpellFace) -> CastRecord {
    let InsetBoard {
        runner,
        card,
        returned,
        target,
        ..
    } = board;
    offer_inset(runner, *card);
    assert!(
        !legal_actions(runner.state())
            .contains(&GameAction::ChooseAdventureFace { creature: true }),
        "the creature face needs a separate permission"
    );
    choose_inset(runner);
    let targets = [match face {
        InsetSpellFace::Adventure => TargetRef::Player(P1),
        InsetSpellFace::Omen => TargetRef::Object(*target),
    }];
    let returned = returned.expect("returnable creature");
    let record = drive_cast(
        runner,
        *card,
        CastIntent::returning(returned)
            .targeting(&targets)
            .elect_beam_me_up(),
    );
    // Any other creature the board carries (Lier) is also a legal return; the
    // chosen one must be among the offered choices.
    assert!(
        record
            .return_choices
            .as_ref()
            .is_some_and(|choices| choices.contains(&returned)),
        "the beam return prompt offers the returnable creature"
    );
    assert_eq!(zone(runner, returned), Zone::Hand);
    assert_eq!(mana_spent_on(runner, *card), 2, "{{1}}{{R}}");
    assert_eq!(
        runner.state().objects[&*card].name,
        match face {
            InsetSpellFace::Adventure => "Stomp",
            InsetSpellFace::Omen => "Charring Bite",
        },
    );
    let scotty = runner
        .state()
        .objects
        .values()
        .find(|obj| obj.name == SCOTTY)
        .expect("Scotty granted this cast");
    let granter = ObjectIncarnationRef::of(scotty.id, scotty.incarnation);
    assert!(runner.state().stack.iter().any(|entry| {
        entry.id == *card
            && matches!(
                entry.kind,
                StackEntryKind::Spell {
                    casting_variant: CastingVariant::BeamMeUp {
                        granted_by: Some(source),
                        inset: Some(actual),
                    },
                    ..
                } if source == granter && actual == face
            )
    }));
    record
}

/// Cast the chosen inset face from the graveyard by electing a granted
/// flashback route (Lier), the sibling of `cast_beam_inset`'s beam election.
/// Flashback pays no return-to-hand cost.
fn cast_flashback_inset(board: &mut InsetBoard, face: InsetSpellFace) -> CastRecord {
    let InsetBoard {
        runner,
        card,
        target,
        ..
    } = board;
    offer_inset(runner, *card);
    choose_inset(runner);
    let targets = [match face {
        InsetSpellFace::Adventure => TargetRef::Player(P1),
        InsetSpellFace::Omen => TargetRef::Object(*target),
    }];
    let record = drive_cast(
        runner,
        *card,
        CastIntent::default_choices()
            .targeting(&targets)
            .elect_flashback(),
    );
    assert!(
        record.return_choices.is_none(),
        "flashback pays no return cost"
    );
    assert_eq!(zone(runner, *card), Zone::Stack);
    assert!(
        runner.state().stack.iter().any(|entry| {
            entry.id == *card
                && matches!(
                    entry.kind,
                    StackEntryKind::Spell {
                        casting_variant: CastingVariant::Flashback,
                        ..
                    }
                )
        }),
        "the spell is on the stack under its flashback cost"
    );
    record
}

/// Cast the chosen inset face from the graveyard by electing the granted
/// escape route (Underworld Breach), the sibling of `cast_flashback_inset`'s
/// flashback election. Escape pays no return-to-hand cost; `drive_cast`
/// answers its "exile three other cards from your graveyard" additional cost
/// (CR 702.138a + CR 601.2h).
fn cast_escape_inset(board: &mut InsetBoard, face: InsetSpellFace) -> CastRecord {
    let InsetBoard {
        runner,
        card,
        target,
        ..
    } = board;
    offer_inset(runner, *card);
    choose_inset(runner);
    let targets = [match face {
        InsetSpellFace::Adventure => TargetRef::Player(P1),
        InsetSpellFace::Omen => TargetRef::Object(*target),
    }];
    let record = drive_cast(
        runner,
        *card,
        CastIntent::default_choices()
            .targeting(&targets)
            .elect_escape(),
    );
    assert!(
        record.return_choices.is_none(),
        "escape pays no return cost"
    );
    assert_eq!(zone(runner, *card), Zone::Stack);
    assert!(
        runner.state().stack.iter().any(|entry| {
            entry.id == *card
                && matches!(
                    entry.kind,
                    StackEntryKind::Spell {
                        casting_variant: CastingVariant::Escape,
                        ..
                    }
                )
        }),
        "the spell is on the stack under its escape cost"
    );
    record
}

fn assert_permanent_face(runner: &GameRunner, id: ObjectId, name: &str, expected_zone: Zone) {
    let object = &runner.state().objects[&id];
    assert_eq!(object.zone, expected_zone);
    assert_eq!(object.name, name);
    assert!(object.card_types.core_types.contains(&CoreType::Creature));
}

fn has_adventure_permission(runner: &GameRunner, id: ObjectId) -> bool {
    runner.state().objects[&id]
        .casting_permissions
        .contains(&CastingPermission::AdventureCreature)
}

/// CR 613.1b + CR 109.4: take control of the spell on the stack the way a
/// real steal effect does — a layer-2 `ChangeController` continuous effect.
/// Writing `objects[id].controller` directly does not survive: the next layer
/// flush re-seeds a stack object's controller from its carrier.
fn steal_spell(runner: &mut GameRunner, spell: ObjectId) {
    let source = runner
        .state()
        .objects
        .values()
        .find(|obj| obj.name == SCOTTY)
        .expect("Scotty staged the beam cast")
        .id;
    runner
        .state_mut()
        .add_transient_continuous_effect(
            source,
            P1,
            Duration::UntilEndOfTurn,
            TargetFilter::SpecificObject { id: spell },
            vec![ContinuousModification::ChangeController],
            None,
        )
        .expect("the steal installs");
    flush_layers(runner.state_mut());
}

/// Answer the CR 616.1e stack-exit order with the inset candidate, returning
/// the player the engine asked so a test can prove whose exit it is.
fn choose_inset_exile(runner: &mut GameRunner) -> PlayerId {
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected the stack-exit order, got {:?}",
            runner.state().waiting_for
        );
    };
    let chooser = *player;
    let index = candidates
        .iter()
        .position(|candidate| candidate.description == "Exile it, castable as its creature")
        .expect("the Adventure candidate is offered");
    runner
        .act(GameAction::ChooseReplacement { index })
        .expect("choose the inset exit");
    chooser
}

#[derive(Clone, Copy)]
enum InsetExitOrder {
    Inset,
    Beam,
    RestInPeace,
}

impl InsetExitOrder {
    fn supports(self) -> &'static [&'static str] {
        match self {
            Self::RestInPeace => &[SCOTTY, REST_IN_PEACE],
            Self::Inset | Self::Beam => &[SCOTTY],
        }
    }

    fn index(self, runner: &GameRunner, inset_label: &str) -> usize {
        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = &runner.state().waiting_for
        else {
            panic!(
                "expected stack exit order, got {:?}",
                runner.state().waiting_for
            );
        };
        assert_eq!(*player, P0);
        assert_eq!(candidates[0].description, inset_label);
        assert_eq!(candidates[1].description, "Exile it instead");
        assert_eq!(
            candidates.len(),
            if matches!(self, Self::RestInPeace) {
                3
            } else {
                2
            }
        );
        match self {
            Self::Inset => 0,
            Self::Beam => 1,
            Self::RestInPeace => candidates
                .iter()
                .position(|candidate| candidate.source_name == REST_IN_PEACE)
                .expect("Rest in Peace redirect"),
        }
    }
}

// S1a: CR 616.1e / CR 715.3d: only the Adventure replacement gives permission.
#[test]
fn scotty_stomp_exit_order_controls_adventure_permission() {
    for (order, persist) in [
        (InsetExitOrder::Inset, None),
        (InsetExitOrder::Inset, Some(true)),
        (InsetExitOrder::Beam, Some(false)),
        (InsetExitOrder::RestInPeace, None),
    ] {
        let mut board = inset_board(GIANT, Zone::Graveyard, order.supports(), true);
        let life = board.runner.life(P1);
        cast_beam_inset(&mut board, InsetSpellFace::Adventure);
        pass_until_prompt(&mut board.runner);
        assert_eq!(board.runner.life(P1), life - 2);
        let label = "Exile it, castable as its creature";
        let index = order.index(&board.runner, label);
        let rng = board.runner.state().rng.get_word_pos();
        if let Some(trusted) = persist {
            let state = board.runner.state();
            let ids = state
                .pending_replacement
                .as_ref()
                .unwrap()
                .candidates
                .clone();
            assert_eq!(ids[0].index, u64::MAX - 13);
            assert_eq!(ids[1].index, u64::MAX - 12);
            let saved = if trusted {
                PersistedGameState::capture(state.clone())
            } else {
                PersistedGameState::Raw(Box::new(state.clone()))
            };
            let json = serde_json::to_string(&saved).expect("parked cast serializes");
            let restored = serde_json::from_str::<PersistedGameState>(&json)
                .unwrap()
                .prepare_for_restore(PersistedRestoreFinalization::DeferUntilRehydrated)
                .unwrap()
                .finalize_after_rehydration(|_| Ok(()))
                .unwrap();
            assert_eq!(
                restored.pending_replacement.as_ref().unwrap().candidates,
                ids
            );
            board.runner = GameRunner::from_state(restored);
            assert_eq!(order.index(&board.runner, label), index);
        }
        board
            .runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap();
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
        assert_eq!(
            has_adventure_permission(&board.runner, board.card),
            matches!(order, InsetExitOrder::Inset)
        );
        assert_eq!(board.runner.state().rng.get_word_pos(), rng);
    }
}

// Same journaling boundary as on main for a hand-cast Adventure: a Stack exit is
// raw-moved, not recorded, so there is no recorded inset exit to replay. If Stack
// exits are ever journaled, the command must carry the exit outcome (face, permission).
#[test]
fn a_beam_stomp_stack_exit_is_not_journaled_as_a_zone_change_command() {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    pass_until_prompt(&mut board.runner);
    let label = "Exile it, castable as its creature";
    let index = InsetExitOrder::Inset.index(&board.runner, label);
    board
        .runner
        .act(GameAction::ChooseReplacement { index })
        .unwrap();
    assert_settled(&board.runner);
    assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
    assert!(has_adventure_permission(&board.runner, board.card));

    // REACH: the same journal does record zone changes in this run — the
    // creature paid for the beam me up cast returning from the battlefield to
    // its owner's hand — so the Stack-exit absence below is not vacuous.
    let returned = board.returned.expect("the beam cast returned a creature");
    assert!(
        board
            .runner
            .state()
            .resolved_rules_journal
            .entries()
            .iter()
            .filter_map(|entry| entry.command.as_ref())
            .any(|command| matches!(
                command,
                ResolvedRulesCommand::ZoneChange(change)
                    if change.object.object_id == returned && change.from == Zone::Battlefield
            )),
        "REACH: the journal records the returned creature's battlefield exit, so it is live for the Stack-exit negative"
    );

    assert!(
        !board
            .runner
            .state()
            .resolved_rules_journal
            .entries()
            .iter()
            .filter_map(|entry| entry.command.as_ref())
            .any(|command| matches!(
                command,
                ResolvedRulesCommand::ZoneChange(change)
                    if change.object.object_id == board.card
                        && change.from == Zone::Stack
            )),
        "CR 400.7: the generic zone-command journal excludes Stack exits (zones.rs move_to_zone_with_entry_flags), so a spell's exit outcome is never replayed from a recorded move; the face restore and the CR 715.3d permission live in settle_resolving_spell_exit"
    );
}

/// CR 715.3d + CR 118.9: the exile grant a stolen beam-cast Adventure leaves
/// behind — a normal-cost `ExileWithAltCost` whose `granted_to` names `player`.
fn has_controller_cast_grant(runner: &GameRunner, id: ObjectId, player: PlayerId) -> bool {
    runner.state().objects[&id]
        .casting_permissions
        .iter()
        .any(|permission| match permission {
            CastingPermission::ExileWithAltCost {
                cost: granted_cost,
                cost_provenance,
                granted_to: Some(grantee),
                ..
            } => {
                *grantee == player
                    && *cost_provenance == ExileGrantCostProvenance::NormalCost
                    && *granted_cost == cost(2, &[ManaCostShard::Red])
            }
            _ => false,
        })
}

/// Add the Giant's printed `{2}{R}` to `player`'s pool so a cast refused after
/// this point is refused for authority, not affordability.
fn add_giant_mana(runner: &mut GameRunner, player: PlayerId) {
    let mut units = mana(ManaType::Colorless, 2);
    units.extend(mana(ManaType::Red, 1));
    let index = player.0 as usize;
    for unit in units {
        runner.state_mut().players[index].mana_pool.add(unit);
    }
}

/// CR 505.1: put `player` on the play in a fresh precombat-main priority window
/// with an empty stack, so a sorcery-speed creature cast is legal for them.
fn set_main_phase_window(runner: &mut GameRunner, player: PlayerId) {
    let state = runner.state_mut();
    state.active_player = player;
    state.priority_player = player;
    state.phase = Phase::PreCombatMain;
    state.priority_passes.clear();
    state.waiting_for = WaitingFor::Priority { player };
}

/// Steal the beam-cast Stomp on the stack, let the thief order its CR 616.1e
/// stack exit into the Adventure inset rule, and settle: the Giant is exiled
/// and every control below starts from exactly that state.
fn stolen_stomp_exiled() -> InsetBoard {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    steal_spell(&mut board.runner, board.card);
    assert_eq!(
        board.runner.state().objects[&board.card].controller,
        P1,
        "REACH: the layer-2 steal is live on the stack object"
    );
    pass_until_prompt(&mut board.runner);
    assert_eq!(
        choose_inset_exile(&mut board.runner),
        P1,
        "CR 616.1e: the stolen spell's controller orders its own stack exit"
    );
    assert_settled(&board.runner);
    assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
    board
}

// CR 715.3d + CR 118.9: a beam-cast Adventure belongs to the controller that
// paid the alternative cost. Taking the spell before it resolves exiles it
// under the thief's control, so the thief — not the owner — may play it: the
// inset exit grants the controller the creature face for its printed cost,
// and the owner has no cast even holding the same mana in the same window.
#[test]
fn a_stolen_scotty_stomp_lets_the_controller_not_the_owner_cast_the_giant() {
    let mut thief = stolen_stomp_exiled();
    assert!(
        !has_adventure_permission(&thief.runner, thief.card),
        "CR 715.3d: the owner-only AdventureCreature permission is not granted"
    );
    assert!(
        has_controller_cast_grant(&thief.runner, thief.card, P1),
        "REACH: the exile grant names the spell's controller for {{2}}{{R}}"
    );

    // The thief: active in their precombat main with the Giant's printed cost.
    add_giant_mana(&mut thief.runner, P1);
    set_main_phase_window(&mut thief.runner, P1);
    assert!(
        offers_cast_of(&thief.runner, thief.card),
        "CR 715.3d: the thief holds the creature cast"
    );
    let action = inset_cast_action(&thief.runner, thief.card);
    thief
        .runner
        .act(action)
        .expect("the thief casts the Giant from exile");
    drive_cast(&mut thief.runner, thief.card, CastIntent::default_choices());
    assert_eq!(
        zone(&thief.runner, thief.card),
        Zone::Stack,
        "the Giant is a spell on the stack under its new controller"
    );

    // The owner: the identical exile, mana, and main-phase window, still no cast.
    let mut owner = stolen_stomp_exiled();
    add_giant_mana(&mut owner.runner, P0);
    set_main_phase_window(&mut owner.runner, P0);
    assert!(
        !offers_cast_of(&owner.runner, owner.card),
        "CR 715.3d: the owner has no permission for the stolen card"
    );
    let action = inset_cast_action(&owner.runner, owner.card);
    let refused = owner.runner.act(action);
    assert!(
        refused.is_err(),
        "the owner's cast is refused, got {refused:?}"
    );
    assert_eq!(
        zone(&owner.runner, owner.card),
        Zone::Exile,
        "the refused cast leaves the card in exile"
    );
}

// CR 715.3d: with controller == owner the beam-cast Adventure still grants the
// creature cast — the guard is the stolen owner/controller relation, not the
// beam route itself.
#[test]
fn an_unstolen_scotty_stomp_still_grants_the_adventure_permission() {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    assert_eq!(
        board.runner.state().objects[&board.card].controller,
        P0,
        "REACH: the caster still controls the spell"
    );
    pass_until_prompt(&mut board.runner);
    assert_eq!(choose_inset_exile(&mut board.runner), P0);
    assert_settled(&board.runner);
    assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
    assert!(has_adventure_permission(&board.runner, board.card));
}

// CR 715.3d + CR 118.9 + CR 702.34a: a flashed-back Stomp belongs to the
// controller that paid its flashback cost. Taking the spell before it resolves
// exiles it under the thief's control, so the thief — not the owner — may cast
// the Giant even though no beam me up cost was paid.
#[test]
fn a_stolen_lier_flashback_stomp_lets_the_controller_not_the_owner_cast_the_giant() {
    fn stolen_flashback_exiled() -> InsetBoard {
        let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY, LIER], true);
        cast_flashback_inset(&mut board, InsetSpellFace::Adventure);
        steal_spell(&mut board.runner, board.card);
        assert_eq!(
            board.runner.state().objects[&board.card].controller,
            P1,
            "REACH: the layer-2 steal is live on the stack object"
        );
        pass_until_prompt(&mut board.runner);
        assert_eq!(
            choose_inset_exile(&mut board.runner),
            P1,
            "CR 616.1e: the stolen spell's controller orders its own stack exit"
        );
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
        board
    }

    let mut thief = stolen_flashback_exiled();
    assert!(
        !has_adventure_permission(&thief.runner, thief.card),
        "CR 715.3d: the owner-only AdventureCreature permission is not granted"
    );
    assert!(
        has_controller_cast_grant(&thief.runner, thief.card, P1),
        "REACH: the exile grant names the spell's controller for {{2}}{{R}}"
    );

    // The thief: active in their precombat main with the Giant's printed cost.
    add_giant_mana(&mut thief.runner, P1);
    set_main_phase_window(&mut thief.runner, P1);
    assert!(
        offers_cast_of(&thief.runner, thief.card),
        "CR 715.3d: the thief holds the creature cast"
    );
    let action = inset_cast_action(&thief.runner, thief.card);
    thief
        .runner
        .act(action)
        .expect("the thief casts the Giant from exile");
    drive_cast(&mut thief.runner, thief.card, CastIntent::default_choices());
    assert_eq!(
        zone(&thief.runner, thief.card),
        Zone::Stack,
        "the Giant is a spell on the stack under its new controller"
    );

    // The owner: the identical exile, mana, and main-phase window, still no cast.
    let mut owner = stolen_flashback_exiled();
    add_giant_mana(&mut owner.runner, P0);
    set_main_phase_window(&mut owner.runner, P0);
    assert!(
        !offers_cast_of(&owner.runner, owner.card),
        "CR 715.3d: the owner has no permission for the stolen card"
    );
    let action = inset_cast_action(&owner.runner, owner.card);
    let refused = owner.runner.act(action);
    assert!(
        refused.is_err(),
        "the owner's cast is refused, got {refused:?}"
    );
    assert_eq!(
        zone(&owner.runner, owner.card),
        Zone::Exile,
        "the refused cast leaves the card in exile"
    );
}

// CR 715.3d + CR 702.138a: an escaped Stomp belongs to the controller that
// paid its escape cost (Underworld Breach grants escape to the graveyard card),
// not the card's owner. Taking the spell before it resolves exiles it under the
// thief's control, so the thief — not the owner — may cast the Giant.
#[test]
fn a_stolen_escaped_stomp_lets_the_controller_not_the_owner_cast_the_giant() {
    fn stolen_escape_exiled() -> InsetBoard {
        let mut board = inset_board_with_graveyard(
            GIANT,
            Zone::Graveyard,
            &[SCOTTY, UNDERWORLD_BREACH],
            true,
            &["Escape Fodder A", "Escape Fodder B", "Escape Fodder C"],
        );
        let fodder: Vec<ObjectId> = board.runner.state().players[P0.0 as usize]
            .graveyard
            .iter()
            .copied()
            .filter(|id| *id != board.card)
            .collect();
        assert_eq!(fodder.len(), 3, "REACH: three other graveyard cards staged");
        cast_escape_inset(&mut board, InsetSpellFace::Adventure);
        assert!(
            fodder
                .iter()
                .all(|id| zone(&board.runner, *id) == Zone::Exile),
            "REACH: escape's additional cost exiled the three other cards"
        );
        steal_spell(&mut board.runner, board.card);
        assert_eq!(
            board.runner.state().objects[&board.card].controller,
            P1,
            "REACH: the layer-2 steal is live on the stack object"
        );
        pass_until_prompt(&mut board.runner);
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
        board
    }

    let mut thief = stolen_escape_exiled();
    assert!(
        !has_adventure_permission(&thief.runner, thief.card),
        "CR 715.3d: the owner-only AdventureCreature permission is not granted"
    );
    assert!(
        has_controller_cast_grant(&thief.runner, thief.card, P1),
        "REACH: the exile grant names the spell's controller for {{2}}{{R}}"
    );

    // The thief: active in their precombat main with the Giant's printed cost.
    add_giant_mana(&mut thief.runner, P1);
    set_main_phase_window(&mut thief.runner, P1);
    assert!(
        offers_cast_of(&thief.runner, thief.card),
        "CR 715.3d: the thief holds the creature cast"
    );
    let action = inset_cast_action(&thief.runner, thief.card);
    thief
        .runner
        .act(action)
        .expect("the thief casts the Giant from exile");
    drive_cast(&mut thief.runner, thief.card, CastIntent::default_choices());
    assert_eq!(
        zone(&thief.runner, thief.card),
        Zone::Stack,
        "the Giant is a spell on the stack under its new controller"
    );

    // The owner: the identical exile, mana, and main-phase window, still no cast.
    let mut owner = stolen_escape_exiled();
    add_giant_mana(&mut owner.runner, P0);
    set_main_phase_window(&mut owner.runner, P0);
    assert!(
        !offers_cast_of(&owner.runner, owner.card),
        "CR 715.3d: the owner has no permission for the stolen card"
    );
    let action = inset_cast_action(&owner.runner, owner.card);
    let refused = owner.runner.act(action);
    assert!(
        refused.is_err(),
        "the owner's cast is refused, got {refused:?}"
    );
    assert_eq!(
        zone(&owner.runner, owner.card),
        Zone::Exile,
        "the refused cast leaves the card in exile"
    );
}

#[test]
fn countered_scotty_stomp_reverts_to_giant_without_adventure_permission() {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    let life = board.runner.life(P1);
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    board.runner.act(GameAction::PassPriority).unwrap();
    cast_with(
        &mut board.runner,
        board.counterspell,
        CastIntent::default_choices().targeting(&[TargetRef::Object(board.card)]),
    );
    pass_until_prompt(&mut board.runner);
    assert_settled(&board.runner);
    assert_eq!(board.runner.life(P1), life, "Stomp was countered");
    assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
    assert!(!has_adventure_permission(&board.runner, board.card));
}

// CR 715.4 + CR 720.4: a beam-cast inset spell removed from the stack by an
// effect other than its own resolution (Commit puts it into the library,
// Unsubstantiate returns it to hand) is exiled by the paid beam rule showing
// its normal face, with no Adventure permission.
#[test]
fn external_stack_exits_of_a_scotty_cast_inset_spell_exile_the_normal_face() {
    for (response, mana_paid, target_face) in [
        ("Commit", 4, InsetSpellFace::Adventure),
        ("Unsubstantiate", 2, InsetSpellFace::Adventure),
        ("Commit", 4, InsetSpellFace::Omen),
    ] {
        let name = match target_face {
            InsetSpellFace::Adventure => GIANT,
            InsetSpellFace::Omen => TWINMAW,
        };
        let mut board = inset_board_vs(name, Zone::Graveyard, &[SCOTTY], true, response, mana_paid);
        cast_beam_inset(&mut board, target_face);
        board.runner.act(GameAction::PassPriority).unwrap();
        cast_with(
            &mut board.runner,
            board.counterspell,
            CastIntent::default_choices().targeting(&[TargetRef::Object(board.card)]),
        );
        pass_until_prompt(&mut board.runner);
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, name, Zone::Exile);
        assert!(
            !has_adventure_permission(&board.runner, board.card),
            "{response}: only the resolution rule grants the permission"
        );
    }
}

// S1b: CR 720.3d + CR 701.24c: applying the Omen replacement owes one
// shuffle even when beam subsequently redirects the move out of the library.
#[test]
fn scotty_omen_exit_order_controls_whether_the_library_is_shuffled() {
    for order in [
        InsetExitOrder::Inset,
        InsetExitOrder::Beam,
        InsetExitOrder::RestInPeace,
    ] {
        let mut board = inset_board(TWINMAW, Zone::Graveyard, order.supports(), true);
        cast_beam_inset(&mut board, InsetSpellFace::Omen);
        pass_until_prompt(&mut board.runner);
        assert_eq!(board.runner.state().objects[&board.target].damage_marked, 5);
        let index = order.index(&board.runner, "Shuffle it into its owner's library");
        let mut expected = board.runner.state().clone();
        if matches!(order, InsetExitOrder::Inset) {
            engine::game::library::resolve_and_apply_library_shuffle(
                &mut expected,
                P0,
                &mut Vec::new(),
            )
            .unwrap();
        }
        board
            .runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap();
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, TWINMAW, Zone::Exile);
        assert_eq!(
            board.runner.state().rng.get_word_pos(),
            expected.rng.get_word_pos()
        );
        assert_eq!(board.runner.state().library_of(P0), expected.library_of(P0));
    }
}

#[test]
fn scotty_and_karador_offer_both_faces_of_the_omen_card() {
    let InsetBoard {
        mut runner, card, ..
    } = inset_board(TWINMAW, Zone::Graveyard, &[SCOTTY, KARADOR], false);
    offer_inset(&mut runner, card);
    let actions = legal_actions(runner.state());
    for creature in [false, true] {
        assert!(actions.contains(&GameAction::ChooseAdventureFace { creature }));
    }
    runner
        .act(GameAction::ChooseAdventureFace { creature: true })
        .unwrap();
    drive_cast(&mut runner, card, CastIntent::default_choices());
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_permanent_face(&runner, card, TWINMAW, Zone::Battlefield);
}

// S1c: The ordinary hand cast has only the CR 715.3d outcome.
#[test]
fn hand_cast_stomp_exiles_with_permission_without_an_order_prompt() {
    let InsetBoard {
        mut runner, card, ..
    } = inset_board(GIANT, Zone::Hand, &[], false);
    let life = runner.life(P1);
    offer_inset(&mut runner, card);
    choose_inset(&mut runner);
    drive_cast(
        &mut runner,
        card,
        CastIntent::default_choices().targeting(&[TargetRef::Player(P1)]),
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(runner.life(P1), life - 2);
    assert_permanent_face(&runner, card, GIANT, Zone::Exile);
    assert!(has_adventure_permission(&runner, card));
}

// S1d: CR 733.1: Cancelling the cast reverses the face election and leaves
// the card in its origin zone; no part of the cost was paid.
#[test]
fn cancelling_stomp_at_the_beam_return_prompt_restores_the_graveyard_giant() {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    let card = board.card;
    offer_inset(&mut board.runner, card);
    choose_inset(&mut board.runner);
    assert!(matches!(
        board.runner.state().waiting_for,
        WaitingFor::TargetSelection { .. }
    ));
    board
        .runner
        .act(GameAction::ChooseTarget {
            target: Some(TargetRef::Player(P1)),
        })
        .unwrap();
    assert!(matches!(
        board.runner.state().waiting_for,
        WaitingFor::PayCost {
            kind: PayCostKind::ReturnToHand,
            ..
        }
    ));
    board
        .runner
        .act(GameAction::CancelCast)
        .expect("cancel at return cost");
    assert_settled(&board.runner);
    assert_permanent_face(&board.runner, card, GIANT, Zone::Graveyard);
    assert_eq!(pool_total(&board.runner, P0), 2);
    assert_eq!(
        zone(&board.runner, board.returned.unwrap()),
        Zone::Battlefield
    );
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    pass_until_prompt(&mut board.runner);
    board
        .runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_settled(&board.runner);
    assert!(has_adventure_permission(&board.runner, card));
}

// S1e: Offer parity is tested at CastSpell, not by answering a missing prompt.
#[test]
fn graveyard_stomp_offer_needs_a_payable_beam_route() {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    pass_until_prompt(&mut board.runner);
    board
        .runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_settled(&board.runner);
    assert!(has_adventure_permission(&board.runner, board.card));

    for (supports, with_return) in [(&[SCOTTY][..], false), (&[][..], true)] {
        let InsetBoard {
            mut runner, card, ..
        } = inset_board(GIANT, Zone::Graveyard, supports, with_return);
        assert!(!offers_cast_of(&runner, card));
        assert!(runner.act(inset_cast_action(&runner, card)).is_err());
        assert_settled(&runner);
        assert_permanent_face(&runner, card, GIANT, Zone::Graveyard);
        assert_eq!(pool_total(&runner, P0), 2);
    }

    let InsetBoard {
        mut runner, card, ..
    } = inset_board(GIANT, Zone::Graveyard, &[KARADOR], false);
    // The creature-only grant goes directly to the Giant; drive_cast rejects any face prompt.
    cast_with(&mut runner, card, CastIntent::default_choices());
    assert_permanent_face(&runner, card, GIANT, Zone::Stack);
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_permanent_face(&runner, card, GIANT, Zone::Battlefield);
}

// S1f: The no-return case deliberately fabricates a prompt to probe the
// handler. The stale-return case starts from a real CastSpell offer.
#[test]
fn refusing_graveyard_stomp_restores_the_normal_face_and_layout() {
    for legitimate_offer in [false, true] {
        let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], legitimate_offer);
        let waiting = if legitimate_offer {
            let waiting = offer_inset(&mut board.runner, board.card);
            send_to_graveyard(&mut board.runner, board.returned.unwrap());
            waiting
        } else {
            let waiting = WaitingFor::CastOffer {
                player: P0,
                kind: CastOfferKind::Adventure {
                    object_id: board.card,
                    card_id: board.runner.state().objects[&board.card].card_id,
                    payment_mode: CastPaymentMode::Auto,
                },
            };
            board.runner.state_mut().waiting_for = waiting.clone();
            waiting
        };
        assert!(board
            .runner
            .act(GameAction::ChooseAdventureFace { creature: false })
            .is_err());
        assert_eq!(board.runner.state().waiting_for, waiting);
        assert!(board.runner.state().stack.is_empty());
        assert_eq!(pool_total(&board.runner, P0), 2);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Graveyard);
        let back = board.runner.state().objects[&board.card]
            .back_face
            .as_ref()
            .unwrap();
        assert_eq!(
            back.layout_kind,
            Some(engine::types::card::LayoutKind::Adventure)
        );
        assert_eq!(back.name, "Stomp");
    }

    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY], true);
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    pass_until_prompt(&mut board.runner);
    board
        .runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_settled(&board.runner);
}

// S1g: Lier's flashback grant admits Bonecrusher Giant's Adventure face in the
// graveyard (Lier's 2025-10-02 ruling: "you can cast Stomp with flashback, but
// not Bonecrusher Giant"), so the menu offers the flashback election beside the
// beam election instead of hiding it.
#[test]
fn scotty_and_lier_offer_flashback_beside_beam_for_stomp() {
    for order in [InsetExitOrder::Inset, InsetExitOrder::Beam] {
        let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY, LIER], true);
        let life = board.runner.life(P1);
        let record = cast_beam_inset(&mut board, InsetSpellFace::Adventure);
        // CR 715.3a + CR 702.34a: the chosen face is judged by its own
        // characteristics, so every route it admits is an election.
        let options = record
            .variant_options
            .expect("beam and flashback both offered for Stomp");
        assert!(
            options
                .iter()
                .any(|option| matches!(option.variant, CastingVariant::BeamMeUp { .. })),
            "the beam election is offered: {options:?}"
        );
        assert!(
            options
                .iter()
                .any(|option| matches!(option.variant, CastingVariant::Flashback)),
            "Lier's flashback election is offered for the Adventure face: {options:?}"
        );
        pass_until_prompt(&mut board.runner);
        let index = order.index(&board.runner, "Exile it, castable as its creature");
        board
            .runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap();
        assert_settled(&board.runner);
        assert_eq!(board.runner.life(P1), life - 2);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
        assert_eq!(
            has_adventure_permission(&board.runner, board.card),
            matches!(order, InsetExitOrder::Inset)
        );
    }
}

/// S1k (CR 715.3d + CR 616.1e): Kess's exile rider is a STATIC destination
/// selection, not a competing replacement rule, so her graveyard permission is
/// not offered for Bonecrusher Giant's Adventure face beside Scotty's beam me
/// up route — electing it would silently drop the player's Adventure exit
/// choice. The beam cast, with the Adventure replacement chosen, still leaves
/// the card exiled with the later creature cast permission.
#[test]
fn kess_is_not_offered_for_stomp_beside_beam_me_up() {
    let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY, KESS], true);
    let kess = board
        .runner
        .state()
        .objects
        .values()
        .find(|obj| obj.name == KESS)
        .expect("Kess is on the battlefield")
        .id;
    assert!(
        board.runner.state().objects[&kess]
            .static_definitions
            .iter_all()
            .any(|definition| matches!(
                definition.mode,
                StaticMode::GraveyardCastPermission {
                    graveyard_destination_replacement: Some(Zone::Exile),
                    ..
                }
            )),
        "REACH: Kess carries the static exile destination"
    );

    let life = board.runner.life(P1);
    let record = cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    if let Some(options) = record.variant_options.as_ref() {
        assert!(
            options
                .iter()
                .any(|option| matches!(option.variant, CastingVariant::BeamMeUp { .. })),
            "the beam election is still offered: {options:?}"
        );
        assert!(
            options
                .iter()
                .all(|option| matches!(option.variant, CastingVariant::BeamMeUp { .. })),
            "Kess's static exile destination is not offered for the Adventure face: {options:?}"
        );
    }
    pass_until_prompt(&mut board.runner);
    assert_eq!(board.runner.life(P1), life - 2, "Stomp dealt its damage");
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &board.runner.state().waiting_for
    else {
        panic!(
            "expected the Adventure exit order, got {:?}",
            board.runner.state().waiting_for
        );
    };
    assert_eq!(*player, P0);
    assert_eq!(candidates.len(), 2, "{candidates:?}");
    assert_eq!(
        candidates[0].description,
        "Exile it, castable as its creature"
    );
    assert_eq!(candidates[1].description, "Exile it instead");
    board
        .runner
        .act(GameAction::ChooseReplacement { index: 0 })
        .unwrap();
    assert_settled(&board.runner);
    assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
    assert!(
        has_adventure_permission(&board.runner, board.card),
        "the later Bonecrusher Giant cast stays available"
    );
}

/// S1h: CR 715.3d + CR 702.34a + CR 616.1e: Stomp shows its Adventure face on
/// the stack however it was paid for, so a flashed-back Stomp still offers the
/// Adventure replacement beside flashback's exile-instead, and the card leaves
/// the stack as the Bonecrusher Giant. Only the Adventure rule grants the
/// exile-cast permission.
#[test]
fn flashed_back_stomp_offers_the_inset_exit_beside_flashbacks_exile() {
    for choose_adventure in [true, false] {
        let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY, LIER], true);
        let life = board.runner.life(P1);
        offer_inset(&mut board.runner, board.card);
        choose_inset(&mut board.runner);
        let record = drive_cast(
            &mut board.runner,
            board.card,
            CastIntent::default_choices()
                .targeting(&[TargetRef::Player(P1)])
                .elect_flashback(),
        );
        let options = record
            .variant_options
            .expect("beam and flashback both offered for Stomp");
        assert!(
            options
                .iter()
                .any(|option| matches!(option.variant, CastingVariant::Flashback)),
            "Lier's flashback election is offered: {options:?}"
        );
        pass_until_prompt(&mut board.runner);
        assert_eq!(board.runner.life(P1), life - 2, "Stomp dealt its damage");
        let WaitingFor::ReplacementChoice {
            player, candidates, ..
        } = &board.runner.state().waiting_for
        else {
            panic!(
                "expected the stack exit order for the flashed-back Stomp, got {:?}",
                board.runner.state().waiting_for
            );
        };
        assert_eq!(*player, P0);
        assert_eq!(
            candidates.len(),
            2,
            "the Adventure replacement competes with flashback's exile: {candidates:?}"
        );
        assert_eq!(
            candidates[0].description,
            "Exile it, castable as its creature"
        );
        assert_eq!(candidates[1].description, "Exile it instead");
        let index = if choose_adventure { 0 } else { 1 };
        board
            .runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap();
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
        assert_eq!(
            has_adventure_permission(&board.runner, board.card),
            choose_adventure,
            "only the Adventure rule grants the exile-cast permission"
        );
    }
}

/// S1i: CR 702.34a + CR 715.4 + CR 400.7: a flashed-back Stomp returned to
/// hand (Lier makes spells uncounterable) leaves the stack as the Bonecrusher
/// Giant in exile — flashback's exile replaces the move, and the Adventure
/// face was only the stack's.
#[test]
fn bounced_flashed_back_stomp_exiles_the_giant_without_permission() {
    let mut board = inset_board_vs(
        GIANT,
        Zone::Graveyard,
        &[SCOTTY, LIER],
        true,
        "Unsubstantiate",
        2,
    );
    offer_inset(&mut board.runner, board.card);
    choose_inset(&mut board.runner);
    drive_cast(
        &mut board.runner,
        board.card,
        CastIntent::default_choices()
            .targeting(&[TargetRef::Player(P1)])
            .elect_flashback(),
    );
    assert_eq!(
        board.runner.state().objects[&board.card].name,
        "Stomp",
        "reach-guard: the spell shows the Adventure face while on the stack"
    );
    board.runner.act(GameAction::PassPriority).unwrap();
    cast_with(
        &mut board.runner,
        board.counterspell,
        CastIntent::default_choices().targeting(&[TargetRef::Object(board.card)]),
    );
    pass_until_prompt(&mut board.runner);
    assert_settled(&board.runner);
    assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
    assert!(!has_adventure_permission(&board.runner, board.card));
}

/// S1j: CR 118.3 + CR 601.2h: Tinker's "sacrifice an artifact" is a required
/// additional cost paid with a battlefield permanent, and beam me up's creature
/// return is prompted as its own leg; each prompt excludes only what the other
/// already selected. A listed payment can therefore strand the return (the
/// sacrifice could name the only returnable creature), so the beam me up cast
/// is not offered at all — with Memnite alone and beside a spare artifact too.
/// Tinker stays castable by its other routes.
#[test]
fn beam_me_up_is_not_offered_beside_a_required_object_paid_cost() {
    fn stage(with_spare_artifact: bool) -> (GameRunner, ObjectId, ObjectId) {
        let mut sc = GameScenario::new();
        sc.at_phase(Phase::PreCombatMain);
        let db = shared_card_db().expect("the integration card database");
        sc.add_real_card(P0, "Scotty, Miracle Worker", Zone::Battlefield, db);
        let tinker = sc.add_real_card(P0, "Tinker", Zone::Graveyard, db);
        let memnite = sc.add_real_card(P0, "Memnite", Zone::Battlefield, db);
        if with_spare_artifact {
            sc.add_real_card(P0, "Ornithopter", Zone::Battlefield, db);
        }
        sc.add_card_to_library_top(P0, "Library Card");
        sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
        let mut runner = sc.build();
        runner.state_mut().layers_dirty.mark_full();
        evaluate_layers(runner.state_mut());
        (runner, tinker, memnite)
    }

    for with_spare_artifact in [false, true] {
        let (mut runner, tinker, memnite) = stage(with_spare_artifact);
        // Reach guards: the beam me up alternative cost exists, and Memnite is a
        // legal return through Tinker's own granted instance.
        assert_eq!(
            effective_beam_me_up_cost(runner.state(), tinker),
            Some(cost(2, &[ManaCostShard::Blue])),
            "REACH: effective beam me up cost"
        );
        assert!(
            can_be_beamed_up(
                runner.state(),
                memnite,
                beam_me_up_granted_by(runner.state(), tinker),
            ),
            "REACH: Memnite is a legal beam me up return"
        );
        assert!(
            !offers_cast_of(&runner, tinker),
            "Tinker's required sacrifice is paid with battlefield permanents, so \
             the beam me up cast is not offered (spare artifact: {with_spare_artifact})"
        );
        assert_settled(&runner);
        assert_eq!(zone(&runner, tinker), Zone::Graveyard);
        assert_eq!(zone(&runner, memnite), Zone::Battlefield);
        assert_eq!(pool_total(&runner, P0), 3);

        // CR 118.3 + CR 601.2h: the candidate list is not the only entrance. A
        // hand-built CastSpell must be refused by the dispatch seam, before the
        // spell is announced or any cost is paid: zones and mana are untouched.
        let object_zones = |runner: &GameRunner| -> Vec<(ObjectId, Zone)> {
            let mut zones: Vec<(ObjectId, Zone)> = runner
                .state()
                .objects
                .values()
                .map(|obj| (obj.id, obj.zone))
                .collect();
            zones.sort_unstable_by_key(|(id, _)| *id);
            zones
        };
        let card_id = runner.state().objects[&tinker].card_id;
        let zones_before = object_zones(&runner);
        let hand_before = set(&hand(&runner, P0));
        let result = runner.act(GameAction::CastSpell {
            object_id: tinker,
            card_id,
            targets: vec![],
            payment_mode: CastPaymentMode::Auto,
        });
        let Err(error) = result else {
            panic!(
                "a direct CastSpell must refuse the fenced beam me up route \
                 (spare artifact: {with_spare_artifact})"
            );
        };
        assert!(
            error
                .to_string()
                .contains("required additional cost is paid with battlefield permanents"),
            "the refusal names the fenced route: {error}"
        );
        assert_eq!(
            object_zones(&runner),
            zones_before,
            "no object changed zone"
        );
        assert_eq!(
            set(&hand(&runner, P0)),
            hand_before,
            "the hand is unchanged"
        );
        assert_eq!(pool_total(&runner, P0), 3, "the mana pool is unchanged");
        assert_settled(&runner);
    }
}

/// CR 603.10a + CR 715.4: casting Stomp from the graveyard moves the CARD out of
/// the graveyard, so "whenever a creature card leaves your graveyard" (Syr
/// Konrad) looks back at the normal-face Bonecrusher Giant creature card, not
/// at the Stomp instant that exists only on the stack.
#[test]
fn beam_cast_stomp_leaving_the_graveyard_triggers_syr_konrad_as_a_creature_card() {
    let mut board = inset_board(
        GIANT,
        Zone::Graveyard,
        &[SCOTTY, "Syr Konrad, the Grim"],
        true,
    );
    cast_beam_inset(&mut board, InsetSpellFace::Adventure);
    let state = board.runner.state();
    let konrad = state
        .objects
        .values()
        .find(|obj| obj.name == "Syr Konrad, the Grim")
        .expect("Konrad on the battlefield")
        .id;
    assert_eq!(
        state.stack.front().map(|entry| entry.id),
        Some(board.card),
        "reach-guard: Stomp is the bottom stack entry"
    );
    let konrad_triggers = state
        .stack
        .iter()
        .filter(|entry| {
            entry.source_id == konrad
                && matches!(entry.kind, StackEntryKind::TriggeredAbility { .. })
        })
        .count();
    assert_eq!(
        konrad_triggers, 1,
        "exactly one Konrad leaves-your-graveyard trigger above Stomp"
    );
}

const ROD_OF_ABSORPTION: &str = "Rod of Absorption";

#[derive(Clone, Copy, Debug)]
enum RodExitOrder {
    Rod,
    Inset,
    Beam,
}

/// One exile-instead rule on a beam-cast spell's default stack-to-graveyard
/// move, by the label its replacement prompt shows. `expected` is the number
/// of competing rules the prompt must offer (3 for an inset spell, 2 for an
/// ordinary one).
fn beam_exit_candidate(runner: &GameRunner, label: &str, expected: usize) -> usize {
    let WaitingFor::ReplacementChoice {
        player, candidates, ..
    } = &runner.state().waiting_for
    else {
        panic!(
            "expected stack exit order, got {:?}",
            runner.state().waiting_for
        );
    };
    assert_eq!(*player, P0);
    assert_eq!(
        candidates.len(),
        expected,
        "every applicable exile-instead rule is offered: {candidates:?}"
    );
    candidates
        .iter()
        .position(|candidate| candidate.description == label)
        .unwrap_or_else(|| panic!("no candidate labelled {label:?}: {candidates:?}"))
}

/// Every exile-instead rule on the beam-cast inset spell's default
/// stack-to-graveyard move.
fn rod_exit_candidate(runner: &GameRunner, label: &str) -> usize {
    beam_exit_candidate(runner, label, 3)
}

/// The paid beam rule alone competes with Rod's rider for an ordinary
/// beam-cast spell (no inset rule).
fn plain_beam_exit_candidate(runner: &GameRunner, label: &str) -> usize {
    beam_exit_candidate(runner, label, 2)
}

fn rod_linked_cards(runner: &GameRunner, spell: ObjectId) -> usize {
    let rod = runner
        .state()
        .objects
        .values()
        .find(|obj| obj.name == ROD_OF_ABSORPTION)
        .expect("Rod of Absorption on the battlefield")
        .id;
    engine::game::players::linked_exile_cards_for_source(runner.state(), rod)
        .iter()
        .filter(|linked| linked.exiled_id == spell)
        .count()
}

// CR 616.1e + CR 614.1a + CR 608.2n + CR 715.3d: Rod of Absorption's
// exile-instead rider on a beam-cast Adventure spell competes with the
// Adventure rule and the paid beam rule; only the chosen one applies.
#[test]
fn rod_of_absorption_is_a_third_exit_candidate_for_a_beam_cast_stomp() {
    for order in [RodExitOrder::Rod, RodExitOrder::Inset, RodExitOrder::Beam] {
        let mut board = inset_board(GIANT, Zone::Graveyard, &[SCOTTY, ROD_OF_ABSORPTION], true);
        cast_beam_inset(&mut board, InsetSpellFace::Adventure);
        pass_until_prompt(&mut board.runner);
        let inset = rod_exit_candidate(&board.runner, "Exile it, castable as its creature");
        let beam = rod_exit_candidate(&board.runner, "Exile it instead");
        let rod = rod_exit_candidate(
            &board.runner,
            "Exile it instead of putting it into a graveyard",
        );
        let index = match order {
            RodExitOrder::Rod => rod,
            RodExitOrder::Inset => inset,
            RodExitOrder::Beam => beam,
        };
        board
            .runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap();
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, GIANT, Zone::Exile);
        assert_eq!(
            has_adventure_permission(&board.runner, board.card),
            matches!(order, RodExitOrder::Inset),
            "{order:?}: only the Adventure rule grants the creature permission"
        );
        assert_eq!(
            rod_linked_cards(&board.runner, board.card),
            usize::from(matches!(order, RodExitOrder::Rod)),
            "{order:?}: only Rod's rule exiles the spell with Rod"
        );
    }
}

// CR 616.1e + CR 720.3d + CR 701.24c: the Omen rule alone owes the shuffle;
// choosing Rod first exiles the spell with Rod and shuffles nothing.
#[test]
fn rod_of_absorption_first_exiles_a_beam_cast_omen_without_a_shuffle() {
    for order in [RodExitOrder::Rod, RodExitOrder::Inset] {
        let mut board = inset_board(TWINMAW, Zone::Graveyard, &[SCOTTY, ROD_OF_ABSORPTION], true);
        cast_beam_inset(&mut board, InsetSpellFace::Omen);
        pass_until_prompt(&mut board.runner);
        let index = match order {
            RodExitOrder::Rod => rod_exit_candidate(
                &board.runner,
                "Exile it instead of putting it into a graveyard",
            ),
            _ => rod_exit_candidate(&board.runner, "Shuffle it into its owner's library"),
        };
        let mut expected = board.runner.state().clone();
        if matches!(order, RodExitOrder::Inset) {
            engine::game::library::resolve_and_apply_library_shuffle(
                &mut expected,
                P0,
                &mut Vec::new(),
            )
            .unwrap();
        }
        board
            .runner
            .act(GameAction::ChooseReplacement { index })
            .unwrap();
        assert_settled(&board.runner);
        assert_permanent_face(&board.runner, board.card, TWINMAW, Zone::Exile);
        assert_eq!(
            board.runner.state().rng.get_word_pos(),
            expected.rng.get_word_pos(),
            "{order:?}"
        );
        assert_eq!(
            rod_linked_cards(&board.runner, board.card),
            usize::from(matches!(order, RodExitOrder::Rod))
        );
    }
}

/// P0 beam-casts the ordinary sorcery Open Communications from the graveyard.
/// `rod_controlled_by` puts Rod of Absorption on that player's battlefield.
struct PlainBeamBoard {
    runner: GameRunner,
    card: ObjectId,
    returned: ObjectId,
}

fn plain_beam_board(rod_controlled_by: Option<PlayerId>) -> PlainBeamBoard {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    if let Some(controller) = rod_controlled_by {
        sc.add_real_card(controller, ROD_OF_ABSORPTION, Zone::Battlefield, db);
    }
    // Open Communications draws a card as it resolves.
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
    PlainBeamBoard {
        runner: sc.build(),
        card,
        returned,
    }
}

// CR 616.1e + CR 614.1a + CR 607.2b + CR 608.2n: an ordinary beam-cast
// sorcery's default graveyard move offers both the paid beam exile rule and
// Rod of Absorption's "as it resolves" rider; choosing Rod exiles the card
// with Rod.
#[test]
fn rod_of_absorption_exiles_an_ordinary_beam_cast_sorcery_when_chosen() {
    let mut board = plain_beam_board(Some(P1));
    cast_with(
        &mut board.runner,
        board.card,
        CastIntent::returning(board.returned),
    );
    pass_until_prompt(&mut board.runner);
    let rod = plain_beam_exit_candidate(
        &board.runner,
        "Exile it instead of putting it into a graveyard",
    );
    board
        .runner
        .act(GameAction::ChooseReplacement { index: rod })
        .unwrap();
    assert_settled(&board.runner);
    assert_eq!(zone(&board.runner, board.card), Zone::Exile);
    assert_eq!(
        rod_linked_cards(&board.runner, board.card),
        1,
        "Rod's replacement was applied, so the card is exiled with Rod"
    );
}

// CR 616.1e + CR 607.2b: choosing the paid beam rule instead leaves the card
// in exile but NOT linked to Rod — only the applied replacement links.
#[test]
fn beam_exile_chosen_over_rod_leaves_the_ordinary_beam_cast_sorcery_unlinked() {
    let mut board = plain_beam_board(Some(P1));
    cast_with(
        &mut board.runner,
        board.card,
        CastIntent::returning(board.returned),
    );
    pass_until_prompt(&mut board.runner);
    let beam = plain_beam_exit_candidate(&board.runner, "Exile it instead");
    board
        .runner
        .act(GameAction::ChooseReplacement { index: beam })
        .unwrap();
    assert_settled(&board.runner);
    assert_eq!(zone(&board.runner, board.card), Zone::Exile);
    assert_eq!(
        rod_linked_cards(&board.runner, board.card),
        0,
        "the beam rule exiled the card, so Rod never linked it"
    );
}

// CR 614.1a + CR 608.2n: with no Rod in play the paid beam rule is the sole
// replacement, so it applies without prompting.
#[test]
fn without_rod_an_ordinary_beam_cast_sorcery_exiles_without_a_prompt() {
    let mut board = plain_beam_board(None);
    cast_with(
        &mut board.runner,
        board.card,
        CastIntent::returning(board.returned),
    );
    pass_until_prompt(&mut board.runner);
    assert_settled(&board.runner);
    assert!(
        !matches!(
            board.runner.state().waiting_for,
            WaitingFor::ReplacementChoice { .. }
        ),
        "one applicable replacement applies without a CR 616.1 choice"
    );
    assert_eq!(zone(&board.runner, board.card), Zone::Exile);
}

// CR 701.6a + CR 614.1a + CR 608.2n: a countered beam-cast spell never
// resolves, so Rod's "as it resolves" rider is not a candidate — the paid beam
// rule still exiles it, with no Rod link and no prompt.
#[test]
fn countered_ordinary_beam_cast_sorcery_exiles_without_a_rod_link() {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    let card = sorcery_in_graveyard(&mut sc, P0, "Open Communications", db);
    let returned = sc.add_creature(P0, "Grizzly Bears", 2, 2).id();
    sc.add_real_card(P1, ROD_OF_ABSORPTION, Zone::Battlefield, db);
    let counterspell = sc.add_real_card(P1, "Counterspell", Zone::Hand, db);
    sc.add_card_to_library_top(P0, "Library Card");
    sc.with_mana_pool(P0, mana(ManaType::Blue, 3));
    sc.with_mana_pool(P1, mana(ManaType::Blue, 2));
    let mut runner = sc.build();

    cast_with(&mut runner, card, CastIntent::returning(returned));
    runner.act(GameAction::PassPriority).expect("P0 passes");
    assert!(
        matches!(runner.state().waiting_for, WaitingFor::Priority { player } if player == P1),
        "P1 holds priority"
    );
    let spell_target = [TargetRef::Object(card)];
    cast_with(
        &mut runner,
        counterspell,
        CastIntent {
            targets: &spell_target,
            returned: None,
            distribution: None,
            variant: None,
        },
    );
    pass_until_prompt(&mut runner);
    assert_settled(&runner);
    assert_eq!(
        set(&hand(&runner, P0)),
        set(&[returned]),
        "REACH: the countered spell never resolved — no card was drawn; \
         only the creature returned for the beam cost is in hand"
    );
    assert_eq!(zone(&runner, card), Zone::Exile);
    assert_eq!(
        rod_linked_cards(&runner, card),
        0,
        "a counter is not a resolving move, so Rod never links the card"
    );
}

// ---------------------------------------------------------------------------
// F6 discovery gate: no beam me up source anywhere on the board means the
// graveyard route opens for neither an Adventure card's inset face nor a modal
// DFC's spell back face, while Scotty's grant still opens it for both. The
// cheap `object_could_have_beam_me_up` gate in front of discovery must never
// turn a real grant into a missed offer.
// ---------------------------------------------------------------------------

/// Positive control for [`beam_discovery_board`]: the pool shared by both
/// boards pays every graveyard card's printed cost, so each negative in the
/// F6 test fails for the missing grant, not for an unpayable cost.
fn assert_discovery_costs_payable(runner: &GameRunner) {
    let pool = &runner.state().players[P0.0 as usize].mana_pool;
    let total = pool_total(runner, P0);
    for (label, printed) in [
        (
            "Halvar, God of Battle {2}{W}{W}",
            cost(2, &[ManaCostShard::White, ManaCostShard::White]),
        ),
        (
            "Sword of the Realms {1}{W}",
            cost(1, &[ManaCostShard::White]),
        ),
        ("Bonecrusher Giant {2}{R}", cost(2, &[ManaCostShard::Red])),
        ("Stomp {1}{R}", cost(1, &[ManaCostShard::Red])),
        (
            "Search for Blex {2}{B}{B}",
            cost(2, &[ManaCostShard::Black, ManaCostShard::Black]),
        ),
        ("Blex, Vexing Pest {2}{G}", cost(2, &[ManaCostShard::Green])),
    ] {
        assert!(
            engine::game::mana_payment::can_pay(pool, &printed),
            "{label} is payable from the shared pool ({total} mana)"
        );
    }
}

/// P0's graveyard holds Bonecrusher Giant (a creature whose inset spell face
/// is Stomp), Blex, Vexing Pest (a creature whose modal back face, Search for
/// Blex, is a sorcery) and Halvar, God of Battle (a modal DFC whose back face,
/// Sword of the Realms, carries a static that cannot grant beam me up), with
/// Grizzly Bears on the battlefield. Both boards carry the same pool, enough to
/// pay every one of those printed costs; `with_scotty`'s only difference is
/// Scotty, Miracle Worker, the beam me up source.
fn beam_discovery_board(with_scotty: bool) -> (GameRunner, ObjectId, ObjectId, ObjectId) {
    let mut sc = GameScenario::new();
    sc.at_phase(Phase::PreCombatMain);
    let db = shared_card_db().expect("the integration card database");
    if with_scotty {
        sc.add_real_card(P0, SCOTTY, Zone::Battlefield, db);
    }
    // White pays Halvar // Sword of the Realms, red Bonecrusher Giant // Stomp,
    // black Search for Blex, green Blex, Vexing Pest.
    let mut pool = mana(ManaType::White, 4);
    pool.extend(mana(ManaType::Red, 4));
    pool.extend(mana(ManaType::Green, 5));
    pool.extend(mana(ManaType::Black, 4));
    sc.with_mana_pool(P0, pool);
    sc.add_creature(P0, "Grizzly Bears", 2, 2);
    let giant = sc.add_real_card(P0, GIANT, Zone::Graveyard, db);
    let blex = sc.add_real_card(P0, "Blex, Vexing Pest", Zone::Graveyard, db);
    let halvar = sc.add_real_card(P0, "Halvar, God of Battle", Zone::Graveyard, db);
    let mut runner = sc.build();
    // CR 712.8a: the modal back faces (Search for Blex, Sword of the
    // Realms) are hydrated.
    engine::game::rehydrate_game_from_card_db(runner.state_mut(), db);
    runner.state_mut().layers_dirty.mark_full();
    evaluate_layers(runner.state_mut());
    (runner, giant, blex, halvar)
}

/// F6: with no beam me up contribution on any face, no graveyard card is
/// offered — and discovery agrees with the public action list. Halvar // Sword
/// of the Realms is the back-face-static negative: its stored static pumps and
/// grants vigilance, so the guard must not treat "has a static" as "could
/// grant beam me up". Adding Scotty offers both real faces — Stomp through the
/// inset face and Search for Blex through the modal DFC's back face — while
/// Halvar's non-instant/sorcery faces stay uncastable.
#[test]
fn no_beam_source_offers_no_graveyard_face_and_scotty_still_offers_stomp() {
    let (runner, giant, blex, halvar) = beam_discovery_board(false);
    assert_discovery_costs_payable(&runner);
    assert!(
        !offers_cast_of(&runner, giant),
        "no beam me up source: Bonecrusher Giant's Stomp face is not castable"
    );
    assert!(
        !offers_cast_of(&runner, blex),
        "no beam me up source: Blex's Search for Blex face is not castable"
    );
    assert!(
        !offers_cast_of(&runner, halvar),
        "Sword of the Realms' back-face static is not a beam me up grant"
    );
    let available = engine::game::casting::spell_objects_available_to_cast(runner.state(), P0);
    assert!(
        !available.contains(&giant) && !available.contains(&blex) && !available.contains(&halvar),
        "the graveyard sweep offers none of them: {available:?}"
    );

    let (runner, giant, blex, halvar) = beam_discovery_board(true);
    assert_discovery_costs_payable(&runner);
    assert!(
        offers_cast_of(&runner, giant),
        "Scotty's grant still offers Stomp from the graveyard"
    );
    assert!(
        offers_cast_of(&runner, blex),
        "Scotty's grant still offers Search for Blex, the modal DFC's back face"
    );
    assert!(
        !offers_cast_of(&runner, halvar),
        "beamed-up grants still reach only instant and sorcery spells"
    );
    let available = engine::game::casting::spell_objects_available_to_cast(runner.state(), P0);
    assert!(
        available.contains(&giant) && available.contains(&blex) && !available.contains(&halvar),
        "the graveyard sweep offers both spells and not Halvar: {available:?}"
    );
}
