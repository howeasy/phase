/**
 * The row's overflow trigger must keep Enter and Space: the table's
 * shortcuts would otherwise pass priority or toggle auto-pass, and cancel the
 * key before the button could open its menu.
 */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchAction } from "../../../game/dispatch.ts";
import { useKeyboardShortcuts } from "../../../hooks/useKeyboardShortcuts.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { PlayerHud } from "../PlayerHud.tsx";

vi.mock("../../../game/dispatch.ts", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  dispatchAction: vi.fn(),
}));

function Table() {
  useKeyboardShortcuts();
  return <PlayerHud />;
}

describe("PlayerBar overflow trigger and the table's shortcuts", () => {
  beforeEach(() => {
    // A row wider than its box walks the bar down to its collapsed arrangement,
    // where the trigger is mounted.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
    const gameState = buildGameState();
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    useGameStore.setState({ gameState, waitingFor: gameState.waiting_for, gameMode: null });
  });

  afterEach(() => {
    cleanup();
    vi.mocked(dispatchAction).mockClear();
    vi.restoreAllMocks();
  });

  it("passes priority on Space pressed on the page itself", () => {
    render(<Table />);
    fireEvent.keyDown(document.body, { key: " " });
    expect(dispatchAction).toHaveBeenCalledWith({ type: "PassPriority" });
  });

});

describe("PlayerBar badges on the tightest rung", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // CR 707.9: a copy choice can name a player's Aura, and this badge is the only way to it.
  it.each([
    ["keeps an Aura the engine offers in the row", [946], ""],
    ["folds an Aura that is not offered behind +N", [], "none"],
  ])("%s", (_, offered, display) => {
    // Five badges, so the bar walks its caps down to none: only the pinned poison and the offered Aura may stay.
    const base = buildGameState();
    const gameState = buildGameState({
      monarch: 0, initiative: 0, city_blessing: [0], derived: { auras_attached_to_player: { "0": [946] } },
      players: base.players.map((player) => (player.id === 0 ? { ...player, poison_counters: 3 } : player)),
    });
    const waitingFor = { type: "CopyTargetChoice" as const, data: { player: 0, source_id: 945, valid_targets: offered } };
    useGameStore.setState({ gameState, waitingFor, gameMode: null });
    const { container } = render(<PlayerHud />);
    const aura = container.querySelector('[data-plate-badges] button[aria-label*="enchantment"]')!;
    expect(aura.parentElement!.style.display).toBe(display);
    expect(container.querySelector('[data-testid="bar-more-badges"]')).toHaveTextContent(display ? "+4" : "+3");
  });
});
