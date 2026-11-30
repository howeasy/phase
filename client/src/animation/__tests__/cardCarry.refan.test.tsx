/**
 * The resting fan angle lives inside the carry's single composed transform.
 * A hand that re-fans (a draw, a play, a reorder) must tween that angle over
 * the hand's own 250 ms instead of snapping it.
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface RefanOptions {
  duration?: number;
  delay?: number;
  ease?: string;
}

const animateMock = vi.hoisted(() =>
  vi.fn((_value: unknown, _target: string, _options: RefanOptions) => ({
    stop: vi.fn(),
  })),
);

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  return { ...actual, animate: animateMock };
});

import { CARD_CARRY_REFAN_DURATION_S, useCardCarry } from "../cardCarry.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";

beforeEach(() => {
  animateMock.mockClear();
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
});

// Unmount store subscribers before the next test resets animation speed;
// otherwise its predecessor's unfinished re-fan starts another tween.
afterEach(cleanup);

describe("fan angle re-fan", () => {
  it("takes the new angle before paint while veiled instead of replaying a re-fan", () => {
    const { result, rerender } = renderHook(
      ({ rotation }: { rotation: number }) => useCardCarry(rotation, 0, 0),
      { initialProps: { rotation: 4 } },
    );
    rerender({ rotation: -12 });
    expect(animateMock).not.toHaveBeenCalled();
    expect(result.current.transform.get()).toContain("rotate(-12deg)");
  });

  it("scales the re-fan's duration and delay by the speed preference", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 2 });
    const { rerender } = renderHook(
      ({ rotation }: { rotation: number }) => useCardCarry(rotation, 0.09),
      { initialProps: { rotation: 4 } },
    );
    rerender({ rotation: 8 });
    expect(animateMock.mock.calls[0][2]).toMatchObject({ duration: 0.5, delay: 0.18 });
  });

  it("tweens the composed transform over 250 ms when the fan angle changes", () => {
    const { rerender } = renderHook(
      ({ rotation }: { rotation: number }) => useCardCarry(rotation),
      { initialProps: { rotation: 4 } },
    );
    // Mounting at rest already publishes the composed transform; no tween.
    expect(animateMock).not.toHaveBeenCalled();

    rerender({ rotation: 8 });
    expect(animateMock).toHaveBeenCalledTimes(1);
    const [, target, options] = animateMock.mock.calls[0];
    expect(target).toContain("rotate(8deg)");
    expect(target).toContain("perspective(520px)");
    expect(options.duration).toBe(CARD_CARRY_REFAN_DURATION_S);
    expect(CARD_CARRY_REFAN_DURATION_S).toBe(0.25);
    expect(options.ease).toBe("easeInOut");
  });

  it("keeps the hand's per-card stagger in the re-fan tween", () => {
    const { rerender } = renderHook(
      ({ rotation }: { rotation: number }) => useCardCarry(rotation, 0.09),
      { initialProps: { rotation: 4 } },
    );
    rerender({ rotation: 8 });
    const [, , options] = animateMock.mock.calls[0];
    expect(options.delay).toBe(0.09);
  });
});
