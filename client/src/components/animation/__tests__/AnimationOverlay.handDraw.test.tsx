import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  EngineSnapshot,
  GameAction,
  GameEvent,
  GameObject,
  GameState,
  ObjectAction,
} from "../../../adapter/types.ts";
import { nextSnapshotSeq } from "../../../adapter/types.ts";
import { CARD_DRAW_FLIGHT_MS, CARD_DRAW_FLIGHT_STAGGER_MS } from "../../../animation/types.ts";
import { abandonPendingDispatches, dispatchAction, processRemoteUpdate } from "../../../game/dispatch.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildEngineAdapterMock } from "../../../test/factories/engineAdapterFactory.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildLegalActionsResult,
  buildPlayers,
} from "../../../test/factories/gameStateFactory.ts";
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
  abandonPendingDispatches();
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

  it("uses the visible library rather than the life plate when an opponent's hand is unmounted", () => {
    rectNode("data-library-pile", 3, 10, 20);
    rectNode("data-player-hud", 3, 500, 600);
    seed(3, false, 1, { players: buildPlayers([0, 1, 2, 3]) });
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(recorded.draws).toHaveLength(1);
    expect(recorded.draws[0].to).toEqual({
      x: 10, y: 20, width: 80, height: 112, angleDeg: 0, facingDeg: 180,
    });
    expect(recorded.draws[0].showBack).toBe(true);
  });

  it("shows an unfocused seat's draw beside its plate, never over life", () => {
    rectNode("data-player-hud", 1, 500, 600);
    seed(1, false);
    render(<AnimationOverlay containerRef={containerRef} />);
    expect(recorded.draws).toHaveLength(1);
    expect(recorded.draws[0].to).toEqual({
      x: 586, y: 639, width: 24, height: 34, angleDeg: 0, facingDeg: 180, cue: "seat",
    });
    expect(recorded.draws[0].from).toEqual({ x: 598, y: 656 });
    expect(recorded.draws[0].showBack).toBe(true);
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

/**
 * A step in which several owners each draw, with real object ownership: every
 * drawn card's `owner` is the seat whose hand it lands in, and every hand
 * starts with a card of its own. The drawn ids are distinct, so a flight
 * aimed at the wrong seat shows up as the wrong landing rectangle.
 */
function multiOwnerDraws(drawsPerOwner: number[]) {
  const owners = drawsPerOwner.map((_, owner) => owner);
  const existingIds = owners.map((owner) => 900 + owner);
  const drawnIds: number[][] = [];
  const preCards: GameObject[] = [];
  const postCards: GameObject[] = [];
  let nextId = 1000;
  for (const owner of owners) {
    const ids: number[] = [];
    for (let slot = 0; slot < drawsPerOwner[owner]; slot++) {
      const id = nextId++;
      ids.push(id);
      preCards.push(buildGameObject({ id, owner, zone: "Library", display_visible_to_viewer: true }));
      postCards.push(buildGameObject({ id, owner, zone: "Hand", display_visible_to_viewer: true }));
    }
    drawnIds.push(ids);
    const existing = buildGameObject({
      id: existingIds[owner],
      owner,
      zone: "Hand",
      display_visible_to_viewer: true,
    });
    preCards.push(existing);
    postCards.push(existing);
  }
  const pre = buildGameState({
    players: buildPlayers(
      owners.map((owner) => ({ id: owner, hand: [existingIds[owner]], library: drawnIds[owner] })),
    ),
    seat_order: owners,
    objects: buildObjectMap(...preCards),
  });
  const post = buildGameState({
    players: buildPlayers(
      owners.map((owner) => ({ id: owner, hand: [existingIds[owner], ...drawnIds[owner]] })),
    ),
    seat_order: owners,
    objects: buildObjectMap(...postCards),
  });
  const events: GameEvent[] = [];
  for (const owner of owners) {
    for (const objectId of drawnIds[owner]) {
      events.push({
        type: "CardDrawn",
        data: { player_id: owner, object_id: objectId, nth_in_turn: 1, nth_in_step: 1 },
      });
      events.push({
        type: "ZoneChanged",
        data: { object_id: objectId, from: "Library", to: "Hand" },
      });
    }
  }
  // Engine-authored legality for the committed state, with no counterpart in
  // the pre-draw store: the first drawn card is castable once it lands.
  const castable = drawnIds[0][0];
  const legalActionsByObject: Record<string, ObjectAction[]> = {
    [String(castable)]: [
      { type: "CastSpell", data: { object_id: castable, card_id: 1, targets: [] } },
    ],
  };
  return { pre, post, events, legalActionsByObject };
}

const HUD_TOP = 600;
const hudTarget = (owner: number) => ({ x: 100 + owner * 200, y: HUD_TOP, width: 80, height: 112 });
const landingTarget = (owner: number) => owner === 0 ? hudTarget(owner)
  : { x: 10 + owner * 5, y: 20, width: 80, height: 112, angleDeg: 0, facingDeg: 180 };

/** Run one draw step through the real dispatch path, capture what the
 *  presentation was handed, then abandon it so the dispatch settles. */
async function presentDrawsVia(
  mode: "local" | "remote",
  drawsPerOwner: number[],
) {
  vi.useFakeTimers();
  try {
    const setup = multiOwnerDraws(drawsPerOwner);
    const snapshot: EngineSnapshot = {
      state: setup.post,
      legalResult: buildLegalActionsResult({
        legalActionsByObject: setup.legalActionsByObject,
      }),
      seq: nextSnapshotSeq(),
    };
    for (let owner = 0; owner < drawsPerOwner.length; owner++) {
      rectNode("data-player-hud", owner, hudTarget(owner).x, hudTarget(owner).y);
      // Each owner's own library pile (per-seat; the engine publishes no shared one).
      rectNode("data-library-pile", owner, 10 + owner * 5, 20);
    }
    useGameStore.setState({
      adapter: mode === "local"
        ? buildEngineAdapterMock(setup.pre, {
            submitAction: vi.fn().mockResolvedValue({ events: setup.events }),
            getSnapshot: vi.fn().mockResolvedValue(snapshot),
          })
        : null,
      gameState: setup.pre,
      waitingFor: setup.pre.waiting_for,
      gameMode: "local",
      gameId: null,
      lastCommittedSeq: 0,
    });
    recorded.draws.length = 0;
    render(<AnimationOverlay containerRef={containerRef} />);

    let pending!: Promise<void>;
    await act(async () => {
      pending = mode === "local"
        ? dispatchAction({ type: "PassPriority" } as GameAction, 0)
        : processRemoteUpdate(snapshot, setup.events, []);
      await vi.advanceTimersByTimeAsync(0);
    });
    const duration = useAnimationStore.getState().activeStep?.duration;
    const legal = useAnimationStore.getState().animationLegalActionsByObject;
    const draws = recorded.draws.map((draw) => ({ ...draw }));
    await act(async () => {
      abandonPendingDispatches();
      await vi.advanceTimersByTimeAsync(0);
      await pending;
    });
    return { duration, legal, draws, setup };
  } finally {
    cleanup();
    vi.useRealTimers();
  }
}

describe("AnimationOverlay Classic hand draw under dispatch", () => {
  it("runs each owner's draws from that owner's library into that owner's hand (local)", async () => {
    const { duration, legal, draws, setup } = await presentDrawsVia("local", [2, 1, 1]);

    // One card per hand leaves immediately; a hand's second draw waits one
    // stagger behind its own first, never behind another seat's draw.
    expect(draws.map((draw) => draw.delayMs)).toEqual([0, 120, 0, 0]);
    // The step outlasts the slowest single hand: 450 ms + its 120 ms stagger.
    expect(duration).toBe(CARD_DRAW_FLIGHT_MS + CARD_DRAW_FLIGHT_STAGGER_MS);
    expect(draws.map((draw) => draw.to)).toEqual([
      landingTarget(0), landingTarget(0), landingTarget(1), landingTarget(2),
    ]);
    // The presentation carries the incoming snapshot's legality, the only map
    // in which a just-drawn card can be castable.
    expect(legal).toEqual(setup.legalActionsByObject);
  });

  it("does the same on the remote-update path", async () => {
    const { duration, legal, draws, setup } = await presentDrawsVia("remote", [2, 1, 1]);

    expect(draws.map((draw) => draw.delayMs)).toEqual([0, 120, 0, 0]);
    expect(duration).toBe(CARD_DRAW_FLIGHT_MS + CARD_DRAW_FLIGHT_STAGGER_MS);
    expect(draws.map((draw) => draw.to)).toEqual([
      landingTarget(0), landingTarget(0), landingTarget(1), landingTarget(2),
    ]);
    expect(legal).toEqual(setup.legalActionsByObject);
  });

  it("keeps every eight-seat draw inside one 450 ms beat", async () => {
    const owners = 8;
    const { duration, draws } = await presentDrawsVia(
      "remote",
      Array.from({ length: owners }, () => 1),
    );

    expect(draws.map((draw) => draw.delayMs)).toEqual(Array.from({ length: owners }, () => 0));
    // Eight separate hands each launch at once: no seat waits on another's slot.
    expect(duration).toBe(CARD_DRAW_FLIGHT_MS);
    expect(draws.map((draw) => draw.to)).toEqual(
      Array.from({ length: owners }, (_, owner) => landingTarget(owner)),
    );
  });

  it("keeps every eight-seat draw inside one 450 ms beat on local dispatch", async () => {
    const owners = 8;
    const { duration, draws, legal, setup } = await presentDrawsVia(
      "local",
      Array.from({ length: owners }, () => 1),
    );

    expect(draws.map((draw) => draw.delayMs)).toEqual(Array.from({ length: owners }, () => 0));
    expect(duration).toBe(CARD_DRAW_FLIGHT_MS);
    expect(draws.map((draw) => draw.to)).toEqual(
      Array.from({ length: owners }, (_, owner) => landingTarget(owner)),
    );
    expect(legal).toEqual(setup.legalActionsByObject);
  });
});
