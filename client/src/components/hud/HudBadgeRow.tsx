import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { useHasActionableAura } from "../../hooks/useHasActionableAura.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { visibleRect } from "../../utils/visibleRect.ts";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import type { TooltipTouch } from "../ui/GameplayTooltip.tsx";
import { badgeList, badgeOrder, chooseBadges, morePx, pinnedBadge } from "./badgeFit.ts";
import { EnchantmentsBadge } from "./EnchantmentsBadge.tsx";

/** Space between two badges of a refitted row, in the row's own px (`gap-0.5`). */
const GAP_PX = 2;
const NO_AURAS: number[] = [];

interface Fit {
  /** Badges drawn in the row, as indices into the host's list. */
  shown: number[];
  /** The width the untouched row had, kept so its plate does not change size. */
  width?: number;
  tab?: { left: number; zoom: number; auraWidth: number; hitDepths: Record<string, number> };
}

interface HudBadgeRowProps {
  /** The host's badges, in the order they show while all of them fit. */
  badges: ReactNode;
  /** Shown after the badges and never behind "+N": the connection dot, the latency. */
  status?: ReactNode;
  /** The row while every badge fits in it. */
  className: string;
  /** The row once one would be cut. An absolute row lies outside the host's flow and has its own width. */
  refitClassName: string;
  /** The size a badge is drawn at in the refitted row; it also takes only that much room there. */
  scale: number;
  ownRow?: boolean;
  /** Phone opponent tabs can hang badges below the tab and keep their Aura last. */
  opponentTab?: { aura: ReactElement | null };
  /** What a tap on a badge does here. With `"ignore"` a tap on "+N" is the host's too. */
  touch: TooltipTouch;
  /** Extra classes for "+N", such as a larger tap area where the row sits in no control. */
  moreClassName?: string;
}

/** Width of `node` inside its padding. */
function contentWidth(node: HTMLElement): number {
  const style = getComputedStyle(node);
  return node.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
}

/** How far a plate's life total sticks out of its name column, once the name has given up all its width. */
function lifeOverhang(host: HTMLElement | null): number {
  const nameRow = host?.querySelector<HTMLElement>("[data-hud-name-row]");
  if (!nameRow) return 0;
  const items = Array.from(nameRow.children) as HTMLElement[];
  const gap = parseFloat(getComputedStyle(nameRow).columnGap) || 0;
  const needed = items.reduce((sum, item) => sum + (item.matches(".truncate") ? 0 : item.offsetWidth), gap * (items.length - 1));
  return Math.max(0, needed - nameRow.clientWidth);
}

