import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAnimationStore } from "../../../stores/animationStore.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { createClassicPresenter } from "../classic.ts";
import type { ActiveAllTargetsFizzle, ActiveCardTurn } from "../types.ts";

function presenterFactory(getPosition: (objectId: number) => DOMRect | undefined = () => undefined) {
  const setCardTurns = vi.fn();
  const setAllTargetsFizzles = vi.fn();
  const presenter = createClassicPresenter({
    containerRef: { current: null },
    particleRef: { current: null },
    pace: 1,
    vfxQuality: "full",
    getPosition,
    setFloats: vi.fn(),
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
    setMeldForges: vi.fn(),
    setVignette: vi.fn(),
    addPendingDeath: vi.fn(),
    scheduleStepTimeout: vi.fn(),
  });
  return { presenter, setCardTurns, setAllTargetsFizzles };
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
  useAnimationStore.setState({ abandonedSnapshotSeq: 0 });
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  useGameStore.setState({ gameState: null, lastCommittedSeq: 0 });
  useAnimationStore.setState({ abandonedSnapshotSeq: 0 });
});

describe("the missing moments in the Classic presenter", () => {
  it("publishes a card turn for the overlay to render", () => {
    const { presenter, setCardTurns } = presenterFactory();
    const turn: Omit<ActiveCardTurn, "id"> = {
      objectId: 7,
      position: { x: 1, y: 2, width: 63, height: 88 },
      before: null,
      after: null,
      timeScale: 1,
      mode: "turn",
    };

    presenter.spawnCardTurn(turn);

    expect(setCardTurns).toHaveBeenCalledTimes(1);
    const update = setCardTurns.mock.calls[0]?.[0] as (previous: ActiveCardTurn[]) => ActiveCardTurn[];
    expect(update([])).toEqual([expect.objectContaining({ objectId: 7, mode: "turn", timeScale: 1 })]);
  });

  it("publishes an all-targets fizzle for the overlay to render", () => {
    const { presenter, setAllTargetsFizzles } = presenterFactory();

    presenter.spawnAllTargetsFizzle({
      objectId: 8,
      position: { x: 10, y: 20, width: 63, height: 88 },
      snapshot: null,
      destination: { x: 300, y: 400 },
      pace: 1,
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

    presenter.spawnAttachmentTuck(7, { Object: 8 }, 1);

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
  });

  it("slides a controlled card to the new board and shows its rose edge once", () => {
    document.body.innerHTML = `
      <div data-object-id="7"></div>
      <div data-testid="player-area-1"></div>
    `;
    const card = document.querySelector<HTMLElement>('[data-object-id="7"]')!;
    const board = document.querySelector<HTMLElement>('[data-testid="player-area-1"]')!;
    board.getBoundingClientRect = () => new DOMRect(200, 100, 200, 120);
    stubAnimate(card);
    stubAnimate(board);
    const { presenter } = presenterFactory(() => new DOMRect(10, 20, 60, 80));

    presenter.spawnControlSlide(7, 1, 1, true);

    const [frames, timing] = animateOf(card).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(frames[1]?.translate).toBe("260px 100px");
    expect(timing.duration).toBe(240);

    const [edgeFrames, edgeTiming] = animateOf(board).mock.calls[0]! as [Keyframe[], KeyframeAnimationOptions];
    expect(`${edgeFrames[1]?.boxShadow}`).toContain("#e8a0a8");
    expect(edgeTiming.duration).toBe(420);
    expect(edgeTiming.delay).toBe(180);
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

    presenter.spawnSeatClose(1, 1, 5);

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
