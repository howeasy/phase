import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject, GameState } from "../../../adapter/types.ts";
import {
  type AnimationEvent,
  type AnimationStep,
  CARD_SLAM_FLIGHT_MS,
  GROUPED_DAMAGE_FLURRY_IMPACT_DELAY_MS,
} from "../../../animation/types.ts";
import { takeCardLanding } from "../../../animation/cardLanding.ts";
import { currentSnapshot } from "../../../hooks/useGameDispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildObjectMap, gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildManaPaymentWaitingFor, buildPendingCast, buildStackEntry } from "../../../test/factories/gameStateFactory.ts";
import { AnimationOverlay } from "../AnimationOverlay.tsx";
import { CARD_KNOCKBACK_MS } from "../CardSlamAnimation.tsx";
import { CastArcAnimation } from "../CastArcAnimation.tsx";
import type { CardVfxSpec } from "../cardVfx/cardVfxSpecs.ts";
import type { CardVfxLayerHandle } from "../cardVfx/CardVfxLayer.tsx";
import type { ParticleCanvasHandle } from "../ParticleCanvas.tsx";

const layer = vi.hoisted(() => ({
  supported: undefined as boolean | undefined,
  present: vi.fn<(spec: CardVfxSpec, classic: () => void, onImpact?: () => void) => void>(),
}));

vi.mock("../cardVfx/CardVfxLayer.tsx", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../cardVfx/CardVfxLayer.tsx")>();
  const { createElement, forwardRef, useImperativeHandle } = await import("react");
  return {
    ...actual,
    cardVfxSupported: () => layer.supported ?? actual.cardVfxSupported(),
    CardVfxLayer: forwardRef<CardVfxLayerHandle>((_props, ref) => {
      useImperativeHandle(ref, () => ({ present: layer.present }));
      return createElement("canvas", { "data-card-vfx": "" });
    }),
  };
});

vi.mock("../CastArcAnimation.tsx", () => ({ CastArcAnimation: vi.fn(() => null) }));

const motion = vi.hoisted(() => ({ reduced: false }));

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  useReducedMotion: () => motion.reduced,
}));

const particles = vi.hoisted(() => ({
  explosion: vi.fn(),
  projectile: vi.fn(),
  spellImpact: vi.fn(),
  damageFlash: vi.fn(),
  playerDamage: vi.fn(),
  healEffect: vi.fn(),
  summonBurst: vi.fn(),
  blockClash: vi.fn(),
  attackBurst: vi.fn(),
  slamImpact: vi.fn(),
  forgeStrike: vi.fn(),
  forgeHeat: vi.fn(),
  damageFlurry: vi.fn(),
}) satisfies ParticleCanvasHandle);

vi.mock("../ParticleCanvas.tsx", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    ParticleCanvas: forwardRef<ParticleCanvasHandle>((_props, ref) => {
      useImperativeHandle(ref, () => particles);
      return null;
    }),
  };
});

const X = 7;
const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const elves = gameObjectFactory.withId(X).named("Llanowar Elves").creature(1, 1);

function stateWith(object: GameObject): GameState {
  return buildGameState({ objects: buildObjectMap({ ...object, display_visible_to_viewer: true }) });
}

function seed(event: AnimationStep["effects"][number]["event"], pre: GameObject, post: GameObject) {
  currentSnapshot.set(X, new DOMRect(40, 600, 63, 88));
  act(() => {
    useGameStore.setState({ gameState: stateWith(pre) });
    useAnimationStore.getState().setAnimationNewState(stateWith(post));
    useAnimationStore.getState().enqueueSteps([{ effects: [{ event, duration: 500 }], duration: 500 }], 1);
  });
}

const spellCast = { type: "SpellCast", data: { card_id: X, controller: 0, object_id: X } } as const;

function seedCast() {
  seed(spellCast, elves.inHand().build(), elves.params({ zone: "Stack" }).build());
}

function renderOverlay() {
  return render(<AnimationOverlay containerRef={containerRef} />);
}

function castArcs() {
  return vi.mocked(CastArcAnimation).mock.calls.map(([props]) => props);
}

function commitPresentedState() {
  const gameState = useAnimationStore.getState().animationNewState;
  act(() => useGameStore.setState({ gameState, lastCommittedSeq: 1 }));
}

const overlayCanvas = () => document.querySelector("canvas[data-card-vfx]");

beforeEach(() => {
  currentSnapshot.clear();
  motion.reduced = false;
  useGameStore.setState({ lastCommittedSeq: 0 });
  layer.supported = undefined;
  usePreferencesStore.setState({
    cardAnimationStyle: "webgl",
    vfxQuality: "full",
    stackDockSide: "right",
    animationSpeedMultiplier: 1,
  });
});

