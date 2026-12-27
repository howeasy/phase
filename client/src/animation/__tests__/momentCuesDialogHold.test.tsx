import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnimatePresence } from "framer-motion";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState, PlayerId } from "../../adapter/types.ts";
import { BattlefieldBackground } from "../../components/board/BattlefieldBackground.tsx";
import { ChoiceOverlay } from "../../components/modal/ChoiceOverlay.tsx";
import { DialogHost } from "../../components/modal/DialogHost.tsx";
import { DialogShell } from "../../components/modal/DialogShell.tsx";
import { clearPromptOverlayState } from "../../game/sessionCleanup.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import {
  buildGameState, buildLegalActionsResult, buildPlayer, waitingForFactory,
} from "../../test/factories/gameStateFactory.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, DIALOG_SETTLE_MS, startMomentCues, useMomentCueHeld, useMomentCues,
} from "../momentCues.ts";
import { finishCueTravel, placeCueGlow, placeCueLabel, startTestCueRenderer } from "./momentCueTestRenderer.ts";
import { ModalPanelShell } from "../../components/ui/ModalPanelShell.tsx";

const monarch = (player_id: PlayerId): GameEvent => ({ type: "MonarchChanged", data: { player_id } });
const initiative = (player_id: PlayerId): GameEvent => ({ type: "InitiativeTaken", data: { player_id } });
const blessing = (player_id: PlayerId): GameEvent => ({ type: "CityBlessingGained", data: { player_id } });
const dayNight = (new_state: "Day" | "Night"): GameEvent => ({ type: "DayNightChanged", data: { new_state } });

const SEATS = [0, 1, 2, 3];
const board = (overrides: Partial<GameState> = {}) => buildGameState({
  players: SEATS.map((id) => buildPlayer({ id })),
  seat_order: SEATS,
  day_night: "Day",
  ...overrides,
});
const DISCARD = waitingForFactory.discardChoice().build();
/** The table's flip, then an unplaced label's placement window, which drops the cue. */
function playTableCue() {
  vi.advanceTimersByTime(CUE_PHASE_MS.flip);
  placeCueLabel(cues()[0].id);
  vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
}
const seatLabel = () => {
  for (const cue of useMomentCues.getState().cues) {
    if (cue.running && cue.slot !== "table" && cue.phase === "label" && !cue.armed) placeCueLabel(cue.id);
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
      { events },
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
  usePreferencesStore.setState({ animationSpeedMultiplier: 1, boardBackground: "plain_slate" });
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
  it("holds cues and the night look while a DialogShell is open, then plays after 250 ms", () => {
    render(<BattlefieldBackground />);
    const dialog = render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });

    expect(shown()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    expect(screen.queryByTestId("night-tint")).toBeNull();

    dialog.unmount();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    expect(screen.queryByTestId("night-tint")).toBeNull();

    act(() => { vi.advanceTimersByTime(1); });
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(useMomentCues.getState().nightFade).not.toBeNull();
    expect(screen.queryByTestId("night-tint")).not.toBeNull();
  });

  it("shows no night tint when night falls from no day/night behind a dialog", () => {
    commit(board({ day_night: null }), []);
    render(<BattlefieldBackground />);
    render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });

    expect(shown()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    expect(screen.queryByTestId("night-tint")).toBeNull();

    setPrompt(false);
    act(() => { vi.advanceTimersByTime(DIALOG_SETTLE_MS); });
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(screen.queryByTestId("night-tint")).not.toBeNull();
  });

  it("holds a nightfall from the same update that opens the dialog", () => {
    render(<BattlefieldBackground />);
    render(<PromptHarness />);
    play([dayNight("Night")], { day_night: "Night", waiting_for: DISCARD });

    expect(shown()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    expect(screen.queryByTestId("night-tint")).toBeNull();
    vi.advanceTimersByTime(500);
    expect(shown()).toEqual([]);
    expect(screen.queryByTestId("night-tint")).toBeNull();

    setPrompt(false);
    act(() => { vi.advanceTimersByTime(DIALOG_SETTLE_MS); });
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(screen.queryByTestId("night-tint")).not.toBeNull();
  });

  it("waits again when another dialog opens inside the 250 ms gap", () => {
    render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });
    setPrompt(false);
    vi.advanceTimersByTime(200);
    expect(shown()).toEqual([]);

    setPrompt(true);
    vi.advanceTimersByTime(300);
    expect(shown()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([["table", "night", "flip"]]);
  });

  it("counts a peeked-away ChoiceOverlay as closed", () => {
    render(<PromptHarness shell="choice" />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });
    expect(shown()).toEqual([]);

    fireEvent.click(screen.getByLabelText("Move dialog out of the way"));
    expect(screen.getByLabelText("Restore dialog")).toBeInTheDocument();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(useMomentCues.getState().nightFade).not.toBeNull();
  });
});

