import { describe, expect, it } from "vitest";

import type { GameEvent, GameObject, GameState, ManaColor, TargetRef, Zone } from "../../../../adapter/types.ts";
import { normalizeEvents } from "../../../../animation/eventNormalizer.ts";
import { clearCounterFizzles, markCounterFizzle } from "../../../../animation/counterFizzle.ts";
import type { AnimationEvent } from "../../../../animation/types.ts";
import { buildObjectMap, gameObjectFactory } from "../../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildStackEntry } from "../../../../test/factories/gameStateFactory.ts";
import {
  QUIET_REMOVAL_DRAIN_MS,
  QUIET_REMOVAL_LEAD_MS,
  QUIET_REMOVAL_LIFT_MS,
  QUIET_REMOVAL_STAGGER_MS,
} from "../../../../animation/quietRemoval.ts";
import {
  cardFlightSpecFor,
  type CardFlightSpecContext,
} from "../cardFlightSpecs.ts";
import { cardVfxSpecFor } from "../cardVfxSpecs.ts";

const X = 7;

function stateWith(...objects: GameObject[]): GameState {
  return buildGameState({ objects: buildObjectMap(...objects) });
}

function visible(object: GameObject): GameObject {
  return { ...object, display_visible_to_viewer: true };
}

function hidden(object: GameObject): GameObject {
  return { ...object, display_visible_to_viewer: false };
}

const card = gameObjectFactory.withId(X).named("Llanowar Elves").creature(1, 1);

function context(
  pre: GameState | null,
  post: GameState | null,
  pace = 1,
  stepEvents: readonly AnimationEvent[] = [],
  effectPacing = 1,
): CardFlightSpecContext {
  return { pre, post, pace, owningStepMs: 500, snapshotSeq: 1, stepEvents, effectPacing };
}

const spellCast: AnimationEvent = {
  type: "SpellCast",
  data: { card_id: X, controller: 0, object_id: X },
};

function zoneChanged(from: Zone, to: Zone): AnimationEvent {
  return { type: "ZoneChanged", data: { object_id: X, from, to } };
}

