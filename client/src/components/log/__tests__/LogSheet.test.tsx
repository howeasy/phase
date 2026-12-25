import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameState, buildPriorityWaitingFor } from "../../../test/factories/gameStateFactory.ts";
import { GameMenu } from "../../chrome/GameMenu.tsx";
import { GameLogPanel } from "../GameLogPanel.tsx";
import { PeekRestoreTab } from "../../modal/DialogHost.tsx";

vi.mock("../../../hooks/useCardDataMeta.ts", () => ({
  useCardDataMeta: () => null,
}));

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

function ask(waitingFor: WaitingFor) {
  act(() => useGameStore.setState({ gameState: buildGameState({ waiting_for: waitingFor }), waitingFor }));
}

function openSheet() {
  render(<GameLogPanel />);
  act(() => useUiStore.setState({ logPanelOpen: true }));
}

const isOpen = () => useUiStore.getState().logPanelOpen;
const shade = () => document.querySelector<HTMLElement>("[data-log-sheet-shade]")!;

function rect(left: number, top: number, right: number, bottom: number) {
  return { left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON: () => ({}) };
}

function setScrollMetrics(
  element: HTMLElement,
  { clientHeight, scrollHeight, scrollTop }: { clientHeight: number; scrollHeight: number; scrollTop: number },
) {
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: clientHeight },
    scrollHeight: { configurable: true, value: scrollHeight },
  });
  element.scrollTop = scrollTop;
}