afterEach(() => {
  cleanup();
  useAnimationStore.getState().setCardVfxReady(false);
  layer.present.mockReset();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  currentSnapshot.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("commit-owned cast and arrival", () => {
  // Llanowar Elves — “{T}: Add {G}.”
  it.each(["classic", "webgl"] as const)("uses the applied stack commit, not the offered effect (%s)", (style) => {
    usePreferencesStore.setState({ cardAnimationStyle: style, animationSpeedMultiplier: 1.5 });
    layer.supported = true;
    seedCast();
    renderOverlay();

    expect(castArcs()).toEqual([]);
    expect(layer.present).not.toHaveBeenCalled();
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
    commitPresentedState();
    if (style === "webgl") {
      expect(castArcs()).toEqual([]);
      const offered = layer.present.mock.calls[0]?.[0];
      expect(offered).toMatchObject({ kind: "flight", objectId: X, snapshotSeq: 1, pace: 1.5, board: { mode: "cast" } });
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(true);
      if (offered?.kind === "flight") act(() => offered.board?.complete());
    } else {
      expect(layer.present).not.toHaveBeenCalled();
      const arc = castArcs().at(-1);
      expect(arc).toMatchObject({ mode: "cast", timeScale: 1.5, board: { objectId: X, snapshotSeq: 1 } });
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(true);
      act(() => arc?.onComplete());
    }
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });

  it("hands the same committed cast pose to Classic exactly once if WebGL declines", () => {
    layer.supported = true;
    seedCast();
    renderOverlay();
    commitPresentedState();
    expect(castArcs()).toEqual([]);
    const call = layer.present.mock.calls[0];
    expect(call?.[0].kind).toBe("flight");
    act(() => { call?.[1](); call?.[1](); });
    expect(castArcs()).toEqual([expect.objectContaining({
      mode: "cast", from: expect.objectContaining({ x: 71.5, y: 644 }),
    })]);
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(true);
    act(() => castArcs()[0]?.onComplete());
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });

  it("does not offer another cast when payment completes an announced Llanowar Elves", () => {
    layer.supported = true;
    const pre = elves.inHand().build();
    seed({ type: "StackPushed", data: { object_id: X } }, pre, pre);
    const pending = {
      ...stateWith(pre),
      stack: [buildStackEntry({ id: X, source_id: X })],
      has_pending_cast: true,
      pending_cast: buildPendingCast({ object_id: X }),
      waiting_for: buildManaPaymentWaitingFor(),
    };
    useAnimationStore.getState().setAnimationNewState(pending);
    renderOverlay();
    commitPresentedState();
    const offer = layer.present.mock.calls[0]?.[0];
    expect(offer).toMatchObject({ snapshotSeq: 1, board: { mode: "cast" } });
    expect(document.querySelector(`[data-pending-cast-hold="${X}"]`)).toHaveStyle({ visibility: "hidden" });
    if (offer?.kind === "flight") act(() => offer.board?.complete());
    expect(document.querySelector(`[data-pending-cast-hold="${X}"]`)).not.toHaveStyle({ visibility: "hidden" });

    const spell = { ...stateWith(elves.params({ zone: "Stack" }).build()), stack: pending.stack };
    act(() => {
      const animation = useAnimationStore.getState();
      animation.advanceStep();
      animation.setAnimationNewState(spell);
      animation.enqueueSteps([{ effects: [{ event: spellCast, duration: 0 }], duration: 0 }], 2);
    });
    act(() => useGameStore.setState({ gameState: spell, lastCommittedSeq: 2 }));
    expect(layer.present).toHaveBeenCalledTimes(1);
    expect(castArcs()).toEqual([]);
    expect(document.querySelector(`[data-pending-cast-hold="${X}"]`)).toBeNull();
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });

  it.each(["Hand", "Stack"] as const)("offers WebGL for a %s landing only after the stamped mount", (from) => {
    // Forest — “{T}: Add {G}.”; Llanowar Elves — “{T}: Add {G}.”
    const card = from === "Hand" ? gameObjectFactory.withId(X).named("Forest") : elves;
    layer.supported = true;
    seed({ type: "ZoneChanged", data: { object_id: X, from, to: "Battlefield", record: { entered_incarnation: 4 } } },
      card.params({ zone: from, incarnation: 3 }).build(), card.onBattlefield().params({ incarnation: 4 }).build());
    const { container } = renderOverlay();
    const surface = document.createElement("div");
    surface.getBoundingClientRect = () => new DOMRect(250, 200, 40, 56);
    container.appendChild(surface);
    commitPresentedState();
    const generation = useGameStore.getState().gameSessionGeneration;
    act(() => takeCardLanding(X, 3, generation, 1, surface));
    expect(layer.present).not.toHaveBeenCalled();
    act(() => takeCardLanding(X, 4, generation, 1, surface));
    const offer = layer.present.mock.calls[0]?.[0];
    expect(offer).toMatchObject({ route: { from, to: "Battlefield" }, board: { mode: "resolve-permanent" } });
    expect(castArcs()).toEqual([]);
    if (offer?.kind === "flight") act(() => offer.board?.complete());
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });

  it.each(["minimal", "reduced motion", "speed zero"] as const)("commits without a cast flight at %s", (mode) => {
    if (mode === "minimal") usePreferencesStore.setState({ vfxQuality: "minimal" });
    if (mode === "speed zero") usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    motion.reduced = mode === "reduced motion";
    layer.supported = true;
    seedCast();
    renderOverlay();
    commitPresentedState();
    expect(castArcs()).toEqual([]);
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
    expect(overlayCanvas()).toBeNull();
  });

  it("does not fly or veil a superseded cast whose object stayed in hand", () => {
    seedCast();
    renderOverlay();
    act(() => useGameStore.setState({ lastCommittedSeq: 2 }));
    expect(castArcs()).toEqual([]);
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });

  it.each([
    ["Graveyard", "data-graveyard-pile"], ["Exile", "data-exile-pile"],
    ["Hand", "data-opponent-hand-card"], ["Library", "data-library-pile"],
  ] as const)("flies a resolving Opt to its owner's %s anchor", (zone, attr) => {
    layer.supported = true;
    // Opt — “Scry 1. Draw a card.”
    const spell = gameObjectFactory.withId(X).named("Opt").instant().ownedBy(1).controlledBy(0);
    const pile = document.createElement("div");
    pile.setAttribute(attr, zone === "Hand" ? String(X) : "1");
    Object.defineProperty(pile, "offsetWidth", { value: 40 });
    pile.getBoundingClientRect = () => new DOMRect(250, 200, 40, 56);
    seed({ type: "ZoneChanged", data: { object_id: X, from: "Stack", to: zone } },
      spell.params({ zone: "Stack" }).build(), spell.params({ zone }).build());
    const overlay = renderOverlay();
    overlay.container.appendChild(pile);
    commitPresentedState();
    const offer = layer.present.mock.calls[0]?.[0];
    expect(offer).toMatchObject({ route: { from: "Stack", to: zone, ownerId: 1 } });
    expect(offer?.kind === "flight" && offer.board?.aim()).toMatchObject({ x: 270, y: 228 });
    expect(castArcs()).toEqual([]);
  });
});

describe("AnimationOverlay step timing under both styles", () => {
  it.each(["webgl", "classic"] as const)("V3-7: a 500 ms cast step under %s advances at 500 ms, not before", (style) => {
    vi.useFakeTimers();
    usePreferencesStore.setState({ cardAnimationStyle: style });
    layer.supported = true;
    seedCast();

    renderOverlay();
    expect(useAnimationStore.getState().activeStep).not.toBeNull();
    expect(castArcs()).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(499);
    });
    expect(useAnimationStore.getState().activeStep).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(useAnimationStore.getState().activeStep).toBeNull();
  });
});

