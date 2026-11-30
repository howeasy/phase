import { describe, expect, it } from "vitest";

import type { GameObject, GameEvent, GameState, StackEntry } from "../../adapter/types";
import { buildGameState, buildPlayers, buildStackEntry } from "../../test/factories/gameStateFactory";
import { buildGameObject, buildObjectMap } from "../../test/factories/gameObjectFactory";
import { normalizeEvents } from "../eventNormalizer";
import { ALL_TARGETS_FIZZLE_TOTAL_MS } from "../allTargetsFizzle";
import { COUNTER_FIZZLE_MS } from "../counterFizzle";
import {
  QUIET_REMOVAL_BOX_MS,
  QUIET_REMOVAL_FLIGHT_MS,
  QUIET_REMOVAL_STAGGER_MS,
} from "../quietRemoval";
import {
  CARD_DRAW_FADE_MS,
  CARD_DRAW_FLIGHT_MS,
  CARD_DRAW_FLIGHT_STAGGER_MS,
  CARD_VFX_FALLBACK_MAX_MS,
  EVENT_DURATIONS,
  MILL_REVEAL_FLIGHT_MS,
  MILL_REVEAL_STAGGER_MS,
  REVEAL_FAN_FLIGHT_MS,
  REVEAL_FAN_HOLD_MS,
  REVEAL_FAN_STAGGER_MS,
} from "../types";

function combatPlayerDamage(sourceId: number, playerId = 0, amount = 1): GameEvent {
  return { type: "DamageDealt", data: { source_id: sourceId, target: { Player: playerId }, amount, is_combat: true } };
}

function lifeChanged(playerId = 0, amount = -1, newTotal?: number): GameEvent {
  return { type: "LifeChanged", data: { player_id: playerId, amount, new_total: newTotal } };
}

function tokenCreated(objectId: number): GameEvent {
  return { type: "TokenCreated", data: { object_id: objectId, name: "Squirrel", source_id: 99 } };
}

function tokenEtbPair(objectId: number): GameEvent[] {
  return [
    { type: "ZoneChanged", data: { object_id: objectId, from: null, to: "Battlefield" } },
    tokenCreated(objectId),
  ];
}

function counterAdded(objectId: number): GameEvent {
  return { type: "CounterAdded", data: { object_id: objectId, counter_type: "+1/+1", count: 1 } };
}

