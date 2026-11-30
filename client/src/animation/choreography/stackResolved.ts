import type { ObjectId, Zone } from "../../adapter/types.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { resolvePileSeat } from "../../viewmodel/gameStateView.ts";
import { ALL_TARGETS_FIZZLE_TOTAL_MS } from "../allTargetsFizzle.ts";
import { momentScale } from "../gapsMotion.ts";
import type { Choreography, ClassicPresenter, Point } from "../presenters/types.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";

/**
 * Where the fizzled card lands: its paired move's destination surface. A
 * destination with no on-screen pile or seat falls back to the owner's plate,
 * and an ability (`null`) has no drop at all.
 */
function destinationPoint(
  zone: Zone | null | undefined,
  objectId: ObjectId,
  classic: ClassicPresenter,
): Point | null {
  if (zone == null) return null;
  const state = useGameStore.getState().gameState;
  const ownerId =
    state?.objects[objectId]?.owner
    ?? useAnimationStore.getState().animationNewState?.objects[objectId]?.owner
    ?? 0;
  if (zone === "Graveyard") {
    const pile = classic.pileRect("graveyard", resolvePileSeat(state, "graveyard", ownerId));
    if (pile) return classic.center(pile);
  } else if (zone === "Exile") {
    const pile = classic.exilePileRect(ownerId);
    if (pile) return classic.center(pile);
  } else if (zone === "Library") {
    const pile = classic.pileRect("library", resolvePileSeat(state, "library", ownerId));
    if (pile) return classic.center(pile);
  }
  const plate = classic.playerHudRect(ownerId);
  return plate ? classic.center(plate) : null;
}

/**
 * CR 608.2b: every target was illegal, so the spell or ability did not
 * resolve. The rose shake plays where the stack entry sits; a spell's card
 * then drops to the zone its paired move reported. This is deliberately not
 * the countered fizzle (`spellCountered.ts`): that one greys and thins upward.
 *
 * Reduced motion and speed 0 present nothing: the committed state already
 * shows the destination, and the entry leaves the stack when the step commits.
 */
export const presentStackResolved: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "StackResolved" || event.data.outcome !== "AllTargetsIllegal") return;
  const { classic, reduceMotion } = context;
  if (reduceMotion) return;
  // Presentation speed, the effect's category pacing, and the step's own
  // budget in one clock, so the fizzle ends when its beat does.
  const timeScale = momentScale(context, effect.pacing ?? 1, ALL_TARGETS_FIZZLE_TOTAL_MS);
  if (!(timeScale > 0)) return;

  const objectId = event.data.object_id;
  const rect = classic.objectRect(objectId);
  if (!rect) return;
  // An ability's stack entry shows its source's face; a spell's shows itself.
  const stackEntry = useGameStore
    .getState()
    .gameState?.stack.find((entry) => entry.id === objectId);
  const snapshotId = stackEntry && stackEntry.kind.type !== "Spell"
    ? stackEntry.source_id
    : objectId;
  classic.spawnAllTargetsFizzle({
    objectId,
    position: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    snapshot: visiblePreEventSnapshot(snapshotId),
    destination: destinationPoint(effect.fizzleDestination, objectId, classic),
    pace: timeScale,
    snapshotSeq: context.snapshotSeq,
  });
};
