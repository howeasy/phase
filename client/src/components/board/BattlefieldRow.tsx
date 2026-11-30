import { Fragment, useRef, useState, useEffect, useLayoutEffect, useMemo, type ReactNode } from "react";
import { creatureHeightDemand, fitBattlefieldLines } from "./boardSizing.ts";
import { attackSlidePx } from "../../animation/attackSlide.ts";
import { useTranslation } from "react-i18next";

import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { cardSizeMultiplier, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { observeViewportSize, screenScale } from "../../utils/screenScale.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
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

/** Reference bounds at Medium, also used for the shipped opponent floor. */
export function creatureCardHeightBounds(
  isCompactHeight: boolean,
  splitOverview: boolean,
  scale = screenScale(),
): { min: number; max: number } {
  return {
    min: splitOverview ? 44 : isCompactHeight ? 56 : 80,
    max: isCompactHeight ? 90 : Math.round(150 * scale),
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
  /** Split multiplayer overview pane: containment beats the desktop legibility
   *  floor. The full-width MIN_CARD_H (80px) forces two wrapped rows past a
   *  third-width pane's short creature band, bleeding cards over the rows
   *  above; a lower floor lets the measure-based fit actually fit. */
  splitOverview?: boolean;
  opponent?: boolean;
  /** Only inline zones have a finite budget. The explicit drawer wraps at
   * its own card size and remains scrollable. */
  overflow?: ReactNode;
  /** Explicit "off" for a collapsible sub-row (lands/support): never trade the
   *  row for its summary tile while a smaller face still fits. The row shrinks
   *  to a hard minimum instead of collapsing at the ordinary floor. */
  neverCollapse?: boolean;
}

const ROW_JUSTIFY: Record<string, string> = {
  creatures: "justify-center",
  lands: "justify-start",
  support: "justify-end",
  planeswalkers: "justify-end",
  other: "justify-end",
};

const SUPPORT_SHRINK_FLOOR = 0.45;
/** Explicit "off" keeps the row down to this share of its natural face before
 *  the physically-impossible fallback. */
const HARD_SHRINK_FLOOR = 0.2;
/** The smallest face, in px, the viewer's own creatures shrink to before they
 *  give way to the drawer. */
const CROWDED_CREATURE_FLOOR = 44;
/** The most of a board column lands and support cards take for extra lines.
 *  One natural line is always theirs; the creatures get the rest, and more of
 *  it once they are crowded. */
const MIDDLE_BAND_SHARE = 0.4;
const CROWDED_MIDDLE_BAND_SHARE = 0.25;
const CROWDED_CREATURE_UNITS = 8;

/** Aspect ratios: art crop is 4:3 (w:h), full card is 5:7 (w:h) */
const ART_CROP_AR = 4 / 3;
const FULL_CARD_AR = 5 / 7;

interface Outsets { left: number; right: number; top: number; bottom: number }
const NO_OUTSETS: Outsets = { left: 0, right: 0, top: 0, bottom: 0 };

/** A group under the pointer or keyboard focus keeps the outsets it had at
 *  rest. Its hover lift, fanned under-cards and revealed buttons are transient:
 *  fitting the row to them moves the card out from under the pointer, which
 *  removes them and moves it back, over and over. */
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

/** Measure the renderer's decorations, not another model of its attachment
 * tree, status rows or translated picker buttons. Compare to the faces, so
 * translating the whole group for combat doesn't count as extra chrome. */
function useGroupOutsets(probe: React.RefObject<HTMLSpanElement | null>, entries: RowEntry[]) {
  const [ink, setInk] = useState<Map<number, Outsets>>(() => new Map());
  useLayoutEffect(() => {
    const cell = probe.current?.parentElement?.parentElement;
    if (!cell) return;
    setInk(new Map());
    const measure = () => {
      const units = cell.querySelectorAll<HTMLElement>("[data-row-unit]");
      if (!units.length) return; // Keep the failed footprint while the launcher is shown.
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
        // The stagger spacer and count button stay in layout while Framer
        // projects the faces. Their distance from a moving face isn't ink.
        const stack = unit.querySelector("[data-staggered-group]")?.getBoundingClientRect();
        const out = { ...NO_OUTSETS };
        for (const el of unit.querySelectorAll<HTMLElement>(".absolute, button, [data-permanent-card]")) {
          // Attack arrows and picking controls float over the board while a
          // choice is open. Making room for them would shrink every card.
          if (el.closest('[role="dialog"],[role="tooltip"],[data-row-overlay]')) continue;
          if (unit.contains(el.parentElement?.closest(".overflow-hidden, .overflow-clip") ?? null)) continue;
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height) continue;
          const reference = stack && !el.closest("[data-permanent-card]") ? stack : null;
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
    const observer = new ResizeObserver(measure);
    const bind = () => {
      observer.disconnect();
      for (const el of cell.querySelectorAll("[data-row-unit], [data-row-unit] .absolute, [data-row-unit] button")) observer.observe(el);
      measure();
    };
    bind();
    const changes = new MutationObserver(bind);
    changes.observe(cell, { subtree: true, childList: true, attributeFilter: ["data-tap-angle"] });
    cell.addEventListener("transitionend", measure);
    // Re-measure once the pointer or focus has left a group.
    cell.addEventListener("pointerout", measure);
    cell.addEventListener("focusout", measure);
    return () => {
      changes.disconnect();
      observer.disconnect();
      cell.removeEventListener("transitionend", measure);
      cell.removeEventListener("pointerout", measure);
      cell.removeEventListener("focusout", measure);
    };
  }, [probe, entries]);
  return ink;
}

interface RowEntry {
  group: GroupedPermanent;
  renderMode: GroupRenderMode;
  attacking: boolean;
}

export interface RowPresentation {
  renderedGroups: RowEntry[];
  canRegroup: boolean;
  regroup(): void;
  toggle(id: number): void;
}

/** Keep expansion above the band/overview switch: expanding a pile can
 *  itself cross the overflow threshold. */
export function useRowPresentation(groups: GroupedPermanent[], rowType: BattlefieldRowType): RowPresentation {
  const combatMode = useUiStore((s) => s.combatMode);
  const { blockableAttackerIds, committedAttackerIds } = useBoardInteractionState();
  const selected = useUiStore(s => s.selectedAttackers);
  const attackTargets = useUiStore(s => s.attackTargetAssignments);
  const attackers = useGameStore(s => s.gameState?.combat?.attackers);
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
    const attackingIds = group.ids.filter(id => committedAttackerIds.has(id)
      || (combatMode === "attackers" && selected.includes(id)));
    const attacking = rowType === "creatures" && attackingIds.length > 0;
    // Mixed attack status cannot truthfully step as one pile. Multi-target
    // selection exposes members too; committed block-target piles keep their picker.
    const targets = new Set(attackingIds.map(id => JSON.stringify(
      attackers?.find(attacker => attacker.object_id === id)?.attack_target ?? attackTargets.get(id))));
    const mixed = attacking && (attackingIds.length !== group.ids.length
      || (combatMode === "attackers" && targets.size > 1));
    return { group, renderMode: mixed ? "forcedExpanded" : getGroupRenderMode(group, { manualExpanded, containsBlockableAttackerDuringBlockers }), attacking };
  }), [blockableAttackerIds, committedAttackerIds, selected, combatMode, expandedGroupIds, groups, rowType, attackers, attackTargets]);
  return {
    renderedGroups,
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
  presentation, rowType, className, dividerBeforeIndex, splitOverview = false, opponent = false, overflow, neverCollapse = false,
}: Omit<BattlefieldRowProps, "groups"> & { presentation: RowPresentation }) {
  const { renderedGroups } = presentation;
  const battlefieldCardDisplay = usePreferencesStore((s) => s.battlefieldCardDisplay);
  const cardSize = usePreferencesStore(s => s.cardSize);
  const tapRotation = usePreferencesStore(s => s.tapRotation);
  const isCompactHeight = useIsCompactHeight();
  const probe = useRef<HTMLSpanElement>(null);
  const ink = useGroupOutsets(probe, renderedGroups);
  const [lane, setLane] = useState<{ width: number; height: number; gutter: number; base: number; scale: number }>();
  const hasGroups = renderedGroups.length > 0;
  const isCreature = rowType === "creatures";
  const bounded = overflow != null;
  useLayoutEffect(() => {
    const ruler = probe.current;
    const cell = ruler?.parentElement?.parentElement;
    if (!bounded || !ruler || !cell) return;
    const column = cell.closest("[data-board-rows]");
    const measure = () => {
      const css = getComputedStyle(cell);
      const px = (v: string) => parseFloat(v) || 0;
      const box = cell.getBoundingClientRect();
      const innerWidth = box.width ? box.width - px(css.borderLeftWidth) - px(css.borderRightWidth) : cell.clientWidth;
      const width = innerWidth - px(css.paddingLeft) - px(css.paddingRight);
      const gutter = px(css.paddingTop) + px(css.paddingBottom);
      let height = cell.clientHeight - gutter;
      const base = ruler.getBoundingClientRect().height;
      const scale = screenScale();
      if (!isCreature && column) {
        // The middle band is content-sized. Its own height cannot be the
        // constraint: adding a line would increase its budget. Reserve the
        // neighboring creature lane first; keep at least one natural line.
        const style = getComputedStyle(column);
        const children = Array.from(column.children);
        let available = column.clientHeight - px(style.paddingTop) - px(style.paddingBottom)
          - Math.max(0, children.length - 1) * px(style.rowGap);
        for (const child of children) {
          if (!child.contains(cell) && !child.hasAttribute("data-creature-lane")) {
            available -= child.getBoundingClientRect().height;
          }
        }
        const creatures = column.querySelector<HTMLElement>("[data-creature-lane]");
        const keep = creatures?.childElementCount
          ? creatureCardHeightBounds(isCompactHeight, splitOverview).max
            + px(getComputedStyle(creatures).paddingTop) + px(getComputedStyle(creatures).paddingBottom)
          : 0;
        const middle = cell.parentElement!;
        const dock = middle.querySelector<HTMLElement>("[data-command-dock]");
        const tracks = Array.from(middle.children) as HTMLElement[];
        const middleStyle = getComputedStyle(middle);
        const command = tracks.find(track => track.hasAttribute("data-command-track"));
        const shared = middle.clientWidth - px(middleStyle.paddingLeft) - px(middleStyle.paddingRight)
          - px(middleStyle.columnGap) * (tracks.length - 1) - (command?.offsetWidth ?? 0);
        const peer = tracks.find(track => track !== cell && track !== command);
        const peerProbe = peer?.querySelector<HTMLElement>("[data-row-ruler]");
        const peerBox = peerProbe?.getBoundingClientRect();
        const peerEmpty = !peerProbe && !peer?.querySelector("[data-grouped-ids]");
        // Soften the divider only when its track couldn't hold a single front.
        // Include tilt and peeks; an upright width isn't the tapped minimum.
        const front = Math.max(px(ruler.dataset.frontWidth ?? ""), ruler.getBoundingClientRect().width)
          + px(css.paddingLeft) + px(css.paddingRight);
        const peerStyle = peer && getComputedStyle(peer);
        const peerFront = Math.max(px(peerProbe?.dataset.frontWidth ?? ""), peerBox?.width ?? 0)
          + (peerStyle ? px(peerStyle.paddingLeft) + px(peerStyle.paddingRight) : 0);
        const min = Math.max(0, Math.min(Math.ceil(front), peerEmpty ? shared : Math.max(shared / 2, shared - Math.ceil(peerFront))));
        if (cell.style.minWidth !== `${min}px`) cell.style.minWidth = `${min}px`;
        const dockHeight = dock ? dock.offsetHeight + px(getComputedStyle(dock).marginTop) : 0;
        const naturalLine = Math.max(base + 8, px(ruler.dataset.frontHeight ?? ""),
          (peerBox?.height ?? 0) + 8, px(peerProbe?.dataset.frontHeight ?? ""));
        const crowded = (creatures?.querySelectorAll("[data-row-unit]").length ?? 0) >= CROWDED_CREATURE_UNITS;
        const share = crowded ? CROWDED_MIDDLE_BAND_SHARE : MIDDLE_BAND_SHARE;
        height = Math.min(available,
          Math.max(naturalLine, dockHeight, Math.min(available - keep, available * share)));
        if (isCompactHeight) height = Math.min(height, column.clientHeight * .4);
      }
      setLane(prev => prev?.width === width && prev.height === height && prev.base === base && prev.scale === scale && prev.gutter === gutter
        ? prev : { width, height, base, scale, gutter });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(cell);
    observer.observe(ruler);
    const frontChanges = new MutationObserver(measure);
    if (!isCreature && cell.parentElement) frontChanges.observe(cell.parentElement, {
      subtree: true, attributes: true, attributeFilter: ["data-front-width", "data-front-height"],
    });
    if (column) {
      observer.observe(column);
      for (const child of column.children) observer.observe(child);
    }
    // A creature arriving or leaving changes the share without resizing a lane.
    const creatureLane = isCreature ? null : column?.querySelector("[data-creature-lane]");
    if (creatureLane) frontChanges.observe(creatureLane, { subtree: true, childList: true });
    const stop = observeViewportSize(measure);
    return () => {
      observer.disconnect();
      frontChanges.disconnect();
      stop();
      if (!isCreature) cell.style.removeProperty("min-width");
    };
  }, [bounded, hasGroups, isCreature, isCompactHeight, splitOverview]);

  if (!hasGroups) return null;

  const isArtCrop = battlefieldCardDisplay === "art_crop";

  const ar = isArtCrop ? isCreature ? ART_CROP_AR : 1 / .85 : FULL_CARD_AR;
  const angle = (isCompactHeight ? 12 : tapRotation === "mtga" ? 17 : 90) * Math.PI / 180;
  const bounds = creatureCardHeightBounds(isCompactHeight, splitOverview, lane?.scale);
  const p = cardSizeMultiplier(cardSize);
  const base = lane?.base ?? 0;
  // Before preferences, opponents requested Medium and fitted it to their
  // own lane. Preserve that demand; a ceiling isn't a minimum painted size.
  const demand = isCreature
    ? creatureHeightDemand(bounds.max, p, { opponent, splitOverview })
    : splitOverview ? base * p / .8 : base;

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
  // Reserve the same leading space for everyone on a combat line. Padding
  // just the attacker would cancel its advance relative to its neighbors, and
  // reserving it only during an attack would resize the row as it starts.
  const advance = isCreature ? attackSlidePx(isCompactHeight) : 0;
  const geometry = (entry: RowEntry) => {
    const { group, renderMode } = entry;
    const scale = groupCardScale(group);
    // A creature keeps room for its turned footprint while untapped, so
    // tapping it neither resizes the row nor pushes its neighbors.
    const turned = isCreature || group.representative?.tapped;
    const dx = turned ? scale * Math.max(0, ar * Math.cos(angle) + Math.sin(angle) - ar) / 2 : 0;
    const dy = turned ? scale * Math.max(0, ar * Math.sin(angle) + Math.cos(angle) - 1) / 2 : 0;
    const extra = ink.get(group.ids[0]) ?? NO_OUTSETS;
    const slots = visibleCardSlotCount(renderMode, group);
    const stagger = visibleStaggerCount(renderMode, group) * groupStaggerPx(rowType);
    return {
      widthFactor: visibleCardSlotWidth(renderMode, group) * ar + 2 * dx,
      heightFactor: scale + 2 * dy,
      extraWidth: extra.left + extra.right + stagger + (slots - 1) * 4,
      extraHeight: extra.top + extra.bottom + advance,
      dx, dy, extra,
    };
  };
  const units = clusters.map(({ entries, divider }) => {
    const members = entries.map(geometry);
    const familyBase = entries[0].group.tokenFamily !== undefined || entries[0].renderMode === "collapsed";
    return {
      widthFactor: members.reduce((n, m) => n + m.widthFactor, 0),
      extraWidth: members.reduce((n, m) => n + m.extraWidth, 0) + (members.length - 1) * 8 + (divider ? 17 : 0) + (familyBase ? 8 : 0),
      heightFactor: Math.max(...members.map(m => m.heightFactor)),
      extraHeight: Math.max(...members.map(m => m.extraHeight)) + (familyBase ? 8 : 0),
      members,
    };
  });
  // Creatures share one baseline: every unit pads its face alike, and a lone
  // card stands as high as one on a token family's plinth.
  const plinth = isCreature && units.some((_, i) =>
    clusters[i].entries[0].group.tokenFamily !== undefined || clusters[i].entries[0].renderMode === "collapsed");
  if (isCreature) {
    const members = units.flatMap(unit => unit.members);
    const top = Math.max(0, ...members.map(m => m.extra.top));
    const bottom = Math.max(0, ...members.map(m => m.extra.bottom));
    const dy = Math.max(0, ...members.map(m => m.dy));
    for (const unit of units) {
      unit.members = unit.members.map(m => ({ ...m, dy, extra: { ...m.extra, top, bottom } }));
      unit.extraHeight = top + bottom + advance + (plinth ? 8 : 0);
      unit.heightFactor = Math.max(unit.heightFactor, 1 + 2 * dy);
    }
  }
  const front = units.length === 1 ? units[0] : null;
  const ruler = bounded && <span aria-hidden className="pointer-events-none absolute h-0 w-0 overflow-hidden invisible">
    <span ref={probe} data-row-ruler=""
      data-front-width={front ? front.widthFactor * base + front.extraWidth : undefined}
      data-front-height={front ? front.heightFactor * base + front.extraHeight : undefined}
      className={isArtCrop ? "block h-[var(--art-crop-h)] w-[var(--art-crop-w)]" : "block h-[var(--card-h)] w-[var(--card-w)]"} />
  </span>;
  const measured = bounded && lane && lane.base > 0;
  const singleFront = renderedGroups.length === 1
    && visibleCardSlotCount(renderedGroups[0].renderMode, renderedGroups[0].group) === 1;
  // The attack-side gutter can yield in a short pane. Never turn a positive
  // physical height into a zero budget just because it is all padding.
  const bodyRoom = lane && opponent && isCreature
    ? Math.max(lane.height, Math.min(bounds.min, lane.height + lane.gutter))
    : lane?.height;
  const heightLimit = isCreature && bodyRoom !== undefined ? Math.min(demand, bodyRoom) : demand;
  // 80/56/44 were wrap thresholds, not minimum opponent face sizes. Retain
  // the shipped 32px dense cutoff; one sparse front need not wrap at all.
  // Lands and support cards give up size before they give up their place: only
  // below this share of their natural height does a crowded row collapse. The
  // explicit "off" mode shrinks past the auto floor first, so a row that still
  // physically fits never becomes its summary tile.
  const floor = isCreature
    ? Math.min(heightLimit, opponent ? singleFront ? 0 : 32 : CROWDED_CREATURE_FLOOR)
    : Math.min(heightLimit, base * (neverCollapse ? HARD_SHRINK_FLOOR : SUPPORT_SHRINK_FLOOR));
  const gapY = isCreature ? 12 : 8;
  // Spend the real attack-side padding once. A turned front can use it
  // while stationary; a committed/picked attacker reserves its advance.
  const tiltRoom = isCreature ? lane?.gutter ?? 0 : 0;
  const fit = measured && heightLimit > 0 && heightLimit >= floor ? fitBattlefieldLines(units, lane.width, lane.height + tiltRoom,
    heightLimit, floor, 8, gapY) : null;
  if (measured && !fit && opponent && isCreature) {
    // A genuinely crowded pane keeps a real, interactive front next to the
    // drawer for all IDs. The button takes its intrinsic width; the card fits
    // the remaining cell, not an estimate of the translated button label.
    const entry = { ...renderedGroups[0], renderMode: "single" as const };
    const m = geometry(entry);
    const frontH = `min(${demand}px, calc((100cqw - ${m.extraWidth}px) / ${m.widthFactor}), calc((100cqh - ${m.extraHeight}px) / ${m.heightFactor}))`;
    return <>{ruler}<div className="flex w-full min-w-0 items-center gap-2"
      style={{ height: lane.height + lane.gutter, marginBottom: -lane.gutter }}>
      <div className="flex h-full min-w-0 flex-1 items-center justify-center [container-type:size]">
        <div style={{
          "--art-crop-h": frontH, "--art-crop-w": `calc(var(--art-crop-h) * ${ART_CROP_AR})`,
          "--card-h": frontH, "--card-w": `calc(var(--card-h) * ${FULL_CARD_AR})`,
          paddingLeft: m.extra.left, paddingRight: m.extra.right,
          display: "flex", paddingTop: m.extra.top, paddingBottom: m.extra.bottom + advance,
        } as React.CSSProperties}>{display(entry)}</div>
      </div>
      <div className="relative min-w-0 max-w-[50%]">{overflow}<RegroupCreatures presentation={presentation} /></div>
    </div></>;
  }
  if (measured && !fit) return <>{ruler}<div className="relative min-w-0 max-w-full">
    {overflow}{isCreature && <RegroupCreatures presentation={presentation} />}
  </div></>;
  const h = fit?.height ?? 0;
  const gutterUsed = fit && lane && isCreature
    ? Math.min(lane.gutter, Math.max(advance, fit.paintedHeight - lane.height))
    : 0;
  const shrunk = fit != null && fit.height < base - .5;
  const rowStyle = fit && (isCreature || splitOverview || shrunk) ? {
    ...(isCreature ? {
      "--art-crop-w": `${h * ART_CROP_AR}px`, "--art-crop-h": `${h}px`,
      "--card-w": `${h * FULL_CARD_AR}px`, "--card-h": `${h}px`,
    } : isArtCrop ? {
      "--art-crop-w": `${h / .85}px`, "--art-crop-h": `${h}px`,
    } : { "--card-w": `${h * FULL_CARD_AR}px`, "--card-h": `${h}px` }),
    marginTop: !opponent ? -gutterUsed : undefined,
    marginBottom: opponent ? -gutterUsed : undefined,
  } as React.CSSProperties : undefined;
  const justify = className?.includes("justify-") ? className : `${ROW_JUSTIFY[rowType]} ${className ?? ""}`;
  const ends = fit?.ends ?? [clusters.length];
  return (
    <>
      {ruler}
      <div className="relative flex min-w-0 max-w-full flex-col" style={{ ...rowStyle, rowGap: gapY,
        width: isCreature ? "100%" : undefined, minHeight: !isCreature && bounded && lane ? Math.min(lane.height, lane.base + 8) : undefined }}>
      {isCreature && <RegroupCreatures presentation={presentation} />}
      {ends.map((end, line) => {
        const start = ends[line - 1] ?? 0;
        return <div key={line} className={`flex ${fit ? "flex-nowrap" : "flex-wrap"} ${isCreature ? "items-end" : "items-center my-auto"} gap-2 ${justify}`}>
        {clusters.slice(start, end).map(({ key, entries, divider }, i) => {
          const first = entries[0].group;
          const onPlinth = first.tokenFamily !== undefined || entries[0].renderMode === "collapsed";
          const cards = entries.map((e, j) => {
            const m = units[start + i].members[j];
            // The CSS face changes even before observers are delivered. Keep
            // the turned slot in the same layout pass, including first paint.
            const faceHeight = isArtCrop ? "var(--art-crop-h)" : "var(--card-h)";
            const pad = (factor: number, extra: number) => factor ? `calc(${faceHeight} * ${factor} + ${extra}px)` : extra;
            return <div key={e.group.ids[0]} data-row-unit={e.group.ids[0]} className={`flex items-end ${fit ? "shrink-0" : "max-w-full"}`} style={bounded ? {
              paddingLeft: pad(m.dx, m.extra.left), paddingRight: pad(m.dx, m.extra.right),
              paddingTop: pad(m.dy, m.extra.top + (opponent ? 0 : advance)),
              paddingBottom: pad(m.dy, m.extra.bottom + (opponent ? advance : 0)),
              marginBottom: plinth && !onPlinth ? 8 : undefined,
            } : undefined}>{display(e)}</div>;
          });
          return (
            <Fragment key={key}>
              {divider && <div aria-hidden className="mx-1 w-px self-stretch rounded bg-white/15" />}
              {first.tokenFamily === undefined && entries[0].renderMode !== "collapsed" ? cards : (
                <div data-token-family={first.tokenFamily === undefined ? undefined : true}
                  className="relative flex max-w-full flex-wrap items-end justify-center gap-2 px-1 pb-2 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-0 before:h-[38%] before:rounded-b-xl before:border-b before:border-white/15 before:bg-gradient-to-t before:from-black/55 before:to-transparent">
                  {cards}
                </div>
              )}
            </Fragment>
          );
        })}
        </div>;
      })}
      </div>
    </>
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
