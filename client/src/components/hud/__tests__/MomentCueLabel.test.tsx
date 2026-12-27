import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState } from "../../../adapter/types.ts";
import {
  BIG_CUE_MS, BIG_EMBLEM_MS, CUE_PHASE_MS, REDUCED_FADE_MS, cancelMomentCues, holdMomentCues, reportCuePocket, useMomentCues,
  type CueSlot, type Moment, type MomentCue,
} from "../../../animation/momentCues.ts";
import { SEAT_COLORS } from "../../../hooks/useSeatColor.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameState, buildLegalActionsResult, buildPlayer } from "../../../test/factories/gameStateFactory.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";
import { OpponentSeatHeader } from "../../board/OpponentSeatHeader.tsx";
import { DayNightBadge, MonarchBadge } from "../HudBadges.tsx";
import { OpponentHud } from "../OpponentHud.tsx";
import { BIG_STABLE_FRAMES } from "../MomentCueLabel.tsx";
import {
  HAND_GAP_PX, HAND_HOVER_ALLOWANCE_PX, momentKeepsOut, momentTableKeepsOut,
  momentRestAnchor, momentRestTarget, momentSpot, placeBigMoment, placePhoneSeatMoment, seatPlate,
} from "../momentPlacement.ts";

vi.mock("../../../hooks/useDesignationTokenArt.ts", () => ({
  useDesignationTokenArt: () => null, preloadDesignationArt: () => undefined, isArtLoaded: () => false,
}));

