import { cleanup, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { CompactStrip } from "../CompactStrip.tsx";

describe("CompactStrip", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders the engine's unbounded life as a green ∞ and keeps a finite seat numeric", () => {
    // Only `life_magnitude` is seeded, so no `UnboundedBadge` can supply the title.
    useGameStore.setState({
      gameState: buildGameState({ derived: { life_magnitude: { 1: "Unbounded" } } }),
    });

    const { getByTestId } = render(
      <>
        <CompactStrip playerId={0} />
        <CompactStrip playerId={1} />
      </>,
    );

    const readout = within(getByTestId("compact-strip-1")).getByText("∞");
    expect(readout).toHaveAttribute("title", "Unbounded life (∞)");
    expect(readout).toHaveAttribute("aria-label", "Unbounded life (∞)");
    expect(readout).toHaveClass("text-green-400");
    const finite = within(getByTestId("compact-strip-0")).getByText("20");
    expect(finite).not.toHaveAttribute("title");
  });

  it("renders the life bar and the surplus in the readout's name above the starting total", () => {
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([
          { id: 0, life: 25 },
          { id: 1, life: 20 },
        ]),
        derived: { starting_life: { "0": 20, "1": 20 } },
      }),
    });

    const { getByTestId } = render(<CompactStrip playerId={0} />);
    const strip = getByTestId("compact-strip-0");

    expect(strip.querySelector("[data-life-bar]")).not.toBeNull();
    expect(within(strip).getByText("25")).toHaveAttribute(
      "aria-label",
      "25 life, 5 above the starting total",
    );
  });
});