describe("cardFlightSpecFor", () => {
  it("V3-4a: a cast flies to the stack with the pre face at the start and the post face at the end", () => {
    const pre = stateWith(visible(card.inHand().build()));
    const post = stateWith(visible(card.params({ zone: "Stack" }).build()));

    const spec = cardFlightSpecFor(spellCast, context(pre, post));

    expect(spec).toMatchObject({ objectId: X, route: { from: "Hand", to: "Stack", ownerId: 0 }, pace: 1, owningStepMs: 500 });
    expect(spec?.startFace).toMatchObject({ objectId: X, cardName: "Llanowar Elves" });
    expect(spec?.endFace).toMatchObject({ objectId: X, cardName: "Llanowar Elves" });
  });

  it("V3-4b: a Stack→Battlefield move resolves to the battlefield", () => {
    const pre = stateWith(visible(card.params({ zone: "Stack" }).build()));
    const post = stateWith(visible(card.onBattlefield().build()));

    expect(cardFlightSpecFor(zoneChanged("Stack", "Battlefield"), context(pre, post))?.route)
      .toEqual({ from: "Stack", to: "Battlefield", ownerId: 0 });
  });

  it("V3-4c: a Stack→Graveyard move goes to the owner's pile, not the controller's", () => {
    const instant = gameObjectFactory.withId(X).instant().ownedBy(1).controlledBy(0);
    const pre = stateWith(visible(instant.params({ zone: "Stack" }).build()));
    const post = stateWith(visible(instant.inGraveyard().build()));

    expect(cardFlightSpecFor(zoneChanged("Stack", "Graveyard"), context(pre, post))?.route)
      .toEqual({ from: "Stack", to: "Graveyard", ownerId: 1 });
    // No post object means no owner to route by.
    expect(cardFlightSpecFor(zoneChanged("Stack", "Graveyard"), context(pre, stateWith()))).toBeNull();
  });

  it("V3-4d: a hidden face yields no snapshot, and nothing is derived from its name", () => {
    const pre = stateWith(hidden(card.inHand().named("Secret Hand Card").build()));
    const post = stateWith(visible(card.params({ zone: "Stack" }).build()));

    const spec = cardFlightSpecFor(spellCast, context(pre, post));
    expect(spec?.startFace).toBeNull();
    expect(spec?.endFace).toMatchObject({ cardName: "Llanowar Elves" });
    expect(JSON.stringify(spec)).not.toContain("Secret Hand Card");

    const bothHidden = cardFlightSpecFor(
      spellCast,
      context(pre, stateWith(hidden(card.params({ zone: "Stack" }).build()))),
    );
    expect(bothHidden).toMatchObject({ route: { from: "Hand", to: "Stack", ownerId: 0 }, startFace: null, endFace: null });
  });

  it("V4-3: the landing tint takes the engine's colours, and a hidden face gets none", () => {
    const pre = stateWith(visible(card.params({ zone: "Stack" }).build()));
    const green = stateWith(visible(card.params({ color: ["Green", "White"] }).onBattlefield().build()));
    expect(cardFlightSpecFor(zoneChanged("Stack", "Battlefield"), context(pre, green))?.endColors)
      .toEqual(["Green", "White"]);

    const facedown = stateWith(hidden(card.params({ color: ["Green"] }).onBattlefield().build()));
    expect(cardFlightSpecFor(zoneChanged("Stack", "Battlefield"), context(pre, facedown))?.endColors).toBeNull();
  });

  it("V5-1: a draw flies from the owner's library to their hand, face up only when the engine shows it", () => {
    const pre = stateWith(hidden(card.params({ zone: "Library" }).build()));
    const own = cardFlightSpecFor(zoneChanged("Library", "Hand"), context(pre, stateWith(visible(card.inHand().build()))));
    expect(own).toMatchObject({ route: { from: "Library", to: "Hand", ownerId: 0 }, startFace: null, delayMs: 0 });
    expect(own?.endFace).toMatchObject({ cardName: "Llanowar Elves" });

    const opponentCard = gameObjectFactory.withId(X).named("Secret Draw").ownedBy(1);
    const opponent = cardFlightSpecFor(
      zoneChanged("Library", "Hand"),
      context(pre, stateWith(hidden(opponentCard.inHand().build()))),
    );
    expect(opponent).toMatchObject({ route: { from: "Library", to: "Hand", ownerId: 1 }, startFace: null, endFace: null });
    expect(JSON.stringify(opponent)).not.toContain("Secret Draw");

    // A revealed library top starts face up, so the card does not turn over.
    const revealed = stateWith(visible(card.params({ zone: "Library" }).build()));
    const fromTop = cardFlightSpecFor(zoneChanged("Library", "Hand"), context(revealed, stateWith(visible(card.inHand().build()))));
    expect(fromTop?.startFace).toMatchObject({ cardName: "Llanowar Elves" });

    // No post object, no owner to route to.
    expect(cardFlightSpecFor(zoneChanged("Library", "Hand"), context(pre, stateWith()))).toBeNull();
  });

  it("leaves another player's draw and return to the Classic flight beneath their plate", () => {
    const pre = stateWith(hidden(card.params({ zone: "Library" }).build()));
    const own = stateWith(visible(card.inHand().build()));
    expect(cardVfxSpecFor(zoneChanged("Library", "Hand"), context(pre, own))).not.toBeNull();
    const theirs = stateWith(hidden(gameObjectFactory.withId(X).named("Secret Draw").ownedBy(1).inHand().build()));
    expect(cardVfxSpecFor(zoneChanged("Library", "Hand"), context(pre, theirs))).toBeNull();
    const library = stateWith(hidden(gameObjectFactory.withId(X).ownedBy(1).params({ zone: "Library" }).build()));
    expect(cardVfxSpecFor(zoneChanged("Hand", "Library"), context(theirs, library))).toBeNull();
  });

  it.each([3, 7])("V5-2: %i draws in one step keep the full 90 ms between them", (count) => {
    const draws = Array.from({ length: count }, (_, i): AnimationEvent => ({
      type: "ZoneChanged",
      data: { object_id: 100 + i, from: "Library", to: "Hand" },
    }));
    // A non-draw zone change in the step does not take a stagger slot.
    const stepEvents = [draws[0], zoneChanged("Stack", "Graveyard"), ...draws.slice(1)];
    const post = stateWith(...draws.map((_, i) => visible(gameObjectFactory.withId(100 + i).inHand().build())));
    for (const pace of [1, 2]) {
      const delays = draws.map(
        (draw) => cardFlightSpecFor(draw, context(null, post, pace, stepEvents, 1.5))?.delayMs ?? Number.NaN,
      );
      expect(delays[0]).toBe(0);
      for (let i = 1; i < count; i += 1) expect(delays[i]).toBeGreaterThan(delays[i - 1]);
      expect(delays[count - 1]).toBe((count - 1) * 90 * pace * 1.5);
    }
  });

  it("V3-4e: zone moves without a flight and other events have no flight", () => {
    const pre = stateWith(visible(card.inHand().build()));
    const post = stateWith(visible(card.onBattlefield().build()));
    const ctx = context(pre, post);

    expect(cardFlightSpecFor(zoneChanged("Battlefield", "Exile"), ctx)).toBeNull();
    expect(cardFlightSpecFor(zoneChanged("Battlefield", "Graveyard"), ctx)).toBeNull();
    expect(cardFlightSpecFor(zoneChanged("Hand", "Command"), ctx)).toBeNull();
    expect(cardFlightSpecFor({ type: "TokenCreated", data: { object_id: X, name: "Elf", source_id: 3 } }, ctx)).toBeNull();
    expect(
      cardFlightSpecFor(
        { type: "DamageDealt", data: { source_id: X, target: { Player: 1 }, amount: 2, is_combat: false } },
        ctx,
      ),
    ).toBeNull();
    // Reach guard: the same context does route a Stack→Battlefield move.
    expect(cardFlightSpecFor(zoneChanged("Stack", "Battlefield"), ctx)).not.toBeNull();
  });

  it("V7-1: a land played from the hand lands on the battlefield face up", () => {
    const pre = stateWith(visible(card.inHand().build()));
    const post = stateWith(visible(card.onBattlefield().build()));

    expect(cardFlightSpecFor(zoneChanged("Hand", "Battlefield"), context(pre, post))).toMatchObject({
      route: { from: "Hand", to: "Battlefield", ownerId: 0 },
      startFace: { cardName: "Llanowar Elves" },
      endFace: { cardName: "Llanowar Elves" },
    });
  });

  it("V7-2: a cast flies from the zone it is cast from, announced or cast", () => {
    const post = stateWith(visible(card.params({ zone: "Stack" }).build()));
    const announced: AnimationEvent = { type: "StackPushed", data: { object_id: X } };

    expect(cardFlightSpecFor(announced, context(stateWith(visible(card.inHand().build())), post))?.route)
      .toEqual({ from: "Hand", to: "Stack", ownerId: 0 });
    expect(cardFlightSpecFor(spellCast, context(stateWith(visible(card.params({ zone: "Graveyard" }).build())), post))?.route)
      .toEqual({ from: "Graveyard", to: "Stack", ownerId: 0 });
    // No pre object means no zone to fly from.
    expect(cardFlightSpecFor(announced, context(null, post))).toBeNull();
  });

  it("V7-4: a cast completing after a paused announcement has no second flight", () => {
    const announced = { ...stateWith(visible(card.inHand().build())), stack: [buildStackEntry({ id: X, source_id: X })] };
    const post = stateWith(visible(card.params({ zone: "Stack" }).build()));

    expect(cardFlightSpecFor(spellCast, context(announced, post))).toBeNull();
  });

  it("V3-4f: pace 0 has no flight; any other pace is carried on the spec", () => {
    const pre = stateWith(visible(card.inHand().build()));
    const post = stateWith(visible(card.params({ zone: "Stack" }).build()));

    expect(cardFlightSpecFor(spellCast, context(pre, post, 0))).toBeNull();
    expect(cardFlightSpecFor(zoneChanged("Stack", "Battlefield"), context(pre, post, 0))).toBeNull();
    expect(cardFlightSpecFor(spellCast, context(pre, post, 1.5))?.pace).toBe(1.5);
  });
});

