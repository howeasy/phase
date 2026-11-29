import { useRef } from "react";
import type { CSSProperties } from "react";

import type { Act, LightSide, LightTone } from "../../viewmodel/stateDisplay.ts";

interface StateLightProps {
  /** The wash to show, or `null` when nothing is lit. The element stays
   *  mounted so the wash can fade its opacity out instead of vanishing. */
  tone: LightTone | null;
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
 *
 * The element is never conditionally mounted: clearing the light sets
 * `data-state-lit="false"`, which fades out over 0.35s while the last tone and
 * geometry stay for the transition. Every tone fades in with the mock-up's
 * subtle strength; which tone appears at all, and when, is the display's
 * business (`seatAttentionTone` and the shared priority pause).
 */
export function StateLight({ tone, side, act = "me", className = "" }: StateLightProps) {
  const lit = tone !== null;
  const resolvedSide = side ?? (act === "them" ? "top" : act === "both" ? "both" : "bottom");
  // The last lit presentation survives the frame the light clears, so the
  // opacity transition runs on the wash that was actually on screen.
  const lastShown = useRef<{ tone: LightTone; side: LightSide; act: Act }>({
    tone: "rose",
    side: resolvedSide,
    act,
  });
  if (tone !== null) lastShown.current = { tone, side: resolvedSide, act };
  const shown = tone !== null ? { tone, side: resolvedSide, act } : lastShown.current;
  if (shown.side === "none") return null;

  return (
    <div
      aria-hidden
      className={`state-light pointer-events-none ${className}`}
      data-state-act={shown.act}
      data-state-lit={lit ? "true" : "false"}
      data-state-tone={shown.tone}
      data-state-side={shown.side}
      style={{ "--state-who": TONE_COLOR[shown.tone] } as CSSProperties}
    />
  );
}
