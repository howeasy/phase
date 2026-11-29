import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "framer-motion";

import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import type { MultiplayerBoardLayout } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { useArrowFocusTarget } from "../../hooks/useArrowFocusTarget.ts";
import { useArrowGrowth } from "../../hooks/useArrowGrowth.ts";
import { GAME_Z_LAYER } from "../../constants/ui.ts";
import { objectAnchorSelector } from "../../utils/objectAnchorSelector.ts";
import { getVisibleBoardPlayerIds, isOneOnOne } from "../../viewmodel/gameStateView.ts";
import { blockedAttackers } from "../../viewmodel/combatView.ts";
import {
  arcPath,
  attackerArrowKey,
  useAttackerArrowPositions,
  type AttackerArrow,
  type AttackerArrowTarget,
} from "../../hooks/useAttackerArrowPositions.ts";
import { ArrowHeadMarker, CombatArrow } from "../targeting/CombatArrow.tsx";
import { ARROW_TONE_COLORS, arrowIsDimmed } from "../targeting/arrowVisuals.ts";
import type { ObjectId, PlayerId } from "../../adapter/types.ts";

interface AttackArrowData {
  key: string;
  attackerId: ObjectId;
  target: AttackerArrowTarget;
  /** Set for HUD indicator arrows, whose tail sits on that player's HUD. */
  hudPlayerId: PlayerId | null;
  from: { x: number; y: number };
  to: { x: number; y: number };
  isAtMe: boolean;
  isBlocked: boolean;
}

function AttackArrowPath({
  arrow,
  isMinimal,
  reducedMotion,
  dimmed,
  growing,
}: {
  arrow: AttackArrowData;
  isMinimal: boolean;
  reducedMotion: boolean;
  dimmed: boolean;
  growing: boolean;
}) {
  return (
    <CombatArrow
      arrowKey={arrow.key}
      d={arcPath(arrow.from, arrow.to)}
      tone="attack"
      markerId="attack-arrow-head"
      concerning={arrow.isAtMe}
      blocked={arrow.isBlocked}
      dimmed={dimmed}
      growing={growing}
      minimal={isMinimal}
      reducedMotion={reducedMotion}
    />
  );
}

/** Orange solid-arc arrows from attackers to their declared targets.
 *
 *  Unified across all target kinds — Player, Planeswalker, Battle — so the
 *  visual weight of a gang attack on your planeswalker reads the same as a
 *  gang attack on your life total. `isAtMe` draws the arrow at the concerning
 *  weight and gives it the mock-up's drop-shadow glow so the local defender's
 *  view stays dominant over arrows between other opponents.
 *
 *  Player-target arrows only draw in multiplayer (>2 players); in 1v1 the
 *  player attack is implicit and drawing would be visual noise. */