/** Fit within each tab's share of the strip, including the free space at its edges. */
function measureTabRow(
  row: HTMLElement,
  host: HTMLElement,
  badges: HTMLElement[],
  aura: HTMLElement | null,
  refitClassName: string,
  order: number[],
  pinned: readonly number[],
): Fit {
  const tab = host.getBoundingClientRect();
  const hostStyle = getComputedStyle(host);
  const zoom = tab.width / parseFloat(hostStyle.width) || 1;
  const strip = host.parentElement!.getBoundingClientRect();
  const previous = host.previousElementSibling?.getBoundingClientRect();
  const next = host.nextElementSibling?.getBoundingClientRect();
  // Leave space for the painted rings, including between two adjacent rows.
  const left = Math.max(0, strip.left, previous ? (previous.right + tab.left) / 2 : 0) + 2;
  const right = Math.min(window.innerWidth, strip.right, next ? (tab.right + next.left) / 2 : window.innerWidth) - 2;
  const room = (right - left) / zoom;
  const auraWidth = aura ? Math.ceil(aura.getBoundingClientRect().width / zoom) : 0;

  row.className = refitClassName;
  const widths: number[] = [];
  const auraBox = aura?.getBoundingClientRect();
  // +N uses h-6, the same nominal height as the standard chips.
  let tallest = 1.5 * parseFloat(getComputedStyle(document.documentElement).fontSize) || 24;
  if (auraBox) tallest = Math.max(tallest, auraBox.height / zoom);
  for (const badge of badges) {
    const box = badge.getBoundingClientRect();
    widths[Number(badge.dataset.hudBadge)] = Math.ceil(box.width / zoom);
    tallest = Math.max(tallest, box.height / zoom);
  }
  const drawn = widths.filter((width) => width > 0);
  const gaps = GAP_PX * Math.max(0, drawn.length + Number(!!aura) - 1);
  // 15px of badge face leaves room for the row's rings within the 17px hang.
  const maxScale = Math.min(0.75, 15 / (tallest * zoom));
  const auraFace = (auraBox?.width ?? 0) / zoom;
  const rowWidthAt = (scale: number) => drawn.reduce((total, width) => total + width * scale, gaps)
    + Math.max(auraWidth, auraFace * scale);
  const minScale = Math.min(maxScale, 0.6);
  // Try the full row at its normal size, then scale the badges together before using +N.
  const scale = rowWidthAt(maxScale) <= room ? maxScale : minScale;
  const auraRoom = aura ? Math.max(auraWidth, auraFace * scale) : 0;
  const shown = chooseBadges(
    widths.map((width) => width * scale), order, pinned,
    room - (aura ? auraRoom + GAP_PX : 0), GAP_PX, scale,
  );
  const hidden = order.length - shown.length;
  const columns: [string, number][] = order.filter((index) => shown.includes(index) && widths[index] > 0)
    .map((index) => [String(index), widths[index] * scale]);
  if (hidden) columns.push(["more", morePx(hidden) * scale]);
  if (aura) columns.push(["aura", auraRoom]);
  const width = columns.reduce((total, [, item]) => total + item, GAP_PX * (columns.length - 1));
  const idealLeft = (tab.left + tab.right - width * zoom) / 2;
  const placedLeft = Math.max(left, Math.min(idealLeft, right - width * zoom));
  // Extra target area may use the gap beneath the row, up to the first card.
  // Limit the scan to the depth of the largest extension (+N) and this row's columns.
  const rowRight = placedLeft + width * zoom;
  const hitLimit = tab.bottom + Math.max(tallest, 24.75) * zoom / scale;
  const nearby: DOMRect[] = [];
  const battlefield = host.closest("[data-focused-opponent]");
  for (const card of battlefield?.querySelectorAll("[data-object-id], [data-zone-summary]") ?? []) {
    const box = card.getBoundingClientRect();
    if (box.bottom <= tab.bottom || box.top >= hitLimit || box.right <= placedLeft || box.left >= rowRight) continue;
    const visible = visibleRect(card, box);
    if (visible.width > 0 && visible.height > 0) nearby.push(visible);
  }
  const hitDepths: Record<string, number> = {};
  let x = placedLeft;
  for (const [key, width] of columns) {
    const end = x + width * zoom;
    const bottom = nearby.reduce((limit, box) => box.right > x && box.left < end ? Math.min(limit, box.top) : limit,
      Math.min(window.innerHeight, hitLimit));
    hitDepths[key] = Math.max(0, (bottom - tab.bottom) / zoom);
    x = end + GAP_PX * zoom;
  }
  return { shown, tab: {
    left: (placedLeft - tab.left) / zoom - host.clientLeft, zoom: scale, auraWidth, hitDepths,
  } };
}

/**
 * Reads which badges fit. It draws the row as it is with every badge in it,
 * reads whether one is cut, and puts the styles back, all before paint. The
 * answer depends on the content and the sizes alone, never on the last answer.
 */
