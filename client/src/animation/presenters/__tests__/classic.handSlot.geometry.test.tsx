import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompanionInfo, GameAction } from "../../../adapter/types.ts";
import { getHandOverlap, spreadFactor } from "../../../components/card/fanGeometry.ts";
import { OpponentHand } from "../../../components/hand/OpponentHand.tsx";
import { PlayerHand } from "../../../components/hand/PlayerHand.tsx";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import {
  buildGameObjectWithCoreTypes,
  buildObjectMap,
  gameObjectFactory,
} from "../../../test/factories/gameObjectFactory.ts";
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
        let fallback: number | null = null;
        if (this.peek() === ",") {
          this.index += 1;
          fallback = this.sum();
        }
        this.expect(")");
        const declared = inlineCustomProperty(this.element, property);
        if (declared !== null) return resolveLength(declared, this.element);
        if (fallback !== null) return fallback;
        throw new Error(`unresolved custom property: ${property}`);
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
function inlineCustomProperty(element: HTMLElement, name: string): string | null {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const value = node.style.getPropertyValue(name).trim();
    if (value) return value;
  }
  return null;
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
    angleDeg: Number(node.getAttribute("data-hand-rotation")),
    // OpponentHand's thumbnail is turned 180° inside its slot; the local
    // player's card face is not.
    facingDeg: node.hasAttribute("data-opponent-hand-card") ? 180 : 0,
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

/** A hand plus the seat's graveyard list, with every listed card as an object.
 *  Whether a graveyard card renders as a wing is decided by the legal actions
 *  the test sets on the store, exactly as `PlayerHand` decides it. */
