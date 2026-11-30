import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { render } from "@testing-library/react";
import { formatLifeReadout, useDisplayedLife } from "../../../hooks/useDisplayedLife.ts";

import type { GameObject, GameState } from "../../../adapter/types.ts";
import { COMBAT_STRIKE_BANDS } from "../../combatStrike.ts";
import { cancelCombatMotions } from "../../../components/animation/CardSlamAnimation.tsx";
import { audioManager } from "../../../audio/AudioManager.ts";
import type { CardVfxLayerHandle } from "../../../components/animation/cardVfx/CardVfxLayer.tsx";
import type { CardVfxSpec } from "../../../components/animation/cardVfx/cardVfxSpecs.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPlayers,
  buildStackEntry,
  gameStateFactory,
} from "../../../test/factories/gameStateFactory.ts";
import type { AnimationEvent, StepEffect } from "../../types.ts";
import { EVENT_DURATIONS } from "../../types.ts";
import type { BatchTiming } from "../../batchTiming.ts";
import { clearCounterFizzles } from "../../counterFizzle.ts";
import { TOKEN_FADE_MS } from "../../boardMotion.ts";
import { clearTokenArrivals, peekTokenArrival } from "../../tokenArrival.ts";
import { clearCardLandings, takeCardLanding } from "../../cardLanding.ts";
import { createCardVfxPresenter } from "../../presenters/cardVfx.ts";
import type { ChoreographyContext, ClassicPresenter } from "../../presenters/types.ts";
import { presentEffect } from "../index.ts";
import {
  QUIET_REMOVAL_BOX_MS,
  QUIET_REMOVAL_STAGGER_MS,
} from "../../quietRemoval.ts";

const slams = vi.hoisted(() => ({
  impact: null as (() => void) | null,
  knockbacks: 0,
}));

vi.mock("../../../components/animation/CardSlamAnimation.tsx", async (importOriginal) => {
  // This factory is hoisted above the file's imports, so the actual module can
  // only be reached through a dynamic import here.
  const actual = await importOriginal<typeof import("../../../components/animation/CardSlamAnimation.tsx")>();
  return {
    ...actual,
    applyCombatSlam: vi.fn((
      _element: HTMLElement, _objectId: number, _targetX: number, _targetY: number,
      _pace: number, _band: unknown, onImpact: () => void,
    ) => {
      slams.impact = onImpact;
      return () => {};
    }),
    applyCombatKnockback: vi.fn(() => {
      slams.knockbacks += 1;
      return () => {};
    }),
    applyCardSlam: vi.fn((
      _element: HTMLElement,
      _targetX: number,
      _targetY: number,
      _speedMultiplier: number,
      onImpact: () => void,
    ) => {
      slams.impact = onImpact;
      return true;
    }),
    applyCardKnockback: vi.fn(() => {
      slams.knockbacks += 1;
      return true;
    }),
  };
});

const X = 7;
const Y = 8;
const TOKEN = 9;

function boardObject(id: number, zone: GameObject["zone"] = "Battlefield"): GameObject {
  return buildGameObject({
    id,
    name: `Card ${id}`,
    zone,
    display_visible_to_viewer: true,
  });
}

function gameState(...objects: GameObject[]): GameState {
  return buildGameState({ objects: buildObjectMap(...objects) });
}

function seed(pre: GameState | null, post: GameState | null): void {
  useGameStore.setState({ gameState: pre });
  useAnimationStore.getState().setAnimationNewState(post);
}

function rect(): DOMRect {
  return new DOMRect(10, 20, 63, 88);
}

/** Records every visible Classic call; timers run so a scheduled impact is
 *  recorded where it lands, not when it was scheduled. */
