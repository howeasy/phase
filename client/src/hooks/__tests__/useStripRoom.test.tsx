import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { stripFits, type StripRoom, useStripRoom } from "../useStripRoom.ts";

// jsdom lays nothing out: an element reports the box its data attributes name.
const original = Object.getOwnPropertyDescriptor(Element.prototype, "getBoundingClientRect");

beforeEach(() => {
  Element.prototype.getBoundingClientRect = function sized(this: Element) {
    const at = (name: string) => Number(this.getAttribute(name) ?? 0);
    const w = at("data-w");
    const left = at("data-left");
    return { x: left, y: 0, left, top: at("data-top"), right: left + w, bottom: at("data-bottom"), width: w, height: 0, toJSON: () => ({}) } as DOMRect;
  };
});

afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(Element.prototype, "getBoundingClientRect", original);
});

describe("stripFits", () => {
  const strip = { need: 640, room: 700, reach: 0 };

  it("needs the strip, the wider of dock and pile row, and the gap inside the room", () => {
    expect(stripFits(strip, 52), "640 + 52 + 8").toBe(true);
    expect(stripFits(strip, 53)).toBe(false);
    expect(stripFits({ ...strip, reach: 100 }, 30), "the pile row reaches further than the dock").toBe(false);
  });

  it("always fits without a seat strip", () => {
    expect(stripFits({ need: 0, room: 0, reach: 0 }, 500)).toBe(true);
  });
});

/** A 700px zone whose strip needs 640px, over a pile row 100px wide hanging from `top`. */
function Probe({ scope, top, onRoom }: { scope: string; top: number; onRoom: (room: StripRoom) => void }) {
  onRoom(useStripRoom(scope));
  return (
    <>
      <div data-flex-zone="opponentHud" data-w="700" data-top="0" data-bottom="60">
        <div data-opponent-strip="" data-w="640" />
      </div>
      <div data-flex-zone="opponentPiles">
        <div data-pile-row="" data-left="600" data-w="100" data-top={top} data-bottom="200" />
      </div>
    </>
  );
}

describe("useStripRoom", () => {
  it("reads the pile row's reach only where it hangs into the strip, and again when the scope changes", async () => {
    let room: StripRoom = { need: 0, room: 0, reach: 0 };
    const onRoom = (next: StripRoom) => { room = next; };
    const { rerender } = render(<Probe scope="a" top={90} onRoom={onRoom} />);
    await act(async () => {});
    expect(room).toEqual({ need: 640, room: 700, reach: 0 });
    // Other grid rows move the pile row into the strip's band without resizing anything.
    await act(async () => { rerender(<Probe scope="b" top={4} onRoom={onRoom} />); });
    expect(room.reach).toBe(100);
  });
});
