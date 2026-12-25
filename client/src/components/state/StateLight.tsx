import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import type { Act, LightSide, LightTone } from "../../viewmodel/stateDisplay.ts";
import { useMomentCues } from "../../animation/momentCues.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";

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

export const TABLE_WASH_HOLD_MS = 1_600;

/** Retain the last painted wash while a seat cue has the table's attention. */
export function TableStateLight(props: StateLightProps) {
  const run = useMomentCues((state) => state.cues.find((cue) => cue.running && cue.slot !== "table")?.run);
  const motionEnabled = usePreferencesStore((state) => state.animationSpeedMultiplier > 0);
  const [expired, setExpired] = useState<typeof run>(undefined);
  const lastShown = useRef(props);
  const held = motionEnabled && run !== undefined && run !== expired;
  const shown = held ? lastShown.current : props;

  useLayoutEffect(() => {
    lastShown.current = shown;
  }, [shown]);
  useLayoutEffect(() => {
    if (!held) return;
    const remaining = TABLE_WASH_HOLD_MS - (performance.now() - run.startedAt);
    if (remaining <= 0) {
      setExpired(run);
      return;
    }
    const timer = setTimeout(() => setExpired(run), remaining);
    return () => clearTimeout(timer);
  }, [held, run]);

  return <StateLight {...shown} />;
}

/**
 * One radial table wash from the mock-up's `.light` rule. Purely decorative:
 * `pointer-events-none`, `aria-hidden`, and no state.
 *
 * The element is never conditionally mounted: clearing the light sets
 * `data-state-lit="false"`, which fades out over 0.35s while the last tone and
 * geometry stay for the transition. Every tone fades in with the mock-up's
 * subtle strength; which tone appears at all, and when, is the display's
 * business (`stateDisplayFor` and the shared priority pause).
 */
export function StateLight({ tone, side, act = "me", className = "" }: StateLightProps) {
  const resolvedSide = side ?? (act === "them" ? "top" : act === "both" ? "both" : "bottom");
  // Independent opacity transitions: changing actor must not recolor or move
  // the outgoing wash while it is still visible.
  return (["rose", "emerald", "amber"] as const).map((color) => (
    <ToneWash key={color} tone={color} lit={tone === color && resolvedSide !== "none"}
      side={resolvedSide} act={act} className={className} />
  ));
}

function ToneWash({ tone, lit, side, act, className }: {
  tone: LightTone; lit: boolean; side: LightSide; act: Act; className: string;
}) {
  const lastShown = useRef({ side, act });
  const pace = usePreferencesStore(s => s.animationSpeedMultiplier);
  if (lit) lastShown.current = { side, act };
  const shown = lastShown.current;

  return (
    <div
      aria-hidden
      className={`state-light pointer-events-none ${className}`}
      data-state-act={shown.act}
      data-state-lit={lit ? "true" : "false"}
      data-state-tone={tone}
      data-state-side={shown.side}
      style={{
        "--state-who": TONE_COLOR[tone],
        transitionDuration: `${(lit ? 900 : 350) * pace}ms, ${550 * pace}ms, ${400 * pace}ms`,
        animationDelay: `${900 * pace}ms`,
        animationDuration: `${2400 * pace}ms`,
        animationIterationCount: pace > 0 ? undefined : 0,
      } as CSSProperties}
    />
  );
}
