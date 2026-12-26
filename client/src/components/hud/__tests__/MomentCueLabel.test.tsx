import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameState } from "../../../adapter/types.ts";
import {
  BIG_EMBLEM_MS, BIG_PLACE_LIMIT_MS, REDUCED_FADE_MS, cancelMomentCues, holdMomentCues, placeCueLabel, useMomentCues,
  type CueSlot, type Moment, type MomentCue,
} from "../../../animation/momentCues.ts";
import { SEAT_COLORS } from "../../../hooks/useSeatColor.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameState, buildPlayer } from "../../../test/factories/gameStateFactory.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";
import { OpponentSeatHeader } from "../../board/OpponentSeatHeader.tsx";
import { DayNightBadge, MonarchBadge } from "../HudBadges.tsx";
import { OpponentHud } from "../OpponentHud.tsx";
import { BIG_STABLE_FRAMES } from "../MomentCueLabel.tsx";
import { momentPlate, momentRestTarget, momentSpot } from "../momentPlacement.ts";
import {
  HAND_GAP_PX, HAND_HOVER_ALLOWANCE_PX, momentKeepsOut, momentTableKeepsOut,
  placeBigMoment,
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
interface FakeAnimation { target: Element; frames: Keyframe[]; duration: number; easing: string; playbackRate: number; cancel: () => void; pause: () => void }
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
    const animation = {
      target: this, frames: keyframes, playbackRate: 1, cancel: vi.fn(), pause: vi.fn(),
      duration: typeof options === "number" ? options : Number(options?.duration ?? 0),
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

  it.each([60, 120])("uses the same placement deadline at %s Hz", (hz) => {
    const now = vi.spyOn(performance, "now");
    render(<><Plate /><MomentCueLayer /></>);
    mount({ phase: "label" });
    for (let frame = 0; frame < BIG_PLACE_LIMIT_MS * hz / 1000; frame += 1) {
      now.mockReturnValue(frame * 1000 / hz);
      move("[data-player-hud='1']", `100 ${frame} 300 40`);
      drawFrame();
    }
    expect(useMomentCues.getState().cues).toHaveLength(1);
    now.mockReturnValue(BIG_PLACE_LIMIT_MS);
    drawFrame();
    expect(useMomentCues.getState().cues).toEqual([]);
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

  it("starts the label clock when the emblem is placed", () => {
    render(<><Plate /><MomentCueLayer /></>);
    mount({ phase: "label" });
    expect(useMomentCues.getState().cues[0].armed).toBeFalsy();
    settle();
    expect(useMomentCues.getState().cues[0].armed).toBe(true);
    // Calling it again does not restart the clock.
    const before = useMomentCues.getState().cues[0];
    placeCueLabel(before.id);
    expect(useMomentCues.getState().cues[0]).toBe(before);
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

  it("hands the day/night badge over when its emblem lands, hiding only a newly shown one", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    mount({ slot: "table", moment: "night", phase: "label", badgeNew: true });
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")?.textContent)
      .toBe('[data-designation="dayNight"]{opacity:0}');
    mount({ slot: "table", moment: "night", phase: "label", badgeNew: false });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
    mount({ slot: "table", moment: "night", phase: "fold", arrived: true, badgeNew: true });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });
});

describe("a travelling cue", () => {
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
    render(<MomentCueLayer />);
    show({ phase: "travel", from: { seat: 0, spot: null } });
    expect(useMomentCues.getState().cues[0].phase).toBe("label");
    expect(useMomentCues.getState().cues[0].from).toBeUndefined();
  });

  it("only lights the badge up when the same player gets it again", () => {
    el('<div data-player-hud="1" data-box="100 0 100 40"></div>');
    render(<MomentCueLayer />);
    show({ phase: "glow" });
    const glow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']")!;
    expect(glow.style.left).toBe("138px");
    move("[data-player-hud='1']", "300 0 100 40");
    drawFrame();
    expect(glow.style.left).toBe("338px");
    expect(label()).toBeNull();
  });
});

describe("big emblem placement", () => {
  it("waits for the phone stack to clear before publishing the initiative flight's destination", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-player-hud="1" data-box="65 754 240 40"></div>');
    el('<div data-hand-card data-box="0 794 390 50"></div>');
    const leaving = el('<div inert><div data-testid="stack-panel" data-box="0 580 390 174"></div></div>');
    render(<MomentCueLayer />);
    const source = el('<div data-player-hud="0" data-box="20 40 100 40"></div>');
    mount({ phase: "travel", moment: "initiative", from: { seat: 0, spot: null } });
    settle();
    const flight = document.querySelector<HTMLElement>("[data-moment-flight='initiative']")!;
    expect(momentRestTarget(1)).toBeNull();
    expect(animationOn(flight)).toBeUndefined();
    source.parentElement!.remove();
    leaving.remove();
    drawFrame();
    drawFrame();
    const target = momentRestTarget(1);
    expect(target).not.toBeNull();
    expect(target!.y).toBeLessThan(754);
    expect(animationOn(flight)?.frames.at(-1)?.transform)
      .toBe(`translate(${target!.x - target!.size / 2}px, ${target!.y - target!.size / 2}px) scale(1)`);
  });

  it("waits for a resolved phone stack to clear the plate pocket before freezing the cue", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    el('<div data-player-hud="1" data-box="65 754 240 40"></div>');
    el('<div data-hand-card data-box="0 800 390 44"></div>');
    render(<MomentCueLayer />);
    const leaving = el('<div inert><div data-testid="stack-panel" data-box="0 580 390 174"></div></div>');
    mount({ moment: "speedStarted" });
    settle();
    expect(label()).toBeNull();
    leaving.remove();
    drawFrame();
    expect(label()).toHaveAttribute("data-moment-cue", "speedStarted");
    expect(word()).toBeVisible();
    const rest = label()!.getAttribute("style");
    drawFrame();
    expect(label()!.getAttribute("style")).toBe(rest);
  });

  it("keeps the word in a compact pocket above the phone plate when the full-size label will not fit", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const plate = new DOMRect(65, 754, 240, 40);
    const creatures = new DOMRect(0, 400, 250, 354);
    const lands = new DOMRect(250, 400, 140, 662 - 400);
    const hand = new DOMRect(0, 758, 390, 86);
    const place = placeBigMoment(
      { x: 235, y: 774, size: 24 }, plate, { width: 116, height: 28 }, [hand], [creatures, lands], true,
    );
    expect(place).toMatchObject({ stacked: true, showName: true, size: 48 });
    expect(place!.left).toBeGreaterThan(creatures.right);
    const bottom = place!.top + place!.height;
    expect(bottom).toBeLessThanOrEqual(plate.top);
    expect(plate.top - bottom).toBeLessThanOrEqual(12);
  });

  it("prefers the adjacent named phone rest spot when a control only blocks the glide", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const plate = new DOMRect(80, 750, 230, 44);
    const button = new DOMRect(0, 733, 390, 12);
    const place = placeBigMoment(
      { x: 232, y: 772, size: 24 }, plate, { width: 120, height: 28 }, [button], [], true,
    );
    expect(place).toMatchObject({ stacked: true, showName: true });
    const bottom = place!.top + place!.height;
    expect(bottom).toBeLessThan(button.top);
    expect(plate.top - bottom).toBeLessThanOrEqual(24);
  });

  it("keeps the word next to a crowded phone plate and chooses the smaller obstruction", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const plate = new DOMRect(0, 730, 390, 40);
    const cardRow = new DOMRect(0, 608, 390, 118);
    const controlRow = new DOMRect(0, 812, 390, 32);
    const place = placeBigMoment(
      { x: 195, y: 750, size: 24 }, plate, { width: 120, height: 28 }, [controlRow], [cardRow], true,
    );
    expect(place).toMatchObject({ showName: true });
    expect(place!.top).toBeGreaterThanOrEqual(plate.bottom);
    expect(place!.top + place!.height).toBeLessThanOrEqual(controlRow.top);
  });

  it("chooses the adjacent side with the least coverage when the phone has no clear pocket", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    const plate = new DOMRect(0, 730, 390, 40);
    const cards = new DOMRect(0, 640, 390, 90);
    const hand = new DOMRect(0, 800, 390, 44);
    const place = placeBigMoment(
      { x: 195, y: 750, size: 24 }, plate, { width: 120, height: 28 }, [hand], [cards], true,
    );
    expect(place).toMatchObject({ stacked: false, showName: true });
    expect(place!.top).toBeGreaterThanOrEqual(plate.bottom);
    expect(place!.top - plate.bottom).toBeLessThanOrEqual(24);
  });

  it("reserves the veiled landing tile and the drawn hand's gap on a phone", () => {
    const landing = el('<div style="visibility:visible"><div data-permanent-card class="invisible" style="visibility:hidden" data-box="40 440 80 100"></div></div>');
    const hand = el('<div data-hand-card data-box="100 700 90 130"></div>');
    vi.stubGlobal("innerHeight", 844);
    expect(momentTableKeepsOut(true)).toEqual([
      landing.firstElementChild!.getBoundingClientRect(),
      new DOMRect(100, hand.getBoundingClientRect().top - HAND_GAP_PX, 90, 130 + HAND_GAP_PX),
    ]);
    expect(momentKeepsOut(true)).toEqual([new DOMRect(100, 700 - HAND_GAP_PX, 90, 130 + HAND_GAP_PX)]);
  });

  it("reserves only the exposed part of a phone battlefield card in a scrolled row", () => {
    const row = el('<div data-battlefield-row="creatures" style="overflow-y:auto" data-box="0 400 390 100"><div data-permanent-card data-box="80 470 70 90"></div></div>');
    Object.defineProperties(row, { clientWidth: { value: 390 }, clientHeight: { value: 100 } });
    expect(momentTableKeepsOut(true)).toEqual([new DOMRect(80, 470, 70, 30)]);
    expect(momentTableKeepsOut()).toEqual([new DOMRect(80, 470, 70, 90)]);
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

  it("moves the phone's emblem-only cue into a clear pocket beside a creature row", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 720);
    const table = [new DOMRect(0, 85, 280, 635)];
    const place = placeBigMoment(
      { x: 195, y: 20, size: 24 }, new DOMRect(0, 0, 390, 40), { width: 500, height: 28 }, [], table, true,
    );
    expect(place).toMatchObject({ size: 72, showName: false });
    expect(place!.left).toBeGreaterThan(280);
  });

  it("shrinks the phone's emblem-only cue when the gap over a full creature row is too short", () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 720);
    const table = [new DOMRect(0, 110, 390, 610)];
    const place = placeBigMoment(
      { x: 195, y: 20, size: 24 }, new DOMRect(0, 0, 390, 40), { width: 500, height: 28 }, [], table, true,
    );
    expect(place).toMatchObject({ size: 60, showName: false });
    expect(place!.top).toBeGreaterThanOrEqual(40);
    expect(place!.top + place!.height).toBeLessThan(110);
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
      { x: 350, y: 720, size: 24 }, new DOMRect(200, 700, 300, 40), { width: 80, height: 28 }, keeps, table,
    );
    expect(place).not.toBeNull();
    expect(place!.top + place!.height).toBeLessThanOrEqual(600 - HAND_GAP_PX - HAND_HOVER_ALLOWANCE_PX);
  });
});