describe("cardFlightSpecFor zone moves", () => {
  it("returns a reused mulligan card face down, then draws it from a back, not its old hand face", () => {
    const pre = stateWith(visible(card.inHand().build()));
    const post = stateWith(visible(card.inHand().build()));
    const returned = zoneChanged("Hand", "Library");
    const drawn = zoneChanged("Library", "Hand");
    const ctx = context(pre, post, 1, [returned, drawn]);
    expect(cardFlightSpecFor(returned, ctx)).toMatchObject({
      startFace: { cardName: "Llanowar Elves" }, endFace: null,
    });
    expect(cardFlightSpecFor(drawn, ctx)).toMatchObject({
      startFace: null, endFace: { cardName: "Llanowar Elves" },
    });
  });

  const SOURCE = 3;
  const TOKEN = 50;

  it.each<[Zone, Zone]>([
    ["Stack", "Hand"],
    ["Stack", "Library"],
    ["Stack", "Exile"],
    ["Library", "Graveyard"],
    ["Library", "Exile"],
    ["Library", "Battlefield"],
    ["Hand", "Graveyard"],
    ["Hand", "Library"],
    ["Hand", "Exile"],
    ["Graveyard", "Hand"],
    ["Graveyard", "Battlefield"],
    ["Graveyard", "Library"],
    ["Graveyard", "Exile"],
    ["Exile", "Hand"],
    ["Exile", "Battlefield"],
    ["Exile", "Graveyard"],
    ["Exile", "Library"],
    ["Battlefield", "Hand"],
    ["Battlefield", "Library"],
  ])("V11-1: a %s→%s move flies to its owner's zone", (from, to) => {
    const post = stateWith(visible(card.params({ zone: to, owner: 1 }).build()));
    expect(cardFlightSpecFor(zoneChanged(from, to), context(null, post))).toMatchObject({
      objectId: X,
      sourceId: X,
      route: { from, to, ownerId: 1 },
    });
  });

  it("V11-2: sacrifice collapses in place, while its graveyard entry remains engine-owned", () => {
    const sacrificed: AnimationEvent = { type: "PermanentSacrificed", data: { object_id: X, player_id: 0 } };
    const pre = stateWith(visible(card.onBattlefield().build()));
    const inGraveyard = stateWith(visible(card.params({ zone: "Graveyard", owner: 1 }).build()));

    expect(cardVfxSpecFor(sacrificed, context(pre, inGraveyard))).toMatchObject({
      kind: "dissolve", look: "sacrifice",
      face: { cardName: "Llanowar Elves" },
    });
    expect(cardFlightSpecFor(sacrificed, context(pre, stateWith(visible(card.params({ zone: "Exile" }).build()))))).toBeNull();
    expect(cardFlightSpecFor(sacrificed, context(pre, stateWith()))).toBeNull();
  });

  it("V11-3: a token creation has no flight; the token's card fades in where it lands", () => {
    const created: AnimationEvent = { type: "TokenCreated", data: { object_id: TOKEN, name: "Elf Warrior", source_id: SOURCE } };
    const token = visible(gameObjectFactory.withId(TOKEN).named("Elf Warrior").creature(1, 1).onBattlefield().build());
    const source = gameObjectFactory.withId(SOURCE).named("Elvish Promenade");
    const post = stateWith(token);

    for (const zone of ["Stack", "Battlefield"] as const) {
      const pre = stateWith(visible(source.params({ zone }).build()));
      expect(cardFlightSpecFor(created, context(pre, post))).toBeNull();
    }
  });

  it.each(["Library", "Battlefield"] as const)("presents every card in a large %s batch", (from) => {
    const count = 24;
    const mills = Array.from({ length: count }, (_, i): AnimationEvent => ({
      type: "ZoneChanged",
      data: { object_id: 100 + i, from, to: "Hand" },
    }));
    const post = stateWith(...mills.map((_, i) => visible(gameObjectFactory.withId(100 + i).inHand().build())));
    const specs = mills.map((mill) => cardFlightSpecFor(mill, context(null, post, 1, mills)));

    expect(specs.every((spec) => spec !== null)).toBe(true);
    expect(specs[count - 1]?.delayMs).toBeCloseTo((count - 1) * 90, 8);
  });

  it("plans each drawing player's final fan independently, beyond twelve draws", () => {
    const events: AnimationEvent[] = Array.from({ length: 40 }, (_, i) => ({
      type: "ZoneChanged",
      data: { object_id: 100 + i, from: "Library", to: "Hand" },
    }));
    const post = stateWith(...events.map((_, i) =>
      gameObjectFactory.withId(100 + i).ownedBy(i % 2).inHand().build(),
    ));
    const specs = events.map((event) => cardFlightSpecFor(event, context(null, post, 1, events)));
    for (let i = 0; i < specs.length; i++) {
      expect(specs[i]?.drawSlot).toEqual({ ownerId: i % 2, slotIndex: Math.floor(i / 2), drawCount: 20 });
      expect(specs[i]?.delayMs).toBe(Math.floor(i / 2) * 90);
    }
  });
});

