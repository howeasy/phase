import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileHandDrawer } from "../MobileHandDrawer.tsx";
import { useUiStore } from "../../../stores/uiStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory, playerFactory } from "../../../test/factories/gameStateFactory.ts";
import { setGameStoreForTest } from "../../../test/helpers/gameStoreHelpers.ts";
import { dispatchAction } from "../../../game/dispatch.ts";

vi.mock("../../../game/dispatch.ts", () => ({ dispatchAction: vi.fn(async () => undefined) }));
vi.mock("../../../hooks/useCardImage.ts", () => ({ useCardImage: () => ({ src: null }) }));
beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState(useUiStore.getInitialState());
  useUiStore.getState().setMobileHandOpen(true);
  usePreferencesStore.setState({ handSort: "none" });
  const a = gameObjectFactory.creature().withId(7).named("First").inHand().build();
  const b = gameObjectFactory.creature().withId(9).named("Second").inHand().build();
  const player = playerFactory.withId(0).withHand(7, 9).build();
  const gameState = gameStateFactory.withPlayers(player, 1).withObjects(a, b).priority().build();
  setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); usePreferencesStore.setState(usePreferencesStore.getInitialState()); });

describe("drawer reorder parity", () => {
  it("uses a tap to submit the complete engine hand in the chosen order", () => {
    render(<MobileHandDrawer />);
    fireEvent.click(screen.getByRole("button", { name: "Move First later" }));
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "ReorderHand", data: { order: [9, 7] } }, 0);
  });
  it("uses the handle, not the playable-card tap, for the same reorder", () => {
    render(<MobileHandDrawer />);
    const target = document.querySelector('[data-drawer-slot="9"]')!;
    vi.spyOn(document, "elementFromPoint").mockReturnValue(target);
    const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 100 };
    fireEvent.pointerDown(screen.getByRole("button", { name: "Drag First to reorder" }), pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 200 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 200 });
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "ReorderHand", data: { order: [9, 7] } }, 0);
  });
  it("does not reorder an organizer-sorted display", () => {
    usePreferencesStore.setState({ handSort: "name" });
    render(<MobileHandDrawer />);
    expect(screen.queryByRole("button", { name: "Move First later" })).toBeNull();
    expect(dispatchAction).not.toHaveBeenCalled();
  });
});
