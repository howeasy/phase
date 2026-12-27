import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence } from "framer-motion";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState, PlayerId } from "../../adapter/types.ts";
import { ManaPaymentUI } from "../../components/mana/ManaPaymentUI.tsx";
import { ChoiceOverlay } from "../../components/modal/ChoiceOverlay.tsx";
import { DialogHost } from "../../components/modal/DialogHost.tsx";
import { DialogShell } from "../../components/modal/DialogShell.tsx";
import { RespondToShortcutWatchOverlay } from "../../components/modal/LoopShortcutModal.tsx";
import { ConcedeDialog } from "../../components/multiplayer/ConcedeDialog.tsx";
import { TakebackRequestDialog } from "../../components/multiplayer/TakebackRequestDialog.tsx";
import { clearPromptOverlayState } from "../../game/sessionCleanup.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import {
  buildGameState, buildLegalActionsResult, buildPlayer, gameStateFactory, respondToShortcutWaitingForFactory, waitingForFactory,
} from "../../test/factories/gameStateFactory.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, DIALOG_SETTLE_MS, momentUpdateStarts, startMomentCues, useMomentCues,
} from "../momentCues.ts";
import { finishCueTravel, placeCueGlow, placeCueLabel, startTestCueRenderer } from "./momentCueTestRenderer.ts";
import { ModalPanelShell } from "../../components/ui/ModalPanelShell.tsx";

const monarch = (player_id: PlayerId): GameEvent => ({ type: "MonarchChanged", data: { player_id } });
const initiative = (player_id: PlayerId): GameEvent => ({ type: "InitiativeTaken", data: { player_id } });

const SEATS = [0, 1, 2, 3];
const board = (overrides: Partial<GameState> = {}) => buildGameState({
  players: SEATS.map((id) => buildPlayer({ id })),
  seat_order: SEATS,
  ...overrides,
});
const DISCARD = waitingForFactory.discardChoice().build();
const seatLabel = () => {
  for (const cue of useMomentCues.getState().cues) {
    if (cue.running && cue.phase === "label" && !cue.armed) placeCueLabel(cue.id);
  }
};

let seq = 0;
let stop = () => {};
let stopRenderer = () => {};
const preferences = usePreferencesStore.getInitialState();

function commit(after: GameState, events: GameEvent[] = []) {
  act(() => {
    useGameStore.getState().commitEngineSnapshot(
      { state: after, seq: ++seq, legalResult: buildLegalActionsResult() },
      { events, presentedEvents: events },
    );
  });
}

function play(events: GameEvent[], overrides: Partial<GameState> = {}) {
  commit({ ...useGameStore.getState().gameState!, ...overrides }, events);
}

function setPrompt(open: boolean) {
  const state = useGameStore.getState().gameState!;
  commit({
    ...state,
    waiting_for: open ? DISCARD : waitingForFactory.priority(0).build(),
  });
}

const cues = () => useMomentCues.getState().cues;
const shown = () => cues().filter((cue) => cue.running).map((cue) => [cue.slot, cue.moment, cue.phase]);

/** A real shell shown by the same store signal the game uses. */
function PromptHarness({ shell = "dialog" }: { shell?: "dialog" | "choice" }) {
  const waitingFor = useGameStore((s) => s.waitingFor);
  if (waitingFor?.type !== "DiscardChoice") return null;
  return (
    <DialogHost>
      {shell === "dialog" ? (
        <DialogShell title="Discard a card"><button type="button">Choose</button></DialogShell>
      ) : (
        <ChoiceOverlay title="Discard a card"><button type="button">Choose</button></ChoiceOverlay>
      )}
    </DialogHost>
  );
}

function ExitingHarness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(false)}>Dismiss</button>
      <AnimatePresence>
        {open && (
          <DialogShell key="exiting" title="Discard a card"><button type="button">Choose</button></DialogShell>
        )}
      </AnimatePresence>
    </>
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  usePreferencesStore.setState(preferences, true);
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useGameStore.setState(useGameStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
  seq = 0;
  commit(board());
  stop = startMomentCues();
  stopRenderer = startTestCueRenderer();
});

