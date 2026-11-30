import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { audioManager } from "../../../audio/AudioManager";
import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState } from "../../../test/factories/gameStateFactory.ts";
import { createClassicPresenter } from "../classic.ts";
import { applyCombatSlam, cancelCombatMotions } from "../../../components/animation/CardSlamAnimation.tsx";
import { COMBAT_STRIKE_BANDS } from "../../combatStrike.ts";
import type { ActiveAbilityCopy, ActiveAllTargetsFizzle, ActiveCardTurn } from "../types.ts";

function presenterFactory(getPosition: (objectId: number) => DOMRect | undefined = () => undefined) {
  const setCardTurns = vi.fn();
  const setAbilityCopies = vi.fn();
  const setAllTargetsFizzles = vi.fn();
  const setFloats = vi.fn();
  // Registry-only fixtures still need live DOM geometry for viewport motion.
  for (const el of document.querySelectorAll<HTMLElement>("[data-object-id], [data-permanent-card]")) {
    const id = Number(el.dataset.objectId ?? el.dataset.permanentCard);
    const box = getPosition(id);
    if (box && el.getBoundingClientRect().width === 0) {
      el.getBoundingClientRect = () => box;
      el.style.width = `${box.width}px`;
      el.style.height = `${box.height}px`;
    }
  }
  const presenter = createClassicPresenter({
    containerRef: { current: null },
    particleRef: { current: null },
    pace: 1,
    vfxQuality: "full",
    getPosition,
    setFloats,
    setDeathClones: vi.fn(),
    setQuietRemovals: vi.fn(),
    setReveals: vi.fn(),
    setCastArcs: vi.fn(),
    setMillReveals: vi.fn(),
    setHandDraws: vi.fn(),
    setRippleReveals: vi.fn(),
    setFizzles: vi.fn(),
    setAllTargetsFizzles,
    setCardTurns,
    setAbilityCopies,
    setMeldForges: vi.fn(),
    setVignette: vi.fn(),
    addPendingDeath: vi.fn(),
    scheduleStepTimeout: vi.fn(),
  });
  return { presenter, setCardTurns, setAbilityCopies, setAllTargetsFizzles, setFloats };
}

interface MockAnimation {
  cancel: ReturnType<typeof vi.fn>;
  onfinish: (() => void) | null;
  oncancel: (() => void) | null;
}

function stubAnimate(element: Element): MockAnimation {
  const animation: MockAnimation = { cancel: vi.fn(), onfinish: null, oncancel: null };
  (element as HTMLElement).animate = vi.fn(() => animation) as unknown as Element["animate"];
  return animation;
}

function animateOf(element: Element): ReturnType<typeof vi.fn> {
  return (element as HTMLElement).animate as unknown as ReturnType<typeof vi.fn>;
}

beforeEach(() => {
  useGameStore.setState({ gameState: null, lastCommittedSeq: 0 });
  useAnimationStore.setState({ abandonedSnapshotSeq: 0, flightVeiledObjectIds: new Set<number>() });
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  useGameStore.setState({ gameState: null, lastCommittedSeq: 0 });
  useAnimationStore.setState({ abandonedSnapshotSeq: 0, flightVeiledObjectIds: new Set<number>() });
});