function measureFit(
  row: HTMLElement,
  { className, refitClassName, scale, ownRow, opponentTab }: HudBadgeRowProps,
  order: number[],
  pinned: readonly number[],
): Fit | null {
  if (order.length === 0 && !opponentTab?.aura) return null;
  const items = Array.from(row.children) as HTMLElement[];
  const badges = items.filter((item) => item.dataset.hudBadge !== undefined);
  const statuses = items.filter((item) => item.dataset.hudStatus !== undefined);
  const more = items.find((item) => item.dataset.hudMore !== undefined);
  const host = row.closest<HTMLElement>("[data-player-hud]");
  const corner = row.querySelector<HTMLElement>("[data-hud-corner-aura]");
  // The opponent tab's step chip gives way to the name before we check badge fit.
  const step = host?.querySelector<HTMLElement>("[data-yields-to-name]");
  const touched = [row, ...items, ...(step ? [step] : [])];
  const saved = touched.map((node) => node.style.cssText);
  const savedClass = row.className;
  try {
    row.className = className;
    row.style.minWidth = "";
    row.style.left = "";
    row.style.removeProperty("--tab-badge-scale");
    row.style.removeProperty("--tab-aura-width");
    for (const badge of badges) {
      badge.style.display = "";
      badge.style.zoom = "";
      badge.style.order = badge.dataset.hudBadge!;
    }
    for (const status of statuses) {
      status.style.zoom = "";
      status.style.order = String(badges.length);
    }
    if (more) more.style.display = "none";
    if (step) step.style.display = "none";

    // The slot that cuts: a marked box around the row, or the row itself.
    const slot = row.closest<HTMLElement>("[data-badge-slot]") ?? row;
    const edge = slot.getBoundingClientRect();
    const parent = row.parentElement!;
    const drawn = slot === row ? items : opponentTab ? [parent, ...Array.from(parent.children)] : [parent];
    // Painted boxes, both sides: a row aligned to its end overflows at its start, which `scrollWidth` leaves out.
    const cut = drawn.some((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && (box.left < edge.left - 0.5 || box.right > edge.right + 0.5);
    });
    if (opponentTab && host) {
      const name = host.querySelector("[data-opponent-tab-name]");
      const prefix = name?.querySelector("[data-opponent-tab-name-prefix]");
      // The tab hides its name below this width. Give the badges their own row
      // if keeping them inline would use the last readable part of the name.
      const nameCrowded = name && prefix
        && name.getBoundingClientRect().width < prefix.getBoundingClientRect().width;
      const overlap = corner?.getBoundingClientRect();
      const cornerCollision = overlap && (overlap.left < 2 || overlap.right > window.innerWidth - 2 || Array.from(host.querySelectorAll(
        "[data-opponent-tab-tile], [data-opponent-tab-name], [data-opponent-tab-status] > :not([data-hud-badges]), [data-hud-badge]",
      )).some((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.left < overlap.right + 3 && box.right > overlap.left - 3
          && box.top < overlap.bottom + 3 && box.bottom > overlap.top - 3;
      }));
      const narrow = parseFloat(getComputedStyle(host).width) < 160;
      if (!cut && !nameCrowded && (!corner || (!narrow && !cornerCollision))) return null;
      return measureTabRow(row, host, badges, corner, refitClassName, order, pinned);
    }
    if (!cut) return null;

    const widths: number[] = [];
    for (const badge of badges) {
      // Rounded up: `offsetWidth` rounds to the nearest px, and a full row would come out wider than its room.
      widths[Number(badge.dataset.hudBadge)] = Math.ceil(parseFloat(getComputedStyle(badge).width) || badge.offsetWidth) * scale;
    }
    const statusWidth = statuses.reduce((sum, { offsetWidth }) => sum + (offsetWidth > 0 ? offsetWidth * scale + GAP_PX : 0), 0);
    let width: number | undefined;
    let room: number;
    if (ownRow) {
      row.className = refitClassName;
      room = contentWidth(row);
    } else {
      width = row.clientWidth - lifeOverhang(host);
      room = width;
    }
    return { shown: chooseBadges(widths, order, pinned, room - statusWidth, GAP_PX, scale), width };
  } finally {
    row.className = savedClass;
    touched.forEach((node, index) => { node.style.cssText = saved[index]; });
  }
}

const sameFit = (a: Fit | null, b: Fit | null) =>
  a === b || (a !== null && b !== null && a.width === b.width && a.tab?.left === b.tab?.left
    && a.tab?.zoom === b.tab?.zoom && a.tab?.auraWidth === b.tab?.auraWidth
    && Object.values(a.tab?.hitDepths ?? {}).join() === Object.values(b.tab?.hitDepths ?? {}).join()
    && a.shown.join() === b.shown.join());

/**
 * One player's badges, in every place that shows a player on a phone. While all
 * of them fit, the row is drawn exactly as its host lays it out. Once one would
 * be cut, the row is refitted: badges take the room they are drawn at, the
 * first ones that fit whole stay, and the rest open from one "+N" chip.
 */
