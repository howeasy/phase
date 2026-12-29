import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState } from "../../../adapter/types.ts";
import { MUTATE_FLIGHT_MS } from "../../../animation/cardMutate.ts";
import { faceKey } from "../../../animation/cardTurn.ts";
import "../../../animation/director.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory, stackEntryFactory } from "../../../test/factories/gameStateFactory.ts";
import { setGameStoreForTest } from "../../../test/helpers/gameStoreHelpers.ts";
import { ArtCropCard } from "../../card/ArtCropCard.tsx";
import { MutateLayer } from "../MutateLayer.tsx";

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardBackImage: () => ({ src: "/back.png", isLoading: false }),
  useCardImage: (name: string) => ({ src: `/${encodeURIComponent(name)}.png`, isLoading: false }),
}));

vi.mock("../../../hooks/useEngineCardData.ts", () => ({
  useEngineCardData: () => null,
  useLocalizedCardName: (name: string | null) => name,
}));

const bears = gameObjectFactory.creature(2, 2).named("Grizzly Bears").colored("Green").withCost(["Green"], 1)
  .withId(1).params({ incarnation: 1, display_visible_to_viewer: true, card_types: { subtypes: ["Bear"] } });
const gemrazer = gameObjectFactory.creature(4, 4).named("Gemrazer").colored("Green").withCost(["Green"], 3)
  .withId(2).params({ incarnation: 2, display_visible_to_viewer: true, card_types: { subtypes: ["Beast"] } });
const octopus = gameObjectFactory.creature(2, 2).named("Sea-Dasher Octopus").colored("Blue").withCost(["Blue", "Blue"], 1)
  .withId(3).params({ incarnation: 2, display_visible_to_viewer: true, card_types: { subtypes: ["Octopus"] } });
const state = gameStateFactory.withPlayers(0, 1);

function spell(id: number) {
  return stackEntryFactory.params({
    id, source_id: id, kind: { type: "Spell", data: { card_id: id, ability: { targets: [{ Object: 1 }] } } },
  }).build();
}

function casting() {
  return state.withObjects(bears.build(), gemrazer.params({ zone: "Stack" }).build())
    .withStack(spell(2)).build();
}

function choosing() {
  // The resolving card is still a Stack object, but has left the visible stack.
  return state.withObjects(bears.build(), gemrazer.params({ zone: "Stack" }).build())
    .params({ resolving_stack_entry: spell(2), waiting_for: {
      type: "MutateMergeChoice", data: { player: 0, merging_id: 2, target_id: 1 },
    } }).build();
}

function merged(onTop: boolean) {
  const host = onTop
    ? bears.named("Gemrazer").withCurrentStats(4, 4).withCost(["Green"], 3).params({ card_types: { subtypes: ["Beast"] } })
    : bears;
  return state.withObjects(host.params({
    merge_kind: "Mutate", merged_components: onTop ? [2, 1] : [1, 2],
  }).build(), gemrazer.onBattlefield().build()).params({ battlefield: [1] }).build();
}

function report(id: number): GameEvent[] {
  return [
    { type: "Mutated", data: { merged_id: 1, merging_id: id, controller: 0 } },
    { type: "StackResolved", data: { object_id: id, outcome: "Resolved" } },
  ];
}

function Board({ showLayer = true }: { showLayer?: boolean }) {
  const game = useGameStore((s) => s.gameState);
  const host = game?.objects[1];
  return (
    <>
      {host?.zone === "Battlefield" && (
        <div data-battlefield-row="creatures">
          <div data-box="100,300,128,88">
            <div data-permanent-card="1" data-object-incarnation={host.incarnation} data-box="100,300,128,88">
              <ArtCropCard objectId={1} keepsFace />
            </div>
          </div>
        </div>
      )}
      {game?.stack.map(({ id }) => <div key={id} data-stack-entry={id} data-box="700,50,80,112" />)}
      {showLayer && <MutateLayer />}
    </>
  );
}

