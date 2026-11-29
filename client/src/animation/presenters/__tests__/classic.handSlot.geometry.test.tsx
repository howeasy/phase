import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompanionInfo, GameAction } from "../../../adapter/types.ts";
import { getHandOverlap, spreadFactor } from "../../../components/card/fanGeometry.ts";
import { OpponentHand } from "../../../components/hand/OpponentHand.tsx";
import { PlayerHand } from "../../../components/hand/PlayerHand.tsx";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers } from "../../../test/factories/gameStateFactory.ts";
import { measureHandSlot } from "../classic.ts";

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: () => ({ src: "card.png", isLoading: false }),
  useCardBackImage: () => ({ src: "card-back.png", isLoading: false }),
}));

const FAN_TOP = 0;
const DEFAULT_VIEWPORT_WIDTH = 1200;
const DEFAULT_CARD_W = 80;
const DEFAULT_CARD_H = 112;
const DEFAULT_HAND_SCALE = 1.4;
// happy-dom has no text metrics; a deterministic stand-in that depends only on
// the badge's text keeps a synthesized badge and the committed one comparable.
const BADGE_CHAR_PX = 7;
const BADGE_PADDING_PX = 12;
const BADGE_MARGIN_PX = 8;

const GRAVEYARD_WING = 301;
const EXISTING = 302;
const EXILE_WING = 303;
const DRAWN = [310, 311] as const;
const OPPONENT_CARDS = [401, 402, 403] as const;
// Six cards because OpponentHand renders its hand-size badge at MORE THAN FIVE.
const OPPONENT_BADGE_HAND = [411, 412, 413, 414, 415, 416] as const;
// Seven existing cards, so one more draw crosses the wide profile's <=7 overlap
// tier (-0.25 widths) into the continuous tier (4.5/(n-1) - 1).
const SEVEN_CARDS = [501, 502, 503, 504, 505, 506, 507] as const;
const DRAWN_EIGHTH = 508;
// Two cards fit the responsive width; a third crosses the cap at this viewport.
const CAP_HAND = [601, 602] as const;
const DRAWN_THIRD = 603;

function castSpell(objectId: number): GameAction {
  return { type: "CastSpell", data: { object_id: objectId, card_id: 1, targets: [] } };
}

/**
 * happy-dom lays nothing out, so this shim lays the fan row out from the styles
 * the components actually write: every card's width comes from resolving the
 * SAME inline custom properties the render emits (`--hand-card-w` is a
 * `min(calc(var(--card-w) * var(--hand-card-scale)), Nvw)` expression, so the
 * responsive cap applies exactly as in a browser), the inline `margin-left` the
 * fan geometry emits, and the inline `translateY` the resting animation writes.
 * A probe and the committed card it stands in for therefore only measure the
 * same rectangle when both rows are laid out at the same committed geometry.
 */
class LengthParser {
  private index = 0;

  constructor(
    private readonly source: string,
    private readonly element: HTMLElement,
  ) {}

  parse(): number {
    const value = this.sum();
    this.skipSpace();
    if (this.index !== this.source.length) {
      throw new Error(`unsupported CSS length: ${this.source}`);
    }
    return value;
  }

  private sum(): number {
    let value = this.product();
    for (;;) {
      const operator = this.peek();
      if (operator !== "+" && operator !== "-") return value;
      this.index += 1;
      const right = this.product();
      value = operator === "+" ? value + right : value - right;
    }
  }

  private product(): number {
    let value = this.atom();
    for (;;) {
      const operator = this.peek();
      if (operator !== "*" && operator !== "/") return value;
      this.index += 1;
      const right = this.atom();
      value = operator === "*" ? value * right : value / right;
    }
  }

