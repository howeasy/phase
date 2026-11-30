import { useMemo } from "react";

import type { ObjectId, PlayerId } from "../adapter/types.ts";
import { trimArrowEndpoints, type Point } from "../components/targeting/arcPath.ts";
import {
  objectAnchorSelectors,
  playerAnchorSelectors,
} from "../utils/objectAnchorSelector.ts";
import {
  useLiveElementRects,
  type AnchorSelectors,
  type LiveRect,
} from "./useLiveElementRects.ts";

/** Where an attacker's arrow points. Two kinds so the same hook can resolve
 *  either DOM anchor convention — `data-player-hud` for player HUDs,
 *  `data-object-id` for planeswalkers and battles. */
export type AttackerArrowTarget =
  | { kind: "player"; playerId: PlayerId }
  | { kind: "object"; objectId: ObjectId };

export interface AttackerArrow {
  attackerId: ObjectId;
  target: AttackerArrowTarget;
  /** Tag payload — passes through to the rendered `AttackerArrowPos`.
   *  Callers use this to vary stroke weight / opacity. */
  isAtMe: boolean;
  /** Tail anchors, most specific first: the creature's card, then the HUD plate
   *  of the seat that controls it. Defaults to the card alone. */
  fromSelectors?: AnchorSelectors;
  /** Head anchors, most specific first. Defaults to the target's own anchor. */
  toSelectors?: AnchorSelectors;
  /** Object and seat identities this arrow belongs to, for the dim rule. */
  attachedObjectIds?: readonly ObjectId[];
  attachedPlayerIds?: readonly PlayerId[];
}

export interface AttackerArrowPos {
  key: string;
  attackerId: ObjectId;
  target: AttackerArrowTarget;
  from: Point;
  to: Point;
  isAtMe: boolean;
  attachedObjectIds?: readonly ObjectId[];
  attachedPlayerIds?: readonly PlayerId[];
}

/** The one key for an attack declaration, independent of which anchor draws
 *  it. The on-board creature arrow and the off-screen HUD indicator are the
 *  same declaration, so growth must not restart when focus moves it between
 *  the two forms. */
export function attackerArrowKey(
  attackerId: ObjectId,
  target: AttackerArrowTarget,
): string {
  const suffix = target.kind === "player"
    ? `p${target.playerId}`
    : `o${target.objectId}`;
  return `${attackerId}->${suffix}`;
}

function defaultTargetSelectors(target: AttackerArrowTarget): AnchorSelectors {
  return target.kind === "player"
    ? playerAnchorSelectors(target.playerId)
    : objectAnchorSelectors(target.objectId);
}

/** A point-sized tail a short way from `rect`, on its side facing the middle of
 *  the window, so the arrow stays on screen. */
function beside(rect: LiveRect): LiveRect {
  const reach = 56;
  const below = rect.top + rect.height / 2 < window.innerHeight / 2;
  return {
    left: rect.left + rect.width / 2,
    top: below ? rect.top + rect.height + reach : rect.top - reach,
    width: 0,
    height: 0,
  };
}

/** Live positions for attacker → target pairs. Targets can be a player HUD
 *  (`data-player-hud`) or a permanent (`data-object-id`); each declaration
 *  follows whatever anchor is on screen, from the seat plate of an off-screen
 *  attacker to the plate of an off-screen target, without a permanent loop. */
export function useAttackerArrowPositions(
  arrows: readonly AttackerArrow[],
): AttackerArrowPos[] {
  const anchors = useMemo(() => {
    const map = new Map<string, AnchorSelectors>();
    for (const arrow of arrows) {
      const key = attackerArrowKey(arrow.attackerId, arrow.target);
      map.set(
        `from:${key}`,
        arrow.fromSelectors ?? objectAnchorSelectors(arrow.attackerId),
      );
      map.set(`to:${key}`, arrow.toSelectors ?? defaultTargetSelectors(arrow.target));
    }
    return map;
  }, [arrows]);

  const rects = useLiveElementRects(anchors);

  return useMemo(() => {
    const positions: AttackerArrowPos[] = [];
    for (const arrow of arrows) {
      const key = attackerArrowKey(arrow.attackerId, arrow.target);
      const fromRect = rects.get(`from:${key}`);
      const toRect = rects.get(`to:${key}`);
      if (!fromRect || !toRect) continue;
      // A seat attacking its own battle with both cards off screen resolves
      // both ends to that one plate; draw a short arrow into it instead.
      const sameAnchor = fromRect.left === toRect.left && fromRect.top === toRect.top
        && fromRect.width === toRect.width && fromRect.height === toRect.height;
      const endpoints = trimArrowEndpoints(sameAnchor ? beside(toRect) : fromRect, toRect);
      positions.push({
        key,
        attackerId: arrow.attackerId,
        target: arrow.target,
        from: endpoints.from,
        to: endpoints.to,
        isAtMe: arrow.isAtMe,
        attachedObjectIds: arrow.attachedObjectIds,
        attachedPlayerIds: arrow.attachedPlayerIds,
      });
    }
    return positions;
  }, [arrows, rects]);
}
