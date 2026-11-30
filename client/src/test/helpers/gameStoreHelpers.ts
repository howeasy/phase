import { act } from "react";
import { vi } from "vitest";

import type { AttackTarget, EngineAdapter, GameAction, GameState, InteractionPreview, InteractionPreviewRequest, WaitingFor, ViewerInteraction } from "../../adapter/types";
import { useGameStore, type GameStore } from "../../stores/gameStore";
import { buildGameState, recommendedPassView } from "../factories/gameStateFactory";
import type { AttackDraftSupport, BlockDraftSupport, BlockRooms } from "../../game/choiceDraft";
import { useUiStore } from "../../stores/uiStore";
import { getPlayerId } from "../../hooks/usePlayerId";
import type { InteractionChoiceId, InteractionId } from "../../adapter/generated/interaction";
import { buildEngineAdapterMock } from "../factories/engineAdapterFactory";

let stopBlockDraftScenario: (() => void) | undefined;

/** Install the local worker's projected rows for a component test. The real
 * public-offer → WASM projection is exercised in wasmLegalActions.integration. */
export function seedBlockRooms(rooms: BlockRooms) {
  stopBlockDraftScenario?.();
  stopBlockDraftScenario = undefined;
  useUiStore.setState({ blockDraftProposal: null, blockDraftPreviewState: "ready" });
  const { waitingFor: prompt, gameSessionGeneration: generation, viewerInteraction: viewer } = useGameStore.getState();
  if (prompt?.type !== "DeclareBlockers") throw new Error("Expected a blocker offer");
  const offer = { prompt, generation, viewer, rooms, epoch: useGameStore.getState().engineCommitEpoch, actor: getPlayerId() };
  const base = useUiStore.getState().blockerAssignments;
  useUiStore.setState({ blockOffer: offer, blockDraftSupport: {
    key: "", offer, base, verdict: "confirmable", pending: false,
    additions: new Set(Object.entries(prompt.data.valid_block_targets)
      .flatMap(([blocker, targets]) => targets.map((attacker) => `${blocker}:${attacker}`))),
  } });
  return offer;
}

/** Explicit mocked engine frontier; tests never use capacities as a proof. */
export function seedBlockDraftSupport(additions: [number, number][], verdict: "confirmable" | "incomplete" | "impossible" = "confirmable") {
  const { blockOffer: offer, blockerAssignments: base } = useUiStore.getState();
  if (!offer) throw new Error("Expected a blocker offer");
  useUiStore.setState({ blockDraftProposal: null, blockDraftPreviewState: "ready", blockDraftSupport: {
    key: "", offer, base, verdict, pending: false,
    additions: new Set(additions.map(([blocker, attacker]) => `${blocker}:${attacker}`)),
  } });
}


/** A finite, explicitly scripted engine authority for presentation fixtures.
 * Declarations are complete answers supplied by the test, NOT inferred from
 * capacity/requirement labels. Every pinned subset gets the contract's exact
 * verdict and frontier. Unknown/contradictory pins fail closed.
 *
 * Accepted one-edge edits receive synchronous replies; joint proposals still
 * traverse the real preview seam, including opaque choice-id lookup. */
