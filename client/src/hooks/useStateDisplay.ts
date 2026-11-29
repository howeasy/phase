import { useMemo } from "react";

import {
  useCanActForWaitingState,
  usePerspectivePlayerId,
  usePlayerId,
} from "../hooks/usePlayerId.ts";
import { useGameStore } from "../stores/gameStore.ts";
import { useMultiplayerStore } from "../stores/multiplayerStore.ts";
import { stateDisplayFor } from "../viewmodel/stateDisplay.ts";
import type { StateDisplay } from "../viewmodel/stateDisplay.ts";
import { rosePriorityClockKey, useRosePriorityLight } from "./useRosePriorityLight.ts";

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
  // shared clock. The clock is observed from the stores outside rendering, so
  // this component only reads the answer; a late mount reads the same elapsed
  // pause as the surfaces that were already showing it.
  const clockKey = rosePriorityClockKey(base.prioritySeat, sessionGeneration);
  const roseLit = useRosePriorityLight(clockKey);
  // The pause gates only the rose priority presentation. An armed auto-pass
  // and the local seat's emerald light stay immediate, and the clock keeps
  // running underneath them.
  const pausingRose =
    base.status.kind === "priority" && base.light.tone === "rose";
  return useMemo(
    () => (pausingRose && !roseLit ? { ...base, priorityRoseLit: false } : base),
    [base, pausingRose, roseLit],
  );
}
