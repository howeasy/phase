import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameState } from "../../../adapter/types.ts";
import { type CueSlot, type Moment, type MomentCue, useMomentCues } from "../../../animation/momentCues.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameState, buildPlayer } from "../../../test/factories/gameStateFactory.ts";
import { MomentCueLayer } from "../../animation/MomentCueLayer.tsx";
import { OpponentSeatHeader } from "../../board/OpponentSeatHeader.tsx";
import { HordeClockReadout } from "../../controls/HordeClockReadout.tsx";
import { DayNightBadge, MonarchBadge } from "../HudBadges.tsx";
import { OpponentHud } from "../OpponentHud.tsx";
import { MomentCueLabel } from "../MomentCueLabel.tsx";
import { momentSpot, placeAtTableBadge, placeInPlate, placeOnHandChip, placeUnderPlate } from "../momentPlacement.ts";

vi.mock("../../../hooks/useDesignationTokenArt.ts", () => ({
  useDesignationTokenArt: () => null, preloadDesignationArt: () => undefined, isArtLoaded: () => false,
}));

// The test DOM lays nothing out: an element with `data-box="left top width height"` is drawn
// there, and one without is not drawn. A label's words are 60px wide.
const original = {
  rect: Object.getOwnPropertyDescriptor(Element.prototype, "getBoundingClientRect")!,
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!,
  animate: HTMLElement.prototype.animate,
};
const animations: { frames: Keyframe[]; playbackRate: number; cancel: () => void }[] = [];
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

beforeEach(() => {
  const box = (element: Element) => (element.getAttribute("data-box") ?? "0 0 0 0").split(" ").map(Number);
  Element.prototype.getBoundingClientRect = function drawn(this: Element) {
    const [left, top, width, height] = box(this);
    return new DOMRect(left, top, width, height);
  };
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) { return this.classList.contains("truncate") ? 60 : box(this)[2]; },
  });
  animations.length = 0;
  HTMLElement.prototype.animate = ((frames: Keyframe[]) => {
    const animation = { frames, playbackRate: 1, cancel: vi.fn() };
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
  useGameStore.setState({ gameState: buildGameState({ players: [0, 1].map((id) => buildPlayer({ id })), seat_order: [0, 1] }) });
});

