import { useEffect } from "react";
import { getSharedAdapter } from "../adapter/wasm-adapter";
import type { AttackTarget, InteractionPreview, ObjectId, WaitingFor } from "../adapter/types";
import type {
  InteractionChoiceId,
  InteractionRelation,
  PreviewRequestId,
  ViewerInteraction,
} from "../adapter/generated/interaction";
import { previewInteractionResponse } from "./interactionPreview";
import { getCanActForWaitingState, getPlayerId, useCanActForWaitingState, usePlayerId } from "../hooks/usePlayerId";
import { useGameStore } from "../stores/gameStore";
import { useUiStore, type BlockerAssignments } from "../stores/uiStore";

export type CombatDraftVerdict = "confirmable" | "incomplete" | "impossible" | "payableUnproved" | "unavailable";
export const draftCanSubmit = (verdict: CombatDraftVerdict | undefined) =>
  verdict === "confirmable" || verdict === "payableUnproved";
export const draftCanRetain = (verdict: CombatDraftVerdict | undefined) =>
  verdict === "confirmable" || verdict === "incomplete";

export interface AttackDraftSupport {
  prompt: Extract<WaitingFor, { type: "DeclareAttackers" }>;
  viewer: ViewerInteraction | null;
  generation: number;
  epoch: number;
  actor: number;
  selected: ObjectId[];
  assignments: ReadonlyMap<ObjectId, AttackTarget>;
  bands: ObjectId[][];
  verdict: CombatDraftVerdict;
  additions: ReadonlyMap<ObjectId, AttackTarget[]>;
}

export function attackSupportIsLive(support: AttackDraftSupport | null): support is AttackDraftSupport {
  const game = useGameStore.getState();
  return support !== null && support.prompt === game.waitingFor && support.viewer === game.viewerInteraction
    && support.generation === game.gameSessionGeneration && support.epoch === game.engineCommitEpoch
    && support.actor === getPlayerId() && game.pendingUndoId === null && getCanActForWaitingState();
}

/** Opaque offer IDs are looked up from engine surfaces, never synthesized. */
export async function requestAttackDraftSupport(
  selected: ObjectId[],
  assignments: ReadonlyMap<ObjectId, AttackTarget>,
  bands: ObjectId[][] = useUiStore.getState().attackerBands,
): Promise<AttackDraftSupport | null> {
  const game = useGameStore.getState();
  const prompt = game.waitingFor;
  if (prompt?.type !== "DeclareAttackers" || !getCanActForWaitingState()) return null;
  const viewer = game.viewerInteraction;
  const support: AttackDraftSupport = {
    prompt, viewer, generation: game.gameSessionGeneration, epoch: game.engineCommitEpoch,
    actor: getPlayerId(), selected, assignments, bands, verdict: "unavailable", additions: new Map(),
  };
  const opportunity = viewer?.opportunities.find((offer) =>
    offer.response.type === "schema" && offer.response.data.spec.type === "relations"
      && offer.surfaces.some((s) => s.type === "selection" && s.data.intent === "attack"));
  if (!opportunity || opportunity.response.type !== "schema") return support;
  const sources = new Map<ObjectId, InteractionChoiceId>();
  const sourceObjects = new Map<InteractionChoiceId, ObjectId>();
  const targets = new Map<string, InteractionChoiceId>();
  const targetObjects = new Map<InteractionChoiceId, AttackTarget>();
  for (const choice of opportunity.response.data.candidates) {
    for (const surface of choice.surfaces) {
      if (surface.type === "object" && surface.data.role === "attacker") {
        const id = Number(surface.data.reference);
        sources.set(id, choice.id);
        sourceObjects.set(choice.id, id);
      } else if ((surface.type === "object" || surface.type === "player") && surface.data.role === "attackTarget") {
        const target = prompt.data.valid_attack_targets?.find((target) => surface.type === "player"
          ? target.type === "Player" && target.data === surface.data.seat
          : target.type !== "Player" && target.data === Number(surface.data.reference));
        if (target) {
          targets.set(attackEdgeTargetKey(target), choice.id);
          targetObjects.set(choice.id, target);
        }
      }
    }
  }
  const relations: InteractionRelation[] = [];
  for (const [attacker, target] of assignments) {
    const sourceId = sources.get(attacker);
    const targetId = targets.get(attackEdgeTargetKey(target));
    if (!sourceId || !targetId || !selected.includes(attacker)) return null;
    const band = bands.findIndex((members) => members.includes(attacker));
    relations.push({ sourceId, targetId, group: band < 0 ? null : band });
  }
  const selectedSources: InteractionChoiceId[] = [];
  for (const id of selected) {
    const source = sources.get(id);
    if (!source) return null;
    selectedSources.push(source);
  }
  const requestId = `${opportunity.interactionId}.a${++blockSupportSequence}` as PreviewRequestId;
  const preview = await requestDraftPreview({
    requestId, interactionId: opportunity.interactionId,
    response: { type: "relations", data: { relations, sources: selectedSources } },
  }, support.actor).catch(() => null);
  if (!attackSupportIsLive(support)) return null;
  if (!preview?.draft) return support;
  const additions = new Map<ObjectId, AttackTarget[]>();
  for (const relation of preview.draft.additions) {
    const source = sourceObjects.get(relation.sourceId);
    const target = targetObjects.get(relation.targetId);
    if (source == null || !target) return null;
    const row = additions.get(source) ?? [];
    row.push(target);
    additions.set(source, row);
  }
  return { ...support, verdict: preview.draft.verdict, additions };
}

