import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMultiplayerStore } from "../../stores/multiplayerStore";
import { useGameStore } from "../../stores/gameStore";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { useUiStore } from "../../stores/uiStore";
import { applyBoardZoomKey, readBoardZoom, resetBoardZoom, useBoardZoomGestures } from "../useBoardZoom";

function Surface({ enabled = true }: { enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useBoardZoomGestures(ref, enabled);
  return (
    <div ref={ref} data-testid="surface">
      <button type="button" data-testid="card" onClick={() => { clicks += 1; }}>card</button>
    </div>
  );
}
let clicks = 0;

const initialPrefs = usePreferencesStore.getState();
const initialUi = useUiStore.getState();
// happy-dom's WheelEvent drops the modifier and delta init fields, so pin them explicitly.
const wheel = (init: WheelEventInit) => {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  Object.defineProperties(event, {
    deltaY: { value: init.deltaY ?? 0 },
    deltaMode: { value: init.deltaMode ?? 0 },
    ctrlKey: { value: init.ctrlKey ?? false },
    metaKey: { value: init.metaKey ?? false },
  });
  return event;
};

function touch(el: Element, type: string, id: number, x: number, y: number) {
  fireEvent(el, new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", clientX: x, clientY: y,
  }));
}

beforeEach(() => {
  clicks = 0;
  act(() => {
    usePreferencesStore.setState({ boardZoomBySeat: {}, boardZoomGestures: true });
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false });
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    usePreferencesStore.setState(initialPrefs, true);
    useUiStore.setState(initialUi, true);
    useGameStore.setState({ gameMode: null });
  });
});

