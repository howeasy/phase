import { create } from "zustand";
import { persist } from "zustand/middleware";

import { GAME_DEVICE_OVERRIDE_KEY } from "../constants/storage";
import type { GameDeviceTier } from "../utils/deviceLayout";

/**
 * The manual game-device-tier override (COORDINATION item 105), kept in its
 * own store and its own localStorage key rather than inside
 * `usePreferencesStore`'s portable `phase-preferences` blob.
 *
 * This overrides a *hardware* classification, not a play-style preference —
 * see {@link GAME_DEVICE_OVERRIDE_KEY}'s doc comment. Keeping it in a
 * separate persisted store, the same way `llmStore.ts` isolates endpoint
 * credentials, means neither `backup.ts`'s export/import nor
 * `cloudSyncStore.ts`'s pull/push ever see this key: there is nothing to
 * remember to strip, because it was never part of the portable payload.
 */
interface GameDeviceOverrideState {
  gameDeviceOverride: "auto" | GameDeviceTier;
  setGameDeviceOverride: (tier: "auto" | GameDeviceTier) => void;
}

export const useGameDeviceOverrideStore = create<GameDeviceOverrideState>()(
  persist(
    (set) => ({
      gameDeviceOverride: "auto",
      setGameDeviceOverride: (tier) => set({ gameDeviceOverride: tier }),
    }),
    {
      name: GAME_DEVICE_OVERRIDE_KEY,
      version: 0,
      merge: (persisted, current) => {
        const saved = (persisted as Partial<GameDeviceOverrideState> | null)?.gameDeviceOverride;
        return {
          ...current,
          gameDeviceOverride: saved === "desktop" || saved === "tablet" || saved === "phone" ? saved : "auto",
        };
      },
    },
  ),
);