  private atom(): number {
    const character = this.peek();
    if (character === "-") {
      this.index += 1;
      return -this.atom();
    }
    if (character === "(") {
      this.index += 1;
      const value = this.sum();
      this.expect(")");
      return value;
    }
    const name = this.identifier();
    if (name) {
      this.expect("(");
      if (name === "var") {
        const property = this.customPropertyName();
        this.expect(")");
        return resolveLength(inlineCustomProperty(this.element, property), this.element);
      }
      if (name === "calc" || name === "min" || name === "max") {
        const values = [this.sum()];
        while (this.peek() === ",") {
          this.index += 1;
          values.push(this.sum());
        }
        this.expect(")");
        if (name === "calc") {
          if (values.length !== 1) throw new Error(`bad calc: ${this.source}`);
          return values[0];
        }
        return name === "min" ? Math.min(...values) : Math.max(...values);
      }
      throw new Error(`unsupported CSS function: ${name}`);
    }
    return this.number();
  }

  private number(): number {
    this.skipSpace();
    const match = /^(-?(?:\d+\.?\d*|\.\d+))/.exec(this.source.slice(this.index));
    if (!match) throw new Error(`unsupported CSS length: ${this.source}`);
    this.index += match[0].length;
    const value = Number(match[0]);
    const unit = /^[a-z%]*/.exec(this.source.slice(this.index))?.[0] ?? "";
    this.index += unit.length;
    if (unit === "" || unit === "px") return value;
    if (unit === "vw") return (value / 100) * window.innerWidth;
    if (unit === "vh") return (value / 100) * window.innerHeight;
    throw new Error(`unsupported CSS unit: ${unit}`);
  }

  private identifier(): string | null {
    const match = /^[a-z]+/.exec(this.source.slice(this.index));
    if (!match) return null;
    this.index += match[0].length;
    return match[0];
  }

  private customPropertyName(): string {
    this.skipSpace();
    const match = /^--[\w-]+/.exec(this.source.slice(this.index));
    if (!match) throw new Error(`custom property expected: ${this.source}`);
    this.index += match[0].length;
    return match[0];
  }

  private expect(character: string): void {
    this.skipSpace();
    if (this.source[this.index] !== character) {
      throw new Error(`expected ${character}: ${this.source}`);
    }
    this.index += 1;
  }

  private peek(): string {
    this.skipSpace();
    return this.source[this.index] ?? "";
  }

  private skipSpace(): void {
    while (/\s/.test(this.source[this.index] ?? "")) this.index += 1;
  }
}

/** The cascade for the properties the fan writes: the nearest inline custom
 *  property wins, as it would in the rendered page. */
function inlineCustomProperty(element: HTMLElement, name: string): string {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const value = node.style.getPropertyValue(name).trim();
    if (value) return value;
  }
  throw new Error(`unresolved custom property: ${name}`);
}

function resolveLength(value: string, element: HTMLElement): number {
  return new LengthParser(value.trim(), element).parse();
}

function isCardLike(element: HTMLElement): boolean {
  return element.hasAttribute("data-hand-card")
    || element.hasAttribute("data-opponent-hand-card")
    || element.hasAttribute("data-zone-fan-card")
    // Every child of the player's fan is a card: hand, wing or companion (the
    // companion carries no data attribute).
    || element.parentElement?.hasAttribute("data-hand-fan") === true
    || element.style.visibility === "hidden";
}

function isHandContainer(element: HTMLElement): boolean {
  return element.hasAttribute("data-player-hand") || element.hasAttribute("data-opponent-hand");
}

function elementWidth(element: HTMLElement): number {
  if (isCardLike(element)) {
    const variable = element.hasAttribute("data-opponent-hand-card")
      ? "--opponent-hand-card-w"
      : "--hand-card-w";
    return resolveLength(element.style.width || `var(${variable})`, element);
  }
  if (element.tagName === "SPAN") {
    return BADGE_PADDING_PX + (element.textContent ?? "").length * BADGE_CHAR_PX;
  }
  return 0;
}

