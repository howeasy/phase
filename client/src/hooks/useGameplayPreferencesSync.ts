import { useEffect } from "react";

import type {
  EngineAdapter,
  PhaseStop,
  PriorityPassingMode,
} from "../adapter/types";
import { dispatchActionForGameSession } from "../game/dispatch";
import { useGameStore } from "../stores/gameStore";
import { usePreferencesStore } from "../stores/preferencesStore";
import { getPlayerId } from "./usePlayerId";

/**
 * The mode the engine must hold for this player.
 *
 * CR 117.1: Full Control is a standing refusal to give up any priority window,
 * so it has to be engine state, not a frontend flag. An auto-pass session
 * another player installed (Resolve All) is driven inside the engine's own
 * priority loop and never consults a client, so a purely local toggle could not
 * stop it. The persisted preference is the one selected mode; it is sent once
 * per engine session and whenever it changes, never re-sent because the engine
 * interrupted it.
 */
function effectivePriorityPassingMode(): PriorityPassingMode {
  return usePreferencesStore.getState().priorityPassingMode;
}

type LastSent = {
  adapter: EngineAdapter;
  generation: number;
  rewind: number;
  stops?: readonly PhaseStop[];
  mode?: PriorityPassingMode;
  /** Un-card actions opt-in last sent; absent means the engine default (off). */
  unCardActions?: boolean;
};

// Module-scoped so React StrictMode remounts cannot resend preferences for the
// same live engine lifecycle. `gameSessionGeneration` is monotonically unique,
// so a genuine init/resume/reset always invalidates this cache even when both
// the adapter object and game id are reused.
let lastSent: LastSent | null = null;
let syncRequested = false;
let syncInFlight = false;

function phaseStopsEqual(a: readonly PhaseStop[], b: readonly PhaseStop[]): boolean {
  return a.length === b.length
    && a.every((value, index) =>
      value.phase === b[index]?.phase && value.scope === b[index]?.scope,
    );
}

function isCurrentSession(adapter: EngineAdapter, generation: number): boolean {
  const game = useGameStore.getState();
  return (
    game.adapter === adapter
    && game.gameSessionGeneration === generation
    && game.gameState !== null
  );
}

function successfulSendFor(adapter: EngineAdapter, generation: number): LastSent {
  const { rewindCount: rewind, gameState } = useGameStore.getState();
  if (lastSent?.adapter === adapter && lastSent.generation === generation) {
    if (lastSent.rewind === rewind) return lastSent;
    // Same engine, different timeline. Its snapshot, not a receipt from
    // the abandoned timeline, says which standing preferences it holds.
    const actor = getPlayerId();
    lastSent = {
      adapter, generation, rewind,
      mode: gameState?.priority_passing_modes?.[actor] ?? "Standard",
      stops: gameState?.phase_stops?.[actor] ?? [],
      unCardActions: gameState?.un_actions?.enabled_players?.includes(actor) ?? false,
    };
  } else {
    lastSent = { adapter, generation, rewind };
  }
  return lastSent;
}

async function drainGameplayPreferenceSync(): Promise<void> {
  if (syncInFlight) return;
  syncInFlight = true;

  try {
    while (syncRequested) {
      syncRequested = false;

      const {
        adapter,
        gameSessionGeneration: generation,
        gameState,
        viewerInteraction,
      } = useGameStore.getState();
      if (!adapter || !gameState) continue;
      // The engine refuses preference changes while a shortcut offer is open; the commit that
      // closes it re-runs this sync.
      if (viewerInteraction?.waitingForKind.preferencesFrozen) continue;

      const stops = usePreferencesStore.getState().phaseStops;
      const mode = effectivePriorityPassingMode();
      const sent = successfulSendFor(adapter, generation);

      // Restore Full Control before sending any other changed preference.
      const modeFirst = sent.mode !== undefined && sent.mode !== mode;
      if (!modeFirst && (!sent.stops || !phaseStopsEqual(sent.stops, stops))) {
        try {
          await dispatchActionForGameSession(
            { type: "SetPhaseStops", data: { stops: [...stops] } },
            adapter,
            generation,
          );
        } catch {
          // dispatchAction reports engine failures. Leave this value unsent so
          // the next store notification can retry it.
          continue;
        }

        const currentStops = usePreferencesStore.getState().phaseStops;
        if (isCurrentSession(adapter, generation) && phaseStopsEqual(currentStops, stops)) {
          sent.stops = stops.slice();
        } else {
          syncRequested = true;
          continue;
        }
      }

      if (!isCurrentSession(adapter, generation)) {
        syncRequested = true;
        continue;
      }

      const currentMode = effectivePriorityPassingMode();
      if (currentMode !== mode) {
        syncRequested = true;
        continue;
      }

      if (sent.mode !== mode) {
        try {
          await dispatchActionForGameSession(
            { type: "SetPriorityPassingMode", data: { mode } },
            adapter,
            generation,
          );
        } catch {
          // As above, a rejected dispatch must remain retryable.
          continue;
        }

        if (
          isCurrentSession(adapter, generation)
          && effectivePriorityPassingMode() === mode
        ) {
          sent.mode = mode;
          if (modeFirst) syncRequested = true;
        } else {
          syncRequested = true;
        }
      }

      // Un-card actions (silver-border sets): the engine prompts and offers
      // nothing to a player who has not opted in, so the opt-in is engine state.
      // Explicitly synchronize the preference whenever it has not yet been sent
      // for this session, ensuring a resumed session with un-card actions enabled
      // honors an off preference.
      const unCardActions = usePreferencesStore.getState().unCardActionsEnabled;
      if (unCardActions !== sent.unCardActions) {
        try {
          await dispatchActionForGameSession(
            { type: "UnAction", data: { action: { type: "SetEnabled", data: { enabled: unCardActions } } } },
            adapter,
            generation,
          );
        } catch {
          // As above, a rejected dispatch must remain retryable.
          continue;
        }

        if (
          isCurrentSession(adapter, generation)
          && usePreferencesStore.getState().unCardActionsEnabled === unCardActions
        ) {
          sent.unCardActions = unCardActions;
        } else {
          syncRequested = true;
        }
      }
    }
  } finally {
    syncInFlight = false;
    // A notification can land after the loop condition but before the flag is
    // cleared. Make sure that request is not stranded.
    if (syncRequested) void drainGameplayPreferenceSync();
  }
}

function sendGameplayPreferences(): void {
  syncRequested = true;
  void drainGameplayPreferenceSync();
}

/** Push engine-owned gameplay preferences once per game lifecycle and whenever
 * either preference changes. Mount exactly once in `GameProvider`. */
export function useGameplayPreferencesSync(): void {
  useEffect(() => {
    const unsubGame = useGameStore.subscribe(
      (state) => [
        state.adapter,
        state.gameSessionGeneration,
        state.gameState !== null,
        state.engineCommitEpoch,
      ] as const,
      sendGameplayPreferences,
      { fireImmediately: true },
    );
    const unsubPreferences = usePreferencesStore.subscribe(sendGameplayPreferences);

    return () => {
      unsubGame();
      unsubPreferences();
    };
  }, []);
}