describe("the missing moments in the Classic presenter", () => {
  it.each([[2, 5, 260], [3, 10, 340], [7, 18, 420]])(
    "shakes only the struck surface for a %i-damage hit, and not under reduced motion",
    (amount, nudge, duration) => {
      const sound = vi.spyOn(audioManager, "playSfx").mockImplementation(() => {});
      try {
        document.body.innerHTML = '<div data-object-id="1"></div><div data-player-hud="0"></div>';
        const [card, hud] = Array.from(document.body.children);
        stubAnimate(card);
        stubAnimate(hud);
        const { presenter } = presenterFactory();
        presenter.landDamageHit({ x: 100, y: 100 }, amount, { Object: 1 }, false, 2);
        expect(animateOf(card)).toHaveBeenCalledWith(
          expect.arrayContaining([{ translate: `${-nudge}px 0` }]), { duration: duration * 2 },
        );
        presenter.landDamageHit({ x: 10, y: 50 }, amount, { Player: 0 }, true, 2);
        expect(animateOf(hud)).not.toHaveBeenCalled();
        expect(sound).toHaveBeenCalledTimes(2);
      } finally {
        sound.mockRestore();
      }
    },
  );

  it("publishes a card turn for the overlay to render", () => {
    const { presenter, setCardTurns } = presenterFactory();
    const turn: Omit<ActiveCardTurn, "id"> = {
      objectId: 7,
      position: { x: 1, y: 2, width: 63, height: 88 },
      before: null,
      after: null,
      timeScale: 1,
      mode: "turn",
      snapshotSeq: 5,
    };

    presenter.spawnCardTurn(turn);

    expect(setCardTurns).toHaveBeenCalledTimes(1);
    const update = setCardTurns.mock.calls[0]?.[0] as (previous: ActiveCardTurn[]) => ActiveCardTurn[];
    expect(update([])).toEqual([expect.objectContaining({ objectId: 7, mode: "turn", timeScale: 1 })]);
  });

  it("dips an ability's source 5 px and sends a card-sized copy to its stack slot", () => {
    document.body.innerHTML = `
      <div data-object-id="7"></div>
      <div data-stack-entry="20"></div>
      <div data-stack-entry="21"></div>
    `;
    const source = document.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const previous = document.querySelector<HTMLElement>('[data-stack-entry="20"]')!;
    const last = document.querySelector<HTMLElement>('[data-stack-entry="21"]')!;
    stubAnimate(source);
    stubAnimate(last);
    previous.getBoundingClientRect = () => new DOMRect(600, 100, 60, 80);
    last.getBoundingClientRect = () => new DOMRect(610, 138, 60, 80);
    const { presenter, setAbilityCopies } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

    presenter.spawnAbilityCopy({
      sourceId: 7,
      stackEntryId: 21,
      snapshot: null,
      timeScale: 1,
      snapshotSeq: 5,
    });

    // The source dips and returns; no filled frame can override its own tap.
    const [frames, timing] = animateOf(source).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[1]?.translate).toBe("0 -5px");
    expect(timing.duration).toBe(220);
    expect(timing.fill).toBe("none");

    // Only the arriving stack entry is veiled, never the source permanent.
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(21)).toBe(true);
    expect(useAnimationStore.getState().flightVeiledObjectIds.has(7)).toBe(false);
    // Existing entries keep their own 180 ms layout transition; this flight
    // never animates them a second time.
    expect(animateOf(last)).not.toHaveBeenCalled();

    const update = setAbilityCopies.mock.calls[0]?.[0] as (
      previous: ActiveAbilityCopy[],
    ) => ActiveAbilityCopy[];
    const [copy] = update([]);
    expect(copy).toMatchObject({
      sourceId: 7,
      stackEntryId: 21,
      // The source's centre, the entry's measured size, and one stagger step
      // past the last entry (the pile's own per-index offset).
      from: { x: 40, y: 60 },
      to: { x: 650, y: 216 },
      size: { width: 60, height: 80 },
      timeScale: 1,
      snapshotSeq: 5,
    });
  });

  it("sends no copy or veil when the source has no board surface", () => {
    document.body.innerHTML = `<div data-stack-entry="21"></div>`;
    const { presenter, setAbilityCopies } = presenterFactory();

    presenter.spawnAbilityCopy({
      sourceId: 7,
      stackEntryId: 21,
      snapshot: null,
      timeScale: 1,
      snapshotSeq: 5,
    });

    expect(setAbilityCopies).not.toHaveBeenCalled();
    expect(useAnimationStore.getState().flightVeiledObjectIds.size).toBe(0);
  });

  it("publishes an all-targets fizzle for the overlay to render", () => {
    const { presenter, setAllTargetsFizzles } = presenterFactory();

    presenter.spawnAllTargetsFizzle({
      objectId: 8,
      position: { x: 10, y: 20, width: 63, height: 88 },
      snapshot: null,
      destination: { x: 300, y: 400 },
      pace: 1,
      snapshotSeq: 5,
    });

    expect(setAllTargetsFizzles).toHaveBeenCalledTimes(1);
    const update = setAllTargetsFizzles.mock.calls[0]?.[0] as
      (previous: ActiveAllTargetsFizzle[]) => ActiveAllTargetsFizzle[];
    expect(update([])).toEqual([
      expect.objectContaining({ objectId: 8, destination: { x: 300, y: 400 }, pace: 1 }),
    ]);
  });

  it("tucks an attachment under its host and keeps the host above it", () => {
    document.body.innerHTML = `
      <div data-object-id="7"></div>
      <div data-object-id="8"></div>
    `;
    const attachment = document.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const host = document.querySelector<HTMLElement>('[data-object-id="8"]')!;
    const animation = stubAnimate(attachment);
    const { presenter } = presenterFactory((objectId) =>
      objectId === 7 ? new DOMRect(10, 20, 60, 80) : new DOMRect(110, 20, 60, 80),
    );

    presenter.spawnAttachmentTuck(7, { Object: 8 }, 1, 5);

    expect(animateOf(attachment)).toHaveBeenCalledTimes(1);
    const [frames, timing] = animateOf(attachment).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[1]?.translate).toBe("100px 0px");
    expect(timing.duration).toBe(220);
    expect(host.style.zIndex).toBe("61");
    expect(attachment.style.zIndex).toBe("60");

    // The end of the tuck hands the stacking order back; the filled transform
    // stays until the commit so Framer does not replay the move.
    animation.onfinish?.();
    expect(host.style.zIndex).toBe("");
    expect(attachment.style.zIndex).toBe("");

    // The commit cancels the filled frame, so a reused card cannot keep the
    // offset into the next state.
    useGameStore.setState({ lastCommittedSeq: 5 });
    expect(animation.cancel).toHaveBeenCalled();
  });

  it("slides a controlled card to the new board and shows its rose edge once", () => {
    document.body.innerHTML = `
      <div data-object-id="7"></div>
      <div data-testid="player-area-1"></div>
    `;
    const card = document.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const board = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    board.getBoundingClientRect = () => new DOMRect(200, 100, 200, 120);
    const cardAnimation = stubAnimate(card);
    stubAnimate(board);
    const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

    presenter.spawnControlSlide(7, 1, 1, true, 5);

    const [frames, timing] = animateOf(card).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[1]?.translate).toBe("260px 100px");
    expect(timing.duration).toBe(240);

    const [edgeFrames, edgeTiming] = animateOf(board).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(`${edgeFrames[1]?.boxShadow}`).toContain("#e8a0a8");
    expect(edgeTiming.duration).toBe(420);
    expect(edgeTiming.delay).toBe(180);

    // The commit cancels the filled slide rather than leaving the card
    // translated into the next state.
    useGameStore.setState({ lastCommittedSeq: 5 });
    expect(cardAnimation.cancel).toHaveBeenCalled();
  });

  it("cancels a filled slide when the step is abandoned", () => {
    document.body.innerHTML = `
      <div data-object-id="7"></div>
      <div data-testid="player-area-1"></div>
    `;
    const card = document.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const board = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    board.getBoundingClientRect = () => new DOMRect(200, 100, 200, 120);
    const animation = stubAnimate(card);
    stubAnimate(board);
    const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

    presenter.spawnControlSlide(7, 1, 1, false, 5);
    useAnimationStore.setState({ abandonedSnapshotSeq: 5 });

    expect(animation.cancel).toHaveBeenCalled();
  });

  it("cancels a filled slide on a session change", () => {
    document.body.innerHTML = `
      <div data-object-id="7"></div>
      <div data-testid="player-area-1"></div>
    `;
    const card = document.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const board = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    board.getBoundingClientRect = () => new DOMRect(200, 100, 200, 120);
    const animation = stubAnimate(card);
    stubAnimate(board);
    const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

    presenter.spawnControlSlide(7, 1, 1, false, 5);
    useGameStore.setState({
      gameSessionGeneration: useGameStore.getState().gameSessionGeneration + 1,
    });

    expect(animation.cancel).toHaveBeenCalled();
  });

  it("dims the board, lifts each card and narrows the seat tab", () => {
    document.body.innerHTML = `
      <div data-testid="player-area-1">
        <div data-permanent-card><div data-object-id="7"></div></div>
        <div data-permanent-card><div data-object-id="8"></div></div>
        <div data-permanent-card><div data-object-id="9"></div></div>
      </div>
      <button data-player-hud="1"></button>
    `;
    const board = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-permanent-card]"));
    const tab = document.querySelector<HTMLElement>('[data-player-hud="1"]')!;
    const boardAnimation = stubAnimate(board);
    const cardAnimations = cards.map(stubAnimate);
    const tabAnimation = stubAnimate(tab);
    const { presenter } = presenterFactory();

    const runningMs = presenter.spawnSeatClose(1, 1, 5);

    // The tab's narrowing is the last motion: 220 ms delay plus 160 ms.
    expect(runningMs).toBe(380);

    const [dimFrames, dimTiming] = animateOf(board).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(`${dimFrames[1]?.filter}`).toContain("grayscale(1)");
    expect(dimTiming.duration).toBe(120);

    const cardTimings = cards.map(
      (card) => (animateOf(card).mock.calls[0]?.[1] as KeyframeAnimationOptions),
    );
    expect(cardTimings.map((timing) => timing.delay)).toEqual([80, 120, 160]);
    expect(cardTimings[0]?.duration).toBe(120);

    // The first tab animation is the dim; the second is the narrowing.
    expect(animateOf(tab)).toHaveBeenCalledTimes(2);
    const [tabFrames, tabTiming] = animateOf(tab).mock.calls[1]! as [Keyframe[], KeyframeAnimationOptions];
    expect(tabTiming.duration).toBe(160);
    expect(tabTiming.delay).toBe(220);
    expect(tabFrames[1]?.flexBasis).toBe("3.25rem");
    expect(tabFrames[1]?.maxWidth).toBe("3.25rem");

    // The committed snapshot hands the tab back to its own classes.
    useGameStore.setState({ lastCommittedSeq: 5 });
    expect(boardAnimation.cancel).toHaveBeenCalled();
    expect(tabAnimation.cancel).toHaveBeenCalled();
    for (const animation of cardAnimations) expect(animation.cancel).toHaveBeenCalled();
  });

  it("lifts a collapsed pile of a hundred tokens once and runs only that long", () => {
    const ids = Array.from({ length: 100 }, (_, index) => index + 1).join(" ");
    document.body.innerHTML = `
      <div data-testid="player-area-1">
        <div data-permanent-card="1" data-grouped-ids="${ids}"></div>
      </div>
    `;
    const board = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    const pile = document.querySelector<HTMLElement>("[data-permanent-card]")!;
    stubAnimate(board);
    stubAnimate(pile);
    const { presenter } = presenterFactory();

    const runningMs = presenter.spawnSeatClose(1, 1, 5);

    expect(animateOf(pile)).toHaveBeenCalledTimes(1);
    // One lift: 80 ms delay plus 120 ms, not a hundred staggered 40 ms apart.
    expect(runningMs).toBe(200);
  });

  it("reports nothing to wait for when the seat has no surface on screen", () => {
    const { presenter } = presenterFactory();

    expect(presenter.spawnSeatClose(1, 1, 5)).toBe(0);
  });

  describe("two seats leaving the split grid together", () => {
    const columns = "300px 300px 300px 300px";

    function mountGrid() {
      document.body.innerHTML = `
        <div data-testid="grid">
          <div data-testid="opponent-seat-pane-1"></div>
          <div data-testid="opponent-seat-pane-2"></div>
          <div data-testid="opponent-seat-pane-3"></div>
          <div data-testid="opponent-seat-pane-4"></div>
        </div>
      `;
      const grid = document.querySelector<HTMLElement>('[data-testid="grid"]')!;
      stubAnimate(grid);
      for (const pane of Array.from(grid.children)) stubAnimate(pane);
      vi.spyOn(window, "getComputedStyle").mockImplementation(
        () => ({ gridTemplateColumns: columns, fontSize: "16px" }) as unknown as CSSStyleDeclaration,
      );
      return grid;
    }

    afterEach(() => vi.restoreAllMocks());

    it("animates the grid once, to the template that holds both departures", () => {
      const grid = mountGrid();
      const { presenter } = presenterFactory();

      // Whichever seat is presented first, only the first departing pane in
      // the grid owns its animation.
      presenter.spawnSeatClose(3, 1, 5, [2, 3]);
      presenter.spawnSeatClose(2, 1, 5, [2, 3]);

      expect(animateOf(grid)).toHaveBeenCalledTimes(1);
      const [frames] = animateOf(grid).mock.calls[0]! as [Keyframe[]];
      expect(frames[0]?.gridTemplateColumns).toBe("300px 300px 300px 300px");
      // 52 px markers; the 496 px they free is shared by the two seats staying.
      expect(frames[1]?.gridTemplateColumns).toBe("548px 52px 52px 548px");
    });

    it("keeps the single-seat template when one seat leaves alone", () => {
      const grid = mountGrid();
      const { presenter } = presenterFactory();

      presenter.spawnSeatClose(2, 1, 5);

      const [frames] = animateOf(grid).mock.calls[0]! as [Keyframe[]];
      const widths = String(frames[1]?.gridTemplateColumns).split(" ").map(parseFloat);
      // The one seat's 248 px is shared by the three staying: the same
      // template as before this change.
      expect(widths[1]).toBe(52);
      expect(widths[0]).toBeCloseTo(300 + 248 / 3, 1);
      expect(widths.reduce((sum, width) => sum + width, 0)).toBeCloseTo(1200, 1);
    });
  });

  describe("a grouped permanent changing controller", () => {
    function mountPile(): HTMLElement {
      document.body.innerHTML = `
        <div data-permanent-card="7" data-grouped-ids="7 8 9"></div>
        <div data-testid="player-area-1"></div>
      `;
      const pile = document.querySelector<HTMLElement>("[data-permanent-card]")!;
      document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!.getBoundingClientRect =
        () => new DOMRect(200, 100, 200, 120);
      stubAnimate(pile);
      return pile;
    }

    function commit(controllers: Record<number, number>) {
      useAnimationStore.getState().setAnimationNewState(
        buildGameState({
          objects: buildObjectMap(
            ...Object.entries(controllers).map(([id, controller]) =>
              buildGameObject({ id: Number(id), zone: "Battlefield", controller }),
            ),
          ),
        }),
      );
    }

    const animateStub = vi.fn(() => ({ cancel: vi.fn(), onfinish: null, oncancel: null }));

    beforeEach(() => {
      animateStub.mockClear();
      Object.defineProperty(HTMLElement.prototype, "animate", {
        configurable: true,
        writable: true,
        value: animateStub,
      });
    });

    afterEach(() => {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
      useAnimationStore.getState().setAnimationNewState(null);
    });

    it("slides a display copy and leaves the shared pile where it is", () => {
      const pile = mountPile();
      stubAnimate(pile);
      commit({ 7: 0, 8: 1, 9: 0 });
      const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

      presenter.spawnControlSlide(8, 1, 1, false, 5);

      expect(animateOf(pile)).not.toHaveBeenCalled();
      const copies = Array.from(document.body.children).filter(
        (node) => node !== pile && node.getAttribute("data-testid") === null,
      ) as HTMLElement[];
      expect(copies).toHaveLength(1);
      expect(copies[0]?.style.left).toBe("10px");
      expect(copies[0]?.hasAttribute("data-object-id")).toBe(false);
      expect(copies[0]?.hasAttribute("data-permanent-card")).toBe(false);
      const [frames] = animateStub.mock.calls[0]! as unknown as [Keyframe[]];
      expect(frames[1]?.translate).toBe("260px 100px");

      // The copy stands at the destination until the commit, then goes.
      useGameStore.setState({ lastCommittedSeq: 5 });
      expect(copies[0]?.isConnected).toBe(false);
    });

    it("removes the copy when the step is abandoned", () => {
      mountPile();
      commit({ 7: 0, 8: 1, 9: 0 });
      const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

      presenter.spawnControlSlide(8, 1, 1, false, 5);
      const copy = Array.from(document.body.children).find(
        (node) => node.getAttribute("data-testid") === null && !node.hasAttribute("data-permanent-card"),
      )!;
      useAnimationStore.setState({ abandonedSnapshotSeq: 5 });

      expect(copy.isConnected).toBe(false);
    });

    it("slides the pile itself when every permanent in it changes hands to that board", () => {
      const pile = mountPile();
      commit({ 7: 1, 8: 1, 9: 1 });
      const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

      presenter.spawnControlSlide(8, 1, 1, false, 5);

      expect(animateOf(pile)).toHaveBeenCalledTimes(1);
      expect(document.body.children).toHaveLength(2);
    });
  });

  it("riffles five pile leaves 12 ms apart and returns them", () => {
    document.body.innerHTML = `
      <div data-library-pile="1">
        <div></div><div></div><div></div><div></div>
        <button></button><div></div>
      </div>
    `;
    const pile = document.querySelector<HTMLElement>('[data-library-pile="1"]')!;
    const leaves = Array.from(pile.children) as HTMLElement[];
    leaves.forEach(stubAnimate);
    const { presenter } = presenterFactory();
    // Six children; the split uses the first five (four stack layers + the
    // top card). The count badge keeps still.

    presenter.spawnLibraryRiffle(1, 1, "riffle");

    expect(animateOf(leaves[0]!).mock.calls[0]?.[1]).toMatchObject({ delay: 0, duration: 260, fill: "none" });
    expect(animateOf(leaves[1]!).mock.calls[0]?.[1]).toMatchObject({ delay: 12 });
    expect(animateOf(leaves[4]!).mock.calls[0]?.[1]).toMatchObject({ delay: 48 });
    expect(animateOf(leaves[5]!)).not.toHaveBeenCalled();
  });

  it("dips the pile once instead of splitting it in the Classic style", () => {
    document.body.innerHTML = `<div data-library-pile="1"><button></button></div>`;
    const pile = document.querySelector<HTMLElement>('[data-library-pile="1"]')!;
    stubAnimate(pile);
    const { presenter } = presenterFactory();

    presenter.spawnLibraryRiffle(1, 1, "fade");

    const [frames, timing] = animateOf(pile).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames).toHaveLength(3);
    expect(timing.duration).toBe(260);
  });
});

