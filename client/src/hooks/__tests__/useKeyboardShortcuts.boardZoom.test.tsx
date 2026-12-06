import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useKeyboardShortcuts } from "../useKeyboardShortcuts";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { useUiStore } from "../../stores/uiStore";

function Harness() {
  useKeyboardShortcuts();
  return null;
}

const initial = usePreferencesStore.getState();
afterEach(() => {
  cleanup();
  act(() => {
    usePreferencesStore.setState(initial, true);
    useUiStore.setState({ helpSheetOpen: false });
  });
});

function press(init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(event); });
  return event;
}

const zoom = () => usePreferencesStore.getState().boardZoomBySeat["0"] ?? 1;

describe("board zoom keys", () => {
  it("+ and - step the zoom and 0 resets it, preventing the default", () => {
    render(<Harness />);
    expect(press({ key: "+" }).defaultPrevented).toBe(true);
    expect(zoom()).toBe(1.1);
    press({ key: "-" });
    press({ key: "-" });
    expect(zoom()).toBe(0.9);
    press({ key: "0" });
    expect(zoom()).toBe(1);
  });

  it("leaves Ctrl/Cmd/Alt chords to the browser (page zoom)", () => {
    render(<Harness />);
    expect(press({ key: "=", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press({ key: "-", metaKey: true }).defaultPrevented).toBe(false);
    expect(press({ key: "0", altKey: true }).defaultPrevented).toBe(false);
    expect(zoom()).toBe(1);
  });

  it("does nothing while typing in an input", () => {
    render(<><Harness /><input data-testid="field" /></>);
    const input = document.querySelector("input")!;
    press({ key: "+" }, input);
    expect(zoom()).toBe(1);
  });

  it("does nothing while the setting is off and does not swallow the key", () => {
    act(() => usePreferencesStore.setState({ boardZoomGestures: false }));
    render(<Harness />);
    expect(press({ key: "+" }).defaultPrevented).toBe(false);
    expect(zoom()).toBe(1);
  });

  it("does nothing behind the help sheet", () => {
    act(() => useUiStore.setState({ helpSheetOpen: true }));
    render(<Harness />);
    press({ key: "+" });
    expect(zoom()).toBe(1);
  });
});
