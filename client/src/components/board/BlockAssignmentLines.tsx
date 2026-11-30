import { useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "framer-motion";

import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { blockerAssignmentPairs, useUiStore } from "../../stores/uiStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { useBlockDraft } from "../../game/choiceDraft";
import { usePerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { useRafPositions, type ArrowLine } from "../../hooks/useRafPositions.ts";
import { useArrowFocusTarget } from "../../hooks/useArrowFocusTarget.ts";
import { useArrowGrowth } from "../../hooks/useArrowGrowth.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import {
  objectAnchorSelectors,
  playerAnchorSelectors,
} from "../../utils/objectAnchorSelector.ts";
import { getArcPath } from "../targeting/arcPath.ts";
import { ArrowHeadMarker, CombatArrow } from "../targeting/CombatArrow.tsx";
import { ARROW_TONE_COLORS, arrowIsDimmed } from "../targeting/arrowVisuals.ts";
import type { BlockerAssignmentPair, ObjectId, PlayerId } from "../../adapter/types.ts";

const EMPTY_BLOCKER_ASSIGNMENT_PAIRS: readonly BlockerAssignmentPair[] = [];

/** Sky arcs from each blocker to the attacker it blocks.
 *
 *  One arrow per declaration. Each end resolves to the creature's card and then
 *  to the HUD plate of the seat that controls it, so a block declared by an
 *  off-screen seat — or a block on an attacker whose card is off screen — still
 *  draws instead of silently disappearing. */
export function BlockAssignmentLines() {
  const { assignments: blockerAssignments } = useBlockDraft();
  const combatMode = useUiStore((s) => s.combatMode);
  const combat = useGameStore((s) => s.gameState?.combat ?? null);
  const enginePairs = useGameStore(
    (s) => s.gameState?.derived?.blocker_assignment_pairs ?? EMPTY_BLOCKER_ASSIGNMENT_PAIRS,
  );
  const objects = useGameStore((s) => s.gameState?.objects);
  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  // Emphasis follows the seat the board RENDERS at the bottom, not the seat
  // this client physically occupies: under a CR 723 turn-control effect the two
  // differ, and the arrow must agree with the board. No click or dispatch
  // decision is made here, so the real seat is irrelevant.
  const perspectivePlayerId = usePerspectivePlayerId();
  const reducedMotion = useReducedMotion() === true;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const focus = useArrowFocusTarget();

  const pairs = useMemo(() => {
    const merged = new Map<string, BlockerAssignmentPair>();
    // CR 509.1g: the engine's committed public pairs.
    for (const pair of enginePairs) {
      merged.set(pair.join(":"), pair);
    }
    // The live assignment map is keyed attacker → blockers, and can carry a
    // declaration before (or without) the derived pair list.
    const liveAssignments: Record<string, ObjectId[]> = combat?.blocker_assignments ?? {};
    for (const [attackerId, blockerIds] of Object.entries(liveAssignments)) {
      for (const blockerId of blockerIds) {
        const pair: BlockerAssignmentPair = [blockerId, Number(attackerId)];
        merged.set(pair.join(":"), pair);
      }
    }
    // Declarations the local player is still assembling.
    for (const pair of blockerAssignmentPairs(blockerAssignments)) {
      merged.set(pair.join(":"), pair);
    }
    return Array.from(merged.values());
  }, [blockerAssignments, combat, enginePairs]);

  const lines = useMemo<ArrowLine[]>(
    () => pairs.map(([blockerId, attackerId]) => {
      const blockerController = objects?.[blockerId]?.controller;
      const attackerController = objects?.[attackerId]?.controller;
      return {
        key: `${blockerId}:${attackerId}`,
        from: [
          ...objectAnchorSelectors(blockerId),
          ...(blockerController != null ? playerAnchorSelectors(blockerController) : []),
        ],
        to: [
          ...objectAnchorSelectors(attackerId),
          ...(attackerController != null ? playerAnchorSelectors(attackerController) : []),
        ],
      };
    }),
    [pairs, objects],
  );
  const positions = useRafPositions(lines);

  const isVisible = combatMode === "blockers" || pairs.length > 0;
  const showArrows = isVisible && positions.size > 0;
  const isMinimal = vfxQuality === "minimal";

  // One key per block declaration from game state, never per anchor: a block
  // stays declared while its creature is off-screen and a HUD plate draws it,
  // so focus changes neither retire nor replay its growth.
  const declarationKeys = useMemo(
    () => pairs.map(([blockerId, attackerId]) => `${blockerId}:${attackerId}`),
    [pairs],
  );
  const growing = useArrowGrowth(svgRef, declarationKeys, !reducedMotion);

  if (!showArrows) return null;

  return createPortal(
    <svg
      ref={svgRef}
      data-arrow-overlay=""
      className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.combatArrow} h-full w-full`}
    >
      <defs>
        <ArrowHeadMarker id="block-arrow-head" color={ARROW_TONE_COLORS.block} />
      </defs>
      {Array.from(positions.entries()).map(([pairKey, pos]) => {
        const [blockerId, attackerId] = pairKey.split(":");
        const blockerController = objects?.[blockerId]?.controller;
        const attackerController = objects?.[attackerId]?.controller;
        const concerning =
          blockerController === perspectivePlayerId
          || attackerController === perspectivePlayerId;
        return (
          <CombatArrow
            key={pairKey}
            arrowKey={pairKey}
            d={getArcPath(pos.from, pos.to)}
            tone="block"
            markerId="block-arrow-head"
            concerning={concerning}
            dimmed={arrowIsDimmed(focus, {
              objectIds: [blockerId, attackerId],
              playerIds: [blockerController, attackerController].filter(
                (id): id is PlayerId => id != null,
              ),
            })}
            growing={growing.has(pairKey)}
            minimal={isMinimal}
            reducedMotion={reducedMotion}
          />
        );
      })}
    </svg>,
    document.body,
  );
}