describe("pending cast hold", () => {
  it("keeps the engine's pending spell represented during payment, then clears it on session change", () => {
    const pending = buildGameState({
      objects: buildObjectMap(elves.inHand().params({ display_visible_to_viewer: false }).build()),
      stack: [buildStackEntry({ id: X, source_id: X })],
      waiting_for: buildManaPaymentWaitingFor(),
      has_pending_cast: true,
      pending_cast: buildPendingCast({ object_id: X }),
    });
    act(() => useGameStore.setState({ gameState: pending }));
    renderOverlay();
    expect(document.querySelector(`[data-pending-cast-hold="${X}"]`)).not.toBeNull();
    const hold = document.querySelector(`[data-pending-cast-hold="${X}"]`);
    expect(hold?.querySelector('[role="img"], img[alt]:not([alt=""])')).not.toBeNull();
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(true);

    act(() => useGameStore.setState((state) => ({
      gameState: null, gameSessionGeneration: state.gameSessionGeneration + 1,
    })));
    expect(document.querySelector("[data-pending-cast-hold]")).toBeNull();
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });

  it("returns Llanowar Elves to the same hand slot after the cancellation commits", () => {
    const object = elves.inHand().params({ display_visible_to_viewer: true, incarnation: 4 }).build();
    const hand = stateWith(object);
    const pending = {
      ...hand, has_pending_cast: true, waiting_for: buildManaPaymentWaitingFor(),
      pending_cast: buildPendingCast({ object_id: X }),
    };
    act(() => useGameStore.setState({ gameState: pending }));
    const { container } = renderOverlay();
    const slot = document.createElement("div");
    slot.setAttribute("data-hand-card", "");
    slot.dataset.objectId = String(X);
    Object.defineProperty(slot, "offsetWidth", { value: 60 });
    slot.getBoundingClientRect = () => new DOMRect(100, 200, 60, 84);
    container.appendChild(slot);
    expect(castArcs()).toEqual([]);

    act(() => useGameStore.setState({ gameState: hand, lastCommittedSeq: 1 }));
    const returned = castArcs().at(-1);
    expect(document.querySelector("[data-pending-cast-hold]")).toBeNull();
    expect(returned?.board?.aim()).toMatchObject({ x: 130, y: 242 });
    act(() => returned?.onComplete());
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(X)).toBe(false);
  });
});