describe("a quiet removal", () => {
  const moved = zoneChanged("Battlefield", "Graveyard");

  const bears = gameObjectFactory.withId(X).named("Grizzly Bears").creature(2, 2);
  const isamaru = gameObjectFactory.withId(X).named("Isamaru, Hound of Konda").creature(2, 2).legendary();
  const chandra = gameObjectFactory.withId(X).named("Chandra, Torch of Defiance").planeswalker(0);
  const pacifism = gameObjectFactory.withId(X).named("Pacifism").enchantment();

  it.each([
    { cause: "0 toughness", pre: bears.params({ toughness: 0 }), post: bears },
    { cause: "the legend rule", pre: isamaru, post: isamaru },
    { cause: "zero loyalty", pre: chandra, post: chandra },
    { cause: "a falling Aura", pre: pacifism, post: pacifism },
  ])("V18-1: $cause leaves as a drain-and-fly to its owner's graveyard", ({ pre, post }) => {
    const spec = cardFlightSpecFor(
      moved,
      context(
        stateWith(visible(pre.onBattlefield().build())),
        stateWith(visible(post.inGraveyard().build())),
        1,
        [moved],
      ),
    );

    expect(spec).toMatchObject({
      kind: "flight",
      objectId: X,
      sourceId: X,
      route: { from: "Battlefield", to: "Graveyard", ownerId: 0 },
      delayMs: QUIET_REMOVAL_LEAD_MS,
      drainMs: QUIET_REMOVAL_DRAIN_MS,
      wash: null,
      sweep: null,
    });
  });

  it.each(["CreatureDestroyed", "PermanentSacrificed"] as const)(
    "V18-2: a %s keeps its own effect and the move gets no flight",
    (type) => {
      const pre = stateWith(visible(card.onBattlefield().build()));
      const post = stateWith(visible(card.inGraveyard().build()));
      const terminal: AnimationEvent = type === "CreatureDestroyed"
        ? { type, data: { object_id: X, source_id: null } }
        : { type, data: { object_id: X, player_id: 0 } };
      const step = [moved, terminal];

      expect(cardFlightSpecFor(moved, context(pre, post, 1, step))).toBeNull();
      expect(cardVfxSpecFor(terminal, context(pre, post, 1, step))?.kind)
        .toBe(type === "CreatureDestroyed" ? "shatter" : "dissolve");
    },
  );

  it("V18-3: a token gone from the post state keeps its owner and the face it showed", () => {
    const token = gameObjectFactory.withId(X).named("Soldier").creature(1, 1).params({ is_token: true });
    const spec = cardFlightSpecFor(
      moved,
      context(
        stateWith(visible(token.onBattlefield().build())),
        stateWith(),
        1,
        [moved],
      ),
    );

    expect(spec).toMatchObject({ route: { from: "Battlefield", to: "Graveyard", ownerId: 0 } });
    expect(spec?.startFace).toMatchObject({ cardName: "Soldier" });
    expect(spec?.endFace).toEqual(spec?.startFace);
  });

  it("presents every quiet removal and keeps the full stagger", () => {
    const count = 24;
    const moves = Array.from({ length: count }, (_, i): AnimationEvent => ({
      type: "ZoneChanged",
      data: { object_id: 100 + i, from: "Battlefield", to: "Graveyard" },
    }));
    const pre = stateWith(...moves.map((_, i) => visible(
      gameObjectFactory.withId(100 + i).named("Grizzly Bears").creature(2, 2).onBattlefield().build(),
    )));
    const post = stateWith(...moves.map((_, i) => visible(
      gameObjectFactory.withId(100 + i).named("Grizzly Bears").inGraveyard().build(),
    )));

    const specs = moves.map((move) => cardFlightSpecFor(move, context(pre, post, 1, moves)));

    expect(specs.every((spec) => spec !== null)).toBe(true);
    expect(specs[count - 1]?.delayMs).toBe(QUIET_REMOVAL_LEAD_MS + (count - 1) * QUIET_REMOVAL_STAGGER_MS);
    expect(specs[0]?.delayMs).toBe(QUIET_REMOVAL_LEAD_MS);
    expect(specs[1]?.delayMs).toBe(QUIET_REMOVAL_LEAD_MS + QUIET_REMOVAL_STAGGER_MS);
    expect(specs[1]?.drainDelayMs).toBe(QUIET_REMOVAL_STAGGER_MS);
  });

  it("V18-17: the 90 ms stagger is not squeezed into the step, and the drain waits it too", () => {
    const count = 4;
    const moves = Array.from({ length: count }, (_, i): AnimationEvent => ({
      type: "ZoneChanged",
      data: { object_id: 100 + i, from: "Battlefield", to: "Graveyard" },
    }));
    const pre = stateWith(...moves.map((_, i) => visible(
      gameObjectFactory.withId(100 + i).named("Grizzly Bears").creature(2, 2).onBattlefield().build(),
    )));
    const post = stateWith(...moves.map((_, i) => visible(
      gameObjectFactory.withId(100 + i).named("Grizzly Bears").inGraveyard().build(),
    )));
    // A four-card wipe leaves in one 400 ms ZoneChanged step, whose half the
    // old batch gap squeezed the stagger into.
    const ctx = { ...context(pre, post, 1, moves), owningStepMs: 400 };

    const specs = moves.map((move) => cardFlightSpecFor(move, ctx));

    expect(specs[3]?.delayMs).toBe(QUIET_REMOVAL_LEAD_MS + 3 * QUIET_REMOVAL_STAGGER_MS);
    expect(specs[3]?.drainDelayMs).toBe(3 * QUIET_REMOVAL_STAGGER_MS);
    expect(specs[0]?.drainDelayMs).toBe(0);
    expect(specs.every((spec) => spec !== null && spec.lift !== null)).toBe(true);
    expect(specs.every((spec) => spec?.landProvisional === true)).toBe(true);
  });

  it("V18-5: a hidden face yields no face and no name; pace 0 has no flight", () => {
    const angel = gameObjectFactory.withId(X).named("Serra Angel").creature(4, 4);
    const pre = stateWith(hidden(angel.onBattlefield().build()));
    const post = stateWith(hidden(angel.inGraveyard().build()));
    const spec = cardFlightSpecFor(moved, context(pre, post, 1, [moved]));

    expect(spec?.startFace).toBeNull();
    expect(spec?.endFace).toBeNull();
    expect(JSON.stringify(spec)).not.toContain("Serra Angel");
    expect(cardFlightSpecFor(moved, context(pre, post, 0, [moved]))).toBeNull();
  });

  it("V18-6: a card that was not on the battlefield has no quiet flight", () => {
    const pre = stateWith(visible(card.inHand().build()));
    expect(cardFlightSpecFor(
      moved,
      context(pre, stateWith(visible(card.inGraveyard().build())), 1, [moved]),
    )).toBeNull();
  });

  it("V18-30: the effect's pacing scales the flight's clock and yields no flight at 0", () => {
    const pre = stateWith(visible(bears.onBattlefield().build()));
    const post = stateWith(visible(bears.inGraveyard().build()));

    const half = cardFlightSpecFor(moved, context(pre, post, 1, [moved], 0.5));
    expect(half).toMatchObject({
      pace: 0.5,
      delayMs: QUIET_REMOVAL_LEAD_MS * 0.5,
      drainMs: QUIET_REMOVAL_DRAIN_MS * 0.5,
      drainDelayMs: 0,
    });
    expect(half?.lift?.riseMs).toBe(QUIET_REMOVAL_LIFT_MS * 0.5);

    const double = cardFlightSpecFor(moved, context(pre, post, 1, [moved], 2));
    expect(double).toMatchObject({ pace: 2, delayMs: QUIET_REMOVAL_LEAD_MS * 2 });
    expect(double?.lift?.riseMs).toBe(QUIET_REMOVAL_LIFT_MS * 2);

    expect(cardFlightSpecFor(moved, context(pre, post, 1, [moved], 0))).toBeNull();
  });
});

