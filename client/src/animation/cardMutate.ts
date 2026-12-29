import { cubicBezier } from "framer-motion";

import type { ObjectId } from "../adapter/types.ts";
import type { CardPose } from "../components/animation/cardVfx/cardAnchors.ts";
import { cutAround } from "./cardAttach.ts";
import { pendingCastHoldFallbackRect, stackCardPose } from "./stackAnchor.ts";
import type { TileBox } from "./tilePose.ts";
import type { Shape } from "./tileShape.ts";

export const MUTATE_FLIGHT_MS = 300;
export const MUTATE_SETTLE_MS = 300;
export const MUTATE_GLOW_MS = 420;
export const MUTATE_LIFT = 1.08;
const FIT_FROM = 0.7;
const CARD_ASPECT = 0.716;
const SHADOW_PX = 48;
const easeFlight = cubicBezier(0.4, 0, 0.7, 1);
const mix = (from: number, to: number, at: number) => from + (to - from) * at;

export function mutateStackPose(id: ObjectId): CardPose | null {
  const measured = stackCardPose(id, { live: true });
  if (measured) return measured;
  const panel = document.querySelector('[data-testid="stack-panel"]')?.getBoundingClientRect();
  const rect = panel?.width ? panel : pendingCastHoldFallbackRect();
  return rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, w: 80, h: 112, angleDeg: 0 } : null;
}

export function mutateCardSize(from: CardPose) {
  return { width: from.h * CARD_ASPECT, height: from.h };
}

/** Aim at the tile as it stands now. The top card crops to the lifted tile;
 *  the bottom card ducks behind it and shrinks until no edge or shadow shows. */
export function mutateFlightFrame(
  from: CardPose, tile: TileBox, progress: number, onTop: boolean, cover: readonly Shape[],
) {
  const { width, height } = mutateCardSize(from);
  const eased = easeFlight(progress);
  const fit = Math.max(0, (progress - FIT_FROM) / (1 - FIT_FROM));
  let scale = mix(1, Math.min(tile.w / width, (1.2 * tile.h) / height), eased);
  if (!onTop) scale = mix(scale, Math.min(tile.w / width, tile.h / height), fit);
  const x = mix(from.x, tile.x, eased);
  const y = mix(from.y, tile.y, eased);
  const angle = mix(from.angleDeg, tile.angleDeg, eased);
  const cut = onTop && fit > 0 ? Math.max(0, (height - (tile.h * MUTATE_LIFT) / scale) / 2) : 0;
  // The diagonal bounds the rotated card; keep room for its shadow too.
  const reach = Math.hypot(width, height) * scale / 2 + SHADOW_PX * scale;
  return {
    transform: `translate(${x - width / 2}px, ${y - height / 2}px) rotate(${angle}deg) scale(${scale})`,
    cardClip: onTop && fit > 0 ? `inset(${mix(-SHADOW_PX, cut, fit)}px ${-SHADOW_PX}px)` : "",
    layerClip: onTop ? "" : cutAround({ x, y }, reach, cover),
    shadow: onTop || fit === 0 ? "" : `0 10px 28px rgb(0 0 0 / ${0.55 * (1 - fit)})`,
  };
}
