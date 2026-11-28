import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { GameAction, GameObject, WaitingFor } from "../../../adapter/types.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { setGameStoreForTest } from "../../../test/helpers/gameStoreHelpers.ts";
import { CastingVariantModal } from "../CastingVariantModal.tsx";

const normalRightAction: GameAction = {
  type: "ChooseCastingVariant",
  data: { index: 1 },
};
const fuseAction: GameAction = {
  type: "ChooseCastingVariant",
  data: { index: 2 },
};

function castingVariantState(player = 0) {
  const breaking = gameObjectFactory
    .sorcery()
    .inHand()
    .withId(157)
    .named("Breaking")
    .withCost(["Blue", "Black"])
    .build();
  const splitCard: GameObject = {
    ...breaking,
    back_face: {
      name: "Entering",
      power: null,
      toughness: null,
      mana_cost: { type: "Cost", shards: ["Black", "Red"], generic: 4 },
      card_types: { supertypes: [], core_types: ["Sorcery"], subtypes: [] },
      keywords: [],
      abilities: [],
      color: ["Black", "Red"],
    },
  };
  const waitingFor: WaitingFor = {
    type: "CastingVariantChoice",
    data: {
      player,
      object_id: splitCard.id,
      card_id: splitCard.card_id,
      options: [
        {
          variant: { type: "Normal" },
          face: "Left",
          mana_cost: { type: "Cost", shards: ["Blue", "Black"], generic: 0 },
        },
        {
          variant: { type: "Normal" },
          face: "Right",
          mana_cost: { type: "Cost", shards: ["Black", "Red"], generic: 4 },
        },
        {
          variant: { type: "Fuse" },
          face: "Left",
          mana_cost: {
            type: "Cost",
            shards: ["Blue", "Black", "Black", "Red"],
            generic: 4,
          },
        },
      ],
    },
  };

  return gameStateFactory
    .withPlayers(0, 1)
    .withObjects(splitCard)
    .waitingFor(waitingFor)
    .build();
}

