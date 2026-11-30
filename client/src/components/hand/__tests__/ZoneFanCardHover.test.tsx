import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameAction, GameObject } from "../../../adapter/types.ts";
import { dispatchAction } from "../../../game/dispatch.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { GameCardPreview } from "../../card/GameCardPreview.tsx";
import { HAND_REORDER_SELECTOR } from "../handInsertionSlot.ts";
import { PlayerHand } from "../PlayerHand.tsx";

vi.mock("../../../game/dispatch.ts", () => ({
  dispatchAction: vi.fn(),
  dispatchInteraction: vi.fn(),
}));

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({
    src: "card.png",
    isLoading: false,
    isRotated: false,
    isFlip: false,
  }),
}));

vi.mock("../../../hooks/useEngineCardData.ts", () => ({
  useEngineCardData: () => null,
  useCardParseDetails: () => null,
  useCardRulings: () => [],
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  useGameStore.setState({ gameState: null, spellCosts: {}, legalActionsByObject: {} });
  useUiStore.setState({
    inspectedObjectId: null,
    inspectedFaceIndex: 0,
    previewSticky: false,
    altHeld: false,
  });
});

function castSpell(objectId: number): GameAction {
  return { type: "CastSpell", data: { object_id: objectId, card_id: 1, targets: [] } };
}

function graveyardWingState(
  options: {
    name?: string;
    abilities?: GameObject["abilities"];
    actions?: GameAction[];
    configure?: (card: GameObject) => void;
  } = {},
) {
  const gyCard = gameObjectFactory
    .withId(301)
    .inGraveyard()
    .named(options.name ?? "Encore Card")
    .build();
  gyCard.abilities = options.abilities ?? [];
  options.configure?.(gyCard);
  const handCard = gameObjectFactory.withId(302).inHand().named("Hand Card").build();
  const gameState = gameStateFactory
    .withPlayers(
      {
        id: 0,
        hand: [handCard.id],
        graveyard: [gyCard.id],
        // Payable: {R} plus one more mana covers Vithian Stinger's printed
        // Unearth {1}{R} (the 441 graveyard/wing activation fixture).
        mana_pool: {
          mana: [
            { color: "Red", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
            { color: "Colorless", source_id: 2, pip_id: 2, snow: false, restrictions: [] },
          ],
        },
      },
      1,
    )
    .withObjects(gyCard, handCard)
    .build();
  useGameStore.setState({
    gameMode: "local",
    gameState,
    waitingFor: gameState.waiting_for,
    spellCosts: {},
    legalActionsByObject: {
      [String(gyCard.id)]: options.actions ?? [castSpell(gyCard.id)],
    },
  });
  return { gyCard, handCard };
}

function exileWingState() {
  const exileCard = gameObjectFactory.withId(401).inExile().named("Plot Card").build();
  const handCard = gameObjectFactory.withId(402).inHand().named("Hand Card").build();
  const gameState = gameStateFactory
    .withPlayers({ id: 0, hand: [handCard.id] }, 1)
    .withObjects(exileCard, handCard)
    .build({ exile: [exileCard.id] });
  useGameStore.setState({
    gameState,
    spellCosts: {},
    legalActionsByObject: { [String(exileCard.id)]: [castSpell(exileCard.id)] },
  });
  return { exileCard };
}

/**
 * Stand in for the browser's `:hover` hit-test, which jsdom does not implement.
 *
 * Deliberately consults the real attribute on the element under the cursor
 * rather than returning it unconditionally: that is what makes the dismissal
 * test discriminating. Revert the production change and `hovered` no longer
 * matches `[data-card-hover]`, so this returns null exactly as a real browser
 * would over an untagged element, and the poll dismisses the preview.
 */
function simulatePointerOver(hovered: Element) {
  const realQuerySelector = document.querySelector.bind(document);
  vi.spyOn(document, "querySelector").mockImplementation((selector: string) => {
    if (selector === "[data-card-hover]:hover") {
      return hovered.matches("[data-card-hover]") ? hovered : null;
    }
    return realQuerySelector(selector);
  });
}

/**
 * Regression guard for the graveyard/exile wing preview.
 *
 * `data-card-hover` means "inspectable card" — usePreviewDismiss polls
 * `[data-card-hover]:hover` every 300ms and tears the preview down when nothing
 * matches. The wings once omitted the attribute (to stay out of the reorder DOM
 * sweep), so hovering a flashback / escape / encore card showed its image for
 * roughly 600ms and then dropped it, with the cursor still on the card.
 *
 * The two concerns are now carried by two attributes: `data-card-hover` for
 * inspectability (wings included) and `data-hand-card` for reorderability
 * (wings excluded). Both halves are asserted here — dropping either one
 * reintroduces a bug.
 */
describe("castable graveyard/exile wing hover", () => {
  it("keeps the preview open while the pointer rests on a wing card", () => {
    vi.useFakeTimers();
    graveyardWingState();

    const { container } = render(
      <>
        <PlayerHand />
        <GameCardPreview />
      </>,
    );

    // Locate the wing by its card art and climb to ZoneFanCard's root (the
    // element that owns the hover handlers). Deliberately NOT located by
    // `[data-card-hover]`: finding it through the very attribute under test
    // would make a revert fail at this lookup rather than at the dismissal
    // assertion below, which is the behaviour this test exists to pin.
    const art = within(container).getByAltText("Encore Card");
    const wing = art.closest<HTMLElement>(".cursor-grab");
    expect(wing).not.toBeNull();
    simulatePointerOver(wing!);

    act(() => {
      fireEvent.mouseEnter(wing!);
      vi.advanceTimersByTime(0);
    });

    const preview = () => container.querySelector<HTMLElement>("[data-card-preview]");
    expect(preview()).not.toBeNull();
    expect(within(preview()!).getByAltText("Encore Card")).toBeInTheDocument();

    // usePreviewDismiss polls every 300ms and skips its first tick, so the old
    // behaviour dropped the preview by ~600ms. Run well past that with the
    // pointer never leaving the card.
    act(() => vi.advanceTimersByTime(1500));

    expect(useUiStore.getState().inspectedObjectId).not.toBeNull();
    expect(preview()).not.toBeNull();
    expect(within(preview()!).getByAltText("Encore Card")).toBeInTheDocument();
  });

  it("marks wing cards inspectable but not reorderable", () => {
    const { handCard } = graveyardWingState();

    const { container } = render(<PlayerHand />);

    // The wing rendered at all (engine surfaced a cast action for it).
    const inspectable = container.querySelectorAll("[data-card-hover]");
    expect(inspectable.length).toBe(2);
    expect(within(container).getByAltText("Encore Card").closest("[data-zone-fan-card]")).toHaveAttribute(
      "data-object-id",
      String(301),
    );

    // ...but only the hand card is part of the reorder index space. Queried
    // through the exported selector, so pointing it back at `[data-card-hover]`
    // — the naive one-line version of this fix — turns this assertion red
    // instead of silently admitting the wings into the reorder rects.
    const reorderable = container.querySelectorAll(HAND_REORDER_SELECTOR);
    expect(reorderable.length).toBe(1);
    expect((reorderable[0] as HTMLElement).dataset.objectId).toBe(String(handCard.id));
  });

  it("keeps exile and graveyard wing cards in the fan's interactive stacking layer", () => {
    graveyardWingState();
    const { container: graveyardContainer } = render(<PlayerHand />);
    const graveyardWing = within(graveyardContainer)
      .getByAltText("Encore Card")
      .closest<HTMLElement>(".cursor-grab");
    expect(graveyardWing).not.toBeNull();
    expect(graveyardWing).toHaveStyle({ zIndex: "1" });

    cleanup();
    exileWingState();
    const { container: exileContainer } = render(<PlayerHand />);
    const exileWing = within(exileContainer)
      .getByAltText("Plot Card")
      .closest<HTMLElement>(".cursor-grab");
    expect(exileWing).not.toBeNull();
    expect(exileWing).toHaveStyle({ zIndex: "0" });
  });
});

/**
 * 441 — the hand surface of the activation confirm: the source ring while the
 * chooser is open, and the `confirmActivations` route for a lone non-mana
 * `ActivateAbility`. The hand card is Pride of the Clouds (printed Forecast,
 * CR 702.57a-b) in its controller's upkeep; the wing card is Vithian Stinger
 * with its printed Unearth {1}{R} (CR 702.84a). The seeded player holds mana
 * for both printed costs.
 */
describe("hand pending ability choice (441)", () => {
  function seedHandForecast() {
    const card = gameObjectFactory
      .withId(302)
      .inHand()
      .named("Pride of the Clouds")
      .build();
    // Printed Pride of the Clouds (card-data): {W}{U} Creature 1/1 Flying, its
    // Forecast is its only activated ability (the +1/+1 flying count is a
    // static, carried in static_definitions), so `ability_index: 0` is its real
    // index.
    card.card_types = { supertypes: [], core_types: ["Creature"], subtypes: ["Elemental", "Cat"] };
    card.mana_cost = { type: "Cost", shards: ["White", "Blue"], generic: 0 };
    card.power = 1;
    card.toughness = 1;
    card.base_power = 1;
    card.base_toughness = 1;
    card.color = ["White", "Blue"];
    card.base_color = ["White", "Blue"];
    card.keywords = ["Flying"];
    card.base_keywords = ["Flying"];
    card.abilities = [
      {
        kind: "Activated",
        effect: {
          type: "Token",
          name: "Bird",
          power: { type: "Fixed", value: 1 },
          toughness: { type: "Fixed", value: 1 },
          types: ["Creature", "Bird"],
          colors: ["White", "Blue"],
          keywords: ["Flying"],
          tapped: false,
          count: { type: "Fixed", value: 1 },
          owner: { type: "Controller" },
          enters_attacking: false,
        },
        cost: {
          type: "Composite",
          costs: [
            { type: "Mana", cost: { type: "Cost", shards: ["White", "Blue"], generic: 2 } },
            { type: "Reveal", count: { type: "Fixed", value: 1 } },
          ],
        },
        sub_ability: null,
        duration: null,
        description:
          "Forecast \u2014 {2}{W}{U}, Reveal ~ from your hand: Create a 1/1 white and blue Bird creature token with flying.",
        target_prompt: null,
        activation_restrictions: [{ type: "DuringYourUpkeep" }, { type: "OnlyOnceEachTurn" }],
        // CR 113.6: activated abilities default to the battlefield; Forecast
        // names Hand as its activation zone.
        activation_zone: "Hand",
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false,
      },
    ] as unknown as GameObject["abilities"];
    card.static_definitions = [
      {
        mode: "Continuous",
        affected: { type: "SelfRef" },
        modifications: [
          {
            type: "AddDynamicPower",
            value: {
              type: "Ref",
              qty: {
                type: "ObjectCount",
                filter: {
                  type: "Typed",
                  type_filters: ["Creature"],
                  controller: null,
                  properties: [{ type: "Another" }, { type: "WithKeyword", value: "Flying" }],
                },
              },
            },
          },
          {
            type: "AddDynamicToughness",
            value: {
              type: "Ref",
              qty: {
                type: "ObjectCount",
                filter: {
                  type: "Typed",
                  type_filters: ["Creature"],
                  controller: null,
                  properties: [{ type: "Another" }, { type: "WithKeyword", value: "Flying" }],
                },
              },
            },
          },
        ],
        condition: null,
        affected_zone: null,
        effect_zone: null,
        active_zones: [],
        characteristic_defining: false,
        description: "~ gets +1/+1 for each other creature on the battlefield with flying.",
      },
    ];
    const action: GameAction = {
      type: "ActivateAbility",
      data: { source_id: card.id, ability_index: 0 },
    };
    const gameState = gameStateFactory
      .withPlayers(
        {
          id: 0,
          hand: [card.id],
          // Payable: {W}{U} plus two more mana covers the printed {2}{W}{U}.
          mana_pool: {
            mana: [
              { color: "White", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
              { color: "Blue", source_id: 2, pip_id: 2, snow: false, restrictions: [] },
              { color: "Colorless", source_id: 3, pip_id: 3, snow: false, restrictions: [] },
              { color: "Colorless", source_id: 4, pip_id: 4, snow: false, restrictions: [] },
            ],
          },
        },
        1,
      )
      // CR 702.57b: Forecast is activated only during its controller's upkeep.
      .activePlayer(0)
      .inPhase("Upkeep")
      .withObjects(card)
      .build();
    useGameStore.setState({
      gameMode: "local",
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [String(card.id)]: [action] },
      spellCosts: {},
    });
    useUiStore.setState({ pendingAbilityChoice: null });
    return { card, action };
  }

  function handFace(container: HTMLElement): HTMLElement {
    const face = container.querySelector("[data-hand-card] [data-card-carry]");
    expect(face).not.toBeNull();
    return face as HTMLElement;
  }

  beforeEach(() => {
    vi.mocked(dispatchAction).mockClear();
    usePreferencesStore.setState({ confirmActivations: false });
  });

  afterEach(() => {
    cleanup();
    vi.mocked(dispatchAction).mockClear();
    usePreferencesStore.setState({ confirmActivations: false });
    act(() => useUiStore.setState({ pendingAbilityChoice: null }));
  });

  it("rings the hand card face while the chooser is open and clears it after", () => {
    const { card, action } = seedHandForecast();
    usePreferencesStore.setState({ confirmActivations: true });

    const { container } = render(<PlayerHand />);
    // Open the chooser through the hand card's real gesture (double click ->
    // playCard -> resolveSingleActionDispatch), never by writing
    // pendingAbilityChoice directly.
    fireEvent.dblClick(container.querySelector("[data-hand-card]") as HTMLElement);

    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: card.id,
      actions: [action],
    });
    expect(handFace(container).className).toContain("ring-cyan-300");
    expect(handFace(container).className).toContain("transition-shadow");
    expect(container.querySelectorAll('[class*="ring-cyan-300"]')).toHaveLength(1);

    // The ring tracks the pending source; closing the chooser clears it.
    act(() => useUiStore.setState({ pendingAbilityChoice: null }));
    expect(handFace(container).className).not.toContain("ring-cyan-300");
  });

  it("rings a graveyard wing card that opened the chooser (the fan stays up)", () => {
    // Printed Vithian Stinger (card-data): its {T} ping is ability index 0 and
    // Unearth {1}{R} (CR 702.84a, activation_zone Graveyard, sorcery timing) is
    // index 1, which is the action the engine publishes from the graveyard.
    const unearthExile = {
      kind: "Spell",
      effect: {
        type: "ChangeZone",
        origin: "Battlefield",
        destination: "Exile",
        target: { type: "SelfRef" },
        owner_library: false,
        enter_transformed: false,
        enter_tapped: false,
        enters_attacking: false,
      },
      cost: null,
      sub_ability: null,
      duration: null,
      description: null,
      target_prompt: null,
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false,
    };
    const ping = {
      kind: "Activated",
      effect: {
        type: "DealDamage",
        amount: { type: "Fixed", value: 1 },
        target: { type: "Any" },
      },
      cost: { type: "Tap" },
      sub_ability: null,
      duration: null,
      description: "{T}: ~ deals 1 damage to any target.",
      target_prompt: null,
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false,
    };
    const unearth = {
      kind: "Activated",
      effect: {
        type: "ChangeZone",
        origin: "Graveyard",
        destination: "Battlefield",
        target: { type: "SelfRef" },
        owner_library: false,
        enter_transformed: false,
        enter_tapped: false,
        enters_attacking: false,
      },
      cost: { type: "Mana", cost: { type: "Cost", shards: ["Red"], generic: 1 } },
      sub_ability: {
        kind: "Spell",
        effect: {
          type: "GenericEffect",
          static_abilities: [
            {
              mode: "Continuous",
              affected: { type: "SelfRef" },
              modifications: [{ type: "AddKeyword", keyword: "Haste" }],
              condition: null,
              affected_zone: null,
              effect_zone: null,
              active_zones: [],
              characteristic_defining: false,
              description: null,
            },
          ],
          duration: "Permanent",
          target: null,
        },
        cost: null,
        sub_ability: {
          kind: "Spell",
          effect: {
            type: "CreateDelayedTrigger",
            condition: { type: "AtNextPhase", phase: "End" },
            effect: unearthExile,
            uses_tracked_set: false,
          },
          cost: null,
          sub_ability: {
            kind: "Spell",
            effect: {
              type: "AddTargetReplacement",
              replacement: {
                event: "Moved",
                execute: unearthExile,
                mode: { type: "Mandatory" },
                valid_card: { type: "SelfRef" },
                description: null,
                condition: null,
                expiry: { type: "UntilHostLeavesPlay" },
              },
              target: { type: "SelfRef" },
            },
            cost: null,
            sub_ability: null,
            duration: null,
            description:
              "If it would leave the battlefield, exile it instead of putting it anywhere else.",
            target_prompt: null,
            condition: null,
            optional_targeting: false,
            optional: false,
            forward_result: false,
          },
          duration: null,
          description: "Exile it at the beginning of the next end step.",
          target_prompt: null,
          condition: null,
          optional_targeting: false,
          optional: false,
          forward_result: false,
        },
        duration: "Permanent",
        description: "It gains haste.",
        target_prompt: null,
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false,
      },
      duration: null,
      description: null,
      target_prompt: null,
      activation_restrictions: [{ type: "AsSorcery" }],
      // CR 113.6: Unearth functions only from the graveyard.
      activation_zone: "Graveyard",
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false,
    };
    const action: GameAction = {
      type: "ActivateAbility",
      data: { source_id: 301, ability_index: 1 },
    };
    const { gyCard } = graveyardWingState({
      name: "Vithian Stinger",
      abilities: [ping, unearth] as unknown as GameObject["abilities"],
      actions: [action],
      configure: (card) => {
        card.card_types = { supertypes: [], core_types: ["Creature"], subtypes: ["Human", "Shaman"] };
        card.mana_cost = { type: "Cost", shards: ["Red"], generic: 2 };
        card.power = 0;
        card.toughness = 1;
        card.base_power = 0;
        card.base_toughness = 1;
        card.color = ["Red"];
        card.base_color = ["Red"];
        card.keywords = [{ Unearth: { type: "Cost", shards: ["Red"], generic: 1 } }] as unknown as GameObject["keywords"];
        card.base_keywords = card.keywords;
      },
    });
    usePreferencesStore.setState({ confirmActivations: true });

    const { container } = render(<PlayerHand />);
    // Open the chooser through the wing's real gesture (ZoneFanCard
    // onDoubleClick -> playCard -> resolveSingleActionDispatch), never by
    // writing pendingAbilityChoice directly.
    fireEvent.dblClick(
      container.querySelector(
        `[data-zone-fan-card][data-object-id="${gyCard.id}"]`,
      ) as HTMLElement,
    );

    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: gyCard.id,
      actions: [action],
    });
    const wingFace = container.querySelector(
      `[data-zone-fan-card][data-object-id="${gyCard.id}"] [data-card-carry]`,
    ) as HTMLElement;

    expect(wingFace.className).toContain("ring-cyan-300");
    expect(wingFace.className).toContain("transition-shadow");
    const cyanRings = container.querySelectorAll('[class*="ring-cyan-300"]');
    expect(cyanRings).toHaveLength(1);
    expect(cyanRings[0]).toBe(wingFace);
    expect(wingFace).not.toHaveClass("overflow-hidden");
    expect(wingFace.querySelector('[class*="ring-cyan-400"]')).toBeNull();

    act(() => useUiStore.getState().setPendingAbilityChoice(null));
    expect(wingFace.className).not.toContain("ring-cyan-300");
  });

  it("confirm setting sends a lone non-mana hand ability to the chooser instead of dispatching", () => {
    const { card, action } = seedHandForecast();
    usePreferencesStore.setState({ confirmActivations: true });

    const { container } = render(<PlayerHand />);
    fireEvent.dblClick(container.querySelector("[data-hand-card]") as HTMLElement);

    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: card.id,
      actions: [action],
    });
  });

  it("dispatches the same lone hand ability when the confirm setting is off", () => {
    const { action } = seedHandForecast();

    const { container } = render(<PlayerHand />);
    fireEvent.dblClick(container.querySelector("[data-hand-card]") as HTMLElement);

    expect(dispatchAction).toHaveBeenCalledWith(action);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });

  it("opens the chooser instead of dispatching a lone ninjutsu action from hand", () => {
    const cost = { type: "Cost", shards: ["Blue"], generic: 1 } as const;
    const ninja = gameObjectFactory
      .creature(2, 2)
      .withId(302)
      .inHand()
      .named("Ninja of the Deep Hours")
      .withCost(["Blue"], 3)
      .build({
        card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Human", "Ninja"] },
        color: ["Blue"],
        base_color: ["Blue"],
        keywords: [{ Ninjutsu: cost }],
        base_keywords: [{ Ninjutsu: cost }],
        abilities: [{
          kind: "Activated",
          effect: { type: "RuntimeHandled", handler: "NinjutsuFamily" },
          cost: { type: "NinjutsuFamily", variant: "Ninjutsu", mana_cost: cost },
        }],
        trigger_definitions: [{
          mode: "DamageDone",
          valid_source: { type: "SelfRef" },
          valid_target: { type: "Player" },
          damage_kind: "CombatOnly",
          trigger_zones: ["Battlefield"],
          optional: true,
          execute: {
            kind: "Spell",
            effect: { type: "Draw", count: { type: "Fixed", value: 1 }, target: { type: "Controller" } },
            optional: true,
          },
          description: "Whenever ~ deals combat damage to a player, you may draw a card.",
        }],
      });
    const attacker = gameObjectFactory.creature(1, 1).withId(303).tapped()
      .named("Merfolk of the Pearl Trident")
      .withCost(["Blue"])
      .build({
        card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Merfolk"] },
        color: ["Blue"],
        base_color: ["Blue"],
      });
    const action: GameAction = {
      type: "ActivateNinjutsu",
      data: { ninjutsu_object_id: ninja.id, creature_to_return: attacker.id },
    };
    const gameState = gameStateFactory
      .withPlayers({
        id: 0,
        hand: [ninja.id],
        mana_pool: {
          mana: [
            { color: "Blue", source_id: 304, pip_id: 1, snow: false, restrictions: [] },
            { color: "Blue", source_id: 305, pip_id: 2, snow: false, restrictions: [] },
          ],
        },
      }, 1)
      .withObjects(ninja, attacker)
      .onTurn(5)
      .inPhase("DeclareBlockers")
      .priority(0)
      .build({
        combat: {
          attackers: [{ object_id: attacker.id, defending_player: 1, attack_target: { type: "Player", data: 1 } }],
          blocker_assignments: {},
          blocker_to_attacker: {},
          blockers_declared_by: [1],
          pending_blocker_declaration_events: [],
          damage_assignments: {},
          first_strike_done: false,
          damage_step_index: null,
          pending_damage: [],
          regular_damage_done: false,
        },
      });
    useGameStore.setState({
      gameMode: "local",
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [ninja.id]: [action] },
      spellCosts: {},
    });
    usePreferencesStore.setState({ confirmActivations: true });

    const { container } = render(<PlayerHand />);
    fireEvent.dblClick(container.querySelector("[data-hand-card]") as HTMLElement);

    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: ninja.id,
      actions: [action],
    });
  });
});
