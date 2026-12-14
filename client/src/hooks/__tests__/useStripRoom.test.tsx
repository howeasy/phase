import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useStripRoom } from "../useStripRoom.ts";

// jsdom lays nothing out: an element reports the width its data attribute names.
const original = Object.getOwnPropertyDescriptor(Element.prototype, "getBoundingClientRect");
const height = window.innerHeight;

beforeEach(() => {
  Element.prototype.getBoundingClientRect = function sized(this: Element) {
    const w = Number(this.getAttribute("data-w") ?? 0);
    const at = (name: string) => Number(this.getAttribute(name) ?? 0);
    const left = at("data-left");
    return { x: left, y: 0, left, top: at("data-top"), right: left + w, bottom: at("data-bottom"), width: w, height: 0, toJSON: () => ({}) } as DOMRect;
  };
});

afterEach(() => {
  cleanup();
  window.innerHeight = height;
  if (original) Object.defineProperty(Element.prototype, "getBoundingClientRect", original);
});

/** Draws a 700px strip zone whose strip needs 640px, and notes a dock's width only while it fits. */
function Probe({ dock, onFits }: { dock: number; onFits: (fits: boolean) => void }) {
  const room = useStripRoom("seat");
  room.noteDockWidth(room.fits ? dock : 0);
  onFits(room.fits);
  return (
    <div data-flex-zone="opponentHud" data-w="700">
      <div data-opponent-strip="" data-w="640" />
    </div>
  );
}

describe("useStripRoom", () => {
  it("keeps a dock that does not fit inline, and looks again when the window's height changes", () => {
    let fits = true;
    const onFits = (value: boolean) => { fits = value; };
    const { rerender } = render(<Probe dock={100} onFits={onFits} />);
    expect(fits, "640 + 100 + 8 is wider than 700").toBe(false);
    // A smaller card on its own changes nothing the hook can see.
    rerender(<Probe dock={40} onFits={onFits} />);
    expect(fits).toBe(false);
    act(() => {
      window.innerHeight = height - 100;
      window.dispatchEvent(new Event("resize"));
    });
    expect(fits, "640 + 40 + 8 fits").toBe(true);
  });

  it("looks again when the inline dock changes size, and tries each size once", async () => {
    let fits = true;
    let draws = 0;
    const onFits = (value: boolean) => { fits = value; };
    function Inline({ dock, size }: { dock: number; size: number }) {
      const room = useStripRoom("seat");
      room.noteDockWidth(room.fits ? dock : 0);
      onFits(room.fits);
      if (room.fits) draws += 1;
      return (
        <>
          <div data-flex-zone="opponentHud" data-w="700">
            <div data-opponent-strip="" data-w="640" />
          </div>
          <div data-focused-opponent="">
            {room.fits ? null : <div key={size} data-command-dock="opponent" data-w={size} />}
          </div>
        </>
      );
    }
    const { rerender } = render(<Inline dock={100} size={80} />);
    await act(async () => {});
    expect(fits).toBe(false);
    const tried = draws;
    await act(async () => {});
    expect(draws, "a size already tried is not drawn again").toBe(tried);
    // Grouped chips make a smaller dock: the inline size changes, and the raised one now fits.
    await act(async () => { rerender(<Inline dock={40} size={50} />); });
    await act(async () => {});
    expect(fits, "640 + 40 + 8 fits").toBe(true);
  });

  it("gives up the pile row's width where that reaches further into the strip", async () => {
    let room = { fits: true, reach: 0 };
    function Piles() {
      const next = useStripRoom("seat");
      next.noteDockWidth(next.fits ? 30 : 0);
      room = next;
      return (
        <>
          <div data-flex-zone="opponentHud" data-w="700" data-top="0" data-bottom="60">
            <div data-opponent-strip="" data-w="640" />
          </div>
          <div data-flex-zone="opponentPiles">
            <div data-pile-row="" data-left="600" data-w="100" data-top="4" data-bottom="95" />
          </div>
        </>
      );
    }
    render(<Piles />);
    await act(async () => {});
    expect(room.reach).toBe(100);
    expect(room.fits, "640 + 100 + 8 is wider than 700, though the 30px dock would fit").toBe(false);
  });
});
