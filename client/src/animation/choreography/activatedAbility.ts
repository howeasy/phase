import { ACTIVATED_ABILITY_COPY_MS, momentScale } from "../gapsMotion.ts";
import type { Choreography } from "../presenters/types.ts";
import { visiblePreEventSnapshot } from "./snapshots.ts";

/**
 * An activated ability became activated and, when it uses the stack, the
 * engine placed a stack object for it. The source stays where it is (it may
 * tap, which the permanent's own committed pose plays); a card-sized copy of it
 * glides from the source to the arriving stack entry in 220 ms. The engine
 * names that entry (`stack_entry`) so the flight veils exactly the entry it
 * carries instead of inferring one from the stack.
 *
 * A mana ability is non-visual (its mana already animates), and a legacy event
 * without a stack entry has nothing the flight could veil or land on: the
 * committed entry shows at once, with no separate copy. The stack's remaining
 * entries make room through their own 180 ms layout transition
 * (`BOARD_STACK_SLIDE_MS`), so this flight never animates them a second time.
 */
export const presentActivatedAbility: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "AbilityActivated") return;
  const { classic, reduceMotion } = context;
  if (reduceMotion) return;

  const stackEntryId = event.data.stack_entry;
  if (typeof stackEntryId !== "number") return;

  const timeScale = momentScale(context, effect.pacing ?? 1);
  if (!(timeScale > 0)) return;

  const sourceId = event.data.source_id;
  // Off screen there is no card to dip or measure; the committed entry shows
  // the result without a flight.
  if (!classic.objectRect(sourceId)) return;

  context.holdStepFor?.(ACTIVATED_ABILITY_COPY_MS * timeScale);
  classic.spawnAbilityCopy({
    sourceId,
    stackEntryId,
    snapshot: visiblePreEventSnapshot(sourceId),
    timeScale,
    snapshotSeq: context.snapshotSeq,
  });
};
