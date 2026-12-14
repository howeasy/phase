import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { usePreferencesStore, type WidgetId, type WidgetOverride } from "../../stores/preferencesStore.ts";
import type { LayoutRect, Size } from "./gameLayout.ts";
import { floatWidgetRect, resizeWidgetRect, type WidgetGesture } from "./widgetGestureGeometry.ts";
import { countLayoutPerf } from "./layoutPerf.ts";

interface Preview {
  rect: LayoutRect;
  gesture: WidgetGesture;
}

export function useFreeWidgetGesture(
  id: Exclude<WidgetId, "hand">,
  enabled: boolean,
  surface: RefObject<HTMLDivElement | null>,
  minSize: Size,
  scale: number,
) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const end = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!enabled) setPreview(null);
    return () => end.current?.();
  }, [enabled, id]);

  const begin = useCallback((event: PointerEvent, gesture: WidgetGesture) => {
    if (!enabled || end.current || event.button !== 0) return;
    const measured = surface.current?.getBoundingClientRect();
    if (!measured?.width || !measured.height) return;
    event.preventDefault();
    event.stopPropagation();
    const origin = { x: measured.left, y: measured.top, width: measured.width, height: measured.height };
    const controller = new AbortController();
    let rect = origin;
    let dx = 0;
    let dy = 0;
    let raf: number | null = null;
    const paint = () => {
      raf = null;
      const el = surface.current;
      if (!el) return;
      if (import.meta.env.VITE_LAYOUT_PERF === "1") countLayoutPerf(`widget:${id}:${gesture}`);
      el.style.translate = `${rect.x - origin.x}px ${rect.y - origin.y}px`;
      if (gesture !== "move") {
        el.style.setProperty("--floating-widget-width", `${rect.width / scale}px`);
        el.style.setProperty("--floating-widget-height", `${rect.height / scale}px`);
      }
    };
    const sample = (e: PointerEvent) => {
      dx = e.clientX - event.clientX;
      dy = e.clientY - event.clientY;
      rect = gesture === "move" ? { ...origin, x: origin.x + dx, y: origin.y + dy }
        : resizeWidgetRect(origin, gesture, dx, dy, minSize);
    };
    const teardown = () => {
      controller.abort();
      if (raf !== null) cancelAnimationFrame(raf);
      if (surface.current) {
        surface.current.style.removeProperty("translate");
        // React restores the base custom properties when the preview exits.
        surface.current.style.setProperty("--floating-widget-width", `${origin.width / scale}px`);
        surface.current.style.setProperty("--floating-widget-height", `${origin.height / scale}px`);
      }
      end.current = null;
    };
    const finish = (commit: boolean) => {
      teardown();
      if (commit && (gesture === "move" || dx !== 0 || dy !== 0)) {
        const store = usePreferencesStore.getState();
        store.setWidgetOverride(id, floatWidgetRect(rect, { width: window.innerWidth, height: window.innerHeight },
          gesture, store.flexLayout.overrides[id]));
      }
      setPreview(null);
    };
    end.current = teardown;
    setPreview({ rect: origin, gesture });
    const options = { capture: true, signal: controller.signal };
    window.addEventListener("pointermove", (e) => {
      if (e.pointerId !== event.pointerId) return;
      if (e.pointerType === "mouse" && !(e.buttons & 1)) {
        finish(true);
        return;
      }
      sample(e);
      if (raf === null) raf = requestAnimationFrame(paint);
    }, options);
    window.addEventListener("pointerup", (e) => {
      if (e.pointerId !== event.pointerId) return;
      sample(e);
      finish(true);
    }, options);
    window.addEventListener("pointercancel", (e) => {
      if (e.pointerId === event.pointerId) finish(false);
    }, options);
    window.addEventListener("blur", () => finish(false), options);
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    }, options);
  }, [enabled, id, minSize, scale, surface]);

  const commitPlacement = useCallback((patch: WidgetOverride) => {
    usePreferencesStore.getState().setWidgetOverride(id, patch);
  }, [id]);

  return { preview, begin, commitPlacement };
}
