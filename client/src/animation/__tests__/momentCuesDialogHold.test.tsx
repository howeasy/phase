import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ManaPaymentUI } from "../../components/mana/ManaPaymentUI.tsx";
import { DialogHost } from "../../components/modal/DialogHost.tsx";
import { DialogShell } from "../../components/modal/DialogShell.tsx";
import { RespondToShortcutWatchOverlay } from "../../components/modal/LoopShortcutModal.tsx";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import {
  buildLegalActionsResult, gameStateFactory, respondToShortcutWaitingForFactory, waitingForFactory,
} from "../../test/factories/gameStateFactory.ts";
import { startMomentCues, useMomentCues } from "../momentCues.ts";

let stop: () => void;
beforeEach(() => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, matches: false, addEventListener: () => {}, removeEventListener: () => {},
  }));
  useGameStore.setState(useGameStore.getInitialState(), true);
  useUiStore.setState(useUiStore.getInitialState(), true);
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  stop = startMomentCues();
});

afterEach(() => {
  cleanup();
  stop();
  vi.unstubAllGlobals();
  useGameStore.getState().reset();
  usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
});

it.each([
  {
    title: "Discard a card",
    prompt: waitingForFactory.discardChoice().build(),
    panel: <DialogHost><DialogShell title="Discard a card"><button type="button">Choose</button></DialogShell></DialogHost>,
  },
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
  const state = gameStateFactory.withPlayers(0, 1, 2, 3).build();
  const { commitEngineSnapshot } = useGameStore.getState();
  commitEngineSnapshot({ state, seq: 1, legalResult: buildLegalActionsResult() }, { events: [] });
  render(panel);
  const event = { type: "MonarchChanged", data: { player_id: 1 } } as const;
  act(() => {
    commitEngineSnapshot(
      { state: { ...state, monarch: 1, waiting_for: prompt }, seq: 2, legalResult: buildLegalActionsResult() },
      { events: [event], presentedEvents: [event] },
    );
  });
  expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
  expect(useMomentCues.getState().cues).toMatchObject([{ slot: 1, moment: "monarch", running: true, phase: "label" }]);
});