describe("cardVfxSpecFor", () => {
  const destroyed: AnimationEvent = { type: "CreatureDestroyed", data: { object_id: X, source_id: null } };

  it("V8-9: a destroyed permanent shatters with the face it showed; flights are unchanged", () => {
    const pre = stateWith(visible(card.onBattlefield().build()));
    const post = stateWith(visible(card.params({ zone: "Graveyard" }).build()));

    expect(cardVfxSpecFor(destroyed, context(pre, post))).toEqual({
      kind: "shatter",
      destroyerId: null,
      objectId: X,
      face: expect.objectContaining({ cardName: "Llanowar Elves" }),
      pace: 1,
      owningStepMs: 500,
      snapshotSeq: 1,
      sweep: null,
    });
    expect(cardVfxSpecFor(zoneChanged("Stack", "Battlefield"), context(pre, post))?.kind).toBe("flight");
  });

  it("V11-5: a destruction or sacrifice a replacement sent to exile, a hand or a library is its zone change's to present", () => {
    const pre = stateWith(visible(card.onBattlefield().build()));
    const sacrificed: AnimationEvent = { type: "PermanentSacrificed", data: { object_id: X, player_id: 0 } };
    const moved = (to: Zone): AnimationEvent => ({ type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to } });
    for (const zone of ["Exile", "Hand", "Library"] as const) {
      const post = stateWith(visible(card.params({ zone }).build()));
      for (const event of [destroyed, sacrificed]) {
        expect(cardVfxSpecFor(event, context(pre, post, 1, [moved(zone), event]))).toEqual({ kind: "covered", objectId: X });
      }
    }
    // Its own move to the graveyard leaves the destruction to shatter.
    const graveyard = stateWith(visible(card.inGraveyard().build()));
    expect(cardVfxSpecFor(destroyed, context(pre, graveyard, 1, [moved("Graveyard"), destroyed]))?.kind).toBe("shatter");
    expect(cardVfxSpecFor(destroyed, context(pre, pre, 0))).toBeNull();
  });

  it.each(["CreatureDestroyed", "PermanentSacrificed"] as const)("V17-4: a %s library redirect keeps its shuffle and shows only its flight", (type) => {
    const pre = stateWith(visible(card.onBattlefield().build()));
    const post = stateWith(hidden(card.params({ zone: "Library" }).build()));
    const terminal: GameEvent = type === "CreatureDestroyed"
      ? { type, data: { object_id: X, source_id: 9 } }
      : { type, data: { object_id: X, player_id: 0 } };
    // zone_pipeline's library delivery tail reports the shuffle before the
    // destruction/sacrifice reports completion.
    const events: GameEvent[] = [
      { type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to: "Library" } },
      { type: "PlayerPerformedAction", data: { player_id: 0, action: "ShuffledLibrary" } },
      terminal,
    ];
    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    const stepEvents = steps[0].effects.map(({ event }) => event);
    expect(stepEvents).toEqual(events);
    const ctx = context(pre, post, 1, stepEvents);
    expect(cardVfxSpecFor(stepEvents[0], ctx)).toMatchObject({ kind: "flight", route: { from: "Battlefield", to: "Library" } });
    expect(cardVfxSpecFor(stepEvents[1], ctx)).toBeNull();
    expect(cardVfxSpecFor(stepEvents[2], ctx)).toEqual({ kind: "covered", objectId: X });
  });

  it("V16-8: a token reads its move from the step, having ceased to exist wherever it went", () => {
    const token = stateWith(visible(card.onBattlefield().params({ is_token: true }).build()));
    const gone = stateWith();
    const sacrificed: AnimationEvent = { type: "PermanentSacrificed", data: { object_id: X, player_id: 0 } };
    const moved = (to: Zone): AnimationEvent => ({ type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to } });
    // Exiled by a replacement: its exile dissolves, and its destruction or sacrifice shows nothing more.
    for (const event of [destroyed, sacrificed]) {
      expect(cardVfxSpecFor(event, context(token, gone, 1, [moved("Exile"), event]))).toEqual({ kind: "covered", objectId: X });
    }
    // To the graveyard: a destroyed token shatters, and a sacrificed one dissolves where it lay.
    expect(cardVfxSpecFor(destroyed, context(token, gone, 1, [moved("Graveyard"), destroyed]))?.kind).toBe("shatter");
    expect(cardVfxSpecFor(sacrificed, context(token, gone, 1, [moved("Graveyard"), sacrificed]))).toEqual({
      kind: "dissolve",
      look: "sacrifice",
      objectId: X,
      face: expect.objectContaining({ objectId: X }),
      holderId: null,
      pace: 1,
      owningStepMs: 500,
      snapshotSeq: 1,
    });
    // A sacrificed card shares the collapse, while its graveyard entry remains.
    const inGraveyard = stateWith(visible(card.inGraveyard().build()));
    expect(cardVfxSpecFor(sacrificed, context(token, inGraveyard, 1, [moved("Graveyard"), sacrificed]))).toMatchObject({ kind: "dissolve", look: "sacrifice" });
  });

  it("V11-5: a token's entry from no zone has no card VFX; its creation fades it in", () => {
    const entered: AnimationEvent = { type: "ZoneChanged", data: { object_id: X, from: null, to: "Battlefield" } };
    const token = stateWith(visible(card.onBattlefield().params({ is_token: true }).build()));
    expect(cardVfxSpecFor(entered, context(null, token))).toBeNull();
  });

  it("V8-9: no pre object or pace 0 has no shatter", () => {
    const pre = stateWith(visible(card.onBattlefield().build()));
    expect(cardVfxSpecFor(destroyed, context(null, pre))).toBeNull();
    expect(cardVfxSpecFor(destroyed, context(pre, pre, 0))).toBeNull();
  });
});

