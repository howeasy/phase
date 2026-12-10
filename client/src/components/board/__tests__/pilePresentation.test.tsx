import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AttackerInfo, GameObject } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { groupByName } from "../../../viewmodel/battlefieldProps.ts";
import { BattlefieldRow } from "../BattlefieldRow.tsx";
import { BoardInteractionContext } from "../BoardInteractionContext.tsx";
import { AttackTargetPicker } from "../../controls/AttackTargetPicker.tsx";

vi.mock("../../../game/dispatch.ts", () => ({ dispatchAction: vi.fn() }));
vi.mock("../../card/CardImage.tsx", () => ({
  CardImage: ({ cardName }: { cardName: string }) => <div aria-label={cardName} />,
}));

const originalGame = useGameStore.getState();
const originalUi = useUiStore.getState();
const originalPreferences = usePreferencesStore.getState();

// Grizzly Bears has no rules text; a token copy has the same printed body.
// https://api.scryfall.com/cards/named?exact=Grizzly%20Bears
function bear(id: number, overrides: Partial<GameObject> = {}) {
  return buildGameObject({
    id, name: "Grizzly Bears", power: 2, toughness: 2, base_power: 2, base_toughness: 2,
    mana_cost: { type: "Cost", generic: 1, shards: ["Green"] },
    card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Bear"] },
    color: ["Green"], base_color: ["Green"], has_summoning_sickness: false,
    ...overrides,
  });
}

function row(objects: GameObject[], attackers: AttackerInfo[] = [], fitted = false, laneSize = { width: 1200, height: 600 }) {
  const state = buildGameState({
    players: buildPlayers([0, 1, 2, 3, 4, 5, 6, 7]),
    objects: buildObjectMap(...objects), battlefield: objects.map(object => object.id),
    combat: {
      attackers, blocker_assignments: {}, blocker_to_attacker: {}, blockers_declared_by: [],
      pending_blocker_declaration_events: [], damage_assignments: {}, first_strike_done: false,
      damage_step_index: null, pending_damage: [], regular_damage_done: false,
    },
  });
  useGameStore.setState({ gameState: state, waitingFor: state.waiting_for, gameMode: "ai", legalActionsByObject: {} });
  const groups = groupByName(objects, undefined, undefined, undefined, false);
  // happy-dom has no layout. FittedCreatures reads the lane's client size
  // synchronously on mount, so attach a measured lane before rendering it.
  const container = fitted ? document.createElement("div") : undefined;
  if (container) {
    Object.defineProperties(container, {
      clientWidth: { get: () => laneSize.width },
      clientHeight: { get: () => laneSize.height },
    });
    container.getBoundingClientRect = () => new DOMRect(0, 0, laneSize.width, laneSize.height);
    document.body.append(container);
  }
  return render(<BoardInteractionContext.Provider value={{
    activatableObjectIds: new Set(), blockableAttackerIds: new Set(), boardChoiceObjectIds: new Set(),
    committedAttackerIds: new Set(attackers.map(attacker => attacker.object_id)), committedBlockerIds: new Set(),
    incomingAttackerCounts: new Map(), manaTappableObjectIds: new Set(), selectableSacrificeObjectIds: new Set(),
    selectableManaCostCreatureIds: new Set(), showActivationRings: true, undoableTapObjectIds: new Set(), validAttackerIds: new Set(), validTargetObjectIds: new Set(),
  }}><BattlefieldRow groups={groups} rowType="creatures" fitted={fitted} /></BoardInteractionContext.Provider>, { container });
}

beforeEach(() => {
  useUiStore.setState({ combatMode: null, selectedAttackers: [], attackTargetAssignments: new Map(), blockerAssignments: new Map(), selectedCardIds: [], pendingBlocker: null });
  usePreferencesStore.setState({ battlefieldCardDisplay: "art_crop", showKeywordStrip: false });
});
afterEach(() => {
  cleanup();
  useGameStore.setState(originalGame, true);
  useUiStore.setState(originalUi, true);
  usePreferencesStore.setState(originalPreferences, true);
});

