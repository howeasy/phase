import {
  TOKEN_FADE_MS,
  TOKEN_SOURCE_GLOW_BRIGHTNESS,
  TOKEN_SOURCE_GLOW_MS,
  tokenEntryDelayMs,
} from "../boardMotion.ts";
import { registerTokenArrival } from "../tokenArrival.ts";
import type { Choreography } from "../presenters/types.ts";

/**
 * CR 111.1: an effect puts tokens onto the battlefield. Each new token arrives
 * with a short fade-in and a slight grow (200 ms), staggered 70 ms apart, or
 * 45 ms in a large batch; the source glows softly as they land. No burst, ring
 * or spark attends them.
 */
export const presentTokenCreated: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "TokenCreated") return;
  const { classic, pace, reduceMotion, stepEffects, vfxQuality } = context;

  const { object_id: objectId, source_id: sourceId } = event.data;
  const batch = stepEffects.filter((stepEffect) => stepEffect.event.type === "TokenCreated");
  const index = Math.max(batch.indexOf(effect), 0);
  const delayMs = tokenEntryDelayMs(index, batch.length) * pace;
  registerTokenArrival(objectId, delayMs, TOKEN_FADE_MS * pace);

  if (reduceMotion || !(pace > 0)) return;
  // The source glows once as its tokens arrive. Nothing is delayed by it.
  if (index === 0) {
    const source = classic.cardElement(sourceId);
    if (source && typeof source.animate === "function" && vfxQuality !== "minimal") {
      source.animate(
        [
          { filter: "brightness(1)" },
          { filter: `brightness(${TOKEN_SOURCE_GLOW_BRIGHTNESS})`, offset: 0.5 },
          { filter: "brightness(1)" },
        ],
        { duration: TOKEN_SOURCE_GLOW_MS * pace, easing: "ease-in-out" },
      );
    }
  }
};
