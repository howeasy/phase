import { StrictMode } from "react";
import type { DayNight, ManaColor } from "../../../adapter/types.ts";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useMomentCues } from "../../../animation/momentCues";
import { useGameStore } from "../../../stores/gameStore";
import { usePreferencesStore } from "../../../stores/preferencesStore";
import type { BoardBackground } from "../../../stores/preferencesStore";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory";
import { buildGameState, buildPlayer } from "../../../test/factories/gameStateFactory";
import { BattlefieldBackground, resolveBackground } from "../BattlefieldBackground";

const scene = vi.hoisted(() => ({ create: vi.fn(() => vi.fn()) }));
vi.mock("../arenaBackgroundScene.ts", () => ({ createArenaBackgroundScene: scene.create }));

const initialPreferences = usePreferencesStore.getInitialState();

describe("resolveBackground", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["air_angelic_sky", "White"],
    ["water_moonlit_ocean_temple", "Blue"],
    ["shadow_moon_coven_sanctum", "Black"],
    ["fire_molten", "Red"],
    ["earth_snowy_forest", "Green"],
  ])("resolves %s to its animated arena", (id, color) => {
    expect(resolveBackground(id, "", undefined, { current: null })).toEqual({ kind: "arena", color });
  });

  it("selects a random playmat for colorless decks in auto-wubrg mode", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const lock = { current: null };

    const background = resolveBackground("auto-wubrg" as BoardBackground, "", null, lock);

    expect(background).toEqual({ kind: "arena", color: "White" });
  });

  it("waits for deck data before locking a colored playmat", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const lock = { current: null };

    expect(resolveBackground("auto-wubrg" as BoardBackground, "", undefined, lock)).toBeNull();

    expect(resolveBackground("auto-wubrg" as BoardBackground, "", "Blue", lock)).toEqual({
      kind: "arena",
      color: "Blue",
    });
  });

  it("keeps the locked playmat when deck data is withheld on later renders", () => {
    // Once the lock is set, the component stops re-running the deck scan
    // (memo guard) and passes `undefined` on every later render. Dropping the
    // lock here renders a transparent layer — black board — on the next
    // render after any gameState change, the exact regression the component
    // test below reproduces.
    const lock = { current: "Blue" as ManaColor };

    expect(resolveBackground("auto-wubrg" as BoardBackground, "", undefined, lock)).toEqual({
      kind: "arena",
      color: "Blue",
    });
  });
});

