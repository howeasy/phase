import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { GameAction, GameObject } from "../../adapter/types.ts";
import type { ActivationAffordances } from "../cardActionChoice.ts";
import {
  pointerGuardMsFor,
  requiresConfirmation,
  resolveObjectActivation,
  resolveSingleActionDispatch,
} from "../cardActionChoice.ts";
import { CONFIRM_ACTIVATION_GUARD_MS } from "../../constants/game.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";

/**
 * `confirmActivations` preference: a lone non-mana ActivateAbility that today
 * auto-dispatches must instead surface the existing ability chooser (so a
 * second tap commits, Esc pays nothing). Mana abilities (CR 605.1a) and land
 * taps stay one tap; keyword actions are not ActivateAbility and are untouched.
 *
 * Fictional names only — never attach a made-up ability to a real card.
 */
function makeTestPinger(overrides: Partial<GameObject> = {}): GameObject {
  return {
    id: 1,
    card_id: 100,
    owner: 0,
    controller: 0,
    zone: "Battlefield",
    tapped: false,
    face_down: false,
    flipped: false,
    transformed: false,
    damage_marked: 0,
    dealt_deathtouch_damage: false,
    attached_to: null,
    attachments: [],
    counters: {},
    name: "Test Pinger",
    power: 1,
    toughness: 1,
    loyalty: null,
    card_types: { supertypes: [], core_types: ["Creature"], subtypes: [] },
    mana_cost: { type: "Cost", shards: [], generic: 1 },
    keywords: [],
    abilities: [{ effect: { type: "Damage" }, consumes_source: false }],
    trigger_definitions: [],
    replacement_definitions: [],
    static_definitions: [],
    color: ["Red"],
    base_power: 1,
    base_toughness: 1,
    base_keywords: [],
    base_color: ["Red"],
    timestamp: 1,
    entered_battlefield_turn: null,
    back_face: null,
    ...overrides,
  };
}

const pingAbility: GameAction = {
  type: "ActivateAbility",
  data: { source_id: 1, ability_index: 0 },
};

function tapLandAction(objectId: number): Extract<GameAction, { type: "TapLandForMana" }> {
  return {
    type: "TapLandForMana",
    data: {
      selection: {
        source: { object_id: objectId, incarnation: 1 },
        ability_index: null,
        mana_type: "Red",
        output: { type: "Concrete", data: "Red" },
        atomic_combination: null,
        restrictions: [],
        penalty: "None",
        taps_for_mana: [],
      },
    },
  };
}

const crewAction: GameAction = {
  type: "CrewVehicle",
  data: { vehicle_id: 1, creature_ids: [2] },
};

function affordancesFor(objectId: number): ActivationAffordances {
  return {
    activatableObjectIds: new Set([objectId]),
    manaTappableObjectIds: new Set(),
  };
}

describe("pointerGuardMsFor", () => {
  const preparedCopy: GameAction = { type: "CastPreparedCopy", data: { source: 1 } };
  const playLand: GameAction = { type: "PlayLand", data: { object_id: 1, card_id: 1 } };

  it("guards only the lone ActivateAbility confirm step", () => {
    expect(pointerGuardMsFor(true, [pingAbility])).toBe(CONFIRM_ACTIVATION_GUARD_MS);
  });

  it("returns 0 when the preference is off", () => {
    expect(pointerGuardMsFor(false, [pingAbility])).toBe(0);
  });

  it("returns 0 for a multi-action chooser", () => {
    expect(pointerGuardMsFor(true, [pingAbility, pingAbility])).toBe(0);
  });

  it("returns 0 for a lone prepared copy", () => {
    expect(pointerGuardMsFor(true, [preparedCopy])).toBe(0);
  });

  it("returns 0 for keyword and play actions", () => {
    expect(pointerGuardMsFor(true, [crewAction])).toBe(0);
    expect(pointerGuardMsFor(true, [playLand])).toBe(0);
  });

  it("returns 0 for an empty chooser", () => {
    expect(pointerGuardMsFor(true, [])).toBe(0);
  });
});

describe("confirmActivations preference", () => {
  beforeEach(() => {
    usePreferencesStore.setState({ confirmActivations: false });
  });

  afterEach(() => {
    usePreferencesStore.setState({ confirmActivations: false });
  });

  it("off: auto-dispatches a lone non-mana ActivateAbility (today's behavior)", () => {
    const object = makeTestPinger();
    expect(requiresConfirmation(pingAbility, object)).toBe(false);
    expect(resolveSingleActionDispatch([pingAbility], object)).toBe(pingAbility);
  });

  it("on: a lone non-mana ActivateAbility requires the chooser", () => {
    usePreferencesStore.setState({ confirmActivations: true });
    const object = makeTestPinger();
    expect(requiresConfirmation(pingAbility, object)).toBe(true);
    expect(resolveSingleActionDispatch([pingAbility], object)).toBeNull();
  });

  it("on: a mana ability still auto-dispatches", () => {
    usePreferencesStore.setState({ confirmActivations: true });
    const object = makeTestPinger({
      abilities: [{ effect: { type: "Mana" }, is_mana_ability: true }],
    });
    expect(requiresConfirmation(pingAbility, object)).toBe(false);
    expect(resolveSingleActionDispatch([pingAbility], object)).toBe(pingAbility);
  });

  it("on: a land mana tap still auto-dispatches", () => {
    usePreferencesStore.setState({ confirmActivations: true });
    const object = makeTestPinger({
      name: "Test Land",
      card_types: { supertypes: ["Basic"], core_types: ["Land"], subtypes: [] },
      abilities: [{ effect: { type: "Mana" }, is_mana_ability: true }],
    });
    const tap = tapLandAction(object.id);
    expect(requiresConfirmation(tap, object)).toBe(false);
    expect(resolveSingleActionDispatch([tap], object)).toBe(tap);
  });

  it("on: a keyword action (Crew) is not forced through the chooser", () => {
    usePreferencesStore.setState({ confirmActivations: true });
    const object = makeTestPinger({
      name: "Test Vehicle",
      card_types: { supertypes: [], core_types: ["Artifact"], subtypes: ["Vehicle"] },
    });
    expect(requiresConfirmation(crewAction, object)).toBe(false);
    expect(resolveSingleActionDispatch([crewAction], object)).toBe(crewAction);
  });

  it("resolveObjectActivation: one non-mana ability chooses when on, dispatches when off", () => {
    const object = makeTestPinger();
    const affordances = affordancesFor(object.id);

    expect(resolveObjectActivation([pingAbility], object, affordances, object.id)).toEqual({
      kind: "dispatch",
      action: pingAbility,
    });

    usePreferencesStore.setState({ confirmActivations: true });
    expect(resolveObjectActivation([pingAbility], object, affordances, object.id)).toEqual({
      kind: "choose",
      actions: [pingAbility],
    });
  });
});
