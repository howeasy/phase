import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject } from "../../../adapter/types.ts";
import { abandonPendingDispatches } from "../../../game/dispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { AnimationOverlay } from "../AnimationOverlay.tsx";

interface RecordedArc {
  mode: string;
  onComplete: () => void;
}

const recorded = vi.hoisted(() => ({ arcs: [] as RecordedArc[] }));

vi.mock("../CastArcAnimation.tsx", () => ({
  CastArcAnimation: (props: RecordedArc) => {
    recorded.arcs.push(props);
    return null;
  },
}));

vi.mock("../ParticleCanvas.tsx", async () => {
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const CAST = 60;

function card(zone: GameObject["zone"]): GameObject {
  return buildGameObject({
    id: CAST,
    owner: 0,
    zone,
    name: "Lightning Bolt",
    display_visible_to_viewer: true,
  });
}

function seed(): void {
  const players = buildPlayers([0, 1]);
  const pre = buildGameState({ objects: buildObjectMap(card("Hand")), players });
  const post = buildGameState({ objects: buildObjectMap(card("Stack")), players });
  act(() => {
    useGameStore.setState({ gameState: pre, lastCommittedSeq: 0 });
    useAnimationStore.getState().setAnimationNewState(post);
    useAnimationStore.getState().enqueueSteps(
      [
        {
          effects: [
            {
              event: {
                type: "SpellCast" as const,
                data: { card_id: CAST, controller: 0, object_id: CAST },
              },
              duration: 500,
            },
          ],
          duration: 500,
        },
      ],
      1,
    );
  });
}

function seedResolution(from: GameObject["zone"], to: GameObject["zone"]): void {
  const players = buildPlayers([0, 1]);
  const pre = buildGameState({ objects: buildObjectMap(card(from)), players, stack: [] });
  const post = buildGameState({ objects: buildObjectMap(card(to)), players });
  act(() => {
    useGameStore.setState({ gameState: pre, lastCommittedSeq: 0 });
    useAnimationStore.getState().setAnimationNewState(post);
    useAnimationStore.getState().enqueueSteps(
      [
        {
          effects: [
            {
              event: {
                type: "ZoneChanged" as const,
                data: { object_id: CAST, from, to },
              },
              duration: 400,
            },
          ],
          duration: 400,
        },
      ],
      1,
    );
  });
}

function veiled(): boolean {
  return useAnimationStore.getState().flightVeiledObjectIds.has(CAST);
}

function latestArc(): RecordedArc {
  return recorded.arcs[recorded.arcs.length - 1];
}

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
  recorded.arcs.length = 0;
  useAnimationStore.setState({
    abandonedSnapshotSeq: 0,
    presentationSnapshotSeq: 0,
    flightVeiledObjectIds: new Set<number>(),
    holdVeiledObjectIds: new Set<number>(),
  });
  usePreferencesStore.setState({
    vfxQuality: "full",
    cardAnimationStyle: "classic",
    animationSpeedMultiplier: 1,
  });
  const node = document.createElement("div");
  node.setAttribute("data-object-id", String(CAST));
  node.getBoundingClientRect = () =>
    ({ x: 100, y: 100, width: 80, height: 112, top: 100, left: 100, right: 180, bottom: 212 }) as DOMRect;
  document.body.appendChild(node);
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  abandonPendingDispatches();
  useAnimationStore.getState().clearQueue();
  useGameStore.getState().reset();
  vi.clearAllMocks();
});

describe("AnimationOverlay Classic cast arc", () => {
  it("holds the arc's veil until the destination stack entry mounts", async () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(recorded.arcs.length).toBeGreaterThan(0);
    expect(veiled()).toBe(true);

    // The mock-up's 260 ms arc ends long before a 500 ms step; the card must
    // not reappear in its origin zone while the commit is still outstanding.
    act(() => latestArc().onComplete());
    expect(veiled()).toBe(true);

    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    // The commit update has introduced the entry, but it has not mounted yet:
    // releasing inside that update would replay its entrance.
    expect(veiled()).toBe(true);

    const entry = document.createElement("div");
    entry.setAttribute("data-stack-entry", String(CAST));
    document.body.appendChild(entry);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 32));
    });

    expect(veiled()).toBe(false);
  });

  it("releases at once when the commit and the destination have landed", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    const entry = document.createElement("div");
    entry.setAttribute("data-stack-entry", String(CAST));
    document.body.appendChild(entry);
    act(() => latestArc().onComplete());

    expect(veiled()).toBe(false);
  });

  it("releases a held veil on teardown", () => {
    seed();
    const view = render(<AnimationOverlay containerRef={containerRef} />);

    act(() => latestArc().onComplete());
    expect(veiled()).toBe(true);

    view.unmount();
    expect(veiled()).toBe(false);
  });

  it("holds a resolving spell's fade veil until the commit too", () => {
    seedResolution("Stack", "Graveyard");
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(latestArc().mode).toBe("resolve-spell");
    expect(veiled()).toBe(true);

    act(() => latestArc().onComplete());
    expect(veiled()).toBe(true);

    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    expect(veiled()).toBe(false);
  });

  it("releases a held veil when the snapshot is abandoned", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    act(() => latestArc().onComplete());
    expect(veiled()).toBe(true);

    act(() => useAnimationStore.getState().abandonPendingSnapshotCommits());
    expect(veiled()).toBe(false);
  });
});
