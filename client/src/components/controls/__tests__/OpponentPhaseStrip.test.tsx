/**
 * Version 2, "Icons only" (phase-multiplayer-mockup.html, `look==='seat'`,
 * `marker==='plain'`): the player whose turn it is gets a small copy of the
 * phase row on their board. The phase reading improvements apply to it.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { OpponentPhaseStrip } from "../PhaseStopBar.tsx";

describe("OpponentPhaseStrip", () => {
  beforeEach(() => {
    useGameStore.setState({
      gameState: buildGameState({
        phase: "DeclareAttackers",
        steps_started_this_turn: {
          Upkeep: 1,
          Draw: 1,
          PreCombatMain: 1,
          BeginCombat: 1,
          DeclareAttackers: 1,
        },
      }),
    });
    usePreferencesStore.setState({
      phaseStops: [],
      animationSpeedMultiplier: 1,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders all ten tiles and keeps a compact copy that names the step", () => {
    render(<OpponentPhaseStrip />);

    const full = screen.getByTestId("opponent-phase-strip-full");
    expect(within(full).getAllByRole("button")).toHaveLength(10);
    expect(full.querySelector('[data-phase-strip-current="true"]')).not.toBeNull();

    // Ten 20px tiles plus a named current tile cannot fit 250px, so the full
    // strip marks the step with the tick; the narrow form names it.
    const compact = screen.getByTestId("opponent-phase-strip-compact");
    expect(within(compact).getAllByRole("button")).toHaveLength(1);
    expect(compact).toHaveTextContent("Attackers");
    expect(compact.querySelector("[data-phase-static-tick]")).not.toBeNull();
  });

  it("shows all ten icons at 250px and the single icon below it", () => {
    render(<OpponentPhaseStrip />);

    const full = screen.getByTestId("opponent-phase-strip-full");
    expect(full).toHaveClass("hidden", "@min-[250px]:flex");

    const compact = screen.getByTestId("opponent-phase-strip-compact");
    expect(compact).toHaveClass("@min-[250px]:hidden");
  });

  it("applies the progress read to the strip", () => {
    usePreferencesStore.setState({
      phaseStops: [{ phase: "EndCombat", scope: "OwnTurn" }],
    });
    render(<OpponentPhaseStrip />);

    const full = screen.getByTestId("opponent-phase-strip-full");
    const upkeep = within(full).getByRole("button", {
      name: /Phase stop: Upkeep step\./,
    });
    expect(upkeep).toHaveAttribute("data-phase-done", "true");

    const blockers = within(full).getByRole("button", {
      name: /Phase stop: Declare blockers step\./,
    });
    expect(blockers).toHaveAttribute("data-phase-dimmed", "true");

    const endCombat = within(full).getByRole("button", {
      name: /Phase stop: End of combat step\./,
    });
    expect(endCombat).not.toHaveAttribute("data-phase-dimmed");
  });

  it("reads the same reported-step authority as the local row, not the phase index", () => {
    // The engine's tally has no blockers/combat-damage entry (CR 508.8 skipped
    // them) while the postcombat main is current: the strip must not fill them.
    useGameStore.setState({
      gameState: buildGameState({
        phase: "PostCombatMain",
        steps_started_this_turn: {
          Upkeep: 1,
          Draw: 1,
          PreCombatMain: 1,
          BeginCombat: 1,
          PostCombatMain: 1,
        },
      }),
    });
    render(<OpponentPhaseStrip />);

    const full = screen.getByTestId("opponent-phase-strip-full");
    const blockers = within(full).getByRole("button", {
      name: /Phase stop: Declare blockers step\./,
    });
    expect(blockers).not.toHaveAttribute("data-phase-done");
    expect(blockers).not.toHaveAttribute("data-phase-dimmed");

    const postCombat = within(full).getByRole("button", {
      name: /Phase stop: Second main phase\./,
    });
    expect(postCombat).toHaveAttribute("data-phase-strip-current", "true");
  });

  it("draws an amber tick on the current strip tile", () => {
    render(<OpponentPhaseStrip />);

    expect(screen.getByTestId("opponent-phase-strip-tick")).toBeInTheDocument();
  });

  it("renders the full strip alone when the board is known to be wide", () => {
    render(<OpponentPhaseStrip layout="full" />);

    const full = screen.getByTestId("opponent-phase-strip-full");
    expect(full).toHaveClass("flex");
    expect(full).not.toHaveClass("hidden");
    expect(screen.queryByTestId("opponent-phase-strip-compact")).toBeNull();
  });
});
