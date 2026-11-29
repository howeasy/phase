import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "framer-motion";

import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { objectAnchorSelector } from "../../utils/objectAnchorSelector.ts";
import { useArrowFocusTarget } from "../../hooks/useArrowFocusTarget.ts";
import { useArrowGrowth } from "../../hooks/useArrowGrowth.ts";
import { getArcPath } from "../targeting/arcPath.ts";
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
  sourceSelector: string;
  targetSelector: string;
  /** The object an arc points at, after representative resolution. */
  targetObjectId: ObjectId | null;
  targetPlayerId: PlayerId | null;
}

interface ArcPosition {
  from: { x: number; y: number };
  to: { x: number; y: number };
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
        let targetSelector: string;
        let targetObjectId: ObjectId | null = null;
        let targetPlayerId: PlayerId | null = null;
        if ("Object" in target) {
          const representative = stackEntryRepresentatives.get(target.Object);
          targetObjectId = representative ?? target.Object;
          targetSelector = representative != null
            ? `[data-stack-entry="${representative}"]`
            : objectAnchorSelector(target.Object);
        } else {
          targetPlayerId = target.Player;
          targetSelector = `[data-player-hud="${target.Player}"]`;
        }
        result.push({
          key: arcKey(entry.id, i),
          stackEntryId: entry.id,
          sourceSelector: `[data-stack-entry="${entry.id}"]`,
          targetSelector,
          targetObjectId,
          targetPlayerId,
        });
      }
    }
    return result;
  }, [detailsByEntry, stack, stackEntryRepresentatives]);

  const positions = useStackArcPositions(arcData);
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

// ── RAF position polling (specialized for heterogeneous selectors) ───────

/**
 * The rect an arc uses for an element: its own, except that a stack entry the
 * panel's pile has scrolled partly or wholly out of view (#11119) is cut to
 * the pile's visible band, so an arc starts or ends at what shows of it, or at
 * the band's nearest edge, rather than behind the header or over the board.
 */
function visibleRect(element: Element): DOMRect {
  const rect = element.getBoundingClientRect();
  const pile = element.closest("[data-stack-pile-scroller]");
  if (!pile) return rect;
  const band = pile.getBoundingClientRect();
  const top = Math.min(Math.max(rect.top, band.top), band.bottom);
  const bottom = Math.max(Math.min(rect.bottom, band.bottom), band.top);
  return new DOMRect(rect.left, top, rect.width, bottom - top);
}

function useStackArcPositions(arcs: ArcDatum[]): Map<string, ArcPosition> {
  const [positions, setPositions] = useState<Map<string, ArcPosition>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const stableCountRef = useRef(0);

  useEffect(() => {
    if (arcs.length === 0) {
      setPositions(new Map());
      return;
    }

    stableCountRef.current = 0;
    prevRectsRef.current = new Map();
    let rafId = 0;

    function poll() {
      const currentRects = new Map<string, DOMRect>();
      let changed = false;

      // Collect all unique selectors and their rects
      for (const arc of arcs) {
        for (const selector of [arc.sourceSelector, arc.targetSelector]) {
          if (currentRects.has(selector)) continue;
          const el = document.querySelector(selector);
          if (!el) continue;
          const rect = visibleRect(el);
          currentRects.set(selector, rect);
          const prev = prevRectsRef.current.get(selector);
          if (
            !prev ||
            Math.abs(prev.left - rect.left) > 0.5 ||
            Math.abs(prev.top - rect.top) > 0.5 ||
            Math.abs(prev.width - rect.width) > 0.5 ||
            Math.abs(prev.height - rect.height) > 0.5
          ) {
            changed = true;
          }
        }
      }

      if (changed) {
        stableCountRef.current = 0;
      } else {
        stableCountRef.current++;
      }

      prevRectsRef.current = currentRects;

      if (changed) {
        const next = new Map<string, ArcPosition>();
        for (const arc of arcs) {
          const sourceRect = currentRects.get(arc.sourceSelector);
          const targetRect = currentRects.get(arc.targetSelector);
          if (!sourceRect || !targetRect) continue;
          next.set(arc.key, {
            from: {
              x: sourceRect.left + sourceRect.width / 2,
              y: sourceRect.top + sourceRect.height / 2,
            },
            to: {
              x: targetRect.left + targetRect.width / 2,
              y: targetRect.top + targetRect.height / 2,
            },
          });
        }
        setPositions(next);
      }

      // Stop polling after 10 stable frames
      if (stableCountRef.current < 10) {
        rafId = requestAnimationFrame(poll);
      } else {
        rafId = 0;
      }
    }

    const restartPolling = () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      stableCountRef.current = 0;
      rafId = requestAnimationFrame(poll);
    };

    rafId = requestAnimationFrame(poll);
    // A scroll moves an arc's ends without changing the arcs: the stack panel
    // scrolls its pile when it is too short for all of it (#11119). As in
    // `useRafPositions`, a capture-phase `scroll` listener sees scrolls inside
    // inner containers, and restarts the polling that had settled.
    window.addEventListener("scroll", restartPolling, true);
    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", restartPolling, true);
    };
  }, [arcs]);

  return positions;
}
