import { create } from "zustand";

export type CommanderCastLook = "commander" | "signature";
export interface CommanderCastBurstState {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly look: CommanderCastLook;
  readonly key: number;
}
interface CommanderCastState {
  bursts: readonly CommanderCastBurstState[];
  show: (burst: Omit<CommanderCastBurstState, "key">) => void;
  remove: (key: number) => void;
  clear: () => void;
}
let sequence = 0;
/** A cast removes its command-zone surface. The board overlay, not that
 * departing surface, must own the finite release burst. */
export const useCommanderCastStore = create<CommanderCastState>((set) => ({
  bursts: [],
  show: (burst) => set((state) => ({ bursts: [...state.bursts, { ...burst, key: ++sequence }] })),
  remove: (key) => set((state) => ({ bursts: state.bursts.filter((burst) => burst.key !== key) })),
  clear: () => set({ bursts: [] }),
}));
