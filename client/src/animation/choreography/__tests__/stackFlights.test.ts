import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject, GameState } from "../../../adapter/types.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { createCardVfxPresenter } from "../../presenters/cardVfx.ts";
import type { ChoreographyContext, ClassicPresenter, Point } from "../../presenters/types.ts";
import { stackArrivalPoint, stackDeparturePoint } from "../../stackAnchor.ts";
import type { StepEffect } from "../../types.ts";
import { presentEffect } from "../index.ts";

const CARD = 7;
/** Where the card was before the action: its hand slot or stack entry. */
const SOURCE: Point = { x: 50, y: 60 };

interface ArcCall {
  from: Point;
  to: Point;
  mode: string;
  timeScale: number;
}

function object(zone: GameObject["zone"]): GameObject {
  return buildGameObject({ id: CARD, name: "Card", zone, display_visible_to_viewer: true });
}

function state(zone: GameObject["zone"]): GameState {
  return buildGameState({ objects: buildObjectMap(object(zone)) });
}

function seed(from: GameObject["zone"], to: GameObject["zone"]): void {
  useGameStore.setState({ gameState: state(from) });
  useAnimationStore.getState().setAnimationNewState(state(to));
}

/** A laid-out element standing in for a rendered surface. */
function mount(attribute: string, value: string | number, box: DOMRect): HTMLElement {
  const element = document.createElement("div");
  element.setAttribute(attribute, String(value));
  element.getBoundingClientRect = () => box;
  Object.defineProperty(element, "offsetWidth", { value: box.width });
  Object.defineProperty(element, "offsetHeight", { value: box.height });
  document.body.append(element);
  return element;
}

function present(
  effect: StepEffect,
  pace = 1,
  options: Partial<Pick<ChoreographyContext, "vfxQuality" | "reduceMotion">> = {},
) {
  const arcs: ArcCall[] = [];
  const reveals: Point[] = [];
  const classic = {
    objectPosition: () => SOURCE,
    spawnCastArc: (from: Point, to: Point, _snapshot: unknown, mode: string, timeScale: number) =>
      arcs.push({ from, to, mode, timeScale }),
    spawnReveal: (position: Point) => reveals.push(position),
    center: (rect: { x: number; y: number; width: number; height: number }) => ({
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    }),
    pileRect: () => null,
    exilePileRect: () => null,
    handSlotRect: () => ({ x: 10, y: 20, width: 60, height: 80 }),
    playerHudRect: () => null,
    objectRect: () => null,
  } as unknown as ClassicPresenter;
  const context: ChoreographyContext = {
    stepEffects: [effect],
    owningStepMs: effect.duration,
    snapshotSeq: 1,
    pace,
    vfxQuality: "full",
    reduceMotion: false,
    ...options,
    classic,
    cardVfx: createCardVfxPresenter(() => null),
  };
  presentEffect(effect, context);
  return { arcs, reveals };
}

const cast = (pacing?: number): StepEffect => ({
  event: { type: "SpellCast", data: { card_id: CARD, controller: 0, object_id: CARD } },
  duration: 500,
  ...(pacing === undefined ? {} : { pacing }),
});

const move = (
  from: "Hand" | "Stack",
  to: "Battlefield" | "Graveyard" | "Exile" | "Hand" | "Library",
  pacing?: number,
): StepEffect => ({
  event: { type: "ZoneChanged", data: { object_id: CARD, from, to } },
  duration: 400,
  ...(pacing === undefined ? {} : { pacing }),
});

beforeEach(() => {
  vi.stubGlobal("innerWidth", 1000);
  vi.stubGlobal("innerHeight", 500);
  usePreferencesStore.setState({ stackDockSide: "right" });
  useGameStore.getState().reset();
  useAnimationStore.getState().clearQueue();
});

afterEach(() => {
  document.body.innerHTML = "";
  usePreferencesStore.setState({ stackDockSide: "right" });
  useAnimationStore.getState().setAnimationNewState(null);
  useGameStore.getState().reset();
  vi.unstubAllGlobals();
});

describe("the stack anchor", () => {
  it("arrives one measured stagger step past the last displayed entry", () => {
    mount("data-stack-entry", 20, new DOMRect(600, 100, 60, 80));
    mount("data-stack-entry", 21, new DOMRect(610, 138, 60, 80));

    expect(stackArrivalPoint()).toEqual({ x: 650, y: 216 });
  });

  it("aims at the configured dock side while the stack is empty", () => {
    expect(stackArrivalPoint()).toEqual({ x: 750, y: 200 });

    usePreferencesStore.setState({ stackDockSide: "left" });

    expect(stackArrivalPoint()).toEqual({ x: 250, y: 200 });
    expect(stackDeparturePoint(CARD)).toEqual({ x: 250, y: 200 });
  });

  it("uses the collapsed tab, the only part of the stack on screen", () => {
    mount("data-stack-entry", CARD, new DOMRect(-300, 100, 60, 80));
    mount("data-stack-collapsed-tab", "", new DOMRect(956, 180, 44, 64));

    expect(stackArrivalPoint()).toEqual({ x: 978, y: 212 });
    expect(stackDeparturePoint(CARD)).toEqual({ x: 978, y: 212 });
  });

  it("departs from the entry's own box, or a grouped entry that stands for it", () => {
    mount("data-stack-entry", 99, new DOMRect(700, 50, 60, 80));
    mount("data-stack-entry", CARD, new DOMRect(710, 88, 60, 80));
    const group = mount("data-stack-entry", 30, new DOMRect(720, 126, 60, 80));
    group.setAttribute("data-grouped-ids", "30 31");

    expect(stackDeparturePoint(CARD)).toEqual({ x: 740, y: 128 });
    expect(stackDeparturePoint(31)).toEqual({ x: 750, y: 166 });
  });
});