function elementHeight(element: HTMLElement): number {
  if (isCardLike(element)) {
    const variable = element.hasAttribute("data-opponent-hand-card")
      ? "--opponent-hand-card-h"
      : "--hand-card-h";
    return resolveLength(element.style.height || `var(${variable})`, element);
  }
  // Only the opponent hand-size badge is a non-card flex item; its height
  // never participates in the horizontal comparison.
  return element.tagName === "SPAN" ? 20 : 0;
}

function elementMargin(element: HTMLElement): number {
  if (isCardLike(element)) {
    const declared = element.style.marginLeft;
    return declared ? resolveLength(declared, element) : 0;
  }
  return element.classList.contains("ml-2") ? BADGE_MARGIN_PX : 0;
}

function translateYPx(element: HTMLElement): number {
  const match = /translateY\((-?[\d.]+)px\)/.exec(element.style.transform);
  return match ? Number(match[1]) : 0;
}

function layoutBox(element: HTMLElement): DOMRect {
  const row = element.parentElement;
  if (!row) return new DOMRect(0, 0, 0, 0);
  const children = [...row.children] as HTMLElement[];
  const total = children.reduce(
    (sum, child) => sum + elementWidth(child) + elementMargin(child),
    0,
  );
  let x = (window.innerWidth - total) / 2;
  for (const child of children) {
    if (child === element) {
      return new DOMRect(
        x,
        FAN_TOP + translateYPx(element),
        elementWidth(element),
        elementHeight(element),
      );
    }
    x += elementWidth(child) + elementMargin(child);
  }
  return new DOMRect(0, 0, 0, 0);
}

let restoreLayout: (() => void) | null = null;
let measurementThrows = false;

function installLayout(): void {
  const proto = window.HTMLElement.prototype;
  const width = Object.getOwnPropertyDescriptor(proto, "offsetWidth");
  const height = Object.getOwnPropertyDescriptor(proto, "offsetHeight");
  const rect = Object.getOwnPropertyDescriptor(proto, "getBoundingClientRect");
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get: function (this: HTMLElement): number {
      if (isHandContainer(this)) return window.innerWidth;
      return elementWidth(this);
    },
  });
  Object.defineProperty(proto, "offsetHeight", {
    configurable: true,
    get: function (this: HTMLElement): number {
      if (isHandContainer(this)) return 600;
      return elementHeight(this);
    },
  });
  Object.defineProperty(proto, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value: function (this: HTMLElement): DOMRect {
      if (isCardLike(this) && this.style.visibility === "hidden" && measurementThrows) {
        throw new Error("layout unavailable");
      }
      if (isCardLike(this)) return layoutBox(this);
      if (isHandContainer(this)) return new DOMRect(0, 0, window.innerWidth, 600);
      return new DOMRect(0, 0, 0, 0);
    },
  });
  restoreLayout = () => {
    if (width) Object.defineProperty(proto, "offsetWidth", width);
    else Reflect.deleteProperty(proto, "offsetWidth");
    if (height) Object.defineProperty(proto, "offsetHeight", height);
    else Reflect.deleteProperty(proto, "offsetHeight");
    if (rect) Object.defineProperty(proto, "getBoundingClientRect", rect);
    else Reflect.deleteProperty(proto, "getBoundingClientRect");
  };
}

/** The same centre conversion the presenter applies to a measured probe, so a
 *  committed card's rectangle is comparable to `measureHandSlot`'s result. */
function committedRect(container: HTMLElement, selector: string) {
  const node = container.querySelector<HTMLElement>(selector);
  if (!node) throw new Error(`committed card missing: ${selector}`);
  const rect = node.getBoundingClientRect();
  return {
    x: rect.x + rect.width / 2 - node.offsetWidth / 2,
    y: rect.y + rect.height / 2 - node.offsetHeight / 2,
    width: node.offsetWidth,
    height: node.offsetHeight,
  };
}

/** At-rest mounts render their final `y`/`rotate` immediately (`initial={false}`
 *  at speed 0); wait for it so the fixture never compares against a frame the
 *  animation loop has not written yet. */
