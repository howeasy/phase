import { getWidgetDefinition, type WidgetId } from "../components/flexlayout/widgetRegistry.ts";
import { dockedWidgetOffset, usePreferencesStore } from "../stores/preferencesStore.ts";

export function useWidgetSurface(id: WidgetId) {
  const definition = getWidgetDefinition(id);
  const sizing = definition.sizing;
  const override = usePreferencesStore((s) => id === "hand" ? undefined : s.flexLayout.overrides[id]);
  const scale = sizing.kind === "box-scale" ? override?.scale ?? 1 : 1;
  return { definition, override, offset: dockedWidgetOffset(override?.placement), scale };
}
