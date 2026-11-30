import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode, RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameObject } from "../../../adapter/types.ts";
import { abandonPendingDispatches } from "../../../game/dispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildStackEntry } from "../../../test/factories/gameStateFactory.ts";
import type { ActiveAllTargetsFizzle } from "../../../animation/presenters/types.ts";
import { AnimationOverlay } from "../AnimationOverlay.tsx";
import { StackDisplay } from "../../stack/StackDisplay.tsx";

interface RecordedFizzle {
  fizzle: ActiveAllTargetsFizzle;
  onStart: () => void;
  onComplete: () => void;
}

const recorded = vi.hoisted(() => ({ fizzles: [] as RecordedFizzle[] }));

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "/test-card.png", isLoading: false }),
}));
vi.mock("../../flexlayout/DraggableWidget.tsx", () => ({
  DraggableWidget: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

// Drive real AnimatePresence exits on the same clock as the veil's surface poll.
const frames = vi.hoisted(() => {
  const scheduled = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextId++;
    scheduled.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => { scheduled.delete(id); };
  Reflect.deleteProperty(Element.prototype, "animate");
  return {
    paint(timestamp: number) {
      const due = [...scheduled.values()];
      scheduled.clear();
      for (const callback of due) callback(timestamp);
    },
  };
});

// `vi.mock` factories are hoisted above this file's imports, so React is only
// reachable through a dynamic import here; the start callback must run as an
// effect, not during render.
vi.mock("../AllTargetsFizzleAnimation.tsx", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    AllTargetsFizzleAnimation: (props: RecordedFizzle) => {
      recorded.fizzles.push(props);
      const started = useRef(false);
      useEffect(() => {
        if (started.current) return;
        started.current = true;
        props.onStart();
      }, [props]);
      return <div data-all-targets-fizzle={props.fizzle.id} />;
    },
  };
});

vi.mock("../ParticleCanvas.tsx", async () => {
  const { forwardRef } = await import("react");
  return { ParticleCanvas: forwardRef(() => null) };
});

const containerRef = { current: null } as RefObject<HTMLDivElement | null>;
const SPELL = 80;

function spell(zone: GameObject["zone"]): GameObject {
  return buildGameObject({
    id: SPELL,
    owner: 0,
    zone,
    name: "Doom Blade",
    display_visible_to_viewer: true,
  });
}

function seed(): void {
  const entry = buildStackEntry({ id: SPELL, source_id: SPELL, controller: 0 });
  const pre = buildGameState({
    objects: buildObjectMap(spell("Stack")),
    stack: [entry],
  });
  const post = buildGameState({ objects: buildObjectMap(spell("Graveyard")), stack: [] });
  const node = document.createElement("div");
  node.setAttribute("data-object-id", String(SPELL));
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
              event: {
                type: "StackResolved" as const,
                data: { object_id: SPELL, outcome: "AllTargetsIllegal" as const },
              },
              duration: 380,
              fizzleDestination: "Graveyard" as const,
            },
          ],
          duration: 380,
        },
      ],
      1,
    );
  });
}

const veiled = () => useAnimationStore.getState().flightVeiledObjectIds.has(SPELL);
const fizzles = () => document.querySelectorAll("[data-all-targets-fizzle]").length;
const latest = () => recorded.fizzles[recorded.fizzles.length - 1];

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
  recorded.fizzles.length = 0;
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

describe("AnimationOverlay all-targets fizzles", () => {
  it("holds the card and its arcs until the batch commits", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    expect(veiled()).toBe(true);
    expect(fizzles()).toBe(1);

    act(() => latest().onComplete());
    // The shake and drop are over, but the stack still carries the entry
    // until the commit: the card and its faded arcs must not return.
    expect(veiled()).toBe(true);
    expect(fizzles()).toBe(1);

    act(() => useGameStore.setState({ lastCommittedSeq: 1 }));
    expect(veiled()).toBe(false);
    expect(fizzles()).toBe(0);
  });

  it("keeps the real StackDisplay entry hidden through its committed removal", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      seed();
      render(<>
        <AnimationOverlay containerRef={containerRef} />
        <StackDisplay effectiveMultiplayerBoardLayout="focused" />
      </>);
      const entry = document.querySelector<HTMLElement>(`[data-stack-entry="${SPELL}"]`)!;
      expect(entry).toHaveStyle({ visibility: "hidden" });
      act(() => latest().onComplete());

      act(() => useGameStore.setState({
        gameState: buildGameState({ objects: buildObjectMap(spell("Graveyard")), stack: [] }),
        lastCommittedSeq: 1,
      }));
      // AnimatePresence retains the real last card while the panel exits.
      expect(entry).toBeInTheDocument();
      expect(entry).toHaveStyle({ visibility: "hidden" });
      expect(veiled()).toBe(true);

      for (let elapsed = 0; elapsed < 2000; elapsed += 16) {
        await act(async () => {
          vi.advanceTimersByTime(16);
          frames.paint(performance.now());
        });
        if (entry.isConnected) expect(entry).toHaveStyle({ visibility: "hidden" });
      }
      expect(entry).not.toBeInTheDocument();
      expect(veiled()).toBe(false);
      expect(fizzles()).toBe(0);
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("releases the card and the overlay when the dispatch is abandoned", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    act(() => latest().onComplete());
    act(() => abandonPendingDispatches());

    expect(veiled()).toBe(false);
    expect(fizzles()).toBe(0);
  });

  it("releases the card and the overlay on a session change", () => {
    seed();
    render(<AnimationOverlay containerRef={containerRef} />);

    act(() => latest().onComplete());
    act(() => {
      useGameStore.setState({
        gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
      });
    });

    expect(veiled()).toBe(false);
    expect(fizzles()).toBe(0);
  });

  it("releases a playing fizzle's veil on unmount", () => {
    seed();
    const view = render(<AnimationOverlay containerRef={containerRef} />);
    expect(veiled()).toBe(true);

    view.unmount();

    expect(veiled()).toBe(false);
  });
});