async function committedAtRest(container: HTMLElement, selector: string): Promise<void> {
  await waitFor(() => {
    const node = container.querySelector<HTMLElement>(selector);
    expect(node?.style.transform).toContain("translateY");
  });
}

/** Root sizing the components resolve their responsive expressions against,
 *  exactly as the page's `:root` does. */
function setViewportSizing(width: number, cardWidth: number, handScale: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  const root = document.documentElement.style;
  root.setProperty("--card-w", `${cardWidth}px`);
  root.setProperty("--card-h", `${cardWidth * (DEFAULT_CARD_H / DEFAULT_CARD_W)}px`);
  root.setProperty("--hand-card-scale", `${handScale}`);
}

function localState(hand: number[]) {
  const objects = [
    ...[...new Set(hand)].map((id) =>
      gameObjectFactory.withId(id).inHand().named(`Hand ${id}`).build(),
    ),
    gameObjectFactory.withId(GRAVEYARD_WING).inGraveyard().named("Flashback").build(),
    gameObjectFactory.withId(EXILE_WING).inExile().named("Foretold").build(),
    ...DRAWN.map((id) => gameObjectFactory.withId(id).inHand().named(`Drawn ${id}`).build()),
  ];
  const companion: CompanionInfo = {
    card: { card: { name: "Lurrus" }, count: 1 },
    used: false,
  };
  return buildGameState({
    players: buildPlayers([{ id: 0, hand, graveyard: [GRAVEYARD_WING], companion }, 1]),
    objects: Object.fromEntries(objects.map((object) => [String(object.id), object])),
    exile: [EXILE_WING],
  });
}

/** The player's hand with no castable wings and no companion: the row is just
 *  the hand cards, so the only geometry that changes is the hand's own. */
function handOnlyState(hand: number[]) {
  const objects = hand.map((id) =>
    gameObjectFactory.withId(id).inHand().named(`Card ${id}`).build(),
  );
  return buildGameState({
    players: buildPlayers([{ id: 0, hand }, 1]),
    objects: Object.fromEntries(objects.map((object) => [String(object.id), object])),
  });
}

function opponentState(hand: number[]) {
  const objects = [...new Set([...hand, ...OPPONENT_CARDS])].map((id) =>
    gameObjectFactory.withId(id).inHand().named(`Opponent ${id}`).build(),
  );
  return buildGameState({
    players: buildPlayers([0, { id: 1, hand }]),
    objects: Object.fromEntries(objects.map((object) => [String(object.id), object])),
  });
}

beforeEach(() => {
  Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 768 });
  setViewportSizing(DEFAULT_VIEWPORT_WIDTH, DEFAULT_CARD_W, DEFAULT_HAND_SCALE);
  measurementThrows = false;
  usePreferencesStore.setState({
    animationSpeedMultiplier: 1,
    pacingMultipliers: { effects: 1, combat: 1, banners: 1 },
  });
  useGameStore.setState({ gameMode: "local", spellCosts: {} });
  installLayout();
});

afterEach(() => {
  cleanup();
  restoreLayout?.();
  restoreLayout = null;
  const root = document.documentElement.style;
  root.removeProperty("--card-w");
  root.removeProperty("--card-h");
  root.removeProperty("--hand-card-scale");
  usePreferencesStore.setState({
    animationSpeedMultiplier: 1,
    pacingMultipliers: { effects: 1, combat: 1, banners: 1 },
  });
  useGameStore.setState({
    gameState: null,
    legalActionsByObject: {},
    spellCosts: {},
  });
  document.body.replaceChildren();
});

