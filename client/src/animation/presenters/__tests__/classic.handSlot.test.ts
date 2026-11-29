import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { measureHandSlot } from "../classic.ts";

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
    return laidOut.has(this) || this.style.visibility === "hidden" ? CARD_H : 0;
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
  restoreLayout?.();
  restoreLayout = null;
  useGameStore.setState({ gameMode: null, gameState: null });
  document.body.replaceChildren();
  vi.restoreAllMocks();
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
  it("probes inside the nested fan, beside the cards, with a wing present", () => {
    const { outer, fan } = mountPlayerHand();
    const insertIntoOuter = vi.spyOn(outer, "insertBefore");
    const insertIntoFan = vi.spyOn(fan, "insertBefore");

    const rect = measureHandSlot(0, 0, 1);

    // The old code inserted before the wing as a child of the outer container,
    // which threw NotFoundError and lost the measured slot.
    expect(insertIntoOuter).not.toHaveBeenCalled();
    expect(insertIntoFan).toHaveBeenCalledTimes(1);
    expect(rect).toEqual({
      x: PROBE_X,
      y: PROBE_Y,
      width: CARD_W,
      height: CARD_H,
    });
    // Probes are measurements only: the fan keeps its two cards.
    expect(fan.children).toHaveLength(2);
  });

  it("places the probe after the last hand card, before the trailing wing", () => {
    const { fan, wing } = mountPlayerHand();
    const seen: (Node | null)[] = [];
    const insert = fan.insertBefore.bind(fan);
    vi.spyOn(fan, "insertBefore").mockImplementation((node: Node, reference: Node | null) => {
      seen.push(reference);
      return insert(node, reference);
    });

    measureHandSlot(0, 1, 2);

    // Slot 1 (the second card beyond the end) is inserted after the first
    // probe, i.e. before the wing that follows the hand cards.
    expect(seen).toEqual([wing, wing]);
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
    const insertIntoLocalFan = vi.spyOn(localFan, "insertBefore");
    const insertIntoOpponent = vi.spyOn(opponent, "insertBefore");

    measureHandSlot(1, 0, 1);
    expect(insertIntoLocalFan).toHaveBeenCalledTimes(1);
    expect(insertIntoOpponent).not.toHaveBeenCalled();

    measureHandSlot(0, 0, 1);
    expect(insertIntoOpponent).toHaveBeenCalledTimes(1);
  });
});
