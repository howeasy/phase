import { describe, expect, it } from "vitest";

import type { DerivedViews, GameObject } from "../../../adapter/types";
import { gameObjectFactory } from "../../../test/factories/gameObjectFactory";
import { KEYWORD_STRIP_GEOMETRY, permanentKeywordStrip, permanentPaintEnvelope, STATUS_PILL_OUTSET } from "../tapGeometry.ts";

/**
 * Rows clip what a permanent paints past its face. The marker column sits on
 * the face's left edge and the status pills hang below it, so the paint
 * envelope must reserve each one exactly when it is drawn.
 */
function envelope(object: GameObject, derived: Partial<DerivedViews> = {}, ringBearers?: Record<string, number | null>, tapAngle = 8) {
  return permanentPaintEnvelope(
    object.id, { [object.id]: object }, derived as DerivedViews, "full_card", true, 1, tapAngle, ringBearers,
  );
}

describe("marker column geometry", () => {
  it("draws no column without keywords or when the preference hides it", () => {
    expect(permanentKeywordStrip("full_card", true, 0)).toBeNull();
    expect(permanentKeywordStrip("full_card", false, 4)).toBeNull();
  });

  it("budgets three cells including the overflow cell, so a long list is the same height as three", () => {
    expect(KEYWORD_STRIP_GEOMETRY.maxCells).toBe(3);
    const three = permanentKeywordStrip("art_crop", true, 3)!;
    const seven = permanentKeywordStrip("art_crop", true, 7)!;
    expect(seven.outset).toBe(three.outset);
    expect(permanentKeywordStrip("art_crop", true, 1)!.outset).not.toBe(three.outset);
  });

  it("never lets the column leave the face: its top plus its height cap is under the whole face", () => {
    const { top, maxHeight } = KEYWORD_STRIP_GEOMETRY;
    expect(top + maxHeight).toBeLessThan(1);
  });

  it("sizes markers from the card width, floored at 11px and capped by the screen scale", () => {
    const art = permanentKeywordStrip("art_crop", true, 2)!.badgeSize;
    const full = permanentKeywordStrip("full_card", true, 2)!.badgeSize;
    expect(art).toBe("clamp(11px, calc(calc(var(--art-crop-w) * 1) * 0.22), calc(22px * var(--screen-scale, 1)))");
    expect(full).toBe("clamp(11px, calc(calc(var(--card-w) * 1) * 0.2), calc(24px * var(--screen-scale, 1)))");
  });
});

describe("paint envelope for markers", () => {
  const bears = () => gameObjectFactory.creature(2, 2).onBattlefield().named("Grizzly Bears").params({ id: 7 });

  it("reserves nothing extra for a plain permanent", () => {
    const plain = bears().build();
    expect(envelope(plain).blockEnd).not.toContain("--screen-scale");
  });

  it("reserves the status pills' row for a goaded creature, and not for an unmarked one", () => {
    const goaded = bears().params({ goaded_by: [0] }).build();
    expect(envelope(goaded).blockEnd).toContain(STATUS_PILL_OUTSET);
    // The pills hang below the face only: nothing is reserved above or beside it.
    expect(envelope(goaded).blockStart).not.toContain(STATUS_PILL_OUTSET);
    expect(envelope(goaded).inline).not.toContain(STATUS_PILL_OUTSET);
    expect(envelope(bears().build()).blockEnd).not.toContain(STATUS_PILL_OUTSET);
  });

  it("reserves it on every side when a quarter turn swings the pills to the card's side", () => {
    const goaded = bears().params({ goaded_by: [0] }).build();
    const turned = envelope(goaded, {}, undefined, 90);
    expect(turned.blockStart).toContain(STATUS_PILL_OUTSET);
    expect(turned.inline).toContain(STATUS_PILL_OUTSET);
  });

  it("reserves it for the derived statuses too: the Ring-bearer and a can't-be-blocked creature", () => {
    const object = bears().build();
    expect(envelope(object, {}, { [object.controller]: object.id }).blockEnd).toContain(STATUS_PILL_OUTSET);
    expect(envelope(object, { cant_be_blocked: [object.id] }).blockEnd).toContain(STATUS_PILL_OUTSET);
    expect(envelope(object, { temporary_cant_be_blocked: { [object.id]: 3 } }).blockEnd).toContain(STATUS_PILL_OUTSET);
    expect(envelope(object, { cant_be_blocked: [object.id + 1] }).blockEnd).not.toContain(STATUS_PILL_OUTSET);
  });

  it("does not reserve a Case or Class row for a face-down permanent that has none of its printed state", () => {
    const faceDown = bears().params({ face_down: true, class_level: 2, case_state: { is_solved: false, solve_condition: null } }).build();
    expect(envelope(faceDown).blockEnd).not.toContain(STATUS_PILL_OUTSET);
  });
});
