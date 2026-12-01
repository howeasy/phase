import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AttackerInfo, GameObject, GameState, WaitingFor } from "../../../adapter/types.ts";
import { dispatchAction } from "../../../game/dispatch.ts";
import type * as DispatchModule from "../../../game/dispatch.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { blockerAssignmentPairs, useUiStore } from "../../../stores/uiStore.ts";
import {
  buildGameObject,
  buildObjectMap,
  gameObjectFactory,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPendingCast,
  buildPlayers,
  buildTargetSelectionProgress,
  buildTargetSelectionSlot,
  buildTargetSelectionWaitingFor,
  gameStateFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { toCardProps } from "../../../viewmodel/cardProps.ts";
import type { GroupedPermanent as GroupedPermanentType } from "../../../viewmodel/battlefieldProps.ts";
import { ActionButton } from "../ActionButton.tsx";
import { BattlefieldRow } from "../BattlefieldRow.tsx";
import { BoardInteractionContext } from "../BoardInteractionContext.tsx";
import { getGroupRenderMode } from "../groupRenderMode.ts";
import { GroupedPermanentDisplay } from "../GroupedPermanent.tsx";
import { attackLungeBand } from "../../../animation/attackLunge.ts";
import { PermanentCard } from "../PermanentCard.tsx";
import { seedAttackDraftScenario, seedBlockDraftScenario, seedBlockRooms } from "../../../test/helpers/gameStoreHelpers";

vi.mock("../../../game/dispatch.ts", async (importOriginal) => ({
  ...await importOriginal<typeof DispatchModule>(),
  dispatchAction: vi.fn(),
}));

vi.mock("../../card/CardImage.tsx", () => ({
  CardImage: ({ cardName }: { cardName: string }) => (
    <div aria-label={cardName} style={{ height: "var(--card-h)", width: "var(--card-w)" }} />
  ),
}));

function makeObject(id: number): GameObject {
  return buildGameObject({
    id,
    card_id: 100,
    name: "Saproling",
    power: 1,
    toughness: 1,
    card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Saproling"] },
    color: ["Green"],
    base_power: 1,
    base_toughness: 1,
    base_color: ["Green"],
    timestamp: id,
  });
}

function makeState(waitingFor: WaitingFor): GameState {
  const objects = buildObjectMap(
    ...[1, 2, 3, 4, 5].map((id) => makeObject(id)),
  );
  return buildGameState({
    objects,
    battlefield: [1, 2, 3, 4, 5],
    waiting_for: waitingFor,
  });
}

function makeGroup(ids = [1, 2, 3, 4, 5]): GroupedPermanentType {
  return {
    name: "Saproling",
    ids,
    count: ids.length,
    representative: toCardProps(makeObject(1)),
    isUnboundedPile: false,
  };
}

function renderGroup(options: {
  boardChoiceObjectIds?: Set<number>;
  validAttackerIds?: Set<number>;
  validTargetObjectIds?: Set<number>;
  committedAttackerIds?: Set<number>;
  committedBlockerIds?: Set<number>;
  group?: GroupedPermanentType;
} = {}) {
  const group = options.group ?? makeGroup();
  return render(
    <BoardInteractionContext.Provider
      value={{
        activatableObjectIds: new Set(),
        blockableAttackerIds: new Set(),
        boardChoiceObjectIds: options.boardChoiceObjectIds ?? new Set(),
        committedAttackerIds: options.committedAttackerIds ?? new Set(),
        committedBlockerIds: options.committedBlockerIds ?? new Set(),
        incomingAttackerCounts: new Map(),
        manaTappableObjectIds: new Set(),
        selectableSacrificeObjectIds: new Set(),
        selectableManaCostCreatureIds: new Set(),
        showActivationRings: true,
        undoableTapObjectIds: new Set(),
        validAttackerIds: options.validAttackerIds ?? new Set(),
        validTargetObjectIds: options.validTargetObjectIds ?? new Set(),
      }}
    >
      <GroupedPermanentDisplay
        group={group}
        rowType="creatures"
        renderMode={getGroupRenderMode(group, {
          manualExpanded: false,
          containsBlockableAttackerDuringBlockers: false,
        })}
        onExpand={vi.fn()}
      />
    </BoardInteractionContext.Provider>,
  );
}

function renderCreatureRow() {
  return render(
    <BoardInteractionContext.Provider
      value={{
        activatableObjectIds: new Set(),
        blockableAttackerIds: new Set(),
        boardChoiceObjectIds: new Set(),
        committedAttackerIds: new Set(),
        committedBlockerIds: new Set(),
        incomingAttackerCounts: new Map(),
        manaTappableObjectIds: new Set(),
        selectableSacrificeObjectIds: new Set(),
        selectableManaCostCreatureIds: new Set(),
        showActivationRings: true,
        undoableTapObjectIds: new Set(),
        validAttackerIds: new Set(),
        validTargetObjectIds: new Set(),
      }}
    >
      <BattlefieldRow groups={[makeGroup()]} rowType="creatures" />
    </BoardInteractionContext.Provider>,
  );
}

describe("GroupedPermanentDisplay collapsed creature groups", () => {
  const attackTarget = { type: "Player" as const, data: 1 };

  beforeEach(() => {
    const waitingFor: WaitingFor = {
      type: "DeclareAttackers",
      data: {
        player: 0, valid_attacker_ids: [1, 2, 3, 4, 5],
        valid_attack_targets: [attackTarget],
      },
    };
    useGameStore.setState({
      gameState: makeState(waitingFor),
      waitingFor,
      gameMode: "local",
      pendingUndoId: null,
      legalActions: [],
      legalActionsByObject: {},
      manaPaymentPreviewSourceIds: [],
      spellCosts: {},
    });
    useUiStore.setState({
      selectedObjectId: null,
      hoveredObjectId: null,
      inspectedObjectId: null,
      combatMode: null,
      selectedAttackers: [],
      attackTargetAssignments: new Map(),
      attackerBands: [],
      attackDraftSupport: null,
      attackDraftProposal: null,
      pendingBlocker: null,
      blockerAssignments: new Map(),
      combatClickHandler: null,
      selectedCardIds: [],
      pendingAbilityChoice: null,
    });
    seedAttackDraftScenario(
      [[], [1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 5]]
        .map((ids) => ids.map((id) => [id, attackTarget] as const)),
    );
    usePreferencesStore.setState({
      battlefieldCardDisplay: "full_card",
      showKeywordStrip: false,
      tapRotation: "classic",
    });
    vi.mocked(dispatchAction).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps an attachment's type badge inside its own turned surface, not its host", () => {
    const host = buildGameObject({ ...makeObject(1), tapped: true, attachments: [2] });
    const equipment = buildGameObject({
      ...makeObject(2), tapped: true, attached_to: { type: "Object", data: 1 },
      card_types: { core_types: ["Artifact"], subtypes: ["Equipment"], supertypes: [] },
    });
    useGameStore.setState({ gameState: buildGameState({
      objects: buildObjectMap(host, equipment), battlefield: [1, 2],
    }) });
    renderGroup({ group: makeGroup([1]) });
    expect(screen.getByText("⚒").closest("[data-permanent-card]")?.getAttribute("data-permanent-card")).toBe("2");
  });

  it("renders five matching creatures as one representative with a prominent count badge", () => {
    const { container } = renderGroup();

    expect(container.querySelectorAll("[data-object-id]")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Expand Saproling group" })).toHaveTextContent("×5");
  });

  it.each([12, 17, 90])("keeps upright picking controls beside the moving %s-degree pile", async (angle) => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    const height = 112 * Math.abs(Math.cos(angle * Math.PI / 180))
      + 80 * Math.abs(Math.sin(angle * Math.PI / 180));
    let top = 300 + (112 - height) / 2 - 30;
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-group-root")) return new DOMRect(100, 300, 80, 112);
      if (this.hasAttribute("data-group-anchor")) return new DOMRect(90, top, 112, height);
      return original.call(this);
    });
    try {
      useUiStore.setState({ combatMode: "attackers", selectedAttackers: [1] });
      const { container } = renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });
      const controls = screen.getByRole("group", { name: "Choose Saproling token" })
        .closest<HTMLElement>("[data-row-overlay]")!;
      await waitFor(() => expect(parseFloat(controls.style.top)).toBeCloseTo(top + height - 300 + 4));
      top -= 18;
      container.querySelector<HTMLElement>("[data-group-visual]")!.style.transform = `translateY(-48px) rotate(${angle}deg)`;
      await waitFor(() => expect(parseFloat(controls.style.top)).toBeCloseTo(top + height - 300 + 4));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "+1" })); });
      expect(useUiStore.getState().selectedAttackers).toEqual([1, 2]);
    } finally {
      measure.mockRestore();
    }
  });

  it("marks a collapsed pile that may be declared as attackers with a dashed orange outline", () => {
    useUiStore.setState({ combatMode: "attackers" });

    const { container } = renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });

    const pileRing = container.querySelector<HTMLElement>('[class*="inset-[-3px]"]');
    expect(pileRing).not.toBeNull();
    expect(pileRing?.className).toContain("outline-dashed");
    expect(pileRing?.className).toContain("outline-orange-400");
  });

  it("keeps the solid orange ring once a pile is picked to attack", () => {
    useUiStore.setState({ combatMode: "attackers", selectedAttackers: [1] });

    const { container } = renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });

    const pileRing = container.querySelector<HTMLElement>('[class*="inset-[-3px]"]');
    expect(pileRing?.className).toContain("ring-orange-400");
    expect(pileRing?.className).not.toContain("outline-orange-400");
  });
  it.each(["classic", "mtga"] as const)("keeps only the pending-source ring inside a turned %s pile", (tapRotation) => {
    const waitingFor = useGameStore.getState().waitingFor!;
    const state = makeState(waitingFor);
    state.objects[1].tapped = true;
    useGameStore.setState({ gameState: state });
    usePreferencesStore.setState({ tapRotation });

    const { container } = renderGroup({
      group: { ...makeGroup(), tokenFamily: "Saproling" },
      committedAttackerIds: new Set([1]),
      validAttackerIds: new Set([1, 2, 3, 4, 5]),
    });
    fireEvent.click(screen.getByRole("button", { name: "Fan out Saproling" }));
    expect(screen.getByRole("dialog", { name: "5 × Saproling" })).toBeInTheDocument();
    act(() => useUiStore.setState({ pendingAbilityChoice: { objectId: 3, actions: [] } }));
    expect(screen.queryByRole("dialog", { name: "5 × Saproling" })).toBeNull();
    // Peeking the chooser must not let its source fan reopen over it either.
    fireEvent.click(screen.getByRole("button", { name: "Fan out Saproling" }));
    expect(screen.queryByRole("dialog", { name: "5 × Saproling" })).toBeNull();
    const ring = container.querySelector('[data-pending-choice-ring="true"]');
    const pile = container.querySelector<HTMLElement>("[data-group-visual]");
    expect(ring).not.toBeNull();
    expect(document.querySelectorAll('[data-pending-choice-ring="true"]')).toHaveLength(1);
    expect(pile).toContainElement(ring as HTMLElement);
    expect(pile?.style.transform).toContain(`rotate(${tapRotation === "classic" ? 90 : 17}deg)`);
    expect(container.querySelector('[data-group-attack-rim="true"]')).toBeNull();
    expect(container.querySelector('[class*="ring-orange-400"]')).toBeNull();

    act(() => useUiStore.getState().setPendingAbilityChoice(null));
    expect(container.querySelector('[data-pending-choice-ring="true"]')).toBeNull();
    expect(container.querySelector('[data-group-attack-rim="true"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fan out Saproling" }));
    expect(screen.getByRole("dialog", { name: "5 × Saproling" })).toBeInTheDocument();
  });

  it("closes an inspection fan for another pile's confirmation and re-enables it after dismissal", () => {
    renderGroup({ group: { ...makeGroup(), tokenFamily: "Saproling" } });
    const trigger = screen.getByRole("button", { name: "Fan out Saproling" });
    expect(trigger).toBeEnabled();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "5 × Saproling" })).toBeInTheDocument();

    act(() => useUiStore.setState({ pendingAbilityChoice: { objectId: 99, actions: [] } }));
    expect(trigger).toBeDisabled();
    expect(screen.queryByRole("dialog", { name: "5 × Saproling" })).toBeNull();
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog", { name: "5 × Saproling" })).toBeNull();

    act(() => useUiStore.getState().setPendingAbilityChoice(null));
    expect(trigger).toBeEnabled();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog", { name: "5 × Saproling" })).toBeInTheDocument();
  });


  it("keeps the solid sky ring on a pile of committed blockers", () => {
    // Submitted blockers are engine facts: the UI's assignment map is already
    // cleared, so only the committed set can keep the pile marked.
    const { container } = renderGroup({ committedBlockerIds: new Set([1]) });

    const pileRing = container.querySelector<HTMLElement>('[class*="inset-[-3px]"]');
    expect(pileRing?.className).toContain("ring-sky-400");
    expect(pileRing?.className).not.toContain("outline-sky-400");
  });

  it("keeps the solid sky ring on a pile holding the picked blocker awaiting its assignment", () => {
    const waitingFor: WaitingFor = {
      type: "DeclareBlockers",
      data: {
        player: 0,
        valid_blocker_ids: [1, 2, 3, 4, 5],
        valid_block_targets: { 1: [10], 2: [10], 3: [10], 4: [10], 5: [10] },
        block_capacities: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 },
      },
    };
    useGameStore.setState({ gameState: makeState(waitingFor), waitingFor });
    seedBlockRooms({ 1: [1], 2: [1], 3: [1], 4: [1], 5: [1] });
    useUiStore.setState({
      combatMode: "blockers",
      pendingBlocker: 1,
      combatClickHandler: vi.fn(),
      blockerAssignments: new Map(),
      selectedAttackers: [],
    });

    const { container } = renderGroup();

    // Candidate members are dashed; the one already picked keeps the solid
    // ring the entire pile now carries.
    const pileRing = container.querySelector<HTMLElement>('[class*="inset-[-3px]"]');
    expect(pileRing?.className).toContain("ring-sky-400");
    expect(pileRing?.className).not.toContain("outline-sky-400");
  });

  // DESIGN STEP 4 (∞-pile): an accepted object-growth loop's pile renders ∞, not ×N.
  it("renders ∞ instead of ×N for a collapsed unbounded-pile group", () => {
    renderGroup({ group: { ...makeGroup([1, 2, 3, 4, 5]), isUnboundedPile: true } });

    expect(
      screen.getByRole("button", { name: "Expand Saproling group" }),
    ).toHaveTextContent("∞");
  });

  // SHOULD-FIX #1 (singleton trap): count <= 1 → "single" mode renders no count
  // badge, but ∞ is COUNT-INDEPENDENT, so a 1-member pile must still show ∞.
  it("renders ∞ for a single-member unbounded-pile group", () => {
    renderGroup({ group: { ...makeGroup([1]), isUnboundedPile: true } });

    expect(screen.getByText("∞")).toBeInTheDocument();
  });

  it("renders a melded permanent inside the oversized melded frame", () => {
    const melded = gameObjectFactory
      .creature(9, 10)
      .named("Brisela, Voice of Nightmares")
      .withId(6)
      .melded([6, 7])
      .build();
    useGameStore.setState({
      gameState: buildGameState({ objects: buildObjectMap(melded), battlefield: [6] }),
    });

    const { container } = renderGroup({
      group: {
        name: melded.name,
        ids: [6],
        count: 1,
        representative: toCardProps(melded),
        isUnboundedPile: false,
      },
    });

    const frame = container.querySelector("[data-melded-card]");
    expect(frame).not.toBeNull();
    expect(frame?.querySelector('[data-object-id="6"]')).not.toBeNull();
  });

  it("renders an ordinary permanent at the row's card size", () => {
    const { container } = renderGroup({ group: makeGroup([1]) });

    expect(container.querySelector("[data-melded-card]")).toBeNull();
    expect(container.querySelector('[data-object-id="1"]')).not.toBeNull();
  });

  it("renders ×N (not ∞) when a group is not an unbounded pile", () => {
    renderGroup({ group: makeGroup([1, 2, 3, 4, 5]) });

    const badge = screen.getByRole("button", { name: "Expand Saproling group" });
    expect(badge).toHaveTextContent("×5");
    expect(badge).not.toHaveTextContent("∞");
  });

  it("regroups manually expanded duplicate creature groups from a stable row control", () => {
    const { container } = renderCreatureRow();

    fireEvent.click(screen.getByRole("button", { name: "Expand Saproling group" }));

    expect(container.querySelectorAll("[data-object-id]")).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Regroup duplicate creature groups" }));

    expect(container.querySelectorAll("[data-object-id]")).toHaveLength(1);
  });

  it("lifts an engine-selected mana source above the other cards in a staggered group", () => {
    useGameStore.setState({ manaPaymentPreviewSourceIds: [1] });

    const { container } = renderGroup({ group: makeGroup([1, 2]) });

    const selectedSource = container.querySelector('[data-object-id="1"]') as HTMLElement;
    const coveredCard = container.querySelector('[data-object-id="2"]') as HTMLElement;

    expect(selectedSource.parentElement?.style.zIndex).toBe("2");
    expect(coveredCard.parentElement?.style.zIndex).toBe("1");
  });

  it("renders a collapsed pile as one card with two offset under-cards", () => {
    const { container } = renderGroup();

    expect(container.querySelectorAll("[data-object-id]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-group-under-card]")).toHaveLength(2);
    expect(container.querySelector('[data-group-under-card="2"]')?.className).toContain(
      "group-hover/stack:translate-x-[14px]",
    );
  });

  it("shows the inline count controls only while the engine is asking", () => {
    const { unmount } = renderGroup();
    expect(
      screen.queryByRole("group", { name: "Choose Saproling token" }),
    ).toBeNull();
    unmount();

    useUiStore.setState({ combatMode: "attackers" });
    renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });

    const controls = screen.getByRole("group", { name: "Choose Saproling token" });
    expect(within(controls).getByRole("button", { name: "-1" })).toBeDisabled();
    expect(within(controls).getByRole("button", { name: "+1" })).toBeEnabled();
    expect(within(controls).getByRole("button", { name: "All" })).toBeEnabled();
  });

  it("fans out every member and closes with Escape", () => {
    useUiStore.setState({ combatMode: "attackers" });
    renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });

    fireEvent.click(screen.getByRole("button", { name: "Fan out Saproling" }));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-fan-member]")).toHaveLength(5);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("rotates and dims a tapped stack as a whole", () => {
    const waitingFor: WaitingFor = {
      type: "DeclareAttackers",
      data: { player: 0, valid_attacker_ids: [1, 2, 3, 4, 5] },
    };
    const tapped = [1, 2, 3, 4, 5].map((id) => ({ ...makeObject(id), tapped: true }));
    useGameStore.setState({
      gameState: buildGameState({
        objects: buildObjectMap(...tapped),
        battlefield: [1, 2, 3, 4, 5],
        waiting_for: waitingFor,
      }),
      waitingFor,
    });

    const { container } = renderGroup();

    const stack = container.querySelector<HTMLElement>("[data-group-stack]");
    const visual = container.querySelector<HTMLElement>("[data-group-visual]");
    expect(stack?.getAttribute("data-group-tapped")).toBe("true");
    expect(visual?.style.transform).toContain("rotate(90deg)");
    expect(visual?.style.filter).toContain("brightness(0.72)");
  });

  it("steps an attacking stack forward with an orange rim and sword flag", () => {
    useUiStore.setState({ combatMode: "attackers", selectedAttackers: [1] });
    const { container } = renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });

    const stack = container.querySelector<HTMLElement>("[data-group-stack]");
    const visual = container.querySelector<HTMLElement>("[data-group-visual]");
    expect(stack?.getAttribute("data-group-attacking")).toBe("true");
    expect(visual?.style.transform).toContain("translateY");
    expect(container.querySelector("[data-group-attack-rim]")).not.toBeNull();
    expect(container.querySelector("[data-group-attack-flag]")).not.toBeNull();
  });

  it("exposes a selected subset instead of moving non-attacking pile members", () => {
    useUiStore.setState({ combatMode: "attackers", selectedAttackers: [1] });
    const { container } = renderCreatureRow();
    expect(container.querySelector("[data-group-visual]")).toBeNull();
    expect(container.querySelector('[data-object-id="1"]')).not.toBeNull();
    expect(container.querySelector('[data-object-id="2"]')).not.toBeNull();
    expect(container.querySelector('[data-object-id="2"] [data-attack-arrow]')).toBeNull();
    expect(container.querySelector('[data-object-id="1"] [data-attack-arrow]')).not.toBeNull();
  });

  it("paints a collapsed declaration's power-banded lunge on the pile at combat pace", () => {
    const oldAnimate = HTMLElement.prototype.animate;
    const preferences = usePreferencesStore.getState();
    const runs: { element: HTMLElement; frames: Keyframe[]; options: KeyframeAnimationOptions }[] = [];
    HTMLElement.prototype.animate = function (frames, options) {
      runs.push({ element: this, frames: frames as Keyframe[], options: options as KeyframeAnimationOptions });
      return { cancel() {} } as Animation;
    };
    try {
      useGameStore.setState({ gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1 });
      usePreferencesStore.setState({ animationSpeedMultiplier: 2, pacingMultipliers: { combat: 1.5, effects: 1, banners: 1 } });
      useUiStore.setState({ combatMode: "attackers", selectedAttackers: [1, 2, 3, 4, 5] });
      renderGroup();
      const run = runs.find(run => run.element.hasAttribute("data-group-visual"))!;
      expect(run.options.duration).toBe(attackLungeBand(1).durationMs * 3);
      const positions = run.frames.map(frame => Number(/translateY\(([-\d.]+)px\)/.exec(String(frame.transform))?.[1]));
      const rest = positions.at(-1)!;
      expect(positions.some(position => position * rest < 0)).toBe(true);
      expect(Math.max(...positions.map(Math.abs))).toBeGreaterThan(Math.abs(rest));
    } finally {
      cleanup();
      HTMLElement.prototype.animate = oldAnimate;
      usePreferencesStore.setState({ animationSpeedMultiplier: preferences.animationSpeedMultiplier, pacingMultipliers: preferences.pacingMultipliers });
    }
  });

  it("opens an attacker picker that replaces only this group's selected attackers", async () => {
    const state = gameStateFactory.withPlayers(0, 1)
      .withObjects(...[1, 2, 3, 4, 5, 99].map(makeObject))
      .declareAttackers({
        valid_attacker_ids: [1, 2, 3, 4, 5, 99], valid_attack_targets: [attackTarget],
      }).build();
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });
    useUiStore.setState({ combatMode: "attackers", selectedAttackers: [99] });
    seedAttackDraftScenario(
      [[99], [99, 1], [99, 1, 2, 3, 4, 5]]
        .map((ids) => ids.map((id) => [id, attackTarget] as const)),
    );
    renderGroup({ validAttackerIds: new Set([1, 2, 3, 4, 5]) });

    // The count controls sit under the stack itself while the engine asks.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "+1" })); });

    expect(useUiStore.getState().selectedAttackers).toEqual([99, 1]);

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "All" })); });

    expect(useUiStore.getState().selectedAttackers).toEqual([99, 1, 2, 3, 4, 5]);
  });

  it("follows the visual through the attack step while the detailed picker stays open", async () => {
    useUiStore.setState({ combatMode: "attackers" });
    const { container } = renderGroup({ validAttackerIds: new Set([1, 2]) });
    const visual = container.querySelector<HTMLElement>("[data-group-visual]")!;
    let top = 45;
    let moving = false;
    vi.spyOn(visual, "getBoundingClientRect").mockImplementation(() => new DOMRect(20, top, 60, 40));
    Object.defineProperty(visual, "getAnimations", {
      value: () => moving ? [{ playState: "running" }] : [],
    });
    fireEvent.click(visual.querySelector("[data-object-id]")!);
    const picker = screen.getByRole("button", { name: /^close$/i }).closest<HTMLElement>(".fixed")!;
    expect(picker.style.top).toBe("93px");

    moving = true;
    top -= 10;
    fireEvent.click(within(picker).getByRole("button", { name: "+1" }));
    await vi.waitFor(() => expect(picker.style.top).toBe("83px"));
    top -= 20;
    moving = false;
    await vi.waitFor(() => expect(picker.style.top).toBe("63px"));
  });

  it.each([null, "attackers", "blockers"] as const)("dispatches a concrete target choice with combat mode %s", (combatMode) => {
    const staleCombatHandler = vi.fn();
    useUiStore.setState({ combatMode, combatClickHandler: staleCombatHandler });
    const waitingFor = buildTargetSelectionWaitingFor({
      data: {
        player: 0,
        pending_cast: buildPendingCast(),
        target_slots: [
          buildTargetSelectionSlot({
            legal_targets: [{ Object: 1 }, { Object: 2 }, { Object: 3 }],
          }),
        ],
        selection: buildTargetSelectionProgress({
          current_legal_targets: [{ Object: 1 }, { Object: 2 }, { Object: 3 }],
        }),
      },
    });
    useGameStore.setState({
      gameState: makeState(waitingFor),
      waitingFor,
    });
    renderGroup({ validTargetObjectIds: new Set([1, 2, 3]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));
    fireEvent.click(screen.getByRole("button", { name: "#3" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "ChooseTarget",
      data: { target: { Object: 3 } },
    });
    expect(staleCombatHandler).not.toHaveBeenCalled();
  });

  // CR 608.2d + CR 115.10a: a single-pick resolution choice is answered by one
  // board click, so a collapsed pile must offer its eligible members through the
  // picker. The identical payload as a multi-pick keeps the modal: no picker.
  it("dispatches a single-pick object selection from the collapsed picker", () => {
    const selection = (max: number | undefined): WaitingFor => ({
      type: "ChooseObjectsSelection",
      data: {
        player: 0,
        eligible: [
          { Object: 1 },
          { Object: 2 },
          { Object: 3 },
          { Object: 4 },
          { Object: 5 },
          { Player: 1 },
        ],
        min: 1,
        ...(max === undefined ? {} : { max }),
      },
    });

    for (const max of [2, undefined]) {
      const waitingFor = selection(max);
      useGameStore.setState({ gameState: makeState(waitingFor), waitingFor });
      renderGroup({ validTargetObjectIds: new Set([1, 2, 3, 4, 5]) });
      expect(
        screen.queryByRole("button", { name: "Choose Saproling token" }),
        `max ${max}`,
      ).toBeNull();
      cleanup();
    }
    expect(dispatchAction).not.toHaveBeenCalled();

    const waitingFor = selection(1);
    useGameStore.setState({ gameState: makeState(waitingFor), waitingFor });
    renderGroup({ validTargetObjectIds: new Set([1, 2, 3, 4, 5]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));
    fireEvent.click(screen.getByRole("button", { name: "#3" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "ChooseTarget",
      data: { target: { Object: 3 } },
    });
  });

  it("dispatches a concrete equip target from the picker", () => {
    const waitingFor: WaitingFor = {
      type: "EquipTarget",
      data: {
        player: 0,
        equipment_id: 42,
        valid_targets: [1, 2, 3],
      },
    };
    useGameStore.setState({
      gameState: makeState(waitingFor),
      waitingFor,
    });
    renderGroup({ validTargetObjectIds: new Set([1, 2, 3]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));
    fireEvent.click(screen.getByRole("button", { name: "#2" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "Equip",
      data: { equipment_id: 42, target_id: 2 },
    });
  });

  it("dispatches an immediate board choice from a collapsed group picker", () => {
    const waitingFor: WaitingFor = {
      type: "StationTarget",
      data: {
        player: 0,
        spacecraft_id: 42,
        eligible_creatures: [1, 2, 3],
      },
    };
    useGameStore.setState({
      gameState: makeState(waitingFor),
      waitingFor,
    });
    renderGroup({ boardChoiceObjectIds: new Set([1, 2, 3]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));
    // All eligible creatures in a collapsed group are visually identical, so the
    // picker resolves with a single labelled action instead of a #1..#N list.
    fireEvent.click(screen.getByRole("button", { name: "Station" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "ActivateStation",
      data: { spacecraft_id: 42, creature_id: 1 },
    });
  });

  it("uses delegated untap authority for a collapsed group picker", () => {
    const waitingFor: WaitingFor = {
      type: "UntapChoice",
      data: { player: 1, candidates: [1] },
    };
    const gameState = {
      ...makeState(waitingFor),
      turn_decision_controller: 0,
      active_player: 1,
    };
    useGameStore.setState({ gameState, waitingFor });
    renderGroup({ boardChoiceObjectIds: new Set([1]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));
    fireEvent.click(screen.getByRole("button", { name: "Untap" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "ChooseUntap",
      data: { object_id: 1, untap: true },
    });
  });

  it("sacrifices one of many identical tokens with a single action (no #1-#N list) — #4375", () => {
    const waitingFor: WaitingFor = {
      type: "EffectZoneChoice",
      data: {
        player: 0,
        cards: [1, 2, 3, 4, 5],
        count: 1,
        source_id: 99,
        effect_kind: "Sacrifice",
        zone: "Battlefield",
        destination: null,
      },
    };
    useGameStore.setState({
      gameState: makeState(waitingFor),
      waitingFor,
    });
    renderGroup({ boardChoiceObjectIds: new Set([1, 2, 3, 4, 5]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));

    // No numbered per-token list — the indistinguishable tokens collapse to one
    // action button labelled by intent.
    expect(screen.queryByRole("button", { name: "#1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "#5" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sacrifice" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "SelectCards",
      data: { cards: [1] },
    });
  });

  it("picks a quantity of identical tokens via the stepper for a multi sacrifice — #4375", () => {
    const waitingFor: WaitingFor = {
      type: "EffectZoneChoice",
      data: {
        player: 0,
        cards: [1, 2, 3, 4, 5],
        count: 2,
        source_id: 99,
        effect_kind: "Sacrifice",
        zone: "Battlefield",
        destination: null,
      },
    };
    useGameStore.setState({
      gameState: makeState(waitingFor),
      waitingFor,
    });
    renderGroup({ boardChoiceObjectIds: new Set([1, 2, 3, 4, 5]) });

    fireEvent.click(screen.getByRole("button", { name: "Choose Saproling token" }));

    // Count stepper replaces the #1..#N toggle grid.
    expect(screen.queryByRole("button", { name: "#1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(dispatchAction).toHaveBeenCalledWith({
      type: "SelectCards",
      data: { cards: [1, 2] },
    });
  });

});

// Through BattlefieldRow, not GroupedPermanentDisplay directly: BattlefieldRow
// is the single computation of renderMode, and its `blockableAttackerIds`
// conjunct is what replaced the defect this suite used to encode — a group
// containing the defender's OWN valid blockers could never legitimately share
// a groupKey with a committed attacker (a group is per-controller).
describe("BattlefieldRow render mode during blocker declaration", () => {
  function renderRowWithContext(
    group: GroupedPermanentType,
    context: { blockableAttackerIds?: Set<number>; committedAttackerIds?: Set<number> } = {},
  ) {
    return render(
      <BoardInteractionContext.Provider
        value={{
          activatableObjectIds: new Set(),
          blockableAttackerIds: context.blockableAttackerIds ?? new Set(),
          boardChoiceObjectIds: new Set(),
          committedAttackerIds: context.committedAttackerIds ?? new Set(),
          committedBlockerIds: new Set(),
          incomingAttackerCounts: new Map(),
          manaTappableObjectIds: new Set(),
          selectableSacrificeObjectIds: new Set(),
          selectableManaCostCreatureIds: new Set(),
          showActivationRings: true,
          undoableTapObjectIds: new Set(),
          validAttackerIds: new Set(),
          validTargetObjectIds: new Set(),
        }}
      >
        <BattlefieldRow groups={[group]} rowType="creatures" />
      </BoardInteractionContext.Provider>,
    );
  }

  beforeEach(() => {
    useUiStore.setState({ combatMode: "blockers" });
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps a large blockable attacker pile collapsed during blocker declaration", () => {
    const ids = [1, 2, 3, 4, 5, 6];
    const { container } = renderRowWithContext(makeGroup(ids), {
      blockableAttackerIds: new Set(ids),
    });

    const cards = container.querySelectorAll("[data-object-id]");
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute("data-grouped-ids")).toBe(ids.join(" "));
  });

  it("expands a small blockable attacker group during blocker declaration", () => {
    const ids = [1, 2, 3];
    const { container } = renderRowWithContext(makeGroup(ids), {
      blockableAttackerIds: new Set(ids),
    });

    expect(container.querySelectorAll("[data-object-id]")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Collapse Saproling group" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Regroup duplicate creature groups" })).toBeNull();
  });

  it("does not expand a small group whose attackers this player cannot block", () => {
    const ids = [1, 2, 3];
    const { container } = renderRowWithContext(makeGroup(ids), {
      committedAttackerIds: new Set(ids),
    });

    // Staggered mode still mounts every member, so member count alone does
    // not distinguish the two; the badge does.
    expect(container.querySelectorAll("[data-object-id]")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Expand Saproling group" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Collapse Saproling group" })).not.toBeInTheDocument();
  });
});

// Real component path: <ActionButton/> (blocker click + Confirm), the pile
// through <BattlefieldRow>, and the two blockers through <PermanentCard/>, all
// under one BoardInteractionContext.Provider. The suite mocks only
// game/dispatch.ts and card/CardImage.tsx (top of file); dispatchAction is the
// observed seam. Fixture:
//   pile 11..17, controller 1 ("Scute Swarm"); attackers 11-15 -> Player 0
//   (the local defender); 16,17 -> Planeswalker 50. Blockers 100 ("Grizzly
//   Bears") and 101 ("Runeclaw Bear"), controller 0.
//   valid_block_targets: {100: [14,15,16,17], 101: [11,12,13,14,15,16,17]}
//   block_requirements: {17: {count: 2}} (CR 509.1b/702.111b)
//   must_be_blocked_targets: {100: [15], 101: [15]} (CR 509.1c)
// For blocker 100 this gives four singleton stacks — {14} You; {15} You +
// must-be-blocked; {16} Planeswalker; {17} Planeswalker + Needs 2 — so 15 is
// the non-lowest legal Player-target member for 100, and 11-13 are legal only
// for 101 (so blocker 100's assignments never touch them).
describe("collapsed attacker pile blocker-assignment picker (integration)", () => {
  const PILE_IDS = [11, 12, 13, 14, 15, 16, 17];
  let declarations: [number, number][][] = [];

  const DEFAULT_ATTACKERS: AttackerInfo[] = [
    { object_id: 11, defending_player: 0, attack_target: { type: "Player", data: 0 } },
    { object_id: 12, defending_player: 0, attack_target: { type: "Player", data: 0 } },
    { object_id: 13, defending_player: 0, attack_target: { type: "Player", data: 0 } },
    { object_id: 14, defending_player: 0, attack_target: { type: "Player", data: 0 } },
    { object_id: 15, defending_player: 0, attack_target: { type: "Player", data: 0 } },
    { object_id: 16, defending_player: 0, attack_target: { type: "Planeswalker", data: 50 } },
    { object_id: 17, defending_player: 0, attack_target: { type: "Planeswalker", data: 50 } },
  ];

  function attackerObject(id: number): GameObject {
    return buildGameObject({
      id,
      card_id: 900,
      name: "Scute Swarm",
      owner: 1,
      controller: 1,
      power: 1,
      toughness: 1,
      card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Insect"] },
      color: ["Green"],
      base_power: 1,
      base_toughness: 1,
      base_color: ["Green"],
      timestamp: id,
    });
  }

  function blockerObject(id: number, name: string): GameObject {
    return buildGameObject({
      id,
      card_id: 901 + id,
      name,
      owner: 0,
      controller: 0,
      power: 2,
      toughness: 2,
      card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Bear"] },
      color: ["Green"],
      base_power: 2,
      base_toughness: 2,
      base_color: ["Green"],
      timestamp: id,
    });
  }

  function pileGroup(): GroupedPermanentType {
    return {
      name: "Scute Swarm",
      ids: PILE_IDS,
      count: PILE_IDS.length,
      representative: toCardProps(attackerObject(PILE_IDS[0])),
      isUnboundedPile: false,
    };
  }

  function blockersPrompt(
    overrides: Partial<Extract<WaitingFor, { type: "DeclareBlockers" }>["data"]> = {},
  ): WaitingFor {
    return {
      type: "DeclareBlockers",
      data: {
        player: 0,
        valid_blocker_ids: [100, 101],
        valid_block_targets: { 100: [14, 15, 16, 17], 101: [11, 12, 13, 14, 15, 16, 17] },
        block_requirements: { 17: { count: 2 } },
        must_be_blocked_targets: { 100: [15], 101: [15] },
        // 100 is an ordinary one-blocker creature; 101 may block two.
        block_capacities: { 100: 1, 101: 2 },
        ...overrides,
      },
    };
  }

  function renderBoard(waitingFor: WaitingFor, attackers: AttackerInfo[] = DEFAULT_ATTACKERS, groupBears = false,
    rooms: Record<string, number[]> = { 100: [1], 101: [2, 1] },
    options: {
      payable?: (declaration: readonly (readonly [number, number])[]) => boolean;
      synchronous?: boolean;
      deferPreview?: Promise<void>;
      additionalObjects?: GameObject[];
    } = {}) {
    const objects = buildObjectMap(
      ...PILE_IDS.map(attackerObject),
      blockerObject(100, "Grizzly Bears"),
      blockerObject(101, groupBears ? "Grizzly Bears" : "Runeclaw Bear"),
      ...(groupBears ? [{ ...blockerObject(18, "Runeclaw Bear"), owner: 1, controller: 1 }] : []),
      ...(options.additionalObjects ?? []),
    );
    const gameState = buildGameState({
      objects,
      battlefield: Object.values(objects).map((object) => object.id),
      players: buildPlayers([{ id: 0 }, { id: 1 }]),
      waiting_for: waitingFor,
      combat: {
        attackers,
        blocker_assignments: {},
        blocker_to_attacker: {},
        blockers_declared_by: [],
        pending_blocker_declaration_events: [],
        damage_assignments: {},
        first_strike_done: false,
        damage_step_index: null,
        pending_damage: [],
        regular_damage_done: false,
      },
    });
    useGameStore.setState({ gameState, waitingFor, legalActions: [] });
    seedBlockRooms(rooms);
    if (declarations.length > 0) {
      seedBlockDraftScenario(declarations, options.synchronous ?? true, options.payable);
    }
    if (options.deferPreview) {
      const gate = options.deferPreview;
      useGameStore.setState((state) => {
        const adapter = state.adapter!;
        const base = adapter.previewInteraction!;
        return {
          adapter: { ...adapter, previewInteraction: async (request, actor) => {
            await gate;
            return base(request, actor);
          } },
        };
      });
    }

    return render(
      <BoardInteractionContext.Provider
        value={{
          activatableObjectIds: new Set(),
          blockableAttackerIds: new Set(PILE_IDS),
          boardChoiceObjectIds: new Set(),
          committedAttackerIds: new Set(PILE_IDS),
          committedBlockerIds: new Set(),
          incomingAttackerCounts: new Map(),
          manaTappableObjectIds: new Set(),
          selectableSacrificeObjectIds: new Set(),
          selectableManaCostCreatureIds: new Set(),
          showActivationRings: true,
          undoableTapObjectIds: new Set(),
          validAttackerIds: new Set(),
          validTargetObjectIds: new Set(),
        }}
      >
        <ActionButton />
        <BattlefieldRow groups={[pileGroup()]} rowType="creatures" />
        {groupBears ? <>
          <BattlefieldRow groups={[{
            name: "Grizzly Bears", ids: [100, 101], count: 2,
            representative: toCardProps(objects[100]), isUnboundedPile: false,
          }]} rowType="creatures" />
          <PermanentCard objectId={18} />
        </> : <>
          <PermanentCard objectId={100} />
          <PermanentCard objectId={101} />
        </>}
      </BoardInteractionContext.Provider>,
    );
  }

  function clickPermanent(container: HTMLElement, id: number) {
    fireEvent.click(container.querySelector(`[data-object-id="${id}"]`) as HTMLElement);
  }

  function groupWhere(predicate: (label: string) => boolean) {
    return screen.getAllByRole("group").find((g) => predicate(g.getAttribute("aria-label") ?? ""))!;
  }

  beforeEach(() => {
    declarations = [];
    useUiStore.setState({
      combatMode: null,
      selectedAttackers: [],
      pendingBlocker: null,
      blockerAssignments: new Map(),
      combatClickHandler: null,
    });
    vi.mocked(dispatchAction).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("offers no picker on the pile before a blocker is pending", () => {
    renderBoard(blockersPrompt());

    expect(screen.queryByRole("button", { name: "Choose Scute Swarm token" })).not.toBeInTheDocument();
  });

  it("opens the collapsed block-target picker for a taxed block and submits the paid proposal", async () => {
    // Archangel of Tithes: "As long as this creature is attacking, creatures
    // can't block unless their controller pays {1} for each of those creatures."
    // The only completion is legal but payable, so the free frontier is empty.
    declarations = [[], [[100, 14]]];
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 100: [14] },
        block_capacities: { 100: 1 },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      DEFAULT_ATTACKERS, false, { 100: [1] },
      { payable: (pairs) => pairs.length > 0 },
    );
    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));

    const stack = groupWhere(() => true);
    expect(within(stack).getByText("0 / 1")).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(stack).getByRole("button", { name: "+1" })); });

    // A paid block stays a proposal, never an installed free placement.
    expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([]);
    const submit = screen.getByRole("button", { name: "Submit Blockers for Validation" });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers", data: { assignments: [[100, 14]] },
    });
  });

  it.each(["paid", "pending"] as const)("composes and removes %s collapsed block proposals before acceptance", async (previewState) => {
    // Archangel of Tithes (Scryfall):
    // "Flying"
    // "As long as this creature is untapped, creatures can't attack you or
    // planeswalkers you control unless their controller pays {1} for each of
    // those creatures."
    // "As long as this creature is attacking, creatures can't block unless
    // their controller pays {1} for each of those creatures."
    // CR 509.1d-f: these Bears' blocks remain payable proposals, not free edges.
    const archangel = gameObjectFactory.creature(3, 5).withId(200)
      .named("Archangel of Tithes").ownedBy(1).onBattlefield().tapped().build();
    declarations = [[], [[100, 11]], [[101, 12]], [[100, 11], [101, 12]]];
    const release = Promise.withResolvers<void>();
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 100: [11, 12], 101: [11, 12] },
        block_capacities: { 100: 1, 101: 1 },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      [...DEFAULT_ATTACKERS, {
        object_id: archangel.id, defending_player: 0, attack_target: { type: "Player", data: 0 },
      }],
      false, { 100: [1], 101: [1] },
      {
        additionalObjects: [archangel],
        payable: (pairs) => pairs.length > 0,
        synchronous: false,
        deferPreview: previewState === "pending" ? release.promise : undefined,
      },
    );
    try {
      clickPermanent(container, 100);
      fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
      await act(async () => {
        fireEvent.click(within(groupWhere(() => true)).getByRole("button", { name: "+1" }));
      });
      expect(within(groupWhere(() => true)).getByText("1 / 1")).toBeInTheDocument();
      expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([]);
      expect(useUiStore.getState().blockDraftPreviewState).toBe(previewState === "pending" ? "pending" : "ready");
      if (previewState === "paid") {
        expect(useUiStore.getState().blockDraftSupport?.verdict).toBe("payableUnproved");
      }

      clickPermanent(container, 101);
      expect(within(groupWhere((label) => label.includes("Blocked by Grizzly Bears"))).getByText("0 / 1")).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(within(groupWhere((label) => label.includes("Unblocked"))).getByRole("button", { name: "+1" }));
      });
      expect(blockerAssignmentPairs(useUiStore.getState().blockDraftProposal!)).toEqual([[100, 11], [101, 12]]);
      expect(within(groupWhere((label) => !label.includes("Blocked by"))).getByText("1 / 1")).toBeInTheDocument();

      clickPermanent(container, 100);
      await act(async () => {
        fireEvent.click(within(groupWhere((label) => !label.includes("Blocked by"))).getByRole("button", { name: "-1" }));
      });
      expect(within(groupWhere((label) => !label.includes("Blocked by"))).getByText("0 / 1")).toBeInTheDocument();
      expect(blockerAssignmentPairs(useUiStore.getState().blockDraftProposal!)).toEqual([[101, 12]]);
      expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([]);
      expect(dispatchAction).not.toHaveBeenCalled();
    } finally {
      await act(async () => { release.resolve(); });
    }

    const submit = await screen.findByRole("button", { name: "Submit Blockers for Validation" });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers", data: { assignments: [[101, 12]] },
    });
  });

  it("shows the block-target picker while the frontier reply is still pending", async () => {
    declarations = [[], [[100, 14]]];
    const release = Promise.withResolvers<void>();
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 100: [14] },
        block_capacities: { 100: 1 },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      DEFAULT_ATTACKERS, false, { 100: [1] },
      { synchronous: false, deferPreview: release.promise },
    );
    clickPermanent(container, 100);
    // No synchronous support was injected: opening must not wait for the reply.
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    const stack = groupWhere(() => true);
    expect(within(stack).getByText("0 / 1")).toBeInTheDocument();

    await act(async () => { release.resolve(); });
    await act(async () => { fireEvent.click(within(stack).getByRole("button", { name: "+1" })); });
    expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([[100, 14]]);
  });

  it("two grouped Grizzly Bears cannot block three attackers by mixing picker and card clicks", async () => {
    declarations = [[], [[100, 11]], [[100, 11], [101, 12]], [[100, 11], [101, 18]]];
    const { container } = renderBoard(blockersPrompt({
      valid_block_targets: { 100: [11, 12, 18], 101: [11, 12, 18] },
      block_capacities: { 100: 1, 101: 1 }, block_requirements: {}, must_be_blocked_targets: {},
    }), [...DEFAULT_ATTACKERS, { ...DEFAULT_ATTACKERS[0], object_id: 18 }], true, { 100: [1], 101: [1] });
    expect(screen.getByRole("button", { name: "Expand Grizzly Bears group" })).toBeInTheDocument();
    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    fireEvent.click(within(groupWhere(() => true)).getByRole("button", { name: "+1" }));
    clickPermanent(container, 101);
    fireEvent.click(within(groupWhere((label) => label.includes("Unblocked"))).getByRole("button", { name: "+1" }));
    await act(async () => { clickPermanent(container, 18); });
    // An unsupported click is an unproved proposal, not a third board block.
    // Its exact rejection must gate submission without changing accepted edges.
    expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([[100, 11], [101, 12]]);
    const rejected = screen.getByRole("button", { name: "Confirm Blockers (3)" });
    expect(rejected).toBeDisabled();
    fireEvent.click(rejected);
    expect(dispatchAction).not.toHaveBeenCalled();
    // Remove the rejected edge, then confirm the original accepted pair.
    await act(async () => { clickPermanent(container, 18); });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (2)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers", data: { assignments: [[100, 11], [101, 12]] },
    });
    fireEvent.click(within(groupWhere((label) => !label.includes("Blocked by"))).getByRole("button", { name: "-1" }));
    clickPermanent(container, 18);
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (2)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers", data: { assignments: [[100, 11], [101, 18]] },
    });
  });

  it("assigns the must-be-blocked stack member, not the lowest legal id", async () => {
    declarations = [[[100, 15]]];
    const { container } = renderBoard(blockersPrompt());

    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));

    // Reach guard: 11-13 are illegal for blocker 100, so its plain "You"
    // stack holds only 14.
    const plainYou = groupWhere((label) => label.startsWith("You") && !label.includes("Must be blocked"));
    // Ochran Assassin's "All creatures able to block this creature do so."
    // CR 509.1c: the editable candidate is offered as a proposal, and the
    // engine's exact answer refuses it — nothing is installed and Confirm stays
    // gated, so a block that strands that duty is still impossible to declare.
    expect(within(plainYou).getByText("0 / 1")).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(plainYou).getByRole("button", { name: "+1" })); });
    expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([]);
    expect(screen.getByRole("button", { name: /Confirm Blockers/ })).toBeDisabled();

    // The rejected edge remains editable; remove it before using this Bear's
    // slot for the required block rather than silently overwriting the proposal.
    await act(async () => { fireEvent.click(within(plainYou).getByRole("button", { name: "-1" })); });

    const mustBeBlockedGroup = groupWhere((label) => label.includes("Must be blocked"));
    await act(async () => { fireEvent.click(within(mustBeBlockedGroup).getByRole("button", { name: "+1" })); });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));

    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 15]] },
    });
  });

  it("distinguishes stacks by attack target, must-be-blocked, and minimum-blocker count, one axis at a time", () => {
    declarations = [
      [[100, 17], [101, 17], [101, 15]],
      [[100, 16], [101, 15]],
      [[100, 14], [101, 15]],
    ];
    const { container } = renderBoard(blockersPrompt());
    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));

    const needsTwo = () => groupWhere((label) => label.includes("Needs 2"));
    const plainPlaneswalker = () =>
      groupWhere((label) => label.includes("(Planeswalker)") && !label.includes("Needs"));
    const plainYou = () =>
      groupWhere((label) => label.startsWith("You") && !label.includes("Must be blocked"));
    const expectIncompletePick = (attacker: number) => {
      expect(blockerAssignmentPairs(useUiStore.getState().blockerAssignments)).toEqual([[100, attacker]]);
      const confirm = screen.getByRole("button", { name: /Confirm Blockers/ });
      expect(confirm).toBeDisabled();
      fireEvent.click(confirm);
      expect(dispatchAction).not.toHaveBeenCalled();
    };

    fireEvent.click(within(needsTwo()).getByRole("button", { name: "+1" }));
    expectIncompletePick(17);
    fireEvent.click(within(needsTwo()).getByRole("button", { name: "-1" }));
    fireEvent.click(within(plainPlaneswalker()).getByRole("button", { name: "+1" }));
    expectIncompletePick(16);
    fireEvent.click(within(plainPlaneswalker()).getByRole("button", { name: "-1" }));
    fireEvent.click(within(plainYou()).getByRole("button", { name: "+1" }));
    expectIncompletePick(14);

    // Finish the mandatory block before confirming the exact chosen identities.
    clickPermanent(container, 101);
    fireEvent.click(within(groupWhere((label) => label.includes("Must be blocked"))).getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (2)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers", data: { assignments: [[100, 14], [101, 15]] },
    });
  });

  it("keeps a prior assignment when switching the pending blocker, splitting by attack target and other-assigned blockers", () => {
    declarations = [
      [], [[100, 14]], [[100, 14], [101, 11]],
      [[100, 14], [101, 11], [101, 12]],
      [[100, 14], [101, 11], [101, 14]],
    ];
    const { container } = renderBoard(blockersPrompt({ must_be_blocked_targets: {} }));
    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    const plainYou = groupWhere((label) => label.startsWith("You") && !label.includes("Must be blocked"));
    fireEvent.click(within(plainYou).getByRole("button", { name: "+1" }));

    // Switch the pending blocker without confirming — 100 keeps its pick (14),
    // so switching to 101 must split its own-attack-target "You" stack around
    // 14 rather than merging it back in.
    clickPermanent(container, 101);

    const blockedByGroup = () => groupWhere((label) => label.includes("Blocked by Grizzly Bears"));
    const plainGroup = () =>
      groupWhere(
        (label) => label.startsWith("You") && !label.includes("Blocked by") && !label.includes("Must be blocked"),
      );
    expect(within(blockedByGroup()).getByText("0 / 1")).toBeInTheDocument();
    // 101 "Runeclaw Bear" may block two (block_capacities), so its own
    // unblocked stack of 4 candidates reads a ceiling of 2, not its size.
    expect(plainGroup().getAttribute("aria-label")).toContain("Unblocked");
    expect(within(plainGroup()).getByText("0 / 2")).toBeInTheDocument();

    fireEvent.click(within(plainGroup()).getByRole("button", { name: "+1" }));
    fireEvent.click(within(plainGroup()).getByRole("button", { name: "+1" }));
    expect(plainGroup().getAttribute("aria-label")).not.toContain("Unblocked");
    expect(within(plainGroup()).getByText("2 / 2")).toBeInTheDocument();
    fireEvent.click(within(plainGroup()).getByRole("button", { name: "-1" }));
    expect(within(plainGroup()).getByText("1 / 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Confirm Blockers/ }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 14], [101, 11]] },
    });

    // A second block on an attacker already assigned a blocker is not gated
    // client-side: 101 also blocks 14, which 100 already blocks — and this
    // stays within 101's own published capacity of 2 (11 and 14).
    fireEvent.click(within(blockedByGroup()).getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Blockers/ }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 14], [101, 11], [101, 14]] },
    });

    // 101 has now spent its whole capacity (11, 14), so its plain stack's
    // remaining member (12, 13) reads a ceiling of exactly its one assignment.
    expect(within(plainGroup()).getByText("1 / 1")).toBeInTheDocument();
    expect(within(plainGroup()).getByRole("button", { name: "+1" })).toBeDisabled();

    // State pills are gone by design; the confirmed assignment is the
    // observable authority ([[100, 14], [101, 11], [101, 14]] above).
  });

  it("assigns a blocker-side must-block requirement (no must-be-blocked axis)", () => {
    declarations = [[[100, 14]]];
    const { container } = renderBoard(
      blockersPrompt({
        must_be_blocked_targets: {},
        blocker_constraints: { 100: { kind: "MustBlock", attackers: [14] } },
      }),
    );
    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));

    const mustBlockGroup = groupWhere((label) => /Must block/.test(label));

    fireEvent.click(within(mustBlockGroup).getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));

    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 14]] },
    });
  });

  it("splits stacks by band membership (CR 702.22c)", () => {
    declarations = [[], [[100, 14]], [[100, 16]], [[100, 17]]];
    // Isolate the band axis: three of blocker 100's legal targets share every
    // other axis (Player target, no requirement, no must-block/must-be-blocked,
    // no other blocker assigned) but differ only by band.
    const bandedAttackers: AttackerInfo[] = DEFAULT_ATTACKERS.map((attacker) => {
      if (attacker.object_id === 14) return { ...attacker, band_id: 5 };
      if (attacker.object_id === 16) return { ...attacker, band_id: 2, attack_target: { type: "Player", data: 0 } };
      if (attacker.object_id === 17) return { ...attacker, band_id: null, attack_target: { type: "Player", data: 0 } };
      return attacker;
    });
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 100: [14, 16, 17], 101: [11, 12, 13, 14, 15, 16, 17] },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      bandedAttackers,
    );
    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));

    // Band ids are relabelled to a 1-based ordinal over the distinct ids
    // present, ascending: band 2 (member 16) is "Band 1", band 5 (member 14)
    // is "Band 2".
    const bandOne = groupWhere((label) => label.includes("Band 1"));
    const bandTwo = groupWhere((label) => label.includes("Band 2"));
    const bandless = groupWhere((label) => label.startsWith("You") && !label.includes("Band"));
    expect(within(bandOne).getByText("0 / 1")).toBeInTheDocument();
    expect(within(bandTwo).getByText("0 / 1")).toBeInTheDocument();
    expect(within(bandless).getByText("0 / 1")).toBeInTheDocument();

    fireEvent.click(within(bandTwo).getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));

    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 14]] },
    });
  });

  it("shows a band-mate of another blocker's pick by its own direct assignments", () => {
    declarations = [[], [[101, 14]], [[101, 14], [100, 14]], [[101, 14], [100, 15]]];
    // Attackers 14 and 15 share band 5 and both attack Player 0 (their
    // DEFAULT_ATTACKERS target already), isolating the band axis.
    const bandedAttackers: AttackerInfo[] = DEFAULT_ATTACKERS.map((attacker) =>
      attacker.object_id === 14 || attacker.object_id === 15
        ? { ...attacker, band_id: 5 }
        : attacker,
    );
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 100: [14, 15], 101: [14, 15] },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      bandedAttackers,
    );

    // Blocker 101 directly assigns 14 (lowest-id member).
    clickPermanent(container, 101);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    const bandStackFor101 = groupWhere((label) => label.includes("Band 1"));
    fireEvent.click(within(bandStackFor101).getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));

    // Blocker 100's picker shows 14 and 15 in two separate stacks (each keeps
    // its own direct assignments), both still carrying the "Band 1" chip.
    clickPermanent(container, 100);
    expect(screen.getAllByRole("group")).toHaveLength(2);
    const blockedGroup = groupWhere(
      (label) => label.includes("Band 1") && label.includes("Blocked by Runeclaw Bear"),
    );
    const neutralGroup = groupWhere(
      (label) => label.includes("Band 1") && !label.includes("Blocked by"),
    );
    expect(within(blockedGroup).getByText("0 / 1")).toBeInTheDocument();
    expect(neutralGroup.getAttribute("aria-label")).not.toContain("Unblocked");
    expect(within(neutralGroup).getByText("0 / 1")).toBeInTheDocument();

    fireEvent.click(within(blockedGroup).getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Blockers/ }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[101, 14], [100, 14]] },
    });

    expect(within(groupWhere((label) => label.includes("Blocked by Runeclaw Bear"))).getByText(
      "1 / 1",
    )).toBeInTheDocument();
    const stillNeutral = groupWhere((label) => label.includes("Band 1") && !label.includes("Blocked by"));
    expect(stillNeutral.getAttribute("aria-label")).not.toContain("Unblocked");
    expect(within(stillNeutral).getByText("0 / 0")).toBeInTheDocument();
    expect(within(stillNeutral).getByRole("button", { name: "+1" })).toBeDisabled();
  });

  it("keeps a band's ordinal stable across different pending blockers instead of renumbering per picker (CR 702.22c)", () => {
    declarations = [[], [[100, 14]], [[100, 17]], [[101, 14]], [[101, 16]], [[101, 17]]];
    const bandedAttackers: AttackerInfo[] = DEFAULT_ATTACKERS.map((attacker) => {
      if (attacker.object_id === 14) return { ...attacker, band_id: 5 };
      if (attacker.object_id === 16) return { ...attacker, band_id: 2, attack_target: { type: "Player", data: 0 } };
      if (attacker.object_id === 17) return { ...attacker, band_id: null, attack_target: { type: "Player", data: 0 } };
      return attacker;
    });
    const { container } = renderBoard(
      blockersPrompt({
        // Blocker 100 never sees band 2 (member 16) at all — only band 5.
        valid_block_targets: { 100: [14, 17], 101: [14, 16, 17] },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      bandedAttackers,
    );

    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    // Ordinals are assigned over every attacker in combat (ascending band id:
    // 2 then 5), not just this picker's own stacks — so band 5 (member 14)
    // reads "Band 2" even though blocker 100's picker has no "Band 1" stack.
    const bandTwoFor100 = groupWhere((label) => label.includes("Band 2"));
    expect(within(bandTwoFor100).getByText("0 / 1")).toBeInTheDocument();

    clickPermanent(container, 101);
    // Switching to blocker 101 (whose stacks add band 2, member 16) must not
    // renumber band 5: it stays "Band 2".
    const bandOneFor101 = groupWhere((label) => label.includes("Band 1"));
    const bandTwoFor101 = groupWhere((label) => label.includes("Band 2"));
    expect(within(bandOneFor101).getByText("0 / 1")).toBeInTheDocument();
    expect(within(bandTwoFor101).getByText("0 / 1")).toBeInTheDocument();
  });

  it("clamps 'All' to an ordinary blocker's published capacity", () => {
    declarations = [[], [[101, 11]]];
    const { container } = renderBoard(
      blockersPrompt({ block_capacities: { 100: 1, 101: 1 }, must_be_blocked_targets: {} }),
      DEFAULT_ATTACKERS, false, { 100: [1], 101: [1] },
    );
    clickPermanent(container, 101);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));

    const plainGroup = groupWhere(
      (label) => label.startsWith("You") && !label.includes("Blocked by") && !label.includes("Must be blocked"),
    );
    expect(plainGroup.getAttribute("aria-label")).toContain("Unblocked");
    expect(within(plainGroup).getByText("0 / 1")).toBeInTheDocument();

    fireEvent.click(within(plainGroup).getByRole("button", { name: "All" }));
    expect(plainGroup.getAttribute("aria-label")).not.toContain("Unblocked");
    expect(within(plainGroup).getByText("1 / 1")).toBeInTheDocument();
    expect(within(plainGroup).getByRole("button", { name: "+1" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[101, 11]] },
    });
  });

  it("keeps the pending blocker's own band pick and its band-mates in one stack, and counts only the direct pick", () => {
    declarations = [[], [[100, 14]]];
    const bandedAttackers: AttackerInfo[] = DEFAULT_ATTACKERS.map((attacker) =>
      attacker.object_id === 14 || attacker.object_id === 15 || attacker.object_id === 16
        ? { ...attacker, band_id: 5, attack_target: { type: "Player" as const, data: 0 } }
        : attacker,
    );
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 100: [14, 15, 16] },
        block_requirements: {},
        must_be_blocked_targets: {},
      }),
      bandedAttackers,
    );

    clickPermanent(container, 100);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    expect(screen.getAllByRole("group")).toHaveLength(1);
    expect(within(groupWhere(() => true)).getByText("0 / 1")).toBeInTheDocument();

    fireEvent.click(within(groupWhere(() => true)).getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (1)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[100, 14]] },
    });

    expect(screen.getAllByRole("group")).toHaveLength(1);
    const stack = groupWhere(() => true);
    expect(within(stack).getByText("1 / 1")).toBeInTheDocument();
    expect(within(stack).getByRole("button", { name: "+1" })).toBeDisabled();
    expect(stack.getAttribute("aria-label")).not.toContain("Unblocked");

    fireEvent.click(within(stack).getByRole("button", { name: "-1" }));
    expect(screen.getAllByRole("group")).toHaveLength(1);
    expect(within(groupWhere(() => true)).getByText("0 / 1")).toBeInTheDocument();
  });

  it("enters both direct blocks a capacity-2 blocker owes a must-be-blocked band (CR 509.1c)", async () => {
    declarations = [[[101, 14], [101, 15]]];
    const bandedAttackers: AttackerInfo[] = DEFAULT_ATTACKERS.map((attacker) =>
      attacker.object_id === 14 || attacker.object_id === 15
        ? { ...attacker, band_id: 5, attack_target: { type: "Player" as const, data: 0 } }
        : attacker,
    );
    const { container } = renderBoard(
      blockersPrompt({
        valid_block_targets: { 101: [14, 15] },
        must_be_blocked_targets: { 101: [14, 15] },
        block_requirements: {},
      }),
      bandedAttackers,
    );

    clickPermanent(container, 101);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    const mustBeBlockedGroup = groupWhere((label) => label.includes("Must be blocked"));
    expect(within(mustBeBlockedGroup).getByText("0 / 2")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(mustBeBlockedGroup).getByRole("button", { name: "All" }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (2)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[101, 14], [101, 15]] },
    });
    expect(within(mustBeBlockedGroup).getByText("2 / 2")).toBeInTheDocument();

    fireEvent.click(within(mustBeBlockedGroup).getByRole("button", { name: "-1" }));
    expect(screen.getAllByRole("group")).toHaveLength(1);
    const stillMustBeBlocked = groupWhere((label) => label.includes("Must be blocked"));
    expect(within(stillMustBeBlocked).getByText("1 / 2")).toBeInTheDocument();
    expect(within(stillMustBeBlocked).getByRole("button", { name: "+1" })).toBeEnabled();

    const incomplete = screen.getByRole("button", { name: "Confirm Blockers (1)" });
    expect(incomplete).toBeDisabled();
    fireEvent.click(incomplete);
    expect(dispatchAction).toHaveBeenCalledTimes(1);

    fireEvent.click(within(groupWhere((label) => label.includes("Must be blocked"))).getByRole("button", { name: "+1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Blockers (2)" }));
    expect(dispatchAction).toHaveBeenLastCalledWith({
      type: "DeclareBlockers",
      data: { assignments: [[101, 14], [101, 15]] },
    });
  });

  it("rejects Stalking Tiger's occupied slot through the exact engine answer", async () => {
    // Stalking Tiger: "This creature can't be blocked by more than one
    // creature." CR 509.1b. The occupied attacker stays an editable candidate;
    // the scripted authority refuses the second block, so it is never installed.
    declarations = [[], [[100, 14]], [[101, 14]], [[101, 14], [100, 11]]];
    const { container } = renderBoard(blockersPrompt({
      valid_block_targets: { 100: [11, 14], 101: [14] },
      block_requirements: {}, must_be_blocked_targets: {},
    }));
    clickPermanent(container, 101);
    fireEvent.click(screen.getByRole("button", { name: "Choose Scute Swarm token" }));
    fireEvent.click(within(groupWhere(() => true)).getByRole("button", { name: "+1" }));
    clickPermanent(container, 100);
    const occupied = groupWhere((label) => label.includes("Blocked by Runeclaw Bear"));
    expect(within(occupied).getByText("0 / 1")).toBeInTheDocument();
    expect(within(occupied).getByRole("button", { name: "+1" })).toBeEnabled();
    expect(within(groupWhere((label) => !label.includes("Blocked by"))).getByRole("button", { name: "+1" })).toBeEnabled();
    await act(async () => { fireEvent.click(within(occupied).getByRole("button", { name: "All" })); });
    expect(useUiStore.getState().blockerAssignments.has(100)).toBe(false);
    expect(useUiStore.getState().blockerAssignments.get(101)).toEqual(new Set([14]));
  });

  it("offers no picker on the pile when the prompt belongs to another player", () => {
    renderBoard(blockersPrompt({ player: 1 }));
    // Isolate the waitingForPlayer gate from the (also-null, since ActionButton
    // never enters "combat-blockers" mode for another player's prompt) combat
    // mode: force combatMode as if a blocker were already pending, flushed so
    // the picker's memo recomputes against it.
    act(() => {
      useUiStore.setState({ pendingBlocker: 100, combatMode: "blockers" });
    });

    expect(screen.queryByRole("button", { name: "Choose Scute Swarm token" })).not.toBeInTheDocument();
  });

  it("offers the picker on the pile when the prompt belongs to the local player", () => {
    declarations = [[], [[100, 14]]];
    renderBoard(blockersPrompt({ player: 0 }));
    act(() => {
      useUiStore.setState({ pendingBlocker: 100, combatMode: "blockers" });
    });

    expect(screen.getByRole("button", { name: "Choose Scute Swarm token" })).toBeInTheDocument();
  });

  // CR 723.1 / CR 723.3: the REAL seat 0 answers for piloted seat 1, and the
  // engine addresses this prompt to the piloted seat. Authorization is
  // `canActForWaitingState`, not equality against the real seat.
  it("offers the picker under turn control when the prompt names the piloted seat", () => {
    const waitingFor = blockersPrompt({ player: 1 });
    renderBoard(waitingFor);
    act(() => {
      const gameState = useGameStore.getState().gameState;
      if (!gameState) throw new Error("renderBoard did not install a game state");
      useGameStore.setState({
        gameState: { ...gameState, turn_decision_controller: 0, active_player: 1 },
        waitingFor,
      });
      seedBlockRooms({ 100: [1], 101: [2, 1] });
      seedBlockDraftScenario([[], [[100, 14]]]);
    });
    // Selected after turn control is in place, so the combat setup that runs
    // on the state change cannot clear the pick.
    act(() => {
      useUiStore.setState({ pendingBlocker: 100, combatMode: "blockers" });
    });

    expect(screen.getByRole("button", { name: "Choose Scute Swarm token" })).toBeInTheDocument();
  });
});
