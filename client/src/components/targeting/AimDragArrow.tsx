import { useId, useMemo } from "react";
import { createPortal } from "react-dom";
import type { AimLine } from "../../hooks/useAimDrag.ts";
import { useLiveElementRects } from "../../hooks/useLiveElementRects.ts";

/** Viewport coordinates: works across seat panes, scroll containers and portals.
 * Static even with reduced motion; following a pointer is direct manipulation. */
export function AimDragArrow({ line }: { line: AimLine | null }) {
  const id = useId().replace(/:/g, "");
  const source = line?.source;
  const anchors = useMemo(() => new Map<string, readonly Element[]>(
    source ? [["source", [source]]] : [],
  ), [source]);
  const rect = useLiveElementRects(anchors).get("source");
  if (!line) return null;
  const color = line.valid ? "#a3e635" : "#94a3b8";
  // The source card stays on the field. Start at its live centre, not the
  // grabbed edge: the whole aim stays visible and its head meets the pointer.
  const from = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : line.from;
  return createPortal(
    <svg aria-hidden className="pointer-events-none fixed inset-0 z-[150] h-full w-full overflow-visible" data-aim-drag-arrow>
      <defs>
        <marker id={id} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0 0 L8 4 L0 8 Z" fill={color} />
        </marker>
      </defs>
      <line x1={from.x} y1={from.y} x2={line.to.x} y2={line.to.y}
        stroke={color} strokeWidth="3" strokeDasharray={line.valid ? undefined : "6 5"}
        markerEnd={`url(#${id})`} />
    </svg>, document.body,
  );
}