it("puts reciprocal damage over the travelling attacker, not its remembered home, without a competing shake", () => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"] });
  const sound = vi.spyOn(audioManager, "playSfx").mockImplementation(() => {});
  try {
    const card = document.createElement("div");
    card.dataset.objectId = "1";
    card.style.width = "63px";
    card.style.height = "88px";
    card.innerHTML = "<span>3/3</span><span>Flying</span>";
    card.getBoundingClientRect = () => new DOMRect(0, 0, 63, 88);
    document.body.append(card);
    stubAnimate(card);
    const { presenter, setFloats } = presenterFactory(() => new DOMRect(0, 0, 63, 88));
    applyCombatSlam(card, 1, 400, 200, 1, COMBAT_STRIKE_BANDS.light, () => {
      presenter.landDamageHit({ x: 31.5, y: 44 }, 2, { Object: 1 }, false, 1, true);
    });
    vi.advanceTimersByTime(300);
    const update = setFloats.mock.calls[0][0];
    const [marker] = update([]);
    expect(marker.position.x).toBeGreaterThan(380);
    expect(marker.position.y).toBeGreaterThan(180);
    expect(animateOf(card)).not.toHaveBeenCalled();
    expect(card.textContent).toBe("3/3Flying");
  } finally {
    cancelCombatMotions();
    sound.mockRestore();
    vi.useRealTimers();
  }
});

