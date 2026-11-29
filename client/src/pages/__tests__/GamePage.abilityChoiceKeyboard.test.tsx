/**
 * GamePage — ability-choice keyboard handoff.
 *
 * The ability chooser is the prompt the player is already answering, so it
 * takes keyboard focus when it opens and the real GamePage shortcut listener
 * (the mounted `useKeyboardShortcuts` instance) must leave Enter/Space to the
 * focused option rather than passing priority or toggling auto-pass.
 *
 * Heavy board/pane leaves are mocked so the suite exercises GamePage's own
 * module-private `AbilityChoiceModal` and the real `ChoiceModal`, but keeps the
 * real shortcut hook.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import type { ReactNode } from "react";

import { GamePage } from "../GamePage";
import type { ObjectAction } from "../../adapter/types";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { useUiStore } from "../../stores/uiStore";
import { gameObjectFactory } from "../../test/factories/gameObjectFactory";
import { gameStateFactory } from "../../test/factories/gameStateFactory";

const ENGINE_ID = 9401 as const;
const ACTIVATION_ACTION: ObjectAction = {
  type: "ActivateAbility",
  data: { source_id: ENGINE_ID, ability_index: 0 },
};

const { dispatchMock, dispatchActionMock, storeOverrides } = vi.hoisted(() => ({
  dispatchMock: vi.fn(),
  dispatchActionMock: vi.fn(),
  storeOverrides: {
    gameState: null as unknown,
    gameMode: null as unknown,
    waitingFor: null as unknown,
  },
}));

// ── Heavy dependency boundary ────────────────────────────────────────────────

vi.mock("../../providers/GameProvider", () => ({
  GameProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../../game/sessionCleanup.ts", () => ({
  clearPromptOverlayState: vi.fn(),
}));

// The ability chooser's dispatch seam. Every GamePage consumer gets the same
// fn so a test can assert the exact action the focused option selected.
vi.mock("../../hooks/useGameDispatch.ts", () => ({
  useGameDispatch: () => dispatchMock,
}));

vi.mock("../../game/dispatch.ts", () => ({
  dispatchAction: dispatchActionMock,
  dispatchResolveAll: vi.fn(),
  processRemoteUpdate: vi.fn(),
  restoreGameState: vi.fn(),
  undoLastAction: vi.fn(),
  currentSnapshot: new Map(),
}));

vi.mock("../../stores/gameStore", async () => {
  const snapshot = (): Record<string, unknown> => ({
    gameState: storeOverrides.gameState,
    gameMode: storeOverrides.gameMode,
    gameId: "test-game-123",
    waitingFor: storeOverrides.waitingFor,
    legalActions: [],
    endContinuousEffectOffers: [],
    autoPassRecommended: false,
    spellCosts: {},
    legalActionsByObject: {},
    activationBlockReasons: {},
    events: [],
    eventHistory: [],
    logHistory: [],
    adapter: null,
    lobbyProgress: null,
    viewerInteraction: null,
    startingContest: null,
    manaPaymentShortcutActions: [],
    dispatch: dispatchMock,
  });
  return {
    useGameStore: Object.assign(
      vi.fn((selector?: (s: Record<string, unknown>) => unknown) =>
        selector ? selector(snapshot()) : snapshot(),
      ),
      // The real shortcut listener reads the store imperatively.
      { getState: snapshot, setState: vi.fn() },
    ),
    clearGame: vi.fn(),
    // These predicates only gate unrelated chrome (takeback audience, export,
    // seat labels). This suite asserts focus and dispatch, so flat stubs keep
    // the scaffold honest without pulling the real store's wiring in.
    hasRemoteHumans: () => false,
    canExportAuthoritativeState: () => true,
    seatSource: () => "local",
    isAuthorityRemote: () => false,
    loadActiveGame: vi.fn(() => null),
    saveActiveGame: vi.fn(),
    clearActiveGame: vi.fn(),
    loadGame: vi.fn(() => Promise.resolve(null)),
    loadCheckpoints: vi.fn(() => Promise.resolve([])),
  };
});

vi.mock("../../stores/multiplayerStore", () => {
  const state = {
    serverInfo: null,
    activePlayerId: null as number | null,
    playerNames: new Map<string, string>(),
    playerAvatars: new Map<string, string>(),
    connectionStatus: "disconnected",
    isSpectator: false,
    toasts: new Map<string, { message: string; expiresAt: number; showCountdown: boolean }>(),
    hostGameCode: null,
    hostingStatus: "idle",
    playerSlots: [] as unknown[],
    displayName: "",
    stateWithheld: null as { revision: number; reason: string } | null,
    setConnectionStatus: vi.fn(),
    setActionPending: vi.fn(),
    setLatency: vi.fn(),
    clearToast: vi.fn(),
    showToast: vi.fn(),
  };
  return {
    useMultiplayerStore: Object.assign(
      vi.fn((selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state)),
      { getState: () => state, setState: vi.fn() },
    ),
    FORMAT_DEFAULTS: new Proxy({}, { get: (_target, key) => ({ format: String(key) }) }),
  };
});

vi.mock("../../hooks/usePlayerId", () => ({
  usePlayerId: () => 0,
  usePerspectivePlayerId: () => 0,
  useCanActForWaitingState: () => true,
  waitingPlayer: () => null,
  getPlayerId: () => 0,
}));

vi.mock("../../hooks/useIsMobile", () => ({
  useIsMobile: () => false,
  useIsCompactHeight: () => false,
}));

vi.mock("../../audio/useAudioContext", () => ({
  useAudioContext: () => undefined,
}));

vi.mock("../../hooks/useGameplayPreferencesSync", () => ({
  useGameplayPreferencesSync: () => undefined,
}));

vi.mock("../../components/board/BattlefieldBackground", () => ({
  BattlefieldBackground: () => null,
}));

vi.mock("../../components/stack/StackDisplay", () => ({
  StackDisplay: () => null,
}));

vi.mock("../../components/debug/DebugPanel", () => ({
  DebugPanel: () => null,
}));

vi.mock("../../components/hud/HUD", () => ({
  HUD: () => null,
}));

vi.mock("../../components/board/GameBoard", () => ({
  GameBoard: () => null,
}));

vi.mock("../../components/hand/PlayerHand", () => ({
  PlayerHand: () => null,
}));

vi.mock("../../components/hand/MobileHandDrawer", () => ({
  MobileHandDrawer: () => null,
}));

vi.mock("../../components/modal/EngineLostModal", () => ({
  EngineLostModal: () => null,
}));

vi.mock("../../components/modal/CardDataMissingModal", () => ({
  CardDataMissingModal: () => null,
}));

// The chooser's card art is a leaf beside the keyboard path under test.
vi.mock("../../components/modal/CardTextboxPreview.tsx", () => ({
  CardTextboxPreview: () => null,
}));

vi.mock("../../stores/draftStore", () => ({
  useDraftStore: vi.fn(() => ({
    phase: "idle",
    pool: [],
    picks: [],
    packs: [],
    currentPack: null,
    currentPickIndex: 0,
    draftComplete: false,
  })),
}));

vi.mock("../../services/quickDraftPersistence", () => ({
  loadActiveQuickDraft: vi.fn(() => null),
  saveQuickDraftRun: vi.fn(),
  deleteQuickDraftRun: vi.fn(),
}));

vi.mock("../../adapter/draft-adapter", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createDraftAdapter: vi.fn(),
}));

vi.mock("../../components/chrome/GameMenu", () => ({
  GameMenu: () => <button type="button">Game menu</button>,
}));

vi.mock("../../components/multiplayer/ConcedeDialog", () => ({
  ConcedeDialog: () => null,
}));

vi.mock("../../hooks/useCardDataMeta", () => ({
  useCardDataMeta: () => null,
  formatRelativeDate: () => "",
}));

// ── Helpers ──────────────────────────────────────────────────────────────────

function renderGamePage() {
  return render(
    <MemoryRouter initialEntries={["/game/test-game-123?mode=ai"]}>
      <Routes>
        <Route path="/game/:id" element={<GamePage />} />
        <Route path="/" element={<div>Home</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Seed a board whose ability chooser is open on one lone activation. */
