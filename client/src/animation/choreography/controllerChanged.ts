import { useGameStore } from "../../stores/gameStore.ts";
import { CONTROL_MOMENT_MS, momentScale } from "../gapsMotion.ts";
import type { Choreography } from "../presenters/types.ts";

/**
 * CR 613.1b: a continuous effect changed a permanent's controller. The card
 * slides to the new controller's board (240 ms) and that board's rose edge
 * shows once (the first such move into it in this step). A mass change slides
 * every card but lights the board once.
 */
export const presentControllerChanged: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "ControllerChanged") return;
  const { classic, reduceMotion, stepEffects } = context;
  if (reduceMotion) return;

  const timeScale = momentScale(context, effect.pacing ?? 1);
  if (!(timeScale > 0)) return;

  const { object_id: objectId, new_controller: newController } = event.data;
  const before = useGameStore.getState().gameState?.objects[objectId];
  if (before?.zone !== "Battlefield") return;
  if (!classic.objectRect(objectId)) return;

  const firstIntoBoard = stepEffects.find(
    (stepEffect) =>
      stepEffect.event.type === "ControllerChanged"
      && stepEffect.event.data.new_controller === newController,
  );
  context.holdStepFor?.(CONTROL_MOMENT_MS * timeScale);
  classic.spawnControlSlide(
    objectId,
    newController,
    timeScale,
    firstIntoBoard === effect,
    context.snapshotSeq,
  );
};
