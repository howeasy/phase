import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameEvent, GameState, PlayerId } from "../../../adapter/types.ts";
import {
  BIG_CUE_MS, CUE_PHASE_MS, cancelMomentCues, finishCueTravel, placeCueLabel, startMomentCues, useMomentCues,
  type MomentCue,
} from "../../../animation/momentCues.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { buildGameState, buildLegalActionsResult, buildPlayer } from "../../../test/factories/gameStateFactory.ts";
import { StateLight, TableStateLight, TABLE_WASH_HOLD_MS } from "../StateLight.tsx";

// Resolved from this file's path: Vite rewrites `new URL("<relative>", import.meta.url)`
// to a root-relative URL, which readFileSync cannot open.
const STYLESHEET = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../../index.css"),
  "utf8",
);

/** Whitespace-normalized declarations for an exact selector. */
function declarationsOf(selector: string): Map<string, string>[] {
  const css = STYLESHEET.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((rule) => rule[1].trim() === selector)
    .map((rule) => new Map(
      rule[2].split(";").flatMap((declaration) => {
        const colon = declaration.indexOf(":");
        return colon > 0
          ? [[
            declaration.slice(0, colon).trim(),
            declaration.slice(colon + 1).trim().replace(/\s+/g, " "),
          ] as const]
          : [];
      }),
    ));
}

function declarations(selector: string): Map<string, string> {
  const rules = declarationsOf(selector);
  if (rules.length === 0) throw new Error(`missing rule: ${selector}`);
  return rules[0];
}

/** Every rule with this exact selector that sets `property` must set it to
 *  `expected`: a later override further down the sheet cannot change what the
 *  replay board falls back to unseen. */
function everyRuleSets(selector: string, property: string, expected: string) {
  const values = declarationsOf(selector).flatMap((rule) => (rule.has(property) ? [rule.get(property)!] : []));
  expect(values.length).toBeGreaterThan(0);
  for (const value of values) expect(value).toBe(expected);
}

describe("the wash during seat moment cues", () => {
  const seatCue = (id = 1): MomentCue => ({
    id, slot: 1, running: true, phase: "label", moment: "monarch", queuedAt: performance.now(),
    run: { startedAt: performance.now() },
  });
  const setCue = (cue: MomentCue) => act(() => useMomentCues.setState({ cues: [cue] }));
  const lit = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-state-lit="true"]');
  const step = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  });
  afterEach(() => {
    cleanup();
    cancelMomentCues();
    usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
    vi.useRealTimers();
  });

  it.each([
    ["ends", () => useMomentCues.setState({ cues: [] })],
    ["is cancelled", cancelMomentCues],
    ["is turned off at speed zero", () => usePreferencesStore.setState({ animationSpeedMultiplier: 0 })],
  ] as const)("retains an existing tone and releases it when the cue %s", (reason, release) => {
    const view = render(<TableStateLight tone="emerald" side="bottom" act="me" />);
    const original = lit(view.container)!;
    setCue(seatCue());
    view.rerender(<TableStateLight tone="rose" side="top" act="them" />);
    expect(lit(view.container)).toBe(original);
    expect(original.style.animationDuration).toBe("2400ms");
    expect(original).toHaveAttribute("data-state-side", "bottom");
    act(() => { release(); });
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "rose");
    if (reason !== "is turned off at speed zero") expect(lit(view.container)!.style.transitionDuration).toBe("900ms, 550ms, 400ms");
  });

  it("keeps a dark wash dark, with a wall-clock cap that phase and speed changes cannot extend", () => {
    const view = render(<TableStateLight tone={null} />);
    const cue = seatCue();
    setCue(cue);
    view.rerender(<TableStateLight tone="emerald" />);
    step(TABLE_WASH_HOLD_MS - 10);
    setCue({ ...cue, phase: "fold" });
    act(() => usePreferencesStore.setState({ animationSpeedMultiplier: 2 }));
    expect(lit(view.container)).toBeNull();
    step(10);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");
    expect(lit(view.container)!.style.transitionDuration).toBe("1800ms, 1100ms, 800ms");
  });

  it("gives a successive seat cue its own cap while retaining the displayed wash", () => {
    const view = render(<TableStateLight tone={null} />);
    setCue(seatCue());
    view.rerender(<TableStateLight tone="rose" />);
    step(900);
    setCue(seatCue(2));
    step(TABLE_WASH_HOLD_MS - 1);
    expect(lit(view.container)).toBeNull();
    step(1);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "rose");
  });

  it.each([
    { ...seatCue(), slot: "table", moment: "night" } satisfies MomentCue,
    { ...seatCue(), running: false } satisfies MomentCue,
  ])("leaves the wash live with cue $moment running=$running in slot $slot", (cue) => {
    const view = render(<TableStateLight tone={null} />);
    setCue(cue);
    view.rerender(<TableStateLight tone="amber" />);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "amber");
  });
});

