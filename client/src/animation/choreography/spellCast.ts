import { castAnnounced } from "../../components/animation/cardVfx/cardFlightSpecs.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import type { Choreography } from "../presenters/types.ts";
import { takeReleaseOrigin } from "../releaseOrigin.ts";
import { visiblePostEventSnapshot } from "./snapshots.ts";

export const presentSpellCast: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "SpellCast") return;
  const { classic, pace, vfxQuality } = context;

  const { object_id } = event.data;
  // A clicked cast starts from the hand's slot; a dragged one starts where the
  // player let it go (the recorded release point, if any).
  const released = takeReleaseOrigin(object_id);
  const pos = released
    ? { x: released.centerX, y: released.centerY }
    : classic.objectPosition(object_id);
  if (pos) {
    const snapshot = visiblePostEventSnapshot(object_id);
    // Under the New style a spell announced in an earlier batch already flew to
    // the stack; a cast then has nothing left to show.
    const flown =
      useAnimationStore.getState().cardVfxReady &&
      castAnnounced(object_id, useGameStore.getState().gameState);
    if (vfxQuality !== "minimal") {
      // The mock-up adds no burst to a cast: the glide to the stack is the
      // whole effect.
      if (!flown) {
        const stackPos = { x: window.innerWidth * 0.75, y: window.innerHeight * 0.4 };
        classic.spawnCastArc(
          pos,
          stackPos,
          snapshot,
          "cast",
          Math.min(1, pace),
          object_id,
          context.snapshotSeq,
        );
      }
    }
  }
};
