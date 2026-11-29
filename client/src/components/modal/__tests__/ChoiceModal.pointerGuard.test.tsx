import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONFIRM_ACTIVATION_GUARD_MS } from "../../../constants/game.ts";
import { ChoiceModal } from "../ChoiceModal.tsx";

/**
 * The confirm step is the `ChoiceModal` with `pointerGuardMs > 0` and exactly
 * one action. A fast double-click/double-tap dispatches a pointerdown on the
 * option immediately after the click that opened the chooser, so that pointer
 * click must be swallowed for the guard window. Keyboard activation (Enter or
 * Space, without auto-repeat), close, Escape and the backdrop stay immediate.
 *
 * The fictional card name keeps these tests from being mistaken for a
 * card-specific behaviour.
 */

const GUARD_MS = CONFIRM_ACTIVATION_GUARD_MS;
const OPTION_LABEL = "Activate Mnemonic Barnacle";

function renderModal({
  pointerGuardMs,
  onClose,
}: {
  pointerGuardMs?: number;
  onClose?: () => void;
} = {}) {
  const onChoose = vi.fn();
  render(
    <ChoiceModal
      title="Mnemonic Barnacle"
      options={[{ id: "0", label: OPTION_LABEL }]}
      onChoose={onChoose}
      onClose={onClose}
      pointerGuardMs={pointerGuardMs}
    />,
  );
  return {
    onChoose,
    option: screen.getByRole("button", { name: /Activate Mnemonic Barnacle/ }),
  };
}

// The guard reads `performance.now()`; the clock only moves when a test says
// so, which keeps the window boundary exact without touching real timers.
let nowMs = 0;

beforeEach(() => {
  nowMs = 0;
  vi.spyOn(performance, "now").mockImplementation(() => nowMs);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ChoiceModal pointer guard for the confirm step", () => {
  it("ignores a pointer click that lands inside the guard window", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(onChoose).not.toHaveBeenCalled();
  });

  it("accepts a pointer click once the guard window has elapsed", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    nowMs = GUARD_MS + 1;
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("accepts an activation with no pointerdown immediately (keyboard/programmatic)", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    fireEvent.keyDown(option, { key: "Enter" });
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("drops a click while the activation key auto-repeats, then accepts a fresh press", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    // A held Enter auto-repeats: the repeat keydown is prevented and the click
    // it would have produced is refused.
    fireEvent.keyDown(option, { key: "Enter", repeat: true });
    fireEvent.click(option);
    expect(onChoose).not.toHaveBeenCalled();

    // Release ends the held-key state; a new, non-repeat press activates.
    fireEvent.keyUp(option, { key: "Enter" });
    fireEvent.keyDown(option, { key: "Enter" });
    fireEvent.click(option);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("closes immediately inside the window via Escape, the close button and the backdrop", () => {
    const onClose = vi.fn();
    renderModal({ pointerGuardMs: GUARD_MS, onClose });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);

    const backdrop = document.querySelector('div[aria-hidden="true"]') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("leaves a pointer click immediate when the guard is omitted", () => {
    const { onChoose, option } = renderModal();

    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("rejects the second tap of a touch double-tap even after pointerup/leave", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    // A touch browser fires pointerup and pointerleave BEFORE the click that
    // follows the same tap; clearing the pointer origin on either would let the
    // tap accept the chooser it just opened.
    fireEvent.pointerDown(option, { button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerUp(option, { button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerLeave(option, { button: 0, pointerType: "touch", pointerId: 1 });
    // A cancelled gesture must not clear the record either: the click that
    // follows still belongs to the press that opened the chooser.
    fireEvent.pointerCancel(option, { button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.click(option);

    expect(onChoose).not.toHaveBeenCalled();
  });

  it("accepts the same touch tap once the guard window has elapsed", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    nowMs = GUARD_MS + 1;
    fireEvent.pointerDown(option, { button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerUp(option, { button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.pointerLeave(option, { button: 0, pointerType: "touch", pointerId: 1 });
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("does not treat a secondary-button press as the click's origin", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    // A context-menu press on the option must not swallow a later
    // programmatic/keyboard click inside the window.
    fireEvent.pointerDown(option, { button: 2 });
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("keeps the held-key repeat suppression across an unrelated keyup", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    fireEvent.keyDown(option, { key: "Enter", code: "Enter", repeat: true });

    // Some other key released while Enter is still held.
    fireEvent.keyUp(option, { key: "a", code: "KeyA" });
    fireEvent.click(option);
    expect(onChoose).not.toHaveBeenCalled();

    // Releasing the held key is what ends suppression.
    fireEvent.keyUp(option, { key: "Enter", code: "Enter" });
    nowMs = GUARD_MS + 1;
    fireEvent.click(option);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("forgets a held-key repeat on blur, even for a direct click", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    fireEvent.keyDown(option, { key: "Enter", repeat: true });
    fireEvent.blur(option);
    nowMs = GUARD_MS + 1;
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });

  it("forgets a held-key repeat once the option loses focus", () => {
    const { onChoose, option } = renderModal({ pointerGuardMs: GUARD_MS });

    fireEvent.keyDown(option, { key: "Enter", repeat: true });
    fireEvent.blur(option);
    nowMs = GUARD_MS + 1;
    fireEvent.pointerDown(option);
    fireEvent.click(option);

    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("0");
  });
});
