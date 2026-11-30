import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { buildGameObjectWithCoreTypes, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { loadScryfallData, type PrintingEntry } from "../../../services/scryfall.ts";
import type * as Platform from "../../../services/platform.ts";
import type { ResolvedAsset } from "../../../services/visualPacks/types.ts";
import { assetKey, catalogRoot, installedRevision, packId } from "../../../services/visualPacks/types.ts";
import { encodeCandidateKey } from "../../../services/visualPacks/candidateKeys.ts";
import {
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
  waitingForFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { GameBoard } from "../GameBoard.tsx";

vi.mock("../ArchenemyPanel.tsx", () => ({
  ArchenemyPanel: () => null,
}));

vi.mock("../CombatLine.tsx", () => ({
  CombatLine: () => <div data-testid="combat-line" />,
}));

vi.mock("../PlanechasePanel.tsx", () => ({
  PlanechasePanel: () => null,
}));


vi.mock("../OpponentSeatHeader.tsx", () => ({
  OpponentSeatHeader: ({ playerId }: { playerId: number }) => (
    <div data-testid={`opponent-seat-header-${playerId}`} data-player-hud={String(playerId)} />
  ),
}));

vi.mock("../../flexlayout/DraggableWidget.tsx", () => ({
  DraggableWidget: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../../hand/OpponentHand.tsx", () => ({
  OpponentHand: ({ playerId }: { playerId?: number }) => (
    <div data-testid={`opponent-hand-${playerId ?? "focused"}`} />
  ),
}));

vi.mock("../../zone/ExilePile.tsx", () => ({
  ExilePile: () => null,
}));

vi.mock("../../zone/GraveyardPile.tsx", () => ({
  GraveyardPile: () => null,
}));

vi.mock("../../zone/LibraryPile.tsx", () => ({
  LibraryPile: () => null,
}));

const installed = vi.hoisted(() => new Map<string, ResolvedAsset[]>());
vi.mock("../../../services/platform.ts", async (original) => ({
  ...await original<typeof Platform>(),
  loadVisualPackBackend: async () => ({
    resolve: async (keys: { key: string }[]) => ({
      revision: installedRevision("0"),
      entries: keys.map((key, ordinal) => ({ key, ordinal, matches: installed.get(key.key) ?? [] })),
    }),
    subscribeRevision: async () => () => {},
  }),
}));
vi.mock("../../../hooks/useEngineCardData.ts", () => ({
  useEngineCardData: () => null, useLocalizedCardName: (name: string) => name,
}));
vi.mock("../../../hooks/useLocalizedCardContent.ts", () => ({ useLocalizedCardContent: () => null }));
const ORACLE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const V = "33333333-3333-4333-8333-333333333333";

beforeAll(async () => {
  const entry = { oracle_id: ORACLE, name: "Alpha", face_names: ["alpha"], layout: "normal",
    faces: [{ normal: "/canonical.jpg", art_crop: "/canonical-crop.jpg" }],
    mana_cost: "{1}", cmc: 1, type_line: "Creature",
    colors: [], color_identity: [], keywords: [] };
  const catalog: Record<string, PrintingEntry[]> = { [ORACLE]: [
    [A, "own", "1"], [B, "own", "2"], [V, "pin", "3"],
  ].map(([id, set, collector_number]) => ({
    id, set, collector_number, set_name: set, released_at: "2026-01-01", border_color: "black",
    frame_effects: [], full_art: false, faces: [{ normal: `/${id}.jpg`, art_crop: `/${id}-crop.jpg` }],
  })) };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    new Response(JSON.stringify(new URL(String(input), "http://localhost").pathname === "/scryfall-printings.json"
      ? catalog : { [ORACLE]: entry, alpha: entry }))));
  for (const id of [A, B, V]) {
    for (const rung of ["small", "normal", "art_crop"] as const) {
      installed.set(encodeCandidateKey("english_printing", [id, 0, rung === "art_crop" ? "art_crop" : "full_card", rung]), [{
        packId: packId("complete"), assetKey: assetKey("asset:v1:exact_printing:QQ"),
        catalogRoot: catalogRoot("a".repeat(64)), url: `/${id}${rung === "art_crop" ? "-crop" : ""}.jpg`, media: "image/jpeg",
      }]);
    }
  }
  await loadScryfallData();
});

