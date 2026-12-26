import {
  isValidElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { useHasActionableAura } from "../../hooks/useHasActionableAura.ts";
import { useGameStore } from "../../stores/gameStore.ts";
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
  /** Room inside a tab's right edge taken by its separate Aura control. */
  right?: number;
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

/**
 * Reads which badges fit. It draws the row as it is with every badge in it,
 * reads whether one is cut, and puts the styles back, all before paint. The
 * answer depends on the content and the sizes alone, never on the last answer.
 */
function measureFit(
  row: HTMLElement,
  { className, refitClassName, scale, ownRow }: HudBadgeRowProps,
  order: number[],
  pinned: readonly number[],
): Fit | null {
  if (order.length === 0) return null;
  const items = Array.from(row.children) as HTMLElement[];
  const badges = items.filter((item) => item.dataset.hudBadge !== undefined);
  const statuses = items.filter((item) => item.dataset.hudStatus !== undefined);
  const more = items.find((item) => item.dataset.hudMore !== undefined);
  const host = row.closest<HTMLElement>("[data-player-hud]");
  // The opponent tab's step chip gives way to the name, and a badge is only cut once the name has no width left.
  const step = host?.querySelector<HTMLElement>("[data-yields-to-name]");
  const touched = [row, ...items, ...(step ? [step] : [])];
  const saved = touched.map((node) => node.style.cssText);
  const savedClass = row.className;
  try {
    row.className = className;
    row.style.minWidth = "";
    row.style.right = "";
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
    // A wrapping status cluster can fit its slot while its inline badge row spills.
    const drawn = slot === row ? items : [row.parentElement!, row];
    // Painted boxes, both sides: a row aligned to its end overflows at its start, which `scrollWidth` leaves out.
    const cut = drawn.some((node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && (box.left < edge.left - 0.5 || box.right > edge.right + 0.5);
    });
    if (!cut) return null;

    const widths: number[] = [];
    for (const badge of badges) {
      // Rounded up: `offsetWidth` rounds to the nearest px, and a full row would come out wider than its room.
      widths[Number(badge.dataset.hudBadge)] = Math.ceil(parseFloat(getComputedStyle(badge).width) || badge.offsetWidth) * scale;
    }
    const statusWidth = statuses.reduce((sum, { offsetWidth }) => sum + (offsetWidth > 0 ? offsetWidth * scale + GAP_PX : 0), 0);
    let width: number | undefined;
    let right: number | undefined;
    let room: number;
    if (ownRow) {
      row.className = refitClassName;
      const corner = host?.querySelector<HTMLElement>("[data-hud-corner-aura]");
      if (host && corner) {
        // offsetLeft and clientWidth use the same unscaled coordinate space.
        right = host.clientWidth - corner.offsetLeft + 3;
        row.style.right = `${right}px`;
      }
      room = contentWidth(row);
    } else {
      width = row.clientWidth - lifeOverhang(host);
      room = width;
    }
    return { shown: chooseBadges(widths, order, pinned, room - statusWidth, GAP_PX, scale), width, right };
  } finally {
    row.className = savedClass;
    touched.forEach((node, index) => { node.style.cssText = saved[index]; });
  }
}

const sameFit = (a: Fit | null, b: Fit | null) =>
  a === b || (a !== null && b !== null && a.width === b.width && a.right === b.right && a.shown.join() === b.shown.join());

/**
 * One player's badges, in every place that shows a player on a phone. While all
 * of them fit, the row is drawn exactly as its host lays it out. Once one would
 * be cut, the row is refitted: badges take the room they are drawn at, the
 * first ones that fit whole stay, and the rest open from one "+N" chip.
 */
export function HudBadgeRow(props: HudBadgeRowProps) {
  const { badges, status, className, refitClassName, scale, touch, moreClassName } = props;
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
  const zoom = fit ? scale : undefined;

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
    content.observe(host, { childList: true, characterData: true, subtree: true });
    window.addEventListener("resize", run);
    return () => {
      sizes?.disconnect();
      content.disconnect();
      window.removeEventListener("resize", run);
    };
  }, []);

  return (
    <div
      ref={rowRef}
      data-hud-badges=""
      className={fit ? refitClassName : className}
      style={fit ? { minWidth: fit.width, right: fit.right } : undefined}
    >
      {(fit ? order : list.map((_, index) => index)).map((index) => (
        <span
          key={list[index].key}
          data-hud-badge={index}
          className={`flex shrink-0 empty:hidden ${fit ? "relative z-[1]" : ""}`}
          style={{ zoom, display: hidden.includes(index) ? "none" : undefined }}
        >
          {list[index]}
        </span>
      ))}
      {hidden.length > 0 ? (
        <span data-hud-more="" className="flex shrink-0" style={{ zoom }}>
          <MoreBadges badges={hidden.map((index) => list[index])} touch={touch} className={moreClassName} />
        </span>
      ) : null}
      {badgeList(status).map((item) => (
        <span key={item.key} data-hud-status="" className="flex shrink-0 items-center empty:hidden" style={{ zoom }}>
          {item}
        </span>
      ))}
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
