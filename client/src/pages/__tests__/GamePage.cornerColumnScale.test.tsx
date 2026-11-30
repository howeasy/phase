/**
 * The desktop corner column reserves its width for the hand. The rail is a Flex
 * Layout widget whose whole box can be scaled up to 2x (`setFlexScale` clamps
 * at 2), and it grows inward from its docked bottom-right corner — so at 2x it
 * covers the right of the fan unless the hand reserve follows the scale. The
 * bottom-left pile cluster is the same class of box (`scaleKey="playerPiles"`)
 * and reserves the hand's left.
 *
 * Two halves, both required: `GamePage` publishes the rail's and the pile
 * cluster's stored scales, and `index.css`'s desktop `[data-corner-column]`
 * rule re-derives the reserves (and the fan budget, and through PlayerArea the
 * plate shift) from them on the same element. The `:root` copies alone would
 * keep the fixed 300px, because a custom property's `var()`s resolve where the
 * property is declared.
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

  it("docks the slim bar under the hand and keeps the player row height unchanged", () => {
    renderGamePage();

    const row = document.querySelector<HTMLElement>('[data-flex-zone="player-row"]');
    expect(row?.style.getPropertyValue("height")).toBe("var(--game-player-row-height)");

    // The hand band is lifted so its bottom edge is the bar's top edge. It is
    // not clipped: resting cards run on behind the bar, and the bar's layer
    // covers them. No drag changes the band any more.
    const handRow = document.querySelector<HTMLElement>('[data-flex-zone="playerHandRow"]');
    const band = handRow?.parentElement;
    expect(band?.style.getPropertyValue("bottom")).toBe(
      "calc(var(--player-bar-clearance, 0px) + var(--hand-card-h, 0px) * 0.25)",
    );
    expect(band?.style.getPropertyValue("height")).toBe("var(--game-player-row-height)");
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
    expect(band?.style.getPropertyValue("bottom")).toBe(
      "calc(var(--player-bar-clearance, 0px) + var(--hand-card-h, 0px) * 0.25)",
    );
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

  it("lifts the hand by exactly the bar's height and bottom gap, not a pixel more", () => {
    // index.css has several `:root` blocks (the game tokens are not the first),
    // so the assertions must pick the one that declares the bar tokens rather
    // than the file's first `:root`.
    const rootBlocks = [...STYLESHEET.matchAll(/:root\s*\{([\s\S]*?)\n\}/g)].map(
      (match) => match[1],
    );
    const root = rootBlocks.find((block) => block.includes("--player-bar-height"));
    expect(root, "a :root block declares the bar tokens").toBeDefined();
    expect(root).toContain("--player-bar-height: 0px;");
    const desktop = STYLESHEET.match(/@media \(min-width: 64rem\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(desktop).toContain("--player-bar-height: 50px;");
    expect(desktop).toContain("--player-bar-bottom: 6px;");
    // The band's bottom edge is the bar's top edge: the clearance is exactly
    // the bar plus its bottom gap, with no extra cut gap above it.
    expect(desktop).toContain(
      "--player-bar-clearance: calc(var(--player-bar-height) + var(--player-bar-bottom))",
    );
    expect(desktop).not.toContain("--player-bar-clearance: calc(var(--player-bar-height) + var(--player-bar-bottom) + 6px)");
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

  it("publishes the pile cluster's stored box scale and reserves it on the hand row", () => {
    renderGamePage();

    const container = document.querySelector<HTMLElement>("[data-corner-column]");
    expect(container?.style.getPropertyValue("--player-piles-widget-scale")).toBe("1");
    const row = document.querySelector<HTMLElement>('[data-flex-zone="playerHandRow"]');
    expect(row?.style.getPropertyValue("padding-left")).toBe("var(--hand-piles-reserve, 0px)");

    act(() => setPilesScale(2));
    expect(container?.style.getPropertyValue("--player-piles-widget-scale")).toBe("2");
  });

  it("re-derives the reserves, the plate shift and the fan budget on the desktop", () => {
    // Below `lg` and by default the left reserve is zero.
    expect(STYLESHEET).toContain("--hand-piles-reserve: 0px;");

    const desktop = STYLESHEET.match(/@media \(min-width: 64rem\) \{([\s\S]*?)\n\}/);
    expect(desktop, "the desktop corner block exists").not.toBeNull();

    const rule = desktop?.[1].match(/\[data-corner-column\]\s*\{([^}]*)\}/);
    expect(rule, "the desktop block re-derives on the game container").not.toBeNull();

    const body = (rule?.[1] ?? "").replace(/\s+/g, " ");
    expect(body).toContain("--corner-column-width: 300px");
    expect(body).toContain("--corner-hand-reserve: calc(var(--corner-column-width) + 1rem)");
    // Three piles, two 0.5rem gaps, 0.75rem padding both sides, at the widget scale.
    expect(body).toMatch(
      /--hand-piles-reserve: calc\( \(3 \* max\(clamp\(45px, 4\.5vw, 70px\), min\(6\.48vh, 3\.65vw\)\) \+ 2\.5rem\) \* var\(--player-piles-widget-scale, 1\) \)/,
    );
    // The piles and the log come out of the budget, with a 12rem floor.
    expect(body).toMatch(
      /--hand-fan-width-budget: max\( 12rem, calc\( 100vw - var\(--game-log-width, 0px\) - var\(--corner-hand-reserve\) - var\(--hand-piles-reserve\) - 1rem \) \)/,
    );
  });

  it("keeps the left reserve for a spectator and drops only the corner reserve", () => {
    act(() => useMultiplayerStore.setState({ isSpectator: true }));
    renderGamePage();
    // The page restores the saved panel choice on mount, so close it after.
    act(() => useUiStore.setState({ logPanelOpen: false }));

    const container = document.querySelector<HTMLElement>("[data-corner-column]");
    expect(container?.style.getPropertyValue("--corner-column-width")).toBe("0px");
    expect(container?.style.getPropertyValue("--corner-hand-reserve")).toBe("0px");
    // The pile scale is still published, so the desktop rule derives the left
    // reserve and subtracts it (plus the log) from the budget.
    expect(container?.style.getPropertyValue("--player-piles-widget-scale")).toBe("1");
    expect(container?.style.getPropertyValue("--game-log-width")).toBe("0px");

    act(() => useUiStore.setState({ logPanelOpen: true }));
    expect(container?.style.getPropertyValue("--game-log-width")).toBe("20rem");
    act(() => useUiStore.setState({ logPanelOpen: false }));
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
