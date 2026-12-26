import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";

import { EnchantmentsBadge } from "./EnchantmentsBadge.tsx";
import { CityBlessingBadge, InitiativeBadge, MonarchBadge, PoisonCounterBadge } from "./HudBadges.tsx";

/** The badges of a host's fragment, without its empty places. */
export function badgeList(badges: ReactNode): ReactElement[] {
  const inner = isValidElement<{ children?: ReactNode }>(badges) && badges.type === Fragment
    ? badges.props.children
    : badges;
  return Children.toArray(inner).filter(isValidElement);
}

/** Which badges show first when not all of them fit: indices into `list`. The rest keep the host's order. */
export function badgeOrder(list: ReactElement[]): number[] {
  // The enchantments badge is the way to reach player-attached Auras, including legal choices.
  const first: unknown[] = [EnchantmentsBadge, MonarchBadge, InitiativeBadge, CityBlessingBadge];
  const rank = (index: number) => {
    const at = first.indexOf(list[index].type);
    return at === -1 ? first.length : at;
  };
  return list.map((_, index) => index).sort((a, b) => rank(a) - rank(b) || a - b);
}

/** Poison can end the game, so it never goes behind "+N". */
export function pinnedBadge(list: ReactElement[]): number {
  return list.findIndex((badge) => badge.type === PoisonCounterBadge);
}

/** Width of the "+N" chip in its own px: a fixed width, so the fit knows it before the chip is drawn. */
export const morePx = (hidden: number): number => (hidden > 9 ? 30 : 24);

/**
 * The badges a row shows, as ascending indices into `widths`. All of them when
 * they fit; otherwise the required badges, and then each in `order` that still fits
 * whole beside a "+N" chip. A badge with no width draws nothing and takes no room.
 */
export function chooseBadges(
  widths: number[],
  order: number[],
  pinned: readonly number[],
  room: number,
  gap: number,
  moreScale: number,
): number[] {
  const drawn = order.filter((index) => widths[index] > 0);
  const all = drawn.reduce((sum, index) => sum + widths[index] + gap, -gap);
  if (all <= room) return [...order].sort((a, b) => a - b);
  const shown = new Set(order.filter((index) => !(widths[index] > 0)));
  let left = room - morePx(drawn.length) * moreScale;
  for (const index of pinned) {
    if (!(widths[index] > 0)) continue;
    shown.add(index);
    left -= widths[index] + gap;
  }
  for (const index of drawn) {
    if (shown.has(index) || widths[index] + gap > left) continue;
    shown.add(index);
    left -= widths[index] + gap;
  }
  return [...shown].sort((a, b) => a - b);
}
