import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameState } from "../../../adapter/types.ts";
import {
  BIG_EMBLEM_MS, cancelMomentCues, holdMomentCues, placeCueLabel, useMomentCues,
  type CueSlot, type Moment, type MomentCue,
} from "../../../animation/momentCues.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameState, buildPlayer } from "../../../test/factories/gameStateFactory.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";
import { OpponentSeatHeader } from "../../board/OpponentSeatHeader.tsx";
import { DayNightBadge, MonarchBadge } from "../HudBadges.tsx";
import { OpponentHud } from "../OpponentHud.tsx";
import { BIG_PLACE_LIMIT_FRAMES, BIG_STABLE_FRAMES, MomentCueLabel } from "../MomentCueLabel.tsx";
import { momentRestTarget } from "../momentPlacement.ts";
import {
  BIG_SCALE, HAND_GAP_PX, HAND_HOVER_ALLOWANCE_PX, momentKeepsOut, momentTableKeepsOut, placeAtTableBadge,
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
interface FakeAnimation { target: Element; frames: Keyframe[]; duration: number; easing: string; playbackRate: number; cancel: () => void }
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
      target: this, frames: keyframes, playbackRate: 1, cancel: vi.fn(),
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
      <MomentCueLabel slot={1} />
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
    render(<Plate />);
    show({ phase: "label" });
    const big = label()!;
    expect(big).toHaveAttribute("data-form", "big");
    expect(big).toHaveTextContent("Monarch");
    const grow = animationOn(big)!;
    expect(grow.duration).toBe(BIG_EMBLEM_MS.appear);
    expect(grow.easing).toBe("cubic-bezier(.22,1,.36,1)");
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
    render(<Plate />);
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

  it("skips the cue and shows the badge when no placement settles in the limit", () => {
    render(<Plate />);
    mount({ phase: "label" });
    for (let frame = 0; frame < BIG_PLACE_LIMIT_FRAMES + 1; frame += 1) {
      move("[data-player-hud='1']", `100 ${frame} 300 40`);
      drawFrame();
    }
    expect(useMomentCues.getState().cues).toEqual([]);
  });

  it("takes no taps and no focus: the badge and the target button below keep theirs", () => {
    const onTarget = vi.fn();
    render(<Plate onTarget={onTarget} />);
    show({ phase: "label" });
    expect(label()).toHaveAttribute("aria-hidden", "true");
    expect(label()).toHaveClass("pointer-events-none", "fixed");
    expect(label()!.querySelector("button, a, [tabindex], [role='button']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "target" }));
    expect(onTarget).toHaveBeenCalledOnce();
  });

  it("draws once when a seat has a board header and a tab", () => {
    render(<><Plate as="button" /><Plate /></>);
    show({ phase: "label" });
    expect(document.querySelectorAll("[data-moment-cue]")).toHaveLength(1);
  });

  it("fades in and out at its rest spot under reduced motion, with no movement", () => {
    reduced = true;
    render(<Plate />);
    show({ phase: "label" });
    const big = label()!;
    const grow = animationOn(big)!;
    expect(grow.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    act(() => useMomentCues.setState({ cues: useMomentCues.getState().cues.map((cue) => ({ ...cue, phase: "fold" })) }));
    expect(animationOn(emblem())).toBeUndefined();
    expect(animationOn(word())).toBeUndefined();
    const fadeOut = animationOn(big)!;
    expect(fadeOut.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  it("fades out in place when the seat lost the designation by glide time", () => {
    render(<Plate />);
    show({ phase: "label" });
    act(() => {
      useGameStore.setState({ gameState: buildGameState({ players: [0, 1].map((id) => buildPlayer({ id })), seat_order: [0, 1] }) });
      useMomentCues.setState({ cues: useMomentCues.getState().cues.map((cue) => ({ ...cue, phase: "fold" })) });
    });
    const fade = animationOn(emblem())!;
    expect(fade.frames).toEqual([{ opacity: 1 }, { opacity: 0 }]);
  });

  it("starts the label clock when the emblem is placed", () => {
    render(<Plate />);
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

    mount({ running: true, phase: "fold", arrived: true });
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
  });

  it("grows the word in and keeps the emblem on the spot when the flight arrives", () => {
    render(<Plate />);
    mount({ phase: "label", from: { seat: 0, spot: { x: 50, y: 20, size: 24 } }, queuedAt: performance.now() });
    settle();
    const big = label()!;
    // The emblem is already at rest: only the word grows in.
    expect(animationOn(big)).toBeUndefined();
    const fadeIn = animationOn(word())!;
    expect(fadeIn.duration).toBe(BIG_EMBLEM_MS.appear);
    expect(fadeIn.frames).toEqual([{ opacity: 0, transform: "scale(0.86)" }, { opacity: 1, transform: "scale(1)" }]);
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

describe("desktop own hand clearance", () => {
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
      { x: 350, y: 720, size: 24 }, new DOMRect(200, 700, 300, 40), { width: 80, height: 28 }, keeps, table, BIG_SCALE,
    );
    expect(place).not.toBeNull();
    expect(place!.top + place!.height).toBeLessThanOrEqual(600 - HAND_GAP_PX - HAND_HOVER_ALLOWANCE_PX);
  });
});

describe("the day/night label", () => {
  it("turns from the old face to the new one while it flips", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<DayNightBadge />);
    show({ slot: "table", moment: "night", phase: "flip", turnsOver: true });
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent("🌙☀");
    show({ slot: "table", moment: "night", phase: "label" });
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent(/^🌙$/);
    expect(label()).toHaveTextContent("Night");
  });

  it("covers the hand counter beside its badge, and covers nothing else", () => {
    const row = el(`<div data-corner-controls><div data-tap-through><button data-hand-chip data-box="800 100 90 28"></button><span data-box="896 102 24 24"></span></div></div>`);
    const badge = row.querySelector<HTMLElement>("span")!;
    expect(placeAtTableBadge(badge, 40)).toMatchObject({ form: "pill", art: "right", left: 28 - 125 });

    row.querySelector("button")!.classList.add("invisible");
    expect(placeAtTableBadge(badge, 40), "an empty hand's counter keeps its place").toMatchObject({ left: 28 - 125 });

    const watching = el(`<section><div data-corner-controls><div data-tap-through><div role="status" data-box="700 100 180 28"></div><span data-box="896 102 24 24"></span></div></div></section>`);
    const above = placeAtTableBadge(watching.querySelector<HTMLElement>("span")!, 40);
    expect(above).toMatchObject({ form: "pill", top: -36 });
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

  it.each(hosts)("$name carries a label for its slot", ({ slot, moment, mount: renderHost }) => {
    act(() => useMomentCues.setState({
      cues: [{ id: 1, slot, moment, phase: slot === "table" ? "label" : "travel", running: true, queuedAt: 0 }],
    }));
    renderHost();
    if (slot === "table") expect(document.querySelector(`[data-moment-cue="${moment}"]`)).not.toBeNull();
    else expect(document.querySelector("[data-moment-word]")).not.toBeNull();
  });
});
