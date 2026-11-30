/**
 * The board's own bounds — `[data-corner-column]` — including from inside a
 * React portal (R232). `Element.closest` stops at the portal's DOM parent, so a
 * compact command popover rendered into `document.body` cannot see the board
 * that contains its anchor. Falling back to the element's own document keeps
 * the commander guide inside the board instead of the whole viewport (which
 * includes the docked game log).
 */
export function boardBoundsFor(element: Element | null | undefined): DOMRect | undefined {
  if (!element) return undefined;
  const board = element.closest("[data-corner-column]")
    ?? element.ownerDocument.querySelector("[data-corner-column]");
  const rect = board?.getBoundingClientRect();
  return rect !== undefined && rect.width > 0 ? rect : undefined;
}
