import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useGameStore } from "../../../stores/gameStore.ts";
import { defaultFlexLayout, usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { snapshotShortcutEnvironment } from "../../../test/helpers/shortcutBoundaryHarness.tsx";
import { DialogWidgetContext } from "../../flexlayout/dialogWidgetContext.ts";
import { DialogHost } from "../DialogHost.tsx";
import { DialogShell } from "../DialogShell.tsx";

const id = "dialog:modeChoice";
const resume = "Pending decision / Resume";
const floating = { placement: { kind: "floating", pivot: { x: 0, y: 0 }, anchor: { x: 0.6, y: 0.3 } }, width: 300, height: 200 } as const;
const answer = vi.fn();
let restore: () => void;
let left: number;
beforeEach(() => {
  restore = snapshotShortcutEnvironment();
  answer.mockClear();
  left = 100;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(left, 40, 300, 200));
  useUiStore.setState({ flexEditMode: false, pendingAbilityChoice: null, enchantmentsDialogPlayer: null });
  useGameStore.setState({
    gameState: { active_player: 0, turn_decision_controller: 0, derived: { waiting_for_identity: "first" } } as never,
    waitingFor: { type: "ModeChoice", data: { player: 0 } } as never,
  });
  usePreferencesStore.getState().setWidgetOverride(id, floating);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  restore();
});

function mount() {
  render(<DialogHost layoutWidgets>
    <DialogShell title="Select modes" onClose={answer}><input aria-label="Draft" /></DialogShell>
  </DialogHost>);
  return document.querySelector<HTMLElement>(`[data-widget-id="${id}"]`)!;
}

it("reveals a hidden decision outside the placement without closing, remounting or saving", () => {
  usePreferencesStore.getState().setWidgetOverride(id, { visibility: "hidden" });
  const surface = mount();
  const input = screen.getByLabelText("Draft");
  fireEvent.change(input, { target: { value: "second" } });
  expect(surface).not.toBeVisible();
  const control = screen.getByRole("button", { name: resume });
  expect(surface).not.toContainElement(control);
  fireEvent.click(control);
  expect(surface).not.toHaveAttribute("data-widget-floating");
  expect(input).toBeInTheDocument();
  expect(input).toHaveValue("second");
  expect(answer).not.toHaveBeenCalled();
  expect(usePreferencesStore.getState().flexLayout.overrides[id]?.visibility).toBe("hidden");
  act(() => useGameStore.setState({ gameState: { active_player: 0, turn_decision_controller: 0,
    derived: { waiting_for_identity: "next" } } as never }));
  expect(surface).toHaveAttribute("data-widget-floating");
  expect(surface).not.toBeVisible();
});

it.each(["resize", "orientationchange"])("recovers only a newly unreachable decision on %s", async (type) => {
  const surface = mount();
  const panel = screen.getByRole("dialog");
  const measured = vi.spyOn(panel, "getBoundingClientRect").mockImplementation(() => new DOMRect(left, 40, 300, 200));
  left = -200;
  fireEvent(window, new Event(type));
  await waitFor(() => expect(measured).toHaveBeenCalled());
  expect(surface).toHaveAttribute("data-widget-floating");
  left = -350;
  fireEvent(window, new Event(type));
  await waitFor(() => expect(surface).not.toHaveAttribute("data-widget-floating"));
  expect(usePreferencesStore.getState().flexLayout.overrides[id]).toEqual(floating);
  expect(answer).not.toHaveBeenCalled();
});

it("applies temporary recovery on a stranding preset, not a deliberate offscreen drag", () => {
  const surface = mount();
  const preferences = usePreferencesStore.getState();
  left = -350;
  act(() => preferences.setWidgetOverride(id, { ...floating, width: 280 }));
  expect(surface).toHaveAttribute("data-widget-floating");
  left = 100;
  act(() => preferences.setWidgetOverride(id, floating));
  left = -350;
  act(() => preferences.applyFlexPreset({ ...defaultFlexLayout(), activePreset: "layout2", overrides: { [id]: floating } }));
  expect(surface).not.toHaveAttribute("data-widget-floating");
  expect(usePreferencesStore.getState().flexLayout.activePreset).toBe("layout2");
  expect(answer).not.toHaveBeenCalled();
});

it("does not reopen a deliberate peek on resize, preset, same prompt refresh or Escape", () => {
  mount();
  fireEvent.click(screen.getByLabelText("Move dialog out of the way"));
  left = -350;
  fireEvent.resize(window);
  act(() => usePreferencesStore.getState().applyFlexPreset(defaultFlexLayout()));
  act(() => useGameStore.setState({ waitingFor: { type: "ModeChoice", data: { player: 0 } } as never }));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByLabelText("Restore dialog")).toBeInTheDocument();
  expect(answer).not.toHaveBeenCalled();
});

it.each(["window", "Restore"])("keeps the chooser's placement and %s Escape distinct from the payment below it", (source) => {
  useGameStore.setState({ waitingFor: { type: "ManaPayment", data: { player: 0 } } as never });
  useUiStore.setState({ pendingAbilityChoice: { objectId: 12, actions: [] } });
  const cancel = vi.fn();
  usePreferencesStore.getState().setWidgetOverride("dialog:ability", floating);
  render(<DialogHost layoutWidgets>
    <DialogWidgetContext.Provider value="dialog:ability">
      <DialogShell title="Ability" trapFocus onClose={cancel}>Choose</DialogShell>
    </DialogWidgetContext.Provider>
    <DialogShell title="Payment" onClose={answer}>Pay</DialogShell>
  </DialogHost>);
  expect(screen.getByText("Pay").closest("[data-widget-id]")).toHaveAttribute("data-widget-id", "dialog:manaPayment");
  expect(screen.getByText("Choose").closest("[data-widget-floating]")).toHaveAttribute("data-widget-id", "dialog:ability");
  if (source === "Restore") {
    // The live Resume control becomes Restore when the chooser slides away.
    expect(screen.getByLabelText(resume)).toBeInTheDocument();
    const chooser = screen.getByRole("dialog", { name: "Ability" });
    fireEvent.click(within(chooser).getByLabelText("Move dialog out of the way"));
    const restoreTab = screen.getByLabelText("Restore dialog");
    restoreTab.focus();
    fireEvent.keyDown(restoreTab, { key: "Escape" });
  } else {
    fireEvent.keyDown(window, { key: "Escape" });
  }
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(answer).not.toHaveBeenCalled();
});
