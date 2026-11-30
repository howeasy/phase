import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BatchTiming } from "../../../animation/batchTiming.ts";
import { type MillCard, MillRevealAnimation } from "../MillRevealAnimation.tsx";

interface CardMotion {
  children?: ReactNode;
  transition?: { duration: number; delay: number; times: number[] };
}

/** Every motion.div transition, recorded instead of animated. */
const motions = vi.hoisted(() => ({ cards: [] as CardMotion[] }));

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  // The factory is hoisted above this file's imports, so React can only be
  // reached through a dynamic import here.
  const { createElement } = await import("react");
  function MockMotionDiv(props: CardMotion) {
    motions.cards.push(props);
    return createElement("div", null, props.children);
  }
  return { ...actual, motion: { div: MockMotionDiv } };
});

vi.mock("../ResolvedAnimationImage.tsx", () => ({
  ResolvedAnimationImage: () => null,
}));

const CARD: MillCard = {
  objectId: 70,
  snapshot: { objectId: 70, cardName: "Milled", faceIndex: 0, isToken: false },
  colors: [],
};

function reveal(timing: BatchTiming) {
  const onComplete = vi.fn();
  render(
    <MillRevealAnimation
      cards={[CARD]}
      timing={timing}
      from={{ x: 0, y: 0 }}
      to={{ x: 100, y: 100 }}
      onComplete={onComplete}
    />,
  );
  return onComplete;
}

function delays(): number[] {
  return motions.cards.map((motion) => motion.transition!.delay);
}

beforeEach(() => {
  vi.useFakeTimers();
  motions.cards.length = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("MillRevealAnimation batch timing", () => {
  it("keeps every card's 80 ms gap, however many are milled", () => {
    reveal({ index: 23 });

    // 23 gaps of 80 ms, then the whole 350 ms flight; never compressed.
    expect(delays()[0]).toBeCloseTo(1.84, 8);
    expect(delays()[1]).toBeCloseTo(1.84, 8);
    expect(motions.cards[0]?.transition?.duration).toBeCloseTo(0.35, 8);
  });

  it("keeps a lone card's flight as it was", () => {
    reveal({ index: 0 });

    expect(delays()[0]).toBe(0);
    expect(motions.cards[0]?.transition?.duration).toBeCloseTo(0.35, 8);
  });

  it("waits only the rest of its turn when a fallback starts late", () => {
    reveal({ index: 11, elapsedMs: 120 });

    const { delay, duration } = motions.cards[0]!.transition!;
    expect(delay).toBeCloseTo(0.76, 8);
    // The whole flight still plays.
    expect(duration).toBeCloseTo(0.35, 8);
  });

  it("starts at once but still flies in full when its turn has passed", () => {
    reveal({ index: 23, elapsedMs: 2_000 });

    const { delay, duration } = motions.cards[0]!.transition!;
    expect(delay).toBe(0);
    expect(duration).toBeCloseTo(0.35, 8);
  });

  it("places each card by its own index in the batch", () => {
    reveal({ index: 11 });

    // 11 gaps of 80 ms.
    expect(delays()[0]).toBeCloseTo(0.88, 8);
  });

  it("leaves a small batch on the same stagger as before", () => {
    reveal({ index: 2 });

    expect(delays()).toEqual([0.16, 0.16]);
  });

  it("finishes the safety deadline at the full delay, not a compressed one", () => {
    const onComplete = reveal({ index: 23 });

    // 1840 ms delay + 350 ms flight + 500 ms buffer, plus rounding slack.
    act(() => {
      vi.advanceTimersByTime(2_689);
    });
    expect(onComplete).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