export function seedBlockDraftScenario(
  declarations: readonly (readonly [number, number][])[],
  synchronous = true,
  /** Exact declarations that require a CR 509.1d-f block payment (Archangel of
   * Tithes). They read `payableUnproved` and stay out of the free frontier. */
  payable: (declaration: readonly (readonly [number, number])[]) => boolean = () => false,
) {
  stopBlockDraftScenario?.();
  const ui = useUiStore.getState();
  const priorOffer = ui.blockOffer;
  if (!priorOffer) throw new Error("Expected a blocker offer");
  const interactionId = "block-test" as InteractionId;
  const source = (id: number) => `source-${id}` as InteractionChoiceId;
  const target = (id: number) => `target-${id}` as InteractionChoiceId;
  const edges = Object.entries(priorOffer.prompt.data.valid_block_targets)
    .flatMap(([id, targets]) => targets.map((attacker): [number, number] => [Number(id), attacker]));
  const objectChoice = (id: number, role: "blocker" | "blocked") => ({
    id: role === "blocker" ? source(id) : target(id),
    status: { type: "available" as const },
    surfaces: [{ type: "object" as const, data: {
      role, reference: String(id), index: null, name: null, zone: null,
      controller: null, power: null, tapped: null,
    } }],
  });
  const maximum = edges.length;
  const viewer: ViewerInteraction = {
    ...recommendedPassView("unused", priorOffer.actor),
    autoPassRecommended: false,
    opportunities: [{
      interactionId,
      // Deliberately the engine's selection surface, NOT an action surface.
      surfaces: [{ type: "selection", data: {
        intent: "block", constraint: { type: "engineValidatedCount", data: { min: 0, max: maximum } }, confirm: "explicit",
      } }],
      progress: { selected: 0, minimum: 0, maximum, aggregate: null, confirmable: false },
      response: { type: "schema", data: {
        spec: { type: "relations", data: {
          edges: priorOffer.prompt.data.valid_blocker_ids.map((id) => ({
            sourceId: source(id), targetIds: (priorOffer.prompt.data.valid_block_targets[id] ?? []).map(target),
          })),
          min: 0, max: maximum, sourceConstraint: "engineValidated", allowGroups: false, confirm: "explicit",
        } },
        candidates: [
          ...priorOffer.prompt.data.valid_blocker_ids.map((id) => objectChoice(id, "blocker")),
          ...[...new Set(edges.map(([, id]) => id))].map((id) => objectChoice(id, "blocked")),
        ],
      } },
    }],
  };
  const offer = { ...priorOffer, viewer };
  const key = (blocker: number, attacker: number) => `${blocker}:${attacker}`;
  const complete = declarations.map((pairs) => ({
    set: new Set(pairs.map(([b, a]) => key(b, a))),
    free: !payable(pairs),
  }));
  const assess = (base: Map<number, Set<number>>): BlockDraftSupport => {
    const pins = new Set([...base].flatMap(([b, targets]) => [...targets].map((a) => key(b, a))));
    const completions = complete.filter((candidate) => [...pins].every((pin) => candidate.set.has(pin)));
    const exact = completions.find((candidate) => candidate.set.size === pins.size);
    const verdict: BlockDraftSupport["verdict"] = exact === undefined
      ? (completions.length > 0 ? "incomplete" : "impossible")
      : exact.free ? "confirmable" : "payableUnproved";
    return {
      key: [...pins].sort().join(","), offer, base, verdict, pending: false,
      additions: new Set(completions.filter((candidate) => candidate.free)
        .flatMap((candidate) => [...candidate.set].filter((edge) => !pins.has(edge)))),
    };
  };
  const answer = (request: InteractionPreviewRequest): InteractionPreview => {
    if (request.interactionId !== interactionId || request.response.type !== "relations") {
      throw new Error("Unexpected block preview request");
    }
    const base = new Map<number, Set<number>>();
    for (const relation of request.response.data.relations) {
      const edge = edges.find(([b, a]) => source(b) === relation.sourceId && target(a) === relation.targetId);
      if (!edge || relation.group !== null) throw new Error("Unknown block relation");
      const [b, a] = edge;
      const targets = base.get(b) ?? new Set<number>();
      if (targets.has(a)) throw new Error("Duplicate block relation");
      targets.add(a);
      base.set(b, targets);
    }
    const support = assess(base);
    const confirmable = support.verdict === "confirmable";
    return {
      requestId: request.requestId, interactionId,
      status: confirmable ? { type: "confirmable" } : { type: "rejected", data: { reason: "constraintUnsatisfied" } },
      progress: { selected: 0, minimum: 0, maximum: null, aggregate: null, confirmable },
      outcome: confirmable ? "advanced" : "rejected",
      summaries: confirmable ? ["confirmAvailable", "progress"] : ["confirmUnavailable"],
      shortcutPreview: null,
      draft: { verdict: support.verdict, additions: edges
        .filter(([b, a]) => support.additions.has(key(b, a)))
        .map(([b, a]) => ({ sourceId: source(b), targetId: target(a), group: null })) },
    };
  };
  const previewInteraction = vi.fn(async (request: InteractionPreviewRequest) => answer(request));
  useGameStore.setState({
    viewerInteraction: viewer,
    adapter: { ...useGameStore.getState().adapter, previewInteraction } as EngineAdapter,
  });
  useUiStore.setState({ blockOffer: offer, blockDraftProposal: null,
    blockDraftSupport: synchronous ? assess(ui.blockerAssignments) : null, blockDraftPreviewState: "pending" });
  if (synchronous) {
    stopBlockDraftScenario = useUiStore.subscribe((state, previous) => {
      if (state.blockOffer !== offer || state.blockerAssignments === previous.blockerAssignments) return;
      useUiStore.setState({ blockDraftSupport: assess(state.blockerAssignments), blockDraftPreviewState: "ready" });
    });
  }
  return { answer, previewInteraction };
}
type GameStoreTestState = Partial<GameStore> & {
  dispatch?: GameStore["dispatch"];
  gameState?: GameState;
  legalActions?: GameAction[];
  waitingFor?: WaitingFor | null;
};

export function setGameStoreForTest({
  gameState = buildGameState(),
  waitingFor = gameState.waiting_for,
  dispatch = vi.fn().mockResolvedValue([]),
  legalActions,
  ...overrides
}: GameStoreTestState = {}) {
  act(() => {
    useGameStore.setState({
      gameState,
      waitingFor,
      dispatch,
      ...(legalActions === undefined ? {} : { legalActions }),
      ...overrides,
    });
  });

  return { dispatch, gameState, waitingFor };
}

/** Scripted complete declarations, not a TypeScript legality implementation.
 * Exercises the real client preview ingress and opaque-ID decoding. `payable`
 * marks exact declarations whose printed attacker tax (Propaganda) the reducer
 * must quote: they read `payableUnproved` and stay out of the free frontier. */
