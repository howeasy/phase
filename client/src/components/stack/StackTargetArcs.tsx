import { useId, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "framer-motion";

import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import {
  objectAnchorSelectors,
  playerAnchorSelectors,
} from "../../utils/objectAnchorSelector.ts";
import { useArrowFocusTarget } from "../../hooks/useArrowFocusTarget.ts";
import { useArrowGrowth } from "../../hooks/useArrowGrowth.ts";
import {
  useLiveElementRects,
  type AnchorSelectors,
  type LiveRect,
} from "../../hooks/useLiveElementRects.ts";
import { getArcPath, trimArrowEndpoints, type Point } from "../targeting/arcPath.ts";
import { ArrowHeadMarker, CombatArrow } from "../targeting/CombatArrow.tsx";
import { ARROW_TONE_COLORS, arrowIsDimmed } from "../targeting/arrowVisuals.ts";
import type { ObjectId, PlayerId, StackEntry, StackEntryDisplay } from "../../adapter/types.ts";

interface StackTargetArcsProps {
  stack: StackEntry[];
  /** Every entry on the stack, including those a group hides; `stack` holds only
   *  the drawn ones. Growth is declared from this, so splitting or joining a
   *  group never counts as a new target. */
  declaredStack: StackEntry[];
  activeEntryId: ObjectId | null;
  isCollapsed: boolean;
  detailsByEntry: Record<string, StackEntryDisplay>;
  stackEntryRepresentatives: Map<ObjectId, ObjectId>;
}

/** One target slot of one stack entry: the identity growth is tracked by. */
function arcKey(entryId: ObjectId, targetIndex: number): string {
  return `${entryId}-${targetIndex}`;
}

// ── Types ────────────────────────────────────────────────────────────────

interface ArcDatum {
  key: string;
  stackEntryId: ObjectId;
  sourceSelectors: AnchorSelectors;
  targetSelectors: AnchorSelectors;
  /** The object an arc points at, after representative resolution. */
  targetObjectId: ObjectId | null;
  targetPlayerId: PlayerId | null;
}

type ArcPosition = { from: Point; to: Point };

/**
 * The rect an arc uses for an element: its own, except that a stack entry the
 * panel's pile has scrolled partly or wholly out of view (#11119) is cut to the
 * pile's visible band, so an arc starts or ends at what shows of it, or at the
 * band's nearest edge, rather than behind the header or over the board.
 */
function visibleRect(element: Element): LiveRect {
  const rect = element.getBoundingClientRect();
  const pile = element.closest("[data-stack-pile-scroller]");
  if (!pile) return rect;
  const band = pile.getBoundingClientRect();
  const top = Math.min(Math.max(rect.top, band.top), band.bottom);
  const bottom = Math.max(Math.min(rect.bottom, band.bottom), band.top);
  return { left: rect.left, top, width: rect.width, height: bottom - top };
}

export function StackTargetArcs({
  stack,
  declaredStack,
  activeEntryId,
  isCollapsed,
  detailsByEntry,
  stackEntryRepresentatives,
}: StackTargetArcsProps) {
  const vfxQuality = usePreferencesStore((s) => s.vfxQuality);
  const objects = useGameStore((s) => s.gameState?.objects);
  const isMinimal = vfxQuality === "minimal";
  const reducedMotion = useReducedMotion() === true;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const focus = useArrowFocusTarget();

  const uid = useId();
  const arrowActiveId = `stack-arrow-active-${uid}`;
  const arrowInactiveId = `stack-arrow-inactive-${uid}`;

  // Build arc data for all stack entries that have targets
  const arcData = useMemo(() => {
    const result: ArcDatum[] = [];
    for (const entry of stack) {
      const targets = detailsByEntry[String(entry.id)]?.targets ?? [];
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i].target;
        let targetSelectors: AnchorSelectors;
        let targetObjectId: ObjectId | null = null;
        let targetPlayerId: PlayerId | null = null;
        if ("Object" in target) {
          const representative = stackEntryRepresentatives.get(target.Object);
          const resolvedId = representative ?? target.Object;
          targetObjectId = resolvedId;
          const controller = objects?.[resolvedId]?.controller;
          targetSelectors = representative != null
            ? [`[data-stack-entry="${representative}"]`]
            // A target whose card is not on this board — an off-screen seat's
            // permanent — still gets an arc, ending on its controller's plate.
            : [
                ...objectAnchorSelectors(target.Object),
                ...(controller != null ? playerAnchorSelectors(controller) : []),
              ];
        } else {
          targetPlayerId = target.Player;
          targetSelectors = playerAnchorSelectors(target.Player);
        }
        result.push({
          key: arcKey(entry.id, i),
          stackEntryId: entry.id,
          sourceSelectors: [`[data-stack-entry="${entry.id}"]`],
          targetSelectors,
          targetObjectId,
          targetPlayerId,
        });
      }
    }
    return result;
  }, [detailsByEntry, stack, stackEntryRepresentatives, objects]);

  const anchors = useMemo(() => {
    const map = new Map<string, AnchorSelectors>();
    for (const arc of arcData) {
      map.set(`${arc.key}:source`, arc.sourceSelectors);
      map.set(`${arc.key}:target`, arc.targetSelectors);
    }
    return map;
  }, [arcData]);

  const rects = useLiveElementRects(anchors, visibleRect);
  const positions = useMemo(() => {
    const map = new Map<string, ArcPosition>();
    for (const arc of arcData) {
      const source = rects.get(`${arc.key}:source`);
      const target = rects.get(`${arc.key}:target`);
      if (!source || !target) continue;
      // The tail is the centre of the part the pile shows, so an entry scrolled
      // partly out of view starts from exactly its visible middle. The head is
      // pulled back to the target's near edge — otherwise the target's own
      // surface paints over the notched head.
      map.set(arc.key, {
        from: {
          x: source.left + source.width / 2,
          y: source.top + source.height / 2,
        },
        to: trimArrowEndpoints(source, target).to,
      });
    }
    return map;
  }, [arcData, rects]);

  // Growth follows the stack's declarations, never the anchors: a target arc
  // stays declared while the panel is collapsed or its position has not been
  // measured yet, so neither is a new arrow and neither retires one. While
  // collapsed the keys are still tracked so expanding the panel is a
  // re-layout, never a replay.
  const declarationKeys = useMemo(
    () =>
      declaredStack.flatMap((entry) =>
        (detailsByEntry[String(entry.id)]?.targets ?? []).map((_, i) => arcKey(entry.id, i)),
      ),
    [declaredStack, detailsByEntry],
  );
  const growing = useArrowGrowth(
    svgRef,
    declarationKeys,
    !reducedMotion && !isCollapsed,
  );

  if (isCollapsed || arcData.length === 0) return null;

  return createPortal(
    <svg
      ref={svgRef}
      data-arrow-overlay=""
      className="pointer-events-none fixed inset-0"
      style={{ zIndex: 35 }}
      width="100%"
      height="100%"
    >
      <defs>
        <ArrowHeadMarker id={arrowActiveId} color={ARROW_TONE_COLORS.target} />
        <ArrowHeadMarker id={arrowInactiveId} color={ARROW_TONE_COLORS.target} opacity={0.5} />
      </defs>
      {arcData.map((arc) => {
        const pos = positions.get(arc.key);
        if (!pos) return null;
        const isActive = arc.stackEntryId === activeEntryId;
        return (
          <CombatArrow
            key={arc.key}
            arrowKey={arc.key}
            d={getArcPath(pos.from, pos.to)}
            tone="target"
            markerId={isActive ? arrowActiveId : arrowInactiveId}
            concerning={isActive}
            // Inactive stack arcs keep today's quiet 0.25 line opacity and no
            // glow/flow; the palette is the approved lime for every target arc.
            lineOpacity={isActive ? undefined : 0.25}
            dimmed={arrowIsDimmed(focus, {
              objectIds: [
                arc.stackEntryId,
                ...(arc.targetObjectId != null ? [arc.targetObjectId] : []),
              ],
              playerIds: arc.targetPlayerId != null ? [arc.targetPlayerId] : [],
            })}
            growing={growing.has(arc.key)}
            minimal={isMinimal}
            reducedMotion={reducedMotion}
          />
        );
      })}
    </svg>,
    document.body,
  );
}
