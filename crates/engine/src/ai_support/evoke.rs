//! Authenticated, read-only Evoke prompt facts for AI choice selection.
//!
//! The engine owns prompt identity, cost payloads, target legality, and
//! controller polarity. Phase-AI receives only the choice that was actually
//! offered plus a deliberately narrow immediate-value result.

use crate::game::ability_utils::build_resolved_from_def;
use crate::game::game_object::GameObject;
use crate::game::replacement::{self, CandidateDisposition};
use crate::game::targeting::find_legal_targets_for_ability;
use crate::types::ability::{
    AbilityDefinition, CastVariantPaid, Effect, QuantityExpr, ReplacementDefinition, TargetFilter,
    TargetRef, TriggerCondition, TriggerDefinition,
};
use crate::types::actions::{AlternativeCastDecision, GameAction};
use crate::types::game_state::{AlternativeCastKeyword, CastingVariant, GameState, WaitingFor};
use crate::types::proposed_event::ProposedEvent;
use crate::types::replacements::ReplacementEvent;
use crate::types::triggers::TriggerMode;
use crate::types::zones::Zone;

/// A live Evoke choice, preserving the engine's prompt representation.
#[derive(Debug, Clone, PartialEq)]
pub enum EvokePromptDescriptor {
    AlternativeCast {
        normal_action: Box<GameAction>,
        evoke_action: Box<GameAction>,
    },
    CastingVariant {
        normal_action: Option<Box<GameAction>>,
        evoke_action: Box<GameAction>,
    },
}

/// What the narrow immediate-Evoke evaluator established.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EvokeImmediateOutcome {
    /// Every immediate effect was a recognized beneficial effect with a live,
    /// opposing target where one is required.
    ProvenUseful,
    /// Every recognized immediate target effect lacks a beneficial candidate.
    NoBeneficialTarget,
    /// The immediate surface is absent, optional, conditional, modal, mixed,
    /// unimplemented, neutral, harmful, or outside this deliberately small set.
    Unknown,
}

/// Engine-owned facts for a currently displayed Evoke prompt.
#[derive(Debug, Clone, PartialEq)]
pub struct EvokePromptFacts {
    pub descriptor: EvokePromptDescriptor,
    pub outcome: EvokeImmediateOutcome,
}

/// Project the live Evoke prompt to its authenticated choice and narrow ETB
/// value boundary.
///
/// CR 702.74a: Evoke is an alternative casting cost whose sacrifice rider
/// triggers when the permanent enters. CR 603.6a + CR 115.2 + CR 102.2: this
/// reads only that entering permanent's immediate triggered/replacement effects
/// and uses the ordinary engine target authority for legal target enumeration.
pub fn evoke_prompt_facts(state: &GameState) -> Option<EvokePromptFacts> {
    let (player, object_id, descriptor) = match &state.waiting_for {
        WaitingFor::AlternativeCastChoice {
            player,
            object_id,
            card_id,
            keyword: AlternativeCastKeyword::Evoke,
            normal_cost,
            alternative_cost,
            alternative_additional_cost,
            ..
        } => {
            let offer = crate::game::casting::current_evoke_cast_choice_offer(
                state, *player, *object_id, *card_id,
            )?;
            if offer.normal_cost != *normal_cost
                || offer.alternative_cost != *alternative_cost
                || offer.alternative_additional_cost != *alternative_additional_cost
            {
                return None;
            }
            (
                *player,
                *object_id,
                EvokePromptDescriptor::AlternativeCast {
                    normal_action: Box::new(GameAction::ChooseAlternativeCast {
                        choice: AlternativeCastDecision::Normal,
                    }),
                    evoke_action: Box::new(GameAction::ChooseAlternativeCast {
                        choice: AlternativeCastDecision::Alternative,
                    }),
                },
            )
        }
        WaitingFor::CastingVariantChoice {
            player,
            object_id,
            card_id,
            options,
            ..
        } => {
            let object = state.objects.get(object_id)?;
            let fresh_options = crate::game::casting::current_casting_variant_choice_options(
                state, *player, *object_id,
            );
            if object.card_id != *card_id || *options != fresh_options {
                return None;
            }
            let evoke_index = options
                .iter()
                .position(|option| option.variant == CastingVariant::Evoke)?;
            let normal_action = options
                .iter()
                .position(|option| option.variant == CastingVariant::Normal);
            (
                *player,
                *object_id,
                EvokePromptDescriptor::CastingVariant {
                    normal_action: normal_action
                        .map(|index| Box::new(GameAction::ChooseCastingVariant { index })),
                    evoke_action: Box::new(GameAction::ChooseCastingVariant { index: evoke_index }),
                },
            )
        }
        _ => return None,
    };
    let entry_state = crate::game::casting::project_evoke_entry_state(state, player, object_id)?;
    let object = entry_state.objects.get(&object_id)?;

    Some(EvokePromptFacts {
        descriptor,
        outcome: immediate_evoke_outcome(&entry_state, player, object_id, object),
    })
}