describe("AnimationOverlay combat blows", () => {
  const Y = 8;
  const hit = {
    type: "DamageDealt",
    data: { source_id: X, target: { Object: Y }, amount: 3, is_combat: true },
  } as const;

  function card(objectId: number, left: number) {
    const el = document.createElement("div");
    el.setAttribute("data-object-id", String(objectId));
    el.getBoundingClientRect = () => new DOMRect(left, 300, 63, 88);
    document.body.appendChild(el);
    return el;
  }

  function seedHit() {
    const bears = gameObjectFactory
      .withId(Y)
      .named("Grizzly Bears")
      .creature(2, 2)
      .onBattlefield()
      .params({ display_visible_to_viewer: true })
      .build();
    act(() => {
      useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(elves.onBattlefield().build(), bears) }) });
      useAnimationStore.getState().enqueueSteps([{ effects: [{ event: hit, duration: 500 }], duration: 500 }], 1);
    });
  }

  const advance = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"],
    });
  });

  afterEach(() => {
    document.body.replaceChildren();
  });

  it("V12-4: under the New style a slam's impact is the layer's blow, and the struck card's copy rocks back", () => {
    layer.supported = true;
    card(X, 40);
    const struck = card(Y, 400);
    seedHit();

    renderOverlay();

    const slam = { amount: 3, pace: 1, startMs: expect.any(Number), impactDelayMs: CARD_SLAM_FLIGHT_MS };
    expect(layer.present.mock.calls.map(([spec]) => spec)).toEqual([
      { kind: "blow", sourceId: X, target: { Object: Y }, ...slam },
      {
        kind: "knockback",
        objectId: Y,
        face: expect.objectContaining({ objectId: Y, cardName: "Grizzly Bears" }),
        sourceId: X,
        owningStepMs: 500,
        ...slam,
      },
    ]);
    advance(CARD_SLAM_FLIGHT_MS + 60);
    expect(particles.slamImpact).not.toHaveBeenCalled();
    // The layer's copy rocks back in its place; the real card stays still.
    expect(struck.style.rotate || "").toBe("");
  });

  it("V12-4: a blow the layer cannot present runs the Classic particles, and the real card rocks back, as the slam lands", () => {
    layer.supported = true;
    layer.present.mockImplementation((_spec, classic) => classic());
    card(X, 40);
    const struck = card(Y, 400);
    seedHit();

    renderOverlay();

    advance(CARD_SLAM_FLIGHT_MS - 40);
    expect(particles.slamImpact).not.toHaveBeenCalled();
    expect(struck.style.rotate || "").toBe("");
    advance(80);
    expect(particles.slamImpact).toHaveBeenCalledTimes(1);
    expect(struck.style.rotate).not.toBe("");
    advance(CARD_KNOCKBACK_MS + 100);
    expect(struck.style.rotate).toBe("");
  });

  it("V16-5: a knockback the layer gives up after the slam has landed rocks the real card back then", () => {
    layer.supported = true;
    let giveUp = () => {};
    layer.present.mockImplementation((spec, classic) => {
      if (spec.kind === "knockback") giveUp = classic;
    });
    card(X, 40);
    const struck = card(Y, 400);
    seedHit();

    renderOverlay();

    advance(CARD_SLAM_FLIGHT_MS + 60);
    expect(struck.style.rotate || "").toBe("");
    act(() => giveUp());
    advance(60);
    expect(struck.style.rotate).not.toBe("");
  });

  it("V12-4: a flurry of hits on a player lands one blow with no one direction, else its Classic burst", () => {
    layer.supported = true;
    layer.present.mockImplementation((_spec, classic) => classic());
    const flurry: AnimationEvent = {
      type: "GroupedDamageFlurry",
      data: { player_id: 1, source_ids: [X], total_damage: 9, hit_count: 3 },
    };
    act(() => {
      useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(elves.onBattlefield().build()) }) });
      useAnimationStore.getState().enqueueSteps([{ effects: [{ event: flurry, duration: 500 }], duration: 500 }], 1);
    });

    renderOverlay();

    const impactDelayMs = GROUPED_DAMAGE_FLURRY_IMPACT_DELAY_MS;
    expect(layer.present.mock.calls.map(([spec]) => spec)).toEqual([
      { kind: "blow", sourceId: null, target: { Player: 1 }, amount: 9, pace: 1, startMs: expect.any(Number), impactDelayMs },
    ]);
    advance(impactDelayMs + 10);
    expect(particles.playerDamage).toHaveBeenCalledTimes(1);
  });

  it("V12-4: the Classic style keeps today's slam: particles at the impact, no blow and no knockback", () => {
    usePreferencesStore.setState({ cardAnimationStyle: "classic" });
    card(X, 40);
    const struck = card(Y, 400);
    seedHit();

    renderOverlay();

    advance(CARD_SLAM_FLIGHT_MS + 60);
    expect(layer.present).not.toHaveBeenCalled();
    expect(particles.slamImpact).toHaveBeenCalledTimes(1);
    expect(struck.style.rotate).toBeFalsy();
  });
});