// The test DOM lays nothing out: an element with `data-box="left top width height"` is drawn
// there, and one without is not drawn. A label's words are 60px wide; a big emblem's are 90x28.
const original = {
  rect: Object.getOwnPropertyDescriptor(Element.prototype, "getBoundingClientRect")!,
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!,
  animate: HTMLElement.prototype.animate,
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
const settle = () => { for (let frame = 0; frame < BIG_STABLE_FRAMES; frame += 1) drawFrame(); };

beforeEach(() => {
  const box = (element: Element) => {
    const drawn = element.getAttribute("data-box");
    if (drawn) return drawn.split(" ").map(Number);
    if (element.matches("[data-moment-word]")) return [0, 0, 90, 28];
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
    const newFinish = () => new Promise<void>((done) => { resolve = done; });
    let finished = newFinish();
    const animation: FakeAnimation = {
      target: this, frames: keyframes, playbackRate: 1, playState: "running", currentTime: 0, cancel: vi.fn(),
      get finished() { return finished; },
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
  document.body.replaceChildren();
  useMomentCues.setState({ cues: [], nightFade: null });
  useGameStore.setState(useGameStore.getInitialState(), true);
  usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
  Object.defineProperty(Element.prototype, "getBoundingClientRect", original.rect);
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", original.offsetWidth);
  HTMLElement.prototype.animate = original.animate;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const mount = (...cues: Partial<MomentCue>[]) => act(() => useMomentCues.setState({
  cues: cues.map((cue, index) => ({ id: index + 1, slot: 1, moment: "monarch", phase: "label", running: true, queuedAt: 0, ...cue })),
}));
const show = (cue: Partial<MomentCue>) => {
  mount(cue);
  settle();
};
const move = (selector: string, box: string) => document.querySelector(selector)!.setAttribute("data-box", box);
const label = () => document.querySelector<HTMLElement>("[data-moment-cue]");
const emblem = () => document.querySelector<HTMLElement>("[data-moment-emblem]");
const word = () => document.querySelector<HTMLElement>("[data-moment-word]");
const animationOn = (target: Element | null) => animations.filter((animation) => animation.target === target).at(-1);
const commit = (state: GameState, seq: number, events: GameEvent[] = []) => act(() => {
  useGameStore.getState().commitEngineSnapshot({ state, seq, legalResult: buildLegalActionsResult() }, { events });
});

/** An opponent's plate, 300px wide, with the life total in the middle and the badge right of it. */
function Plate({ onTarget, as: Tag = "div" }: { onTarget?: () => void; as?: "div" | "button" }) {
  return (
    <Tag data-player-hud="1" data-box="100 0 300 40">
      {Tag === "div" && <button data-hud-target="" data-box="100 0 300 40" onClick={onTarget}>target</button>}
      <span data-life-total="1" data-box="180 8 30 24">20</span>
      <MonarchBadge touch="toggle" />
    </Tag>
  );
}

function el(html: string): HTMLElement {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.append(holder);
  return holder.firstElementChild as HTMLElement;
}

describe("the big emblem", () => {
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

  it("waits for the plate to stand still for a few frames, then freezes the placement", () => {
    render(<><Plate /><MomentCueLayer /></>);
    mount({ phase: "label" });
    drawFrame();
    move("[data-player-hud='1']", "100 0 340 40");
    drawFrame();
    move("[data-player-hud='1']", "100 0 340 40");
    drawFrame();
    expect(label(), "only two unchanged frames so far").toBeNull();
    drawFrame();
    expect(label()).not.toBeNull();
    const placed = label()!.getAttribute("style");
    move("[data-player-hud='1']", "400 0 340 40");
    drawFrame();
    expect(label()!.getAttribute("style")).toBe(placed);
  });

  it("waits for a missing plate, then for the plate to settle", () => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    render(<MomentCueLayer />);
    mount({ phase: "label" });
    act(() => vi.advanceTimersByTime(10_000));
    settle();
    expect(label()).toBeNull();
    const plate = el('<div data-player-hud="1" data-box="100 0 300 40"></div>');
    for (let frame = 0; frame < 45; frame += 1) {
      act(() => vi.advanceTimersByTime(20));
      plate.setAttribute("data-box", `100 ${frame} 300 40`);
      drawFrame();
    }
    expect(label()).toBeNull();
    expect(useMomentCues.getState().cues).toHaveLength(1);
    settle();
    expect(label()).toHaveAttribute("data-moment-cue", "monarch");
  });

  it("waits for a desktop Ring pocket when every candidate covers a card", () => {
    vi.stubGlobal("innerWidth", 1024);
    vi.stubGlobal("innerHeight", 768);
    render(<><Plate /><MomentCueLayer /></>);
    const card = el('<div data-permanent-card data-box="0 40 1024 728"></div>');
    show({ moment: "ringTemptsYou" });
    expect(label()).toBeNull();
    expect(useMomentCues.getState().cues).toHaveLength(1);
    card.remove();
    drawFrame();
    expect(label()).toHaveAttribute("data-moment-cue", "ringTemptsYou");
    expect(word()!.style.display).not.toBe("none");
  });

  it.each(["cityBlessing", "speedStarted"] as const)("drops %s if its pocket stays unavailable", (moment) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const phone = moment === "speedStarted";
    if (phone) {
      vi.stubGlobal("innerWidth", 390);
      vi.stubGlobal("innerHeight", 844);
    }
    const before = buildGameState({ players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1 })], seat_order: [0, 1] });
    commit(before, 1);
    const plate = el('<div data-player-hud="1" data-bottom-player-hud data-box="65 754 220 40"></div>');
    const control = phone ? el('<button data-hand-chip data-box="120 660 100 40">View full hand</button>') : null;
    render(<MomentCueLayer />);
    if (phone) {
      commit({ ...before, players: [before.players[0]!, buildPlayer({ id: 1, speed: 1 })] }, 2,
        [{ type: "SpeedChanged", data: { player: 1, old_speed: null, new_speed: 1 } }]);
    } else {
      commit({ ...before, city_blessing: [1] }, 2, [{ type: "CityBlessingGained", data: { player_id: 1 } }]);
    }
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")).toBeInTheDocument();
    if (phone) settle();
    else drawFrame();
    expect(label()).toBeNull();
    for (let frame = 0; frame < 40; frame += 1) {
      act(() => vi.advanceTimersByTime(20));
      if (!phone) plate.setAttribute("data-box", `65 ${754 + frame} 220 40`);
      drawFrame();
    }
    expect(label()).toBeNull();
    act(() => vi.advanceTimersByTime(1_199));
    expect(useMomentCues.getState().cues).toHaveLength(1);
    act(() => vi.advanceTimersByTime(1));
    expect(useMomentCues.getState().cues).toHaveLength(0);
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    control?.remove();
    plate.setAttribute("data-box", "65 744 220 40");
    settle();
    expect(label()).toBeNull();
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });

  it("clears a desktop pocket when a new hand card enters it during the label", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ moment: "ringTemptsYou" });
    const rest = label()!;
    const left = parseFloat(rest.style.left);
    const top = parseFloat(rest.style.top);
    const width = parseFloat(rest.style.width);
    const height = parseFloat(rest.style.height);
    el(`<div data-hand-card data-box="${left} ${top} ${width} ${height}"></div>`);
    drawFrame();
    expect(word()?.style.display).not.toBe("none");
    const newLeft = parseFloat(rest.style.left);
    const newTop = parseFloat(rest.style.top);
    expect(newLeft >= left + width || newLeft + parseFloat(rest.style.width) <= left
      || newTop >= top + height || newTop + parseFloat(rest.style.height) <= top).toBe(true);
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

  it("keeps one emblem in place as the seat switches between its tab and header", () => {
    const board = (split: boolean) => <><Plate key="tab" as="button" />{split && <Plate key="header" />}<MomentCueLayer key="layer" /></>;
    const view = render(board(false));
    show({ phase: "label" });
    const big = label()!;
    const rest = big.getAttribute("style");
    view.rerender(board(true));
    settle();
    expect(label()).toBe(big);
    expect(label()!.getAttribute("style")).toBe(rest);
    expect(document.querySelectorAll("[data-moment-cue]")).toHaveLength(1);
    view.rerender(board(false));
    settle();
    expect(label()).toBe(big);
    expect(animations).toHaveLength(1);
  });

  it.each(["monarch", "initiative", "cityBlessing"] as const)("keeps the approved seat colour on the %s word border", (moment) => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ moment, phase: "label" });
    // seat 1 in the fixture's [0, 1] seat order
    expect(word()!.style.borderColor).toBe(SEAT_COLORS[1]);
  });

  it("fades out in place when the moment has no home badge", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ moment: "dungeonCompleted", phase: "label" });
    expect(label()).toHaveTextContent("Dungeon Completed");
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    mount({ moment: "dungeonCompleted", phase: "fold" });
    const fade = animationOn(emblem())!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(fade.frames.some((frame) => "transform" in frame)).toBe(false);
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
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")).not.toBeNull();
    mount({ phase: "fold", arrived: true });
    expect(big.style.visibility).toBe("hidden");
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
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
    move("[data-designation='monarch']", "240 30 30 30");
    mount({ phase: "fold" });
    expect(animationOn(emblem())!.frames.at(-1)?.transform)
      .toBe(`translate(${255 - rest.x}px, ${45 - rest.y}px) scale(${30 / rest.size})`);
  });

  it("hands off to a badge that moved mid-glide without retaining a second symbol", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "label" });
    mount({ phase: "fold" });
    const glide = animationOn(emblem())!;
    move("[data-designation='monarch']", "240 30 30 30");
    mount({ phase: "fold", arrived: true });
    expect(glide.cancel).not.toHaveBeenCalled();
    expect(emblem()!.style.visibility).toBe("hidden");
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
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

  it("reveals the badge on the retimed glide's actual completion and ends on that effect's tail", async () => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    const before = buildGameState({ players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1 })], seat_order: [0, 1] });
    commit(before, 1);
    render(<><Plate /><MomentCueLayer /></>);
    commit({ ...before, monarch: 1 }, 2, [{ type: "MonarchChanged", data: { player_id: 1 } }]);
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
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")).not.toBeNull();

    await act(async () => { glide.finish(); });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    expect(label()).toHaveAttribute("data-moment-phase", "fold");
    expect(glide.endDelay).toBe(BIG_EMBLEM_MS.tail);
    expect(animationOn(emblem())).toBe(glide);
    await act(async () => { glide.finish(); });
    expect(label()).toBeNull();
  });
});

