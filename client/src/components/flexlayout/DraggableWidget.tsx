import { motion, useTransform } from "framer-motion";
import { useCallback, useContext, useRef } from "react";
import { createPortal } from "react-dom";
import { useUiStore } from "../../stores/uiStore.ts";
import { useWidgetSurface } from "../../hooks/useWidgetSurface.ts";
import { FloatingWidget } from "./FloatingWidget.tsx";
import { FloatingWidgetRoot } from "./floatingWidgetRoot.ts";
import { WidgetGestureControls } from "./WidgetGestureControls.tsx";
import { useFreeWidgetGesture } from "./useFreeWidgetGesture.ts";
import { floatWidgetRect } from "./widgetGestureGeometry.ts";
import { freeResizeEnabled } from "./freeResizeFlag.ts";

import {
  useWidgetGesture,
  type WidgetOffsetBounds,
} from "../../hooks/useWidgetGesture.ts";
import { getWidgetDefinition, type WidgetId } from "./widgetRegistry.ts";
import { ResizeHandle } from "./ResizeHandle.tsx";

interface DraggableWidgetProps {
  id: WidgetId;
  inert?: boolean;
  surfaceRef?: (node: HTMLDivElement | null) => void;
  /** Interactive viewport and dialog surfaces expose only the dedicated move grip. */
  dockGesture?: "surface" | "handle";
  /** Already in a viewport overlay. Portaling out would detach the focus
   * container and remount draft controls on every dock/undock. */
  viewportPanel?: boolean;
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
  const { capabilities } = getWidgetDefinition(id);
  if (id === "hand" || (!capabilities.move && !capabilities.resize)) {
    return <div data-flex-zone={flexZone} data-widget-id={id} className={className} style={style}>{children}</div>;
  }
  return <PlaceableWidget {...props} id={id} />;
}

function PlaceableWidget(props: DraggableWidgetProps & { id: Exclude<WidgetId, "hand"> }) {
  const { id, children, maxScale, surfaceRef } = props;
  const host = useContext(FloatingWidgetRoot);
  const { definition, override: saved, scale } = useWidgetSurface(id);
  const override = props.viewportPanel && props.offsetMode === "home" ? undefined : saved;
  const surface = useRef<HTMLDivElement>(null);
  const attach = useCallback((node: HTMLDivElement | null) => {
    surface.current = node;
    surfaceRef?.(node);
  }, [surfaceRef]);
  const editing = useUiStore((s) => s.flexEditMode) && (props.viewportPanel || host !== null) && !props.inert;
  const canResize = editing && definition.capabilities.resize && freeResizeEnabled();
  const floating = override?.placement?.kind === "floating" ? override : undefined;
  const paintScale = !floating ? Math.min(scale, maxScale ?? Infinity) : scale;
  const { preview, begin, commitPlacement } = useFreeWidgetGesture(id, editing, surface, definition.minSize, paintScale);
  const controls = editing && !preview ? (
    <WidgetGestureControls label={definition.label} canMove={definition.capabilities.move}
      canResize={canResize} floating={!!floating} begin={begin}
      detach={() => {
        const rect = surface.current?.getBoundingClientRect();
        if (rect?.width && rect.height) commitPlacement(floatWidgetRect(
          rect, { width: window.innerWidth, height: window.innerHeight }, "move", override,
        ));
      }}
      dock={() => commitPlacement({ placement: { kind: "docked" }, width: undefined, height: undefined })}
    />
  ) : null;
  if (props.viewportPanel) {
    return (
      <FloatingWidget {...props} editing={editing} override={override} preview={preview?.rect} surface={surface} attach={attach} scale={paintScale}>
        {children}
        {controls}
      </FloatingWidget>
    );
  }
  if (host && (floating || preview)) {
    return createPortal(
      <FloatingWidget {...props} override={floating ?? {}} preview={preview?.rect} surface={surface} attach={attach} scale={paintScale}>
        {children}
        {controls}
      </FloatingWidget>,
      host,
    );
  }
  return <MovableWidgetSurface {...props} attach={attach} controls={controls} useCornerGrips={canResize} />;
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
  dockGesture = "surface",
  children,
  attach,
  controls,
  useCornerGrips,
  inert,
}: DraggableWidgetProps & { attach: (node: HTMLDivElement | null) => void; controls: React.ReactNode; useCornerGrips: boolean }) {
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
  const { capabilities, sizing } = getWidgetDefinition(id);
  const register = useCallback((node: HTMLDivElement | null) => {
    ref.current = node;
    attach(node);
  }, [attach, ref]);
  const scaleKey = sizing.kind === "box-scale" || sizing.kind === "content-scale" ? sizing.scaleKey : undefined;
  // A temporary home request takes effect only after the pointer releases.
  const useHomeOffset = offsetMode === "home" && !dragging;
  const dragEnabled = !useHomeOffset && drag && dockGesture === "surface" && !inert;
  // Counter-translate a ghost outline to the docked home position: the node is
  // transformed by `translate(x,y) scale(s)`, so the ghost's own translate lands
  // in scaled space — dividing by `s` cancels it, placing the ghost exactly on
  // the dock (a live "snap zone" marker shown only mid-drag). s=1 ⇒ plain -x/-y.
  const ghostX = useTransform(x, (v) => -v / scale);
  const ghostY = useTransform(y, (v) => -v / scale);
  return (
    <motion.div
      ref={register}
      data-flex-zone={flexZone}
      data-widget-id={id}
      inert={inert}
      drag={dragEnabled}
      dragMomentum={dragMomentum}
      dragElastic={dragElastic}
      onDragStart={onDragStart}
      onDrag={onDrag}
      onDragEnd={onDragEnd}
      onClickCapture={dragEnabled ? (event) => {
        if (!(event.target instanceof Element && event.target.closest("[data-widget-controls]"))) onClickCapture?.(event);
      } : undefined}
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
      data-widget-edit-chrome={controls ? "" : undefined}
    >
      {dragEnabled && dragging && (
        <motion.div
          aria-hidden
          style={{ x: ghostX, y: ghostY }}
          className="pointer-events-none absolute inset-0 z-40 rounded-lg border-2 border-dashed border-sky-300/70 bg-sky-400/10"
        />
      )}
      {children}
      {controls}
      {dragEnabled && capabilities.resize && scaleKey && !useCornerGrips && <ResizeHandle scaleKey={scaleKey} corner={resizeCorner} />}
    </motion.div>
  );
}
