import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HIDDEN_CARD_NAME,
  type GameAction,
  type GameObject,
} from "../../../adapter/types.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameObjectWithCoreTypes, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers, buildPriorityWaitingFor } from "../../../test/factories/gameStateFactory.ts";
import { LibraryPile } from "../LibraryPile.tsx";
import { ZoneViewer } from "../ZoneViewer.tsx";

vi.mock("../../../hooks/useCardImage", () => ({
  useCardBackImage: () => ({ src: "/test-card-back.png", isLoading: false }),
  useCardImage: () => ({ src: null, isLoading: false }),
}));

const dispatchMock = vi.fn(async () => undefined);

vi.mock("../../../hooks/useGameDispatch.ts", () => ({
  useGameDispatch: () => dispatchMock,
}));

function makeObject(
  id: number,
  name: string,
  overrides: Partial<GameObject> = {},
  coreTypes: string[] = ["Artifact"],
): GameObject {
  return buildGameObjectWithCoreTypes(coreTypes, {
    id,
    card_id: id,
    zone: "Library",
    name,
    mana_cost: { type: "Cost", shards: [], generic: 1 },
    timestamp: 1,
    entered_battlefield_turn: null,
    ...overrides,
  });
}

function setStore({
  topCardId = 42,
  topCardName = "Sol Ring",
  topOverrides,
  topCoreTypes,
  canPeek,
  actions,
  battlefieldObjects = [],
}: {
  topCardId?: number;
  topCardName?: string;
  topOverrides?: Partial<GameObject>;
  topCoreTypes?: string[];
  canPeek: boolean;
  actions: GameAction[];
  battlefieldObjects?: GameObject[];
}) {
  const top = makeObject(topCardId, topCardName, topOverrides, topCoreTypes);
  top.display_visible_to_viewer = canPeek;
  const gameState = buildGameState({
    active_player: 0,
    objects: buildObjectMap(top, ...battlefieldObjects),
    players: buildPlayers([
      {
        id: 0,
        library: [topCardId],
        can_look_at_top_of_library: canPeek,
      },
      {
        id: 1,
        can_look_at_top_of_library: false,
      },
    ]),
    battlefield: battlefieldObjects.map((object) => object.id),
    exile: [],
    stack: [],
    revealed_cards: [],
    waiting_for: buildPriorityWaitingFor(),
  });

  useGameStore.setState({
    gameState,
    waitingFor: gameState.waiting_for,
    legalActions: actions,
    legalActionsByObject: actions.length > 0 ? { [String(topCardId)]: actions } : {},
    spellCosts: {},
    gameMode: "ai",
  });
  useUiStore.setState({
    inspectedObjectId: null,
    previewSticky: false,
    pendingAbilityChoice: null,
  });
}

function castAction(objectId: number): GameAction {
  return {
    type: "CastSpell",
    data: { object_id: objectId, card_id: objectId, targets: [] },
  };
}

function playLandAction(objectId: number): GameAction {
  return {
    type: "PlayLand",
    data: { object_id: objectId, card_id: objectId },
  };
}

/**
 * Sol Ring's real printed mana ability (CR 605.1a): "{T}: Add {C}{C}."
 * `is_mana_ability` is the engine-derived flag. CR 702.170f plot-from-library
 * is appended after the printed abilities, so on Sol Ring it is
 * `ability_index: 1`.
 */
const SOL_RING_ABILITIES: GameObject["abilities"] = [
  {
    kind: "Activated",
    is_mana_ability: true,
    cost: { type: "Tap" },
    description: "{T}: Add {C}{C}.",
    effect: {
      type: "Mana",
      produced: { type: "Colorless", count: { type: "Fixed", value: 2 } },
    },
  },
];

/**
 * Dust Animus's real printed abilities (card-data): its Plot {1}{W} as written
 * on the card, an activated sorcery-speed hand-zone special action that exiles
 * the card as part of its cost. The runtime library plot is appended after it.
 */
