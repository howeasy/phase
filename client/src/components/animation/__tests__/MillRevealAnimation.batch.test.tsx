import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type { BatchTiming } from "../../../animation/batchTiming.ts";
import { type MillCard, MillRevealAnimation } from "../MillRevealAnimation.tsx";

let playback: MockInstance<Element["animate"]>;

function timings() {
  return playback.mock.calls.map(([, options]) => options as KeyframeAnimationOptions);
}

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
  return timings().map(timing => Number(timing.delay));
}

beforeEach(() => {
  vi.useFakeTimers();
  playback = vi.spyOn(Element.prototype, "animate");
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
    expect(delays()).toEqual([1840, 1840]);
    expect(timings()[0].duration).toBe(350);
  });

  it("keeps a lone card's flight as it was", () => {
    reveal({ index: 0 });

    expect(delays()[0]).toBe(0);
    expect(timings()[0].duration).toBe(350);
  });

  it("waits only the rest of its turn when a fallback starts late", () => {
    reveal({ index: 11, elapsedMs: 120 });

    const { delay, duration } = timings()[0];
    expect(delay).toBe(760);
    // The whole flight still plays.
    expect(duration).toBe(350);
  });

  it("starts at once but still flies in full when its turn has passed", () => {
    reveal({ index: 23, elapsedMs: 2_000 });

    const { delay, duration } = timings()[0];
    expect(delay).toBe(0);
    expect(duration).toBe(350);
  });

  it("places each card by its own index in the batch", () => {
    reveal({ index: 11 });

    // 11 gaps of 80 ms.
    expect(delays()[0]).toBe(880);
  });

  it("leaves a small batch on the same stagger as before", () => {
    reveal({ index: 2 });

    expect(delays()).toEqual([160, 160]);
  });

  it("keeps the reveal mounted through a late final frame", async () => {
    const done = reveal({ index: 23 });
    const animations = playback.mock.results.map(({ value }) => value as Animation);
    for (const animation of animations) animation.pause();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(done).not.toHaveBeenCalled();
    await act(async () => { for (const animation of animations) animation.finish(); });
    expect(done).toHaveBeenCalledOnce();
  });
});