function recordingClassic(
  calls: string[],
  cardElement: (objectId: number) => HTMLElement | null = () => null,
  rects: {
    object?: () => DOMRect | null;
    pile?: () => DOMRect | null;
    hud?: () => DOMRect | null;
  } = {},
): ClassicPresenter {
  return {
    spawnFloat: (_position, value, color) => calls.push(`float:${value}:${color}`),
    spawnDeathClone: () => calls.push("deathClone"),
    spawnQuietRemoval: (box) =>
      calls.push(
        `quietRemoval:${box.look}:${box.cardName ?? "none"}:${box.timeScale}:${box.reduceMotion}`
        + `:${box.position.x}:${box.position.y}:${box.position.width}:${box.position.height}`
        + `:${box.delayMs}`,
      ),
    spawnReveal: () => calls.push("reveal"),
    spawnCastArc: (_from, _to, _snapshot, mode) => calls.push(`castArc:${mode}`),
    spawnMillReveal: () => calls.push("millReveal"),
    spawnHandDraw: (draw) =>
      calls.push(`handDraw:${draw.objectId}:${draw.showBack}:${draw.delayMs}:${draw.timeScale}`),
    handSlotRect: (ownerId, slotIndex, drawCount, drawnObjectId) => {
      calls.push(`handSlot:${ownerId}:${slotIndex}:${drawCount}:${drawnObjectId}`);
      return { x: 300, y: 700, width: 80, height: 112 };
    },
    spawnRippleReveal: () => calls.push("rippleReveal"),
    spawnFizzle: (fizzle) =>
      calls.push(`fizzle:${fizzle.objectId}:${fizzle.snapshot ? "face" : "back"}`),
    spawnAllTargetsFizzle: (fizzle) =>
      calls.push(
        `allTargetsFizzle:${fizzle.objectId}:${fizzle.destination ? "drop" : "fade"}:${fizzle.pace}`,
      ),
    spawnCardTurn: (turn) =>
      calls.push(
        `cardTurn:${turn.objectId}:${turn.mode}:${turn.timeScale}`
        + `:${turn.before ? "face" : "back"}:${turn.after ? "face" : "back"}`,
      ),
    spawnAbilityCopy: (copy) =>
      calls.push(
        `abilityCopy:${copy.sourceId}:${copy.stackEntryId}:${copy.timeScale}`
        + `:${copy.snapshot ? "face" : "back"}`,
      ),
    spawnAttachmentTuck: (attachmentId, target, timeScale) =>
      calls.push(
        `attachmentTuck:${attachmentId}:${"Object" in target ? `object:${target.Object}` : `player:${target.Player}`}:${timeScale}`,
      ),
    spawnControlSlide: (objectId, controller, timeScale, showEdge) =>
      calls.push(`controlSlide:${objectId}:${controller}:${timeScale}:${showEdge}`),
    spawnSeatClose: (playerId, timeScale) => {
      calls.push(`seatClose:${playerId}:${timeScale}`);
      return 0;
    },
    spawnLibraryRiffle: (playerId, timeScale, mode) =>
      calls.push(`libraryRiffle:${playerId}:${timeScale}:${mode}`),
    spawnMeldForge: () => calls.push("meldForge"),
    queuePendingDeath: () => calls.push("pendingDeath"),
    showVignette: (amount) => calls.push(`vignette:${amount}`),
    clearVignette: () => calls.push("clearVignette"),
    landDamageHit: (_position, amount, target) =>
      calls.push(`landDamageHit:${amount}:${"Player" in target}`),
    particles: {
      explosion: () => calls.push("particles.explosion"),
      spellImpact: () => calls.push("particles.spellImpact"),
      playerDamage: () => calls.push("particles.playerDamage"),
      healEffect: () => calls.push("particles.healEffect"),
      summonBurst: () => calls.push("particles.summonBurst"),
      slamImpact: () => calls.push("particles.slamImpact"),
      forgeStrike: () => calls.push("particles.forgeStrike"),
      forgeHeat: () => calls.push("particles.forgeHeat"),
    },
    screenShake: (intensity) => calls.push(`shake:${intensity}`),
    objectRect: rects.object ?? (() => rect()),
    snapshotRect: () => rect(),
    registryRect: () => rect(),
    objectPosition: () => ({ x: 50, y: 60 }),
    playerHudPosition: () => ({ x: 100, y: 120 }),
    damageTargetPosition: () => ({ x: 200, y: 220 }),
    center: (value) => ({ x: value.x + value.width / 2, y: value.y + value.height / 2 }),
    cardElement,
    pileRect: rects.pile ?? (() => null),
    exilePileRect: () => null,
    playerHudRect: rects.hud ?? (() => null),
    scheduleStepTimeout: (callback, delay) => {
      setTimeout(callback, delay);
    },
  };
}

type LayerMode = "accept" | "decline";

function layerFor(mode: LayerMode) {
  const specs: CardVfxSpec[] = [];
  const handle: CardVfxLayerHandle = {
    present(spec, classic, onImpact) {
      specs.push(spec);
      // An accepted effect's impact is the layer's to time; land it at once.
      if (mode === "decline") classic();
      else onImpact?.();
    },
  };
  return { handle, specs };
}

interface RunOptions {
  cardElement?: (objectId: number) => HTMLElement | null;
  /** The step's own duration, as the overlay hands it over. */
  owningStepMs?: number;
  /** The whole step's events, when the presentation reads them (a quiet
   *  removal checks the step for its destruction). Defaults to `effect`. */
  stepEffects?: StepEffect[];
  pace?: number;
  reduceMotion?: boolean;
  objectRect?: () => DOMRect | null;
  pileRect?: () => DOMRect | null;
  playerHudRect?: () => DOMRect | null;
}

function run(effect: StepEffect, mode: "none" | "decline" | "accept", options: RunOptions = {}) {
  const calls: string[] = [];
  const classic = recordingClassic(calls, options.cardElement, {
    object: options.objectRect,
    pile: options.pileRect,
    hud: options.playerHudRect,
  });
  const layer = mode === "none" ? null : layerFor(mode);
  slams.impact = null;
  slams.knockbacks = 0;
  const sfx = vi.spyOn(audioManager, "playSfx").mockImplementation((type, volume = 1) => {
    calls.push(`sfx:${type}:${volume}`);
  });
  const owningStepMs = options.owningStepMs ?? 500;
  const context: ChoreographyContext = {
    stepEffects: options.stepEffects ?? [effect],
    owningStepMs,
    snapshotSeq: 1,
    pace: options.pace ?? 1,
    vfxQuality: "full",
    reduceMotion: options.reduceMotion ?? false,
    classic,
    cardVfx: createCardVfxPresenter(() => layer?.handle ?? null),
  };
  try {
    presentEffect(effect, context);
    // `presentEffect` assigns through the mock, which control-flow narrowing
    // from the reset above cannot see.
    const impact = slams.impact as (() => void) | null;
    slams.impact = null;
    impact?.();
    vi.runAllTimers();
    return { calls, specs: layer?.specs ?? [], knockbacks: slams.knockbacks };
  } finally {
    sfx.mockRestore();
  }
}

interface Case {
  name: string;
  effect: StepEffect;
  seed?: () => void;
  cardElement?: () => HTMLElement;
  /** Specs `cardVfxSpecFor` or the choreography offers an accepting layer. */
  specKinds: CardVfxSpec["kind"][];
  none: string[];
  accept: string[];
  knockbacks?: { none: number; decline: number; accept: number };
}

function effectFor(event: StepEffect["event"]): StepEffect {
  return { event, duration: 500 };
}

const damageSource = boardObject(X);
const damageTarget = boardObject(Y);
const damageDealt = effectFor({
  type: "DamageDealt",
  data: { source_id: X, target: { Object: Y }, amount: 3, is_combat: false },
});
const slamAtCreature = effectFor({
  type: "DamageDealt",
  data: { source_id: X, target: { Object: Y }, amount: 3, is_combat: true },
});
const slamAtPlayer = effectFor({
  type: "DamageDealt",
  data: { source_id: X, target: { Player: 1 }, amount: 3, is_combat: true },
});

