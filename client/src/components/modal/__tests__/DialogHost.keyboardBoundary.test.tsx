import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameAction, GameEvent } from "../../../adapter/types.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildPendingCast, gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { DiceRollOverlay } from "../../animation/DiceRollOverlay.tsx";
import { HelpSheet } from "../../help/HelpSheet.tsx";
import { PopoverMenu } from "../../menu/PopoverMenu.tsx";
import { MenuSelect } from "../../ui/MenuSelect.tsx";
import { SpliceOfferModal } from "../SpliceOfferModal.tsx";
import {
  ARMED_AUTO_PASS,
  CANCEL_AUTO_PASS,
  PASS_PRIORITY,
  SET_AUTO_PASS,
  renderWithShortcuts,
  setShortcutGameState,
  snapshotShortcutEnvironment,
} from "../../../test/helpers/shortcutBoundaryHarness.tsx";
import { DialogHost } from "../DialogHost.tsx";
import { DialogShell } from "../DialogShell.tsx";
import { TakebackRequestDialog } from "../../multiplayer/TakebackRequestDialog.tsx";

const dispatchActionMock = vi.hoisted(() => vi.fn<(action: GameAction) => Promise<void>>());
vi.mock("../../../game/dispatch.ts", () => ({ dispatchAction: dispatchActionMock }));

const PEEK = "Move dialog out of the way";
const RESTORE = "Restore dialog";

