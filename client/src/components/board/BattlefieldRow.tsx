import { Fragment, useRef, useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import type { GroupedPermanent } from "../../viewmodel/battlefieldProps";
import { useBoardInteractionState } from "./BoardInteractionContext.tsx";
import { GroupedPermanentDisplay } from "./GroupedPermanent.tsx";
import {
  getGroupRenderMode,
  groupCardScale,
  groupStaggerPx,
  type BattlefieldRowType,
  type GroupRenderMode,
  visibleCardSlotCount,
  visibleCardSlotWidth,
  visibleStaggerCount,
} from "./groupRenderMode.ts";

/** Upstream's creature card-height bounds. Owner review 2026-11-29 reversed
 *  the slim bar's 104/76 owner caps: every board uses these bounds again, so
 *  cards are the same size they were before the slim bar work. */
export function creatureCardHeightBounds(
  isCompactHeight: boolean,
  splitOverview: boolean,
): { min: number; max: number } {
  return {
    min: splitOverview ? 44 : isCompactHeight ? 56 : 80,
    max: isCompactHeight ? 90 : 150,
  };
}

interface BattlefieldRowProps {
  groups: GroupedPermanent[];
  rowType: BattlefieldRowType;
  className?: string;
  /** Render a thin vertical divider immediately before the group at this index,
   *  keeping two sub-clusters (e.g. enchantments|planeswalkers) on one wrapping
   *  line while visually separating them. Omit for no divider. */
  dividerBeforeIndex?: number;
  /** Creatures only: render at the card size inherited from the parent's CSS
   *  vars and wrap top-down, skipping the measure-based shrink-to-fit. Lets a
   *  scrollable parent present a fixed, readable size and scroll the overflow
   *  (used by the crowded-creature overview) instead of cramming the row. */
  fixedSize?: boolean;
  /** Split multiplayer overview pane: containment beats the desktop legibility
   *  floor. The full-width MIN_CARD_H (80px) forces two wrapped rows past a
   *  third-width pane's short creature band, bleeding cards over the rows
   *  above; a lower floor lets the measure-based fit actually fit. */
  splitOverview?: boolean;
}

const ROW_JUSTIFY: Record<string, string> = {
  creatures: "justify-center",
  lands: "justify-start",
  support: "justify-end",
  planeswalkers: "justify-end",
  other: "justify-end",
};

/** Aspect ratios: art crop is 4:3 (w:h), full card is 5:7 (w:h) */
const ART_CROP_AR = 4 / 3;
const FULL_CARD_AR = 5 / 7;

/**
 * Smooth creature scaling fallback (used before ResizeObserver measures container).
 * Starts large when few creatures are present, then shrinks continuously as more
 * are added. Uses inverse-sqrt decay past a threshold.
 */
function getCreatureScale(groupCount: number, display: "art_crop" | "full_card"): number {
  const isArtCrop = display === "art_crop";
  const max = isArtCrop ? 1.25 : 1.12;
  const min = isArtCrop ? 0.78 : 0.72;
  const threshold = 4;

  if (groupCount <= 1) return max;

  // Linear ramp-down from max to 1.0 between 2 and threshold
  if (groupCount <= threshold) {
    const t = (groupCount - 1) / (threshold - 1);
    return max - (max - 1) * t;
  }

  // Inverse-sqrt decay past threshold — continuous, no hard floor
  const excess = groupCount - threshold;
  return Math.max(min, 1 / Math.sqrt(1 + excess * 0.15));
}

interface RowEntry {
  group: GroupedPermanent;
  renderMode: GroupRenderMode;
}

export interface RowPresentation {
  renderedGroups: RowEntry[];
  totalVisibleCardSlots: number;
  canRegroup: boolean;
  regroup(): void;
  toggle(id: number): void;
}

/** Keep expansion above the band/overview switch: expanding a pile can
 *  itself cross the overflow threshold. */
export function useRowPresentation(groups: GroupedPermanent[], rowType: BattlefieldRowType): RowPresentation {
  const combatMode = useUiStore((s) => s.combatMode);
  const { blockableAttackerIds } = useBoardInteractionState();
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const currentGroupIds = new Set(groups.map((group) => group.ids[0]));
    setExpandedGroupIds((previous) => {
      let changed = false;
      const next = new Set<number>();
      for (const groupId of previous) {
        if (currentGroupIds.has(groupId)) {
          next.add(groupId);
        } else {
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [groups]);

  const renderedGroups = useMemo(() => groups.map((group): RowEntry => {
    const manualExpanded = expandedGroupIds.has(group.ids[0]);
    const containsBlockableAttackerDuringBlockers =
      rowType === "creatures"
      && combatMode === "blockers"
      && group.ids.some((id) => blockableAttackerIds.has(id));
    return { group, renderMode: getGroupRenderMode(group, { manualExpanded, containsBlockableAttackerDuringBlockers }) };
  }), [blockableAttackerIds, combatMode, expandedGroupIds, groups, rowType]);
  const totalVisibleCardSlots = renderedGroups.reduce(
    (total, { group, renderMode }) => total + visibleCardSlotCount(renderMode, group),
    0,
  );
  return {
    renderedGroups, totalVisibleCardSlots,
    canRegroup: renderedGroups.some(({ renderMode }) => renderMode === "expanded"),
    regroup: () => setExpandedGroupIds(new Set()),
    toggle: (id) => setExpandedGroupIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    }),
  };
}

export function BattlefieldRow({ groups, ...props }: BattlefieldRowProps) {
  const presentation = useRowPresentation(groups, props.rowType);
  return <PresentedBattlefieldRow {...props} presentation={presentation} />;
}

export function PresentedBattlefieldRow({
  presentation, rowType, className, dividerBeforeIndex, fixedSize = false, splitOverview = false,
}: Omit<BattlefieldRowProps, "groups"> & { presentation: RowPresentation }) {
  const { renderedGroups, totalVisibleCardSlots } = presentation;
  const battlefieldCardDisplay = usePreferencesStore((s) => s.battlefieldCardDisplay);
  const isCompactHeight = useIsCompactHeight();
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null);
  const hasGroups = renderedGroups.length > 0;
  useEffect(() => {
    // fixedSize inherits its card dimensions from the parent's CSS vars and lets
    // the parent scroll, so the measure-based sizing observer is unnecessary.
    if (rowType !== "creatures" || !hasGroups || fixedSize) return;
    const el = containerRef.current?.parentElement;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setContainerSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [rowType, hasGroups, fixedSize]);

  if (!hasGroups) return null;

  const isArtCrop = battlefieldCardDisplay === "art_crop";

  // Non-creature rows keep a min-height from CSS vars
  const minH = rowType !== "creatures"
    ? (isArtCrop ? "min-h-[calc(var(--art-crop-h)+8px)]" : "min-h-[calc(var(--card-h)+8px)]")
    : "";

  let rowStyle: React.CSSProperties | undefined;
  /** Minimum readable card height — below this, switch to multi-row wrapping.
   *  Lowered on compact-height (landscape phones) so creatures stay single-row
   *  in the limited vertical space rather than wrapping into a tiny grid.
   *  Split panes drop lower still: `cardHFromHeight` already guarantees the
   *  wrapped rows fit the band, and it's only the up-clamp to this floor that
   *  can break containment — 44px matches the pane's mini-card scale, so the
   *  clamp stops firing for any band tall enough to matter. */
  const { min: MIN_CARD_H, max: MAX_CARD_H } = creatureCardHeightBounds(
    isCompactHeight,
    splitOverview,
  );
  let creatureWrap = false;
  // Oversized (melded) cards are wider and taller than the row's card size, so
  // the row reserves their extra width and fits their height.
  const totalVisibleSlotWidth = renderedGroups.reduce(
    (total, { group, renderMode }) => total + visibleCardSlotWidth(renderMode, group),
    0,
  );
  const tallestCardScale = Math.max(1, ...renderedGroups.map(({ group }) => groupCardScale(group)));
  const totalVisibleStagger = renderedGroups.reduce(
    (total, { group, renderMode }) => total + visibleStaggerCount(renderMode, group) * groupStaggerPx(rowType),
    0,
  );

  if (rowType === "creatures" && fixedSize) {
    // Inherit card size from the parent's CSS vars; wrap top-down and let the
    // parent scroll. No rowStyle override.
    creatureWrap = true;
  } else if (rowType === "creatures") {
    if (containerSize && containerSize.height > 0) {
      // Measure-based sizing: fill available space
      const { width: cw, height: ch } = containerSize;
      const gap = 8; // gap-2
      const n = totalVisibleCardSlots;
      const activeAr = isArtCrop ? ART_CROP_AR : FULL_CARD_AR;

      // Try single-row first. Use the *natural* height (dictated by width
      // per group) as the wrap-or-not decision signal — if it's below
      // MIN_CARD_H, cards would shrink illegibly, so wrap to multi-row.
      // Only the rendered height is clamped up to MIN_CARD_H, keeping the
      // decision independent of the clamp.
      const availableForCards = cw - Math.max(0, n - 1) * gap - totalVisibleStagger;
      const widthPerGroup = n > 0 ? availableForCards / totalVisibleSlotWidth : cw;
      const naturalCardH = Math.min(ch / tallestCardScale, widthPerGroup / activeAr, MAX_CARD_H);
      const singleRowCardH = Math.max(MIN_CARD_H, naturalCardH);

      if (naturalCardH >= MIN_CARD_H) {
        // Single row — cards fit at readable size
        rowStyle = {
          "--art-crop-w": `${singleRowCardH * ART_CROP_AR}px`,
          "--art-crop-h": `${singleRowCardH}px`,
          "--card-w": `${singleRowCardH * FULL_CARD_AR}px`,
          "--card-h": `${singleRowCardH}px`,
        } as React.CSSProperties;
      } else {
        // Multi-row wrapping — pick the row count that gives the largest
        // card height. Floors are the same MIN_CARD_H readability threshold
        // used for the single-row decision above; `bestH` is then clamped
        // up to MIN_CARD_H so the render never drops below the legibility
        // floor even under pathological creature counts.
        creatureWrap = true;
        const rowGap = 12; // gap-y-3
        let bestH = MIN_CARD_H;
        for (let rows = 2; rows <= 4; rows++) {
          const cardHFromHeight = (ch - (rows - 1) * rowGap) / rows / tallestCardScale;
          const groupsPerRow = Math.ceil(n / rows);
          const staggerPerRow = totalVisibleStagger / rows; // approximate
          // Conservatively assume every oversized card's extra width lands in one row.
          const slotWidthPerRow = groupsPerRow + (totalVisibleSlotWidth - n);
          const cardW = (cw - (groupsPerRow - 1) * gap - staggerPerRow) / slotWidthPerRow;
          const cardHFromWidth = cardW / activeAr;
          const cardH = Math.max(MIN_CARD_H, Math.min(cardHFromHeight, cardHFromWidth, MAX_CARD_H));
          if (cardH > bestH) {
            bestH = cardH;
          }
        }

        rowStyle = {
          "--art-crop-w": `${bestH * ART_CROP_AR}px`,
          "--art-crop-h": `${bestH}px`,
          "--card-w": `${bestH * FULL_CARD_AR}px`,
          "--card-h": `${bestH}px`,
        } as React.CSSProperties;
      }
    } else {
      // Fallback before measurement (upstream's uncapped estimate).
      const creatureScale = getCreatureScale(Math.ceil(totalVisibleSlotWidth), battlefieldCardDisplay);
      rowStyle = {
        "--art-crop-w": `calc(var(--art-crop-base) * var(--card-size-scale) * var(--art-crop-viewport-scale) * ${creatureScale})`,
        "--art-crop-h": `calc(var(--art-crop-base) * var(--card-size-scale) * var(--art-crop-viewport-scale) * ${creatureScale} * 0.75)`,
        "--card-w": `calc(var(--card-base) * var(--card-size-scale) * var(--card-viewport-scale) * ${creatureScale})`,
        "--card-h": `calc(var(--card-base) * var(--card-size-scale) * var(--card-viewport-scale) * ${creatureScale} * 1.4)`,
      } as React.CSSProperties;
    }
  }

  const creatureClass = fixedSize
    ? "flex-wrap items-start content-start"
    : creatureWrap
      ? "flex-wrap items-end content-end"
      : "flex-nowrap items-end";

  // Planeswalkers stay on a single horizontal line — wrapping them stacks
  // vertically and warps the surrounding board rows. Every other non-creature
  // row (lands, support enchantments/artifacts, other) wraps to multiple rows
  // when crowded, shrinking via the column's count-based zoneScale.
  const nonCreatureClass = rowType === "planeswalkers"
    ? "flex-nowrap items-center gap-2"
    : "flex-wrap items-center gap-2";

  // State stacks share a base, not ids or actions. Collect even nonadjacent
  // stacks, preserving first appearance and the support-row divider.
  const clusters: { key: string | number; entries: RowEntry[]; divider: boolean }[] = [];
  const families = new Map<string, RowEntry[]>();
  for (const [index, entry] of renderedGroups.entries()) {
    const divider = index === dividerBeforeIndex;
    if (divider) families.clear();
    const family = entry.group.tokenFamily;
    const entries = family === undefined ? undefined : families.get(family);
    if (entries) entries.push(entry);
    else {
      const first = [entry];
      // Combat priority may reorder a family's stacks while its picker is
      // open. Key the base by family/section, never by the first stack.
      const key = family === undefined ? entry.group.ids[0]
        : `${dividerBeforeIndex !== undefined && index >= dividerBeforeIndex ? "after" : "before"}:${family}`;
      clusters.push({ key, entries: first, divider });
      if (family !== undefined) families.set(family, first);
    }
  }
  const display = ({ group, renderMode }: RowEntry) => (
    <GroupedPermanentDisplay key={group.ids[0]} group={group} rowType={rowType}
      renderMode={renderMode}
      onExpand={() => presentation.toggle(group.ids[0])} />
  );
  // Even below the overview threshold, an expanded group in a short split
  // pane can overflow. Only the card area scrolls, never its regroup button.
  const contain = rowType === "creatures" && !fixedSize && totalVisibleCardSlots > renderedGroups.length;
  return (
    <div ref={containerRef} className={rowType === "creatures" ? "relative min-w-0 w-full" : "contents"}>
      {rowType === "creatures" && !fixedSize && <RegroupCreatures presentation={presentation} />}
      <div
        className={`relative flex ${minH} ${rowType === "creatures" ? `${creatureClass} ${creatureWrap ? "gap-x-2 gap-y-3" : "gap-2"}` : nonCreatureClass} ${ROW_JUSTIFY[rowType]} ${contain ? "thin-scrollbar !content-start overflow-y-auto overscroll-contain pb-2" : ""} ${className ?? ""}`}
        style={contain ? { ...rowStyle, maxHeight: containerSize?.height } : rowStyle}
      >
        {clusters.map(({ key, entries, divider }) => {
          const first = entries[0].group;
          return (
            <Fragment key={key}>
              {divider && <div aria-hidden className="mx-1 w-px self-stretch rounded bg-white/15" />}
              {first.tokenFamily === undefined && entries[0].renderMode !== "collapsed" ? display(entries[0]) : (
                <div data-token-family={first.tokenFamily === undefined ? undefined : true}
                  className="relative flex max-w-full flex-wrap items-end justify-center gap-2 before:pointer-events-none before:absolute before:-inset-x-1 before:-bottom-2 before:h-[38%] before:rounded-b-xl before:border-b before:border-white/15 before:bg-gradient-to-t before:from-black/55 before:to-transparent">
                  {entries.map(display)}
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

export function RegroupCreatures({ presentation }: { presentation: RowPresentation }) {
  const { t } = useTranslation("game");
  if (!presentation.canRegroup) return null;
  return (
    <button type="button" onClick={presentation.regroup}
      className="absolute right-1 top-1 z-50 flex h-7 w-7 items-center justify-center rounded-full bg-black/85 text-white ring-1 ring-white/70 hover:bg-slate-800"
      aria-label={t("board.regroupCreatures")} title={t("board.regroupCreatures")}>
      <span aria-hidden="true" className="flex flex-col items-center gap-0.5">
        <span className="block h-0.5 w-3 rounded bg-current" />
        <span className="block h-0.5 w-2.5 rounded bg-current" />
        <span className="block h-0.5 w-2 rounded bg-current" />
      </span>
    </button>
  );
}
