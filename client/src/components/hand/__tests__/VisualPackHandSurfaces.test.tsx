import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameAction, GameObject } from "../../../adapter/types.ts";
import { dispatchAction } from "../../../game/dispatch.ts";
import { useCardBackImage, useCardImage } from "../../../hooks/useCardImage.ts";
import { useCardHover } from "../../../hooks/useCardHover.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
} from "../../../test/factories/gameStateFactory.ts";
import { ZONE_THEME } from "../../../viewmodel/zoneAffordance.ts";
import { CompanionFanCard } from "../CompanionFanCard.tsx";
import { MobileHandDrawer } from "../MobileHandDrawer.tsx";
import { OpponentHand } from "../OpponentHand.tsx";

vi.mock("../../../game/dispatch.ts", () => ({
  dispatchAction: vi.fn(),
  dispatchInteraction: vi.fn(),
}));

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardBackImage: vi.fn(() => ({ src: "installed-back.png", isLoading: false })),
  useCardImage: vi.fn(),
}));
vi.mock("../../../hooks/useCardHover.ts", () => ({
  useCardHover: vi.fn(() => ({ handlers: {}, firedRef: { current: false } })),
}));

const mockUseCardImage = vi.mocked(useCardImage);
const mockUseCardBackImage = vi.mocked(useCardBackImage);
const mockUseCardHover = vi.mocked(useCardHover);

function secretOpponent(): GameObject {
  return buildGameObject({
    id: 22,
    card_id: 22,
    owner: 1,
    controller: 1,
    zone: "Hand",
    name: "SECRET FACE",
    printed_ref: { oracle_id: "secret-oracle", face_name: "SECRET FACE" },
    token_image_ref: {
      scryfall_id: "secret-printing",
      scryfall_oracle_id: "secret-token-oracle",
      face_name: "SECRET TOKEN",
      preset_id: "secret-preset",
    },
  });
}

function seed(object: GameObject): void {
  useGameStore.setState({
    gameMode: "local",
    gameState: buildGameState({
      players: buildPlayers([0, { id: 1, hand: [object.id] }]),
      objects: buildObjectMap(object),
      seat_order: [0, 1],
    }),
  });
  useUiStore.setState({ focusedOpponent: 1 });
}

beforeEach(() => seed(secretOpponent()));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useUiStore.setState({ mobileHandOpen: false, focusedOpponent: null, previewSource: null });
});

describe("visual-pack opponent hand boundary", () => {
  it("renders a fixed back without mounting face or hover authority", () => {
    const { container } = render(<OpponentHand playerId={1} />);

    expect(mockUseCardImage).not.toHaveBeenCalled();
    expect(mockUseCardHover).not.toHaveBeenCalled();
    expect(mockUseCardBackImage).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: "Card back" })).toHaveAttribute(
      "src",
      "installed-back.png",
    );
    expect(container.innerHTML).not.toContain("SECRET");
    expect(container.innerHTML).not.toContain("secret-oracle");
  });

  it("uses projected visible identity and never degrades a failed face into a back", () => {
    seed({ ...secretOpponent(), display_visible_to_viewer: true });
    const advanceFailedSource = vi.fn();
    mockUseCardImage.mockReturnValue({
      src: "installed-face.png",
      isLoading: false,
      isRotated: false,
      isFlip: false,
      rungs: { small: "installed-small.png", normal: "installed-normal.png" },
      advanceFailedSource,
    });

    const { rerender } = render(<OpponentHand playerId={1} />);
    expect(mockUseCardImage).toHaveBeenCalledWith("SECRET FACE", expect.objectContaining({
      size: "small",
      oracleId: "secret-oracle",
      faceName: "SECRET FACE",
    }));
    expect(mockUseCardHover).toHaveBeenCalledWith(22);
    expect(mockUseCardBackImage).not.toHaveBeenCalled();
    const image = screen.getByRole("img", { name: "SECRET FACE" });
    fireEvent.error(image);
    expect(advanceFailedSource).toHaveBeenCalledWith("installed-face.png");

    mockUseCardImage.mockReturnValue({
      src: null,
      isLoading: false,
      isRotated: false,
      isFlip: false,
    });
    rerender(<OpponentHand playerId={1} />);
    expect(screen.getByRole("img", { name: "SECRET FACE" })).toHaveTextContent("SECRET FACE");
    expect(mockUseCardBackImage).not.toHaveBeenCalled();
  });

  it("renders a back for an engine-redacted card instead of its placeholder name", () => {
    seed({ ...secretOpponent(), name: "Hidden Card", printed_ref: null, display_visible_to_viewer: false });

    render(<OpponentHand playerId={1} />);

    expect(mockUseCardImage).not.toHaveBeenCalled();
    expect(screen.getByRole("img", { name: "Card back" })).toBeInTheDocument();
    expect(screen.queryByText("Hidden Card")).toBeNull();
  });

  it("honors engine-projected visibility", () => {
    const projected = { ...secretOpponent(), display_visible_to_viewer: true };
    seed(projected);
    mockUseCardImage.mockReturnValue({
      src: "projected-face.png",
      isLoading: false,
      isRotated: false,
      isFlip: false,
    });

    render(<OpponentHand playerId={1} />);

    expect(mockUseCardImage).toHaveBeenCalledWith(
      "SECRET FACE",
      expect.objectContaining({ oracleId: "secret-oracle", faceName: "SECRET FACE" }),
    );
    expect(mockUseCardBackImage).not.toHaveBeenCalled();
  });
});

