import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import {
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
} from "../../../test/factories/gameStateFactory.ts";
import { ActionRailStatusRow } from "../ActionRailStatusRow.tsx";

describe("ActionRailStatusRow", () => {
  beforeEach(() => {
    useGameStore.getState().reset();
    const waitingForGiada = buildPriorityWaitingFor({ data: { player: 1 } });
    useGameStore.setState({
      gameMode: "online",
      gameState: buildGameState({
        players: buildPlayers([{ id: 0, hand: [11, 12, 13, 14, 15] }, 1]),
        priority_player: 1,
        waiting_for: waitingForGiada,
      }),
      waitingFor: waitingForGiada,
    });
    useMultiplayerStore.setState({
      activePlayerId: 0,
      isSpectator: false,
      playerNames: new Map([[1, "Giada"]]),
    });
  });

  afterEach(() => {
    cleanup();
    useGameStore.getState().reset();
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false, playerNames: new Map() });
  });

  it("shows compact chips on a short landscape screen and wraps them upward", () => {
    render(<ActionRailStatusRow statusPresentation="compact" phasePresentation="chip" showMode />);
    expect(screen.getByTestId("action-rail-status-row")).toHaveClass("flex-wrap-reverse", "justify-end");
    const phaseChip = screen.getByRole("button", { name: /Current phase: Main 1\./ });
    expect(phaseChip).toHaveTextContent("Main 1");
    expect(phaseChip).not.toHaveTextContent("Main Phase 1");
    expect(screen.getByRole("button", { name: "View full hand (5 cards)" })).toHaveTextContent(/^5$/);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for Giada");
    expect(screen.getByRole("button", { name: /^Priority control:/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manual" })).toBeInTheDocument();
    expect(phaseChip.parentElement).toContainElement(screen.getByTestId("bar-mode-chip"));
  });

  it("lets taps through the gap between the phase chip and the mode chip on a tall landscape tablet", () => {
    // 1000x750: below the desktop breakpoint, not a short screen. The chips sit in a wrapper whose 6px gap can lie over a hand card.
    render(<ActionRailStatusRow statusPresentation="full" phasePresentation="chip-combat" showMode />);
    const wrapper = screen.getByRole("button", { name: /Current phase: Main 1\./ }).parentElement!;
    expect(wrapper).toContainElement(screen.getByTestId("bar-mode-chip"));
    expect(wrapper, "an empty box over the hand takes no tap").toHaveAttribute("data-tap-through");
  });

  it("leaves portrait controls to the left cluster", () => {
    render(<ActionRailStatusRow statusPresentation="portrait" phasePresentation="chip" showMode />);
    expect(screen.getByRole("status")).toHaveTextContent("Waiting for Giada");
    expect(screen.queryByRole("button", { name: /Current phase/ })).toBeNull();
    expect(screen.queryByTestId("bar-mode-chip")).toBeNull();
  });

  it("keeps the full row on desktop, even in a short window", () => {
    // Short enough for useIsCompactHeight, but `lg` wide: still desktop.
    render(<ActionRailStatusRow statusPresentation="full" phasePresentation="groups" showMode={false} />);
    expect(screen.getByTestId("action-rail-status-row")).toHaveClass("max-w-full", "flex-wrap");
    expect(screen.queryByRole("button", { name: /Current phase/ })).toBeNull();
    expect(screen.getByRole("button", { name: "View full hand (5 cards)" })).toHaveTextContent("Hand 5");
  });
});