const tile = () => document.querySelector<HTMLElement>('[data-permanent-card="1"]')!;
const flyer = () => document.querySelector<HTMLElement>(".card-mutate-layer");

async function paint(scope: ParentNode) {
  await act(async () => {
    for (const image of scope.querySelectorAll("img")) fireEvent.load(image);
  });
}

async function advance(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

function commit(gameState: GameState, events: GameEvent[] = [], eventsPresented = true) {
  setGameStoreForTest({
    gameState, events, eventsPresented, lastCommittedSeq: useGameStore.getState().lastCommittedSeq + 1,
  });
}

async function arrangeChoice() {
  commit(casting());
  const view = render(<Board />);
  await paint(tile());
  commit(choosing());
  return view;
}

function box(element: HTMLElement) {
  return element.dataset.box?.split(",").map(Number) ?? [0, 0, 0, 0];
}

function expectRestingFace(game: GameState) {
  expect(flyer()).toBeNull();
  expect(tile()).not.toHaveAttribute("data-card-turning");
  expect(tile().querySelector(".card-turn-copy")).toBeNull();
  expect(tile().querySelector("[data-painted-face]")).toHaveAttribute("data-painted-face", faceKey(game.objects[1]));
}

let reduced = false;
let visibility: DocumentVisibilityState = "visible";
const motion = new EventTarget();
let finishGlow: (() => void) | undefined;
const preferences = usePreferencesStore.getInitialState();
const layoutProperties = ["offsetWidth", "offsetHeight", "animate"] as const;
const originalLayout = layoutProperties.map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  useGameStore.getState().reset();
  usePreferencesStore.setState({ animationSpeedMultiplier: 1, pacingMultipliers: { effects: 1, banners: 1, combat: 1 } });
  finishGlow = undefined;
  reduced = false;
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  vi.spyOn(document, "hidden", "get").mockImplementation(() => visibility === "hidden");
  vi.spyOn(window, "matchMedia").mockImplementation((media) => ({
    media, get matches() { return reduced; },
    addEventListener: motion.addEventListener.bind(motion),
    removeEventListener: motion.removeEventListener.bind(motion),
  }) as MediaQueryList);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const [left, top, width, height] = box(this);
    return new DOMRect(left, top, width, height);
  });
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get(this: HTMLElement) { return box(this)[2]; } },
    offsetHeight: { configurable: true, get(this: HTMLElement) { return box(this)[3]; } },
    animate: { configurable: true, value(this: HTMLElement) {
      const effect = { onfinish: null, cancel: vi.fn() } as unknown as Animation;
      if (this.classList.contains("card-mutate-glow")) {
        finishGlow = () => effect.onfinish?.call(effect, new Event("finish") as AnimationPlaybackEvent);
      }
      return effect;
    } },
  });
});