describe("board zoom: wheel", () => {
  it("Ctrl+wheel zooms, is prevented (no browser page zoom), and persists", () => {
    const { getByTestId } = render(<Surface />);
    const event = wheel({ deltaY: -120, ctrlKey: true });
    act(() => { getByTestId("surface").dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(readBoardZoom(0)).toBeGreaterThan(1);
    expect(usePreferencesStore.getState().boardZoomBySeat["0"]).toBe(readBoardZoom(0));
  });

  it("Cmd+wheel works too", () => {
    const { getByTestId } = render(<Surface />);
    act(() => { getByTestId("surface").dispatchEvent(wheel({ deltaY: 120, metaKey: true })); });
    expect(readBoardZoom(0)).toBeLessThan(1);
  });

  it("a plain wheel neither zooms nor is prevented, so scrolling is untouched", () => {
    const { getByTestId } = render(<Surface />);
    const event = wheel({ deltaY: -120 });
    act(() => { getByTestId("surface").dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(readBoardZoom(0)).toBe(1);
  });

  it("clamps at both ends", () => {
    const { getByTestId } = render(<Surface />);
    act(() => { getByTestId("surface").dispatchEvent(wheel({ deltaY: -100000, ctrlKey: true })); });
    expect(readBoardZoom(0)).toBe(1.5);
    act(() => { getByTestId("surface").dispatchEvent(wheel({ deltaY: 100000, ctrlKey: true })); });
    expect(readBoardZoom(0)).toBe(0.6);
  });

  it("does nothing while the setting is off", () => {
    const { getByTestId } = render(<Surface enabled={false} />);
    const event = wheel({ deltaY: -120, ctrlKey: true });
    act(() => { getByTestId("surface").dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(readBoardZoom(0)).toBe(1);
  });

  it("is stored per seat: the local seat changes, other seats keep their own value", () => {
    act(() => {
      useGameStore.setState({ gameMode: "p2p-join" });
      useMultiplayerStore.setState({ activePlayerId: 2, isSpectator: false });
      usePreferencesStore.setState({ boardZoomBySeat: { "0": 0.8, "1": 1.3 } });
    });
    const { getByTestId } = render(<Surface />);
    act(() => { getByTestId("surface").dispatchEvent(wheel({ deltaY: -120, ctrlKey: true })); });
    const zooms = usePreferencesStore.getState().boardZoomBySeat;
    expect(zooms["0"]).toBe(0.8);
    expect(zooms["1"]).toBe(1.3);
    expect(zooms["2"]).toBeGreaterThan(1);
  });
});

describe("board zoom: pinch", () => {
  it("two touch pointers moving apart zoom in; moving together zoom out", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 100, 100);
    touch(s, "pointerdown", 2, 200, 100);
    touch(s, "pointermove", 2, 250, 100);
    expect(readBoardZoom(0)).toBe(1.5);
    touch(s, "pointermove", 2, 150, 100);
    expect(readBoardZoom(0)).toBe(0.6);
    touch(s, "pointerup", 2, 150, 100);
    touch(s, "pointerup", 1, 100, 100);
  });

  it("scales from the zoom at pinch start, not from 1", () => {
    act(() => usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.2 } }));
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    touch(s, "pointermove", 2, 110, 0);
    expect(readBoardZoom(0)).toBe(1.32);
  });

  it("one finger never changes the zoom and never blocks a tap", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 100, 100);
    touch(s, "pointermove", 1, 300, 300);
    touch(s, "pointerup", 1, 300, 300);
    fireEvent.click(getByTestId("card"));
    expect(readBoardZoom(0)).toBe(1);
    expect(clicks).toBe(1);
  });

  it("mouse pointers never pinch", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    for (const id of [1, 2]) {
      fireEvent(s, new PointerEvent("pointerdown", { bubbles: true, pointerId: id, pointerType: "mouse", clientX: id * 100 }));
    }
    fireEvent(s, new PointerEvent("pointermove", { bubbles: true, pointerId: 2, pointerType: "mouse", clientX: 400 }));
    expect(readBoardZoom(0)).toBe(1);
  });

  it("does not start while a card drag is live", () => {
    act(() => useUiStore.setState({ isDragging: true }));
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    touch(s, "pointermove", 2, 300, 0);
    expect(readBoardZoom(0)).toBe(1);
  });

  it("claims the second finger so a card underneath never sees it", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    let reached = 0;
    getByTestId("card").addEventListener("pointerdown", () => { reached += 1; });
    touch(getByTestId("card"), "pointerdown", 1, 0, 0);
    touch(getByTestId("card"), "pointerdown", 2, 100, 0);
    expect(reached).toBe(1);
    touch(s, "pointerup", 2, 100, 0);
    touch(s, "pointerup", 1, 0, 0);
  });

  it("swallows the click of the released fingers right after a pinch", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    touch(s, "pointermove", 2, 150, 0);
    touch(s, "pointerup", 2, 150, 0);
    touch(s, "pointerup", 1, 0, 0);
    fireEvent.click(getByTestId("card"));
    expect(clicks).toBe(0);
  });

  it("cancels the first finger's interaction when the pinch starts (no long-press inspect)", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    const card = getByTestId("card");
    const cancelled: number[] = [];
    card.addEventListener("pointercancel", (event) => cancelled.push((event as PointerEvent).pointerId));
    touch(card, "pointerdown", 1, 0, 0);
    expect(cancelled).toEqual([]);
    touch(s, "pointerdown", 2, 100, 0);
    expect(cancelled).toEqual([1]);
    touch(s, "pointermove", 2, 150, 0);
    expect(readBoardZoom(0)).toBe(1.5);
  });

  it("keeps swallowing clicks until the last finger is up, even when it lifts late", () => {
    vi.useFakeTimers();
    try {
      const { getByTestId } = render(<Surface />);
      const s = getByTestId("surface");
      touch(s, "pointerdown", 1, 0, 0);
      touch(s, "pointerdown", 2, 100, 0);
      touch(s, "pointerup", 2, 100, 0);
      vi.advanceTimersByTime(600);
      fireEvent.click(getByTestId("card"));
      expect(clicks).toBe(0);
      touch(s, "pointerup", 1, 0, 0);
      fireEvent.click(getByTestId("card"));
      expect(clicks).toBe(0);
      vi.advanceTimersByTime(400);
      fireEvent.click(getByTestId("card"));
      expect(clicks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the gesture when a finger lifts outside the battlefield, so clicks come back", () => {
    vi.useFakeTimers();
    try {
      const { getByTestId } = render(<Surface />);
      const s = getByTestId("surface");
      touch(s, "pointerdown", 1, 0, 0);
      touch(s, "pointerdown", 2, 100, 0);
      touch(document.body, "pointerup", 1, 0, 500);
      touch(document.body, "pointerup", 2, 100, 500);
      vi.advanceTimersByTime(400);
      fireEvent.click(getByTestId("card"));
      expect(clicks).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers an abandoned gesture on the next primary touch", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    // Both end events are lost; a fresh primary finger must not inherit the pinch.
    fireEvent(s, new PointerEvent("pointerdown", { bubbles: true, pointerId: 3, pointerType: "touch", isPrimary: true }));
    fireEvent(s, new PointerEvent("pointerup", { bubbles: true, pointerId: 3, pointerType: "touch", isPrimary: true }));
    fireEvent.click(getByTestId("card"));
    expect(clicks).toBe(1);
  });

  it.each([1, 2])("a third finger cannot make the zoom jump when original finger %i lifts", (original) => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    touch(s, "pointerdown", 3, 400, 0);
    touch(s, "pointerup", original, original === 1 ? 0 : 100, 0);
    touch(s, "pointermove", 3, 401, 0);
    expect(readBoardZoom(0)).toBe(1);
  });

  it("drops the pinch when the local seat is reassigned mid-gesture", () => {
    act(() => {
      useGameStore.setState({ gameMode: "p2p-join" });
      useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
      usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.5, "2": 0.6 } });
    });
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    act(() => useMultiplayerStore.setState({ activePlayerId: 2 }));
    touch(s, "pointermove", 2, 80, 0);
    expect(usePreferencesStore.getState().boardZoomBySeat).toEqual({ "0": 1.5, "2": 0.6 });
  });

  it("a cancelled pointer ends the pinch", () => {
    const { getByTestId } = render(<Surface />);
    const s = getByTestId("surface");
    touch(s, "pointerdown", 1, 0, 0);
    touch(s, "pointerdown", 2, 100, 0);
    touch(s, "pointercancel", 2, 100, 0);
    touch(s, "pointermove", 1, 500, 0);
    expect(readBoardZoom(0)).toBe(1);
  });
});

describe("board zoom: keyboard and reset", () => {
  it("+ / - step, 0 resets, and each is parity with wheel and pinch", () => {
    expect(applyBoardZoomKey("+")).toBe(true);
    expect(readBoardZoom(0)).toBe(1.1);
    expect(applyBoardZoomKey("=")).toBe(true);
    expect(readBoardZoom(0)).toBe(1.2);
    expect(applyBoardZoomKey("-")).toBe(true);
    expect(applyBoardZoomKey("-")).toBe(true);
    expect(readBoardZoom(0)).toBe(1);
    applyBoardZoomKey("+");
    expect(applyBoardZoomKey("0")).toBe(true);
    expect(readBoardZoom(0)).toBe(1);
  });

  it("ignores other keys and ignores everything while the setting is off", () => {
    expect(applyBoardZoomKey("a")).toBe(false);
    act(() => usePreferencesStore.setState({ boardZoomGestures: false }));
    expect(applyBoardZoomKey("+")).toBe(false);
    expect(readBoardZoom(0)).toBe(1);
  });

  it("resetBoardZoom returns the local seat to the preset size", () => {
    act(() => usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.4 } }));
    resetBoardZoom();
    expect(readBoardZoom(0)).toBe(1);
  });
});
