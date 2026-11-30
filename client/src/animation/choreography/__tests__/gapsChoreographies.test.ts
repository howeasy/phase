import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { GameObject, GameState } from "../../../adapter/types.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import type { AnimationEvent, StepEffect } from "../../types.ts";
import type { ChoreographyContext, ClassicPresenter } from "../../presenters/types.ts";
import { presentEffect } from "../index.ts";

const X = 11;
const Y = 12;
const Z = 13;

function boardObject(id: number, overrides: Partial<GameObject> = {}): GameObject {
  return buildGameObject({
    id,
    name: `Card ${id}`,
    zone: "Battlefield",
    display_visible_to_viewer: true,
    ...overrides,
  });
}

function state(...objects: GameObject[]): GameState {
  return buildGameState({ objects: buildObjectMap(...objects) });
}

function seed(pre: GameState | null, post: GameState | null): void {
  useGameStore.setState({ gameState: pre, lastCommittedSeq: 0 });
  useAnimationStore.getState().setAnimationNewState(post);
}

function rect(x = 10, y = 20): DOMRect {
  return new DOMRect(x, y, 63, 88);
}

interface Calls {
  values: string[];
  slideEdges: boolean[];
  /** The `departing` set each seat close was handed. */
  departing?: Array<readonly number[] | undefined>;
  /** What each seat close reports back as the motion it started, in order. */
  closeMs?: number[];
  /** What the choreography asked the host to hold the step for. */
  held?: number[];
}

function recordingClassic(
  calls: Calls,
  options: { objectRect?: (objectId: number) => DOMRect | null } = {},
): ClassicPresenter {
  return {
    spawnFloat: () => {},
    spawnDeathClone: () => {},
    spawnQuietRemoval: () => {},
    spawnReveal: () => {},
    spawnCastArc: () => {},
    spawnMillReveal: () => {},
    spawnHandDraw: () => {},
    handSlotRect: () => ({ x: 0, y: 0, width: 80, height: 112 }),
    spawnRippleReveal: () => {},
    spawnFizzle: () => {},
    spawnAllTargetsFizzle: (fizzle) => {
      calls.values.push(
        `allTargetsFizzle:${fizzle.objectId}:${fizzle.destination ? "drop" : "fade"}:${fizzle.pace}`,
      );
    },
    spawnCardTurn: (turn) => {
      calls.values.push(
        `cardTurn:${turn.objectId}:${turn.mode}:${turn.timeScale}`
        + `:${turn.before ? "face" : "back"}:${turn.after ? "face" : "back"}`,
      );
    },
    spawnAbilityCopy: (copy) => {
      calls.values.push(
        `abilityCopy:${copy.sourceId}:${copy.stackEntryId}:${copy.timeScale}`
        + `:${copy.snapshot ? "face" : "back"}`,
      );
    },
    spawnAttachmentTuck: (attachmentId, target, timeScale) => {
      calls.values.push(
        `attachmentTuck:${attachmentId}:${"Object" in target ? `object:${target.Object}` : `player:${target.Player}`}:${timeScale}`,
      );
    },
    spawnControlSlide: (objectId, controller, timeScale, showEdge) => {
      calls.values.push(`controlSlide:${objectId}:${controller}:${timeScale}`);
      calls.slideEdges.push(showEdge);
    },
    spawnSeatClose: (playerId, timeScale, _snapshotSeq, departing) => {
      calls.values.push(`seatClose:${playerId}:${timeScale}`);
      calls.departing?.push(departing);
      return calls.closeMs?.shift() ?? 0;
    },
    spawnLibraryRiffle: (playerId, timeScale, mode) => {
      calls.values.push(`libraryRiffle:${playerId}:${timeScale}:${mode}`);
    },
    spawnMeldForge: () => {},
    queuePendingDeath: () => {},
    showVignette: () => {},
    clearVignette: () => {},
    landDamageHit: () => {},
    particles: {
      explosion: () => {},
      spellImpact: () => {},
      playerDamage: () => {},
      healEffect: () => {},
      summonBurst: () => {},
      slamImpact: () => {},
      forgeStrike: () => {},
      forgeHeat: () => {},
    },
    screenShake: () => {},
    objectRect: options.objectRect ?? (() => rect()),
    snapshotRect: () => rect(),
    registryRect: () => rect(),
    objectPosition: () => ({ x: 50, y: 60 }),
    playerHudPosition: () => ({ x: 100, y: 120 }),
    damageTargetPosition: () => ({ x: 200, y: 220 }),
    center: (value) => ({ x: value.x + value.width / 2, y: value.y + value.height / 2 }),
    cardElement: () => null,
    pileRect: () => null,
    exilePileRect: () => null,
    playerHudRect: () => rect(),
    scheduleStepTimeout: () => {},
  };
}

