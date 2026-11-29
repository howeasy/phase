import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject } from "../../../adapter/types.ts";
import { abandonPendingDispatches } from "../../../game/dispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import type { ActiveCardTurn } from "../../../animation/presenters/types.ts";
import { AnimationOverlay } from "../AnimationOverlay.tsx";

interface RecordedTurn {
  turn: ActiveCardTurn;
  onComplete: () => void;
}

const recorded = vi.hoisted(() => ({ turns: [] as RecordedTurn[] }));

vi.mock("../CardTurnAnimation.tsx", () => ({
  CardTurnAnimation: (props: RecordedTurn) => {
    recorded.turns.push(props);
    return <div data-card-turn={props.turn.id} />;
  },
}));

vi.mock("../ParticleCanvas.tsx", async () => {
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const PERMANENT = 70;

function permanent(): GameObject {
  return buildGameObject({
    id: PERMANENT,
    owner: 0,
    zone: "Battlefield",
    name: "Werewolf",
    display_visible_to_viewer: true,
  });
}

function seed(): void {
  const pre = buildGameState({ objects: buildObjectMap(permanent()) });
  const post = buildGameState({ objects: buildObjectMap(permanent()) });
  const node = document.createElement("div");
  node.setAttribute("data-object-id", String(PERMANENT));
  node.getBoundingClientRect = () => new DOMRect(100, 100, 63, 88);
  document.body.appendChild(node);

  act(() => {
    useAnimationStore.getState().clearQueue();
    useAnimationStore.setState({ abandonedSnapshotSeq: 0, presentationSnapshotSeq: 0 });
    useGameStore.setState({ gameState: pre, lastCommittedSeq: 0 });
    useAnimationStore.getState().setAnimationNewState(post);
    useAnimationStore.getState().enqueueSteps(
      [
        {
          effects: [
            {
              event: { type: "Transformed" as const, data: { object_id: PERMANENT } },
              duration: 260,
            },
          ],
          duration: 260,
        },
      ],
      1,
    );
  });
}

const veiled = () => useAnimationStore.getState().flightVeiledObjectIds.has(PERMANENT);
const turns = () => document.querySelectorAll("[data-card-turn]").length;
const latest = () => recorded.turns[recorded.turns.length - 1];

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  recorded.turns.length = 0;
  useAnimationStore.setState({
    abandonedSnapshotSeq: 0,
    presentationSnapshotSeq: 0,
    flightVeiledObjectIds: new Set<number>(),
  });
  usePreferencesStore.setState({
    vfxQuality: "full",
    cardAnimationStyle: "classic",
    animationSpeedMultiplier: 1,
  });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  abandonPendingDispatches();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  vi.clearAllMocks();
});

describe("AnimationOverlay permanent turns", () => {
  it("veils the real permanent through the turn and until the commit", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(veiled()).toBe(true);
    expect(turns()).toBe(1);

    act(() => latest().onComplete());
    // The 260 ms turn is over, but the board still shows the old face until
    // the step commits: neither the overlay nor the real card may reveal it.
    expect(veiled()).toBe(true);
    expect(turns()).toBe(1);

    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    expect(veiled()).toBe(false);
    expect(turns()).toBe(0);
  });

  it("releases the veil and the overlay when the dispatch is abandoned", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    act(() => latest().onComplete());
    act(() => abandonPendingDispatches());

    expect(veiled()).toBe(false);
    expect(turns()).toBe(0);
  });

  it("releases the veil and the overlay on a session change", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    act(() => latest().onComplete());
    act(() => {
      useGameStore.setState({
        gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
      });
    });

    expect(veiled()).toBe(false);
    expect(turns()).toBe(0);
  });

  it("releases a turn's veil on unmount", () => {
    seed();
    const view = render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled()).toBe(true);

    view.unmount();

    expect(veiled()).toBe(false);
  });
});
