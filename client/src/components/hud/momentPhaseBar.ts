import { createContext, useContext } from "react";
import { create } from "zustand";

import type { PlayerId } from "../../adapter/types.ts";

/**
 * True inside the local slim phase bar, the only HUD owner whose arriving badge
 * defers its bar space until the first fold paint. Legacy and opponent HUDs
 * keep their existing pending slot.
 */
export const MomentPhaseBarContext = createContext(false);

export function useInMomentPhaseBar(): boolean {
  return useContext(MomentPhaseBarContext);
}

interface MomentPhaseBarLayoutState {
  /** Mounted local phase bars, keyed by seat. */
  owners: Record<number, number | undefined>;
  /** The fold cue whose real layout pass has settled for each local bar. */
  settled: Record<number, { cueId: number; revision: number } | undefined>;
  revision: number;
}

/**
 * Layout handshake between the local phase bar and the big moment. The bar
 * publishes only after its fit ladder has settled for the fold cue, so the
 * fold measures the actual landing DOM once instead of racing a layout pass.
 */
export const useMomentPhaseBarLayout = create<MomentPhaseBarLayoutState>(() => ({
  owners: {}, settled: {}, revision: 0,
}));

export function claimMomentPhaseBar(playerId: PlayerId): () => void {
  const state = useMomentPhaseBarLayout.getState();
  useMomentPhaseBarLayout.setState({
    owners: { ...state.owners, [playerId]: (state.owners[playerId] ?? 0) + 1 },
  });
  return () => {
    const current = useMomentPhaseBarLayout.getState();
    const count = (current.owners[playerId] ?? 0) - 1;
    const owners = { ...current.owners };
    const settled = { ...current.settled };
    if (count > 0) owners[playerId] = count;
    else {
      delete owners[playerId];
      delete settled[playerId];
    }
    useMomentPhaseBarLayout.setState({ owners, settled });
  };
}

export function useMomentPhaseBarOwned(playerId: PlayerId): boolean {
  return useMomentPhaseBarLayout((state) => (state.owners[playerId] ?? 0) > 0);
}

export function publishMomentPhaseBarLayout(playerId: PlayerId, cueId: number): void {
  const state = useMomentPhaseBarLayout.getState();
  if (state.settled[playerId]?.cueId === cueId) return;
  const revision = state.revision + 1;
  useMomentPhaseBarLayout.setState({
    revision,
    settled: { ...state.settled, [playerId]: { cueId, revision } },
  });
}

export function useMomentPhaseBarSettled(playerId: PlayerId, cueId: number | undefined): number {
  return useMomentPhaseBarLayout((state) =>
    cueId !== undefined && state.settled[playerId]?.cueId === cueId ? state.settled[playerId]!.revision : 0);
}
