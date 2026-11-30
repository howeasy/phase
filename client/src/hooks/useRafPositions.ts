import { useMemo } from "react";

import {
  CLOSE_ANCHOR_REACH,
  trimArrowEndpoints,
  type Point,
} from "../components/targeting/arcPath.ts";
import { ARROW_ENDPOINT_GAP } from "../components/targeting/arrowVisuals.ts";
import {
  useLiveElementRects,
  type AnchorSelectors,
} from "./useLiveElementRects.ts";

/** One arrow: what it is called for growth/focus identity, and the DOM anchors
 *  to try for each end, most specific first. */
export interface ArrowLine {
  key: string;
  from: AnchorSelectors;
  to: AnchorSelectors;
}

export interface LinePosition {
  from: Point;
  to: Point;
}

/**
 * Live endpoints for a list of arrows.
 *
 * Anchors are resolved through {@link useLiveElementRects}, so a block line
 * follows its two cards — or the HUD plates that stand in for off-screen seats
 * — instead of freezing at the end of an initial polling sweep.
 */
export function useRafPositions(lines: readonly ArrowLine[]): Map<string, LinePosition> {
  const anchors = useMemo(() => {
    const map = new Map<string, AnchorSelectors>();
    for (const line of lines) {
      const from = line.from[0];
      const to = line.to[0];
      if (from != null) map.set(from, line.from);
      if (to != null) map.set(to, line.to);
    }
    return map;
  }, [lines]);

  const rects = useLiveElementRects(anchors);

  return useMemo(() => {
    const positions = new Map<string, LinePosition>();
    for (const line of lines) {
      const fromKey = line.from[0];
      const toKey = line.to[0];
      if (fromKey == null || toKey == null) continue;
      const fromRect = rects.get(fromKey);
      const toRect = rects.get(toKey);
      if (!fromRect || !toRect) continue;
      positions.set(
        line.key,
        trimArrowEndpoints(fromRect, toRect, ARROW_ENDPOINT_GAP, CLOSE_ANCHOR_REACH),
      );
    }
    return positions;
  }, [lines, rects]);
}
