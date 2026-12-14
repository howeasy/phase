import { afterEach, describe, expect, it } from "vitest";

import { freeAttackRoom } from "../attackSlide.ts";

/** The painted box of a seat's area: wide open unless a test gives it edges. */
function area(seat: number, box: { left: number; top: number; right: number; bottom: number }, zoom = 1) {
  const element = document.querySelector<HTMLElement>(`[data-testid="player-area-${seat}"]`) ?? document.createElement("div");
  element.dataset.testid = `player-area-${seat}`;
  element.style.zoom = String(zoom);
  element.getBoundingClientRect = () => new DOMRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
  if (!element.isConnected) document.body.append(element);
  return element;
}

/** A permanent 100x80 CSS px whose painted box starts at (left, top). */
function permanent(seat: number, left: number, top: number, zoom = 1) {
  let area = document.querySelector<HTMLElement>(`[data-testid="player-area-${seat}"]`);
  if (!area) {
    area = document.createElement("div");
    area.dataset.testid = `player-area-${seat}`;
    area.style.zoom = String(zoom);
    area.getBoundingClientRect = () => new DOMRect(-10000, -10000, 20000, 20000);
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
    // Only its own area's lower edge (10000, the card's front at 180) is left to limit the step: a counted card would give 10 or less.
    expect(freeAttackRoom(attacker, 1)).toBe(9820);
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

  // The line between the seats is the edge of the attacker's own area on the side it steps toward: any seat, any table.
  describe("its own side of the table", () => {
    const seats = [
      { name: "the viewer at the bottom, stepping up", direction: -1 as const, box: { left: 0, top: 300, right: 800, bottom: 600 }, card: [350, 310] },
      { name: "an opponent at the top, stepping down", direction: 1 as const, box: { left: 0, top: 0, right: 800, bottom: 300 }, card: [350, 210] },
      { name: "a left pane of a four-seat table, stepping down", direction: 1 as const, box: { left: 0, top: 0, right: 400, bottom: 280 }, card: [100, 190] },
      { name: "a right pane of a four-seat table, stepping down", direction: 1 as const, box: { left: 400, top: 0, right: 800, bottom: 280 }, card: [600, 190] },
      { name: "a bottom-right pane, stepping up", direction: -1 as const, box: { left: 400, top: 320, right: 800, bottom: 600 }, card: [600, 330] },
    ];
    for (const seat of seats) {
      it(`stops at the edge for ${seat.name}`, () => {
        area(1, seat.box);
        const attacker = permanent(1, seat.card[0], seat.card[1]);
        // Both edges are 10 CSS px from the card's front, whichever way it steps.
        expect(freeAttackRoom(attacker, seat.direction)).toBe(10);
      });
    }

    it("is never negative when the card already paints past the edge", () => {
      area(1, { left: 0, top: 0, right: 800, bottom: 300 });
      expect(freeAttackRoom(permanent(1, 350, 240), 1)).toBe(0);
    });

    it("takes the nearer of the edge and the card across the table", () => {
      area(1, { left: 0, top: 0, right: 800, bottom: 300 });
      const attacker = permanent(1, 350, 210);
      permanent(0, 350, 304);
      expect(freeAttackRoom(attacker, 1)).toBe(10);
      permanent(0, 350, 296);
      expect(freeAttackRoom(attacker, 1)).toBe(6);
    });

    it("measures in the card's own pixels inside a zoomed seat", () => {
      area(1, { left: 0, top: 0, right: 800, bottom: 300 }, 0.5);
      const attacker = permanent(1, 350, 230, 0.5);
      expect(freeAttackRoom(attacker, 1)).toBe(60);
    });
  });

  it("lets a card without a layout box take its usual step", () => {
    expect(freeAttackRoom(document.createElement("div"), 1)).toBe(Infinity);
    expect(freeAttackRoom(null, -1)).toBe(Infinity);
  });
});
