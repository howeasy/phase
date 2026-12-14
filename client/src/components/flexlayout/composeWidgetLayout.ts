import type { WidgetOverride } from "../../stores/preferencesStore.ts";
import type { LayoutRect, Size } from "./gameLayout.ts";

/** Allocation supplies the home; an override controls only this widget's box. */
export function composeWidgetLayout(
  home: LayoutRect | undefined,
  override: WidgetOverride | undefined,
  intrinsic: Size,
  space: LayoutRect,
): LayoutRect {
  const placement = override?.placement;
  const width = override?.width ?? (placement?.kind === "floating" ? intrinsic.width : home?.width ?? intrinsic.width);
  const height = override?.height ?? (placement?.kind === "floating" ? intrinsic.height : home?.height ?? intrinsic.height);
  if (placement?.kind === "floating") {
    return {
      x: space.x + space.width * placement.anchor.x - width * placement.pivot.x,
      y: space.y + space.height * placement.anchor.y - height * placement.pivot.y,
      width, height,
    };
  }
  return {
    x: (home?.x ?? 0) + (placement?.offset?.dx ?? 0),
    y: (home?.y ?? 0) + (placement?.offset?.dy ?? 0),
    width, height,
  };
}
