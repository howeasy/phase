import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState } from "../../../adapter/types.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, REDUCED_FADE_MS, cancelMomentCues, finishCuePhase, reportCuePocket, useMomentCues,
  type Moment, type MomentCue,
} from "../../../animation/momentCues.ts";
import { GAME_Z_LAYER } from "../../../constants/ui.ts";
import { loadedDesignationArt } from "../../../hooks/useDesignationTokenArt.ts";
import { cardsInMotion, isOverlayMutation } from "../../../hooks/useLiveElementRects.ts";
import { SEAT_COLORS } from "../../../hooks/useSeatColor.ts";
import * as scryfall from "../../../services/scryfall.ts";
import { useConnectivityStore } from "../../../stores/connectivityStore.ts";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import {
  buildGameState, buildLegalActionsResult, buildPlayer, buildTargetSelectionProgress, buildTargetSelectionSlot,
  gameStateFactory, waitingForFactory,
} from "../../../test/factories/gameStateFactory.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";
import { ArchenemyPanel } from "../../board/ArchenemyPanel.tsx";
import { OpponentSeatHeader } from "../../board/OpponentSeatHeader.tsx";
import { PlanechasePanel } from "../../board/PlanechasePanel.tsx";
import { ColumnEdgeHandle } from "../../flexlayout/ColumnEdgeHandle.tsx";
import { markPictured } from "../../board/seatActivation.ts";
import { InitiativeBadge, MonarchBadge } from "../HudBadges.tsx";
import { MomentAnnouncer } from "../MomentAnnouncer.tsx";
import { OpponentHud } from "../OpponentHud.tsx";
import { PlayerBar } from "../PlayerBar.tsx";
import { useMomentPhaseBarLayout } from "../momentPhaseBar.ts";
import {
  HAND_GAP_PX, HAND_HOVER_ALLOWANCE_PX, boardControlsClear, momentKeepsOut, momentTableKeepsOut,
  momentBadge, momentRestAnchor, momentRouteClears, momentSpot, placeBigMoment, placePhoneSeatMoment, restTargets, seatPlate,
} from "../momentPlacement.ts";

vi.mock("../../../services/scryfall.ts", async (importOriginal) => ({
  ...await importOriginal<typeof scryfall>(),
  fetchLocalTokenImageUrl: vi.fn<typeof scryfall.fetchLocalTokenImageUrl>().mockResolvedValue(null),
  fetchTokenImageAssetByRef: vi.fn<typeof scryfall.fetchTokenImageAssetByRef>().mockResolvedValue(null),
  fetchTokenImageUrl: vi.fn<typeof scryfall.fetchTokenImageUrl>().mockRejectedValue(new Error("No test token art")),
}));

// The test DOM lays nothing out: an element with `data-box="left top width height"` is drawn
// there, and one without is not drawn. A label's words are 60px wide; a big emblem's are 90x28.
const original = {
  rect: Object.getOwnPropertyDescriptor(Element.prototype, "getBoundingClientRect")!,
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!,
  animate: HTMLElement.prototype.animate,
  animations: Object.getOwnPropertyDescriptor(document, "getAnimations"),
};
interface FakeAnimation {
  target: Element;
  frames: Keyframe[];
  duration: number;
  endDelay: number;
  easing: string;
  currentTime: number;
  playbackRate: number;
  playState: AnimationPlayState;
  finished: Promise<void>;
  cancel: () => void;
  abort: () => void;
  finish: () => void;
  pause: () => void;
  play: () => void;
  updatePlaybackRate: (rate: number) => void;
  effect: { setKeyframes: (frames: Keyframe[]) => void; updateTiming: (timing: EffectTiming) => void };
}
const animations: FakeAnimation[] = [];
let reduced = false;
/** Frames wait here until a test draws one, so it can change the layout before that. */
const frames = new Map<number, FrameRequestCallback>();
let lastFrame = 0;
const drawFrame = () => act(() => {
  for (const id of [...frames.keys()]) {
    const callback = frames.get(id);
    frames.delete(id);
    callback?.(0);
  }
});
const settle = drawFrame;

beforeEach(() => {
  document.body.dataset.boardGrid = "";
  const box = (element: Element) => {
    if (element === document.body) return [0, 0, window.innerWidth, window.innerHeight];
    const drawn = element.getAttribute("data-box");
    if (drawn) return drawn.split(" ").map(Number);
    if (element.matches("[data-moment-word]")) return [0, 0, 90, 28];
    if (element.matches("[data-test-moment-plate] [data-designation]")) return [220, 8, 24, 24];
    if (element.matches('[data-testid="bar-more-badges"]')) return [260, 8, 28, 24];
    return [0, 0, 0, 0];
  };
  Element.prototype.getBoundingClientRect = function drawn(this: Element) {
    const [left, top, width, height] = box(this);
    return new DOMRect(left, top, width, height);
  };
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains("truncate") ? 60 : box(this)[2]; },
  });
  animations.length = 0;
  HTMLElement.prototype.animate = (function animate(this: HTMLElement, keyframes: Keyframe[], options?: number | KeyframeAnimationOptions) {
    let resolve = () => {};
    let reject: (reason: unknown) => void;
    // The app's TypeScript lib predates Promise.withResolvers.
    const newFinish = () => new Promise<void>((done, cancelled) => { resolve = done; reject = cancelled; });
    let finished = newFinish();
    const animation: FakeAnimation = {
      target: this, frames: keyframes, playbackRate: 1, playState: "running", currentTime: 0, cancel: vi.fn(),
      get finished() { return finished; },
      abort() { animation.playState = "idle"; reject(new DOMException("Animation cancelled", "AbortError")); },
      finish() { animation.playState = "finished"; resolve(); },
      pause: vi.fn(() => { animation.playState = "paused"; }),
      play: vi.fn(() => {
        if (animation.playState === "finished") finished = newFinish();
        animation.playState = "running";
      }),
      updatePlaybackRate: (rate) => { animation.playbackRate = rate; },
      effect: {
        setKeyframes: (next) => { animation.frames = next; },
        updateTiming: ({ endDelay }) => { animation.endDelay = endDelay ?? 0; },
      },
      duration: typeof options === "number" ? options : Number(options?.duration ?? 0),
      endDelay: typeof options === "number" ? 0 : options?.endDelay ?? 0,
      easing: String(typeof options === "number" ? "linear" : options?.easing ?? "linear"),
    };
    animations.push(animation);
    return animation;
  }) as unknown as typeof original.animate;
  reduced = false;
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++lastFrame, callback);
    return lastFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, matches: media.includes("reduced-motion") && reduced, addEventListener: () => {}, removeEventListener: () => {},
  }));
  usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  useGameStore.setState({ gameState: buildGameState({ players: [0, 1].map((id) => buildPlayer({ id })), seat_order: [0, 1], monarch: 1 }) });
});

