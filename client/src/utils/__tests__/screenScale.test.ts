import { afterEach, describe, expect, it } from "vitest";

import { screenScale } from "../screenScale.ts";

const initial = { width: window.innerWidth, height: window.innerHeight };

function size(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

describe("screenScale", () => {
  afterEach(() => size(initial.width, initial.height));

  it.each([
    [390, 844, 1],
    [1366, 768, 1],
    [1920, 1080, 1],
    [2560, 1440, 4 / 3],
    [3440, 1440, 4 / 3],
    [3840, 2160, 2],
    [5120, 2160, 2],
  ])("scales %ix%i by %f", (width, height, expected) => {
    size(width, height);
    expect(screenScale()).toBeCloseTo(expected);
  });
});
