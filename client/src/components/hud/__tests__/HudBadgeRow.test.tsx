import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import type { TooltipTouch } from "../../ui/GameplayTooltip.tsx";
import { badgeOrder, chooseBadges, pinnedBadge } from "../badgeFit.ts";
import { EnchantmentsBadge } from "../EnchantmentsBadge.tsx";
import { HudBadgeRow } from "../HudBadgeRow.tsx";
import {
  CityBlessingBadge,
  CounterBadge,
  EnduringStoryBadge,
  InitiativeBadge,
  MonarchBadge,
  PoisonCounterBadge,
} from "../HudBadges.tsx";

// jsdom lays nothing out: every badge is 24px wide, 2px from the next one, in a row `room` px wide.
let room = 0;
const restores: (() => void)[] = [];
/** Replaces a prototype property for one test, restoring it even where the prototype had none of its own. */
function stub(prototype: object, name: string, descriptor: PropertyDescriptor) {
  const before = Object.getOwnPropertyDescriptor(prototype, name);
  Object.defineProperty(prototype, name, { configurable: true, ...descriptor });
  restores.push(() => {
    if (before) Object.defineProperty(prototype, name, before);
    else Reflect.deleteProperty(prototype, name);
  });
}

beforeEach(() => {
  room = 1000;
  const isRow = (element: Element) => element.hasAttribute("data-hud-badges");
  stub(HTMLElement.prototype, "getBoundingClientRect", {
    value: function sized(this: HTMLElement) {
      const badge = this.getAttribute("data-hud-badge");
      const left = badge === null ? 0 : Number(badge) * 26;
      const width = badge === null ? (isRow(this) ? room : 0) : 24;
      return { x: left, y: 0, left, top: 0, right: left + width, bottom: 0, width, height: 0, toJSON: () => ({}) } as DOMRect;
    },
  });
  stub(HTMLElement.prototype, "offsetWidth", {
    get(this: HTMLElement) { return this.hasAttribute("data-hud-badge") ? 24 : 0; },
  });
  stub(HTMLElement.prototype, "clientWidth", {
    get(this: HTMLElement) { return isRow(this) ? room : 0; },
  });
  useGameStore.setState({ gameState: buildGameState() });
});

afterEach(() => {
  cleanup();
  while (restores.length) restores.pop()!();
  useGameStore.setState(useGameStore.getInitialState(), true);
});

/** Seven badges in a host's own order, poison last. */
function Row({ touch = "toggle", onHostClick }: { touch?: TooltipTouch; onHostClick?: () => void }) {
  return (
    <div data-player-hud="1" onClick={onHostClick}>
      <HudBadgeRow
        badges={
          <>
            {null}
            <EnduringStoryBadge touch={touch} />
            <MonarchBadge touch={touch} />
            <InitiativeBadge touch={touch} />
            <CityBlessingBadge touch={touch} />
            <CounterBadge kind="speed" value={2} touch={touch} />
            <CounterBadge kind="rad" value={3} touch={touch} />
            <PoisonCounterBadge playerId={1} value={4} touch={touch} />
          </>
        }
        className="flex"
        refitClassName="flex refitted"
        scale={1}
        touch={touch}
      />
    </div>
  );
}

const names = (within_: HTMLElement) =>
  within(within_).getAllByRole("img").map((badge) => badge.getAttribute("aria-label")!.split(".")[0]);
const row = () => document.querySelector<HTMLElement>("[data-hud-badges]")!;
const more = () => screen.queryByRole("button", { name: /^More badges/ });
const visibleTooltips = () => screen.queryAllByRole("tooltip");
const tap = (element: Element) => {
  fireEvent.pointerDown(element, { pointerType: "touch" });
  fireEvent.pointerUp(element, { pointerType: "touch" });
  fireEvent.click(element);
};

describe("chooseBadges", () => {
  const order = [1, 2, 0, 3, 4];

  it("keeps every badge while they fit, gaps included", () => {
    expect(chooseBadges([24, 24, 24, 24, 24], order, [4], 128, 2, 1)).toEqual([0, 1, 2, 3, 4]);
    expect(chooseBadges([24, 24, 24, 24, 24], order, [4], 127, 2, 1)).not.toContain(3);
  });

  it("fills the room beside +N in order, with the pinned badge's place taken first", () => {
    // 24 for +N, 26 for the pinned badge, 26 for each of the first two.
    expect(chooseBadges([24, 24, 24, 24, 24], order, [4], 102, 2, 1)).toEqual([1, 2, 4]);
    expect(chooseBadges([24, 24, 24, 24, 24], order, [], 102, 2, 1)).toEqual([0, 1, 2]);
  });

  it("never drops the pinned badge, however little room there is", () => {
    expect(chooseBadges([24, 24, 24, 24, 24], order, [4], 0, 2, 1)).toEqual([4]);
  });

  it("keeps a required Aura beside poison even when the width budget fits only poison", () => {
    const badges = [
      <EnchantmentsBadge playerId={1} />,
      <MonarchBadge />,
      <InitiativeBadge />,
      <CityBlessingBadge />,
      <PoisonCounterBadge playerId={1} value={4} />,
    ];
    const poison = pinnedBadge(badges);
    expect(chooseBadges([24, 24, 24, 24, 24], badgeOrder(badges), [poison], 50, 2, 1)).toEqual([4]);
    expect(chooseBadges([24, 24, 24, 24, 24], badgeOrder(badges), [poison, 0], 50, 2, 1)).toEqual([0, 4]);
  });

  it("passes over a badge too wide to be whole and shows the next one", () => {
    expect(chooseBadges([24, 150, 24], [1, 0, 2], [], 80, 2, 1)).toEqual([0, 2]);
  });

  it("does not count a badge that draws nothing", () => {
    expect(chooseBadges([0, 24, 24], [0, 1, 2], [], 50, 2, 1)).toEqual([0, 1, 2]);
  });
});

