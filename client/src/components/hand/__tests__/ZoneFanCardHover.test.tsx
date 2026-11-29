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
  } = {},
) {
  const gyCard = gameObjectFactory
    .withId(301)
    .inGraveyard()
    .named(options.name ?? "Encore Card")
    .build();
  gyCard.abilities = options.abilities ?? [];
  const handCard = gameObjectFactory.withId(302).inHand().named("Hand Card").build();
  const gameState = gameStateFactory
    .withPlayers(
      {
        id: 0,
        hand: [handCard.id],
        graveyard: [gyCard.id],
        // Payable: two colorless mana covers the {2} generic cost the 441
        // graveyard/wing activation fixture assigns.
        mana_pool: {
          mana: [
            { color: "Colorless", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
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
 * `ActivateAbility`. Fictional fixture name only; the seeded player holds the
 * two colorless mana the {2} cost requires.
 */
describe("hand pending ability choice (441)", () => {
  function seedHandPinger() {
    const card = gameObjectFactory
      .withId(302)
      .inHand()
      .named("Test Hand Pinger")
      .build();
    // Synthetic card and ability: the printed entry at index 0 is the only
    // ability, so `ability_index: 0` is its real index.
    card.abilities = [
      {
        kind: "Activated",
        // CR 113.6: activated abilities default to the battlefield; a
        // hand-zone activation must name Hand on its definition.
        activation_zone: "Hand",
        cost: { type: "Mana", cost: { type: "Cost", shards: [], generic: 2 } },
        description: "{2}: Test Hand Pinger deals 1 damage.",
        effect: { type: "DealDamage" },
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
          // Payable: two colorless mana covers the {2} generic cost.
          mana_pool: {
            mana: [
              { color: "Colorless", source_id: 1, pip_id: 1, snow: false, restrictions: [] },
              { color: "Colorless", source_id: 2, pip_id: 2, snow: false, restrictions: [] },
            ],
          },
        },
        1,
      )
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
    const face = container.querySelector("[data-hand-card] .rounded-lg");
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
    const { card, action } = seedHandPinger();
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

    // The ring tracks the pending source; closing the chooser clears it.
    act(() => useUiStore.setState({ pendingAbilityChoice: null }));
    expect(handFace(container).className).not.toContain("ring-cyan-300");
  });

  it("rings a graveyard wing card that opened the chooser (the fan stays up)", () => {
    // Synthetic fixture: "Test Graveyard Ability" is fictional, so the mana-cost
    // graveyard activation below misstates no printed card.
    const ability = {
      kind: "Activated",
      // CR 113.6: this wing activation functions only from the graveyard.
      activation_zone: "Graveyard",
      cost: { type: "Mana", cost: { type: "Cost", shards: [], generic: 2 } },
      description: "{2}: Test Graveyard Ability deals 1 damage.",
      effect: { type: "DealDamage" },
    };
    const action: GameAction = {
      type: "ActivateAbility",
      data: { source_id: 301, ability_index: 0 },
    };
    const { gyCard } = graveyardWingState({
      name: "Test Graveyard Ability",
      abilities: [ability] as GameObject["abilities"],
      actions: [action],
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
      `[data-zone-fan-card][data-object-id="${gyCard.id}"] .rounded-lg`,
    ) as HTMLElement;

    expect(wingFace.className).toContain("ring-cyan-300");
    expect(wingFace.className).toContain("transition-shadow");
  });

  it("confirm setting sends a lone non-mana hand ability to the chooser instead of dispatching", () => {
    const { card, action } = seedHandPinger();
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
    const { action } = seedHandPinger();

    const { container } = render(<PlayerHand />);
    fireEvent.dblClick(container.querySelector("[data-hand-card]") as HTMLElement);

    expect(dispatchAction).toHaveBeenCalledWith(action);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });
});