it("aims an off-screen permanent hit at its controller's HUD rather than screen centre", () => {
  useGameStore.setState({ gameState: buildGameState({
    objects: buildObjectMap(buildGameObject({ id: 7, controller: 3 })),
  }) });
  const hud = document.createElement("div");
  hud.dataset.playerHud = "3";
  hud.getBoundingClientRect = () => new DOMRect(600, 20, 80, 80);
  document.body.append(hud);
  const { presenter } = presenterFactory();
  expect(presenter.damageTargetPosition({ Object: 7 }, true)).toEqual({ x: 640, y: 60 });
});

it.each([90, 17, 12])("launches the ability copy from a %i-degree pile before its viewport-up dip", angle => {
  document.body.innerHTML = '<div data-group-visual><div data-permanent-card="7" data-object-id="7" data-grouped-ids="7 8"></div></div>';
  const pile = document.querySelector<HTMLElement>("[data-group-visual]")!;
  const card = pile.firstElementChild as HTMLElement;
  const r = angle * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  pile.style.transform = `matrix(${c}, ${s}, ${-s}, ${c}, 0, 0)`;
  card.style.width = "60px";
  card.style.height = "80px";
  const width = 60 * Math.abs(c) + 80 * Math.abs(s);
  const height = 60 * Math.abs(s) + 80 * Math.abs(c);
  card.getBoundingClientRect = () => new DOMRect(300 - width / 2, 200 - height / 2, width, height);
  stubAnimate(card);
  const { presenter, setAbilityCopies } = presenterFactory();
  presenter.spawnAbilityCopy({ sourceId: 8, stackEntryId: 21, snapshot: null, timeScale: 2, snapshotSeq: 5 });
  const [copy] = setAbilityCopies.mock.calls[0][0]([]);
  expect(copy.from).toEqual({ x: 300, y: 200 });
  expect(copy.size.width).toBeCloseTo(60);
  expect(copy.size.height).toBeCloseTo(80);
  expect(copy.angleDeg).toBeCloseTo(angle);
  const [frames, timing] = animateOf(card).mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
  const [x, y] = String(frames[1].translate).split(" ").map(parseFloat);
  expect(x * c - y * s).toBeCloseTo(0);
  expect(x * s + y * c).toBeCloseTo(-5);
  expect(timing.duration).toBe(440);
});