describe("only what still holds after the wait", () => {
  it("plays the final designation once and keeps one slot in order without overlap", () => {
    commit(board({ monarch: 0, initiative: 0 }), [monarch(0), initiative(0)]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
    expect(cues()).toEqual([]);

    render(<PromptHarness />);
    setPrompt(true);
    play([monarch(1), blessing(2), initiative(1)], { monarch: 1, initiative: 1, city_blessing: [2] });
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
    expect(shown()).toEqual([[2, "cityBlessing", "label"]]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
    expect(shown()).toEqual([[2, "initiative", "travel"]]);
    finishCueTravel(cues()[0].id);
    expect(shown()).toEqual([[2, "initiative", "label"]]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);
    expect(cues()).toEqual([]);
  });

  it("plays both table transitions and suppresses a designation that returns to its original holder", () => {
    commit(board({ monarch: 0 }), [monarch(0)]);
    seatLabel();
    vi.advanceTimersByTime(BIG_CUE_MS.label + BIG_CUE_MS.fold);

    render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night"), monarch(1)], { day_night: "Night", monarch: 1 });
    play([dayNight("Day"), monarch(0)], { day_night: "Day", monarch: 0 });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    playTableCue();
    expect(shown()).toEqual([["table", "day", "flip"]]);
    playTableCue();
    expect(cues()).toEqual([]);
  });

  it.each([["monarch", monarch], ["initiative", initiative]] as const)("drops a same-holder %s repeat before playing the next cue", (moment, event) => {
    commit(board({ [moment]: 1 }));
    render(<PromptHarness />);
    setPrompt(true);
    play([event(1), dayNight("Night")], { day_night: "Night" });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(cues().map((cue) => cue.moment)).toEqual(["night"]);
  });

  it("plays each Ring, dungeon and speed event in order after a dialog", () => {
    commit(board({ players: SEATS.map((id) => buildPlayer({ id, speed: id === 1 ? 1 : undefined })) }));
    render(<PromptHarness />);
    setPrompt(true);
    play([
      { type: "RingTemptsYou", data: { player_id: 1 } },
      { type: "DungeonCompleted", data: { player_id: 1, dungeon: "LostMineOfPhandelver" } },
      { type: "SpeedChanged", data: { player: 1, old_speed: 1, new_speed: 2 } },
      { type: "RingTemptsYou", data: { player_id: 1 } },
      { type: "DungeonCompleted", data: { player_id: 1, dungeon: "Undercity" } },
      { type: "SpeedChanged", data: { player: 1, old_speed: 2, new_speed: 3 } },
    ], {
      ring_level: { "1": 2 },
      dungeon_progress: { "1": { current_dungeon: null, current_room: 0, completed: ["LostMineOfPhandelver", "Undercity"] } },
      players: SEATS.map((id) => buildPlayer({ id, speed: id === 1 ? 3 : undefined })),
    });
    expect(shown()).toEqual([]);

    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    for (const [moment, phase, level] of [
      ["ringTemptsYou", "label", 1],
      ["dungeonCompleted", "label", undefined],
      ["speed", "glow", undefined],
      ["ringTemptsYou", "label", 2],
      ["dungeonCompleted", "label", undefined],
      ["speed", "glow", undefined],
    ] as const) {
      expect(shown()).toEqual([[1, moment, phase]]);
      expect(cues()[0].level).toBe(level);
      if (phase === "glow") placeCueGlow(cues()[0].id);
      else seatLabel();
      vi.advanceTimersByTime(phase === "glow" ? CUE_PHASE_MS.glow : BIG_CUE_MS.label + BIG_CUE_MS.fold);
    }
    expect(cues()).toEqual([]);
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
    expect(shown()).toEqual([[1, "initiative", "label"]]);
  });

  it("keeps the table cue through a long dialog hold", () => {
    render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });

    vi.advanceTimersByTime(10_000);
    expect(shown()).toEqual([]);
    expect(cues()).toHaveLength(1);
    const closeAt = performance.now();
    setPrompt(false);
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    expect(cues()[0].queuedAt).toBe(closeAt);
  });
});