describe("visual-pack owned hand surfaces", () => {
  it("keeps companion normal rungs coupled and advances the exact source", () => {
    const advanceFailedSource = vi.fn();
    mockUseCardImage.mockReturnValue({
      src: "installed-companion-normal.png",
      isLoading: false,
      isRotated: false,
      isFlip: false,
      rungs: {
        small: "installed-companion-small.png",
        normal: "installed-companion-normal.png",
      },
      advanceFailedSource,
    });

    render(
      <CompanionFanCard
        companion={{ card: { card: { name: "Lurrus" }, count: 1 }, used: false }}
        canActivate={false}
        theme={ZONE_THEME.companion}
        rotation={0}
        arcOffset={0}
        restingY={0}
        hoverY={0}
        marginLeft={0}
        zIndex={1}
      />,
    );

    expect(mockUseCardImage).toHaveBeenCalledWith("Lurrus", { size: "normal" });
    const image = screen.getByRole("img", { name: "Lurrus" });
    expect(image).toHaveAttribute(
      "srcset",
      "installed-companion-small.png 146w, installed-companion-normal.png 488w",
    );
    fireEvent.error(image);
    expect(advanceFailedSource).toHaveBeenCalledWith("installed-companion-normal.png");
  });

  it("forwards the mobile hand object's current face and token provenance", () => {
    const token = buildGameObject({
      id: 31,
      owner: 0,
      controller: 0,
      zone: "Hand",
      name: "Localized Spirit",
      display_source: "Token",
      printed_ref: {
        oracle_id: "current-oracle",
        face_name: "Localized Spirit",
      },
      token_image_ref: {
        scryfall_id: "token-printing",
        scryfall_oracle_id: "token-oracle",
        face_name: "Spirit",
        preset_id: "token-preset",
      },
    });
    useGameStore.setState({
      gameMode: "local",
      gameState: buildGameState({
        players: buildPlayers([{ id: 0, hand: [token.id] }, 1]),
        objects: buildObjectMap(token),
        seat_order: [0, 1],
      }),
      legalActionsByObject: {},
      spellCosts: {},
    });
    useUiStore.setState({ mobileHandOpen: true });
    const advanceFailedSource = vi.fn();
    mockUseCardImage.mockReturnValue({
      src: "installed-token-normal.png",
      isLoading: false,
      isRotated: false,
      isFlip: false,
      rungs: { small: "installed-token-small.png", normal: "installed-token-normal.png" },
      advanceFailedSource,
    });

    render(<MobileHandDrawer />);

    expect(mockUseCardImage).toHaveBeenCalledWith(
      "Localized Spirit",
      expect.objectContaining({
        size: "normal",
        oracleId: "current-oracle",
        faceName: "Localized Spirit",
        isToken: true,
        tokenImageRef: expect.objectContaining({ scryfall_id: "token-printing" }),
      }),
    );
    const image = screen.getByRole("img", { name: "Localized Spirit" });
    expect(image).toHaveAttribute(
      "srcset",
      "installed-token-small.png 146w, installed-token-normal.png 488w",
    );
    fireEvent.error(image);
    expect(advanceFailedSource).toHaveBeenCalledWith("installed-token-normal.png");
  });

  it("closes and disables the mobile hand drawer when a local board choice begins", () => {
    const card = buildGameObject({
      id: 32,
      owner: 0,
      controller: 0,
      zone: "Hand",
      name: "Mobile Hand Card",
    });
    useGameStore.setState({
      gameMode: "local",
      gameState: buildGameState({
        players: buildPlayers([{ id: 0, hand: [card.id] }, 1]),
        objects: buildObjectMap(card),
        seat_order: [0, 1],
      }),
      legalActionsByObject: {},
      spellCosts: {},
    });
    useUiStore.setState({ mobileHandOpen: true });
    mockUseCardImage.mockReturnValue({
      src: "installed-hand-card.png",
      isLoading: false,
      isRotated: false,
      isFlip: false,
    });

    const { rerender } = render(<MobileHandDrawer />);
    expect(screen.getByRole("img", { name: "Mobile Hand Card" })).toBeInTheDocument();
    expect(mockUseCardHover).toHaveBeenCalledWith(card.id, "playerHand");
    useUiStore.setState({
      inspectedObjectId: card.id,
      previewSource: "playerHand",
      previewSticky: true,
    });

    rerender(<MobileHandDrawer interactionDisabled />);

    expect(screen.queryByRole("img", { name: "Mobile Hand Card" })).not.toBeInTheDocument();
    expect(useUiStore.getState().mobileHandOpen).toBe(false);
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
  });
});

