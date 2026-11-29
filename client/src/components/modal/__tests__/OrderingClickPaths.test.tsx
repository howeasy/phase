import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject, WaitingFor } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject } from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildPlayer,
} from "../../../test/factories/gameStateFactory.ts";
import { CardChoiceModal } from "../CardChoiceModal.tsx";

const dispatchMock = vi.fn();

vi.mock("../../../hooks/useGameDispatch.ts", () => ({
  useGameDispatch: () => dispatchMock,
}));

/**
 * The last `onReorder` callback `Reorder.Group` was rendered with.
 *
 * A real framer-motion drag has no jsdom equivalent, so the drag seam is
 * exercised at its contract: `Reorder.Group` hands the handler a whole
 * candidate permutation (`DigRestSplitModalDrag.test.tsx` uses the same
 * technique). The click path must submit exactly what that drag submits.
 */
let latestOnReorder: ((next: number[]) => void) | null = null;

/** Preferred-reduced-motion and animation-speed reads happen at render time. */
const motionPreference = { reduced: false };

vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("framer-motion")>();
  const Group = ({
    onReorder,
    children,
    className,
  }: {
    values: number[];
    onReorder: (next: number[]) => void;
    children: ReactNode;
  } & ComponentProps<"div">) => {
    latestOnReorder = onReorder;
    return <div className={className}>{children}</div>;
  };
  const Item = ({ children, className, onKeyDown }: ComponentProps<"div">) => (
    <div className={className} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
  return {
    ...actual,
    useReducedMotion: () => motionPreference.reduced,
    Reorder: { Group, Item },
  };
});

function makeObject(id: number, name: string): GameObject {
  return buildGameObject({
    id,
    card_id: id,
    zone: "Library",
    name,
    card_types: { supertypes: [], core_types: ["Instant"], subtypes: [] },
    mana_cost: { type: "Cost", shards: [], generic: 1 },
    timestamp: id,
  });
}

const OBJECTS: Record<string, GameObject> = {
  10: makeObject(10, "Lightning Bolt"),
  11: makeObject(11, "Counterspell"),
  12: makeObject(12, "Cosmo"),
};

function mount(waitingFor: WaitingFor) {
  useGameStore.setState({
    gameMode: "online",
    gameState: buildGameState({
      players: [buildPlayer({ id: 0, library: [10, 11, 12] }), buildPlayer({ id: 1 })],
      objects: OBJECTS,
      waiting_for: waitingFor,
      next_object_id: 100,
    }),
    waitingFor,
  });
  render(<CardChoiceModal />);
}

/** The permutation the modal dispatched on Confirm. */
function confirmOrder(): number[] {
  fireEvent.click(screen.getByRole("button", { name: /Done|Confirm/i }));
  const calls = dispatchMock.mock.calls;
  const call = calls[calls.length - 1]?.[0];
  expect(call?.type).toBe("SelectCards");
  return call.data.cards as number[];
}

function drag(next: number[]) {
  act(() => {
    if (!latestOnReorder) throw new Error("Reorder.Group has no onReorder");
    latestOnReorder(next);
  });
}

const SCRY: WaitingFor = {
  type: "ScryChoice",
  data: { player: 0, cards: [10, 11] },
};

describe("ordering modals click path", () => {
  beforeEach(() => {
    dispatchMock.mockClear();
    latestOnReorder = null;
    useMultiplayerStore.setState({ activePlayerId: 0 });
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  });

  afterEach(() => {
    motionPreference.reduced = false;
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
    cleanup();
  });

  // Scry/Surveil/Planar all render the shared `ReorderableTopChoice`, whose
  // only reorder path used to be the drag.
  it("Scry moves a card with the buttons and submits the same order a drag does", () => {
    mount(SCRY);

    fireEvent.click(screen.getByRole("button", { name: "Move Counterspell earlier" }));
    expect(confirmOrder()).toEqual([11, 10]);

    dispatchMock.mockClear();
    latestOnReorder = null;
    cleanup();
    mount(SCRY);

    drag([11, 10]);
    expect(confirmOrder()).toEqual([11, 10]);
  });

  it("arrow keys move the focused card", () => {
    mount(SCRY);

    fireEvent.keyDown(screen.getByRole("button", { name: "Move Lightning Bolt later" }), {
      key: "ArrowRight",
    });
    expect(confirmOrder()).toEqual([11, 10]);
  });

  it("Surveil moves a card with the buttons", () => {
    mount({ type: "SurveilChoice", data: { player: 0, cards: [10, 11, 12] } });

    fireEvent.click(screen.getByRole("button", { name: "Move Lightning Bolt later" }));
    expect(confirmOrder()).toEqual([11, 10, 12]);
  });

  it("Planar moves a card with the buttons and keeps the exact top count", () => {
    mount({
      type: "ArrangePlanarDeckTopChoice",
      data: { player: 0, cards: [10, 11, 12], keep_on_top: 2 },
    });

    // Put Lightning Bolt on the bottom so Confirm's exact-count check can pass:
    // each card's toggle is labelled with where the card currently goes.
    fireEvent.click(screen.getAllByRole("button", { name: "Top" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Move Cosmo earlier" }));
    expect(confirmOrder()).toEqual([12, 11]);
  });

  it("ripple-bottom order moves a card with the buttons", () => {
    mount({
      type: "RippleBottomOrder",
      data: { player: 0, source_id: 99, cards: [10, 11] },
    });

    fireEvent.click(screen.getByRole("button", { name: "Move Counterspell earlier" }));
    expect(confirmOrder()).toEqual([11, 10]);
  });

  it("keeps the buttons with reduced motion and zero animation speed", () => {
    motionPreference.reduced = true;
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    mount(SCRY);

    const moveEarlier = screen.getByRole("button", { name: "Move Counterspell earlier" });
    expect(moveEarlier).toBeInTheDocument();
    fireEvent.click(moveEarlier);
    expect(confirmOrder()).toEqual([11, 10]);
  });
});
