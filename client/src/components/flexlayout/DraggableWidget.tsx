import { motion, useTransform } from "framer-motion";
import { useContext } from "react";
import { createPortal } from "react-dom";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { FloatingWidget } from "./FloatingWidget.tsx";
import { FloatingWidgetRoot } from "./floatingWidgetRoot.ts";

import {
  useWidgetGesture,
  type WidgetOffsetBounds,
} from "../../hooks/useWidgetGesture.ts";
import { widgetRegistry, type WidgetId } from "./widgetRegistry.ts";
import { ResizeHandle } from "./ResizeHandle.tsx";

interface DraggableWidgetProps {
  id: WidgetId;
  /** `data-flex-zone` value so {@link FlexEditOverlay} can anchor its outline. */
  flexZone: string;
  className?: string;
  /** Positioning style carried from the original node (e.g. a zone rail's
   *  CSS-var style). Merged under the motion `x`/`y` so the drag offset wins. */
  style?: React.CSSProperties;
  /** The largest the box may be drawn, whatever the saved scale says. */
  maxScale?: number;
  /** Corner the resize grip sits at (default bottom-right). */
  resizeCorner?: "br" | "bl";
  /** A temporary home position, without overwriting the saved expanded offset. */
  offsetMode?: "saved" | "home";
  /** Optional board-relative translation bounds; saved preferences stay intact. */
  offsetBounds?: WidgetOffsetBounds;
  children: React.ReactNode;
}

/**
 * Wraps a board widget's content in a Framer Motion node that applies its
 * persisted offset at all times and becomes draggable in Flex Layout edit mode.
 * This is the single integration point every call site uses — wrap the widget's
 * CONTENT (not its positioned outer node), so an existing transform on the outer
 * node (e.g. a HUD's `-translate-x-1/2`) is never clobbered.
 */
export function DraggableWidget(props: DraggableWidgetProps) {
  const { id, flexZone, className, style, children } = props;
  const { capabilities } = widgetRegistry[id];
  if (!capabilities.move && !capabilities.resize) {
    return <div data-flex-zone={flexZone} className={className} style={style}>{children}</div>;
  }
  return <PlaceableWidget {...props} />;
}

function PlaceableWidget(props: DraggableWidgetProps) {
  const host = useContext(FloatingWidgetRoot);
  const floating = usePreferencesStore((s) => {
    if (props.id === "hand") return undefined;
    const override = s.flexLayout.overrides[props.id];
    return override?.placement?.kind === "floating" ? override : undefined;
  });
  if (host && floating) {
    return createPortal(<FloatingWidget {...props} override={floating} />, host);
  }
  return <MovableWidgetSurface {...props} />;
}

function MovableWidgetSurface({
  id,
  flexZone,
  className,
  style,
  maxScale,
  resizeCorner,
  offsetMode = "saved",
  offsetBounds,
  children,
}: DraggableWidgetProps) {
  const {
    ref,
    style: motionStyle,
    drag,
    dragMomentum,
    dragElastic,
    onDragStart,
    onDrag,
    onDragEnd,
    onClickCapture,
    dragging,
    x,
    y,
    scale,
  } = useWidgetGesture(id, offsetBounds, maxScale);
  const { capabilities, sizing } = widgetRegistry[id];
  const scaleKey = sizing.kind === "box-scale" || sizing.kind === "content-scale" ? sizing.scaleKey : undefined;
  // A temporary home request takes effect only after the pointer releases.
  const useHomeOffset = offsetMode === "home" && !dragging;
  const dragEnabled = !useHomeOffset && drag;
  // Counter-translate a ghost outline to the docked home position: the node is
  // transformed by `translate(x,y) scale(s)`, so the ghost's own translate lands
  // in scaled space — dividing by `s` cancels it, placing the ghost exactly on
  // the dock (a live "snap zone" marker shown only mid-drag). s=1 ⇒ plain -x/-y.
  const ghostX = useTransform(x, (v) => -v / scale);
  const ghostY = useTransform(y, (v) => -v / scale);
  return (
    <motion.div
      ref={ref}
      data-flex-zone={flexZone}
      drag={dragEnabled}
      dragMomentum={dragMomentum}
      dragElastic={dragElastic}
      onDragStart={onDragStart}
      onDrag={onDrag}
      onDragEnd={onDragEnd}
      onClickCapture={dragEnabled ? onClickCapture : undefined}
      // In edit mode force the node grabbable even if its normal className is
      // `pointer-events-none` (e.g. a zone rail whose dead space must not block
      // the board during play). Outside edit mode, defer to the className.
      style={{
        ...style,
        ...motionStyle,
        ...(useHomeOffset ? { x: 0, y: 0 } : {}),
        pointerEvents: dragEnabled ? "auto" : undefined,
      }}
      // Grab cursor in edit mode signals the whole widget is draggable.
      className={dragEnabled ? `${className ?? ""} cursor-grab active:cursor-grabbing` : className}
    >
      {dragEnabled && dragging && (
        <motion.div
          aria-hidden
          style={{ x: ghostX, y: ghostY }}
          className="pointer-events-none absolute inset-0 z-40 rounded-lg border-2 border-dashed border-sky-300/70 bg-sky-400/10"
        />
      )}
      {children}
      {dragEnabled && capabilities.resize && scaleKey && <ResizeHandle scaleKey={scaleKey} corner={resizeCorner} />}
    </motion.div>
  );
}
