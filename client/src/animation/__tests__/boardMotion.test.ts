import { describe, expect, it } from "vitest";

import {
  BOARD_CAST_MS,
  BOARD_LAND_MS,
  BOARD_LAND_PRESS_MS,
  BOARD_LAND_PRESS_SCALE_X,
  BOARD_LAND_PRESS_SCALE_Y,
  BOARD_SPELL_FADE_MS,
  BOARD_STACK_SLIDE_MS,
  TOKEN_ENTER_SCALE,
  TOKEN_FADE_MS,
  TOKEN_LARGE_GROUP,
  TOKEN_STAGGER_LARGE_MS,
  TOKEN_STAGGER_MS,
  boardArcSamples,
  boardFlightFades,
  boardFlightLiftPx,
  boardFlightMs,
  landPressFrame,
  tokenEntryDelayMs,
  tokenStaggerGapMs,
} from "../boardMotion.ts";

describe("board motion timings", () => {
  it("ports the mock-up's cast, stack slide, landing, press and spell fade", () => {
    expect(BOARD_CAST_MS).toBe(260);
    expect(BOARD_STACK_SLIDE_MS).toBe(180);
    expect(BOARD_LAND_MS).toBe(280);
    expect(BOARD_LAND_PRESS_MS).toBe(110);
    expect(BOARD_SPELL_FADE_MS).toBe(260);
  });

  it("gives each board route its mock-up duration and leaves other flights alone", () => {
    expect(boardFlightMs({ from: "Hand", to: "Stack" })).toBe(260);
    expect(boardFlightMs({ from: "Graveyard", to: "Stack" })).toBe(260);
    expect(boardFlightMs({ from: "Stack", to: "Battlefield" })).toBe(280);
    // A land played without the stack sets down from the hand.
    expect(boardFlightMs({ from: "Hand", to: "Battlefield" })).toBe(280);
    expect(boardFlightMs({ from: "Stack", to: "Graveyard" })).toBe(260);
    expect(boardFlightMs({ from: "Stack", to: "Exile" })).toBe(260);
    // A draw, a mill and a quiet removal keep their destination profiles.
    expect(boardFlightMs({ from: "Library", to: "Hand" })).toBeNull();
    expect(boardFlightMs({ from: "Library", to: "Graveyard" })).toBeNull();
    expect(boardFlightMs({ from: "Battlefield", to: "Graveyard" })).toBeNull();
  });

  it("keeps casts and set-downs nearly flat", () => {
    expect(boardFlightLiftPx({ from: "Hand", to: "Stack" })).toBe(22);
    expect(boardFlightLiftPx({ from: "Stack", to: "Battlefield" })).toBe(16);
    expect(boardFlightLiftPx({ from: "Hand", to: "Battlefield" })).toBe(16);
    // A resolving spell fades flat; other flights keep their own profile arc.
    expect(boardFlightLiftPx({ from: "Stack", to: "Graveyard" })).toBe(0);
    expect(boardFlightLiftPx({ from: "Library", to: "Hand" })).toBeNull();
  });

  it("fades only a spell that leaves the stack for a graveyard or exile", () => {
    expect(boardFlightFades({ from: "Stack", to: "Graveyard" })).toBe(true);
    expect(boardFlightFades({ from: "Stack", to: "Exile" })).toBe(true);
    expect(boardFlightFades({ from: "Stack", to: "Battlefield" })).toBe(false);
    expect(boardFlightFades({ from: "Stack", to: "Hand" })).toBe(false);
    expect(boardFlightFades({ from: "Hand", to: "Battlefield" })).toBe(false);
  });
});

describe("landing press", () => {
  it("reaches the mock-up's 1.012 × .98 at half of its 110 ms", () => {
    expect(landPressFrame(0)).toEqual({ scaleX: 1, scaleY: 1 });
    const peak = landPressFrame(0.5);
    expect(peak.scaleX).toBeCloseTo(BOARD_LAND_PRESS_SCALE_X, 12);
    expect(peak.scaleY).toBeCloseTo(BOARD_LAND_PRESS_SCALE_Y, 12);
    expect(landPressFrame(1)).toEqual({ scaleX: 1, scaleY: 1 });
  });
});

describe("token arrival", () => {
  it("port the mock-up's 200 ms fade, 70 ms stagger and 45 ms large-batch gap", () => {
    expect(TOKEN_FADE_MS).toBe(200);
    expect(TOKEN_ENTER_SCALE).toBe(0.92);
    expect(tokenStaggerGapMs(2)).toBe(TOKEN_STAGGER_MS);
    expect(tokenStaggerGapMs(TOKEN_LARGE_GROUP - 1)).toBe(TOKEN_STAGGER_MS);
    expect(tokenStaggerGapMs(TOKEN_LARGE_GROUP)).toBe(TOKEN_STAGGER_LARGE_MS);
    expect(tokenEntryDelayMs(0, 2)).toBe(0);
    expect(tokenEntryDelayMs(2, 2)).toBe(2 * TOKEN_STAGGER_MS);
    expect(tokenEntryDelayMs(7, 8)).toBe(7 * TOKEN_STAGGER_LARGE_MS);
  });
});

describe("board arcs", () => {
  it("samples the mock-up's lifted, tilted glide from the source to the target", () => {
    const from = { x: 100, y: 500 };
    const to = { x: 400, y: 100 };
    const samples = boardArcSamples(from, to, { lift: 22, tilt: 2 });

    expect(samples).toHaveLength(13);
    expect(samples[0]).toMatchObject({ x: 100, y: 500, rotateDeg: 0, scale: 1 });
    expect(samples[12].x).toBeCloseTo(400, 6);
    expect(samples[12].y).toBeCloseTo(100, 6);
    expect(samples[12].rotateDeg).toBeCloseTo(0, 6);
    expect(samples[12].scale).toBeCloseTo(1, 6);
    // The middle lifts above the straight line by the arc's lift.
    const mid = samples[6];
    expect(mid.y).toBeCloseTo(300 - 22, 6);
    expect(mid.rotateDeg).toBeCloseTo(2, 6);
    expect(mid.scale).toBeCloseTo(1.04, 6);
  });
});