export function AttackTargetLines({
  effectiveMultiplayerBoardLayout,
}: {
  effectiveMultiplayerBoardLayout: MultiplayerBoardLayout;
}) {
  const gameState = useGameStore((s) => s.gameState);
  const combat = gameState?.combat ?? null;
  const objects = gameState?.objects;
  const focusedOpponent = useUiStore((s) => s.focusedOpponent) as PlayerId | null;
  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  // Emphasis and visibility follow the seat the board RENDERS at the bottom,
  // not the seat this client physically occupies: under a CR 723 turn-control
  // effect the two differ, and the arrow must agree with the board. No click or
  // dispatch decision is made here, so the real seat is irrelevant.
  const perspectivePlayerId = usePerspectivePlayerId();
  const isMinimal = vfxQuality === "minimal";
  const reducedMotion = useReducedMotion() === true;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const focus = useArrowFocusTarget();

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

  // CR 509.1h: an attacker that was blocked stays blocked after every blocker
  // leaves, and the engine publishes that sticky bit on the attacker itself.
  // The live assignment list would empty out and lose the mark.
  const blockedAttackerIds = useMemo(
    () => blockedAttackers(combat?.attackers),
    [combat],
  );

  const arrows = useMemo<AttackerArrow[]>(() => {
    if (!combat) return [];
    const out: AttackerArrow[] = [];
    for (const attacker of combat.attackers) {
      const t = attacker.attack_target;
      switch (t.type) {
        case "Player": {
          if (!isMultiplayer) break;
          out.push({
            attackerId: attacker.object_id,
            target: { kind: "player", playerId: t.data },
            isAtMe: t.data === perspectivePlayerId,
          });
          break;
        }
        case "Planeswalker":
        case "Battle": {
          const controller = objects?.[t.data]?.controller;
          out.push({
            attackerId: attacker.object_id,
            target: { kind: "object", objectId: t.data },
            isAtMe: controller === perspectivePlayerId,
          });
          break;
        }
        default: {
          const _exhaustive: never = t;
          return _exhaustive;
        }
      }
    }
    return out;
  }, [combat, isMultiplayer, perspectivePlayerId, objects]);

  const onScreenArrows = useMemo(() => {
    if (!isMultiplayer || !objects) return arrows;
    return arrows.filter((a) => {
      const controller = objects[a.attackerId]?.controller;
      return controller == null || visiblePlayerIds.has(controller);
    });
  }, [arrows, isMultiplayer, objects, visiblePlayerIds]);

  const positions = useAttackerArrowPositions(onScreenArrows);

  const hudIndicators = useHudAttackIndicators(
    arrows,
    objects ?? null,
    visiblePlayerIds,
    isMultiplayer,
    blockedAttackerIds,
  );

  const creatureArrowData = useMemo<AttackArrowData[]>(() =>
    positions.map((p) => ({
      key: p.key,
      attackerId: p.attackerId,
      target: p.target,
      hudPlayerId: null,
      from: p.from,
      to: p.to,
      isAtMe: p.isAtMe,
      isBlocked: blockedAttackerIds.has(Number(p.attackerId)),
    })),
  [positions, blockedAttackerIds]);

  // Every attack in game state declares an arrow, including one the focused
  // opponent hides: switching focus moves the arrow between the creature and
  // HUD forms (or hides it entirely) without ending its declaration, so it is
  // never retired and never grows again on the way back.
  const declarationKeys = useMemo(
    () => arrows.map((arrow) => attackerArrowKey(arrow.attackerId, arrow.target)),
    [arrows],
  );
  const growing = useArrowGrowth(svgRef, declarationKeys, !reducedMotion);

  if (creatureArrowData.length === 0 && hudIndicators.length === 0) return null;

  return createPortal(
    <svg
      ref={svgRef}
      className={`pointer-events-none fixed inset-0 ${GAME_Z_LAYER.combatArrow} h-full w-full`}
    >
      <defs>
        <ArrowHeadMarker id="attack-arrow-head" color={ARROW_TONE_COLORS.attack} />
      </defs>

      {[...creatureArrowData, ...hudIndicators].map((arrow) => (
        <AttackArrowPath
          key={arrow.key}
          arrow={arrow}
          isMinimal={isMinimal}
          reducedMotion={reducedMotion}
          growing={growing.has(arrow.key)}
          dimmed={arrowIsDimmed(focus, {
            objectIds: [
              arrow.attackerId,
              ...(arrow.target.kind === "object" ? [arrow.target.objectId] : []),
            ],
            playerIds: [
              ...(arrow.target.kind === "player" ? [arrow.target.playerId] : []),
              ...(arrow.hudPlayerId != null ? [arrow.hudPlayerId] : []),
            ],
          })}
        />
      ))}
    </svg>,
    document.body,
  );
}

function useHudAttackIndicators(
  arrows: AttackerArrow[],
  objects: Record<string, { controller: PlayerId }> | null,
  visiblePlayerIds: ReadonlySet<PlayerId>,
  isMultiplayer: boolean,
  blockedAttackerIds: Set<number>,
): AttackArrowData[] {
  const [indicators, setIndicators] = useState<AttackArrowData[]>([]);
  const stableCountRef = useRef(0);

  const offScreenAttacks = useMemo(() => {
    if (!isMultiplayer || !objects) return [];
    const result: { attackingPlayerId: PlayerId; target: AttackerArrowTarget; isAtMe: boolean; attackerId: ObjectId }[] = [];
    for (const a of arrows) {
      const controller = objects[a.attackerId]?.controller;
      if (controller == null) continue;
      if (visiblePlayerIds.has(controller)) continue;
      result.push({
        attackingPlayerId: controller,
        target: a.target,
        isAtMe: a.isAtMe,
        attackerId: a.attackerId,
      });
    }
    return result;
  }, [arrows, isMultiplayer, objects, visiblePlayerIds]);

  const prevCountRef = useRef(0);

  useEffect(() => {
    if (offScreenAttacks.length === 0) {
      setIndicators([]);
      prevCountRef.current = 0;
      return;
    }
    stableCountRef.current = 0;
    let rafId: number;

    function targetSelector(target: AttackerArrowTarget): string {
      return target.kind === "player"
        ? `[data-player-hud="${target.playerId}"]`
        : objectAnchorSelector(target.objectId);
    }

    function poll() {
      const next: AttackArrowData[] = [];

      for (const { attackingPlayerId, target, isAtMe, attackerId } of offScreenAttacks) {
        const hudEl = document.querySelector(`[data-player-hud="${attackingPlayerId}"]`);
        const targetEl = document.querySelector(targetSelector(target));
        if (!hudEl || !targetEl) continue;
        const hudRect = hudEl.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        next.push({
          key: attackerArrowKey(attackerId, target),
          attackerId,
          target,
          hudPlayerId: attackingPlayerId,
          from: { x: hudRect.left + hudRect.width / 2, y: hudRect.top + hudRect.height / 2 },
          to: { x: targetRect.left + targetRect.width / 2, y: targetRect.top + targetRect.height / 2 },
          isAtMe,
          isBlocked: blockedAttackerIds.has(attackerId),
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
  }, [offScreenAttacks, blockedAttackerIds]);

  return indicators;
}