afterEach(() => {
  cleanup();
  stopRenderer();
  stop();
  stop = () => {};
  useGameStore.getState().reset();
  usePreferencesStore.setState(preferences, true);
  document.body.replaceChildren();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("waiting for dialogs", () => {
  it("holds a monarch cue from the update that opens the dialog, then plays after 250 ms", () => {
    const dialog = render(<PromptHarness />);
    play([monarch(1)], { monarch: 1, waiting_for: DISCARD });
    vi.advanceTimersByTime(500);
    expect(shown()).toEqual([]);

    dialog.unmount();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });

  it("waits again when another dialog opens inside the 250 ms gap", () => {
    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });
    setPrompt(false);
    vi.advanceTimersByTime(200);
    expect(shown()).toEqual([]);

    setPrompt(true);
    vi.advanceTimersByTime(300);
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });

  it("counts a peeked-away ChoiceOverlay as closed", () => {
    render(<PromptHarness shell="choice" />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([]);

    fireEvent.click(screen.getByLabelText("Move dialog out of the way"));
    expect(screen.getByLabelText("Restore dialog")).toBeInTheDocument();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });
});

it.each([
  {
    title: "Loop Shortcut Proposed",
    prompt: respondToShortcutWaitingForFactory.forPlayer(2).build(),
    panel: <RespondToShortcutWatchOverlay />,
  },
  {
    title: "Pay Mana Cost",
    prompt: waitingForFactory.manaPayment(0).build(),
    panel: <DialogHost><ManaPaymentUI /></DialogHost>,
  },
])("plays a live cue with the $title panel still open", ({ title, prompt, panel }) => {
  render(panel);
  play([monarch(1)], { monarch: 1, waiting_for: prompt });

  expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
  expect(shown()).toEqual([[1, "monarch", "label"]]);
});

describe("live updates behind multiplayer dialogs", () => {
  it.each(["concede", "takeback"] as const)("holds under %s and plays after Cancel", (dialog) => {
    function Cover() {
      const [open, setOpen] = useState(true);
      const close = () => setOpen(false);
      return dialog === "concede" ? (
        <ConcedeDialog isOpen={open} onCancel={close}
          gameAction={{ kind: "game", consequence: "ordinary-game", onConfirm: () => {} }} />
      ) : (
        <TakebackRequestDialog isOpen={open} requesterName="Opponent" isOwnRequest
          onCancel={close} onApprove={() => {}} onDecline={() => {}} />
      );
    }

    render(<Cover />);
    play([monarch(1)], { monarch: 1 });
    vi.advanceTimersByTime(3_000);
    expect(useGameStore.getState().gameState?.monarch).toBe(1);
    expect(shown()).toEqual([]);
    expect(cues()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: dialog === "concede" ? /^cancel$/i : "Cancel request" }));
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });
});

describe("only what still holds after the wait", () => {
  it("plays the final designation once and keeps one slot in order without overlap", () => {
    commit(board({ monarch: 0, initiative: 0 }), [monarch(0), initiative(0)]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
    placeCueGlow(cues()[0].id);
    vi.advanceTimersByTime(CUE_PHASE_MS.glow);
    expect(cues()).toEqual([]);

    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1), initiative(1)], { monarch: 1, initiative: 1 });
    play([monarch(2), initiative(2)], { monarch: 2, initiative: 2 });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[2, "monarch", "travel"]]);
    expect(cues()[0].from?.seat).toBe(0);

    finishCueTravel(cues()[0].id);
    expect(shown()).toEqual([[2, "monarch", "label"]]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label);
    expect(shown()).toEqual([[2, "monarch", "fold"]]);
    vi.advanceTimersByTime(BIG_CUE_MS.fold);
    expect(shown()).toEqual([[2, "initiative", "glow"]]);
    placeCueGlow(cues()[0].id);
    vi.advanceTimersByTime(CUE_PHASE_MS.glow);
    expect(cues()).toEqual([]);
  });

  it.each([
    ["monarch", monarch, "initiative", initiative],
    ["initiative", initiative, "monarch", monarch],
  ] as const)("suppresses a %s transfer chain that returns to its original holder", (moment, event, other, next) => {
    commit(board({ [moment]: 0 }));
    render(<PromptHarness />);
    setPrompt(true);
    play([event(1), next(2)], { [moment]: 1, [other]: 2 });
    play([event(0)], { [moment]: 0 });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[2, other, "label"]]);
    expect(cues()).toHaveLength(1);
  });

  it("suppresses a held round trip through an eliminated holder without keeping that seat's cue", () => {
    commit(board({ monarch: 0 }));
    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });
    expect(cues().map(({ slot, running }) => ({ slot, running }))).toEqual([{ slot: 1, running: false }]);

    const after = gameStateFactory.withPlayers(0, { id: 1, is_eliminated: true }, 2, 3)
      .waitingFor(DISCARD).build();
    const events: GameEvent[] = [{ type: "PlayerLost", data: { player_id: 1, reasons: [] } }, monarch(0), initiative(2)];
    const returned = { ...after, monarch: 0, initiative: 2 };
    act(() => momentUpdateStarts(events, returned));
    expect(cues()).toEqual([]);
    commit(returned, events);
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[2, "initiative", "label"]]);
    expect(cues().map(({ slot, moment }) => [slot, moment])).toEqual([[2, "initiative"]]);
  });

  it("drops a same-holder monarch repeat before playing the next cue", () => {
    commit(board({ monarch: 1 }));
    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1), initiative(2)], { initiative: 2 });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[2, "initiative", "label"]]);
    expect(cues()).toHaveLength(1);
  });

  it.each([false, true])("flashes an explicit initiative retake after the dialog closes (round trip: %s)", (roundTrip) => {
    commit(board({ initiative: 1 }));
    render(<PromptHarness />);
    setPrompt(true);
    if (roundTrip) {
      play([initiative(2)], { initiative: 2 });
      play([initiative(1)], { initiative: 1 });
    }
    play([initiative(1), monarch(2)], { monarch: 2 });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "initiative", "glow"]]);
    placeCueGlow(cues()[0].id);
    vi.advanceTimersByTime(CUE_PHASE_MS.glow);
    expect(shown()).toEqual([[2, "monarch", "glow"]]);
  });

  it("discards a landed cue's tail when a dialog opens and never replays it", () => {
    render(<PromptHarness />);
    play([monarch(1), initiative(1)], { monarch: 1, initiative: 1 });
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_EMBLEM_MS.glide);
    expect(cues()[0]).toMatchObject({ moment: "monarch", phase: "fold", arrived: true });

    setPrompt(true);
    expect(cues().map((cue) => cue.moment)).toEqual(["initiative"]);
    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[1, "initiative", "glow"]]);
  });

  it("keeps the monarch cue through a long dialog hold", () => {
    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });

    vi.advanceTimersByTime(10_000);
    expect(shown()).toEqual([]);
    expect(cues()).toHaveLength(1);
    const closeAt = performance.now();
    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    expect(cues()[0].queuedAt).toBe(closeAt);
  });
});