const lifeChanged = effectFor({ type: "LifeChanged", data: { player_id: 1, amount: 3 } });

const destroyed = effectFor({ type: "CreatureDestroyed", data: { object_id: X, source_id: null } });
const sacrificed = effectFor({ type: "PermanentSacrificed", data: { object_id: X, player_id: 0 } });

const spellCast = effectFor({
  type: "SpellCast",
  data: { card_id: X, controller: 0, object_id: X },
});

const spellCountered = effectFor({
  type: "SpellCountered",
  data: { object_id: X, countered_by: Y },
});

const turnStarted = effectFor({ type: "TurnStarted", data: { player_id: 0, turn_number: 1 } });

const zoneEntered = effectFor({
  type: "ZoneChanged",
  data: { object_id: X, from: "Stack", to: "Battlefield" },
});

const melded = effectFor({
  type: "Melded",
  data: { object_id: X, partner_id: Y, controller: 0 },
});

const tokenCreated = effectFor({
  type: "TokenCreated",
  data: { object_id: TOKEN, name: "Soldier", source_id: X },
});

const cardsRevealed = effectFor({
  type: "CardsRevealed",
  data: { player: 0, card_ids: [10], card_names: ["Opt"] },
});

const DRAWN = 11;
const drawn = effectFor({
  type: "ZoneChanged",
  data: { object_id: DRAWN, from: "Library", to: "Hand" },
});

const meldCalls = [
  "meldForge",
  "particles.forgeHeat",
  "sfx:DamageDealt:0.7",
  "particles.forgeStrike",
  "shake:light",
  "sfx:DamageDealt:0.7",
  "particles.forgeStrike",
  "shake:light",
  "sfx:DamageDealt:1",
  "particles.forgeStrike",
  "shake:medium",
  "particles.summonBurst",
];

const cases: Case[] = [
  {
    name: "DamageDealt (damage cause)",
    effect: damageDealt,
    seed: () =>
      seed(
        buildGameState({
          objects: buildObjectMap(damageSource, damageTarget),
          stack: [buildStackEntry({ id: 30, source_id: X })],
        }),
        gameState(damageSource, damageTarget),
      ),
    specKinds: ["damage"],
    none: ["landDamageHit:3:false"],
    accept: ["landDamageHit:3:false"],
  },
  {
    name: "DamageDealt (creature-to-creature slam)",
    effect: slamAtCreature,
    seed: () => seed(gameState(damageSource, damageTarget), gameState(damageSource, damageTarget)),
    cardElement: boardObjectElement,
    specKinds: ["blow"],
    none: ["particles.slamImpact", "landDamageHit:3:false"],
    accept: ["landDamageHit:3:false"],
    knockbacks: { none: 1, decline: 1, accept: 1 },
  },
  {
    name: "DamageDealt (creature-to-player slam)",
    effect: slamAtPlayer,
    seed: () => seed(gameState(damageSource), gameState(damageSource)),
    cardElement: boardObjectElement,
    specKinds: ["blow"],
    none: ["particles.playerDamage", "landDamageHit:3:true"],
    accept: ["landDamageHit:3:true"],
  },
  {
    name: "LifeChanged",
    effect: lifeChanged,
    seed: () => seed(gameState(), gameState()),
    specKinds: ["life"],
    none: ["float:3:#22c55e", "particles.healEffect"],
    accept: ["float:3:#22c55e"],
  },
  {
    name: "CreatureDestroyed",
    effect: destroyed,
    seed: () => seed(gameState(boardObject(X)), gameState()),
    specKinds: ["shatter"],
    none: ["particles.explosion", "pendingDeath"],
    accept: [],
  },
  {
    name: "PermanentSacrificed",
    effect: sacrificed,
    seed: () => seed(gameState(boardObject(X)), gameState(boardObject(X))),
    specKinds: ["dissolve"],
    none: ["particles.explosion", "deathClone"],
    accept: [],
  },
  {
    name: "SpellCast",
    effect: spellCast,
    seed: () =>
      seed(gameState(boardObject(X, "Hand")), gameState(boardObject(X, "Stack"))),
    specKinds: ["flight"],
    none: ["castArc:cast"],
    accept: [],
  },
  {
    name: "TurnStarted",
    effect: turnStarted,
    specKinds: [],
    none: [],
    accept: [],
  },
  {
    name: "ZoneChanged",
    effect: zoneEntered,
    seed: () => {
      seed(gameState(boardObject(X, "Stack")), gameState(boardObject(X)));
      // The landing is flown to the permanent's own board surface.
      const surface = document.createElement("div");
      surface.setAttribute("data-permanent-card", String(X));
      surface.getBoundingClientRect = () => rect();
      document.body.append(surface);
    },
    specKinds: ["flight"],
    none: ["castArc:resolve-permanent"],
    accept: [],
  },
  {
    name: "SpellCountered",
    effect: spellCountered,
    seed: () => seed(gameState(boardObject(X, "Stack")), gameState(boardObject(X, "Graveyard"))),
    specKinds: [],
    none: ["fizzle:7:face"],
    accept: ["fizzle:7:face"],
  },
  {
    name: "Melded",
    effect: melded,
    seed: () => seed(gameState(boardObject(X), boardObject(Y)), gameState(boardObject(X))),
    specKinds: [],
    none: meldCalls,
    accept: meldCalls,
  },
  {
    name: "TokenCreated",
    effect: tokenCreated,
    seed: () => seed(gameState(boardObject(X)), gameState(boardObject(TOKEN))),
    specKinds: [],
    none: [],
    accept: [],
  },
  {
    name: "CardsRevealed",
    effect: cardsRevealed,
    specKinds: [],
    none: ["rippleReveal"],
    accept: ["rippleReveal"],
  },
  {
    name: "ZoneChanged (library to hand draw)",
    effect: drawn,
    seed: () =>
      seed(gameState(boardObject(DRAWN, "Library")), gameState(boardObject(DRAWN, "Hand"))),
    specKinds: ["flight"],
    none: ["handSlot:0:0:1:11", "handDraw:11:false:0:1"],
    accept: [],
  },
];

