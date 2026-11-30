import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildStackEntry } from "../../../test/factories/gameStateFactory.ts";
import type { StackEntry, StackEntryDisplay } from "../../../adapter/types.ts";
import { StackTargetArcs } from "../StackTargetArcs.tsx";

const DETAILS: Record<string, StackEntryDisplay> = {
  "50": {
    source_name: "Lightning Bolt",
    kind_label: "Spell",
    targets: [{ target: { Object: 60 }, label: "Grizzly Bears" }],
  },
};

const DETAILS_TWO: Record<string, StackEntryDisplay> = {
  ...DETAILS,
  "51": {
    source_name: "Shock",
    kind_label: "Spell",
    targets: [{ target: { Object: 61 }, label: "Llanowar Elves" }],
  },
};

function buildAnchors(): { source: HTMLElement; target: HTMLElement; unrelated: HTMLElement } {
  const source = document.createElement("div");
  source.dataset.stackEntry = "50";
  const target = document.createElement("div");
  target.dataset.objectId = "60";
  const unrelated = document.createElement("div");
  unrelated.dataset.objectId = "999";
  document.body.append(source, target, unrelated);
  return { source, target, unrelated };
}

function renderArcs(
  activeEntryId: number | null,
  stack: StackEntry[] = [buildStackEntry({ id: 50 })],
  detailsByEntry: Record<string, StackEntryDisplay> = DETAILS,
) {
  return render(
    <StackTargetArcs
      stack={stack}
      declaredStack={stack}
      activeEntryId={activeEntryId}
      isCollapsed={false}
      detailsByEntry={detailsByEntry}
      stackEntryRepresentatives={
        new Map(stack.map((entry) => [entry.id, entry.id] as const))
      }
    />,
  );
}