function seedChooser() {
  const engine = gameObjectFactory
    .creature(2, 2)
    .onBattlefield()
    .withId(ENGINE_ID)
    .ownedBy(0)
    .named("Costly Engine")
    .build({
      abilities: [{ description: "{1}: Draw a card." }] as never,
    });
  const gameState = gameStateFactory
    .withPlayers(0, 1)
    .withObjects(engine)
    .priority(0)
    .build();
  storeOverrides.gameState = gameState;
  storeOverrides.waitingFor = gameState.waiting_for;
  act(() => {
    useUiStore.setState({
      pendingAbilityChoice: { objectId: ENGINE_ID, actions: [ACTIVATION_ACTION] },
    });
  });
}

/** The chooser's only option, found by the effect text it renders. */
function chooserOption(): HTMLElement {
  const option = screen
    .getAllByRole("button")
    .find((button) => button.textContent?.includes("Draw a card"));
  expect(option, "the ability option must be rendered").toBeDefined();
  return option as HTMLElement;
}

async function focusedChooserOption(): Promise<HTMLElement> {
  await waitFor(() => expect(chooserOption()).toHaveFocus());
  return chooserOption();
}

// Focus and dispatch are the observable; unmounted dialogs must not leak state.
beforeEach(() => {
  dispatchMock.mockReset();
  dispatchActionMock.mockReset();
  storeOverrides.gameState = null;
  storeOverrides.gameMode = null;
  storeOverrides.waitingFor = null;
  act(() => useUiStore.setState({ pendingAbilityChoice: null }));
  usePreferencesStore.setState({
    confirmActivations: false,
    multiplayerBoardLayout: "focused",
    multiplayerSplitLayoutNudgeDismissed: true,
  });
});

