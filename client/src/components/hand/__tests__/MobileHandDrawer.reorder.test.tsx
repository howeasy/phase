import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchAction } from "../../../game/dispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { drawAnchors, measureDrawHand, resolveDrawAim } from "../../animation/cardVfx/cardAnchors.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { isCardGestureHeld, useUiStore } from "../../../stores/uiStore.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import {
  buildPendingCast, buildStackEntry, gameStateFactory, manaPaymentWaitingForFactory, playerFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { setGameStoreForTest } from "../../../test/helpers/gameStoreHelpers.ts";
import { MobileHandDrawer } from "../MobileHandDrawer.tsx";

vi.mock("../../../game/dispatch.ts", () => ({ dispatchAction: vi.fn(async () => undefined) }));
vi.mock("../../../hooks/useCardImage.ts", () => ({ useCardImage: () => ({ src: null }) }));

const contact = { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 100 };

beforeEach(() => {
  vi.clearAllMocks();
  useUiStore.setState(useUiStore.getInitialState());
  useUiStore.getState().setMobileHandOpen(true);
  usePreferencesStore.setState({ handSort: "none" });
  const cards = [
    gameObjectFactory.creature().withId(7).named("First").inHand().build(),
    gameObjectFactory.creature().withId(9).named("Second").inHand().build(),
    gameObjectFactory.creature().withId(11).named("Third").inHand().build(),
  ];
  const player = playerFactory.withId(0).withHand(7, 9, 11).build();
  const gameState = gameStateFactory.withPlayers(player, 1).withObjects(...cards).priority().build();
  setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  usePreferencesStore.setState(usePreferencesStore.getInitialState());
});

it("lands on the visible drawer card and keeps it hidden until handoff", () => {
  const release = useAnimationStore.getState().holdDrawVeil(7);
  const { container } = render(<>
    <div data-draw-hand="0"><div data-draw-hand-card="7" /></div>
    <MobileHandDrawer />
  </>);
  try {
    const dialog = screen.getByRole("dialog");
    const grid = dialog.querySelector<HTMLElement>("[data-aim-scroll]")!;
    const card = dialog.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const fan = container.querySelector<HTMLElement>("[data-draw-hand-card]")!;
    for (const [node, box] of [
      [grid, new DOMRect(0, 100, 380, 500)],
      [card, new DOMRect(20, 120, 170, 238)],
      [fan, new DOMRect(0, 400, 90, 126)],
    ] as const) {
      Object.defineProperties(node, { offsetWidth: { value: box.width }, offsetHeight: { value: box.height } });
      node.getBoundingClientRect = () => box;
    }

    // A browser computes the drawer's slide to a matrix; happy-dom keeps the
    // authored percentage, which DOMMatrix rejects.
    for (let node: HTMLElement | null = card; node; node = node.parentElement) node.style.transform = "none";
    const route = { from: "Library", to: "Hand", ownerId: 0 } as const;
    const aim = resolveDrawAim(route, 7, new DOMRect(), true, { x: 50, y: 450, w: 90, h: 126, angleDeg: 0 });
    expect(aim.kind).toBe("own");
    if (aim.kind !== "own") throw new Error("Expected the drawer card's landing pose");
    expect(aim.el).toBe(card);
    expect(aim.pose).toMatchObject({ x: 105, y: 239, w: 170, h: 238 });
    expect(drawAnchors(route, 7, aim.pose).layer).toBe("drawer");
    expect(card).not.toBeVisible();
    act(release);
    expect(card).toBeVisible();
  } finally {
    act(release);
  }
});

