import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type { GameEvent, GameObject } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import type { StepEffect } from "../../types.ts";
import type { ChoreographyContext, ClassicPresenter } from "../../presenters/types.ts";
import { presentEffect } from "../index.ts";

const NO_CLASSIC = {} as unknown as ClassicPresenter;

function context(overrides: Partial<ChoreographyContext> = {}): ChoreographyContext {
  return {
    stepEffects: [],
    owningStepMs: 600,
    remainingStepMs: 600,
    snapshotSeq: 1,
    pace: 1,
    vfxQuality: "full",
    reduceMotion: false,
    classic: NO_CLASSIC,
    cardVfx: { available: false, present: () => {}, presentBlow: () => () => {} },
    ...overrides,
  };
}

function glowEvent(
  objectId: number,
  data: Partial<Extract<GameEvent, { type: "PowerToughnessChanged" }>["data"]> = {},
): GameEvent {
  return {
    type: "PowerToughnessChanged",
    data: {
      object_id: objectId,
      incarnation: 1,
      power: 4,
      toughness: 4,
      power_delta: 3,
      toughness_delta: 3,
      kind: "BoundaryPresentation",
      ...data,
    },
  };
}

function effect(event: GameEvent, owningStepMs = 600): StepEffect {
  return { event, duration: owningStepMs };
}

interface MountedCard {
  element: HTMLElement;
  animate: Mock;
}

function mountCard(
  id: number,
  incarnation: number,
  attributes: Record<string, string> = {},
): MountedCard {
  const element = document.createElement("div");
  element.setAttribute("data-permanent-card", String(id));
  element.setAttribute("data-object-id", String(id));
  element.setAttribute("data-object-incarnation", String(incarnation));
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  const animate = vi.fn(
    (_keyframes: Keyframe[] | PropertyIndexedKeyframes, _timing?: KeyframeAnimationOptions) =>
      ({}) as unknown as Animation,
  );
  element.animate = animate as unknown as HTMLElement["animate"];
  document.body.appendChild(element);
  return { element, animate };
}

function seedPre(...objects: GameObject[]): void {
  useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(...objects) }) });
}

function object(id: number, incarnation: number): GameObject {
  return buildGameObject({ id, incarnation });
}

beforeEach(() => {
  useGameStore.getState().reset();
});

afterEach(() => {
  document.body.innerHTML = "";
  useGameStore.getState().reset();
  vi.clearAllMocks();
});

describe("PowerToughnessChanged presentation", () => {
  it("haloes the rendered card whose incarnation matches the pre-snapshot object", () => {
    seedPre(object(7, 5));
    const card = mountCard(7, 5);

    presentEffect(effect(glowEvent(7, { incarnation: 5 })), context());

    expect(card.animate).toHaveBeenCalledTimes(1);
    const [keyframes, timing] = card.animate.mock.calls[0];
    expect(keyframes).toEqual([
      { boxShadow: "0 0 0 0 rgba(0,0,0,0)" },
      { boxShadow: "0 0 0 3px rgba(251,191,36,.95), 0 0 24px 10px rgba(251,191,36,.8)" },
      { boxShadow: "0 0 0 0 rgba(0,0,0,0)" },
    ]);
    expect(timing).toEqual({ duration: 700, easing: "ease-out" });
  });

  it("does not glow when the pre-snapshot incarnation is stale", () => {
    seedPre(object(7, 6));
    const card = mountCard(7, 6);

    presentEffect(effect(glowEvent(7, { incarnation: 5 })), context());

    expect(card.animate).not.toHaveBeenCalled();
  });

  it("does not glow when the pre-snapshot no longer has the object", () => {
    const card = mountCard(7, 5);

    presentEffect(effect(glowEvent(7, { incarnation: 5 })), context());

    expect(card.animate).not.toHaveBeenCalled();
  });

  it("falls back to the id-only lookup for a legacy event with unknown incarnation", () => {
    seedPre(object(7, 9));
    const card = mountCard(7, 9);

    presentEffect(effect(glowEvent(7, { incarnation: undefined })), context());

    expect(card.animate).toHaveBeenCalledTimes(1);
  });

  it("glows the collapsed group's representative for a matching member", () => {
    seedPre(object(7, 1), object(8, 1));
    const representative = mountCard(7, 1, { "data-grouped-ids": "7 8" });

    presentEffect(effect(glowEvent(8, { incarnation: 1 })), context());

    expect(representative.animate).toHaveBeenCalledTimes(1);
  });

  it("does not glow a collapsed group whose represented member is stale", () => {
    seedPre(object(7, 1), object(8, 2));
    const representative = mountCard(7, 1, { "data-grouped-ids": "7 8" });

    presentEffect(effect(glowEvent(8, { incarnation: 1 })), context());

    expect(representative.animate).not.toHaveBeenCalled();
  });

  it("uses the cold halo for a net shrink", () => {
    seedPre(object(7, 5));
    const card = mountCard(7, 5);

    presentEffect(
      effect(
        glowEvent(7, {
          incarnation: 5,
          power: 0,
          toughness: 3,
          power_delta: -2,
          toughness_delta: -2,
        }),
      ),
      context(),
    );

    const [keyframes] = card.animate.mock.calls[0];
    expect(keyframes[1]).toEqual({ boxShadow: "0 0 0 3px rgba(100,116,139,.95), 0 0 24px 10px rgba(71,85,105,.8)" });
  });

  it("shows a still outline under reduced motion and under minimal VFX", () => {
    seedPre(object(7, 5));
    const reduced = mountCard(7, 5);
    presentEffect(effect(glowEvent(7, { incarnation: 5 })), context({ reduceMotion: true }));
    const still = { outline: "2px solid rgba(251,191,36,.85)" };
    expect(reduced.animate.mock.calls[0][0]).toEqual([still, still]);

    document.body.innerHTML = "";
    const minimal = mountCard(7, 5);
    presentEffect(
      effect(glowEvent(7, { incarnation: 5 })),
      context({ vfxQuality: "minimal" }),
    );
    expect(minimal.animate.mock.calls[0][0]).toEqual([still, still]);
  });

  it("never exceeds the floor when the owning step is instantaneous", () => {
    seedPre(object(7, 5));
    const card = mountCard(7, 5);

    presentEffect(effect(glowEvent(7, { incarnation: 5 }), 0), context({ owningStepMs: 0 }));

    expect(card.animate.mock.calls[0][1]?.duration).toBe(120);
  });

  it("is a silent no-op without an element or without Element.animate", () => {
    seedPre(object(7, 5));
    expect(() => presentEffect(effect(glowEvent(7, { incarnation: 5 })), context())).not.toThrow();

    const card = mountCard(7, 5);
    card.element.animate = undefined as unknown as HTMLElement["animate"];
    expect(() => presentEffect(effect(glowEvent(7, { incarnation: 5 })), context())).not.toThrow();
    expect(card.animate).not.toHaveBeenCalled();
  });
});
