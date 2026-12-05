import type { GameState } from "../adapter/types";

/**
 * The engine publishes `derived.pass_destination: null` when it withholds the
 * pass from the viewer at a priority window (the seat already passed this
 * window, the viewer is not the authorized submitter, or a shortened-shortcut
 * latch is set). The Pass Priority, Pass turn and Resolve buttons
 * (ActionButton) and the Space shortcut read this one answer, so none of them
 * offers a PassPriority the engine would reject. Enter deliberately does not:
 * it sends SetAutoPass, which the engine accepts for a seat that already
 * passed (a shared-team teammate stores a standing preference), so a null
 * destination does not mean it would be rejected. Resolve All does not read
 * this either (unchanged and out of scope here). Absent (an older writer) is
 * not withheld.
 */
export function isPassWithheld(state: GameState | null | undefined): boolean {
  // The engine publishes `pass_destination: null` for every waiting state that is not a priority window (declare
  // attackers, blockers, choices ...); that is not a withheld pass. While attackers or blockers are being declared the
  // engine still accepts SetAutoPass with UntilTurnBoundary (what Enter sends), and rejects UntilStackEmpty. Only a Priority window with a null destination is withheld.
  return state?.waiting_for?.type === "Priority" && state.derived?.pass_destination === null;
}
