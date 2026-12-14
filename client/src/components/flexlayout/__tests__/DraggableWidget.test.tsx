import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useUiStore } from "../../../stores/uiStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { FloatingWidgetHost } from "../FloatingWidgetHost.tsx";
import { DraggableWidget } from "../DraggableWidget.tsx";
import { composeWidgetLayout } from "../composeWidgetLayout.ts";
import { resizeWidgetRect, type WidgetCorner } from "../widgetGestureGeometry.ts";

const initialEditMode = useUiStore.getState().flexEditMode;
const initialLayout = usePreferencesStore.getState().flexLayout;
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  useUiStore.setState({ flexEditMode: initialEditMode });
  usePreferencesStore.setState({ flexLayout: initialLayout });
});

it("leaves the hand fixed in edit mode without a drag affordance or resize grip", () => {
  useUiStore.setState({ flexEditMode: true });
  vi.stubEnv("VITE_LAYOUT_FREE_RESIZE", "1");
  render(<FloatingWidgetHost style={{}}>
    <DraggableWidget id="hand" flexZone="playerHandRow">Hand content</DraggableWidget>
    <DraggableWidget id="actionRail" flexZone="actionRail">Rail content</DraggableWidget>
  </FloatingWidgetHost>);
  const hand = screen.getByText("Hand content");
  const rail = screen.getByText("Rail content");
  expect(hand.classList.contains("cursor-grab")).toBe(false);
  expect(hand.style.touchAction).not.toBe("none");
  expect(rail.classList.contains("cursor-grab")).toBe(true);
  expect(hand.querySelector("[data-widget-gesture]")).toBeNull();
  expect(rail.querySelector('[data-widget-gesture="nw"]')).not.toBeNull();
});

it("ports a detached box outside the clipped dock and preserves an offscreen pivot", () => {
  render(
    <FloatingWidgetHost style={{}}>
      <div className="overflow-hidden contain-paint" data-testid="dock">
        <DraggableWidget id="actionRail" flexZone="actionRail">Rail content</DraggableWidget>
      </div>
    </FloatingWidgetHost>,
  );
  const dock = screen.getByTestId("dock");
  expect(dock.contains(screen.getByText("Rail content"))).toBe(true);
  act(() => usePreferencesStore.getState().setWidgetOverride("actionRail", {
    placement: { kind: "floating", anchor: { x: -0.1, y: 1.1 }, pivot: { x: 1, y: 0.5 } },
    width: 200, height: 100,
  }));
  const floating = screen.getByText("Rail content");
  expect(dock.contains(floating)).toBe(false);
  expect(floating.parentElement).toHaveAttribute("data-floating-widget-host");
  expect(Number.parseFloat(floating.style.left)).toBeCloseTo(-window.innerWidth / 10 - 200);
  expect(Number.parseFloat(floating.style.top)).toBeCloseTo(window.innerHeight * 1.1 - 50);
  act(() => usePreferencesStore.getState().setFlexWidgetOffset("actionRail", { dx: 5, dy: -10 }));
  expect(dock.contains(screen.getByText("Rail content"))).toBe(true);
});

it.each([
  ["nw", 142, 110, 40, 36], ["ne", 32, 110, 260, 36],
  ["sw", 142, 56, 40, 170], ["se", 32, 56, 260, 170],
] as const)("resizes %s independently and holds its opposite corner", (corner: WidgetCorner, x, y, width, height) => {
  expect(resizeWidgetRect({ x: 32, y: 56, width: 150, height: 90 }, corner, 110, 80, { width: 40, height: 36 }))
    .toEqual({ x, y, width, height });
});

it.each(["move", "nw"] as const)("tracks a %s gesture without saving until its own pointer releases", (gesture) => {
  vi.stubEnv("VITE_LAYOUT_FREE_RESIZE", "1");
  useUiStore.setState({ flexEditMode: true });
  render(
    <FloatingWidgetHost style={{}}>
      <DraggableWidget id="actionRail" flexZone="actionRail">Rail content</DraggableWidget>
    </FloatingWidgetHost>,
  );
  const docked = screen.getByText("Rail content");
  vi.spyOn(docked, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 160, 250, 180));
  const grip = screen.getByRole("button", { name: gesture === "move" ? "Move Action rail freely" : "Resize Action rail (nw)" });
  const save = vi.fn();
  const off = usePreferencesStore.subscribe(save);
  try {
    fireEvent.pointerDown(grip, { pointerId: 17, clientX: 120, clientY: 160, button: 0 });
    expect(screen.getByText("Rail content")).toHaveAttribute("data-widget-floating");
    fireEvent.pointerMove(window, { pointerId: 17, clientX: -30, clientY: 120, buttons: 1 });
    fireEvent.pointerUp(window, { pointerId: 18, clientX: 150, clientY: 220 });
    expect(save).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { pointerId: 17, clientX: -60, clientY: 210 });
    expect(save).toHaveBeenCalledTimes(1);
    const saved = usePreferencesStore.getState().flexLayout.overrides.actionRail;
    const result = composeWidgetLayout(undefined, saved, { width: 0, height: 0 },
      { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
    expect(result.x).toBeCloseTo(-60);
    expect(result.y).toBeCloseTo(210);
    expect(result.width).toBe(gesture === "move" ? 250 : 430);
    expect(result.height).toBe(gesture === "move" ? 180 : 130);
    fireEvent.click(screen.getByRole("button", { name: "Dock Action rail" }));
    expect(screen.getByText("Rail content")).not.toHaveAttribute("data-widget-floating");
    expect(usePreferencesStore.getState().flexLayout.overrides.actionRail).toMatchObject({ placement: { kind: "docked" } });
  } finally {
    off();
  }
});

it("gates corner grips outside edit mode and without the opt-in, and cancellation does not detach", () => {
  vi.stubEnv("VITE_LAYOUT_FREE_RESIZE", "");
  render(
    <FloatingWidgetHost style={{}}>
      <DraggableWidget id="actionRail" flexZone="actionRail">Rail content</DraggableWidget>
    </FloatingWidgetHost>,
  );
  expect(screen.queryByRole("button", { name: "Move Action rail freely" })).toBeNull();
  act(() => useUiStore.setState({ flexEditMode: true }));
  expect(screen.queryByRole("button", { name: "Resize Action rail (nw)" })).toBeNull();
  const docked = screen.getByText("Rail content");
  vi.spyOn(docked, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 160, 250, 180));
  fireEvent.pointerDown(screen.getByRole("button", { name: "Move Action rail freely" }), { pointerId: 1, button: 0 });
  expect(screen.getByText("Rail content")).toHaveAttribute("data-widget-floating");
  fireEvent.pointerCancel(window, { pointerId: 1 });
  expect(screen.getByText("Rail content")).not.toHaveAttribute("data-widget-floating");
  expect(usePreferencesStore.getState().flexLayout.overrides.actionRail).toBeUndefined();
});