const DUST_ANIMUS_ABILITIES: GameObject["abilities"] = [
  {
    kind: "Activated",
    effect: {
      type: "GrantCastingPermission",
      permission: { type: "Plotted", turn_plotted: 0 },
      target: { type: "SelfRef" },
    },
    cost: {
      type: "Composite",
      costs: [
        { type: "Mana", cost: { type: "Cost", shards: ["White"], generic: 1 } },
        { type: "Exile", count: 1, zone: "Hand", filter: { type: "SelfRef" } },
      ],
    },
    sub_ability: null,
    duration: null,
    target_prompt: null,
    activation_restrictions: [{ type: "AsSorcery" }],
    activation_zone: "Hand",
    condition: null,
    optional_targeting: false,
    optional: false,
    forward_result: false,
  },
];

/** Dust Animus printed entry replacement (jsonl): enters with counters if five untapped lands. */
const DUST_ANIMUS_REPLACEMENTS: GameObject["replacement_definitions"] = [
  {
    event: "Moved",
    execute: {
      kind: "Spell",
      effect: {
        type: "PutCounter",
        counter_type: "P1P1",
        count: {
          type: "Fixed",
          value: 2
        },
        target: {
          type: "SelfRef"
        }
      },
      cost: null,
      sub_ability: {
        kind: "Spell",
        effect: {
          type: "PutCounter",
          counter_type: "lifelink",
          count: {
            type: "Fixed",
            value: 1
          },
          target: {
            type: "SelfRef"
          }
        },
        cost: null,
        sub_ability: null,
        duration: null,
        description: null,
        target_prompt: null,
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false
      },
      duration: null,
      description: null,
      target_prompt: null,
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false
    },
    mode: {
      type: "Mandatory"
    },
    valid_card: {
      type: "SelfRef"
    },
    description: "If you control five or more untapped lands, ~ enters with two +1/+1 counters and a lifelink counter on it.",
    condition: {
      type: "OnlyIfQuantity",
      lhs: {
        type: "Ref",
        qty: {
          type: "ObjectCount",
          filter: {
            type: "Typed",
            type_filters: [
              "Land"
            ],
            controller: "You",
            properties: [
              {
                type: "Untapped"
              },
              {
                type: "InZone",
                zone: "Battlefield"
              }
            ]
          }
        }
      },
      comparator: "GE",
      rhs: {
        type: "Fixed",
        value: 5
      }
    },
    destination_zone: "Battlefield"
  }
];

