import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePermanentAim } from "../usePermanentAim.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { gameObjectFactory } from "../../test/factories/gameObjectFactory.ts";
import { gameStateFactory, buildTargetSelectionProgress, buildPendingCast } from "../../test/factories/gameStateFactory.ts";
import { setGameStoreForTest } from "../../test/helpers/gameStoreHelpers.ts";
import { dispatchActionWithOutcome } from "../../game/dispatch.ts";
import { AimDragArrow } from "../../components/targeting/AimDragArrow.tsx";

vi.mock("../../game/dispatch.ts", () => ({ dispatchActionWithOutcome: vi.fn(async () => ({ status: "applied" })) }));

function Source() {
  const aim = usePermanentAim(7, false);
  return <>
    <button data-permanent-card="7" data-object-id="7" onPointerDown={aim.onPointerDown}
      onClick={() => { aim.consumeClick(); }}>Source</button>
    <div data-object-id="9">Object</div>
    <div data-player-hud="3">Seat</div>
    <AimDragArrow line={aim.line} />
  </>;
}
const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 200 };
function dragTo(target: Element, type = "pointerup") {
  vi.spyOn(document, "elementFromPoint").mockReturnValue(target);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Source" }), pointer);
  fireEvent.pointerMove(window, { ...pointer, clientX: 200, clientY: 100 });
  fireEvent(window, new PointerEvent(type, { ...pointer, clientX: 200, clientY: 100 }));
}

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState(useUiStore.getInitialState());
  useMultiplayerStore.setState({ isSpectator: false });
  const source = gameObjectFactory.creature().withId(7).onBattlefield().build();
  const target = gameObjectFactory.creature().withId(9).onBattlefield().controlledBy(3).build();
  const gameState = gameStateFactory.withPlayers(0, 1, 2, 3).withObjects(source, target).equipTarget({ equipment_id: 7, valid_targets: [9] }).build();
  setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("live prompt aiming", () => {
  it("dispatches exactly one Equip, not ChooseTarget, and swallows the synthetic click", async () => {
    render(<Source />);
    dragTo(screen.getByText("Object"));
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(dispatchActionWithOutcome).toHaveBeenCalledExactlyOnceWith({ type: "Equip", data: { equipment_id: 7, target_id: 9 } });
    await act(async () => { await Promise.resolve(); });
    expect(useUiStore.getState().cardGestureHoldOwners.size).toBe(0);
  });

  it("uses the same player ref for a four-seat HUD drop", () => {
    const prompt = gameStateFactory.targetSelection({
      pending_cast: buildPendingCast({ object_id: 7 }),
      selection: buildTargetSelectionProgress({ current_legal_targets: [{ Player: 3 }] }),
    }).build().waiting_for;
    act(() => useGameStore.setState({ waitingFor: prompt }));
    render(<Source />);
    dragTo(screen.getByText("Seat"));
    expect(dispatchActionWithOutcome).toHaveBeenCalledExactlyOnceWith({ type: "ChooseTarget", data: { target: { Player: 3 } } });
  });

  it("does not fall through a non-offered object or pointercancel", () => {
    render(<Source />);
    dragTo(screen.getByText("Seat"));
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
    dragTo(screen.getByText("Object"), "pointercancel");
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
    expect(useUiStore.getState().cardGestureHoldOwners.size).toBe(0);
  });

  it("cancels a held arrow on prompt replacement and releases only its hold", () => {
    render(<Source />);
    useUiStore.getState().acquireCardGestureHold("neighbour");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(screen.getByText("Object"));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Source" }), pointer);
    fireEvent.pointerMove(window, { ...pointer, clientY: 100 });
    expect(document.querySelector("[data-aim-drag-arrow]")).not.toBeNull();
    act(() => useGameStore.setState({ waitingFor: gameStateFactory.priority().build().waiting_for }));
    fireEvent.pointerUp(window, { ...pointer, clientY: 100 });
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
    expect(useUiStore.getState().cardGestureHoldOwners).toEqual(new Set(["neighbour"]));
    expect(document.querySelector("[data-aim-drag-arrow]")).toBeNull();
  });

  it("does not let a different seat answer the prompt", () => {
    act(() => useGameStore.setState({ waitingFor: gameStateFactory.equipTarget({ player: 3, equipment_id: 7, valid_targets: [9] }).build().waiting_for }));
    render(<Source />);
    dragTo(screen.getByText("Object"));
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
  });
});

