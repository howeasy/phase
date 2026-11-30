import type { GroupedPermanent } from "../../viewmodel/battlefieldProps.ts";
import { MELDED_CARD_SCALE } from "./boardSizing.ts";

export type BattlefieldRowType = "creatures" | "lands" | "support" | "planeswalkers" | "other";
export type GroupRenderMode = "single" | "staggered" | "expanded" | "forcedExpanded" | "collapsed";

export const GROUP_COLLAPSE_THRESHOLD = 5;

const GROUP_STAGGER_PX_BY_ROW: Record<BattlefieldRowType, number> = {
  creatures: 20,
  lands: 10,
  support: 14,
  planeswalkers: 14,
  other: 14,
};

export function groupStaggerPx(rowType: BattlefieldRowType): number {
  return GROUP_STAGGER_PX_BY_ROW[rowType];
}

interface GroupRenderOptions {
  manualExpanded: boolean;
  containsBlockableAttackerDuringBlockers: boolean;
}

export function getGroupRenderMode(
  group: GroupedPermanent,
  { manualExpanded, containsBlockableAttackerDuringBlockers }: GroupRenderOptions,
): GroupRenderMode {
  if (group.count <= 1) return "single";
  const countedStack = group.tokenFamily !== undefined || group.count >= GROUP_COLLAPSE_THRESHOLD;
  // Counted stacks offer individual block targets through their picker.
  // Staggered cards need independent hit areas while assigning blockers.
  if (!countedStack && containsBlockableAttackerDuringBlockers) return "forcedExpanded";
  if (manualExpanded) return "expanded";
  return countedStack ? "collapsed" : "staggered";
}

export function visibleCardSlotCount(
  renderMode: GroupRenderMode,
  group: GroupedPermanent,
): number {
  return renderMode === "expanded" || renderMode === "forcedExpanded" ? group.count : 1;
}

/** Size of a group's cards as a multiple of the row's card size. */
export function groupCardScale(group: GroupedPermanent): number {
  return group.representative?.isMelded ? MELDED_CARD_SCALE : 1;
}

/** Row width a group's visible cards occupy, in normal-card slots. */
export function visibleCardSlotWidth(
  renderMode: GroupRenderMode,
  group: GroupedPermanent,
): number {
  return visibleCardSlotCount(renderMode, group) * groupCardScale(group);
}

export function visibleStaggerCount(
  renderMode: GroupRenderMode,
  group: GroupedPermanent,
): number {
  return renderMode === "staggered" ? Math.max(0, group.count - 1) : 0;
}
