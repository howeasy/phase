import {
  TOKEN_FADE_MS,
  TOKEN_SOURCE_GLOW_MS,
  tokenArrivalDelayMs,
} from "../boardMotion.ts";
import { registerTokenArrival } from "../tokenArrival.ts";
import { expectArrivalMount } from "../presentationTail.ts";
import type { Choreography } from "../presenters/types.ts";

/**
 * CR 111.1: an effect puts tokens onto the battlefield. Each new token arrives
 * with a short fade-in and a slight grow, after the source's 120 ms lead;
 * the source glows softly as they land. No burst, ring or spark attends them.
 *
 * The tokens' cards mount only when the action commits, so this registers the
 * entrance schedule (and the batch's one glow) for the mount to start. It is
 * not timed from here: a long step must not age the entrance out before the
 * cards exist, and the glow must start with the first card, not before it.
 */
export const presentTokenCreated: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "TokenCreated") return;
  const { reduceMotion, stepEffects, vfxQuality } = context;
  const pace = context.pace * (effect.pacing ?? 1);
  if (reduceMotion || pace <= 0) return;
  if (context.snapshotSeq > 0) expectArrivalMount(context.snapshotSeq);

  const { object_id: objectId, source_id: sourceId } = event.data;
  const batch = stepEffects.filter((stepEffect) => stepEffect.event.type === "TokenCreated");
  const index = Math.max(batch.indexOf(effect), 0);
  const delayMs = tokenArrivalDelayMs(index, false) * pace;
  // One key per batch so every token of it shares the same single glow; the
  // first card to mount claims it. A key built from the batch's first token id
  // distinguishes a later batch from the same source.
  const firstEvent = batch[0]?.event;
  const firstTokenId =
    firstEvent && firstEvent.type === "TokenCreated" ? firstEvent.data.object_id : objectId;
  const glow = vfxQuality === "minimal"
    ? undefined
    : {
        key: `token-glow:${sourceId}:${firstTokenId}`,
        sourceId,
        durationMs: TOKEN_SOURCE_GLOW_MS * pace,
      };
  // Only a mounted, collapsed pile uses the swarm stagger. A busy step of
  // independent tokens must never accelerate their individual entrances.
  registerTokenArrival(objectId, delayMs, TOKEN_FADE_MS * pace, context.snapshotSeq, glow, tokenArrivalDelayMs(index, true) * pace);
};
