import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presentBoardMoments } from "../boardMoments";
import { normalizeEvents } from "../../eventNormalizer";
import type { GameEvent } from "../../../adapter/types";
import { useAnimationStore } from "../../../stores/animationStore";
import { useGameStore } from "../../../stores/gameStore";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory";
import { buildGameState } from "../../../test/factories/gameStateFactory";

const context = {
  pace: 1, snapshotSeq: 0, reduceMotion: false,
  classic: {
    objectRect: () => null,
    playerHudRect: () => new DOMRect(240, 80, 120, 40),
    scheduleStepTimeout: (fn: () => void, delay: number) => { setTimeout(fn, delay); },
  },
};

function card(id: number, x: number, members?: string) {
  const el = document.createElement("article");
  el.dataset.permanentCard = String(id);
  if (members) el.dataset.groupedIds = members;
  el.getBoundingClientRect = () => new DOMRect(x, 20, 60, 80);
  Object.defineProperty(el, "offsetWidth", { value: 60 });
  Object.defineProperty(el, "offsetHeight", { value: 80 });
  el.animate = vi.fn(() => ({ cancel: vi.fn() })) as unknown as HTMLElement["animate"];
  document.body.append(el);
  return el;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  useAnimationStore.getState().clearQueue();
});

describe("board effect presentation", () => {
  it.each([90, 17, 12])("anchors counter cues in a %i-degree pile's own axes", angle => {
    const rep = card(1, 40, "1 2");
    const r = angle * Math.PI / 180;
    const c = Math.cos(r), s = Math.sin(r);
    const pile = document.createElement("div");
    pile.style.transform = `matrix(${c}, ${s}, ${-s}, ${c}, 0, 0)`;
    rep.before(pile);
    pile.append(rep);
    const [step] = normalizeEvents([{ type: "CounterAdded", data: { object_id: 2, count: 2, counter_type: "charge" } }]);
    const cue = presentBoardMoments(step.effects, { ...context, reduceMotion: true });
    const labels = [...document.querySelectorAll("span")];
    const chip = labels.find(node => node.textContent === "+2")!;
    const number = labels.find(node => node.textContent === "+2 charge")!;
    // Own chip offset: (7, -10.6); number offset: (0, -8).
    expect(parseFloat(chip.style.left)).toBeCloseTo(70 + 7 * c + 10.6 * s);
    expect(parseFloat(chip.style.top)).toBeCloseTo(60 + 7 * s - 10.6 * c);
    expect(parseFloat(number.style.left)).toBeCloseTo(70 + 8 * s);
    expect(parseFloat(number.style.top)).toBeCloseTo(60 - 8 * c);
    cue.dispose();
  });
  it.each([
    ["CounterAdded", "P1P1", "+2/+2"], ["CounterRemoved", "P1P1", "−2/−2"],
    ["CounterRemoved", "M1M1", "+2/+2"], ["CounterAdded", "charge", "+2 charge"],
    ["CounterRemoved", "shield", "−2 shield"],
  ] as const)("%s: %s reads %s at the covered card without motion", (type, counter_type, text) => {
    const rep = card(1, 40, "1 2");
    const [step] = normalizeEvents([{ type, data: { object_id: 2, count: 2, counter_type } }]);
    const cue = presentBoardMoments(step.effects, { ...context, reduceMotion: true });
    const label = Array.from(document.querySelectorAll("span")).find(node => node.textContent === text);
    expect(label?.style.left).toBe("70px");
    expect(rep.animate).not.toHaveBeenCalled();
    cue.dispose();
    expect(document.querySelector("span")).toBeNull();
  });

  it("presses the card at contact, using both pacing preferences", () => {
    const el = card(1, 100);
    const [step] = normalizeEvents([{ type: "CounterAdded", data: { object_id: 1, count: 3, counter_type: "P1P1" } }],
      { pacingMultipliers: { effects: .5, banners: 1, combat: 1 } });
    const cue = presentBoardMoments(step.effects, { ...context, pace: 3 });
    expect(el.animate).toHaveBeenCalledWith([{ scale: "1" }, { scale: ".93" }, { scale: "1" }],
      expect.objectContaining({ duration: 240, delay: 690 }));
    expect(document.body.textContent).toContain("+3/+3");
    cue.dispose();
  });

  it("keeps a directly queued speed-0 counter cue still and cleans it up", () => {
    const el = card(1, 100);
    const [step] = normalizeEvents([
      { type: "CounterAdded", data: { object_id: 1, count: 3, counter_type: "P1P1" } },
    ]);

    const cue = presentBoardMoments(step.effects, { ...context, pace: 0 });

    expect(document.body.textContent).toContain("+3/+3");
    expect(el.animate).not.toHaveBeenCalled();
    cue.dispose();
    expect(document.querySelector("span")).toBeNull();
  });

  it("keeps speed-0 wipe cues instead of swallowing the destructions", () => {
    card(1, 40);
    card(2, 300);
    const events: GameEvent[] = [1, 2].map(object_id => ({
      type: "CreatureDestroyed", data: { object_id, source_id: null },
    }));
    const [step] = normalizeEvents(events);
    const starts: (() => void)[] = [];
    const cue = presentBoardMoments(step.effects, {
      ...context,
      pace: 0,
      classic: {
        ...context.classic,
        scheduleStepTimeout: (fn) => { starts.push(fn); },
      },
    });

    // Run the two zero-delay starts, before their zero-duration removals.
    starts[0]();
    starts[1]();
    const copies = Array.from(document.body.querySelectorAll("div"));
    expect(copies.map(copy => copy.style.left)).toEqual(["40px", "300px"]);
    expect(copies.every(copy => copy.style.filter === "grayscale(1)")).toBe(true);
    expect(useAnimationStore.getState().veiledObjectIds).toEqual(new Set([1, 2]));
    cue.dispose();
    expect(document.querySelector("div")).toBeNull();
  });

  it("breaks measured cards at full size but marks an unmounted member outside its seat", () => {
    card(1, 40);
    const before = useGameStore.getState().gameState;
    useGameStore.setState({ gameState: buildGameState({
      objects: buildObjectMap(buildGameObject({ id: 2, name: "Grizzly Bears", controller: 1,
        card_types: { core_types: ["Creature"], subtypes: ["Bear"], supertypes: [] }, power: 2, toughness: 2 })),
    }) });
    try {
      const [step] = normalizeEvents([1, 2].map<GameEvent>(object_id => ({
        type: "CreatureDestroyed", data: { object_id, source_id: null },
      })));
      const cue = presentBoardMoments(step.effects, context);
      vi.advanceTimersByTime(400);
      const [visible, absent] = document.body.querySelectorAll("div");
      expect(visible.style.width).toBe("60px");
      expect(parseFloat(absent.style.width)).toBeLessThan(20);
      expect(parseFloat(absent.style.top)).toBeGreaterThan(120);
      cue.dispose();
    } finally { useGameStore.setState({ gameState: before }); }
  });

  it("still disables counter cues when category pacing is 0", () => {
    const el = card(1, 100);
    const [step] = normalizeEvents([
      { type: "CounterAdded", data: { object_id: 1, count: 3, counter_type: "P1P1" } },
    ], { pacingMultipliers: { effects: 0, banners: 1, combat: 1 } });

    const cue = presentBoardMoments(step.effects, context);

    expect(document.querySelector("span")).toBeNull();
    expect(el.animate).not.toHaveBeenCalled();
    cue.dispose();
  });

  it("breaks left first, then each grouped member separately without hiding a surviving member", () => {
    card(1, 300, "1 2 3");
    card(4, 40);
    const events: GameEvent[] = [1, 2, 4].map(object_id => ({ type: "CreatureDestroyed", data: { object_id, source_id: null } }));
    const [step] = normalizeEvents(events);
    const cue = presentBoardMoments(step.effects, context);
    const copies = () => Array.from(document.body.querySelectorAll("div"), node => node.style.left);
    vi.advanceTimersByTime(299);
    expect(copies()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(copies()).toEqual(["40px"]);
    vi.advanceTimersByTime(90);
    expect(copies()).toEqual(["40px", "300px"]);
    vi.advanceTimersByTime(90);
    expect(copies()).toEqual(["40px", "300px", "300px"]);
    expect(useAnimationStore.getState().veiledObjectIds).toEqual(new Set([4]));
    vi.advanceTimersByTime(460);
    expect(copies()).toEqual([]);
    cue.dispose();
  });
});