describe("the day/night big emblem", () => {
  it("keeps the previous face while nightfall waits behind a seat cue", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Day" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    act(() => {
      const night: MomentCue = {
        id: 2, slot: "table", moment: "night", phase: "flip", previous: "Day", turnsOver: true, running: false, queuedAt: 0,
      };
      useMomentCues.setState({
        cues: [{ id: 1, slot: 1, moment: "monarch", phase: "glow", running: true, queuedAt: 0 }, night],
      });
      useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    });
    expect(screen.getByRole("img", { name: "Day" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Night" })).toBeNull();

    mount({ slot: "table", moment: "night", phase: "flip", previous: "Day", turnsOver: true });
    expect(screen.getByRole("img", { name: "Night" }).children).toHaveLength(2);
  });

  it("keeps the first Day badge hidden from its queued flip until handoff", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Day" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    const firstDay = { slot: "table", moment: "day", previous: null, badgeNew: true } as const;
    mount({ ...firstDay, phase: "flip", running: false });
    expect(screen.queryByRole("img", { name: "Day" })).toBeNull();

    mount({ ...firstDay, phase: "flip" });
    const badge = screen.getByRole("img", { name: "Day" });
    expect(getComputedStyle(badge).opacity).toBe("0");
    mount({ ...firstDay, phase: "label" });
    expect(getComputedStyle(badge).opacity).toBe("0");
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
    expect(momentPlate("table", "night")).toBe(badges[1]);
    expect(momentSpot("table", "night")).toMatchObject({ x: 812, y: 112, size: 24 });
  });

  it("turns the badge's face while it flips, then shows the emblem at its badge", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<><DayNightBadge /><MomentCueLayer /></>);
    show({ slot: "table", moment: "night", phase: "flip", turnsOver: true });
    const badge = screen.getByRole("img", { name: "Night" });
    badge.setAttribute("data-box", "800 100 24 24");
    expect(badge).toHaveTextContent("🌙☀");
    show({ slot: "table", moment: "night", phase: "label" });
    settle();
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent(/^🌙$/);
    expect(label()).toHaveTextContent("Night");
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
      name: "the day/night badge", slot: "table", moment: "night",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(2, { day_night: "Night" }) });
        render(<DayNightBadge />);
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
