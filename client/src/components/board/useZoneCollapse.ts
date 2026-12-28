import { useState } from "react";

import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { useIsMobile } from "../../hooks/useIsMobile.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";

const MOBILE_COLLAPSE_GROUPS = 4;
const DESKTOP_COLLAPSE_GROUPS = 8;
// Split panes are a third of the board width, so loose lands/support crowd
// ~3× sooner than the full-width desktop threshold assumes. Creatures are
// exempt — they're the pane's primary content and size-to-fit instead.
const SPLIT_COLLAPSE_GROUPS = 4;
// Creatures own the full board width (lands/support each share a half-row), so
// they tolerate more cards before crowding. Identical tokens already stack into
// one group, so the creature threshold counts GROUPS (distinct stacks), not
// bodies: a lone 20-token Saproling swarm shouldn't trip the overflow.
const MOBILE_COLLAPSE_CREATURE_GROUPS = 6;
const DESKTOP_COLLAPSE_CREATURE_GROUPS = 12;
const COLLAPSE_HYSTERESIS_GROUPS = 2;

function exceedsWithHysteresis(
  wasExceeded: boolean,
  metric: number,
  bound: number,
  boundChanged: boolean,
): boolean {
  if (boundChanged) return metric > bound;
  if (!wasExceeded) return metric > bound;
  return metric > bound - COLLAPSE_HYSTERESIS_GROUPS;
}

export interface ZoneCollapseDecision {
  threshold: number;
  collapsed: boolean;
}

interface ZoneCollapseHistory {
  rowKey: string;
  threshold: number;
  collapsed: boolean;
}

function nextCollapseHistory(
  previous: ZoneCollapseHistory | null,
  rowKey: string | null,
  threshold: number,
  groupCount: number,
  collapseMode: unknown,
): ZoneCollapseHistory | null {
  if (rowKey === null) return null;
  // Persisted values are external input: only an explicit "on"/"off" overrides
  // auto, so legacy or corrupt preferences fall back to the row's auto history.
  const collapsed = collapseMode === "on" || (
    collapseMode !== "off" && exceedsWithHysteresis(
      previous?.collapsed ?? false,
      groupCount,
      threshold,
      previous?.threshold !== threshold,
    )
  );
  return { rowKey, threshold, collapsed };
}

function sameCollapseHistory(
  a: ZoneCollapseHistory | null,
  b: ZoneCollapseHistory | null,
): boolean {
  if (a === b) return true;
  return a !== null && b !== null
    && a.rowKey === b.rowKey
    && a.threshold === b.threshold
    && a.collapsed === b.collapsed;
}

/**
 * One collapse decision for lands, support, and creature overflow rows. A
 * caller that also needs to know whether a zone paints inline cards (e.g. the
 * seat fit's inline support base sample) owns this hook and passes its returned
 * decision down to the row, so rendering and refit read the same history.
 * For a lifted caller, rowKey tracks which row subtree is mounted (null
 * when absent). Row-local callers keep the default for their whole mount.
 */
export function useZoneCollapse(
  zone: "lands" | "support" | "creatures",
  groupCount: number,
  splitOverview: boolean,
  rowKey: string | null = "mounted",
): ZoneCollapseDecision {
  const isMobile = useIsMobile();
  const isCompactHeight = useIsCompactHeight();
  const compact = isMobile || isCompactHeight;
  const threshold = zone === "creatures"
    ? (compact ? MOBILE_COLLAPSE_CREATURE_GROUPS : DESKTOP_COLLAPSE_CREATURE_GROUPS)
    : splitOverview
      ? SPLIT_COLLAPSE_GROUPS
      : (compact ? MOBILE_COLLAPSE_GROUPS : DESKTOP_COLLAPSE_GROUPS);
  // Per-row user override (lands/support). Creatures have no preference, so
  // they always fall through to "auto" (the threshold compare below).
  const collapseLands = usePreferencesStore((s) => s.collapseLands);
  const collapseSupport = usePreferencesStore((s) => s.collapseSupport);
  const collapseMode: unknown =
    zone === "lands" ? collapseLands : zone === "support" ? collapseSupport : "auto";
  // The auto-collapse decision remembers its current state (hysteresis): group
  // counts jitter as cards tap/untap, take damage, or gain/lose counters, and
  // a pure threshold compare would flip a crowded row between inline cards and
  // the summary launcher on every such change. Once collapsed, the row
  // re-expands only after the count falls back under the bound by
  // COLLAPSE_HYSTERESIS_GROUPS. A bound change itself (resize, viewport)
  // re-decides from scratch — those are deliberate, not jitter.
  //
  // React owns the history so a render never mutates it: the render-phase
  // update below commits the same transition the row paints and the seat fit
  // samples, with no effect-driven frame, and an abandoned concurrent render's
  // update is discarded with that render.
  const [history, setHistory] = useState<ZoneCollapseHistory | null>(() =>
    nextCollapseHistory(null, rowKey, threshold, groupCount, collapseMode),
  );
  const previous = history?.rowKey === rowKey ? history : null;
  const next = nextCollapseHistory(previous, rowKey, threshold, groupCount, collapseMode);
  if (!sameCollapseHistory(history, next)) setHistory(next);
  return { threshold, collapsed: zone !== "creatures" && next?.collapsed === true };
}