function attackEdgeTargetKey(target: AttackTarget) { return `${target.type}:${target.data}`; }

export function currentAttackSupport() {
  const ui = useUiStore.getState();
  const support = ui.attackDraftSupport;
  const proposal = attackSupportIsLive(ui.attackDraftProposal) ? ui.attackDraftProposal : null;
  return attackSupportIsLive(support) && support.selected === (proposal?.selected ?? ui.selectedAttackers)
    && support.assignments === (proposal?.assignments ?? ui.attackTargetAssignments)
    && support.bands === (proposal?.bands ?? ui.attackerBands) ? support : null;
}

export function canPickAttacker(id: ObjectId) {
  const prompt = useGameStore.getState().waitingFor;
  // CR 508.1a: choosing a source is an editing intent, so the engine's
  // viewer-scoped candidate list is the gate — not the free-addition frontier.
  // CR 508.1h-j: a taxed attack still owes payment on submission; requiring a
  // proved free placement here made every taxed attacker unselectable.
  return prompt?.type === "DeclareAttackers" && getCanActForWaitingState()
    && prompt.data.valid_attacker_ids.includes(id);
}

export function attackDraftTargets(id: ObjectId): readonly AttackTarget[] {
  const support = currentAttackSupport();
  if (!support || !draftCanRetain(support.verdict)) return [];
  const retained = useUiStore.getState().attackTargetAssignments.get(id);
  return support.additions.get(id) ?? (retained ? [retained] : []);
}

let attackEditSequence = 0;
/** All store entry points share atomic engine admission. Pending/rejected
 * batches are never drawn. A reply belongs to one exact accepted base. */
export function replaceAttackDraft(selected: ObjectId[], assignments: ReadonlyMap<ObjectId, AttackTarget>,
  bands: ObjectId[][] = useUiStore.getState().attackerBands) {
  const sequence = ++attackEditSequence;
  const ui = useUiStore.getState();
  const baseSelected = ui.selectedAttackers;
  const baseAssignments = ui.attackTargetAssignments;
  const baseBands = ui.attackerBands;
  const baseProposal = ui.attackDraftProposal;
  void requestAttackDraftSupport(selected, assignments, bands).then((support) => {
    const live = useUiStore.getState();
    if (sequence !== attackEditSequence || !attackSupportIsLive(support)
      || live.combatMode !== "attackers" || live.selectedAttackers !== baseSelected
      || live.attackTargetAssignments !== baseAssignments || live.attackerBands !== baseBands
      || live.attackDraftProposal !== baseProposal) return;
    if (draftCanRetain(support.verdict)) {
      useUiStore.setState({
        selectedAttackers: selected, attackTargetAssignments: assignments,
        attackerBands: bands, attackDraftSupport: support, attackDraftProposal: null,
        attackDraftPreviewState: "ready",
      });
    } else if (support.verdict === "unavailable" || support.verdict === "payableUnproved") {
      useUiStore.setState({ attackDraftProposal: support, attackDraftSupport: support,
        attackDraftPreviewState: "unavailable" });
    }
  }).catch(() => { /* No authority: retain the last accepted draft. */ });
}

