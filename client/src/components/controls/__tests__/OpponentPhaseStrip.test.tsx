/**
 * The slim bar's phase tiles (replaces the deleted opponent-only strip): all
 * ten step tiles, grouped 3/5/2 as the old stacked row was, sharing the same
 * stop and progress authority.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { PhaseBarTiles, PhaseCurrentTile } from "../PhaseStopBar.tsx";

describe("PhaseBarTiles", () => {
  beforeEach(() => {
    useGameStore.setState({
      gameState: buildGameState({ phase: "DeclareAttackers" }),
      waitingFor: null,
    });
    usePreferencesStore.setState({ phaseStops: [], animationSpeedMultiplier: 1 });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders all ten tiles in step order with the current one named", () => {
    render(<PhaseBarTiles />);

    const tiles = screen.getByTestId("bar-phase-tiles");
    expect(within(tiles).getAllByRole("button", { name: /^Phase stop:/ })).toHaveLength(10);

    const current = within(tiles).getByRole("button", { name: /Declare attackers step/ });
    expect(current).toHaveAttribute("data-phase-current", "true");
    expect(current).toHaveTextContent("Attackers");
    expect(current).toHaveClass("h-7");

    const idle = within(tiles).getByRole("button", { name: /Beginning of combat step/ });
    expect(idle).not.toHaveAttribute("data-phase-current");
    expect(idle).toHaveClass("h-7", "w-7");
  });

  it("keeps the three group breaks between the ten tiles", () => {
    render(<PhaseBarTiles />);

    const tiles = screen.getByTestId("bar-phase-tiles");
    const spacers = Array.from(tiles.children).filter(
      (child) => child.tagName === "SPAN",
    );
    expect(spacers).toHaveLength(2);
    for (const spacer of spacers) expect(spacer).toHaveClass("w-[5px]");
  });

  it("keeps the stop control on the single narrow tile", () => {
    usePreferencesStore.setState({
      phaseStops: [{ phase: "DeclareAttackers", scope: "OwnTurn" }],
    });

    render(<PhaseCurrentTile phase="DeclareAttackers" />);

    const tile = screen.getByRole("button", { name: /Declare attackers step/ });
    expect(tile).toHaveAttribute("data-phase-stop", "OwnTurn");
    expect(tile.querySelector("[data-phase-stop-bar]")).not.toBeNull();
  });
});