/** Fblthp, the Lost printed triggers (jsonl). */
const FBLTHP_TRIGGERS: GameObject["trigger_definitions"] = [
  {
    mode: "ChangesZone",
    execute: {
      kind: "Spell",
      effect: {
        type: "Draw",
        count: {
          type: "Fixed",
          value: 1
        },
        target: {
          type: "Controller"
        }
      },
      cost: null,
      sub_ability: {
        kind: "Spell",
        effect: {
          type: "Draw",
          count: {
            type: "Fixed",
            value: 2
          },
          target: {
            type: "Controller"
          }
        },
        cost: null,
        sub_ability: null,
        duration: null,
        description: null,
        target_prompt: null,
        condition: {
          type: "ConditionInstead",
          inner: {
            type: "Or",
            conditions: [
              {
                type: "ZoneChangeObjectMatchesFilter",
                origin: "Library",
                destination: "Battlefield",
                filter: {
                  type: "Any"
                }
              },
              {
                type: "WasCast",
                zone: "Library"
              }
            ]
          }
        },
        optional_targeting: false,
        optional: false,
        forward_result: false
      },
      duration: null,
      description: null,
      target_prompt: null,
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false
    },
    valid_card: {
      type: "SelfRef"
    },
    origin: null,
    destination: "Battlefield",
    trigger_zones: [
      "Battlefield"
    ],
    phase: null,
    optional: false,
    damage_kind: "Any",
    secondary: false,
    valid_target: null,
    valid_source: null,
    description: "When ~ enters, draw a card. If it entered from your library or was cast from your library, draw two cards instead.",
    constraint: null,
    condition: null,
    batched: false
  },
  {
    mode: "BecomesTarget",
    execute: {
      kind: "Spell",
      effect: {
        type: "ChangeZone",
        origin: null,
        destination: "Library",
        target: {
          type: "SelfRef"
        },
        owner_library: true,
        library_shuffle: {
          type: "TerminalShuffle"
        },
        enter_transformed: false,
        enter_tapped: false,
        enters_attacking: false
      },
      cost: null,
      sub_ability: {
        kind: "Spell",
        effect: {
          type: "Shuffle",
          target: {
            type: "Owner"
          }
        },
        cost: null,
        sub_ability: null,
        duration: null,
        description: null,
        target_prompt: null,
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false
      },
      duration: null,
      description: null,
      target_prompt: null,
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false
    },
    valid_card: {
      type: "SelfRef"
    },
    origin: null,
    destination: null,
    trigger_zones: [
      "Battlefield"
    ],
    phase: null,
    optional: false,
    damage_kind: "Any",
    secondary: false,
    valid_target: null,
    valid_source: {
      type: "StackSpell"
    },
    description: "When ~ becomes the target of a spell, shuffle ~ into its owner's library.",
    constraint: null,
    condition: null,
    batched: false
  }
];

/** Future Sight printed statics (jsonl): reveal top, play lands and cast spells from the top of the library. */
const FUTURE_SIGHT_STATICS: GameObject["static_definitions"] = [
  {
    mode: {
      RevealTopOfLibrary: {
        all_players: false
      }
    },
    affected: {
      type: "SelfRef"
    },
    modifications: [],
    condition: null,
    affected_zone: null,
    effect_zone: null,
    active_zones: [],
    characteristic_defining: false,
    description: "Play with the top card of your library revealed."
  },
  {
    mode: {
      TopOfLibraryCastPermission: {
        play_mode: "Play",
        frequency: "Unlimited",
        alt_cost: null
      }
    },
    affected: {
      type: "Any"
    },
    modifications: [],
    condition: null,
    affected_zone: null,
    effect_zone: null,
    active_zones: [],
    characteristic_defining: false,
    description: "You may play lands and cast spells from the top of your library."
  }
];

/** Plains printed mana ability (jsonl). */
const PLAINS_ABILITIES: GameObject["abilities"] = [
  {
    kind: "Activated",
    effect: {
      type: "Mana",
      produced: {
        type: "Fixed",
        colors: [
          "White"
        ]
      }
    },
    cost: {
      type: "Tap"
    },
    sub_ability: null,
    duration: null,
    target_prompt: null,
    condition: null,
    optional_targeting: false,
    optional: false,
    forward_result: false,
    is_mana_ability: true
  }
];

// One activated ability on `objectId`. The CR 702.170f plot special action has
// no entry in `abilities`, so plot fixtures append it past the printed list.
function activateAction(objectId: number, abilityIndex: number): GameAction {
  return {
    type: "ActivateAbility",
    data: { source_id: objectId, ability_index: abilityIndex },
  };
}

function setOpponentLibraryTop(
  topCardName: string,
  reveal: {
    revealedCards?: number[];
    displayVisible?: boolean;
    actions?: GameAction[];
  } = {},
) {
  const topCardId = 77;
  const top = makeObject(topCardId, topCardName);
  top.owner = 1;
  top.controller = 1;
  top.display_visible_to_viewer = reveal.displayVisible ?? false;
  const actions = reveal.actions ?? [];
  const gameState = buildGameState({
    active_player: 0,
    objects: buildObjectMap(top),
    players: buildPlayers([
      {
        id: 0,
        can_look_at_top_of_library: false,
      },
      {
        id: 1,
        library: [topCardId],
        can_look_at_top_of_library: false,
      },
    ]),
    battlefield: [],
    exile: [],
    stack: [],
    revealed_cards: reveal.revealedCards ?? [],
    waiting_for: buildPriorityWaitingFor(),
  });

  useGameStore.setState({
    gameState,
    waitingFor: gameState.waiting_for,
    legalActions: actions,
    legalActionsByObject: actions.length > 0 ? { [topCardId]: actions } : {},
    spellCosts: {},
    gameMode: "ai",
  });
}