beforeEach(() => {
  vi.useFakeTimers();
  clearCounterFizzles();
  clearTokenArrivals();
  clearCardLandings();
  useGameStore.getState().reset();
  useAnimationStore.getState().clearQueue();
  useAnimationStore.getState().setAnimationNewState(null);
});

afterEach(() => {
  document.body.innerHTML = "";
  cancelCombatMotions();
  clearCounterFizzles();
  clearTokenArrivals();
  clearCardLandings();
  useAnimationStore.getState().clearQueue();
  useAnimationStore.getState().setAnimationNewState(null);
  useGameStore.getState().reset();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("event choreographies under both presenters", () => {
  it.each([[slamAtCreature, false], [slamAtPlayer, true]] as const)("retains the reduced-motion impact without ever starting a slam", (effect, player) => {
    const { calls, specs } = run(effect, "accept", { cardElement: boardObjectElement, reduceMotion: true });
    expect(specs).toEqual([]);
    expect(calls).toEqual([`landDamageHit:3:${player}`]);
  });
  for (const testCase of cases) {
    it(`${testCase.name}: a declining layer records the Classic calls`, () => {
      testCase.seed?.();

      const none = run(testCase.effect, "none", { cardElement: testCase.cardElement });
      const decline = run(testCase.effect, "decline", { cardElement: testCase.cardElement });

      expect(none.specs).toEqual([]);
      expect(none.calls).toEqual(testCase.none);
      expect(decline.calls).toEqual(testCase.none);
      expect(none.knockbacks).toBe(testCase.knockbacks?.none ?? 0);
      expect(decline.knockbacks).toBe(testCase.knockbacks?.decline ?? 0);
    });

    it(`${testCase.name}: an accepting layer presents exactly its spec kinds`, () => {
      testCase.seed?.();

      const accept = run(testCase.effect, "accept", { cardElement: testCase.cardElement });

      expect(accept.specs.map((spec) => spec.kind)).toEqual(testCase.specKinds);
      expect(accept.calls).toEqual(testCase.accept);
      expect(accept.knockbacks).toBe(testCase.knockbacks?.accept ?? 0);
    });
  }
});

describe("a token's arrival", () => {
  it("starts the first fade after the source glow and keeps every swarm arrival", () => {
    const source = document.createElement("div");
    const animate = vi.fn();
    source.animate = animate as unknown as Element["animate"];
    const batch = Array.from({ length: 12 }, (_, i) => effectFor({
      type: "TokenCreated", data: { object_id: TOKEN + i, name: "Soldier", source_id: X },
    }));
    seed(gameState(boardObject(X)), gameState(...batch.map((_, i) => boardObject(TOKEN + i))));

    const calls: string[] = [];
    const context: ChoreographyContext = {
      stepEffects: batch,
      owningStepMs: 500,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls, () => source),
      cardVfx: createCardVfxPresenter(() => null),
    };

    for (const effect of batch) presentEffect(effect, context);

    expect(peekTokenArrival(TOKEN)).toMatchObject({
      delayMs: 120,
      fadeMs: TOKEN_FADE_MS,
      glow: { sourceId: X, durationMs: expect.any(Number) },
    });
    // Twelve independently displayed tokens keep the normal spacing.
    expect(peekTokenArrival(TOKEN + 11)?.delayMs).toBe(120 + 11 * 70);
    expect(peekTokenArrival(TOKEN + 11, performance.now(), true)).toMatchObject({
      delayMs: 120 + 11 * 45,
      fadeMs: TOKEN_FADE_MS,
      glow: { sourceId: X, durationMs: expect.any(Number) },
    });
    // The glow belongs to the card mount, which is when the tokens exist; the
    // presentation must not animate the source before them.
    expect(animate).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe("a drawn card's presentation pacing", () => {
  it("paces the Classic flight and stagger by the effect's category multiplier", () => {
    seed(gameState(boardObject(DRAWN, "Library")), gameState(boardObject(DRAWN, "Hand")));
    const first: StepEffect = { ...drawn, pacing: 2 };
    // Its own event object, as two draws from the engine are.
    const second: StepEffect = { ...drawn, event: structuredClone(drawn.event), pacing: 2 };
    const calls: string[] = [];
    const context: ChoreographyContext = {
      stepEffects: [first, second],
      owningStepMs: 1140,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls),
      cardVfx: createCardVfxPresenter(() => null),
    };

    presentEffect(first, context);
    presentEffect(second, context);

    // The flight's own clock is the one the step was paced at.
    expect(calls.filter((call) => call.startsWith("handDraw"))).toEqual([
      "handDraw:11:false:0:2",
      "handDraw:11:false:120:2",
    ]);
  });

  it("presents nothing for a zero-paced effect", () => {
    seed(gameState(boardObject(DRAWN, "Library")), gameState(boardObject(DRAWN, "Hand")));
    const still: StepEffect = { ...drawn, pacing: 0 };
    const calls: string[] = [];
    const context: ChoreographyContext = {
      stepEffects: [still],
      owningStepMs: 0,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls),
      cardVfx: createCardVfxPresenter(() => null),
    };

    presentEffect(still, context);

    expect(calls).toEqual([]);
  });
});

describe("a drawn card's Classic fallback inside the New style's beat", () => {
  // The New style's draw step covers its own flight and a deferred Classic
  // fallback. When the layer hands the draw back to Classic, the 450 ms flight
  // keeps its full paced clock: the longer step covers it, not a squeeze.
  const newStyleDraw: StepEffect = {
    ...drawn,
    duration: EVENT_DURATIONS.ZoneChanged,
    drawStaggerMs: 0,
  };

  it("plays the Classic flight at its full pace", () => {
    seed(gameState(boardObject(DRAWN, "Library")), gameState(boardObject(DRAWN, "Hand")));

    const { calls } = run(newStyleDraw, "decline", { owningStepMs: EVENT_DURATIONS.ZoneChanged });

    const drawCall = calls.find((call) => call.startsWith("handDraw"));
    if (!drawCall) throw new Error("no Classic draw presented");
    const timeScale = Number(drawCall.split(":")[4]);
    expect(timeScale).toBe(1);
  });

  it("keeps a fallback the layer hands back late at its full pace", () => {
    seed(gameState(boardObject(DRAWN, "Library")), gameState(boardObject(DRAWN, "Hand")));
    const calls: string[] = [];
    const classicCalls: (() => void)[] = [];
    const layer: CardVfxLayerHandle = {
      present(_spec, classic) {
        classicCalls.push(classic);
      },
    };
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const context: ChoreographyContext = {
      stepEffects: [newStyleDraw],
      owningStepMs: EVENT_DURATIONS.ZoneChanged,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls),
      cardVfx: createCardVfxPresenter(() => layer),
    };
    const sfx = vi.spyOn(audioManager, "playSfx").mockImplementation(() => {});
    try {
      presentEffect(newStyleDraw, context);
      // The layer gives up on the face 120 ms in.
      now.mockReturnValue(1_120);
      classicCalls.forEach((classic) => classic());
    } finally {
      sfx.mockRestore();
      now.mockRestore();
    }

    const drawCall = calls.find((call) => call.startsWith("handDraw"));
    if (!drawCall) throw new Error("no Classic draw presented");
    expect(Number(drawCall.split(":")[4])).toBe(1);
  });
});

describe("reduced motion skips the new Classic card flights", () => {
  it.each([
    ["Hand", "Battlefield"],
    ["Stack", "Exile"],
    ["Stack", "Hand"],
  ] as const)("shows %s to %s without an arc", (from, to) => {
    const effect = effectFor({
      type: "ZoneChanged",
      data: { object_id: X, from, to },
    });
    seed(gameState(boardObject(X, from)), gameState(boardObject(X, to)));

    const { calls } = run(effect, "none", { reduceMotion: true });

    expect(calls.filter((call) => call.startsWith("castArc"))).toEqual([]);
  });
});

describe("a drawn card's flight plan is per hand", () => {
  function presentDraws(ids: number[], owners: number[]): string[] {
    const effects = ids.map((id) =>
      effectFor({
        type: "ZoneChanged",
        data: { object_id: id, from: "Library", to: "Hand" },
      }),
    );
    seed(
      gameState(
        ...ids.map((id, index) =>
          buildGameObject({
            id,
            owner: owners[index],
            zone: "Library",
            display_visible_to_viewer: true,
          }),
        ),
      ),
      gameState(
        ...ids.map((id, index) =>
          buildGameObject({
            id,
            owner: owners[index],
            zone: "Hand",
            display_visible_to_viewer: true,
          }),
        ),
      ),
    );
    const calls: string[] = [];
    const context: ChoreographyContext = {
      stepEffects: effects,
      owningStepMs: 690,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls),
      cardVfx: createCardVfxPresenter(() => null),
    };
    for (const effect of effects) presentEffect(effect, context);
    return calls;
  }

  it("starts every hand's first flight at the step's start", () => {
    const calls = presentDraws([21, 22, 23], [0, 1, 2]);

    expect(calls.filter((call) => call.startsWith("handSlot"))).toEqual([
      "handSlot:0:0:1:21",
      "handSlot:1:0:1:22",
      "handSlot:2:0:1:23",
    ]);
    expect(calls.filter((call) => call.startsWith("handDraw"))).toEqual([
      "handDraw:21:false:0:1",
      "handDraw:22:false:0:1",
      "handDraw:23:false:0:1",
    ]);
  });

  it("gives each hand its own slots instead of a table-wide queue", () => {
    const calls = presentDraws([21, 22, 23, 24], [0, 0, 0, 1]);

    expect(calls.filter((call) => call.startsWith("handSlot"))).toEqual([
      "handSlot:0:0:3:21",
      "handSlot:0:1:3:22",
      "handSlot:0:2:3:23",
      "handSlot:1:0:1:24",
    ]);
    expect(calls.filter((call) => call.startsWith("handDraw"))).toEqual([
      "handDraw:21:false:0:1",
      "handDraw:22:false:120:1",
      "handDraw:23:false:240:1",
      "handDraw:24:false:0:1",
    ]);
  });
});

function boardObjectElement(): HTMLElement {
  const element = document.createElement("div");
  element.getBoundingClientRect = rect;
  return element;
}

describe("a combat pair's returning hit", () => {
  const band = COMBAT_STRIKE_BANDS.heavy;
  const strike = (source: number, target: number): StepEffect => ({
    ...effectFor({
      type: "DamageDealt",
      data: { source_id: source, target: { Object: target }, amount: 3, is_combat: true },
    }),
    strikeBand: band,
  });

  function present(cardElement: (objectId: number) => HTMLElement | null) {
    const out = strike(X, Y);
    const back = strike(Y, X);
    const calls: string[] = [];
    const sfx = vi.spyOn(audioManager, "playSfx").mockImplementation(() => {});
    const context: ChoreographyContext = {
      stepEffects: [out, back],
      owningStepMs: 900,
      snapshotSeq: 1,
      pace: 0.5,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls, cardElement),
      cardVfx: createCardVfxPresenter(() => null),
    };
    presentEffect(out, context);
    const afterSlamStart = calls.length;
    presentEffect(back, context);
    sfx.mockRestore();
    const floats = () => calls.slice(afterSlamStart).filter((call) => call.startsWith("landDamageHit"));
    return { calls, floats };
  }

  it("shows its number when the slam lands, not when the step starts", () => {
    const { floats } = present(() => boardObjectElement());
    expect(floats()).toEqual([]);
    vi.advanceTimersByTime(269);
    expect(floats()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(floats()).toEqual(["landDamageHit:3:false"]);
  });

  it("keeps both missing-source numbers on the same paced contact, not at step start", () => {
    const { calls } = present(() => null);
    expect(calls.filter(call => call.startsWith("landDamageHit"))).toEqual([]);
    vi.advanceTimersByTime(270);
    expect(calls.filter(call => call.startsWith("landDamageHit"))).toHaveLength(2);
  });
});

describe("a shared-life side's landed total", () => {
  it("ticks every member's plate from the engine's shared reading", () => {
    // CR 810.9a: the engine reports the side's total on one seat's event and
    // publishes the members that read it; the client ticks them all together.
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([
          { id: 0, life: 15 },
          { id: 1, life: 15 },
          { id: 2, life: 15 }, { id: 3, life: 15 },
        ]),
        derived: {
          shared_life: [{ current: 30, starting: 30, members: [0, 1] }, { current: 30, starting: 30, members: [2, 3] }],
        },
      }),
      engineCommitEpoch: 3,
    });

    function Seat({ id }: { id: number }) {
      return createElement("span", null, formatLifeReadout(useDisplayedLife(id)));
    }
    const mounted = render(createElement("div", null, ...[0, 1, 2, 3].map(id => createElement(Seat, { key: id, id }))));
    const readings = () => [...mounted.container.querySelectorAll("span")].map(node => node.textContent);
    expect(readings()).toEqual(["30", "30", "30", "30"]);
    const effect = effectFor({
      type: "LifeChanged",
      data: { player_id: 0, amount: -3, new_total: 27 },
    });
    const scheduled: (() => void)[] = [];
    const context: ChoreographyContext = {
      stepEffects: [effect],
      owningStepMs: 300,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "minimal",
      reduceMotion: false,
      classic: {
        ...recordingClassic([]),
        scheduleStepTimeout: (callback) => {
          scheduled.push(callback);
        },
      },
      cardVfx: createCardVfxPresenter(() => null),
    };

    presentEffect(effect, context);
    act(() => scheduled.forEach(callback => callback()));
    expect(readings()).toEqual(["27", "27", "30", "30"]);

    const totals = useAnimationStore.getState().displayedLife?.totals;
    expect(totals?.get(0)).toBe(27);
    expect(totals?.get(1)).toBe(27);
    act(() => useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([{id: 0, life: 12}, {id: 1, life: 15}, {id: 2, life: 15}, {id: 3, life: 15}]),
        derived: { shared_life: [{current: 27, starting: 30, members: [0,1]}, {current: 30, starting: 30, members: [2,3]}] },
      }), engineCommitEpoch: 4,
    }));
    expect(readings()).toEqual(["27", "27", "30", "30"]);
    act(() => useAnimationStore.getState().recordDisplayedLife([0,1], 26, 4));
    act(() => scheduled.forEach(callback => callback()));
    expect(readings()).toEqual(["26", "26", "30", "30"]);
    const legacy = effectFor({type: "LifeChanged", data: {player_id: 0, amount: -1}});
    const pending = scheduled.length;
    presentEffect(legacy, { ...context, stepEffects: [legacy] });
    expect(scheduled).toHaveLength(pending);
    mounted.unmount();
  });
});