// jsdom has no layout: answer the one query the sheet asks from the set width.
function answerStackedQuery() {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: query === "(width < 64rem)" && window.innerWidth < 1024,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

describe("the game log sheet on a phone", () => {
  const width = window.innerWidth;

  beforeEach(() => {
    setViewportWidth(390);
    answerStackedQuery();
    useGameStore.getState().reset();
    useGameStore.setState({ logHistory: [] });
    ask(buildPriorityWaitingFor());
    usePreferencesStore.setState({ logPanelLastChoice: "open" });
    useUiStore.setState({ logPanelOpen: false, pendingAbilityChoice: null });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setViewportWidth(width);
    useGameStore.getState().reset();
    useUiStore.setState({ logPanelOpen: false, pendingAbilityChoice: null });
  });

  it("keeps the side panel in a wide window, however short", () => {
    const height = window.innerHeight;
    setViewportWidth(1440);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 490 });

    openSheet();

    expect(screen.getByRole("region", { name: "Game log panel" })).not.toBeNull();
    expect(document.querySelector("[data-log-sheet]")).toBeNull();
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
  });

  it("lies over the board and closes on a tap outside it", () => {
    openSheet();

    expect(screen.getByRole("region", { name: "Game log panel" }).closest("[data-log-sheet]")).not.toBeNull();
    fireEvent.click(shade());

    expect(isOpen()).toBe(false);
  });

  it("offers no jump to rows that arrived while it was closed", () => {
    openSheet();
    act(() => useUiStore.setState({ logPanelOpen: false }));
    act(() => useGameStore.setState({
      logHistory: [{
        seq: 1,
        turn: 1,
        phase: "PreCombatMain",
        category: "Stack",
        segments: [{ type: "Text", value: "A later event" }],
        presentation: { importance: "Essential", tone: "Informational", boundary: "None", visibility: "Public" },
      }],
    }));
    act(() => useUiStore.setState({ logPanelOpen: true }));

    expect(screen.getByText("A later event")).not.toBeNull();
    expect(document.querySelector("[data-log-jump]")).toBeNull();
  });

  it("marks the menu button while Details is shown", () => {
    openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Log options" }));

    fireEvent.click(screen.getByRole("button", { name: "Details" }));

    expect(screen.getByRole("button", { name: "Log options" }).querySelector("[data-log-dot]")).not.toBeNull();
  });

  it("opens its menu downwards and stops it at the sheet's foot", () => {
    openSheet();
    const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 390, width: 390, height: bottom - top, x: 0, y: top, toJSON: () => ({}) });
    const trigger = screen.getByRole("button", { name: "Log options" });
    vi.spyOn(document.querySelector("[data-log-sheet]")!, "getBoundingClientRect").mockReturnValue(box(264, 686));
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(box(280, 324));

    fireEvent.click(trigger);

    const menu = document.querySelector<HTMLElement>("[data-popover-menu]")!;
    expect(menu.style.top).toBe("328px");
    expect(menu.style.maxHeight).toBe("350px");
  });

  it("takes one Escape for the search and the next for itself", () => {
    openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Search game log" }));

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(isOpen()).toBe(true);

    fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    expect(isOpen()).toBe(true);

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(isOpen()).toBe(false);
  });

  it("gives way to each new prompt for this player, and stays once reopened", () => {
    const attack = (player: number, attackers: number[]) =>
      ({ type: "DeclareAttackers", data: { player, valid_attacker_ids: attackers, valid_attack_targets: [] } }) as unknown as WaitingFor;
    const reopen = () => act(() => useUiStore.setState({ logPanelOpen: true }));
    openSheet();

    ask(attack(0, []));
    expect(isOpen()).toBe(false);
    expect(usePreferencesStore.getState().logPanelLastChoice).toBe("open");

    reopen();
    expect(isOpen()).toBe(true);
    // The same prompt sent again, as after a resync, leaves it open.
    ask(attack(0, []));
    expect(isOpen()).toBe(true);

    ask(attack(0, [1]));
    expect(isOpen()).toBe(false);

    reopen();
    fireEvent.click(shade());
    expect(isOpen()).toBe(false);
  });

  it("opens when the game ends, as the docked log does", () => {
    render(<GameLogPanel />);

    ask({ type: "GameOver", data: { winner: 0 } } as unknown as WaitingFor);

    expect(isOpen()).toBe(true);
  });

  it("closes from its X and remembers that", () => {
    openSheet();

    fireEvent.click(screen.getByRole("button", { name: "Close game log" }));

    expect(isOpen()).toBe(false);
    expect(usePreferencesStore.getState().logPanelLastChoice).toBe("closed");
  });

  it("stays open while another player is asked", () => {
    openSheet();

    ask({ type: "DeclareAttackers", data: { player: 1, valid_attacker_ids: [], valid_attack_targets: [] } } as unknown as WaitingFor);

    expect(isOpen()).toBe(true);
  });

  it("leaves the game menu free of the shade and stops the panel below it", () => {
    const height = window.innerHeight;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 200 });
    render(
      <>
        <div data-corner-controls="" />
        <div data-game-menu-anchor="" />
        <GameLogPanel />
      </>,
    );
    vi.spyOn(document.querySelector("[data-corner-controls]")!, "getBoundingClientRect")
      .mockReturnValue(rect(640, 20, 800, 190));
    vi.spyOn(document.querySelector("[data-game-menu-anchor]")!, "getBoundingClientRect")
      .mockReturnValue(rect(20, 30, 110, 100));
    act(() => useUiStore.setState({ logPanelOpen: true }));

    expect(shade().style.clipPath).toContain("20px 30px");
    expect(shade().style.clipPath).toContain("110px 100px");
    const wrapper = shade().nextElementSibling as HTMLElement;
    const panelTop = 200 - parseFloat(wrapper.style.bottom) - parseFloat(wrapper.style.height);
    expect(panelTop).toBeGreaterThanOrEqual(100 + 8);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
  });

  it("keeps the sheet and its close button in view when the action buttons start at the top", () => {
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 320 });
    render(
      <>
        <div data-corner-controls="" />
        <div data-game-menu-anchor="" />
        <GameLogPanel />
      </>,
    );
    const actions = rect(190, 4, 800, 296);
    const menu = rect(20, 30, 110, 120);
    vi.spyOn(document.querySelector("[data-corner-controls]")!, "getBoundingClientRect")
      .mockReturnValue(actions);
    vi.spyOn(document.querySelector("[data-game-menu-anchor]")!, "getBoundingClientRect")
      .mockReturnValue(menu);
    act(() => useUiStore.setState({ logPanelOpen: true }));
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewportHeight });
    setViewportWidth(viewportWidth);

    const wrapper = shade().nextElementSibling as HTMLElement;
    const height = parseFloat(wrapper.style.height);
    const top = 320 - parseFloat(wrapper.style.bottom) - height;
    expect(height).toBeGreaterThanOrEqual(64);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeGreaterThanOrEqual(menu.bottom + 8);
    expect(top + height).toBeLessThanOrEqual(320);
    expect(screen.getByRole("button", { name: "Close game log" })).not.toBeNull();
  });

  it("keeps a sheet when the game menu's foot is below the action buttons' top", () => {
    const viewportHeight = window.innerHeight;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 375 });
    render(
      <>
        <div data-corner-controls="" />
        <div data-game-menu-anchor="" />
        <GameLogPanel />
      </>,
    );
    vi.spyOn(document.querySelector("[data-corner-controls]")!, "getBoundingClientRect")
      .mockReturnValue(rect(197, 119, 797, 365));
    vi.spyOn(document.querySelector("[data-game-menu-anchor]")!, "getBoundingClientRect")
      .mockReturnValue(rect(20, 30, 110, 120));
    act(() => useUiStore.setState({ logPanelOpen: true }));

    const wrapper = shade().nextElementSibling as HTMLElement;
    const height = parseFloat(wrapper.style.height);
    expect(height).toBeGreaterThanOrEqual(64);
    expect(375 - parseFloat(wrapper.style.bottom) - height).toBeGreaterThanOrEqual(120 + 8);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewportHeight });
  });

  it("ends left of an Undo button that reaches out of the buttons' column", () => {
    const viewportHeight = window.innerHeight;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 375 });
    render(
      <>
        <div data-corner-controls="" />
        <button type="button" data-undo-button="" />
        <GameLogPanel />
      </>,
    );
    vi.spyOn(document.querySelector("[data-corner-controls]")!, "getBoundingClientRect")
      .mockReturnValue(rect(520, 209, 806, 371));
    vi.spyOn(document.querySelector("[data-undo-button]")!, "getBoundingClientRect")
      .mockReturnValue(rect(480, 300, 528, 330));
    act(() => useUiStore.setState({ logPanelOpen: true }));

    const wrapper = shade().nextElementSibling as HTMLElement;
    expect(812 - parseFloat(wrapper.style.right)).toBe(480 - 8);
    expect(shade().style.clipPath).toContain("480px 300px");
    expect(shade().style.clipPath).toContain("806px 330px");
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewportHeight });
  });

  it("leaves the connection-lost banner's action outside the shade", () => {
    const viewportHeight = window.innerHeight;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 375 });
    render(
      <>
        <div data-corner-controls="" />
        <div data-game-menu-anchor="" />
        <button type="button" data-connection-banner-button="" />
        <GameLogPanel />
      </>,
    );
    vi.spyOn(document.querySelector("[data-corner-controls]")!, "getBoundingClientRect")
      .mockReturnValue(rect(520, 209, 806, 371));
    vi.spyOn(document.querySelector("[data-game-menu-anchor]")!, "getBoundingClientRect")
      .mockReturnValue(rect(20, 30, 110, 100));
    vi.spyOn(document.querySelector("[data-connection-banner-button]")!, "getBoundingClientRect")
      .mockReturnValue(rect(520, 8, 650, 40));
    act(() => useUiStore.setState({ logPanelOpen: true }));

    expect(shade().style.clipPath).toContain("520px 8px");
    expect(shade().style.clipPath).toContain("650px 40px");
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewportHeight });
  });

  it("opens the shade over the free controls only, not between them", () => {
    const viewportHeight = window.innerHeight;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 375 });
    render(
      <>
        <div data-corner-controls="" />
        <div data-game-menu-anchor="" />
        <button type="button" data-undo-button="" />
        <button type="button" data-connection-banner-button="" />
        <GameLogPanel />
      </>,
    );
    const boxes: [string, number, number, number, number][] = [
      ["[data-corner-controls]", 520, 209, 806, 371],
      ["[data-game-menu-anchor]", 20, 30, 110, 100],
      ["[data-undo-button]", 480, 300, 528, 330],
      ["[data-connection-banner-button]", 520, 8, 650, 40],
    ];
    for (const [selector, ...box] of boxes) {
      vi.spyOn(document.querySelector(selector)!, "getBoundingClientRect").mockReturnValue(rect(...box));
    }
    act(() => useUiStore.setState({ logPanelOpen: true }));

    // The polygon's corners, with the viewport's own size for 100%.
    const points = shade().style.clipPath
      .slice("polygon(evenodd, ".length, -1)
      .split(", ")
      .map((point) => point.split(" ").map((value, axis) =>
        value === "100%" ? [812, 375][axis]! : parseFloat(value)));
    // Even-odd, as the browser fills it: is the point covered by the shade?
    const shaded = (x: number, y: number) => points.reduce((inside, [ax, ay], index) => {
      const [bx, by] = points[(index + 1) % points.length]!;
      const crosses = (ay! > y) !== (by! > y) && x < ax! + ((y - ay!) / (by! - ay!)) * (bx! - ax!);
      return crosses ? !inside : inside;
    }, false);
    for (const [, left, top, right, bottom] of boxes) {
      expect(shaded((left + right) / 2, (top + bottom) / 2)).toBe(false);
    }
    const open: string[] = [];
    for (let x = 1.5; x < 812; x += 4) {
      for (let y = 1.5; y < 375; y += 4) {
        const free = boxes.some(([, left, top, right, bottom]) => x > left && x < right && y > top && y < bottom);
        if (!free && !shaded(x, y)) open.push(`${x},${y}`);
      }
    }
    expect(open).toEqual([]);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewportHeight });
  });

  it("keeps the Restore square at the sheet when the sheet moves without resizing", async () => {
    setViewportWidth(390);
    let sheetTop = 400;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.matches("[data-log-actions]")) return rect(300, 402, 380, 442);
      if (this.matches("[data-log-header], [data-game-log-panel]")) return rect(0, 400, 390, 700);
      if (this.firstElementChild?.matches("[data-log-sheet]")) return rect(0, sheetTop, 390, 700);
      return rect(0, 0, 0, 0);
    });
    act(() => useUiStore.setState({ logPanelOpen: false }));
    render(<GameLogPanel />);
    act(() => useUiStore.setState({ logPanelOpen: true }));
    // jsdom computes no padding of its own.
    document.querySelector<HTMLElement>("[data-log-header]")!.style.paddingLeft = "8px";
    document.querySelector<HTMLElement>("[data-game-log-panel]")!.style.paddingBottom = "0px";
    const host = render(<PeekRestoreTab direction="bottom" onClick={() => {}} />);
    const square = () => host.container.querySelector("button")!;
    expect(square().style.top).toBe("422px");

    sheetTop = 340;
    await act(async () => {
      (document.querySelector("[data-log-sheet]")!.parentElement as HTMLElement).style.bottom = "60px";
    });

    expect(square().style.top).toBe("362px");
  });

  it("reacts when Undo first appears beside an open sheet", async () => {
    const viewportHeight = window.innerHeight;
    setViewportWidth(812);
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 375 });
    render(
      <>
        <div data-corner-controls="" />
        <div data-game-menu-anchor="" />
        <div data-undo-host="" />
        <GameLogPanel />
      </>,
    );
    vi.spyOn(document.querySelector("[data-corner-controls]")!, "getBoundingClientRect")
      .mockReturnValue(rect(520, 209, 806, 371));
    vi.spyOn(document.querySelector("[data-game-menu-anchor]")!, "getBoundingClientRect")
      .mockReturnValue(rect(20, 30, 110, 100));
    act(() => useUiStore.setState({ logPanelOpen: true }));
    const edge = () => 812 - parseFloat((shade().nextElementSibling as HTMLElement).style.right);
    expect(edge()).toBe(520 - 8);

    const host = document.querySelector("[data-undo-host]")!;
    const undo = document.createElement("button");
    undo.type = "button";
    undo.setAttribute("data-undo-button", "");
    vi.spyOn(undo, "getBoundingClientRect").mockReturnValue(rect(480, 300, 528, 330));
    await act(async () => {
      host.appendChild(undo);
    });

    await waitFor(() => expect(edge()).toBe(480 - 8));
    expect(shade().style.clipPath).toContain("480px 300px");
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: viewportHeight });
  });

  it("draws the game menu above the sheet and keeps a press inside it", () => {
    render(
      <MemoryRouter initialEntries={["/game/test-game"]}>
        <GameMenu
          gameId="test-game"
          isAiMode={false}
          isOnlineMode={false}
          showAiHand={false}
          onToggleAiHand={vi.fn()}
          logPanelOpen
          onToggleGameLog={vi.fn()}
          onSettingsClick={vi.fn()}
          onHelpClick={vi.fn()}
        />
        <GameLogPanel />
      </MemoryRouter>,
    );
    vi.spyOn(document.querySelector("[data-game-menu-anchor]")!, "getBoundingClientRect")
      .mockReturnValue(rect(20, 12, 64, 48));
    act(() => useUiStore.setState({ logPanelOpen: true }));

    fireEvent.click(screen.getByRole("button", { name: "Game menu" }));

    const dropdown = document.querySelector<HTMLElement>(".game-menu-scroll")!;
    expect(dropdown).not.toBeNull();
    expect(dropdown.style.position).toBe("fixed");
    expect(Number(dropdown.style.zIndex)).toBeGreaterThan(Number(shade().style.zIndex));
    fireEvent.mouseDown(screen.getByRole("button", { name: "Settings" }));
    expect(document.querySelector(".game-menu-scroll")).not.toBeNull();
    act(() => useUiStore.setState({ gameMenuOpen: false }));
  });

  it("publishes its top edge for the controls that stand in its header, and clears it on close", () => {
    const height = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 700 });
    openSheet();

    const wrapper = shade().nextElementSibling as HTMLElement;
    const top = 700 - parseFloat(wrapper.style.bottom) - parseFloat(wrapper.style.height);
    expect(document.body.hasAttribute("data-log-sheet-open")).toBe(true);
    expect(document.body.style.getPropertyValue("--log-sheet-top")).toBe(`${top}px`);

    act(() => useUiStore.setState({ logPanelOpen: false }));
    expect(document.body.hasAttribute("data-log-sheet-open")).toBe(false);
    expect(document.body.style.getPropertyValue("--log-sheet-top")).toBe("");
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
  });

  it("opens the next game at the newest row, not the place left in the last game", () => {
    useGameStore.setState({
      gameState: { ...useGameStore.getState().gameState!, game_number: 1 },
      logHistory: [{
        seq: 1,
        turn: 1,
        phase: "PreCombatMain",
        category: "Stack",
        segments: [{ type: "Text", value: "Earlier event" }],
        presentation: { importance: "Essential", tone: "Informational", boundary: "None", visibility: "Public" },
      }],
    });
    openSheet();
    const log = screen.getByRole("region", { name: "Game log" });
    setScrollMetrics(log, { clientHeight: 100, scrollHeight: 300, scrollTop: 40 });
    fireEvent.pointerDown(log);
    fireEvent.scroll(log);
    act(() => useUiStore.setState({ logPanelOpen: false }));
    act(() => useGameStore.setState({
      gameState: { ...useGameStore.getState().gameState!, game_number: 2 },
    }));
    act(() => useUiStore.setState({ logPanelOpen: true }));
    expect(screen.getByRole("region", { name: "Game log" }).scrollTop).toBe(300);
  });
});