/** One mounted owner refreshes the frontier; cards only read the answer. */
export function usePrepareAttackDraft(active: boolean) {
  const prompt = useGameStore((s) => s.waitingFor);
  const viewer = useGameStore((s) => s.viewerInteraction);
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const epoch = useGameStore((s) => s.engineCommitEpoch);
  const proposal = useUiStore((s) => s.attackDraftProposal);
  const acceptedSelected = useUiStore((s) => s.selectedAttackers);
  const acceptedAssignments = useUiStore((s) => s.attackTargetAssignments);
  const acceptedBands = useUiStore((s) => s.attackerBands);
  const liveProposal = attackSupportIsLive(proposal) ? proposal : null;
  const selected = liveProposal?.selected ?? acceptedSelected;
  const assignments = liveProposal?.assignments ?? acceptedAssignments;
  const bands = liveProposal?.bands ?? acceptedBands;
  const revision = useUiStore((s) => s.attackDraftRevision);
  useEffect(() => {
    if (!active || prompt?.type !== "DeclareAttackers") return;
    if (currentAttackSupport()) return;
    let cancelled = false;
    useUiStore.setState({ attackDraftSupport: null, attackDraftPreviewState: "pending" });
    void requestAttackDraftSupport(selected, assignments, bands).then((answer) => {
      const ui = useUiStore.getState();
      if (cancelled || (ui.attackDraftProposal?.selected ?? ui.selectedAttackers) !== selected
        || (ui.attackDraftProposal?.assignments ?? ui.attackTargetAssignments) !== assignments) return;
      useUiStore.setState({ attackDraftSupport: answer,
        ...(answer && draftCanRetain(answer.verdict)
          ? { selectedAttackers: selected, attackTargetAssignments: assignments, attackerBands: bands, attackDraftProposal: null } : {}),
        attackDraftPreviewState: answer && answer.verdict !== "unavailable" ? "ready" : "unavailable" });
    }).catch(() => {
      if (!cancelled) useUiStore.setState({ attackDraftSupport: null, attackDraftPreviewState: "unavailable" });
    });
    return () => { cancelled = true; };
  }, [active, prompt, viewer, generation, epoch, selected, assignments, bands, revision]);
}

export function retryAttackDraftSupport() {
  useUiStore.setState((s) => ({ attackDraftSupport: null, attackDraftRevision: s.attackDraftRevision + 1 }));
}
export type BlockPrompt = Extract<WaitingFor, { type: "DeclareBlockers" }>;
/** Index by blocker, then number of retained direct assignments outside the edit. */
export type BlockRooms = Record<string, ArrayLike<number>>;
/** Engine-authored answer for one exact blocker draft. `additions` contains
 * only the edges the engine proved can be added while retaining every pin. */
export interface BlockDraftSupport {
  /** Stable key of the assignments this answer describes. */
  key: string;
  offer: BlockOffer;
  base: BlockerAssignments;
  verdict: CombatDraftVerdict;
  additions: Set<string>;
  /** No engine answer for this key yet: additions stay closed while true. */
  pending: boolean;
}
export interface BlockOffer {
  prompt: BlockPrompt;
  generation: number;
  viewer: ViewerInteraction | null;
  epoch: number;
  actor: number;
  rooms: BlockRooms | undefined;
}
export interface BlockDraft {
  offer: BlockOffer | null;
  assignments: BlockerAssignments;
  support: BlockDraftSupport | null;
  canAct: boolean;
}

const EMPTY: BlockerAssignments = new Map();

function isBound(binding: BlockOffer | null, prompt: WaitingFor | null, generation: number,
  viewer: ViewerInteraction | null): binding is BlockOffer {
  return binding !== null && binding.prompt === prompt && binding.generation === generation && binding.viewer === viewer
    && binding.epoch === useGameStore.getState().engineCommitEpoch && binding.actor === getPlayerId();
}

function blockEdgeKey(blocker: ObjectId, attacker: ObjectId): string {
  return `${blocker}:${attacker}`;
}

function blockDraftKey(assignments: BlockerAssignments): string {
  const rows: string[] = [];
  for (const [blocker, attackers] of assignments) {
    for (const attacker of attackers) rows.push(blockEdgeKey(blocker, attacker));
  }
  rows.sort();
  return rows.join(",");
}

interface BlockRelationChoices {
  interactionId: InteractionPreview["interactionId"];
  sourceByObject: Map<ObjectId, InteractionChoiceId>;
  blockerBySource: Map<InteractionChoiceId, ObjectId>;
  targetByObject: Map<ObjectId, InteractionChoiceId>;
  attackerByTarget: Map<InteractionChoiceId, ObjectId>;
}

/** The engine's own opaque relation choices for this block offer. Pure lookup:
 * this never derives a choice id or decides legality. */