describe("a shell that is answered, exiting, or inert", () => {
  it("settles from DialogHost's answered commit without waiting for an inert mutation delivery", () => {
    render(<PromptHarness shell="choice" />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });

    act(() => useUiStore.getState().setAnsweredPrompt(useGameStore.getState().waitingFor));
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });

  it("counts an exiting DialogShell as closed while its fade is still running", () => {
    usePreferencesStore.setState({
      pacingMultipliers: { ...preferences.pacingMultipliers, effects: 10 },
    });
    render(<ExitingHarness />);
    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([]);

    const dialog = screen.getByRole("dialog", { name: "Discard a card" });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(dialog).toBeInTheDocument();
    expect(shown()).toEqual([]);

    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });

  it("counts a shell inside an inert ancestor as closed and notices the attribute changing", async () => {
    const view = render(<div data-testid="host"><PromptHarness /></div>);
    setPrompt(true);
    const host = view.getByTestId("host");
    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([]);

    await act(async () => {
      host.setAttribute("inert", "");
      await Promise.resolve();
    });
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
    expect(cues()).toEqual([]);

    await act(async () => {
      host.removeAttribute("inert");
      await Promise.resolve();
    });
    play([initiative(2)], { initiative: 2 });
    vi.advanceTimersByTime(DIALOG_SETTLE_MS + 50);
    expect(shown()).toEqual([]);

    await act(async () => {
      host.setAttribute("inert", "");
      await Promise.resolve();
    });
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[2, "initiative", "label"]]);
  });
});

describe("every way a dialog vanishes releases the hold", () => {
  function expectFreshCue() {
    commit(board());
    commit(board({ monarch: 1 }), [monarch(1)]);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toContainEqual([1, "monarch", "label"]);
  }

  it("on unmount", () => {
    const view = render(<PromptHarness />);
    setPrompt(true);
    view.unmount();
    expectFreshCue();
  });

  it("on concede / game over", () => {
    render(<PromptHarness />);
    setPrompt(true);
    const state = useGameStore.getState().gameState!;
    commit({ ...state, waiting_for: waitingForFactory.gameOver(0).build() });
    expectFreshCue();
  });

  it("on undo / rewind", () => {
    render(<PromptHarness />);
    setPrompt(true);
    const state = useGameStore.getState().gameState!;
    act(() => {
      useGameStore.getState().commitEngineSnapshot(
        {
          state: { ...state, waiting_for: waitingForFactory.priority(0).build() },
          seq: ++seq,
          legalResult: buildLegalActionsResult(),
        },
        { events: [], extraState: { rewindCount: useGameStore.getState().rewindCount + 1 } },
      );
    });
    expectFreshCue();
  });

  it("on disconnect", () => {
    render(<PromptHarness />);
    setPrompt(true);
    act(() => clearPromptOverlayState());
    expectFreshCue();
  });

  it("on a new game", () => {
    render(<PromptHarness />);
    setPrompt(true);
    act(() => useGameStore.getState().reset());
    expectFreshCue();
  });
});