afterEach(() => {
  cleanup();
  usePreferencesStore.setState({ confirmActivations: false });
});

describe("GamePage — ability chooser keyboard handoff", () => {
  it("focuses the first option and confirms it with a fresh Enter without passing priority or arming auto-pass", async () => {
    // The confirm guard is armed: keyboard activation must not be delayed by it.
    usePreferencesStore.setState({ confirmActivations: true });
    seedChooser();
    const user = userEvent.setup();
    renderGamePage();

    await focusedChooserOption();
    await user.keyboard("{Enter}");

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(ACTIVATION_ACTION);
    expect(dispatchActionMock).not.toHaveBeenCalledWith({ type: "PassPriority" });
    expect(dispatchActionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("focuses the first option and confirms it with a fresh Space without passing priority or arming auto-pass", async () => {
    usePreferencesStore.setState({ confirmActivations: true });
    seedChooser();
    const user = userEvent.setup();
    renderGamePage();

    await focusedChooserOption();
    await user.keyboard(" ");

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(ACTIVATION_ACTION);
    expect(dispatchActionMock).not.toHaveBeenCalledWith({ type: "PassPriority" });
    expect(dispatchActionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("does not confirm on a held key's repeat", async () => {
    // The guard (and with it repeat suppression) only exists on the confirm
    // chooser the preference arms.
    usePreferencesStore.setState({ confirmActivations: true });
    seedChooser();
    renderGamePage();
    const option = await focusedChooserOption();

    // A held Enter auto-repeats; its activation click must be dropped.
    fireEvent.keyDown(option, { key: "Enter", repeat: true });
    fireEvent.click(option);

    expect(dispatchMock).not.toHaveBeenCalled();
    expect(dispatchActionMock).not.toHaveBeenCalledWith({ type: "PassPriority" });
    expect(useUiStore.getState().pendingAbilityChoice).not.toBeNull();
  });

  it("cancels the chooser on Escape", async () => {
    seedChooser();
    renderGamePage();
    await focusedChooserOption();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
    expect(dispatchMock).not.toHaveBeenCalled();
  });
});
