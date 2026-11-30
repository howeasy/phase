import { describe, expect, it } from "vitest";
import { buildTargetSelectionProgress, waitingForFactory, copyRetargetWaitingForFactory, buildCopyTargetSlot } from "../../test/factories/gameStateFactory.ts";
import { submissionForPrompt } from "../promptSubmission.ts";

describe("submissionForPrompt", () => {
  it("uses the current engine offer, not another target slot", () => {
    const prompt = waitingForFactory.targetSelection({
      selection: buildTargetSelectionProgress({ current_slot: 1, current_legal_targets: [{ Player: 3 }, { Object: 9 }] }),
    }).build();
    expect(submissionForPrompt(prompt, { Player: 3 })).toEqual({ type: "ChooseTarget", data: { target: { Player: 3 } } });
    expect(submissionForPrompt(prompt, { Object: 9 })).toEqual({ type: "ChooseTarget", data: { target: { Object: 9 } } });
    expect(submissionForPrompt(prompt, { Player: 1 })).toBeNull();
  });

  it("preserves Equip's distinct action on click and drop", () => {
    const prompt = waitingForFactory.equipTarget({ equipment_id: 4, valid_targets: [9] }).build();
    expect(submissionForPrompt(prompt, { Object: 9 })).toEqual({ type: "Equip", data: { equipment_id: 4, target_id: 9 } });
    expect(submissionForPrompt(prompt, { Object: 8 })).toBeNull();
    expect(submissionForPrompt(prompt, { Player: 9 })).toBeNull();
  });

  it("does not reuse a previous copy-retarget slot", () => {
    const prompt = copyRetargetWaitingForFactory.withData({ current_slot: 1, target_slots: [
      buildCopyTargetSlot({ legal_alternatives: [{ Object: 4 }] }),
      buildCopyTargetSlot({ legal_alternatives: [{ Player: 3 }] }),
    ] }).build();
    expect(submissionForPrompt(prompt, { Player: 3 })).toEqual({ type: "ChooseTarget", data: { target: { Player: 3 } } });
    expect(submissionForPrompt(prompt, { Object: 4 })).toBeNull();
    expect(submissionForPrompt(waitingForFactory.priority().build(), { Object: 4 })).toBeNull();
  });
});
