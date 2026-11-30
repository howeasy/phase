import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveGridRows } from "../useResolvedGridRows.ts";
import {
  defaultFlexLayout,
  usePreferencesStore,
  type FlexLayoutConfig,
} from "../../stores/preferencesStore.ts";

describe("resolveGridRows", () => {
  it("resizes both bands as shares; split panes own their top band", () => {
    const bands = { top: 8, bottom: 30 };
    expect(resolveGridRows(bands)).toBe("minmax(min-content,8%) minmax(0,1fr) minmax(0,30%)");
    expect(resolveGridRows(bands, true)).toBe("0px minmax(0,1fr) minmax(0,30%)");
  });
});

describe("preferencesStore flex layout actions", () => {
  beforeEach(() => {
    act(() => usePreferencesStore.getState().resetFlexLayout());
  });

  it("defaults to the zero-offset 'default' preset", () => {
    expect(usePreferencesStore.getState().flexLayout).toEqual(defaultFlexLayout());
  });

  it("flips activePreset to 'custom' on a manual band resize", () => {
    act(() => usePreferencesStore.getState().setFlexBand("top", 9));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.gridBands.top).toBe(9);
    expect(flexLayout.activePreset).toBe("custom");
  });

  it("flips activePreset to 'custom' on a manual widget drag", () => {
    act(() => usePreferencesStore.getState().setFlexWidgetOffset("stackPanel", { dx: 10, dy: -20 }));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.widgets.stackPanel).toEqual({ dx: 10, dy: -20 });
    expect(flexLayout.activePreset).toBe("custom");
  });

  it("keys opponent-HUD offsets per table size and leaves the other size untouched", () => {
    act(() => usePreferencesStore.getState().setFlexOpponentHudOffset("multiplayer", { dx: 5, dy: 5 }));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.opponentHudByTableSize.multiplayer).toEqual({ dx: 5, dy: 5 });
    expect(flexLayout.opponentHudByTableSize.oneVsOne).toBeUndefined();
    expect(flexLayout.activePreset).toBe("custom");
  });

  it("sets the lands↔support ratio and flips to 'custom'", () => {
    act(() => usePreferencesStore.getState().setFlexLandSupportRatio(0.65));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.landSupportRatio).toBeCloseTo(0.65, 5);
    expect(flexLayout.activePreset).toBe("custom");
  });

  it("clamps the lands↔support ratio so neither column starves", () => {
    act(() => usePreferencesStore.getState().setFlexLandSupportRatio(0.95));
    expect(usePreferencesStore.getState().flexLayout.landSupportRatio).toBe(0.8);
    act(() => usePreferencesStore.getState().setFlexLandSupportRatio(0.05));
    expect(usePreferencesStore.getState().flexLayout.landSupportRatio).toBe(0.2);
  });

  it("sets a per-zone scale, clamps it to the readable range, and flips to 'custom'", () => {
    act(() => usePreferencesStore.getState().setFlexScale("stack", 1.4));
    let { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.scales?.stack).toBeCloseTo(1.4, 5);
    expect(flexLayout.activePreset).toBe("custom");
    // Over- and under-shoots clamp to [0.5, 2].
    act(() => usePreferencesStore.getState().setFlexScale("summaryTile", 5));
    act(() => usePreferencesStore.getState().setFlexScale("stack", 0.1));
    flexLayout = usePreferencesStore.getState().flexLayout;
    expect(flexLayout.scales?.summaryTile).toBe(2);
    expect(flexLayout.scales?.stack).toBe(0.5);
  });

  it("sets the middle-row cell order and flips to 'custom'", () => {
    act(() => usePreferencesStore.getState().setFlexMiddleRowOrder(["command", "lands", "support"]));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.middleRowOrder).toEqual(["command", "lands", "support"]);
    expect(flexLayout.activePreset).toBe("custom");
  });

  it("sets a cell's alignment and flips to 'custom'", () => {
    act(() => usePreferencesStore.getState().setFlexCellAlign("lands", "center"));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.cellAlign).toEqual({ lands: "center" });
    expect(flexLayout.activePreset).toBe("custom");
  });

  it("reset clears the ratio, order, and scales back to defaults", () => {
    act(() => {
      usePreferencesStore.getState().setFlexLandSupportRatio(0.7);
      usePreferencesStore.getState().setFlexScale("stack", 1.5);
      usePreferencesStore.getState().setFlexMiddleRowOrder(["command", "support", "lands"]);
      usePreferencesStore.getState().setFlexCellAlign("support", "start");
    });
    act(() => usePreferencesStore.getState().resetFlexLayout());
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.landSupportRatio).toBe(0.5);
    expect(flexLayout.scales).toEqual({});
    expect(flexLayout.cellAlign).toEqual({});
    expect(flexLayout.middleRowOrder).toEqual(["lands", "support", "command"]);
    expect(flexLayout.activePreset).toBe("default");
  });

  it("applies a preset wholesale, including the opponent HUD, and sets its id", () => {
    // Seed a manual opponent-HUD offset, then apply a preset that doesn't carry one.
    act(() => usePreferencesStore.getState().setFlexOpponentHudOffset("oneVsOne", { dx: 40, dy: 0 }));
    const preset: FlexLayoutConfig = {
      gridBands: { top: 10, bottom: 14 },
      widgets: {},
      opponentHudByTableSize: {},
      activePreset: "layout2",
    };
    act(() => usePreferencesStore.getState().applyFlexPreset(preset));
    const { flexLayout } = usePreferencesStore.getState();
    expect(flexLayout.activePreset).toBe("layout2");
    // Preset is authoritative: it wiped the manual opponent-HUD offset.
    expect(flexLayout.opponentHudByTableSize).toEqual({});
    expect(flexLayout.gridBands.top).toBe(10);
  });

  it("deep-clones an applied preset so the constant can't be mutated through the store", () => {
    const preset: FlexLayoutConfig = {
      gridBands: { top: 10, bottom: 14 },
      widgets: {},
      opponentHudByTableSize: {},
      activePreset: "layout2",
    };
    act(() => usePreferencesStore.getState().applyFlexPreset(preset));
    act(() => usePreferencesStore.getState().setFlexBand("top", 25));
    // The preset constant is unchanged despite the post-apply store mutation.
    expect(preset.gridBands.top).toBe(10);
  });

  it("reset returns to the default preset and clears every offset", () => {
    act(() => {
      usePreferencesStore.getState().setFlexWidgetOffset("logPanel", { dx: 1, dy: 1 });
      usePreferencesStore.getState().setFlexBand("bottom", 25);
    });
    act(() => usePreferencesStore.getState().resetFlexLayout());
    expect(usePreferencesStore.getState().flexLayout).toEqual(defaultFlexLayout());
  });
});

describe("preferencesStore v15→v16 migration", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("seeds the default flexLayout for a legacy store that lacks it", async () => {
    // A v15 blob with no flexLayout key, in the shape zustand/persist writes.
    localStorage.setItem(
      "phase-preferences",
      JSON.stringify({ state: { cardSize: "large", stackDockSide: "left" }, version: 15 }),
    );

    await act(async () => {
      await usePreferencesStore.persist.rehydrate();
    });

    const state = usePreferencesStore.getState();
    // The pre-existing field survived migration...
    expect(state.cardSize).toBe("large");
    // ...and the absent flexLayout was seeded to the default, resolving to the
    // identical grid as before the feature existed.
    expect(state.flexLayout).toEqual(defaultFlexLayout());
    expect(resolveGridRows(state.flexLayout.gridBands, false)).toBe(resolveGridRows(defaultFlexLayout().gridBands));
  });
});
