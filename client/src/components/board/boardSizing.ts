const CARD_ASPECT_RATIO = 63 / 88; // ~0.716

/** CSS pixels, never device pixels. A split seat may demand less than the
 * table, but never more (the stylesheet takes the smaller unit). */
export function sceneUnit(width: number, height: number, scope: "table" | "seat" = "table"): number {
  return scope === "table" ? Math.min(height / 100, width / 80) : Math.min(width / 48, height / 36);
}

type Span = Pick<DOMRect, "left" | "right">;

/** Largest uninterrupted lane between docked widgets. Rects are already in
 * visual pixels, including widget scale, drag offset and board/log origin. */
export function freeBoardLane(board: Span, widgets: readonly Span[]) {
  const spans = widgets.filter(r => r.right > r.left && r.right > board.left && r.left < board.right)
    .sort((a, b) => a.left - b.left);
  let start = board.left;
  let bestStart = start;
  let bestWidth = 0;
  for (const span of spans) {
    const end = Math.max(board.left, span.left - 8);
    if (end - start > bestWidth) {
      bestStart = start;
      bestWidth = end - start;
    }
    start = Math.min(board.right, Math.max(start, span.right + 8));
  }
  if (board.right - start > bestWidth) {
    bestStart = start;
    bestWidth = board.right - start;
  }
  return { left: bestStart - board.left, right: board.right - bestStart - bestWidth };
}

/**
 * CR 712.4a: a meld pair's back faces are each half of one oversized card face.
 * Placed side by side, two cards make a card 1.4× the size of either, so a
 * melded permanent renders at this multiple of its row's card size.
 */
export const MELDED_CARD_SCALE = 1.4;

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

export function getStackCardSize(stackCount: number): CardSize {
  const baseWidth = 240;
  const minWidth = 140;

  if (stackCount <= 1) {
    return {
      width: baseWidth,
      height: Math.round(baseWidth / CARD_ASPECT_RATIO),
      gap: 10,
    };
  }

  // Shrink curve: exponential decay from 2+ items
  const shrinkFactor = Math.max(minWidth / baseWidth, 1.2 / Math.sqrt(stackCount));
  const width = Math.round(baseWidth * shrinkFactor);
  const height = Math.round(width / CARD_ASPECT_RATIO);

  return { width, height, gap: 6 };
}
