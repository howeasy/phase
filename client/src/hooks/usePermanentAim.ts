import type { AttackTarget, ObjectId } from "../adapter/types.ts";
import { dispatchActionWithOutcome } from "../game/dispatch.ts";
import { canPickBlocker, canToggleBlock, currentBlockEdit, toggleBlock, type BlockDraft } from "../game/choiceDraft";
import { isEmptyPlaySurfaceAtPoint, targetRefAtPoint } from "../game/targetRefAtPoint.ts";
import { HAND_PLAY_THRESHOLD_PX } from "../game/cardGesture/release.ts";
import { useGameStore } from "../stores/gameStore.ts";
import { useUiStore } from "../stores/uiStore.ts";
import { attackTargetsForAttacker } from "../utils/combat.ts";
import { promptSourceId, submissionForPrompt } from "../viewmodel/promptSubmission.ts";
import { useAimDrag, type AimPoint } from "./useAimDrag.ts";
import { getCanActForWaitingState } from "./usePlayerId.ts";

/** Stages the same selections as clicks. The existing Confirm controls submit
 * complete declarations; only the engine validates declaration-wide rules. */
export function usePermanentAim(objectId: ObjectId, grouped: boolean, { offer, assignments, canAct }: BlockDraft) {
  const prompt = useGameStore((s) => s.waitingFor);
  const blocked = useUiStore((s) => s.boardChoiceLayerActive);
  const combatMode = useUiStore((s) => s.combatMode);
  const enabled = canAct && !blocked && !grouped && (
    (combatMode === "blockers" && canPickBlocker(offer, assignments, objectId))
    || (combatMode === "attackers" && prompt?.type === "DeclareAttackers" && prompt.data.valid_attacker_ids.includes(objectId))
    || promptSourceId(prompt) === objectId
  );
  const resolve = (point: AimPoint, offset: AimPoint) => {
    const live = useGameStore.getState().waitingFor;
    if (live !== prompt || !getCanActForWaitingState()) return null;
    const target = targetRefAtPoint(point.x, point.y);
    if (live?.type === "DeclareBlockers") {
      return currentBlockEdit(offer, assignments) && target && "Object" in target
        && canToggleBlock(offer, assignments, objectId, target.Object)
        ? { kind: "block" as const, attacker: target.Object } : null;
    }
    if (live?.type === "DeclareAttackers") {
      if (useUiStore.getState().combatMode !== "attackers") return null;
      const offered = attackTargetsForAttacker(objectId, live.data.valid_attack_targets_by_attacker, live.data.valid_attack_targets ?? []);
      const chosen: AttackTarget | undefined = offered.find((choice) => target && (
        choice.type === "Player" ? "Player" in target && target.Player === choice.data
          : "Object" in target && target.Object === choice.data
      ));
      if (chosen) return { kind: "attack" as const, target: chosen };
      // Empty-board upward selection is equivalent to clicking the attacker;
      // the target picker still owns any unresolved defender choice.
      return target === null && isEmptyPlaySurfaceAtPoint(point.x, point.y)
        && offset.y <= HAND_PLAY_THRESHOLD_PX && offered.length > 0
        ? { kind: "attack" as const, target: undefined } : null;
    }
    const action = target ? submissionForPrompt(live, target) : null;
    return action ? { kind: "prompt" as const, action } : null;
  };
  const gesture = useAimDrag({
    enabled,
    identity: prompt?.type === "DeclareBlockers" ? assignments : prompt,
    accepts: (point, offset) => resolve(point, offset) !== null,
    drop: (point, offset) => {
      const result = resolve(point, offset);
      if (!result) return;
      const ui = useUiStore.getState();
      switch (result.kind) {
        case "block":
          if (toggleBlock(offer, assignments, objectId, result.attacker)) ui.setPendingBlocker(null);
          return;
        case "attack":
          ui.stageAttacker(objectId, result.target);
          return;
        case "prompt": return dispatchActionWithOutcome(result.action);
      }
    },
  });
  return { ...gesture, enabled };
}
