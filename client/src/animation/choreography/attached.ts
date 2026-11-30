import { useGameStore } from "../../stores/gameStore.ts";
import { ATTACH_TUCK_MS, momentScale } from "../gapsMotion.ts";
import type { Choreography } from "../presenters/types.ts";

/**
 * CR 701.3a: an Aura, Equipment or Fortification became attached. The
 * attachment tucks under its host where both are on screen (220 ms). The
 * engine's `Attached` event is the authority; a move from another zone is
 * already the `ZoneChanged` flight, so a missing board surface simply means
 * there is nothing to slide yet and the committed attachment shows it.
 */
export const presentAttached: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "Attached") return;
  const { classic, reduceMotion } = context;
  if (reduceMotion) return;

  const timeScale = momentScale(context, effect.pacing ?? 1);
  if (!(timeScale > 0)) return;

  const { attachment_id: attachmentId, target } = event.data;
  // Only an attachment already on the battlefield has a card to tuck. One
  // that entered this same action is still in a hand/stack surface before the
  // commit; its entry flight already carried it, so a slide now would show it
  // twice.
  const before = useGameStore.getState().gameState?.objects[attachmentId];
  if (before?.zone !== "Battlefield") return;
  if (!classic.objectRect(attachmentId)) return;
  context.holdStepFor?.(ATTACH_TUCK_MS * timeScale);
  classic.spawnAttachmentTuck(attachmentId, target, timeScale, context.snapshotSeq);
};
