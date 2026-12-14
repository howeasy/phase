import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useUiStore } from "../../../stores/uiStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { FloatingWidgetHost } from "../FloatingWidgetHost.tsx";
import { DraggableWidget } from "../DraggableWidget.tsx";

const initialEditMode = useUiStore.getState().flexEditMode;
const initialLayout = usePreferencesStore.getState().flexLayout;
afterEach(() => {
  cleanup();
  useUiStore.setState({ flexEditMode: initialEditMode });
  usePreferencesStore.setState({ flexLayout: initialLayout });
});

it("leaves the hand fixed in edit mode without a drag affordance or resize grip", () => {
  useUiStore.setState({ flexEditMode: true });
  render(<>
    <DraggableWidget id="hand" flexZone="playerHandRow">Hand content</DraggableWidget>
    <DraggableWidget id="actionRail" flexZone="actionRail">Rail content</DraggableWidget>
  </>);
  const hand = screen.getByText("Hand content");
  const rail = screen.getByText("Rail content");
  expect(hand.classList.contains("cursor-grab")).toBe(false);
  expect(hand.style.touchAction).not.toBe("none");
  expect(rail.classList.contains("cursor-grab")).toBe(true);
  expect(screen.getByRole("slider", { name: "Resize" }).parentElement).toBe(rail);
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