function handAndGraveyardState(hand: number[], graveyard: number[]) {
  const objects = [
    ...hand.map((id) => gameObjectFactory.withId(id).inHand().named(`Hand ${id}`).build()),
    ...graveyard.map((id) => gameObjectFactory.withId(id).inGraveyard().named(`Grave ${id}`).build()),
  ];
  return buildGameState({
    players: buildPlayers([{ id: 0, hand, graveyard }, 1]),
    objects: buildObjectMap(...objects),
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
  // Restore spies over the layout shims before the shims themselves, so a test
  // that wraps `getBoundingClientRect` or `Element.remove` cannot leak them.
  vi.restoreAllMocks();
  restoreLayout?.();
  restoreLayout = null;
  const root = document.documentElement.style;
  root.removeProperty("--card-w");
  root.removeProperty("--card-h");
  root.removeProperty("--hand-card-scale");
  usePreferencesStore.setState({
    animationSpeedMultiplier: 1,
    pacingMultipliers: { effects: 1, combat: 1, banners: 1 },
    handSort: "none",
  });
  useUiStore.setState({ handFilter: "none" });
  useAnimationStore.getState().setAnimationNewState(null);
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

  it.each([0, 1])("matches every slot of a twenty-card draw into player %s's final fan", async (ownerId) => {
    const initial = [901, 902];
    const drawn = Array.from({ length: 20 }, (_, i) => 910 + i);
    // A card also leaves the hand in this snapshot: using today's count plus
    // draws would put every opponent slot one place too far to the right.
    const finalHand = [initial[1]!, ...drawn];
    const state = ownerId === 0 ? handOnlyState : opponentState;
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: state(initial) });
    const before = render(ownerId === 0 ? <PlayerHand /> : <OpponentHand playerId={1} />);
    useAnimationStore.getState().setAnimationNewState(state(finalHand));
    const predicted = drawn.map((id, index) => measureHandSlot(ownerId, index, drawn.length, id));
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);
    useGameStore.setState({ gameState: state(finalHand) });
    const committed = render(ownerId === 0 ? <PlayerHand /> : <OpponentHand playerId={1} />);
    for (const [index, id] of drawn.entries()) {
      const selector = ownerId === 0
        ? `[data-hand-card][data-object-id="${id}"]`
        : `[data-opponent-hand-card="${id}"]`;
      await committedAtRest(committed.container, selector);
      expect(predicted[index]).toEqual(committedRect(committed.container, selector));
    }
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

  it("carries a hand scope's narrower fan width budget into the measurement", async () => {
    // The desktop corner column narrows the budget on an ancestor of the hand,
    // which the measurement clone does not sit inside. happy-dom does not
    // inherit custom properties into computed style, so declare it on the hand.
    const narrow = (container: HTMLElement) => {
      const hand = container.querySelector<HTMLElement>("[data-player-hand]");
      if (!hand) throw new Error("hand missing");
      hand.style.setProperty("--hand-fan-width-budget", "60vw");
    };
    setViewportSizing(400, 120, DEFAULT_HAND_SCALE);
    useGameStore.setState({ gameState: handOnlyState([...CAP_HAND]) });
    const before = render(<PlayerHand />);
    narrow(before.container);

    const predicted = measureHandSlot(0, 0, 1);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: handOnlyState([...CAP_HAND, DRAWN_THIRD]) });
    const committed = render(<PlayerHand />);
    narrow(committed.container);
    const selector = `[data-hand-card][data-object-id="${DRAWN_THIRD}"]`;
    await committedAtRest(committed.container, selector);

    expect(predicted).toEqual(committedRect(committed.container, selector));
    expect(predicted!.width).toBeCloseTo((0.6 * 400) / spreadFactor(3, "wide"), 1);
  });

  it("lays out the hand-size badge a sixth card adds to an opponent's fan", async () => {
    useGameStore.setState({ gameState: opponentState(OPPONENT_BADGE_HAND.slice(0, 5)) });
    const before = render(<OpponentHand playerId={1} />);

    const predicted = measureHandSlot(1, 0, 1);
    // Only a direct flex child is the badge; decoded card surfaces also contain
    // spans. The live hand keeps five cards and no measurement-only badge.
    expect(before.container.querySelectorAll("[data-opponent-hand] > span")).toHaveLength(0);
    before.unmount();

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: opponentState([...OPPONENT_BADGE_HAND]) });
    const committed = render(<OpponentHand playerId={1} />);
    const selector = `[data-opponent-hand-card="${OPPONENT_BADGE_HAND[5]}"]`;
    await committedAtRest(committed.container, selector);

    expect(committed.container.querySelector("[data-opponent-hand] > span")?.textContent).toBe("6");
    expect(predicted).toEqual(committedRect(committed.container, selector));
  });

  it("keeps an existing badge's own text node when its count gains a digit", () => {
    const nine = Array.from({ length: 9 }, (_, index) => 700 + index);
    useGameStore.setState({ gameState: opponentState(nine) });
    const view = render(<OpponentHand playerId={1} />);
    const badge = view.container.querySelector("[data-opponent-hand] > span");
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

    // The measurement reads the live row but never restyles or reparents it:
    // the whole committed fan is built in an inert clone instead.
    expect(measureHandSlot(0, 0, 2)).not.toBeNull();
    expectUnchanged();

    measurementThrows = true;
    expect(measureHandSlot(0, 1, 2)).toBeNull();
    expectUnchanged();
  });

  it("leaves the live fan's nodes, order and styles untouched while it measures", () => {
    // One batch draws Alpha and removes Zulu: the row the commit will show is
    // [Alpha, Beta], so a measurement that reuses the live row must take Zulu
    // out of layout (the defect) unless it measures an inert copy.
    const ALPHA = 881;
    const BETA = 882;
    const ZULU = 883;
    const cards = [
      { id: ALPHA, name: "Alpha", coreType: "Artifact" as const },
      { id: BETA, name: "Beta", coreType: "Artifact" as const },
      { id: ZULU, name: "Zulu", coreType: "Artifact" as const },
    ];
    usePreferencesStore.setState({ handSort: "name" });
    useGameStore.setState({ gameState: organizedHandState(cards, [BETA, ZULU]) });
    const view = render(<PlayerHand />);
    const fan = view.container.querySelector<HTMLElement>("[data-hand-fan]");
    if (!fan) throw new Error("player hand not rendered");
    useAnimationStore.getState().setAnimationNewState(organizedHandState(cards, [ALPHA, BETA]));

    const nodes = [...fan.children] as HTMLElement[];
    const styles = nodes.map((node) => inlineStyle(node));
    // Every live node's removal, and every insertion into the live fan, is a
    // disturbance. Spying (not mocking) records a call while keeping failure
    // visible in the row snapshots below.
    const removals = nodes.map((node) => vi.spyOn(node, "remove"));
    const insertions = vi.spyOn(fan, "insertBefore");
    const rowDuringMeasurement: HTMLElement[][] = [];
    const stylesDuringMeasurement: Record<string, string>[][] = [];
    const measure = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ): DOMRect {
      if (this.hasAttribute("data-hand-measure-card")) {
        // The live row must be intact at the exact moment the slot is measured.
        rowDuringMeasurement.push([...fan.children] as HTMLElement[]);
        stylesDuringMeasurement.push(
          ([...fan.children] as HTMLElement[]).map((node) => inlineStyle(node)),
        );
      }
      return measure.call(this);
    });

    expect(measureHandSlot(0, 0, 1, ALPHA)).not.toBeNull();

    expect(rowDuringMeasurement).not.toHaveLength(0);
    for (const row of rowDuringMeasurement) expect(row).toEqual(nodes);
    for (const during of stylesDuringMeasurement) expect(during).toEqual(styles);
    for (const node of nodes) expect(node.parentElement).toBe(fan);
    expect(removals.map((spy) => spy.mock.calls)).toEqual(nodes.map(() => []));
    expect(insertions).not.toHaveBeenCalled();
    expect([...fan.children]).toEqual(nodes);
    expect([...fan.children].map((node) => inlineStyle(node as HTMLElement))).toEqual(styles);
    useAnimationStore.getState().setAnimationNewState(null);
  });

  it("measures the fan with a graveyard wing the commit adds", async () => {
    const HAND = 861;
    const DRAWN_WINGED = 862;
    const FLASHBACK = 863;
    const pre = handAndGraveyardState([HAND], [FLASHBACK]);
    const post = handAndGraveyardState([HAND, DRAWN_WINGED], [FLASHBACK]);
    const legal = { [String(FLASHBACK)]: [castSpell(FLASHBACK)] };
    useGameStore.setState({ gameState: pre, legalActionsByObject: {} });
    const before = render(<PlayerHand />);
    const wingSelector = `[data-zone-fan-card][data-object-id="${FLASHBACK}"]`;
    expect(before.container.querySelector(wingSelector)).toBeNull();

    // The incoming snapshot makes the graveyard card castable, so the commit
    // will grow a graveyard wing the live fan does not show yet.
    useAnimationStore.getState().setAnimationNewState(post, legal);
    const predicted = measureHandSlot(0, 0, 1, DRAWN_WINGED);
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: post, legalActionsByObject: legal });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN_WINGED}"]`;
    await committedAtRest(committed.container, selector);

    expect(committed.container.querySelector(wingSelector)).not.toBeNull();
    expect(predicted).toEqual(committedRect(committed.container, selector));
  });

  it("measures the fan with a graveyard wing the commit removes", async () => {
    const HAND = 871;
    const DRAWN_UNWINGED = 872;
    const CAST = 873;
    const pre = handAndGraveyardState([HAND], [CAST]);
    // The graveyard card left the graveyard for the commit, so no wing follows
    // the hand even though the live fan still shows one.
    const post = handAndGraveyardState([HAND, DRAWN_UNWINGED], []);
    useGameStore.setState({
      gameState: pre,
      legalActionsByObject: { [String(CAST)]: [castSpell(CAST)] },
    });
    const before = render(<PlayerHand />);
    const wingSelector = `[data-zone-fan-card][data-object-id="${CAST}"]`;
    expect(before.container.querySelector(wingSelector)).not.toBeNull();

    useAnimationStore.getState().setAnimationNewState(post, {});
    const predicted = measureHandSlot(0, 0, 1, DRAWN_UNWINGED);
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: post, legalActionsByObject: {} });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN_UNWINGED}"]`;
    await committedAtRest(committed.container, selector);

    expect(committed.container.querySelector(wingSelector)).toBeNull();
    expect(predicted).toEqual(committedRect(committed.container, selector));
  });
});

