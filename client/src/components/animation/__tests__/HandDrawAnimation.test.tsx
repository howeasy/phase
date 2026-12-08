import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ActiveHandDraw } from "../../../animation/presenters/types.ts";
import { discardPresentationTail, trackFlight, waitForPresentationTail } from "../../../animation/presentationTail.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { HandDrawAnimation } from "../HandDrawAnimation.tsx";

vi.mock("../../card/CardBackFallback.tsx", () => ({ CardBackFallback: () => <span>Card back</span> }));

afterEach(() => vi.restoreAllMocks());

it("covers the projection until the snapshot commits, then lands on the actual, turned seat slot", async () => {
  const previousSeq = useGameStore.getState().lastCommittedSeq;
  const seq = previousSeq + 1;
  const cancel = vi.fn();
  const finish = trackFlight(seq, cancel);
  let pendingFrame: FrameRequestCallback | undefined;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { pendingFrame = callback; return 1; });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  vi.spyOn(performance, "now").mockReturnValue(0);
  const draw: ActiveHandDraw = {
    id: 1, objectId: 32, ownerId: 4, snapshotSeq: seq,
    from: { x: 600, y: 100, w: 40, h: 56, angleDeg: 0 },
    layer: "board",
    to: { x: 400, y: 100, w: 60, h: 84, angleDeg: 180 },
    snapshot: null, startsFaceUp: false, pace: 1, delayMs: 0,
    release: vi.fn(), complete: vi.fn(finish),
  };
  const advance = (now: number) => act(() => { pendingFrame?.(now); });
  const { unmount, container } = render(<>
    <div data-draw-hand="4"><div data-draw-hand-card="32" data-opponent-hand-card="32" /></div>
    <HandDrawAnimation draw={draw} />
  </>);
  try {
    const card = container.querySelector<HTMLElement>("[data-draw-hand-card]")!;
    Object.defineProperty(card, "offsetWidth", { value: 60 });
    Object.defineProperty(card, "offsetHeight", { value: 84 });
    card.getBoundingClientRect = () => new DOMRect(460, 60, 60, 84);
    const flight = screen.getByText("Card back").closest("[data-hand-draw-flight]");
    advance(500);
    expect(draw.release).not.toHaveBeenCalled();
    expect(flight).toHaveStyle({ transform: "translate(370px, 58px) rotate(-180deg)" });

    useGameStore.setState({ lastCommittedSeq: seq });
    const tail = waitForPresentationTail(seq)!;
    const done = vi.fn();
    void tail.then(done);
    advance(520);
    advance(680);
    expect(flight).toHaveStyle({ transform: "translate(460px, 60px) rotate(180deg)" });
    expect(draw.release).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
    advance(700);
    await tail;
    expect(done).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  } finally {
    unmount();
    discardPresentationTail(seq);
    useGameStore.setState({ lastCommittedSeq: previousSeq });
  }
});

it("releases a rejected snapshot's wait and cancels only that snapshot's projections", async () => {
  const first = vi.fn();
  const second = vi.fn();
  const retireFirst = trackFlight(100, first);
  const retireSecond = trackFlight(101, second);
  const tail = waitForPresentationTail(100);
  try {
    discardPresentationTail(100);
    await tail;
    retireFirst();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    expect(waitForPresentationTail(101)).toBeDefined();
  } finally {
    retireSecond();
  }
});
