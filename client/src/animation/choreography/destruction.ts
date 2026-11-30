import { hexToRgb } from "../../components/animation/particleEffects.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { getCardColors } from "../wubrgColors.ts";
import type { Choreography } from "../presenters/types.ts";
import { DEATH_SHATTER_MS } from "../types.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";
import { posedRect } from "../../components/animation/cardVfx/cardAnchors.ts";

/** Between a death's presentation and its shatter, its face may still load. */
const DEATH_IMAGE_READY_MAX_MS = 250;

export const presentDestruction: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "CreatureDestroyed" && event.type !== "PermanentSacrificed") return;
  const { classic, owningStepMs, pace, vfxQuality } = context;

  const { object_id } = event.data;
  const imageSnapshot = visiblePreEventSnapshot(object_id);
  const pos = classic.objectPosition(object_id);
  if (pos && vfxQuality !== "minimal") {
    const colors = imageSnapshot
      ? useGameStore.getState().gameState?.objects[object_id]?.color ?? []
      : [];
    const explosionColor = colors.length > 0 ? hexToRgb(getCardColors(colors)[0]) : undefined;
    classic.particles.explosion(pos.x, pos.y, explosionColor);
  }

  const snapshotRect = classic.snapshotRect(object_id);
  const registryRect = classic.registryRect(object_id);
  const rect = snapshotRect ?? registryRect;
  if (rect) {
    const position = posedRect(rect, classic.cardElement(object_id));
    if (
      vfxQuality !== "minimal" &&
      event.type === "CreatureDestroyed" &&
      imageSnapshot
    ) {
      const generation = useAnimationStore.getState().activeGeneration;
      const readinessDeadlineMs = Math.min(DEATH_IMAGE_READY_MAX_MS, owningStepMs * 0.75);
      const timeScale = pace * (effect.pacing ?? 1);
      context.holdStepFor?.(readinessDeadlineMs + DEATH_SHATTER_MS * timeScale);
      classic.queuePendingDeath({
        generation,
        snapshotSeq: context.snapshotSeq,
        snapshot: imageSnapshot,
        position,
        readinessDeadlineMs,
        timeScale,
      });
    } else {
      classic.spawnDeathClone(position, imageSnapshot?.cardName ?? null);
    }
  }
};
