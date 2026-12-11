import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Keyword } from "../../../adapter/types";
import { LONG_PRESS_DELAY_MS } from "../../../hooks/useLongPress";
import { usePreferencesStore } from "../../../stores/preferencesStore";
import { KeywordStrip } from "../KeywordStrip";

describe("KeywordStrip", () => {
  afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    await act(async () => {
      usePreferencesStore.getState().setLanguage("en");
    });
  });

  it("re-renders translated keyword details on a language change with unchanged props", async () => {
    const keywords: Keyword[] = [
      { Splice: { subtype: "Arcane", cost: { type: "Cost", shards: ["Blue"], generic: 1 } } },
      { Foretell: { type: "SelfManaCost" } },
      // Ronom Hulk: "Protection from snow" (typed protection quality, #11479).
      { Protection: { Filter: {
        type: "Typed",
        type_filters: [],
        controller: null,
        properties: [{ type: "HasSupertype", value: "Snow" }],
      } } },
    ];
    const baseKeywords: Keyword[] = [];
    const props = { keywords, baseKeywords, badgeSize: "24px" };

    const { rerender } = render(<KeywordStrip {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Keywords" }));
    expect(within(screen.getByRole("dialog")).getByText("Splice onto Arcane {1}{U}")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText("Foretell its mana cost")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText("Protection from snow")).toBeVisible();

    await act(async () => {
      usePreferencesStore.getState().setLanguage("de");
    });
    rerender(<KeywordStrip {...props} />);

    expect(within(screen.getByRole("dialog")).getByText("Splice auf Arcane {1}{U}")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText("Foretell seine Manakosten")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText("Protection vor snow")).toBeVisible();
    expect(screen.queryByText("Splice onto Arcane {1}{U}")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("preserves engine order and exposes every overflow name on hover and tap", () => {
    render(<KeywordStrip keywords={["Reach", "Flying", "Haste", "Lifelink", "Vigilance"]} baseKeywords={["Flying"]} badgeSize="11px" />);
    const trigger = screen.getByRole("button", { name: "Keywords" });
    expect(trigger.querySelectorAll("[data-keyword-icon]")).toHaveLength(2);
    expect([...trigger.querySelectorAll("[data-keyword-icon]")].map((node) => node.getAttribute("data-keyword-icon"))).toEqual(["Reach", "Flying"]);
    expect(within(trigger).getByText("+3")).toBeInTheDocument();
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    const tooltip = screen.getByRole("tooltip");
    for (const name of ["Reach", "Flying", "Haste", "Lifelink", "Vigilance"]) expect(within(tooltip).getByText(name)).toBeVisible();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.pointerDown(trigger, { pointerType: "touch", isPrimary: true, button: 0, pointerId: 1 });
    fireEvent.pointerUp(trigger, { pointerType: "touch", pointerId: 1 });
    fireEvent.click(trigger);
    expect(within(screen.getByRole("dialog")).getByText("Vigilance")).toBeVisible();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("uses circles for printed instances and diamonds for distinct granted parameters", () => {
    const printed = { Ward: { type: "Mana", data: { type: "Cost", shards: [], generic: 2 } } };
    const granted = { Ward: { type: "Mana", data: { type: "Cost", shards: [], generic: 3 } } };
    render(<KeywordStrip keywords={[printed, granted, "Flying"]} baseKeywords={[printed]} badgeSize="24px" />);
    const trigger = screen.getByRole("button", { name: "Keywords" });
    expect([...trigger.querySelectorAll("[data-marker-shape]")].map((node) => node.getAttribute("data-marker-shape"))).toEqual(["circle", "diamond", "diamond"]);
    expect(within(trigger).queryByText(/^\+/)).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const rows = within(screen.getByRole("dialog")).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Ward {2}Printed");
    expect(rows[1]).toHaveTextContent("Ward {3}Granted");
  });

  it("names the granting source of a granted keyword, and only for granted ones", () => {
    const sources = new Map([["Flying", "Akroma's Memorial"], ["Haste", "Akroma's Memorial"]]);
    render(<KeywordStrip keywords={["Flying", "Haste"]} baseKeywords={["Flying"]} sourceByKeyword={sources} badgeSize="24px" />);
    fireEvent.click(screen.getByRole("button", { name: "Keywords" }));
    const rows = within(screen.getByRole("dialog")).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("FlyingPrinted");
    expect(rows[0]).not.toHaveTextContent("Akroma");
    expect(rows[1]).toHaveTextContent("HasteGranted(from Akroma's Memorial)");
  });

  it("leaves game shortcuts working while the trigger is focused, and keeps activation keys to itself", () => {
    const onKey = vi.fn();
    render(<div onKeyDown={onKey}><KeywordStrip keywords={["Flying"]} baseKeywords={[]} badgeSize="16px" /></div>);
    const trigger = screen.getByRole("button", { name: "Keywords" });
    fireEvent.keyDown(trigger, { key: "f" });
    expect(onKey).toHaveBeenCalledOnce();
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onKey).toHaveBeenCalledOnce();
  });

  it("pins the named list on long press without activating the card or closing on release", () => {
    vi.useFakeTimers();
    const selectCard = vi.fn();
    const holdCard = vi.fn();
    render(<div onClick={selectCard} onPointerDown={holdCard}><KeywordStrip keywords={["Flying"]} baseKeywords={[]} badgeSize="16px" /></div>);
    const trigger = screen.getByRole("button", { name: "Keywords" });
    fireEvent.pointerDown(trigger, { pointerType: "touch", isPrimary: true, button: 0, pointerId: 7, clientX: 5, clientY: 5 });
    act(() => { vi.advanceTimersByTime(LONG_PRESS_DELAY_MS); });
    expect(within(screen.getByRole("dialog")).getByText("Flying")).toBeVisible();
    fireEvent.pointerUp(trigger, { pointerType: "touch", pointerId: 7 });
    fireEvent.pointerLeave(trigger, { pointerType: "touch", pointerId: 7 });
    fireEvent.click(trigger);
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(selectCard).not.toHaveBeenCalled();
    expect(holdCard).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancels a hold when the finger scrolls, and does not leak a portal after unmount", () => {
    vi.useFakeTimers();
    const { unmount } = render(<KeywordStrip keywords={["Flying"]} baseKeywords={[]} badgeSize="16px" />);
    const trigger = screen.getByRole("button", { name: "Keywords" });
    fireEvent.pointerDown(trigger, { pointerType: "touch", isPrimary: true, button: 0, pointerId: 7, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(trigger, { pointerType: "touch", pointerId: 7, clientX: 30, clientY: 5 });
    act(() => { vi.advanceTimersByTime(LONG_PRESS_DELAY_MS); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeVisible();
    unmount();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("focuses a keyboard-pinned list and keeps it open when its text is touched", () => {
    render(<KeywordStrip keywords={["Flying", "Reach", "Trample", "Haste"]} baseKeywords={[]} badgeSize="16px" />);
    const trigger = screen.getByRole("button", { name: "Keywords" });
    expect(within(trigger).getByText("+2")).toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(trigger);
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveFocus();
    fireEvent.blur(trigger, { relatedTarget: null });
    fireEvent.pointerDown(within(panel).getByText("Flying"));
    expect(panel).toBeVisible();
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("does not consume the game's Escape while the list is only mouse-hovered", () => {
    const escape = vi.fn();
    window.addEventListener("keydown", escape);
    try {
      render(<KeywordStrip keywords={["Flying"]} baseKeywords={[]} badgeSize="16px" />);
      fireEvent.pointerEnter(screen.getByRole("button", { name: "Keywords" }), { pointerType: "mouse" });
      expect(screen.getByRole("tooltip")).toBeVisible();
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(escape).toHaveBeenCalledOnce();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    } finally {
      window.removeEventListener("keydown", escape);
    }
  });
});