function blockRelationChoices(viewer: ViewerInteraction | null): BlockRelationChoices | null {
  if (!viewer) return null;
  for (const opportunity of viewer.opportunities) {
    const response = opportunity.response;
    if (response.type !== "schema" || response.data.spec.type !== "relations") continue;
    if (!opportunity.surfaces.some((s) => s.type === "selection" && s.data.intent === "block")) continue;
    const sourceByObject = new Map<ObjectId, InteractionChoiceId>();
    const blockerBySource = new Map<InteractionChoiceId, ObjectId>();
    const targetByObject = new Map<ObjectId, InteractionChoiceId>();
    const attackerByTarget = new Map<InteractionChoiceId, ObjectId>();
    for (const choice of response.data.candidates) {
      for (const surface of choice.surfaces) {
        if (surface.type !== "object") continue;
        const objectId = Number(surface.data.reference);
        if (!Number.isFinite(objectId)) continue;
        if (surface.data.role === "blocker") {
          sourceByObject.set(objectId, choice.id);
          blockerBySource.set(choice.id, objectId);
        } else if (surface.data.role === "blocked") {
          targetByObject.set(objectId, choice.id);
          attackerByTarget.set(choice.id, objectId);
        }
      }
    }
    return { interactionId: opportunity.interactionId, sourceByObject, blockerBySource, targetByObject, attackerByTarget };
  }
  return null;
}

type PreviewWithDraft = Omit<InteractionPreview, "draft"> & {
  draft?: { verdict: CombatDraftVerdict; additions: InteractionRelation[] } | null;
};

async function requestDraftPreview(request: Parameters<typeof previewInteractionResponse>[0], actor: number) {
  const timeout = Promise.withResolvers<null>();
  const timer = window.setTimeout(() => timeout.resolve(null), 5000);
  try {
    const preview = await Promise.race([previewInteractionResponse(request, actor), timeout.promise]) as PreviewWithDraft | null;
    return preview?.requestId === request.requestId && preview.interactionId === request.interactionId ? preview : null;
  } finally { window.clearTimeout(timer); }
}

let blockSupportSequence = 0;

/** Missing or failed preview has no authority. Unverified proposals remain
 * editable but are kept separate from engine-approved assignments. */
export async function requestBlockDraftSupport(
  offer: BlockOffer,
  assignments: BlockerAssignments,
): Promise<BlockDraftSupport | null> {
  const choices = blockRelationChoices(offer.viewer);
  if (!choices) return null;
  const relations: InteractionRelation[] = [];
  for (const [blocker, attackers] of assignments) {
    const sourceId = choices.sourceByObject.get(blocker);
    if (!sourceId) return null;
    for (const attacker of attackers) {
      const targetId = choices.targetByObject.get(attacker);
      if (!targetId) return null;
      relations.push({ sourceId, targetId, group: null });
    }
  }
  const requestId = `${choices.interactionId}.b${++blockSupportSequence}` as PreviewRequestId;
  const preview = await requestDraftPreview({
    requestId, interactionId: choices.interactionId,
    response: { type: "relations", data: { relations } },
  }, offer.actor);
  const draft = preview?.draft;
  if (!draft) return null;
  const additions = new Set<string>();
  for (const relation of draft.additions) {
    const blocker = choices.blockerBySource.get(relation.sourceId);
    const attacker = choices.attackerByTarget.get(relation.targetId);
    if (blocker == null || attacker == null) return null;
    additions.add(blockEdgeKey(blocker, attacker));
  }
  return { key: blockDraftKey(assignments), offer, base: assignments, verdict: draft.verdict, additions, pending: false };
}

export function useBlockDraft(includeProposal = false): BlockDraft {
  const prompt = useGameStore((s) => s.waitingFor);
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const viewer = useGameStore((s) => s.viewerInteraction);
  const epoch = useGameStore((s) => s.engineCommitEpoch);
  const undo = useGameStore((s) => s.pendingUndoId);
  const canAct = useCanActForWaitingState();
  const binding = useUiStore((s) => s.blockOffer);
  const offer = isBound(binding, prompt, generation, viewer) && binding.epoch === epoch && undo === null && canAct ? binding : null;
  const assignments = useUiStore((s) => offer ? (includeProposal ? s.blockDraftProposal ?? s.blockerAssignments : s.blockerAssignments) : EMPTY);
  const support = useUiStore((s) => s.blockDraftSupport);
  const current = support?.offer === offer && support.base === assignments ? support : null;
  return {
    offer,
    assignments,
    support: current,
    canAct,
  };
}

