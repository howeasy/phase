import type { GameState, LegalActionsResult, ViewerSnapshot } from "./types";

export type LocalViewer = number | "hotseat";

/**
 * Flatten the `ClientGameState { state, derived }` wire envelope produced
 * by the engine's WASM getters into the store-side `GameState` shape with
 * `derived` attached as an optional field. When the runtime returns a
 * plain `GameState` (older WASM build, post-state-loss sentinel), the
 * wrapped shape is absent and we pass through untouched.
 *
 * See `crates/engine/src/game/derived_views.rs`.
 */
export function unwrapClientGameState(raw: unknown): GameState {
  if (raw != null && typeof raw === "object" && "state" in raw) {
    const wrapped = raw as { state: GameState; derived?: GameState["derived"] };
    return { ...wrapped.state, derived: wrapped.derived ?? wrapped.state.derived };
  }
  return raw as GameState;
}

type SnapshotExports = {
  get_game_state(): GameState | { state: GameState; derived: GameState["derived"] } | null;
  get_legal_actions_for_viewer_js(viewer: number): LegalActionsResult | null;
  get_viewer_snapshot_js(viewer: number): ViewerSnapshot | null;
  get_hotseat_actor_js?(): number | undefined;
};

/** Both execution sites call this synchronously, including immediately after restore. */
export function readLocalSnapshot(wasm: SnapshotExports, viewer: LocalViewer) {
  if (viewer === "hotseat") {
    let actor = wasm.get_hotseat_actor_js?.();
    if (actor === undefined) {
      // Older WASM: read the submitter, not the active player. The second
      // projection must contain that seat's own state AND legal actions.
      const raw = wasm.get_game_state();
      if (!raw) throw new Error("NOT_INITIALIZED: get_game_state returned null");
      const state = "state" in raw ? raw.state : raw;
      actor = raw.derived?.priority_decision_bindings?.[0]?.authorized_actor ?? state.priority_player;
    }
    const snapshot = wasm.get_viewer_snapshot_js(actor);
    if (!snapshot) throw new Error("NOT_INITIALIZED: get_viewer_snapshot_js returned null");
    const { state, ...legalResult } = snapshot;
    return { state: { ...unwrapClientGameState(state), hotseatViewer: actor }, legalResult };
  }
  const state = wasm.get_game_state();
  const legalResult = wasm.get_legal_actions_for_viewer_js(viewer);
  if (!state || !legalResult) throw new Error("NOT_INITIALIZED: get_game_state/get_legal_actions_for_viewer_js returned null");
  return { state: unwrapClientGameState(state), legalResult };
}
