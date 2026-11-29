/**
 * The desktop corner column reserves its width for the hand. The rail is a Flex
 * Layout widget whose whole box can be scaled up to 2x (`setFlexScale` clamps
 * at 2), and it grows inward from its docked bottom-right corner — so at 2x it
 * covers the right of the fan unless the hand reserve follows the scale.
 *
 * Two halves, both required: `GamePage` publishes the rail's stored scale as
 * the container's `--corner-column-width`, and `index.css`'s desktop
 * `[data-corner-column]` rule re-derives the reserve (and the fan budget, and
 * through PlayerArea the plate shift) from that width on the same element.
 * The `:root` copies alone would keep the fixed 300px, because a custom
 * property's `var()`s resolve where the property is declared.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";

import { useGameStore } from "../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import {
  buildPriorityWaitingFor,
  gameStateFactory,
} from "../../test/factories/gameStateFactory.ts";
import { GamePage } from "../GamePage.tsx";

const { dispatchMock } = vi.hoisted(() => ({ dispatchMock: vi.fn() }));

vi.mock("../../providers/GameProvider.tsx", () => ({
  GameProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../../game/sessionCleanup.ts", () => ({ clearPromptOverlayState: vi.fn() }));
vi.mock("../../hooks/useGameDispatch.ts", () => ({ useGameDispatch: () => dispatchMock }));
vi.mock("../../game/dispatch.ts", () => ({
  dispatchAction: vi.fn(),
  dispatchResolveAll: vi.fn(),
  processRemoteUpdate: vi.fn(),
  restoreGameState: vi.fn(),
  currentSnapshot: new Map(),
}));
vi.mock("../../hooks/useCardImage.ts", () => ({
  useCardImage: vi.fn(() => ({ src: null, isLoading: false, isRotated: false, isFlip: false })),
}));
vi.mock("../../hooks/useIsMobile.ts", () => ({
  useIsMobile: () => false,
  useIsCompactHeight: () => false,
}));
vi.mock("../../audio/useAudioContext.ts", () => ({ useAudioContext: () => undefined }));
vi.mock("../../hooks/useGameplayPreferencesSync.ts", () => ({
  useGameplayPreferencesSync: () => undefined,
}));
vi.mock("../../hooks/useCardDataMeta.ts", () => ({
  useCardDataMeta: () => null,
  formatRelativeDate: () => "",
}));
vi.mock("../../components/board/BattlefieldBackground.tsx", () => ({
  BattlefieldBackground: () => null,
}));
vi.mock("../../components/stack/StackDisplay.tsx", () => ({ StackDisplay: () => null }));
vi.mock("../../components/debug/DebugPanel.tsx", () => ({ DebugPanel: () => null }));
vi.mock("../../components/hud/HUD.tsx", () => ({ HUD: () => null }));
vi.mock("../../components/board/GameBoard.tsx", () => ({ GameBoard: () => null }));
vi.mock("../../components/modal/EngineLostModal.tsx", () => ({ EngineLostModal: () => null }));
vi.mock("../../components/modal/CardDataMissingModal.tsx", () => ({
  CardDataMissingModal: () => null,
}));
vi.mock("../../components/multiplayer/ConcedeDialog.tsx", () => ({ ConcedeDialog: () => null }));
vi.mock("../../components/chrome/GameMenu.tsx", () => ({ GameMenu: () => null }));
vi.mock("../../stores/draftStore.ts", () => ({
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
vi.mock("../../services/quickDraftPersistence.ts", () => ({
  loadActiveQuickDraft: vi.fn(() => null),
  saveQuickDraftRun: vi.fn(),
  deleteQuickDraftRun: vi.fn(),
}));
vi.mock("../../adapter/draft-adapter.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../adapter/draft-adapter.ts")>()),
  createDraftAdapter: vi.fn(),
}));

// Resolved from this file's path: Vite rewrites `new URL("<relative>",
// import.meta.url)` to a root-relative URL, which readFileSync cannot open.
const STYLESHEET = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../index.css"),
  "utf8",
);

function setRailScale(scale: number) {
  usePreferencesStore.setState((state) => ({
    flexLayout: { ...state.flexLayout, scales: { ...state.flexLayout.scales, actionRail: scale } },
  }));
}

function renderGamePage() {
  return render(
    <MemoryRouter initialEntries={["/game/corner-column?mode=join"]}>
      <Routes>
        <Route path="/game/:id" element={<GamePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("GamePage corner column", () => {
  beforeEach(() => {
    act(() => {
      const waitingFor = buildPriorityWaitingFor({ data: { player: 0 } });
      const gameState = gameStateFactory.withPlayers(0, 1).waitingFor(waitingFor).build();
      useGameStore.setState({
        gameId: "corner-column",
        gameMode: "online",
        gameState,
        waitingFor,
        legalActions: [],
      });
      useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false });
      setRailScale(1);
      useUiStore.setState({ fullControl: false });
    });
  });

  afterEach(() => {
    cleanup();
    act(() => {
      useGameStore.setState({
        gameId: null,
        gameState: null,
        waitingFor: null,
        adapter: null,
        legalActions: [],
      });
      useMultiplayerStore.setState({ activePlayerId: null, isSpectator: false });
      setRailScale(1);
    });
  });

  it("publishes the rail's stored box scale as the hand reserve's base width", () => {
    renderGamePage();

    const container = document.querySelector<HTMLElement>("[data-corner-column]");
    expect(container).not.toBeNull();
    expect(container?.style.getPropertyValue("--corner-column-width")).toBe("calc(300px * 1)");

    act(() => setRailScale(1.5));
    expect(container?.style.getPropertyValue("--corner-column-width")).toBe("calc(300px * 1.5)");

    act(() => setRailScale(2));
    expect(container?.style.getPropertyValue("--corner-column-width")).toBe("calc(300px * 2)");
  });

  it("re-derives the reserve, the plate shift and the fan budget from that width on the desktop", () => {
    const desktop = STYLESHEET.match(/@media \(min-width: 64rem\) \{([\s\S]*?)\n\}/);
    expect(desktop, "the desktop corner block exists").not.toBeNull();

    const rule = desktop?.[1].match(/\[data-corner-column\]\s*\{([^}]*)\}/);
    expect(rule, "the desktop block re-derives on the game container").not.toBeNull();

    const body = rule?.[1] ?? "";
    expect(body).toContain("--corner-column-width: 300px");
    expect(body).toContain("--corner-hand-reserve: calc(var(--corner-column-width) + 1rem)");
    expect(body).toContain(
      "--hand-fan-width-budget: calc(100vw - var(--game-log-width, 0px) - var(--corner-hand-reserve) - 1rem)",
    );
  });

  it("takes the docked game log's width out of the fan budget while it is open", () => {
    renderGamePage();
    // The page restores the saved panel choice on mount, so close it after.
    act(() => useUiStore.setState({ logPanelOpen: false }));

    const container = document.querySelector<HTMLElement>("[data-corner-column]");
    expect(container?.style.getPropertyValue("--game-log-width")).toBe("0px");

    act(() => useUiStore.getState().toggleLogPanel());
    expect(container?.style.getPropertyValue("--game-log-width")).toBe("20rem");

    act(() => useUiStore.setState({ logPanelOpen: false }));
  });
});
