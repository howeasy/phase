import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  useIsPendingChoiceSource,
  usePendingChoiceRing,
  usePendingChoiceRingClass,
} from "../useIsPendingChoiceSource.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";

/**
 * 441 §2/§4 — the source ring's class composition. Amounts and colours come
 * from the approved spec; the neighbouring animation tests mock
 * `useReducedMotion` the same way (`AnimationOverlay.cardVfx.test.tsx`).
 */
const motionState = vi.hoisted(() => ({ reduced: false }));

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useReducedMotion: () => motionState.reduced,
}));

const RING_SHADOW = "shadow-[0_0_14px_4px_rgba(103,232,249,0.55)]";

function chooseFor(objectId: number) {
  act(() => {
    useUiStore.setState({ pendingAbilityChoice: { objectId, actions: [] } });
  });
}

beforeEach(() => {
  motionState.reduced = false;
  useUiStore.setState({ pendingAbilityChoice: null });
  usePreferencesStore.setState({
    animationSpeedMultiplier: 1,
    vfxQuality: "full",
    confirmActivations: false,
  });
});

afterEach(() => {
  cleanup();
  motionState.reduced = false;
  useUiStore.setState({ pendingAbilityChoice: null });
  usePreferencesStore.setState({
    animationSpeedMultiplier: 1,
    vfxQuality: "full",
    confirmActivations: false,
  });
});

describe("useIsPendingChoiceSource", () => {
  it("is false with no pending choice and for every other object", () => {
    expect(renderHook(() => useIsPendingChoiceSource(7)).result.current).toBe(false);

    chooseFor(7);
    expect(renderHook(() => useIsPendingChoiceSource(8)).result.current).toBe(false);
    expect(renderHook(() => useIsPendingChoiceSource(null)).result.current).toBe(false);
    expect(renderHook(() => useIsPendingChoiceSource(undefined)).result.current).toBe(false);
  });

  it("is true for the source and for a representative that covers it", () => {
    chooseFor(7);
    expect(renderHook(() => useIsPendingChoiceSource(7)).result.current).toBe(true);
    expect(
      renderHook(() => useIsPendingChoiceSource(1, [1, 7])).result.current,
    ).toBe(true);
  });
});

describe("usePendingChoiceRing", () => {
  it("reports a non-source surface with an empty ring and the transition decision", () => {
    const { result } = renderHook(() => usePendingChoiceRing(7));

    expect(result.current).toEqual({
      isSource: false,
      ringClass: "",
      transition: true,
    });
  });

  it("returns the ring for the source and a separate transition decision", () => {
    chooseFor(7);

    const { result } = renderHook(() => usePendingChoiceRing(7));

    expect(result.current.isSource).toBe(true);
    expect(result.current.ringClass).toContain("ring-cyan-300");
    expect(result.current.ringClass).toContain(RING_SHADOW);
    expect(result.current.transition).toBe(true);
    // The class string no longer carries the transition: the caller owns it so
    // an always-mounted overlay can animate opacity instead.
    expect(result.current.ringClass).not.toContain("transition-");
  });

  it("drops the transition decision under reduced motion or at speed 0", () => {
    chooseFor(7);
    motionState.reduced = true;
    expect(
      renderHook(() => usePendingChoiceRing(7)).result.current.transition,
    ).toBe(false);

    motionState.reduced = false;
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    expect(
      renderHook(() => usePendingChoiceRing(7)).result.current.transition,
    ).toBe(false);
  });

  it("keeps the ring but omits the glow under minimal vfx", () => {
    usePreferencesStore.setState({ vfxQuality: "minimal" });
    chooseFor(7);

    const { result } = renderHook(() => usePendingChoiceRing(7));

    expect(result.current.ringClass).toBe("ring-2 ring-cyan-300");
  });
});

describe("usePendingChoiceRingClass", () => {
  it("is empty when this card is not the source", () => {
    expect(renderHook(() => usePendingChoiceRingClass(7)).result.current).toBe("");
  });

  it("paints the steady cyan ring with the 150 ms shadow fade", () => {
    chooseFor(7);

    const { result } = renderHook(() => usePendingChoiceRingClass(7));

    expect(result.current).toContain("ring-2");
    expect(result.current).toContain("ring-cyan-300");
    expect(result.current).toContain(RING_SHADOW);
    expect(result.current).toContain("transition-shadow");
    expect(result.current).toContain("duration-150");
    // Static: no pulse or lift classes ever enter the string.
    expect(result.current).not.toContain("animate-pulse");
  });

  it("drops the transition under reduced motion", () => {
    motionState.reduced = true;
    chooseFor(7);

    const { result } = renderHook(() => usePendingChoiceRingClass(7));

    expect(result.current).toContain("ring-cyan-300");
    expect(result.current).not.toContain("transition-shadow");
  });

  it("drops the transition at animation speed 0", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    chooseFor(7);

    const { result } = renderHook(() => usePendingChoiceRingClass(7));

    expect(result.current).toContain("ring-cyan-300");
    expect(result.current).not.toContain("transition-shadow");
  });

  it("keeps the ring but drops the glow under minimal vfx", () => {
    usePreferencesStore.setState({ vfxQuality: "minimal" });
    chooseFor(7);

    const { result } = renderHook(() => usePendingChoiceRingClass(7));

    expect(result.current).toContain("ring-2");
    expect(result.current).toContain("ring-cyan-300");
    expect(result.current).not.toContain(RING_SHADOW);
  });

  it("clears when the choice closes", () => {
    chooseFor(7);
    const { result } = renderHook(() => usePendingChoiceRingClass(7));
    expect(result.current).not.toBe("");

    act(() => useUiStore.setState({ pendingAbilityChoice: null }));

    expect(result.current).toBe("");
  });
});