describe("a draw's destination in the committed hand fan", () => {
  it("matches the committed card for two draws with a graveyard wing and a companion", async () => {
    useGameStore.setState({
      gameState: localState([EXISTING]),
      legalActionsByObject: {
        [String(GRAVEYARD_WING)]: [castSpell(GRAVEYARD_WING)],
        [String(EXILE_WING)]: [castSpell(EXILE_WING)],
      },
    });
    const before = render(<PlayerHand />);

    // The step has not committed: the hand still holds one card, and this step
    // adds two. Each flight is aimed at the slot it will occupy in the FIVE-card
    // committed fan, not at the current end of a two-card row.
    const first = measureHandSlot(0, 0, 2);
    const second = measureHandSlot(0, 1, 2);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: localState([EXISTING, ...DRAWN]) });
    const committed = render(<PlayerHand />);
    const firstSelector = `[data-hand-card][data-object-id="${DRAWN[0]}"]`;
    const secondSelector = `[data-hand-card][data-object-id="${DRAWN[1]}"]`;
    await committedAtRest(committed.container, firstSelector);
    await committedAtRest(committed.container, secondSelector);
    const committedFirst = committedRect(committed.container, firstSelector);
    const committedSecond = committedRect(committed.container, secondSelector);

    expect(first).toEqual(committedFirst);
    expect(second).toEqual(committedSecond);
    // Two committed slots, not one fixed rectangle.
    expect(first!.x).not.toBe(second!.x);
  });

  it("matches the committed card in an opponent's fan", async () => {
    useGameStore.setState({ gameState: opponentState([OPPONENT_CARDS[0]]) });
    const before = render(<OpponentHand playerId={1} />);

    const first = measureHandSlot(1, 0, 2);
    const second = measureHandSlot(1, 1, 2);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: opponentState([...OPPONENT_CARDS]) });
    const committed = render(<OpponentHand playerId={1} />);
    const firstSelector = `[data-opponent-hand-card="${OPPONENT_CARDS[1]}"]`;
    const secondSelector = `[data-opponent-hand-card="${OPPONENT_CARDS[2]}"]`;
    await committedAtRest(committed.container, firstSelector);
    await committedAtRest(committed.container, secondSelector);
    const committedFirst = committedRect(committed.container, firstSelector);
    const committedSecond = committedRect(committed.container, secondSelector);

    expect(first).toEqual(committedFirst);
    expect(second).toEqual(committedSecond);
    expect(first!.x).not.toBe(second!.x);
  });
});

/** Inline declaration values by property name, independent of the browser's
 *  serialization order (custom properties included). */
function inlineStyle(element: HTMLElement): Record<string, string> {
  const entries: Record<string, string> = {};
  for (let index = 0; index < element.style.length; index += 1) {
    const property = element.style.item(index);
    entries[property] =
      `${element.style.getPropertyValue(property)}|${element.style.getPropertyPriority(property)}`;
  }
  return entries;
}

