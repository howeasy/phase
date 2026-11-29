import type { CSSProperties } from "react";

import type { Act, LightSide, LightTone } from "../../viewmodel/stateDisplay.ts";

interface StateLightProps {
  tone: LightTone;
  /** Which half of the table is lit. Derived from `act` unless a split pane
   *  needs a fixed bottom glow inside its own box. */
  side?: LightSide;
  act?: Act;
  className?: string;
}

const TONE_COLOR: Record<LightTone, string> = {
  emerald: "#10b981",
  rose: "#f43f5e",
  amber: "#f59e0b",
};

/**
 * One radial table wash from the mock-up's `.light` rule. Purely decorative:
 * `pointer-events-none`, `aria-hidden`, and no state.
 */
export function StateLight({ tone, side, act = "me", className = "" }: StateLightProps) {
  const resolvedSide = side ?? (act === "them" ? "top" : act === "both" ? "both" : "bottom");
  if (resolvedSide === "none") return null;

  return (
    <div
      aria-hidden
      className={`state-light pointer-events-none ${className}`}
      data-state-act={act}
      data-state-tone={tone}
      data-state-side={resolvedSide}
      style={{ "--state-who": TONE_COLOR[tone] } as CSSProperties}
    />
  );
}
