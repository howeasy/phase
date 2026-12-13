import { resolveGameLayout, type GameLayoutInputs, type LayoutPlan, type LayoutRect, type Size } from "./gameLayout.ts";

export interface PhaseDemand {
  phaseGroups: Size;
  combatGroups: Size;
  phaseChip: Size;
  railWithoutCombat: number;
}

export type PhasePresentation = "bar" | "groups" | "chip" | "chip-combat";
export type StatusPresentation = "full" | "compact" | "portrait";

export interface ChromeLayout extends LayoutPlan {
  phasePresentation: PhasePresentation;
  phaseRect: LayoutRect | null;
  phaseTickAnchor: "bar" | "groups" | "combat" | null;
  statusPresentation: StatusPresentation;
  choiceBoundaryY: number;
}

export function resolveChromeLayout(input: GameLayoutInputs, demand: PhaseDemand): ChromeLayout {
  const { mobile, compact, portrait } = input;
  const { phaseGroups, combatGroups, phaseChip, railWithoutCombat } = demand;
  const statusPresentation = !mobile ? "full" : portrait ? "portrait" : compact ? "compact" : "full";
  // Probe the same inline budget before and after the bar unmounts.
  const wantsBar = !mobile && !compact;
  let plan = resolveGameLayout({ ...input, reserveBarWidth: wantsBar });
  if (wantsBar && !plan.barFits) plan = resolveGameLayout({ ...input, reserveBarWidth: false, barHeight: 0 });
  let phasePresentation: PhasePresentation = "chip";
  let phaseRect: LayoutRect | null = null;

  if (wantsBar && plan.barFits) {
    // The allocated bar includes its compact and collapsed arrangements.
    // PlayerBar alone measures which of those preserves every control.
    phasePresentation = "bar";
  } else if (!mobile && compact) {
    const { width, height } = phaseGroups;
    const limits = plan.bandLimits.bottom;
    const floor = limits.min + height;
    if (width > 0 && height > 0 && width <= plan.hand.width && floor <= limits.max && !plan.frameScroll) {
      // Spend unused band space first. Reallocate only the shortfall, without
      // feeding the phase strip back into the hand's exit reservation.
      const candidate = resolveGameLayout({ ...input, heldReach: floor });
      if (!candidate.frameScroll) {
        plan = candidate;
        phasePresentation = "groups";
        phaseRect = { x: plan.hand.x + (plan.hand.width - width) / 2, y: plan.hand.y, width, height };
      }
    }
  } else if (mobile && !portrait && combatGroups.width > 0 && phaseChip.width > 0
    && Math.max(combatGroups.width, phaseChip.width) <= plan.railInline) {
    const candidate = resolveGameLayout({
      ...input, railHeight: Math.max(railWithoutCombat, phaseChip.height) + combatGroups.height,
    });
    if (!candidate.railScroll && !candidate.frameScroll) {
      plan = candidate;
      phasePresentation = "chip-combat";
    }
  }

  return {
    ...plan, phasePresentation, phaseRect, statusPresentation,
    phaseTickAnchor: phasePresentation === "chip" ? null
      : phasePresentation === "chip-combat" ? "combat" : phasePresentation,
    choiceBoundaryY: plan.battlefield.y + plan.battlefield.height,
  };
}

export function choiceBottom(
  viewportHeight: number,
  frame: { top: number; bottom: number },
  scrollTop: number,
  choiceBoundaryY: number,
  hudTop: number | undefined,
  promptBottom: number,
  actionsHeight: number,
): number {
  const safeBottom = Math.min(frame.bottom, viewportHeight);
  const boundary = Math.min(frame.top - scrollTop + choiceBoundaryY, safeBottom, hudTop ?? Infinity);
  const belowPrompt = Math.ceil(Math.max(0, frame.top, promptBottom) + 8 + actionsHeight);
  return viewportHeight - Math.min(Math.floor(safeBottom), Math.max(Math.floor(boundary - 8), belowPrompt));
}