afterEach(() => {
  cleanup();
  useGameStore.getState().reset();
  usePreferencesStore.setState(preferences);
  for (const [name, descriptor] of originalLayout) {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLElement.prototype, name);
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("MutateLayer", () => {
  it.each([true, false])("flies from the departed stack card and hands off to the creature (on top: %s)", async (onTop) => {
    await arrangeChoice();
    expect(document.querySelector("[data-stack-entry]")).toBeNull();
    await paint(flyer()!);
    const result = merged(onTop);
    commit(result, report(2));
    expect(tile()).toHaveAttribute("data-card-turning");
    expect(new URL(tile().querySelector<HTMLImageElement>(".card-turn-copy img")!.src).pathname).toBe("/Grizzly%20Bears.png");
    expect(tile().querySelector(".card-mutate-glow")).toBeNull();

    await advance(32);
    const layer = flyer()!;
    const card = layer.querySelector<HTMLElement>(".card-mutate-card")!;
    expect(layer.style.visibility).toBe("visible");
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(card.querySelector("img")).toHaveAttribute("src", "/Gemrazer.png");
    const [left, top] = card.style.transform.match(/-?[\d.]+/g)!.map(Number);
    expect(left + Number.parseFloat(card.style.width) / 2).toBeCloseTo(740);
    expect(top + Number.parseFloat(card.style.height) / 2).toBeCloseTo(106);
    if (onTop) expect(layer.style.clipPath).toBe("");
    else expect(layer.style.clipPath).toMatch(/^path\(evenodd, .*A 6 6/);

    await advance(288);
    if (onTop) {
      // Finishing the flight does not expose an as-yet-unpainted result.
      await advance(32);
      expect(tile()).toHaveAttribute("data-card-turning");
      expect(card.style.clipPath).toMatch(/^inset/);
    }
    await paint(tile());
    await advance(32);
    expectRestingFace(result);
    expect(tile().querySelectorAll(".card-mutate-glow")).toHaveLength(1);
    act(() => finishGlow?.());
    expect(tile().querySelector(".card-mutate-glow")).toBeNull();
    expect(tile()).not.toHaveAttribute("data-card-mutating");
  });

  it.each(["speed zero", "reduced motion", "unpresented update"])("shows only the result at %s", async (mode) => {
    if (mode === "speed zero") usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    if (mode === "reduced motion") reduced = true;
    await arrangeChoice();
    const result = merged(true);
    commit(result, report(2), mode !== "unpresented update");
    await paint(tile());
    await advance(64);
    expectRestingFace(result);
    expect(tile().querySelector(".card-mutate-glow")).toBeNull();
  });

  it.each(["already clipped", "clipped mid-flight"])("shows the real merge when the target is %s", async (when) => {
    await arrangeChoice();
    await paint(flyer()!);
    const row = tile().closest<HTMLElement>("[data-battlefield-row]")!;
    row.style.overflowY = "auto";
    row.dataset.box = "0,250,400,150";
    Object.defineProperties(row, { clientWidth: { value: 400 }, clientHeight: { value: 150 } });
    const result = merged(true);
    if (when === "already clipped") tile().dataset.box = "100,330,128,88";
    commit(result, report(2));
    await paint(tile());
    if (when === "clipped mid-flight") {
      await advance(64);
      expect(flyer()?.style.visibility).toBe("visible");
      tile().dataset.box = "100,330,128,88";
      await advance(16);
    }
    expectRestingFace(result);
    expect(tile()).not.toHaveAttribute("data-card-mutating");
    expect(tile().querySelector(".card-mutate-glow")).toBeNull();
  });

  it("does not fly from the empty stack after a hidden tab cancels the prompt capture", async () => {
    await arrangeChoice();
    expect(flyer()).not.toBeNull();
    expect(document.querySelector("[data-stack-entry]")).toBeNull();
    act(() => {
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(flyer()).toBeNull();
    act(() => {
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const result = merged(true);
    commit(result, report(2));
    await paint(tile());
    expectRestingFace(result);
    expect(tile()).not.toHaveAttribute("data-card-mutating");
  });

  it("flies straight from the live stack when one update delivers the merge", async () => {
    commit(casting());
    render(<Board />);
    await paint(tile());
    const result = merged(true);
    commit(result, report(2));
    await paint(flyer()!);
    await advance(32);
    expect(flyer()?.style.visibility).toBe("visible");
    const card = flyer()!.firstElementChild as HTMLElement;
    const [left, top] = card.style.transform.match(/-?[\d.]+/g)!.map(Number);
    expect(left + Number.parseFloat(card.style.width) / 2).toBeCloseTo(740);
    expect(top + Number.parseFloat(card.style.height) / 2).toBeCloseTo(106);
    await paint(tile());
    await advance(MUTATE_FLIGHT_MS + 16);
    expectRestingFace(result);
    expect(tile().querySelector(".card-mutate-glow")).not.toBeNull();
  });

  const exits: [string, (hideLayer: () => void) => void][] = [
    ["layer unmount", (hideLayer) => hideLayer()],
    ["pending undo", () => useGameStore.setState({ pendingUndoId: 1 })],
    ["takeback", () => useGameStore.setState((s) => ({ rewindCount: s.rewindCount + 1 }))],
    ["game replacement", () => useGameStore.setState((s) => ({ gameSessionGeneration: s.gameSessionGeneration + 1 }))],
    ["hidden tab", () => {
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
    }],
    ["speed zero", () => usePreferencesStore.setState({ animationSpeedMultiplier: 0 })],
    ["reduced motion", () => {
      reduced = true;
      motion.dispatchEvent(new Event("change"));
    }],
  ];

  describe.each(["in flight", "landed"])("merge cleanup while %s", (phase) => {
    it.each(exits)("releases the tile and leaves its real face on %s", async (_exit, cancel) => {
      const view = await arrangeChoice();
      await paint(flyer()!);
      const result = merged(true);
      commit(result, report(2));
      await paint(tile());
      await advance(phase === "in flight" ? 64 : MUTATE_FLIGHT_MS + 64);
      const host = tile();
      expect(host).toHaveAttribute("data-card-mutating");
      if (phase === "in flight") expect(flyer()?.style.visibility).toBe("visible");
      else expect(host.querySelector(".card-mutate-glow")).not.toBeNull();

      act(() => cancel(() => view.rerender(<Board showLayer={false} />)));
      expect(tile()).toBe(host);
      expectRestingFace(result);
      expect(host).not.toHaveAttribute("data-card-mutating");
      expect(host.querySelector(".card-mutate-glow, .card-turn-ring")).toBeNull();

      act(() => {
        visibility = "visible";
        reduced = false;
        usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
        useGameStore.setState({ pendingUndoId: null });
      });
      view.rerender(<Board />);
      commit(casting());
      await paint(host);
      commit(result, report(2));
      expect(host).toHaveAttribute("data-card-turning");
    });
  });

  it("does not animate a batch with two mutations of the same creature", async () => {
    commit(state.withObjects(bears.build(), gemrazer.params({ zone: "Stack" }).build(), octopus.params({ zone: "Stack" }).build())
      .withStack(spell(3), spell(2)).build());
    render(<Board />);
    await paint(tile());
    const result = state.withObjects(bears.named("Sea-Dasher Octopus").withCost(["Blue", "Blue"], 1).params({
      color: ["Blue"], card_types: { subtypes: ["Octopus"] },
      merge_kind: "Mutate", merged_components: [3, 2, 1],
    }).build(), gemrazer.onBattlefield().build(), octopus.onBattlefield().build()).params({ battlefield: [1] }).build();
    commit(result, [...report(2), ...report(3)]);
    await paint(tile());
    await advance(64);
    expectRestingFace(result);
    expect(tile().querySelector(".card-mutate-glow")).toBeNull();
  });

  it("does not play a merge when Gemrazer enters normally after its target is gone", async () => {
    commit(casting());
    render(<Board />);
    const result = state.withObjects(
      bears.inGraveyard().params({ incarnation: 2 }).build(),
      gemrazer.onBattlefield().params({ incarnation: 3 }).build(),
    ).build();
    commit(result, [
      { type: "ZoneChanged", data: { object_id: 1, from: "Battlefield", to: "Graveyard" } },
      { type: "ZoneChanged", data: { object_id: 2, from: "Stack", to: "Battlefield" } },
      { type: "StackResolved", data: { object_id: 2, outcome: "Resolved" } },
    ]);
    await advance(64);
    expect(flyer()).toBeNull();
    expect(document.querySelector(".card-turn-copy, .card-mutate-glow")).toBeNull();
  });

  it("does not leave a copy over the merge when the image never arrives", async () => {
    await arrangeChoice();
    const result = merged(true);
    commit(result, report(2));
    expect(tile()).toHaveAttribute("data-card-turning");
    await paint(tile());
    await advance(1600);
    expectRestingFace(result);
  });
});
