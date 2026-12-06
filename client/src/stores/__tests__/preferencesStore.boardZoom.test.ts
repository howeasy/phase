import { afterEach, describe, expect, it } from "vitest";

import { usePreferencesStore } from "../preferencesStore";

const initial = usePreferencesStore.getState();
afterEach(() => usePreferencesStore.setState(initial, true));

describe("board zoom preference", () => {
  it("defaults to no stored zoom and gestures on", () => {
    expect(initial.boardZoomBySeat).toEqual({});
    expect(initial.boardZoomGestures).toBe(true);
  });

  it("clamps what it stores, per seat", () => {
    usePreferencesStore.getState().setBoardZoom(1, 9);
    usePreferencesStore.getState().setBoardZoom(2, 0.01);
    expect(usePreferencesStore.getState().boardZoomBySeat).toEqual({ "1": 1.5, "2": 0.6 });
  });

  it("round-trips through persistence and drops malformed saved values", async () => {
    const persist = usePreferencesStore.persist;
    localStorage.setItem(
      persist.getOptions().name!,
      JSON.stringify({
        state: { boardZoomBySeat: { "0": 1.3, "1": "big", "2": 99, "3": 1 }, boardZoomGestures: "yes" },
        version: 43,
      }),
    );
    await persist.rehydrate();
    const state = usePreferencesStore.getState();
    expect(state.boardZoomBySeat).toEqual({ "0": 1.3, "2": 1.5 });
    expect(state.boardZoomGestures).toBe(true);
  });

  it("reset-all returns the zoom to defaults", () => {
    usePreferencesStore.getState().setBoardZoom(0, 1.2);
    usePreferencesStore.getState().resetAllPreferences();
    expect(usePreferencesStore.getState().boardZoomBySeat).toEqual({});
  });
});
