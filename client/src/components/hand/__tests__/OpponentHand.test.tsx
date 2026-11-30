import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import {
  buildGameObjectWithCoreTypes,
  buildObjectMap,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
} from "../../../test/factories/gameStateFactory.ts";
import {
  OPPONENT_HAND_VERTICAL_SCALE,
  handFanGeometry,
  handFanVerticalMetrics,
} from "../handFanPresentation.ts";
import { OpponentHand } from "../OpponentHand.tsx";

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: (cardName: string) => ({
    src: cardName && cardName !== "Missing art" ? `${cardName}.png` : null,
    isLoading: false,
  }),
  useCardBackImage: () => ({
    src: "card-back.png",
    isLoading: false,
  }),
}));

function cardObject(id: number, owner: number, name: string) {
  return buildGameObjectWithCoreTypes(["Creature"], {
    id,
    card_id: id,
    owner,
    controller: owner,
    zone: "Hand",
    name,
    timestamp: id,
    entered_battlefield_turn: null,
  });
}

function createGameState() {
  const focusedCard = cardObject(11, 1, "Focused Opponent Card");
  const explicitCard = cardObject(22, 2, "Explicit Opponent Card");
  return buildGameState({
    players: buildPlayers([
      0,
      { id: 1, hand: [focusedCard.id] },
      { id: 2, hand: [explicitCard.id] },
    ]),
    objects: buildObjectMap(focusedCard, explicitCard),
    battlefield: [],
    exile: [],
    stack: [],
    waiting_for: buildPriorityWaitingFor(),
    seat_order: [0, 1, 2],
    eliminated_players: [],
  });
}

