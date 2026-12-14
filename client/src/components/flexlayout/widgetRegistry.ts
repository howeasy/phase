import type { FlexScaleKey, WidgetId } from "../../stores/preferencesStore.ts";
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
  home: (homes: WidgetHomes) => LayoutRect | undefined;
  motion: { enter: number; exit: number; relocate: number };
  capabilities: { move: boolean; resize: boolean };
}

function widget(id: WidgetId, label: string, space: WidgetDefinition["space"], sizing: Sizing, minSize: Size = { width: 48, height: 40 }): WidgetDefinition {
  return {
    label, space, sizing, minSize,
    home: (homes) => homes[id],
    motion: { enter: 0, exit: 0, relocate: 0 },
    capabilities: { move: true, resize: true },
  };
}

export const widgetRegistry = {
  actionRail: widget("actionRail", "Action rail", "game", { kind: "box-scale", scaleKey: "actionRail" }),
  playerPiles: widget("playerPiles", "Player piles", "game", { kind: "box-scale", scaleKey: "playerPiles" }),
  opponentPiles: widget("opponentPiles", "Opponent piles", "game", { kind: "intrinsic" }),
  playerHud: widget("playerHud", "Player HUD", "game", { kind: "intrinsic" }),
  "opponentHud:oneVsOne": widget("opponentHud:oneVsOne", "Opponent HUD", "game", { kind: "intrinsic" }),
  "opponentHud:multiplayer": widget("opponentHud:multiplayer", "Opponent HUD", "game", { kind: "intrinsic" }),
  stackPanel: widget("stackPanel", "Stack", "game", { kind: "content-scale", scaleKey: "stackPanel" }, { width: 152, height: 100 }),
  summaryTile: widget("summaryTile", "Battlefield summary tiles", "game", { kind: "content-scale", scaleKey: "summaryTile" }),
  logPanel: widget("logPanel", "Game log", "viewport", { kind: "intrinsic" }),
  battlefield: widget("battlefield", "Battlefield", "game", { kind: "viewport" }, { width: 240, height: 110 }),
  hand: {
    label: "Hand",
    space: "game",
    sizing: { kind: "fan" },
    minSize: { width: 0, height: 0 },
    home: (homes) => homes.hand,
    motion: { enter: 0, exit: 0, relocate: 0 },
    capabilities: { move: false, resize: false },
  },
} satisfies Record<WidgetId, WidgetDefinition>;
