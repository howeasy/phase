import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** How far an attacking creature steps toward the middle of the table. Compact
 * height uses a shorter step so it stays inside its small creature row. */
export function attackSlidePx(isCompactHeight: boolean): number {
  return isCompactHeight ? 12 : 30;
}

const AREA = '[data-testid^="player-area-"]';

/**
 * How far, in the card's own CSS pixels, it can step up (-1) or down (1) before
 * it covers a permanent in another player's area (a blocker's name bar) or leaves
 * its own area, whose edge on that side is the line between the seats. No room is
 * reserved for the step, so rows keep their card size and the step shortens
 * instead. `turnedDeg` is the angle the card rests at while attacking: the card's
 * layout box is measured and turned here, so a tap still in flight changes
 * nothing. Infinity when nothing is in the way.
 */
export function freeAttackRoom(card: HTMLElement | null, direction: 1 | -1, turnedDeg = 0): number {
  const own = card?.closest(AREA);
  if (!card || !own || !card.offsetWidth) return Infinity;
  let zoom = 1;
  for (let node: Element | null = card; node; node = node.parentElement) zoom *= Number(getComputedStyle(node).zoom) || 1;
  const painted = card.getBoundingClientRect();
  const transform = getComputedStyle(card).transform;
  const shifted = transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
  const turned = turnedDeg * Math.PI / 180;
  const halfWidth = (card.offsetWidth * Math.cos(turned) + card.offsetHeight * Math.sin(turned)) * zoom / 2;
  const halfHeight = (card.offsetWidth * Math.sin(turned) + card.offsetHeight * Math.cos(turned)) * zoom / 2;
  const x = painted.left + painted.width / 2;
  const front = painted.top + painted.height / 2 - shifted * zoom + direction * halfHeight;
  // The attacker stays on its own side of the table: its area's edge in the direction of the step is the line between the seats.
  const edge = own.getBoundingClientRect();
  let room = Math.max(0, (direction > 0 ? edge.bottom - front : front - edge.top) / zoom);
  for (const other of document.querySelectorAll<HTMLElement>(`${AREA} [data-permanent-card]`)) {
    if (other.closest(AREA) === own) continue;
    const box = other.getBoundingClientRect();
    if (!box.width || box.right <= x - halfWidth || box.left >= x + halfWidth) continue;
    // Only what lies ahead of the card: a seat on the far side of the table does not hold it back.
    if (direction > 0 ? box.bottom <= front : box.top >= front) continue;
    room = Math.min(room, Math.max(0, (direction > 0 ? box.top - front : front - box.bottom) / zoom));
  }
  return room;
}

/** The step an attacking card takes: the usual one, or what is free if less.
 * Measured again whenever the card renders or changes size. */
export function useAttackStep(
  card: RefObject<HTMLElement | null>,
  active: boolean,
  direction: 1 | -1,
  full: number,
  turnedDeg: number,
): number {
  const [step, setStep] = useState(full);
  const [resized, setResized] = useState(0);
  useLayoutEffect(() => {
    const el = card.current;
    if (!active || !el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setResized((count) => count + 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [card, active]);
  // Whole pixels. A measurement that moves with the step it caused would re-render without end, so after a few
  // changes in one frame the step may only get shorter. The next frame may lengthen it again.
  const changes = useRef(0);
  useLayoutEffect(() => {
    if (!active) return;
    const next = Math.min(full, Math.floor(freeAttackRoom(card.current, direction, turnedDeg) + 0.01));
    if (next === step || (next > step && changes.current >= 4)) return;
    if (changes.current === 0) requestAnimationFrame(() => { changes.current = 0; });
    changes.current += 1;
    setStep(next);
  });
  void resized;
  return Math.min(step, full);
}
