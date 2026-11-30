import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { WaitingFor } from "../../../adapter/types.ts";
import { BOARD_CAST_MS } from "../../../animation/boardMotion.ts";
import { clearReleaseOrigins, peekReleaseOrigin, takeReleaseOrigin } from "../../../animation/releaseOrigin.ts";
import { useFlightVeil } from "../../../hooks/useFlightVeil.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import {
  buildChooseXValueWaitingFor,
  buildGameState,
  buildPendingCast,
  buildTargetSelectionWaitingFor,
} from "../../../test/factories/gameStateFactory.ts";
import { PendingCastHoldCard } from "../PendingCastHoldCard.tsx";

vi.mock("../../card/CardImage.tsx", () => ({
  CardImage: ({ cardName }: { cardName: string }) => <div>{cardName}</div>,
}));

const RECT = {
  left: 12,
  top: 300,
  width: 104,
  height: 145,
  right: 116,
  bottom: 445,
  x: 12,
  y: 300,
  toJSON: () => ({}),
} as DOMRect;

afterEach(() => {
  cleanup();
  clearReleaseOrigins();
  useAnimationStore.setState({
    flightVeiledObjectIds: new Set<number>(),
    holdVeiledObjectIds: new Set<number>(),
  });
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useGameStore.getState().reset();
  vi.useRealTimers();
});

/** A surface that reads the shared veil the way the hand and stack entries do. */
function FlightVeilProbe({ objectId }: { objectId: number }) {
  const veiled = useFlightVeil(objectId);
  return <div data-flight-veiled={veiled ? "true" : "false"} />;
}

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  toJSON: () => ({}),
}) as DOMRect;

/** The hold's spot and whichever card surface stands in for its home. */
function stubBoxes(homeRect: DOMRect) {
  return vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const home = this.hasAttribute("data-hand-card")
        || this.hasAttribute("data-drawer-card")
        || this.hasAttribute("data-hand-badge")
        || this.hasAttribute("data-command-card");
      return home ? homeRect : box(12, 300, 104, 145);
    },
  );
}

function appendHome(attribute: string, objectId: number, value?: string) {
  const element = document.createElement("div");
  element.setAttribute(attribute, value ?? "");
  element.setAttribute("data-object-id", String(objectId));
  document.body.appendChild(element);
  return element;
}

const inlinePendingPrompts: Array<[string, () => WaitingFor]> = [
  [
    "targeting",
    () => buildTargetSelectionWaitingFor({
      data: { ...buildTargetSelectionWaitingFor().data, pending_cast: buildPendingCast({ object_id: 11 }) },
    }),
  ],
  [
    "a mode choice",
    () => ({
      type: "ModeChoice",
      data: {
        player: 0,
        modal: {
          min_choices: 1,
          max_choices: 1,
          mode_count: 2,
          mode_descriptions: ["Mode A", "Mode B"],
          allow_repeat_modes: false,
        },
        pending_cast: buildPendingCast({ object_id: 11 }),
      },
    }),
  ],
  [
    "an X value",
    () => buildChooseXValueWaitingFor({
      data: { ...buildChooseXValueWaitingFor().data, pending_cast: buildPendingCast({ object_id: 11 }) },
    }),
  ],
];

