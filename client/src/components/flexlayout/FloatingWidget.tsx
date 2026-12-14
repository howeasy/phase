import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { observeViewportSize } from "../../utils/screenScale.ts";
import type { WidgetOverride } from "../../stores/preferencesStore.ts";
import { composeWidgetLayout } from "./composeWidgetLayout.ts";

export function FloatingWidget({ children, override, flexZone, className, style }: {
  children: ReactNode;
  override: WidgetOverride;
  flexZone: string;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState(() => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }));
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => observeViewportSize(() => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    setSpace((old) => old.width === width && old.height === height ? old : { ...old, width, height });
  }), []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || (override.width !== undefined && override.height !== undefined)) return;
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = el;
      setSize((old) => old.width === width && old.height === height ? old : { width, height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [override.width, override.height]);
  const box = composeWidgetLayout(undefined, override, size, space);
  return (
    <div ref={ref} className={className} data-flex-zone={flexZone} data-widget-floating="" style={{
      ...style, position: "absolute", inset: "auto", left: box.x, top: box.y,
      width: override.width ?? style?.width ?? "max-content", height: override.height ?? "auto",
      maxWidth: "none", maxHeight: "none", margin: 0, zIndex: override.order,
      visibility: override.visibility, pointerEvents: style?.pointerEvents ?? "auto",
    }}>
      {children}
    </div>
  );
}