describe("a quiet removal's Classic box", () => {
  function quietMove(from: GameObject["zone"], to: GameObject["zone"]): StepEffect {
    return effectFor({ type: "ZoneChanged", data: { object_id: X, from, to } });
  }

  it("V18-9: a graveyard removal holds the card's name where it lay", () => {
    seed(gameState(boardObject(X)), gameState(boardObject(X, "Graveyard")));
    const move = quietMove("Battlefield", "Graveyard");

    const { calls } = run(move, "none", { stepEffects: [move] });

    expect(calls).toEqual(["quietRemoval:graveyard:Card 7:1:false:10:20:63:88:0"]);
  });

  it.each(["CreatureDestroyed", "PermanentSacrificed"] as const)(
    "V18-10: a %s in the step keeps the move from a box of its own",
    (terminal) => {
      seed(gameState(boardObject(X)), gameState(boardObject(X, "Graveyard")));
      const move = quietMove("Battlefield", "Graveyard");
      const destruction: StepEffect = terminal === "CreatureDestroyed"
        ? effectFor({ type: "CreatureDestroyed", data: { object_id: X, source_id: null } })
        : effectFor({ type: "PermanentSacrificed", data: { object_id: X, player_id: 0 } });

      const { calls } = run(move, "none", { stepEffects: [move, destruction] });

      expect(calls).toEqual([]);
    },
  );

  it("V18-11: a destruction redirected to exile keeps only its own effect", () => {
    seed(gameState(boardObject(X)), gameState(boardObject(X, "Exile")));
    const move = quietMove("Battlefield", "Exile");
    const destroyed = effectFor({ type: "CreatureDestroyed", data: { object_id: X, source_id: null } });

    const { calls } = run(move, "none", { stepEffects: [move, destroyed] });

    expect(calls).toEqual([]);
  });

  it("V18-12: a hidden exiled card shows the pale box with no name", () => {
    const hidden = { ...boardObject(X), display_visible_to_viewer: false };
    seed(gameState(hidden), gameState(boardObject(X, "Exile")));
    const move = quietMove("Battlefield", "Exile");

    const { calls } = run(move, "none", { stepEffects: [move] });

    expect(calls).toEqual(["quietRemoval:exile:none:1:false:10:20:63:88:0"]);
  });

  it("V18-13: reduced motion is carried on the box at the step's pace", () => {
    seed(gameState(boardObject(X)), gameState(boardObject(X, "Graveyard")));
    const move = quietMove("Battlefield", "Graveyard");

    // The single box's step at pace 2 is 800 ms, so fitting it changes nothing.
    const { calls } = run(move, "none", {
      stepEffects: [move],
      owningStepMs: 800,
      pace: 2,
      reduceMotion: true,
    });

    expect(calls).toEqual(["quietRemoval:graveyard:Card 7:2:true:10:20:63:88:0"]);
  });

  it("V18-14: pace 0 gives the box no time, as its neighbours", () => {
    seed(gameState(boardObject(X)), gameState(boardObject(X, "Graveyard")));
    const move = quietMove("Battlefield", "Graveyard");

    const { calls } = run(move, "none", { stepEffects: [move], pace: 0 });

    expect(calls).toEqual(["quietRemoval:graveyard:Card 7:0:false:10:20:63:88:0"]);
  });

  it("V18-15: an off-screen owner's card falls back to its seat's HUD, else shows nothing", () => {
    const seats = gameStateFactory.withPlayers(0, 1, 2, 3);
    const away = { ...boardObject(X), owner: 3, controller: 0 };
    seed(
      seats.withObjects(away).build(),
      seats.withObjects({ ...away, zone: "Graveyard" }).build(),
    );
    const move = quietMove("Battlefield", "Graveyard");

    const seat = run(move, "none", {
      stepEffects: [move],
      objectRect: () => null,
      playerHudRect: () => new DOMRect(300, 20, 80, 120),
    });
    const nothing = run(move, "none", {
      stepEffects: [move],
      objectRect: () => null,
      playerHudRect: () => null,
    });

    expect(seat.calls).toEqual(["quietRemoval:graveyard:Card 7:1:false:300:24:80:112:0"]);
    expect(nothing.calls).toEqual([]);
  });

  it("V18-16: the New style flies it, and a declining layer leaves exactly the box", () => {
    seed(gameState(boardObject(X)), gameState(boardObject(X, "Graveyard")));
    const move = quietMove("Battlefield", "Graveyard");

    const accept = run(move, "accept", { stepEffects: [move] });
    const decline = run(move, "decline", { stepEffects: [move] });

    expect(accept.specs.map((spec) => spec.kind)).toEqual(["flight"]);
    expect(accept.calls).toEqual([]);
    expect(decline.specs.map((spec) => spec.kind)).toEqual(["flight"]);
    expect(decline.calls).toEqual(["quietRemoval:graveyard:Card 7:1:false:10:20:63:88:0"]);
  });

  it("V18-29: boxes for cards leaving together stagger 90 ms apart, in step order", () => {
    seed(
      gameState(boardObject(X), boardObject(Y)),
      gameState(boardObject(X, "Graveyard"), boardObject(Y, "Graveyard")),
    );
    const first = effectFor({ type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to: "Graveyard" } });
    const second = effectFor({ type: "ZoneChanged", data: { object_id: Y, from: "Battlefield", to: "Graveyard" } });
    const step = [first, second];

    const one = run(first, "none", { stepEffects: step });
    const two = run(second, "none", { stepEffects: step });

    expect(one.calls).toEqual(["quietRemoval:graveyard:Card 7:1:false:10:20:63:88:0"]);
    expect(two.calls).toEqual(["quietRemoval:graveyard:Card 8:1:false:10:20:63:88:90"]);
  });

  it("keeps a box the layer hands back late at its full pace", () => {
    seed(
      gameState(boardObject(X), boardObject(Y)),
      gameState(boardObject(X, "Graveyard"), boardObject(Y, "Graveyard")),
    );
    const first = effectFor({
      type: "ZoneChanged",
      data: { object_id: X, from: "Battlefield", to: "Graveyard" },
    });
    const second = effectFor({
      type: "ZoneChanged",
      data: { object_id: Y, from: "Battlefield", to: "Graveyard" },
    });
    const calls: string[] = [];
    const handedBack: (() => void)[] = [];
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const stepMs = QUIET_REMOVAL_BOX_MS + QUIET_REMOVAL_STAGGER_MS;
    const context: ChoreographyContext = {
      stepEffects: [first, second],
      owningStepMs: stepMs,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: recordingClassic(calls),
      cardVfx: {
        available: true,
        present: (_spec, classic) => {
          handedBack.push(classic);
        },
        presentBlow: (_spec, classic) => classic,
      },
    };
    try {
      presentEffect(second, context);
      // The layer gives up 120 ms in: the second box's 90 ms stagger is spent.
      now.mockReturnValue(1_120);
      handedBack[0]!();
    } finally {
      now.mockRestore();
    }

    // The box still runs its whole 400 ms at pace 1; the step covers it.
    expect(calls).toEqual(["quietRemoval:graveyard:Card 8:1:false:10:20:63:88:0"]);
  });

  it("V18-30: the box's clock follows the effect's pacing, and zero pacing shows nothing", () => {
    seed(
      gameState(boardObject(X), boardObject(Y)),
      gameState(boardObject(X, "Graveyard"), boardObject(Y, "Graveyard")),
    );
    const first = {
      ...effectFor({ type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to: "Graveyard" } }),
      pacing: 0.5,
    };
    const second = {
      ...effectFor({ type: "ZoneChanged", data: { object_id: Y, from: "Battlefield", to: "Graveyard" } }),
      pacing: 0.5,
    };

    // The second box starts 45 ms in (its place × 90 × the effect pacing) and
    // lives at half speed.
    expect(run(second, "none", { stepEffects: [first, second] }).calls).toEqual([
      "quietRemoval:graveyard:Card 8:0.5:false:10:20:63:88:45",
    ]);
    expect(run(first, "none", { stepEffects: [first] }).calls).toEqual([
      "quietRemoval:graveyard:Card 7:0.5:false:10:20:63:88:0",
    ]);

    const fast = { ...effectFor({ type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to: "Graveyard" } }), pacing: 2 };
    expect(run(fast, "none", { stepEffects: [fast], owningStepMs: 800 }).calls).toEqual([
      "quietRemoval:graveyard:Card 7:2:false:10:20:63:88:0",
    ]);

    const stopped = { ...effectFor({ type: "ZoneChanged", data: { object_id: X, from: "Battlefield", to: "Graveyard" } }), pacing: 0 };
    expect(run(stopped, "none", { stepEffects: [stopped] }).calls).toEqual([]);
  });
});

