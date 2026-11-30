import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAttackerArrowPositions, type AttackerArrow } from "../useAttackerArrowPositions";

describe("useAttackerArrowPositions", () => {
  const callbacks = new Map<number, FrameRequestCallback>();
  let nextFrameId = 1;

  function flushFrames(count: number) {
    for (let i = 0; i < count; i++) {
      const frameCallbacks = Array.from(callbacks.entries());
      callbacks.clear();
      for (const [, callback] of frameCallbacks) {
        callback(performance.now());
      }
    }
  }

  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = nextFrameId;
      nextFrameId += 1;
      callbacks.set(id, callback);
      return id;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      callbacks.delete(id);
    });
  });

  afterEach(() => {
    callbacks.clear();
    nextFrameId = 1;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("draws a short arrow when both ends fall back to the same seat plate", () => {
    const plate = document.createElement("div");
    plate.dataset.playerHud = "2";
    plate.getBoundingClientRect = () => new DOMRect(300, 40, 120, 48);
    document.body.append(plate);

    const arrows: AttackerArrow[] = [{
      attackerId: 1,
      target: { kind: "object", objectId: 9 },
      isAtMe: false,
      fromSelectors: ['[data-player-hud="2"]'],
      toSelectors: ['[data-player-hud="2"]'],
    }];
    const { result } = renderHook(() => useAttackerArrowPositions(arrows));
    act(() => flushFrames(6));

    expect(result.current).toHaveLength(1);
    const [{ from, to }] = result.current;
    expect(from.x).toBeCloseTo(to.x);
    expect(from.y - to.y).toBeGreaterThan(20);
  });

  it("remeasures attacker arrows after viewport resize once polling has stabilized", () => {
    const attacker = document.createElement("div");
    attacker.dataset.objectId = "1";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "2";
    document.body.append(attacker, defenderHud);

    let attackerLeft = 10;
    let defenderLeft = 100;

    attacker.getBoundingClientRect = () => ({
      left: attackerLeft,
      top: 20,
      width: 20,
      height: 30,
      right: attackerLeft + 20,
      bottom: 50,
      x: attackerLeft,
      y: 20,
      toJSON: () => ({}),
    } as DOMRect);
    defenderHud.getBoundingClientRect = () => ({
      left: defenderLeft,
      top: 40,
      width: 40,
      height: 20,
      right: defenderLeft + 40,
      bottom: 60,
      x: defenderLeft,
      y: 40,
      toJSON: () => ({}),
    } as DOMRect);

    const arrows: AttackerArrow[] = [
      { attackerId: 1, target: { kind: "player", playerId: 2 }, isAtMe: true },
    ];

    const { result } = renderHook(() => useAttackerArrowPositions(arrows));

    act(() => flushFrames(11));
    expect(result.current).toHaveLength(1);
    expect(result.current[0].key).toBe("1->p2");
    expect(result.current[0].attackerId).toBe(1);
    expect(result.current[0].target).toEqual({ kind: "player", playerId: 2 });
    expect(result.current[0].isAtMe).toBe(true);
    // The arc runs edge to edge, stopping a gap short of the HUD plate, so the
    // notched head is drawn in front of the target rather than under it.
    expect(result.current[0].from.x).toBeCloseTo(35.93, 1);
    expect(result.current[0].from.y).toBeCloseTo(37.39, 1);
    expect(result.current[0].to.x).toBeCloseTo(94.07, 1);
    expect(result.current[0].to.y).toBeCloseTo(46.11, 1);
    expect(callbacks.size).toBe(0);

    attackerLeft = 40;
    defenderLeft = 200;

    act(() => {
      window.dispatchEvent(new Event("resize"));
      flushFrames(1);
    });

    expect(result.current[0].from.x).toBeCloseTo(65.98, 1);
    expect(result.current[0].from.y).toBeCloseTo(36.41, 1);
    expect(result.current[0].to.x).toBeCloseTo(194.02, 1);
    expect(result.current[0].to.y).toBeCloseTo(47.71, 1);
  });

  it("meets a tapped attacker's turned edge, not its portrait box", () => {
    const attacker = document.createElement("div");
    attacker.dataset.objectId = "1";
    Object.defineProperty(attacker, "offsetWidth", { configurable: true, value: 60 });
    Object.defineProperty(attacker, "offsetHeight", { configurable: true, value: 84 });
    // Tapped 90°: screen bounds 84×60 about the card's centre (52, 50).
    attacker.getBoundingClientRect = () => new DOMRect(10, 20, 84, 60);
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "2";
    defenderHud.getBoundingClientRect = () => new DOMRect(200, 40, 40, 20);
    document.body.append(attacker, defenderHud);
    attacker.style.transform = "matrix(0, 1, -1, 0, 0, 0)";

    const arrows: AttackerArrow[] = [{
      attackerId: 1,
      target: { kind: "player", playerId: 2 },
      isAtMe: true,
    }];
    const { result } = renderHook(() => useAttackerArrowPositions(arrows));
    act(() => flushFrames(6));

    const [{ from }] = result.current;
    // The card's turned half-height (42 px), not its portrait half-width (30),
    // plus the endpoint gap: the head meets the visible edge.
    expect(from.x).toBeCloseTo(52 + 42 + 6, 1);
    expect(from.y).toBeCloseTo(50, 1);
  });

  it("follows a layout mutation after the loop has settled", async () => {
    const attacker = document.createElement("div");
    attacker.dataset.objectId = "1";
    const defenderHud = document.createElement("div");
    defenderHud.dataset.playerHud = "2";
    document.body.append(attacker, defenderHud);

    let attackerLeft = 10;
    attacker.getBoundingClientRect = () => ({
      left: attackerLeft,
      top: 20,
      width: 20,
      height: 30,
      right: attackerLeft + 20,
      bottom: 50,
      x: attackerLeft,
      y: 20,
      toJSON: () => ({}),
    } as DOMRect);
    defenderHud.getBoundingClientRect = () => ({
      left: 100,
      top: 40,
      width: 40,
      height: 20,
      right: 140,
      bottom: 60,
      x: 100,
      y: 40,
      toJSON: () => ({}),
    } as DOMRect);

    const arrows: AttackerArrow[] = [
      { attackerId: 1, target: { kind: "player", playerId: 2 }, isAtMe: false },
    ];

    const { result } = renderHook(() => useAttackerArrowPositions(arrows));

    act(() => flushFrames(11));
    expect(callbacks.size).toBe(0);
    const settled = result.current[0].from.x;

    // The docked log takes width and the board reflows: no resize event, no
    // scroll — only a class change on the board around the cards.
    attackerLeft = 300;
    attacker.classList.add("log-docked");
    await vi.waitFor(() => expect(callbacks.size).toBeGreaterThan(0));

    act(() => flushFrames(2));
    expect(result.current[0].from.x).toBeGreaterThan(settled + 100);
  });
});
