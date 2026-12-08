import type { ObjectId } from "../adapter/types.ts";
import { viewportCardPose, type CardPose } from "../components/animation/cardVfx/cardAnchors.ts";
import { useGameStore } from "../stores/gameStore.ts";

const RELEASE_ORIGIN_TTL_MS = 12_000;
interface ReleaseOrigin {
  pose: CardPose;
  at: number;
  generation: number;
  rewind: number;
  incarnation: number;
}
const origins = new Map<ObjectId, ReleaseOrigin>();

/** Snapshot the carried wrapper before the gesture releases its transform. */
export function rememberReleaseFromElement(id: ObjectId, element: HTMLElement | null): (() => void) | undefined {
  const surface = element?.querySelector<HTMLElement>("[data-card-carry]") ?? element;
  const game = useGameStore.getState();
  const object = game.gameState?.objects[id];
  const pose = viewportCardPose(surface);
  if (!pose || !object) return undefined;
  const origin = { pose, at: performance.now(), generation: game.gameSessionGeneration,
    rewind: game.rewindCount, incarnation: object.incarnation ?? 0 };
  origins.set(id, origin);
  return () => { if (origins.get(id) === origin) origins.delete(id); };
}

export function takeReleaseOrigin(id: ObjectId): CardPose | null {
  const origin = origins.get(id);
  origins.delete(id);
  const game = useGameStore.getState();
  const object = game.gameState?.objects[id];
  return origin && object && origin.generation === game.gameSessionGeneration && origin.rewind === game.rewindCount
    && origin.incarnation === (object.incarnation ?? 0) && performance.now() - origin.at <= RELEASE_ORIGIN_TTL_MS
    ? origin.pose : null;
}

export function clearReleaseOrigin(id: ObjectId): void { origins.delete(id); }
export function clearReleaseOrigins(): void { origins.clear(); }
