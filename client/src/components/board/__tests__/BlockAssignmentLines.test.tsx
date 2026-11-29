import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { GAME_Z_LAYER } from "../../../constants/ui.ts";
import {
  buildGameObject,
  buildObjectMap,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPlayers,
} from "../../../test/factories/gameStateFactory.ts";
import { BlockAssignmentLines } from "../BlockAssignmentLines.tsx";

describe("BlockAssignmentLines", () => {
  let rafCallbacks: FrameRequestCallback[];

  beforeEach(() => {
    rafCallbacks = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      rafCallbacks.push(callback);
      return rafCallbacks.length;
    });
    useGameStore.setState({ gameMode: "local" });
    useGameStore.setState((state) => ({
      gameSessionGeneration: state.gameSessionGeneration + 1,
    }));
    usePreferencesStore.setState({ multiplayerBoardLayout: "focused", vfxQuality: "minimal" });
    useUiStore.setState({
      blockerAssignments: new Map(),
      combatMode: null,
      focusedOpponent: 1,
    });
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll("[data-object-id], [data-player-hud]").forEach((element) => {
      element.remove();
    });
    vi.restoreAllMocks();
  });

  it("renders the engine-derived multi-block pairs for an offscreen controller once each", () => {
    const blocker = buildGameObject({ id: 20, controller: 2 });
    const firstAttacker = buildGameObject({ id: 100, controller: 0 });
    const secondAttacker = buildGameObject({ id: 101, controller: 0 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2, 3]),
      seat_order: [0, 1, 2, 3],
      objects: buildObjectMap(blocker, firstAttacker, secondAttacker),
      combat: {
        attackers: [],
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
      derived: { blocker_assignment_pairs: [[20, 100], [20, 101]] },
    });
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });
    useUiStore.setState({ blockerAssignments: new Map([[20, new Set([100])]]) });

    for (const id of [20, 100, 101]) {
      const anchor = document.createElement("div");
      anchor.dataset.objectId = String(id);
      document.body.append(anchor);
    }

    render(<BlockAssignmentLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const portal = document.querySelector("svg");
    expect(portal).toHaveClass(GAME_Z_LAYER.combatArrow);
    expect(portal).not.toHaveClass(GAME_Z_LAYER.dialogHost);
    // One head per arrow, on its foreground line only (the under-stroke is
    // wider, so a marker there would draw a larger duplicate head).
    expect(document.querySelectorAll('path[marker-end="url(#block-arrow-head)"]')).toHaveLength(2);
  });

  it("keeps the raw-combat HUD indicator branch for an offscreen blocker", () => {
    const blocker = buildGameObject({ id: 20, controller: 2 });
    const attacker = buildGameObject({ id: 100, controller: 0 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2, 3]),
      seat_order: [0, 1, 2, 3],
      objects: buildObjectMap(blocker, attacker),
      combat: {
        attackers: [],
        blocker_assignments: { 100: [20] },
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
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    const hud = document.createElement("div");
    hud.dataset.playerHud = "2";
    const attackerAnchor = document.createElement("div");
    attackerAnchor.dataset.objectId = "100";
    document.body.append(hud, attackerAnchor);

    render(<BlockAssignmentLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    expect(document.querySelectorAll('path[marker-end="url(#block-arrow-head)"]')).toHaveLength(1);
    // The HUD arrow carries the block declaration's key, so it shares
    // identity with the creature-form arrow when the blocker becomes visible.
    expect(document.querySelector("[data-arrow-key]")).toHaveAttribute(
      "data-arrow-key",
      "20:100",
    );
  });

  it("draws a block that concerns the viewer in sky at 5px with the glow and flow", () => {
    usePreferencesStore.setState({ vfxQuality: "full" });
    const blocker = buildGameObject({ id: 20, controller: 0 });
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2, 3]),
      seat_order: [0, 1, 2, 3],
      objects: buildObjectMap(blocker, attacker),
      derived: { blocker_assignment_pairs: [[20, 100]] },
    });
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    for (const id of [20, 100]) {
      const anchor = document.createElement("div");
      anchor.dataset.objectId = String(id);
      document.body.append(anchor);
    }

    render(<BlockAssignmentLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke", "#38bdf8");
    expect(line).toHaveAttribute("stroke-width", "5");
    expect(line?.getAttribute("style")).toContain("drop-shadow");
    expect(document.querySelector("[data-arrow-flow]")).not.toBeNull();
  });

  it("keeps another pair's block at the quiet weight with no glow or flow", () => {
    usePreferencesStore.setState({ vfxQuality: "full" });
    const blocker = buildGameObject({ id: 20, controller: 2 });
    const attacker = buildGameObject({ id: 100, controller: 3 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2, 3]),
      seat_order: [0, 1, 2, 3],
      objects: buildObjectMap(blocker, attacker),
      derived: { blocker_assignment_pairs: [[20, 100]] },
    });
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    for (const id of [20, 100]) {
      const anchor = document.createElement("div");
      anchor.dataset.objectId = String(id);
      document.body.append(anchor);
    }

    render(<BlockAssignmentLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke-width", "3.5");
    expect(line?.getAttribute("style")).toBeNull();
    expect(document.querySelector("[data-arrow-flow]")).toBeNull();
  });
});
