import { memo, useCallback, useMemo, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { GameBoard } from "../board/GameBoard.tsx";
import { DraggableWidget } from "./DraggableWidget.tsx";

/** Resize the board's real layout box; seat fitting still observes its own DOM. */
export const BattlefieldViewport = memo(function BattlefieldViewport(props: ComponentProps<typeof GameBoard>) {
  const width = usePreferencesStore((s) => {
    const override = s.flexLayout.overrides.battlefield;
    return override?.placement?.kind === "floating" ? override.width : undefined;
  });
  const height = usePreferencesStore((s) => {
    const override = s.flexLayout.overrides.battlefield;
    return override?.placement?.kind === "floating" ? override.height : undefined;
  });
  const bounds = useMemo(() => props.bounds && (width !== undefined || height !== undefined)
    ? { ...props.bounds, width: width ?? props.bounds.width, height: height ?? props.bounds.height }
    : props.bounds, [props.bounds, width, height]);
  // Moving the same portal container preserves card/seat state across the
  // dock-to-host switch, including mounted observers and animation ownership.
  const [container] = useState(() => {
    const node = document.createElement("div");
    node.className = "contents";
    return node;
  });
  const attach = useCallback((node: HTMLDivElement | null) => {
    if (node && container.parentElement !== node) node.prepend(container);
  }, [container]);
  return <>
    <DraggableWidget id="battlefield" flexZone="battlefield" dockGesture="handle" surfaceRef={attach}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-clip">
      {null}
    </DraggableWidget>
    {createPortal(<GameBoard {...props} bounds={bounds} />, container)}
  </>;
});