describe("HudBadgeRow", () => {
  it("leaves the host's row alone while every badge fits", () => {
    render(<Row />);
    expect(names(row())).toEqual(["Enduring Story", "Monarch", "Initiative", "City's Blessing", "Speed 2", "3 rad counters", "4 poison counters"]);
    expect(row().className).toBe("flex");
    expect(more()).toBeNull();
  });

  it("keeps a phone tab's Aura last and its open overflow menu mounted when the count changes", () => {
    // Seven badges force overflow in the 94px strip.
    const rect = HTMLElement.prototype.getBoundingClientRect;
    stub(HTMLElement.prototype, "getBoundingClientRect", {
      value: function sized(this: HTMLElement) {
        if (this.hasAttribute("data-test-strip") || this.hasAttribute("data-player-hud")) return new DOMRect(0, 0, 94, 30);
        if (this.hasAttribute("data-hud-corner-aura")) return new DOMRect(75, 10, 24, 20);
        return rect.call(this);
      },
    });
    function Tab({ count }: { count: number }) {
      return (
        <div data-test-strip="">
          <button data-player-hud="1" data-badge-slot="" style={{ width: 94 }}>
            <div>
              <HudBadgeRow
                badges={<><MonarchBadge /><InitiativeBadge /><CityBlessingBadge /><EnduringStoryBadge />
                  <CounterBadge kind="rad" value={3} /><CounterBadge kind="speed" value={2} />
                  <PoisonCounterBadge playerId={1} value={4} /></>}
                className="flex"
                refitClassName="hud-tab-badges-hanging"
                scale={0.75}
                opponentTab={{ aura: <span role="button" data-hud-corner-aura="" aria-label={`Aura count ${count}`} /> }}
                touch="toggle"
              />
            </div>
          </button>
        </div>
      );
    }
    const { rerender } = render(<Tab count={1} />);
    const originalRow = row();
    const originalAura = within(originalRow).getByRole("button", { name: "Aura count 1" });
    expect(originalRow.lastElementChild).toContainElement(originalAura);
    tap(screen.getByRole("button", { name: /^More badges/ }));
    const openMenu = screen.getByRole("dialog", { name: /^More badges/ });
    rerender(<Tab count={2} />);
    expect(row()).toBe(originalRow);
    expect(within(originalRow).getByRole("button", { name: "Aura count 2" })).toBe(originalAura);
    expect(screen.getByRole("dialog", { name: /^More badges/ })).toBe(openMenu);
    expect(within(openMenu).queryByRole("button", { name: /^Aura count/ })).toBeNull();
  });

  it("shows the first badges and poison, and counts the rest on +N", () => {
    room = 130;
    render(<Row />);
    expect(names(row())).toEqual(["Monarch", "Initiative", "City's Blessing", "4 poison counters"]);
    expect(row().className).toBe("flex refitted");
    expect(row().style.minWidth).toBe("130px");
    expect(more()).toHaveTextContent("+3");
  });

  it("reserves a place for an Aura only while the engine offers it", () => {
    room = 50;
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
    useGameStore.setState({
      gameState: buildGameState({ derived: { auras_attached_to_player: { "1": [946] } } }),
      gameMode: null,
      waitingFor: { type: "CopyTargetChoice", data: { player: 0, source_id: 945, valid_targets: [946] } },
    });
    render(
      <HudBadgeRow
        badges={<><EnchantmentsBadge playerId={1} /><MonarchBadge /><PoisonCounterBadge playerId={1} value={4} /></>}
        className="flex"
        refitClassName="flex refitted"
        scale={1}
        touch="toggle"
      />,
    );
    const aura = () => within(row()).queryByRole("button", { name: "1 enchantment on this player" });
    expect(aura()).toHaveAttribute("data-actionable", "true");
    expect(more()).toHaveTextContent("+1");
    act(() => useGameStore.setState({
      waitingFor: { type: "CopyTargetChoice", data: { player: 0, source_id: 945, valid_targets: [947] } },
    }));
    expect(aura()).toBeNull();
    expect(more()).toHaveTextContent("+2");
  });

  it("opens the rest from +N, each with the explanation it has in the row", () => {
    room = 130;
    render(<Row />);
    tap(more()!);
    const dialog = screen.getByRole("dialog", { name: "More badges: 3" });
    expect(names(dialog)).toEqual(["Enduring Story", "Speed 2", "3 rad counters"]);
    tap(within(dialog).getByRole("img", { name: /^Speed 2/ }));
    expect(visibleTooltips()).toHaveLength(1);
  });

  it("disables pointer events and closes the list when badge touch is ignored", () => {
    room = 130;
    const onHostClick = vi.fn();
    const { rerender } = render(<Row touch="ignore" onHostClick={onHostClick} />);
    expect(more()).toHaveClass("pointer-events-none");
    rerender(<Row onHostClick={onHostClick} />);
    fireEvent.click(more()!);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onHostClick).not.toHaveBeenCalled();
    // The seat becoming a target closes the open list.
    rerender(<Row touch="ignore" onHostClick={onHostClick} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("fits again when the screen changes", () => {
    room = 130;
    render(<Row />);
    expect(more()).not.toBeNull();
    room = 1000;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(more()).toBeNull();
    expect(names(row())[0]).toBe("Enduring Story");
  });
});