describe("the badge handoff", () => {
  it("hides only this seat's badge from the moment the cue is queued until the emblem arrives", () => {
    render(<>
      <Plate />
      <div data-player-hud="2"><span data-designation="monarch" /></div>
      <MomentCueLayer />
    </>);
    mount({ running: false, phase: "label" });
    const layer = screen.getByTestId("moment-cue-layer");
    expect(layer.querySelector("style")?.textContent).toBe('[data-player-hud="1"] [data-designation="monarch"]{opacity:0}');
    expect(layer.querySelector("style")?.textContent).not.toContain('data-player-hud="2"');

    mount({ running: true, phase: "fold", arrived: true }, { running: false, phase: "travel" });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();

    mount({ slot: 2, phase: "label" }, { running: false, phase: "travel", keepBadgeWhileQueued: true });
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")?.textContent)
      .toBe('[data-player-hud="2"] [data-designation="monarch"]{opacity:0}');
  });

  it("hides only a badge that is new, never one the player already had", () => {
    render(<>
      <div data-player-hud="1">
        <span data-designation="ring" />
        <span data-designation="speed" />
      </div>
      <MomentCueLayer />
    </>);
    mount({ slot: 1, moment: "ringTemptsYou", level: 2, phase: "label", badgeNew: false, running: false });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    mount({ slot: 1, moment: "ringTemptsYou", level: 3, phase: "label", badgeNew: false, running: true });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    mount({ slot: 1, moment: "speed", phase: "label", badgeNew: false, running: true });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    mount({ slot: 1, moment: "speedMax", phase: "label", badgeNew: false, running: false });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    // A new badge is still hidden while its cue waits or plays.
    mount({ slot: 1, moment: "ringTemptsYou", level: 1, phase: "label", badgeNew: true, running: false });
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")?.textContent)
      .toBe('[data-player-hud="1"] [data-designation="ring"]{opacity:0}');
  });

  it("keeps a shared speed badge revealed for the cue behind a landed emblem", () => {
    render(<><div data-player-hud="1"><span data-designation="speed" /></div><MomentCueLayer /></>);
    // The landed speedStart emblem matches the waiting speedMax cue by home badge, not by moment kind.
    mount(
      { slot: 1, moment: "speedStarted", phase: "fold", arrived: true, badgeNew: true },
      { slot: 1, moment: "speedMax", phase: "label", badgeNew: true, running: false },
    );
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });

  it("shows the badge while a dialog holds the cues, and leaves a glow's badge visible", () => {
    render(<><Plate /><MomentCueLayer /></>);
    mount({ running: false, phase: "label" });
    expect(screen.getByTestId("moment-cue-layer")).toBeInTheDocument();
    let release = () => {};
    act(() => { release = holdMomentCues(); });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    act(() => release());
    cancelMomentCues();

    mount({ running: true, phase: "glow" });
    const layer = screen.getByTestId("moment-cue-layer");
    expect(layer.querySelector("style")).toBeNull();
  });

  it("does not hide the badge for a day/night cue", () => {
    render(<MomentCueLayer />);
    mount({ slot: "table", moment: "night", running: false, phase: "flip" });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });

  it("leaves the live day/night badge visible throughout its first emblem and handoff", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    mount({ slot: "table", moment: "night", phase: "label", badgeNew: true });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    expect(screen.getByRole("img", { name: "Night" })).toBeVisible();
    mount({ slot: "table", moment: "night", phase: "label", badgeNew: false });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    mount({ slot: "table", moment: "night", phase: "fold", arrived: true, badgeNew: true });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });
});