describe("StackTargetArcs", () => {
  let rafCallbacks: FrameRequestCallback[];

  beforeEach(() => {
    rafCallbacks = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      rafCallbacks.push(callback);
      return rafCallbacks.length;
    });
    // happy-dom lays nothing out: every node reports a 0x0 box, which the live
    // measurement loop reads as a hidden surface. Give each stack/target anchor
    // a real box so these tests exercise the arc, not that skip.
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const stackEntry = this.getAttribute("data-stack-entry");
      if (stackEntry != null) {
        return new DOMRect(80 + (Number(stackEntry) % 10) * 90, 200, 80, 120);
      }
      const objectId = this.dataset.objectId;
      if (objectId != null) {
        return new DOMRect(80 + (Number(objectId) % 10) * 90, 420, 80, 120);
      }
      if (this.hasAttribute("data-player-hud")) return new DOMRect(700, 620, 120, 48);
      return originalRect.call(this);
    });
    usePreferencesStore.setState({ vfxQuality: "full" });
    useGameStore.setState((state) => ({
      gameSessionGeneration: state.gameSessionGeneration + 1,
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.querySelectorAll("[data-stack-entry], [data-object-id]").forEach((element) => {
      element.remove();
    });
    vi.restoreAllMocks();
  });

  it("draws the active stack entry's target arc at 3.5px lime with glow and flow", () => {
    buildAnchors();
    renderArcs(50);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke", "#a3e635");
    expect(line).toHaveAttribute("stroke-width", "3.5");
    expect(line?.getAttribute("style")).toContain("drop-shadow");
    expect(document.querySelector("[data-arrow-flow]")).not.toBeNull();
  });

  it("keeps inactive stack arcs quiet at 25% with no glow or flow", () => {
    buildAnchors();
    renderArcs(null);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).toHaveAttribute("stroke-width", "2.5");
    expect(line).toHaveAttribute("opacity", "0.25");
    expect(line?.getAttribute("style")).toBeNull();
    expect(document.querySelector("[data-arrow-flow]")).toBeNull();
  });

  it("dims an arc only while the focus is another card", () => {
    const { target, unrelated } = buildAnchors();
    renderArcs(50);
    act(() => {
      rafCallbacks.shift()?.(0);
    });

    const arrow = () => document.querySelector("[data-arrow-key]");
    fireEvent.pointerOver(unrelated);
    expect(arrow()).toHaveAttribute("opacity", "0.15");

    fireEvent.pointerOver(target);
    expect(arrow()).not.toHaveAttribute("opacity");
  });

  it("does not draw when collapsed", () => {
    buildAnchors();
    render(
      <StackTargetArcs
        stack={[buildStackEntry({ id: 50 })]}
        declaredStack={[buildStackEntry({ id: 50 })]}
        activeEntryId={50}
        isCollapsed
        detailsByEntry={DETAILS}
        stackEntryRepresentatives={new Map([[50, 50]])}
      />,
    );
    act(() => {
      rafCallbacks.shift()?.(0);
    });
    expect(document.querySelector("[data-arrow-key]")).toBeNull();
  });

  it("does not grow an arc that was already present when the session loaded, however late it is measured", () => {
    // Date and the growth timers are faked; rAF stays the manual queue above.
    // The first measurement is made far past any timing window: restoration
    // is decided by the declaration being in the generation's first state,
    // not by how long the anchor took to appear.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(0));
    buildAnchors();
    const animate = vi
      .spyOn(Element.prototype, "animate")
      .mockImplementation(() => ({ cancel: vi.fn() }) as unknown as Animation);

    renderArcs(50);
    // The declaration exists, but no path can be drawn until the first poll.
    expect(document.querySelector("[data-arrow-line]")).toBeNull();

    act(() => {
      vi.setSystemTime(new Date(60_000));
      rafCallbacks.shift()?.(0);
    });

    const line = document.querySelector("[data-arrow-line]");
    expect(line).not.toBeNull();
    expect(line).not.toHaveAttribute("data-arrow-grow");
    expect(animate).not.toHaveBeenCalled();
  });

  it("never grows a target revealed when a group splits", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(0));
    buildAnchors();
    const animate = vi
      .spyOn(Element.prototype, "animate")
      .mockImplementation(() => ({ cancel: vi.fn() }) as unknown as Animation);
    // Entry 51 is on the stack from the start but hidden inside 50's group.
    const shown = buildStackEntry({ id: 50 });
    const hidden = buildStackEntry({ id: 51 });
    const details = { ...DETAILS, "51": DETAILS["50"] };
    const arcs = (drawn: StackEntry[]) => (
      <StackTargetArcs
        stack={drawn}
        declaredStack={[shown, hidden]}
        activeEntryId={50}
        isCollapsed={false}
        detailsByEntry={details}
        stackEntryRepresentatives={new Map([[50, 50], [51, 51]])}
      />
    );
    const view = render(arcs([shown]));
    act(() => {
      rafCallbacks.shift()?.(0);
    });
    const source = document.createElement("div");
    source.setAttribute("data-stack-entry", "51");
    document.body.append(source);

    view.rerender(arcs([shown, hidden]));
    act(() => {
      vi.advanceTimersByTime(2_000);
      rafCallbacks.shift()?.(0);
    });

    expect(animate).not.toHaveBeenCalled();
  });

  it("grows a spell declared after mount when it is measured on a later frame", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(0));
    buildAnchors();
    const animate = vi
      .spyOn(Element.prototype, "animate")
      .mockImplementation(() => ({ cancel: vi.fn() }) as unknown as Animation);

    const view = renderArcs(50);
    act(() => {
      rafCallbacks.shift()?.(0);
    });
    // The restored arc is already drawn; only the new declaration may grow.
    expect(animate).not.toHaveBeenCalled();

    // A second spell is declared, but nothing anchors it yet.
    vi.setSystemTime(new Date(60_000));
    view.rerender(
      <StackTargetArcs
        stack={[buildStackEntry({ id: 50 }), buildStackEntry({ id: 51 })]}
        declaredStack={[buildStackEntry({ id: 50 }), buildStackEntry({ id: 51 })]}
        activeEntryId={50}
        isCollapsed={false}
        detailsByEntry={DETAILS_TWO}
        stackEntryRepresentatives={new Map([[50, 50], [51, 51]])}
      />,
    );
    expect(document.querySelector('[data-arrow-key="51-0"]')).toBeNull();

    // The anchor appears on a later frame; the growth clock starts there.
    const source = document.createElement("div");
    source.dataset.stackEntry = "51";
    const target = document.createElement("div");
    target.dataset.objectId = "61";
    document.body.append(source, target);

    act(() => {
      rafCallbacks.shift()?.(0);
      rafCallbacks.shift()?.(0);
    });

    const arrow = document.querySelector('[data-arrow-key="51-0"]');
    expect(arrow).not.toBeNull();
    expect(arrow?.querySelector("[data-arrow-line]")).toHaveAttribute(
      "data-arrow-grow",
      "51-0",
    );
    expect(animate).toHaveBeenCalledTimes(2);
  });
});