describe("a shell that is answered, exiting, or inert", () => {
  it("settles from DialogHost's answered commit without waiting for an inert mutation delivery", () => {
    render(<PromptHarness shell="choice" />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });

    act(() => useUiStore.getState().setAnsweredPrompt(useGameStore.getState().waitingFor));
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([["table", "night", "flip"]]);
  });

  it("counts an exiting DialogShell as closed while its fade is still running", () => {
    usePreferencesStore.setState({
      pacingMultipliers: { ...preferences.pacingMultipliers, effects: 10 },
    });
    render(<ExitingHarness />);
    play([dayNight("Night")], { day_night: "Night" });
    expect(shown()).toEqual([]);

    const dialog = screen.getByRole("dialog", { name: "Discard a card" });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(dialog).toBeInTheDocument();
    expect(shown()).toEqual([]);

    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "night", "flip"]]);
  });

  it("counts a shell inside an inert ancestor as closed and notices the attribute changing", async () => {
    const view = render(<div data-testid="host"><PromptHarness /></div>);
    setPrompt(true);
    const host = view.getByTestId("host");
    play([dayNight("Night")], { day_night: "Night" });
    expect(shown()).toEqual([]);

    await act(async () => {
      host.setAttribute("inert", "");
      await Promise.resolve();
    });
    vi.advanceTimersByTime(DIALOG_SETTLE_MS - 1);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(shown()).toEqual([["table", "night", "flip"]]);
    playTableCue();
    expect(cues()).toEqual([]);

    await act(async () => {
      host.removeAttribute("inert");
      await Promise.resolve();
    });
    play([dayNight("Day")], { day_night: "Day" });
    vi.advanceTimersByTime(DIALOG_SETTLE_MS + 50);
    expect(shown()).toEqual([]);

    await act(async () => {
      host.setAttribute("inert", "");
      await Promise.resolve();
    });
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "day", "flip"]]);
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
  /** `useMomentCueHeld` is a hook; read it through a mounted probe that outlives the cover. */
  function HeldProbe() {
    return <span data-testid="cue-held">{String(useMomentCueHeld())}</span>;
  }
  const held = () => screen.getByTestId("cue-held").textContent === "true";

  it("shares one inert observer and settles only after the final cover closes", () => {
    const observe = vi.spyOn(MutationObserver.prototype, "observe");
    const first = render(<ModalPanelShell title="First" onClose={() => {}}>body</ModalPanelShell>);
    const second = render(<ModalPanelShell title="Second" onClose={() => {}}>body</ModalPanelShell>);
    expect(observe.mock.calls.filter(([, options]) => options?.attributeFilter?.includes("inert"))).toHaveLength(1);

    play([dayNight("Night")], { day_night: "Night" });
    first.unmount();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS * 2);
    expect(shown()).toEqual([]);
    second.unmount();
    vi.advanceTimersByTime(DIALOG_SETTLE_MS);
    expect(shown()).toEqual([["table", "night", "flip"]]);
  });

  it("disconnects the inert observer when the cover unmounts", () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const view = render(<PromptHarness />);
    setPrompt(true);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("drops a held nightfall when the game ends while the cover is up", () => {
    render(<HeldProbe />);
    render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });
    expect(cues()).toHaveLength(1);
    expect(held()).toBe(true);

    const state = useGameStore.getState().gameState!;
    commit({ ...state, waiting_for: waitingForFactory.gameOver(0).build() });

    expect(cues()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    // The dialog's own unmount releases the hold it took; the settle it arms
    // must run out without bringing the dropped nightfall back.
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
    play([dayNight("Night")], { day_night: "Night" });
    cover.unmount();
    act(() => { vi.advanceTimersByTime(100); });
    expect(held()).toBe(true);

    exit();

    expect(held()).toBe(false);
    expect(cues()).toEqual([]);
    expect(useMomentCues.getState().nightFade).toBeNull();
    act(() => { vi.advanceTimersByTime(DIALOG_SETTLE_MS * 2); });
    expect(shown()).toEqual([]);
  });

  it("lets a change after an undo inside the settle start at once", () => {
    render(<HeldProbe />);
    const cover = render(<PromptHarness />);
    setPrompt(true);
    play([dayNight("Night")], { day_night: "Night" });
    cover.unmount();
    act(() => { vi.advanceTimersByTime(100); });

    exits[1][1]();

    play([monarch(1)], { monarch: 1 });
    expect(shown()).toEqual([[1, "monarch", "label"]]);
  });
});

describe("a panel covers the board too", () => {
  function HeldProbe() {
    return <span data-testid="panel-held">{String(useMomentCueHeld())}</span>;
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
