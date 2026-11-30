import { shuffleRiffleTiming, momentScale } from "../gapsMotion.ts";
import type { Choreography } from "../presenters/types.ts";
import { FETCH_READ_MS } from "../boardMotion.ts";
import { afterLanding } from "../presentationTail.ts";
import { permanentSurface } from "../../components/animation/cardVfx/cardAnchors.ts";

/**
 * CR 701.24a: a library is shuffled. The pile splits and rejoins
 * once, cards start 12 ms apart (the last ends at 308 ms). Nothing here reads
 * a card or a position after the shuffle, so the split cannot hint at the new
 * order; reduced motion shows the committed pile at once.
 */
export const presentLibraryShuffle: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "PlayerPerformedAction" || event.data.action !== "ShuffledLibrary") {
    return;
  }
  const { classic, reduceMotion } = context;
  if (reduceMotion) return;

  const timeScale = momentScale(context, effect.pacing ?? 1);
  if (!(timeScale > 0)) return;

  // The step covers the last card's start; the riffle itself runs the same
  // 260 ms on every card, so the beat duration uses the full stagger.
  const duration = shuffleRiffleTiming(timeScale).totalMs;
  const mode = context.cardVfx.available ? "riffle" : "fade";
  const riffle = () => classic.spawnLibraryRiffle(event.data.player_id, timeScale, mode);
  if (effect.fetchedIds?.some(id => !permanentSurface(id)) &&
      afterLanding(context.snapshotSeq, FETCH_READ_MS * timeScale, duration, riffle)) return;
  context.holdStepFor?.(duration);
  riffle();
};