describe("a travelling cue", () => {
  it("hides an own-plate phone transfer when its destination becomes blocked and hands off once it clears", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 220 40"></div>');
    render(<MomentCueLayer />);
    show({ phase: "travel", from: { seat: 0, spot: { x: 50, y: 400, size: 24 } }, queuedAt: performance.now() });
    drawFrame();
    const target = momentRestTarget(1)!;
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='monarch']")!;
    const animation = animationOn(flight)!;
    expect(flight).toBeVisible();

    const control = el(`<button data-hand-chip data-box="${target.x - 20} ${target.y - 10} 40 20">View full hand</button>`);
    await act(async () => { animation.finish(); });
    drawFrame();
    expect(momentRestTarget(1)).toBeNull();
    expect(flight).not.toBeVisible();
    drawFrame();
    expect(flight.isConnected).toBe(true);
    expect(label()).toBeNull();

    control.remove();
    drawFrame();
    expect(flight).toBeVisible();
    expect(animationOn(flight)).toBe(animation);
    drawFrame();
    expect(flight.isConnected).toBe(false);
    expect(label()).toHaveAttribute("data-moment-cue", "monarch");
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
    mount({ phase: "travel", from: { seat: 0, spot: { x: 50, y: 20, size: 24 } }, queuedAt: performance.now() });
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
    const from = { seat: 0, spot: { x: 50, y: 20, size: 24 } };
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

  it("keeps the desktop initiative flight and label at the original rest spot when the plate moves", () => {
    render(<><Plate /><MomentCueLayer /></>);
    const from = { seat: 0, spot: { x: 50, y: 20, size: 24 } };
    const queuedAt = performance.now();
    show({ phase: "travel", moment: "initiative", from, queuedAt });
    drawFrame();
    const target = momentRestTarget(1)!;
    const flight = document.querySelector("[data-moment-flight='initiative']");
    const animation = animationOn(flight)!;
    const endpoint = `translate(${target.x - target.size / 2}px, ${target.y - target.size / 2}px) scale(1)`;
    expect(animation.frames.at(-1)?.transform).toBe(endpoint);

    move("[data-player-hud='1']", "400 0 300 40");
    drawFrame();
    expect(momentRestTarget(1)).toEqual(target);
    expect(animationOn(flight)).toBe(animation);
    expect(animation.frames.at(-1)?.transform).toBe(endpoint);
    mount({ phase: "label", moment: "initiative", from, queuedAt });
    expect(momentRestTarget(1)).toEqual(target);
    expect(label()).toHaveAttribute("data-moment-cue", "initiative");
  });

  it("clears a paused flight's rest target before the cue can replay", () => {
    render(<><Plate /><MomentCueLayer /></>);
    const cue = { phase: "travel", from: { seat: 0, spot: { x: 50, y: 20, size: 24 } }, queuedAt: performance.now() } as const;
    show(cue);
    const rest = momentRestTarget(1);
    expect(rest).not.toBeNull();
    let release = () => {};
    act(() => { release = holdMomentCues(); });
    expect(momentRestTarget(1)).toBeNull();
    act(() => release());
    cancelMomentCues();
    move("[data-player-hud='1']", "400 0 300 40");
    show({ ...cue, queuedAt: performance.now() });
    expect(momentRestTarget(1)).not.toEqual(rest);
  });

  it("opens the label in place when the old plate is missing", () => {
    render(<><Plate /><MomentCueLayer /></>);
    show({ phase: "travel", from: { seat: 0, spot: null } });
    drawFrame();
    expect(useMomentCues.getState().cues[0].phase).toBe("label");
    expect(useMomentCues.getState().cues[0].from).toBeUndefined();
  });

  it("only lights the badge up when the same player gets it again and leaves when that flash finishes", async () => {
    el('<div data-player-hud="1" data-box="100 0 100 40"></div>');
    render(<MomentCueLayer />);
    show({ phase: "glow" });
    const glow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']")!;
    expect(glow.style.left).toBe("138px");
    move("[data-player-hud='1']", "300 0 100 40");
    drawFrame();
    expect(glow.style.left).toBe("338px");
    expect(label()).toBeNull();
    await act(async () => { animationOn(glow)!.finish(); });
    expect(glow.isConnected).toBe(false);
  });
});

