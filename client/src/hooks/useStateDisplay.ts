import { useMemo } from "react";

import {
  useCanActForWaitingState,
  usePerspectivePlayerId,
  usePlayerId,
} from "../hooks/usePlayerId.ts";
import { useGameStore } from "../stores/gameStore.ts";
import { useMultiplayerStore } from "../stores/multiplayerStore.ts";
import { rosePriorityKey, stateDisplayFor } from "../viewmodel/stateDisplay.ts";
import type { StateDisplay } from "../viewmodel/stateDisplay.ts";
import { useRosePriorityLight } from "./useRosePriorityLight.ts";

/**
 * Store adapter for the pure `stateDisplayFor()` projection. Every surface
 * that lights a seat, pulses a plate, or words the status pill reads this hook,
 * so the authorities (`usePerspectivePlayerId`, `useCanActForWaitingState`,
 * `usePlayerId`) cannot drift between them.
 *
 * The projection is keyed on the RENDERED perspective (the seat drawn at the
 * bottom); the armed auto-pass mode is keyed on the REAL seat, because the
 * engine stores it under the client that armed it. Under CR 723 turn control
 * those are different players.
 */
export function useStateDisplay(): StateDisplay {
  const gameState = useGameStore((s) => s.gameState);
  const waitingFor = useGameStore((s) => s.waitingFor);
  const gameMode = useGameStore((s) => s.gameMode);
  const isSpectator = useMultiplayerStore((s) => s.isSpectator);
  const perspective = usePerspectivePlayerId();
  const localPlayerId = usePlayerId();
  const canActLocal = useCanActForWaitingState();
  const autoPass = gameState?.auto_pass?.[localPlayerId];
  // A replaced game is a new pause: the clock never carries a wait across
  // sessions, even when the same seat holds priority in both.
  const sessionGeneration = useGameStore((s) => s.gameSessionGeneration);

  const base = useMemo(
    () => stateDisplayFor({
      gameState,
      waitingFor,
      perspective,
      canActLocal,
      autoPass,
      spectating: isSpectator || gameMode === "spectate",
    }),
    [
      gameState,
      waitingFor,
      perspective,
      canActLocal,
      autoPass,
      isSpectator,
      gameMode,
    ],
  );
  // The rose seat light on an ordinary priority window waits for the one
  // shared clock. A late mount reads the same elapsed pause as the surfaces
  // that were already showing it; a change of seat restarts it there.
  const key = rosePriorityKey(base);
  const clockKey = key === null ? null : `${sessionGeneration}:${key}`;
  const roseLit = useRosePriorityLight(clockKey);
  return useMemo(
    () => (clockKey === null || roseLit ? base : { ...base, priorityRoseLit: false }),
    [base, clockKey, roseLit],
  );
}
