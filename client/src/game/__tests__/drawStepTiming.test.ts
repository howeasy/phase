import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EngineSnapshot, GameEvent } from "../../adapter/types";
import { nextSnapshotSeq } from "../../adapter/types";
import {
  abandonPendingDispatches,
  processRemoteUpdate,
  resolvedCardDrawPresentation,
} from "../dispatch";
import { useAnimationStore } from "../../stores/animationStore";
import { useGameStore } from "../../stores/gameStore";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { buildGameState, buildLegalActionsResult } from "../../test/factories/gameStateFactory";
import { resetStackThroughput } from "../../utils/stackThroughput";
import {
  CARD_DRAW_FADE_MS,
  CARD_DRAW_FLIGHT_MS,
  EVENT_DURATIONS,
} from "../../animation/types";

const DRAWN = 50;

function snapshot(): EngineSnapshot {
  return {
    state: buildGameState(),
    legalResult: buildLegalActionsResult(),
    seq: nextSnapshotSeq(),
  };
}

function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

function drawEvents(): GameEvent[] {
  return [
    { type: "CardDrawn", data: { player_id: 0, object_id: DRAWN, nth_in_turn: 1, nth_in_step: 1 } },
    { type: "ZoneChanged", data: { object_id: DRAWN, from: "Library", to: "Hand" } },
  ];
}

/** Run one remote update, capture the step duration the presentation was
 *  handed, then abandon it so its play() promise settles inside the test. */
async function presentedDraw(): Promise<number | undefined> {
  let update!: Promise<void>;
  await act(async () => {
    update = processRemoteUpdate(snapshot(), drawEvents(), []);
    await vi.advanceTimersByTimeAsync(0);
  });
  const duration = useAnimationStore.getState().activeStep?.duration;
  await act(async () => {
    abandonPendingDispatches();
    await vi.advanceTimersByTimeAsync(0);
  });
  await update;
  return duration;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetStackThroughput();
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useGameStore.setState({ gameState: buildGameState() });
  useAnimationStore.getState().clearQueue();
  useAnimationStore.getState().setCardVfxReady(false);
});

afterEach(() => {
  abandonPendingDispatches();
  useAnimationStore.getState().setCardVfxReady(false);
  useAnimationStore.getState().clearQueue();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a drawn card's step follows the resolved presentation", () => {
  it("keeps the New style's today timing while its layer presents the flight", () => {
    useAnimationStore.getState().setCardVfxReady(true);
    expect(resolvedCardDrawPresentation()).toBe("new");

    return expect(presentedDraw()).resolves.toBe(EVENT_DURATIONS.ZoneChanged);
  });

  it("covers the Classic flight when the New style's layer does not present", () => {
    stubReducedMotion(false);
    expect(resolvedCardDrawPresentation()).toBe("flight");

    return expect(presentedDraw()).resolves.toBe(CARD_DRAW_FLIGHT_MS);
  });

  it("covers only reduced motion's fade", () => {
    stubReducedMotion(true);
    expect(resolvedCardDrawPresentation()).toBe("fade");

    return expect(presentedDraw()).resolves.toBe(CARD_DRAW_FADE_MS);
  });
});
