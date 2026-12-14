import { useCallback, useRef } from "react";
import type { WidgetId } from "../components/flexlayout/widgetRegistry.ts";

export function useWidgetAnchor(
  id: WidgetId,
  anchorName: "home" | "painted",
) {
  const ref = useRef<HTMLDivElement>(null);
  const measure = useCallback(() => {
    const el = ref.current ?? document.querySelector<HTMLElement>(`[data-widget-id="${id}"]`);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (anchorName === "painted") return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    const transform = getComputedStyle(el).transform;
    const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
    // Subtract the DOM's rendered translation, not motion values that Framer
    // may already have advanced. The remainder includes dock/board/scale shifts.
    return { x: rect.left - matrix.e, y: rect.top - matrix.f, width: rect.width, height: rect.height };
  }, [anchorName, id]);
  return { ref, measure };
}
