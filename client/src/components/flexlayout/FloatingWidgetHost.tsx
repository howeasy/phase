import { useState, type CSSProperties, type ReactNode } from "react";
import { FloatingWidgetRoot } from "./floatingWidgetRoot.ts";

export function FloatingWidgetHost({ children, style, layer = "board" }: {
  children: ReactNode;
  style?: CSSProperties;
  layer?: "board" | "dialog";
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <FloatingWidgetRoot.Provider value={host}>
      {children}
      <div
        ref={setHost}
        data-floating-widget-host=""
        className={`game-no-select pointer-events-none fixed inset-0 text-white ${layer === "dialog" ? "z-[51]" : "z-[36]"}`}
        style={style}
      />
    </FloatingWidgetRoot.Provider>
  );
}
