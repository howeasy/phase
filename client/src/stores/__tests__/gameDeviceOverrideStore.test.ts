import { describe, expect, it } from "vitest";

import { useGameDeviceOverrideStore } from "../gameDeviceOverrideStore";

describe("gameDeviceOverrideStore", () => {
  it("persists a forced tier under its own device-local key and normalizes malformed or stale state", async () => {
    const store = useGameDeviceOverrideStore;
    const key = "phase-game-device-override";
    const initial = store.getState();
    try {
      store.getState().setGameDeviceOverride("tablet");
      const saved = JSON.parse(localStorage.getItem(key)!);
      expect(saved.state.gameDeviceOverride).toBe("tablet");

      store.setState(store.getInitialState());
      expect(store.getState().gameDeviceOverride).toBe("auto");
      localStorage.setItem(key, JSON.stringify(saved));
      await store.persist.rehydrate();
      expect(store.getState().gameDeviceOverride).toBe("tablet");

      for (const invalid of [undefined, "phone-landscape", 1]) {
        saved.state.gameDeviceOverride = invalid;
        localStorage.setItem(key, JSON.stringify(saved));
        await store.persist.rehydrate();
        expect(store.getState().gameDeviceOverride).toBe("auto");
      }
    } finally {
      store.setState(initial);
      localStorage.removeItem(key);
    }
  });

  it("is absent from the phase-preferences localStorage blob", () => {
    useGameDeviceOverrideStore.getState().setGameDeviceOverride("phone");
    try {
      const portable = localStorage.getItem("phase-preferences");
      expect(portable === null || !portable.includes("gameDeviceOverride")).toBe(true);
    } finally {
      useGameDeviceOverrideStore.getState().setGameDeviceOverride("auto");
    }
  });
});
