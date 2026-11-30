import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import type { GameEvent } from "../../adapter/types.ts";
import {
  ALL_TARGETS_FIZZLE_DROP_DELAY_MS,
  ALL_TARGETS_FIZZLE_DROP_MS,
  ALL_TARGETS_FIZZLE_LINE_FADE_MS,
  ALL_TARGETS_FIZZLE_SHAKE_MS,
  ALL_TARGETS_FIZZLE_TOTAL_MS,
  allTargetsIllegalFizzles,
  allTargetsShakeFrames,
  fadeTargetArcs,
} from "../allTargetsFizzle.ts";

const fizzle = (objectId: number): GameEvent => ({
  type: "StackResolved",
  data: { object_id: objectId, outcome: "AllTargetsIllegal" },
});

const move = (objectId: number, to: "Graveyard" | "Exile"): GameEvent => ({
  type: "ZoneChanged",
  data: { object_id: objectId, from: "Stack", to },
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("an all-targets fizzle", () => {
  it("takes the destination from the move that precedes the outcome", () => {
    const facts = allTargetsIllegalFizzles([move(7, "Graveyard"), fizzle(7)]);
    expect([...facts]).toEqual([[7, "Graveyard"]]);
  });

  it("keeps a non-graveyard destination", () => {
    const facts = allTargetsIllegalFizzles([move(9, "Exile"), fizzle(9)]);
    expect(facts.get(9)).toBe("Exile");
  });

  it("reports an ability, which has no move, as no destination", () => {
    const facts = allTargetsIllegalFizzles([fizzle(11)]);
    expect(facts.get(11)).toBeNull();
  });

  it("ignores a normal resolution and an absent outcome", () => {
    expect(allTargetsIllegalFizzles([
      { type: "StackResolved", data: { object_id: 7, outcome: "Resolved" } },
      { type: "StackResolved", data: { object_id: 8 } },
    ]).size).toBe(0);
  });

  it("uses the mock-up's rose-shake positions on the slowed clock", () => {
    expect(allTargetsShakeFrames()).toEqual([0, -5, 5, -3, 0]);
    expect(ALL_TARGETS_FIZZLE_LINE_FADE_MS).toBe(140);
    expect(ALL_TARGETS_FIZZLE_SHAKE_MS).toBe(240);
    expect(ALL_TARGETS_FIZZLE_DROP_DELAY_MS).toBe(255);
    expect(ALL_TARGETS_FIZZLE_DROP_MS).toBe(320);
    expect(ALL_TARGETS_FIZZLE_TOTAL_MS).toBe(575);
  });

  it("fades only the failed entry's target arcs, at the paced clock", () => {
    document.body.innerHTML = `
      <svg data-arrow-overlay="">
        <g data-arrow-key="7-0"></g>
        <g data-arrow-key="7-1"></g>
        <g data-arrow-key="70-0"></g>
      </svg>
    `;
    const arcs = Array.from(document.querySelectorAll<SVGGraphicsElement>("[data-arrow-key]"));
    const animateMocks: Mock[] = [];
    for (const arc of arcs) {
      const animate = vi.fn(() => ({ cancel: vi.fn() }));
      animateMocks.push(animate);
      (arc as unknown as HTMLElement).animate = animate as unknown as Element["animate"];
    }

    const started = fadeTargetArcs(7, 2);

    expect(started).toHaveLength(2);
    expect(animateMocks[0]).toHaveBeenCalledWith(
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: 280, easing: "ease-out", fill: "forwards" },
    );
    expect(animateMocks[2]).not.toHaveBeenCalled();
    expect(fadeTargetArcs(7, 0)).toEqual([]);
  });
});
