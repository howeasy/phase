import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { QuietRemoval } from "../../../animation/presenters/types.ts";
import { QuietRemovalAnimation } from "../QuietRemovalAnimation.tsx";

function box(overrides: Partial<QuietRemoval> = {}): QuietRemoval {
  return {
    id: 1,
    objectId: 7,
    look: "graveyard",
    position: { x: 10, y: 20, width: 63, height: 88 },
    cardName: "Grizzly Bears",
    timeScale: 1,
    reduceMotion: false,
    delayMs: 0,
    snapshotSeq: 1,
    ...overrides,
  };
}

const shown = (container: HTMLElement) => container.querySelector("[data-quiet-removal]");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a Classic quiet removal box", () => {
  it.each([90, 17, 12])("keeps a %i-degree plate and its glow turned, with an upright name", angleDeg => {
    const { container } = render(
      <QuietRemovalAnimation
        box={box({ look: "exile", reduceMotion: true, position: { x: 10, y: 20, width: 63, height: 88, angleDeg } })}
        onStart={vi.fn()} onComplete={vi.fn()} />,
    );
    const outer = shown(container) as HTMLElement;
    const plate = outer.firstElementChild as HTMLElement;
    const name = plate.firstElementChild as HTMLElement;
    expect(outer.style.left).toBe("10px");
    expect(plate.style.width).toBe("63px");
    expect(plate.style.height).toBe("88px");
    expect(plate.style.rotate).toBe(`${angleDeg}deg`);
    expect(name.style.rotate).toBe(`${-angleDeg}deg`);
    expect(name.textContent).toBe("Grizzly Bears");
  });
  it("V18-27: does not exist until its stagger turn", () => {
    vi.useFakeTimers();
    const { container } = render(
      <QuietRemovalAnimation box={box({ delayMs: 90 })} onStart={vi.fn()} onComplete={vi.fn()} />,
    );

    expect(shown(container)).toBeNull();
    act(() => vi.advanceTimersByTime(89));
    expect(shown(container)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(shown(container)).not.toBeNull();
  });

  it("V18-28: a box with no stagger is drawn at once", () => {
    const onStart = vi.fn();
    const { container } = render(
      <QuietRemovalAnimation box={box()} onStart={onStart} onComplete={vi.fn()} />,
    );

    expect(shown(container)).not.toBeNull();
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("V18-29: starts its veil only when the box appears", () => {
    vi.useFakeTimers();
    const onStart = vi.fn();
    render(
      <QuietRemovalAnimation box={box({ delayMs: 90 })} onStart={onStart} onComplete={vi.fn()} />,
    );

    // The card stays visible through the stagger: nothing has claimed it yet.
    expect(onStart).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(89));
    expect(onStart).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});