fn immediate_evoke_outcome(
    state: &GameState,
    player: crate::types::player::PlayerId,
    object_id: crate::types::identifiers::ObjectId,
    object: &GameObject,
) -> EvokeImmediateOutcome {
    let mut saw_recognized_effect = false;
    let mut saw_no_beneficial_target = false;
    let mut saw_unknown_surface = false;
    let mut saw_proven_useful_effect = false;

    let immediate_abilities = object
        .trigger_definitions
        .iter_unchecked()
        .map(|entry| &entry.definition)
        .filter(|trigger| qualifies_immediate_etb(object, trigger))
        .filter(|trigger| !is_evoke_sacrifice_rider(trigger))
        .map(|trigger| {
            (!trigger.optional)
                .then_some(trigger.execute.as_deref())
                .flatten()
        })
        .chain(
            object
                .replacement_definitions
                .iter_unchecked()
                .filter(|replacement| qualifies_immediate_replacement(replacement))
                .map(|replacement| replacement.execute.as_deref()),
        );

    for ability in immediate_abilities {
        let Some(ability) = ability else {
            saw_unknown_surface = true;
            continue;
        };
        let Some(effect_kind) = classify_immediate_ability(ability) else {
            saw_unknown_surface = true;
            continue;
        };
        saw_recognized_effect = true;
        match effect_kind {
            ImmediateEffect::ControllerDraw => saw_proven_useful_effect = true,
            ImmediateEffect::Destroy(target) => {
                let resolved = build_resolved_from_def(ability, object_id, player);
                // CR 616.1: a redirect or unmodelled branch is not proof that
                // destruction survives. Scan every legal target: any proved
                // useful one makes this surface useful, otherwise an unknown
                // target makes it Unknown rather than NoBeneficialTarget.
                let mut proved_useful = false;
                let mut unknown = false;
                for candidate in find_legal_targets_for_ability(state, target, &resolved) {
                    if !candidate_is_opponent_permanent(state, player, &candidate) {
                        continue;
                    }
                    match destroy_proof(state, &resolved, candidate) {
                        DestructionProof::ProvenUseful => proved_useful = true,
                        DestructionProof::Blocked => {}
                        DestructionProof::Unknown => unknown = true,
                    }
                }
                if proved_useful {
                    saw_proven_useful_effect = true;
                } else if unknown {
                    saw_unknown_surface = true;
                } else {
                    saw_no_beneficial_target = true;
                }
            }
            ImmediateEffect::ExilePermanent(target)
            | ImmediateEffect::Counter(target)
            | ImmediateEffect::ExileStackObject(target) => {
                let resolved = build_resolved_from_def(ability, object_id, player);
                let has_beneficial_target =
                    find_legal_targets_for_ability(state, target, &resolved)
                        .into_iter()
                        .any(|candidate| match effect_kind {
                            ImmediateEffect::Destroy(_) | ImmediateEffect::ControllerDraw => false,
                            ImmediateEffect::ExilePermanent(_) => {
                                candidate_is_opponent_permanent(state, player, &candidate)
                            }
                            ImmediateEffect::Counter(_) => {
                                candidate_is_opponent_stack_object(state, player, &candidate)
                                    && counter_would_succeed(state, &resolved, candidate)
                            }
                            ImmediateEffect::ExileStackObject(_) => {
                                candidate_is_opponent_stack_object(state, player, &candidate)
                            }
                        });
                if has_beneficial_target {
                    saw_proven_useful_effect = true;
                    continue;
                }
                saw_no_beneficial_target = true;
            }
        }
    }

    if saw_unknown_surface || !saw_recognized_effect {
        EvokeImmediateOutcome::Unknown
    } else if saw_proven_useful_effect {
        EvokeImmediateOutcome::ProvenUseful
    } else if saw_no_beneficial_target {
        EvokeImmediateOutcome::NoBeneficialTarget
    } else {
        EvokeImmediateOutcome::Unknown
    }
}

