import { useGameStore } from "../../stores/gameStore.ts";
import { TRANSFORM_TOTAL_MS, momentScale } from "../gapsMotion.ts";
import type { Choreography } from "../presenters/types.ts";
import { visiblePostEventSnapshot, visiblePreEventSnapshot } from "./snapshots.ts";
import { posedRect } from "../../components/animation/cardVfx/cardAnchors.ts";

/**
 * CR 701.27a: a double-faced permanent transforms; CR 701.27b: a face-up
 * permanent is turned face down. A face-down permanent turning face up is the
 * same in-place turn (the engine's `TurnedFaceUp` event). All of them are one
 * moment: the card turns over where it lies (130 ms to edge-on, the face
 * changes, 130 ms back, one thin light edge). Counters and attachments are
 * board state and stay put. `Transformed`, `TurnedFaceUp` and `TurnedFaceDown`
 * are the engine's typed facts; nothing is inferred from the object's face.
 */
export const presentTransformed: Choreography = (effect, context) => {
  const { event } = effect;
  if (
    event.type !== "Transformed"
    && event.type !== "TurnedFaceUp"
    && event.type !== "TurnedFaceDown"
  ) {
    return;
  }
  const { classic, reduceMotion } = context;
  const { object_id: objectId } = event.data;

  // Reduced motion shows the committed face at once; instant speed never
  // reaches a presentation at all.
  if (reduceMotion) return;
  const timeScale = momentScale(context, effect.pacing ?? 1);
  if (!(timeScale > 0)) return;

  // Only a battlefield permanent turns where it lies. A double-faced card in
  // any other zone changes face when it enters, not here.
  const beforeObject = useGameStore.getState().gameState?.objects[objectId];
  if (beforeObject?.zone !== "Battlefield") return;
  const rect = classic.objectRect(objectId);
  if (!rect) return;
  const before = visiblePreEventSnapshot(objectId);
  const after = visiblePostEventSnapshot(objectId);
  // Both faces hidden is a card this viewer cannot see on either side; a
  // turn between two identical backs would be motion for nothing.
  if (!before && !after) return;

  context.holdStepFor?.(TRANSFORM_TOTAL_MS * timeScale);
  classic.spawnCardTurn({
    objectId,
    position: posedRect(rect, classic.cardElement(objectId)),
    before,
    after,
    timeScale,
    // The Classic style keeps the 260 ms beat as a plain cross-fade.
    mode: context.cardVfx.available ? "turn" : "fade",
    snapshotSeq: context.snapshotSeq,
  });
};