/** Preview the exact visible proposal. Unproved input is never installed as an
 * accepted assignment; it remains editable while the authority is answering. */
export function usePrepareBlockOffer(prompt: BlockPrompt | null) {
  const actor = usePlayerId();
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const viewer = useGameStore((s) => s.viewerInteraction);
  const binding = useUiStore((s) => s.blockOffer);
  const epoch = useGameStore((s) => s.engineCommitEpoch);
  const assignments = useUiStore((s) => s.blockDraftProposal ?? s.blockerAssignments);
  const revision = useUiStore((s) => s.blockDraftRevision);
  useEffect(() => {
    if (!binding || !isBound(binding, prompt, generation, viewer)) return;
    const accepted = useUiStore.getState().blockDraftSupport;
    if (accepted?.offer === binding && accepted.base === assignments && !accepted.pending) return;
    let cancelled = false;
    useUiStore.setState({ blockDraftPreviewState: "pending" });
    void requestBlockDraftSupport(binding, assignments).then((answer) => {
      const ui = useUiStore.getState();
      if (cancelled || (ui.blockDraftProposal ?? ui.blockerAssignments) !== assignments || !currentBlockEdit(binding, assignments)) return;
      useUiStore.setState({
        blockDraftSupport: answer,
        blockDraftPreviewState: answer && answer.verdict !== "unavailable" ? "ready" : "unavailable",
        ...(answer && (answer.verdict === "confirmable" || answer.verdict === "incomplete")
          ? { blockerAssignments: assignments, blockDraftProposal: null }
          : {}),
      });
    }).catch(() => {
      if (!cancelled && currentBlockEdit(binding, assignments)) {
        useUiStore.setState({ blockDraftSupport: null, blockDraftPreviewState: "unavailable" });
      }
    });
    return () => { cancelled = true; };
  }, [binding, assignments, prompt, generation, viewer, epoch, revision, actor]);
  useEffect(() => {
    if (!prompt) {
      if (useUiStore.getState().blockOffer) {
        useUiStore.setState({
          blockOffer: null,
          blockDraftSupport: null,
          blockDraftProposal: null,
          blockDraftPreviewState: "pending",
          blockerAssignments: new Map(),
          pendingBlocker: null,
        });
      }
      return;
    }
    if (isBound(useUiStore.getState().blockOffer, prompt, generation, viewer)) return;
    // A remote game must not wait for a second, local WASM engine to start.
    // Rooms are an optional count-input bound, never legality proof.
    const offer: BlockOffer = { prompt, generation, viewer, epoch, actor: getPlayerId(), rooms: undefined };
    useUiStore.setState({
      blockDraftSupport: null,
      blockDraftProposal: null,
      blockDraftPreviewState: "pending",
      blockOffer: offer,
      blockerAssignments: new Map(),
      pendingBlocker: null,
    });
    let cancelled = false;
    void getSharedAdapter().query("blockDraftRooms", prompt.data.block_capacities ?? {},
      Object.fromEntries(Object.entries(prompt.data.valid_block_targets).map(([id, targets]) => [id, targets.length])))
      .then((rooms) => {
        const ui = useUiStore.getState();
        if (cancelled || ui.blockOffer !== offer
          || !isBound(offer, prompt, generation, viewer)) return;
        const next = { ...offer, rooms };
        useUiStore.setState({
          blockOffer: next,
          blockDraftSupport: ui.blockDraftSupport ? { ...ui.blockDraftSupport, offer: next } : null,
        });
      }).catch(() => { /* Authority still previews proposals without count-input bounds. */ });
    return () => { cancelled = true; };
  }, [prompt, generation, viewer, epoch, actor]);
}

export function retryBlockDraftSupport() {
  useUiStore.setState((s) => ({
    blockDraftSupport: null,
    blockDraftPreviewState: "pending",
    blockDraftRevision: s.blockDraftRevision + 1,
  }));
}

/** Without optional count bounds, the input range is the candidate count.
 * Input is not a legality claim: the whole proposal still needs engine proof. */
export function blockGroupLimit(rooms: BlockRooms | undefined, blocker: ObjectId, outside: number, size: number) {
  return Math.min(size, rooms === undefined ? size : rooms[blocker]?.[outside] ?? 0);
}

/** The engine answer for exactly these assignments, if one has arrived. */
function currentSupport(offer: BlockOffer | null, assignments: BlockerAssignments): BlockDraftSupport | null {
  const support = useUiStore.getState().blockDraftSupport;
  return offer && support && support.base === assignments
    && isBound(support.offer, offer.prompt, offer.generation, offer.viewer) ? support : null;
}