describe("a cast's flight", () => {
  it("lands on the displayed stack's next slot, not a viewport fraction", () => {
    seed("Hand", "Stack");
    mount("data-stack-entry", 21, new DOMRect(100, 100, 60, 80));
    usePreferencesStore.setState({ stackDockSide: "left" });

    const { arcs } = present(cast());

    expect(arcs).toEqual([{ from: SOURCE, to: { x: 130, y: 140 }, mode: "cast", timeScale: 1 }]);
  });

  it("is slowed with the beat: the speed preference and category pacing both stretch it", () => {
    seed("Hand", "Stack");

    expect(present(cast(), 2).arcs[0]?.timeScale).toBe(2);
    expect(present(cast(1.5), 1).arcs[0]?.timeScale).toBe(1.5);
    expect(present(cast(2), 0.5).arcs[0]?.timeScale).toBe(1);
  });

  it("keeps a directly queued speed-0 cast, with no duration", () => {
    seed("Hand", "Stack");
    mount("data-stack-entry", 21, new DOMRect(100, 100, 60, 80));

    expect(present(cast(), 0).arcs).toEqual([
      { from: SOURCE, to: { x: 130, y: 140 }, mode: "cast", timeScale: 0 },
    ]);
  });

  it("shows nothing for a zero-paced effect", () => {
    seed("Hand", "Stack");

    expect(present(cast(0)).arcs).toEqual([]);
  });
});

describe("a permanent's landing", () => {
  it("flies from the stack entry to its own board surface at the beat's pace", () => {
    seed("Stack", "Battlefield");
    mount("data-stack-entry", CARD, new DOMRect(700, 100, 60, 80));
    mount("data-permanent-card", CARD, new DOMRect(200, 300, 60, 80));

    const { arcs, reveals } = present(move("Stack", "Battlefield"), 2);

    expect(arcs).toEqual([
      { from: { x: 730, y: 140 }, to: { x: 230, y: 340 }, mode: "resolve-permanent", timeScale: 2 },
    ]);
    // The flight is the whole landing above minimal quality.
    expect(reveals).toEqual([]);
  });

  it("does not fly a card played from the hand toward its own hand slot", () => {
    seed("Hand", "Battlefield");
    // The hand card is the only surface carrying the id before the commit.
    mount("data-hand-card", "", new DOMRect(400, 450, 60, 80)).setAttribute(
      "data-object-id",
      String(CARD),
    );

    const { arcs, reveals } = present(move("Hand", "Battlefield"));

    expect(arcs).toEqual([]);
    expect(reveals).toEqual([]);
  });

  it.each([
    { options: { vfxQuality: "minimal" as const }, reveals: [SOURCE] },
    { options: { reduceMotion: true }, reveals: [] },
  ])("never flies back to the source without a mounted destination under $options", ({ options, reveals }) => {
    seed("Stack", "Battlefield");

    expect(present(move("Stack", "Battlefield"), 1, options)).toEqual({ arcs: [], reveals });
  });

  it.each(["Battlefield", "Graveyard", "Exile", "Hand", "Library"] as const)(
    "keeps a directly queued speed-0 resolution to %s",
    (destination) => {
      seed("Stack", destination);
      mount("data-stack-entry", CARD, new DOMRect(700, 100, 60, 80));
      if (destination === "Battlefield") {
        mount("data-permanent-card", CARD, new DOMRect(200, 300, 60, 80));
      }

      const result = present(move("Stack", destination), 0);

      expect(result.arcs).toEqual([{
        from: { x: 730, y: 140 },
        to: destination === "Battlefield"
          ? { x: 230, y: 340 }
          : destination === "Hand" ? { x: 40, y: 60 } : { x: 730, y: 140 },
        mode: destination === "Battlefield" ? "resolve-permanent" : "resolve-spell",
        timeScale: 0,
      }]);
      expect(result.reveals).toEqual([]);
      expect(present(move("Stack", destination, 0), 0)).toEqual({ arcs: [], reveals: [] });
    },
  );

  it("flies a card played from the hand to the board surface that mounts for it", () => {
    seed("Hand", "Battlefield");
    mount("data-permanent-card", CARD, new DOMRect(200, 300, 60, 80));

    const { arcs } = present(move("Hand", "Battlefield"));

    expect(arcs).toEqual([
      { from: SOURCE, to: { x: 230, y: 340 }, mode: "resolve-permanent", timeScale: 1 },
    ]);
  });

  it("leaves a resolving spell from its stack entry and fades it at that pace", () => {
    seed("Stack", "Graveyard");
    mount("data-stack-entry", CARD, new DOMRect(100, 100, 60, 80));

    const { arcs } = present(move("Stack", "Graveyard", 2));

    expect(arcs).toEqual([
      { from: { x: 130, y: 140 }, to: { x: 130, y: 140 }, mode: "resolve-spell", timeScale: 2 },
    ]);
  });
});
