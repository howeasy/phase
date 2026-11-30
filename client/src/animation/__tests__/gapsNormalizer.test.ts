import { describe, expect, it } from "vitest";

import type { GameEvent } from "../../adapter/types.ts";
import { normalizeEvents } from "../eventNormalizer.ts";
import { defaultPacingMultipliers } from "../types.ts";

function transformed(objectId: number): GameEvent {
  return { type: "Transformed", data: { object_id: objectId } };
}

describe("normalizing the missing moments", () => {
  it("gives a transform one 260 ms step and a mass transform one step", () => {
    const single = normalizeEvents([transformed(1)]);
    expect(single).toHaveLength(1);
    expect(single[0]?.duration).toBe(260);

    const mass = normalizeEvents([
      transformed(1),
      transformed(2),
      transformed(3),
    ]);
    expect(mass).toHaveLength(1);
    expect(mass[0]?.effects).toHaveLength(3);
    expect(mass[0]?.duration).toBe(260);
  });

  it("gives an attach its 220 ms tuck and a control change its full rose beat", () => {
    const attached = normalizeEvents([
      { type: "Attached", data: { attachment_id: 1, target: { Object: 2 } } },
    ]);
    expect(attached).toHaveLength(1);
    expect(attached[0]?.duration).toBe(220);

    const controlled = normalizeEvents([
      { type: "ControllerChanged", data: { object_id: 1, old_controller: 0, new_controller: 1 } },
      { type: "ControllerChanged", data: { object_id: 2, old_controller: 0, new_controller: 1 } },
    ]);
    expect(controlled).toHaveLength(1);
    expect(controlled[0]?.effects).toHaveLength(2);
    expect(controlled[0]?.duration).toBe(600);
  });

  it("closes a team's leaving members in one step that waits only for the motion presented", () => {
    const steps = normalizeEvents([
      { type: "PlayerLost", data: { player_id: 1, reasons: ["LifeTotal"] } },
      { type: "PlayerLost", data: { player_id: 2, reasons: ["Poison"] } },
    ]);
    expect(steps).toHaveLength(1);
    expect(steps[0]?.effects).toHaveLength(2);
    expect(steps[0]?.duration).toBe(0);
  });

  it("gives an activated ability one 220 ms copy beat", () => {
    const steps = normalizeEvents([
      { type: "AbilityActivated", data: { player_id: 0, source_id: 1, stack_entry: 9 } },
    ]);
    expect(steps).toHaveLength(1);
    expect(steps[0]?.duration).toBe(220);
  });

  it("adds no second beat for the exhaust bookkeeping emitted beside an activation", () => {
    const steps = normalizeEvents([
      { type: "AbilityActivated", data: { player_id: 0, source_id: 1, stack_entry: 9 } },
      { type: "ExhaustAbilityActivated", data: { player_id: 0, source_id: 1, is_mana_ability: false } },
    ]);
    expect(steps).toHaveLength(1);
    expect(steps[0]?.effects.map((effect) => effect.event.type)).toEqual(["AbilityActivated"]);
  });

  it("covers the riffle's full stagger, not just one card", () => {
    const [step] = normalizeEvents([
      { type: "PlayerPerformedAction", data: { player_id: 1, action: "ShuffledLibrary" } },
    ]);
    expect(step?.duration).toBe(308);
  });

  it("does not queue a beat for an unattach with nothing to show", () => {
    const steps = normalizeEvents([
      { type: "Unattached", data: { attachment_id: 1, old_target: { Object: 2 } } },
    ]);
    expect(steps).toEqual([]);
  });

  it("applies the effects pacing to every new moment", () => {
    const pacing = { ...defaultPacingMultipliers(), effects: 0.5 };
    const [turn] = normalizeEvents([transformed(1)], { pacingMultipliers: pacing });
    const [shuffle] = normalizeEvents(
      [{ type: "PlayerPerformedAction", data: { player_id: 1, action: "ShuffledLibrary" } }],
      { pacingMultipliers: pacing },
    );
    const [leave] = normalizeEvents(
      [{ type: "PlayerLost", data: { player_id: 1, reasons: ["Conceded"] } }],
      { pacingMultipliers: pacing },
    );
    const [activated] = normalizeEvents(
      [{ type: "AbilityActivated", data: { player_id: 0, source_id: 1, stack_entry: 9 } }],
      { pacingMultipliers: pacing },
    );
    expect(turn?.duration).toBe(130);
    expect(shuffle?.duration).toBe(154);
    // A leaving seat's wait is held by its presenter, never budgeted here.
    expect(leave?.duration).toBe(0);
    expect(activated?.duration).toBe(110);
  });
});
