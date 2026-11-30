import type { GameAction, ObjectId, TargetRef, WaitingFor } from "../adapter/types.ts";
import { getWaitingForObjectChoiceIds, getWaitingForPlayerChoiceIds } from "./gameStateView.ts";

/** Translate one engine-offered pick, without evaluating target rules. Clicks
 * and drops use the same authority. Null/skip keeps its explicit button path. */
export function submissionForPrompt(
  prompt: WaitingFor | null | undefined,
  target: TargetRef,
): GameAction | null {
  if (prompt?.type === "EquipTarget") {
    return "Object" in target && prompt.data.valid_targets.includes(target.Object)
      ? { type: "Equip", data: { equipment_id: prompt.data.equipment_id, target_id: target.Object } }
      : null;
  }
  const offered = "Object" in target
    ? getWaitingForObjectChoiceIds(prompt).includes(target.Object)
    : getWaitingForPlayerChoiceIds(prompt).includes(target.Player);
  return offered ? { type: "ChooseTarget", data: { target } } : null;
}
export function promptSourceId(prompt: WaitingFor | null): ObjectId | undefined {
  switch (prompt?.type) {
    case "TargetSelection": return prompt.data.pending_cast.object_id;
    case "TriggerTargetSelection":
    case "ExploreChoice":
    case "PopulateChoice":
    case "ReturnAsAuraTarget":
    case "ChooseTokenHost": return prompt.data.source_id;
    case "EquipTarget": return prompt.data.equipment_id;
    default: return undefined;
  }
}