export function canPickBlocker(offer: BlockOffer | null, assignments: BlockerAssignments, blocker: ObjectId) {
  if (!offer) return false;
  // Picking a source is an editing intent, not placement of a block edge.
  // Paid/unavailable proposals remain off-board until authoritative submission.
  return assignments.has(blocker) || (offeredTargets(offer, blocker)?.length ?? 0) > 0;
}

function offeredTargets(offer: BlockOffer | null, blocker: ObjectId) {
  return offer?.prompt.data.valid_blocker_ids.includes(blocker) ? offer.prompt.data.valid_block_targets[blocker] : undefined;
}

export function blockEditTargets(offer: BlockOffer | null, assignments: BlockerAssignments, blocker: ObjectId): Iterable<ObjectId> {
  // Keep candidates mounted while a reply is pending and at capacity, so a
  // held selection can be removed. These are editing intents, not legal edges.
  return new Set([...(assignments.get(blocker) ?? []), ...(offeredTargets(offer, blocker) ?? [])]);
}

export function canToggleBlock(offer: BlockOffer | null, assignments: BlockerAssignments, blocker: ObjectId, attacker: ObjectId) {
  const held = assignments.get(blocker);
  if (!offer) return false;
  // A removal is always available, even at capacity and even when the draft
  // stops being complete: the engine keeps the prior witness' pins.
  if (held?.has(attacker) === true) return true;
  const support = currentSupport(offer, assignments);
  return support ? !support.pending && support.additions.has(blockEdgeKey(blocker, attacker))
    : false;
}

export function currentBlockEdit(offer: BlockOffer | null, base: BlockerAssignments): offer is BlockOffer {
  const game = useGameStore.getState();
  const ui = useUiStore.getState();
  return offer !== null
    && isBound(ui.blockOffer, offer.prompt, offer.generation, offer.viewer)
    && isBound(offer, game.waitingFor, game.gameSessionGeneration, game.viewerInteraction)
    && (ui.blockDraftProposal === base || ui.blockerAssignments === base) && ui.combatMode === "blockers" && game.pendingUndoId === null
    && getCanActForWaitingState();
}

/** Atomic replacement of named direct edges. A strict removal never needs a free slot. */
export function replaceBlockGroup(offer: BlockOffer | null, base: BlockerAssignments, blocker: ObjectId,
  members: readonly ObjectId[], selected: readonly ObjectId[]) {
  if (!currentBlockEdit(offer, base)) return false;
  const held = base.get(blocker);
  const group = new Set(members);
  const next = new Set(held);
  for (const id of group) next.delete(id);
  const offered = offeredTargets(offer, blocker);
  for (const id of selected) {
    if (!group.has(id) || next.has(id) || (!held?.has(id) && !offered?.includes(id))) return false;
    next.add(id);
  }
  const assignments = new Map(base);
  if (next.size) assignments.set(blocker, next);
  else assignments.delete(blocker);
  const added = [...next].filter((id) => !held?.has(id));
  const removed = [...(held ?? [])].filter((id) => !next.has(id));
  const support = currentSupport(offer, base);
  const install = (answer: BlockDraftSupport | null) => {
    useUiStore.setState({
      blockerAssignments: assignments, blockDraftProposal: null, blockDraftSupport: answer,
      blockDraftPreviewState: answer ? "ready" : "pending",
    });
  };
  const accepted = useUiStore.getState().blockerAssignments;
  const retainedProof = [...assignments].every(([id, targets]) =>
    [...targets].every((target) => accepted.get(id)?.has(target)));
  if (added.length === 0 && retainedProof) {
    install(null);
    return true;
  }
  if (added.length === 1 && removed.length === 0
    && support && !support.pending && support.additions.has(blockEdgeKey(blocker, added[0]))) {
    install(null);
    return true;
  }
  // Unsupported click/count input is an explicit validation proposal, not a
  // board placement. Drags still require the exact additions frontier.
  useUiStore.setState({
    blockDraftProposal: assignments,
    blockDraftSupport: null,
    blockDraftPreviewState: "pending",
  });
  return false;
}

export function toggleBlock(offer: BlockOffer | null, base: BlockerAssignments, blocker: ObjectId, attacker: ObjectId) {
  return replaceBlockGroup(offer, base, blocker, [attacker], base.get(blocker)?.has(attacker) ? [] : [attacker]);
}
