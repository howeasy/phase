import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import {
  buildCommanderGameObject,
  buildObjectMap,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildCommanderFormatConfig,
  buildFormatConfig,
  buildGameState,
  buildPlayer,
} from "../../../test/factories/gameStateFactory.ts";
import { PlayerArea } from "../PlayerArea.tsx";

vi.mock("../../../hooks/useCardImage", () => ({
  useCardImage: () => ({ src: null, isLoading: false }),
}));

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
    usePreferencesStore.setState({ cardSize: "medium" });
    cleanup();
  });

  it.each(["small", "medium", "large"] as const)("keeps a focused board neutral at %s without changing owner or split scales", (cardSize) => {
    // The preference scales the middle band in CSS. If that scale reached the
    // opponent area, a larger setting would eat the creature lane and make the
    // opponent's creatures smaller (the 4K Large-below-Medium inversion).
    usePreferencesStore.setState({ cardSize });
    const focused = render(<PlayerArea playerId={1} mode="focused" />);
    const opponent = focused.container.querySelector<HTMLElement>('[data-testid="player-area-1"]');
    expect(opponent?.style.getPropertyValue("--card-size-scale")).toBe("1");
    focused.unmount();
    cleanup();

    const own = render(<PlayerArea playerId={0} mode="full" />);
    const ownArea = own.container.querySelector<HTMLElement>('[data-testid="player-area-0"]');
    expect(ownArea?.style.getPropertyValue("--card-size-scale")).toBe("");
    own.unmount();
    const split = render(<PlayerArea playerId={1} mode="focused" splitOverview />);
    expect(split.container.querySelector<HTMLElement>('[data-testid="player-area-1"]')
      ?.style.getPropertyValue("--card-size-scale")).toBe("");
  });

  it("lights the active seat's board with its seat colour and dims the idle board", () => {
    const active = render(<PlayerArea playerId={0} mode="full" />);
    const activeBoard = active.container.querySelector<HTMLElement>('[data-testid="player-area-0"]');
    expect(activeBoard).toHaveAttribute("data-turn-active", "true");
    active.unmount();

    cleanup();
    const idle = render(<PlayerArea playerId={1} mode="focused" />);
    const idleBoard = idle.container.querySelector<HTMLElement>('[data-testid="player-area-1"]');
    expect(idleBoard).not.toHaveAttribute("data-turn-active");
    expect(idleBoard?.className).toContain("opacity-[0.82]");
  });

  it("renders an opponent commander as a command-zone card", () => {
    const { container } = render(<PlayerArea playerId={1} mode="focused" />);

    expect(
      container.querySelector('button[title="Commander: Opponent Commander"]'),
    ).toBeInTheDocument();
  });

  it("keeps the command dock in the middle row by default", () => {
    const { container } = render(<PlayerArea playerId={1} mode="full" />);

    expect(container.querySelector('[data-command-dock]')).not.toBeNull();
  });

  it("empties the middle-row command cell when the dock lives in the corner", () => {
    // Layout B renders the local command dock in the action-rail column; the
    // middle row keeps its three cells and Flex Layout order, with no content.
    const { container } = render(<PlayerArea playerId={1} mode="full" commandZoneInCorner />);

    expect(container.querySelector('[data-command-dock]')).toBeNull();
    expect(container.querySelector('[data-debug-label="Command"]')).not.toBeNull();
  });

  it("reserves a commander, then the wider controls, only on intersecting owner bands", () => {
    const { container } = render(
      <div data-corner-column="">
        <div data-flex-zone="actionRail">
          <div data-command-dock="player" />
          <div data-corner-controls="" />
        </div>
        <PlayerArea playerId={1} mode="full" commandZoneInCorner />
      </div>,
    );
    const middle = container.querySelector<HTMLElement>("[data-middle-band]")!;
    const board = middle.parentElement!;
    const creatures = middle.previousElementSibling!;
    vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 460, 1920, 390));
    vi.spyOn(creatures, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 460, 1920, 200));
    vi.spyOn(middle, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 700, 1920, 120));
    const rail = container.querySelector('[data-flex-zone="actionRail"]')!;
    const controls = vi.spyOn(rail.lastElementChild!, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(1604, 840, 300, 148));
    vi.spyOn(rail.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(1800, 690, 104, 146));
    window.dispatchEvent(new Event("resize"));
    expect(middle.style.getPropertyValue("--occupied-corner")).toBe("120px");
    expect(creatures).not.toHaveAttribute("data-corner-overlap");

    controls.mockReturnValue(new DOMRect(1454, 790, 450, 198));
    window.dispatchEvent(new Event("resize"));
    expect(middle.style.getPropertyValue("--occupied-corner")).toBe("466px");
    expect(creatures).not.toHaveAttribute("data-corner-overlap");

    // Inside the rail wrapper, but exactly between its painted children.
    vi.mocked(middle.getBoundingClientRect).mockReturnValue(new DOMRect(0, 836, 1920, 4));
    controls.mockReturnValue(new DOMRect(1454, 840, 450, 148));
    window.dispatchEvent(new Event("resize"));
    expect(middle).not.toHaveAttribute("data-corner-overlap");
    expect(middle.style.getPropertyValue("--occupied-corner")).toBe("0px");

    // A dragged control leaves the longer interval on the right. Neither
    // the full rail nor the log outside the board is a trailing reserve.
    controls.mockReturnValue(new DOMRect(100, 830, 300, 100));
    window.dispatchEvent(new Event("resize"));
    expect(middle.style.getPropertyValue("--occupied-left")).toBe("400px");
    expect(middle.style.getPropertyValue("--occupied-corner")).toBe("0px");
  });

  it("centres the local plate on the hand by half the piles-minus-corner reserve", () => {
    const { container } = render(
      <PlayerArea playerId={1} mode="full" hud={<div data-testid="hud-stub" />} />,
    );

    const anchor = container.querySelector("[data-player-hud-anchor]");
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute("style")).toContain(
      "calc(max(calc((var(--hand-piles-reserve, 0px) - var(--corner-hand-reserve, 0px)) / 2), min(0px, calc(14rem - 50vw + var(--game-log-width, 0px) / 2))))",
    );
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

  it("clips a split pane to its seat edge but leaves the focused role overflowing (R186)", () => {
    const split = render(<PlayerArea playerId={1} mode="focused" splitOverview />);
    expect(
      split.container.querySelector<HTMLElement>('[data-testid="player-area-1"]')?.className,
    ).toContain("overflow-hidden");
    cleanup();

    const focused = render(<PlayerArea playerId={1} mode="focused" />);
    expect(
      focused.container.querySelector<HTMLElement>('[data-testid="player-area-1"]')?.className,
    ).toContain("overflow-visible");
  });
});
