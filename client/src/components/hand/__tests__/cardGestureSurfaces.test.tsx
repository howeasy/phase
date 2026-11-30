/**
 * The four drag surfaces through their real components.
 *
 * Framer's pointer pipeline cannot be driven in happy-dom, so `motion.*` is
 * doubled by a plain element that captures the REAL handlers the component
 * passed down. Nothing else is doubled: the gesture hook, the release decision
 * and `dispatch.ts` all run for real, and the only engine boundary replaced is
 * the adapter (`buildEngineAdapterMock`). Assertions read that adapter, so a
 * gesture that sends twice or sends on a cancel is observable.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PanInfo } from "framer-motion";
import { createElement, forwardRef, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dragDouble = vi.hoisted(() => {
  type Handler = (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
  return {
    handlers: new Map<Element, {
      onDragStart?: Handler;
      onDrag?: Handler;
      onDragEnd?: Handler;
      hover?: unknown;
    }>(),
    animate: vi.fn(async () => undefined),
    scope: { current: null as Element | null },
  };
});

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();

  const MOTION_ONLY = new Set([
    "initial", "animate", "exit", "whileHover", "whileTap", "whileDrag", "whileFocus",
    "whileInView", "transition", "layout", "layoutId", "layoutDependency", "drag",
    "dragConstraints", "dragElastic", "dragMomentum", "dragPropagation",
    "dragSnapToOrigin", "dragListener", "onDragStart", "onDrag", "onDragEnd",
    "onDirectionLock", "onDragTransitionEnd", "viewport", "transformTemplate",
    "custom", "inherit", "variants",
  ]);

  /** Resolve MotionValues and drop transform shortcuts a plain element cannot render. */
  const resolveStyle = (style: unknown): Record<string, unknown> | undefined => {
    if (typeof style !== "object" || style === null) return undefined;
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(style)) {
      if (
        key === "x" || key === "y" || key === "scale" || key === "rotate"
        || key === "rotateX" || key === "rotateY" || key === "transformPerspective"
      ) continue;
      const getter = value as { get?: () => unknown } | null;
      resolved[key] = typeof getter?.get === "function" ? getter.get() : value;
    }
    return resolved;
  };

  const make = (tag: string) => forwardRef<HTMLElement, Record<string, unknown>>(
    function MotionDouble(props, ref) {
      const { children, onDragStart, onDrag, onDragEnd, ...rest } = props;
      const localRef = useRef<HTMLElement | null>(null);
      const style = resolveStyle(rest.style);
      const domProps: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(rest)) {
        if (MOTION_ONLY.has(key) || key === "style") continue;
        domProps[key] = value;
      }
      // Refresh every render: the hook's callbacks can change identity, and the
      // test must call the handler the component is using right now.
      useEffect(() => {
        const element = localRef.current;
        if (element === null || typeof onDragEnd !== "function") return;
        dragDouble.handlers.set(element, {
          onDragStart: onDragStart as DragHandler | undefined,
          onDrag: onDrag as DragHandler | undefined,
          onDragEnd: onDragEnd as DragHandler,
          hover: rest.whileHover,
        });
      }, [onDragStart, onDrag, onDragEnd, rest.whileHover]);
      return createElement(
        tag,
        {
          ...domProps,
          style,
          ref: (node: HTMLElement | null) => {
            localRef.current = node;
            if (typeof ref === "function") ref(node);
            else if (ref !== null) (ref as RefObject<HTMLElement | null>).current = node;
          },
        },
        children as ReactNode,
      );
    },
  );

  const componentFor = new Map<string, unknown>();
  const motion = new Proxy({}, {
    get: (_target, tag: string) => {
      let component = componentFor.get(tag);
      if (component === undefined) {
        component = make(tag);
        componentFor.set(tag, component);
      }
      return component;
    },
  }) as typeof actual.motion;

  return {
    ...actual,
    motion,
    useAnimate: () => [dragDouble.scope, dragDouble.animate],
  };
});

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "card.png", isLoading: false }),
  useCardBackImage: () => ({ src: "back.png", isLoading: false }),
}));

