import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import "../../../i18n";
import { usePreferencesStore } from "../../../stores/preferencesStore";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory";
import { PermanentStatuses } from "../PermanentStatuses";

afterEach(async () => {
  cleanup();
  await act(async () => { usePreferencesStore.getState().setLanguage("en"); });
});

describe("PermanentStatuses", () => {
  it("names goaded, suspected and solved Case state directly from the wire", () => {
    const object = gameObjectFactory.enchantment().onBattlefield().params({
      goaded_by: [0, 2, 4],
      is_suspected: true,
      case_state: { is_solved: true, solve_condition: null },
    }).build();
    render(<PermanentStatuses object={object} />);
    const trigger = screen.getByRole("button", { name: "Statuses" });
    expect(trigger).toHaveTextContent("GoadedSuspectedCase solved");
    fireEvent.click(trigger);
    expect(within(screen.getByRole("dialog")).getByText("Goaded by players 0, 2, 4")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText("Case solved")).toBeVisible();
  });

  it("does not infer suspected, goaded or solved from abilities or card types", () => {
    const object = gameObjectFactory.creature().onBattlefield().params({ keywords: ["Menace"], is_suspected: false, goaded_by: [] }).build();
    const { rerender } = render(<PermanentStatuses object={object} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<PermanentStatuses object={{ ...object, case_state: { is_solved: false, solve_condition: null } }} />);
    expect(screen.getByRole("button", { name: "Statuses" })).toHaveTextContent("Case unsolved");
    expect(screen.queryByText("Case solved")).not.toBeInTheDocument();
  });

  it("keeps additional engine statuses accessible without a wide strip over adjacent seats", () => {
    const object = gameObjectFactory.creature().onBattlefield().tapped().params({
      phase_status: { status: "PhasedOut", cause: "Directly" },
      has_summoning_sickness: true,
      paired_with: 42,
      class_level: 3,
    }).build();
    render(<PermanentStatuses object={object} ringBearer cantBeBlocked />);
    fireEvent.click(screen.getByRole("button", { name: "Statuses" }));
    const list = within(screen.getByRole("dialog"));
    for (const name of ["Phased out", "Ring-bearer", "Can't be blocked", "Paired", "Class level 3"]) expect(list.getByText(name)).toBeVisible();
    for (const shownByTheCard of ["Summoning sickness", "Tapped", "Copy"]) expect(list.queryByText(shownByTheCard)).not.toBeInTheDocument();
  });

  it("hides the Case and Class state of a face-down permanent and keeps its public statuses (CR 708.2)", () => {
    const state = { case_state: { is_solved: true, solve_condition: null }, class_level: 2, goaded_by: [1] };
    const faceUp = gameObjectFactory.creature().onBattlefield().params(state).build();
    const { rerender } = render(<PermanentStatuses object={faceUp} />);
    // Precondition: face up, the same object names all three.
    expect(screen.getByRole("button", { name: "Statuses" })).toHaveTextContent("GoadedCase solvedClass level 2");
    rerender(<PermanentStatuses object={{ ...faceUp, face_down: true }} />);
    expect(screen.getByRole("button", { name: "Statuses" })).toHaveTextContent("Goaded");
    expect(screen.getByRole("button", { name: "Statuses" })).not.toHaveTextContent("Case");
    expect(screen.getByRole("button", { name: "Statuses" })).not.toHaveTextContent("Class");
  });

  it("updates status names when the locale changes without changing engine data", async () => {
    const object = gameObjectFactory.creature().onBattlefield().params({ is_suspected: true, goaded_by: [3] }).build();
    render(<PermanentStatuses object={object} />);
    expect(screen.getByRole("button", { name: "Statuses" })).toHaveTextContent("Suspected");
    await act(async () => { usePreferencesStore.getState().setLanguage("de"); });
    expect(await screen.findByRole("button", { name: "Status" })).toHaveTextContent("AngestacheltVerdächtigt");
    expect(screen.queryByText("Suspected")).not.toBeInTheDocument();
  });
});