describe("normalizeEvents", () => {
  it.each(["new", "flight", "fade"] as const)(
    "finishes a whole hand return and shuffle before redrawing (%s)", (presentation) => {
      const returns: GameEvent[] = Array.from({ length: 7 }, (_, object_id) => ({
        type: "ZoneChanged", data: { object_id, from: "Hand", to: "Library" },
      }));
      const shuffle: GameEvent = { type: "PlayerPerformedAction", data: { player_id: 0, action: "ShuffledLibrary" } };
      const draws: GameEvent[] = [0, 20, 21, 22, 23, 24, 25].map(object_id => ({
        type: "ZoneChanged", data: { object_id, from: "Library", to: "Hand" },
      }));
      const steps = normalizeEvents([...returns, shuffle, ...draws], { cardDrawPresentation: presentation });
      expect(steps.map(step => step.effects.map(effect => effect.event))).toEqual([returns, [shuffle], draws]);
      const returnMs = presentation === "fade" ? CARD_DRAW_FADE_MS : CARD_DRAW_FLIGHT_MS;
      expect(steps[0].duration).toBeGreaterThanOrEqual(returnMs + 6 * CARD_DRAW_FLIGHT_STAGGER_MS);
    },
  );

  it("never overlaps return and redraw even without a shuffle event or reused id", () => {
    const returned: GameEvent = { type: "ZoneChanged", data: { object_id: 1, from: "Hand", to: "Library" } };
    const drawn: GameEvent = { type: "ZoneChanged", data: { object_id: 2, from: "Library", to: "Hand" } };
    expect(normalizeEvents([returned, drawn]).map(step => step.effects.map(effect => effect.event)))
      .toEqual([[returned], [drawn]]);
  });

  it("keeps the resolving token source until its cards mount, without delaying unrelated stack exits", () => {
    const steps = normalizeEvents([...tokenEtbPair(11), ...tokenEtbPair(12),
      { type: "ZoneChanged", data: { object_id: 99, from: "Stack", to: "Graveyard" } },
      { type: "ZoneChanged", data: { object_id: 73, from: "Stack", to: "Graveyard" } },
    ]);
    const departures = steps.flatMap(step => step.effects).filter(e => e.event.type === "ZoneChanged" && e.event.data.from === "Stack");
    expect(departures.map(e => e.leavesAfterTokens === true)).toEqual([true, false]);
  });
  it("returns empty array for empty events", () => {
    expect(normalizeEvents([])).toEqual([]);
  });

  it("skips non-visual events", () => {
    const events: GameEvent[] = [
      { type: "PriorityPassed", data: { player_id: 0 } },
      { type: "MulliganStarted" },
      { type: "GameStarted" },
      { type: "ManaAdded", data: { player_id: 0, mana_type: "White", source_id: 1 } },
      { type: "DamageCleared", data: { object_id: 1 } },
      { type: "CardsDrawn", data: { player_id: 0, count: 1 } },
      { type: "CardDrawn", data: { player_id: 0, object_id: 1, nth_in_turn: 1, nth_in_step: 1 } },
      { type: "PermanentTapped", data: { object_id: 1 } },
      { type: "PermanentUntapped", data: { object_id: 1 } },
      { type: "Milled", data: { player_id: 0, object_id: 1, to: "Graveyard" } },
    ];

    expect(normalizeEvents(events)).toEqual([]);
  });

  it("AttackersDeclared is non-visual and produces no steps", () => {
    const events: GameEvent[] = [
      { type: "AttackersDeclared", data: { attacker_ids: [1, 2], defending_player: 1 } },
    ];

    expect(normalizeEvents(events)).toEqual([]);
  });

  // CR 605.3b: a mana ability's activation is presented like the mana it adds
  // (non-visual, so no activation sound plays per land tap), while an ordinary
  // activation keeps its step — the one the activation SFX is scheduled from.
  it("skips mana-ability activations but keeps ordinary activations", () => {
    const mana: GameEvent = { type: "AbilityActivated", data: { player_id: 0, source_id: 1, kind: "Mana" } };
    const normal: GameEvent = { type: "AbilityActivated", data: { player_id: 0, source_id: 2, kind: "Normal" } };
    const legacy: GameEvent = { type: "AbilityActivated", data: { player_id: 0, source_id: 3 } };

    expect(normalizeEvents([mana])).toEqual([]);
    const steps = normalizeEvents([normal, legacy]);
    const activations = steps.flatMap((step) => step.effects.map(({ event }) => event));
    expect(activations).toEqual([normal, legacy]);
  });

  describe("Melded", () => {
    const melded: GameEvent = {
      type: "Melded",
      data: { object_id: 10, partner_id: 11, controller: 0 },
    };
    const meldSequence: GameEvent[] = [
      { type: "ZoneChanged", data: { object_id: 10, from: "Battlefield", to: "Exile" } },
      { type: "ZoneChanged", data: { object_id: 11, from: "Battlefield", to: "Exile" } },
      { type: "ZoneChanged", data: { object_id: 10, from: "Exile", to: "Battlefield" } },
      melded,
    ];

    it("plays the forge animation as its own step at the meld duration", () => {
      const steps = normalizeEvents([
        { type: "SpellCast", data: { card_id: 1, controller: 0, object_id: 1 } },
        melded,
      ]);
      expect(steps).toHaveLength(2);
      expect(steps[1].effects.map((effect) => effect.event.type)).toEqual(["Melded"]);
      expect(steps[1].duration).toBe(EVENT_DURATIONS.Melded);
    });

    it("presents the pair's exile and entry moves through the forge animation alone", () => {
      const steps = normalizeEvents(meldSequence);
      expect(steps).toHaveLength(1);
      expect(steps[0].effects.map((effect) => effect.event.type)).toEqual(["Melded"]);
    });

    it("still animates unrelated zone moves in the same batch", () => {
      const unrelated: GameEvent = {
        type: "ZoneChanged",
        data: { object_id: 12, from: "Battlefield", to: "Graveyard" },
      };
      const steps = normalizeEvents([
        { type: "SpellCast", data: { card_id: 1, controller: 0, object_id: 1 } },
        unrelated,
        ...meldSequence,
      ]);
      const animated = steps.flatMap((step) => step.effects.map((effect) => effect.event));
      expect(animated).toContainEqual(unrelated);
      expect(animated.filter((event) => event.type === "ZoneChanged")).toHaveLength(1);
    });

    it("presents redirected exile attempts through the forge animation alone", () => {
      const steps = normalizeEvents([
        { type: "ZoneChanged", data: { object_id: 10, from: "Battlefield", to: "Graveyard" } },
        { type: "ZoneChanged", data: { object_id: 11, from: "Battlefield", to: "Command" } },
        { type: "ZoneChanged", data: { object_id: 10, from: "Graveyard", to: "Battlefield" } },
        melded,
      ]);
      expect(steps).toHaveLength(1);
      expect(steps[0].effects.map((effect) => effect.event.type)).toEqual(["Melded"]);
    });

    it("still animates a component's moves that precede the meld sequence", () => {
      const earlierExile: GameEvent = {
        type: "ZoneChanged",
        data: { object_id: 11, from: "Hand", to: "Exile" },
      };
      const earlierReturn: GameEvent = {
        type: "ZoneChanged",
        data: { object_id: 11, from: "Exile", to: "Battlefield" },
      };
      const steps = normalizeEvents([earlierExile, earlierReturn, ...meldSequence]);
      const animated = steps.flatMap((step) => step.effects.map((effect) => effect.event));
      expect(animated.filter((event) => event.type === "ZoneChanged")).toEqual([
        earlierExile,
        earlierReturn,
      ]);
    });
  });

  it("SpellCast always starts a new step", () => {
    const events: GameEvent[] = [
      { type: "SpellCast", data: { card_id: 1, controller: 0, object_id: 1 } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects[0].event.type).toBe("SpellCast");
    expect(steps[0].duration).toBe(500);
  });

  it("DamageDealt: attacker and its blockers fight simultaneously (engagement grouping)", () => {
    // Attacker 1 hits blocker 2; blocker 2 hits attacker 1 back
    const events: GameEvent[] = [
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 2 }, amount: 3, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 2, target: { Object: 1 }, amount: 2, is_combat: false } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects).toHaveLength(2);
  });

  it("DamageDealt: each attacker's engagement is a separate step", () => {
    // Attacker 1 hits blocker 2; unrelated attacker 4 hits player
    const events: GameEvent[] = [
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 2 }, amount: 3, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 4, target: { Player: 0 }, amount: 5, is_combat: false } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(2);
    expect(steps[0].effects[0].event.type).toBe("DamageDealt");
    expect(steps[1].effects[0].event.type).toBe("DamageDealt");
  });

  it("DamageDealt: each blocker in a cluster gets its own sequential step", () => {
    // Attacker 1 deals damage to blockers 2 and 3 — each blocker fight is separate.
    // Bidirectional pairing only groups A↔B1 and A↔B2; two unidirectional hits from
    // the same attacker are distinct engagements.
    const events: GameEvent[] = [
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 2 }, amount: 2, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 3 }, amount: 1, is_combat: false } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(2);
    expect(steps[0].effects).toHaveLength(1);
    expect(steps[1].effects).toHaveLength(1);
  });

  it("DamageDealt: engine emission order (attackers then blockers) produces correct pair steps", () => {
    // Engine emits all attacker assignments before blocker assignments.
    // Expected: step 1 = {1→2, 2→1}, step 2 = {1→3, 3→1}
    const events: GameEvent[] = [
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 2 }, amount: 2, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 3 }, amount: 1, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 2, target: { Object: 1 }, amount: 2, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 3, target: { Object: 1 }, amount: 1, is_combat: false } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(2);
    expect(steps[0].effects).toHaveLength(2); // 1→2 and 2→1
    expect(steps[1].effects).toHaveLength(2); // 1→3 and 3→1
  });

  it("consecutive CreatureDestroyed events group into one step (board wipe)", () => {
    const events: GameEvent[] = [
      { type: "CreatureDestroyed", data: { object_id: 1, source_id: null } },
      { type: "CreatureDestroyed", data: { object_id: 2, source_id: null } },
      { type: "CreatureDestroyed", data: { object_id: 3, source_id: null } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects).toHaveLength(3);
    expect(steps[0].duration).toBe(300 + 2 * 90 + 460);
  });

  it("V15-4: a board wipe in the engine's order, each move before its destruction, plays as one step", () => {
    const ids = Array.from({ length: 100 }, (_, i) => i + 1);
    const events: GameEvent[] = ids.flatMap((object_id): GameEvent[] => [
      { type: "ZoneChanged", data: { object_id, from: "Battlefield", to: "Graveyard" } },
      { type: "CreatureDestroyed", data: { object_id, source_id: 9 } },
    ]);

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects.map(e => e.event)).toEqual(events);
    expect(steps[0].duration).toBe(300 + 99 * 90 + 460);
  });

  it("V15-4: a destruction and its move do not join a step that holds anything else", () => {
    const events: GameEvent[] = [
      { type: "LifeChanged", data: { player_id: 0, amount: -2 } },
      { type: "ZoneChanged", data: { object_id: 1, from: "Battlefield", to: "Graveyard" } },
      { type: "CreatureDestroyed", data: { object_id: 1, source_id: null } },
    ];

    const steps = normalizeEvents(events);
    expect(steps.map((step) => step.effects.map((effect) => effect.event.type))).toEqual([
      ["LifeChanged"],
      ["ZoneChanged", "CreatureDestroyed"],
    ]);
  });

  it("V16-9: a destruction's move stays with it, across non-visual events, wherever a replacement sent it", () => {
    const events: GameEvent[] = [
      { type: "EffectResolved", data: { kind: "DealDamage", source_id: 9 } },
      { type: "ZoneChanged", data: { object_id: 9, from: "Stack", to: "Graveyard" } },
      { type: "ZoneChanged", data: { object_id: 1, from: "Battlefield", to: "Exile" } },
      { type: "ReplacementApplied", data: { source_id: 5, event_type: "ZoneChange" } },
      { type: "CreatureDestroyed", data: { object_id: 1, source_id: null } },
      { type: "ZoneChanged", data: { object_id: 2, from: "Battlefield", to: "Graveyard" } },
      { type: "PermanentSacrificed", data: { object_id: 2, player_id: 0 } },
    ];

    const steps = normalizeEvents(events);
    expect(steps.map((step) => step.effects.map((effect) => effect.event.type))).toEqual([
      ["EffectResolved", "ZoneChanged"],
      ["ZoneChanged", "CreatureDestroyed"],
      ["ZoneChanged", "PermanentSacrificed"],
    ]);
  });

  it("V17-5: a shuffle-back replacement stays in a run of destructions with its shuffle preserved", () => {
    const events: GameEvent[] = [
      { type: "ZoneChanged", data: { object_id: 1, from: "Battlefield", to: "Library" } },
      { type: "PlayerPerformedAction", data: { player_id: 0, action: "ShuffledLibrary" } },
      { type: "CreatureDestroyed", data: { object_id: 1, source_id: 9 } },
      { type: "ZoneChanged", data: { object_id: 2, from: "Battlefield", to: "Graveyard" } },
      { type: "CreatureDestroyed", data: { object_id: 2, source_id: 9 } },
    ];
    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects.map(({ event }) => event)).toEqual(events);
  });


  it("reads the fetched permanent for 260 ms before shuffling, at the same pace as the flight", () => {
    const events: GameEvent[] = [
      { type: "ZoneChanged", data: { object_id: 1, from: "Library", to: "Battlefield" } },
      { type: "PlayerPerformedAction", data: { player_id: 0, action: "ShuffledLibrary" } },
    ];
    expect(normalizeEvents(events, { pacingMultipliers: { combat: 1, banners: 1, effects: 2 } })
      .map(step => step.duration)).toEqual([1000, 616]);
  });

  it("LifeChanged groups with concurrent DamageDealt step", () => {
    const events: GameEvent[] = [
      { type: "DamageDealt", data: { source_id: 1, target: { Player: 0 }, amount: 3, is_combat: false } },
      { type: "LifeChanged", data: { player_id: 0, amount: -3 } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects).toHaveLength(2);
  });

  it("TurnStarted creates its own step", () => {
    const events: GameEvent[] = [
      { type: "TurnStarted", data: { player_id: 0, turn_number: 1 } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects[0].event.type).toBe("TurnStarted");
  });

  it("ExtraTurnCreated is non-visual while TurnStarted remains visual", () => {
    const creation: GameEvent = {
      type: "ExtraTurnCreated",
      data: { player_id: 1, anchor: 0 },
    };
    const turnStarted: GameEvent = {
      type: "TurnStarted",
      data: { player_id: 1, turn_number: 2 },
    };

    expect(normalizeEvents([creation])).toEqual([]);
    const steps = normalizeEvents([creation, turnStarted]);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects[0].event.type).toBe("TurnStarted");
  });

  it.each<GameEvent>([
    { type: "ShortcutRepetition", data: { controller: 0, repetition: 3 } },
    { type: "ResolutionHalted", data: { involved: [4, 5] } },
  ])("$type is non-visual while the events around it keep their steps", (marker) => {
    const turnStarted: GameEvent = { type: "TurnStarted", data: { player_id: 1, turn_number: 2 } };

    expect(normalizeEvents([marker, marker])).toEqual([]);
    const steps = normalizeEvents([marker, turnStarted]);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects[0].event.type).toBe("TurnStarted");
  });

  it("BlockersDeclared is non-visual (no animation step)", () => {
    const events: GameEvent[] = [
      { type: "BlockersDeclared", data: { assignments: [[3, 1]] } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(0);
  });

  it("combat pacing scales combat-only step durations", () => {
    const events: GameEvent[] = [
      { type: "DamageDealt", data: { source_id: 1, target: { Player: 0 }, amount: 3, is_combat: false } },
      { type: "SpellCast", data: { card_id: 9, controller: 0, object_id: 9 } },
    ];

    const steps = normalizeEvents(events, {
      pacingMultipliers: { effects: 1.0, combat: 1.75, banners: 1.0 },
    });
    expect(steps).toHaveLength(2);
    expect(steps[0].duration).toBeGreaterThan(EVENT_DURATIONS.DamageDealt);
    expect(steps[1].duration).toBe(EVENT_DURATIONS.SpellCast);
  });

  it("step duration equals max of effect durations", () => {
    // SpellCast (500) + ZoneChanged (400) => step duration = 500
    const events: GameEvent[] = [
      { type: "SpellCast", data: { card_id: 1, controller: 0, object_id: 1 } },
      { type: "ZoneChanged", data: { object_id: 1, from: "Hand", to: "Stack" } },
    ];

    const steps = normalizeEvents(events);
    expect(steps[0].duration).toBe(500);
  });

  it("consecutive PermanentSacrificed events group into one step", () => {
    const events: GameEvent[] = [
      { type: "PermanentSacrificed", data: { object_id: 1, player_id: 0 } },
      { type: "PermanentSacrificed", data: { object_id: 2, player_id: 0 } },
    ];

    const steps = normalizeEvents(events);
    expect(steps).toHaveLength(1);
    expect(steps[0].effects).toHaveLength(2);
  });

  it("keeps every token of a batch in one step, with no cap", () => {
    const tokenIds = Array.from({ length: 20 }, (_, i) => i + 1);
    const steps = normalizeEvents(tokenIds.flatMap(tokenEtbPair));

    expect(steps).toHaveLength(1);
    // The cards mount only when the action commits, and their fade-in starts
    // then. Stretching the step by the staggered fade would make the player
    // wait through the step and then through the fade again.
    expect(steps[0].duration).toBe(EVENT_DURATIONS.TokenCreated);
    expect(steps[0].effects.filter((effect) => effect.event.type === "TokenCreated")).toHaveLength(20);
  });

  it("keeps a small token batch together with each mounting move", () => {
    const steps = normalizeEvents([...tokenEtbPair(1), ...tokenEtbPair(2)]);

    expect(steps).toHaveLength(1);
    expect(steps[0].effects.map((effect) => effect.event.type)).toEqual([
      "ZoneChanged",
      "TokenCreated",
      "ZoneChanged",
      "TokenCreated",
    ]);
    expect(steps[0].duration).toBe(EVENT_DURATIONS.TokenCreated);
  });

  it("keeps a countered spell's fizzle inside its step", () => {
    const steps = normalizeEvents([
      { type: "SpellCountered", data: { object_id: 1, countered_by: 2 } },
    ]);

    expect(steps).toHaveLength(1);
    expect(steps[0].duration).toBe(COUNTER_FIZZLE_MS);
  });

  it("pre-scans an all-targets fizzle and takes the move's destination", () => {
    const steps = normalizeEvents([
      { type: "ZoneChanged", data: { object_id: 7, from: "Stack", to: "Graveyard" } },
      { type: "StackResolved", data: { object_id: 7, outcome: "AllTargetsIllegal" } },
    ]);

    // The move stands down; the fizzle owns the card and the beat.
    expect(steps).toHaveLength(1);
    expect(steps[0].duration).toBe(ALL_TARGETS_FIZZLE_TOTAL_MS);
    expect(steps[0].effects).toHaveLength(1);
    expect(steps[0].effects[0]?.event.type).toBe("StackResolved");
    expect(steps[0].effects[0]?.fizzleDestination).toBe("Graveyard");
  });

  it("keeps a fizzled ability's destination empty: it shakes and fades in place", () => {
    const steps = normalizeEvents([
      { type: "StackResolved", data: { object_id: 8, outcome: "AllTargetsIllegal" } },
    ]);

    expect(steps).toHaveLength(1);
    expect(steps[0].effects[0]?.fizzleDestination).toBeNull();
  });

  it("leaves a normal resolution's move and its StackResolved alone", () => {
    const steps = normalizeEvents([
      { type: "ZoneChanged", data: { object_id: 7, from: "Stack", to: "Graveyard" } },
      { type: "StackResolved", data: { object_id: 7, outcome: "Resolved" } },
    ]);

    expect(steps).toHaveLength(1);
    expect(steps[0].effects[0]?.event.type).toBe("ZoneChanged");
  });
  it("finishes the incoming cast before starting that card's outgoing resolution", () => {
    const cast: GameEvent = { type: "SpellCast", data: { card_id: 1, controller: 0, object_id: 1 } };
    const resolve: GameEvent = { type: "ZoneChanged", data: { object_id: 1, from: "Stack", to: "Battlefield" } };
    expect(normalizeEvents([cast, resolve]).map(step => step.effects.map(effect => effect.event)))
      .toEqual([[cast], [resolve]]);
  });

  it("animates every counter in its own step, dropping none", () => {
    const objectIds = Array.from({ length: 20 }, (_, i) => i + 1);
    const steps = normalizeEvents(objectIds.map(counterAdded));

    expect(steps).toHaveLength(20);
    expect(steps.every((step) => step.effects.length === 1)).toBe(true);
    expect(steps.every((step) => step.duration === EVENT_DURATIONS.CounterAdded)).toBe(true);
    expect(steps.flatMap((step) => step.effects).map((effect) => effect.event))
      .toEqual(objectIds.map(counterAdded));
  });

  it("handles mixed event sequence correctly", () => {
    const events: GameEvent[] = [
      { type: "PriorityPassed", data: { player_id: 0 } },
      { type: "SpellCast", data: { card_id: 1, controller: 0, object_id: 1 } },
      { type: "ZoneChanged", data: { object_id: 1, from: "Hand", to: "Stack" } },
      { type: "PriorityPassed", data: { player_id: 1 } },
      // Attacker 1 hits blockers 2 and 3 — each is a separate sequential step
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 2 }, amount: 3, is_combat: false } },
      { type: "DamageDealt", data: { source_id: 1, target: { Object: 3 }, amount: 2, is_combat: false } },
      { type: "LifeChanged", data: { player_id: 1, amount: -5 } },
      { type: "CreatureDestroyed", data: { object_id: 2, source_id: null } },
      { type: "CreatureDestroyed", data: { object_id: 3, source_id: null } },
    ];

    const steps = normalizeEvents(events);
    // Step 1: SpellCast + ZoneChanged
    // Step 2: DamageDealt 1→2
    // Step 3: DamageDealt 1→3 + LifeChanged (merges into last step)
    // Step 4: CreatureDestroyed x2
    expect(steps).toHaveLength(4);
    expect(steps[0].effects).toHaveLength(2);
    expect(steps[1].effects).toHaveLength(1);
    expect(steps[2].effects).toHaveLength(2);
    expect(steps[3].effects).toHaveLength(2);
  });

  it("skips StackPushed, StackResolved, and ReplacementApplied", () => {
    const events: GameEvent[] = [
      { type: "StackPushed", data: { object_id: 1 } },
      { type: "StackResolved", data: { object_id: 1 } },
      { type: "ReplacementApplied", data: { source_id: 1, event_type: "draw" } },
    ];

    expect(normalizeEvents(events)).toEqual([]);
  });

  describe("spell announcements", () => {
    const spell = buildStackEntry({ id: 7, source_id: 7 });
    const ability = buildStackEntry({
      id: 8,
      source_id: 3,
      kind: { type: "ActivatedAbility", data: { source_id: 3, ability: { targets: [] } } },
    } as Partial<StackEntry>);
    const pushed = (objectId: number): GameEvent => ({ type: "StackPushed", data: { object_id: objectId } });
    const cast: GameEvent = { type: "SpellCast", data: { card_id: 7, controller: 0, object_id: 7 } };
    const paused = { stack: [spell, ability], has_pending_cast: true };

    it("V7-3: a spell whose cast pauses after its announcement gets a step of its own", () => {
      const steps = normalizeEvents([pushed(7)], { announcementState: paused });

      expect(steps).toHaveLength(1);
      expect(steps[0].effects.map((effect) => effect.event)).toEqual([pushed(7)]);
    });

    it("V7-3: an announcement is skipped once cast in the same batch, for an ability, with no pending cast, or without flights", () => {
      expect(normalizeEvents([pushed(7), cast], { announcementState: paused }).flatMap((step) => step.effects))
        .toEqual([expect.objectContaining({ event: cast })]);
      expect(normalizeEvents([pushed(8)], { announcementState: paused })).toEqual([]);
      expect(normalizeEvents([pushed(7)], { announcementState: { ...paused, has_pending_cast: false } })).toEqual([]);
      expect(normalizeEvents([pushed(7)], { announcementState: null })).toEqual([]);
    });
  });

  it("presents every combat hit on its own, no matter how many", () => {
    const sources = Array.from({ length: 20 }, (_, i) => i + 1);
    const steps = normalizeEvents([
      ...sources.flatMap((sourceId) => [combatPlayerDamage(sourceId), lifeChanged()]),
      {
        type: "CombatDamageDealtToPlayer",
        data: {
          player_id: 0,
          source_amounts: sources.map((sourceId) => [sourceId, 1] as [number, number]),
          total_damage: sources.length,
        },
      },
    ]);

    // Each hit is its own step; the life change it causes joins that hit, and
    // the engine's aggregate report stays non-visual.
    expect(steps).toHaveLength(sources.length);
    expect(steps.every((step) => step.effects[0].event.type === "DamageDealt")).toBe(true);
    expect(steps.flatMap((step) => step.effects).filter((effect) => effect.event.type === "DamageDealt"))
      .toHaveLength(sources.length);
  });

  it("covers a wide mill's last Classic reveal without shortening the 80 ms gap", () => {
    const ids = Array.from({ length: 20 }, (_, index) => index + 1);
    const steps = normalizeEvents(
      ids.map((objectId) => ({ type: "ZoneChanged", data: { object_id: objectId, from: "Library", to: "Graveyard" } })),
    );

    expect(steps).toHaveLength(1);
    const classicLastLanding = MILL_REVEAL_FLIGHT_MS + 19 * MILL_REVEAL_STAGGER_MS;
    expect(steps[0].duration).toBeGreaterThanOrEqual(classicLastLanding);
  });

  it("budgets no stagger for a leaving player's board: the presenter holds the step for what it lifts", () => {
    const objects = Array.from({ length: 20 }, (_, index) =>
      buildGameObject({
        id: index + 1,
        name: `Permanent ${index + 1}`,
        zone: "Battlefield",
        controller: 1,
        owner: 1,
      }),
    );
    const preEventState = buildGameState({ objects: buildObjectMap(...objects) });
    const steps = normalizeEvents(
      [{ type: "PlayerLost", data: { player_id: 1, reasons: ["LifeTotal"] } }],
      { preEventState },
    );

    expect(steps).toHaveLength(1);
    // Twenty objects would have budgeted a 1120 ms stagger; the count of
    // objects says nothing about how many surfaces are drawn to lift.
    expect(steps[0].duration).toBe(EVENT_DURATIONS.PlayerLost);
    expect(steps[0].duration).toBe(0);
    expect(normalizeEvents(
      [{ type: "PlayerLost", data: { player_id: 1, reasons: ["LifeTotal"] } }],
    )[0]?.duration).toBe(steps[0].duration);
  });

  describe("PowerToughnessChanged", () => {
    function glow(objectId: number, power: number, toughness: number): GameEvent {
      return {
        type: "PowerToughnessChanged",
        data: {
          object_id: objectId,
          incarnation: 1,
          power,
          toughness,
          power_delta: 3,
          toughness_delta: 3,
          kind: "BoundaryPresentation",
        },
      };
    }

    it("keeps the SBA layer report and legacy events non-visual", () => {
      const layerReport: GameEvent = {
        type: "PowerToughnessChanged",
        data: {
          object_id: 1,
          incarnation: 1,
          power: 4,
          toughness: 4,
          power_delta: 3,
          toughness_delta: 3,
          kind: "LayerReevaluation",
        },
      };
      const legacy: GameEvent = {
        type: "PowerToughnessChanged",
        data: { object_id: 1, power: 4, toughness: 4, power_delta: 3, toughness_delta: 3 },
      };

      expect(normalizeEvents([layerReport])).toEqual([]);
      expect(normalizeEvents([legacy])).toEqual([]);
    });

    it("presents the boundary diff at the pump duration", () => {
      const steps = normalizeEvents([glow(1, 4, 4)]);

      expect(steps).toHaveLength(1);
      expect(steps[0].effects.map((effect) => effect.event)).toEqual([glow(1, 4, 4)]);
      expect(steps[0].duration).toBe(EVENT_DURATIONS.PowerToughnessChanged);
    });

    it("keeps the departure separate from both surviving creatures' glows", () => {
      const departed: GameEvent = { type: "ZoneChanged", data: { object_id: 3, from: "Battlefield", to: "Graveyard" } };
      const first = glow(1, 4, 4);
      const second = glow(2, 5, 5);
      expect(normalizeEvents([departed, first, second]).map(step => step.effects.map(({ event }) => event)))
        .toEqual([[departed], [first, second]]);
    });

    it("collapses a mass pump into one step", () => {
      const steps = normalizeEvents([glow(1, 4, 4), glow(2, 5, 5), glow(3, 6, 6)]);

      expect(steps).toHaveLength(1);
      expect(steps[0].effects.map((effect) => effect.event.type)).toEqual([
        "PowerToughnessChanged",
        "PowerToughnessChanged",
        "PowerToughnessChanged",
      ]);
    });
  });

  describe("library-to-hand draw timing", () => {
    const draw = (objectId: number): GameEvent => ({
      type: "ZoneChanged",
      data: { object_id: objectId, from: "Library", to: "Hand" },
    });

    /** `counts[i]` cards drawn into owner `i`'s hand in one batch, with the
     *  post-event state that says whose hand each card joins. */
    function tableDraws(counts: number[]): { events: GameEvent[]; state: GameState } {
      const objects: GameObject[] = [];
      const events: GameEvent[] = [];
      let objectId = 1;
      counts.forEach((count, owner) => {
        for (let index = 0; index < count; index++) {
          const id = objectId++;
          objects.push(
            buildGameObject({ id, owner, zone: "Hand", display_visible_to_viewer: true }),
          );
          events.push(draw(id));
        }
      });
      const players = buildPlayers(counts.map((_, owner) => owner));
      return { events, state: buildGameState({ objects: buildObjectMap(...objects), players }) };
    }

    it("makes a single draw's step cover its flight", () => {
      const steps = normalizeEvents([draw(1)]);

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(CARD_DRAW_FLIGHT_MS);
    });

    it("spaces several draws inside one step and covers the last flight", () => {
      const steps = normalizeEvents([draw(1), draw(2), draw(3)]);

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(
        CARD_DRAW_FLIGHT_MS + 2 * CARD_DRAW_FLIGHT_STAGGER_MS,
      );
    });

    it("launches one flight per hand and ends at the last one to land", () => {
      const { events, state } = tableDraws([1, 1, 1]);

      const steps = normalizeEvents(events, { postEventState: state });

      expect(steps).toHaveLength(1);
      expect(steps[0].effects).toHaveLength(3);
      // Every player's only flight leaves at once: no table-wide queue.
      expect(steps[0].duration).toBe(CARD_DRAW_FLIGHT_MS);
    });

    it("covers each hand's own stagger, not one queue across the table", () => {
      const { events, state } = tableDraws([3, 1, 1]);

      const steps = normalizeEvents(events, { postEventState: state });

      expect(steps).toHaveLength(1);
      expect(steps[0].effects).toHaveLength(5);
      // Only the hand that draws three cards is still flying at the end.
      expect(steps[0].duration).toBe(
        CARD_DRAW_FLIGHT_MS + 2 * CARD_DRAW_FLIGHT_STAGGER_MS,
      );
    });

    it("paces each hand's stagger with the effects multiplier", () => {
      const { events, state } = tableDraws([2, 2]);

      const steps = normalizeEvents(events, {
        postEventState: state,
        pacingMultipliers: { effects: 2, combat: 1, banners: 1 },
      });

      expect(steps[0].duration).toBe(
        (CARD_DRAW_FLIGHT_MS + CARD_DRAW_FLIGHT_STAGGER_MS) * 2,
      );
    });

    it("keeps every hand's reduced-motion fade inside its own fan", () => {
      const single = tableDraws([1, 1, 1]);
      const fades = normalizeEvents(single.events, {
        postEventState: single.state,
        cardDrawPresentation: "fade",
      });
      expect(fades[0].duration).toBe(CARD_DRAW_FADE_MS);

      const mixed = tableDraws([2, 1]);
      const staggered = normalizeEvents(mixed.events, {
        postEventState: mixed.state,
        cardDrawPresentation: "fade",
      });
      expect(staggered[0].duration).toBe(CARD_DRAW_FADE_MS + CARD_DRAW_FLIGHT_STAGGER_MS);
    });

    it("leaves other zone changes at their own duration", () => {
      const steps = normalizeEvents([
        { type: "ZoneChanged", data: { object_id: 1, from: "Stack", to: "Battlefield" } },
      ]);

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(EVENT_DURATIONS.ZoneChanged);
    });

    it("scales the flight and the gap with effects pacing", () => {
      const steps = normalizeEvents([draw(1), draw(2)], {
        pacingMultipliers: { effects: 2, combat: 1, banners: 1 },
      });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(
        (CARD_DRAW_FLIGHT_MS + CARD_DRAW_FLIGHT_STAGGER_MS) * 2,
      );
      // The flight's own clock reads the same multiplier the step was built at.
      expect(steps[0].effects[0].pacing).toBe(2);
      expect(steps[0].effects[0].drawStaggerMs).toBe(CARD_DRAW_FLIGHT_STAGGER_MS);
    });

    it("covers the New style's own flights and a deferred Classic fallback", () => {
      const steps = normalizeEvents([draw(1), draw(2)], {
        cardDrawPresentation: "new",
      });

      expect(steps).toHaveLength(1);
      // The New flight leaves at its own 90 ms gap (340 + 90), and a draw the
      // layer hands back late still gets the whole 450 ms Classic flight after
      // its face-readiness wait.
      expect(steps[0].duration).toBe(CARD_VFX_FALLBACK_MAX_MS + CARD_DRAW_FLIGHT_MS + CARD_DRAW_FLIGHT_STAGGER_MS);
    });

    it("covers a large New-style drawing batch's last flight in full", () => {
      const ids = Array.from({ length: 20 }, (_, index) => index + 1);
      const steps = normalizeEvents(ids.map(draw), { cardDrawPresentation: "new" });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(CARD_VFX_FALLBACK_MAX_MS + CARD_DRAW_FLIGHT_MS + 19 * CARD_DRAW_FLIGHT_STAGGER_MS);
    });

    it("covers New-style draws per hand instead of queueing the table", () => {
      for (const counts of [[20, 20], [20, 3]]) {
        const { events, state } = tableDraws(counts);
        const [step] = normalizeEvents(events, {
          postEventState: state,
          cardDrawPresentation: "new",
        });
        expect(step.duration).toBe(CARD_VFX_FALLBACK_MAX_MS + CARD_DRAW_FLIGHT_MS + 19 * CARD_DRAW_FLIGHT_STAGGER_MS);
      }
    });

    it("covers only reduced motion's fade when the card fades in place", () => {
      const single = normalizeEvents([draw(1)], { cardDrawPresentation: "fade" });
      expect(single[0].duration).toBe(CARD_DRAW_FADE_MS);

      const staggered = normalizeEvents([draw(1), draw(2)], {
        cardDrawPresentation: "fade",
      });
      expect(staggered[0].duration).toBe(CARD_DRAW_FADE_MS + CARD_DRAW_FLIGHT_STAGGER_MS);
    });
  });

  it.each([0.5, 1, 2])("covers every reveal's flight and hold at effects pacing %s", (effects) => {
    const event: GameEvent = {
      type: "CardsRevealed",
      data: { player: 0, card_ids: [], card_names: Array.from({ length: 20 }, (_, i) => `Card ${i}`) },
    };
    const steps = normalizeEvents([event], {
      pacingMultipliers: { effects, combat: 1, banners: 1 },
    });
    expect(steps[0].duration).toBe(Math.round(
      (19 * REVEAL_FAN_STAGGER_MS + REVEAL_FAN_FLIGHT_MS + REVEAL_FAN_HOLD_MS) * effects,
    ));
  });

  describe("quiet removal step timing", () => {
    const quietMove = (objectId: number): GameEvent => ({
      type: "ZoneChanged",
      data: { object_id: objectId, from: "Battlefield", to: "Graveyard" },
    });
    const exileMove = (objectId: number): GameEvent => ({
      type: "ZoneChanged",
      data: { object_id: objectId, from: "Battlefield", to: "Exile" },
    });
    const effectsPacing = (effects: number) => ({ effects, combat: 1, banners: 1 });

    it.each([
      { presentation: "flight" as const, length: QUIET_REMOVAL_BOX_MS },
      { presentation: "new" as const, length: QUIET_REMOVAL_FLIGHT_MS },
    ])("covers one removal at its $presentation length", ({ presentation, length }) => {
      const steps = normalizeEvents([quietMove(1)], { cardDrawPresentation: presentation });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(length);
    });

    it.each([
      { presentation: "flight" as const, length: QUIET_REMOVAL_BOX_MS },
      { presentation: "new" as const, length: QUIET_REMOVAL_FLIGHT_MS },
    ])("covers the last of a $presentation batch, stagger included", ({ presentation, length }) => {
      const steps = normalizeEvents([quietMove(1), quietMove(2), quietMove(3)], {
        cardDrawPresentation: presentation,
      });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(length + 2 * QUIET_REMOVAL_STAGGER_MS);
    });

    it.each([
      { presentation: "flight" as const, length: QUIET_REMOVAL_BOX_MS },
      { presentation: "new" as const, length: QUIET_REMOVAL_FLIGHT_MS },
    ])("keeps 20 simultaneous removals 90 ms apart ($presentation)", ({ presentation, length }) => {
      const batch = Array.from({ length: 20 }, (_, index) => quietMove(index + 1));
      const steps = normalizeEvents(batch, { cardDrawPresentation: presentation });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(length + 19 * QUIET_REMOVAL_STAGGER_MS);
    });

    it.each([
      { presentation: "flight" as const, length: QUIET_REMOVAL_BOX_MS },
      { presentation: "new" as const, length: QUIET_REMOVAL_FLIGHT_MS },
    ])("paces a $presentation batch at 0.5 and 2", ({ presentation, length }) => {
      const batch = [quietMove(1), quietMove(2), quietMove(3)];

      for (const pacing of [0.5, 2]) {
        const options = {
          cardDrawPresentation: presentation,
          pacingMultipliers: effectsPacing(pacing),
        };
        const single = normalizeEvents([quietMove(1)], options);
        expect(single[0].duration).toBe(Math.round(length * pacing));

        const steps = normalizeEvents(batch, options);
        expect(steps[0].duration).toBe(
          Math.round((length + 2 * QUIET_REMOVAL_STAGGER_MS) * pacing),
        );
      }
    });

    it("adds nothing at zero effects pacing", () => {
      const steps = normalizeEvents([quietMove(1), quietMove(2)], {
        cardDrawPresentation: "new",
        pacingMultipliers: effectsPacing(0),
      });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(0);
    });

    it("covers several hundred removals with one stagger place per card", () => {
      const count = 400;
      const batch = Array.from({ length: count }, (_, index) => quietMove(index + 1));
      const steps = normalizeEvents(batch, { cardDrawPresentation: "flight" });

      expect(steps).toHaveLength(1);
      expect(steps[0].duration).toBe(
        QUIET_REMOVAL_BOX_MS + (count - 1) * QUIET_REMOVAL_STAGGER_MS,
      );
    });

    it("covers a New-style exile's stagger on top of today's duration", () => {
      const steps = normalizeEvents([exileMove(1), exileMove(2), exileMove(3)], {
        cardDrawPresentation: "new",
      });

      expect(steps[0].duration).toBe(
        EVENT_DURATIONS.ZoneChanged + 2 * QUIET_REMOVAL_STAGGER_MS,
      );
    });

    it.each(["flight", "new"] as const)(
      "keeps a destruction's step at today's duration (%s)",
      (presentation) => {
        const steps = normalizeEvents(
          [quietMove(1), { type: "CreatureDestroyed", data: { object_id: 1, source_id: null } }],
          { cardDrawPresentation: presentation },
        );

        expect(steps).toHaveLength(1);
        expect(steps[0].duration).toBe(EVENT_DURATIONS.ZoneChanged);
      },
    );
  });
});