vi.mock("../../../hooks/useIsMobile.ts", () => ({ useIsMobile: () => false }));

vi.mock("../../../hooks/useEngineCardData.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../hooks/useEngineCardData.ts")>(),
  useLocalizedCardName: (name: string | null) => name,
}));

import type { CompanionInfo, GameAction, GameState } from "../../../adapter/types.ts";
import { abandonPendingDispatches } from "../../../game/dispatch.ts";
import { useGameStore, nextGameSessionGeneration } from "../../../stores/gameStore.ts";
import { GAME_Z } from "../../../constants/ui.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildEngineAdapterMock } from "../../../test/factories/engineAdapterFactory.ts";
import { buildCommanderGameObject, gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { ZONE_THEME } from "../../../viewmodel/zoneAffordance.ts";
import { CommanderCardZone } from "../../zone/CommanderCardZone.tsx";
import { CommanderCastBurstLayer } from "../../animation/CommanderCastAffordance.tsx";
import { useCommanderCastStore } from "../../../stores/commanderCastStore.ts";
import { CompanionFanCard } from "../CompanionFanCard.tsx";
import { PlayerHand } from "../PlayerHand.tsx";

const HAND_CARD = 302;
const WING_CARD = 301;
const COMMANDER_ID = 101;

type DragHandler = (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;

const pan = (offset: { x: number; y: number }): PanInfo => ({
  point: { x: 500 + offset.x, y: 500 + offset.y },
  offset,
  delta: { x: 0, y: 0 },
  velocity: { x: 0, y: 0 },
}) as unknown as PanInfo;

const pointer = (type: string): MouseEvent | TouchEvent | PointerEvent =>
  ({ type, pointerId: 1 }) as unknown as PointerEvent;

function handlersFor(element: Element) {
  const handlers = dragDouble.handlers.get(element);
  if (handlers === undefined || handlers.onDragStart === undefined
    || handlers.onDrag === undefined || handlers.onDragEnd === undefined) {
    throw new Error("the surface registered no drag handlers");
  }
  return handlers as Required<typeof handlers>;
}

/** Lift, move to `offset`, release with `endType`. */
function drive(element: Element, offset: { x: number; y: number }, endType = "pointerup"): void {
  const handlers = handlersFor(element);
  act(() => handlers.onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
  act(() => handlers.onDrag(pointer("pointermove"), pan(offset)));
  act(() => handlers.onDragEnd(pointer(endType), pan(offset)));
}

/** Let the release's async settlement finish. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

function castSpell(objectId: number): GameAction {
  return { type: "CastSpell", data: { object_id: objectId, card_id: 1, targets: [] } };
}

let adapter = buildEngineAdapterMock();

function seed(overrides: {
  state?: GameState;
  legalActions?: GameAction[];
  legalActionsByObject?: Record<string, GameAction[]>;
} = {}): void {
  const gameState = overrides.state ?? gameStateFactory.build();
  adapter = buildEngineAdapterMock(gameState);
  // The submitted action must be the one the surface chose: no payment-mode
  // rewrite in the assertion path.
  usePreferencesStore.setState({ spellPaymentMode: "auto", handSort: "none" });
  useGameStore.setState({
    gameMode: "local",
    adapter,
    gameState,
    waitingFor: gameState.waiting_for,
    legalActions: overrides.legalActions ?? [],
    legalActionsByObject: overrides.legalActionsByObject ?? {},
    gameSessionGeneration: nextGameSessionGeneration(),
    pendingUndoId: null,
    lastCommittedSeq: 0,
    aiSeatIds: [],
    spellCosts: {},
    stateHistory: [],
    eventHistory: [],
    logHistory: [],
    nextLogSeq: 0,
  });
  useUiStore.setState({
    inspectedObjectId: null,
    boardChoiceLayerActive: false,
    pendingAbilityChoice: null,
    debugInteractionMode: false,
    manualManaOverride: false,
    handFilter: "none",
  });
}

beforeEach(() => {
  abandonPendingDispatches();
  dragDouble.handlers.clear();
  dragDouble.animate.mockClear();
  useUiStore.setState({
    isDragging: false,
    mobileHandGesture: null,
    cardGestureHoldOwners: new Set(),
    draggingGestureOwners: new Set(),
    cardCarrySettleOwners: new Set(),
  });
});

afterEach(() => {
  cleanup();
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useCommanderCastStore.getState().clear();
  dragDouble.handlers.clear();
});

describe("hand card surface", () => {
  function setup({ disabled = false, offered = true } = {}): Element {
    const handCard = gameObjectFactory.withId(HAND_CARD).inHand().named("Hand Card").build();
    const state = gameStateFactory
      .withPlayers({ id: 0, hand: [HAND_CARD], graveyard: [] }, 1)
      .withObjects(handCard)
      .build();
    seed({ state, legalActions: offered ? [castSpell(HAND_CARD)] : [],
      legalActionsByObject: offered ? { [String(HAND_CARD)]: [castSpell(HAND_CARD)] } : {} });
    const { container } = render(<PlayerHand interactionDisabled={disabled} />);
    return container.querySelector(`[data-hand-card][data-object-id="${HAND_CARD}"]`)!;
  }

  it("sends nothing for a short drag", async () => {
    const card = setup();
    drive(card, { x: 0, y: 2 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("sends nothing for a sideways drag", async () => {
    const card = setup();
    drive(card, { x: 120, y: -10 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("never acts on pointercancel", async () => {
    const card = setup();
    drive(card, { x: 0, y: -120 }, "pointercancel");
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("sends nothing while the board choice overlay is up", async () => {
    const card = setup({ disabled: true });
    drive(card, { x: 0, y: -120 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("sends exactly one action on a flick", async () => {
    const card = setup();
    drive(card, { x: 0, y: -120 });
    await waitFor(() => expect(adapter.submitAction).toHaveBeenCalledTimes(1));
    expect(adapter.submitAction).toHaveBeenCalledWith(castSpell(HAND_CARD), 0);
  });

  it("refuses a card without an engine offer through the paced shake and glide, without hover zoom", async () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 2 });
    const card = setup({ offered: false });
    let finishShake!: () => void;
    const finished = new Promise<void>((resolve) => { finishShake = resolve; });
    const shake = vi.fn(() => ({ finished, cancel: vi.fn() }));
    Object.defineProperty(card, "animate", { configurable: true, value: shake });
    const handlers = handlersFor(card);
    act(() => handlers.onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    expect(dragDouble.handlers.get(card)?.hover).toBeUndefined();
    act(() => handlers.onDrag(pointer("pointermove"), pan({ x: 0, y: -120 })));
    act(() => handlers.onDragEnd(pointer("pointerup"), pan({ x: 0, y: -120 })));
    expect(shake).toHaveBeenCalledWith(expect.anything(), { duration: 480, easing: "linear" });
    expect(dragDouble.animate).not.toHaveBeenCalled();
    expect(dragDouble.handlers.get(card)?.hover).toBeUndefined();
    expect(adapter.submitAction).not.toHaveBeenCalled();
    await act(async () => { finishShake(); await finished; });
    await settle();
    expect(dragDouble.animate).toHaveBeenCalledWith(card, expect.objectContaining({ x: 0 }),
      expect.objectContaining({ duration: 0.9 }));
    expect(adapter.submitAction).not.toHaveBeenCalled();
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  });

  it("keeps sideways reordering separate from an unplayable card's refusal", async () => {
    const card = setup({ offered: false });
    const shake = vi.fn();
    Object.defineProperty(card, "animate", { configurable: true, value: shake });
    drive(card, { x: 120, y: -10 });
    await settle();
    expect(shake).not.toHaveBeenCalled();
    expect(dragDouble.animate).toHaveBeenCalledTimes(1);
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("swallows the click after a drag but keeps a plain click", async () => {
    const card = setup();
    drive(card, { x: 80, y: -5 });
    await settle();
    fireEvent.click(card);
    await settle();
    expect(useUiStore.getState().inspectedObjectId).toBeNull();

    // A fresh render without a gesture: the ordinary click still inspects.
    cleanup();
    const plain = setup();
    fireEvent.click(plain);
    await settle();
    expect(useUiStore.getState().inspectedObjectId).toBe(HAND_CARD);
  });
});

describe("slim bar stacking", () => {
  /** A hand of `count` plain cards; ids start at 500. */
  function fanHand(count: number, slimBar = true): HTMLElement {
    const ids = Array.from({ length: count }, (_, i) => 500 + i);
    const cards = ids.map((id) =>
      gameObjectFactory.withId(id).inHand().named(`Card ${id}`).build(),
    );
    const state = gameStateFactory
      .withPlayers({ id: 0, hand: ids, graveyard: [] }, 1)
      .withObjects(...cards)
      .build();
    seed({ state });
    const { container } = render(<PlayerHand slimBar={slimBar} />);
    return container.querySelector<HTMLElement>("[data-player-hand]")!;
  }

  function cardIn(hand: HTMLElement, objectId: number): HTMLElement {
    return hand.querySelector<HTMLElement>(`[data-hand-card][data-object-id="${objectId}"]`)!;
  }

  it("keeps the hand container from trapping the cards' layers", () => {
    const hand = fanHand(3);
    // A `perspective` or a z-index here would make the container a stacking
    // context, and no card could ever paint above the docked bar.
    expect(hand.style.perspective).toBe("");
    expect(hand.style.zIndex).toBe("");
  });

  it("keeps every resting card under the bar, however large the hand", () => {
    const hand = fanHand(45);
    expect(Number(cardIn(hand, 500).style.zIndex)).toBe(0);
    expect(Number(cardIn(hand, 544).style.zIndex)).toBe(GAME_Z.slimBar - 1);
  });

  it("keeps a resting wing under the bar however many cards the hand shows", () => {
    const ids = Array.from({ length: 41 }, (_, i) => 500 + i);
    const cards = ids.map((id) =>
      gameObjectFactory.withId(id).inHand().named(`Card ${id}`).build(),
    );
    const wing = gameObjectFactory.withId(900).inGraveyard().named("Wing Card").build();
    const state = gameStateFactory
      .withPlayers({ id: 0, hand: ids, graveyard: [900] }, 1)
      .withObjects(...cards, wing)
      .build();
    seed({
      state,
      legalActions: [castSpell(900)],
      legalActionsByObject: { "900": [castSpell(900)] },
    });
    const { container } = render(<PlayerHand slimBar />);
    const wingElement = container.querySelector<HTMLElement>(
      '[data-zone-fan-card][data-object-id="900"]',
    );
    expect(wingElement).not.toBeNull();
    expect(Number(wingElement!.style.zIndex)).toBe(GAME_Z.slimBar - 1);
  });

  it("raises a selected card above the bar", () => {
    const hand = fanHand(3);
    const card = cardIn(hand, 500);
    fireEvent.click(card);
    expect(Number(card.style.zIndex)).toBe(GAME_Z.handActive);
  });

  it("raises only the carried card, leaving its resting neighbours behind the bar", () => {
    const hand = fanHand(3);
    const carried = cardIn(hand, 500);
    const resting = cardIn(hand, 501);
    const containerLayer = hand.style.zIndex;
    const restingLayer = resting.style.zIndex;
    act(() => handlersFor(carried).onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    expect(Number(carried.style.zIndex)).toBe(GAME_Z.handDrag);
    expect(Number(resting.style.zIndex)).toBe(1);
    // A drag changes the carried card's own layer and nothing else: the hand
    // container and every resting neighbour keep the layer they had.
    expect(hand.style.zIndex).toBe(containerLayer);
    expect(resting.style.zIndex).toBe(restingLayer);
  });

  it("publishes one composed transform in the mock-up's order, fan angle included", () => {
    const hand = fanHand(3);
    const carried = cardIn(hand, 500);
    // The left card of a three-card wide fan tilts -4deg; the carry must put
    // that fan angle into the same rotate() term as its own swing, inside one
    // transform string, in the mock-up's order (translate before every
    // rotation, scale last).
    expect(carried.dataset.handRotation).toBe("-4");
    const transform = carried.querySelector<HTMLElement>("[data-card-carry]")!.style.transform;
    let from = -1;
    for (const part of [
      "perspective(520px)",
      "translate3d(",
      "rotateX(",
      "rotateY(",
      "rotate(",
      "scale(",
    ]) {
      const at = transform.indexOf(part, from + 1);
      expect(at, `${part} appears in order in ${transform}`).toBeGreaterThan(from);
      from = at;
    }
    expect(transform).toContain("rotate(-4deg)");
  });

  it("keeps an expanded hand's resting layers unchanged while a card is dragged", () => {
    const hand = fanHand(3);
    expect(hand).toHaveClass("pointer-events-auto");
    fireEvent.click(hand);
    // The container owns no layer; the cards do.
    expect(hand.style.zIndex).toBe("");
    const carried = cardIn(hand, 500);
    const resting = cardIn(hand, 501);
    const restingLayer = Number(resting.style.zIndex);
    expect(restingLayer).toBeGreaterThanOrEqual(GAME_Z.handLifted);
    expect(restingLayer).toBeLessThan(GAME_Z.slimBar);

    act(() => handlersFor(carried).onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    // Starting a drag must not drop the resting fan against the board or move
    // any neighbour: only the carried card changes layer.
    expect(hand.style.zIndex).toBe("");
    expect(Number(resting.style.zIndex)).toBe(restingLayer);
    expect(Number(carried.style.zIndex)).toBe(GAME_Z.handDrag);
  });

  it("keeps an active card above the bar while the hand is expanded", () => {
    const hand = fanHand(3);
    fireEvent.click(hand);
    const card = cardIn(hand, 500);
    fireEvent.click(card);
    expect(hand.style.zIndex).toBe("");
    expect(Number(card.style.zIndex)).toBe(GAME_Z.handActive);
  });

  it("carries a card above every resting sibling outside the slim bar", () => {
    const hand = fanHand(47, false);
    const carried = cardIn(hand, 500);
    const topResting = Number(cardIn(hand, 546).style.zIndex);
    expect(topResting).toBe(46);
    act(() => handlersFor(carried).onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    expect(Number(carried.style.zIndex)).toBeGreaterThan(topResting);
  });
});

describe("wing card surface", () => {
  function setup({ disabled = false } = {}): Element {
    const wing = gameObjectFactory.withId(WING_CARD).inGraveyard().named("Encore Card").build();
    const handCard = gameObjectFactory.withId(HAND_CARD).inHand().named("Hand Card").build();
    const state = gameStateFactory
      .withPlayers({ id: 0, hand: [HAND_CARD], graveyard: [WING_CARD] }, 1)
      .withObjects(wing, handCard)
      .build();
    seed({
      state,
      legalActions: [castSpell(WING_CARD)],
      legalActionsByObject: { [String(WING_CARD)]: [castSpell(WING_CARD)] },
    });
    const { container } = render(<PlayerHand interactionDisabled={disabled} />);
    return container.querySelector(`[data-zone-fan-card][data-object-id="${WING_CARD}"]`)!;
  }

  it("sends nothing for a short or sideways drag", async () => {
    const wing = setup();
    drive(wing, { x: 0, y: -5 });
    await settle();
    drive(wing, { x: 120, y: -10 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("never acts on pointercancel", async () => {
    const wing = setup();
    drive(wing, { x: 0, y: -120 }, "pointercancel");
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("sends exactly one action on a flick", async () => {
    const wing = setup();
    drive(wing, { x: 0, y: -80 });
    await waitFor(() => expect(adapter.submitAction).toHaveBeenCalledTimes(1));
    expect(adapter.submitAction).toHaveBeenCalledWith(castSpell(WING_CARD), 0);
  });

  it("sends nothing while the board choice overlay is up", async () => {
    const wing = setup({ disabled: true });
    drive(wing, { x: 0, y: -80 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("swallows the click after a drag", async () => {
    const wing = setup();
    drive(wing, { x: 90, y: -5 });
    await settle();
    fireEvent.click(wing);
    await settle();
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });
});

describe("companion surface", () => {
  const companion: CompanionInfo = {
    card: { card: { name: "Alpha" }, count: 1 },
    used: false,
  };

  function setup({ canActivate = true, overlay = false } = {}): Element {
    seed();
    useGameStore.setState({ legalActions: [{ type: "CompanionToHand" }] });
    if (overlay) useUiStore.setState({ boardChoiceLayerActive: true });
    const { container } = render(
      <CompanionFanCard
        companion={companion}
        canActivate={canActivate}
        theme={ZONE_THEME.companion}
        rotation={0}
        arcOffset={0}
        restingY={0}
        hoverY={0}
        marginLeft={0}
        zIndex={1}
      />,
    );
    return container.firstElementChild!;
  }

  it("sends nothing for a short or sideways drag", async () => {
    const card = setup();
    drive(card, { x: 0, y: -5 });
    await settle();
    drive(card, { x: 90, y: -5 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("never acts on pointercancel", async () => {
    const card = setup();
    drive(card, { x: 0, y: -120 }, "pointercancel");
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("sends exactly one activation on a flick", async () => {
    const card = setup();
    drive(card, { x: 0, y: -80 });
    await waitFor(() => expect(adapter.submitAction).toHaveBeenCalledTimes(1));
    expect(adapter.submitAction).toHaveBeenCalledWith({ type: "CompanionToHand" }, 0);
  });

  it("does not activate twice when the synthetic click follows the flick", async () => {
    const card = setup();
    drive(card, { x: 0, y: -80 });
    await waitFor(() => expect(adapter.submitAction).toHaveBeenCalledTimes(1));
    fireEvent.click(card);
    await settle();
    expect(adapter.submitAction).toHaveBeenCalledTimes(1);
  });

  it("keeps a plain click activation", async () => {
    const card = setup();
    fireEvent.click(card);
    await waitFor(() => expect(adapter.submitAction).toHaveBeenCalledTimes(1));
  });

  it("sends nothing while the board choice overlay is up", async () => {
    const card = setup({ overlay: true });
    drive(card, { x: 0, y: -80 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });
});

describe("commander surface", () => {
  function setup({ overlay = false, burstLayer = false } = {}): Element {
    const commander = buildCommanderGameObject({ id: COMMANDER_ID, owner: 0, controller: 0 });
    const state = gameStateFactory
      .withPlayers(0, 1)
      .withObjects(commander)
      .build();
    state.command_zone = [COMMANDER_ID];
    state.battlefield = [];
    seed({
      state,
      legalActions: [castSpell(COMMANDER_ID)],
      legalActionsByObject: { [String(COMMANDER_ID)]: [castSpell(COMMANDER_ID)] },
    });
    if (overlay) useUiStore.setState({ boardChoiceLayerActive: true });
    const { container } = render(<>
      <CommanderCardZone playerId={0} />
      {burstLayer && <CommanderCastBurstLayer />}
    </>);
    return container.querySelector(`[data-object-id="${COMMANDER_ID}"]`)!;
  }

  it("does not cast at 79 px up, sideways, or on pointercancel", async () => {
    const card = setup();
    drive(card, { x: 0, y: -79 });
    await settle();
    drive(card, { x: 100, y: -60 });
    await settle();
    drive(card, { x: 0, y: -200 }, "pointercancel");
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("casts exactly once at 80 px upward", async () => {
    const card = setup();
    drive(card, { x: 0, y: -80 });
    await waitFor(() => expect(adapter.submitAction).toHaveBeenCalledTimes(1));
    expect(adapter.submitAction).toHaveBeenCalledWith(castSpell(COMMANDER_ID), 0);
  });

  it("keeps the accepted cast burst after the engine removes its command-zone card", async () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
    const card = setup({ burstLayer: true });
    const carried = card.querySelector<HTMLElement>("[data-card-carry]")!;
    vi.spyOn(carried, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 120, 168));
    drive(card, { x: 0, y: -80 });
    const burst = await screen.findByTestId("commander-cast-burst");
    expect(adapter.submitAction).toHaveBeenCalledWith(castSpell(COMMANDER_ID), 0);
    act(() => {
      const state = useGameStore.getState().gameState!;
      useGameStore.setState({ gameState: { ...state, command_zone: [] } });
    });
    expect(document.querySelector(`[data-command-card="${COMMANDER_ID}"]`)).toBeNull();
    expect(burst).toBeInTheDocument();
  });

  it("shows the gold column while held and fades its line once armed", () => {
    const card = setup();
    const handlers = handlersFor(card);
    act(() => handlers.onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => handlers.onDrag(pointer("pointermove"), pan({ x: 0, y: -40 })));

    expect(screen.getByTestId("commander-cast-column")).toBeInTheDocument();
    expect(screen.getByTestId("commander-cast-line").style.opacity).toBe("1");
    const hint = screen.getByTestId("commander-cast-hint");
    expect(hint).toHaveTextContent("Drag up to cast");
    expect(hint).toHaveTextContent("Commander");

    act(() => handlers.onDrag(pointer("pointermove"), pan({ x: 0, y: -80 })));
    expect(screen.getByTestId("commander-cast-line").style.opacity).toBe("0");
    expect(screen.getByTestId("commander-cast-hint")).toHaveTextContent("Release to cast");
  });

  it("wears the violet signature look for an Oathbreaker spell", () => {
    const spell = gameObjectFactory
      .signatureSpell()
      .sorcery()
      .withId(COMMANDER_ID)
      .named("Scheming Symmetry")
      .build();
    const state = gameStateFactory.withPlayers(0, 1).withObjects(spell).build();
    state.command_zone = [COMMANDER_ID];
    state.battlefield = [];
    seed({
      state,
      legalActions: [castSpell(COMMANDER_ID)],
      legalActionsByObject: { [String(COMMANDER_ID)]: [castSpell(COMMANDER_ID)] },
    });
    const { container } = render(<CommanderCardZone playerId={0} />);
    const card = container.querySelector(`[data-object-id="${COMMANDER_ID}"]`)!;
    const handlers = handlersFor(card);
    act(() => handlers.onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => handlers.onDrag(pointer("pointermove"), pan({ x: 0, y: -40 })));

    expect(screen.getByTestId("commander-cast-sigil")).toBeInTheDocument();
    expect(container.querySelector('[data-testid="commander-cast-column"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="commander-cast-mote"]')).toHaveLength(9);
    expect(screen.getByTestId("commander-cast-hint")).toHaveTextContent("Signature Spell");
  });

  it("sends nothing while the board choice overlay is up", async () => {
    const card = setup({ overlay: true });
    drive(card, { x: 0, y: -120 });
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("re-reads the arm band at release", async () => {
    const card = setup();
    const handlers = handlersFor(card);
    act(() => handlers.onDragStart(pointer("pointerdown"), pan({ x: 0, y: 0 })));
    act(() => handlers.onDrag(pointer("pointermove"), pan({ x: 0, y: -120 })));
    // The pointer returns below the band before release: armed toggles back.
    act(() => handlers.onDrag(pointer("pointermove"), pan({ x: 0, y: -20 })));
    act(() => handlers.onDragEnd(pointer("pointerup"), pan({ x: 0, y: -20 })));
    await settle();
    expect(adapter.submitAction).not.toHaveBeenCalled();
  });

  it("swallows the click after a drag but keeps a plain click", async () => {
    const card = setup();
    drive(card, { x: 60, y: -30 });
    await settle();
    fireEvent.click(card);
    await settle();
    expect(useUiStore.getState().inspectedObjectId).toBeNull();

    cleanup();
    const plain = setup();
    fireEvent.click(plain);
    await settle();
    expect(useUiStore.getState().inspectedObjectId).toBe(COMMANDER_ID);
  });
});
