import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";

import { useGameStore } from "../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { GAME_Z } from "../../constants/ui.ts";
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


function setRailScale(scale: number) {
  usePreferencesStore.setState((state) => ({
    flexLayout: { ...state.flexLayout, scales: { ...state.flexLayout.scales, actionRail: scale } },
  }));
}

function setPilesScale(scale: number) {
  usePreferencesStore.setState((state) => ({
    flexLayout: { ...state.flexLayout, scales: { ...state.flexLayout.scales, playerPiles: scale } },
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
      setPilesScale(1);
      useUiStore.setState({ isDragging: false, cardCarrySettleOwners: new Set() });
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
      setPilesScale(1);
    });
  });

  it("docks the slim bar in the hand's track with the same left and right reserves", () => {
    renderGamePage();

    const row = document.querySelector<HTMLElement>('[data-flex-zone="player-row"]');
    const handRow = document.querySelector<HTMLElement>('[data-flex-zone="playerHandRow"]');
    const band = handRow?.parentElement;
    expect(band?.style.getPropertyValue("clip-path")).toBe("");
    expect(band?.style.getPropertyValue("z-index")).toBe("");
    expect(band).not.toHaveClass("z-[31]");
    expect(row).toHaveClass("pointer-events-none");

    // The HUD is one content-sized Flex Layout widget in the bar layer, which
    // sits above resting hand cards and below a hovered/selected/carried one.
    const hud = document.querySelector<HTMLElement>('[data-flex-zone="playerHud"]');
    expect(hud).not.toBeNull();
    expect(hud?.querySelector("[data-player-hud]")).not.toBeNull();
    expect(hud?.parentElement?.style.getPropertyValue("bottom")).toBe(
      "var(--player-bar-bottom, 0px)",
    );
    expect(hud?.parentElement?.style.getPropertyValue("z-index")).toBe(String(GAME_Z.slimBar));
    expect(hud?.parentElement?.className ?? "").not.toContain("z-40");
    expect(hud?.parentElement?.style.getPropertyValue("padding-left")).toBe(
      "var(--hand-piles-reserve, 0px)",
    );
    expect(hud?.parentElement?.style.getPropertyValue("padding-right")).toBe(
      "var(--corner-hand-reserve, 0px)",
    );
  });

  it("leaves the hand band untouched while a card gesture is held", () => {
    renderGamePage();
    const band = document
      .querySelector<HTMLElement>('[data-flex-zone="playerHandRow"]')
      ?.parentElement;
    expect(band).not.toBeNull();

    // A hand, wing or commander drag must not move the resting hand over or
    // under the bar: its own card carries the lift, the band does not.
    act(() => useUiStore.setState({ isDragging: true }));
    expect(band?.style.getPropertyValue("clip-path")).toBe("");
    expect(band?.style.getPropertyValue("z-index")).toBe("");
    act(() => useUiStore.setState({ isDragging: false }));
  });

  it("stops the board column clipping only while a card is carried", () => {
    renderGamePage();
    const column = document.querySelector<HTMLElement>("[data-corner-column]");
    expect(column).not.toBeNull();
    // At rest the column paints-contains its board chrome, out of the log's way.
    expect(column?.className).toContain("overflow-hidden");
    expect(column?.className).toContain("contain-paint");
    expect(column?.getAttribute("data-card-carried")).toBeNull();

    // A carried card, its tilt and its shadow may leave the column (the log is
    // outside it), so the column neither clips nor hides behind the log.
    act(() => useUiStore.setState({ isDragging: true }));
    expect(column?.className).not.toContain("overflow-hidden");
    expect(column?.className).not.toContain("contain-paint");
    // It keeps a containing block for its fixed children, and rises over the
    // docked log, whose layer is the slim bar's sibling at 40.
    expect(column?.className).toContain("contain-layout");
    expect(column?.getAttribute("data-card-carried")).toBe("true");
    expect(column?.style.getPropertyValue("z-index")).toBe(String(GAME_Z.handDrag));

    act(() => useUiStore.setState({ isDragging: false }));
    expect(column?.className).toContain("overflow-hidden");
    expect(column?.className).toContain("contain-paint");
    expect(column?.style.getPropertyValue("z-index")).toBe("");
  });

  it("keeps the board column unclipped until a released carry settles", () => {
    renderGamePage();
    const column = document.querySelector<HTMLElement>("[data-corner-column]");
    act(() => {
      useUiStore.getState().acquireCardCarrySettle("returning-card");
      useUiStore.setState({ isDragging: false });
    });
    // The return's tail still travels after the pointer is up; clipping it at
    // release would cut the card and its shadow at the column edge.
    expect(column?.className).not.toContain("overflow-hidden");
    expect(column?.className).not.toContain("contain-paint");
    expect(column?.style.getPropertyValue("z-index")).toBe(String(GAME_Z.handDrag));

    act(() => useUiStore.getState().releaseCardCarrySettle("returning-card"));
    expect(column?.className).toContain("overflow-hidden");
    expect(column?.className).toContain("contain-paint");
    expect(column?.style.getPropertyValue("z-index")).toBe("");
  });


  it("clears the complete corner widget and follows its visual box across a log-docked board", async () => {
    let railLeft = 1900;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      switch (this.dataset.flexZone) {
        case "player-row": return new DOMRect(320, 1180, 2240, 260);
        case "actionRail": return new DOMRect(railLeft, 720, 600, 700);
        case "playerPiles": return new DOMRect(320, 1200, 360, 220);
        default: return new DOMRect();
      }
    });
    try {
      renderGamePage();
      const board = document.querySelector<HTMLElement>("[data-corner-column]")!;
      expect(board.style.getPropertyValue("--owner-right")).toBe("668px");
      expect(board.style.getPropertyValue("--hand-piles-reserve")).toBe("368px");
      expect(board.style.getPropertyValue("--corner-hand-reserve")).toBe("668px");

      railLeft = 400;
      board.querySelector<HTMLElement>('[data-flex-zone="actionRail"]')!.style.transform = "translateX(-1500px) scale(2)";
      await waitFor(() => expect(board.style.getPropertyValue("--owner-left")).toBe("688px"));
      expect(board.style.getPropertyValue("--hand-piles-reserve")).toBe("688px");
      expect(board.style.getPropertyValue("--corner-hand-reserve")).toBe("0px");
    } finally {
      rect.mockRestore();
    }
  });
});
