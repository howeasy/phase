import { Fragment, useRef, useState, useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { attackSlidePx } from "../../animation/attackSlide.ts";
import { creatureHeightDemand, fitBattlefieldLines } from "./boardSizing.ts";
import { permanentTapAngle } from "./tapGeometry.ts";
import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { observeViewportSize, screenScale } from "../../utils/screenScale.ts";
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
  /** Creatures in a drawer inherit its readable card size and wrap top-down
   * without shrinking to the drawer's scroll viewport. */
  fixedSize?: boolean;
  /** Split multiplayer overview pane: containment beats the desktop legibility
   *  floor. The full-width MIN_CARD_H (80px) forces two wrapped rows past a
   *  third-width pane's short creature band, bleeding cards over the rows
   *  above; a lower floor lets the measure-based fit actually fit. */
  splitOverview?: boolean;
  /** An opponent's row outside a rows viewport (creatures; other in a split
   *  pane): marked `data-opponent-cards` so the action rail's first-run hint
   *  never covers a card in it. */
  opponentCards?: boolean;
  /** Creatures: fit whole painted footprints to the lane, else show one front
   *  card beside the counted pile (`overflow`). */
  fitted?: boolean;
  overflow?: ReactNode;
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

export function BattlefieldRow({
  groups,
  rowType,
  className,
  dividerBeforeIndex,
  fixedSize = false,
  splitOverview = false,
  opponentCards = false,
  fitted = false,
  overflow,
}: BattlefieldRowProps) {
  const { t } = useTranslation("game");
  const battlefieldCardDisplay = usePreferencesStore((s) => s.battlefieldCardDisplay);
  const isCompactHeight = useIsCompactHeight();
  const combatMode = useUiStore((s) => s.combatMode);
  const [viewportScale, setViewportScale] = useState(screenScale);
  useEffect(() => observeViewportSize(() => setViewportScale(screenScale())), []);
  const { blockableAttackerIds, committedAttackerIds, incomingAttackerCounts } = useBoardInteractionState();
  const selectedAttackers = useUiStore(s => s.selectedAttackers);
  const blockerAssignments = useUiStore(s => s.blockerAssignments);
  const combatParticipants = useMemo(() => new Set([
    ...selectedAttackers, ...committedAttackerIds, ...blockerAssignments.keys(), ...incomingAttackerCounts.keys(),
  ]), [selectedAttackers, committedAttackerIds, blockerAssignments, incomingAttackerCounts]);
  const orderedGroups = useMemo(() => {
    if (rowType !== "creatures" || !fixedSize || !combatParticipants.size) return groups;
    return [...groups].sort((a, b) =>
      Number(b.ids.some(id => combatParticipants.has(id))) - Number(a.ids.some(id => combatParticipants.has(id))));
  }, [groups, rowType, fixedSize, combatParticipants]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<number>>(() => new Set());

  // groups.length in deps ensures the observer is set up after the first
  // non-empty render (the early return below means the ref is null when empty).
  const hasGroups = groups.length > 0;
  useEffect(() => {
    // fixedSize inherits its card dimensions from the parent's CSS vars and lets
    // the parent scroll, so the measure-based sizing observer is unnecessary.
    if (rowType !== "creatures" || !hasGroups || fixedSize || fitted) return;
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
  }, [rowType, hasGroups, fixedSize, fitted]);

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
  const MIN_CARD_H = splitOverview ? 44 : isCompactHeight ? 56 : 80;
  /** Maximum creature card height — prevents oversized cards with few creatures */
  const MAX_CARD_H = isCompactHeight ? 90 : Math.round(150 * viewportScale);
  let creatureWrap = false;
  const renderedGroups = useMemo(() => orderedGroups.map((group) => {
    const manualExpanded = expandedGroupIds.has(group.ids[0]);
    const containsBlockableAttackerDuringBlockers =
      rowType === "creatures"
      && combatMode === "blockers"
      && group.ids.some((id) => blockableAttackerIds.has(id));
    const renderMode = getGroupRenderMode(group, {
      manualExpanded,
      containsBlockableAttackerDuringBlockers,
    });
    return { group, manualExpanded, renderMode };
  }), [orderedGroups, expandedGroupIds, rowType, combatMode, blockableAttackerIds]);

  if (!hasGroups) return null;
  const totalVisibleCardSlots = renderedGroups.reduce(
    (total, { group, renderMode }) => total + visibleCardSlotCount(renderMode, group),
    0,
  );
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
  } else if (rowType === "creatures" && !fitted) {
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
      // Fallback before measurement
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

  const toggleGroup = (id: number) => setExpandedGroupIds((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const regroup = rowType === "creatures" && expandedGroupIds.size > 0 ? (
    <button type="button"
      className="absolute right-1 top-1 z-50 flex h-7 w-7 items-center justify-center rounded-full bg-black/85 text-white ring-1 ring-white/70 shadow-[0_2px_8px_rgba(0,0,0,0.7)] transition-transform hover:scale-105 hover:bg-slate-800"
      onClick={() => setExpandedGroupIds(new Set())}
      aria-label={t("board.regroupCreatures")} title={t("board.regroupCreatures")}>
      <span aria-hidden="true" className="flex flex-col items-center gap-0.5">
        <span className="block h-0.5 w-3 rounded bg-current" />
        <span className="block h-0.5 w-2.5 rounded bg-current" />
        <span className="block h-0.5 w-2 rounded bg-current" />
      </span>
    </button>
  ) : null;
  if (rowType === "creatures" && fitted && !fixedSize) {
    return <FittedCreatures entries={renderedGroups} splitOverview={splitOverview} opponent={opponentCards}
      className={className} overflow={overflow} regroup={regroup} onExpand={toggleGroup}
      frontEntry={renderedGroups.find(entry => entry.group.ids.some(id => combatParticipants.has(id))) ?? renderedGroups[0]} />;
  }

  return (
    <div
      ref={containerRef}
      data-opponent-cards={opponentCards ? "" : undefined}
      className={`relative flex ${minH} ${rowType === "creatures" ? `${creatureClass} ${creatureWrap ? "gap-x-2 gap-y-3" : "gap-2"}` : nonCreatureClass} ${ROW_JUSTIFY[rowType]} ${className ?? ""}`}
      style={rowStyle}
    >
      {regroup}
      {renderedGroups.map(({ group, renderMode }, index) => (
        <Fragment key={group.ids[0]}>
          {index === dividerBeforeIndex && (
            <div aria-hidden className="mx-1 w-px self-stretch rounded bg-white/15" />
          )}
          <GroupedPermanentDisplay
            group={group}
            rowType={rowType}
            renderMode={renderMode}
            onExpand={() => toggleGroup(group.ids[0])}
          />
        </Fragment>
      ))}
    </div>
  );
}

interface RowEntry {
  group: GroupedPermanent;
  renderMode: GroupRenderMode;
}

/** Below this face height a card's name bar can no longer be read, so a
 *  crowded lane shows the counted pile instead. */
const MIN_FITTED_FACE_PX = 48;

interface Outsets { left: number; right: number; top: number; bottom: number }
const NO_OUTSETS: Outsets = { left: 0, right: 0, top: 0, bottom: 0 };

/** Hover lift and revealed controls must not move the card out from under the pointer. */
export function keepHeldOutsets(
  previous: ReadonlyMap<number, Outsets>,
  measured: ReadonlyMap<number, Outsets>,
  held: ReadonlySet<number>,
): Map<number, Outsets> {
  const next = new Map(measured);
  for (const id of held) {
    const rest = previous.get(id);
    if (rest) next.set(id, rest);
    else next.delete(id);
  }
  return next;
}

/** Measure decorations against the faces, independently of combat translation. */
function useGroupOutsets(probe: React.RefObject<HTMLSpanElement | null>, entries: RowEntry[]) {
  const [ink, setInk] = useState<Map<number, Outsets>>(() => new Map());
  useLayoutEffect(() => {
    const cell = probe.current?.parentElement?.parentElement;
    if (!cell) return;
    setInk(new Map());
    const measure = () => {
      const units = cell.querySelectorAll<HTMLElement>("[data-row-unit]");
      if (!units.length) return;
      const next = new Map<number, Outsets>();
      const held = new Set<number>();
      for (const unit of units) {
        if (unit.matches(":hover, :focus-within")) held.add(Number(unit.dataset.rowUnit));
        const faces = Array.from(unit.querySelectorAll<HTMLElement>("[data-permanent-card]"))
          .filter(face => !face.parentElement?.closest("[data-permanent-card]"))
          .map(face => face.getBoundingClientRect());
        if (!faces.length) continue;
        const left = Math.min(...faces.map(f => f.left)), right = Math.max(...faces.map(f => f.right));
        const top = Math.min(...faces.map(f => f.top)), bottom = Math.max(...faces.map(f => f.bottom));
        // Fixed pile controls compare to their layout shell, not the face
        // currently advancing or turning inside it.
        const stack = unit.querySelector("[data-staggered-group], [data-group-shell]")?.getBoundingClientRect();
        const out = { ...NO_OUTSETS };
        for (const el of unit.querySelectorAll<HTMLElement>(".absolute, button, [data-permanent-card]")) {
          if (el.closest('[role="dialog"],[role="tooltip"],[data-row-overlay]')) continue;
          if (unit.contains(el.parentElement?.closest(".overflow-hidden, .overflow-clip") ?? null)) continue;
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          const reference = stack && !el.closest("[data-permanent-card], [data-group-visual]") ? stack : null;
          out.left = Math.max(out.left, Math.ceil((reference?.left ?? left) - rect.left));
          out.right = Math.max(out.right, Math.ceil(rect.right - (reference?.right ?? right)));
          out.top = Math.max(out.top, Math.ceil((reference?.top ?? top) - rect.top));
          out.bottom = Math.max(out.bottom, Math.ceil(rect.bottom - (reference?.bottom ?? bottom)));
        }
        if (out.left || out.right || out.top || out.bottom) next.set(Number(unit.dataset.rowUnit), out);
      }
      setInk(prev => {
        const settled = keepHeldOutsets(prev, next, held);
        return prev.size === settled.size && Array.from(settled).every(([id, b]) => {
          const a = prev.get(id);
          return a?.left === b.left && a.right === b.right && a.top === b.top && a.bottom === b.bottom;
        }) ? prev : settled;
      });
    };
    let frame: number | null = null;
    let rebind = false;
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (rebind) {
          rebind = false;
          observer.disconnect();
          for (const el of cell.querySelectorAll("[data-row-unit], [data-row-unit] .absolute, [data-row-unit] button")) observer.observe(el);
        }
        measure();
      });
    };
    const observer = new ResizeObserver(schedule);
    const bind = () => { rebind = true; schedule(); };
    bind();
    const changes = new MutationObserver(bind);
    changes.observe(cell, { subtree: true, childList: true, attributeFilter: ["data-tap-angle"] });
    cell.addEventListener("transitionend", schedule);
    cell.addEventListener("pointerout", schedule);
    cell.addEventListener("focusout", schedule);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      changes.disconnect();
      observer.disconnect();
      cell.removeEventListener("transitionend", schedule);
      cell.removeEventListener("pointerout", schedule);
      cell.removeEventListener("focusout", schedule);
    };
  }, [probe, entries]);
  return ink;
}