export function seedAttackDraftScenario(
  declarations: readonly (readonly [number, AttackTarget][])[],
  payable: (declaration: readonly (readonly [number, AttackTarget])[]) => boolean = () => false,
) {
  const game = useGameStore.getState();
  const prompt = game.waitingFor;
  if (prompt?.type !== "DeclareAttackers" || !game.gameState) throw new Error("Expected attacker prompt");
  const interactionId = "attack-test" as InteractionId;
  const source = (id: number) => `a-${id}` as InteractionChoiceId;
  const targetKey = (target: AttackTarget) => `${target.type}-${target.data}`;
  const targetId = (target: AttackTarget) => `d-${targetKey(target)}` as InteractionChoiceId;
  const targets = prompt.data.valid_attack_targets ?? [];
  const edges = prompt.data.valid_attacker_ids.flatMap((id) =>
    (prompt.data.valid_attack_targets_by_attacker ? prompt.data.valid_attack_targets_by_attacker[id] ?? [] : targets)
      .map((target) => ({ id, target })));
  const objectSurface = (id: number, role: "attacker" | "attackTarget") => ({
    type: "object" as const, data: { role, reference: String(id), index: null, name: null,
      zone: null, controller: null, power: null, tapped: null },
  });
  const viewer: ViewerInteraction = {
    ...recommendedPassView("unused", getPlayerId()), autoPassRecommended: false,
    opportunities: [{
      interactionId,
      surfaces: [{ type: "selection", data: { intent: "attack",
        constraint: { type: "engineValidatedCount", data: { min: 0, max: prompt.data.valid_attacker_ids.length } },
        confirm: "explicit" } }],
      progress: { selected: 0, minimum: 0, maximum: prompt.data.valid_attacker_ids.length, aggregate: null, confirmable: false },
      response: { type: "schema", data: {
        spec: { type: "relations", data: { min: 0, max: prompt.data.valid_attacker_ids.length,
          sourceConstraint: "engineValidated", allowGroups: true, confirm: "explicit",
          edges: prompt.data.valid_attacker_ids.map((id) => ({ sourceId: source(id),
            targetIds: edges.filter((edge) => edge.id === id).map((edge) => targetId(edge.target)) })) } },
        candidates: [
          ...prompt.data.valid_attacker_ids.map((id) => ({ id: source(id), status: { type: "available" as const },
            surfaces: [objectSurface(id, "attacker")] })),
          ...targets.map((target) => ({ id: targetId(target), status: { type: "available" as const },
            surfaces: target.type === "Player"
              ? [{ type: "player" as const, data: { role: "attackTarget" as const, index: null, seat: target.data } }]
              : [objectSurface(target.data, "attackTarget")] })),
        ],
      } },
    }],
  };
  const answer = (request: InteractionPreviewRequest): InteractionPreview => {
    if (request.interactionId !== interactionId || request.response.type !== "relations") throw new Error("Unexpected attack preview");
    const pins = request.response.data.relations.map((relation) => {
      const edge = edges.find((edge) => source(edge.id) === relation.sourceId && targetId(edge.target) === relation.targetId);
      if (!edge || relation.group !== null) throw new Error("Unknown attack relation");
      return edge;
    });
    const selected = (request.response.data.sources ?? []).map((choice) => {
      const id = prompt.data.valid_attacker_ids.find((id) => source(id) === choice);
      if (id === undefined) throw new Error("Unknown selected attacker");
      return id;
    });
    const completions = declarations.filter((declaration) =>
      selected.every((id) => declaration.some(([attacker]) => attacker === id))
      && pins.every((pin) => declaration.some(([id, target]) => id === pin.id && targetKey(target) === targetKey(pin.target))));
    const freeCompletions = completions.filter((declaration) => !payable(declaration));
    const exact = completions.find((declaration) => declaration.length === pins.length);
    // CR 508.1h-j: a complete taxed declaration is payable, not confirmable;
    // only the reducer may quote and collect the payment.
    const verdict: AttackDraftSupport["verdict"] = exact === undefined
      ? (completions.length ? "incomplete" : "impossible")
      : payable(exact) ? "payableUnproved" : "confirmable";
    const confirmable = verdict === "confirmable";
    return {
      requestId: request.requestId, interactionId,
      status: confirmable ? { type: "confirmable" } : { type: "rejected", data: { reason: "constraintUnsatisfied" } },
      progress: { selected: pins.length, minimum: 0, maximum: null, aggregate: null, confirmable },
      outcome: "preserved", summaries: [],
      draft: { verdict, additions: edges.filter((edge) => !pins.some((pin) => pin.id === edge.id)
        && freeCompletions.some((declaration) => declaration.some(([id, target]) =>
          id === edge.id && targetKey(target) === targetKey(edge.target))))
        .map((edge) => ({ sourceId: source(edge.id), targetId: targetId(edge.target), group: null })) },
    };
  };
  const previewInteraction = vi.fn(async (request: InteractionPreviewRequest) => answer(request));
  useGameStore.setState({ viewerInteraction: viewer, adapter: buildEngineAdapterMock(game.gameState, { previewInteraction }) });
  return { answer, previewInteraction };
}