describe("a draw's whole-row geometry at the committed count", () => {
  it("lays the seven existing cards out at the eight-card overlap tier", async () => {
    useGameStore.setState({ gameState: handOnlyState([...SEVEN_CARDS]) });
    const before = render(<PlayerHand />);

    const predicted = measureHandSlot(0, 0, 1);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: handOnlyState([...SEVEN_CARDS, DRAWN_EIGHTH]) });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN_EIGHTH}"]`;
    await committedAtRest(committed.container, selector);

    expect(predicted).toEqual(committedRect(committed.container, selector));
    // The tier really changed with the eighth card: 7 overlap by 0.25 widths,
    // 8 by 4.5 / 7 - 1. If the existing cards kept their 7-card margins, the
    // measured row would be wider and the new slot would land further right.
    const seventh = committed.container.querySelector<HTMLElement>(
      `[data-hand-card][data-object-id="${SEVEN_CARDS[6]}"]`,
    );
    if (!seventh) throw new Error("seventh card missing");
    const committedMargin = resolveLength(seventh.style.marginLeft, seventh);
    expect(committedMargin).toBeCloseTo(
      resolveLength(getHandOverlap(8, "--hand-card-w", "wide"), seventh),
      5,
    );
    expect(committedMargin).not.toBeCloseTo(
      resolveLength(getHandOverlap(7, "--hand-card-w", "wide"), seventh),
      5,
    );
  });

  it("sizes the existing cards down when a draw crosses the responsive width cap", async () => {
    // 120px base at 1.4x = 168px cards. A two-card fan fits that inside the 92vw
    // budget; a three-card fan caps every card to 92 / 2.8 vw = ~131px.
    setViewportSizing(400, 120, DEFAULT_HAND_SCALE);
    useGameStore.setState({ gameState: handOnlyState([...CAP_HAND]) });
    const before = render(<PlayerHand />);

    const predicted = measureHandSlot(0, 0, 1);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: handOnlyState([...CAP_HAND, DRAWN_THIRD]) });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN_THIRD}"]`;
    await committedAtRest(committed.container, selector);

    expect(predicted).toEqual(committedRect(committed.container, selector));
    // Capped: 92vw / the three-card fan's width budget, not the 168px card.
    expect(predicted!.width).toBeCloseTo((0.92 * 400) / spreadFactor(3, "wide"), 1);
  });

  it("lays out the hand-size badge a sixth card adds to an opponent's fan", async () => {
    useGameStore.setState({ gameState: opponentState(OPPONENT_BADGE_HAND.slice(0, 5)) });
    const before = render(<OpponentHand playerId={1} />);

    const predicted = measureHandSlot(1, 0, 1);
    // The badge is a measurement-only node: the live hand keeps five cards and
    // no badge.
    expect(before.container.querySelectorAll("span")).toHaveLength(0);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: opponentState([...OPPONENT_BADGE_HAND]) });
    const committed = render(<OpponentHand playerId={1} />);
    const selector = `[data-opponent-hand-card="${OPPONENT_BADGE_HAND[5]}"]`;
    await committedAtRest(committed.container, selector);

    expect(committed.container.querySelector("span")?.textContent).toBe("6");
    expect(predicted).toEqual(committedRect(committed.container, selector));
  });

  it("keeps an existing badge's own text node when its count gains a digit", () => {
    const nine = Array.from({ length: 9 }, (_, index) => 700 + index);
    useGameStore.setState({ gameState: opponentState(nine) });
    const view = render(<OpponentHand playerId={1} />);
    const badge = view.container.querySelector("span");
    if (!badge) throw new Error("badge not rendered");
    const text = badge.firstChild;
    const expectUnchanged = () => {
      expect(badge.childNodes).toHaveLength(1);
      expect(badge.firstChild).toBe(text);
      expect(badge.textContent).toBe("9");
    };

    expect(measureHandSlot(1, 0, 1)).not.toBeNull();
    expectUnchanged();

    measurementThrows = true;
    expect(measureHandSlot(1, 0, 1)).toBeNull();
    expectUnchanged();
  });

  it("restores every touched inline style and child node, even when measuring throws", () => {
    useGameStore.setState({
      gameState: localState([EXISTING]),
      legalActionsByObject: {
        [String(GRAVEYARD_WING)]: [castSpell(GRAVEYARD_WING)],
        [String(EXILE_WING)]: [castSpell(EXILE_WING)],
      },
    });
    const view = render(<PlayerHand />);
    const container = view.container.querySelector<HTMLElement>("[data-player-hand]");
    const fan = view.container.querySelector<HTMLElement>("[data-hand-fan]");
    if (!container || !fan) throw new Error("player hand not rendered");

    const nodes = [...fan.children];
    const snapshot = () => ({
      container: inlineStyle(container),
      fan: inlineStyle(fan),
      cards: [...fan.children].map((node) => inlineStyle(node as HTMLElement)),
    });
    const original = snapshot();
    const expectUnchanged = () => {
      expect([...fan.children]).toEqual(nodes);
      expect(snapshot()).toEqual(original);
    };

    // Wings, hand cards and the companion all take part in the row, so all of
    // them are re-styled for the measurement.
    expect(measureHandSlot(0, 0, 2)).not.toBeNull();
    expectUnchanged();

    measurementThrows = true;
    expect(measureHandSlot(0, 1, 2)).toBeNull();
    expectUnchanged();
  });
});