function FittedCreatures({ entries, frontEntry, splitOverview, opponent, className, overflow, regroup, onExpand }: {
  entries: RowEntry[];
  frontEntry: RowEntry;
  splitOverview: boolean;
  opponent: boolean;
  className?: string;
  overflow: ReactNode;
  regroup: ReactNode;
  onExpand(id: number): void;
}) {
  const displayMode = usePreferencesStore(s => s.battlefieldCardDisplay);
  const cardSize = usePreferencesStore(s => s.cardSize);
  const tapRotation = usePreferencesStore(s => s.tapRotation);
  const compact = useIsCompactHeight();
  const probe = useRef<HTMLSpanElement>(null);
  const ink = useGroupOutsets(probe, entries);
  const [lane, setLane] = useState<{ width: number; height: number; gutter: number; scale: number }>();
  useLayoutEffect(() => {
    const cell = probe.current?.parentElement?.parentElement;
    if (!cell) return;
    const measure = () => {
      const css = getComputedStyle(cell);
      const px = (value: string) => parseFloat(value) || 0;
      const box = cell.getBoundingClientRect();
      const innerWidth = box.width ? box.width - px(css.borderLeftWidth) - px(css.borderRightWidth) : cell.clientWidth;
      const width = innerWidth - px(css.paddingLeft) - px(css.paddingRight);
      const gutter = px(css.paddingTop) + px(css.paddingBottom);
      const height = cell.clientHeight - gutter;
      const scale = screenScale();
      setLane(prev => prev?.width === width && prev.height === height && prev.gutter === gutter && prev.scale === scale
        ? prev : { width, height, gutter, scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(cell);
    const stop = observeViewportSize(measure);
    return () => { observer.disconnect(); stop(); };
  }, []);

  const ar = displayMode === "art_crop" ? ART_CROP_AR : FULL_CARD_AR;
  const angle = permanentTapAngle(compact, tapRotation) * Math.PI / 180;
  const ceiling = compact ? 90 : Math.round(150 * (lane?.scale ?? screenScale()));
  const preference = cardSize === "small" ? .8 : cardSize === "large" ? 1.25 : 1;
  const demand = creatureHeightDemand(ceiling, preference, { opponent, splitOverview });
  const advance = attackSlidePx(compact);
  const geometry = ({ group, renderMode }: RowEntry) => {
    const scale = groupCardScale(group);
    const dx = scale * Math.max(0, ar * Math.cos(angle) + Math.sin(angle) - ar) / 2;
    const dy = scale * Math.max(0, ar * Math.sin(angle) + Math.cos(angle) - 1) / 2;
    const extra = ink.get(group.ids[0]) ?? NO_OUTSETS;
    const slots = visibleCardSlotCount(renderMode, group);
    return {
      widthFactor: visibleCardSlotWidth(renderMode, group) * ar + 2 * dx,
      heightFactor: scale + 2 * dy,
      extraWidth: extra.left + extra.right + visibleStaggerCount(renderMode, group) * groupStaggerPx("creatures") + (slots - 1) * 4,
      extraHeight: extra.top + extra.bottom + advance,
      dx, dy, extra,
    };
  };
  const units = entries.map(geometry);
  const top = Math.max(0, ...units.map(m => m.extra.top));
  const bottom = Math.max(0, ...units.map(m => m.extra.bottom));
  const dy = Math.max(0, ...units.map(m => m.dy));
  for (const unit of units) {
    unit.extra = { ...unit.extra, top, bottom };
    unit.dy = dy;
    unit.extraHeight = top + bottom + advance;
    unit.heightFactor = Math.max(unit.heightFactor, 1 + 2 * dy);
  }
  const ruler = <span aria-hidden className="pointer-events-none absolute h-0 w-0 overflow-hidden invisible">
    <span ref={probe} />
  </span>;
  const min = splitOverview ? 44 : compact ? 56 : 80;
  const bodyRoom = lane ? Math.max(lane.height, Math.min(min, lane.height + lane.gutter)) : 0;
  const limit = Math.min(demand, bodyRoom);
  const singleFront = entries.length === 1 && visibleCardSlotCount(entries[0].renderMode, entries[0].group) === 1;
  const floor = Math.min(limit, singleFront ? 0 : MIN_FITTED_FACE_PX);
  const fit = lane && limit > 0
    ? fitBattlefieldLines(units, lane.width, lane.height + lane.gutter, limit, floor, 8, 12)
    : null;
  const display = (entry: RowEntry) => <GroupedPermanentDisplay group={entry.group} rowType="creatures"
    renderMode={entry.renderMode} onExpand={() => onExpand(entry.group.ids[0])} />;

  if (lane && !fit) {
    const entry = { ...frontEntry, renderMode: "single" as const };
    const m = geometry(entry);
    const frontH = `min(${demand}px, calc((100cqw - ${m.extraWidth}px) / ${m.widthFactor}), calc((100cqh - ${m.extraHeight}px) / ${m.heightFactor}))`;
    return <>{ruler}<div data-opponent-cards="" className="flex w-full min-w-0 items-center gap-2"
      style={{ height: lane.height + lane.gutter, marginBottom: -lane.gutter }}>
      <div className="flex h-full min-w-0 flex-1 items-center justify-center [container-type:size]">
        <div style={{
          "--art-crop-h": frontH, "--art-crop-w": `calc(var(--art-crop-h) * ${ART_CROP_AR})`,
          "--card-h": frontH, "--card-w": `calc(var(--card-h) * ${FULL_CARD_AR})`,
          paddingLeft: m.extra.left, paddingRight: m.extra.right,
          display: "flex", paddingTop: m.extra.top, paddingBottom: m.extra.bottom + advance,
        } as React.CSSProperties}>{display(entry)}</div>
      </div>
      <div className="relative min-w-0 max-w-[50%]">{overflow}{regroup}</div>
    </div></>;
  }
  const h = fit?.height;
  const gutterUsed = fit && lane ? Math.min(lane.gutter, Math.max(advance, fit.paintedHeight - lane.height)) : 0;
  const style = h === undefined ? undefined : {
    "--art-crop-w": `${h * ART_CROP_AR}px`, "--art-crop-h": `${h}px`,
    "--card-w": `${h * FULL_CARD_AR}px`, "--card-h": `${h}px`,
    marginBottom: -gutterUsed,
  } as React.CSSProperties;
  const ends = fit?.ends ?? [entries.length];
  return <>{ruler}<div data-opponent-cards="" className={`relative flex w-full min-w-0 max-w-full flex-col gap-3 ${className ?? ""}`} style={style}>
    {regroup}
    {ends.map((end, line) => {
      const start = ends[line - 1] ?? 0;
      return <div key={line} className={`flex ${fit ? "flex-nowrap" : "flex-wrap"} items-end justify-center gap-2`}>
        {entries.slice(start, end).map((entry, index) => {
          const m = units[start + index];
          const faceHeight = displayMode === "art_crop" ? "var(--art-crop-h)" : "var(--card-h)";
          const pad = (factor: number, extra: number) => factor ? `calc(${faceHeight} * ${factor} + ${extra}px)` : extra;
          return <div key={entry.group.ids[0]} data-row-unit={entry.group.ids[0]} className={`flex items-end ${fit ? "shrink-0" : "max-w-full"}`} style={{
            paddingLeft: pad(m.dx, m.extra.left), paddingRight: pad(m.dx, m.extra.right),
            paddingTop: pad(m.dy, m.extra.top), paddingBottom: pad(m.dy, m.extra.bottom + advance),
          }}>{display(entry)}</div>;
        })}
      </div>;
    })}
  </div></>;
}
