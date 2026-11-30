import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandDrawAnimation } from "../HandDrawAnimation";

const motionDiv = vi.hoisted(() => vi.fn((_props: { animate: { rotate: number | number[] } }) => null));
vi.mock("framer-motion", () => ({ motion: { div: motionDiv } }));
afterEach(cleanup);

describe("a Classic draw's final frame", () => {
  it.each([
    [{ angleDeg: -12, facingDeg: 0 }, false, -12],
    [{ angleDeg: -6, facingDeg: 180 }, false, 174],
    [{ angleDeg: -6, facingDeg: 180 }, true, 174],
    [{}, false, 0],
  ] as const)("lands at the fan angle and facing (%j; reduced motion: %s)", (slot, reduceMotion, expected) => {
    render(createElement(HandDrawAnimation, {
      from: { x: 30, y: 40 }, to: { x: 0, y: 0, width: 80, height: 112, ...slot },
      snapshot: null, showBack: true, timeScale: 1, delayMs: 0, reduceMotion, onComplete: vi.fn(),
    }));
    const rotation = motionDiv.mock.lastCall?.[0].animate.rotate;
    if (reduceMotion) expect(rotation).toBe(expected);
    else expect(Array.isArray(rotation) && rotation[rotation.length - 1]).toBe(expected);
  });
});
