import { describe, expect, it } from "vitest";

import {
  BOARD_ZOOM_MAX,
  BOARD_ZOOM_MIN,
  boardZoomPercent,
  clampBoardZoom,
  wheelDeltaPixels,
  zoomAfterPinch,
  zoomAfterStep,
  zoomAfterWheel,
} from "../boardZoom";

describe("boardZoom math", () => {
  it("clamps to the supported range and rejects non-finite input", () => {
    expect(clampBoardZoom(0.1)).toBe(BOARD_ZOOM_MIN);
    expect(clampBoardZoom(9)).toBe(BOARD_ZOOM_MAX);
    expect(clampBoardZoom(Number.NaN)).toBe(1);
    expect(clampBoardZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it("keeps small values: no snap band, so slow trackpad input can leave 100%", () => {
    expect(clampBoardZoom(1.02)).toBe(1.02);
    expect(clampBoardZoom(0.98)).toBe(0.98);
    let zoom = 1;
    for (let i = 0; i < 12; i++) zoom = zoomAfterWheel(zoom, -5);
    expect(zoom).toBeGreaterThan(1.05);
    let up = 1;
    let down = 1;
    for (let i = 0; i < 40; i++) {
      up = zoomAfterWheel(up, -0.25);
      down = zoomAfterWheel(down, 0.25);
    }
    expect(up).toBeGreaterThan(1.01);
    expect(down).toBeLessThan(0.99);
  });

  it("wheel up zooms in, wheel down zooms out, and both saturate", () => {
    expect(zoomAfterWheel(1, -100)).toBeGreaterThan(1);
    expect(zoomAfterWheel(1, 100)).toBeLessThan(1);
    expect(zoomAfterWheel(1.4, -5000)).toBe(BOARD_ZOOM_MAX);
    expect(zoomAfterWheel(0.7, 5000)).toBe(BOARD_ZOOM_MIN);
  });

  it("normalises line and page wheel modes to pixels", () => {
    expect(wheelDeltaPixels({ deltaY: 3, deltaMode: 0 })).toBe(3);
    expect(wheelDeltaPixels({ deltaY: 3, deltaMode: 1 })).toBe(48);
    expect(wheelDeltaPixels({ deltaY: 1, deltaMode: 2 })).toBe(400);
  });

  it("pinch scales by the finger-distance ratio and ignores degenerate distances", () => {
    expect(zoomAfterPinch(1, 100, 130)).toBe(1.3);
    expect(zoomAfterPinch(1, 100, 50)).toBe(BOARD_ZOOM_MIN);
    expect(zoomAfterPinch(1.2, 0, 80)).toBe(1.2);
    expect(zoomAfterPinch(1.2, 80, 0)).toBe(1.2);
  });

  it("steps on a 0.1 grid and returns to the start after + then -", () => {
    expect(zoomAfterStep(1, 1)).toBe(1.1);
    expect(zoomAfterStep(1.1, -1)).toBe(1);
    expect(zoomAfterStep(1.37, 1)).toBe(1.5);
    expect(zoomAfterStep(BOARD_ZOOM_MAX, 1)).toBe(BOARD_ZOOM_MAX);
    expect(zoomAfterStep(BOARD_ZOOM_MIN, -1)).toBe(BOARD_ZOOM_MIN);
  });

  it("formats a percentage", () => {
    expect(boardZoomPercent(1.25)).toBe(125);
  });
});