describe("mobile hand drawer reorder", () => {
  it.each([
    { label: "Move First later", order: [9, 7, 11] },
    { label: "Move Third earlier", order: [7, 11, 9] },
  ])("submits the full hand when tapping $label", ({ label, order }) => {
    render(<MobileHandDrawer />);
    expect(screen.getByRole("button", { name: "Move First earlier" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Third later" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "ReorderHand", data: { order } }, 0);
    expect(useUiStore.getState().mobileHandOpen).toBe(true);
  });

  it("leaves the targeted card out of the drawer when motion is off, where no held copy stands for it", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({
      waitingFor: { type: "TargetSelection", data: { pending_cast: { object_id: 7 } } } as never,
    });
    render(<MobileHandDrawer />);
    expect(document.querySelector('[data-drawer-slot="7"]')).toBeNull();
    expect(document.querySelector('[data-drawer-slot="9"]')).not.toBeNull();
  });

  const targeting = (pending: { object_id: number; activation_ability_index?: number }, caster: number) => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    const waiting = { type: "TargetSelection", data: { player: caster, pending_cast: pending } } as never;
    useGameStore.setState((s) => ({ waitingFor: waiting, gameState: { ...s.gameState!, waiting_for: waiting } }));
    render(<MobileHandDrawer />);
    // The prompt closes the drawer on mount; the player opens it again.
    act(() => useUiStore.getState().setMobileHandOpen(true));
    expect(useUiStore.getState().mobileHandOpen).toBe(true);
  };

  /** How many children each projected drawer slot has: the card, plus the reorder strip. */
  const projectedSlotSizes = () => {
    useAnimationStore.setState({
      animationNewState: useGameStore.getState().gameState, animationLegalActionsByObject: {},
    });
    const sizes = new Set<number>();
    // happy-dom lays nothing out, and keeps the drawer's slide as a percentage that DOMMatrix rejects.
    for (let node = document.querySelector<HTMLElement>("[data-draw-drawer-hand]"); node; node = node.parentElement) {
      node.style.transform = "none";
    }
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(170);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(238);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const slot = this.parentElement;
      if (slot?.className === "min-w-0" && !slot.hasAttribute("data-drawer-slot")) sizes.add(slot.childElementCount);
      return new DOMRect(0, 0, 170, 238);
    });
    measureDrawHand(0);
    useAnimationStore.setState(useAnimationStore.getInitialState());
    return [...sizes];
  };

  // Another seat casting a card out of this hand does not take this seat's own cast lock.
  it("offers no reorder while a card is left out, whoever is casting it", () => {
    targeting({ object_id: 7 }, 1);
    expect(document.querySelector('[data-drawer-slot="7"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Drag Second to reorder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Move Second later" })).not.toBeInTheDocument();
    // The draw's landing pose is measured against the same, strip-less slots.
    expect(projectedSlotSizes()).toEqual([1]);
  });

  it("keeps an activation's source in the drawer when motion is off", () => {
    targeting({ object_id: 7, activation_ability_index: 0 }, 0);
    expect(document.querySelector('[data-drawer-slot="7"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Drag First to reorder" })).toBeInTheDocument();
    expect(projectedSlotSizes()).toEqual([2]);
  });

  it("uses the handle and drops on the release target rather than the sampled slot", () => {
    render(<MobileHandDrawer />);
    const second = document.querySelector('[data-drawer-slot="9"]');
    const third = document.querySelector('[data-drawer-slot="11"]');
    vi.spyOn(document, "elementFromPoint").mockImplementation((x) => x < 250 ? second : third);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Drag First to reorder" }), contact);
    fireEvent.pointerMove(window, { ...contact, clientX: 200 });
    fireEvent.pointerUp(window, { ...contact, clientX: 300 });
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "ReorderHand", data: { order: [9, 11, 7] } }, 0);
  });

  it("abandons the handle's drop and releases auto-pass if the hand changes", () => {
    render(<MobileHandDrawer />);
    const second = document.querySelector('[data-drawer-slot="9"]');
    vi.spyOn(document, "elementFromPoint").mockReturnValue(second);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Drag First to reorder" }), contact);
    fireEvent.pointerMove(window, { ...contact, clientX: 200 });
    expect(isCardGestureHeld(useUiStore.getState())).toBe(true);
    const { gameState } = useGameStore.getState();
    act(() => useGameStore.setState({ gameState: {
      ...gameState!,
      players: gameState!.players.map((p) => p.id === 0 ? { ...p, hand: [7, 11, 9] } : p),
    } }));
    fireEvent.pointerUp(window, { ...contact, clientX: 200 });
    expect(dispatchAction).not.toHaveBeenCalled();
    expect(isCardGestureHeld(useUiStore.getState())).toBe(false);
  });

  it.each([
    { seat: 0, owner: 0, locked: true },
    { seat: 1, owner: 1, locked: false },
    { seat: 2, owner: 2, locked: false },
    { seat: 0, owner: 1, locked: true },
  ])("locks sort and drag for seat 0 only when seat 0 is casting (caster $seat, owner $owner)", ({ seat, owner, locked }) => {
    const state = useGameStore.getState().gameState!;
    const spell = gameObjectFactory.creature().withId(21).named("Spell").params({
      zone: "Stack", owner, controller: seat,
    }).build();
    setGameStoreForTest({
      gameState: {
        ...state,
        players: [...state.players, playerFactory.withId(2).build()],
        objects: { ...state.objects, [spell.id]: spell },
        stack: [buildStackEntry({ id: spell.id, source_id: spell.id, controller: seat })],
        has_pending_cast: true,
        pending_cast: buildPendingCast({ object_id: spell.id }),
        // Another seat answers the prompt: the stack entry's controller still names the caster.
        waiting_for: manaPaymentWaitingForFactory.forPlayer((seat + 1) % 3).build(),
      },
    });
    render(<MobileHandDrawer />);
    const sort = screen.getAllByRole("combobox")[0];
    const handle = screen.queryByRole("button", { name: "Drag First to reorder" });
    if (locked) {
      expect(sort).toBeDisabled();
      expect(handle).not.toBeInTheDocument();
      return;
    }
    expect(sort).not.toBeDisabled();
    const second = document.querySelector('[data-drawer-slot="9"]');
    vi.spyOn(document, "elementFromPoint").mockReturnValue(second);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Drag First to reorder" }), contact);
    fireEvent.pointerMove(window, { ...contact, clientX: 200 });
    fireEvent.pointerUp(window, { ...contact, clientX: 200 });
    expect(dispatchAction).toHaveBeenCalledExactlyOnceWith({ type: "ReorderHand", data: { order: [9, 7, 11] } }, 0);
  });

  it.each(["sorted", "filtered"])("does not reorder a %s hand", (mode) => {
    if (mode === "sorted") usePreferencesStore.setState({ handSort: "name" });
    if (mode === "filtered") useUiStore.setState({ handFilter: "creatures" });
    render(<MobileHandDrawer />);
    expect(screen.queryByRole("button", { name: "Move First later" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Drag First to reorder" })).not.toBeInTheDocument();
  });
});