describe("big emblem placement", () => {
  it("prefers the rendered header on desktop and the tab for a phone's opponent rest pocket", () => {
    const tab = el('<div data-opponent-strip><button data-player-hud="1" data-box="0 0 40 40"></button></div>').firstElementChild;
    const header = el('<div data-player-hud="1" data-box="75 40 200 60"></div>');
    expect(seatPlate(1)).toBe(header);
    expect(momentRestAnchor(1, false)?.element).toBe(header);
    expect(momentRestAnchor(1, true)?.element).toBe(tab);
    header.removeAttribute("data-box");
    expect(seatPlate(1)).toBe(tab);
  });

  it("moves the phone initiative flight destination and its held label with the plate", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-bottom-player-hud data-player-hud="1" data-box="65 754 240 40"><div data-hud-plate data-box="65 754 220 40"></div></div>');
    el('<div inert><div data-testid="stack-panel" data-box="0 580 390 174"></div></div>');
    render(<MomentCueLayer />);
    const from = { seat: 0, spot: { x: 70, y: 60, size: 24 } };
    mount({ phase: "travel", moment: "initiative", from, queuedAt: performance.now() });
    settle();
    drawFrame();
    const target = momentRestTarget(1);
    expect(target).toEqual({ x: 175, y: 670, size: 72 });
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='initiative']")!;
    const animation = animationOn(flight);
    expect(animation?.frames.at(-1)?.transform).toBe("translate(139px, 634px) scale(1)");
    move("[data-hud-plate]", "75 744 220 40");
    drawFrame();
    drawFrame();
    expect(momentRestTarget(1)).toEqual({ x: 185, y: 660, size: 72 });
    expect(animationOn(flight)).toBe(animation);
    expect(animation?.frames.at(-1)?.transform).toBe("translate(149px, 624px) scale(1)");

    mount({ phase: "label", moment: "initiative", from });
    drawFrame();
    expect(label()).toHaveStyle({ top: "624px" });
    const appearance = animationOn(word());
    expect(appearance).toBeDefined();
    move("[data-hud-plate]", "75 734 220 40");
    drawFrame();
    expect(label()).toHaveStyle({ top: "614px" });
    expect(animationOn(word())).toBe(appearance);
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

  it("has no alternate rest spot when the fixed phone position would cover priority", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-testid="turn-status-line" data-box="130 680 100 30">Your priority</div>');
    expect(placePhoneSeatMoment(new DOMRect(65, 754, 240, 40), { width: 116, height: 28 }, "bottom")).toBeNull();
  });

  it("rests below an opponent tab and shifts inward only by the overflow", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left: 274, top: 156, size: 72, originX: 58, originY: 36 });
  });

  it.each([
    { scenario: "inside the viewport", control: "", left: 300, top: 192 },
    {
      scenario: "above the priority line", left: 300, top: 177,
      control: '<div data-testid="turn-status-line" data-box="0 285 390 15">Your priority</div>',
    },
    {
      scenario: "above a full-width action panel", left: 300, top: 177,
      control: '<div data-action-button-panel data-box="0 285 390 15"></div>',
    },
    {
      scenario: "beside a narrower action panel", left: 260, top: 192,
      control: '<div data-action-button-panel data-box="350 260 40 40"></div>',
    },
  ])("keeps the short-screen opponent cue visible $scenario", ({ control, left, top }) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 300);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="300 165 90 40">
        <span data-designation="monarch" data-box="350 175 16 16"></span>
      </button>
      <button data-player-hud="2" data-box="0 165 90 40">Left</button>
    </div>${control}`);
    render(<MomentCueLayer />);
    show({});

    expect(label()).toBeVisible();
    expect(label()).toHaveStyle({ left: `${left}px`, top: `${top}px`, height: "108px" });
    expect(label()).toHaveClass("pointer-events-none");
  });

  it("rests below the tab and glides to its inline badge with a 20px size floor", () => {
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

    expect(animationOn(emblem())?.frames.at(-1)?.transform)
      .toBe(`translate(${345 - rest.x}px, ${124 - rest.y}px) scale(${20 / rest.size})`);
    mount({ phase: "fold", arrived: true });
    expect(emblem()!.style.visibility).toBe("");
  });

  it("allows the fixed opponent spot over stack title, count and cards", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-testid="stack-panel" data-box="190 150 200 250">
      <span data-box="300 160 50 20">Stack</span>
      <span data-stack-count data-box="300 161 30 20">2</span>
      <div data-stack-pile-scroller data-box="300 190 90 200"></div>
    </div>`);
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left: 274, top: 156, size: 72 });
  });

  it.each([
    { panel: "190 150 200 150", blocker: '<button data-box="320 160 40 30">Collapse</button>', left: 274, top: 301 },
    { panel: "326 150 64 450", blocker: '<span data-testid="stack-next-badge" data-box="326 242 40 20">Next</span>', left: 209, top: 156 },
    { panel: "0 150 390 650", blocker: '<button data-box="320 160 40 30">Collapse</button>', left: 274, top: 156 },
  ])("chooses the nearest clear line or keeps the fixed spot ($panel)", ({ panel, blocker, left, top }) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-testid="stack-panel" data-box="${panel}">${blocker}</div>`);
    el('<div data-permanent-card data-box="0 150 390 500"></div>');
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left, top, size: 72, width: 116, height: 108, originX: 58, originY: 36 });
  });

  it.each([
    '<div data-action-button-panel data-box="0 300 390 50"></div>',
    '<div data-testid="turn-status-line" data-box="0 300 390 50"></div>',
    '<button data-hand-chip data-box="0 300 390 50">View full hand</button>',
    '<span data-life-total data-box="0 300 390 50">20</span>',
  ])("takes the next spot below a control beyond the stack (%s)", (control) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-testid="stack-panel" data-box="130 150 260 150"><button data-box="320 160 40 30">Collapse</button></div>');
    el(control);
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left: 274, top: 351 });
  });

  it("checks the full block beside the panel when both straight lines are blocked", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 390);
    el('<div data-testid="stack-panel" data-box="190 150 200 200"><button data-box="320 160 40 30">Collapse</button></div>');
    el('<div data-action-button-panel data-box="0 150 190 40"></div>');
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left: 74, top: 190, width: 116, height: 108 });
  });

  it.each([
    { panelHeight: 149, top: 300 },
    { panelHeight: 151, top: 156 },
    { panelHeight: 650, top: 156 },
  ])("keeps a four-seat cue in its owner's region with a $panelHeight px stack", ({ panelHeight, top }) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="0 104 90 40">Left</button>
      <button data-player-hud="2" data-box="150 104 90 40">Middle</button>
      <button data-player-hud="3" data-box="300 104 90 40">Right</button>
    </div>`);
    el(`<div data-testid="stack-panel" data-box="190 150 200 ${panelHeight}">
      <button data-box="320 165 40 30">Collapse</button>
    </div>`);
    expect(placePhoneSeatMoment(new DOMRect(300, 104, 90, 40), { width: 116, height: 28 }, "opponent", 3))
      .toMatchObject({ left: 274, top, size: 72, width: 116, height: 108 });
  });

  it("takes a free spot beside the panel within the owner's region", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 390);
    el(`<div data-opponent-strip>
      <button data-player-hud="1" data-box="46 104 90 40">Left</button>
      <button data-player-hud="2" data-box="176 104 90 40">Right</button>
    </div>`);
    el(`<div data-testid="stack-panel" data-box="0 150 90 240">
      <button data-box="55 165 34 30">Collapse</button>
    </div>`);
    el('<div data-action-button-panel data-box="208 150 182 110"></div>');
    expect(placePhoneSeatMoment(new DOMRect(46, 104, 90, 40), { width: 116, height: 28 }, "opponent", 1))
      .toMatchObject({ left: 91, top: 156 });
  });

  it.each([true, false])("locks the opponent's flight and hold when the panel changes (initially blocked=%s)", (initiallyBlocked) => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-player-hud="1" data-box="300 104 90 40"><span data-designation="monarch" data-box="333 110 24 24"></span></div>');
    const addPanel = () => el('<div data-testid="stack-panel" data-box="190 150 200 150"><button data-box="320 160 40 30">Collapse</button></div>');
    const panel = initiallyBlocked ? addPanel() : null;
    render(<MomentCueLayer />);
    const from = { seat: 0, spot: { x: 50, y: 600, size: 24 } };
    show({ phase: "travel", from, queuedAt: performance.now() });
    drawFrame();
    const top = initiallyBlocked ? 301 : 156;
    expect(momentRestTarget(1)).toEqual({ x: 345, y: top + 36, size: 72 });
    if (panel) panel.remove();
    else addPanel();
    drawFrame();
    expect(momentRestTarget(1)).toEqual({ x: 345, y: top + 36, size: 72 });

    mount({ phase: "label", from });
    drawFrame();
    expect(label()).toBeVisible();
    expect(label()).toHaveStyle({ top: `${top}px` });
    mount({ phase: "fold", from });
    expect(animationOn(emblem())?.frames.at(-1)?.transform).toBe(`translate(0px, ${122 - top - 36}px) scale(${24 / 72})`);
  });

  it("shows the normal opponent cue with pointer events disabled when neither line is free", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-player-hud="1" data-box="300 104 90 40"></div>');
    el('<div data-testid="stack-panel" data-box="0 150 390 650"><button data-box="320 160 40 30">Collapse</button></div>');
    render(<MomentCueLayer />);
    show({});
    expect(label()).toBeVisible();
    expect(label()).toHaveStyle({ top: "156px" });
    expect(label()).toHaveClass("pointer-events-none");
    expect(animationOn(label())?.duration).toBe(BIG_EMBLEM_MS.appear);
    expect(momentRestTarget(1)).toEqual({ x: 345, y: 192, size: 72 });
  });

  it.each([
    '<div data-testid="turn-status-line" data-box="0 340 844 22">Your priority</div>',
    '<div data-action-button-panel data-box="0 340 844 22"></div>',
    '<button data-hand-chip data-box="0 340 844 22">View full hand</button>',
    '<span data-life-total data-box="0 340 844 22">20</span>',
  ])("moves the short-screen stack fallback just clear of %s", (control) => {
    vi.stubGlobal("innerWidth", 844);
    vi.stubGlobal("innerHeight", 390);
    el('<div data-testid="stack-panel" data-box="0 180 844 210"><button data-box="380 280 84 44">Collapse</button></div>');
    el(control);
    expect(placePhoneSeatMoment(new DOMRect(377, 248, 90, 40), { width: 116, height: 28 }, "opponent"))
      .toMatchObject({ left: 364, top: 232, width: 116, height: 108, originX: 58, originY: 36 });
  });


  it("keeps the centered spot when a card's keyword button sits beneath the phone emblem", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<button data-keyword-badge data-box="195.7 519.265625 22 46" aria-label="Keywords of Twilight Prophet"></button>');
    const plate = new DOMRect(75, 625, 240, 40);
    const place = placePhoneSeatMoment(plate, { width: 116, height: 28 }, "bottom");
    expect(place).toMatchObject({ left: 137, top: 505, size: 72, height: 108 });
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

describe("the day/night big emblem", () => {
  it("keeps the phone hand-strip cue off a stack control that enters its pocket", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    screen.getByRole("img", { name: "Night" }).setAttribute("data-box", "300 720 24 24");
    el('<div data-player-hand data-box="65 754 240 40"></div>');
    show({ slot: "table", moment: "night" });
    const target = momentRestTarget(1)!;
    expect(label()).toBeVisible();

    el(`<div data-testid="stack-panel"><span data-stack-count data-box="${target.x - 10} ${target.y - 10} 20 20">2</span></div>`);
    drawFrame();
    expect(momentRestTarget(1)).toBeNull();
    expect(label()).not.toBeVisible();
  });

  it.each([
    { width: 390, height: 844, left: "150px", top: "634px" },
    { width: 1280, height: 800, left: "116px", top: "682px" },
  ])("shows the large cue above the spectator's bottom plate without a rendered hand at $width px", ({ width, height, left, top }) => {
    vi.stubGlobal("innerWidth", width);
    vi.stubGlobal("innerHeight", height);
    useGameStore.setState({ gameMode: "spectate", gameState: buildGameState({ day_night: "Night" }) });
    render(<>
      <div data-player-hand />
      <div data-player-hud="1" data-box="0 60 240 40" />
      <div data-bottom-player-hud data-player-hud="0" data-box="0 744 390 50">
        <div data-hud-plate data-box="95 754 200 40" />
      </div>
      <DayNightBadge />
      <MomentCueLayer />
    </>);
    screen.getByRole("img", { name: "Night" }).setAttribute("data-box", "300 720 24 24");
    show({ slot: "table", moment: "night" });
    expect(label()).toHaveTextContent("Night");
    expect(label()).toHaveStyle({ left, top });
  });

  it("shows the committed face while nightfall queues, then confines the old face to the decorative flip", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Day" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    act(() => {
      const night: MomentCue = {
        id: 2, slot: "table", moment: "night", phase: "flip", previous: "Day", running: false, queuedAt: 0,
      };
      useMomentCues.setState({
        cues: [{ id: 1, slot: 1, moment: "monarch", phase: "glow", running: true, queuedAt: 0 }, night],
      });
      useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    });
    expect(screen.queryByRole("img", { name: "Day" })).toBeNull();
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent(/^🌙$/);

    mount({ slot: "table", moment: "night", phase: "flip", previous: "Day" });
    const badge = screen.getByRole("img", { name: "Night" });
    expect(badge.children).toHaveLength(2);
    expect(badge.lastElementChild).toHaveAttribute("aria-hidden", "true");
    expect(badge.lastElementChild).toHaveTextContent("☀");
  });

  it("lays out the first Day badge as soon as the game commits it", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Day" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    const firstDay = { slot: "table", moment: "day", previous: null, badgeNew: true } as const;
    mount({ ...firstDay, phase: "flip", running: false });
    expect(screen.getByRole("img", { name: "Day" })).toBeVisible();

    mount({ ...firstDay, phase: "flip" });
    const badge = screen.getByRole("img", { name: "Day" });
    expect(badge).toBeVisible();
    mount({ ...firstDay, phase: "label" });
    expect(badge).toBeVisible();
    mount({ ...firstDay, phase: "fold", arrived: true });
    expect(getComputedStyle(badge).opacity).not.toBe("0");
  });

  it("takes the rendered badge when a hidden copy mounts first", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<>
      <div className="hidden"><DayNightBadge /></div>
      <DayNightBadge />
    </>);
    const badges = screen.getAllByRole("img", { name: "Night" });
    expect(badges).toHaveLength(2);
    badges[1].setAttribute("data-box", "800 100 24 24");
    expect(badges[1]).toHaveClass("w-fit");
    expect(momentSpot("table", "night")).toMatchObject({ x: 812, y: 112, size: 24 });
  });

  it("turns the badge's face while it flips, then shows the emblem above the hand strip", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    el('<div data-player-hand data-box="260 600 400 80"></div>');
    show({ slot: "table", moment: "night", phase: "flip", previous: "Day" });
    const badge = screen.getByRole("img", { name: "Night" });
    badge.setAttribute("data-box", "800 100 24 24");
    expect(badge).toHaveTextContent("🌙☀");
    show({ slot: "table", moment: "night", phase: "label" });
    settle();
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent(/^🌙$/);
    expect(label()).toHaveTextContent("Night");
    expect(label()).toHaveStyle({ left: "381px", top: "474px" });
    expect(label()).toHaveAttribute("data-form", "big");
  });
});