describe("what an exit leaves behind", () => {
  function HeldProbe() {
    const held = useMomentCues((state) => state.held);
    return <span data-testid="cue-held">{String(held)}</span>;
  }
  const held = () => screen.getByTestId("cue-held").textContent === "true";

  it("shares one inert observer and settles only after the final cover closes", () => {
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const first = render(<ModalPanelShell title="First" onClose={() => {}}>body</ModalPanelShell>);
    const second = render(<ModalPanelShell title="Second" onClose={() => {}}>body</ModalPanelShell>);
    expect(observe.mock.calls.filter(([, options]) => options?.attributeFilter?.includes("inert"))).toHaveLength(1);

    play([monarch(1)], { monarch: 1 });
    first.unmount();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS * 2);
    expect(shown()).toEqual([]);
    second.unmount();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });

  it("disconnects the inert observer when the cover unmounts", () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const view = render(<PromptHarness />);
    setPrompt(true);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("drops a held monarch cue when the game ends while the cover is up", () => {
    render(<HeldProbe />);
    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });
    expect(cues()).toHaveLength(1);
    expect(held()).toBe(true);

    const state = useGameStore.getState().gameState!;
    commit({ ...state, waiting_for: waitingForFactory.gameOver(0).build() });

    expect(cues()).toEqual([]);
    // The dialog's own unmount releases the hold it took; the settle it arms
    // must run out without bringing the dropped cue back.
    act(() => { vi.advanceTimersByTime(DIALOG_SETTLE_MS * 2); });
    expect(held()).toBe(false);
    expect(shown()).toEqual([]);
  });

  const exits: [string, () => void][] = [
    ["concede", () => {
      const state = useGameStore.getState().gameState!;
      commit({ ...state, waiting_for: waitingForFactory.gameOver(0).build() });
    }],
    ["undo", () => {
      const state = useGameStore.getState().gameState!;
      act(() => {
        useGameStore.getState().commitEngineSnapshot(
          {
            state: { ...state, waiting_for: waitingForFactory.priority(0).build() },
            seq: ++seq,
            legalResult: buildLegalActionsResult(),
          },
          { events: [], extraState: { rewindCount: useGameStore.getState().rewindCount + 1 } },
        );
      });
    }],
    ["disconnect", () => {
      act(() => clearPromptOverlayState());
    }],
  ];

  it.each(exits)("clears the armed 250 ms settle on %s so the hold and timer do not outlive the exit", (_name, exit) => {
    render(<HeldProbe />);
    const cover = render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1)], { monarch: 1 });
    cover.unmount();
    act(() => { vi.advanceTimersByTime(100); });
    expect(held()).toBe(true);

    exit();

    expect(held()).toBe(false);
    expect(cues()).toEqual([]);
    act(() => { vi.advanceTimersByTime(DIALOG_SETTLE_MS * 2); });
    expect(shown()).toEqual([]);
  });

  it("lets a change after an undo inside the settle start at once", () => {
    render(<HeldProbe />);
    const cover = render(<PromptHarness />);
    setPrompt(true);
    play([initiative(2)], { initiative: 2 });
    cover.unmount();
    act(() => { vi.advanceTimersByTime(100); });

    exits[1][1]();

    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });
});

describe("a panel covers the board too", () => {
  function HeldProbe() {
    const held = useMomentCues((state) => state.held);
    return <span data-testid="panel-held">{String(held)}</span>;
  }
  const held = () => screen.getByTestId("panel-held").textContent;

  it("holds while a ModalPanelShell is open and releases after the settle", () => {
    render(<HeldProbe />);
    const panel = render(<ModalPanelShell title="Panel" onClose={() => {}}>body</ModalPanelShell>);
    expect(held()).toBe("true");
    panel.rerender(<ModalPanelShell open={false} title="Panel" onClose={() => {}}>body</ModalPanelShell>);
    act(() => { vi.advanceTimersByTime(DIALOG_SETTLE_MS); });
    expect(held()).toBe("false");
  });
});
