import { createElement, type CSSProperties } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandDrawAnimation } from "../HandDrawAnimation";

const motionDiv = vi.hoisted(() => vi.fn((_props: {
  initial: Record<string, unknown>;
  animate: Record<string, number | number[]>;
  transition: { duration: number; delay: number };
  style: CSSProperties;
}) => null));
vi.mock("framer-motion", () => ({ motion: { div: motionDiv } }));
afterEach(cleanup);

describe("a Classic draw's final frame", () => {
  it("returns from the live card's size and angle at the full paced clock", () => {
    render(createElement(HandDrawAnimation, {
      from: { x: 300, y: 400 },
      fromPose: { x: 220, y: 288, width: 160, height: 224, angleDeg: -14 },
      to: { x: 0, y: 0, width: 80, height: 112, angleDeg: 0 },
      destination: "Library", snapshot: null, showBack: true,
      timeScale: 2, delayMs: 120, reduceMotion: false, onComplete: vi.fn(),
    }));
    const props = motionDiv.mock.lastCall![0];
    expect(props.initial).toMatchObject({ scaleX: 2, scaleY: 2, rotate: -14 });
    expect(props.animate.scaleX).toEqual([2, 1.14, 1]);
    expect(props.transition).toMatchObject({ duration: 0.9, delay: 0.24 });
  });

  it("fades a reduced-motion return out where it was, never at the library", () => {
    render(createElement(HandDrawAnimation, {
      from: { x: 300, y: 400 },
      fromPose: { x: 220, y: 288, width: 160, height: 224, angleDeg: -14 },
      to: { x: 0, y: 0, width: 80, height: 112 },
      destination: "Library", snapshot: null, showBack: true,
      timeScale: 1, delayMs: 0, reduceMotion: true, onComplete: vi.fn(),
    }));
    const props = motionDiv.mock.lastCall![0];
    expect(props.style).toMatchObject({ left: 220, top: 288, width: 160, height: 224 });
    expect(props.initial.opacity).toBe(1);
    expect(props.animate.opacity).toBe(0);
    expect(props.animate.x).toBeUndefined();
  });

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

  it("fades an offscreen seat cue beside life without a travelling arc or scale", () => {
    render(createElement(HandDrawAnimation, {
      from: { x: 598, y: 656 },
      to: { x: 586, y: 639, width: 24, height: 34, facingDeg: 180, cue: "seat" },
      ownerId: 1, snapshot: null, showBack: true, timeScale: 2, delayMs: 0,
      reduceMotion: false, onComplete: vi.fn(),
    }));
    const props = motionDiv.mock.lastCall![0];
    expect(props.style).toMatchObject({ left: 586, top: 639, width: 24, height: 34 });
    expect(props.initial).toMatchObject({ opacity: 0, rotate: 180 });
    expect(props.animate).toEqual({ opacity: 1, rotate: 180 });
    expect(props.transition.duration).toBe(0.9);
  });
});