function setSharedLibrary() {
  const top = makeObject(11, "Sol Ring");
  top.display_visible_to_viewer = true;
  const action = castAction(11);
  const gameState = buildGameState({
    active_player: 0,
    priority_player: 1,
    objects: buildObjectMap(top),
    players: buildPlayers([
      { id: 0, library: [11, 12, 13] },
      { id: 1, library: [] },
    ]),
    battlefield: [],
    exile: [],
    stack: [],
    revealed_cards: [],
    waiting_for: buildPriorityWaitingFor({ data: { player: 1 } }),
    derived: { shared_piles: { library: 0, graveyard: 0 } },
  });
  useGameStore.setState({
    gameState,
    waitingFor: gameState.waiting_for,
    legalActions: [action],
    legalActionsByObject: { "11": [action] },
    spellCosts: {},
    gameMode: "online",
  });
  useMultiplayerStore.setState({ activePlayerId: 1 });
}

describe("LibraryPile shared library", () => {
  beforeEach(() => {
    dispatchMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    useMultiplayerStore.setState({ activePlayerId: null });
  });

  it("renders the holder's pile for the non-holder seat's request", () => {
    setSharedLibrary();
    const { container } = render(<LibraryPile playerId={1} />);
    expect(container.querySelector('[data-library-pile="0"]')).not.toBeNull();
    expect(container.querySelector('[data-library-pile="1"]')).toBeNull();
    expect(container.querySelector("button[data-grouped-ids]")).toHaveAttribute(
      "data-grouped-ids",
      "11",
    );
  });

  it("lets the non-holder seat play from the shared top the engine offers", () => {
    setSharedLibrary();
    render(<LibraryPile playerId={0} />);
    const button = screen.getByRole("button", { name: /play sol ring from top of library/i });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(dispatchMock).toHaveBeenCalledWith(expect.objectContaining({ type: "CastSpell" }));
  });
});

