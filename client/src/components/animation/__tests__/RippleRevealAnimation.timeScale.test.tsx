import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type { MillCard } from "../MillRevealAnimation.tsx";
import { RippleRevealAnimation } from "../RippleRevealAnimation.tsx";

let playback: MockInstance<Element["animate"]>;

vi.mock("../ResolvedAnimationImage.tsx", () => ({
  ResolvedAnimationImage: () => null,
}));

const CARDS: MillCard[] = [70, 71, 72].map((objectId) => ({
  objectId,
  snapshot: { objectId, cardName: `Ripple ${objectId}`, faceIndex: 0, isToken: false },
  colors: [],
}));

function ripple(cards: MillCard[], timeScale?: number) {
  const onComplete = vi.fn();
  const { container } = render(
    <RippleRevealAnimation
      cards={cards}
      from={{ x: 0, y: 0 }}
      timeScale={timeScale}
      onComplete={onComplete}
    />,
  );
  return { onComplete, container };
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

describe("RippleRevealAnimation timeScale", () => {
  it("scales the stagger, flight and hold together, keeping the same shape", () => {
    ripple(CARDS, 0.5);

    const transitions = playback.mock.calls.map(([, options]) => options as KeyframeAnimationOptions);
    // Three cards: 0 / 35 / 70 ms delays at half the 70 ms stagger.
    expect(transitions.map(transition => transition.delay)).toEqual([0, 35, 70]);
    // The flight and its 1200 ms hold compress to 760 ms from 1520 ms.
    const total = (320 + 1200) * 0.5;
    expect(transitions.map((transition) => transition.duration)).toEqual([total, total, total]);
    // The picture is unchanged: the same relative keyframe times.
    const frames = playback.mock.calls[0][0] as Keyframe[];
    expect(frames.map(frame => frame.offset)).toEqual([0, 320 / 1520, 0.9, 1]);
    expect(frames.map(frame => frame.opacity)).toEqual([0, 1, 1, 0]);
  });

  it("doesn't clear the fan before its last visible card completes", async () => {
    const { onComplete } = ripple(CARDS, 2);
    const flights = playback.mock.results.map(({ value }) => value as Animation);
    for (const flight of flights) flight.pause();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(onComplete).not.toHaveBeenCalled();
    await act(async () => { for (const flight of flights.slice(0, -1)) flight.finish(); });
    expect(onComplete).not.toHaveBeenCalled();
    await act(async () => flights[flights.length - 1].finish());
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("completes at once at timeScale 0 and renders nothing", () => {
    const { onComplete, container } = ripple(CARDS, 0);

    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("div")).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