/**
 * 441 — the mobile drawer routes a lone non-mana `ActivateAbility` to the
 * chooser while `confirmActivations` is on, and dispatches it while off.
 * The drawer itself gets no ring (spec §2: it closes when the chooser opens).
 * Synthetic fixture only: the hand card's activation costs mana, not {T} —
 * a tap cost cannot be paid from hand (the permanent is not on the battlefield)
 * — and names Hand as its activation zone (CR 113.6), so the engine would
 * publish it for this card. The seeded player holds the two colorless mana its
 * {2} cost requires, so the activation is payable.
 */
describe("mobile hand drawer activation confirm setting (441)", () => {
  function seedDrawerPinger(confirm: boolean) {
    const card = buildGameObject({
      id: 33,
      owner: 0,
      controller: 0,
      zone: "Hand",
      name: "Test Drawer Pinger",
      abilities: [
        {
          kind: "Activated",
          // CR 113.6: activated abilities default to functioning only on the
          // battlefield; a hand-zone activation must name Hand (the serialized
          // key is `activation_zone`, as `AbilityDefinition` emits it).
          activation_zone: "Hand",
          cost: { type: "Mana", cost: { type: "Cost", shards: [], generic: 2 } },
          description: "{2}: Test Drawer Pinger deals 1 damage.",
          effect: { type: "DealDamage" },
        },
      ] as GameObject["abilities"],
    });
    const action: GameAction = {
      type: "ActivateAbility",
      data: { source_id: card.id, ability_index: 0 },
    };
    const waitingFor = buildPriorityWaitingFor();
    useGameStore.setState({
      gameMode: "local",
      gameState: buildGameState({
        players: buildPlayers([
          {
            id: 0,
            hand: [card.id],
            // Payable: two colorless mana covers the {2} generic cost.
            mana_pool: {
              mana: [
                { color: "Colorless", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
                { color: "Colorless", source_id: 2, pip_id: 2, snow: false, restrictions: [] },
              ],
            },
          },
          1,
        ]),
        objects: buildObjectMap(card),
        seat_order: [0, 1],
        waiting_for: waitingFor,
      }),
      waitingFor,
      legalActions: [action],
      legalActionsByObject: { [String(card.id)]: [action] },
      spellCosts: {},
    });
    useUiStore.setState({ mobileHandOpen: true, pendingAbilityChoice: null });
    usePreferencesStore.setState({ confirmActivations: confirm });
    mockUseCardImage.mockReturnValue({
      src: "drawer-card.png",
      isLoading: false,
      isRotated: false,
      isFlip: false,
    });
    return { card, action };
  }

  beforeEach(() => {
    vi.mocked(dispatchAction).mockClear();
    usePreferencesStore.setState({ confirmActivations: false });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    usePreferencesStore.setState({ confirmActivations: false });
    useUiStore.setState({ mobileHandOpen: false, pendingAbilityChoice: null });
  });

  it("on: a lone non-mana ability opens the chooser instead of dispatching", () => {
    const { card, action } = seedDrawerPinger(true);

    const { container } = render(<MobileHandDrawer />);
    fireEvent.click(container.querySelector(`[data-object-id="${card.id}"]`) as HTMLElement);

    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: card.id,
      actions: [action],
    });
  });

  it("off: the same lone ability dispatches", () => {
    const { card, action } = seedDrawerPinger(false);

    const { container } = render(<MobileHandDrawer />);
    fireEvent.click(container.querySelector(`[data-object-id="${card.id}"]`) as HTMLElement);

    expect(dispatchAction).toHaveBeenCalledWith(action);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });
});
