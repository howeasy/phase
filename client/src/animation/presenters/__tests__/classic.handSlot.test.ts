import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { measureHandSlot } from "../classic.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";

const CARD_W = 80;
const CARD_H = 112;
const PROBE_X = 500;
const PROBE_Y = 300;

const laidOut = new WeakSet<HTMLElement>();

function laidOutNode(attributes: Record<string, string>): HTMLElement {
  const el = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  el.getBoundingClientRect = () => new DOMRect(PROBE_X, PROBE_Y, CARD_W, CARD_H);
  Object.defineProperty(el, "offsetWidth", { configurable: true, value: CARD_W });
  Object.defineProperty(el, "offsetHeight", { configurable: true, value: CARD_H });
  laidOut.add(el);
  return el;
}

let restoreLayout: (() => void) | null = null;
let probeMeasurementThrows = false;

/** happy-dom lays nothing out: give the internally created probe a size, and
 *  let only nodes this file marked as laid out report one. */
function installLayout(): void {
  const proto = window.HTMLElement.prototype;
  const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  const probeWidth = function (this: HTMLElement): number {
    return laidOut.has(this) || this.style.visibility === "hidden" ? CARD_W : 0;
  };
  const probeHeight = function (this: HTMLElement): number {
    // The measurement row is as tall as its cards.
    return laidOut.has(this) || this.style.visibility === "hidden"
      || this.hasAttribute("data-hand-measure-clone") ? CARD_H : 0;
  };
  const measureRect = function (this: HTMLElement): DOMRect {
    if (this.style.visibility === "hidden" && probeMeasurementThrows) {
      throw new Error("layout unavailable");
    }
    return new DOMRect(PROBE_X, PROBE_Y, CARD_W, CARD_H);
  };
  Object.defineProperty(proto, "offsetWidth", { configurable: true, get: probeWidth });
  Object.defineProperty(proto, "offsetHeight", { configurable: true, get: probeHeight });
  // Writable like the method it replaces: `laidOutNode` gives individual
  // nodes their own rect, which requires the inherited property to be
  // shadowable by assignment.
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value: measureRect,
  });
  restoreLayout = () => {
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else Reflect.deleteProperty(proto, "offsetWidth");
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else Reflect.deleteProperty(proto, "offsetHeight");
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
    else Reflect.deleteProperty(proto, "getBoundingClientRect");
  };
}

beforeEach(() => {
  useGameStore.setState({ gameMode: "local" });
  probeMeasurementThrows = false;
  installLayout();
});

afterEach(() => {
  // Restore spies over the layout shim first, then the shim itself.
  vi.restoreAllMocks();
  restoreLayout?.();
  restoreLayout = null;
  useGameStore.setState({ gameMode: null, gameState: null });
  document.body.replaceChildren();
  useAnimationStore.getState().setAnimationNewState(null);
});

/** The player's hand as it really renders: cards sit in a nested fan element,
 *  and the outer `[data-player-hand]` also hosts chrome outside that row. A
 *  graveyard wing (a castable card such as Think Twice) follows the last hand
 *  card inside the fan. */
function mountPlayerHand() {
  const outer = laidOutNode({ "data-player-hand": "" });
  const fan = document.createElement("div");
  fan.setAttribute("data-hand-fan", "");
  const card = laidOutNode({ "data-hand-card": "", "data-object-id": "50" });
  const wing = laidOutNode({ "data-zone-fan-card": "Graveyard", "data-object-id": "51" });
  fan.append(card, wing);
  outer.append(fan);
  document.body.append(outer);
  return { outer, fan, card, wing };
}

