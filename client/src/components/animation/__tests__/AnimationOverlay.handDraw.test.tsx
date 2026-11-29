import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameState } from "../../../adapter/types.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { AnimationOverlay } from "../AnimationOverlay.tsx";

interface RecordedDraw {
  from: { x: number; y: number };
  to: { x: number; y: number; width: number; height: number };
  showBack: boolean;
  timeScale: number;
  delayMs: number;
  reduceMotion: boolean;
  onComplete: () => void;
}

const recorded = vi.hoisted(() => ({ draws: [] as RecordedDraw[] }));

vi.mock("../HandDrawAnimation.tsx", () => ({
  HandDrawAnimation: (props: RecordedDraw) => {
    recorded.draws.push(props);
    return null;
  },
}));

vi.mock("../ParticleCanvas.tsx", async () => {
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const DRAWN = 50;

function rectNode(attr: string, value: number | string, x: number, y: number): void {
  const el = document.createElement("div");
  el.setAttribute(attr, String(value));
  el.getBoundingClientRect = () =>
    ({ x, y, width: 80, height: 112, top: y, left: x, right: x + 80, bottom: y + 112 }) as DOMRect;
  document.body.appendChild(el);
}

function seed(
  owner: number,
  visible: boolean,
  draws = 1,
  overrides: Partial<GameState> = {},
): void {
  const card = buildGameObject({
    id: DRAWN,
    owner,
    zone: "Hand",
    display_visible_to_viewer: visible,
  });
  const inLibrary = buildGameObject({ id: DRAWN, owner, zone: "Library" });
  const players = buildPlayers([0, 1]);
  const pre = buildGameState({ objects: buildObjectMap(inLibrary), players, ...overrides });
  const post = buildGameState({ objects: buildObjectMap(card), players, ...overrides });
  act(() => {
    useGameStore.setState({ gameState: pre, lastCommittedSeq: 0 });
    useAnimationStore.getState().setAnimationNewState(post);
    useAnimationStore.getState().enqueueSteps(
      [
        {
          effects: Array.from({ length: draws }, () => ({
            event: {
              type: "ZoneChanged" as const,
              data: { object_id: DRAWN, from: "Library" as const, to: "Hand" as const },
            },
            duration: 450,
          })),
          duration: 450,
        },
      ],
      1,
    );
  });
}

beforeEach(() => {
  recorded.draws.length = 0;
  usePreferencesStore.setState({
    vfxQuality: "full",
    cardAnimationStyle: "classic",
    animationSpeedMultiplier: 1,
  });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  vi.clearAllMocks();
});

describe("AnimationOverlay Classic hand draw", () => {
  it("flies a local draw from the library pile to the hand slot and veils it", () => {
    rectNode("data-library-pile", 0, 10, 20);
    rectNode("data-player-hud", 0, 500, 600);
    seed(0, true);

    render(<AnimationOverlay containerRef={containerRef} />);

    expect(recorded.draws).toHaveLength(1);
    expect(recorded.draws[0].from).toEqual({ x: 50, y: 76 });
    // No laid-out hand in this tree: the presenter targets the owner's HUD.
    expect(recorded.draws[0].to).toEqual({ x: 500, y: 600, width: 80, height: 112 });
    expect(recorded.draws[0].showBack).toBe(false);
    expect(recorded.draws[0].delayMs).toBe(0);
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(DRAWN)).toBe(true);
  });

  it("stages several draws 120 ms apart", () => {
    rectNode("data-library-pile", 0, 10, 20);
    rectNode("data-player-hud", 0, 500, 600);
    seed(0, true, 3);

    render(<AnimationOverlay containerRef={containerRef} />);

    expect(recorded.draws.map((draw) => draw.delayMs)).toEqual([0, 120, 240]);
  });

  it("shows another seat's draw face down", () => {
    rectNode("data-library-pile", 1, 10, 20);
    rectNode("data-player-hud", 1, 500, 600);
    seed(1, false);

    render(<AnimationOverlay containerRef={containerRef} />);

    expect(recorded.draws[0].showBack).toBe(true);
  });

  it("shows a revealed opponent draw face up, following the engine's visibility", () => {
    rectNode("data-library-pile", 1, 10, 20);
    rectNode("data-player-hud", 1, 500, 600);
    // The engine grants this viewer visibility (e.g. a Show AI Hand reveal);
    // the draw's face follows that, not which seat this client plays.
    seed(1, true);

    render(<AnimationOverlay containerRef={containerRef} />);

    expect(recorded.draws[0].showBack).toBe(false);
  });

  it("shows the displayed seat's draw face up under turn control", () => {
    rectNode("data-library-pile", 1, 10, 20);
    rectNode("data-player-hud", 1, 500, 600);
    // Seat 0 owns this client and pilots seat 1's turn (CR 723.1), so the board
    // displays seat 1's hand; its visible draw is the viewer's own draw.
    seed(1, true, 1, { active_player: 1, turn_decision_controller: 0 });

    render(<AnimationOverlay containerRef={containerRef} />);

    expect(recorded.draws[0].showBack).toBe(false);
  });

  it("releases the veil once the committed hand card mounts", async () => {
    rectNode("data-library-pile", 0, 10, 20);
    rectNode("data-player-hud", 0, 500, 600);
    seed(0, true);
    render(<AnimationOverlay containerRef={containerRef} />);

    const home = document.createElement("div");
    home.setAttribute("data-hand-card", "");
    home.setAttribute("data-object-id", String(DRAWN));
    document.body.appendChild(home);
    act(() => {
      useGameStore.setState({ lastCommittedSeq: 1 });
      recorded.draws[0].onComplete();
    });

    await waitFor(() => {
      expect(useAnimationStore.getState().flightVeiledObjectIds.has(DRAWN)).toBe(false);
    });
  });
});
