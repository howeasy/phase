import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import {
  buildCommanderGameObject,
  buildObjectMap,
  gameObjectFactory,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildCommanderFormatConfig,
  buildFormatConfig,
  buildGameState,
  buildPlayer,
  gameStateFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { GameBoard } from "../GameBoard.tsx";
import { PlayerArea } from "../PlayerArea.tsx";
import { buildPlayerBattlefieldView } from "../../../viewmodel/gameStateView.ts";

vi.mock("../../../hooks/useCardImage", () => ({
  useCardImage: () => ({ src: null, isLoading: false }),
}));

function stubFinePointer() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: fine)",
    addEventListener() {},
    removeEventListener() {},
  }));
}

function supportWidth(area: HTMLElement) {
  return area.querySelector<HTMLElement>('[data-debug-label="Support"]')!
    .style.getPropertyValue("--card-w");
}

describe("PlayerArea", () => {
  beforeEach(() => {
    const commander = buildCommanderGameObject({
      owner: 1,
      controller: 1,
      name: "Opponent Commander",
    });

    useGameStore.setState({
      gameState: buildGameState({
        players: [
          buildPlayer({ id: 0, life: 40 }),
          buildPlayer({ id: 1, life: 40 }),
        ],
        objects: buildObjectMap(commander),
        next_object_id: 102,
        next_timestamp: 2,
        format_config: buildCommanderFormatConfig(),
        command_zone: [commander.id],
        commander_damage: [],
      }),
      legalActions: [],
      spellCosts: {},
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("marks the turn owner's area with a seat-colour glow and dims the others", () => {
    const state = useGameStore.getState().gameState!;
    useGameStore.setState({ gameState: { ...state, active_player: 1, turn_number: 3, derived: { turn: { owner: { type: "Individual" as const, data: 1 } } } } });

    const { rerender } = render(<PlayerArea playerId={1} mode="focused" />);
    const active = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    expect(active).toHaveAttribute("data-turn-active", "true");
    expect(active.style.boxShadow).toContain("inset 0 0 34px 6px");
    expect(active.className).not.toContain("opacity-[0.82]");

    rerender(<PlayerArea playerId={0} mode="focused" />);
    const idle = document.querySelector<HTMLElement>('[data-testid="player-area-0"]')!;
    expect(idle).not.toHaveAttribute("data-turn-active");
    expect(idle.style.boxShadow).toBe("");
    expect(idle.className).toContain("opacity-[0.82]");
  });

  it("puts no glow on the viewer's own area, which the hand reaches up over", () => {
    const state = useGameStore.getState().gameState!;
    useGameStore.setState({ gameState: { ...state, active_player: 0, turn_number: 3, derived: { turn: { owner: { type: "Individual" as const, data: 0 } } } } });

    render(<PlayerArea playerId={0} mode="full" />);
    const own = document.querySelector<HTMLElement>('[data-testid="player-area-0"]')!;
    expect(own).toHaveAttribute("data-turn-active", "true");
    expect(own.style.boxShadow).toBe("");
  });

  it("keeps each seat's support base across the controlled-turn perspective switch", () => {
    stubFinePointer();
    const ownSupport = gameObjectFactory.artifact().named("Sol Ring").onBattlefield().ownedBy(0).withId(7).build();
    const opponentSupport = gameObjectFactory.artifact().named("Arcane Signet").onBattlefield().ownedBy(1).withId(8).build();
    const state = gameStateFactory
      .withPlayers({ id: 0, life: 40 }, { id: 1, life: 40 })
      .withObjects(ownSupport, opponentSupport)
      .params({ active_player: 1, turn_decision_controller: null })
      .build();
    const previous = useGameStore.getState();
    useGameStore.setState({
      gameMode: "ai",
      gameState: state,
      waitingFor: state.waiting_for,
      legalActions: [],
      spellCosts: {},
    });
    const landSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.82)";
    const otherSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.92)";
    const supportCard = (area: HTMLElement, id: number) => {
      const found = area.querySelector<HTMLElement>(`[data-battlefield-row="support"] [data-permanent-card="${id}"]`);
      expect(found, `printed support card ${id} in ${area.dataset.testid}`).not.toBeNull();
    };
    try {
      const { getByTestId } = render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);
      const opponentTop = getByTestId("player-area-1");
      const localBottom = getByTestId("player-area-0");
      expect(localBottom).toHaveAttribute("data-tap-through");
      supportCard(localBottom, ownSupport.id);
      supportCard(opponentTop, opponentSupport.id);
      expect(supportWidth(localBottom), "local seat in full mode").toBe(landSupport);
      expect(supportWidth(opponentTop), "opponent in focused mode").toBe(otherSupport);

      act(() => {
        useGameStore.setState({ gameState: { ...state, turn_decision_controller: 0 } });
      });

      const localTop = getByTestId("player-area-0");
      const opponentBottom = getByTestId("player-area-1");
      expect(opponentBottom).toHaveAttribute("data-tap-through");
      supportCard(localTop, ownSupport.id);
      supportCard(opponentBottom, opponentSupport.id);
      expect(supportWidth(localTop), "local support keeps the land base in focused mode").toBe(landSupport);
      expect(supportWidth(opponentBottom), "opponent support keeps the other base in full mode").toBe(otherSupport);
    } finally {
      cleanup();
      useGameStore.setState(previous, true);
      vi.unstubAllGlobals();
    }
  });

  it("resizes the inline support cards in place when a touch pointer comes and goes midgame", () => {
    let coarse = false;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() { return query === "(pointer: fine)" || (query === "(any-pointer: coarse)" && coarse); },
      addEventListener: (_: string, listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener); },
    }));
    const ring = gameObjectFactory.artifact().named("Sol Ring").onBattlefield().ownedBy(0).withId(7).build();
    const arena = gameObjectFactory.enchantment().named("Phyrexian Arena").onBattlefield().ownedBy(0).withId(8).build();
    const state = gameStateFactory
      .withPlayers({ id: 0, life: 40 }, { id: 1, life: 40 })
      .withObjects(ring, arena)
      .build();
    const previous = useGameStore.getState();
    useGameStore.setState({
      gameMode: "ai", gameState: state, waitingFor: state.waiting_for, legalActions: [], spellCosts: {},
    });
    const width = (base: string) => `calc(var(--card-base) * var(--card-size-scale) * ${base})`;
    try {
      const { getByTestId } = render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);
      const area = getByTestId("player-area-0");
      const faces = [ring, arena].map(({ id }) =>
        area.querySelector(`[data-battlefield-row="support"] [data-permanent-card="${id}"]`));
      expect(faces).not.toContain(null);
      expect(supportWidth(area)).toBe(width("0.82"));
      for (const [touch, base] of [[true, "0.92"], [false, "0.82"]] as const) {
        act(() => {
          coarse = touch;
          for (const listener of [...listeners]) listener();
        });
        expect(supportWidth(area), `touch pointer ${touch ? "added" : "removed"}`).toBe(width(base));
        for (const face of faces) expect(area.contains(face)).toBe(true);
      }
    } finally {
      cleanup();
      useGameStore.setState(previous, true);
      vi.unstubAllGlobals();
    }
  });

  it("sizes inline support by the wire-assigned local seat 1, not seat 0, across the perspective switch", () => {
    stubFinePointer();
    const playerOneSupport = gameObjectFactory.artifact().named("Sol Ring").onBattlefield().ownedBy(1).withId(7).build();
    const playerZeroSupport = gameObjectFactory.artifact().named("Arcane Signet").onBattlefield().ownedBy(0).withId(8).build();
    const state = gameStateFactory
      .withPlayers({ id: 0, life: 40 }, { id: 1, life: 40 })
      .withObjects(playerOneSupport, playerZeroSupport)
      .params({ active_player: 0, priority_player: 0, turn_decision_controller: null })
      .build();
    const previousGame = useGameStore.getState();
    const previousActivePlayerId = useMultiplayerStore.getState().activePlayerId;
    const previousIsSpectator = useMultiplayerStore.getState().isSpectator;
    useGameStore.setState({
      gameMode: "online",
      gameState: state,
      waitingFor: state.waiting_for,
      legalActions: [],
      spellCosts: {},
    });
    useMultiplayerStore.setState({ activePlayerId: 1, isSpectator: false });
    const landSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.82)";
    const otherSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.92)";
    const supportCard = (area: HTMLElement, id: number) => {
      const found = area.querySelector<HTMLElement>(`[data-battlefield-row="support"] [data-permanent-card="${id}"]`);
      expect(found, `printed support card ${id} in ${area.dataset.testid}`).not.toBeNull();
    };
    try {
      const { getByTestId } = render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);
      const seatZeroTop = getByTestId("player-area-0");
      const seatOneBottom = getByTestId("player-area-1");
      expect(seatOneBottom).toHaveAttribute("data-tap-through");
      supportCard(seatOneBottom, playerOneSupport.id);
      supportCard(seatZeroTop, playerZeroSupport.id);
      expect(supportWidth(seatOneBottom), "wire-assigned local seat 1 in full mode").toBe(landSupport);
      expect(supportWidth(seatZeroTop), "opponent seat 0 in focused mode").toBe(otherSupport);

      act(() => {
        useGameStore.setState({ gameState: { ...state, turn_decision_controller: 1 } });
      });

      const seatOneTop = getByTestId("player-area-1");
      const seatZeroBottom = getByTestId("player-area-0");
      expect(seatZeroBottom).toHaveAttribute("data-tap-through");
      supportCard(seatOneTop, playerOneSupport.id);
      supportCard(seatZeroBottom, playerZeroSupport.id);
      expect(supportWidth(seatOneTop), "wire-assigned local seat 1 keeps the land base in focused mode").toBe(landSupport);
      expect(supportWidth(seatZeroBottom), "opponent seat 0 keeps the other base in full mode").toBe(otherSupport);
    } finally {
      cleanup();
      useGameStore.setState(previousGame, true);
      useMultiplayerStore.setState({ activePlayerId: previousActivePlayerId, isSpectator: previousIsSpectator });
      vi.unstubAllGlobals();
    }
  });

  it("sizes online support only once the wire assigns a seat, keeping an unassigned final board at the other base", () => {
    stubFinePointer();
    const solRing = gameObjectFactory.artifact().named("Sol Ring").onBattlefield().ownedBy(0).withId(7).build();
    const arcaneSignet = gameObjectFactory.artifact().named("Arcane Signet").onBattlefield().ownedBy(1).withId(8).build();
    const state = gameStateFactory
      .withPlayers({ id: 0, life: 40 }, { id: 1, life: 0, is_eliminated: true })
      .withObjects(solRing, arcaneSignet)
      .params({ active_player: 1, eliminated_players: [1] })
      .gameOver(0)
      .build();
    const previousGame = useGameStore.getState();
    const previousActivePlayerId = useMultiplayerStore.getState().activePlayerId;
    const previousIsSpectator = useMultiplayerStore.getState().isSpectator;
    useGameStore.setState({
      gameMode: "online",
      gameState: state,
      waitingFor: state.waiting_for,
      legalActions: [],
      spellCosts: {},
    });
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false });
    const landSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.82)";
    const otherSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.92)";
    try {
      const { getByTestId } = render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);
      const seatZero = getByTestId("player-area-0");
      const seatOne = getByTestId("player-area-1");
      expect(
        seatZero.querySelector<HTMLElement>(`[data-battlefield-row="support"] [data-permanent-card="${solRing.id}"]`),
        "the unassigned final board prints Sol Ring inline",
      ).not.toBeNull();
      expect(supportWidth(seatZero), "unassigned online seat 0 is not this client's seat").toBe(otherSupport);
      expect(supportWidth(seatOne), "unassigned online seat 1 is not this client's seat").toBe(otherSupport);

      act(() => {
        useMultiplayerStore.setState({ activePlayerId: 0 });
      });
      expect(supportWidth(getByTestId("player-area-0")), "assigned seat 0").toBe(landSupport);
      expect(supportWidth(getByTestId("player-area-1")), "other seat after seat 0 assignment").toBe(otherSupport);

      act(() => {
        useMultiplayerStore.setState({ activePlayerId: 1 });
      });
      expect(supportWidth(getByTestId("player-area-0")), "seat 0 after seat 1 assignment").toBe(otherSupport);
      expect(supportWidth(getByTestId("player-area-1")), "assigned seat 1, which lost, on its own final board").toBe(landSupport);
    } finally {
      cleanup();
      useGameStore.setState(previousGame, true);
      useMultiplayerStore.setState({ activePlayerId: previousActivePlayerId, isSpectator: previousIsSpectator });
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { viewer: "opponent", gameMode: "ai", playerId: 1, mode: "focused" },
    { viewer: "spectator", gameMode: "spectate", playerId: 0, mode: "full" },
  ] as const)("keeps the base support size for the $viewer view on a fine pointer", ({ gameMode, playerId, mode }) => {
    stubFinePointer();
    const support = gameObjectFactory.artifact().named("Sol Ring").onBattlefield().ownedBy(playerId).withId(7).build();
    const state = gameStateFactory
      .withPlayers({ id: 0, life: 40 }, { id: 1, life: 40 })
      .withObjects(support)
      .build();
    const previous = useGameStore.getState();
    useGameStore.setState({ gameMode, gameState: state, waitingFor: state.waiting_for, legalActions: [], spellCosts: {} });
    try {
      const { getByTestId } = render(
        <PlayerArea
          playerId={playerId}
          mode={mode}
          battlefieldView={buildPlayerBattlefieldView(state, playerId, false)}
        />,
      );
      const area = getByTestId(`player-area-${playerId}`);
      expect(
        area.querySelector<HTMLElement>(`[data-battlefield-row="support"] [data-permanent-card="${support.id}"]`),
        "the viewer's support card prints inline",
      ).not.toBeNull();
      expect(supportWidth(area)).toBe("calc(var(--card-base) * var(--card-size-scale) * 0.92)");
    } finally {
      cleanup();
      useGameStore.setState(previous, true);
      vi.unstubAllGlobals();
    }
  });

  it("drops an online wire-assigned seat's inline support from the land base once it becomes a spectator", () => {
    stubFinePointer();
    const support = gameObjectFactory.artifact().named("Sol Ring").onBattlefield().ownedBy(0).withId(7).build();
    const state = gameStateFactory
      .withPlayers({ id: 0, life: 40 }, { id: 1, life: 40 })
      .withObjects(support)
      .params({ active_player: 1, turn_decision_controller: null })
      .build();
    const previousGame = useGameStore.getState();
    const previousActivePlayerId = useMultiplayerStore.getState().activePlayerId;
    const previousIsSpectator = useMultiplayerStore.getState().isSpectator;
    useGameStore.setState({
      gameMode: "online",
      gameState: state,
      waitingFor: state.waiting_for,
      legalActions: [],
      spellCosts: {},
    });
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    const landSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.82)";
    const otherSupport = "calc(var(--card-base) * var(--card-size-scale) * 0.92)";
    try {
      const { getByTestId } = render(
        <PlayerArea
          playerId={0}
          mode="full"
          battlefieldView={buildPlayerBattlefieldView(state, 0, false)}
        />,
      );
      const area = getByTestId("player-area-0");
      const supportCard = area.querySelector<HTMLElement>(
        `[data-battlefield-row="support"] [data-permanent-card="${support.id}"]`,
      );
      expect(supportCard, "the wire-assigned seat's support card prints inline").not.toBeNull();
      expect(supportWidth(area), "the seated player's inline support uses the land base").toBe(landSupport);

      act(() => {
        useMultiplayerStore.setState({ isSpectator: true });
      });

      expect(useMultiplayerStore.getState().activePlayerId, "the wire seat assignment is retained").toBe(0);
      expect(
        area.querySelector<HTMLElement>(`[data-battlefield-row="support"] [data-permanent-card="${support.id}"]`),
        "the same card stays inline after becoming a spectator",
      ).toBe(supportCard);
      expect(supportWidth(area), "a spectator's inline support uses the other base").toBe(otherSupport);
    } finally {
      cleanup();
      useGameStore.setState(previousGame, true);
      useMultiplayerStore.setState({ activePlayerId: previousActivePlayerId, isSpectator: previousIsSpectator });
      vi.unstubAllGlobals();
    }
  });

  it("dims nothing before the first turn", () => {
    const state = useGameStore.getState().gameState!;
    useGameStore.setState({ gameState: { ...state, turn_number: 0 } });

    render(<PlayerArea playerId={0} mode="focused" />);

    const area = document.querySelector<HTMLElement>('[data-testid="player-area-0"]')!;
    expect(area.className).not.toContain("opacity-[0.82]");
  });

  it("renders an opponent commander as a command-zone card", () => {
    const { container } = render(<PlayerArea playerId={1} mode="focused" />);

    expect(
      container.querySelector('button[title="Commander: Opponent Commander"]'),
    ).toBeInTheDocument();
  });

  it("leaves the viewer's own command cell empty only when the page draws the commander in the rail", () => {
    const commander = buildCommanderGameObject({
      owner: 0,
      controller: 0,
      name: "Own Commander",
    });
    useGameStore.setState({
      gameState: buildGameState({
        players: [
          buildPlayer({ id: 0, life: 40 }),
          buildPlayer({ id: 1, life: 40 }),
        ],
        objects: buildObjectMap(commander),
        next_object_id: 102,
        next_timestamp: 2,
        format_config: buildCommanderFormatConfig(),
        command_zone: [commander.id],
        commander_damage: [],
      }),
      legalActions: [],
      spellCosts: {},
    });

    const { container, rerender } = render(<PlayerArea playerId={0} mode="full" />);
    expect(container.querySelector("[data-command-dock]")).not.toBeNull();

    rerender(<PlayerArea playerId={0} mode="full" commandInRail />);
    expect(container.querySelector("[data-command-dock]")).toBeNull();
  });

  it("renders command-zone commanders without commander damage", () => {
    const commander = buildCommanderGameObject({
      owner: 1,
      controller: 1,
      name: "Opponent Commander",
    });

    useGameStore.setState({
      gameState: buildGameState({
        players: [
          buildPlayer({ id: 0, life: 40 }),
          buildPlayer({ id: 1, life: 40 }),
        ],
        objects: buildObjectMap(commander),
        next_object_id: 102,
        next_timestamp: 2,
        format_config: buildFormatConfig({
          format: "TinyLeaders",
          starting_life: 20,
          min_players: 2,
          max_players: 2,
          deck_size: { type: "Exactly", data: 50 },
          singleton: true,
          command_zone: true,
          commander_damage_threshold: null,
          range_of_influence: null,
          team_based: false,
          uses_commander: false,
          allow_debug_actions: false,
        }),
        command_zone: [commander.id],
        commander_damage: [],
      }),
      legalActions: [],
      spellCosts: {},
    });

    const { container } = render(<PlayerArea playerId={1} mode="focused" />);

    expect(
      container.querySelector('button[title="Commander: Opponent Commander"]'),
    ).toBeInTheDocument();
    expect(container.querySelector('[data-testid="commander-damage-1"]')).toBeNull();
  });
});