describe("CastingVariantModal", () => {
  afterEach(cleanup);

  it("renders engine-authorized split tuples with raw faces and translated variant labels", () => {
    const gameState = castingVariantState();
    setGameStoreForTest({
      gameState,
      legalActions: [normalRightAction, fuseAction],
    });

    render(<CastingVariantModal />);

    expect(
      screen.queryByRole("button", { name: /Cast Normally Breaking/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cast Normally Entering/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cast with Fuse Breaking/ })).toBeInTheDocument();
  });

  it("dispatches the exact engine-issued right-half action", () => {
    const { dispatch } = setGameStoreForTest({
      gameState: castingVariantState(),
      legalActions: [normalRightAction, fuseAction],
    });

    render(<CastingVariantModal />);

    fireEvent.click(screen.getByRole("button", { name: /Cast Normally Entering/ }));
    expect(dispatch).toHaveBeenNthCalledWith(1, normalRightAction);
  });

  it("does not render for another player's casting-variant prompt", () => {
    const gameState = castingVariantState(1);
    setGameStoreForTest({ gameState, legalActions: [normalRightAction, fuseAction] });

    render(<CastingVariantModal />);

    expect(screen.queryByRole("heading", { name: "Choose Cast" })).not.toBeInTheDocument();
  });

  // SYNTHETIC: a graveyard instant with an Adventure face; no printed card is claimed.
  it("renders and dispatches a beam-me-up choice carrying an Adventure face", () => {
    const adventure = gameObjectFactory
      .instant()
      .inGraveyard()
      .withId(53)
      .named("Synthetic Adventure Instant")
      .withCost(["Red"], 1)
      .build();
    const waitingFor: WaitingFor = {
      type: "CastingVariantChoice",
      data: {
        player: 0,
        object_id: adventure.id,
        card_id: adventure.card_id,
        options: [
          {
            variant: { type: "BeamMeUp", data: { inset: "Adventure" } },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Red"], generic: 1 },
          },
        ],
      },
    };
    const action: GameAction = { type: "ChooseCastingVariant", data: { index: 0 } };
    const { dispatch } = setGameStoreForTest({
      gameState: gameStateFactory.withPlayers(0, 1).withObjects(adventure).waitingFor(waitingFor).build(),
      legalActions: [action],
    });

    render(<CastingVariantModal />);

    fireEvent.click(screen.getByRole("button", { name: /Cast with Beam Me Up/ }));
    expect(dispatch).toHaveBeenCalledWith(action);
  });

  // CR 601.2f-h: a menu option that pays an alternative cost with a non-mana
  // part (an alternative Blitz cost carrying "Pay 2 life") shows that part,
  // exactly as the engine provides it; an option without one shows none.
  // The card is SYNTHETIC: a menu with an Escape route beside a Blitz route,
  // and no single printed card is claimed.
  it("renders the engine-provided non-mana part of an option's cost", () => {
    const syntheticBlitz = gameObjectFactory
      .creature()
      .inGraveyard()
      .withId(42)
      .named("Synthetic Blitz Creature")
      .withCost(["Black"], 1)
      .build();
    const waitingFor: WaitingFor = {
      type: "CastingVariantChoice",
      data: {
        player: 0,
        object_id: syntheticBlitz.id,
        card_id: syntheticBlitz.card_id,
        options: [
          {
            variant: { type: "Escape" },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Black"], generic: 1 },
          },
          {
            variant: { type: "Blitz" },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Black", "Black"], generic: 2 },
            additional_cost: { type: "PayLife", amount: { type: "Fixed", value: 2 } },
          },
        ],
      },
    };
    setGameStoreForTest({
      gameState: gameStateFactory
        .withPlayers(0, 1)
        .withObjects(syntheticBlitz)
        .waitingFor(waitingFor)
        .build(),
      legalActions: [
        { type: "ChooseCastingVariant", data: { index: 0 } },
        { type: "ChooseCastingVariant", data: { index: 1 } },
      ],
    });

    render(<CastingVariantModal />);

    const blitz = screen.getByRole("button", { name: /Cast with Blitz/ });
    expect(blitz).toHaveTextContent("+ Pay 2 life");
    const escape = screen.getByRole("button", { name: /Escape/ });
    expect(escape).not.toHaveTextContent("Pay");
  });

  // CR 702.103a + CR 601.2h: a menu option that pays a bestow cost shows its
  // "Collect evidence 6" with the engine-provided threshold.
  // The card is SYNTHETIC: a menu with an Escape route beside a Bestow route,
  // and no single printed card is claimed.
  it("renders the engine-provided collect-evidence threshold of a bestow option", () => {
    const syntheticBestow = gameObjectFactory
      .creature()
      .inGraveyard()
      .withId(43)
      .named("Synthetic Bestow Creature")
      .withCost(["Red"], 2)
      .build();
    const waitingFor: WaitingFor = {
      type: "CastingVariantChoice",
      data: {
        player: 0,
        object_id: syntheticBestow.id,
        card_id: syntheticBestow.card_id,
        options: [
          {
            variant: { type: "Escape" },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Red"], generic: 2 },
          },
          {
            variant: { type: "Bestow" },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Red"], generic: 0 },
            additional_cost: { type: "CollectEvidence", amount: 6 },
          },
        ],
      },
    };
    setGameStoreForTest({
      gameState: gameStateFactory
        .withPlayers(0, 1)
        .withObjects(syntheticBestow)
        .waitingFor(waitingFor)
        .build(),
      legalActions: [
        { type: "ChooseCastingVariant", data: { index: 0 } },
        { type: "ChooseCastingVariant", data: { index: 1 } },
      ],
    });

    render(<CastingVariantModal />);

    expect(screen.getByRole("button", { name: /Cast with Bestow/ })).toHaveTextContent(
      "+ Collect evidence 6",
    );
  });

  // CR 601.2f-h: a beam me up option whose alternative cost returns a creature
  // shows that cost with the engine-provided count, never the raw tag.
  // SYNTHETIC: a graveyard instant with an Adventure face; no printed card is claimed.
  it("renders the engine-provided return-to-hand part of a beam-me-up option", () => {
    const adventure = gameObjectFactory
      .instant()
      .inGraveyard()
      .withId(44)
      .named("Synthetic Adventure Instant")
      .withCost(["Red"], 1)
      .build();
    const waitingFor: WaitingFor = {
      type: "CastingVariantChoice",
      data: {
        player: 0,
        object_id: adventure.id,
        card_id: adventure.card_id,
        options: [
          {
            variant: { type: "BeamMeUp", data: { inset: "Adventure" } },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Red"], generic: 1 },
            additional_cost: {
              type: "ReturnToHand",
              count: 1,
              filter: {
                type: "Typed",
                type_filters: ["Creature"],
                controller: "You",
                properties: [],
              },
            },
          },
        ],
      },
    };
    setGameStoreForTest({
      gameState: gameStateFactory
        .withPlayers(0, 1)
        .withObjects(adventure)
        .waitingFor(waitingFor)
        .build(),
      legalActions: [{ type: "ChooseCastingVariant", data: { index: 0 } }],
    });

    render(<CastingVariantModal />);

    const beam = screen.getByRole("button", { name: /Cast with Beam Me Up/ });
    expect(beam).toHaveTextContent("+ Return a creature you control to its owner's hand");
    expect(beam).not.toHaveTextContent("ReturnToHand");
  });

  // Two beam me up options priced the same are distinguishable by the object
  // whose static ability granted one of them: the engine's `granted_by` names
  // that source, and the viewer's filtered object map supplies its name.
  // SYNTHETIC: no printed card is claimed; spell and granter are the test's own.
  it("names the granting source when two beam-me-up options cost the same", () => {
    const spell = gameObjectFactory
      .sorcery()
      .inGraveyard()
      .withId(45)
      .named("Synthetic Beam Sorcery")
      .withCost(["Red"], 1)
      .build();
    const granter = gameObjectFactory
      .creature(2, 3)
      .withId(60)
      .named("Synthetic Beam Granter")
      .withCost(["Blue", "Blue"], 1)
      .build();
    const waitingFor: WaitingFor = {
      type: "CastingVariantChoice",
      data: {
        player: 0,
        object_id: spell.id,
        card_id: spell.card_id,
        options: [
          {
            variant: { type: "BeamMeUp" },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Red"], generic: 1 },
          },
          {
            variant: {
              type: "BeamMeUp",
              data: { granted_by: { object_id: granter.id, incarnation: 0 } },
            },
            face: "Current",
            mana_cost: { type: "Cost", shards: ["Red"], generic: 1 },
          },
        ],
      },
    };
    const printedAction: GameAction = { type: "ChooseCastingVariant", data: { index: 0 } };
    const grantedAction: GameAction = { type: "ChooseCastingVariant", data: { index: 1 } };
    const { dispatch } = setGameStoreForTest({
      gameState: gameStateFactory
        .withPlayers(0, 1)
        .withObjects(spell, granter)
        .waitingFor(waitingFor)
        .build(),
      legalActions: [printedAction, grantedAction],
    });

    render(<CastingVariantModal />);

    expect(screen.getAllByText("via Synthetic Beam Granter")).toHaveLength(1);

    const [printed, granted] = screen.getAllByRole("button", { name: /Cast with Beam Me Up/ });
    fireEvent.click(printed);
    fireEvent.click(granted);
    expect(dispatch).toHaveBeenNthCalledWith(1, printedAction);
    expect(dispatch).toHaveBeenNthCalledWith(2, grantedAction);
  });

  // CR 601.2a + CR 601.2b: each option names the graveyard permission it is
  // announced under, from the engine's authority, and shows that permission's
  // terms. The source's name is the viewer's filtered object: a face-down
  // source shows only its redacted name.
  // SYNTHETIC: no printed card is claimed; spell, granter, and authority are the test's own.
  it("renders the announced permission and its terms from the engine", () => {
    const spell = gameObjectFactory
      .creature(3, 1)
      .inGraveyard()
      .withId(50)
      .named("Synthetic Graveyard Creature")
      .withCost(["Green"], 1)
      .build();
    const granter = gameObjectFactory
      .creature(6, 6)
      .legendary()
      .withId(51)
      .named("Synthetic Graveyard Granter")
      .withCost(["Black", "Green", "Blue"], 3)
      .build();
    const hidden = gameObjectFactory.creature().withId(52).named("Face-down Permanent").build();
    const authority = (source: number, extra: boolean) => ({
      announcement: {
        permission: { source, grant: { type: "Static" as const, index: 0 } },
        grant_digest: "fedcba9876543210",
        ...(extra ? {} : { slot_type: "Creature" as const }),
      },
      frequency: extra ? ("OncePerTurn" as const) : ("OncePerTurnPerPermanentType" as const),
      ...(extra
        ? {
            extra_cost: {
              cost: { type: "PayLife" as const, amount: { type: "Fixed" as const, value: 1 } },
              mode: "Additional" as const,
            },
            enters_with_counter: "finality",
          }
        : {}),
    });
    const options = [
      {
        variant: { type: "Blitz" as const },
        face: "Current" as const,
        mana_cost: { type: "Cost" as const, shards: ["Green" as const], generic: 3 },
        authority: authority(granter.id, false),
      },
      {
        variant: { type: "Blitz" as const },
        face: "Current" as const,
        mana_cost: { type: "Cost" as const, shards: ["Green" as const], generic: 3 },
        authority: authority(hidden.id, true),
      },
    ];
    const waitingFor: WaitingFor = {
      type: "CastingVariantChoice",
      data: { player: 0, object_id: spell.id, card_id: spell.card_id, options },
    };
    setGameStoreForTest({
      gameState: gameStateFactory
        .withPlayers(0, 1)
        .withObjects(spell, granter, hidden)
        .waitingFor(waitingFor)
        .build(),
      legalActions: [
        { type: "ChooseCastingVariant", data: { index: 0 } },
        { type: "ChooseCastingVariant", data: { index: 1 } },
      ],
    });

    render(<CastingVariantModal />);

    const [viaGranter, viaHidden] = screen.getAllByRole("button", { name: /Cast with Blitz/ });
    expect(viaGranter).toHaveTextContent("via Synthetic Graveyard Granter");
    expect(viaGranter).toHaveTextContent("uses its Creature slot");
    expect(viaHidden).toHaveTextContent("via Face-down Permanent");
    expect(viaHidden).toHaveTextContent("+ Pay 1 life");
    expect(viaHidden).toHaveTextContent("enters with a finality counter");
    expect(viaHidden).toHaveTextContent("once this turn");
    // The option carries identity and terms only: no names, no definitions.
    for (const option of options) {
      const wire = JSON.stringify(option.authority);
      expect(wire).not.toContain("name");
      expect(wire.length).toBeLessThan(400);
    }
  });
});

