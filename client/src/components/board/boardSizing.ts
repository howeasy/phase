const CARD_ASPECT_RATIO = 63 / 88; // ~0.716

/**
 * CR 712.4a: a meld pair's back faces are each half of one oversized card face.
 * Placed side by side, two cards make a card 1.4× the size of either, so a
 * melded permanent renders at this multiple of its row's card size.
 */
export const MELDED_CARD_SCALE = 1.4;

/** One contiguous render unit. Width/height include the paint outside the
 * unturned card and any fixed-width stagger, badges or divider. */
export interface RowFootprint {
  widthFactor: number;
  extraWidth: number;
  heightFactor: number;
  extraHeight: number;
}

/** Preserve order. For mixed heights, the fullest first line isn't always
 * the shortest packing: retain the least total height for each prefix. */
export function fitBattlefieldLines(
  items: readonly RowFootprint[], width: number, height: number,
  demand: number, floor: number, gap: number, rowGap: number,
) {
  const end = items.length;
  const used = new Float64Array(end + 1);
  const from = new Int32Array(end + 1);
  function fits(h: number) {
    used.fill(Infinity, 1);
    for (let i = 0; i < end; i++) {
      if (used[i] > height) continue;
      let w = 0, tallest = 0;
      for (let j = i; j < end; j++) {
        const item = items[j];
        w += item.widthFactor * h + item.extraWidth + (j === i ? 0 : gap);
        if (w > width) break;
        tallest = Math.max(tallest, item.heightFactor * h + item.extraHeight);
        const y = used[i] + (i ? rowGap : 0) + tallest;
        if (y > height) break;
        if (y < used[j + 1]) {
          used[j + 1] = y;
          from[j + 1] = i;
        }
      }
    }
    return used[end] <= height;
  }
  let h = demand;
  if (!fits(h)) {
    if (floor >= demand || !fits(floor)) return null;
    let hi = demand;
    h = floor;
    while (hi - h > .125) {
      const mid = (h + hi) / 2;
      if (fits(mid)) h = mid;
      else hi = mid;
    }
    fits(h);
  }
  const ends: number[] = [];
  for (let j = end; j > 0; j = from[j]) ends.push(j);
  return { height: h, paintedHeight: used[end], ends: ends.reverse() };
}

interface CardSizeOptions {
  baseWidth?: number;
  minWidth?: number;
  gap?: number;
}

interface CardSize {
  width: number;
  height: number;
  gap: number;
}

export function getCardSize(
  containerWidth: number,
  cardCount: number,
  options: CardSizeOptions = {},
): CardSize {
  const { baseWidth = 100, minWidth = 50, gap = 8 } = options;

  if (cardCount === 0) {
    return { width: baseWidth, height: baseWidth / CARD_ASPECT_RATIO, gap };
  }

  const scaleFactor = Math.min(
    1,
    containerWidth / (cardCount * (baseWidth + gap)),
  );
  const width = Math.max(minWidth, Math.round(baseWidth * scaleFactor));
  const height = Math.round(width / CARD_ASPECT_RATIO);

  return { width, height, gap: Math.round(gap * scaleFactor) };
}

/**
 * Height a creature row asks `fitBattlefieldLines` for, before the measured
 * lane caps it. One authority for the three role rules:
 *  - the owner's board multiplies the Medium ceiling by the preference;
 *  - a focused opponent anchors Small and Medium at the shipped ceiling and
 *    grows only at Large (`max(1, p)`), so a larger setting can never shrink it;
 *  - a split pane is a formerly preference-ignoring role: its shipped size is
 *    the Small anchor, so it requests `ceiling * p / 0.8` (1 / 1.25 / 1.5625×),
 *    capped by the pane's own lane.
 */
export function creatureHeightDemand(
  ceiling: number,
  preference: number,
  roles: { opponent: boolean; splitOverview: boolean },
): number {
  if (roles.splitOverview) return ceiling * preference / 0.8;
  if (roles.opponent) return ceiling * Math.max(1, preference);
  return ceiling * preference;
}

/**
 * Demand for a stack's single-card face. `scale` is the resolved role demand
 * (viewport breakpoints × `screenScale()` × the user's stack widget scale), so
 * a 4K window asks for the shipped 240×335 enlarged with the rest of the table
 * instead of plateauing at 1080p. The returned height follows the card aspect.
 */
export function getStackCardSize(stackCount: number, scale = 1): CardSize {
  // Resolve the SHIPPED face first (240×335 for one card), then scale that
  // pair. Deriving the height from a scaled width rounds differently from
  // scaling the shipped 335px (646 vs 645 at the reference 2080px window).
  const shrinkFactor = stackCount <= 1
    ? 1
    : Math.max(140 / 240, 1.2 / Math.sqrt(stackCount));
  const shippedWidth = stackCount <= 1 ? 240 : Math.round(240 * shrinkFactor);
  const shippedHeight = Math.round(shippedWidth / CARD_ASPECT_RATIO);
  return {
    width: Math.round(shippedWidth * scale),
    height: Math.round(shippedHeight * scale),
    gap: stackCount <= 1 ? 10 : 6,
  };
}
