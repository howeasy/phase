import { describe, expect, it } from "vitest";

import type { WaitingFor } from "../../adapter/types.ts";
import {
  buildChooseXValueWaitingFor,
  buildManaPaymentWaitingFor,
  buildPendingCast,
  buildPriorityWaitingFor,
  buildTargetSelectionWaitingFor,
} from "../../test/factories/gameStateFactory.ts";
import { pendingCastObjectId } from "../pendingCast.ts";

const cast = buildPendingCast({ object_id: 11 });
const outer = buildPendingCast({ object_id: 99 });

describe("pendingCastObjectId", () => {
  it("reads targeting, mode, X and cost prompts from their own pending_cast", () => {
    const prompts: WaitingFor[] = [
      buildTargetSelectionWaitingFor({ data: { ...buildTargetSelectionWaitingFor().data, pending_cast: cast }, }),
      {
        type: "ModeChoice",
        data: {
          player: 0,
          modal: {
            min_choices: 1,
            max_choices: 1,
            mode_count: 2,
            mode_descriptions: ["Mode A", "Mode B"],
            allow_repeat_modes: false,
          },
          pending_cast: cast,
        },
      },
      buildChooseXValueWaitingFor({ data: { ...buildChooseXValueWaitingFor().data, pending_cast: cast }, }),
      {
        type: "PayCost",
        data: {
          player: 0,
          kind: { type: "TapCreatures", mode: "Fixed" },
          choices: [],
          count: 0,
          min_count: 0,
          resume: { type: "Spell", Spell: cast },
        },
      },
      {
        type: "ChooseAnnouncingOpponent",
        data: {
          player: 0,
          candidates: [1],
          choice_index: 1,
          choice_count: 1,
          pending_cast: cast,
        },
      },
      {
        type: "ChooseGiftRecipient",
        data: { player: 0, candidates: [1], pending_cast: cast },
      },
      {
        type: "CollectEvidenceChoice",
        data: {
          player: 0,
          minimum_mana_value: 1,
          cards: [],
          resume: { type: "Casting", data: { pending_cast: cast } },
        },
      },
    ];

    for (const prompt of prompts) {
      // The outer mirror is stale/absent for these variants; the prompt is the
      // engine's authority.
      expect(pendingCastObjectId(prompt, outer)).toBe(11);
    }
  });

  it("reads the payment prompts' cast from GameState::pending_cast", () => {
    expect(pendingCastObjectId(buildManaPaymentWaitingFor(), outer)).toBe(99);
  });

  it("reads an announce-time distribution from GameState::pending_cast", () => {
    const distribute: WaitingFor = {
      type: "DistributeAmong",
      data: { player: 0, total: 3, targets: [], unit: { type: "Damage" } },
    };
    expect(pendingCastObjectId(distribute, outer)).toBe(99);
  });

  it("falls back to the outer cast mirror when the prompt carries none", () => {
    const resolutionDistribution: WaitingFor = {
      type: "DistributeAmong",
      data: {
        player: 0,
        total: 3,
        targets: [],
        unit: { type: "Damage" },
        scope: { type: "ResolutionCandidates", data: { pending_effect: null } },
      },
    };
    const nonCastingEvidence: WaitingFor = {
      type: "CollectEvidenceChoice",
      data: {
        player: 0,
        minimum_mana_value: 1,
        cards: [],
        resume: { type: "Effect", data: {} },
      },
    };

    // A prompt with no inline cast (the payment states and drifts) still sees
    // the engine's outer mirror, exactly as the hold always did.
    expect(pendingCastObjectId(resolutionDistribution, outer)).toBe(99);
    expect(pendingCastObjectId(nonCastingEvidence, outer)).toBe(99);
    expect(pendingCastObjectId(buildPriorityWaitingFor(), outer)).toBe(99);
    expect(pendingCastObjectId(null, outer)).toBe(99);
    expect(pendingCastObjectId(buildPriorityWaitingFor(), undefined)).toBeNull();
  });
});