function effectFor(event: AnimationEvent, duration: number): StepEffect {
  return { event, duration };
}

function contextFor(
  effect: StepEffect,
  calls: Calls,
  options: {
    stepEffects?: StepEffect[];
    owningStepMs?: number;
    speed?: number;
    reduceMotion?: boolean;
    newStyle?: boolean;
    objectRect?: (objectId: number) => DOMRect | null;
  } = {},
): ChoreographyContext {
  const owningStepMs = options.owningStepMs ?? effect.duration;
  return {
    stepEffects: options.stepEffects ?? [effect],
    owningStepMs,
    snapshotSeq: 5,
    holdStepFor: (ms) => calls.held?.push(ms),
    pace: options.speed ?? 1,
    vfxQuality: "full",
    reduceMotion: options.reduceMotion ?? false,
    classic: recordingClassic(calls, { objectRect: options.objectRect }),
    cardVfx: {
      available: options.newStyle ?? true,
      present: (_spec, classic) => classic(),
      presentBlow: (_spec, classic) => classic,
    },
  };
}

beforeEach(() => {
  useGameStore.setState({ gameState: null, lastCommittedSeq: 0 });
  useAnimationStore.getState().setAnimationNewState(null);
  useAnimationStore.setState({ abandonedSnapshotSeq: 0 });
});

afterEach(() => {
  useGameStore.setState({ gameState: null, lastCommittedSeq: 0 });
  useAnimationStore.getState().setAnimationNewState(null);
  useAnimationStore.setState({ abandonedSnapshotSeq: 0 });
});

describe("a permanent turning over", () => {
  it("turns in place with both faces and the 260 ms clock", () => {
    seed(state(boardObject(X)), state(boardObject(X, { transformed: true, back_face: { name: "Aberration" } as GameObject["back_face"] })));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor({ type: "Transformed", data: { object_id: X } }, 260);

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`cardTurn:${X}:turn:1:face:face`]);
  });

  it("uses a plain cross-fade in the Classic style", () => {
    seed(state(boardObject(X)), state(boardObject(X, { transformed: true })));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor({ type: "TurnedFaceUp", data: { object_id: X } }, 260);
    const context = contextFor(effect, calls, { newStyle: false });

    presentEffect(effect, context);

    expect(calls.values).toEqual([`cardTurn:${X}:fade:1:face:face`]);
  });

  it("shows a card back for a face the viewer may not see", () => {
    seed(
      state(boardObject(X, { display_visible_to_viewer: false, face_down: true })),
      state(boardObject(X)),
    );
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor({ type: "TurnedFaceUp", data: { object_id: X } }, 260);

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`cardTurn:${X}:turn:1:back:face`]);
  });

  it("shows nothing under reduced motion or without a board surface", () => {
    seed(state(boardObject(X)), state(boardObject(X, { transformed: true })));
    const reduced: Calls = { values: [], slideEdges: [] };
    const reducedEffect = effectFor({ type: "Transformed", data: { object_id: X } }, 260);

    presentEffect(reducedEffect, contextFor(reducedEffect, reduced, { reduceMotion: true }));

    const absent: Calls = { values: [], slideEdges: [] };
    presentEffect(
      reducedEffect,
      contextFor(reducedEffect, absent, { objectRect: () => null }),
    );

    expect(reduced.values).toEqual([]);
    expect(absent.values).toEqual([]);
  });
});