describe("a step's mill batch", () => {
  const STEP_MS = 400;

  /** 8 players milling 3 cards each, or `count` cards spread over the seats. */
  function millEvents(count: number): AnimationEvent[] {
    return Array.from({ length: count }, (_, index): AnimationEvent => ({
      type: "ZoneChanged",
      data: { object_id: 100 + index, from: "Library", to: "Graveyard" },
    }));
  }

  function ownedCard(id: number, zone: "Library" | "Graveyard", owner: number): GameObject {
    return buildGameObject({
      id,
      name: `Milled ${id}`,
      zone,
      owner,
      display_visible_to_viewer: true,
    });
  }

  /** Present every mill in one step and record what each presenter was told. */
  function presentMills(events: AnimationEvent[], mode: "none" | "accept") {
    seed(
      gameState(...events.map((_, i) => ownedCard(100 + i, "Library", Math.floor(i / 3)))),
      gameState(...events.map((_, i) => ownedCard(100 + i, "Graveyard", Math.floor(i / 3)))),
    );
    const calls: string[] = [];
    const timings: BatchTiming[] = [];
    const classic: ClassicPresenter = {
      ...recordingClassic(calls),
      spawnMillReveal: (_cards, timing) => {
        timings.push(timing);
      },
    };
    const layer = mode === "accept" ? layerFor("accept") : null;
    const context: ChoreographyContext = {
      stepEffects: events.map(effectFor),
      owningStepMs: STEP_MS,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic,
      cardVfx: createCardVfxPresenter(() => layer?.handle ?? null),
    };
    for (const effect of context.stepEffects) presentEffect(effect, context);
    return { calls, specs: layer?.specs ?? [], timings };
  }

  it("tells a mill handed back late how far into its step it is", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    seed(
      gameState(ownedCard(100, "Library", 0)),
      gameState(ownedCard(100, "Graveyard", 0)),
    );
    const timings: BatchTiming[] = [];
    const handedBack: (() => void)[] = [];
    const context: ChoreographyContext = {
      stepEffects: millEvents(1).map(effectFor),
      owningStepMs: STEP_MS,
      snapshotSeq: 1,
      pace: 1,
      vfxQuality: "full",
      reduceMotion: false,
      classic: {
        ...recordingClassic([]),
        spawnMillReveal: (_cards, timing) => {
          timings.push(timing);
        },
      },
      cardVfx: {
        available: true,
        present: (_spec, classic) => {
          handedBack.push(classic);
        },
        presentBlow: (_spec, classic) => classic,
      },
    };
    presentEffect(context.stepEffects[0]!, context);
    expect(handedBack).toHaveLength(1);

    now.mockReturnValue(1120);
    handedBack[0]!();

    expect(timings.map((timing) => timing.elapsedMs)).toEqual([120]);
    now.mockRestore();
  });

  it("gives 8 players' three-card mills one table-wide batch to stagger", () => {
    const { timings } = presentMills(millEvents(24), "none");

    expect(timings.map((timing) => timing.index)).toEqual(Array.from({ length: 24 }, (_, i) => i));
  });

  it("presents the whole New-style mill batch at the full stagger", () => {
    const count = 24;
    const { specs, timings } = presentMills(millEvents(count), "accept");

    expect(specs).toHaveLength(count);
    expect(timings).toEqual([]);
    const lastFlight = specs[count - 1];
    expect(lastFlight?.kind === "flight" ? lastFlight.delayMs : Number.NaN)
      .toBeCloseTo((count - 1) * 90, 8);
  });
});

