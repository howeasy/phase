import { createContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePreferencesStore, type DialogWidgetId, type WidgetOverride } from "../../stores/preferencesStore.ts";

export const DecisionRecovery = createContext<{
  id: DialogWidgetId | null;
  attach: (element: HTMLDivElement | null) => void;
  atHome: boolean;
} | null>(null);

function reachable(surface: HTMLElement) {
  // Measure the actual card, not just the edit frame: header nudges are local
  // transforms. A partly visible panel is not evidence of involuntary loss.
  const panel = surface.querySelector<HTMLElement>('[role="dialog"]') ?? surface;
  const rect = panel.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  return getComputedStyle(panel).visibility !== "hidden" && rect.width > 0 && rect.height > 0
    && rect.right > left && rect.left < left + (viewport?.width ?? window.innerWidth)
    && rect.bottom > top && rect.top < top + (viewport?.height ?? window.innerHeight);
}

interface Presentation {
  identity: unknown;
  surface: HTMLElement;
  override?: WidgetOverride;
}

/** The escape hatch belongs to the current decision, never its saved layout.
 * Observe only layout events, not elapsed time or arbitrary content changes. */
export function useDecisionRecovery(id: DialogWidgetId | null, identity: unknown, peeked: boolean) {
  const [surface, attach] = useState<HTMLDivElement | null>(null);
  const [home, setHome] = useState<Presentation | null>(null);
  const override = usePreferencesStore((s) => id ? s.flexLayout.overrides[id] : undefined);
  const preset = usePreferencesStore((s) => id ? s.flexLayout.activePreset : undefined);
  const atHome = home !== null && home.identity === identity && home.surface === surface && home.override === override;
  const previous = useRef<(Presentation & { reachable: boolean; preset?: string }) | null>(null);

  useLayoutEffect(() => {
    if (!surface || !id || peeked) {
      previous.current = null;
      return;
    }
    const before = previous.current;
    const current = { surface, identity, override, preset, reachable: reachable(surface) };
    previous.current = current;
    // A free drag writes a custom override. Record the player's new baseline
    // (even offscreen), don't mistake that edit for applying a preset.
    if (before?.surface === surface && before.identity === identity && before.reachable
      && preset !== "custom" && (preset !== before.preset || override !== before.override)
      && !current.reachable) setHome(current);

    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const visible = reachable(surface);
        if (current.reachable && !visible) setHome({ surface, identity, override });
        current.reachable = visible;
      });
    };
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", resize);
    window.visualViewport?.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      window.removeEventListener("orientationchange", resize);
      window.visualViewport?.removeEventListener("resize", resize);
    };
  }, [id, surface, identity, override, preset, peeked, atHome]);

  const context = useMemo(() => ({ id, attach, atHome, home }), [id, atHome, home]);
  return {
    context,
    pending: !!id && !!surface,
    reveal: () => { if (surface) setHome({ surface, identity, override }); },
  };
}