describe("a label in every host that draws a seat or the table", () => {
  const seatsState = (seats: number, overrides: Partial<GameState> = {}) => buildGameState({
    players: Array.from({ length: seats }, (_, id) => buildPlayer({ id })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    ...overrides,
  });
  const hosts: { name: string; slot: CueSlot; moment: Moment; mount: () => void }[] = [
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
    {
      name: "the hand strip", slot: "table", moment: "night",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(2, { day_night: "Night" }) });
        render(<><DayNightBadge /><div data-player-hand data-box="260 600 400 80" /></>);
      },
    },
  ];

  beforeEach(() => {
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, playerAvatars: new Map() });
    useUiStore.setState({ focusedOpponent: 1 });
    useGameStore.setState({ gameMode: null, waitingFor: null });
  });

  it.each(hosts)("$name places a visible label for its slot", ({ slot, moment, mount: renderHost }) => {
    act(() => useMomentCues.setState({
      cues: [{ id: 1, slot, moment, phase: "label", running: true, queuedAt: 0 }],
    }));
    renderHost();
    if (slot === "table") {
      const badge = document.querySelector('[role="img"]');
      expect(badge?.parentElement, "day/night badge host").not.toBeNull();
      badge!.setAttribute("data-box", "800 100 24 24");
    } else {
      const plate = document.querySelector(`[data-player-hud="${slot}"]`);
      expect(plate, "seat plate").not.toBeNull();
      plate!.setAttribute("data-box", "100 20 300 40");
    }
    render(<MomentCueLayer />);
    settle();
    const placed = document.querySelector<HTMLElement>(`[data-moment-cue="${moment}"]`);
    expect(placed, `${slot} placed its label`).not.toBeNull();
    expect(placed).toHaveAttribute("data-form", "big");
    expect(placed!.style.visibility, "visible once placed").not.toBe("hidden");
  });
});
