import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ManaCost } from "../../../adapter/types.ts";
import { CommanderCastAffordance } from "../CommanderCastAffordance.tsx";

const COST: ManaCost = { type: "Cost", shards: ["White"], generic: 2 };

function renderAffordance(overrides: Partial<Parameters<typeof CommanderCastAffordance>[0]> = {}) {
  return render(
    <CommanderCastAffordance
      active
      armed={false}
      allowed
      look="commander"
      cost={COST}
      tax={0}
      calm={false}
      hintSide="right"
      {...overrides}
    />,
  );
}

afterEach(cleanup);

describe("CommanderCastAffordance", () => {
  it("renders nothing before the lift", () => {
    const { container } = renderAffordance({ active: false });
    expect(container.querySelector("[data-commander-cast-affordance]")).toBeNull();
  });

  it("shows the gold column, resting line, rising chevrons and the drag label while lifting", () => {
    const { container, getByTestId } = renderAffordance();

    expect(getByTestId("commander-cast-column")).toBeInTheDocument();
    expect(getByTestId("commander-cast-line").style.opacity).toBe("1");
    expect(
      container.querySelectorAll('[data-testid="commander-cast-chevrons"] i'),
    ).toHaveLength(3);
    expect(
      container.querySelectorAll('[data-testid="commander-cast-chevrons"] i')[0],
    ).toHaveClass("commander-cast-rise");
    const hint = getByTestId("commander-cast-hint");
    expect(hint).toHaveTextContent("Drag up to cast");
    expect(hint).toHaveTextContent("Commander");
  });

  it("fades the line when armed and labels the release with the cost and tax", () => {
    const { container, getByTestId } = renderAffordance({ armed: true, tax: 2 });

    expect(getByTestId("commander-cast-line").style.opacity).toBe("0");
    expect(getByTestId("commander-cast-chevrons").style.opacity).toBe("0");
    const hint = getByTestId("commander-cast-hint");
    expect(hint).toHaveTextContent("Release to cast");
    expect(hint).toHaveTextContent("with commander tax");
    expect(container.querySelector("[data-mana-cost-backdrop]")).not.toBeNull();
  });

  it("keeps the guide up and says no when the cast is not offered", () => {
    const { container, getByTestId } = renderAffordance({ allowed: false, armed: true, tax: 2 });

    expect(container.querySelector("[data-commander-cast-affordance]")).toHaveAttribute("data-blocked");
    expect(getByTestId("commander-cast-line").style.opacity).toBe("1");
    expect(getByTestId("commander-cast-chevrons").style.opacity).toBe("1");
    expect(
      container.querySelectorAll('[data-testid="commander-cast-chevrons"] i')[0],
    ).not.toHaveClass("commander-cast-rise");
    const hint = getByTestId("commander-cast-hint");
    expect(hint).toHaveTextContent("Can't cast right now");
    expect(hint).not.toHaveTextContent("Release to cast");
    expect(hint).toHaveTextContent("with commander tax");
  });

  it("uses the violet sigil and round burst for a signature spell", () => {
    const { container, getByTestId } = renderAffordance({
      look: "signature",
      armed: true,
      tax: 2,
    });

    expect(container.querySelector('[data-testid="commander-cast-column"]')).toBeNull();
    expect(container.querySelector('[data-testid="commander-cast-chevrons"]')).toBeNull();
    expect(getByTestId("commander-cast-sigil")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-testid="commander-cast-mote"]')).toHaveLength(9);
    const hint = getByTestId("commander-cast-hint");
    expect(hint).toHaveTextContent("Release to cast");
    expect(hint).toHaveTextContent("with command tax");
  });

  it("keeps the line but stops the chevrons under reduced motion or speed 0", () => {
    const { container, getByTestId } = renderAffordance({ calm: true });

    expect(getByTestId("commander-cast-line").style.opacity).toBe("1");
    expect(
      container.querySelectorAll('[data-testid="commander-cast-chevrons"] i')[0],
    ).not.toHaveClass("commander-cast-rise");
  });

  it("bounds its hint to the board even when the card sits inside a portal (R232)", () => {
    // A compact command popover renders into document.body, so the affordance's
    // frame has no `[data-corner-column]` ancestor. The helper must still find
    // the board and clamp the hint to it, not to the viewport (which includes
    // the docked game log).
    const board = document.createElement("div");
    board.setAttribute("data-corner-column", "");
    vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 600));
    document.body.appendChild(board);
    try {
      const { getByTestId } = renderAffordance();
      expect(getByTestId("commander-cast-hint").style.maxWidth).toBe("284px");
    } finally {
      board.remove();
    }
  });

  it("keeps the release line visible when an armed card uses reduced motion", () => {
    const { getByTestId } = renderAffordance({ calm: true, armed: true });
    expect(getByTestId("commander-cast-line").style.opacity).toBe("1");
    expect(getByTestId("commander-cast-hint")).toHaveTextContent("Release to cast");
  });

  it("keeps the signature motes still under reduced motion or speed 0", () => {
    const { container } = renderAffordance({ look: "signature", calm: true });

    expect(
      container.querySelectorAll('[data-testid="commander-cast-mote"]')[0],
    ).not.toHaveClass("commander-cast-mote");
  });
});