function createFourPlayerState() {
  return buildGameState({
    players: buildPlayers([
      { id: 0, life: 40 },
      { id: 1, life: 40 },
      { id: 2, life: 40 },
      { id: 3, life: 40 },
    ]),
    waiting_for: buildPriorityWaitingFor(),
    seat_order: [0, 1, 2, 3],
    eliminated_players: [],
  });
}

describe("GameBoard multiplayer layout", () => {
  beforeEach(() => {
    useGameStore.setState({
      gameMode: "local",
      gameState: createFourPlayerState(),
      waitingFor: { type: "Priority", data: { player: 0 } },
      legalActionsByObject: {},
    });
    useUiStore.setState({
      focusedOpponent: 2,
      blockerAssignments: new Map(),
    });
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    usePreferencesStore.setState({ ...usePreferencesStore.getInitialState(), multiplayerBoardLayout: "focused",
      showOwnerPrintings: true, language: "en", artChain: [], battlefieldCardDisplay: "full_card",
      artOverrides: { [ORACLE]: { scryfallId: V, setCode: "pin", collectorNumber: "3" } } });
  });

  afterEach(() => {
    cleanup();
    usePreferencesStore.setState(usePreferencesStore.getInitialState());
    useGameStore.setState({ gameState: null });
    useUiStore.setState(useUiStore.getInitialState());
  });

  it("defaults to the focused opponent plus local player", () => {
    render(<GameBoard effectiveMultiplayerBoardLayout="focused" oppHud={<div />} playerHud={<div />} />);

    expect(screen.getByTestId("player-area-2")).toBeInTheDocument();
    expect(screen.getByTestId("player-area-0")).toBeInTheDocument();
    expect(screen.queryByTestId("player-area-1")).toBeNull();
    expect(screen.queryByTestId("player-area-3")).toBeNull();
  });

  it.each([3, 4, 5, 6])("fills the split band with independently addressable seats in a %s-player game", (count) => {
    const ids = Array.from({ length: count }, (_, id) => id);
    useGameStore.setState({ gameState: buildGameState({
      players: buildPlayers(ids.map(id => ({ id, life: 40 }))),
      seat_order: ids,
      eliminated_players: [],
    }) });

    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout="split" />);

    const seats = container.querySelector<HTMLElement>("[data-split-seats]");
    expect(seats?.style.gridTemplateRows).toBe("minmax(0, 1fr)");
    for (const id of ids.slice(1)) {
      expect(screen.getByTestId(`opponent-seat-pane-${id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`player-area-${id}`)).toBeInTheDocument();
    }
  });

  it("renders each live opponent once plus local player in split mode", () => {
    usePreferencesStore.setState({ multiplayerBoardLayout: "split" });

    render(<GameBoard effectiveMultiplayerBoardLayout="split" oppHud={<div data-testid="global-opponent-hud" />} playerHud={<div />} />);

    for (const playerId of [0, 1, 2, 3]) {
      expect(screen.getAllByTestId(`player-area-${playerId}`)).toHaveLength(1);
    }
    expect(screen.queryByTestId("global-opponent-hud")).toBeNull();
    expect(screen.getByTestId("opponent-seat-pane-1")).toHaveClass("group/opponent-seat");
    expect(screen.getByTestId("opponent-seat-header-1")).toBeInTheDocument();
    expect(document.querySelector('[data-player-hud="1"]')).toBeTruthy();
    expect(screen.getByTestId("opponent-seat-pane-2")).toHaveClass("group/opponent-seat");
    expect(screen.getByTestId("opponent-seat-header-2")).toBeInTheDocument();
    expect(document.querySelector('[data-player-hud="2"]')).toBeTruthy();
    expect(screen.getByTestId("opponent-seat-pane-3")).toHaveClass("group/opponent-seat");
    expect(screen.getByTestId("opponent-seat-header-3")).toBeInTheDocument();
    expect(document.querySelector('[data-player-hud="3"]')).toBeTruthy();
  });

  it("frames the acting split opponent's pane in its seat colour, without phase tiles", () => {
    const state = createFourPlayerState();
    state.active_player = 1;
    state.phase = "DeclareAttackers";
    useGameStore.setState({ gameState: state });
    usePreferencesStore.setState({ multiplayerBoardLayout: "split" });

    render(
      <GameBoard
        effectiveMultiplayerBoardLayout="split"
        oppHud={<div />}
        playerHud={<div />}
      />,
    );

    const activePane = screen.getByTestId("opponent-seat-pane-1");
    expect(activePane).toHaveAttribute("data-turn-active", "true");
    // Seat 1's palette colour (#F43F5E) is the style-1 turn frame.
    expect(activePane.getAttribute("data-turn-seat-color")).toBe("#F43F5E");

    // No phase tiles on any opponent board, at every width.
    expect(screen.queryByTestId("opponent-step-strip-1")).toBeNull();
    expect(screen.queryByTestId("opponent-phase-strip-full")).toBeNull();
    expect(screen.queryByTestId("opponent-phase-strip-compact")).toBeNull();
  });

  it("leaves the shown board in the tabbed layout without phase tiles", () => {
    const state = createFourPlayerState();
    state.active_player = 2;
    state.phase = "DeclareBlockers";
    useGameStore.setState({ gameState: state });

    render(
      <GameBoard
        effectiveMultiplayerBoardLayout="focused"
        oppHud={<div />}
        playerHud={<div />}
      />,
    );

    expect(screen.queryByTestId("opponent-phase-strip-full")).toBeNull();
  });

  it("renders the sole opponent's plate in a two-player game without a phase strip", () => {
    const waitingFor = buildPriorityWaitingFor();
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([{ id: 0 }, { id: 1 }]),
        active_player: 1,
        phase: "Draw",
        waiting_for: waitingFor,
      }),
      waitingFor,
    });

    render(
      <GameBoard
        effectiveMultiplayerBoardLayout="focused"
        oppHud={<div data-testid="opp-plate" />}
        playerHud={<div />}
      />,
    );

    expect(screen.getByTestId("opp-plate")).toBeInTheDocument();
    expect(screen.queryByTestId("opponent-phase-strip-full")).toBeNull();
    expect(screen.queryByTestId("opponent-phase-strip-compact")).toBeNull();
  });

  it("keeps the solid blocking ring when the blocked attacker has left combat (CR 509.1g)", async () => {
    const state = createFourPlayerState();
    const blocker = buildGameObjectWithCoreTypes(["Creature"], {
      id: 50, name: "Alpha", owner: 0, controller: 0, zone: "Battlefield",
      printed_ref: { oracle_id: ORACLE, face_name: "Alpha" },
      display_visible_to_viewer: true,
      printing: { set_code: "own", collector_number: "1" },
    });
    state.objects = buildObjectMap(blocker);
    state.battlefield = [50];
    // The engine pruned the attacker from `blocker_assignments` but the
    // creature is still a blocking creature: its `blocker_to_attacker` key
    // survives with an empty attacker list (CR 510.1d).
    state.combat = {
      attackers: [],
      blocker_assignments: {},
      blocker_to_attacker: { "50": [] },
      blockers_declared_by: [],
      pending_blocker_declaration_events: [],
      damage_assignments: {},
      first_strike_done: false,
      damage_step_index: null,
      pending_damage: [],
      regular_damage_done: false,
    };
    useGameStore.setState({ gameState: state, waitingFor: state.waiting_for });

    render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);

    const highlight = await waitFor(() => {
      const element = document.querySelector(
        '[data-object-id="50"] [data-card-affordance-highlight="true"]',
      );
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    expect(highlight.className).toContain("ring-sky-400");
  });

  it.each(["focused", "split"] as const)("updates real collapsed creature and land surfaces on unchanged state (%s)", async (layout) => {
    const state = createFourPlayerState();
    const objects = [0, 1, 2, 3].flatMap((controller) =>
      (["Creature", "Land"] as const).flatMap((type, row) =>
        Array.from({ length: 10 }, (_, member) =>
          buildGameObjectWithCoreTypes([type], {
            id: controller * 100 + row * 20 + member + 1,
            name: "Alpha", owner: (controller + 1) % 4, controller, zone: "Battlefield",
            printed_ref: { oracle_id: ORACLE, face_name: "Alpha" },
            display_visible_to_viewer: true,
            printing: { set_code: "own", collector_number: member < 5 ? "1" : "2" },
          }))));
    state.objects = buildObjectMap(...objects);
    state.battlefield = objects.map((object) => object.id);
    useGameStore.setState({ gameState: state });
    useUiStore.setState({ selectedAttackers: [2] });
    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout={layout} />);
    const seats = layout === "split" ? [0, 1, 2, 3] : [0, 2];
    for (const enabled of [true, false, true]) {
      act(() => usePreferencesStore.getState().setShowOwnerPrintings(enabled));
      for (const seat of seats) {
        const area = screen.getByTestId(`player-area-${seat}`);
        const expected = [0, 20].flatMap((row) => enabled
          ? [Array.from({ length: 5 }, (_, i) => seat * 100 + row + i + 1),
            Array.from({ length: 5 }, (_, i) => seat * 100 + row + i + 6)]
          : [Array.from({ length: 10 }, (_, i) => seat * 100 + row + i + 1)]);
        expect(Array.from(area.querySelectorAll("[data-grouped-ids]"),
          (element) => element.getAttribute("data-grouped-ids")!.split(" ").map(Number))
          .sort((a, b) => a[0] - b[0])).toEqual(expected);
        expect(within(area).getAllByText(enabled ? "×5" : "×10")).toHaveLength(enabled ? 4 : 2);
        await waitFor(() => {
          expect(area.querySelectorAll(`img[src="/${enabled ? A : V}.jpg"]`)).toHaveLength(2);
          expect(area.querySelectorAll(`img[src="/${B}.jpg"]`)).toHaveLength(enabled ? 2 : 0);
        });
      }
    }
    expect(container.querySelectorAll("[data-grouped-ids]")).toHaveLength(seats.length * 4);
    expect(useGameStore.getState().gameState).toBe(state);
    expect(useUiStore.getState().selectedAttackers).toEqual([2]);
  });

  it("contains every split pane's battlefield and pile rail (R183/R186)", () => {
    useGameStore.setState({ gameState: createFourPlayerState() });
    render(<GameBoard effectiveMultiplayerBoardLayout="split" />);

    for (const seat of [1, 2, 3]) {
      // Cards stop at the seat's own edge highlight instead of spilling into a
      // neighbouring pane.
      expect(screen.getByTestId(`player-area-${seat}`).className).toContain("overflow-hidden");
    }

    const rails = document.querySelectorAll("[data-seat-pile-rail]");
    expect(rails.length).toBeGreaterThan(0);
    for (const rail of rails) {
      // No fixed three-card minimum: the rail takes the pane's inline size and
      // wraps, and each pile derives its width from that container (`cqw`).
      expect(rail.className).toContain("min-w-0");
      expect(rail.className).toContain("[container-type:inline-size]");
      expect(rail.className).toContain("flex-wrap");
      expect(rail.className).not.toContain("min-w-[calc(var(--card-w)*3");
    }
  });
});

describe("GameBoard state light", () => {
  const contest = {
    type: "PhysicalContest",
    data: { contest: {}, source_id: 1 },
  } as unknown as WaitingFor;

  beforeEach(() => {
    useGameStore.setState({
      gameMode: "local",
      gameState: createFourPlayerState(),
      waitingFor: { type: "Priority", data: { player: 0 } },
      legalActionsByObject: {},
    });
    useUiStore.setState({ focusedOpponent: 2, blockerAssignments: new Map() });
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      multiplayerBoardLayout: "focused",
    });
  });

  afterEach(() => {
    cleanup();
    usePreferencesStore.setState(usePreferencesStore.getInitialState());
    useGameStore.setState({ gameState: null });
    useUiStore.setState(useUiStore.getInitialState());
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
  });

  /** Lights drawn by the board itself (not by a split pane). The wash stays
   *  mounted to fade out, so only the lit ones count. */
  function tableLights(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(
      '[data-state-act][data-state-lit="true"]',
    ))
      .filter((el) => el.closest('[data-testid^="opponent-seat-pane-"]') === null);
  }

  it("lights only the shown area for a spectator in the focused layout", () => {
    useGameStore.setState({
      gameMode: "spectate",
      // A real decision lights at once; an ordinary priority window now waits
      // for the shared pause, which this layout test does not exercise.
      waitingFor: waitingForFactory.targetSelection({ player: 3 }).build(),
    });
    useMultiplayerStore.setState({ isSpectator: true });

    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);

    // Seat 3 acts, but the board shows focused opponent 2 and the bottom seat:
    // nothing is on screen for the actor, so no wash may light.
    expect(tableLights(container)).toHaveLength(0);

    act(() => useUiStore.setState({ focusedOpponent: 3 }));
    const lights = tableLights(container);
    expect(lights).toHaveLength(1);
    expect(lights[0]).toHaveAttribute("data-state-side", "top");
    expect(lights[0]).toHaveAttribute("data-state-tone", "rose");
  });

  it("lights the bottom seat's own area in the split layout", () => {
    useGameStore.setState({
      gameMode: "spectate",
      waitingFor: waitingForFactory.targetSelection({ player: 0 }).build(),
    });
    useMultiplayerStore.setState({ isSpectator: true });

    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout="split" />);

    const lights = tableLights(container);
    expect(lights).toHaveLength(1);
    expect(lights[0]).toHaveAttribute("data-state-side", "bottom");
    expect(lights[0]).toHaveAttribute("data-state-tone", "rose");
  });

  it("lights a split pane for the opponent acting in that pane", () => {
    useGameStore.setState({
      gameMode: "spectate",
      waitingFor: waitingForFactory.targetSelection({ player: 3 }).build(),
    });
    useMultiplayerStore.setState({ isSpectator: true });

    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout="split" />);

    expect(tableLights(container)).toHaveLength(0);
    const paneLight = container.querySelector(
      '[data-testid="opponent-seat-pane-3"] [data-state-act][data-state-lit="true"]',
    );
    expect(paneLight).toHaveAttribute("data-state-tone", "rose");
  });

  it("does not flash the split waiting reason on an automatic pass, but shows a real choice immediately", () => {
    useGameStore.setState({ waitingFor: { type: "Priority", data: { player: 3 } } });
    render(<GameBoard effectiveMultiplayerBoardLayout="split" />);
    expect(screen.queryByTestId("seat-waiting-reason-3")).toBeNull();
    act(() => useGameStore.setState({ waitingFor: waitingForFactory.targetSelection({ player: 3 }).build() }));
    expect(screen.getByTestId("seat-waiting-reason-3")).toBeInTheDocument();
  });

  it("keeps the wash mounted after a rose light clears so it can fade out", () => {
    useGameStore.setState({
      gameMode: "spectate",
      waitingFor: waitingForFactory.targetSelection({ player: 2 }).build(),
    });
    useMultiplayerStore.setState({ isSpectator: true });

    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout="focused" />);
    expect(tableLights(container)).toHaveLength(1);

    act(() => {
      useGameStore.setState({ waitingFor: null });
    });

    expect(tableLights(container)).toHaveLength(0);
    // Still in the DOM with its last tone: opacity, not mounting, is what
    // animates the fade.
    const wash = container.querySelector<HTMLElement>('[data-state-act][data-state-tone="rose"]');
    expect(wash).not.toBeNull();
    expect(wash).toHaveAttribute("data-state-lit", "false");
  });

  it("paints the table wash into the page background host when one is given", () => {
    useGameStore.setState({
      waitingFor: waitingForFactory.targetSelection({ player: 0 }).build(),
    });
    const host = document.createElement("div");
    document.body.append(host);

    const { container } = render(
      <GameBoard effectiveMultiplayerBoardLayout="focused" tableWashHost={host} />,
    );

    const wash = host.querySelector<HTMLElement>('[data-state-act][data-state-lit="true"]');
    expect(wash).not.toBeNull();
    expect(wash).toHaveAttribute("data-state-tone", "emerald");
    // The board itself no longer holds the wash: it is a page background layer.
    expect(container.querySelector("[data-state-act]")).toBeNull();
    host.remove();
  });

  it("renders a Physical Contest's shared light from the model, not from actors", () => {
    useGameStore.setState({ waitingFor: contest });

    const { container } = render(<GameBoard effectiveMultiplayerBoardLayout="split" />);

    const lights = tableLights(container);
    expect(lights).toHaveLength(1);
    expect(lights[0]).toHaveAttribute("data-state-side", "bottom");
    expect(lights[0]).toHaveAttribute("data-state-tone", "amber");
    expect(container.querySelector('[data-testid="opponent-seat-pane-1"] [data-state-act][data-state-lit="true"]'))
      .not.toBeNull();
  });
});
