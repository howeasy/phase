/**
 * Runtime tests for TurnStatusLine — the persistent "who has priority / why"
 * narration. Renders the real component against real i18n + Zustand stores and
 * asserts on the user-visible English copy, so framing bugs (e.g. "Your
 * priority" shown to a spectator) are caught at the rendered-text level.
 */
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Phase, StackEntry, WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { usePriorityAttentionStore } from "../../../stores/priorityAttentionStore.ts";
import {
  buildGameState,
  buildStackEntry,
  targetSelectionWaitingForFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { TurnStatusLine } from "../TurnStatusLine.tsx";
import { OWN_PRIORITY_PAUSE_MS } from "../../../viewmodel/stateDisplay.ts";
import { resetPriorityPauseClock } from "../../../hooks/useRosePriorityLight.ts";

function createGameState(o: { active_player?: number; phase?: Phase; stack?: StackEntry[] } = {}) {
  return buildGameState({
    active_player: o.active_player ?? 0,
    phase: o.phase ?? "PreCombatMain",
    priority_player: o.active_player ?? 0,
    next_object_id: 100,
    stack: o.stack ?? [],
    turn_decision_controller: o.active_player ?? 0,
  });
}

const ONE_STACK_ENTRY = [buildStackEntry({ id: 50 })];
const initialVisualPreference = usePreferencesStore.getState().priorityAlertVisual;

function setup(opts: {
  seat: number;
  waitingFor: WaitingFor;
  state?: Parameters<typeof createGameState>[0];
  spectate?: boolean;
  names?: Map<number, string>;
}) {
  useGameStore.setState({
    gameMode: opts.spectate ? "spectate" : "online",
    gameState: createGameState(opts.state),
    waitingFor: opts.waitingFor,
  });
  useMultiplayerStore.setState({
    activePlayerId: opts.seat,
    isSpectator: opts.spectate ?? false,
    playerNames: opts.names ?? new Map([[1, "Sorin"]]),
  });
}

const MULLIGAN_FOR_REMOTE_PAIR: WaitingFor = {
  type: "MulliganDecision",
  data: {
    pending: [
      { player: 1, mulligan_count: 0, phase: { type: "Declare" } },
      { player: 2, mulligan_count: 0, phase: { type: "Declare" } },
    ],
    free_first_mulligan: false,
  },
};

const BOTTOM_FOR_REMOTE_PAIR: WaitingFor = {
  type: "OpeningHandBottomCards",
  data: {
    pending: [
      { player: 1, count: 2 },
      { player: 2, count: 1 },
    ],
    reason: { type: "TinyLeadersMultiCommander" },
  },
};

describe("TurnStatusLine", () => {
  beforeEach(() => {
    resetPriorityPauseClock();
    useGameStore.getState().reset();
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false, playerNames: new Map() });
    usePriorityAttentionStore.getState().publish({ cue: "none", chimeCount: 0 });
    usePreferencesStore.setState({ priorityAlertVisual: true });
  });
  afterEach(() => {
    cleanup();
    resetPriorityPauseClock();
    vi.useRealTimers();
    useGameStore.getState().reset();
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false, playerNames: new Map() });
    usePriorityAttentionStore.getState().publish({ cue: "none", chimeCount: 0 });
    usePreferencesStore.setState({ priorityAlertVisual: initialVisualPreference });
  });

  // The consent dialog is the prompt; calling it priority, or naming the
  // representative as who is awaited (CR 723.5), would both be wrong.
  it.each([
    ["the representative", { seat: 0 }, false],
    ["another seat", { seat: 1 }, false],
    ["a spectator", { seat: 0, spectate: true }, false],
    ["the client holding the answers", { seat: 1 }, true],
  ])("shows %s no status line for the consent prompt", (_who, viewer, answers) => {
    setup({
      ...viewer,
      waitingFor: { type: "ResolveAllConsent", data: { epoch: 1, representative: 0 } },
    });
    useGameStore.setState({
      legalActions: answers
        ? [{ type: "RespondResolveAllConsent", data: { epoch: 1, decision: { type: "Grant" } } }]
        : [],
    });
    render(<TurnStatusLine />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("announces the local player's own priority with the phase reason", () => {
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player: 0 } }, state: { active_player: 0 } });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Your priority");
    // The reason sentence lives in the GameplayTooltip, which now portals to
    // document.body (escaping the card/overlay stacking context), so assert it
    // on the tooltip element rather than as inline text of the status region.
    expect(screen.getByRole("tooltip", { hidden: true })).toHaveTextContent(
      "Your priority — main phase",
    );
    expect(region).toHaveAttribute("aria-live", "polite");
  });

  it("names the opponent's priority without calling it the viewer's", () => {
    setup({
      seat: 0,
      waitingFor: { type: "Priority", data: { player: 1 } },
      state: { active_player: 0, stack: ONE_STACK_ENTRY },
    });
    render(<TurnStatusLine />);
    expect(screen.getByRole("status")).toHaveTextContent("Sorin's priority");
    expect(screen.getByRole("tooltip", { hidden: true })).toHaveTextContent(
      "Sorin's priority — responding to the stack",
    );
  });

  it("names every remote seat in a shared mulligan and keeps the amber pill", () => {
    setup({
      seat: 0,
      waitingFor: MULLIGAN_FOR_REMOTE_PAIR,
      state: { active_player: 0 },
      names: new Map([[1, "Sorin"], [2, "Karn"]]),
    });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Sorin and Karn — Mulligan");
    expect(region).toHaveClass("border-amber-300/45");
    expect(region).not.toHaveTextContent("Your priority");
  });

  it("names every remote seat in a shared bottoming prompt", () => {
    setup({
      seat: 0,
      waitingFor: BOTTOM_FOR_REMOTE_PAIR,
      state: { active_player: 0 },
      names: new Map([[1, "Sorin"], [2, "Karn"]]),
    });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Sorin and Karn — Bottoming cards");
    expect(region).toHaveClass("border-amber-300/45");
  });

  it("names the other pending seats when the local player is also deciding", () => {
    setup({
      seat: 0,
      waitingFor: {
        type: "MulliganDecision",
        data: {
          pending: [
            { player: 0, mulligan_count: 0, phase: { type: "Declare" } },
            { player: 1, mulligan_count: 0, phase: { type: "Declare" } },
          ],
          free_first_mulligan: false,
        },
      },
      state: { active_player: 0 },
    });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Opening hands · also deciding: Sorin");
    expect(region).toHaveClass("border-amber-300/45");
  });

  it("compact: shows only a dot and the waited-on name, and still announces the sentence", () => {
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player: 1 } }, state: { active_player: 1 } });
    render(<TurnStatusLine compact />);
    // The sentence moves to screen-reader text; the visible name is hidden from
    // assistive tech so the live region does not read the name twice. (The
    // reason tooltip portals to document.body, outside the region.)
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Sorin's priority");
    expect(within(region).getByText("Sorin", { ignore: ".sr-only *" })).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("compact: names the local player as You on their own decision", () => {
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player: 0 } }, state: { active_player: 0 } });
    render(<TurnStatusLine compact />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Your priority");
    expect(within(region).getByText("You")).toHaveAttribute("aria-hidden", "true");
  });

  it("never frames the decision as the spectator's own", () => {
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player: 0 } }, spectate: true });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).not.toHaveTextContent("Your priority");
    expect(region).toHaveTextContent(/priority/);
  });

  it("renders nothing when no decision is pending", () => {
    setup({ seat: 0, waitingFor: { type: "GameOver", data: { winner: 0 } } });
    render(<TurnStatusLine />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("narrates a Physical Contest, which has no submitting seat", () => {
    setup({
      seat: 0,
      waitingFor: {
        type: "PhysicalContest",
        data: { contest: {}, source_id: 1 },
      } as unknown as WaitingFor,
    });
    render(<TurnStatusLine />);
    expect(screen.getByRole("status")).toHaveTextContent("Contest");
  });

  it("tracks pending attention, escalation, dismissal, and the visual preference", () => {
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player: 0 } } });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).not.toHaveClass("priority-attention-glow");

    act(() => usePriorityAttentionStore.getState().publish({ cue: "announced", chimeCount: 1 }));
    expect(region).toHaveClass("priority-attention-glow");
    expect(region).not.toHaveClass("priority-attention-glow-escalated");

    act(() => usePriorityAttentionStore.getState().publish({ cue: "reminded", chimeCount: 1 }));
    expect(region).toHaveClass("priority-attention-glow", "priority-attention-glow-escalated");

    act(() => usePreferencesStore.getState().setPriorityAlertVisual(false));
    expect(region).not.toHaveClass("priority-attention-glow");
    expect(region).not.toHaveClass("priority-attention-glow-escalated");

    act(() => usePreferencesStore.getState().setPriorityAlertVisual(true));
    expect(region).toHaveClass("priority-attention-glow", "priority-attention-glow-escalated");

    act(() => usePriorityAttentionStore.getState().publish({ cue: "none", chimeCount: 1 }));
    expect(region).not.toHaveClass("priority-attention-glow");
    expect(region).not.toHaveClass("priority-attention-glow-escalated");
  });

  it("outlines the local player's own decision, pulsing only while the Glow preference is on", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player: 0 } } });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Your priority");
    // An ordinary priority window is not a decision yet: its chrome waits for
    // the short pause, then holds for as long as the window lasts.
    expect(region).not.toHaveClass("priority-turn-border");

    act(() => {
      vi.advanceTimersByTime(OWN_PRIORITY_PAUSE_MS);
    });
    expect(region).toHaveClass("priority-turn-border", "priority-turn-border-pulse");

    act(() => usePreferencesStore.getState().setPriorityAlertVisual(false));
    expect(region).toHaveClass("priority-turn-border");
    expect(region).not.toHaveClass("priority-turn-border-pulse");

    act(() => usePreferencesStore.getState().setPriorityAlertVisual(true));
    act(() => usePriorityAttentionStore.getState().publish({ cue: "reminded", chimeCount: 1 }));
    expect(region).toHaveClass(
      "priority-turn-border",
      "priority-turn-border-pulse",
      "priority-attention-glow",
    );
  });

  it("names a non-priority decision instead of calling it priority", () => {
    setup({ seat: 0, waitingFor: targetSelectionWaitingForFactory.forPlayer(0).build() });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Choose targets");
    expect(region).not.toHaveTextContent("Your priority");
    expect(region).toHaveClass("priority-turn-border");
  });

  it.each([
    { player: 1, spectate: false },
    { player: 0, spectate: true },
  ])("never cues another player's decision or a spectator ($player, $spectate)", ({ player, spectate }) => {
    setup({ seat: 0, waitingFor: { type: "Priority", data: { player } }, spectate });
    usePriorityAttentionStore.getState().publish({ cue: "reminded", chimeCount: 1 });
    render(<TurnStatusLine />);
    const region = screen.getByRole("status");
    expect(region).not.toHaveTextContent("Your priority");
    expect(region).not.toHaveClass("priority-attention-glow");
    expect(region).not.toHaveClass("priority-attention-glow-escalated");
    expect(region).not.toHaveClass("priority-turn-border");
    expect(region).not.toHaveClass("priority-turn-border-pulse");
  });
});
