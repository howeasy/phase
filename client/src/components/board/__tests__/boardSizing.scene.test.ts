import { describe, expect, it } from "vitest";

import { freeBoardLane, sceneUnit } from "../boardSizing.ts";

describe("scene demand in logical CSS pixels", () => {
  it.each([
    [1280,720,7.2], [1152,720,7.2], [1366,768,7.68], [1024,768,7.68],
    [1440,900,9], [1600,900,9], [1536,864,8.64], [1920,1080,10.8], [2560,1080,10.8],
    [1920,1200,12], [2048,1152,11.52], [2560,1440,14.4], [3440,1440,14.4], [5120,1440,14.4],
    [2560,1600,16], [3840,1600,16], [3072,1728,17.28], [3840,2160,21.6], [5120,2880,28.8],
    [1024,576,5.76], [853,480,4.8], [1093,614,6.14], [911,512,5.12], [960,600,6], [1067,600,6],
    [1229,691,6.91], [1536,960,9.6], [1707,960,9.6], [1280,800,8], [1470,956,9.56],
    [1512,982,9.82], [1680,1050,10.5], [1728,1117,11.17], [768,1024,9.6], [820,1180,10.25],
    [1180,820,8.2], [1024,1366,12.8], [1366,1024,10.24], [360,800,4.5], [800,360,3.6],
    [390,844,4.875], [844,390,3.9], [430,932,5.375], [932,430,4.3],
  ])("%i × %i → %f", (w, h, u) => expect(sceneUnit(w, h)).toBeCloseTo(u));

  it("limits split seats by their own width and height", () => {
    expect(sceneUnit(480, 720, "seat")).toBe(10);
    expect(sceneUnit(960, 360, "seat")).toBe(10);
  });
});

describe("corner reservation in board coordinates", () => {
  const board = { left: 320, right: 2560 }; // left log
  it("fits between a pile cluster and partners wider than the scaled rail", () => {
    expect(freeBoardLane(board, [
      { left: 320, right: 680 }, { left: 1950, right: 2550 }, { left: 1820, right: 2550 },
    ])).toEqual({ left: 368, right: 748 });
  });
  it("chooses the other side when the rail is dragged across the board", () => {
    expect(freeBoardLane(board, [{ left: 400, right: 800 }])).toEqual({ left: 488, right: 0 });
    expect(freeBoardLane(board, [])).toEqual({ left: 0, right: 0 });
  });
});
