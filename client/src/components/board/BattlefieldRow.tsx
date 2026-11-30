import { Fragment, useRef, useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { tapAngleDeg } from "../../animation/attackSlide.ts";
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


interface BattlefieldRowProps {
  groups: GroupedPermanent[];
  rowType: BattlefieldRowType;
  className?: string;
  /** Render a thin vertical divider immediately before the group at this index,
   *  keeping two sub-clusters (e.g. enchantments|planeswalkers) on one wrapping
   *  line while visually separating them. Omit for no divider. */
  dividerBeforeIndex?: number;
  /** Narrow split panes tolerate a smaller single line before wrapping. */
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

const fullWidth = `calc(var(--row-card-h) * ${FULL_CARD_AR})`;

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
  presentation, rowType, className, dividerBeforeIndex, splitOverview = false, fitCell = false,
}: Omit<BattlefieldRowProps, "groups"> & { presentation: RowPresentation; fitCell?: boolean }) {
  const { renderedGroups, totalVisibleCardSlots } = presentation;
  const battlefieldCardDisplay = usePreferencesStore((s) => s.battlefieldCardDisplay);
  const isCompactHeight = useIsCompactHeight();
  const tapRotation = usePreferencesStore((s) => s.tapRotation);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null);
  const hasGroups = renderedGroups.length > 0;
  useEffect(() => {
    if (!hasGroups || (!fitCell && rowType !== "creatures") || typeof ResizeObserver === "undefined") return;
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
  }, [rowType, hasGroups, fitCell]);

  if (!hasGroups) return null;

  const isArtCrop = battlefieldCardDisplay === "art_crop";

  const middle = fitCell && (rowType === "lands" || rowType === "support");

  let rowStyle: React.CSSProperties | undefined;
  /** Wrap threshold: a single row shorter than this wraps into more rows when
   *  that gives larger cards. It never forces a size the band cannot hold —
   *  the battlefield has no scroll bar, so every card must fit. */
  const wrapThreshold = splitOverview ? 44 : isCompactHeight ? 56 : 80;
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

  const tappedScale = renderedGroups.reduce((max, { group }) =>
    group.representative?.tapped ? Math.max(max, groupCardScale(group)) : max, 0);
  const aspect = isArtCrop ? (middle ? 1 / 0.85 : ART_CROP_AR) : FULL_CARD_AR;
  const angle = tapAngleDeg(isCompactHeight, tapRotation) * Math.PI / 180;
  // Fractional outsets beyond the unrotated row box, summed across both edges.
  const extraW = tappedScale * Math.max(0, Math.cos(angle) + Math.sin(angle) / aspect - 1);
  const extraH = tappedScale * Math.max(0, Math.cos(angle) + Math.sin(angle) * aspect - 1);
  const edgeStyle = {
    paddingInline: `calc(var(--${isArtCrop ? "art-crop" : "card"}-w) * ${extraW / 2})`,
    paddingBlock: `calc(var(--${isArtCrop ? "art-crop" : "card"}-h) * ${extraH / 2})`,
  };

  if (rowType === "creatures") {
    let fittedHeight: number | undefined;
    if (containerSize) {
      // Measure-based sizing: fill available space
      const { width: cw, height: ch } = containerSize;
      const gap = 8; // gap-2
      const n = totalVisibleCardSlots;
      const activeAr = isArtCrop ? ART_CROP_AR : FULL_CARD_AR;

      // Try single-row first. The *natural* height (dictated by width per
      // group and the band) is the wrap-or-not decision signal.
      const availableForCards = cw - Math.max(0, n - 1) * gap - totalVisibleStagger;
      const widthPerGroup = availableForCards / (totalVisibleSlotWidth + extraW);
      const naturalCardH = Math.min(ch / (tallestCardScale + extraH), widthPerGroup / activeAr);
      fittedHeight = naturalCardH;
      if (naturalCardH < wrapThreshold) {
        // Wrap into whichever row count gives the largest cards that all fit
        // the band, keeping one row when wrapping would not enlarge them.
        const rowGap = 12; // gap-y-3
        let bestH = naturalCardH;
        for (let rows = 2; rows <= n; rows++) {
          const cardHFromHeight = (ch - (rows - 1) * rowGap) / (rows * tallestCardScale + extraH);
          const groupsPerRow = Math.ceil(n / rows);
          const staggerPerRow = totalVisibleStagger / rows; // approximate
          // Conservatively assume every oversized card's extra width lands in one row.
          const slotWidthPerRow = groupsPerRow + (totalVisibleSlotWidth - n) + extraW;
          const cardW = (cw - (groupsPerRow - 1) * gap - staggerPerRow) / slotWidthPerRow;
          const cardH = Math.min(cardHFromHeight, cardW / activeAr);
          if (cardH > bestH) {
            bestH = cardH;
            creatureWrap = true;
          }
        }
        fittedHeight = Math.max(1, bestH);
      }
    }
    rowStyle = {
      ...edgeStyle,
      "--row-card-h": fittedHeight === undefined ? "var(--permanent-h)" : `min(var(--permanent-h), ${fittedHeight}px)`,
      "--art-crop-w": `calc(var(--row-card-h) * ${ART_CROP_AR})`,
      "--art-crop-h": "var(--row-card-h)",
      "--card-w": fullWidth,
      "--card-h": "var(--row-card-h)",
    } as React.CSSProperties;
  } else if (middle) {
    // The flex cell owns the available width; the child row must not size
    // its parent. Charge staggered copies, expanded slots and the divider.
    const fixed = totalVisibleStagger + 8 * (totalVisibleCardSlots - 1) + (dividerBeforeIndex ? 17 : 0);
    const limit = containerSize
      ? `${Math.max(1, (containerSize.width - fixed) / (totalVisibleSlotWidth + extraW))}px` : null;
    rowStyle = {
      ...edgeStyle,
      "--art-crop-w": limit ? `min(var(--middle-crop-w), ${limit})` : "var(--middle-crop-w)",
      "--art-crop-h": "calc(var(--art-crop-w) * 0.85)",
      "--card-w": limit ? `min(calc(var(--card-base) * var(--card-size-scale)), ${limit})` : "calc(var(--card-base) * var(--card-size-scale))",
      "--card-h": "calc(var(--card-w) * 1.4)",
    } as React.CSSProperties;
  }

  const creatureClass = creatureWrap
    ? "flex-wrap items-end content-end"
    : "flex-nowrap items-end";

  // Middle cells fit one line; drawer rows retain their browsable wrap.
  const nonCreatureClass = middle || rowType === "planeswalkers"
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
  return (
    <div ref={containerRef} className={rowType === "creatures" ? "relative min-w-0 w-full" : "contents"}>
      {rowType === "creatures" && <RegroupCreatures presentation={presentation} />}
      <div
        className={`relative flex min-w-0 ${rowType === "creatures" ? `${creatureClass} ${creatureWrap ? "gap-x-2 gap-y-3" : "gap-2"}` : nonCreatureClass} ${ROW_JUSTIFY[rowType]} ${className ?? ""}`}
        style={rowStyle}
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