describe("OpponentHand", () => {
  beforeEach(() => {
    useGameStore.setState({
      gameMode: "local",
      gameState: createGameState(),
    });
    useUiStore.setState({ focusedOpponent: 1 });
    usePreferencesStore.setState({
      animationSpeedMultiplier: 1,
      pacingMultipliers: { effects: 1, combat: 1, banners: 1 },
    });
  });

  afterEach(() => {
    cleanup();
    usePreferencesStore.setState({
      animationSpeedMultiplier: 1,
      pacingMultipliers: { effects: 1, combat: 1, banners: 1 },
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 768,
    });
  });

  it("uses explicit playerId instead of focusedOpponent", () => {
    const state = createGameState();
    useGameStore.setState({
      gameState: {
        ...state,
        objects: {
          ...state.objects,
          11: { ...state.objects[11], display_visible_to_viewer: true },
          22: { ...state.objects[22], display_visible_to_viewer: true },
        },
      },
    });
    render(<OpponentHand playerId={2} />);

    expect(screen.getByAltText("Explicit Opponent Card")).toBeInTheDocument();
    expect(screen.queryByAltText("Focused Opponent Card")).toBeNull();
  });

  it("mirrors the shared wide, shallow hand fan geometry", () => {
    const cards = Array.from({ length: 8 }, (_, index) =>
      cardObject(100 + index, 1, `Opponent Card ${index + 1}`),
    );
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([0, { id: 1, hand: cards.map((card) => card.id) }]),
        objects: buildObjectMap(...cards),
        battlefield: [],
        exile: [],
        stack: [],
        waiting_for: buildPriorityWaitingFor(),
        seat_order: [0, 1],
        eliminated_players: [],
      }),
    });

    const { container } = render(<OpponentHand playerId={1} />);
    const renderedCards = Array.from(
      container.querySelectorAll<HTMLElement>("[data-opponent-hand-card]"),
    );
    const verticalMetrics = handFanVerticalMetrics(false, OPPONENT_HAND_VERTICAL_SCALE);
    const expectedFan = handFanGeometry(
      cards.length,
      "--opponent-hand-card-w",
      verticalMetrics.arcScale,
    );

    expect(renderedCards).toHaveLength(cards.length);
    renderedCards.forEach((card, index) => {
      expect(Number(card.dataset.handRotation)).toBeCloseTo(-expectedFan.rotation(index));
      expect(Number(card.dataset.handArc)).toBeCloseTo(expectedFan.arc(index));
    });
  });

  it("scales the mirrored fan depth on compact-height screens", () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 440,
    });
    const cards = Array.from({ length: 8 }, (_, index) =>
      cardObject(200 + index, 1, `Compact Opponent Card ${index + 1}`),
    );
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([0, { id: 1, hand: cards.map((card) => card.id) }]),
        objects: buildObjectMap(...cards),
        battlefield: [],
        exile: [],
        stack: [],
        waiting_for: buildPriorityWaitingFor(),
        seat_order: [0, 1],
        eliminated_players: [],
      }),
    });

    const { container } = render(<OpponentHand playerId={1} />);
    const firstCard = container.querySelector<HTMLElement>("[data-opponent-hand-card]");

    expect(Number(firstCard?.dataset.handArc)).toBeCloseTo(
      16 * OPPONENT_HAND_VERTICAL_SCALE,
    );
  });

  it("shows a card when Rust projects its display visibility", () => {
    const state = createGameState();
    useGameStore.setState({
      gameState: {
        ...state,
        objects: {
          ...state.objects,
          22: { ...state.objects[22], display_visible_to_viewer: true },
        },
      },
    });

    render(<OpponentHand playerId={2} />);

    expect(screen.getByAltText("Explicit Opponent Card")).toBeInTheDocument();
  });

  it("lets the split fan inspect a revealed card's text fallback but not its hidden neighbor", () => {
    const shown = { ...cardObject(11, 1, "Missing art"), display_visible_to_viewer: true };
    const hidden = { ...cardObject(12, 1, "Secret"), display_visible_to_viewer: false };
    usePreferencesStore.setState({ cardPreviewHoverDelayMs: 0 });
    useUiStore.getState().dismissPreview();
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([0, { id: 1, hand: [11, 12] }]),
        objects: buildObjectMap(shown, hidden),
      }),
    });
    const { container } = render(<OpponentHand layout="split" playerId={1} />);
    const face = screen.getByRole("img", { name: "Missing art" });
    expect(face.closest("[data-card-hover]")).toHaveClass("pointer-events-auto");
    expect(container.querySelector('[data-opponent-hand-card="12"] [data-card-hover]')).toBeNull();
    fireEvent.pointerEnter(face, { pointerType: "pen" });
    expect(useUiStore.getState().inspectedObjectId).toBe(11);
    useUiStore.getState().dismissPreview();
  });

  it("does not reconstruct visibility from a private-look payload", () => {
    useGameStore.setState({
      gameState: { ...createGameState(), private_look_player: 1, private_look_ids: [22] },
    });

    render(<OpponentHand playerId={2} />);

    expect(screen.queryByAltText("Explicit Opponent Card")).toBeNull();
  });

  describe("flight veil", () => {
    const CARD = 11;
    const cardSelector = `[data-opponent-hand-card="${CARD}"]`;

    function cardNode(container: HTMLElement) {
      return container.querySelector<HTMLElement>(cardSelector);
    }

    beforeEach(() => {
      useAnimationStore.getState().clearQueue();
    });

    afterEach(() => {
      useAnimationStore.getState().clearQueue();
    });

    it("mounts hidden with no entrance when its object is already flight-veiled", () => {
      useAnimationStore.getState().veilFlight(CARD);

      const { container } = render(<OpponentHand playerId={1} />);

      expect(cardNode(container)!.style.visibility).toBe("hidden");
      expect(cardNode(container)!.style.opacity).toBe("1");
      // A face-down card stays face down while veiled.
      expect(screen.queryByAltText("Focused Opponent Card")).toBeNull();
    });

    it("keeps today's entrance when it mounts unveiled", () => {
      const { container } = render(<OpponentHand playerId={1} />);

      expect(cardNode(container)!.style.opacity).toBe("0");
      expect(cardNode(container)!.style.transform).toBe("translateY(-60px)");
      expect(cardNode(container)!.style.visibility).toBe("");
    });

    it("mounts at rest at speed 0, when no flight will veil it", () => {
      // Speed 0 queues no presentation at all, so the card must not play its
      // entrance on a draw either.
      usePreferencesStore.setState({ animationSpeedMultiplier: 0 });

      const { container } = render(<OpponentHand playerId={1} />);

      expect(cardNode(container)!.style.opacity).toBe("1");
      expect(cardNode(container)!.style.transform).not.toBe("translateY(-60px)");
    });

    it("mounts at rest at zero effects pacing, when no flight is presented", () => {
      // A zero effects pacing drops the draw before its choreography takes a
      // veil, so nothing would ever unveil a mounting card.
      usePreferencesStore.setState({
        pacingMultipliers: { effects: 0, combat: 1, banners: 1 },
      });

      const { container } = render(<OpponentHand playerId={1} />);

      expect(cardNode(container)!.style.opacity).toBe("1");
      expect(cardNode(container)!.style.transform).not.toBe("translateY(-60px)");
    });

    it("shows without replaying the entrance once the flight releases it", () => {
      useAnimationStore.getState().veilFlight(CARD);
      const { container } = render(<OpponentHand playerId={1} />);

      act(() => useAnimationStore.getState().unveilFlight(CARD));

      expect(cardNode(container)!.style.visibility).toBe("");
      expect(cardNode(container)!.style.opacity).toBe("1");
    });

    it("stays hidden through an exit that began while veiled", () => {
      useAnimationStore.getState().veilFlight(CARD);
      const { container } = render(<OpponentHand playerId={1} />);

      const state = createGameState();
      act(() => {
        useGameStore.setState({
          gameState: {
            ...state,
            players: state.players.map((player) =>
              player.id === 1 ? { ...player, hand: [] } : player,
            ),
          },
        });
      });
      act(() => useAnimationStore.getState().unveilFlight(CARD));

      // Still mounted: the exit animation is running.
      expect(cardNode(container)).not.toBeNull();
      expect(cardNode(container)!.style.visibility).toBe("hidden");
    });

    it("addresses the card by a zone-scoped anchor, not an inspection attribute", () => {
      const { container } = render(<OpponentHand playerId={1} />);

      const matches = container.querySelectorAll(cardSelector);
      expect(matches).toHaveLength(1);
      expect(matches[0]).not.toHaveAttribute("data-object-id");
    });
  });
});