describe("an activated ability's copy", () => {
  it("flies from the source to the entry the engine named for it", () => {
    seed(state(boardObject(X)), state(boardObject(X)));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "AbilityActivated", data: { player_id: 0, source_id: X, stack_entry: Y } },
      220,
    );

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`abilityCopy:${X}:${Y}:1:face`]);
  });

  it("scales the copy by the effect's own category pacing", () => {
    seed(state(boardObject(X)), state(boardObject(X)));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect: StepEffect = {
      event: { type: "AbilityActivated", data: { player_id: 0, source_id: X, stack_entry: Y } },
      duration: 110,
      pacing: 0.5,
    };

    presentEffect(effect, contextFor(effect, calls, { owningStepMs: 110 }));

    expect(calls.values).toEqual([`abilityCopy:${X}:${Y}:0.5:face`]);
  });

  it("holds a short beat for the full copy instead of squeezing the flight", () => {
    seed(state(boardObject(X)), state(boardObject(X)));
    const calls: Calls = { values: [], slideEdges: [], held: [] };
    const effect = effectFor(
      { type: "AbilityActivated", data: { player_id: 0, source_id: X, stack_entry: Y } }, 220,
    );
    presentEffect(effect, contextFor(effect, calls, { speed: 2, owningStepMs: 100 }));
    expect(calls.values).toEqual([`abilityCopy:${X}:${Y}:2:face`]);
    expect(calls.held).toEqual([440]);
  });

  it("shows the committed entry at once without a stack entry, a board surface or motion", () => {
    seed(state(boardObject(X)), state(boardObject(X)));
    const legacy: Calls = { values: [], slideEdges: [] };
    const legacyEffect = effectFor(
      { type: "AbilityActivated", data: { player_id: 0, source_id: X } },
      220,
    );
    presentEffect(legacyEffect, contextFor(legacyEffect, legacy));

    const absent: Calls = { values: [], slideEdges: [] };
    const named = effectFor(
      { type: "AbilityActivated", data: { player_id: 0, source_id: X, stack_entry: Y } },
      220,
    );
    presentEffect(named, contextFor(named, absent, { objectRect: () => null }));

    const reduced: Calls = { values: [], slideEdges: [] };
    presentEffect(named, contextFor(named, reduced, { reduceMotion: true }));

    expect(legacy.values).toEqual([]);
    expect(absent.values).toEqual([]);
    expect(reduced.values).toEqual([]);
  });
});

describe("an attachment tucking under its host", () => {
  it("slides to an object host", () => {
    seed(state(boardObject(X), boardObject(Y)), state(boardObject(X, { attached_to: { type: "Object", data: Y } })));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "Attached", data: { attachment_id: X, target: { Object: Y } } },
      220,
    );

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`attachmentTuck:${X}:object:${Y}:1`]);
  });

  it("slides to a player host", () => {
    seed(state(boardObject(X)), state(boardObject(X)));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "Attached", data: { attachment_id: X, target: { Player: 1 } } },
      220,
    );

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`attachmentTuck:${X}:player:1:1`]);
  });

  it("does not double an entry flight: no board surface, no tuck", () => {
    seed(state(boardObject(X)), state(boardObject(X)));
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "Attached", data: { attachment_id: X, target: { Object: Y } } },
      220,
    );

    presentEffect(effect, contextFor(effect, calls, { objectRect: () => null }));

    expect(calls.values).toEqual([]);
  });
});

describe("a creature changing controller", () => {
  it("slides every card and lights each new board once", () => {
    seed(state(boardObject(X), boardObject(Y), boardObject(Z)), state(boardObject(X)));
    const effects = [
      effectFor({ type: "ControllerChanged", data: { object_id: X, old_controller: 0, new_controller: 1 } }, 240),
      effectFor({ type: "ControllerChanged", data: { object_id: Y, old_controller: 0, new_controller: 1 } }, 240),
      effectFor({ type: "ControllerChanged", data: { object_id: Z, old_controller: 0, new_controller: 2 } }, 240),
    ];
    const calls: Calls = { values: [], slideEdges: [] };
    for (const effect of effects) {
      presentEffect(effect, contextFor(effect, calls, { stepEffects: effects, owningStepMs: 600 }));
    }

    expect(calls.values).toEqual([
      `controlSlide:${X}:1:1`,
      `controlSlide:${Y}:1:1`,
      `controlSlide:${Z}:2:1`,
    ]);
    expect(calls.slideEdges).toEqual([true, false, true]);
  });
});