describe("cardVfxSpecFor exile", () => {
  it("V9-5: a permanent exiled from the battlefield dissolves, toward the permanent holding it if any", () => {
    const pre = stateWith(visible(card.onBattlefield().build()));
    const post = stateWith(visible(card.params({ zone: "Exile" }).build()));

    expect(cardVfxSpecFor(zoneChanged("Battlefield", "Exile"), context(pre, post))).toEqual({
      kind: "dissolve",
      look: "exile",
      objectId: X,
      face: expect.objectContaining({ cardName: "Llanowar Elves" }),
      holderId: null,
      pace: 1,
      owningStepMs: 500,
      snapshotSeq: 1,
    });

    const held = { ...post, derived: { ...post.derived, linked_exile_ids: { "3": [9, X] } } } as GameState;
    expect(cardVfxSpecFor(zoneChanged("Battlefield", "Exile"), context(pre, held))).toMatchObject({ holderId: 3 });
  });

  it("V9-5: exile from another zone, a missing pre object or pace 0 has no dissolve", () => {
    const pre = stateWith(visible(card.inHand().build()));
    expect(cardVfxSpecFor(zoneChanged("Hand", "Exile"), context(pre, pre))?.kind).toBe("flight");
    expect(cardVfxSpecFor(zoneChanged("Battlefield", "Exile"), context(null, pre))).toBeNull();
    expect(cardVfxSpecFor(zoneChanged("Battlefield", "Exile"), context(pre, pre, 0))).toBeNull();
  });
});

