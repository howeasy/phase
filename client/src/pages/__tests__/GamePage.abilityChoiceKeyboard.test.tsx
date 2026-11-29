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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import type { ReactNode } from "react";

import { GamePage } from "../GamePage";
import type { GameState, ObjectAction } from "../../adapter/types";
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
  // The shortcut listener calls this imperative form on the Space/priority
  // path. Omitting it made the Space case throw instead of reaching the
  // PassPriority branch the test is meant to rule out.
  getCanActForWaitingState: () => true,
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

function gamePageElement() {
  return (
    <MemoryRouter initialEntries={["/game/test-game-123?mode=ai"]}>
      <Routes>
        <Route path="/game/:id" element={<GamePage />} />
        <Route path="/" element={<div>Home</div>} />
      </Routes>
    </MemoryRouter>
  );
}

/**
 * Seed a board whose ability chooser is open on one lone activation.
 *
 * The card and its ability are synthetic — not a printed card. The chooser is
 * seeded directly through `useUiStore.pendingAbilityChoice` so these tests
 * exercise the modal's keyboard routing without deriving the action from the
 * board. The ability still has a real Activated shape with a {1} generic mana
 * cost; the option label renders from its `description`.
 */
function seedChooser() {
  const engine = gameObjectFactory
    .creature(2, 2)
    .onBattlefield()
    .withId(ENGINE_ID)
    .ownedBy(0)
    // Synthetic/fictional name: this is not a printed card.
    .named("Test Costly Engine")
    .build({
      abilities: [
        {
          kind: "Activated",
          cost: { type: "Mana", cost: { type: "Cost", shards: [], generic: 1 } },
          description: "{1}: Draw a card.",
          effect: { type: "Draw" },
        },
      ],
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
  it("guards the named commander ninjutsu row and dispatches it on a fresh Enter", async () => {
    const commander = gameObjectFactory
      .commander()
      .withId(ENGINE_ID)
      .named("Test Ninja Commander")
      .build({ keywords: [{ CommanderNinjutsu: { type: "Cost", shards: ["Blue", "Black"], generic: 0 } }] });
    const attacker = gameObjectFactory.creature().withId(ENGINE_ID + 1)
      .named("Test Unblocked Attacker")
      .build();
    const action: ObjectAction = {
      type: "ActivateNinjutsu",
      data: { ninjutsu_object_id: commander.id, creature_to_return: attacker.id },
    };
    const gameState = gameStateFactory.commander()
      .withPlayers(0, 1)
      .withObjects(commander, attacker)
      .priority(0)
      .build({ command_zone: [commander.id] });
    storeOverrides.gameState = gameState;
    storeOverrides.waitingFor = gameState.waiting_for;
    useUiStore.getState().setPendingAbilityChoice({ objectId: commander.id, actions: [action] });
    usePreferencesStore.setState({ confirmActivations: true });

    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      const user = userEvent.setup();
      render(gamePageElement());
      const option = screen.getByRole("button", { name: /Ninjutsu — return Test Unblocked Attacker/ });
      await waitFor(() => expect(option).toHaveFocus());

      fireEvent.click(option, { detail: 1 });
      expect(dispatchMock).not.toHaveBeenCalled();

      await user.keyboard("{Enter}");
      expect(dispatchMock).toHaveBeenCalledTimes(1);
      expect(dispatchMock).toHaveBeenCalledWith(action);
      expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it("focuses the first option and confirms it with a fresh Enter without passing priority or arming auto-pass", async () => {
    // The confirm guard is armed: keyboard activation must not be delayed by it.
    usePreferencesStore.setState({ confirmActivations: true });
    seedChooser();
    const user = userEvent.setup();
    render(gamePageElement());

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
    render(gamePageElement());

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

  it("leaves a held Enter to the focused option instead of confirming it or toggling auto-pass", async () => {
    // The chooser is open under a Priority prompt for the local seat, so the
    // real Space/Enter shortcut branch is live. A key already down when the
    // chooser opens auto-repeats; the repeat must neither activate the focused
    // row nor reach the shortcut listener behind the dialog.
    seedChooser();
    const user = userEvent.setup();
    render(gamePageElement());
    const option = await focusedChooserOption();

    fireEvent.keyDown(option, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(option, { key: "Enter", code: "Enter", repeat: true });
    fireEvent.click(option);

    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).not.toBeNull();

    // A repeat that lands outside the dialog (focus not yet handed over, or
    // the row it started on is gone) reaches the window listener, not the
    // FocusScope. It must still not toggle auto-pass while the chooser is open.
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", repeat: true }),
      );
    });
    expect(dispatchActionMock).not.toHaveBeenCalledWith({ type: "PassPriority" });
    expect(dispatchActionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );

    // Releasing the key re-arms it: a fresh press confirms as before.
    fireEvent.keyUp(option, { key: "Enter", code: "Enter" });
    fireEvent.keyUp(window, { key: "Enter", code: "Enter" });
    await user.keyboard("{Enter}");

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(ACTIVATION_ACTION);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("leaves a held Space to the focused option instead of passing priority", async () => {
    // Same Priority prompt and same held key, but Space is the shortcut's other
    // activation key. With the chooser open it must not reach PassPriority.
    seedChooser();
    const user = userEvent.setup();
    render(gamePageElement());
    const option = await focusedChooserOption();

    fireEvent.keyDown(option, { key: " ", code: "Space" });
    fireEvent.keyDown(option, { key: " ", code: "Space", repeat: true });
    fireEvent.click(option);

    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).not.toBeNull();

    // The repeat outside the dialog is the one that would otherwise reach
    // PassPriority. Removing the guard must fail this assertion.
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", code: "Space", repeat: true }),
      );
    });
    expect(dispatchActionMock).not.toHaveBeenCalledWith({ type: "PassPriority" });
    expect(dispatchActionMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );

    fireEvent.keyUp(option, { key: " ", code: "Space" });
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    await user.keyboard(" ");

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(ACTIVATION_ACTION);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("clears a chooser whose object vanished, and Enter then reaches the shortcut", async () => {
    seedChooser();
    const view = render(gamePageElement());
    await focusedChooserOption();

    // The prompt names an object the board no longer has — an undo or restore
    // replaced the game underneath it. Rendering the board without that object
    // must drop the prompt rather than leave its overlay swallowing input.
    const state = storeOverrides.gameState as GameState;
    const remainingObjects = { ...state.objects };
    delete remainingObjects[ENGINE_ID];
    storeOverrides.gameState = { ...state, objects: remainingObjects };
    view.rerender(gamePageElement());

    await waitFor(() => expect(useUiStore.getState().pendingAbilityChoice).toBeNull());

    // With the chooser gone, Enter is an ordinary shortcut again.
    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    act(() => {
      window.dispatchEvent(enter);
    });

    expect(enter.defaultPrevented).toBe(true);
    expect(dispatchActionMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "SetAutoPass" }),
    );
  });

  it("cancels the chooser on Escape", async () => {
    seedChooser();
    render(gamePageElement());
    await focusedChooserOption();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it("keeps Tab and Shift+Tab inside the chooser instead of reaching the real Pass Priority button", async () => {
    seedChooser();
    // The priority button only reads "Pass Priority" when the local seat is
    // not the active player; the chooser itself is unaffected.
    const state = storeOverrides.gameState as GameState;
    storeOverrides.gameState = { ...state, active_player: 1 };
    render(gamePageElement());
    await focusedChooserOption();

    const passPriority = screen.getByRole("button", { name: /Pass Priority/ });
    const dialog = screen.getByRole("dialog");

    // One more pass than there are tab stops proves the cycle wraps both ways
    // without stepping onto the board control behind the dialog.
    const stops = within(dialog).getAllByRole("button").length;
    for (const shiftKey of [false, true]) {
      for (let press = 0; press < stops + 1; press += 1) {
        fireEvent.keyDown(document.activeElement ?? document.body, { key: "Tab", shiftKey });
        expect(dialog.contains(document.activeElement as Node)).toBe(true);
        expect(passPriority).not.toHaveFocus();
      }
    }
  });
});