describe("permanent set-down identity", () => {
  it.each(["none", "accept", "decline"] as const)("registers the same engine entry before the %s presenter", (mode) => {
    seed(gameState(boardObject(X, "Stack")), gameState(boardObject(X)));
    const effect = effectFor({
      type: "ZoneChanged",
      data: { object_id: X, from: "Stack", to: "Battlefield", record: { entered_incarnation: 12 } },
    });
    const { calls } = run(effect, mode);
    expect(calls).not.toContain("reveal");
    expect(takeCardLanding(X, 12, useGameStore.getState().gameSessionGeneration, 1)).toBe(true);
    expect(takeCardLanding(X, 12, useGameStore.getState().gameSessionGeneration, 1)).toBe(false);
  });
});

it("still swings at minimal quality, but never starts motion under reduced motion", () => {
  const hit = { ...slamAtCreature, strikeBand: COMBAT_STRIKE_BANDS.light };
  const calls: string[] = [];
  const base: ChoreographyContext = {
    stepEffects: [hit], owningStepMs: 760, snapshotSeq: 1, pace: 1,
    vfxQuality: "minimal", reduceMotion: false,
    classic: recordingClassic(calls, boardObjectElement),
    cardVfx: createCardVfxPresenter(() => null),
  };
  slams.impact = null;
  presentEffect(hit, base);
  expect(calls).toEqual([]);
  expect(slams.impact).not.toBeNull();
  (slams.impact as (() => void) | null)?.();
  expect(calls).toEqual(["landDamageHit:3:false"]);
  calls.length = 0;
  slams.impact = null;
  presentEffect(hit, { ...base, reduceMotion: true });
  expect(slams.impact).toBeNull();
  vi.advanceTimersByTime(299);
  expect(calls).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(calls).toEqual(["landDamageHit:3:false"]);
});
