import { useEffect } from "react";
import { getSharedAdapter } from "../adapter/wasm-adapter";
import type { ObjectId, WaitingFor } from "../adapter/types";
import type { ViewerInteraction } from "../adapter/generated/interaction";
import { getCanActForWaitingState, useCanActForWaitingState } from "../hooks/usePlayerId";
import { useGameStore } from "../stores/gameStore";
import { useUiStore, type BlockerAssignments } from "../stores/uiStore";

export type BlockPrompt = Extract<WaitingFor, { type: "DeclareBlockers" }>;
/** Index by blocker, then number of retained direct assignments outside the edit. */
export type BlockRooms = Record<string, ArrayLike<number>>;
export interface BlockOffer {
  prompt: BlockPrompt;
  generation: number;
  viewer: ViewerInteraction | null;
  rooms: BlockRooms;
}
export interface BlockDraft {
  offer: BlockOffer | null;
  assignments: BlockerAssignments;
  canAct: boolean;
}

const EMPTY: BlockerAssignments = new Map();

function isBound(binding: BlockOffer | null, prompt: WaitingFor | null, generation: number,
  viewer: ViewerInteraction | null): binding is BlockOffer {
  return binding !== null && binding.prompt === prompt && binding.generation === generation && binding.viewer === viewer;
}

export function useBlockDraft(): BlockDraft {
  const prompt = useGameStore((s) => s.waitingFor);
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const viewer = useGameStore((s) => s.viewerInteraction);
  const undo = useGameStore((s) => s.pendingUndoId);
  const canAct = useCanActForWaitingState();
  const binding = useUiStore((s) => s.blockOffer);
  const offer = isBound(binding, prompt, generation, viewer) && undo === null && canAct ? binding : null;
  const assignments = useUiStore((s) => offer ? s.blockerAssignments : EMPTY);
  return { offer, assignments, canAct };
}

/** One local worker query per blocker offer, never per hover or drop. */
export function usePrepareBlockOffer(prompt: BlockPrompt | null) {
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const viewer = useGameStore((s) => s.viewerInteraction);
  useEffect(() => {
    if (!prompt) {
      if (useUiStore.getState().blockOffer) {
        useUiStore.setState({ blockOffer: null, blockerAssignments: new Map(), pendingBlocker: null });
      }
      return;
    }
    if (isBound(useUiStore.getState().blockOffer, prompt, generation, viewer)) return;
    let cancelled = false;
    const prepare = async () => {
      const rows = await getSharedAdapter().query("blockDraftRooms", prompt.data.block_capacities ?? {},
        Object.fromEntries(Object.entries(prompt.data.valid_block_targets).map(([id, targets]) => [id, targets.length])));
      const live = useGameStore.getState();
      if (cancelled || live.waitingFor !== prompt || live.gameSessionGeneration !== generation || live.viewerInteraction !== viewer) return;
      if (isBound(useUiStore.getState().blockOffer, prompt, generation, viewer)) return;
      useUiStore.setState({ blockOffer: { prompt, generation, viewer, rooms: rows }, blockerAssignments: new Map(), pendingBlocker: null });
    };
    void prepare().catch((error: unknown) => { if (!cancelled) console.error("Block draft projection unavailable", error); });
    return () => { cancelled = true; };
  }, [prompt, generation, viewer]);
}

/** Intersect a stack's size with the engine's offered slots. Missing row = no additions. */
export function blockGroupLimit(rooms: BlockRooms | undefined, blocker: ObjectId, outside: number, size: number) {
  return Math.min(size, rooms?.[blocker]?.[outside] ?? 0);
}

export function canPickBlocker(offer: BlockOffer | null, assignments: BlockerAssignments, blocker: ObjectId) {
  return !!offer && (assignments.has(blocker)
    || blockGroupLimit(offer.rooms, blocker, 0, offeredTargets(offer, blocker)?.length ?? 0) > 0);
}

function offeredTargets(offer: BlockOffer | null, blocker: ObjectId) {
  return offer?.prompt.data.valid_blocker_ids.includes(blocker) ? offer.prompt.data.valid_block_targets[blocker] : undefined;
}

export function blockEditTargets(offer: BlockOffer | null, assignments: BlockerAssignments, blocker: ObjectId): Iterable<ObjectId> {
  const held = assignments.get(blocker);
  const targets = offeredTargets(offer, blocker);
  if (!targets || !blockGroupLimit(offer?.rooms, blocker, held?.size ?? 0, targets.length)) return held ?? [];
  return held?.size ? new Set([...held, ...targets]) : targets;
}

export function canToggleBlock(offer: BlockOffer | null, assignments: BlockerAssignments, blocker: ObjectId, attacker: ObjectId) {
  const held = assignments.get(blocker);
  return !!offer && (held?.has(attacker) === true || (blockGroupLimit(offer.rooms, blocker, held?.size ?? 0, 1) > 0
    && offeredTargets(offer, blocker)?.includes(attacker) === true));
}

export function currentBlockEdit(offer: BlockOffer | null, base: BlockerAssignments): offer is BlockOffer {
  const game = useGameStore.getState();
  const ui = useUiStore.getState();
  return offer !== null && ui.blockOffer === offer
    && isBound(offer, game.waitingFor, game.gameSessionGeneration, game.viewerInteraction)
    && ui.blockerAssignments === base && ui.combatMode === "blockers" && game.pendingUndoId === null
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
  const limit = blockGroupLimit(offer.rooms, blocker, next.size, group.size);
  const offered = offeredTargets(offer, blocker);
  let adding = false;
  for (const id of selected) {
    if (!group.has(id) || next.has(id)) return false;
    if (!held?.has(id)) {
      if (!offered?.includes(id)) return false;
      adding = true;
    }
    next.add(id);
  }
  if (adding && selected.length > limit) return false;
  const assignments = new Map(base);
  if (next.size) assignments.set(blocker, next);
  else assignments.delete(blocker);
  useUiStore.setState({ blockerAssignments: assignments });
  return true;
}

export function toggleBlock(offer: BlockOffer | null, base: BlockerAssignments, blocker: ObjectId, attacker: ObjectId) {
  return replaceBlockGroup(offer, base, blocker, [attacker], base.get(blocker)?.has(attacker) ? [] : [attacker]);
}