describe("measureHandSlot", () => {
  it("lands in the visible review rather than requiring a concealed board fan", () => {
    const players = buildPlayers([0, 1]);
    players[0].hand = [50, 51];
    useAnimationStore.getState().setAnimationNewState(buildGameState({ players }));
    const panel = document.createElement("div");
    panel.dataset.mulliganPanel = "open";
    const row = document.createElement("div");
    row.dataset.mulliganHand = "0";
    const card = laidOutNode({ "data-mulligan-card": "50" });
    card.append(laidOutNode({ "data-card-face": "" }));
    row.append(card);
    panel.append(row);
    document.body.append(panel);
    const before = row.outerHTML;
    expect(measureHandSlot(0, 1, 2, 51)).toEqual({
      x: PROBE_X, y: PROBE_Y, width: CARD_W, height: CARD_H, angleDeg: 0, facingDeg: 0,
    });
    expect(row.outerHTML).toBe(before);
    panel.dataset.mulliganPanel = "peeked";
    expect(measureHandSlot(0, 1, 2, 51)).toBeNull();
  });

  it("measures in an inert copy of the nested fan, never in the live row", () => {
    const { outer, fan } = mountPlayerHand();
    const insertIntoOuter = vi.spyOn(outer, "insertBefore");
    const insertIntoFan = vi.spyOn(fan, "insertBefore");

    const rect = measureHandSlot(0, 0, 1);

    // The live row is only read: no probe enters it (the old code inserted
    // before the wing as a child of the outer container and threw), and the
    // measurement clone is gone as soon as the call returns.
    expect(insertIntoOuter).not.toHaveBeenCalled();
    expect(insertIntoFan).not.toHaveBeenCalled();
    expect(document.querySelector("[data-hand-measure-clone]")).toBeNull();
    expect(rect).toEqual({
      x: PROBE_X,
      y: PROBE_Y,
      width: CARD_W,
      height: CARD_H,
      angleDeg: 0,
      facingDeg: 0,
    });
    // The fan keeps exactly its two live cards.
    expect(fan.children).toHaveLength(2);
  });

  it("places the slot after the last hand card, before the trailing wing", () => {
    mountPlayerHand();
    let measuredIndex = -1;
    let rowLength = -1;
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ): DOMRect {
      if (this.hasAttribute("data-hand-measure-card")) {
        const row = document.querySelector<HTMLElement>("[data-hand-measure-clone]");
        if (row) {
          measuredIndex = [...row.children].indexOf(this);
          rowLength = row.children.length;
        }
      }
      return measure.call(this);
    });

    measureHandSlot(0, 1, 2);

    // One live hand card plus two drawn slots, then the graveyard wing: the
    // second drawn slot is the third of four row children, ahead of the wing.
    expect(rowLength).toBe(4);
    expect(measuredIndex).toBe(2);
  });

  it("uses the `[data-hand-fan]` row when the hand has no cards yet", () => {
    const outer = laidOutNode({ "data-player-hand": "" });
    const fan = document.createElement("div");
    fan.setAttribute("data-hand-fan", "");
    const wing = laidOutNode({ "data-zone-fan-card": "Graveyard", "data-object-id": "51" });
    fan.append(wing);
    outer.append(fan);
    document.body.append(outer);
    const insertIntoOuter = vi.spyOn(outer, "insertBefore");

    const rect = measureHandSlot(0, 0, 1);

    expect(insertIntoOuter).not.toHaveBeenCalled();
    expect(rect).not.toBeNull();
    expect(wing.previousSibling).toBeNull();
  });

  it("sits the row at the bottom of a hand whose minimum height exceeds its cards", () => {
    const { outer } = mountPlayerHand();
    // A large hand on a small screen: the cards are shorter than the container's
    // minimum height, and the container bottom-aligns them.
    outer.style.minHeight = `${CARD_H + 24}px`;
    outer.style.paddingTop = "4px";
    outer.style.paddingBottom = "4px";
    const append = vi.spyOn(document.body, "append");

    measureHandSlot(0, 0, 1);

    const row = append.mock.calls.at(-1)?.[0] as HTMLElement;
    expect(row.hasAttribute("data-hand-measure-clone")).toBe(true);
    // 4 px top padding, then the 16 px the minimum height leaves above the row.
    expect(row.style.top).toBe(`${PROBE_Y + 4 + 16}px`);
  });

  it("returns null instead of throwing when the measurement fails", () => {
    mountPlayerHand();
    probeMeasurementThrows = true;

    expect(() => measureHandSlot(0, 0, 1)).not.toThrow();
    expect(measureHandSlot(0, 0, 1)).toBeNull();
  });
});

describe("measureHandSlot under turn control (CR 723.1)", () => {
  /** Both hand surfaces exist, as they do on the board: the displayed seat's
   *  hand (`[data-player-hand]`) and the other seat's (`[data-opponent-hand]`). */
  function mountBothHands() {
    const localOuter = laidOutNode({ "data-player-hand": "" });
    const localFan = document.createElement("div");
    localFan.setAttribute("data-hand-fan", "");
    localFan.append(laidOutNode({ "data-hand-card": "", "data-object-id": "50" }));
    localOuter.append(localFan);
    document.body.append(localOuter);

    const opponent = laidOutNode({ "data-opponent-hand": "0" });
    opponent.append(laidOutNode({ "data-opponent-hand-card": "60" }));
    document.body.append(opponent);
    return { localFan, opponent };
  }

  it("measures the seat the board displays, not the seat this client owns", () => {
    // Seat 0 owns this client; the engine hands it seat 1's turn, so the board
    // renders seat 1's hand as the player's own (usePerspectivePlayerId).
    useGameStore.setState({
      gameMode: "local",
      gameState: buildGameState({
        players: buildPlayers([0, 1]),
        active_player: 1,
        turn_decision_controller: 0,
      }),
    });
    const { localFan, opponent } = mountBothHands();
    const cloneLocal = vi.spyOn(localFan, "cloneNode");
    const cloneOpponent = vi.spyOn(opponent, "cloneNode");

    const localSlot = measureHandSlot(1, 0, 1);
    expect(cloneLocal).toHaveBeenCalledTimes(1);
    expect(cloneOpponent).not.toHaveBeenCalled();

    const opponentSlot = measureHandSlot(0, 0, 1);
    expect(cloneOpponent).toHaveBeenCalledTimes(1);
    // The opponent's settled thumbnail is turned 180° inside its slot; the
    // board's own hand face is not turned.
    expect(localSlot?.facingDeg).toBe(0);
    expect(opponentSlot?.facingDeg).toBe(180);
  });
});
