import { widgetRegistry, type WidgetId } from "../components/flexlayout/widgetRegistry.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";

export function useWidgetSurface(id: WidgetId) {
  const definition = widgetRegistry[id];
  const sizing = definition.sizing;
  const scale = usePreferencesStore((s) => sizing.kind === "box-scale"
    ? s.flexLayout.scales?.[sizing.scaleKey] ?? 1
    : 1);
  const offset = usePreferencesStore((s) => {
    switch (id) {
      case "opponentHud:oneVsOne": return s.flexLayout.opponentHudByTableSize.oneVsOne;
      case "opponentHud:multiplayer": return s.flexLayout.opponentHudByTableSize.multiplayer;
      case "hand": case "battlefield": return undefined;
      default: return s.flexLayout.widgets[id];
    }
  });
  return { definition, offset, scale };
}