/** A hand whose committed display the organizer orders, with real names and
 *  core types so its sort and hide-filter have something to read. */
function organizedHandState(
  cards: { id: number; name: string; coreType: "Creature" | "Land" | "Artifact" }[],
  hand: number[],
) {
  const objects = cards.map((card) =>
    buildGameObjectWithCoreTypes([card.coreType], {
      id: card.id,
      name: card.name,
      owner: 0,
      zone: "Hand",
      display_visible_to_viewer: true,
    }),
  );
  return buildGameState({
    players: buildPlayers([{ id: 0, hand }, 1]),
    objects: buildObjectMap(...objects),
  });
}

describe("a draw's landing under the hand organizer", () => {
  it("lands in the sorted slot the committed hand shows", async () => {
    const EXISTING = 801;
    const DRAWN = 802;
    const cards = [
      { id: EXISTING, name: "Zulu", coreType: "Artifact" as const },
      { id: DRAWN, name: "Alpha", coreType: "Artifact" as const },
    ];
    usePreferencesStore.setState({ handSort: "name", animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: organizedHandState(cards, [EXISTING]) });
    const before = render(<PlayerHand />);

    // The commit has not landed: the hand shows Zulu only. The draw's own
    // organizer places Alpha ahead of it, not after the row.
    useAnimationStore
      .getState()
      .setAnimationNewState(organizedHandState(cards, [EXISTING, DRAWN]));
    const predicted = measureHandSlot(0, 0, 1, DRAWN);
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    useGameStore.setState({ gameState: organizedHandState(cards, [EXISTING, DRAWN]) });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN}"]`;
    await committedAtRest(committed.container, selector);

    expect(predicted).toEqual(committedRect(committed.container, selector));
    const first = committed.container.querySelector<HTMLElement>("[data-hand-card]");
    expect(first?.getAttribute("data-object-id")).toBe(String(DRAWN));
  });

  it("lands in the sorted, filtered slot the committed hand shows", async () => {
    const CREATURE = 811;
    const HIDDEN_LAND = 812;
    const DRAWN = 813;
    const cards = [
      { id: CREATURE, name: "Zulu", coreType: "Creature" as const },
      { id: HIDDEN_LAND, name: "Beta", coreType: "Land" as const },
      { id: DRAWN, name: "Alpha", coreType: "Creature" as const },
    ];
    usePreferencesStore.setState({ handSort: "name", animationSpeedMultiplier: 0 });
    useUiStore.setState({ handFilter: "creatures" });
    useGameStore.setState({ gameState: organizedHandState(cards, [CREATURE, HIDDEN_LAND]) });
    const before = render(<PlayerHand />);

    useAnimationStore
      .getState()
      .setAnimationNewState(organizedHandState(cards, [CREATURE, HIDDEN_LAND, DRAWN]));
    const predicted = measureHandSlot(0, 0, 1, DRAWN);
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    useGameStore.setState({
      gameState: organizedHandState(cards, [CREATURE, HIDDEN_LAND, DRAWN]),
    });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN}"]`;
    await committedAtRest(committed.container, selector);

    expect(predicted).toEqual(committedRect(committed.container, selector));
    // The hidden land is not part of the displayed row; the drawn creature
    // sorts ahead of the existing one.
    expect(
      committed.container.querySelector(`[data-hand-card][data-object-id="${HIDDEN_LAND}"]`),
    ).toBeNull();
    const first = committed.container.querySelector<HTMLElement>("[data-hand-card]");
    expect(first?.getAttribute("data-object-id")).toBe(String(DRAWN));
  });

  it("does not widen the fan for a drawn card the hide-filter removes", async () => {
    const CREATURE = 821;
    const HIDDEN_LAND = 822;
    const DRAWN_LAND = 823;
    const cards = [
      { id: CREATURE, name: "Alpha", coreType: "Creature" as const },
      { id: HIDDEN_LAND, name: "Beta", coreType: "Land" as const },
      { id: DRAWN_LAND, name: "Gamma", coreType: "Land" as const },
    ];
    usePreferencesStore.setState({ animationSpeedMultiplier: 0 });
    useUiStore.setState({ handFilter: "creatures" });
    useGameStore.setState({ gameState: organizedHandState(cards, [CREATURE, HIDDEN_LAND]) });
    const before = render(<PlayerHand />);

    // The filter also hides the drawn land, so the committed fan keeps its one
    // visible card; the flight aims at that last visible slot.
    useAnimationStore
      .getState()
      .setAnimationNewState(organizedHandState(cards, [CREATURE, HIDDEN_LAND, DRAWN_LAND]));
    const predicted = measureHandSlot(0, 0, 1, DRAWN_LAND);
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    useGameStore.setState({
      gameState: organizedHandState(cards, [CREATURE, HIDDEN_LAND, DRAWN_LAND]),
    });
    const committed = render(<PlayerHand />);
    const creatureSelector = `[data-hand-card][data-object-id="${CREATURE}"]`;
    await committedAtRest(committed.container, creatureSelector);

    const fan = committed.container.querySelector<HTMLElement>("[data-hand-fan]");
    expect(fan?.querySelectorAll("[data-hand-card]")).toHaveLength(1);
    expect(
      committed.container.querySelector(`[data-hand-card][data-object-id="${DRAWN_LAND}"]`),
    ).toBeNull();
    expect(predicted).toEqual(committedRect(committed.container, creatureSelector));
  });

  it("lands a drawn card the playable filter shows only after the commit", async () => {
    const CREATURE = 831;
    const DRAWN = 832;
    const cards = [
      { id: CREATURE, name: "Zulu", coreType: "Creature" as const },
      { id: DRAWN, name: "Alpha", coreType: "Creature" as const },
    ];
    usePreferencesStore.setState({ handSort: "name", animationSpeedMultiplier: 0 });
    useUiStore.setState({ handFilter: "playable" });
    // Before the draw nothing in hand is playable; the drawn card does not
    // exist yet, so the store's own legal map can never name it.
    useGameStore.setState({
      gameState: organizedHandState(cards, [CREATURE]),
      legalActionsByObject: {},
    });
    const before = render(<PlayerHand />);

    // The incoming snapshot's legal result lists the drawn card as castable.
    useAnimationStore.getState().setAnimationNewState(
      organizedHandState(cards, [CREATURE, DRAWN]),
      { [String(DRAWN)]: [castSpell(DRAWN)] },
    );
    const predicted = measureHandSlot(0, 0, 1, DRAWN);
    // The committed fan filters the creature out and shows the drawn card.
    expect(predicted).not.toBeNull();
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    useGameStore.setState({
      gameState: organizedHandState(cards, [CREATURE, DRAWN]),
      legalActionsByObject: { [String(DRAWN)]: [castSpell(DRAWN)] },
    });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${DRAWN}"]`;
    await committedAtRest(committed.container, selector);
    expect(predicted).toEqual(committedRect(committed.container, selector));
  });

  it("measures the committed row when one batch draws a card and removes another", async () => {
    const ALPHA = 841;
    const BETA = 842;
    const ZULU = 843;
    const cards = [
      { id: ALPHA, name: "Alpha", coreType: "Artifact" as const },
      { id: BETA, name: "Beta", coreType: "Artifact" as const },
      { id: ZULU, name: "Zulu", coreType: "Artifact" as const },
    ];
    usePreferencesStore.setState({ handSort: "name", animationSpeedMultiplier: 0 });
    useGameStore.setState({ gameState: organizedHandState(cards, [BETA, ZULU]) });
    const before = render(<PlayerHand />);
    const fan = before.container.querySelector<HTMLElement>("[data-hand-fan]");
    if (!fan) throw new Error("player hand fan not rendered");
    const liveChildren = [...fan.children];
    const liveStyles = liveChildren.map((node) => inlineStyle(node as HTMLElement));

    // Same batch: Alpha is drawn and Zulu leaves the hand. The committed fan is
    // [Alpha, Beta]; Zulu still has a live card node today, and leaving it in
    // the flex row would measure a three-card centered row.
    useAnimationStore
      .getState()
      .setAnimationNewState(organizedHandState(cards, [ALPHA, BETA]));
    const predicted = measureHandSlot(0, 0, 1, ALPHA);
    // The departing card is back in the live row, untouched, as soon as
    // measuring returns.
    expect([...fan.children]).toEqual(liveChildren);
    expect([...fan.children].map((node) => inlineStyle(node as HTMLElement))).toEqual(liveStyles);

    // A measurement that fails restores the same row: the departing card comes
    // back on the throw path too.
    measurementThrows = true;
    expect(measureHandSlot(0, 0, 1, ALPHA)).toBeNull();
    measurementThrows = false;
    expect([...fan.children]).toEqual(liveChildren);
    expect([...fan.children].map((node) => inlineStyle(node as HTMLElement))).toEqual(liveStyles);
    before.unmount();
    useAnimationStore.getState().setAnimationNewState(null);

    useGameStore.setState({ gameState: organizedHandState(cards, [ALPHA, BETA]) });
    const committed = render(<PlayerHand />);
    const selector = `[data-hand-card][data-object-id="${ALPHA}"]`;
    await committedAtRest(committed.container, selector);
    expect(predicted).toEqual(committedRect(committed.container, selector));
  });
});