describe("PendingCastHoldCard", () => {
  it("holds the caster's card at a fixed clear spot and remembers it for the flight", () => {
    vi.useFakeTimers();
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(RECT);
    try {
      const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
      const pending = buildPendingCast({ object_id: 11 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(card),
            pending_cast: pending,
          }),
        });
      });

      const view = render(<PendingCastHoldCard />);

      const held = document.querySelector<HTMLElement>("[data-pending-cast-hold='11']");
      expect(held).not.toBeNull();
      expect(held?.parentElement?.style.pointerEvents).toBe("none");
      expect(peekReleaseOrigin(11)).toMatchObject({
        centerX: 64,
        centerY: 372.5,
        width: 104,
        height: 145,
        angleDeg: 0,
      });

      // A cancelled cast clears its holding point once the state settles.
      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(card) }) });
      });
      act(() => vi.advanceTimersByTime(1500));
      expect(takeReleaseOrigin(11)).toBeNull();

      view.unmount();
    } finally {
      rect.mockRestore();
    }
  });

  it("shows nothing for a card that is not the caster's", () => {
    const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 1, controller: 1 });
    act(() => {
      useGameStore.setState({
        gameMode: "local",
        gameState: buildGameState({
          objects: buildObjectMap(card),
          pending_cast: buildPendingCast({ object_id: 11 }),
        }),
      });
    });

    render(<PendingCastHoldCard />);

    expect(document.querySelector("[data-pending-cast-hold]")).toBeNull();
  });

  it("springs a cancelled cast back into the hand, veiled until it settles", () => {
    vi.useFakeTimers();
    const home = box(600, 700, 80, 112);
    const rect = stubBoxes(home);
    const handCard = appendHome("data-hand-card", 11);
    try {
      const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(card),
            pending_cast: buildPendingCast({ object_id: 11 }),
          }),
        });
      });
      render(<PendingCastHoldCard />);
      expect(document.querySelector("[data-pending-cast-hold='11']")).not.toBeNull();

      // The hand copy comes back as the hold ends; the flight covers it.
      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(card) }) });
      });

      const flight = document.querySelector<HTMLElement>("[data-pending-cast-return='11']");
      expect(flight).not.toBeNull();
      expect(flight?.style.left).toBe("600px");
      expect(flight?.style.width).toBe("80px");
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(true);
      expect(document.querySelector("[data-pending-cast-hold]")).toBeNull();

      act(() => vi.advanceTimersByTime(BOARD_CAST_MS));

      expect(document.querySelector("[data-pending-cast-return]")).toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
    } finally {
      rect.mockRestore();
      handCard.remove();
    }
  });

  it("returns to the phone hand badge when the drawer has closed", () => {
    vi.useFakeTimers();
    const home = box(340, 640, 64, 28);
    const rect = stubBoxes(home);
    const badge = appendHome("data-hand-badge", 0);
    try {
      const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(card),
            pending_cast: buildPendingCast({ object_id: 11 }),
          }),
        });
      });
      render(<PendingCastHoldCard />);

      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(card) }) });
      });

      const flight = document.querySelector<HTMLElement>("[data-pending-cast-return='11']");
      expect(flight).not.toBeNull();
      expect(flight?.style.left).toBe("340px");

      act(() => vi.advanceTimersByTime(BOARD_CAST_MS));
      expect(document.querySelector("[data-pending-cast-return]")).toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
    } finally {
      rect.mockRestore();
      badge.remove();
    }
  });

  it("flies a cancelled commander cast home to the command zone", () => {
    vi.useFakeTimers();
    const home = box(24, 120, 90, 126);
    const rect = stubBoxes(home);
    const commandCard = appendHome("data-command-card", 11, "11");
    try {
      const commander = buildGameObject({ id: 11, zone: "Command", name: "Atraxa, Praetors' Voice", owner: 0 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(commander),
            pending_cast: buildPendingCast({ object_id: 11 }),
          }),
        });
      });
      render(<PendingCastHoldCard />);

      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(commander) }) });
      });

      expect(document.querySelector("[data-pending-cast-return='11']")).not.toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(true);

      act(() => vi.advanceTimersByTime(BOARD_CAST_MS));
      expect(document.querySelector("[data-pending-cast-return]")).toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
    } finally {
      rect.mockRestore();
      commandCard.remove();
    }
  });

  it("shows no return when the cast commits to the stack", () => {
    vi.useFakeTimers();
    const rect = stubBoxes(box(600, 700, 80, 112));
    try {
      const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(card),
            pending_cast: buildPendingCast({ object_id: 11 }),
          }),
        });
      });
      render(<PendingCastHoldCard />);

      act(() => {
        useGameStore.setState({
          gameState: buildGameState({
            objects: buildObjectMap({ ...card, zone: "Stack" }),
          }),
        });
      });

      expect(document.querySelector("[data-pending-cast-return]")).toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
    } finally {
      rect.mockRestore();
    }
  });

  it("keeps the announced spell's stack copy hidden while the hold is up", () => {
    const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
    act(() => {
      useGameStore.setState({
        gameMode: "local",
        gameState: buildGameState({
          objects: buildObjectMap(card),
          pending_cast: buildPendingCast({ object_id: 11 }),
        }),
      });
    });

    render(
      <>
        <PendingCastHoldCard />
        <FlightVeilProbe objectId={11} />
      </>,
    );

    // The engine has already pushed the stack entry (CR 601.2a) while the
    // object keeps its origin zone; the hold is the one copy, so every surface
    // that reads the shared veil (the stack entry included) must hide.
    expect(document.querySelector("[data-pending-cast-hold='11']")).not.toBeNull();
    expect(document.querySelector("[data-flight-veiled]")).toHaveAttribute(
      "data-flight-veiled",
      "true",
    );

    act(() => {
      useGameStore.setState({
        gameState: buildGameState({
          objects: buildObjectMap({ ...card, zone: "Stack" }),
        }),
      });
    });

    expect(document.querySelector("[data-pending-cast-hold]")).toBeNull();
    expect(document.querySelector("[data-flight-veiled]")).toHaveAttribute(
      "data-flight-veiled",
      "false",
    );
  });

  it.each(inlinePendingPrompts)(
    "holds and returns a cast whose prompt carries pending_cast: %s",
    (_name, prompt) => {
    vi.useFakeTimers();
    const home = box(600, 700, 80, 112);
    const rect = stubBoxes(home);
    const handCard = appendHome("data-hand-card", 11);
    try {
      const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(card),
            waiting_for: prompt(),
            has_pending_cast: true,
          }),
        });
      });

      render(<PendingCastHoldCard />);
      expect(document.querySelector("[data-pending-cast-hold='11']")).not.toBeNull();

      act(() => {
        useGameStore.setState({
          gameState: buildGameState({
            objects: buildObjectMap(card),
            waiting_for: { type: "Priority", data: { player: 0 } },
          }),
        });
      });

      expect(document.querySelector("[data-pending-cast-return='11']")).not.toBeNull();
      act(() => vi.advanceTimersByTime(BOARD_CAST_MS));
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
    } finally {
      rect.mockRestore();
      handCard.remove();
    }
  });

  it("releases every overlapping cancel return's veil", () => {
    vi.useFakeTimers();
    const home = box(600, 700, 80, 112);
    const rect = stubBoxes(home);
    const firstHome = appendHome("data-hand-card", 11);
    const secondHome = appendHome("data-hand-card", 12);
    try {
      const first = buildGameObject({ id: 11, zone: "Hand", name: "Bolt", owner: 0 });
      const second = buildGameObject({ id: 12, zone: "Hand", name: "Shock", owner: 0 });
      const both = buildObjectMap(first, second);

      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: both,
            pending_cast: buildPendingCast({ object_id: 11 }),
          }),
        });
      });
      render(<PendingCastHoldCard />);

      // Cancel the first cast; its return starts.
      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: both }) });
      });
      expect(document.querySelector("[data-pending-cast-return='11']")).not.toBeNull();

      // Start and cancel a second before the first return lands. Both returns
      // must keep running: replacing the first would clear its only timer and
      // leave its card veiled forever.
      act(() => {
        useGameStore.setState({
          gameState: buildGameState({
            objects: both,
            pending_cast: buildPendingCast({ object_id: 12 }),
          }),
        });
      });
      expect(document.querySelector("[data-pending-cast-hold='12']")).not.toBeNull();
      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: both }) });
      });

      expect(document.querySelector("[data-pending-cast-return='11']")).not.toBeNull();
      expect(document.querySelector("[data-pending-cast-return='12']")).not.toBeNull();

      act(() => vi.advanceTimersByTime(BOARD_CAST_MS));

      expect(document.querySelector("[data-pending-cast-return='11']")).toBeNull();
      expect(document.querySelector("[data-pending-cast-return='12']")).toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(12)).toBe(false);
      expect(useAnimationStore.getState().holdVeiledObjectIds.size).toBe(0);
    } finally {
      rect.mockRestore();
      firstHome.remove();
      secondHome.remove();
    }
  });

  it("returns the card instantly at animation speed 0", () => {
    vi.useFakeTimers();
    const rect = stubBoxes(box(600, 700, 80, 112));
    const handCard = appendHome("data-hand-card", 11);
    try {
      const card = buildGameObject({ id: 11, zone: "Hand", name: "Lightning Bolt", owner: 0 });
      act(() => {
        useGameStore.setState({
          gameMode: "local",
          gameState: buildGameState({
            objects: buildObjectMap(card),
            pending_cast: buildPendingCast({ object_id: 11 }),
          }),
        });
      });
      render(<PendingCastHoldCard />);
      act(() => usePreferencesStore.setState({ animationSpeedMultiplier: 0 }));

      act(() => {
        useGameStore.setState({ gameState: buildGameState({ objects: buildObjectMap(card) }) });
      });

      expect(document.querySelector("[data-pending-cast-hold]")).toBeNull();
      expect(document.querySelector("[data-pending-cast-return]")).toBeNull();
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(11)).toBe(false);
    } finally {
      rect.mockRestore();
      handCard.remove();
    }
  });
});