describe("LibraryPile play/cast surfacing (#297)", () => {
  beforeEach(() => {
    dispatchMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("dispatches the CastSpell action when the top card is castable (Mystic Forge)", () => {
    setStore({ canPeek: true, actions: [castAction(42)] });
    render(<LibraryPile playerId={0} />);
    const button = screen.getByRole("button", { name: /play sol ring from top of library/i });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "CastSpell" }),
    );
  });

  it("dispatches the PlayLand action when the top card is a playable land (Future Sight)", () => {
    setStore({
      topCardName: "Forest",
      canPeek: true,
      actions: [playLandAction(42)],
    });
    render(<LibraryPile playerId={0} />);
    const button = screen.getByRole("button", { name: /play forest from top of library/i });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "PlayLand" }),
    );
  });

  it("dispatches an engine-surfaced plot activation on the top card (Fblthp)", () => {
    // Sol Ring's printed ability keeps index 0; plot is appended at index 1.
    const action = activateAction(42, 1);
    setStore({
      canPeek: true,
      topOverrides: { abilities: SOL_RING_ABILITIES },
      actions: [action],
    });
    render(<LibraryPile playerId={0} />);
    const button = screen.getByRole("button", { name: /activate sol ring from top of library/i });
    expect(button).toHaveAttribute("data-library-top-cast", "true");
    fireEvent.click(button);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(action);
  });

  it("routes multi-action top cards to the ability-choice modal", () => {
    // E.g. Bolas's Citadel: cast normally + cast via PayLife alt-cost would
    // both appear when both options are legal at once.
    const actions = [castAction(42), castAction(42)];
    setStore({ canPeek: true, actions });
    render(<LibraryPile playerId={0} />);
    fireEvent.click(screen.getByRole("button", { name: /play sol ring from top of library/i }));
    // Multi-action path delegates to the shared ability-choice modal — no
    // direct dispatch.
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: 42,
      actions,
    });
  });

  it("shows an opponent library top when Rust projects it as visible", () => {
    setOpponentLibraryTop("Lightning Bolt", { displayVisible: true });
    render(<LibraryPile playerId={1} />);
    const button = screen.getByRole("button", { name: /library \(1 card\)/i });
    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute("data-grouped-ids", "77");
    // Peeked tops use the cyan border; card-back alt text is hidden.
    expect(button.className).toContain("border-cyan-600");
    expect(screen.queryByAltText("Card back")).not.toBeInTheDocument();
  });

  it("shows and casts an opponent's projected top card when the engine offers the action", () => {
    const action = castAction(77);
    setOpponentLibraryTop("Lightning Bolt", { displayVisible: true, actions: [action] });
    render(<LibraryPile playerId={1} />);

    const button = screen.getByRole("button", { name: /play lightning bolt from top of library/i });
    expect(button).toHaveAttribute("data-library-top-cast", "true");
    expect(screen.getByRole("img", { name: "Lightning Bolt" })).toBeInTheDocument();
    fireEvent.click(button);
    expect(dispatchMock).toHaveBeenCalledExactlyOnceWith(action);
  });

  it("keeps an opponent library top hidden when nothing reveals it (no leak)", () => {
    // Regression guard (#2631): single-player renders the raw, unredacted state,
    // so the opponent's top carries a real name even when the projection hides it.
    setOpponentLibraryTop("Lightning Bolt");
    render(<LibraryPile playerId={1} />);
    const button = screen.getByRole("button", { name: /library \(1 card\)/i });
    expect(button.className).toContain("border-gray-600");
    expect(button).not.toHaveAttribute("data-grouped-ids");
    expect(button).toHaveAttribute("data-library-top-cast", "false");
    expect(button).toBeDisabled();
    expect(screen.getByAltText("Card back")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Lightning Bolt" })).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it("uses reveal state only for the public-reveal treatment, not visibility", () => {
    setOpponentLibraryTop("Lightning Bolt", { revealedCards: [77], displayVisible: true });
    render(<LibraryPile playerId={1} />);
    const button = screen.getByRole("button", { name: /library \(1 card\)/i });
    expect(button.className).toContain("border-amber-500");
    expect(screen.queryByAltText("Card back")).not.toBeInTheDocument();
  });

  it("keeps a masked opponent library top hidden", () => {
    setOpponentLibraryTop(HIDDEN_CARD_NAME);
    render(<LibraryPile playerId={1} />);
    const button = screen.getByRole("button", { name: /library \(1 card\)/i });
    expect(button.className).toContain("border-gray-600");
    expect(screen.getByAltText("Card back")).toBeInTheDocument();
  });

  it("does not dispatch when there is no play action", () => {
    setStore({ canPeek: true, actions: [] });
    render(<LibraryPile playerId={0} />);
    const button = screen.getByRole("button", { name: /library \(1 card\)/i });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it("pluralizes the hidden-library aria label", () => {
    setStore({ canPeek: false, actions: [] });
    render(<LibraryPile playerId={0} />);
    expect(screen.getByRole("button", { name: /library \(1 card\)/i })).toBeInTheDocument();

    cleanup();

    setStore({ topCardId: 43, canPeek: false, actions: [] });
    useGameStore.setState((state) => ({
      gameState: state.gameState
        ? {
            ...state.gameState,
            objects: {
              ...state.gameState.objects,
              44: makeObject(44, "Mox Pearl"),
            },
            players: state.gameState.players.map((player, index) =>
              index === 0 ? { ...player, library: [43, 44] } : player,
            ),
          }
        : state.gameState,
    }));
    render(<LibraryPile playerId={0} />);
    expect(screen.getByRole("button", { name: /library \(2 cards\)/i })).toBeInTheDocument();
  });

  it("long-press previews the visible top card without dispatching", () => {
    vi.useFakeTimers();
    setStore({ canPeek: true, actions: [] });
    render(<LibraryPile playerId={0} />);
    const button = screen.getByRole("button", { name: /library \(1 card\)/i });

    fireEvent.pointerDown(button, {
      button: 0,
      clientX: 10,
      clientY: 10,
      isPrimary: true,
      pointerId: 1,
      pointerType: "touch",
    });
    vi.advanceTimersByTime(500);
    fireEvent.pointerUp(button, {
      button: 0,
      clientX: 10,
      clientY: 10,
      isPrimary: true,
      pointerId: 1,
      pointerType: "touch",
    });
    fireEvent.click(button);

    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().inspectedObjectId).toBe(42);
    expect(useUiStore.getState().previewSticky).toBe(true);
  });

  it("opens the library viewer instead of casting when onView is wired and the top is visible", () => {
    // With a viewer available, a visible top routes the click to the modal
    // (where play-from-top lives), mirroring graveyard/exile. canView wins over
    // the direct-cast fast path.
    const onView = vi.fn();
    setStore({ canPeek: true, actions: [castAction(42)] });
    render(<LibraryPile playerId={0} onView={onView} />);
    const button = screen.getByRole("button", { name: /play sol ring from top of library/i });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it("opens the library viewer for a revealed top with no play action", () => {
    const onView = vi.fn();
    setStore({ canPeek: true, actions: [] });
    render(<LibraryPile playerId={0} onView={onView} />);
    fireEvent.click(screen.getByRole("button", { name: /library \(1 card\)/i }));
    expect(onView).toHaveBeenCalledTimes(1);
  });

  it("does not open the viewer when the top is hidden (nothing revealed)", () => {
    // A masked top (no peek, no reveal) has nothing to show — clicking must not
    // open the modal even though onView is wired.
    const onView = vi.fn();
    setStore({ canPeek: false, actions: [] });
    render(<LibraryPile playerId={0} onView={onView} />);
    fireEvent.click(screen.getByRole("button", { name: /library \(1 card\)/i }));
    expect(onView).not.toHaveBeenCalled();
  });

  it("surfaces engine-reported play action even without peek (engine is authoritative)", () => {
    setStore({ canPeek: false, actions: [castAction(42)] });
    render(<LibraryPile playerId={0} />);
    // Without peek the top name is hidden, so aria-label falls back to the
    // generic "from top of library" phrasing.
    const button = screen.getByRole("button", { name: /play top of library from top of library/i });
    expect(button).not.toBeDisabled();
  });
});

describe("LibraryPile flight veil", () => {
  beforeEach(() => {
    useAnimationStore.getState().clearQueue();
  });

  afterEach(() => {
    cleanup();
    useAnimationStore.getState().clearQueue();
  });

  it("shows a back in place of a visible top card that is in flight, keeping the count", () => {
    setStore({ canPeek: true, actions: [] });
    useAnimationStore.getState().veilFlight(42);

    render(<LibraryPile playerId={0} />);

    expect(screen.queryByRole("img", { name: "Sol Ring" })).toBeNull();
    expect(screen.getByAltText("Card back")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("shows the visible top card again once the flight releases it", () => {
    setStore({ canPeek: true, actions: [] });
    useAnimationStore.getState().veilFlight(42);
    render(<LibraryPile playerId={0} />);

    act(() => useAnimationStore.getState().unveilFlight(42));

    expect(screen.getByRole("img", { name: "Sol Ring" })).toBeInTheDocument();
  });

  it("keeps a hidden top card anonymous while it is in flight", () => {
    setStore({ canPeek: false, actions: [] });
    useAnimationStore.getState().veilFlight(42);

    render(<LibraryPile playerId={0} />);

    expect(screen.getByAltText("Card back")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /library \(1 card\)/i })).not.toHaveAttribute(
      "data-grouped-ids",
    );
  });

  it("ignores a flight veil on a card below the top", () => {
    setStore({ canPeek: true, actions: [] });
    useGameStore.setState((state) => ({
      gameState: state.gameState
        ? {
            ...state.gameState,
            objects: { ...state.gameState.objects, 43: makeObject(43, "Mox Pearl") },
            players: state.gameState.players.map((player, index) =>
              index === 0 ? { ...player, library: [42, 43] } : player,
            ),
          }
        : state.gameState,
    }));
    useAnimationStore.getState().veilFlight(43);

    render(<LibraryPile playerId={0} />);

    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Sol Ring" })).toBeInTheDocument();
  });
});

/**
 * 441 — library top: the confirm setting routes a lone non-mana
 * `ActivateAbility` with a published `abilities` entry to the chooser instead
 * of dispatching it. The entry may carry no description. Play/cast actions are
 * untouched.
 *
 * A runtime-granted action with no entry at its index (the CR 702.170f plot
 * special action, appended after Sol Ring's printed ability) keeps
 * auto-dispatching: the client has no entry, kind, or cost to confirm.
 */
describe("LibraryPile activation confirm setting (441)", () => {
  beforeEach(() => {
    dispatchMock.mockClear();
    usePreferencesStore.setState({ confirmActivations: false });
    useUiStore.setState({ pendingAbilityChoice: null });
  });

  afterEach(() => {
    cleanup();
    usePreferencesStore.setState({ confirmActivations: false });
    useUiStore.setState({ pendingAbilityChoice: null });
  });

  it("on: an entry-less runtime-granted plot activation dispatches directly", () => {
    // Plot is appended at index 1, past Sol Ring's printed ability, so there is
    // no entry for the preference to gate. It must dispatch directly.
    const action = activateAction(42, 1);
    usePreferencesStore.setState({ confirmActivations: true });
    setStore({
      canPeek: true,
      topOverrides: { abilities: SOL_RING_ABILITIES },
      actions: [action],
    });

    render(<LibraryPile playerId={0} />);
    fireEvent.click(screen.getByRole("button", { name: /activate sol ring from top of library/i }));

    expect(dispatchMock).toHaveBeenCalledTimes(1);
    expect(dispatchMock).toHaveBeenCalledWith(action);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("off: the same plot activation dispatches", () => {
    const action = activateAction(42, 1);
    setStore({
      canPeek: true,
      topOverrides: { abilities: SOL_RING_ABILITIES },
      actions: [action],
    });

    render(<LibraryPile playerId={0} />);
    fireEvent.click(screen.getByRole("button", { name: /activate sol ring from top of library/i }));

    expect(dispatchMock).toHaveBeenCalledWith(action);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("rings exactly one visible top card, with no amber ring, when the library viewer hands a plot-and-cast bucket to the chooser", () => {
    // Real printed Dust Animus (card-data): {1}{W} Creature - Spirit 2/3 with
    // Flying and "Plot {1}{W}". Its printed Plot is an activated ability whose
    // `activation_zone` is Hand, kept at `abilities[0]`. A printed card does
    // not plot or cast itself from the library: that needs outside effects.
    // Fblthp, Lost on the Range (CR 702.170f) lets its controller plot the top
    // card, and a play-from-top effect (Future Sight style) lets them cast it.
    // The engine appends the plot special action after the printed abilities,
    // so it is `ability_index: 1`. Two actions is the reachable gesture, so
    // the lone-action authority cannot auto-dispatch and the chooser opens.
    const cast = castAction(42);
    const plot = activateAction(42, 1);
    const actions = [cast, plot];
    // The scene legally offers both rows: the local player controls Fblthp
    // (plot the top card) and Future Sight (play lands and cast spells from the
    // top of the library), plus four untapped Plains, which pay the printed
    // {1}{W} for either the cast or the plot.
    const battlefieldObjects = [
      makeObject(
        60,
        "Fblthp, the Lost",
        {
          zone: "Battlefield",
          mana_cost: { type: "Cost", shards: ["Blue"], generic: 1 },
          card_types: { supertypes: ["Legendary"], core_types: ["Creature"], subtypes: ["Homunculus"] },
          power: 1,
          toughness: 1,
          base_power: 1,
          base_toughness: 1,
          color: ["Blue"],
          base_color: ["Blue"],
          trigger_definitions: FBLTHP_TRIGGERS,
        },
        ["Creature"],
      ),
      makeObject(
        61,
        "Future Sight",
        {
          zone: "Battlefield",
          mana_cost: { type: "Cost", shards: ["Blue", "Blue", "Blue"], generic: 2 },
          card_types: { supertypes: [], core_types: ["Enchantment"], subtypes: [] },
          color: ["Blue"],
          base_color: ["Blue"],
          static_definitions: FUTURE_SIGHT_STATICS,
        },
        ["Enchantment"],
      ),
      ...[62, 63, 64, 65].map((id) =>
        makeObject(
          id,
          "Plains",
          {
            zone: "Battlefield",
            mana_cost: { type: "NoCost" },
            card_types: { supertypes: ["Basic"], core_types: ["Land"], subtypes: ["Plains"] },
            color: [],
            base_color: [],
            abilities: PLAINS_ABILITIES,
          },
          ["Land"],
        ),
      ),
    ];
    setStore({
      topCardName: "Dust Animus",
      topCoreTypes: ["Creature"],
      topOverrides: {
        mana_cost: { type: "Cost", shards: ["White"], generic: 1 },
        card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Spirit"] },
        power: 2,
        toughness: 3,
        base_power: 2,
        base_toughness: 3,
        color: ["White"],
        base_color: ["White"],
        keywords: ["Flying", { Plot: { type: "Cost", shards: ["White"], generic: 1 } }],
        base_keywords: ["Flying", { Plot: { type: "Cost", shards: ["White"], generic: 1 } }],
        abilities: DUST_ANIMUS_ABILITIES,
        replacement_definitions: DUST_ANIMUS_REPLACEMENTS,
      },
      canPeek: true,
      actions,
      battlefieldObjects,
    });

    // The same wiring GamePage uses: the pile's `onView` opens the ZoneViewer
    // for the library, and the viewer's own cast gesture closes it again.
    function GamePageLibraryHarness() {
      const [viewing, setViewing] = useState(false);
      return (
        <>
          <LibraryPile playerId={0} onView={() => setViewing(true)} />
          {viewing && (
            <ZoneViewer zone="library" playerId={0} onClose={() => setViewing(false)} />
          )}
        </>
      );
    }

    const { container } = render(<GamePageLibraryHarness />);
    const button = screen.getByRole("button", {
      name: /activate dust animus from top of library/i,
    });
    expect(button.className).toContain("ring-amber-500/60");

    // Click 1: the visible pile opens the viewer, it does not dispatch or choose.
    fireEvent.click(button);
    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();

    // Click 2: the viewer tile owns the cast/plot gesture and hands the whole
    // bucket to the chooser, then closes.
    fireEvent.click(screen.getByTitle("Activate from Library: Dust Animus"));
    expect(screen.queryByTitle("Activate from Library: Dust Animus")).toBeNull();

    expect(dispatchMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: 42,
      actions,
    });
    const cyanRings = container.querySelectorAll('[class*="ring-cyan-300"]');
    expect(cyanRings).toHaveLength(1);
    expect(cyanRings[0]).toBe(button);
    expect(container.querySelector('[class*="ring-amber"]')).toBeNull();
    expect(button.className).toContain("transition-shadow");
  });
});
