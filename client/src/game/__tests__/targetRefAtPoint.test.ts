import { afterEach, describe, expect, it, vi } from "vitest";
import { targetRefAtPoint, targetRefForElement } from "../targetRefAtPoint.ts";

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });
describe("rendered target identity", () => {
  it("uses a stack ability's choice id, not its source or a card behind it", () => {
    const stack = document.createElement("div");
    stack.dataset.objectId = "42";
    stack.dataset.targetObjectId = "99";
    const child = document.createElement("span");
    stack.append(child);
    document.body.append(stack);
    vi.spyOn(document, "elementFromPoint").mockReturnValue(child);
    expect(targetRefAtPoint(40, 50)).toEqual({ Object: 99 });
  });
  it("resolves the nearest attachment, not its host", () => {
    const host = document.createElement("div");
    host.dataset.objectId = "3";
    const attachment = document.createElement("div");
    attachment.dataset.objectId = "4";
    host.append(attachment);
    expect(targetRefForElement(attachment)).toEqual({ Object: 4 });
  });
  it("keeps seat zero distinct from empty space and never targets through an overlay", () => {
    const hud = document.createElement("div");
    hud.dataset.playerHud = "0";
    expect(targetRefForElement(hud)).toEqual({ Player: 0 });
    const overlay = document.createElement("div");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(overlay);
    expect(targetRefAtPoint(40, 50)).toBeNull();
  });
});

it("does not turn a HUD control or a collapsed pile into a target", () => {
  const hud = document.createElement("div");
  hud.dataset.playerHud = "0";
  const undo = document.createElement("button");
  hud.append(undo);
  expect(targetRefForElement(undo)).toBeNull();
  const plate = document.createElement("button");
  plate.dataset.hudTarget = "";
  hud.append(plate);
  expect(targetRefForElement(plate)).toEqual({ Player: 0 });
  const pile = document.createElement("div");
  pile.dataset.objectId = "3";
  pile.dataset.groupedIds = "3 4";
  expect(targetRefForElement(pile)).toBeNull();
});
