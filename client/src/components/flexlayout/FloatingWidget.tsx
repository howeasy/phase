import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { observeViewportSize } from "../../utils/screenScale.ts";
import type { WidgetOverride } from "../../stores/preferencesStore.ts";
import { composeWidgetLayout } from "./composeWidgetLayout.ts";
import type { LayoutRect } from "./gameLayout.ts";

export function FloatingWidget({ children, override, flexZone, className, style, surface, attach, preview, scale, id, inert, viewportPanel, editing }: {
  editing?: boolean;
  viewportPanel?: boolean;
  id: string;
  inert?: boolean;
  children: ReactNode;
  override?: WidgetOverride;
  flexZone: string;
  className?: string;
  style?: CSSProperties;
  surface: RefObject<HTMLDivElement | null>;
  attach: (node: HTMLDivElement | null) => void;
  preview?: LayoutRect;
  scale: number;
}) {
  const [space, setSpace] = useState(() => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }));
  const [size, setSize] = useState({ width: 0, height: 0 });
  const floating = !!preview || override?.placement?.kind === "floating";
  useLayoutEffect(() => !floating ? undefined : observeViewportSize(() => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    setSpace((old) => old.width === width && old.height === height ? old : { ...old, width, height });
  }), [floating]);
  useLayoutEffect(() => {
    const el = surface.current;
    if (!floating || !el || (override?.width !== undefined && override.height !== undefined)) return;
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = el;
      setSize((old) => old.width === width && old.height === height ? old : { width, height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [floating, override?.width, override?.height, surface]);
  const box = preview ?? composeWidgetLayout(undefined, override, size, space);
  const width = preview?.width ?? override?.width;
  const height = preview?.height ?? override?.height;
  const geometry = floating ? {
    ...style, position: viewportPanel ? "fixed" : "absolute", right: "auto", bottom: "auto", left: box.x, top: box.y,
    "--floating-widget-width": width === undefined ? undefined : `${width / scale}px`,
    "--floating-widget-height": height === undefined ? undefined : `${height / scale}px`,
    width: "var(--floating-widget-width, max-content)", height: "var(--floating-widget-height, auto)",
    transform: scale === 1 ? undefined : `scale(${scale})`, transformOrigin: "top left",
    maxWidth: "none", maxHeight: "none", margin: 0, zIndex: override?.order,
    minWidth: 0, minHeight: 0, visibility: override?.visibility, pointerEvents: style?.pointerEvents ?? "auto",
  } satisfies CSSProperties & Record<`--${string}`, string | undefined> : {
    ...style, visibility: override?.visibility,
    translate: box.x || box.y ? `${box.x}px ${box.y}px` : undefined,
  };
  return (
    <div ref={attach} className={className} inert={inert} data-flex-zone={flexZone} data-widget-id={id}
      data-widget-edit-chrome={editing && !floating ? "" : undefined}
      data-widget-floating={floating ? "" : undefined} style={geometry}>
      {children}
    </div>
  );
}
