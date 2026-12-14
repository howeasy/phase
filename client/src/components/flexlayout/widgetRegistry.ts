import type { DialogWidgetId, DrawerWidgetId, FlexScaleKey, SplitSeatWidgetId, WidgetId } from "../../stores/preferencesStore.ts";
import type { LayoutRect, Size } from "./gameLayout.ts";

export type { WidgetId };
export type WidgetHomes = Partial<Record<WidgetId, LayoutRect>>;

type Sizing =
  | { kind: "intrinsic" | "viewport" | "fan" }
  | { kind: "box-scale" | "content-scale"; scaleKey: FlexScaleKey };

export interface WidgetDefinition {
  label: string;
  space: "game" | "viewport";
  sizing: Sizing;
  minSize: Size;
  home: (homes: WidgetHomes, id: WidgetId) => LayoutRect | undefined;
  motion: { enter: number; exit: number; relocate: number };
  capabilities: { move: boolean; resize: boolean };
}

function widget(label: string, space: WidgetDefinition["space"], sizing: Sizing, minSize: Size = { width: 48, height: 40 }): WidgetDefinition {
  return {
    label, space, sizing, minSize,
    home: (homes, role) => homes[role],
    motion: { enter: 0, exit: 0, relocate: 0 },
    capabilities: { move: true, resize: true },
  };
}

export const widgetRegistry = {
  actionRail: widget("Action rail", "game", { kind: "box-scale", scaleKey: "actionRail" }),
  playerPiles: widget("Player piles", "game", { kind: "box-scale", scaleKey: "playerPiles" }),
  opponentPiles: widget("Opponent piles", "game", { kind: "intrinsic" }),
  playerHud: widget("Player HUD", "game", { kind: "intrinsic" }),
  "opponentHud:oneVsOne": widget("Opponent HUD", "game", { kind: "intrinsic" }),
  "opponentHud:multiplayer": widget("Opponent HUD", "game", { kind: "intrinsic" }),
  stackPanel: widget("Stack", "game", { kind: "content-scale", scaleKey: "stackPanel" }, { width: 152, height: 100 }),
  summaryTile: widget("Battlefield summary tiles", "game", { kind: "content-scale", scaleKey: "summaryTile" }),
  logPanel: widget("Game log", "viewport", { kind: "intrinsic" }),
  battlefield: widget("Battlefield", "game", { kind: "viewport" }, { width: 240, height: 110 }),
  hand: {
    label: "Hand",
    space: "game",
    sizing: { kind: "fan" },
    minSize: { width: 0, height: 0 },
    home: (homes) => homes.hand,
    motion: { enter: 0, exit: 0, relocate: 0 },
    capabilities: { move: false, resize: false },
  },
} satisfies Record<Exclude<WidgetId, DialogWidgetId | DrawerWidgetId | SplitSeatWidgetId>, WidgetDefinition>;

const splitHud = widget("Opponent HUD", "game", { kind: "intrinsic" });
const splitPiles = widget("Opponent piles", "game", { kind: "intrinsic" });
const dialog = widget("Prompt", "viewport", { kind: "viewport" }, { width: 160, height: 100 });
const zone = widget("Zone viewer", "viewport", { kind: "viewport" }, { width: 320, height: 240 });
const overflow = widget("Battlefield drawer", "viewport", { kind: "viewport" }, { width: 200, height: 160 });
const attachments = widget("Attachments", "viewport", { kind: "viewport" }, { width: 240, height: 160 });

export function getWidgetDefinition(id: WidgetId): WidgetDefinition {
  if (id.startsWith("dialog:")) return dialog;
  if (id.startsWith("drawer:zone:")) return zone;
  if (id.startsWith("drawer:overflow:")) return overflow;
  if (id === "drawer:fan" || id.startsWith("drawer:attachments:")) return attachments;
  if (id.startsWith("opponentHud:split:")) return splitHud;
  if (id.startsWith("opponentPiles:split:")) return splitPiles;
  return widgetRegistry[id as keyof typeof widgetRegistry];
}
