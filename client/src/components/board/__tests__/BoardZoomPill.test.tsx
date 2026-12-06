import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { usePreferencesStore } from "../../../stores/preferencesStore";
import { BoardZoomPill } from "../BoardZoomPill";

const initial = usePreferencesStore.getState();
afterEach(() => {
  cleanup();
  act(() => usePreferencesStore.setState(initial, true));
});

describe("BoardZoomPill", () => {
  it("is absent at 100%", () => {
    render(<BoardZoomPill />);
    expect(screen.queryByTestId("board-zoom-pill")).toBeNull();
  });

  it("shows the level while zoomed and resets on click or tap", () => {
    act(() => usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.25 } }));
    render(<BoardZoomPill />);
    const pill = screen.getByTestId("board-zoom-pill");
    expect(pill.textContent).toBe("Card size 125%");
    expect(pill.className).toContain("min-h-11");
    fireEvent.click(pill);
    expect(usePreferencesStore.getState().boardZoomBySeat["0"]).toBe(1);
    // The reset itself is confirmed with a brief 100% flash, then the pill leaves.
    expect(screen.getByTestId("board-zoom-pill").textContent).toBe("Card size 100%");
  });

  it("flashes after a change back to 100% and then leaves", () => {
    act(() => usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.25 } }));
    render(<BoardZoomPill />);
    act(() => usePreferencesStore.getState().setBoardZoom(0, 1));
    expect(screen.getByTestId("board-zoom-pill").textContent).toBe("Card size 100%");
  });

  it("is hidden while the setting is off", () => {
    act(() => usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.25 }, boardZoomGestures: false }));
    render(<BoardZoomPill />);
    expect(screen.queryByTestId("board-zoom-pill")).toBeNull();
  });

  it("animates only when motion is allowed", () => {
    act(() => usePreferencesStore.setState({ boardZoomBySeat: { "0": 1.25 } }));
    render(<BoardZoomPill />);
    const classes = screen.getByTestId("board-zoom-pill").className;
    expect(classes).toContain("motion-safe:transition-opacity");
    expect(classes).not.toMatch(/(^|\s)transition/);
  });
});