// Store fixture and mocked dispatch: the real global shortcut hook beside a
// UI-driven dialog in the real DialogHost under Priority, where Space would
// pass priority. The host renders its restore tab outside the peeked dialog.
describe("DialogHost restore tab global activation boundary", () => {
  const storeDispatch = vi.fn<(action: GameAction) => Promise<GameEvent[]>>();
  let restoreEnvironment: () => void;

  beforeEach(() => {
    restoreEnvironment = snapshotShortcutEnvironment();
    dispatchActionMock.mockReset().mockResolvedValue(undefined);
    storeDispatch.mockReset().mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    restoreEnvironment();
    vi.clearAllMocks();
  });

  function mountPeekedDialog(autoPass = false) {
    const gameState = gameStateFactory
      .withPlayers(0, 1)
      .priority(0)
      .build({ auto_pass: autoPass ? ARMED_AUTO_PASS : {} });
    setShortcutGameState(gameState, storeDispatch);
    act(() => useUiStore.setState({ enchantmentsDialogPlayer: 1 }));
    renderWithShortcuts(
      <DialogHost>
        <DialogShell title="Enchantments">
          <p>Dialog body</p>
        </DialogShell>
      </DialogHost>
    );
    fireEvent.click(screen.getByRole("button", { name: PEEK }));
    const restore = screen.getByRole("button", { name: RESTORE });
    expect(screen.getByRole("dialog", { name: "Enchantments" })).not.toContainElement(restore);
    return restore;
  }

  it.each(["{Enter}", " "])("restores the dialog from the focused restore tab on %s", async (key) => {
    const user = userEvent.setup();
    const restore = mountPeekedDialog();
    restore.focus();
    expect(restore).toHaveFocus();

    await user.keyboard(key);

    expect(screen.queryByRole("button", { name: RESTORE })).not.toBeInTheDocument();
    expect(dispatchActionMock).not.toHaveBeenCalled();
    expect(storeDispatch).not.toHaveBeenCalled();
  });

  it("closes Help and its diagnostics without declining the Splice offer behind them", () => {
    const game = gameStateFactory.withPlayers(0, 1).build({
      waiting_for: { type: "SpliceOffer", data: { player: 0, pending_cast: buildPendingCast(), eligible: [42] } },
    });
    setShortcutGameState(game, storeDispatch);
    renderWithShortcuts(<><HelpSheet /><DialogHost layoutWidgets><SpliceOfferModal /></DialogHost></>);
    fireEvent.keyDown(window, { key: "?" });
    fireEvent.click(screen.getByRole("button", { name: "Troubleshooting" }));
    expect(screen.getByRole("dialog", { name: "Troubleshooting" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Troubleshooting" })).toBeNull();
    expect(useUiStore.getState().helpSheetOpen).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUiStore.getState().helpSheetOpen).toBe(false);
    expect(dispatchActionMock).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dispatchActionMock.mock.calls).toEqual([[{ type: "RespondToSpliceOffer", data: { card: null } }]]);
  });

  it.each(["menu", "listbox"] as const)("lets an open %s take window Escape before the prompt", (role) => {
    setShortcutGameState(gameStateFactory.withPlayers(0, 1).priority(0).build(), storeDispatch);
    const answer = vi.fn();
    renderWithShortcuts(
      <DialogShell title="Prompt" onClose={answer}>
        {role === "menu"
          ? <PopoverMenu ariaLabel="Options">{() => <button>Action</button>}</PopoverMenu>
          : <MenuSelect label="Options" items={[{ value: "a", label: "Action" }]} onSelect={vi.fn()} />}
      </DialogShell>,
    );
    const trigger = screen.getByRole("button", { name: "Options" });
    fireEvent.click(trigger);
    expect(screen.getByRole(role)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole(role)).toBeNull();
    expect(trigger).toHaveFocus();
    expect(answer).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(answer).toHaveBeenCalledTimes(1);
  });

  it("skips a live roll only on unclaimed Escape, without also cancelling auto-pass", () => {
    setShortcutGameState(gameStateFactory.withPlayers(0, 1).priority(0).build({ auto_pass: ARMED_AUTO_PASS }), storeDispatch);
    useUiStore.setState({ diceRoll: { kind: "coin", playerId: 0, won: true, context: "ability" }, diceRollStalled: true });
    renderWithShortcuts(<DiceRollOverlay />);
    const claimed = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    claimed.preventDefault();
    fireEvent(window, claimed);
    expect(useUiStore.getState().diceRoll).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUiStore.getState().diceRoll).toBeNull();
    expect(dispatchActionMock).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dispatchActionMock.mock.calls).toEqual([[CANCEL_AUTO_PASS]]);
  });

  it("routes a window Escape to the session only, then resumes the prompt before gameplay", () => {
    const gameState = gameStateFactory.withPlayers(0, 1).priority(0).build({ auto_pass: ARMED_AUTO_PASS });
    setShortcutGameState(gameState, storeDispatch);
    const decline = vi.fn();
    const answer = vi.fn();
    const stack = (open: boolean) => (
      <>
        <TakebackRequestDialog isOpen={open} requesterName="Opponent" isOwnRequest={false}
          onDecline={decline} onApprove={vi.fn()} onCancel={vi.fn()} />
        <DialogShell title="Prompt" onClose={answer}>Answer</DialogShell>
      </>
    );
    const view = renderWithShortcuts(stack(true));
    expect(screen.getByText("Answer").closest("[inert]")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(decline).toHaveBeenCalledTimes(1);
    expect(answer).not.toHaveBeenCalled();
    expect(dispatchActionMock).not.toHaveBeenCalled();
    view.rerender(stack(false));
    expect(screen.getByText("Answer").closest("[inert]")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(answer).toHaveBeenCalledTimes(1);
    expect(dispatchActionMock).not.toHaveBeenCalled();
    view.unmount();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(dispatchActionMock.mock.calls).toEqual([[CANCEL_AUTO_PASS]]);
  });

  it("routes Restore Escape to the dismissible shell only after the session yields", () => {
    setShortcutGameState(gameStateFactory.withPlayers(0, 1).priority(0).build({ auto_pass: ARMED_AUTO_PASS }), storeDispatch);
    useUiStore.setState({ enchantmentsDialogPlayer: 1 });
    const close = vi.fn();
    const decline = vi.fn();
    const stack = (open: boolean) => (
      <>
        <DialogHost>
          <DialogShell title="Enchantments" onClose={close}>Details</DialogShell>
        </DialogHost>
        <TakebackRequestDialog isOpen={open} requesterName="Opponent" isOwnRequest={false}
          onDecline={decline} onApprove={vi.fn()} onCancel={vi.fn()} />
      </>
    );
    const view = renderWithShortcuts(stack(false));
    fireEvent.click(screen.getByRole("button", { name: PEEK }));
    const restore = screen.getByRole("button", { name: RESTORE });
    restore.focus();
    view.rerender(stack(true));
    fireEvent.keyDown(restore, { key: "Escape" });
    expect(decline).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    view.rerender(stack(false));
    restore.focus();
    fireEvent.keyDown(restore, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(dispatchActionMock).not.toHaveBeenCalled();
    expect(storeDispatch).not.toHaveBeenCalled();
  });

  it("leaves Escape on the restore tab to the global auto-pass cancel", () => {
    const restore = mountPeekedDialog(true);

    fireEvent.keyDown(restore, { key: "Escape" });

    expect(dispatchActionMock.mock.calls).toEqual([[CANCEL_AUTO_PASS]]);
  });

  // While the dialog is peeked aside, a key pressed with focus outside it
  // still reaches the game's shortcuts.
  it.each([
    { key: "Enter", action: SET_AUTO_PASS },
    { key: " ", action: PASS_PRIORITY },
  ])("keeps the global $key shortcut for focus outside the dialog", ({ key, action }) => {
    mountPeekedDialog();
    const outside = screen.getByRole("button", { name: "Outside shortcuts" });
    outside.focus();

    fireEvent.keyDown(outside, { key });

    expect(dispatchActionMock.mock.calls).toEqual([[action]]);
    expect(screen.getByRole("button", { name: RESTORE })).toBeInTheDocument();
  });
});
