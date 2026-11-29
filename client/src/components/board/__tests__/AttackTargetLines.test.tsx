import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GAME_Z_LAYER } from "../../../constants/ui.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import {
  buildGameObject,
  buildObjectMap,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPlayers,
} from "../../../test/factories/gameStateFactory.ts";
import { AttackTargetLines } from "../AttackTargetLines.tsx";

describe("AttackTargetLines", () => {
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
    useUiStore.setState({ focusedOpponent: 1 });
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll("[data-object-id], [data-player-hud]").forEach((element) => {
      element.remove();
    });
    useGameStore.setState({ gameState: null, waitingFor: null });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("portals attack arrows below the dialog host", () => {
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2]),
      seat_order: [0, 1, 2],
      objects: buildObjectMap(attacker),
      combat: {
        attackers: [
          {
            object_id: 100,
            defending_player: 0,
            attack_target: { type: "Player", data: 0 },
          },
        ],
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
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    const attackerAnchor = document.createElement("div");
    attackerAnchor.dataset.objectId = "100";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "0";
    document.body.append(attackerAnchor, defenderHud);

    render(<AttackTargetLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const portal = document.getElementById("attack-arrow-head")?.closest("svg");
    expect(portal).toHaveClass(GAME_Z_LAYER.combatArrow);
    expect(portal).not.toHaveClass(GAME_Z_LAYER.dialogHost);
  });

  it("draws a concerning attack in orange at 5px and dims it while another card is hovered", () => {
    usePreferencesStore.setState({ vfxQuality: "full" });
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2]),
      seat_order: [0, 1, 2],
      objects: buildObjectMap(attacker),
      combat: {
        attackers: [
          {
            object_id: 100,
            defending_player: 0,
            attack_target: { type: "Player", data: 0 },
          },
        ],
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
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    const attackerAnchor = document.createElement("div");
    attackerAnchor.dataset.objectId = "100";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "0";
    const unrelated = document.createElement("div");
    unrelated.dataset.objectId = "999";
    document.body.append(attackerAnchor, defenderHud, unrelated);

    render(<AttackTargetLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const arrow = () => document.querySelector("[data-arrow-key]");
    const line = arrow()?.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke", "#fb923c");
    expect(line).toHaveAttribute("stroke-width", "5");
    expect(line?.getAttribute("style")).toContain("drop-shadow");
    expect(arrow()?.querySelector("[data-arrow-flow]")).not.toBeNull();
    expect(line?.closest("svg")).toHaveClass("pointer-events-none");

    fireEvent.pointerOver(unrelated);
    expect(arrow()).toHaveAttribute("opacity", "0.15");

    fireEvent.pointerOver(attackerAnchor);
    expect(arrow()).not.toHaveAttribute("opacity");
  });

  it("dashes a blocked attack 9 7 at 60% line opacity", () => {
    usePreferencesStore.setState({ vfxQuality: "full" });
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const blocker = buildGameObject({ id: 20, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2]),
      seat_order: [0, 1, 2],
      objects: buildObjectMap(attacker, blocker),
      combat: {
        attackers: [
          {
            object_id: 100,
            defending_player: 0,
            attack_target: { type: "Player", data: 0 },
          },
        ],
        blocker_assignments: { "100": [20] },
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

    const attackerAnchor = document.createElement("div");
    attackerAnchor.dataset.objectId = "100";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "0";
    document.body.append(attackerAnchor, defenderHud);

    render(<AttackTargetLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke-dasharray", "9 7");
    expect(line).toHaveAttribute("opacity", "0.6");
  });

  it("keeps an attack on another player at the quiet weight with no glow or flow", () => {
    usePreferencesStore.setState({ vfxQuality: "full" });
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2]),
      seat_order: [0, 1, 2],
      objects: buildObjectMap(attacker),
      combat: {
        attackers: [
          {
            object_id: 100,
            defending_player: 2,
            attack_target: { type: "Player", data: 2 },
          },
        ],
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
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    const attackerAnchor = document.createElement("div");
    attackerAnchor.dataset.objectId = "100";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "2";
    document.body.append(attackerAnchor, defenderHud);

    render(<AttackTargetLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke-width", "3.5");
    expect(line?.getAttribute("style")).toBeNull();
    expect(document.querySelector("[data-arrow-flow]")).toBeNull();
  });

  it("keys an off-screen HUD attack by its declaration, not by the anchor showing it", () => {
    useUiStore.setState({ focusedOpponent: 2 });
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2]),
      seat_order: [0, 1, 2],
      objects: buildObjectMap(attacker),
      combat: {
        attackers: [
          {
            object_id: 100,
            defending_player: 0,
            attack_target: { type: "Player", data: 0 },
          },
        ],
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
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    // Controller 1 is off-screen; the arrow is drawn from that seat's HUD.
    const attackingHud = document.createElement("div");
    attackingHud.dataset.playerHud = "1";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "0";
    document.body.append(attackingHud, defenderHud);

    render(<AttackTargetLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const arrow = document.querySelector("[data-arrow-key]");
    expect(arrow).not.toBeNull();
    // The same key the on-board creature arrow uses for `100` -> player `0`.
    expect(arrow).toHaveAttribute("data-arrow-key", "100->p0");
  });

  it("does not regrow an attack that another opponent's focus hid past the retire window", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(0));
    const attacker = buildGameObject({ id: 100, controller: 1 });
    const gameState = buildGameState({
      players: buildPlayers([0, 1, 2]),
      seat_order: [0, 1, 2],
      objects: buildObjectMap(attacker),
      combat: {
        attackers: [
          {
            object_id: 100,
            defending_player: 0,
            attack_target: { type: "Player", data: 0 },
          },
        ],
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
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });

    const attackerAnchor = document.createElement("div");
    attackerAnchor.dataset.objectId = "100";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "0";
    document.body.append(attackerAnchor, defenderHud);

    const animate = vi
      .spyOn(Element.prototype, "animate")
      .mockImplementation(() => ({}) as Animation);

    render(<AttackTargetLines effectiveMultiplayerBoardLayout="focused" />);
    act(() => {
      rafCallbacks.shift()?.(0);
    });
    expect(document.querySelector("[data-arrow-line]")).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();

    // Another opponent is focused: player 1's attack has no anchor left, but
    // its declaration in combat never ended.
    act(() => {
      useUiStore.setState({ focusedOpponent: 2 });
    });
    expect(document.querySelector("[data-arrow-line]")).toBeNull();
    act(() => {
      // Past both the retire grace window and the old 1.5 s session window.
      vi.advanceTimersByTime(2_000);
    });

    // Focus returns. The arrow is the same declaration, so it must reappear
    // already drawn instead of growing in again.
    act(() => {
      useUiStore.setState({ focusedOpponent: 1 });
    });
    act(() => {
      for (let frame = 0; frame < 10; frame++) rafCallbacks.shift()?.(0);
    });
    expect(document.querySelector("[data-arrow-line]")).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
});