afterEach(() => {
  cleanup();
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
  drawFrame();
};
const move = (selector: string, box: string) => document.querySelector(selector)!.setAttribute("data-box", box);
const label = () => document.querySelector<HTMLElement>("[data-moment-cue]");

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

describe("the label in an opponent's plate", () => {
  it("says only what happened, right of the life total, and folds away", () => {
    render(<Plate />);
    expect(label()).toBeNull();
    show({});
    expect(label()).toHaveTextContent("Monarch");
    expect(label()).toHaveAttribute("data-form", "pill");
    expect(parseFloat(label()!.style.left)).toBeGreaterThanOrEqual(110);
    const opening = animations.at(-1)!;
    show({ phase: "fold" });
    expect(opening.cancel).toHaveBeenCalled();
    expect(animations.at(-1)!.frames.at(-1)).toMatchObject({ opacity: 0 });
    act(() => useMomentCues.setState({ cues: [] }));
    expect(label()).toBeNull();
  });

  it("takes no taps and no focus: the badge and the target button below keep theirs", () => {
    const onTarget = vi.fn();
    render(<Plate onTarget={onTarget} />);
    show({});
    expect(label()).toHaveAttribute("aria-hidden", "true");
    expect(label()).toHaveClass("pointer-events-none", "absolute");
    expect(label()!.querySelector("button, a, [tabindex], [role='button']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "target" }));
    expect(onTarget).toHaveBeenCalledOnce();
    const badge = screen.getByRole("img", { name: "Monarch" }).closest(".group")!;
    for (const step of [fireEvent.pointerEnter, fireEvent.pointerDown, fireEvent.pointerUp, fireEvent.pointerLeave]) step(badge, { pointerType: "touch" });
    fireEvent.click(badge);
    expect(screen.getByRole("tooltip")).toBeVisible();
  });

  it("shows on one plate only when a seat has a board header and a tab", () => {
    render(<><Plate as="button" /><Plate /></>);
    show({});
    const shown = [...document.querySelectorAll<HTMLElement>("[data-moment-cue]")].filter((node) => node.style.visibility !== "hidden");
    expect(shown).toHaveLength(1);
    expect(shown[0].parentElement?.tagName).toBe("DIV");
  });

  it("is placed once the badge row has settled, and follows a row that moves again or a resize", () => {
    render(<Plate />);
    mount({});
    expect(label()).not.toHaveAttribute("data-form");
    // The new badge is cut, so the row goes elsewhere and the name and life move right.
    move("[data-life-total]", "250 8 30 24");
    drawFrame();
    expect(parseFloat(label()!.style.left)).toBeGreaterThanOrEqual(180);
    const opening = animations.at(-1)!;
    move("[data-life-total]", "150 8 30 24");
    drawFrame();
    expect(parseFloat(label()!.style.left)).toBe(90);
    // The window gets narrower: the pill no longer fits right of life, and the strip fits left of it.
    move("[data-player-hud]", "100 0 150 40");
    move("[data-life-total]", "180 8 30 24");
    drawFrame();
    expect(label()).toHaveAttribute("data-form", "strip");
    expect(opening.cancel).toHaveBeenCalled();
  });

  it("is not lost to a layout that has not settled", () => {
    render(<Plate as="button" />);
    move("[data-life-total]", "102 8 30 24");
    mount({});
    move("[data-life-total]", "250 8 30 24");
    drawFrame();
    expect(label()).toHaveAttribute("data-form", "strip");
    expect(useMomentCues.getState().cues[0].phase).toBe("label");
  });

  it("opens on the plate when the hand counter is only an invisible place in the status row", () => {
    render(<>
      <button data-hand-chip="" className="invisible" data-box="800 100 90 28"><MomentCueLabel slot={0} /></button>
      <div data-player-hud="0" data-box="100 0 300 40"><span data-life-total="0" data-box="180 8 30 24" /><MomentCueLabel slot={0} /></div>
    </>);
    show({ slot: 0 });
    const placed = [...document.querySelectorAll("[data-moment-cue][data-form]")];
    expect(placed.map((node) => node.parentElement?.getAttribute("data-player-hud"))).toEqual(["0"]);
  });

  it("fades instead of opening under reduced motion", () => {
    reduced = true;
    render(<Plate />);
    show({});
    expect(animations.at(-1)!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it("follows a speed changed while it plays", () => {
    render(<Plate />);
    show({});
    act(() => usePreferencesStore.setState({ animationSpeedMultiplier: 2 }));
    expect(animations.at(-1)!.playbackRate).toBe(0.5);
  });
});

describe("where a label goes", () => {
  const plate = (extra = "", box = "0 0 300 40") => el(
    `<div data-box="${box}"><i data-life-total="1" data-box="100 6 30 24"></i>${extra}</div>`);

  it("starts at the badge and stays left of the button that removes a player", () => {
    const badge = '<i data-designation="monarch" data-box="150 8 24 24"></i>';
    expect(placeInPlate(plate(badge), "monarch", 60, false)).toMatchObject({ form: "pill", left: 146 });
    const kick = '<button data-box="230 8 20 20"></button>';
    const placed = placeInPlate(plate(badge + kick), "monarch", 40, false);
    expect(placed).toMatchObject({ form: "pill", left: 230 - 4 - 91 });
  });

  it("is a strip along the lower edge where that is free below the life total", () => {
    expect(placeInPlate(plate("", "0 0 300 56"), "monarch", 60, true)).toMatchObject({ form: "strip", left: 0, top: 42, width: 300, height: 14 });
    expect(placeInPlate(plate("", "0 0 300 43"), "monarch", 60, true)).toMatchObject({ top: 31, height: 12 });
  });

  it("is a strip beside the life total, inside the plate, where a single row leaves nothing below", () => {
    expect(placeInPlate(plate(), "monarch", 60, true)).toMatchObject({ form: "strip", left: 0, top: 26, width: 98, height: 14, zoom: 1 });
    expect(placeInPlate(plate(), "cityBlessing", 150, false)).toMatchObject({ form: "strip", left: 132, top: 26, width: 164, height: 14 });
    expect(placeInPlate(plate(), "cityBlessing", 300, true)).toBe("none");
    // In a tab the button that removes the player is right of the life total.
    const tab = el('<button data-box="0 0 300 30"><i data-life-total="1" data-box="50 6 30 20"></i></button>');
    expect(placeInPlate(tab, "monarch", 60, true)).toBe("none");
  });

  it("shrinks its words to 9px and no further: it never cuts them", () => {
    const zoomOf = (host: HTMLElement, textPx: number) => {
      const placed = placeInPlate(host, "cityBlessing", textPx, true);
      return placed && placed !== "none" ? placed.zoom : placed;
    };
    // Below the life total.
    const tall = plate("", "0 0 300 56");
    expect(11 * (zoomOf(tall, 451) as number)).toBeCloseTo(9, 1);
    expect(zoomOf(tall, 451)).toBeGreaterThanOrEqual(9 / 11);
    expect(zoomOf(tall, 452)).toBe("none");
    // Beside it.
    const tab = el('<button data-box="0 0 300 30"><i data-life-total="1" data-box="50 6 30 20"></i></button>');
    expect(zoomOf(tab, 59)).toBeGreaterThanOrEqual(9 / 11);
    expect(zoomOf(tab, 60)).toBe("none");
  });

  it("leaves the menu button over the first split header free", () => {
    const seats = el('<div data-split-seats><section></section></div>');
    const header = plate();
    seats.firstElementChild!.append(header);
    expect(placeInPlate(header, "monarch", 60, true)).toMatchObject({ left: 34, width: 64 });
  });

  it("measures the drawn plate, inside its border, and shrinks words only where the plate is enlarged", () => {
    const outer = el('<div data-box="0 0 300 44"><div data-hud-plate data-box="10 2 280 40"><i data-life-total="1" data-box="110 8 30 24"></i></div></div>');
    expect(placeInPlate(outer, "monarch", 60, true)).toMatchObject({ left: 10, top: 28, width: 98, height: 14 });
    const enlarged = plate();
    Object.defineProperties(enlarged, { offsetWidth: { value: 150 }, clientLeft: { value: 1 }, clientTop: { value: 1 } });
    const placed = placeInPlate(enlarged, "monarch", 60, true);
    if (!placed || placed === "none") throw new Error("no place in the plate");
    expect(placed).toMatchObject({ form: "strip", left: -1 });
    expect(placed.zoom).toBeLessThan(9 / 11);
    // Its lower edge is the plate's, 20px down in the plate's own px, less the border.
    expect(placed.top + placed.height * placed.zoom).toBeCloseTo(19);
  });

  it("treats the Horde's clock as its life total", () => {
    useGameStore.setState({ gameState: buildGameState({ players: [buildPlayer({ id: 0 }), buildPlayer({ id: 1, has_no_life_total: true })], seat_order: [0, 1] }) });
    render(<div data-player-hud="1" data-box="0 0 300 40"><HordeClockReadout playerId={1} /></div>);
    move("[data-testid='horde-clock-1']", "100 6 60 24");
    const host = document.querySelector<HTMLElement>("[data-player-hud]")!;
    expect(placeInPlate(host, "monarch", 60, true)).toMatchObject({ form: "strip", left: 0, width: 98 });
    expect(momentSpot(1, "monarch")).toMatchObject({ x: 174, y: 18 });
  });

  const bar = (height = 30, who = "520 2 60 14", badge = true) => {
    const slot = el(`<div data-player-bar-slot data-box="0 0 1000 ${height}"><div data-player-hud="0" data-box="0 0 1000 ${height}">
      <div data-two-mains><div data-hud-plate data-box="0 0 1000 ${height}"><div class="two-mains-left"><i data-hud-target data-box="28 0 60 30"></i>
        ${badge ? '<i data-designation="cityBlessing" data-box="138 3 24 24"></i>' : ""}</div>
        <i class="two-mains-who" data-box="${who}"></i><i class="two-mains-steps" data-box="660 0 200 30"></i></div></div></div></div>`);
    return slot.firstElementChild as HTMLElement;
  };

  it("is still drawn when a badge is in the bar and nothing in the bar has room for it", () => {
    el('<button data-hand-chip data-box="800 500 120 28"></button>');
    // Before, this was "none" and the cue was skipped.
    const placed = placeInPlate(bar(30, "520 4 60 22"), "cityBlessing", 100, false);
    expect(placed).toMatchObject({ form: "pill", left: 800 });
  });

  it("fits at full size inside the bar at the docked heights, under the letters and inside the edges", () => {
    for (const height of [43, 57]) {
      const placed = placeInPlate(bar(height, "520 2 60 14"), "cityBlessing", 200, false);
      if (!placed || placed === "none") throw new Error(`no place at ${height}px`);
      expect(placed, `${height}px`).toMatchObject({ form: "strip", zoom: 1, height: 14 });
      expect(placed.left + 200 * (11 / 14) + 12).toBeLessThanOrEqual(660 - 2);
      expect(placed.top).toBeGreaterThanOrEqual(16 + 2);
      expect(placed.top + 14).toBeLessThanOrEqual(height - 2);
    }
  });

  const tightBar = () => {
    const slot = el(`<div data-player-bar-slot data-box="0 0 300 30"><div data-player-hud="0" data-box="0 0 300 30">
      <div data-two-mains><div data-hud-plate data-box="0 0 200 30">
        <div class="two-mains-left"><i data-hud-target data-box="28 0 60 30"></i></div>
        <i class="two-mains-who" data-box="100 2 60 14"></i><i class="two-mains-steps" data-box="170 0 30 30"></i>
      </div></div></div></div>`);
    return slot.firstElementChild as HTMLElement;
  };

  it("falls back over the hand counter when the bar has no room", () => {
    el('<button data-hand-chip data-box="800 500 120 28"></button>');
    const placed = placeInPlate(tightBar(), "cityBlessing", 300, false);
    if (!placed || placed === "none") throw new Error("no place over the hand counter");
    expect(placed).toMatchObject({ form: "pill", left: 800, top: 500 });
    expect(placed.left + placed.width! * placed.zoom).toBeCloseTo(920);
    expect(placed.top + placed.height * placed.zoom).toBeCloseTo(528);
  });

  it("overhangs a hand counter too narrow for the words instead of cutting them", () => {
    el('<button data-hand-chip data-box="900 500 90 28"></button>');
    const placed = placeInPlate(tightBar(), "cityBlessing", 300, false);
    if (!placed || placed === "none") throw new Error("no place over the hand counter");
    expect(placed).toMatchObject({ form: "pill", zoom: 0.7, width: 351 });
    expect(placed.left + 351 * 0.7).toBeCloseTo(990);
  });

  it("falls back above the action buttons only when neither the commander display nor Undo is shown", () => {
    el('<div data-action-button-panel data-box="900 600 160 60"></div>');
    const placed = placeInPlate(tightBar(), "cityBlessing", 300, false);
    if (!placed || placed === "none") throw new Error("no place above the action buttons");
    expect(placed).toMatchObject({ form: "pill", zoom: 1, top: 564 });
    expect(placed.left + 351).toBeCloseTo(1060);
  });

  it.each([
    ["commander display", '<div data-commander-home><button data-command-dock="player" data-box="940 560 48 48"></button></div>'],
    ["Undo button", '<button data-undo-button data-box="940 560 40 24"></button>'],
  ])("stays above the bar beside the action buttons when the %s is shown", (_name, extra) => {
    el('<div data-action-button-panel data-box="900 600 160 60"></div>');
    el(extra);
    const placed = placeInPlate(tightBar(), "cityBlessing", 300, false);
    if (!placed || placed === "none") throw new Error("no place above the bar");
    expect(placed).toMatchObject({ form: "pill", zoom: 1, top: -36 });
    expect(placed.left + 351).toBeCloseTo(896);
  });

  it("draws a label that leaves its plate on the page's top layer, where the action rail cannot cover it", () => {
    el('<button data-hand-chip data-box="800 500 120 28"></button>');
    // Your bar with no room for the words anywhere in it.
    render(
      <div data-player-bar-slot="" data-box="0 0 300 30">
        <div data-player-hud="0" data-box="0 0 300 30">
          <div data-two-mains="">
            <div data-hud-plate="" data-box="0 0 200 30">
              <div className="two-mains-left"><i data-hud-target="" data-box="28 0 60 30" /></div>
              <i className="two-mains-who" data-box="100 2 60 14" /><i className="two-mains-steps" data-box="170 0 30 30" />
            </div>
          </div>
          <MomentCueLabel slot={0} />
        </div>
      </div>,
    );
    show({ slot: 0, moment: "cityBlessing" });
    const label = document.querySelector("[data-moment-cue][data-form]")!;
    expect(label.parentElement).toBe(document.body);
    expect(label).toHaveClass("fixed", "z-[45]");
  });

  it("puts a phone opponent's pill under their plate, inside the window", () => {
    const placed = placeUnderPlate(el('<div data-box="0 0 90 30"></div>'), 60);
    expect(placed).toMatchObject({ form: "pill", outside: true, left: 4, top: 34, art: "left" });
  });

  it("covers the hand counter on an upright phone", () => {
    expect(placeOnHandChip(el('<button data-box="10 700 120 26"></button>'), 60)).toMatchObject({ form: "pill", width: 120, height: 32 });
    expect(placeOnHandChip(el("<button></button>"), 60)).toBeNull();
  });

  it("day and night cover the hand counter beside their badge, and cover nothing else", () => {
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

describe("the table's badge", () => {
  it("turns from the old face to the new one while it flips", () => {
    useGameStore.setState({ gameState: buildGameState({ day_night: "Night" }) });
    render(<DayNightBadge />);
    show({ slot: "table", moment: "night", phase: "flip", turnsOver: true });
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent("🌙☀");
    expect(animations).toHaveLength(2);
    show({ slot: "table", moment: "night", phase: "label" });
    expect(screen.getByRole("img", { name: "Night" })).toHaveTextContent(/^🌙$/);
  });
});

describe("the layer between the plates", () => {
  const plates = (...seats: number[]) => seats.forEach((seat) =>
    el(`<div data-player-hud="${seat}" data-box="${seat * 200} 0 100 40"></div>`));

  it("flies the art to the new holder, whose badge waits for it", () => {
    plates(0, 1);
    render(<MomentCueLayer />);
    show({ phase: "travel", from: { seat: 0, spot: { x: 50, y: 20, size: 24 } }, queuedAt: performance.now() });
    expect(document.querySelector("[data-moment-flight='monarch']")).not.toBeNull();
    expect(screen.getByTestId("moment-cue-layer").querySelector("style")?.textContent).toContain('[data-designation="monarch"]{opacity:0}');
    expect(String(animations.at(-1)!.frames.at(-1)!.transform)).toContain("translate(238px");
    show({ phase: "label" });
    expect(screen.queryByTestId("moment-cue-layer")).toBeNull();
  });

  it("flies to where the badge is once its row has settled", () => {
    plates(0, 1);
    render(<MomentCueLayer />);
    mount({ phase: "travel", from: { seat: 0, spot: { x: 50, y: 20, size: 24 } }, queuedAt: performance.now() });
    move('[data-player-hud="1"]', "300 0 100 40");
    drawFrame();
    expect(String(animations.at(-1)!.frames.at(-1)!.transform)).toContain("translate(338px");
  });

  it("hides the badge only once its move starts, and shows it at once when the move is dropped", () => {
    plates(0, 1);
    render(<MomentCueLayer />);
    const waiting = { slot: 0, phase: "travel" as const, running: false, from: { seat: 1, spot: null } };
    const hidden = () => document.querySelector('[data-testid="moment-cue-layer"] style');
    mount({}, waiting);
    expect(hidden(), "it stands at its holder while the move waits").toBeNull();
    mount({ phase: "fold" }, { ...waiting, running: true });
    expect(hidden()?.textContent).toContain('[data-designation="monarch"]{opacity:0}');
    mount({});
    expect(hidden()).toBeNull();
  });

  it.each([["the old", [1]], ["the new", [0]]])("opens the label in place when %s plate is missing", (_name, seats) => {
    plates(...seats);
    render(<MomentCueLayer />);
    show({ phase: "travel", from: { seat: 0, spot: null } });
    expect(useMomentCues.getState().cues[0].phase).toBe("label");
  });

  it("only lights the badge up when the same player gets it again", () => {
    plates(1);
    render(<MomentCueLayer />);
    show({ phase: "glow" });
    const glow = document.querySelector<HTMLElement>("[data-moment-glow='monarch']")!;
    expect(glow.style.left).toBe("238px");
    move('[data-player-hud="1"]', "300 0 100 40");
    drawFrame();
    expect(glow.style.left).toBe("338px");
    expect(label()).toBeNull();
  });
});

describe("a label in every host that draws a seat or the table", () => {
  const seatsState = (seats: number, overrides: Partial<GameState> = {}) => buildGameState({
    players: Array.from({ length: seats }, (_, id) => buildPlayer({ id })),
    seat_order: Array.from({ length: seats }, (_, id) => id),
    ...overrides,
  });
  const hosts: { name: string; slot: CueSlot; moment: Moment; mount: () => { container: HTMLElement } }[] = [
    {
      name: "the two-player opponent plate", slot: 1, moment: "monarch",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(2) });
        return render(<OpponentHud />);
      },
    },
    {
      name: "the opponent tabs", slot: 1, moment: "monarch",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(4) });
        return render(<OpponentHud />);
      },
    },
    {
      name: "the split opponent header", slot: 1, moment: "monarch",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(4) });
        return render(<OpponentSeatHeader playerId={1} />);
      },
    },
    {
      name: "the day/night badge", slot: "table", moment: "night",
      mount: () => {
        useGameStore.setState({ gameState: seatsState(2, { day_night: "Night" }) });
        return render(<DayNightBadge />);
      },
    },
  ];

  beforeEach(() => {
    useMultiplayerStore.setState({ activePlayerId: 0, isSpectator: false, playerAvatars: new Map() });
    useUiStore.setState({ focusedOpponent: 1 });
    useGameStore.setState({ gameMode: null, waitingFor: null });
  });

  it.each(hosts)("$name holds one label for its slot", ({ slot, moment, mount }) => {
    act(() => useMomentCues.setState({
      cues: [{ id: 1, slot, moment, phase: "label", running: true, queuedAt: 0 }],
    }));
    const { container } = mount();
    expect(container.querySelectorAll("[data-moment-cue]")).toHaveLength(1);
  });
});
