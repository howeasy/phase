import type { ObjectId, PendingCast, WaitingFor } from "../adapter/types.ts";

/**
 * The object id of the cast the engine has in flight, if any.
 *
 * The engine stores a cast in one of two places, and the frontend must read
 * the same authority the engine wrote:
 *
 * - Most casting prompts embed the cast in the prompt itself
 *   (`WaitingFor::pending_cast_ref`: targeting, modes, X, cost choices, ...).
 *   This is the single engine authority for those variants
 *   (`crates/engine/src/types/game_state.rs::pending_cast_ref`).
 * - The external payment prompts (`ManaPayment`, `ManaSourceSelection`,
 *   `PhyrexianPayment`) keep it on `GameState::pending_cast` instead, so
 *   multiplayer visibility filtering can hide mid-payment detail. That mirror
 *   is also the fallback for any prompt whose variant carries no inline cast.
 */
export function pendingCastObjectId(
  waitingFor: WaitingFor | null | undefined,
  pendingCast?: PendingCast | null,
): ObjectId | null {
  const inline = inlinePendingCast(waitingFor);
  if (inline) return inline.object_id;
  return pendingCast?.object_id ?? null;
}

function inlinePendingCast(
  waitingFor: WaitingFor | null | undefined,
): PendingCast | null {
  if (!waitingFor) return null;
  switch (waitingFor.type) {
    case "ActivationCostOneOfChoice":
    case "ChooseAnnouncingOpponent":
    case "ChooseGiftRecipient":
    case "ChooseXValue":
    case "TargetSelection":
    case "ModeChoice":
    case "OptionalCostChoice":
    case "CostTypeChoice":
    case "SpliceOffer":
    case "DefilerPayment":
    case "OrderCostReductions":
    case "BlightChoice":
    case "HarmonizeTapChoice":
      return waitingFor.data.pending_cast;
    case "CollectEvidenceChoice":
      return waitingFor.data.resume.type === "Casting"
        ? waitingFor.data.resume.data.pending_cast
        : null;
    case "PayCost": {
      const resume = waitingFor.data.resume;
      if (resume.type === "Spell" || resume.type === "SpellCost") {
        return resume.Spell;
      }
      return null;
    }
    default:
      return null;
  }
}
