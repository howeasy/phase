import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { Suspense, StrictMode, startTransition, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useZoneCollapse, type ZoneCollapseDecision } from "../useZoneCollapse.ts";

interface Props {
  count: number;
  splitOverview?: boolean;
  rowKey?: string | null;
}

function useCollapse({ count, splitOverview = false, rowKey = "own" }: Props) {
  return useZoneCollapse("support", count, splitOverview, rowKey);
}

describe("useZoneCollapse", () => {
  let restoreWindow: () => void;
  let restorePreferences: () => void;

  beforeEach(() => {
    const descriptors = (["innerWidth", "innerHeight"] as const).map(
      (key) => [key, Object.getOwnPropertyDescriptor(window, key)] as const,
    );
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    restoreWindow = () => {
      for (const [key, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(window, key, descriptor);
        else Reflect.deleteProperty(window, key);
      }
    };
    const { collapseLands, collapseSupport } = usePreferencesStore.getState();
    usePreferencesStore.setState({ collapseLands: "auto", collapseSupport: "auto" });
    restorePreferences = () => usePreferencesStore.setState({ collapseLands, collapseSupport });
  });

  afterEach(() => {
    cleanup();
    restoreWindow();
    restorePreferences();
  });

  it("keeps hysteresis across group-count jitter near the threshold", () => {
    const { result, rerender } = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 9 },
    });
    expect(result.current).toEqual({ threshold: 8, collapsed: true });

    rerender({ count: 7 });
    expect(result.current.collapsed, "one merged stack stays collapsed").toBe(true);
    rerender({ count: 6 });
    expect(result.current.collapsed, "a real clear-out re-expands the row").toBe(false);
    rerender({ count: 7 });
    expect(result.current.collapsed, "an inline row does not collapse below the threshold").toBe(false);
    rerender({ count: 9 });
    expect(result.current.collapsed).toBe(true);
  });

  it.each([
    { label: "null", persisted: null },
    { label: "an unknown string", persisted: "legacy" },
  ])("treats a persisted $label collapse preference as auto through hydration and jitter", async ({ persisted }) => {
    const key = "phase-preferences";
    const previous = localStorage.getItem(key);
    try {
      localStorage.setItem(key, JSON.stringify({
        version: 43,
        state: { collapseSupport: persisted },
      }));
      await act(async () => {
        await usePreferencesStore.persist.rehydrate();
      });
      const { result, rerender } = renderHook<ZoneCollapseDecision, Props>(useCollapse, {
        initialProps: { count: 9 },
      });
      expect(result.current).toEqual({ threshold: 8, collapsed: true });

      rerender({ count: 7 });
      expect(result.current.collapsed, "one merged stack stays collapsed").toBe(true);
      rerender({ count: 6 });
      expect(result.current.collapsed, "a real clear-out re-expands the row").toBe(false);
    } finally {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
  });

  it("re-decides from scratch when the split threshold changes", () => {
    const { result, rerender } = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 7, splitOverview: true },
    });
    expect(result.current).toEqual({ threshold: 4, collapsed: true });

    // Seven groups would still be collapsed under the eight-group hysteresis
    // (7 > 6); a threshold change decides fresh instead (7 > 8 is false).
    rerender({ count: 7, splitOverview: false });
    expect(result.current).toEqual({ threshold: 8, collapsed: false });

    rerender({ count: 9, splitOverview: false });
    expect(result.current.collapsed).toBe(true);
    rerender({ count: 7, splitOverview: true });
    expect(result.current).toEqual({ threshold: 4, collapsed: true });
  });

  it("re-decides from scratch when the compact-width threshold changes", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 900 });
    const { result } = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 7 },
    });
    expect(result.current).toEqual({ threshold: 4, collapsed: true });

    act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
      window.dispatchEvent(new Event("resize"));
    });
    expect(result.current).toEqual({ threshold: 8, collapsed: false });
  });

  it("clears history when the row is absent or switches rows", () => {
    const { result, rerender } = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 9, rowKey: "own" },
    });
    expect(result.current.collapsed).toBe(true);
    rerender({ count: 7, rowKey: "own" });
    expect(result.current.collapsed).toBe(true);

    rerender({ count: 7, rowKey: null });
    expect(result.current.collapsed).toBe(false);
    rerender({ count: 7, rowKey: "own" });
    expect(result.current.collapsed, "an absent row clears its history").toBe(false);

    rerender({ count: 9, rowKey: "own" });
    expect(result.current.collapsed).toBe(true);
    rerender({ count: 7, rowKey: "own" });
    expect(result.current.collapsed).toBe(true);
    rerender({ count: 7, rowKey: "opponent" });
    expect(result.current.collapsed, "a different row starts fresh").toBe(false);
  });

  it("starts fresh after a remount", () => {
    const first = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 9 },
    });
    expect(first.result.current.collapsed).toBe(true);
    first.rerender({ count: 7 });
    expect(first.result.current.collapsed).toBe(true);
    first.unmount();

    const second = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 7 },
    });
    expect(second.result.current.collapsed).toBe(false);
  });

  it("applies on, off and auto overrides and records their result for auto", () => {
    const { result, rerender } = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 9 },
    });
    expect(result.current.collapsed).toBe(true);
    rerender({ count: 7 });
    expect(result.current.collapsed, "the auto history is still collapsed at seven groups").toBe(true);

    act(() => usePreferencesStore.setState({ collapseSupport: "off" }));
    expect(result.current.collapsed, "off overrides a crowded count").toBe(false);
    act(() => usePreferencesStore.setState({ collapseSupport: "auto" }));
    expect(result.current.collapsed, "auto decides from the inline history the off override recorded").toBe(false);

    act(() => usePreferencesStore.setState({ collapseSupport: "on" }));
    expect(result.current.collapsed, "on overrides an inline seven-group row").toBe(true);
    act(() => usePreferencesStore.setState({ collapseSupport: "auto" }));
    expect(result.current.collapsed, "auto still sees the collapsed history the on override recorded").toBe(true);

    act(() => usePreferencesStore.setState({ collapseSupport: "on" }));
    rerender({ count: 1 });
    expect(result.current.collapsed, "on overrides a small count").toBe(true);
    act(() => usePreferencesStore.setState({ collapseSupport: "off" }));
    rerender({ count: 9 });
    expect(result.current.collapsed, "off overrides a crowded count").toBe(false);
  });

  it("converges under StrictMode's double render", () => {
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
    const { result, rerender } = renderHook<ReturnType<typeof useCollapse>, Props>(useCollapse, {
      initialProps: { count: 9 },
      wrapper,
    });
    expect(result.current).toEqual({ threshold: 8, collapsed: true });
    rerender({ count: 7 });
    expect(result.current.collapsed).toBe(true);
    rerender({ count: 6 });
    expect(result.current.collapsed).toBe(false);
  });

  it("does not let an abandoned concurrent render seed the next committed decision", async () => {
    const pending = new Promise<void>(() => {});
    const renders: number[] = [];

    function Probe({ count, suspend }: { count: number; suspend: boolean }) {
      const { collapsed } = useCollapse({ count });
      renders.push(count);
      if (suspend) throw pending;
      return <output data-testid="probe" data-collapsed={String(collapsed)} />;
    }

    function Harness() {
      const [probe, setProbe] = useState({ count: 9, suspend: false });
      return (
        <>
          <button type="button" onClick={() => startTransition(() => setProbe({ count: 6, suspend: true }))}>
            transition
          </button>
          <button type="button" onClick={() => setProbe({ count: 7, suspend: false })}>
            urgent
          </button>
          <Suspense fallback={<div data-testid="fallback" />}>
            <Probe count={probe.count} suspend={probe.suspend} />
          </Suspense>
        </>
      );
    }

    const { getByRole, getByTestId } = render(<Harness />);
    expect(getByTestId("probe")).toHaveAttribute("data-collapsed", "true");

    await act(async () => {
      getByRole("button", { name: "transition" }).click();
    });
    await waitFor(() => expect(renders).toContain(6));
    expect(getByTestId("probe"), "the suspended transition keeps the old row").toHaveAttribute("data-collapsed", "true");

    await act(async () => {
      getByRole("button", { name: "urgent" }).click();
    });
    expect(
      getByTestId("probe"),
      "the abandoned render's collapsed=false transition is not the committed history",
    ).toHaveAttribute("data-collapsed", "true");
  });
});
