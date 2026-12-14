import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useUiStore } from "../../../stores/uiStore.ts";
import { DraggableWidget } from "../DraggableWidget.tsx";

const initialEditMode = useUiStore.getState().flexEditMode;
afterEach(() => {
  cleanup();
  useUiStore.setState({ flexEditMode: initialEditMode });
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
