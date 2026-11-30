import { describe, expect, it } from "vitest";

import {
  ACTIVATED_ABILITY_COPY_MS,
  ACTIVATED_ABILITY_COPY_OPACITY,
  ACTIVATED_ABILITY_DIP_PX,
  ATTACH_TUCK_MS,
  CONTROL_EDGE_DELAY_MS,
  CONTROL_EDGE_MS,
  CONTROL_MOMENT_MS,
  CONTROL_SLIDE_MS,
  MOMENT_ROSE,
  SEAT_CLOSE_TOTAL_MS,
  SEAT_OUT_MARKER_WIDTH,
  SEAT_REFLOW_DELAY_MS,
  SEAT_REFLOW_MS,
  SHUFFLE_PILE_CARDS,
  SHUFFLE_RIFFLE_MS,
  SHUFFLE_STAGGER_MS,
  TRANSFORM_TOTAL_MS,
  activatedAbilityDipKeyframes,
  controlEdgeKeyframes,
  momentScale,
  seatCloseTiming,
  shuffleRiffleOffset,
  shuffleRiffleTiming,
  transformTiming,
} from "../gapsMotion";

describe("gaps motion: the mock-up's numbers", () => {
  it("turns a card 130 ms to edge-on and 130 ms back", () => {
    expect(TRANSFORM_TOTAL_MS).toBe(260);
    expect(transformTiming(1)).toEqual({ edgeMs: 130, returnMs: 130, totalMs: 260 });
    // The presentation pace scales both halves, never asymmetrically.
    expect(transformTiming(0.5)).toEqual({ edgeMs: 65, returnMs: 65, totalMs: 130 });
    expect(transformTiming(0)).toEqual({ edgeMs: 0, returnMs: 0, totalMs: 0 });
  });

  it("slides an attachment in 220 ms and a controlled card in 240 ms", () => {
    expect(ATTACH_TUCK_MS).toBe(220);
    expect(CONTROL_SLIDE_MS).toBe(240);
    expect(CONTROL_EDGE_DELAY_MS).toBe(180);
    expect(CONTROL_EDGE_MS).toBe(420);
    expect(CONTROL_MOMENT_MS).toBe(600);
  });

  it("dips an activated ability's source 5 px while its copy flies in 220 ms", () => {
    expect(ACTIVATED_ABILITY_COPY_MS).toBe(220);
    expect(ACTIVATED_ABILITY_DIP_PX).toBe(5);
    expect(ACTIVATED_ABILITY_COPY_OPACITY).toBe(0.9);
    const frames = activatedAbilityDipKeyframes();
    expect(frames).toHaveLength(3);
    expect(frames[1]?.translate).toBe("0 -5px");
    // The dip returns to rest, so the source keeps its own committed pose.
    expect(frames[0]?.translate).toBe(frames[2]?.translate);
  });

  it("keeps a leaving seat's three cards 40 ms apart and closes in 380 ms", () => {
    const timing = seatCloseTiming(1, 3);
    expect(timing.dimMs).toBe(120);
    expect(timing.liftMs).toBe(120);
    expect(timing.liftDelaysMs).toEqual([80, 120, 160]);
    expect(timing.reflowDelayMs).toBe(SEAT_REFLOW_DELAY_MS);
    expect(timing.reflowMs).toBe(SEAT_REFLOW_MS);
    expect(timing.totalMs).toBe(SEAT_CLOSE_TOTAL_MS);
  });

  it("keeps the 40 ms lift stagger on a wide board and closes after the last lift", () => {
    const timing = seatCloseTiming(1, 20);
    const lastStart = timing.liftDelaysMs[timing.liftDelaysMs.length - 1] ?? 0;
    // Never compressed: the 20th card starts 19 × 40 ms after the first.
    expect(lastStart).toBe(80 + 19 * 40);
    expect(timing.liftMs).toBe(120);
    expect(lastStart + timing.liftMs).toBe(960);
    // The reflow and the whole close follow the last lift.
    expect(timing.reflowDelayMs).toBe(960);
    expect(timing.totalMs).toBe(960 + 160);
  });

  it("riffles five cards 12 ms apart and covers the last start", () => {
    const timing = shuffleRiffleTiming(1);
    expect(timing.durationMs).toBe(SHUFFLE_RIFFLE_MS);
    expect(timing.delaysMs).toHaveLength(SHUFFLE_PILE_CARDS);
    expect(timing.delaysMs).toEqual([0, 12, 24, 36, 48]);
    expect(timing.totalMs).toBe(260 + 48);
    expect(SHUFFLE_STAGGER_MS).toBe(12);
  });

  it("alternates the pile's split so no card stays on its neighbour", () => {
    expect(shuffleRiffleOffset(0)).toEqual({ x: -26, rotate: -6 });
    expect(shuffleRiffleOffset(1)).toEqual({ x: 26, rotate: 6 });
    expect(shuffleRiffleOffset(2)).toEqual({ x: -26, rotate: -6 });
  });

  it("shows the new board's edge once in the approved rose", () => {
    const frames = controlEdgeKeyframes();
    expect(frames).toHaveLength(3);
    expect(`${frames[1]?.boxShadow}`).toContain(MOMENT_ROSE);
    expect(frames[0]?.boxShadow).toBe(frames[2]?.boxShadow);
  });

  it("names the committed Out marker width", () => {
    // Same 3.25rem as the eliminated opponent tab's committed class (52 px at
    // the default 16 px root, so it tracks a larger root font too).
    expect(SEAT_OUT_MARKER_WIDTH).toBe("3.25rem");
  });
});

describe("gaps motion: a moment's clock", () => {
  it("multiplies speed and category pacing, then fits the step", () => {
    expect(momentScale({ pace: 1, owningStepMs: 260 }, 1, 260)).toBe(1);
    expect(momentScale({ pace: 0.5, owningStepMs: 130 }, 1, 260)).toBe(0.5);
    // A step already shortened by category pacing wins over a longer base.
    expect(momentScale({ pace: 2, owningStepMs: 130 }, 0.5, 260)).toBe(0.5);
    // Pacing 0 or speed 0 shows nothing.
    expect(momentScale({ pace: 1, owningStepMs: 0 }, 0, 260)).toBe(0);
    expect(momentScale({ pace: 0, owningStepMs: 0 }, 1, 260)).toBe(0);
  });
});
