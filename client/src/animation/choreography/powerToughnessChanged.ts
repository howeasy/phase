import { useGameStore } from "../../stores/gameStore.ts";
import { PT_GLOW_MS } from "../types.ts";
import type { Choreography } from "../presenters/types.ts";

/** A pump reads warm; a shrink reads cold. Both are a soft halo, never a
 *  movement, so the glow cannot fight the card's layout animation. */
const INCREASE_SHADOW = "0 0 0 3px rgba(251,191,36,.95), 0 0 24px 10px rgba(251,191,36,.8)";
const DECREASE_SHADOW = "0 0 0 3px rgba(100,116,139,.95), 0 0 24px 10px rgba(71,85,105,.8)";
const INCREASE_OUTLINE = "2px solid rgba(251,191,36,.85)";
const DECREASE_OUTLINE = "2px solid rgba(100,116,139,.85)";
const NO_SHADOW = "0 0 0 0 rgba(0,0,0,0)";
/** Keeps the highlight visible even when a paced step is nearly instant. */
const MIN_DURATION_MS = 120;

/** The mock-up's rising "+3/+3": 900 ms, 50 px up, fading in its last part. */
const PT_FLOAT_MS = 900;
const PT_FLOAT_RISE_PX = 50;

const signed = (delta: number): string => (delta < 0 ? `−${-delta}` : `+${delta}`);

function ownAnimation(animation: Animation, signal?: AbortSignal, dispose?: () => void): void {
  const finish = () => {
    signal?.removeEventListener("abort", cancel);
    dispose?.();
  };
  const cancel = () => { animation.cancel(); finish(); };
  animation.onfinish = finish;
  animation.oncancel = finish;
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
}

/** A one-shot number over the card. It owns its element and removes it when
 *  its animation ends; reduced motion holds it still for the same time. */
function showDeltaFloat(
  card: HTMLElement,
  text: string,
  decreases: boolean,
  durationMs: number,
  still: boolean,
  lifetime?: AbortSignal,
): void {
  const rect = card.getBoundingClientRect();
  const label = document.createElement("span");
  label.textContent = text;
  label.setAttribute("data-pt-float", "");
  label.setAttribute("aria-hidden", "true");
  Object.assign(label.style, {
    position: "fixed",
    left: `${rect.left + rect.width / 2}px`,
    top: `${rect.top}px`,
    transform: "translate(-50%, -50%)",
    font: "700 28px 'Space Grotesk', system-ui, sans-serif",
    color: decreases ? "#fb7185" : "#4ade80",
    textShadow: "0 0 4px #000, 0 2px 6px rgba(0,0,0,.9)",
    pointerEvents: "none",
    whiteSpace: "nowrap",
    zIndex: "60",
  });
  if (typeof label.animate !== "function") return;
  document.body.appendChild(label);
  const rise = still ? 0 : PT_FLOAT_RISE_PX;
  const animation = label.animate(
    [
      { translate: "0 0", opacity: 1 },
      { translate: `0 ${-rise * 0.85}px`, opacity: 1, offset: 0.6 },
      { translate: `0 ${-rise}px`, opacity: 0 },
    ],
    { duration: durationMs, easing: "ease-out", fill: "forwards" },
  );
  ownAnimation(animation, lifetime, () => label.remove());
}

/** A collapsed member is represented by its own stamped occurrence, not the representative's epoch. */
function findPermanentElement(
  objectId: number,
  incarnation: number,
): HTMLElement | null {
  const direct = document.querySelector<HTMLElement>(`[data-permanent-card][data-object-id="${objectId}"]`);
  if (direct) return direct.dataset.objectIncarnation === String(incarnation) ? direct : null;
  return document.querySelector<HTMLElement>(`[data-permanent-card][data-grouped-occurrences~="${objectId}:${incarnation}"]`);
}

/**
 * The action boundary's settled power/toughness diff: a one-shot halo on the
 * pre-action card. It is presented before `commitEngineSnapshot`, so the
 * pre-event snapshot is the authority for which object occurrence the event
 * names (CR 400.7: a reused id is a different object).
 *
 * Only `kind === "BoundaryPresentation"` reaches here — the normalizer keeps
 * the SBA layer report (and every legacy event without a `kind`) non-visual.
 * The animation owns no timer or persistent class: WAAPI's default `fill`
 * reverts the card when the step ends.
 */
export const presentPowerToughnessChanged: Choreography = (effect, context) => {
  const { event } = effect;
  if (event.type !== "PowerToughnessChanged") return;
  const { object_id, incarnation, power_delta, toughness_delta, kind } = event.data;
  if (kind !== "BoundaryPresentation" || incarnation === undefined || !Number.isSafeInteger(incarnation)
      || incarnation < 0 || !Number.isSafeInteger(object_id)) return;
  const before = useGameStore.getState().gameState?.objects[object_id];
  if (!before || (before.incarnation ?? 0) !== incarnation) return;

  const element = findPermanentElement(object_id, incarnation);
  if (!element || typeof element.animate !== "function") return;

  // The glow outlasts its step so it is still lit when the new numbers land.
  // A step with no length of its own presents only the minimum flash.
  const duration = context.owningStepMs > 0
    ? Math.max(MIN_DURATION_MS, PT_GLOW_MS * context.pace * (effect.pacing ?? 1))
    : MIN_DURATION_MS;
  const decreases = power_delta + toughness_delta < 0;
  showDeltaFloat(
    element,
    `${signed(power_delta)}/${signed(toughness_delta)}`,
    decreases,
    duration * (PT_FLOAT_MS / PT_GLOW_MS),
    context.reduceMotion === true || context.vfxQuality === "minimal",
    context.presentationLifetime,
  );

  if (context.reduceMotion === true || context.vfxQuality === "minimal") {
    // A still frame: the outline occupies no layout space and does not move
    // the card, so the reduced-motion answer is the same signal at rest.
    // Both ends are given: a single keyframe would fade in from the card's own
    // outline instead of holding still.
    const outline = decreases ? DECREASE_OUTLINE : INCREASE_OUTLINE;
    ownAnimation(element.animate([{ outline }, { outline }], { duration }), context.presentationLifetime);
    return;
  }

  ownAnimation(element.animate(
    [
      { boxShadow: NO_SHADOW },
      { boxShadow: decreases ? DECREASE_SHADOW : INCREASE_SHADOW },
      { boxShadow: NO_SHADOW },
    ],
    { duration, easing: "ease-out" },
  ), context.presentationLifetime);
};
