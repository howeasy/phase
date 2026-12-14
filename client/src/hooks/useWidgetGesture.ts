import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { type MotionStyle, type MotionValue, type PanInfo, useMotionValue } from "framer-motion";

import { useUiStore } from "../stores/uiStore.ts";
import { usePreferencesStore, type WidgetOffset } from "../stores/preferencesStore.ts";
import type { WidgetId } from "../components/flexlayout/widgetRegistry.ts";
import { useWidgetAnchor } from "./useWidgetAnchor.ts";
import { useWidgetSurface } from "./useWidgetSurface.ts";

/** Keep at least this many pixels of a widget on-screen when clamping a
 *  cross-monitor offset back into view. */
const VIEWPORT_MARGIN = 24;

/** Release within this many pixels of the docked home (offset 0,0) and the
 *  widget magnetically snaps back home. Matches the home-ghost affordance. */
const SNAP_HOME_PX = 28;

/** Allowed translations relative to the widget's untransformed anchor. */
export interface WidgetOffsetBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Props to spread onto the inner `motion.div` that wraps a widget's content.
 *  `x`/`y` apply the persisted offset at all times (so a customized layout
 *  survives normal play); `drag` is enabled only in Flex Layout edit mode. */
export interface DraggableWidgetProps {
  ref: React.RefObject<HTMLDivElement | null>;
  style: MotionStyle;
  drag: boolean;
  dragMomentum: false;
  dragElastic: 0;
  onDragStart: (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
  onDrag?: (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
  onDragEnd: () => void;
  onClickCapture?: (e: React.MouseEvent) => void;
  /** True while a reposition drag is in progress — gates the home-ghost. */
  dragging: boolean;
  /** Live offset motion values, so the call site can counter-translate a
   *  home-ghost marker to the docked position (the "snap zone"). */
  x: MotionValue<number>;
  y: MotionValue<number>;
  /** Box-scale applied to this widget (1 unless box-scalable + scaled). The
   *  home-ghost must divide its counter-translate by this, since the scale
   *  composes with `x`/`y` in the same transform. */
  scale: number;
}

/**
 * Makes a board widget drag-repositionable in Flex Layout edit mode, persisting
 * its offset to `preferencesStore`. Net-new infrastructure built directly on
 * Framer Motion's `drag` (it is NOT a wrapper over the card gesture hook, which
 * owns the card-cast release decision in `game/cardGesture`). Returns props for
 * an inner `motion.div`;
 * the call site decides which node to wrap so existing transforms (e.g. a HUD's
 * `-translate-x-1/2`) on the outer node are never clobbered.
 */
export function useWidgetGesture(
  id: WidgetId,
  offsetBounds?: WidgetOffsetBounds,
  maxScale = Infinity,
): DraggableWidgetProps {
  const { definition, offset, scale: savedScale } = useWidgetSurface(id);
  const flexEditMode = useUiStore((s) => s.flexEditMode && definition.capabilities.move);
  const scale = Math.min(savedScale, maxScale);
  const { ref, measure } = useWidgetAnchor(id, "home");
  const x = useMotionValue(offset?.dx ?? 0);
  const y = useMotionValue(offset?.dy ?? 0);
  const [dragging, setDragging] = useState(false);
  const dragInProgress = useRef(false);
  const fittedDragSample = useRef<{
    offsetX: number; offsetY: number;
    originX: number; originY: number;
    screenX: number; screenY: number;
  } | null>(null);
  const { left, right, top, bottom } = offsetBounds ?? {};
  const bounded = offsetBounds !== undefined;
  // Scroll clipping can start or stop mid-gesture. Unlike a fitted HUD,
  // the rail must follow the current scrollport, not the initial anchor.
  const rail = id === "actionRail";
  const fitRail = useCallback(() => {
    if (!rail || left === undefined || right === undefined || top === undefined || bottom === undefined) return;
    x.set(Math.max(left, Math.min(right, x.get())));
    y.set(Math.max(top, Math.min(bottom, y.get())));
  }, [rail, left, right, top, bottom, x, y]);
  const measureAnchor = useCallback(() => measure() ?? { x: 0, y: 0 }, [measure]);

  // CSS anchors can change even when the four translation limits do not.
  // Compensate the fitted HUD before paint. A newly clipped rail must
  // instead move inside the scrollport, even with a stationary pointer.
  useLayoutEffect(() => {
    if (!dragInProgress.current) return;
    if (rail) return fitRail();
    const sample = fittedDragSample.current;
    if (!sample) return;
    const anchor = measureAnchor();
    x.set(sample.screenX - anchor.x);
    y.set(sample.screenY - anchor.y);
  });

  // Re-apply the saved preference before fitting the rendered offset. Board
  // growth restores a customization that was temporarily bounded on a phone.
  // Neither this fit nor the legacy viewport recovery writes preferences.
  // Bounds may change in response to the translated widget itself. The pointer
  // owns both motion values until release, even before dragging state commits.
  useLayoutEffect(() => {
    if (dragInProgress.current) return;
    x.set(offset?.dx ?? 0);
    y.set(offset?.dy ?? 0);
    if (left !== undefined && right !== undefined && top !== undefined && bottom !== undefined) {
      x.set(Math.max(left, Math.min(right, x.get())));
      y.set(Math.max(top, Math.min(bottom, y.get())));
      return;
    }
    const el = ref.current;
    if (!el || offset == null) return;
    const rect = el.getBoundingClientRect();
    let cx = x.get();
    let cy = y.get();
    if (rect.left > window.innerWidth - VIEWPORT_MARGIN) {
      cx -= rect.left - (window.innerWidth - VIEWPORT_MARGIN);
    }
    if (rect.top > window.innerHeight - VIEWPORT_MARGIN) {
      cy -= rect.top - (window.innerHeight - VIEWPORT_MARGIN);
    }
    if (rect.right < VIEWPORT_MARGIN) cx += VIEWPORT_MARGIN - rect.right;
    if (rect.bottom < VIEWPORT_MARGIN) cy += VIEWPORT_MARGIN - rect.bottom;
    if (cx !== x.get()) x.set(cx);
    if (cy !== y.get()) y.set(cy);
  }, [offset?.dx, offset?.dy, offset, ref, x, y, left, right, top, bottom, dragging]);

  const persist = useCallback(
    (next: WidgetOffset) => {
      const store = usePreferencesStore.getState();
      switch (id) {
        case "opponentHud:oneVsOne": store.setFlexOpponentHudOffset("oneVsOne", next); break;
        case "opponentHud:multiplayer": store.setFlexOpponentHudOffset("multiplayer", next); break;
        case "hand": case "battlefield": break;
        default: store.setFlexWidgetOffset(id, next);
      }
    },
    [id],
  );

  const onDragStart = useCallback((_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    dragInProgress.current = true;
    const anchor = bounded && !rail ? measureAnchor() : null;
    fittedDragSample.current = anchor ? {
      offsetX: 0, offsetY: 0,
      // Framer queues onDragStart after its first raw origin + offset write.
      originX: anchor.x + x.get() - info.offset.x,
      originY: anchor.y + y.get() - info.offset.y,
      screenX: anchor.x + x.get(), screenY: anchor.y + y.get(),
    } : null;
    setDragging(true);
  }, [bounded, rail, measureAnchor, x, y]);

  // Framer writes origin + pointer offset on every frame, including stationary
  // samples. Our origin and fitted sample are screen-space positions, so a CSS
  // anchor shift must be removed from both fresh and repeated translations.
  const onDrag = useCallback((_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (left === undefined || right === undefined || top === undefined || bottom === undefined) return;
    const sample = fittedDragSample.current;
    if (!dragInProgress.current || !sample) return;
    const anchor = measureAnchor();
    if (sample.offsetX !== info.offset.x || sample.offsetY !== info.offset.y) {
      sample.offsetX = info.offset.x;
      sample.offsetY = info.offset.y;
      sample.screenX = anchor.x + Math.max(left, Math.min(right, sample.originX + info.offset.x - anchor.x));
      sample.screenY = anchor.y + Math.max(top, Math.min(bottom, sample.originY + info.offset.y - anchor.y));
    }
    // Tighter bounds alone cannot move a stationary hold; release owns its fit.
    x.set(sample.screenX - anchor.x);
    y.set(sample.screenY - anchor.y);
  }, [x, y, measureAnchor, left, right, top, bottom]);

  const onDragEnd = useCallback(() => {
    const sample = fittedDragSample.current;
    const anchor = sample ? measureAnchor() : null;
    let dx = Math.round(sample && anchor ? sample.screenX - anchor.x : x.get());
    let dy = Math.round(sample && anchor ? sample.screenY - anchor.y : y.get());
    // Magnetic snap is a candidate offset, not an exemption from current bounds.
    if (Math.abs(dx) <= SNAP_HOME_PX && Math.abs(dy) <= SNAP_HOME_PX) {
      dx = 0;
      dy = 0;
    }
    if (left !== undefined && right !== undefined && top !== undefined && bottom !== undefined) {
      dx = Math.max(left, Math.min(right, dx));
      dy = Math.max(top, Math.min(bottom, dy));
      // Framer starts a release animation even with momentum disabled. Do not
      // let it restore the pre-fit position after this drop takes ownership.
      x.stop();
      y.stop();
    }
    x.set(dx);
    y.set(dy);
    persist({ dx, dy });
    dragInProgress.current = false;
    fittedDragSample.current = null;
    setDragging(false);
  }, [persist, x, y, measureAnchor, left, right, top, bottom]);

  // In edit mode, a functional control (rail button, pile, stack/log) is
  // drag-only — swallow the click so a reposition tap can't also fire its action.
  const onClickCapture = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return {
    ref,
    // `scale` composes with the drag translate; only emitted when non-default so
    // an unscaled widget's transform is untouched. transform-origin is set at the
    // call site (each widget anchors its scale to its docked corner).
    style: scale !== 1 ? { x, y, scale } : { x, y },
    drag: flexEditMode,
    dragMomentum: false,
    dragElastic: 0,
    onDragStart,
    onDrag: bounded ? (rail ? fitRail : onDrag) : undefined,
    onDragEnd,
    onClickCapture: flexEditMode ? onClickCapture : undefined,
    dragging,
    x,
    y,
    scale,
  };
}

/** Re-export for call sites that wire `onDragEnd`-style handlers themselves. */
export type { PanInfo };
