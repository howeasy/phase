import { afterEach, describe, expect, it } from "vitest";

import {
  RELEASE_ORIGIN_TTL_MS,
  clearReleaseOrigin,
  clearReleaseOrigins,
  peekReleaseOrigin,
  rememberReleaseFromElement,
  rememberReleaseOrigin,
  takeReleaseOrigin,
} from "../releaseOrigin.ts";

const ORIGIN = {
  centerX: 320,
  centerY: 640,
  width: 80,
  height: 112,
  angleDeg: 4,
};

afterEach(() => {
  clearReleaseOrigins();
});

describe("release origins", () => {
  it("hands a recorded release point to exactly one presentation", () => {
    rememberReleaseOrigin(7, ORIGIN, 1000);
    expect(takeReleaseOrigin(7, 1001)).toEqual({ ...ORIGIN, atMs: 1000 });
    expect(takeReleaseOrigin(7, 1002)).toBeNull();
  });

  it("lets a fallback inspect the point without consuming it", () => {
    rememberReleaseOrigin(7, ORIGIN, 1000);
    expect(peekReleaseOrigin(7, 1001)).toEqual({ ...ORIGIN, atMs: 1000 });
    expect(takeReleaseOrigin(7, 1001)).toEqual({ ...ORIGIN, atMs: 1000 });
  });

  it("drops a release older than the TTL", () => {
    rememberReleaseOrigin(7, ORIGIN, 1000);
    expect(takeReleaseOrigin(7, 1000 + RELEASE_ORIGIN_TTL_MS + 1)).toBeNull();
  });

  it("forgets a release when the card is lifted again", () => {
    rememberReleaseOrigin(7, ORIGIN, 1000);
    clearReleaseOrigin(7);
    expect(takeReleaseOrigin(7, 1001)).toBeNull();
  });

  it("measures the dragged card's live pose and rotation", () => {
    const element = document.createElement("div");
    element.style.transform = "translate3d(12px, -40px, 0) rotate(-6deg)";
    element.getBoundingClientRect = () => ({
      left: 100,
      top: 200,
      width: 80,
      height: 112,
      right: 180,
      bottom: 312,
      x: 100,
      y: 200,
      toJSON: () => ({}),
    }) as DOMRect;

    rememberReleaseFromElement(7, element, 1000);

    expect(takeReleaseOrigin(7, 1001)).toEqual({
      centerX: 140,
      centerY: 256,
      width: 80,
      height: 112,
      angleDeg: -6,
      atMs: 1000,
    });
  });

  it("ignores an element with no laid-out size", () => {
    const element = document.createElement("div");
    rememberReleaseFromElement(7, element, 1000);
    expect(takeReleaseOrigin(7, 1001)).toBeNull();
  });
});
