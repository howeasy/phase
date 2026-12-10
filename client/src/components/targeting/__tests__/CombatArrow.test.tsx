import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ArrowHeadMarker, CombatArrow, type CombatArrowProps } from "../CombatArrow.tsx";
import {
  ARROW_HEAD_PATH,
  ARROW_BLOCKED_DASH,
  ARROW_FLOW_DASH,
} from "../arrowVisuals.ts";

const BASE: CombatArrowProps = {
  arrowKey: "100->p2",
  d: "M 0 0 Q 5 5 10 0",
  tone: "attack",
  markerId: "attack-head",
  concerning: true,
  minimal: false,
  reducedMotion: false,
};

function renderArrow(overrides: Partial<CombatArrowProps> = {}): HTMLElement {
  const { container } = render(
    <svg>
      <defs>
        <ArrowHeadMarker id="attack-head" color="#fb923c" />
      </defs>
      <CombatArrow {...BASE} {...overrides} />
    </svg>,
  );
  return container;
}

afterEach(cleanup);

describe("CombatArrow", () => {
  it("draws a concerning attack in orange at 3.5px over a softer dark under-stroke", () => {
    const container = renderArrow();
    const line = container.querySelector("[data-arrow-line]");
    const under = container.querySelector("[data-arrow-under]");

    expect(line).toHaveAttribute("stroke", "#fb923c");
    expect(line).toHaveAttribute("stroke-width", "3.5");
    expect(line).toHaveAttribute("marker-end", "url(#attack-head)");
    expect(line?.getAttribute("style")).toContain("drop-shadow");

    expect(under).toHaveAttribute("stroke", "#000");
    expect(under).toHaveAttribute("stroke-width", "6");
    expect(under).toHaveAttribute("opacity", "0.55");
    // Only the foreground line carries the head: on the 6px under-stroke the
    // same marker would draw a head too large.
    expect(under).not.toHaveAttribute("marker-end");

    expect(container.querySelector("marker path")).toHaveAttribute("d", ARROW_HEAD_PATH);
    expect(container.querySelector("[data-arrow-flow]")).toHaveAttribute(
      "stroke-dasharray",
      ARROW_FLOW_DASH,
    );
  });

  it("keeps an arrow that does not concern the viewer quiet: 2.5px, no glow, no flow", () => {
    const container = renderArrow({ concerning: false, tone: "block" });
    const line = container.querySelector("[data-arrow-line]");
    const under = container.querySelector("[data-arrow-under]");

    expect(line).toHaveAttribute("stroke", "#38bdf8");
    expect(line).toHaveAttribute("stroke-width", "2.5");
    expect(under).toHaveAttribute("stroke-width", "5");
    expect(line?.getAttribute("style")).toBeNull();
    expect(container.querySelector("[data-arrow-flow]")).toBeNull();
  });

  it("dashes a blocked attack at the approved pattern and 60% line opacity", () => {
    const container = renderArrow({ blocked: true });
    const line = container.querySelector("[data-arrow-line]");
    const under = container.querySelector("[data-arrow-under]");

    expect(line).toHaveAttribute("stroke-dasharray", ARROW_BLOCKED_DASH);
    expect(line).toHaveAttribute("opacity", "0.6");
    expect(under).toHaveAttribute("stroke-dasharray", ARROW_BLOCKED_DASH);
  });

  it("dims unattached arrows to 15%", () => {
    const container = renderArrow({ dimmed: true });
    expect(container.querySelector("[data-arrow-key]")).toHaveAttribute("opacity", "0.15");
  });

  it("keeps the blocked assignment and arrowhead visible before growth reaches it", () => {
    const container = renderArrow({ growing: true, blocked: true });
    const assignment = container.querySelector("[data-arrow-assignment]");
    expect(assignment).toHaveAttribute("marker-end", "url(#attack-head)");
    expect(assignment).toHaveAttribute("stroke-dasharray", ARROW_BLOCKED_DASH);
    expect(assignment).not.toHaveAttribute("data-arrow-grow");
    const line = container.querySelector("[data-arrow-line]");
    const under = container.querySelector("[data-arrow-under]");

    expect(line).not.toHaveAttribute("marker-end");
    expect(under).not.toHaveAttribute("marker-end");
    expect(line).toHaveAttribute("pathLength", "1");
    expect(line).toHaveAttribute("stroke-dasharray", "1");
    expect(container.querySelector("[data-arrow-flow]")).toBeNull();
  });

  it("drops glow and flow at minimal quality, and flow under reduced motion", () => {
    const minimal = renderArrow({ minimal: true });
    expect(minimal.querySelector("[data-arrow-line]")?.getAttribute("style")).toBeNull();
    expect(minimal.querySelector("[data-arrow-flow]")).toBeNull();
    cleanup();

    const reduced = renderArrow({ reducedMotion: true });
    expect(reduced.querySelector("[data-arrow-flow]")).toBeNull();
  });
});