describe("combat aiming stages, never submits a declaration", () => {
  it("toggles one block pair and keeps the blocker's other assignments", () => {
    act(() => {
      useUiStore.setState({ combatMode: "blockers" });
      useGameStore.setState({ waitingFor: gameStateFactory.declareBlockers({ valid_blocker_ids: [7], valid_block_targets: { 7: [9] } }).build().waiting_for });
      useUiStore.getState().assignBlocker(7, 8);
    });
    render(<Source />);
    dragTo(screen.getByText("Object"));
    expect(useUiStore.getState().blockerAssignments.get(7)).toEqual(new Set([8, 9]));
    dragTo(screen.getByText("Object"));
    expect(useUiStore.getState().blockerAssignments.get(7)).toEqual(new Set([8]));
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
  });

  it("selects upward on empty table but not through a rejected target surface", () => {
    const target = { type: "Player" as const, data: 3 };
    act(() => {
      useUiStore.setState({ combatMode: "attackers" });
      useGameStore.setState({ waitingFor: gameStateFactory.declareAttackers({
        valid_attacker_ids: [7], valid_attack_targets: [target], valid_attack_targets_by_attacker: { 7: [target] },
      }).build().waiting_for });
    });
    render(<Source />);
    const table = document.createElement("div");
    table.dataset.playSurface = "0";
    document.body.append(table);
    dragTo(table);
    expect(useUiStore.getState().selectedAttackers).toEqual([7]);
    act(() => {
      useUiStore.getState().stageAttacker(7, target);
    });
    dragTo(table);
    expect(useUiStore.getState().attackTargetAssignments.get(7)).toEqual(target);
    act(() => {
      useUiStore.getState().clearCombatSelection();
      useUiStore.setState({ combatMode: "attackers" });
    });
    const pile = document.createElement("div");
    pile.dataset.objectId = "9";
    pile.dataset.groupedIds = "9 10";
    table.append(pile);
    dragTo(pile);
    expect(useUiStore.getState().selectedAttackers).toEqual([]);
    table.remove();
  });

  it("stages an engine-offered defender for this attacker only", () => {
    const target = { type: "Player" as const, data: 3 };
    act(() => {
      useUiStore.setState({ combatMode: "attackers" });
      useGameStore.setState({ waitingFor: gameStateFactory.declareAttackers({
        valid_attacker_ids: [7], valid_attack_targets: [target], valid_attack_targets_by_attacker: { 7: [target] },
      }).build().waiting_for });
    });
    render(<Source />);
    dragTo(screen.getByText("Seat"));
    expect(useUiStore.getState().selectedAttackers).toEqual([7]);
    expect(useUiStore.getState().attackTargetAssignments.get(7)).toEqual(target);
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
    dragTo(screen.getByText("Object"));
    expect(useUiStore.getState().attackTargetAssignments.get(7)).toEqual(target);
  });

  it("keeps a declaration inert while combat selection mode is not active", () => {
    act(() => useGameStore.setState({ waitingFor: gameStateFactory.declareBlockers({
      valid_blocker_ids: [7], valid_block_targets: { 7: [9] },
    }).build().waiting_for }));
    render(<Source />);
    dragTo(screen.getByText("Object"));
    expect(useUiStore.getState().blockerAssignments.size).toBe(0);
    expect(dispatchActionWithOutcome).not.toHaveBeenCalled();
  });
});
