import { afterEach, describe, expect, it } from "vitest";

import { stackCardPose } from "../stackAnchor.ts";

function box(attributes: Record<string, string>, rect: DOMRect): void {
  const el = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  el.getBoundingClientRect = () => rect;
  document.body.appendChild(el);
}

describe("stackCardPose", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  const layOut = (entryTop: number) => {
    box({ "data-testid": "stack-panel" }, new DOMRect(700, 100, 200, 300));
    box({ "data-stack-pile-scroller": "" }, new DOMRect(700, 140, 200, 200));
    box({ "data-stack-entry": "7" }, new DOMRect(720, entryTop, 100, 140));
  };

  it("aims at an entry the stack shows all of", () => {
    layOut(160);
    expect(stackCardPose(7)).toMatchObject({ x: 770, y: 230, w: 100, h: 140 });
  });

  it.each([["partly clipped", 300], ["scrolled out", 500]])("aims at the panel for a %s entry", (_label, top) => {
    layOut(top);
    expect(stackCardPose(7)).toMatchObject({ x: 800, y: 250, w: 80, h: 112 });
  });

  it("has no aim for a card with no entry", () => {
    layOut(160);
    expect(stackCardPose(8)).toBeNull();
  });
});