describe("cardVfxSpecFor damage", () => {
  const SPELL = 20;
  const shock = gameObjectFactory.withId(SPELL).named("Shock").instant().params({ zone: "Stack", color: ["Red"] });
  const damage = (target: TargetRef, isCombat = false): AnimationEvent => ({
    type: "DamageDealt",
    data: { source_id: SPELL, target, amount: 2, is_combat: isCombat },
  });
  const pre = buildGameState({
    objects: buildObjectMap(shock.build(), visible(card.onBattlefield().ownedBy(1).build())),
    stack: [buildStackEntry({ id: SPELL, source_id: SPELL })],
  });

  it("V10-11: a resolving spell's damage strikes a player, or a permanent with the face it shows", () => {
    expect(cardVfxSpecFor(damage({ Player: 1 }), context(pre, pre))).toEqual({
      kind: "damage",
      snapshotSeq: 1,
      cause: "fire",
      origin: { zone: "Stack", objectId: SPELL, ownerId: 0 },
      target: { kind: "player", playerId: 1 },
      amount: 2,
      pace: 1,
      owningStepMs: 500,
    });
    expect(cardVfxSpecFor(damage({ Object: X }), context(pre, pre))).toMatchObject({
      target: { kind: "permanent", objectId: X, face: expect.objectContaining({ cardName: "Llanowar Elves" }) },
    });
  });

  it("V10-11: combat damage, a missing target or pace 0 has no strike", () => {
    expect(cardVfxSpecFor(damage({ Player: 1 }, true), context(pre, pre))).toBeNull();
    expect(cardVfxSpecFor(damage({ Object: 99 }), context(pre, pre))).toBeNull();
    expect(cardVfxSpecFor(damage({ Player: 1 }), context(pre, pre, 0))).toBeNull();
  });
});

describe("a counter", () => {
  const COUNTER = 20;
  const OTHER = 30;
  const counterspell = (color: ManaColor[]) =>
    gameObjectFactory.withId(COUNTER).named("Counterspell").instant().params({ zone: "Stack", color });
  const giant = gameObjectFactory.withId(X).named("Hill Giant").creature(3, 3).ownedBy(1);
  const other = gameObjectFactory.withId(OTHER).named("Opt").instant();
  const countered: AnimationEvent = { type: "SpellCountered", data: { object_id: X, countered_by: COUNTER } };
  const toGraveyard = (objectId: number): AnimationEvent => ({
    type: "ZoneChanged",
    data: { object_id: objectId, from: "Stack", to: "Graveyard" },
  });
  const step = [countered, toGraveyard(X), toGraveyard(OTHER), toGraveyard(COUNTER)];

  function counterContext(color: ManaColor[], pace = 1) {
    const pre = buildGameState({
      objects: buildObjectMap(
        counterspell(color).build(),
        visible(giant.params({ zone: "Stack" }).build()),
        visible(other.params({ zone: "Stack" }).build()),
      ),
      stack: [buildStackEntry({ id: X, source_id: X }), buildStackEntry({ id: COUNTER, source_id: COUNTER })],
    });
    const post = stateWith(
      counterspell(color).inGraveyard().build(),
      visible(giant.inGraveyard().build()),
      visible(other.inGraveyard().build()),
    );
    return context(pre, post, pace, step);
  }

  it("V14-3: a countered spell's move has no flight; the fizzle presents it where it sits", () => {
    expect(cardFlightSpecFor(toGraveyard(X), counterContext(["Blue"], 2))).toBeNull();
    // Other moves from the stack keep their own stagger.
    const ctx = counterContext(["Blue"]);
    expect(cardFlightSpecFor(step[2], ctx)).toMatchObject({ objectId: OTHER, delayMs: 90, wash: null });
    expect(cardFlightSpecFor(step[3], ctx)).toMatchObject({ objectId: COUNTER, delayMs: 180, wash: null });
  });

  it("V14-3b: a countered spell's move a step later still stands down", () => {
    const pre = stateWith(visible(giant.params({ zone: "Stack" }).build()));
    const post = stateWith(visible(giant.inGraveyard().build()));
    markCounterFizzle(X);
    try {
      expect(cardFlightSpecFor(toGraveyard(X), context(pre, post, 1, [toGraveyard(X)]))).toBeNull();
    } finally {
      clearCounterFizzles();
    }
  });

  it("V14-4: the counter's ripple and wash are gone; SpellCountered has no card VFX spec", () => {
    expect(cardVfxSpecFor(countered, counterContext(["Blue"]))).toBeNull();
    expect(cardVfxSpecFor(countered, counterContext(["Blue"], 0))).toBeNull();
  });
});

