import { afterEach, describe, expect, it } from "vitest";

import { freeAttackRoom } from "../attackSlide.ts";

/** A permanent 100x80 CSS px whose painted box starts at (left, top). */
function permanent(seat: number, left: number, top: number, zoom = 1) {
  let area = document.querySelector<HTMLElement>(`[data-testid="player-area-${seat}"]`);
  if (!area) {
    area = document.createElement("div");
    area.dataset.testid = `player-area-${seat}`;
    area.style.zoom = String(zoom);
    document.body.append(area);
  }
  const card = document.createElement("div");
  card.dataset.permanentCard = "";
  Object.defineProperties(card, { offsetWidth: { value: 100 }, offsetHeight: { value: 80 } });
  card.getBoundingClientRect = () => new DOMRect(left, top, 100 * zoom, 80 * zoom);
  area.append(card);
  return card;
}

describe("free attack room", () => {
  afterEach(() => document.body.replaceChildren());

  it("is the gap to the card across the table, in either direction", () => {
    const attacker = permanent(1, 0, 100);
    const blocker = permanent(0, 40, 197);
    expect(freeAttackRoom(attacker, 1)).toBe(17);
    expect(freeAttackRoom(blocker, -1)).toBe(17);
  });

  it("is none where the two already touch", () => {
    const attacker = permanent(1, 0, 100);
    permanent(0, 0, 170);
    expect(freeAttackRoom(attacker, 1)).toBe(0);
  });

  it("ignores cards beside the path, behind the attacker and in its own area", () => {
    const attacker = permanent(1, 200, 100);
    permanent(0, 300, 190); // beside
    permanent(2, 200, 0); // behind
    permanent(1, 200, 185); // its own area
    expect(freeAttackRoom(attacker, 1)).toBe(Infinity);
  });

  it("counts the corners of the turned card", () => {
    const attacker = permanent(1, 0, 100);
    permanent(0, 0, 200);
    const turned = 8 * Math.PI / 180;
    expect(freeAttackRoom(attacker, 1, 8)).toBeCloseTo(60 - (100 * Math.sin(turned) + 80 * Math.cos(turned)) / 2, 5);
  });

  it("answers in the card's own pixels inside a zoomed seat", () => {
    const attacker = permanent(1, 0, 100, 0.5);
    permanent(0, 0, 150);
    expect(freeAttackRoom(attacker, 1)).toBe(20);
  });

  it("lets a card without a layout box take its usual step", () => {
    expect(freeAttackRoom(document.createElement("div"), 1)).toBe(Infinity);
    expect(freeAttackRoom(null, -1)).toBe(Infinity);
  });
});
