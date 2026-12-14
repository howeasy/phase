import type { WidgetOverride } from "../../stores/preferencesStore.ts";
import type { LayoutRect, Size } from "./gameLayout.ts";

export type WidgetCorner = "nw" | "ne" | "sw" | "se";
export type WidgetGesture = "move" | WidgetCorner;

export function resizeWidgetRect(rect: LayoutRect, corner: WidgetCorner, dx: number, dy: number, min: Size): LayoutRect {
  const west = corner === "nw" || corner === "sw";
  const north = corner === "nw" || corner === "ne";
  const width = Math.max(Math.min(min.width, rect.width), rect.width + (west ? -dx : dx));
  const height = Math.max(Math.min(min.height, rect.height), rect.height + (north ? -dy : dy));
  return { x: west ? rect.x + rect.width - width : rect.x, y: north ? rect.y + rect.height - height : rect.y, width, height };
}

export function floatWidgetRect(rect: LayoutRect, viewport: Size, gesture: WidgetGesture, current?: WidgetOverride): WidgetOverride {
  const previous = current?.placement;
  const pivot = gesture === "move" ? previous?.kind === "floating" ? previous.pivot : { x: 0, y: 0 }
    : { x: gesture === "nw" || gesture === "sw" ? 1 : 0, y: gesture === "nw" || gesture === "ne" ? 1 : 0 };
  return {
    ...current,
    placement: {
      kind: "floating", pivot,
      anchor: { x: (rect.x + rect.width * pivot.x) / viewport.width, y: (rect.y + rect.height * pivot.y) / viewport.height },
    },
    width: rect.width, height: rect.height,
  };
}