enum ImmediateEffect<'a> {
    ControllerDraw,
    Destroy(&'a TargetFilter),
    ExilePermanent(&'a TargetFilter),
    Counter(&'a TargetFilter),
    ExileStackObject(&'a TargetFilter),
}

fn classify_immediate_ability(ability: &AbilityDefinition) -> Option<ImmediateEffect<'_>> {
    if ability.optional
        || ability.condition.is_some()
        || ability.modal.is_some()
        || ability.else_ability.is_some()
        || !ability.mode_abilities.is_empty()
    {
        return None;
    }

    if !has_supported_rider_chain(ability.sub_ability.as_deref()) {
        return None;
    }

    match ability.effect.as_ref() {
        Effect::Draw {
            count: QuantityExpr::Fixed { value },
            target: TargetFilter::Controller,
        } if *value > 0 => Some(ImmediateEffect::ControllerDraw),
        Effect::Destroy { target, .. } => Some(ImmediateEffect::Destroy(target)),
        Effect::ChangeZone {
            origin: Some(Zone::Stack),
            destination: Zone::Exile,
            target,
            ..
        } => Some(ImmediateEffect::ExileStackObject(target)),
        Effect::ChangeZone {
            destination: Zone::Exile,
            target,
            ..
        } => Some(ImmediateEffect::ExilePermanent(target)),
        Effect::Counter { target, .. } => Some(ImmediateEffect::Counter(target)),
        _ => None,
    }
}

/// What one destruction surface proved about a legal opposing target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DestructionProof {
    /// Every applicable branch either leaves the event unchanged (inert or a
    /// payload-free decline) or prevents it, and no prevention applies, so the
    /// target would actually be destroyed.
    ProvenUseful,
    /// The guards fail, or every applicable branch is proved to prevent the
    /// destruction.
    Blocked,
    /// At least one applicable branch is not proved either way: an arbitrary
    /// redirect, an unmodelled candidate, or a decline whose payload could
    /// change the event or another candidate's applicability.
    Unknown,
}

/// Read the real destroy guards and replacement candidates without resolving a
/// speculative effect. CR 616.1: an ordering prompt is not failed destruction,
/// and an unproved branch is Unknown rather than a claimed success.
fn destroy_proof(
    state: &GameState,
    ability: &crate::types::ability::ResolvedAbility,
    candidate: TargetRef,
) -> DestructionProof {
    let TargetRef::Object(object_id) = candidate else {
        return DestructionProof::Blocked;
    };
    let Some(object) = state.objects.get(&object_id) else {
        return DestructionProof::Blocked;
    };
    // CR 114.5 + CR 701.8a + CR 702.12b: only a non-emblem battlefield
    // permanent without indestructible can be destroyed.
    if object.is_emblem
        || object.zone != Zone::Battlefield
        || object.has_keyword(&crate::types::keywords::Keyword::Indestructible)
    {
        return DestructionProof::Blocked;
    }
    let event = ProposedEvent::Destroy {
        object_id,
        source: Some(ability.source_id),
        cant_regenerate: matches!(
            &ability.effect,
            Effect::Destroy {
                cant_regenerate: true,
                ..
            }
        ),
        applied: std::collections::HashSet::new(),
    };
    let dispositions = replacement::find_applicable_replacements(
        state,
        &event,
        replacement::replacement_registry(),
    )
    .into_iter()
    .map(|rid| replacement::classify_replacement_candidate(state, rid, &event));
    destruction_proof_from_dispositions(dispositions)
}

/// CR 614.5 + CR 614.6 + CR 616.1f: aggregate every applicable disposition
/// before deciding, so no enumeration order can turn a prevention into a
/// success. An unproved branch makes the surface Unknown; a proved mandatory
/// prevention blocks in every order; otherwise the destruction survives.
fn destruction_proof_from_dispositions(
    dispositions: impl IntoIterator<Item = CandidateDisposition>,
) -> DestructionProof {
    let mut mandatory_prevention = false;
    let mut unknown = false;
    for disposition in dispositions {
        match disposition {
            CandidateDisposition::Inert => {}
            CandidateDisposition::MandatoryPrevention => mandatory_prevention = true,
            // CR 616.1e: the affected player may decline a prevention effect
            // that offers no decline payload, so on its own it never rules out
            // destruction.
            CandidateDisposition::OptionalPrevention => {}
            // CR 616.1f: a state-changing decline or an unmodelled redirect
            // might remove the prevention or change another candidate, so
            // neither order proves the destruction.
            CandidateDisposition::OptionalPreventionWithPayload
            | CandidateDisposition::Redirect
            | CandidateDisposition::Other => unknown = true,
        }
    }
    if unknown {
        DestructionProof::Unknown
    } else if mandatory_prevention {
        DestructionProof::Blocked
    } else {
        DestructionProof::ProvenUseful
    }
}

/// Ask the real counter resolver whether this candidate can actually be
/// countered. This preserves every `CantBeCountered` authority, including
/// both global statics and the stack spell's own functioning definition.
fn counter_would_succeed(
    state: &GameState,
    ability: &crate::types::ability::ResolvedAbility,
    candidate: TargetRef,
) -> bool {
    let mut preview = state.clone();
    let mut effect = ability.clone();
    effect.set_unpinned_targets(vec![candidate]);
    let mut events = Vec::new();
    crate::game::effects::counter::resolve(&mut preview, &effect, &mut events).is_ok()
        && events.iter().any(|event| {
            matches!(
                event,
                crate::types::events::GameEvent::SpellCountered { .. }
            )
        })
}

/// Accept the target-controller life rider shared by Solitude-class exile
/// triggers while refusing every other chained effect until its value is modeled.
fn has_supported_rider_chain(ability: Option<&AbilityDefinition>) -> bool {
    ability.is_none_or(|ability| {
        !ability.optional
            && ability.condition.is_none()
            && ability.modal.is_none()
            && ability.else_ability.is_none()
            && ability.mode_abilities.is_empty()
            && ability.sub_ability.is_none()
            && matches!(
                ability.effect.as_ref(),
                Effect::GainLife {
                    player: TargetFilter::ParentTargetController,
                    ..
                }
            )
    })
}

fn candidate_is_opponent_permanent(
    state: &GameState,
    player: crate::types::player::PlayerId,
    candidate: &TargetRef,
) -> bool {
    let TargetRef::Object(object_id) = candidate else {
        return false;
    };
    state.objects.get(object_id).is_some_and(|object| {
        object.zone == Zone::Battlefield
            && crate::game::players::is_opponent(state, player, object.controller)
    })
}

fn candidate_is_opponent_stack_object(
    state: &GameState,
    player: crate::types::player::PlayerId,
    candidate: &TargetRef,
) -> bool {
    let TargetRef::Object(object_id) = candidate else {
        return false;
    };
    state.stack.iter().any(|entry| {
        entry.id == *object_id && crate::game::players::is_opponent(state, player, entry.controller)
    })
}

fn qualifies_immediate_etb(object: &GameObject, trigger: &TriggerDefinition) -> bool {
    object.zone == Zone::Battlefield
        && object.card_types.core_types.iter().any(|core_type| {
            matches!(
                core_type,
                crate::types::card_type::CoreType::Artifact
                    | crate::types::card_type::CoreType::Battle
                    | crate::types::card_type::CoreType::Creature
                    | crate::types::card_type::CoreType::Enchantment
                    | crate::types::card_type::CoreType::Land
                    | crate::types::card_type::CoreType::Planeswalker
            )
        })
        && trigger.mode == TriggerMode::ChangesZone
        && trigger.valid_card == Some(TargetFilter::SelfRef)
        && trigger.destination == Some(Zone::Battlefield)
}

/// Ignore Evoke's compulsory sacrifice rider: it describes the cost of choosing
/// Evoke, not an ETB benefit that should compete with the printed trigger.
fn is_evoke_sacrifice_rider(trigger: &TriggerDefinition) -> bool {
    matches!(
        (
            &trigger.condition,
            trigger
                .execute
                .as_deref()
                .map(|ability| ability.effect.as_ref())
        ),
        (
            Some(TriggerCondition::CastVariantPaid {
                variant: CastVariantPaid::Evoke,
            }),
            Some(Effect::Sacrifice {
                target: TargetFilter::SelfRef,
                ..
            })
        )
    )
}

fn qualifies_immediate_replacement(replacement: &ReplacementDefinition) -> bool {
    matches!(
        replacement.event,
        ReplacementEvent::ChangeZone | ReplacementEvent::Moved
    ) && replacement.valid_card == Some(TargetFilter::SelfRef)
        && replacement.destination_zone == Some(Zone::Battlefield)
}

#[cfg(test)]
mod tests {
    use super::{destruction_proof_from_dispositions, DestructionProof};
    use crate::game::replacement::CandidateDisposition;

    fn proof(dispositions: &[CandidateDisposition]) -> DestructionProof {
        destruction_proof_from_dispositions(dispositions.iter().copied())
    }

    #[test]
    fn mandatory_prevention_with_optional_prevention_blocks_in_both_orders() {
        let pair = [
            CandidateDisposition::MandatoryPrevention,
            CandidateDisposition::OptionalPrevention,
        ];
        assert_eq!(proof(&pair), DestructionProof::Blocked);
        assert_eq!(proof(&[pair[1], pair[0]]), DestructionProof::Blocked);
    }

    #[test]
    fn mandatory_prevention_with_redirect_is_unknown_in_both_orders() {
        let pair = [
            CandidateDisposition::MandatoryPrevention,
            CandidateDisposition::Redirect,
        ];
        assert_eq!(proof(&pair), DestructionProof::Unknown);
        assert_eq!(proof(&[pair[1], pair[0]]), DestructionProof::Unknown);
        assert_eq!(
            proof(&[
                CandidateDisposition::Redirect,
                CandidateDisposition::Other,
                CandidateDisposition::MandatoryPrevention,
            ]),
            DestructionProof::Unknown
        );
    }

    #[test]
    fn optional_prevention_alone_proves_useful_and_payload_decline_is_unknown() {
        assert_eq!(
            proof(&[CandidateDisposition::OptionalPrevention]),
            DestructionProof::ProvenUseful
        );
        assert_eq!(
            proof(&[CandidateDisposition::OptionalPreventionWithPayload]),
            DestructionProof::Unknown
        );
        // A state-changing decline beside a proved prevention can still remove
        // that prevention, so neither order is a proof of the destruction.
        assert_eq!(
            proof(&[
                CandidateDisposition::MandatoryPrevention,
                CandidateDisposition::OptionalPreventionWithPayload,
            ]),
            DestructionProof::Unknown
        );
        assert_eq!(
            proof(&[
                CandidateDisposition::OptionalPreventionWithPayload,
                CandidateDisposition::MandatoryPrevention,
            ]),
            DestructionProof::Unknown
        );
    }

    #[test]
    fn inert_and_empty_candidate_sets_prove_useful() {
        assert_eq!(proof(&[]), DestructionProof::ProvenUseful);
        assert_eq!(
            proof(&[CandidateDisposition::Inert]),
            DestructionProof::ProvenUseful
        );
        assert_eq!(
            proof(&[
                CandidateDisposition::Inert,
                CandidateDisposition::OptionalPrevention,
            ]),
            DestructionProof::ProvenUseful
        );
        assert_eq!(
            proof(&[CandidateDisposition::MandatoryPrevention]),
            DestructionProof::Blocked
        );
    }
}