describe("the wash during live cues", () => {
  const SEATS: readonly PlayerId[] = [0, 1];
  const board = (overrides: Partial<GameState> = {}) => buildGameState({
    players: SEATS.map((id) => buildPlayer({ id })), seat_order: [...SEATS], ...overrides,
  });
  const monarch = (player_id: PlayerId): GameEvent => ({ type: "MonarchChanged", data: { player_id } });
  const initiative = (player_id: PlayerId): GameEvent => ({ type: "InitiativeTaken", data: { player_id } });
  let seq = 0;
  let stop = () => {};

  const commit = (after: GameState, events: GameEvent[]) => {
    act(() => {
      useGameStore.getState().commitEngineSnapshot(
        { state: after, seq: ++seq, legalResult: buildLegalActionsResult() },
        { events },
      );
    });
  };
  /** Commit the starting board, then read updates live the way the game does. */
  const live = (initial: GameState) => {
    useGameStore.setState(useGameStore.getInitialState(), true);
    seq = 0;
    commit(initial, []);
    stop = startMomentCues();
  };
  const running = () => useMomentCues.getState().cues.find((cue) => cue.running);
  const placeRunningLabel = () => act(() => {
    const cue = running();
    if (cue) placeCueLabel(cue.id);
  });
  const lit = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-state-lit="true"]');
  const step = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    usePreferencesStore.setState({ animationSpeedMultiplier: 1 });
  });
  afterEach(() => {
    cleanup();
    stop();
    stop = () => {};
    useGameStore.setState(useGameStore.getInitialState(), true);
    cancelMomentCues();
    usePreferencesStore.setState(usePreferencesStore.getInitialState(), true);
    vi.useRealTimers();
  });

  it("holds the wash from a live monarch change through the next queued cue, then releases it", () => {
    live(board());
    const view = render(<TableStateLight tone="emerald" side="bottom" act="me" />);
    commit(board({ monarch: 1, initiative: 1 }), [monarch(1), initiative(1)]);
    expect(useMomentCues.getState().cues, "one running and one queued").toHaveLength(2);
    expect(running()).toMatchObject({ slot: 1, moment: "monarch", phase: "label" });
    placeRunningLabel();
    view.rerender(<TableStateLight tone="rose" side="top" act="them" />);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");
    expect(lit(view.container)).toHaveAttribute("data-state-side", "bottom");

    step(BIG_CUE_MS.label + BIG_CUE_MS.fold - 1);
    expect(running()).toMatchObject({ slot: 1, moment: "monarch", phase: "fold" });
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");

    step(1);
    expect(running()).toMatchObject({ slot: 1, moment: "initiative", phase: "label" });
    placeRunningLabel();
    view.rerender(<TableStateLight tone="amber" side="top" act="them" />);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");
    expect(lit(view.container)).toHaveAttribute("data-state-side", "bottom");

    step(BIG_CUE_MS.label + BIG_CUE_MS.fold - 1);
    expect(running()).toMatchObject({ slot: 1, moment: "initiative", phase: "fold" });
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");

    step(1);
    expect(useMomentCues.getState().cues).toEqual([]);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "amber");
    expect(lit(view.container)).toHaveAttribute("data-state-side", "top");
  });

  it("releases the wash at the 1.6 s cap while a live monarch cue is still running", () => {
    live(board({ monarch: 0 }));
    const view = render(<TableStateLight tone="emerald" side="bottom" act="me" />);
    commit(board({ monarch: 1 }), [monarch(1)]);
    expect(running()).toMatchObject({ slot: 1, moment: "monarch", phase: "travel" });
    view.rerender(<TableStateLight tone="rose" side="top" act="them" />);
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");

    step(CUE_PHASE_MS.travel);
    const flight = running();
    expect(flight).toMatchObject({ phase: "travel" });
    act(() => { finishCueTravel(flight!.id); });
    expect(running()).toMatchObject({ slot: 1, moment: "monarch", phase: "label" });
    placeRunningLabel();
    step(TABLE_WASH_HOLD_MS - CUE_PHASE_MS.travel - 1);
    expect(running(), "the cue outlasts the wash cap").toMatchObject({ slot: 1, moment: "monarch", phase: "label" });
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "emerald");

    step(1);
    expect(running()).toMatchObject({ slot: 1, moment: "monarch", phase: "label" });
    expect(lit(view.container)).toHaveAttribute("data-state-tone", "rose");
    expect(lit(view.container)).toHaveAttribute("data-state-side", "top");
  });
});

