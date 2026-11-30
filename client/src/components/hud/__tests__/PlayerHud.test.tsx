import { act, createRef } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameState, TargetRef, WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import {
  buildCopyTargetSlot,
  buildGameState,
  buildPlayers,
  gameStateFactory,
  buildPriorityWaitingFor,
  buildTargetSelectionProgress,
  buildTargetSelectionSlot,
  chooseTokenHostWaitingForFactory,
  copyRetargetWaitingForFactory,
  retargetChoiceWaitingForFactory,
  returnAsAuraTargetWaitingForFactory,
  targetSelectionWaitingForFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { OpponentHud } from "../OpponentHud.tsx";
import { PlayerHud } from "../PlayerHud.tsx";
import {
  OWN_PRIORITY_PAUSE_MS,
  PRIORITY_PAUSE_MS,
} from "../../../viewmodel/stateDisplay.ts";
import { resetPriorityPauseClock } from "../../../hooks/useRosePriorityLight.ts";

describe("PlayerHud", () => {
  beforeEach(() => {
    // `useCanActForWaitingState` short-circuits on EITHER `gameMode === "spectate"`
    // OR `isSpectator`, and the two live in different module-singleton stores that
    // persist across tests in this file. Both are reset here, not only in
    // `afterEach`, so one spectator row cannot make every later seated row inert.
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    useGameStore.setState({ gameState: buildGameState(), gameMode: null, waitingFor: null });
    resetPriorityPauseClock();
  });

  afterEach(() => {
    cleanup();
    resetPriorityPauseClock();
    vi.useRealTimers();
  });

  it("renders local poison and speed as compact accessible badges", () => {
    const gameState = buildGameState();
    gameState.players[0].poison_counters = 8;
    gameState.players[0].speed = 3;

    act(() => {
      useGameStore.setState({ gameState });
    });

    render(<PlayerHud />);

    // Badges now use the custom GameplayTooltip (text rendered in the DOM)
    // rather than a native `title`; the aria-label stays on the badge element.
    expect(screen.getByLabelText("8 poison counters")).toBeInTheDocument();
    expect(screen.getByText("Poison counters: 8")).toBeInTheDocument();
    expect(screen.getByLabelText("Speed 3")).toBeInTheDocument();
    expect(screen.getByText("Speed: 3")).toBeInTheDocument();
    expect(screen.queryByText("Speed")).toBeNull();
  });

  it("hands its root to a ref and marks the Manual / Undo column for the action rail", () => {
    // ActionRailStatusRow measures this root and this column to keep its
    // status chips clear of the plate on short landscape screens (#11010).
    const ref = createRef<HTMLDivElement>();
    render(<PlayerHud ref={ref} />);

    expect(ref.current).toHaveAttribute("data-player-hud", "0");
    expect(ref.current?.querySelector("[data-player-hud-side-controls]")).not.toBeNull();
  });

  it("puts all ten phase tiles in the docked bar, with the current one named", () => {
    // The desktop slim bar replaces the stacked label/tiles/plate: one 50px
    // row with the tiles between the life block and the plate's content. The
    // amber tick follows the same `data-phase-current` marker as before.
    render(<PlayerHud />);

    const bar = document.querySelector<HTMLElement>("[data-hud-plate]");
    expect(bar).not.toBeNull();
    expect(bar).toHaveClass("h-[50px]", "rounded-[10px]");

    const tiles = screen.getByTestId("bar-phase-tiles");
    expect(within(tiles).getAllByRole("button", { name: /^Phase stop:/ })).toHaveLength(10);

    const current = within(tiles).getByRole("button", { name: /First main phase/ });
    expect(current).toHaveAttribute("data-phase-current", "true");
    expect(current).toHaveTextContent("Main 1");
    expect(current).toHaveClass("h-7");

    // The turn-owner line is the bar's own block, and no step name lives on it.
    expect(bar).toHaveTextContent("Your turn");
    expect(bar).not.toHaveTextContent("Main 1 ·");
    // The old floating row and its three groups are gone on the normal desktop.
    expect(screen.queryByTestId("hud-phase-row")).toBeNull();
  });

  it("keeps every stop reachable from the narrow bar through the popover", () => {
    render(<PlayerHud />);

    fireEvent.click(
      screen.getByRole("button", { name: /Open phase stop settings/ }),
    );

    const stops = screen.getByTestId("bar-phase-stops");
    expect(within(stops).getAllByRole("button", { name: /^Phase stop:/ })).toHaveLength(10);
  });

  it("gives the phase tiles' room back first, then moves the badges into the bar popover", () => {
    const gameState = buildGameState();
    gameState.players[0].speed = 3;
    act(() => useGameStore.setState({ gameState }));
    render(<PlayerHud />);
    expect(screen.getByLabelText("Speed 3")).toBeInTheDocument();

    // happy-dom lays nothing out, so stand in for a slot narrower than the
    // row the bar can render. A resize is the input that resets the measured
    // ladder, exactly as a window resize or a log toggle would. The row's
    // overflow depends on the chosen arrangement, like the real one: the ten
    // tiles do not fit, the current step alone does.
    const content = document.querySelector<HTMLElement>("[data-hud-bar-content]");
    expect(content).not.toBeNull();
    Object.defineProperty(content!, "clientWidth", { configurable: true, value: 206 });
    Object.defineProperty(content!, "scrollWidth", {
      configurable: true,
      get: () =>
        document.querySelector('[data-player-bar-layout="full"]') ? 300 : 180,
    });

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    // All ten tiles cannot fit, but the row still can: the current step alone
    // stays, and the badges stay inline.
    expect(document.querySelector("[data-player-bar-layout]")).toHaveAttribute(
      "data-player-bar-layout",
      "compact",
    );
    expect(screen.getByLabelText("Speed 3")).toBeInTheDocument();

    // Now the trailing row itself cannot fit either: it moves into the popover
    // rather than being clipped away.
    const trailing = document.querySelector<HTMLElement>("[data-hud-bar-trailing]");
    expect(trailing).not.toBeNull();
    Object.defineProperty(trailing!, "clientWidth", { configurable: true, value: 40 });
    Object.defineProperty(trailing!, "scrollWidth", { configurable: true, value: 160 });
    // A badge appearing is what moves this line in the real bar: any render
    // re-measures. A new state object forces that render here.
    act(() => useGameStore.setState({ gameState: { ...gameState } }));

    expect(document.querySelector("[data-player-bar-layout]")).toHaveAttribute(
      "data-player-bar-layout",
      "collapsed",
    );
    expect(screen.queryByLabelText("Speed 3")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show more bar details" }));
    expect(screen.getByLabelText("Speed 3")).toBeInTheDocument();
    // The phase stops travel with it, so no stop became unreachable.
    expect(
      within(screen.getByTestId("bar-phase-stops")).getAllByRole("button", {
        name: /^Phase stop:/,
      }),
    ).toHaveLength(10);
  });

  it("gives the life block one fixed width and keeps a long name's full text", () => {
    act(() =>
      useGameStore.setState({
        gameState: gameStateFactory.withPlayers(0, 1, 2).activePlayer(1).onTurn(3).build(),
        gameMode: null,
        waitingFor: null,
      }),
    );
    act(() =>
      useMultiplayerStore.setState({
        playerNames: new Map([[1, "Anje Falkenrath, the Long-Named"]]),
      }),
    );

    render(<PlayerHud />);

    const turn = screen.getByTestId("bar-turn-owner");
    expect(turn).toHaveClass("truncate");
    expect(turn).toHaveAttribute("title", expect.stringContaining("Anje Falkenrath"));
    // The visible word is CSS-truncated; the text (hence the accessible name)
    // keeps the whole line.
    expect(turn.textContent).toContain("Anje Falkenrath, the Long-Named");
    // The turn line sits in a flex row with the optional YOUR/THEIR TURN tag;
    // the fixed-width block is that row's parent.
    expect(turn.parentElement?.parentElement?.className).toContain("w-[104px]");
    expect(turn.parentElement?.parentElement?.className).toContain("min-w-[104px]");

    act(() => useMultiplayerStore.setState({ playerNames: new Map() }));
  });

  it("names steps without a tile (Untap) in the bar", () => {
    act(() => {
      useGameStore.setState({ gameState: buildGameState({ phase: "Untap" }) });
    });

    render(<PlayerHud />);

    const names = screen.getAllByTestId("bar-step-name");
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toHaveTextContent("Untap");
  });

  it("hides local zero poison counters", () => {
    render(<PlayerHud />);

    expect(screen.queryByText(/Poison counters:/)).toBeNull();
  });

  it("renders local Next Up badge only for the next actual turn", () => {
    act(() => {
      useGameStore.setState({
        gameState: buildGameState({
          derived: {
            turn_order: [
              { player: 0, slot_index: 1, turns_from_now: 1, turn_number: 2 },
              { player: 0, slot_index: 2, turns_from_now: 2, turn_number: 3 },
            ],
          },
        }),
      });
    });

    render(<PlayerHud />);

    expect(screen.getByTitle("This player's turn is next.")).toHaveTextContent("Next Up");
  });

  // ── The player-target affordance: one authority + one actor gate ──────────
  //
  // `isValidTarget` is now
  // `useCanActForWaitingState() && getWaitingForPlayerChoiceIds(waitingFor).includes(playerId)`.
  // `HudPlate` renders a `<button>` when it has an `onClick` and a `<div>`
  // otherwise (HudPlate.tsx), so `[data-hud-plate]`'s tagName reads
  // `isValidTarget` directly.
  describe("player-target affordance", () => {
    const plateTag = () => document.querySelector("[data-hud-target]")?.tagName;

    function mount(waitingFor: WaitingFor, gameState: GameState = buildGameState()) {
      const dispatch = vi.fn().mockResolvedValue([]);
      act(() => {
        useGameStore.setState({ dispatch, gameState, waitingFor });
      });
      render(<PlayerHud />);
      return { dispatch };
    }

    const legal = (players: number[]): TargetRef[] => players.map((p) => ({ Player: p }));

    function targetSelection(players: number[], forPlayer = 0) {
      return targetSelectionWaitingForFactory
        .withData({
          selection: buildTargetSelectionProgress({ current_legal_targets: legal(players) }),
          target_slots: [buildTargetSelectionSlot({ legal_targets: legal(players) })],
        })
        .forPlayer(forPlayer)
        .build();
    }

    // V6 — one row per distinct `case` body in the authority. The
    // `TargetSelection` / `TriggerTargetSelection` body is one shared arm and is
    // covered by the seated reach guard in the spectator block below.

    // CR 707.10c: the copy's controller retargets the slot the engine is asking
    // about, so the offer must follow `current_slot`.
    it("offers the seat for CopyRetarget's current slot", () => {
      const { dispatch } = mount(
        copyRetargetWaitingForFactory
          .withData({
            current_slot: 1,
            target_slots: [
              buildCopyTargetSlot({ legal_alternatives: legal([1]) }),
              buildCopyTargetSlot({ legal_alternatives: legal([0]) }),
            ],
          })
          .forPlayer(0)
          .build(),
      );

      expect(plateTag()).toBe("BUTTON");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).toHaveBeenCalledWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
    });

    // CR 115.7: a single-target retarget (Bolt Bend, Misdirection) is answered by a
    // HUD click.
    it("offers the seat for RetargetChoice(Single)", () => {
      const { dispatch } = mount(
        retargetChoiceWaitingForFactory
          .withData({ scope: { type: "Single" }, legal_new_targets: legal([0]) })
          .forPlayer(0)
          .build(),
      );

      expect(plateTag()).toBe("BUTTON");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).toHaveBeenCalledWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
    });

    // CR 303.4: an Aura enters attached to an object OR a player, so a Curse can
    // name this seat as its host.
    it("offers the seat for ReturnAsAuraTarget", () => {
      const { dispatch } = mount(
        returnAsAuraTargetWaitingForFactory
          .withData({ legal_targets: legal([0]) })
          .forPlayer(0)
          .build(),
      );

      expect(plateTag()).toBe("BUTTON");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).toHaveBeenCalledWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
    });

    // Digital-only Alchemy (no CR entry): a batch boon's "one of them" host
    // pick names this seat, so clicking it answers with the player host and
    // resolution resumes.
    it("offers the seat for ChooseTokenHost", () => {
      const { dispatch } = mount(
        chooseTokenHostWaitingForFactory
          .withData({ legal_targets: legal([0]) })
          .forPlayer(0)
          .build(),
      );

      expect(plateTag()).toBe("BUTTON");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).toHaveBeenCalledWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
    });

    // CR 608.2d + CR 115.10a: a single-pick resolution choice ("a creature or
    // player", no "target") is answered by a HUD click; the identical payload as a
    // multi-pick selection (no `max`) keeps its modal, so the seat stays inert.
    it("offers the seat for a single-pick ChooseObjectsSelection", () => {
      const { dispatch } = mount({
        type: "ChooseObjectsSelection",
        data: { player: 0, eligible: legal([0]), min: 1, max: 1 },
      });

      expect(plateTag()).toBe("BUTTON");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).toHaveBeenCalledWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
    });

    it("does not offer the seat for a multi-pick ChooseObjectsSelection", () => {
      const { dispatch } = mount({
        type: "ChooseObjectsSelection",
        data: { player: 0, eligible: legal([0]), min: 1 },
      });

      expect(plateTag()).toBe("DIV");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).not.toHaveBeenCalled();
    });

    // The negative sibling of the shared TargetSelection arm: the engine offers a
    // DIFFERENT seat, so this HUD stays inert.
    it("does not offer the seat when the engine names a different player", () => {
      const { dispatch } = mount(targetSelection([1]));

      expect(plateTag()).toBe("DIV");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).not.toHaveBeenCalled();
    });

    // One colour for one meaning: a valid target is the dashed lime mark the
    // battlefield, stack and zones use — never the turn colour.
    it("marks a targetable seat in dashed lime and an inert seat without it", () => {
      mount(targetSelection([0]));
      const targetPlate = document.querySelector("[data-hud-plate]")!;
      expect(targetPlate.className).toContain("border-dashed");
      expect(targetPlate.className).toContain("border-lime-300/70");

      cleanup();
      mount(targetSelection([1]));
      const inertPlate = document.querySelector("[data-hud-plate]")!;
      expect(inertPlate.className).not.toContain("border-dashed");
      expect(inertPlate.className).not.toContain("border-lime-300/70");
    });

    // V7 — the fix. `dispatch.ts` silently refuses a spectator's action, so
    // offering the affordance at all is a false live-looking control.
    it("gives a spectating client no affordance, and the seated client the same fixture as a reach guard", () => {
      const seated = mount(targetSelection([0]));
      expect(plateTag()).toBe("BUTTON");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(seated.dispatch).toHaveBeenCalledWith({
        type: "ChooseTarget",
        data: { target: { Player: 0 } },
      });
      cleanup();

      const dispatch = vi.fn().mockResolvedValue([]);
      act(() => {
        useMultiplayerStore.setState({ isSpectator: true });
        useGameStore.setState({
          dispatch,
          gameMode: "spectate",
          gameState: buildGameState(),
          waitingFor: targetSelection([0]),
        });
      });
      render(<PlayerHud />);

      expect(plateTag()).toBe("DIV");
      fireEvent.click(document.querySelector("[data-hud-target]")!);
      expect(dispatch).not.toHaveBeenCalled();
    });

    // The multiplayer-spectator shape the old inline gate also missed: a
    // spectator whose `gameMode` is still null but whose seat is spectating.
    it("gives an isSpectator client no affordance even when gameMode is null", () => {
      act(() => {
        useMultiplayerStore.setState({ isSpectator: true });
      });
      const { dispatch } = mount(targetSelection([0]));

      expect(plateTag()).toBe("DIV");
      expect(dispatch).not.toHaveBeenCalled();
    });

    // V12 — CR 723.1 turn control (a player controls another player for that
    // player's whole turn), and CR 723.3: only control of the player changes —
    // a controlled player is still the active player. So
    // `useCanActForWaitingState` resolves the REAL
    // seat (`usePlayerId`), the membership test resolves the RENDERED seat
    // (`usePerspectivePlayerId`), and under `turn_decision_controller` these are
    // two different players. Both rows assert the rendered seat so a future
    // change to `usePerspectivePlayerId` cannot make them pass for the wrong
    // reason.
    describe("under a turn-control effect (CR 723.1 / CR 723.3)", () => {
      const turnControlState = () =>
        buildGameState({ turn_decision_controller: 0, active_player: 1 });

      it("offers the piloted seat when the engine names it", () => {
        // Real seat 0 pilots seat 1's turn, so this HUD renders seat 1. The
        // prompt is addressed to seat 0 (`data.player`) and offers seat 1.
        const { dispatch } = mount(targetSelection([1], 0), turnControlState());

        expect(document.querySelector("[data-player-hud]")?.getAttribute("data-player-hud"))
          .toBe("1");
        expect(plateTag()).toBe("BUTTON");
        fireEvent.click(document.querySelector("[data-hud-target]")!);
        expect(dispatch).toHaveBeenCalledWith({
          type: "ChooseTarget",
          data: { target: { Player: 1 } },
        });
      });

      it("stays inert when the engine names the real seat this HUD does not render", () => {
        const { dispatch } = mount(targetSelection([0], 0), turnControlState());

        expect(document.querySelector("[data-player-hud]")?.getAttribute("data-player-hud"))
          .toBe("1");
        expect(plateTag()).toBe("DIV");
        fireEvent.click(document.querySelector("[data-hud-target]")!);
        expect(dispatch).not.toHaveBeenCalled();
      });
    });
  });

  describe("seat attention", () => {
    function plate(playerId: number): HTMLElement {
      return document.querySelector<HTMLElement>(
        `[data-player-hud="${playerId}"] [data-hud-plate]`,
      )!;
    }

    it("pulses only the piloted plate while a client controls another player's turn", () => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      act(() => {
        useGameStore.setState({
          gameMode: "online",
          gameState: buildGameState({
            turn_number: 4,
            active_player: 1,
            turn_decision_controller: 0,
            priority_player: 1,
            players: buildPlayers([{ id: 0 }, { id: 1 }]),
          }),
          waitingFor: buildPriorityWaitingFor({ data: { player: 1 } }),
        });
      });

      render(
        <>
          <PlayerHud />
          <OpponentHud />
        </>,
      );

      // The piloted seat is rendered at the bottom and is the one that acts,
      // but an ordinary priority window waits for the short shared pause.
      expect(plate(1)).not.toHaveClass("state-plate-pulse");
      act(() => {
        vi.advanceTimersByTime(OWN_PRIORITY_PAUSE_MS);
      });
      expect(plate(1)).toHaveClass("state-plate-pulse-emerald");
      // The controller's own plate must not pulse as well (CR 723.1).
      expect(plate(0)).not.toHaveClass("state-plate-pulse");
    });

    it("keeps the auto-pass pulse on the bottom plate, not the opponent holding priority", () => {
      vi.useFakeTimers();
      vi.setSystemTime(0);
      act(() => {
        useGameStore.setState({
          gameMode: "online",
          gameState: buildGameState({
            turn_number: 4,
            active_player: 0,
            players: buildPlayers([{ id: 0 }, { id: 1 }]),
            auto_pass: { 0: { type: "UntilTurnBoundary", until: "EndOfCurrentTurn" } },
          }),
          waitingFor: buildPriorityWaitingFor({ data: { player: 1 } }),
        });
      });

      render(
        <>
          <PlayerHud />
          <OpponentHud />
        </>,
      );

      expect(plate(0)).not.toHaveClass("state-plate-pulse");
      act(() => {
        vi.advanceTimersByTime(PRIORITY_PAUSE_MS);
      });
      expect(plate(0)).toHaveClass("state-plate-pulse-amber");
      expect(plate(1)).not.toHaveClass("state-plate-pulse");
    });
  });
});
