import { useState, type CSSProperties, type ReactNode } from "react";
import { FloatingWidgetRoot } from "./floatingWidgetRoot.ts";

export function FloatingWidgetHost({ children, style }: { children: ReactNode; style: CSSProperties }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  return (
    <FloatingWidgetRoot.Provider value={host}>
      {children}
      <div
        ref={setHost}
        data-floating-widget-host=""
        className="game-no-select pointer-events-none fixed inset-0 z-[36] text-white"
        style={style}
      />
    </FloatingWidgetRoot.Provider>
  );
}