describe("a sweep", () => {
  const SPELL = 40;
  const OTHER = 41;
  const other = gameObjectFactory.withId(OTHER).named("Hill Giant").creature(3, 3).ownedBy(1);
  const bounced = (objectId: number): AnimationEvent => ({
    type: "ZoneChanged",
    data: { object_id: objectId, from: "Battlefield", to: "Hand" },
  });
  const destroyedEvent = (objectId: number, sourceId: number | null = SPELL): AnimationEvent => ({ type: "CreatureDestroyed", data: { object_id: objectId, source_id: sourceId } });

  /** A spell of `color` its controller, player 1, is resolving, over two creatures. */
  function sweepContext(color: ManaColor[], step: readonly AnimationEvent[], to: Zone) {
    const pre = buildGameState({
      objects: buildObjectMap(
        gameObjectFactory.withId(SPELL).named("Evacuation").instant().controlledBy(1).params({ zone: "Stack", color }).build(),
        visible(card.onBattlefield().build()),
        visible(other.onBattlefield().build()),
      ),
      stack: [buildStackEntry({ id: SPELL, source_id: SPELL, controller: 1 })],
    });
    const post = stateWith(visible(card.params({ zone: to }).build()), visible(other.params({ zone: to }).build()));
    return context(pre, post, 1, step);
  }

  it("V15-1: a blue spell returning several permanents to hand sends a wave from its controller's side; each leaves as it arrives", () => {
    const step = [bounced(X), bounced(OTHER)];
    expect(cardFlightSpecFor(step[1], sweepContext(["Blue"], step, "Hand"))).toMatchObject({
      objectId: OTHER,
      delayMs: 0,
      sweep: { look: "tsunami", casterId: 1, memberIds: [X, OTHER] },
    });
    // A spell of another colour, or a lone bounce, sends no wave; the batch keeps its stagger.
    expect(cardFlightSpecFor(step[1], sweepContext(["Red"], step, "Hand"))).toMatchObject({ delayMs: 90, sweep: null });
    expect(cardFlightSpecFor(step[0], sweepContext(["Blue"], [step[0]], "Hand"))?.sweep).toBeNull();
  });

  it("V17-3: destruction follows its source's colours and controller, apart from the top stack spell and other deaths", () => {
    const DIFFERENT = 70;
    const step = [destroyedEvent(X), destroyedEvent(OTHER), destroyedEvent(71, DIFFERENT), destroyedEvent(72, null)];
    const ctx = sweepContext(["Black"], step, "Graveyard");
    ctx.pre!.objects[DIFFERENT] = gameObjectFactory.withId(DIFFERENT).instant().controlledBy(0).params({ zone: "Stack" }).build({ color: ["White"] });
    ctx.pre!.stack.push(buildStackEntry({ id: DIFFERENT, source_id: DIFFERENT, controller: 0 }));
    expect(cardVfxSpecFor(step[0], ctx)).toMatchObject({
      destroyerId: SPELL, sweep: { look: "smoke", casterId: 1, memberIds: [X, OTHER] },
    });
    expect(cardVfxSpecFor(destroyedEvent(X, null), ctx)).toMatchObject({ destroyerId: null, sweep: null });
  });

  it("V15-2: a spell destroying several permanents sweeps light when white and smoke when black; other colours break them at once", () => {
    const step = [zoneChanged("Battlefield", "Graveyard"), destroyedEvent(X), destroyedEvent(OTHER)];
    const lookFor = (color: ManaColor[], events = step) => {
      const spec = cardVfxSpecFor(destroyedEvent(X), sweepContext(color, events, "Graveyard"));
      return spec?.kind === "shatter" ? spec.sweep?.look ?? null : undefined;
    };
    expect(lookFor(["White"])).toBe("light");
    expect(lookFor(["Black"])).toBe("smoke");
    expect(lookFor(["White", "Black"])).toBe("smoke");
    expect(lookFor(["Red"])).toBeNull();
    expect(lookFor(["White"], [destroyedEvent(X)])).toBeNull();
    expect(cardVfxSpecFor(destroyedEvent(X), sweepContext(["White"], step, "Graveyard"))).toMatchObject({
      sweep: { casterId: 1, memberIds: [X, OTHER] },
    });
  });
});

describe("the board motion's flights", () => {
  it("casts to the stack in 260 ms, sets a permanent down in 280 ms and fades a resolving spell in 260 ms", () => {
    const preHand = stateWith(visible(card.inHand().build()));
    const stack = stateWith(visible(card.params({ zone: "Stack" }).build()));
    expect(cardFlightSpecFor(spellCast, context(preHand, stack))).toMatchObject({
      route: { from: "Hand", to: "Stack" },
      flightMs: 260,
      flightLiftPx: 22,
      fadeOut: false,
    });

    // A land played without the stack takes the same set-down.
    expect(cardFlightSpecFor(zoneChanged("Hand", "Battlefield"), context(preHand, stateWith(visible(card.onBattlefield().build())))))
      .toMatchObject({ flightMs: 280, flightLiftPx: 16 });

    expect(cardFlightSpecFor(zoneChanged("Stack", "Battlefield"), context(stack, stateWith(visible(card.onBattlefield().build())))))
      .toMatchObject({ flightMs: 280, flightLiftPx: 16, fadeOut: false });

    const instant = gameObjectFactory.withId(X).named("Lightning Bolt").instant();
    const preSpell = stateWith(visible(instant.params({ zone: "Stack" }).build()));
    const postGraveyard = stateWith(visible(instant.inGraveyard().build()));
    expect(cardFlightSpecFor(zoneChanged("Stack", "Graveyard"), context(preSpell, postGraveyard)))
      .toMatchObject({ flightMs: 260, flightLiftPx: 0, fadeOut: true });
  });

  it("leaves a draw and a quiet removal on their own clocks", () => {
    expect(cardFlightSpecFor(
      zoneChanged("Library", "Hand"),
      context(stateWith(hidden(card.params({ zone: "Library" }).build())), stateWith(visible(card.inHand().build()))),
    )?.flightMs).toBeNull();

    const battlefield = stateWith(visible(card.onBattlefield().build()));
    const move: AnimationEvent = { type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to: "Graveyard" } };
    expect(cardFlightSpecFor(move, context(battlefield, stateWith(), 1, [move]))?.flightMs).toBeNull();
  });
});
