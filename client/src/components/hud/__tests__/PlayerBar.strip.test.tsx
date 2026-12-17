/**
 * The status strip above the slim bar: it is up only while the seat has mana
 * or a badge to show, comes up at once, goes down after a short grace, and
 * takes no room from the bar's own row.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { PlayerHud } from "../PlayerHud.tsx";

const strip = () => document.querySelector<HTMLElement>("[data-hud-bar-trailing]");

function seat(speed: number) {
  const gameState = buildGameState();
  gameState.players[0].speed = speed;
  useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
  useGameStore.setState({ gameState, waitingFor: gameState.waiting_for, gameMode: null });
  return gameState;
}

describe("the status strip above the slim bar", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    useMultiplayerStore.setState({ playerLatencies: {} });
    vi.useRealTimers();
  });

  it("keeps the latency explanation available to a mouse with the strip down and up", () => {
    const gameState = seat(0);
    useMultiplayerStore.setState({ playerLatencies: { 0: 0 } });
    render(<PlayerHud />);
    const readout = () => screen.getByTitle(/Round-trip latency to the host/);
    expect(readout().parentElement).toHaveClass("pointer-events-none", "pointer-fine:pointer-events-auto");
    gameState.players[0].speed = 3;
    act(() => useGameStore.setState({ gameState: { ...gameState } }));
    expect(strip()).toContainElement(readout());
    // An input gate above (reconnecting) switches the strip off with the bar.
    expect(strip()?.style.pointerEvents).toBe("var(--tap-through-events, auto)");
  });

  it("stays down, hidden from the accessibility tree, while there is nothing to show", () => {
    seat(0);
    render(<PlayerHud />);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(strip()).toHaveAttribute("data-open", "false");
    expect(strip()).toHaveAttribute("aria-hidden", "true");
    expect(strip()?.style.pointerEvents).toBe("none");
  });

  it("comes up for the match score alone, a badge with no text or icon of its own", () => {
    const gameState = seat(0);
    gameState.match_score = { p0_wins: 1, p1_wins: 0, draws: 0 };
    gameState.match_config = { match_type: "Bo3" };
    useGameStore.setState({ gameState });
    render(<PlayerHud />);
    expect(strip()).toHaveAttribute("data-open", "true");
    expect(screen.getByLabelText(/1/, { selector: "[aria-label]" })).toBeTruthy();
  });

  it("comes up at once for a badge, and its badge is reachable", () => {
    seat(3);
    render(<PlayerHud />);
    expect(strip()).toHaveAttribute("data-open", "true");
    expect(strip()).not.toHaveAttribute("aria-hidden", "true");
    expect(strip()).toHaveAttribute("data-drawn", "true");
    expect(screen.getByLabelText("Speed 3")).toBeInTheDocument();
  });

  it("draws no empty pill during the grace, and leaves the tree only after the slide", () => {
    const gameState = seat(3);
    render(<PlayerHud />);
    expect(strip()).toHaveAttribute("data-open", "true");

    gameState.players[0].speed = 0;
    act(() => useGameStore.setState({ gameState: { ...gameState } }));
    // The content is gone: the strip stops being open at once, so it cannot
    // sit on screen as an empty bordered box, but it is held, not drawn out.
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(strip()).toHaveAttribute("data-open", "false");
    expect(strip()).toHaveAttribute("data-held", "true");
    expect(strip()).toHaveAttribute("data-drawn", "true");
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(strip()).toHaveAttribute("data-held", "false");
    // Once the slide has finished it is out of the tree for good.
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(strip()).toHaveAttribute("data-drawn", "false");
  });

  it("comes straight back when the pool refills inside the grace", () => {
    const gameState = seat(3);
    render(<PlayerHud />);
    gameState.players[0].speed = 0;
    act(() => useGameStore.setState({ gameState: { ...gameState } }));
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(strip()).toHaveAttribute("data-open", "false");
    gameState.players[0].speed = 2;
    act(() => useGameStore.setState({ gameState: { ...gameState } }));
    expect(strip()).toHaveAttribute("data-open", "true");
    // And the pending hide never fires.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(strip()).toHaveAttribute("data-open", "true");
    expect(strip()).toHaveAttribute("data-drawn", "true");
  });

  it("counts spendable mana by color even across restrictions and grants", () => {
    const gameState = seat(0);
    gameState.players[0].mana_pool.mana = [
      { color: "Green", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
      { color: "Blue", source_id: 1, pip_id: 2, snow: false, restrictions: [] },
      { color: "Green", source_id: 2, pip_id: 3, snow: false, restrictions: ["OnlyForSpell"] },
      { color: "Green", source_id: 3, pip_id: 4, snow: false, restrictions: [], grants: ["CantBeCountered"] },
      { color: "Blue", source_id: 4, pip_id: 5, snow: false, restrictions: ["ConvokePayment"] },
    ];
    act(() => useGameStore.setState({ gameState: { ...gameState } }));
    render(<PlayerHud />);
    expect(strip()).toHaveAttribute("data-open", "true");
    const counts = strip()?.querySelectorAll("[data-mana-count]");
    expect(counts).toHaveLength(2);
    expect(screen.getByLabelText("Blue mana: 1")).toHaveTextContent(/^1$/);
    const green = screen.getByLabelText("Green mana: 3");
    expect(green).toHaveTextContent(/^3$/);
    expect(strip()?.querySelector("[data-mana-pool-summary] img")).toBeNull();
    fireEvent.pointerMove(green, { pointerType: "mouse" });
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("1 × Spend only to cast spells");
    expect(tip).toHaveTextContent("1 × Spend on this spell to make it uncounterable");
    expect(strip()?.querySelector("[data-plate-badges]")?.children).toHaveLength(0);
  });

  it("is not part of the bar's own row, so it cannot widen it", () => {
    seat(3);
    render(<PlayerHud />);
    const row = document.querySelector("[data-hud-bar-content]");
    expect(row).not.toBeNull();
    expect(row?.contains(strip())).toBe(false);
  });

  it("is not drawn while the bar is collapsed, and is back up with its badge when the bar widens", () => {
    seat(3);
    render(<PlayerHud />);
    expect(strip()).toHaveAttribute("data-open", "true");
    // A row wider than its box walks the bar down to its collapsed arrangement,
    // where the badges live in the details popover instead.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(document.querySelector("[data-player-bar-layout]")).toHaveAttribute("data-player-bar-layout", "collapsed");
    expect(strip()).toBeNull();
    // Room comes back: the bar widens, and the strip is back up with its badge
    // rather than an empty box.
    vi.restoreAllMocks();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(document.querySelector("[data-player-bar-layout]")).toHaveAttribute("data-player-bar-layout", "full");
    expect(strip()).toHaveAttribute("data-open", "true");
    expect(screen.getByLabelText("Speed 3")).toBeInTheDocument();
  });

  it("keeps detailed count chips in the collapsed popover", () => {
    const gameState = seat(0);
    gameState.players[0].mana_pool.mana = [
      { color: "Green", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
    ];
    act(() => useGameStore.setState({ gameState: { ...gameState } }));
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(1000);
    render(<PlayerHud />);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(document.querySelector("[data-player-bar-layout]")).toHaveAttribute("data-player-bar-layout", "collapsed");
    fireEvent.click(screen.getByRole("button", { name: "Show more bar details" }));
    const pool = document.querySelector("[data-mana-pool-summary]");
    expect(pool).not.toBeNull();
    expect(pool).toHaveTextContent(/^1$/);
    expect(pool?.querySelector("[data-mana-count]")).toBeNull();
    vi.restoreAllMocks();
  });
});