export function HudBadgeRow(props: HudBadgeRowProps) {
  const { badges, status, className, refitClassName, scale, touch, moreClassName, opponentTab } = props;
  const isOpponentTab = opponentTab !== undefined;
  const rowRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<Fit | null>(null);
  const list = badgeList(badges);
  const order = badgeOrder(list);
  const aura = list.findIndex((badge) => badge.type === EnchantmentsBadge);
  const auraBadge = list[aura];
  const auraPlayer = isValidElement<{ playerId: PlayerId }>(auraBadge) ? auraBadge.props.playerId : undefined;
  const auraIds = useGameStore((s) => auraPlayer === undefined
    ? NO_AURAS
    : s.gameState?.derived?.auras_attached_to_player?.[String(auraPlayer)] ?? NO_AURAS);
  const hasActionableAura = useHasActionableAura(auraIds);
  const pinned = hasActionableAura ? [pinnedBadge(list), aura] : [pinnedBadge(list)];
  const shown = fit?.shown ?? null;
  const hidden = shown ? order.filter((index) => !shown.includes(index)) : [];
  const zoom = fit ? fit.tab?.zoom ?? scale : undefined;
  const hitDepth = (key: string): CSSProperties | undefined => fit?.tab
    ? { "--tab-badge-hit-depth": `${fit.tab.hitDepths[key] ?? 0}px` } as CSSProperties : undefined;

  const refit = () => {
    const row = rowRef.current;
    if (!row) return;
    const next = measureFit(row, props, order, pinned);
    if (!sameFit(fit, next)) setFit(next);
  };
  const refitRef = useRef(refit);
  // After every render, before paint: a new badge or a longer count is refitted in the frame it appears in.
  useLayoutEffect(() => {
    refitRef.current = refit;
    refit();
  });

  // What this component does not render: the seat's life, name and mana, the room around the seat, and the screen.
  useEffect(() => {
    const row = rowRef.current;
    const host = row?.closest<HTMLElement>("[data-player-hud]");
    if (!row || !host) return;
    // Observers report after layout and before paint; flushing puts the new fit in that same frame.
    const run = () => flushSync(() => refitRef.current());
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(run);
    for (const node of [row, host, host.parentElement]) if (node) sizes?.observe(node);
    // Style and class writes are not watched, so measuring cannot retrigger itself.
    const content = new MutationObserver(run);
    content.observe(isOpponentTab && host.parentElement ? host.parentElement : host, {
      childList: true, characterData: true, subtree: true,
    });
    const battlefield = isOpponentTab ? host.closest("[data-focused-opponent]") : null;
    if (battlefield) {
      // Refit when the focused board changes, resizes, or scrolls underneath the row.
      sizes?.observe(battlefield);
      content.observe(battlefield, { childList: true, subtree: true });
      battlefield.addEventListener("scroll", run, true);
    }
    window.addEventListener("resize", run);
    return () => {
      sizes?.disconnect();
      content.disconnect();
      battlefield?.removeEventListener("scroll", run, true);
      window.removeEventListener("resize", run);
    };
  }, [isOpponentTab]);

  return (
    <div
      ref={rowRef}
      data-hud-badges=""
      className={fit ? refitClassName : className}
      style={fit?.tab ? {
        left: fit.tab.left,
        "--tab-badge-scale": fit.tab.zoom,
        "--tab-aura-width": `${fit.tab.auraWidth}px`,
      } as CSSProperties : fit ? { minWidth: fit.width } : undefined}
    >
      {(fit ? order : list.map((_, index) => index)).map((index) => (
        <span
          key={list[index].key}
          data-hud-badge={index}
          className={`flex shrink-0 empty:hidden ${fit ? "relative z-[1]" : ""}`}
          style={{ zoom, display: hidden.includes(index) ? "none" : undefined, ...hitDepth(String(index)) }}
        >
          {list[index]}
        </span>
      ))}
      {hidden.length > 0 ? (
        <span data-hud-more="" className="flex shrink-0" style={{ zoom, ...hitDepth("more") }}>
          <MoreBadges badges={hidden.map((index) => list[index])} touch={touch} className={moreClassName} />
        </span>
      ) : null}
      {badgeList(status).map((item) => (
        <span key={item.key} data-hud-status="" className="flex shrink-0 items-center empty:hidden" style={{ zoom }}>
          {item}
        </span>
      ))}
      {opponentTab?.aura ? <span data-hud-tab-aura="" className="contents" style={hitDepth("aura")}>{opponentTab.aura}</span> : null}
    </div>
  );
}

/** The "+N" chip. A tap opens the badges behind it, each with its own explanation. */
function MoreBadges({ badges, touch, className = "" }: { badges: ReactElement[]; touch: TooltipTouch; className?: string }) {
  const { t } = useTranslation("game");
  const label = t("badges.more", { hidden: badges.length });
  const inert = touch === "ignore";
  return (
    <PopoverMenu
      ariaLabel={label}
      variant="dialog"
      menuWidthPx={248}
      dismissed={inert}
      renderTrigger={({ ref, open, toggle }) => (
        // A span, because a plate or tab around it can be a button itself.
        <span
          ref={ref as Ref<HTMLSpanElement>}
          role="button"
          tabIndex={inert ? -1 : 0}
          aria-label={label}
          aria-disabled={inert || undefined}
          aria-expanded={open}
          onClick={toggle}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            toggle(event);
          }}
          style={{ width: morePx(badges.length) }}
          className={`relative flex h-6 shrink-0 items-center justify-center rounded-[7px] border border-white/15 bg-slate-900 text-[11px] font-bold leading-none tracking-normal text-slate-200 ${
            inert ? "pointer-events-none" : `cursor-pointer ${className}`
          }`}
        >
          +{badges.length}
        </span>
      )}
    >
      {() => <div className="flex flex-wrap items-center gap-2 p-3">{badges}</div>}
    </PopoverMenu>
  );
}