describe("BattlefieldBackground", () => {
  afterEach(async () => {
    cleanup();
    // ArenaBackground starts its scene import in an effect and nothing waits
    // for it, so a row must not end with that load still running.
    await vi.dynamicImportSettled();
    useGameStore.setState({ gameMode: null, gameState: null });
    usePreferencesStore.setState(initialPreferences);
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("honors the VFX quality preference and keeps static art at minimal quality", async () => {
    usePreferencesStore.setState({ boardBackground: "fire_molten", vfxQuality: "full" });
    const { container } = render(<BattlefieldBackground />);
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(1));
    expect(scene.create.mock.calls[0].slice(1)).toEqual(["Red", "full", 1, 1]);

    act(() => usePreferencesStore.getState().setVfxQuality("reduced"));
    await waitFor(() => expect(scene.create).toHaveBeenCalledTimes(2));
    expect(scene.create.mock.calls[1].slice(1)).toEqual(["Red", "reduced", 1, 1]);

    act(() => usePreferencesStore.getState().setVfxQuality("minimal"));
    expect(scene.create).toHaveBeenCalledTimes(2);
    expect(container.querySelector("img")?.getAttribute("src")).toContain("molten-topdown.webp");
  });

  it("keeps the locked playmat across later game-state renders under StrictMode", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const library = buildGameObject({
      id: 1,
      owner: 0,
      card_types: { supertypes: [], core_types: ["Creature"], subtypes: [] },
      mana_cost: { type: "Cost", shards: ["Blue"], generic: 0 },
    });
    useGameStore.setState({
      gameMode: "ai",
      gameState: buildGameState({
        players: [buildPlayer({ id: 0, library: [1] })],
        objects: buildObjectMap(library),
        battlefield: [],
      }),
    });
    usePreferencesStore.setState({ boardBackground: "auto-wubrg", customBackgroundUrl: "" });

    const { container } = render(
      <StrictMode>
        <BattlefieldBackground />
      </StrictMode>,
    );

    expect(container.querySelector("img")?.getAttribute("src")).toContain(
      "/battlefield/arenas/ocean-temple-topdown.webp",
    );

    // A later game-state change (any action: tap, phase tick) re-runs the
    // deck scan, which short-circuits to undefined once the lock exists. The
    // locked playmat must survive that render — regression: the background
    // dropped to a transparent layer (black board) after the first action.
    act(() => {
      useGameStore.setState({
        gameState: buildGameState({
          players: [buildPlayer({ id: 0, library: [1], turns_taken: 1 })],
          objects: buildObjectMap(library),
          battlefield: [],
        }),
      });
    });

    expect(container.querySelector("img")?.getAttribute("src")).toContain(
      "/battlefield/arenas/ocean-temple-topdown.webp",
    );
  });

  describe("at night", () => {
    let finish = () => {};
    const animate = vi.fn((_frames: Keyframe[], _timing: KeyframeAnimationOptions) => ({
      cancel: vi.fn(), playbackRate: 1, finished: new Promise<void>((resolve) => { finish = resolve; }),
    }));
    const original = HTMLElement.prototype.animate;
    const set = (day_night: DayNight | undefined, nightFade: { ms: number } | null) => act(() => {
      useMomentCues.setState({ nightFade });
      useGameStore.setState({ gameState: buildGameState({ day_night }) });
    });
    beforeEach(() => {
      animate.mockClear();
      HTMLElement.prototype.animate = animate as unknown as typeof original;
      useMomentCues.setState({ nightFade: null });
    });
    afterEach(() => {
      HTMLElement.prototype.animate = original;
      useMomentCues.setState({ nightFade: null });
    });

    it.each(["none", "plain_slate", "fire_molten"] as const)("darkens the %s background from the state alone, without a fade", (boardBackground) => {
      usePreferencesStore.setState({ boardBackground });
      set("Night", null);
      const { queryByTestId } = render(<BattlefieldBackground />);
      expect(Number(queryByTestId("night-tint")!.style.opacity)).toBeGreaterThan(0);
      expect(animate).not.toHaveBeenCalled();
      set("Day", null);
      expect(queryByTestId("night-tint")).toBeNull();
      expect(animate).not.toHaveBeenCalled();
    });

    it("fades a live nightfall and daybreak, and only once each", async () => {
      usePreferencesStore.setState({ boardBackground: "plain_slate" });
      set("Day", null);
      const { queryByTestId, unmount } = render(<BattlefieldBackground />);
      const nightfall = { ms: 1200 };
      set("Night", nightfall);
      expect(animate).toHaveBeenCalledTimes(1);
      const [frames, timing] = animate.mock.calls[0];
      expect(frames[0].opacity).toBe(0);
      expect(Number(queryByTestId("night-tint")!.style.opacity)).toBe(frames[1].opacity);
      expect(timing.duration).toBe(1200);
      set("Night", nightfall);
      expect(animate).toHaveBeenCalledTimes(1);

      // Another background mounts a new layer, which is simply dark.
      unmount();
      const again = render(<BattlefieldBackground />);
      expect(animate).toHaveBeenCalledTimes(1);

      set("Day", { ms: 1200 });
      expect(animate).toHaveBeenCalledTimes(2);
      expect(animate.mock.calls[1][0][1].opacity).toBe(0);
      expect(again.queryByTestId("night-tint")).not.toBeNull();
      await act(async () => { finish(); });
      expect(again.queryByTestId("night-tint"), "nothing stays once the fade has ended").toBeNull();
    });
  });
});
