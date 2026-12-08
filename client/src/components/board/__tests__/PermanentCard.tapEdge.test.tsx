import { act, cleanup, render } from "@testing-library/react";
import type * as Motion from "framer-motion";
import type { HTMLAttributes } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildObjectMap, gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { PermanentCard } from "../PermanentCard.tsx";
import { PERMANENT_SPRING } from "../tapGeometry.ts";

interface MotionSpec {
  animate?: Record<string, unknown>;
  transition?: Record<string, unknown>;
}
const drawn = vi.hoisted(() => ({ reduced: false, card: {} as MotionSpec, flash: {} as MotionSpec }));
vi.mock("framer-motion", async (importOriginal) => {
  const actual = await importOriginal<typeof Motion>();
  // vi.mock runs before static React bindings have initialized.
  const React = await import("react");
  const Div = React.forwardRef<HTMLDivElement, Record<string, unknown>>((props, ref) => {
    const spec = { animate: props.animate, transition: props.transition } as MotionSpec;
    if (props["data-permanent-card"] === 7) drawn.card = spec;
    if (props["data-tap-flash"] !== undefined) drawn.flash = spec;
    const rest = { ...props };
    for (const key of ["animate", "transition", "initial", "exit", "layoutId", "whileHover", "whileTap"]) delete rest[key];
    return <div {...rest as HTMLAttributes<HTMLDivElement>} ref={ref} />;
  });
  return {
    ...actual,
    motion: new Proxy(actual.motion, {
      get: (target, property, receiver) => property === "div" ? Div : Reflect.get(target, property, receiver),
    }),
    useReducedMotion: () => drawn.reduced,
  };
});
vi.mock("../../card/CardImage.tsx", () => ({ CardImage: () => <div /> }));

// Island: "({T}: Add {U}.)". Only the engine-published tapped state changes.
function seed(tapped: boolean, incarnation = 1) {
  const island = gameObjectFactory.land().onBattlefield().withId(7).named("Island")
    .params({ tapped, incarnation, card_types: { supertypes: ["Basic"], subtypes: ["Island"] } }).build();
  const gameState = buildGameState({ objects: buildObjectMap(island), battlefield: [7] });
  useGameStore.setState({ gameState, waitingFor: gameState.waiting_for });
}

beforeEach(() => {
  vi.useFakeTimers();
  drawn.reduced = false;
  drawn.card = {};
  drawn.flash = {};
  useGameStore.getState().reset();
  usePreferencesStore.setState({
    battlefieldCardDisplay: "full_card", tapRotation: "classic", animationSpeedMultiplier: 1,
    pacingMultipliers: { effects: 1, combat: 1, banners: 1 },
  });
  useUiStore.setState({
    selectedObjectId: null, hoveredObjectId: null, inspectedObjectId: null,
    combatMode: null, selectedAttackers: [], pendingAbilityChoice: null,
  });
  seed(false);
});
afterEach(() => {
  cleanup();
  useGameStore.getState().reset();
  usePreferencesStore.setState(usePreferencesStore.getInitialState());
  vi.useRealTimers();
});

describe("PermanentCard tap edges", () => {
  it.each(["classic", "mtga"] as const)("turns and flashes on tap and untap without changing the %s resting angle", (tapRotation) => {
    usePreferencesStore.setState({ tapRotation });
    const angle = tapRotation === "classic" ? 90 : 17;
    const { container } = render(<PermanentCard objectId={7} />);
    expect(container.querySelector("[data-tap-flash]")).toBeNull();

    act(() => seed(true));
    expect(drawn.card.animate?.rotate).toEqual([null, angle + 5, angle]);
    expect(drawn.card.transition?.rotate).toMatchObject({ duration: 0.22, times: [0, 0.7, 1] });
    expect(container.querySelector("[data-tap-flash]")).not.toBeNull();
    expect(drawn.flash.transition).toMatchObject({ duration: 0.3 });
    expect(drawn.flash.animate).toEqual({ opacity: 0 });

    act(() => vi.advanceTimersByTime(300));
    expect(container.querySelector("[data-tap-flash]")).toBeNull();
    expect(drawn.card.animate?.rotate).toBe(angle);
    act(() => seed(false));
    expect(drawn.card.animate?.rotate).toEqual([null, -5, 0]);
    expect(container.querySelector("[data-tap-flash]")).not.toBeNull();
  });

  it("does not animate a card mounted already tapped", () => {
    seed(true);
    const { container } = render(<PermanentCard objectId={7} />);
    expect(drawn.card.animate?.rotate).toBe(90);
    expect(container.querySelector("[data-tap-flash]")).toBeNull();
  });

  it("scales the turn and flash with effects pacing", () => {
    usePreferencesStore.setState({ animationSpeedMultiplier: 0.5, pacingMultipliers: { effects: 0.5, combat: 1, banners: 1 } });
    render(<PermanentCard objectId={7} />);
    act(() => seed(true));
    expect(drawn.card.transition?.rotate).toMatchObject({ duration: 0.055 });
    expect(drawn.flash.transition).toMatchObject({ duration: 0.075 });
  });

  it.each(["reduced motion", "global instant", "effects instant"])("keeps main's spring without an edge flash for %s", (mode) => {
    if (mode === "reduced motion") drawn.reduced = true;
    if (mode === "global instant") usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    if (mode === "effects instant") usePreferencesStore.setState({ pacingMultipliers: { effects: 0, combat: 1, banners: 1 } });
    const { container } = render(<PermanentCard objectId={7} />);
    act(() => seed(true));
    expect(drawn.card.animate?.rotate).toBe(90);
    expect(drawn.card.transition?.rotate).toEqual(PERMANENT_SPRING);
    expect(container.querySelector("[data-tap-flash]")).toBeNull();
  });

  it.each(["session", "rewind", "incarnation"])("does not mistake a changed %s for a tap", (boundary) => {
    const { container } = render(<PermanentCard objectId={7} />);
    act(() => {
      if (boundary === "session") useGameStore.setState((s) => ({ gameSessionGeneration: s.gameSessionGeneration + 1 }));
      if (boundary === "rewind") useGameStore.setState((s) => ({ rewindCount: s.rewindCount + 1 }));
      seed(true, boundary === "incarnation" ? 2 : 1);
    });
    expect(drawn.card.animate?.rotate).toBe(90);
    expect(container.querySelector("[data-tap-flash]")).toBeNull();
  });
});