afterEach(() => {
  cleanup();
  cancelMomentCues();
  useMomentPhaseBarLayout.setState({ owners: {}, settled: {}, revision: 0 });
  document.body.replaceChildren();
  const { abandonedSnapshotSeq, presentationCancellationGeneration } = useAnimationStore.getInitialState();
  useAnimationStore.setState({ abandonedSnapshotSeq, presentationCancellationGeneration });
  useGameStore.setState(useGameStore.getInitialState(), true);
  usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
  Object.defineProperty(Element.prototype, "getBoundingClientRect", original.rect);
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", original.offsetWidth);
  HTMLElement.prototype.animate = original.animate;
  delete document.body.dataset.boardGrid;
  if (original.animations) Object.defineProperty(document, "getAnimations", original.animations);
  else Reflect.deleteProperty(document, "getAnimations");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const departure = (spot: NonNullable<MomentCue["from"]>["spot"]): NonNullable<MomentCue["from"]> =>
  ({ seat: 0, spot, viewWidth: window.innerWidth, viewHeight: window.innerHeight });
const mount = (...cues: Partial<MomentCue>[]) => act(() => useMomentCues.setState({
  cues: cues.map((cue, index) => ({ id: index + 1, slot: 1, moment: "monarch", phase: "label", running: true, queuedAt: 0, ...cue })),
}));
const show = (cue: Partial<MomentCue>) => {
  mount(cue);
  settle();
};
const move = (selector: string, box: string) => document.querySelector(selector)!.setAttribute("data-box", box);
const momentRestTarget = (id: number) => restTargets.get(id)?.spot ?? null;
const label = () => document.querySelector<HTMLElement>("[data-moment-cue]");
const emblem = () => document.querySelector<HTMLElement>("[data-moment-emblem]");
const word = () => document.querySelector<HTMLElement>("[data-moment-word]");
const animationOn = (target: Element | null) => animations.filter((animation) => animation.target === target).at(-1);
async function expectInterruptedLabel() {
  const big = label()!;
  const style = big.getAttribute("style");
  drawFrame();
  expect(label()).toBe(big);
  expect(big.getAttribute("style")).toBe(style);
  const fade = animationOn(big)!;
  expect(fade.duration).toBe(REDUCED_FADE_MS);
  expect(fade.frames).toEqual([{ opacity: 0 }]);
  await act(async () => { fade.finish(); });
  expect(label()).toBeNull();
}
const commit = (state: GameState, seq: number, events: GameEvent[] = []) => act(() => {
  useGameStore.getState().commitEngineSnapshot(
    { state, seq, legalResult: buildLegalActionsResult() }, { events, presentedEvents: events },
  );
});

/** An opponent's plate, 300px wide, with the life total in the middle and the badge right of it. */
function Plate({ onTarget, as: Tag = "div" }: { onTarget?: () => void; as?: "div" | "button" }) {
  return (
    <Tag data-player-hud="1" data-test-moment-plate="" data-box="100 0 300 40">
      {onTarget && <button data-hud-target="" data-box="100 0 300 40" onClick={onTarget}>target</button>}
      <span data-life-total="1" data-box="180 8 30 24">20</span>
      <MonarchBadge playerId={1} touch="toggle" />
    </Tag>
  );
}

/** The local slim phase bar with the crown badge as its trailing arrival. */
function MonarchPhaseBar({ playerId = 1, box = "100 0 300 40" }: { playerId?: number; box?: string }) {
  const holds = useGameStore((state) => state.gameState?.monarch === playerId);
  return (
    <div data-player-hud={playerId} data-box={box}>
      <PlayerBar playerId={playerId} label="Seat 1" tone="neutral" active={false} underAttack={false}
        step={{ step: "", phase: undefined, turn: "", tone: "text-slate-300" }} mana={null} nextUp={null}
        trailing={holds ? <MonarchBadge playerId={playerId} touch="toggle" /> : null}
      />
    </div>
  );
}

function el(html: string): HTMLElement {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.append(holder);
  return holder.firstElementChild as HTMLElement;
}

/** Paint the seat's badge the way a fit hold does, without copying transient ink or live selectors. */
function holdCrownPicture(live: HTMLElement) {
  const seat = live.closest<HTMLElement>('[data-player-hud="1"]')!;
  const picture = document.createElement("div");
  picture.setAttribute("data-seat-hold", "");
  picture.setAttribute("aria-hidden", "true");
  const copy = seat.cloneNode(true) as HTMLElement;
  for (const overlay of copy.querySelectorAll("[data-moment-overlay]")) overlay.remove();
  const copyBadge = copy.querySelector<HTMLElement>('[data-designation="monarch"]')!;
  copyBadge.setAttribute("data-box", "320 8 24 24");
  markPictured(copy, seat);
  markPictured(copyBadge, live);
  copy.removeAttribute("data-player-hud");
  copyBadge.removeAttribute("data-designation");
  picture.append(copy);
  seat.after(picture);
  seat.style.opacity = "0";
  return {
    picture,
    copyBadge,
    release() {
      picture.remove();
      seat.style.removeProperty("opacity");
    },
  };
}

describe("the big emblem", () => {
  it("keeps its fallback after a failed Monarch preload while the next cue uses connectivity-rewarmed art", async () => {
    const monarch = "https://img.example/rewarmed-monarch.jpg";
    const localLookup = vi.mocked(scryfall.fetchLocalTokenImageUrl);
    localLookup.mockImplementation(async (name) => name === "The Monarch" ? monarch : null);
    const requests: WarmImage[] = [];
    class WarmImage {
      src = "";
      complete = false;
      naturalWidth = 0;
      onload?: () => void;
      onerror?: () => void;
      constructor() { requests.push(this); }
    }
    vi.stubGlobal("Image", WarmImage);
    const { browserOnline, forcedOffline } = useConnectivityStore.getState();
    useConnectivityStore.setState({ browserOnline: true, forcedOffline: false });
    const before = gameStateFactory.withPlayers(0, 1).build();
    const after = { ...before, monarch: 1 };
    const crown = (): GameEvent => ({ type: "MonarchChanged", data: { player_id: 1 } });
    const scene = () => <><Plate /><MomentCueLayer /></>;
    commit(before, 1);
    const mounted = render(scene());
    try {
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(localLookup).toHaveBeenCalledWith("The Monarch", "art_crop");
      expect(requests[0].src).toBe(monarch);
      expect(requests[0].onerror).toBeTypeOf("function");
      requests[0].complete = true;
      act(() => requests[0].onerror?.());

      commit(after, 2, [crown()]);
      drawFrame();
      const first = label();
      const firstEmblem = emblem();
      expect(first).toBeVisible();
      expect(firstEmblem).toHaveTextContent("👑");
      expect(firstEmblem?.querySelector("img")).toBeNull();

      act(() => useConnectivityStore.getState().setForcedOffline(true));
      expect(requests).toHaveLength(1);
      await act(async () => useConnectivityStore.getState().setForcedOffline(false));
      expect(requests).toHaveLength(2);
      expect(requests[1].src).toBe(monarch);
      requests[1].complete = true;
      requests[1].naturalWidth = 32;
      act(() => requests[1].onload?.());
      expect(loadedDesignationArt("monarch")).toBe(monarch);

      // Repaint the same mounted cue after the retry succeeds, not a new cue that would take a new latch.
      mounted.rerender(scene());
      expect(label()).toBe(first);
      expect(emblem()).toBe(firstEmblem);
      expect(firstEmblem).toHaveTextContent("👑");
      expect(firstEmblem?.querySelector("img")).toBeNull();

      commit(before, 3);
      expect(first).not.toBeInTheDocument();
      commit(after, 4, [crown()]);
      drawFrame();
      expect(label()).toBeVisible();
      expect(label()).not.toBe(first);
      expect(emblem()?.querySelector("img")).toHaveAttribute("src", monarch);
      expect(emblem()).not.toHaveTextContent("👑");
    } finally {
      mounted.unmount();
      for (const request of requests) request.onerror?.();
      localLookup.mockResolvedValue(null);
      useConnectivityStore.setState({ browserOnline, forcedOffline });
    }
  });

  it("keeps a cue on its glyph through a deferred token decode and retries after a rejected decode", async () => {
    const monarch = "https://img.example/deferred-monarch.jpg";
    const localLookup = vi.mocked(scryfall.fetchLocalTokenImageUrl);
    localLookup.mockImplementation(async (name) => name === "The Monarch" ? monarch : null);
    type DeferredRequest = {
      src: string;
      complete: boolean;
      naturalWidth: number;
      onload?: () => void;
      onerror?: () => void;
      decode: () => Promise<void>;
    };
    const requests: DeferredRequest[] = [];
    const decodes: { resolve: () => void; reject: (reason: unknown) => void }[] = [];
    class DeferredImage implements DeferredRequest {
      src = "";
      complete = false;
      naturalWidth = 0;
      onload?: () => void;
      onerror?: () => void;
      constructor() {
        requests.push(this);
      }
      decode() {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        decodes.push({ resolve, reject });
        return promise;
      }
    }
    vi.stubGlobal("Image", DeferredImage);
    const { browserOnline, forcedOffline } = useConnectivityStore.getState();
    useConnectivityStore.setState({ browserOnline: true, forcedOffline: false });
    const before = gameStateFactory.withPlayers(0, 1).build();
    const after = { ...before, monarch: 1 };
    const crown = (): GameEvent => ({ type: "MonarchChanged", data: { player_id: 1 } });
    const scene = () => <><Plate /><MomentCueLayer /></>;
    commit(before, 1);
    const mounted = render(scene());
    try {
      await waitFor(() => expect(requests).toHaveLength(1));
      // The first decode rejects: the preloaded image must be evicted for a fresh try.
      requests[0]!.complete = true;
      requests[0]!.naturalWidth = 48;
      act(() => requests[0]!.onload?.());
      expect(decodes).toHaveLength(1);
      await act(async () => {
        decodes[0]!.reject(new Error("decode rejected"));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(loadedDesignationArt("monarch")).toBeNull();

      act(() => useConnectivityStore.getState().setForcedOffline(true));
      expect(requests).toHaveLength(1);
      await act(async () => useConnectivityStore.getState().setForcedOffline(false));
      await waitFor(() => expect(requests).toHaveLength(2));
      requests[1]!.complete = true;
      requests[1]!.naturalWidth = 48;
      act(() => requests[1]!.onload?.());
      expect(decodes).toHaveLength(2);

      // complete + naturalWidth are already true, but the decode is still pending.
      commit(after, 2, [crown()]);
      drawFrame();
      const first = label();
      const firstEmblem = emblem();
      expect(first).toBeVisible();
      expect(firstEmblem).toHaveTextContent("👑");
      expect(firstEmblem?.querySelector("img")).toBeNull();
      expect(loadedDesignationArt("monarch")).toBeNull();

      await act(async () => {
        decodes[1]!.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(loadedDesignationArt("monarch")).toBe(monarch);
      // The mounted cue keeps its glyph latch even after the decode settles.
      mounted.rerender(scene());
      expect(label()).toBe(first);
      expect(emblem()).toBe(firstEmblem);
      expect(firstEmblem).toHaveTextContent("👑");
      expect(firstEmblem?.querySelector("img")).toBeNull();

      commit(before, 3);
      expect(first).not.toBeInTheDocument();
      commit(after, 4, [crown()]);
      drawFrame();
      expect(label()).toBeVisible();
      expect(label()).not.toBe(first);
      expect(emblem()?.querySelector("img")).toHaveAttribute("src", monarch);
      expect(emblem()).not.toHaveTextContent("👑");
    } finally {
      mounted.unmount();
      for (const request of requests) request.onerror?.();
      localLookup.mockResolvedValue(null);
      useConnectivityStore.setState({ browserOnline, forcedOffline });
    }
  });

  it("only flashes the badge when the local player is already choosing attackers", () => {
    useGameStore.setState({ gameMode: "local", waitingFor: {
      type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
    } });
    render(<><Plate /><MomentCueLayer /></>);
    screen.getByRole("img", { name: "Monarch" }).setAttribute("data-box", "220 8 24 24");
    show({ phase: "travel", from: departure({ x: 50, y: 400, size: 24 }), queuedAt: performance.now() });
    expect(document.querySelector("[data-moment-flight]")).toBeNull();
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it.each([
    { player: 0 }, { player: 0, convoke_mode: "Convoke" }, { player: 0, convoke_mode: "Improvise" },
  ] as const)("only flashes the badge during manual mana payment (%j)", (data) => {
    useGameStore.setState({ gameMode: "local", waitingFor: { type: "ManaPayment", data } });
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    show({});
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it("keeps the flash inside a small badge beside a selectable attacker", () => {
    useGameStore.setState({ gameMode: "local", waitingFor: {
      type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
    } });
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 24 16 16");
    el('<div data-permanent-card="7" data-box="220 40 80 110"></div>');
    show({});
    const flash = document.querySelector<HTMLElement>("[data-moment-glow]")!;
    expect(flash).toBeVisible();
    expect(flash.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
    expect(flash).toHaveClass("absolute", "inset-0", "pointer-events-none");
    expect(flash.style.boxShadow).toContain("inset");
    for (const { transform } of animationOn(flash)!.frames) {
      const scale = /^scale\(([\d.]+)\)$/.exec(String(transform));
      expect(Number(scale?.[1])).toBeLessThanOrEqual(1);
    }
  });

  it.each(["travel", "label", "fold"] as const)("drops the fading %s below attackers immediately, but not the badge flash", async (phase) => {
    useGameStore.setState({ gameMode: "local" });
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    if (phase === "travel") {
      show({ phase, from: departure({ x: 50, y: 200, size: 24 }), queuedAt: performance.now() });
      drawFrame();
    } else {
      show({});
      if (phase === "fold") await act(async () => { animationOn(label())!.finish(); });
    }
    const surface = phase === "travel" ? document.querySelector("[data-moment-flight]")! : label()!;
    expect(surface.closest("[data-moment-overlay]")).toHaveClass(GAME_Z_LAYER.momentCue);
    act(() => useGameStore.setState({ waitingFor: {
      type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
    } }));
    expect(surface).toBeVisible();
    for (const layer of document.querySelectorAll("[data-moment-overlay]")) {
      expect(layer).toHaveClass("z-0");
      expect(layer).not.toHaveClass(GAME_Z_LAYER.momentCue);
    }
    const fade = animationOn(surface)!;
    expect(fade.duration).toBe(REDUCED_FADE_MS);
    await act(async () => { fade.finish(); });
    const glow = document.querySelector("[data-moment-glow]")!;
    expect(glow).toBeVisible();
    expect(glow.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it.each(["travel", "fold"] as const)("freezes an interrupted %s in place until the badge flashes", async (phase) => {
    useGameStore.setState({ gameMode: "local" });
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    if (phase === "travel") {
      show({ phase, from: departure({ x: 50, y: 200, size: 24 }), queuedAt: performance.now() });
      drawFrame();
    } else {
      show({});
      await act(async () => { animationOn(label())!.finish(); });
    }
    const flight = phase === "travel" ? document.querySelector("[data-moment-flight]") : emblem();
    const motion = animationOn(flight)!;
    motion.currentTime = motion.duration / 2;
    act(() => useGameStore.setState({ waitingFor: {
      type: "EquipTarget", data: { player: 0, equipment_id: 9, valid_targets: [7] },
    } }));
    const fade = animationOn(phase === "travel" ? flight : label())!;
    expect(motion.playState).toBe("paused");
    expect(motion.currentTime).toBe(motion.duration / 2);
    expect(fade.duration).toBe(REDUCED_FADE_MS);
    expect(fade.playState).toBe("running");
    expect(document.querySelector("[data-moment-glow]")).toBeNull();
    await act(async () => { fade.finish(); });
    expect(flight).not.toBeInTheDocument();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it.each(["label", "word"])("freezes the %s entrance and fades when a board choice passes to the local player", async (part) => {
    useGameStore.setState({ gameMode: "local", waitingFor: {
      type: "DeclareBlockers", data: { player: 1, valid_blocker_ids: [7], valid_block_targets: { 7: [8] } },
    } });
    render(<><Plate /><MomentCueLayer /></>);
    screen.getByRole("img", { name: "Monarch" }).setAttribute("data-box", "220 8 24 24");
    show(part === "word" ? { from: departure({ x: 50, y: 200, size: 24 }) } : {});
    const big = label()!;
    expect(big).toBeVisible();
    const entrance = animationOn(part === "word" ? word() : big)!;
    entrance.currentTime = entrance.duration / 2;
    act(() => useGameStore.setState({ waitingFor: {
      type: "EquipTarget", data: { player: 0, equipment_id: 9, valid_targets: [7] },
    } }));
    const fade = animationOn(big)!;
    expect(entrance.playState).toBe("paused");
    expect(entrance.currentTime).toBe(entrance.duration / 2);
    expect(fade.playState).toBe("running");
    expect(fade.duration).toBe(REDUCED_FADE_MS);
    expect(fade.frames.at(-1)?.opacity).toBe(0);
    act(() => useGameStore.setState({ waitingFor: null }));
    await act(async () => { entrance.finish(); });
    expect(big).toBeVisible();
    await act(async () => { fade.finish(); });
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it("grows in softly, stands still, then glides straight to the badge while the word fades", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    const big = label()!;
    expect(big).toHaveAttribute("data-form", "big");
    expect(big).toHaveTextContent("Monarch");
    const grow = animationOn(big)!;
    expect(grow.duration).toBe(BIG_EMBLEM_MS.appear);
    expect(grow.easing).toBe("cubic-bezier(.42,0,.58,1)");
    expect(grow.frames).toEqual([{ opacity: 0, transform: "scale(0.86)" }, { opacity: 1, transform: "scale(1)" }]);
    // No drop, squash or plate bump: nothing else animates on the plate or the emblem yet.
    expect(animations.every((animation) => animation.target === big)).toBe(true);

    act(() => useMomentCues.setState({ cues: useMomentCues.getState().cues.map((cue) => ({ ...cue, phase: "fold" })) }));
    const glide = animationOn(emblem())!;
    expect(glide.duration).toBe(BIG_EMBLEM_MS.glide);
    expect(glide.frames).toHaveLength(2);
    expect(glide.frames[0]).toEqual({ transform: "translate(0px, 0px) scale(1)" });
    expect(String(glide.frames[1].transform)).toMatch(/^translate\(-?[\d.]+px, -?[\d.]+px\) scale\(0\.4\)$/);
    const fade = animationOn(word())!;
    expect(fade.duration).toBe(BIG_EMBLEM_MS.wordFade);
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    // Only the group's grow-in, the emblem's glide and the word's fade: no squash or plate bump.
    expect(animations).toHaveLength(3);
    expect(animations.filter((animation) => animation.target === big)).toHaveLength(1);
    expect(animations.filter((animation) => animation.target === emblem())).toHaveLength(1);
    expect(animations.filter((animation) => animation.target === word())).toHaveLength(1);
  });

  it("rejects a phone route across a board button but not an ordinary card between clear endpoints", () => {
    el('<div data-permanent-card data-box="80 180 80 110"></div>');
    const badge = { x: 100, y: 100, size: 24 };
    const rest = { x: 100, y: 300, size: 72 };
    expect(momentRouteClears(badge, rest, 1, true)).toBe(true);
    el('<button data-box="116 190 32 32"><span>Library</span></button>');
    expect(momentRouteClears(badge, rest, 1, true)).toBe(false);
  });

  it.each([
    {
      name: "a pictured pile count in its real row",
      markup: '<div data-battlefield-row="creatures" data-box="40 80 320 160"><button data-permanent-count="pile" data-box="80 140 40 24">×2</button></div>',
      pictured: true, passes: true,
    },
    {
      name: "a pictured button on a battlefield permanent",
      markup: '<div data-battlefield-row="creatures" data-box="40 80 320 160"><div data-permanent-card="7" data-box="60 100 120 100"><button data-box="80 140 40 24">Tap</button></div></div>',
      pictured: true, passes: true,
    },
    {
      name: "a pictured unrelated button in a row",
      markup: '<div data-battlefield-row="creatures" data-box="40 80 320 160"><button data-box="80 140 40 24">Other</button></div>',
      pictured: true, passes: false,
    },
    {
      name: "a pictured pile count with no real row ancestry",
      markup: '<button data-permanent-count="pile" data-box="80 140 40 24">×2</button>',
      pictured: true, passes: false,
    },
    {
      name: "a pictured permanent button with no real row ancestry",
      markup: '<div data-permanent-card="7" data-box="60 100 120 100"><button data-box="80 140 40 24">Tap</button></div>',
      pictured: true, passes: false,
    },
    {
      name: "a live pile count in its row",
      markup: '<div data-battlefield-row="creatures" data-box="40 80 320 160"><button data-permanent-count="pile" data-box="80 140 40 24">×2</button></div>',
      pictured: false, passes: true,
    },
    {
      name: "a live button on a battlefield permanent",
      markup: '<div data-battlefield-row="creatures" data-box="40 80 320 160"><div data-permanent-card="7" data-box="60 100 120 100"><button data-box="80 140 40 24">Tap</button></div></div>',
      pictured: false, passes: true,
    },
  ])("$name passes both route legs only when it may: $passes", ({ markup, pictured, passes }) => {
    const live = el(`<div data-box="0 0 400 400">${markup}</div>`);
    if (pictured) {
      const copy = live.cloneNode(true) as HTMLElement;
      const liveNodes = live.querySelectorAll("*");
      const copies = copy.querySelectorAll("*");
      // The still picture keeps only its paint data; pile and permanent identities live in markPictured.
      for (const node of [copy, ...Array.from(copies)]) {
        for (const { name } of Array.from(node.attributes)) {
          if (name.startsWith("data-") && name !== "data-box" && name !== "data-battlefield-row") node.removeAttribute(name);
        }
      }
      live.style.opacity = "0";
      markPictured(copy, live);
      liveNodes.forEach((node, index) => markPictured(copies[index]!, node));
      document.body.append(copy);
    }
    const badge = { x: 100, y: 20, size: 24 };
    const rest = { x: 100, y: 300, size: 60 };
    const middle = { x: 100, y: 160, size: 45 };
    expect(momentRouteClears(badge, rest, 0, false), "fold route").toBe(passes);
    expect(momentRouteClears(badge, rest, 0, false, middle), "travel route").toBe(passes);
    // Only the route exempts it: the resting spot still has to clear the painted control.
    expect(momentKeepsOut().some((box) => box.left <= 80 && box.right >= 120 && box.top <= 140 && box.bottom >= 164),
      "the painted row control still occupies the resting keep-outs").toBe(true);
    expect(boardControlsClear({ left: 70, top: 130, width: 60, height: 44 }, false),
      "the painted row control still blocks a resting spot").toBe(false);
  });

  it("glides both ways between the local badge and rest over the hand and passive bar chrome", () => {
    el(`<div data-player-bar-slot data-box="0 675 800 45">
      <div data-player-hud="0" data-box="168 690 640 30">
        <div data-two-mains data-box="168 690 640 30">
          <span data-designation="monarch" data-box="325 695 20 20"></span>
          <span class="two-mains-who" data-testid="bar-turn-owner" data-box="350 685 90 30">Your turn</span>
        </div>
      </div>
    </div>`);
    el('<div data-hand-card data-object-id="11" data-box="455 585 85 105"></div>');
    el('<div data-hand-card data-object-id="12" data-box="620 585 85 105"></div>');
    el('<div data-hand-raise-target aria-hidden="true" data-box="380 640 165 55"></div>');
    const badge = momentSpot(0, "monarch")!;
    const rest = { x: 592, y: 507, size: 50 };
    const middle = { x: (badge.x + rest.x) / 2, y: (badge.y + rest.y) / 2, size: 62.5 };
    const foldClears = () => momentRouteClears(badge, rest, 0, false);
    const travelClears = () => momentRouteClears(badge, rest, 0, false, middle);
    expect(foldClears()).toBe(true);
    expect(travelClears()).toBe(true);

    const button = el('<button class="two-mains-who" data-box="350 685 90 30">Undo</button>');
    document.querySelector('[data-player-hud="0"]')!.append(button);
    expect(foldClears()).toBe(false);
    expect(travelClears()).toBe(false);
    button.remove();

    useGameStore.setState({ gameMode: "local", waitingFor: {
      type: "DiscardToHandSize", data: { player: 0, count: 1, cards: [12] },
    } });
    expect(foldClears()).toBe(true);
    expect(travelClears()).toBe(true);
    useGameStore.setState({ waitingFor: {
      type: "DiscardToHandSize", data: { player: 0, count: 1, cards: [11, 12] },
    } });
    expect(foldClears()).toBe(false);
    expect(travelClears()).toBe(false);
  });

  it.each([
    { name: "two-player plate", seats: [0, 1], slot: 1 },
    { name: "four-player split header", seats: [0, 1, 2, 3], slot: 3 },
  ])("can leave and land at the $name past passive chrome and hand cards", ({ seats, slot }) => {
    useGameStore.setState({ gameState: gameStateFactory.withPlayers(...seats).build() });
    const name = seats.length === 2
      ? '<div data-hud-name-row><span title="Opponent" data-box="343 45 60 34">Opponent</span></div>'
      : '<span data-hud-name title="Opponent" data-box="343 45 60 34">Opponent</span>';
    el(`<div data-player-hud="${slot}" data-box="250 25 200 58">
      ${name}
      <span data-life-total="${slot}" data-box="320 55 27 25">20</span>
      <span data-designation="monarch" data-box="323 38 24 24"></span>
    </div>`);
    el('<div data-opponent-hand-card="21" data-box="315 80 55 40"></div>');
    el('<div data-hand-card data-object-id="11" data-box="320 540 85 105"></div>');
    el(`<div data-player-bar-slot data-box="0 610 800 70">
      <div data-player-hud="0" data-box="490 610 300 70">
        <div data-two-mains data-box="490 610 300 70"></div>
      </div>
    </div>`);
    const badge = momentSpot(slot, "monarch")!;
    expect(momentRouteClears(badge, { x: 360, y: 150, size: 60 }, slot, false)).toBe(true);

    const rest = { x: 350, y: 655, size: 60 };
    const middle = { x: (badge.x + rest.x) / 2, y: (badge.y + rest.y) / 2, size: 75 };
    expect(momentRouteClears(badge, rest, slot, false, middle)).toBe(true);
    el('<button data-box="325 615 45 22">Resolve</button>');
    expect(momentRouteClears(badge, rest, slot, false, middle)).toBe(false);
  });

  it("can leave a four-player opponent tab but cannot fold onto its button", () => {
    useGameStore.setState({ gameState: gameStateFactory.withPlayers(0, 1, 2, 3).build() });
    el(`<div data-opponent-strip>
      <button data-player-hud="3" data-box="290 20 100 44">
        <span data-opponent-tab-name data-box="342 35 35 25">Opponent</span>
        <span data-designation="monarch" data-box="323 30 24 24"></span>
      </button>
    </div>`);
    const badge = momentSpot(3, "monarch")!;
    const rest = { x: 350, y: 260, size: 60 };
    expect(momentRouteClears(badge, rest, 3, false, { x: 342.5, y: 151, size: 75 })).toBe(true);
    expect(momentRouteClears(badge, rest, 3, false)).toBe(false);
  });

  it("keeps the resting emblem and its flight clear of the lands/support resize grip", () => {
    render(<ColumnEdgeHandle onResizeStart={vi.fn()} onResizeEnd={vi.fn()} />);
    screen.getByRole("separator").setAttribute("data-box", "92 150 16 100");
    expect(boardControlsClear(new DOMRect(70, 170, 60, 60), false)).toBe(false);
    expect(momentRouteClears({ x: 100, y: 100, size: 24 }, { x: 100, y: 300, size: 60 }, 1, false)).toBe(false);
  });

  it("blocks a phone route when the growing edge crosses an action button between samples", () => {
    el('<button data-box="60 126 20.5 10.9">Resolve</button>');
    // At y=140 the emblem extends left to x=78 and covers the button's lower right corner.
    expect(momentRouteClears({ x: 100, y: 100, size: 24 }, { x: 100, y: 196, size: 72 }, 1, true)).toBe(false);
  });

  it("exempts a target button only on the departing leg, never the second leg or fold", () => {
    el('<div data-player-hud="1" data-box="100 40 300 40"><button data-hud-plate data-hud-target data-box="100 40 300 40"><span data-designation="monarch" data-box="288 48 24 24"></span></button></div>');
    const badge = momentSpot(1, "monarch")!;
    const rest = { x: 300, y: 300, size: 60 };
    expect(momentRouteClears(badge, rest, 1, false, { x: 300, y: 180, size: 75 })).toBe(true);
    expect(momentRouteClears(badge, rest, 1, false, { x: 300, y: 105, size: 75 })).toBe(false);
    expect(momentRouteClears(badge, rest, 1, false)).toBe(false);
  });

  it("keeps the desktop word and emblem even when the only route to the badge is blocked", async () => {
    vi.stubGlobal("innerWidth", 1024);
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    const panel = el('<div data-moment-obstacle data-box="0 40 1024 20"></div>');
    show({});
    expect(label()).toBeVisible();
    expect(word()).toBeVisible();
    expect(word()).toHaveTextContent("Monarch");
    expect(parseFloat(label()!.style.top)).toBeGreaterThan(60);
    expect(screen.getByRole("img", { name: "Monarch" })).toBeVisible();
    await act(async () => { animationOn(label())!.finish(); });
    const fade = animationOn(emblem())!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    panel.remove();
    drawFrame();
    expect(animationOn(emblem())).toBe(fade);
    await act(async () => { fade.finish(); });
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it("keeps the word directly below the phone emblem during the hold", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40"></div>');
    render(<MomentCueLayer />);
    show({});
    drawFrame();
    expect(label()).toHaveStyle({ flexDirection: "column", gap: "8px", top: "634px" });
    expect(emblem()?.nextElementSibling).toBe(word());
    expect(word()).toBeVisible();
    expect(word()).toHaveTextContent("Monarch");
  });

  it("clips a wider word to its measured width throughout the hold", () => {
    render(<><Plate /><MomentCueLayer /></>);
    mount({});
    move("[data-moment-word]", "0 0 48.5 28");
    drawFrame();
    move("[data-moment-word]", "0 0 120 28");
    drawFrame();
    expect(word()).toHaveStyle({ width: "48.5px" });
    expect(word()).toHaveClass("truncate");
  });

  it("fades in place when another desktop plate moves nearer without touching the cue", async () => {
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    const other = el('<div data-bottom-player-hud data-player-hud="0" data-box="100 600 300 40"></div>');
    show({});
    const { left, top, width, height } = label()!.style;
    other.dataset.box = `${parseFloat(left) + parseFloat(width) / 2 - 50} ${parseFloat(top) + parseFloat(height) + 1} 100 20`;
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it("fades in the original desktop pocket when the plate moves over half an emblem without a resize", async () => {
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    show({});
    move('[data-player-hud="1"]', "131 0 300 40");
    move('[data-designation="monarch"]', "251 8 24 24");
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it("does not wait for a missing badge or revive the cue when the seat appears", () => {
    render(<MomentCueLayer />);
    mount({ phase: "label" });
    drawFrame();
    drawFrame();
    expect(useMomentCues.getState().cues).toEqual([]);
    el('<div data-player-hud="1" data-box="100 0 300 40"><span data-designation="monarch" data-box="200 8 24 24"></span></div>');
    drawFrame();
    expect(label()).toBeNull();
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });

  it.each([390, 1024])("flashes the holder's badge when only the other seat has a clear pocket (%s px)", (width) => {
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("innerHeight", 844);
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    el('<div data-bottom-player-hud data-player-hud="0" data-box="100 760 300 40"></div>');
    el(`<div data-moment-obstacle data-box="0 40 ${width} 520"></div>`);
    show({});
    expect(label()).toBeNull();
    expect(document.querySelector('[data-moment-glow="monarch"]')?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it.each([true, false])("only flashes the badge if the phone rest spot is covered at launch (covered: %s)", (covered) => {
    delete document.body.dataset.boardGrid;
    const grid = el(`<div data-board-grid data-box="0 0 390 844">
      <div data-player-hud="1" data-box="100 0 180 40"><span data-designation="monarch" data-box="220 8 24 24"></span></div>
    </div>`);
    const panel = el('<div data-testid="stack-panel"><button>Collapse</button></div>');
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const originalHit = document.elementFromPoint;
    document.elementFromPoint = (x, y) => covered && x === 190 && y === 88 ? panel.firstElementChild : grid;
    try {
      render(<MomentCueLayer />);
      show({ phase: "travel", from: departure({ x: 190, y: 615, size: 24 }), queuedAt: performance.now() });
      drawFrame();
      if (covered) {
        expect(document.querySelector("[data-moment-flight]")).toBeNull();
        expect(label()).toBeNull();
        expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(grid.querySelector("[data-designation]"));
      } else {
        expect(document.querySelector("[data-moment-flight]")).toBeVisible();
        expect(restTargets.get(1)?.canLand()).toBe(true);
      }
    } finally {
      document.elementFromPoint = originalHit;
    }
  });

  it.each(["label", "glow"] as const)("ignores %s motion and mutations but still detects a moving card", (phase) => {
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { childList: true, subtree: true });
    show({ phase });
    const records = observer.takeRecords();
    observer.disconnect();
    expect(records.length).toBeGreaterThan(0);
    expect(records.every(isOverlayMutation)).toBe(true);
    const cue = animationOn(phase === "label" ? label() : document.querySelector("[data-moment-glow]"))!;
    const running = [cue];
    Object.defineProperty(document, "getAnimations", {
      configurable: true,
      value: () => running.map(({ target, playState, duration }) => ({
        playState, effect: { target, getComputedTiming: () => ({ endTime: duration }) },
      })),
    });
    expect(cardsInMotion()).toBe(false);
    const card = el("<div data-permanent-card></div>");
    card.animate([{ opacity: 0 }, { opacity: 1 }], 200);
    running.push(animationOn(card)!);
    expect(cardsInMotion()).toBe(true);
  });

  it("ignores a one-pixel badge sliver and a +N that folds only another designation", () => {
    el(`<div data-player-hud="1" data-box="100 0 260 40">
      <div data-plate-badges data-badge-cap="1" style="overflow-x:hidden" data-box="100 8 80 24">
        <span data-designation="monarch" data-box="179 8 24 24"></span>
        <span><span data-designation="initiative"></span></span>
      </div>
      <button data-testid="bar-more-badges" data-box="260 8 28 24">+1</button>
    </div>`);
    const tab = el(`<button data-player-hud="1" data-box="0 0 80 40">
      <span data-designation="monarch" data-box="20 8 24 24"></span>
    </button>`);
    expect(momentBadge(1, "monarch")?.element).toBe(tab.firstElementChild);
    tab.remove();
    expect(momentBadge(1, "monarch")).toBeNull();
    expect(momentBadge(1, "initiative")?.element).toBe(screen.getByTestId("bar-more-badges"));
    move('[data-testid="bar-more-badges"]', `${window.innerWidth - 27} 8 28 24`);
    expect(momentBadge(1, "initiative")).toBeNull();
  });

  it("flashes a visible copy, then the seat's +N chip, never the clipped badge", () => {
    el(`<div data-player-hud="1" data-box="100 0 260 40">
      <div data-plate-badges data-badge-cap="0" style="overflow-x:hidden" data-box="100 8 80 24">
        <span data-designation="monarch" data-box="180 8 24 24"></span>
      </div>
      <button data-testid="bar-more-badges" data-box="260 8 28 24">+1</button>
    </div>`);
    const tab = el(`<button data-player-hud="1" data-box="0 0 80 40">
      <span data-designation="monarch" data-box="20 8 24 24"></span>
    </button>`);
    el(`<div data-player-hud="2" data-box="0 50 200 40">
      <span data-designation="monarch" data-box="20 58 24 24"></span>
    </div>`);
    render(<MomentCueLayer />);
    show({ phase: "glow", badgeOnly: true });
    const flash = () => document.querySelector('[data-moment-glow="monarch"]');
    expect(flash()?.parentElement).toBe(tab.firstElementChild);
    tab.remove();
    drawFrame();
    expect(flash()?.parentElement).toBe(screen.getByTestId("bar-more-badges"));
    move('[data-testid="bar-more-badges"]', `${window.innerWidth} 8 28 24`);
    drawFrame();
    expect(flash()).toBeNull();
  });

  it("fades in place and flashes +N instead of gliding over its count", async () => {
    el(`<div data-player-hud="1" data-box="100 0 260 40">
      <div data-plate-badges data-badge-cap="0">
        <span data-designation="monarch" style="display:none"></span>
      </div>
      <button data-testid="bar-more-badges" data-box="260 8 28 24">+1</button>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    await act(async () => { animationOn(label())!.finish(); });
    const fade = animationOn(emblem())!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    await act(async () => { fade.finish(); });
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByTestId("bar-more-badges"));
  });

  it.each([false, true])("paints the ring inside the raised grid's badge or folded chip (folded: %s)", (folded) => {
    delete document.body.dataset.boardGrid;
    const grid = el(`<div data-board-grid class="relative ${GAME_Z_LAYER.boardChoiceGrid}" data-box="0 0 800 600">
      <div data-player-hud="1" data-box="100 0 260 40">
        <div data-plate-badges data-badge-cap="0">
          <span data-designation="monarch" data-box="${folded ? "0 0 0 0" : "220 8 24 24"}"></span>
        </div>
        <button data-testid="bar-more-badges" data-box="260 8 28 24">+1</button>
      </div>
      <div data-permanent-card data-box="220 32 80 110"></div>
    </div>`);
    render(<MomentCueLayer />);
    show({ phase: "glow", badgeOnly: true });
    const flash = grid.querySelector("[data-moment-glow]");
    expect(flash).toBeVisible();
    expect(flash?.parentElement).toBe(grid.querySelector(folded ? "button" : "[data-designation]"));
    expect(flash).toHaveClass("absolute", "inset-0", "pointer-events-none");
  });

  it("keeps the original pocket when an ordinary hand card enters beneath it", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({});
    const rest = label()!;
    const style = rest.getAttribute("style");
    const entrance = animationOn(rest);
    el(`<div data-hand-card data-box="${parseFloat(rest.style.left)} ${parseFloat(rest.style.top)} 80 110"></div>`);
    drawFrame();
    expect(label()?.getAttribute("style")).toBe(style);
    expect(animationOn(rest)).toBe(entrance);
  });

  it("takes no taps and no focus: the badge and the target button below keep theirs", () => {
    const onTarget = vi.fn();
    render(<><Plate onTarget={onTarget} /><MomentCueLayer /></>);
    show({ phase: "label" });
    expect(label()).toHaveAttribute("aria-hidden", "true");
    expect(label()).toHaveClass("pointer-events-none", "fixed");
    expect(label()!.querySelector("button, a, [tabindex], [role='button']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "target" }));
    expect(onTarget).toHaveBeenCalledOnce();
  });

  it("fades when a desktop header replaces the tab at the same coordinates", async () => {
    const view = render(<><Plate as="button" /><MomentCueLayer /></>);
    show({});
    view.rerender(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
  });

  it.each(["monarch", "initiative"] as const)("keeps the approved seat colour on the %s word border", (moment) => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ moment, phase: "label" });
    // seat 1 in the fixture's [0, 1] seat order
    expect(word()!.style.borderColor).toBe(SEAT_COLORS[1]);
  });

  it("fades in and out at its rest spot under reduced motion, with no movement", () => {
    reduced = true;
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    const big = label()!;
    const grow = animationOn(big)!;
    expect(grow.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    act(() => useMomentCues.setState({ cues: useMomentCues.getState().cues.map((cue) => ({ ...cue, phase: "fold" })) }));
    expect(animationOn(emblem())).toBeUndefined();
    expect(animationOn(word())).toBeUndefined();
    const fadeOut = animationOn(big)!;
    expect(fadeOut.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(fadeOut.duration).toBe(REDUCED_FADE_MS);
    expect(screen.getByRole("img", { name: "Monarch" })).toBeVisible();
    mount({ phase: "fold", arrived: true });
    expect(big.style.visibility).toBe("hidden");
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });

  it.each([false, true])("drops scale without replaying the entrance or hold (after flight: %s)", (afterFlight) => {
    const changes = new EventTarget();
    vi.stubGlobal("matchMedia", (media: string) => ({
      media, matches: media.includes("reduced-motion") && reduced,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }));
    render(<><Plate /><MomentCueLayer /></>);
    show(afterFlight ? { from: departure({ x: 50, y: 200, size: 24 }) } : {});
    const entrance = animationOn(afterFlight ? word() : label())!;
    expect(entrance.frames[0]?.transform).toBe("scale(0.86)");
    entrance.currentTime = BIG_EMBLEM_MS.appear / 2;
    reduced = true;
    act(() => { changes.dispatchEvent(new Event("change")); });
    expect(entrance.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(screen.getByRole("img", { name: "Monarch" })).toBeVisible();
    expect(entrance.cancel).not.toHaveBeenCalled();
    expect(entrance.duration + entrance.endDelay - entrance.currentTime).toBe(BIG_CUE_MS.label - BIG_EMBLEM_MS.appear / 2);
    expect(animationOn(label())).toBe(afterFlight ? undefined : entrance);
    expect(animationOn(word())).toBe(afterFlight ? entrance : undefined);
  });

  it.each([true, false])("checks a resize grip at the stationary word only while it paints (visible: %s)", async (visible) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40"><span data-designation="monarch" data-box="163 762 24 24"></span></div>');
    render(<MomentCueLayer />);
    show({});
    mount({ phase: "fold" });
    expect(animationOn(emblem())?.frames[0]?.transform).toBeDefined();
    move("[data-moment-word]", "130 714 90 28");
    if (!visible) await act(async () => { animationOn(word())!.finish(); });
    el('<div role="slider" data-box="140 720 12 12"></div>');
    drawFrame();
    expect(label()).toHaveClass(visible ? "z-0" : GAME_Z_LAYER.momentCue);
  });

  it("yields to a pile count entering the stationary reduced-motion fold", async () => {
    reduced = true;
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    show({});
    await act(async () => { animationOn(label())!.finish(); });
    expect(label()).toHaveAttribute("data-moment-phase", "fold");
    const { x, y } = momentRestTarget(1)!;
    el(`<button data-permanent-count="pile" data-box="${x} ${y} 24 22">×2</button>`);
    drawFrame();
    expect(label()).toHaveClass("z-0");
    await act(async () => { animationOn(label())!.finish(); });
    expect(document.querySelector("[data-moment-glow]")).toBeVisible();
  });

  it("pauses a running glide at its current transform and fades the emblem there", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    mount({ phase: "fold", reducedFold: false });
    const glide = animationOn(emblem())!;
    expect(glide.frames[0]).toHaveProperty("transform");

    reduced = true;
    mount({ phase: "fold", reducedFold: true });
    expect(glide.pause).toHaveBeenCalledOnce();
    expect(glide.cancel).not.toHaveBeenCalled();
    expect(animationOn(emblem())).toMatchObject({
      duration: REDUCED_FADE_MS, frames: [{ opacity: 1 }, { opacity: 0 }],
    });
  });

  it("fades out in place when the seat lost the designation by glide time", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    act(() => {
      useGameStore.setState({ gameState: buildGameState({ players: [0, 1].map((id) => buildPlayer({ id })), seat_order: [0, 1] }) });
      useMomentCues.setState({ cues: useMomentCues.getState().cues.map((cue) => ({ ...cue, phase: "fold" })) });
    });
    const fade = animationOn(emblem())!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  it("measures a moved and resized badge at the start of the glide", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    const rest = momentRestTarget(1)!;
    move("[data-designation='monarch']", "240 5 30 30");
    mount({ phase: "fold" });
    expect(animationOn(emblem())!.frames.at(-1)?.transform)
      .toBe(`translate(${255 - rest.x}px, ${20 - rest.y}px) scale(${30 / rest.size})`);
  });

  it.each(["before a paint", "at WAAPI completion"])("reveals a moved badge and retires the stale glide %s", async (when) => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    await act(async () => { animationOn(label())!.finish(); });
    const glide = animationOn(emblem())!;
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge).not.toBeVisible();
    glide.currentTime = glide.duration / 2;
    badge.setAttribute("data-box", "240 30 30 30");

    if (when === "before a paint") drawFrame();
    else await act(async () => { glide.finish(); });

    expect(glide.cancel).toHaveBeenCalledOnce();
    expect(badge).toBeVisible();
    expect(momentSpot(1, "monarch")).toEqual({ x: 255, y: 45, size: 30 });
    expect(emblem()).toBeNull();
    expect(label()).toBeNull();
  });

  it("pauses the current glide transform when the designation is lost and fades in place", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    mount({ phase: "fold" });
    const glide = animationOn(emblem())!;
    act(() => useGameStore.setState(({ gameState }) => ({ gameState: { ...gameState!, monarch: 0 } })));
    const fade = animationOn(emblem())!;
    expect(glide.pause).toHaveBeenCalledOnce();
    expect(glide.cancel).not.toHaveBeenCalled();
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  it("starts label playback when the emblem is placed", () => {
    render(<><Plate /><MomentCueLayer /></>);
    mount({ phase: "label" });
    expect(useMomentCues.getState().cues[0].armed).toBeFalsy();
    settle();
    expect(useMomentCues.getState().cues[0].armed).toBe(true);
    // Reporting the same placement does not restart the animation.
    const before = useMomentCues.getState().cues[0];
    const appearance = animationOn(label());
    reportCuePocket(before.id, "label", true);
    expect(useMomentCues.getState().cues[0]).toBe(before);
    expect(animationOn(label())).toBe(appearance);
  });

  it("combines Effect Pacing with master speed and stops and skips cues at Instant", () => {
    const { setPacingMultiplier } = usePreferencesStore.getState();
    usePreferencesStore.setState({ animationSpeedMultiplier: 2 });
    setPacingMultiplier("effects", 0.5);
    const before = buildGameState({ players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1 })], seat_order: [0, 1] });
    commit(before, 1);
    render(<><Plate /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    settle();
    const grow = animationOn(label())!;
    expect(grow.playbackRate).toBe(1);
    act(() => setPacingMultiplier("effects", 1));
    expect(grow.playbackRate).toBe(0.5);
    act(() => setPacingMultiplier("effects", 0));
    expect(grow.cancel).toHaveBeenCalled();
    expect(useMomentCues.getState().cues).toEqual([]);
    commit({ ...before, monarch: 1, initiative: 1 }, 3, [{ type: "InitiativeTaken", data: { player_id: 1 } }]);
    expect(useMomentCues.getState().cues).toEqual([]);
  });

  it("reserves and names the badge at announcement, then swaps it for the retimed glide in the arrival frame", async () => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    const before = buildGameState({ players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1 })], seat_order: [0, 1] });
    commit(before, 1);
    render(<><Plate /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge).not.toBeVisible();
    expect(badge.parentElement).toHaveStyle({ pointerEvents: "none" });
    expect(badge.closest("[data-moment-badge-slot]")).not.toHaveAttribute("data-moment-bar-deferred");
    expect(badge.closest("[data-moment-badge-slot]")).not.toHaveStyle({ display: "none" });
    fireEvent.pointerMove(badge, { pointerType: "mouse" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    const box = badge.getBoundingClientRect();
    expect(momentSpot(1, "monarch")).toEqual({ x: 232, y: 20, size: 24 });
    settle();
    const grow = animationOn(label())!;
    expect(grow.endDelay).toBe(BIG_EMBLEM_MS.hold);
    await act(async () => { grow.finish(); });
    const glide = animationOn(emblem())!;
    expect(label()).toHaveAttribute("data-moment-phase", "fold");
    act(() => usePreferencesStore.setState({ animationSpeedMultiplier: 2 }));
    expect(animationOn(emblem())).toBe(glide);
    expect(glide.playbackRate).toBe(0.5);
    act(() => vi.advanceTimersByTime(BIG_CUE_MS.fold * 2));
    expect(badge).not.toBeVisible();
    expect(useMomentCues.getState().cues[0].arrived).toBeFalsy();

    await act(async () => { glide.finish(); });
    expect(badge).toBeVisible();
    expect(emblem()).not.toBeVisible();
    expect(screen.getByRole("img", { name: "Monarch" })).toBe(badge);
    expect(badge.getBoundingClientRect()).toEqual(box);
    fireEvent.pointerMove(badge, { pointerType: "mouse" });
    expect(screen.getByRole("tooltip")).toBeVisible();
    expect(useMomentCues.getState().cues[0].arrived).toBe(true);
    expect(label()).toHaveAttribute("data-moment-phase", "fold");
    expect(glide.endDelay).toBe(BIG_EMBLEM_MS.tail);
    expect(animationOn(emblem())).toBe(glide);
    await act(async () => { glide.finish(); });
    expect(label()).toBeNull();
  });
});

describe("badge visibility", () => {
  it("retires the former holder's label as soon as a third holder commits", () => {
    const before = gameStateFactory.withPlayers(0, 1, 2).build();
    commit({ ...before, monarch: 0 }, 1);
    function Plates() {
      const holder = useGameStore((state) => state.gameState?.monarch);
      return [0, 1, 2].map((seat) => (
        <div key={seat} data-player-hud={seat} data-box={`${80 + seat * 300} 0 280 40`}>
          {holder === seat && <MonarchBadge playerId={seat} />}
        </div>
      ));
    }
    render(<><Plates /><MomentCueLayer /></>);
    // Reduced motion takes the flight out of this regression; test the label hold itself.
    reduced = true;
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    drawFrame();
    const former = label();
    expect(former).toBeVisible();

    commit({ ...before, monarch: 2 }, 3, [{ type: "MonarchChanged", data: { player_id: 2 } }]);
    expect(former).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Monarch" }).closest("[data-player-hud]")).toHaveAttribute("data-player-hud", "2");
    drawFrame();
    expect(label()).toBeVisible();
    expect(label()).not.toBe(former);
  });

  function CommittedBadges() {
    const game = useGameStore((state) => state.gameState);
    return (
      <div data-player-hud="1" data-box="100 0 300 40">
        {game?.monarch === 1 && <MonarchBadge playerId={1} />}
        {game?.initiative === 1 && <InitiativeBadge playerId={1} />}
      </div>
    );
  }

  it.each<[string, (id: number) => void]>([
    ["speed zero", () => usePreferencesStore.setState({ animationSpeedMultiplier: 0 })],
    ["a hidden tab", () => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
    }],
    ["undo", () => useGameStore.setState({ pendingUndoId: 7 })],
    ["a skipped presentation", () => useAnimationStore.setState((s) => ({
      presentationCancellationGeneration: s.presentationCancellationGeneration + 1,
    }))],
    ["an abandoned presentation", () => useAnimationStore.setState((s) => ({
      abandonedSnapshotSeq: s.abandonedSnapshotSeq + 1,
    }))],
    ["a fold cut short", (id) => finishCuePhase(id, "fold")],
  ])("reveals the reserved badge when the glide ends early: %s", async (_name, stop) => {
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    render(<><CommittedBadges /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    move('[data-designation="monarch"]', "220 8 24 24");
    settle();
    await act(async () => { animationOn(label())!.finish(); });
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(label()).toHaveAttribute("data-moment-phase", "fold");
    expect(badge).not.toBeVisible();
    act(() => stop(useMomentCues.getState().cues[0].id));
    expect(badge).toBeVisible();
    expect(emblem()).toBeNull();
  });

  it("replaces an in-progress crown with the next holder's cue without carrying the old reservation over", async () => {
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    function Plates() {
      const holder = useGameStore((state) => state.gameState?.monarch);
      return [0, 1].map((seat) => (
        <div key={seat} data-player-hud={seat} data-box={`${100 + seat * 300} 0 280 40`}>
          {holder === seat && <MonarchBadge playerId={seat} />}
        </div>
      ));
    }
    render(<><Plates /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    const old = screen.getByRole("img", { name: "Monarch" });
    old.setAttribute("data-box", "520 8 24 24");
    settle();
    await act(async () => { animationOn(label())!.finish(); });
    expect(old).not.toBeVisible();

    commit({ ...before, monarch: 0 }, 3, [{ type: "MonarchChanged", data: { player_id: 0 } }]);
    expect(old).not.toBeInTheDocument();
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge.closest("[data-player-hud]")).toHaveAttribute("data-player-hud", "0");
    expect(badge).not.toBeVisible();
    act(() => cancelMomentCues());
    expect(badge).toBeVisible();
  });

  it("reveals the badge when the browser cancels the glide instead of finishing it", async () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({});
    await act(async () => { animationOn(label())!.finish(); });
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge).not.toBeVisible();
    await act(async () => { animationOn(emblem())!.abort(); });
    expect(badge).toBeVisible();
    expect(emblem()).toBeNull();
  });

  it("reveals the badge as an interrupted label starts its fade, before the flash", () => {
    useGameStore.setState({ gameMode: "local" });
    render(<><Plate /><MomentCueLayer /></>);
    show({});
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge).not.toBeVisible();
    act(() => useGameStore.setState({ waitingFor: {
      type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
    } }));
    expect(badge).toBeVisible();
    expect(label()).toBeVisible();
    expect(document.querySelector("[data-moment-glow]")).toBeNull();
  });

  it("reveals on layer unmount and does not replay a reconnect snapshot when the layer remounts", () => {
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    render(<CommittedBadges />);
    const layer = render(<MomentCueLayer />);
    const after = { ...before, monarch: 1 };
    commit(after, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge).not.toBeVisible();
    layer.unmount();
    expect(badge).toBeVisible();

    commit(after, 3);
    render(<MomentCueLayer />);
    settle();
    expect(badge).toBeVisible();
    expect(label()).toBeNull();
  });

  it.each([
    ["joining spectator", () => useGameStore.setState({ gameState: null, gameMode: "spectate" })],
    ["speed zero", () => usePreferencesStore.setState({ animationSpeedMultiplier: 0 })],
    ["a hidden tab", () => { vi.spyOn(document, "hidden", "get").mockReturnValue(true); }],
    // Deleting the fixture's override would expose Happy DOM's inherited Element.animate.
    ["no Web Animations API", () => { Object.defineProperty(HTMLElement.prototype, "animate", { value: undefined, configurable: true, writable: true }); }],
  ] as const)("shows the badge on announcement with %s", (_name, prepare) => {
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    prepare();
    render(<><CommittedBadges /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    expect(screen.getByRole("img", { name: "Monarch" })).toBeVisible();
    settle();
    expect(document.querySelector("[data-moment-overlay]")).toBeNull();
  });

  it.each(["before", "travel", "fold"] as const)("uses the still emblem and reveals the badge at Minimal VFX (%s)", async (when) => {
    const before = { ...gameStateFactory.withPlayers(0, 1).build(), monarch: 0 };
    commit(before, 1);
    usePreferencesStore.setState({ vfxQuality: when === "before" ? "minimal" : "full" });
    function OldHolder() {
      const holds = useGameStore((state) => state.gameState?.monarch === 0);
      return <div data-player-hud="0" data-box="600 400 200 40">{holds && <MonarchBadge playerId={0} />}</div>;
    }
    render(<><OldHolder /><CommittedBadges /><MomentCueLayer /></>);
    move('[data-player-hud="0"] [data-designation="monarch"]', "650 408 24 24");
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    move('[data-player-hud="1"] [data-designation="monarch"]', "220 8 24 24");
    const badge = document.querySelector('[data-player-hud="1"] [data-designation="monarch"]')!;
    const flight = () => document.querySelector("[data-moment-flight]");
    if (when === "before") expect(badge).toBeVisible();
    else expect(badge).not.toBeVisible();
    settle();
    if (when !== "before") {
      drawFrame();
      expect(flight()).toBeVisible();
    }
    if (when === "fold") {
      await act(async () => { animationOn(flight())!.finish(); });
      drawFrame();
      drawFrame();
      await act(async () => { animationOn(word())!.finish(); });
      const glide = animationOn(emblem())!;
      expect(glide.frames[0]).toHaveProperty("transform");

      act(() => usePreferencesStore.setState({ vfxQuality: "minimal" }));
      expect(badge).toBeVisible();
      expect(glide.pause).toHaveBeenCalledOnce();
      expect(animationOn(emblem())?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    } else {
      if (when === "travel") act(() => usePreferencesStore.setState({ vfxQuality: "minimal" }));
      expect(flight()).toBeNull();
      expect(badge).toBeVisible();
      const entrance = animationOn(label())!;
      expect(entrance.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
      await act(async () => { entrance.finish(); });
      expect(animationOn(emblem())).toBeUndefined();
      expect(animationOn(label())?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    }
  });

  it.each([false, true])("defers the arriving initiative out of the +N chip until the first fold, counting it only on landing (existing overflow: %s)", async (overflow) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      const row = this.querySelector("[data-plate-badges]");
      return row && row.children.length > 3 && !row.hasAttribute("data-badge-cap") ? 1000 : 100;
    });
    function Bar() {
      const holds = useGameStore((state) => state.gameState?.initiative === 1);
      return (
        <div data-player-hud="1" data-box="100 0 300 40">
          <PlayerBar playerId={1} label="Seat 1" tone="neutral" active={false} underAttack={false}
            step={{ step: "", phase: undefined, turn: "", tone: "text-slate-300" }} mana={null} nextUp={null}
            trailing={<>
              <span>First</span><span>Second</span><span>Third</span>
              {overflow && <MonarchBadge playerId={1} />}
              {holds && <InitiativeBadge playerId={1} />}
            </>}
          />
        </div>
      );
    }
    const before = { ...gameStateFactory.withPlayers(0, 1).build(), monarch: overflow ? 1 : undefined };
    commit(before, 1);
    render(<><Bar /><MomentCueLayer /></>);
    commit({ ...before, initiative: 1 }, 2, [{ type: "InitiativeTaken", data: { player_id: 1 } }]);
    const initiative = document.querySelector<HTMLElement>('[data-designation="initiative"]')!;
    const wrapper = initiative.closest("[data-moment-badge-slot]")!;
    expect(wrapper).toHaveAttribute("data-moment-bar-deferred");
    expect(wrapper).toHaveStyle({ display: "none" });
    expect(initiative).toHaveAttribute("data-moment-pending");
    const labelChip = screen.queryByTestId("bar-more-badges");
    if (overflow) {
      expect(labelChip).toBeVisible();
      expect(labelChip).toHaveTextContent("+1");
      expect(labelChip).toHaveAccessibleName("Bar details +1, Monarch");
      expect(labelChip).not.toHaveAttribute("data-moment-landing");
      expect(labelChip?.querySelector(".invisible")).toBeNull();
    } else {
      expect(labelChip).toBeNull();
    }
    settle();
    await act(async () => { animationOn(label())!.finish(); });
    const chip = screen.getByTestId("bar-more-badges");
    chip.setAttribute("data-box", "260 8 28 24");
    expect(wrapper).not.toHaveAttribute("data-moment-bar-deferred");
    expect(wrapper).not.toHaveStyle({ display: "none" });
    expect(initiative).toHaveAttribute("data-moment-pending");
    expect(chip).toHaveAttribute("data-moment-landing", "initiative");
    expect(chip).toHaveAccessibleName(overflow ? "Bar details +1, Monarch, Initiative" : "Bar details, Initiative");
    expect(chip.querySelector(".invisible")?.textContent).toBe(overflow ? "+2" : "+1");
    expect(chip).toHaveTextContent(overflow ? "+1" : "+0");
    if (!overflow) expect(chip).not.toBeVisible();
    const glide = animationOn(emblem())!;
    expect(glide.frames[0]?.transform).toBeDefined();
    expect(momentSpot(1, "initiative")).toEqual({ x: 274, y: 20, size: 24 });

    await act(async () => { glide.finish(); });
    expect(emblem()).not.toBeVisible();
    expect(chip).toBeVisible();
    expect(chip).toHaveTextContent(overflow ? "+2" : "+1");
    expect(momentSpot(1, "initiative")).toEqual({ x: 274, y: 20, size: 24 });
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "true");
  });

  it("defers a local phase bar badge through the label hold, admits it at the first fold, and reveals it only on arrival", async () => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[1, "Ada"]]) });
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    try {
      render(<><MonarchPhaseBar /><MomentAnnouncer /><MomentCueLayer /></>);
      commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
      expect(screen.getByRole("status")).toHaveTextContent("Ada is now the monarch.");
      const badge = document.querySelector<HTMLElement>('[data-designation="monarch"]')!;
      const wrapper = badge.closest<HTMLElement>("[data-moment-badge-slot]")!;
      expect(wrapper).toHaveAttribute("data-moment-bar-deferred");
      expect(wrapper).toHaveStyle({ display: "none", pointerEvents: "none" });
      expect(badge).toHaveAttribute("data-moment-pending", "");
      expect(badge.style.opacity).toBe("0");
      fireEvent.pointerMove(badge, { pointerType: "mouse" });
      expect(screen.queryByRole("tooltip")).toBeNull();

      settle();
      expect(label()).toHaveAttribute("data-moment-phase", "label");
      const cueId = useMomentCues.getState().cues[0]!.id;
      expect(wrapper).toHaveAttribute("data-moment-bar-deferred");
      expect(wrapper).toHaveStyle({ display: "none" });
      move('[data-player-hud="1"] [data-designation="monarch"]', "220 8 24 24");

      await act(async () => { animationOn(label())!.finish(); });
      expect(label()).toHaveAttribute("data-moment-phase", "fold");
      expect(wrapper).not.toHaveAttribute("data-moment-bar-deferred");
      expect(wrapper).not.toHaveStyle({ display: "none" });
      expect(badge).toHaveAttribute("data-moment-pending", "");
      expect(badge.style.opacity).toBe("0");
      const glide = animationOn(emblem())!;
      const rest = momentRestTarget(cueId);
      expect(rest, "the committed cue retains its measured resting position").not.toBeNull();
      if (!rest) throw new Error("The committed cue did not measure a resting position");
      expect(glide.frames.at(-1)!.transform)
        .toBe(`translate(${232 - rest.x}px, ${20 - rest.y}px) scale(${24 / rest.size})`);
      fireEvent.pointerMove(badge, { pointerType: "mouse" });
      expect(screen.queryByRole("tooltip")).toBeNull();

      await act(async () => { glide.finish(); });
      expect(badge).not.toHaveAttribute("data-moment-pending");
      expect(badge).toBeVisible();
      expect(wrapper).not.toHaveStyle({ pointerEvents: "none" });
      fireEvent.pointerMove(badge, { pointerType: "mouse" });
      expect(screen.getByRole("tooltip")).toBeVisible();
    } finally {
      useMultiplayerStore.setState({ playerNames });
    }
  });

  it("does not treat the deferred label slot as blocked, then reveals the badge when the fold route is blocked", async () => {
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    render(<><MonarchPhaseBar /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    move('[data-player-hud="1"] [data-designation="monarch"]', "220 8 24 24");
    settle();
    const badge = document.querySelector<HTMLElement>('[data-designation="monarch"]')!;
    const wrapper = badge.closest<HTMLElement>("[data-moment-badge-slot]")!;
    expect(wrapper).toHaveAttribute("data-moment-bar-deferred");
    const rest = momentRestTarget(useMomentCues.getState().cues[0]!.id);
    expect(rest, "the committed cue measured a resting position before the fold").not.toBeNull();
    if (!rest) throw new Error("The committed cue did not measure a resting position");
    const middleX = (rest.x + 232) / 2;
    const middleY = (rest.y + 20) / 2;
    el(`<div data-moment-obstacle data-box="${middleX - 16} ${middleY - 12} 32 24"></div>`);
    await act(async () => { animationOn(label())!.finish(); });
    expect(label()).toHaveAttribute("data-moment-phase", "fold");
    expect(wrapper).not.toHaveAttribute("data-moment-bar-deferred");
    expect(badge).not.toHaveAttribute("data-moment-pending");
    expect(badge).toBeVisible();
    expect(animationOn(emblem())?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  it("keeps the measured phase bar target locked until arrival and falls back when the badge moves", async () => {
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    render(<><MonarchPhaseBar /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    move('[data-player-hud="1"] [data-designation="monarch"]', "220 8 24 24");
    settle();
    await act(async () => { animationOn(label())!.finish(); });
    const glide = animationOn(emblem())!;
    expect(glide.frames[0]).toHaveProperty("transform");
    move('[data-player-hud="1"] [data-designation="monarch"]', "260 8 24 24");
    drawFrame();
    expect(emblem()).toBeNull();
    expect(label()).toBeNull();
    expect(screen.getByRole("img", { name: "Monarch" })).toBeVisible();
  });

  it.each(["interrupted", "cancelled"] as const)("releases the deferred phase bar badge when the label is %s", async (reason) => {
    useGameStore.setState({ gameMode: "local" });
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    render(<><MonarchPhaseBar /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    settle();
    const badge = document.querySelector<HTMLElement>('[data-designation="monarch"]')!;
    const wrapper = badge.closest<HTMLElement>("[data-moment-badge-slot]")!;
    expect(wrapper).toHaveAttribute("data-moment-bar-deferred");
    act(() => {
      if (reason === "interrupted") {
        useGameStore.setState({ waitingFor: {
          type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
        } });
      } else {
        cancelMomentCues();
      }
    });
    expect(wrapper).not.toHaveAttribute("data-moment-bar-deferred");
    expect(wrapper).not.toHaveStyle({ display: "none" });
    expect(badge).not.toHaveAttribute("data-moment-pending");
    expect(badge).toBeVisible();
  });

  it.each(["instant", "no WAAPI", "reduced", "minimal", "offboard"] as const)(
    "never defers a local phase bar badge behind unavailable flight: %s", (mode) => {
      const before = gameStateFactory.withPlayers(0, 1).build();
      commit(before, 1);
      if (mode === "instant") usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
      if (mode === "reduced") reduced = true;
      if (mode === "minimal") usePreferencesStore.setState({ vfxQuality: "minimal" });
      if (mode === "no WAAPI") {
        Object.defineProperty(HTMLElement.prototype, "animate", { value: undefined, configurable: true, writable: true });
      }
      if (mode === "offboard") delete document.body.dataset.boardGrid;
      render(<><MonarchPhaseBar /><MomentCueLayer /></>);
      commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
      settle();
      const badge = screen.getByRole("img", { name: "Monarch", hidden: true });
      const wrapper = badge.closest<HTMLElement>("[data-moment-badge-slot]")!;
      expect(wrapper).not.toHaveAttribute("data-moment-bar-deferred");
      expect(wrapper).not.toHaveStyle({ display: "none" });
      expect(badge).not.toHaveAttribute("data-moment-pending");
      expect(badge).toBeVisible();
    },
  );

  it.each(["on", "reduced", "off"] as const)("announces committed holders with motion %s, without waiting for the visual queue", (motion) => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[1, "Ada"]]) });
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    reduced = motion === "reduced";
    if (motion === "off") usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    try {
      render(<><button type="button">Other control</button><CommittedBadges /><MomentAnnouncer /><MomentCueLayer /></>);
      const focus = screen.getByRole("button", { name: "Other control" });
      focus.focus();
      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("aria-live", "polite");
      expect(status).toBeEmptyDOMElement();

      commit({ ...before, monarch: 1, initiative: 1 }, 2, [
        { type: "MonarchChanged", data: { player_id: 1 } },
        { type: "InitiativeTaken", data: { player_id: 1 } },
      ]);

      expect(status).toHaveTextContent("Ada is now the monarch.");
      expect(status).toHaveTextContent("Ada has the initiative.");
      expect(focus).toHaveFocus();
      expect(label()).toBeNull();
      const badge = screen.getByRole("img", { name: "Monarch" });
      if (motion === "on") expect(badge).not.toBeVisible();
      else expect(badge).toBeVisible();
    } finally {
      useMultiplayerStore.setState({ playerNames });
    }
  });

  it("announces the final holder from an unanimated receipt, but not an overtaken or history-only holder", () => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[0, "Ada"], [1, "Lin"]]) });
    const before = gameStateFactory.withPlayers(0, 1).build();
    commit(before, 1);
    try {
      render(<><MomentAnnouncer /><MomentCueLayer /></>);
      const status = screen.getByRole("status");
      const early = { type: "MonarchChanged", data: { player_id: 0 } } as const;
      const final = { type: "MonarchChanged", data: { player_id: 1 } } as const;
      act(() => useGameStore.getState().commitEngineSnapshot(
        { state: { ...before, monarch: 1 }, seq: 2, legalResult: buildLegalActionsResult() },
        { events: [early, final], announcedEvents: [early, final], presentEvents: false },
      ));
      expect(status).toHaveTextContent(/^Lin is now the monarch\.$/);
      act(() => useGameStore.getState().commitEngineSnapshot(
        { state: { ...before, monarch: 0 }, seq: 3, legalResult: buildLegalActionsResult() },
        { events: [early], announcedEvents: [] },
      ));
      expect(status).toBeEmptyDOMElement();
    } finally {
      useMultiplayerStore.setState({ playerNames });
    }
  });

  it("keeps only the latest line per designation across batched commits and clears on silent replacement", () => {
    const { playerNames } = useMultiplayerStore.getState();
    useMultiplayerStore.setState({ playerNames: new Map([[0, "Ada"], [1, "Lin"]]) });
    const before = { ...gameStateFactory.withPlayers(0, 1).build(), turn_number: 2 };
    commit(before, 1);
    try {
      render(<MomentAnnouncer />);
      const status = screen.getByRole("status");
      const after = { ...before, monarch: 1, initiative: 0 };
      act(() => {
        commit({ ...after, monarch: 0 }, 2, [
          { type: "MonarchChanged", data: { player_id: 0 } },
          { type: "InitiativeTaken", data: { player_id: 0 } },
        ]);
        commit(after, 3, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
      });
      expect(status).toHaveTextContent("Ada has the initiative.");
      expect(status).toHaveTextContent("Lin is now the monarch.");
      expect(status).not.toHaveTextContent("Ada is now the monarch.");

      commit({ ...after, turn_number: 3 }, 4);
      expect(status).toHaveTextContent("Lin is now the monarch.");

      commit(after, 5);
      expect(status).toBeEmptyDOMElement();
    } finally {
      useMultiplayerStore.setState({ playerNames });
    }
  });

  it.each([false, true])("only holds back the flying crown; initiative paints and then flashes (reduced at flash: %s)", async (reduceFlash) => {
    const before = buildGameState({
      players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1 })], seat_order: [0, 1], monarch: 0, initiative: 0,
    });
    commit(before, 1);
    function OldHolder() {
      const holds = useGameStore((state) => state.gameState?.monarch === 0);
      return <div data-player-hud="0" data-box="600 400 200 40">{holds && <MonarchBadge playerId={0} />}</div>;
    }
    render(<><OldHolder /><CommittedBadges /><MomentCueLayer /></>);
    const oldBadge = screen.getByRole("img", { name: "Monarch" });
    expect(oldBadge).toBeVisible();
    const flight = (kind: string) => document.querySelector(`[data-moment-flight="${kind}"]`);

    commit({ ...before, monarch: 1, initiative: 1 }, 2, [
      { type: "MonarchChanged", data: { player_id: 1 } },
      { type: "InitiativeTaken", data: { player_id: 1 } },
    ]);
    const badge = document.querySelector<HTMLElement>('[data-designation="initiative"]')!;
    expect(badge).toBeVisible();
    expect(oldBadge).not.toBeInTheDocument();
    const crown = screen.getByRole("img", { name: "Monarch" });
    expect(crown).not.toBeVisible();
    expect(flight("initiative")).toBeNull();
    move('[data-designation="monarch"]', "220 8 24 24");
    move('[data-designation="initiative"]', "250 8 24 24");

    settle();
    drawFrame();
    expect(flight("monarch")).toBeVisible();
    expect(badge).toBeVisible();
    await act(async () => { animationOn(flight("monarch"))!.finish(); });
    drawFrame();
    drawFrame();
    expect(label()).toHaveAttribute("data-moment-cue", "monarch");
    await act(async () => { animationOn(word())!.finish(); });
    const glide = animationOn(emblem())!;
    await act(async () => { glide.finish(); });
    expect(crown).toBeVisible();
    expect(emblem()).not.toBeVisible();
    expect(badge).toBeVisible();
    reduced = reduceFlash;
    await act(async () => { glide.finish(); });

    drawFrame();
    const glow = document.querySelector<HTMLElement>('[data-moment-glow="initiative"]')!;
    expect(glow).toBeVisible();
    expect(glow.parentElement).toBe(badge);
    expect(label()).toBeNull();
    expect(flight("initiative")).toBeNull();
    expect(badge).toBeVisible();
    const flash = animationOn(glow)!;
    expect(flash.frames.some(({ transform }) => transform !== undefined)).toBe(!reduceFlash);
    await act(async () => { flash.finish(); });
    expect(glow.isConnected).toBe(false);
    expect(badge).toBeVisible();
  });

  it("flashes the existing initiative badge immediately on a same-holder event", () => {
    const before = { ...gameStateFactory.withPlayers(0, 1).build(), initiative: 1 };
    commit(before, 1);
    render(<><CommittedBadges /><MomentCueLayer /></>);
    const badge = screen.getByRole("img", { name: "Initiative" });
    badge.setAttribute("data-box", "220 8 24 24");
    commit(before, 2, [{ type: "InitiativeTaken", data: { player_id: 1 } }]);
    const flash = document.querySelector('[data-moment-glow="initiative"]');
    expect(flash).toBeVisible();
    expect(flash?.parentElement).toBe(badge);
    expect(label()).toBeNull();
    expect(badge).toBeVisible();
  });

  it.each([null, 0])("flashes once instead of deferring an off-board cue from holder %s", async (monarch) => {
    const before = { ...gameStateFactory.withPlayers(0, 1).build(), monarch };
    commit(before, 1);
    render(<><CommittedBadges /><MomentCueLayer /></>);
    delete document.body.dataset.boardGrid;
    const board = el('<div data-board-grid data-box="0 0 100 40"></div>');
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    const badge = screen.getByRole("img", { name: "Monarch" });
    badge.setAttribute("data-box", "220 8 24 24");
    drawFrame();
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-flight]")).toBeNull();
    const flash = document.querySelector("[data-moment-glow]");
    expect(flash?.parentElement).toBe(badge);
    expect(badge).toBeVisible();
    board.dataset.box = "0 0 1024 768";
    await act(async () => { animationOn(flash)!.finish(); });
    drawFrame();
    expect(useMomentCues.getState().cues).toEqual([]);
    expect(badge).toBeVisible();
  });
});

describe("a travelling cue", () => {
  function phoneTransfer() {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40">
      <span data-designation="monarch" data-box="163 762 24 24"></span>
    </div>`);
    render(<MomentCueLayer />);
    show({ phase: "travel", from: departure({ x: 175, y: 100, size: 24 }), queuedAt: performance.now() });
    drawFrame();
  }

  it("flies over pile and stack counts", () => {
    el(`<div data-battlefield-row="creatures">
      <button data-permanent-count="pile" data-box="163 350 24 24">×2</button>
      <button data-permanent-count="fan" data-box="163 400 24 24">×3</button>
    </div>`);
    phoneTransfer();
    expect(document.querySelector("[data-moment-flight]")).toBeVisible();
    expect(momentRouteClears({ x: 175, y: 100, size: 24 }, momentRestTarget(1)!, 1, true)).toBe(true);
  });

  function permanentWithButton(mark: string) {
    el(`<div data-battlefield-row="creatures">
      <div data-permanent-card="7" data-box="155 390 80 110">
        <button ${mark} data-box="163 400 24 24">Details</button>
      </div>
    </div>`);
  }

  it.each(["data-keyword-badge", "data-status-badge", "data-attachment-control", ""])(
    "flies over a button on a permanent (%s)", (mark) => {
      permanentWithButton(mark);
      phoneTransfer();
      expect(document.querySelector("[data-moment-flight]")).toBeVisible();
    },
  );

  it("only flashes the badge when the marked permanent can be chosen as an attacker", () => {
    permanentWithButton("data-keyword-badge");
    useGameStore.setState({ gameMode: "local", waitingFor: {
      type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
    } });
    phoneTransfer();
    expect(document.querySelector("[data-moment-flight]")).toBeNull();
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow='monarch']")).toBeVisible();
  });

  it("opens in place rather than crossing a row button outside a permanent", () => {
    el('<div data-battlefield-row="creatures"><button data-box="163 400 24 24">Choose</button></div>');
    phoneTransfer();
    expect(document.querySelector("[data-moment-flight]")).toBeNull();
    expect(label()).toBeVisible();
  });

  it.each([PlanechasePanel, ArchenemyPanel])("keeps the flight and resting emblem off %s content", (Panel) => {
    useGameStore.setState({ gameState: buildGameState({ derived: {
      planechase: { planar_deck_count: 1, current_roll_cost: { type: "NoCost" }, can_roll: false },
      archenemy: { archenemy: 0, scheme_deck_count: 1 },
    } }) });
    const panel = render(<Panel />).container.firstElementChild!;
    panel.setAttribute("data-box", "100 350 260 140");
    panel.querySelector("button")?.setAttribute("data-box", "290 450 60 30");
    const badge = { x: 175, y: 100, size: 24 };
    const plate = new DOMRect(65, 700, 220, 40);
    const rest = () => placePhoneSeatMoment(plate, { width: 90, height: 28 }, "bottom");
    expect(rest()).not.toBeNull();
    expect(momentRouteClears(badge, { x: 175, y: 616, size: 72 }, 1, true)).toBe(false);
    panel.setAttribute("data-box", "100 540 260 140");
    expect(rest()).toBeNull();
  });

  it("flies from the vacated badge when the old holder's turn text recentres into its edge", async () => {
    el(`<div data-player-hud="0" data-box="100 640 800 40">
      <span class="two-mains-who" data-box="308 650 90 20">Your turn</span>
    </div>`);
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    const spot = { x: 300, y: 660, size: 24 };
    show({ phase: "travel", from: departure(spot), queuedAt: performance.now() });
    drawFrame();
    const flight = document.querySelector("[data-moment-flight='monarch']");
    expect(flight).toBeVisible();
    await act(async () => { animationOn(flight)!.finish(); });
    drawFrame();
    drawFrame();
    expect(label()).toBeVisible();
    expect(word()).toHaveTextContent("Monarch");
  });

  it("still blocks a sibling button in the vacated badge space", () => {
    el(`<div data-player-hud="0" data-box="100 640 800 40">
      <button data-box="308 650 90 20">Undo</button>
    </div>`);
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    show({ phase: "travel", from: departure({ x: 300, y: 660, size: 24 }), queuedAt: performance.now() });
    drawFrame();
    expect(document.querySelector("[data-moment-flight]")).toBeNull();
    expect(label()).toBeVisible();
  });

  it("replaces an own-plate phone transfer with a flash when its destination becomes blocked", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40"><span data-designation="monarch" data-box="200 762 24 24"></span></div>');
    render(<MomentCueLayer />);
    show({ phase: "travel", from: departure({ x: 50, y: 400, size: 24 }), queuedAt: performance.now() });
    drawFrame();
    const target = momentRestTarget(1)!;
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='monarch']")!;
    const animation = animationOn(flight)!;
    expect(flight).toBeVisible();

    const control = el(`<button data-hand-chip data-box="${target.x - 20} ${target.y - 10} 40 20">View full hand</button>`);
    await act(async () => { animation.finish(); });
    drawFrame();
    expect(flight.closest("[data-moment-overlay]")).toHaveClass("z-0");
    const fade = animationOn(flight)!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(animation.cancel).not.toHaveBeenCalled();
    await act(async () => { fade.finish(); });
    expect(momentRestTarget(1)).toBeNull();
    expect(flight.isConnected).toBe(false);
    expect(document.querySelector("[data-moment-glow='monarch']")).toBeVisible();
    expect(label()).toBeNull();

    control.remove();
    drawFrame();
    expect(flight.isConnected).toBe(false);
    expect(label()).toBeNull();
  });

  it("defers the stationary decision until the travelling label, keeping the badge reserved to the glide", async () => {
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    // A transient control blocks the fold route during travel only.
    const obstacle = el('<div data-moment-obstacle data-box="0 40 1024 20"></div>');
    show({ phase: "travel", from: departure({ x: 50, y: 200, size: 24 }), queuedAt: performance.now() });
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(label()).toBeNull();
    expect(badge).not.toBeVisible();
    expect(useMomentCues.getState().cues[0].foldInPlace).toBeFalsy();

    obstacle.remove();
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='monarch']")!;
    await act(async () => { animationOn(flight)!.finish(); });
    drawFrame();
    drawFrame();
    expect(label()).toHaveAttribute("data-moment-cue", "monarch");
    expect(badge).not.toBeVisible();

    await act(async () => { animationOn(word())!.finish(); });
    const glide = animationOn(emblem())!;
    expect(glide.frames[0]).toHaveProperty("transform");
    expect(badge).not.toBeVisible();
    await act(async () => { glide.finish(); });
    expect(badge).toBeVisible();
    expect(emblem()).not.toBeVisible();
  });

  it("still settles a blocked travelling fold into a stationary flash once the label is ready", async () => {
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    el('<div data-moment-obstacle data-box="0 40 1024 20"></div>');
    show({ phase: "travel", from: departure({ x: 50, y: 200, size: 24 }), queuedAt: performance.now() });
    const badge = screen.getByRole("img", { name: "Monarch" });
    expect(badge).not.toBeVisible();

    const flight = document.querySelector<HTMLElement>("[data-moment-flight='monarch']")!;
    await act(async () => { animationOn(flight)!.finish(); });
    drawFrame();
    drawFrame();
    expect(label()).toBeVisible();
    expect(badge).toBeVisible();
    expect(useMomentCues.getState().cues[0].foldInPlace).toBe(true);

    await act(async () => { animationOn(word())!.finish(); });
    expect(animationOn(emblem())?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  it("paints the incoming initiative endpoint before handing off to the label", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const before = buildGameState({ players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1 })], seat_order: [0, 1], initiative: 0 });
    commit(before, 1);
    el('<div data-player-hud="0" data-box="600 400 200 40"></div>');
    render(<><Plate /><MomentCueLayer /></>);
    commit({ ...before, initiative: 1 }, 2, [{ type: "InitiativeTaken", data: { player_id: 1 } }]);
    settle();
    drawFrame();
    const flight = document.querySelector("[data-moment-flight='initiative']")!;
    const animation = animationOn(flight)!;
    act(() => vi.advanceTimersByTime(CUE_PHASE_MS.travel));
    expect(flight.isConnected).toBe(true);
    expect(label()).toBeNull();
    await act(async () => { animation.finish(); });
    drawFrame();
    expect(flight.isConnected).toBe(true);
    drawFrame();
    expect(flight.isConnected).toBe(false);
    expect(label()).toHaveAttribute("data-moment-cue", "initiative");
  });

  it("lands at the big emblem's rest spot so the word fades in there", () => {
    render(<><Plate /><MomentCueLayer /></>);
    mount({ phase: "travel", from: departure({ x: 50, y: 200, size: 24 }), queuedAt: performance.now() });
    settle();
    drawFrame();
    const target = momentRestTarget(1);
    expect(target).not.toBeNull();
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='monarch']")!;
    expect(flight).not.toBeNull();
    const landing = animationOn(flight)!;
    expect(landing.frames.at(-1)!.transform).toBe(`translate(${target!.x - target!.size / 2}px, ${target!.y - target!.size / 2}px) scale(1)`);
    // The flight is drawn at the emblem's size, not the badge's 24px.
    expect(parseFloat(flight.style.width)).toBe(target!.size);
    expect(target!.size).toBeGreaterThan(24);
    // The emblem and its word stay hidden while the flight is the one symbol.
    expect(label()).toBeNull();
    expect(animationOn(word())).toBeUndefined();
  });

  it("grows the word in and keeps the emblem on the spot when the flight arrives", () => {
    render(<><Plate /><MomentCueLayer /></>);
    const from = departure({ x: 50, y: 200, size: 24 });
    const queuedAt = performance.now();
    mount({ phase: "travel", from, queuedAt });
    settle();
    expect(animationOn(word())).toBeUndefined();
    mount({ phase: "label", from, queuedAt });
    const big = label()!;
    // The emblem is already at rest: only the word grows in.
    expect(animationOn(big)).toBeUndefined();
    const fadeIn = animationOn(word())!;
    expect(fadeIn.duration).toBe(BIG_EMBLEM_MS.appear);
    expect(fadeIn.easing).toBe("cubic-bezier(.42,0,.58,1)");
    expect(fadeIn.frames).toEqual([{ opacity: 0, transform: "scale(0.86)" }, { opacity: 1, transform: "scale(1)" }]);
  });

  it.each([
    { change: "moved", when: "before arrival" },
    { change: "covered", when: "before arrival" },
    { change: "covered", when: "after the first clear finished frame" },
    { change: "splitter", when: "after the first clear finished frame" },
  ])("fades at the fixed desktop endpoint when it is $change $when", async ({ change, when }) => {
    render(<><Plate /><MomentCueLayer /><ColumnEdgeHandle onResizeStart={vi.fn()} onResizeEnd={vi.fn()} /></>);
    const from = departure({ x: 50, y: 200, size: 24 });
    const queuedAt = performance.now();
    show({ phase: "travel", moment: "initiative", from, queuedAt });
    drawFrame();
    const target = momentRestTarget(1)!;
    const flight = document.querySelector("[data-moment-flight='initiative']");
    const animation = animationOn(flight)!;
    const endpoint = `translate(${target.x - target.size / 2}px, ${target.y - target.size / 2}px) scale(1)`;
    expect(animation.frames.at(-1)?.transform).toBe(endpoint);

    const block = () => {
      if (change === "moved") move("[data-player-hud='1']", "400 0 300 40");
      else if (change === "splitter") move("[role='separator']", `${target.x} ${target.y} 12 12`);
      else el(`<button data-box="${target.x} ${target.y} 12 12"></button>`);
    };
    if (when === "before arrival") block();
    drawFrame();
    expect(momentRestTarget(1)).toEqual(target);
    expect(animationOn(flight)).toBe(animation);
    expect(animation.frames.at(-1)?.transform).toBe(endpoint);
    await act(async () => { animation.finish(); });
    if (when === "before arrival") {
      drawFrame();
      drawFrame();
    } else {
      drawFrame();
      expect(label(), "the endpoint's first clear finished frame does not hand off yet").toBeNull();
      expect(animationOn(flight), "no endpoint fade starts while the handoff is clear").toBe(animation);
      block();
      drawFrame();
    }
    expect(label()).toBeNull();
    const fade = animationOn(flight)!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(animation.cancel).not.toHaveBeenCalled();
    await act(async () => { fade.finish(); });
    expect(momentRestTarget(1)).toBeNull();
    expect(flight).not.toBeInTheDocument();
  });

  it.each(["rejected landing", "mid-flight choice"])("keeps a %s still and badge-only when reduced motion starts during the fade", async (reason) => {
    const changes = new EventTarget();
    vi.stubGlobal("matchMedia", (media: string) => ({
      media, get matches() { return media.includes("reduced-motion") && reduced; },
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }));
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 24 24");
    show({ phase: "travel", from: departure({ x: 50, y: 200, size: 24 }), queuedAt: performance.now() });
    drawFrame();
    const target = momentRestTarget(1)!;
    const flight = document.querySelector("[data-moment-flight]");
    const motion = animationOn(flight)!;
    if (reason === "rejected landing") {
      const button = el(`<button data-box="${target.x - 10} ${target.y - 10} 20 20"></button>`);
      await act(async () => { motion.finish(); });
      drawFrame();
      drawFrame();
      button.remove();
    } else {
      motion.currentTime = motion.duration / 2;
      act(() => useGameStore.setState({ gameMode: "local", waitingFor: {
        type: "DeclareAttackers", data: { player: 0, valid_attacker_ids: [7] },
      } }));
      act(() => useGameStore.setState({ waitingFor: null }));
    }
    const fade = animationOn(flight)!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    reduced = true;
    act(() => { changes.dispatchEvent(new Event("change")); });
    if (reason === "mid-flight choice") expect(motion.playState).toBe("paused");
    expect(label()).toBeNull();
    await act(async () => { fade.finish(); });
    expect(document.querySelector("[data-moment-glow='monarch']")).toBeVisible();
  });

  it("opens the label in place when the old plate is missing", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "travel", from: departure(null) });
    drawFrame();
    expect(useMomentCues.getState().cues[0].phase).toBe("label");
    expect(useMomentCues.getState().cues[0].from).toBeUndefined();
  });

  it("only lights the badge up when the same player gets it again and leaves when that flash finishes", async () => {
    const before = { ...gameStateFactory.withPlayers(0, 1).build(), monarch: 1 };
    commit(before, 1);
    render(<><Plate /><MomentCueLayer /></>);
    move('[data-designation="monarch"]', "220 8 16 16");
    commit(before, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    const glow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']")!;
    expect(glow.parentElement).toBe(screen.getByRole("img", { name: "Monarch" }));
    expect(glow.style.boxShadow).toContain("inset");
    for (const { transform } of animationOn(glow)!.frames) {
      expect(Number(/^scale\(([\d.]+)\)$/.exec(String(transform))?.[1])).toBeLessThanOrEqual(1);
    }
    move('[data-designation="monarch"]', "320 8 16 16");
    drawFrame();
    expect(glow.parentElement).toHaveAttribute("data-box", "320 8 16 16");
    expect(label()).toBeNull();
    await act(async () => { animationOn(glow)!.finish(); });
    expect(glow.isConnected).toBe(false);
  });

  it.each(["before", "during"] as const)("finishes a crown flash admitted %s a fit hold without leaving ink on the still badge", async (admitted) => {
    const state = { ...gameStateFactory.withPlayers(0, 1).build(), monarch: 1 };
    commit(state, 1);
    render(<><Plate /><MomentCueLayer /></>);
    const live = screen.getByRole("img", { name: "Monarch" });
    const glowSelector = "[data-moment-glow='monarch']";
    const heldAtAdmission = admitted === "during" ? holdCrownPicture(live) : null;
    commit(state, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
    if (!heldAtAdmission) {
      const liveRing = document.querySelector(glowSelector);
      expect(liveRing?.parentElement).toBe(live);
      animationOn(liveRing)!.currentTime = 300;
    }
    const { picture, copyBadge } = heldAtAdmission ?? holdCrownPicture(live);
    drawFrame();
    const heldRing = document.querySelector(glowSelector);
    expect(heldRing?.parentElement).toBe(copyBadge);
    expect(heldRing).toBeVisible();
    expect(heldRing).toHaveClass("pointer-events-none");
    const playback = animationOn(heldRing)!;
    expect(playback.currentTime).toBe(admitted === "before" ? 300 : 0);
    expect(playback.frames.map(({ opacity }) => opacity)).toEqual([0, 1, 0]);

    await act(async () => { playback.finish(); });
    expect(picture).toBeInTheDocument();
    expect(copyBadge).toBeVisible();
    expect(document.querySelector(glowSelector)).toBeNull();
    expect(copyBadge.querySelector("[data-moment-overlay], [style*='box-shadow']")).toBeNull();
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-flight]")).toBeNull();
  });

  it("continues the same glow clock across a still seat picture and back onto the live badge", async () => {
    render(<><Plate /><MomentCueLayer /></>);
    const live = screen.getByRole("img", { name: "Monarch" });
    live.setAttribute("data-box", "220 8 24 24");
    show({ phase: "glow", badgeOnly: true });
    const firstGlow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']");
    expect(firstGlow?.parentElement).toBe(live);
    const first = animationOn(firstGlow)!;
    first.currentTime = 300;

    const { copyBadge, release } = holdCrownPicture(live);
    settle();
    const stillGlow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']");
    expect(stillGlow?.parentElement).toBe(copyBadge);
    const stillAnimation = animationOn(stillGlow)!;
    expect(stillAnimation.currentTime).toBe(300);

    // Returning to the live badge keeps the same clock, including a rate change made while covered.
    stillAnimation.currentTime = 520;
    act(() => usePreferencesStore.setState({ animationSpeedMultiplier: 2 }));
    expect(stillAnimation.playbackRate).toBe(0.5);
    release();
    settle();
    const liveGlow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']");
    expect(liveGlow?.parentElement).toBe(live);
    const resumed = animationOn(liveGlow)!;
    expect(resumed.currentTime).toBe(520);
    expect(resumed.playbackRate).toBe(0.5);

    // The resumed ring finishes the cue exactly once.
    await act(async () => { resumed.finish(); });
    expect(useMomentCues.getState().cues).toEqual([]);
    expect(document.querySelector("[data-moment-glow]")).toBeNull();
  });
});

describe("big emblem placement", () => {
  it("uses only the visible plate for rest and proxy when the life total is clipped", () => {
    el(`<div style="overflow-x:hidden" data-box="100 0 100 40">
      <div data-player-hud="1" data-box="50 0 200 40">
        <span data-life-total="1" data-box="199 8 30 24">20</span>
      </div>
    </div>`);
    expect(momentRestAnchor(1, false)?.box).toMatchObject({ left: 100, width: 100 });
    expect(momentSpot(1, "monarch")).toEqual({ x: 150, y: 20, size: 24 });
    move('[data-player-hud="1"]', "200 0 200 40");
    expect(momentRestAnchor(1, false)).toBeNull();
    expect(momentSpot(1, "monarch")).toBeNull();
  });

  it("reserves only visible controls and cards, clipping before the hand hover allowance", () => {
    el(`<div style="overflow-y:hidden" data-box="0 100 300 80">
      <button data-box="0 80 40 20"></button>
      <div data-permanent-card data-box="50 160 60 90"></div>
      <div data-hand-card data-box="120 180 60 90"></div>
    </div>`);
    expect(momentKeepsOut()).toEqual([]);
    expect(momentTableKeepsOut()).toEqual([new DOMRect(50, 160, 60, 20)]);
  });

  it.each([
    { text: "life", markup: '<span data-life-total="0" data-box="80 140 40 24">20</span>', phone: true },
    { text: "name", markup: '<div data-hud-name-row><span title="You" data-box="80 140 40 24">You</span></div>', phone: false },
  ])("reserves the held HUD's $text ink without blocking its own badge route", ({ markup, phone }) => {
    const live = el(`<div data-player-hud="0">${markup}</div>`);
    const picture = el('<div data-seat-hold></div>');
    const copy = live.cloneNode(true) as HTMLElement;
    picture.append(copy);
    const originals = [live, ...live.querySelectorAll("*")];
    [copy, ...copy.querySelectorAll("*")].forEach((node, index) => {
      markPictured(node, originals[index]!);
      node.removeAttribute("data-player-hud");
      node.removeAttribute("data-life-total");
      node.removeAttribute("data-hud-name-row");
    });
    live.style.opacity = "0";
    live.replaceChildren();

    const pocket = { left: 80, top: 140, width: 40, height: 24 };
    expect(momentKeepsOut()).toEqual([new DOMRect(80, 140, 40, 24)]);
    expect(boardControlsClear(pocket, false)).toBe(false);
    expect(boardControlsClear(pocket, true)).toBe(!phone);
    const badge = { x: 100, y: 20, size: 24 };
    const rest = { x: 100, y: 300, size: 60 };
    expect(momentRouteClears(badge, rest, 1, false), "a different seat's route must clear the painted text").toBe(false);
    expect(momentRouteClears(badge, rest, 0, false), "passive text on the badge's own plate does not block transit").toBe(true);
  });

  it("keeps a held seat's painted marker-stripped card out of the desktop resting pocket", () => {
    const liveContent = el(`<div data-box="0 200 700 500">
      <div class="permanent-card-face" data-permanent-card="7" data-object-id="7" data-box="230 580 160 100"></div>
    </div>`);
    const liveCard = liveContent.querySelector<HTMLElement>(".permanent-card-face")!;
    const copy = liveContent.cloneNode(true) as HTMLElement;
    const copyCard = copy.querySelector<HTMLElement>(".permanent-card-face")!;
    copyCard.removeAttribute("data-permanent-card");
    copyCard.removeAttribute("data-object-id");
    const picture = document.createElement("div");
    picture.setAttribute("data-seat-hold", "");
    markPictured(copy, liveContent);
    markPictured(copyCard, liveCard);
    picture.append(copy);
    document.body.append(picture);
    liveContent.style.opacity = "0";
    liveCard.remove();
    expect(liveCard.isConnected).toBe(false);

    const card = new DOMRect(230, 580, 160, 100);
    const plate = new DOMRect(200, 680, 300, 40);
    const name = { width: 80, height: 28 };
    const spot = { x: 350, y: 700, size: 24 };
    const overlaps = (place: { left: number; top: number; width: number; height: number }) =>
      place.left < card.right && place.left + place.width > card.left
      && place.top < card.bottom && place.top + place.height > card.top;
    const free = placeBigMoment(spot, plate, name, [], [], "bottom");
    expect(free).not.toBeNull();
    expect(overlaps(free!)).toBe(true);
    const placed = placeBigMoment(spot, plate, name, [], momentTableKeepsOut(), "bottom");
    expect(placed).not.toBeNull();
    expect(overlaps(placed!)).toBe(false);
    expect(momentTableKeepsOut()).toEqual([card]);
  });

  it("prefers the rendered header on desktop and the tab for a phone's opponent rest pocket", () => {
    const tab = el('<div data-opponent-strip><button data-player-hud="1" data-box="0 0 40 40"></button></div>').firstElementChild;
    const header = el('<div data-player-hud="1" data-box="75 40 200 60"></div>');
    expect(seatPlate(1)).toBe(header);
    expect(momentRestAnchor(1, false)?.element).toBe(header);
    expect(momentRestAnchor(1, true)?.element).toBe(tab);
    header.removeAttribute("data-box");
    expect(seatPlate(1)).toBe(tab);
  });

  it("never replaces phone flight frames when the plate moves and fades at the original target", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 240 40"><div data-hud-plate data-box="65 754 220 40"></div></div>');
    render(<MomentCueLayer />);
    const from = departure({ x: 70, y: 60, size: 24 });
    mount({ phase: "travel", moment: "initiative", from, queuedAt: performance.now() });
    settle();
    drawFrame();
    const target = momentRestTarget(1);
    expect(target).toEqual({ x: 175, y: 670, size: 72 });
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='initiative']")!;
    const animation = animationOn(flight)!;
    const replace = vi.spyOn(animation.effect, "setKeyframes");
    expect(animation.frames.at(-1)?.transform).toBe("translate(139px, 634px) scale(1)");
    move("[data-hud-plate]", "102 754 220 40");
    drawFrame();
    drawFrame();
    expect(momentRestTarget(1)).toEqual(target);
    expect(animationOn(flight)).toBe(animation);
    await act(async () => { animation.finish(); });
    drawFrame();
    drawFrame();
    expect(replace).not.toHaveBeenCalled();
    expect(animation.frames.at(-1)?.transform).toBe("translate(139px, 634px) scale(1)");
    expect(animationOn(flight)?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(label()).toBeNull();
  });

  it("ignores a small phone shift and a new adjacent badge, up to half the emblem from the original centre", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const plate = el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40"></div>');
    render(<MomentCueLayer />);
    show({});
    const entrance = animationOn(label());
    plate.insertAdjacentHTML("beforeend", '<span data-designation="monarch" data-box="285 762 24 24"></span>');
    for (const left of [75, 101]) {
      plate.dataset.box = `${left} 754 220 40`;
      drawFrame();
      expect(label()).toHaveStyle({ left: "130px", top: "634px" });
      expect(animationOn(label())).toBe(entrance);
    }
  });

  it("fades in place and flashes when a battlefield button enters the held phone pocket", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40">
      <span data-designation="monarch" data-box="200 762 24 24"></span>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    el('<button data-box="165 660 20 20">Attachments</button>');
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toHaveAttribute("data-designation", "monarch");
  });

  it("uses the full phone size and the same offset above a plate with creatures", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-permanent-card data-box="0 400 390 340"></div>');
    const place = placePhoneSeatMoment(new DOMRect(65, 754, 240, 40), { width: 116, height: 28 }, "bottom");
    expect(place).toMatchObject({
      left: 127, top: 634, size: 72, originX: 58, originY: 36, stacked: true, showName: true,
    });
  });

  it("rests below an opponent tab and shifts inward only by the overflow", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left: 274, top: 156, size: 72, originX: 58, originY: 36 });
  });

  it("keeps the short-screen opponent cue inside the viewport", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 300);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="300 165 90 40">
        <span data-designation="monarch" data-box="350 175 16 16"></span>
      </button>
      <button data-player-hud="2" data-box="0 165 90 40">Left</button>
    </div>`);
    render(<MomentCueLayer />);
    show({});

    expect(label()).toBeVisible();
    expect(label()).toHaveStyle({ left: "210px", top: "192px", height: "108px" });
    expect(label()).toHaveClass("pointer-events-none");
  });

  it("rests below the tab, then fades and flashes its inline badge instead of landing on the button", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="300 104 90 40">
        <span data-designation="monarch" data-box="337.25 116.25 15.5 15.5"></span>
      </button>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    const rest = momentRestTarget(1)!;
    expect(rest.y).toBe(192);
    expect(momentSpot(1, "monarch")).toEqual({ x: 345, y: 124, size: 20 });
    mount({ phase: "fold" });

    const fade = animationOn(emblem())!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    await act(async () => { fade.finish(); });
    expect(label()).toBeNull();
    expect(document.querySelector("button [data-designation] > [data-moment-glow]")).toBeVisible();
  });

  it("keeps a held pocket through opponent tab reflow only while it belongs to the same seat", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="0 20 120 40">
        <span data-designation="monarch" data-box="48 28 24 24"></span>
      </button>
      <button data-player-hud="2" data-box="120 20 120 40"></button>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    expect(label()).toHaveStyle({ left: "15px" });
    move('[data-player-hud="1"]', "0 20 100 40");
    drawFrame();
    expect(label()).toHaveStyle({ left: "15px" });
    move('[data-player-hud="1"]', "0 20 50 40");
    move('[data-designation="monarch"]', "13 28 24 24");
    move('[data-player-hud="2"]', "50 20 50 40");
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toHaveAttribute("data-box", "13 28 24 24");
  });

  it("flashes the remaining header badge when the owning phone tab disappears", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const strip = el('<div data-opponent-strip><button data-player-hud="1" data-box="0 20 120 40"></button></div>');
    el(`<div data-player-hud="1" data-box="180 20 180 40">
      <span data-designation="monarch" data-box="220 28 24 24"></span>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    expect(label()).toHaveStyle({ left: "15px" });
    strip.firstElementChild!.remove();
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toHaveAttribute("data-box", "220 28 24 24");
  });

  it("rejects a landing when another tab takes the shifted pocket without moving the owner", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="300 104 90 40"></button>
      <button data-player-hud="2" data-box="20 104 90 40"></button>
    </div>`);
    el('<button data-box="300 150 90 300"></button>');
    render(<MomentCueLayer />);
    show({ phase: "travel", from: departure({ x: 254, y: 600, size: 24 }), queuedAt: performance.now() });
    const target = restTargets.get(1)!;
    expect(target.canLand()).toBe(true);
    move('[data-player-hud="2"]', "200 104 90 40");
    expect(target.canLand()).toBe(false);
  });

  it("drops a desktop label whose word would be cut off after resize", async () => {
    vi.stubGlobal("innerWidth", 1200);
    el(`<div data-player-hud="1" data-box="900 0 300 40">
      <span data-designation="monarch" data-box="940 8 24 24"></span>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    const big = label()!;
    vi.stubGlobal("innerWidth", Math.floor(parseFloat(big.style.left) + parseFloat(big.style.width)) - 1);
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toHaveAttribute("data-box", "940 8 24 24");
  });

  it("keeps the whole desktop cue inside the board column and drops it when that clip narrows", async () => {
    vi.stubGlobal("innerWidth", 960);
    vi.stubGlobal("innerHeight", 720);
    const column = el('<div data-game-board-column data-box="0 0 640 720"></div>');
    el(`<div data-player-hud="1" data-box="520 0 110 40">
      <span data-designation="monarch" data-box="590 8 24 24"></span>
    </div>`);
    render(<MomentCueLayer />);
    show({});
    const big = label()!;
    expect(big).toBeVisible();
    expect(parseFloat(big.style.left) + parseFloat(big.style.width)).toBeLessThanOrEqual(640);
    column.setAttribute("data-box", "0 0 200 720");
    await expectInterruptedLabel();
    expect(document.querySelector("[data-moment-glow]")?.parentElement).toHaveAttribute("data-box", "590 8 24 24");
  });

  it.each([
    // The word ends at x=240. A half-pixel overlap misses even the outermost sample.
    '<div data-library-pile="1"><button data-library-top-cast="true" data-box="239.5 590 60 84">Play</button></div>',
    `<div data-battlefield-row="creatures"><div data-permanent-card="7">
      <button data-keyword-badge data-box="195.7 519.265625 22 46"><span>Keywords</span></button>
    </div></div>`,
    '<div data-battlefield-row="creatures"><button data-permanent-count="pile" data-box="155 588 24 22">×2</button></div>',
    '<a href="#" data-box="155 588 24 22">Details</a>',
    '<span role="button" data-box="155 588 24 22">Details</span>',
    '<input data-box="155 588 24 22">',
  ])("flashes only the badge for a control under the phone emblem or word: %s", (html) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-bottom-player-hud data-player-hud="1" data-box="75 625 240 40">
      <span data-designation="monarch" data-box="200 633 24 24"></span>
    </div>`);
    el(`<div data-board-grid>${html}</div>`);
    render(<MomentCueLayer />);
    show({});
    expect(label()).toBeNull();
    expect(document.querySelector("[data-moment-glow='monarch']")).toBeVisible();
  });

  it.each([
    '<button data-hand-chip data-box="130 680 100 30">View full hand</button>',
    '<span data-life-total="0" data-box="130 680 100 30">20</span>',
  ])("keeps hand and life controls clear in the fixed phone spot (%s)", (control) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(control);
    expect(placePhoneSeatMoment(new DOMRect(65, 754, 240, 40), { width: 116, height: 28 }, "bottom")).toBeNull();
  });

  it("reserves the native collapse select separately from the row summary", () => {
    const summary = el('<button data-box="100 40 80 30">Lands</button>');
    const select = el('<select data-box="200 40 90 30"></select>');
    expect(momentKeepsOut()).toEqual([summary.getBoundingClientRect(), select.getBoundingClientRect()]);
  });

  it("rests just below a top plate when the intervening controls are invisible", () => {
    el('<button style="visibility:hidden" data-box="100 40 600 90"></button>');
    el('<div style="opacity:0"><button data-box="100 40 600 90"></button></div>');
    const visible = el('<button data-box="700 40 80 30"></button>');
    const keeps = momentKeepsOut();
    expect(keeps).toEqual([visible.getBoundingClientRect()]);
    const place = placeBigMoment(
      { x: 400, y: 20, size: 24 }, new DOMRect(100, 0, 600, 40), { width: 90, height: 28 }, keeps, [],
    );
    expect(place).toMatchObject({ top: 52, showName: true });
  });

  it("lifts the resting spot above seven hand cards, with their raised/hover height", () => {
    const holder = document.createElement("div");
    document.body.append(holder);
    for (let i = 0; i < 7; i += 1) {
      holder.append(el(`<div data-hand-card data-box="${260 + i * 70} 600 90 130"></div>`));
    }
    const keeps = momentKeepsOut();
    const table = momentTableKeepsOut();
    const hand = table.filter((box) => Math.abs(box.width - 90) < 0.01);
    expect(hand).toHaveLength(7);
    expect(Math.min(...hand.map((box) => box.top))).toBe(600 - HAND_GAP_PX - HAND_HOVER_ALLOWANCE_PX);
    const place = placeBigMoment(
      { x: 350, y: 720, size: 24 }, new DOMRect(200, 700, 300, 40), { width: 80, height: 28 }, keeps, table, "bottom",
    );
    expect(place).not.toBeNull();
    expect(place!.top + place!.height).toBeLessThanOrEqual(600 - HAND_GAP_PX - HAND_HOVER_ALLOWANCE_PX);
  });
});

describe("a label in every host that draws a seat", () => {
  const seatsState = (seats: number, overrides: Partial<GameState> = {}) => buildGameState({
    players: Array.from({ length: seats }, (_, id) => buildPlayer({ id })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    ...overrides,
  });
  const hosts: { name: string; slot: MomentCue["slot"]; moment: Moment; mount: () => void }[] = [
    {
      name: "the two-player opponent plate", slot: 1, moment: "monarch",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(2) });
        render(<OpponentHud />);
      },
    },
    {
      name: "the opponent tabs", slot: 1, moment: "monarch",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(4) });
        render(<OpponentHud />);
      },
    },
    {
      name: "the split opponent header", slot: 1, moment: "monarch",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(4) });
        render(<OpponentSeatHeader playerId={1} />);
      },
    },
  ];

  beforeEach(() => {
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, playerAvatars: new Map() });
    useUiStore.setState({ focusedOpponent: 1 });
    useGameStore.setState({ gameMode: null, waitingFor: null });
  });

  afterEach(() => useMultiplayerStore.setState(useMultiplayerStore.getInitialState(), true));

  it.each(hosts)("$name places a visible label for its slot", ({ slot, moment, mount: renderHost }) => {
    act(() => useMomentCues.setState({
      cues: [{ id: 1, slot, moment, phase: "label", running: true, queuedAt: 0 }],
    }));
    renderHost();
    const plate = document.querySelector(`[data-player-hud="${slot}"]`);
    expect(plate, "seat plate").not.toBeNull();
    plate!.setAttribute("data-box", "100 20 260 40");
    render(<MomentCueLayer />);
    settle();
    const placed = document.querySelector<HTMLElement>(`[data-moment-cue="${moment}"]`);
    expect(placed, `${slot} placed its label`).not.toBeNull();
    expect(placed).toHaveAttribute("data-form", "big");
    expect(placed!.style.visibility, "visible once placed").not.toBe("hidden");
  });

  it("keeps the split header's name in the desktop keep-outs and out of another seat's route", () => {
    useGameStore.setState({ gameState: seatsState(4) });
    render(<OpponentSeatHeader playerId={1} />);
    const name = document.querySelector<HTMLElement>('[data-player-hud="1"] span.truncate[title]');
    expect(name, "the actual split header draws a name").not.toBeNull();
    name!.setAttribute("data-box", "80 140 40 24");
    expect(momentKeepsOut()).toEqual([new DOMRect(80, 140, 40, 24)]);
    expect(boardControlsClear({ left: 80, top: 140, width: 40, height: 24 }, false)).toBe(false);
    const badge = { x: 100, y: 20, size: 24 };
    const rest = { x: 100, y: 300, size: 60 };
    expect(momentRouteClears(badge, rest, 2, false), "a different seat's route must clear the split header name").toBe(false);
    expect(momentRouteClears(badge, rest, 1, false), "passive text on the badge's own header does not block transit").toBe(true);
  });

  it("hands the landed emblem to the badge when TargetSelection opens during the tail", async () => {
    useGameStore.setState({ gameMode: "local" });
    render(<><OpponentHud /><MomentCueLayer /></>);
    move('[data-player-hud="1"]', "100 0 300 40");
    move('[data-designation="monarch"]', "220 8 24 24");
    show({});
    await act(async () => { animationOn(label())!.finish(); });
    await act(async () => { animationOn(emblem())!.finish(); });
    expect(useMomentCues.getState().cues[0].arrived).toBe(true);
    expect(emblem()).not.toBeVisible();
    expect(screen.getByRole("img", { name: "Monarch" })).toBeVisible();

    act(() => useGameStore.setState({ waitingFor: waitingForFactory.targetSelection({
      player: 0,
      target_slots: [buildTargetSelectionSlot({ legal_targets: [{ Player: 1 }] })],
      selection: buildTargetSelectionProgress({ current_legal_targets: [{ Player: 1 }] }),
    }).build() }));
    expect(document.querySelector('button[data-hud-plate] [data-designation="monarch"]')).toBeVisible();
    expect(emblem()).toBeNull();
  });

  it("shows the initiative on a four-player phone tab as soon as the fold is ruled out", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const before = gameStateFactory.withPlayers(0, 1, 2, 3).build();
    commit(before, 1);
    render(<><OpponentHud /><MomentCueLayer /></>);
    for (const [seat, x] of [[1, 10], [2, 135], [3, 260]]) {
      move(`[data-opponent-strip] button[data-player-hud="${seat}"]`, `${x} 20 120 40`);
    }
    commit({ ...before, initiative: 2 }, 2, [{ type: "InitiativeTaken", data: { player_id: 2 } }]);
    const badge = screen.getByRole("img", { name: "Initiative" });
    badge.setAttribute("data-box", "220 28 24 24");
    expect(badge.closest("button")).toHaveAttribute("aria-description", "Initiative");
    expect(badge).toBeVisible();

    settle();
    expect(label()).toBeVisible();
    expect(badge).toBeVisible();
    await act(async () => { animationOn(label())!.finish(); });
    expect(animationOn(emblem())?.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(badge).toBeVisible();
  });

  it("shows a live initiative change on the spectator's three-seat opponent strip", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    useMultiplayerStore.setState({ activePlayerId: null, isSpectator: true });
    useGameStore.setState({ gameMode: "spectate" });
    const before = gameStateFactory.withPlayers(0, 1, 2).build();
    commit(before, 1);
    render(<><OpponentHud /><MomentCueLayer /></>);
    const tabs = document.querySelectorAll("[data-opponent-strip] button[data-player-hud]");
    expect(tabs).toHaveLength(2);
    move('[data-opponent-strip] button[data-player-hud="1"]', "10 20 120 40");
    move('[data-opponent-strip] button[data-player-hud="2"]', "160 20 120 40");
    expect(label()).toBeNull();

    commit({ ...before, initiative: 2 }, 2, [{ type: "InitiativeTaken", data: { player_id: 2 } }]);
    settle();
    expect(label()).toBeVisible();
    expect(label()).toHaveTextContent("Initiative");
    expect(label()).toHaveStyle({ left: "175px", top: "72px" });
    expect(screen.getByRole("img", { name: "Initiative" }).closest("[data-player-hud]"))
      .toHaveAttribute("data-player-hud", "2");
  });
});