describe("a player leaving", () => {
  it("closes each leaving seat, so a team closes together", () => {
    const effects = [
      effectFor({ type: "PlayerLost", data: { player_id: 1, reasons: ["LifeTotal"] } }, 380),
      effectFor({ type: "PlayerLost", data: { player_id: 2, reasons: ["Poison"] } }, 380),
    ];
    const calls: Calls = { values: [], slideEdges: [] };
    for (const effect of effects) {
      presentEffect(effect, contextFor(effect, calls, { stepEffects: effects, owningStepMs: 380 }));
    }

    expect(calls.values).toEqual(["seatClose:1:1", "seatClose:2:1"]);
  });

  it("shows the committed board at once under reduced motion, and holds nothing", () => {
    const calls: Calls = { values: [], slideEdges: [], held: [] };
    const effect = effectFor({ type: "PlayerLost", data: { player_id: 1, reasons: ["Conceded"] } }, 0);

    presentEffect(effect, contextFor(effect, calls, { reduceMotion: true }));

    expect(calls.values).toEqual([]);
    expect(calls.held).toEqual([]);
  });

  it("hands every seat the whole departing set, so the grid can reflow once", () => {
    const effects = [
      effectFor({ type: "PlayerLost", data: { player_id: 1, reasons: ["LifeTotal"] } }, 0),
      effectFor({ type: "PlayerLost", data: { player_id: 2, reasons: ["Poison"] } }, 0),
    ];
    const calls: Calls = { values: [], slideEdges: [], departing: [] };
    for (const effect of effects) {
      presentEffect(effect, contextFor(effect, calls, { stepEffects: effects }));
    }

    expect(calls.departing).toEqual([[1, 2], [1, 2]]);
  });

  it("holds the step for the motion the presenter actually started, longest seat winning", () => {
    const effects = [
      effectFor({ type: "PlayerLost", data: { player_id: 1, reasons: ["LifeTotal"] } }, 0),
      effectFor({ type: "PlayerLost", data: { player_id: 2, reasons: ["Poison"] } }, 0),
    ];
    const calls: Calls = { values: [], slideEdges: [], closeMs: [380, 0], held: [] };
    for (const effect of effects) {
      presentEffect(effect, contextFor(effect, calls, { stepEffects: effects, owningStepMs: 0 }));
    }

    // The seat with nothing on screen to animate reports nothing to wait for.
    expect(calls.held).toEqual([380]);
  });

  it("plays at the paced clock, not squeezed into a step that carries no duration", () => {
    const effect = {
      ...effectFor({ type: "PlayerLost", data: { player_id: 1, reasons: ["Conceded"] } }, 0),
      pacing: 2,
    };
    const calls: Calls = { values: [], slideEdges: [] };

    presentEffect(effect, contextFor(effect, calls, { speed: 1.5, owningStepMs: 0 }));

    expect(calls.values).toEqual(["seatClose:1:3"]);
  });
});

describe("a spell whose every target is illegal", () => {
  const illegalFizzle: AnimationEvent = {
    type: "StackResolved",
    data: { object_id: X, outcome: "AllTargetsIllegal" },
  };

  it("shakes the stack entry and drops it to the move's zone", () => {
    seed(
      state(boardObject(X, { zone: "Stack" })),
      state(boardObject(X, { zone: "Graveyard" })),
    );
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(illegalFizzle, 575);
    effect.fizzleDestination = "Graveyard";

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`allTargetsFizzle:${X}:drop:1`]);
  });

  it("shakes and fades an ability, which has no card to drop", () => {
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(illegalFizzle, 575);
    effect.fizzleDestination = null;

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([`allTargetsFizzle:${X}:fade:1`]);
  });

  it("presents nothing for a normal resolution", () => {
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "StackResolved", data: { object_id: X, outcome: "Resolved" } },
      380,
    );

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([]);
  });

  it("shows the committed result at once under reduced motion or speed 0", () => {
    const reduced: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(illegalFizzle, 575);
    effect.fizzleDestination = "Graveyard";
    presentEffect(effect, contextFor(effect, reduced, { reduceMotion: true }));

    const instant: Calls = { values: [], slideEdges: [] };
    presentEffect(effect, contextFor(effect, instant, { speed: 0 }));

    expect(reduced.values).toEqual([]);
    expect(instant.values).toEqual([]);
  });
});

describe("a search and shuffle", () => {
  it("riffles the shuffling player's library in the New style", () => {
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "PlayerPerformedAction", data: { player_id: 1, action: "ShuffledLibrary" } },
      308,
    );

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual(["libraryRiffle:1:1:riffle"]);
  });

  it("uses a simple fade in the Classic style", () => {
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "PlayerPerformedAction", data: { player_id: 1, action: "ShuffledLibrary" } },
      308,
    );

    presentEffect(effect, contextFor(effect, calls, { newStyle: false }));

    expect(calls.values).toEqual(["libraryRiffle:1:1:fade"]);
  });

  it("leaves every other performed action alone", () => {
    const calls: Calls = { values: [], slideEdges: [] };
    const effect = effectFor(
      { type: "PlayerPerformedAction", data: { player_id: 1, action: "Proliferate" } },
      200,
    );

    presentEffect(effect, contextFor(effect, calls));

    expect(calls.values).toEqual([]);
  });
});
