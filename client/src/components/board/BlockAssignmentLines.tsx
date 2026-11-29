import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "framer-motion";

import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import type { MultiplayerBoardLayout } from "../../stores/preferencesStore.ts";
import { blockerAssignmentPairs, useUiStore } from "../../stores/uiStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { useRafPositions } from "../../hooks/useRafPositions.ts";
import { arcPath } from "../../hooks/useAttackerArrowPositions.ts";
import { useArrowFocusTarget } from "../../hooks/useArrowFocusTarget.ts";
import { useArrowGrowth } from "../../hooks/useArrowGrowth.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { objectAnchorSelector } from "../../utils/objectAnchorSelector.ts";
import { getVisibleBoardPlayerIds, isOneOnOne } from "../../viewmodel/gameStateView.ts";
import { ArrowHeadMarker, CombatArrow } from "../targeting/CombatArrow.tsx";
import { ARROW_TONE_COLORS, arrowIsDimmed } from "../targeting/arrowVisuals.ts";
import type { BlockerAssignmentPair, ObjectId, PlayerId } from "../../adapter/types.ts";

const EMPTY_BLOCKER_ASSIGNMENT_PAIRS: readonly BlockerAssignmentPair[] = [];

export function BlockAssignmentLines({
  effectiveMultiplayerBoardLayout,
}: {
  effectiveMultiplayerBoardLayout: MultiplayerBoardLayout;
}) {
  const blockerAssignments = useUiStore((s) => s.blockerAssignments);
  const combatMode = useUiStore((s) => s.combatMode);
  const focusedOpponent = useUiStore((s) => s.focusedOpponent) as PlayerId | null;
  const combat = useGameStore((s) => s.gameState?.combat ?? null);
  const objects = useGameStore((s) => s.gameState?.objects);
  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  // Emphasis and visibility follow the seat the board RENDERS at the bottom,
  // not the seat this client physically occupies: under a CR 723 turn-control
  // effect the two differ, and the arrow must agree with the board. No click or
  // dispatch decision is made here, so the real seat is irrelevant.
  const perspectivePlayerId = usePerspectivePlayerId();
  const reducedMotion = useReducedMotion() === true;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const focus = useArrowFocusTarget();

  const gameState = useGameStore((s) => s.gameState);
  const isMultiplayer = gameState != null && !isOneOnOne(gameState);
  const visiblePlayerIds = useMemo(
    () => new Set(getVisibleBoardPlayerIds(
      gameState,
      perspectivePlayerId,
      focusedOpponent,
      effectiveMultiplayerBoardLayout,
    )),
    [effectiveMultiplayerBoardLayout, focusedOpponent, gameState, perspectivePlayerId],
  );

  const pairs = useMergedPairs(
    blockerAssignments,
    gameState?.derived?.blocker_assignment_pairs ?? EMPTY_BLOCKER_ASSIGNMENT_PAIRS,
  );
  const positions = useRafPositions(pairs);

  const isVisible = combatMode === "blockers" || pairs.length > 0;

  // Compute HUD→attacker indicator arrows for off-screen blocking opponents
  const hudIndicators = useHudBlockIndicators(
    combat?.blocker_assignments ?? null,
    objects ?? null,
    perspectivePlayerId,
    visiblePlayerIds,
    isMultiplayer,
  );

  const showCreatureArrows = isVisible && positions.size > 0;
  const showHudIndicators = hudIndicators.length > 0;
  const isMinimal = vfxQuality === "minimal";

  // One key per block declaration from game state, never per anchor: a block
  // stays declared while its creature is off-screen and the HUD indicator (or
  // nothing) draws it, so focus changes neither retire nor replay its growth.
  const declarationKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const [blockerId, attackerId] of pairs) {
      keys.add(`${blockerId}:${attackerId}`);
    }
    for (const [attackerId, blockerIds] of Object.entries(combat?.blocker_assignments ?? {})) {
      for (const blockerId of blockerIds) {
        keys.add(`${blockerId}:${attackerId}`);
      }
    }
    return [...keys];
  }, [combat, pairs]);
  const growing = useArrowGrowth(svgRef, declarationKeys, !reducedMotion);

  if (!showCreatureArrows && !showHudIndicators) return null;

  return createPortal(
    <svg
      ref={svgRef}
      className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.combatArrow} h-full w-full`}
    >
      <defs>
        <ArrowHeadMarker id="block-arrow-head" color={ARROW_TONE_COLORS.block} />
      </defs>
      {showCreatureArrows &&
        Array.from(positions.entries()).map(([pairKey, pos]) => {
          const [blockerId, attackerId] = pairKey.split(":");
          const concerning =
            objects?.[blockerId]?.controller === perspectivePlayerId
            || objects?.[attackerId]?.controller === perspectivePlayerId;
          return (
            <CombatArrow
              key={pairKey}
              arrowKey={pairKey}
              d={arcPath(pos.from, pos.to)}
              tone="block"
              markerId="block-arrow-head"
              concerning={concerning}
              dimmed={arrowIsDimmed(focus, { objectIds: [blockerId, attackerId] })}
              growing={growing.has(pairKey)}
              minimal={isMinimal}
              reducedMotion={reducedMotion}
            />
          );
        })}
      {showHudIndicators &&
        hudIndicators.map((ind) => (
          <CombatArrow
            key={ind.key}
            arrowKey={ind.key}
            d={arcPath(ind.from, ind.to)}
            tone="block"
            markerId="block-arrow-head"
            concerning={ind.concerning}
            dimmed={arrowIsDimmed(focus, {
              objectIds: [ind.attackerId],
              playerIds: [ind.blockingPlayerId],
            })}
            growing={growing.has(ind.key)}
            minimal={isMinimal}
            reducedMotion={reducedMotion}
          />
        ))}
    </svg>,
    document.body,
  );
}

interface HudIndicator {
  key: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  attackerId: ObjectId;
  blockingPlayerId: PlayerId;
  /** The blocked creature is the viewer's: the arrow concerns them. */
  concerning: boolean;
}

function useHudBlockIndicators(
  blockerAssignments: Record<string, ObjectId[]> | null,
  objects: Record<string, { controller: PlayerId }> | null,
  perspectivePlayerId: PlayerId,
  visiblePlayerIds: ReadonlySet<PlayerId>,
  isMultiplayer: boolean,
): HudIndicator[] {
  const [indicators, setIndicators] = useState<HudIndicator[]>([]);
  const stableCountRef = useRef(0);

  // Compute which attackers are blocked by off-screen opponents. One entry per
  // block declaration, not per attacker: a 3+ player attack can be blocked by
  // creatures from several off-screen seats, and each seat's HUD is a distinct
  // anchor. (Two blockers from the same seat draw coincident arcs; their keys
  // stay distinct so the creature-form arrows, once visible, keep identity.)
  const offScreenBlockedAttackers = useMemo(() => {
    if (!isMultiplayer || !blockerAssignments || !objects) return [];
    const result: {
      attackerId: ObjectId;
      /** The block declaration this HUD arrow stands in for. */
      blockerId: ObjectId;
      blockingPlayerId: PlayerId;
      concerning: boolean;
    }[] = [];
    for (const [attackerId, blockerIds] of Object.entries(blockerAssignments)) {
      for (const blockerId of blockerIds) {
        const blockerController = objects[String(blockerId)]?.controller;
        if (blockerController == null) continue;
        // A blocker on a rendered seat has its creature arrow; the HUD form is
        // only the stand-in for one whose board is not on screen.
        if (blockerController === perspectivePlayerId) continue;
        if (visiblePlayerIds.has(blockerController)) continue;
        result.push({
          attackerId: Number(attackerId),
          blockerId,
          blockingPlayerId: blockerController,
          concerning: objects[attackerId]?.controller === perspectivePlayerId,
        });
      }
    }
    return result;
  }, [isMultiplayer, blockerAssignments, objects, perspectivePlayerId, visiblePlayerIds]);

  const prevCountRef = useRef(0);

  useEffect(() => {
    if (offScreenBlockedAttackers.length === 0) {
      setIndicators([]);
      prevCountRef.current = 0;
      return;
    }
    stableCountRef.current = 0;
    let rafId: number;

    function poll() {
      const next: HudIndicator[] = [];

      for (const { attackerId, blockerId, blockingPlayerId, concerning } of offScreenBlockedAttackers) {
        const hudEl = document.querySelector(`[data-player-hud="${blockingPlayerId}"]`);
        const attackerEl = document.querySelector(objectAnchorSelector(attackerId));
        if (!hudEl || !attackerEl) continue;
        const hudRect = hudEl.getBoundingClientRect();
        const attackerRect = attackerEl.getBoundingClientRect();
        next.push({
          // Same key as the creature-form arrow for this block: the HUD is an
          // anchor choice, not a second declaration.
          key: `${blockerId}:${attackerId}`,
          from: { x: hudRect.left + hudRect.width / 2, y: hudRect.top + hudRect.height / 2 },
          to: { x: attackerRect.left + attackerRect.width / 2, y: attackerRect.top + attackerRect.height / 2 },
          attackerId,
          blockingPlayerId,
          concerning,
        });
      }

      const changed = next.length !== prevCountRef.current;
      prevCountRef.current = next.length;
      stableCountRef.current = changed ? 0 : stableCountRef.current + 1;
      setIndicators(next);

      if (stableCountRef.current < 10) {
        rafId = requestAnimationFrame(poll);
      }
    }

    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, [offScreenBlockedAttackers]);

  return indicators;
}

function useMergedPairs(
  uiAssignments: ReadonlyMap<ObjectId, ReadonlySet<ObjectId>>,
  engineAssignments: readonly BlockerAssignmentPair[],
): BlockerAssignmentPair[] {
  return useMemo(() => {
    const merged = new Map<string, BlockerAssignmentPair>();
    for (const pair of blockerAssignmentPairs(uiAssignments)) {
      merged.set(pair.join(":"), pair);
    }
    for (const pair of engineAssignments) {
      merged.set(pair.join(":"), pair);
    }
    return Array.from(merged.values());
  }, [uiAssignments, engineAssignments]);
}