describe("AnimationOverlay life changes", () => {
  function seedLife(effects: AnimationStep["effects"]) {
    act(() => {
      useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(elves.onBattlefield().build()) }) });
      useAnimationStore.getState().enqueueSteps([{ effects, duration: 500 }], 1);
    });
  }

  const gained = { type: "LifeChanged", data: { player_id: 1, amount: 3 } } as const;

  it("V13-5: under the New style life gained is the layer's, with the heal particles as its Classic", () => {
    layer.supported = true;
    seedLife([{ event: gained, duration: 500 }]);

    renderOverlay();

    expect(layer.present.mock.calls.map(([spec]) => spec)).toEqual([{ kind: "life", playerId: 1, amount: 3, pace: 1 }]);
    expect(particles.healEffect).not.toHaveBeenCalled();
    act(() => layer.present.mock.calls[0][1]());
    expect(particles.healEffect).toHaveBeenCalledTimes(1);
  });

  it("V13-5: a loss damage already shows is not presented again", () => {
    layer.supported = true;
    const hit = { type: "DamageDealt", data: { source_id: X, target: { Player: 1 }, amount: 2, is_combat: false } } as const;
    const lost = { type: "LifeChanged", data: { player_id: 1, amount: -2, damage_source: X } } as const;
    seedLife([
      { event: hit, duration: 500 },
      { event: lost, duration: 500 },
    ]);

    renderOverlay();

    expect(layer.present.mock.calls.map(([spec]) => spec.kind)).not.toContain("life");
  });

  it("V13-5: a gain in a step where damage hits the same player is still the layer's", () => {
    vi.useFakeTimers();
    layer.supported = true;
    let impact: (() => void) | undefined;
    layer.present.mockImplementation((spec, _classic, onImpact) => {
      if (spec.kind === "damage") impact = onImpact;
    });
    const hit = { type: "DamageDealt", data: { source_id: X, target: { Player: 1 }, amount: 2, is_combat: false } } as const;
    seedLife([
      { event: hit, duration: 500 },
      { event: gained, duration: 500 },
    ]);
    useGameStore.setState((state) => ({
      gameState: { ...state.gameState!, stack: [buildStackEntry({ id: 90, source_id: X })] },
    }));
    const presentedLife = () => layer.present.mock.calls.map(([spec]) => spec).filter((spec) => spec.kind === "life");

    renderOverlay();

    // Neither the nominal slam deadline nor the step's duration can land it.
    act(() => {
      vi.advanceTimersByTime(650);
    });
    expect(presentedLife()).toEqual([]);
    expect(impact).toBeTypeOf("function");
    act(() => impact!());
    expect(presentedLife()).toEqual([{ kind: "life", playerId: 1, amount: 3, pace: 1 }]);
  });

  it("V13-5: the Classic style keeps the heal particles", () => {
    usePreferencesStore.setState({ cardAnimationStyle: "classic" });
    seedLife([{ event: gained, duration: 500 }]);

    renderOverlay();

    expect(layer.present).not.toHaveBeenCalled();
    expect(particles.healEffect).toHaveBeenCalledTimes(1);
  });
});