describe("StateLight", () => {
  afterEach(cleanup);

  it("stays mounted when the light clears, keeping the rose tone for the fade", () => {
    const { container, rerender } = render(<StateLight tone="rose" side="top" act="them" />);
    const wash = container.querySelector(".state-light")!;
    expect(wash).toHaveAttribute("data-state-lit", "true");

    rerender(<StateLight tone={null} side="top" act="them" />);
    expect(container.querySelector(".state-light")).toBe(wash);
    expect(wash).toHaveAttribute("data-state-lit", "false");
    expect(wash).toHaveAttribute("data-state-tone", "rose");
    expect(wash).toHaveAttribute("data-state-side", "top");
  });

  it("cross-fades a direct actor change without recoloring the outgoing wash", () => {
    const { container, rerender } = render(<StateLight tone="emerald" side="bottom" act="me" />);
    const outgoing = container.querySelector('[data-state-lit="true"]');
    const incoming = container.querySelector('[data-state-tone="rose"]');
    expect(incoming).toHaveAttribute("data-state-lit", "false");
    rerender(<StateLight tone="rose" side="top" act="them" />);
    expect(outgoing).toHaveAttribute("data-state-lit", "false");
    expect(outgoing).toHaveAttribute("data-state-tone", "emerald");
    expect(outgoing).toHaveAttribute("data-state-side", "bottom");
    expect(incoming).toHaveAttribute("data-state-lit", "true");
    expect(incoming).toHaveAttribute("data-state-side", "top");
  });

  it("fades every tone in over 0.9s and out over 0.35s at the softer strength", () => {
    const base = declarations(".state-light");
    expect(base.get("opacity")).toBe("0");
    expect(base.get("--state-wash")).toBeUndefined();
    expect(base.get("background")).toContain("var(--state-wash, 18%)");
    expect(base.get("background")).toContain("rgb(2 6 23 / 0.25) 45%");
    expect(base.get("transition")).toBe(
      "opacity 0.35s ease, transform 0.55s cubic-bezier(0.3, 0.8, 0.3, 1), background 0.4s",
    );

    const lit = declarations('.state-light[data-state-lit="true"]');
    expect(lit.get("opacity")).toBe("1");
    expect(lit.get("transition-duration")).toBe("0.9s, 0.55s, 0.4s");

    expect(declarationsOf('.state-light[data-state-tone="rose"]')).toHaveLength(0);
    expect(declarationsOf('.state-light[data-state-tone="amber"]')).toHaveLength(0);
    const emerald = declarations('.state-light[data-state-tone="emerald"]');
    expect(emerald.get("background")).toContain("var(--state-who) 30%");
    expect(emerald.get("background")).toContain("rgb(2 20 14 / 0.3) 45%");
    expect(
      declarations('.state-light[data-state-tone="emerald"][data-state-lit="true"]')
        .get("animation"),
    ).toContain("state-light-breathe");
  });

  it("draws no edge line and no skirt: the fade itself reaches the screen's bottom", () => {
    const css = STYLESHEET.replace(/\/\*[\s\S]*?\*\//g, "");
    const generated = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)]
      .map((rule) => rule[1].trim())
      .filter((selector) => selector.includes(".state-light") && /::?(before|after)\b/.test(selector));
    expect(generated).toEqual([]);
    // The local seat's wash grows by the room under the board row, which the
    // page publishes, so it ends at the screen's bottom edge.
    const bottom = declarations('.state-light[data-state-side="bottom"]');
    // Where nothing publishes it (the replay board), amber and rose keep their
    // old 8% below the board.
    expect(bottom.get("bottom")).toBe("calc(0px - var(--wash-below, 8%))");
    expect(bottom.get("height")).toBe("calc(50% + var(--wash-below, 8%))");
    const emerald = declarations('.state-light[data-state-tone="emerald"][data-state-side="bottom"]');
    expect(emerald.get("bottom")).toBe("calc(0px - var(--wash-below, 0px))");
    expect(emerald.get("height")).toBe("calc(58% + var(--wash-below, 0px))");
    // No later rule for the same selector may change those fallbacks.
    const bottomSelector = '.state-light[data-state-side="bottom"]';
    const unquoted = (selector: string) => selector.replace(/["'\s]/g, "");
    everyRuleSets(bottomSelector, "bottom", "calc(0px - var(--wash-below, 8%))");
    everyRuleSets(bottomSelector, "height", "calc(50% + var(--wash-below, 8%))");
    const emeraldSelector = '.state-light[data-state-tone="emerald"][data-state-side="bottom"]';
    everyRuleSets(emeraldSelector, "bottom", "calc(0px - var(--wash-below, 0px))");
    everyRuleSets(emeraldSelector, "height", "calc(58% + var(--wash-below, 0px))");
    // Check .state-light rules with an explicit bottom-side equality
    // selector after removing quotes and spaces.
    const sheet = STYLESHEET.replace(/\/\*[\s\S]*?\*\//g, "");
    const bottomRules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) => {
      // The browser matches `[a=b]`, `[a="b"]` and `[a = b]` alike, so compare
      // with quotes and spaces removed.
      const selector = unquoted(rule[1].trim());
      return selector.includes(".state-light") && selector.includes("[data-state-side=bottom]");
    });
    // A new matching selector must be added to the allowlist and its
    // fallback checked here.
    const known = new Set([unquoted(bottomSelector), unquoted(emeraldSelector)]);
    const unknown = bottomRules.map((rule) => unquoted(rule[1].trim())).filter((selector) => !known.has(selector));
    expect(unknown).toEqual([]);
    for (const rule of bottomRules) {
      const fallback = unquoted(rule[1]).includes("data-state-tone=emerald") ? "0px" : "8%";
      for (const match of rule[2].matchAll(/(?:^|;)\s*(bottom|height)\s*:\s*([^;]+)/g)) {
        expect(match[2].replace(/\s+/g, " ").trim(), `${rule[1].trim()} ${match[1]}`).toContain(`var(--wash-below, ${fallback})`);
      }
    }
  });
});