describe("truthful combat piles", () => {
  it.each([2, 5])("expands %i matching creatures when only one is selected", count => {
    useUiStore.setState({ combatMode: "attackers", selectedAttackers: [1] });
    const { container } = row(Array.from({ length: count }, (_, i) => bear(i + 1)));
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(count);
    expect(container.querySelector("[data-group-visual]")).toBeNull();
    expect(container.querySelector("[data-staggered-group]")).toBeNull();
  });

  it.each([false, true])("expands different committed destinations, fitted=%s", fitted => {
    const objects = Array.from({ length: 5 }, (_, i) => bear(i + 1, { tapped: true }));
    const attackers: AttackerInfo[] = objects.map(object => ({
      object_id: object.id, defending_player: object.id === 1 ? 1 : 7,
      attack_target: { type: "Player", data: object.id === 1 ? 1 : 7 },
    }));
    const { container } = row(objects, attackers, fitted);
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(5);
    expect(container.querySelector("[data-group-visual]")).toBeNull();
  });

  it("keeps a uniform committed pile moving as one representative", () => {
    const objects = Array.from({ length: 5 }, (_, i) => bear(i + 1));
    const attackers: AttackerInfo[] = objects.map(object => ({
      object_id: object.id, defending_player: 1, attack_target: { type: "Player", data: 1 },
    }));
    const { container } = row(objects, attackers);
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(1);
    expect(container.querySelector<HTMLElement>("[data-group-visual]")?.style.transform).toContain("translateY(-30px)");
  });

  it.each(["partial", "different targets"] as const)("keeps a %s pile front to one stationary representative in a constrained lane", mode => {
    const objects = [1, 2, 3, 4, 5].map(id => bear(id));
    const attackers: AttackerInfo[] = (mode === "partial" ? objects.slice(1, 2) : objects).map(object => ({
      object_id: object.id, defending_player: object.id === 2 ? 7 : 1,
      attack_target: { type: "Player", data: object.id === 2 ? 7 : 1 },
    }));
    const { container } = row(objects, attackers, true, { width: 120, height: 90 });
    const face = container.querySelector<HTMLElement>("[data-permanent-card]")!;
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(1);
    expect(face).toHaveAttribute("data-grouped-ids", "1 2 3 4 5");
    expect(face).toHaveAttribute("data-object-id", mode === "partial" ? "2" : "1");
    const pile = face.closest("[data-group-shell]")!;
    expect(pile).toHaveTextContent("×5");
    const visual = pile.querySelector<HTMLElement>("[data-group-visual]")!;
    expect(visual).toHaveClass("ring-orange-400");
    expect(visual.style.transform).not.toContain("translateY");
  });

  it("exposes different unsubmitted picker destinations and regroups when that draft closes", () => {
    const selected = [1, 2, 3, 4, 5];
    useUiStore.setState({ combatMode: "attackers", selectedAttackers: selected });
    const { container } = row(selected.map(id => bear(id)));
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(1);
    const picker = render(<AttackTargetPicker
      validTargets={[{ type: "Player", data: 1 }, { type: "Player", data: 7 }]}
      selectedAttackers={selected} onConfirm={vi.fn()} onCancel={vi.fn()}
    />);
    fireEvent.click(screen.getByRole("button", { name: "Distribute" }));
    fireEvent.click(screen.getByRole("button", { name: "Even Split All" }));
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(5);
    expect(container.querySelector("[data-group-visual]")).toBeNull();
    picker.unmount();
    expect(container.querySelectorAll("[data-permanent-card]")).toHaveLength(1);
  });
});

describe("engine-identified token families", () => {
  const token = (id: number, overrides: Partial<GameObject> = {}) => bear(id, {
    is_token: true, token_rules_text: "", token_art: {
      power: 2, toughness: 2, colors: ["Green"], subtypes: ["Bear"], keywords: [], has_abilities: false,
    }, ...overrides,
  });

  it.each([false, true])("counts small piles and shares a plinth across nonadjacent states, fitted=%s", fitted => {
    const { container } = row([token(1), token(2), bear(3), token(4, { tapped: true }), token(5, { tapped: true }), token(6, { has_summoning_sickness: true })], [], fitted);
    const bases = container.querySelectorAll("[data-token-family]");
    expect(bases).toHaveLength(1);
    expect(bases[0].querySelectorAll("[data-permanent-card]")).toHaveLength(3);
    expect(bases[0].querySelectorAll("[data-group-visual]")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Expand Grizzly Bears group" }).map(button => button.textContent)).toEqual(["×2", "×2"]);
    // State stacks remain individually addressable: expanding one never merges
    // tapped ids or the freshly-created token into its picker.
    act(() => screen.getAllByRole("button", { name: "Expand Grizzly Bears group" })[0].click());
    expect(bases[0].querySelectorAll("[data-permanent-card]")).toHaveLength(4);
  });

  it("does not infer token identity from card_id or name", () => {
    expect(groupByName([bear(1, { card_id: 0 })], undefined, undefined, undefined, false)[0].tokenFamily).toBeUndefined();
  });

  it("keeps distinct engine intrinsic bodies on separate bases", () => {
    // A normal token copy and God-Pharaoh's Gift's 4/4 black Zombie copy retain
    // the original name and empty printed rules text, not the same token body.
    const objects = [token(1), token(2, {
      power: 4, toughness: 4, base_power: 4, base_toughness: 4,
      color: ["Black"], base_color: ["Black"],
      card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Zombie"] },
      token_art: {
        power: 4, toughness: 4, colors: ["Black"], subtypes: ["Zombie"], keywords: [], has_abilities: false,
      },
    })];
    const groups = groupByName(objects, undefined, undefined, undefined, false);
    expect(groups).toHaveLength(2);
    expect(groups[0].tokenFamily).not.toBe(groups[1].tokenFamily);
  });
});
