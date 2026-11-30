import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameAction, GameObject, PlayerId, WaitingFor } from "../../../adapter/types.ts";
import { dispatchAction } from "../../../game/dispatch.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import {
  buildCommanderGameObject,
  buildGameObject,
  buildObjectMap,
  gameObjectFactory,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildCommanderFormatConfig,
  buildGameState,
  buildPlayers,
  buildPriorityWaitingFor,
} from "../../../test/factories/gameStateFactory.ts";
import { CommandDock } from "../CommandDock.tsx";
import { CommanderCardZone, ConspiracyCardZone } from "../CommanderCardZone.tsx";

vi.mock("../../../game/dispatch.ts", () => ({
  dispatchAction: vi.fn(),
  dispatchActionWithOutcome: vi.fn(async () => ({ status: "applied" })),
}));

const dockDisplay = vi.hoisted(() => ({ mode: "compact" as "compact" | "inline" }));

vi.mock("../../../hooks/useResolvedCommandZoneDisplay.ts", () => ({
  useResolvedCommandZoneDisplay: () => dockDisplay.mode,
}));

const localizedNames = vi.hoisted(() => new Map<string, string>());

vi.mock("../../../hooks/useEngineCardData.ts", () => ({
  useLocalizedCardName: (name: string | null) => localizedNames.get(name ?? "") ?? name,
}));

// Keep the test hermetic: the card-image hook otherwise fires a dev-server
// asset fetch (localhost:3000) that has nothing to do with the affordance.
// `vi.hoisted` because the `vi.mock` factory is hoisted above module-scope
// `const`s and would otherwise read them in their TDZ.
const cardImage = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; options?: Record<string, unknown> }>,
  result: { src: null as string | null, isLoading: false },
}));

vi.mock("../../../hooks/useCardImage.ts", () => ({
  useCardImage: (name: string, options?: Record<string, unknown>) => {
    cardImage.calls.push({ name, options });
    return cardImage.result;
  },
}));

const COMMANDER_ID = 101;

function makeState(
  commander: GameObject,
  options: { waitingFor?: WaitingFor; activeSeat?: PlayerId } = {},
) {
  const seat = options.activeSeat ?? 0;
  return buildGameState({
    active_player: seat,
    priority_player: seat,
    // Nobody controls another player's turn decisions here, so
    // `useCanActForWaitingState` reduces to "is the waiting seat my seat" —
    // the escape hatch cannot silently rescue the opponent-seat arm below.
    turn_decision_controller: null,
    players: buildPlayers([0, 1]),
    objects: buildObjectMap(commander),
    command_zone: [commander.id],
    battlefield: [],
    exile: [],
    stack: [],
    waiting_for: options.waitingFor ?? buildPriorityWaitingFor({ data: { player: seat } }),
  });
}

const DECLARE_BLOCKERS: WaitingFor = {
  type: "DeclareBlockers",
  data: { player: 0, valid_blocker_ids: [], valid_block_targets: {} },
};

function ninjutsuAction(creatureToReturn: number): GameAction {
  return {
    type: "ActivateNinjutsu",
    data: { ninjutsu_object_id: COMMANDER_ID, creature_to_return: creatureToReturn },
  };
}

function castAction(): GameAction {
  return {
    type: "CastSpell",
    data: { object_id: COMMANDER_ID, card_id: 201, targets: [] },
  };
}

function signatureSpell() {
  return gameObjectFactory
    .signatureSpell()
    .sorcery()
    .withId(COMMANDER_ID)
    .named("Scheming Symmetry")
    .build();
}

/** Seed both stores for a command-zone commander with the given legal actions. */
function seedStores(
  actions: GameAction[],
  options: { seat?: PlayerId; waitingFor?: WaitingFor } = {},
) {
  const seat = options.seat ?? 0;
  const commander = buildCommanderGameObject({
    id: COMMANDER_ID,
    owner: seat,
    controller: seat,
  });
  const gameState = makeState(commander, { waitingFor: options.waitingFor, activeSeat: seat });
  useGameStore.setState({
    gameMode: "local",
    gameState,
    waitingFor: gameState.waiting_for,
    legalActions: actions,
    legalActionsByObject: { [String(COMMANDER_ID)]: actions },
    spellCosts: {},
  });
  useUiStore.setState({
    inspectedObjectId: null,
    pendingAbilityChoice: null,
    debugInteractionMode: false,
  });
}

describe("CommanderCardZone commander ninjutsu (issue #5239)", () => {
  beforeEach(() => {
    localizedNames.clear();
    vi.mocked(dispatchAction).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("dispatches the lone ActivateNinjutsu action when the commander is clicked", () => {
    const action = ninjutsuAction(9);
    seedStores([action]);

    render(<CommanderCardZone playerId={0} />);
    fireEvent.click(screen.getByRole("button"));

    // A single legal ninjutsu (one unblocked attacker) auto-fires — mirrors
    // hand-zone ninjutsu via resolveSingleActionDispatch.
    expect(dispatchAction).toHaveBeenCalledTimes(1);
    expect(dispatchAction).toHaveBeenCalledWith(action);
    // Auto-dispatch does not open the choice modal, and does not inspect.
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
  });

  it("identifies the commander card for contextual errors", () => {
    seedStores([castAction()]);

    render(<CommanderCardZone playerId={0} />);

    expect(screen.getByRole("button")).toHaveAttribute("data-object-id", String(COMMANDER_ID));
  });

  it("opens the ability-choice modal when multiple attackers can be returned", () => {
    const actions = [ninjutsuAction(9), ninjutsuAction(12)];
    seedStores(actions);

    render(<CommanderCardZone playerId={0} />);
    fireEvent.click(screen.getByRole("button"));

    // More than one returnable attacker is a genuine choice — surface the modal
    // rather than auto-firing an arbitrary one.
    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: COMMANDER_ID,
      actions,
    });
  });

  it("inspects (does not cast) on a single click when only a cast action is legal", () => {
    seedStores([castAction()]);

    render(<CommanderCardZone playerId={0} />);
    fireEvent.click(screen.getByRole("button"));

    // Casting a commander is a double-click / drag affordance; a single click
    // must still inspect, not cast — the ninjutsu branch must not hijack it.
    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().inspectedObjectId).toBe(COMMANDER_ID);
  });

  it("keeps the double-click cast path beside the upward drag", () => {
    seedStores([castAction()]);

    render(<CommanderCardZone playerId={0} />);
    fireEvent.doubleClick(screen.getByRole("button"));

    expect(dispatchAction).toHaveBeenCalledTimes(1);
    expect(dispatchAction).toHaveBeenCalledWith(castAction());
    expect(useUiStore.getState().inspectedObjectId).toBeNull();
  });

  it("renders an Oathbreaker signature spell from the command zone", () => {
    const spell = signatureSpell();
    const gameState = makeState(spell);
    useGameStore.setState({
      gameMode: "local",
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [castAction()],
      legalActionsByObject: { [String(COMMANDER_ID)]: [castAction()] },
      spellCosts: {},
    });

    render(<CommanderCardZone playerId={0} />);

    expect(screen.getByText("Signature Spell")).toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute(
      "title",
      "Cast Scheming Symmetry — double-click or drag to play",
    );
  });
});

/**
 * Sibling sweep of the `CommandZone.EmblemCard` hunk in this PR: the same
 * raw-bucket predicate (`castAction !== null` / `ninjutsuActions.length > 0`,
 * with NEITHER a `WaitingFor` gate NOR a seat gate) survived one file over, in
 * a component `PlayerArea` → `CommandDock` renders for every seat. Pre-existing
 * rather than introduced by this PR, and disclosed as such.
 *
 * EVIDENCE-LABEL CONVENTION (same as `CommandZone.test.tsx`):
 *   MEASURED — past-tense report: this PR ran that arm; the quoted text is the
 *              assertion that flipped.
 * An untagged comment is prose and is evidence for nothing.
 */
describe("CommanderCardZone activation gate", () => {
  beforeEach(() => {
    localizedNames.clear();
    vi.mocked(dispatchAction).mockClear();
  });

  afterEach(() => {
    cleanup();
    useUiStore.setState({ inspectedObjectId: null, pendingAbilityChoice: null });
  });

  // The SEAT axis. In local/AI mode `legalActionsByObject` is computed for the
  // STATE's priority player, not the viewer, so an opponent's commander chip
  // dispatched from this seat.
  //
  // MEASURED (drop side): restoring `const canNinjutsu = ninjutsuActions.length
  //   > 0` flips the first assertion to `AssertionError: expected "vi.fn()" to
  //   not be called at all, but actually been called 1 times`.
  // MEASURED (always side): forcing both flags false fails this row's control
  //   arm plus three pre-existing rows in the describe above.
  it("does not offer an opponent's commander ninjutsu from this viewer's seat", () => {
    const action = ninjutsuAction(9);
    // The engine is waiting on player 1; the local viewer is player 0.
    seedStores([action], { seat: 1 });

    render(<CommanderCardZone playerId={1} />);
    fireEvent.click(screen.getByRole("button"));

    expect(dispatchAction).not.toHaveBeenCalled();
    // REACH GUARD — without it the negative above is vacuous. The click WAS
    // delivered and DID take a branch: it fell through to inspect.
    expect(useUiStore.getState().inspectedObjectId).toBe(COMMANDER_ID);
    cleanup();

    // Control: the identical bucket on this viewer's own seat IS offered, so
    // the arm above cannot pass by "this fixture never activates".
    vi.mocked(dispatchAction).mockClear();
    seedStores([action]);
    render(<CommanderCardZone playerId={0} />);
    fireEvent.click(screen.getByRole("button"));

    expect(dispatchAction).toHaveBeenCalledTimes(1);
    expect(dispatchAction).toHaveBeenCalledWith(action);
  });

  // The TIMING axis, both flags at once. Identical bucket on both arms; only
  // the engine's `WaitingFor` differs. `title` is the component's own rendering
  // of `canCast`, the click outcome is its rendering of `canNinjutsu`.
  //
  // MEASURED (drop side): restoring the two raw-bucket predicates flips this
  //   row with `expect(element).toHaveAttribute("title", "Commander: Mock
  //   Commander")` — the chip renders the cast title at DeclareBlockers.
  // MEASURED (always side): forcing both flags false fails this row's control
  //   arm (the Priority half).
  it("is inert at DeclareBlockers and live at Priority with the same bucket", () => {
    const bucket = [castAction(), ninjutsuAction(9)];

    seedStores(bucket, { waitingFor: DECLARE_BLOCKERS });
    render(<CommanderCardZone playerId={0} />);
    const inert = screen.getByRole("button");
    expect(inert).toHaveAttribute("title", "Commander: Mock Commander");
    fireEvent.click(inert);
    expect(dispatchAction).not.toHaveBeenCalled();
    // REACH GUARD, as above.
    expect(useUiStore.getState().inspectedObjectId).toBe(COMMANDER_ID);
    cleanup();

    // Control: the same bucket at Priority advertises the cast and activates.
    vi.mocked(dispatchAction).mockClear();
    seedStores(bucket);
    render(<CommanderCardZone playerId={0} />);
    const live = screen.getByRole("button");
    expect(live).toHaveAttribute("title", "Cast Mock Commander — double-click or drag to play");
    fireEvent.click(live);
    expect(dispatchAction).toHaveBeenCalledTimes(1);
  });
});

/**
 * The command dock is the one board surface that used to resolve art from the
 * bare card name and render a single name tile for BOTH "still resolving" and
 * "no art exists". Reported as commander art never rendering: `scryfall-data.json`
 * is tens of MB, and for its whole download the dock showed a name with no
 * picture — indistinguishable from permanently broken art.
 */
describe("CommanderCardZone art resolution", () => {
  const ORACLE_ID = "6d3ca5cb-781d-4608-b7f1-38c020536376";
  const ART_URL = "https://cards.scryfall.io/normal/front/8/f/kefka.jpg";

  function seedWithPrintedRef() {
    const commander = buildCommanderGameObject({
      id: COMMANDER_ID,
      name: "Kefka, Court Mage",
      printed_ref: { oracle_id: ORACLE_ID, face_name: "Kefka, Court Mage" },
    });
    const gameState = makeState(commander);
    useGameStore.setState({
      gameMode: "local",
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [],
      legalActionsByObject: {},
      spellCosts: {},
    });
  }

  beforeEach(() => {
    localizedNames.clear();
    cardImage.calls.length = 0;
    cardImage.result = { src: null, isLoading: false };
    seedWithPrintedRef();
  });

  afterEach(() => {
    cleanup();
  });

  it("resolves art through the engine's printed_ref rather than the card name", () => {
    render(<CommanderCardZone playerId={0} />);

    // The name path is the documented legacy fallback for objects with no
    // printed_ref; a command-zone leader always has one, and only the oracle-id
    // path picks the right face for a leader whose active face is not the front.
    expect(cardImage.calls[0].options).toMatchObject({
      oracleId: ORACLE_ID,
      faceName: "Kefka, Court Mage",
    });
  });

  it("does not show the no-art name tile while resolution is still in flight", () => {
    cardImage.result = { src: null, isLoading: true };
    render(<CommanderCardZone playerId={0} />);

    // The regression: the name tile rendered during the whole scryfall-data
    // fetch, reading as "this commander has no art" rather than "art is
    // loading". Assert on the rendered NAME TEXT — the pre-fix tile was a plain
    // <div>, so a role-based query would have been null under both versions.
    expect(screen.queryByText("Kefka, Court Mage")).toBeNull();
  });

  it("shows the shared name tile once resolution finishes with no art", () => {
    cardImage.result = { src: null, isLoading: false };
    render(<CommanderCardZone playerId={0} />);

    // Named art tile, not bare text: CardArtFallback carries role/aria-label so
    // assistive tech announces an artless commander the way every other board
    // surface does.
    expect(screen.getByRole("img", { name: "Kefka, Court Mage" })).toBeInTheDocument();
    expect(screen.getByText("Kefka, Court Mage")).toBeInTheDocument();
  });

  it("uses the localized commander name for visible fallback and tooltip text", () => {
    localizedNames.set("Kefka, Court Mage", "ケフカ・宮廷魔道士");
    cardImage.result = { src: null, isLoading: false };

    render(<CommanderCardZone playerId={0} />);

    expect(screen.getByRole("img", { name: "ケフカ・宮廷魔道士" })).toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveAttribute("title", expect.stringContaining("ケフカ・宮廷魔道士"));

    cleanup();
    render(<CommandDock playerId={0} isMirrored={false} />);
    expect(screen.getByRole("img", { name: "ケフカ・宮廷魔道士" })).toBeInTheDocument();
    expect(cardImage.calls[cardImage.calls.length - 1]?.name).toBe("Kefka, Court Mage");
  });

  it("renders the resolved art", () => {
    cardImage.result = { src: ART_URL, isLoading: false };
    render(<CommanderCardZone playerId={0} />);

    expect(screen.getByAltText("Kefka, Court Mage")).toHaveAttribute("src", ART_URL);
  });
});

const CONSPIRACY_ID = 201;

function conspiracyObject(overrides: Partial<GameObject> = {}): GameObject {
  return buildGameObject({
    id: CONSPIRACY_ID,
    name: "Brago's Favor",
    owner: 0,
    controller: 0,
    is_commander: false,
    is_conspiracy: true,
    card_types: { core_types: ["Conspiracy"], supertypes: [], subtypes: [] },
    zone: "Command",
    face_down: true,
    ...overrides,
  });
}

function turnFaceUpAction(objectId = CONSPIRACY_ID): GameAction {
  return {
    type: "TurnFaceUp",
    data: { object_id: objectId },
  };
}

describe("ConspiracyCardZone", () => {
  beforeEach(() => {
    localizedNames.clear();
    vi.mocked(dispatchAction).mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders conspiracy badge and dispatches TurnFaceUp when clicked", () => {
    const conspiracy = conspiracyObject();
    const action = turnFaceUpAction();
    const gameState = makeState(conspiracy);
    useGameStore.setState({
      gameMode: "local",
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [String(CONSPIRACY_ID)]: [action] },
      spellCosts: {},
    });
    useUiStore.setState({
      inspectedObjectId: null,
      pendingAbilityChoice: null,
      debugInteractionMode: false,
    });

    render(<ConspiracyCardZone playerId={0} />);

    expect(screen.getByText("Conspiracy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));

    expect(dispatchAction).toHaveBeenCalledTimes(1);
    expect(dispatchAction).toHaveBeenCalledWith(action);
  });

  // CR 315.5b: an opponent's face-down conspiracy reaches the client with no
  // card types, so the engine's display classification alone keeps it visible.
  it.each(["compact", "inline"] as const)(
    "shows an opponent's redacted face-down conspiracy in the %s command dock",
    (mode) => {
      dockDisplay.mode = mode;
      const conspiracy = conspiracyObject({
        owner: 1,
        controller: 1,
        name: "Hidden Card",
        card_types: { core_types: [], supertypes: [], subtypes: [] },
      });
      const gameState = makeState(conspiracy);
      useGameStore.setState({
        gameMode: "local",
        gameState,
        waitingFor: gameState.waiting_for,
        legalActions: [],
        legalActionsByObject: {},
        spellCosts: {},
      });

      render(<CommandDock playerId={1} isMirrored />);

      expect(screen.getByRole("img", { name: "Hidden Card" })).toBeInTheDocument();
    },
  );
});

/**
 * 441 — the command-zone tile of the source ring, including a lone commander
 * ninjutsu action when `confirmActivations` is on.
 *
 * The commander is Yuriko, the Tiger's Shadow with her real printed card data.
 * Her "Commander ninjutsu {U}{B}" (CR 702.49d) is offered once per unblocked
 * attacker the player controls, in the declare blockers step, while {U}{B} is
 * payable. The scene is built to be exactly that.
 */
const YURIKO_TRIGGER_TEXT =
  "Whenever a Ninja you control deals combat damage to a player, reveal the top card of your library and put that card into your hand. Each opponent loses life equal to that card's mana value.";

const YURIKO_NINJUTSU_COST = { type: "Cost", shards: ["Blue", "Black"], generic: 0 } as const;

const YURIKO_TRIGGERS: GameObject["trigger_definitions"] = [
  {
    mode: "DamageDone",
    execute: {
      kind: "Spell",
      effect: { type: "RevealTop", player: { type: "Controller" }, count: 1 },
      cost: null,
      sub_ability: {
        kind: "Spell",
        effect: {
          type: "ChangeZone",
          origin: null,
          destination: "Hand",
          target: { type: "ParentTarget" },
          owner_library: false,
          enter_transformed: false,
          enter_tapped: false,
          enters_attacking: false,
        },
        cost: null,
        sub_ability: {
          kind: "Spell",
          effect: {
            type: "LoseLife",
            amount: {
              type: "Ref",
              qty: { type: "ObjectManaValue", scope: { type: "Demonstrative" } },
            },
          },
          cost: null,
          sub_ability: null,
          duration: null,
          description: null,
          target_prompt: null,
          condition: null,
          optional_targeting: false,
          optional: false,
          forward_result: false,
          player_scope: { type: "Opponent" },
          sub_link: "SequentialSibling",
        },
        duration: null,
        description: null,
        target_prompt: null,
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false,
      },
      duration: null,
      description: null,
      target_prompt: null,
      condition: null,
      optional_targeting: false,
      optional: false,
      forward_result: false,
    },
    valid_card: null,
    origin: null,
    destination: null,
    trigger_zones: ["Battlefield"],
    phase: null,
    optional: false,
    damage_kind: "CombatOnly",
    secondary: false,
    valid_target: { type: "Player" },
    valid_source: {
      type: "Typed",
      type_filters: [{ Subtype: "Ninja" }],
      controller: "You",
      properties: [],
    },
    description: YURIKO_TRIGGER_TEXT,
    constraint: null,
    condition: null,
    batched: false,
  },
];

function yurikoCommander(): GameObject {
  return buildCommanderGameObject({
    id: COMMANDER_ID,
    name: "Yuriko, the Tiger's Shadow",
    owner: 0,
    controller: 0,
    card_types: { supertypes: ["Legendary"], core_types: ["Creature"], subtypes: ["Human", "Ninja"] },
    mana_cost: { type: "Cost", shards: ["Blue", "Black"], generic: 1 },
    color: ["Blue", "Black"],
    base_color: ["Blue", "Black"],
    power: 1,
    toughness: 3,
    base_power: 1,
    base_toughness: 3,
    keywords: [{ CommanderNinjutsu: YURIKO_NINJUTSU_COST }],
    base_keywords: [{ CommanderNinjutsu: YURIKO_NINJUTSU_COST }],
    abilities: [
      {
        kind: "Activated",
        effect: { type: "RuntimeHandled", handler: "NinjutsuFamily" },
        cost: { type: "NinjutsuFamily", variant: "CommanderNinjutsu", mana_cost: YURIKO_NINJUTSU_COST },
        sub_ability: null,
        duration: null,
        target_prompt: null,
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false,
      },
    ],
    trigger_definitions: YURIKO_TRIGGERS,
  });
}

// Printed vanilla creatures in Yuriko's color identity.
const MERFOLK_ID = 9;
const WALKING_CORPSE_ID = 12;
const ISLAND_ID = 21;
const SWAMP_ID = 22;
const SWAMP_TWO_ID = 23;

function merfolkOfThePearlTrident(): GameObject {
  return buildGameObject({
    id: MERFOLK_ID,
    card_id: MERFOLK_ID,
    name: "Merfolk of the Pearl Trident",
    card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Merfolk"] },
    mana_cost: { type: "Cost", shards: ["Blue"], generic: 0 },
    color: ["Blue"],
    base_color: ["Blue"],
    power: 1,
    toughness: 1,
    base_power: 1,
    base_toughness: 1,
    tapped: true,
  });
}

function walkingCorpse(): GameObject {
  return buildGameObject({
    id: WALKING_CORPSE_ID,
    card_id: WALKING_CORPSE_ID,
    name: "Walking Corpse",
    card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Zombie"] },
    mana_cost: { type: "Cost", shards: ["Black"], generic: 1 },
    color: ["Black"],
    base_color: ["Black"],
    power: 2,
    toughness: 2,
    base_power: 2,
    base_toughness: 2,
    tapped: true,
  });
}

// Real basic lands, printed "({T}: Add {U}.)" / "({T}: Add {B}.)".
function basicLand(id: number, name: "Island" | "Swamp"): GameObject {
  const color = name === "Island" ? "Blue" : "Black";
  return buildGameObject({
    id,
    card_id: id,
    name,
    card_types: { supertypes: ["Basic"], core_types: ["Land"], subtypes: [name] },
    abilities: [
      {
        kind: "Activated",
        effect: { type: "Mana", produced: { type: "Fixed", colors: [color] } },
        cost: { type: "Tap" },
        sub_ability: null,
        duration: null,
        target_prompt: null,
        condition: null,
        optional_targeting: false,
        optional: false,
        forward_result: false,
        is_mana_ability: true,
      },
    ],
  });
}

/**
 * Seed a coherent commander-ninjutsu scene. `combat` (default): declare blockers
 * step, the player's `attackers` are declared, tapped and unblocked, and an
 * untapped Island + Swamp pay {U}{B}; the caller supplies one ActivateNinjutsu
 * per returnable attacker. `main`: the player's precombat main phase with three
 * untapped lands paying Yuriko's {1}{U}{B}, no combat, so a cast is the legal
 * action.
 */
function seedYuriko(
  actions: GameAction[],
  options: { scene?: "combat" | "main"; attackers?: GameObject[] } = {},
) {
  const scene = options.scene ?? "combat";
  const commander = yurikoCommander();
  const attackers = scene === "combat" ? (options.attackers ?? []) : [];
  const lands = [
    basicLand(ISLAND_ID, "Island"),
    basicLand(SWAMP_ID, "Swamp"),
    ...(scene === "main" ? [basicLand(SWAMP_TWO_ID, "Swamp")] : []),
  ];
  const permanents = [...attackers, ...lands];
  const gameState = buildGameState({
    format_config: buildCommanderFormatConfig(),
    turn_number: 5,
    active_player: 0,
    priority_player: 0,
    phase: scene === "combat" ? "DeclareBlockers" : "PreCombatMain",
    turn_decision_controller: null,
    players: buildPlayers([{ id: 0, life: 40 }, { id: 1, life: 40 }]),
    objects: buildObjectMap(commander, ...permanents),
    command_zone: [commander.id],
    battlefield: permanents.map((object) => object.id),
    exile: [],
    stack: [],
    combat:
      scene === "combat"
        ? {
            attackers: attackers.map((attacker) => ({
              object_id: attacker.id,
              defending_player: 1,
              attack_target: { type: "Player", data: 1 },
            })),
            blocker_assignments: {},
            blocker_to_attacker: {},
            blockers_declared_by: [1],
            pending_blocker_declaration_events: [],
            damage_assignments: {},
            first_strike_done: false,
            damage_step_index: null,
            pending_damage: [],
            regular_damage_done: false,
          }
        : null,
    waiting_for: buildPriorityWaitingFor({ data: { player: 0 } }),
  });
  useGameStore.setState({
    gameMode: "local",
    gameState,
    waitingFor: gameState.waiting_for,
    legalActions: actions,
    legalActionsByObject: { [String(COMMANDER_ID)]: actions },
    spellCosts: {},
  });
  useUiStore.setState({
    inspectedObjectId: null,
    pendingAbilityChoice: null,
    debugInteractionMode: false,
  });
}

describe("CommanderCardZone pending ability choice ring (441)", () => {
  beforeEach(() => {
    vi.mocked(dispatchAction).mockClear();
    usePreferencesStore.setState({ confirmActivations: false });
  });

  afterEach(() => {
    cleanup();
    usePreferencesStore.setState({ confirmActivations: false });
    useUiStore.setState({ pendingAbilityChoice: null });
  });

  function commanderFace(): HTMLElement {
    const face = screen.getByRole("button").querySelector<HTMLElement>("[data-card-carry]");
    expect(face).not.toBeNull();
    return face!;
  }

  it("rings exactly one tile when Yuriko's commander ninjutsu offers two returnable attackers", () => {
    // CR 702.49d: one ActivateNinjutsu per unblocked attacker the player
    // controls, so the click is a real choice.
    const actions = [ninjutsuAction(MERFOLK_ID), ninjutsuAction(WALKING_CORPSE_ID)];
    usePreferencesStore.setState({ confirmActivations: true });
    seedYuriko(actions, { attackers: [merfolkOfThePearlTrident(), walkingCorpse()] });

    const { container } = render(<CommanderCardZone playerId={0} />);
    const tile = screen.getByRole("button");
    const face = commanderFace();

    fireEvent.click(tile);

    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: COMMANDER_ID,
      actions,
    });
    const cyanRings = container.querySelectorAll('[class*="ring-cyan-300"]');
    expect(cyanRings).toHaveLength(1);
    expect(cyanRings[0]).toBe(face);
    expect(container.querySelector('[class*="ring-amber"]')).toBeNull();
    expect(face.className).toContain("transition-shadow");
    expect(face.querySelector('[class*="ring-cyan-400/60"]')).toBeNull();
    expect(tile.className).not.toContain("ring-cyan-300");

    act(() => useUiStore.setState({ pendingAbilityChoice: null }));
    expect(face.className).not.toContain("ring-cyan-300");
    expect(face.querySelectorAll('[class*="ring-cyan-400/60"]')).toHaveLength(1);
  });

  it("gives the pending ring precedence over the cyan actionable ring", () => {
    // Commander ninjutsu makes the tile actionable until the click opens the
    // chooser; the stronger pending ring replaces that shared cyan affordance.
    // Casting Yuriko is not offered in the same step.
    const actions = [ninjutsuAction(MERFOLK_ID), ninjutsuAction(WALKING_CORPSE_ID)];
    seedYuriko(actions, { attackers: [merfolkOfThePearlTrident(), walkingCorpse()] });

    const { container } = render(<CommanderCardZone playerId={0} />);
    const tile = screen.getByRole("button");
    const face = commanderFace();
    expect(
      face.querySelector('[class*="ring-cyan-400/60"]'),
    ).not.toBeNull();

    fireEvent.click(tile);

    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: COMMANDER_ID,
      actions,
    });
    expect(face.className).toContain("ring-cyan-300");
    expect(container.querySelectorAll('[class*="ring-cyan-300"]')).toHaveLength(1);
    expect(tile.className).not.toContain("ring-cyan-300");
    // The ordinary actionable ring is gone, not layered under the pending one.
    expect(
      face.querySelector('[class*="ring-cyan-400/60"]'),
    ).toBeNull();
    expect(tile.getAttribute("title")).toContain("Commander ninjutsu: Yuriko, the Tiger's Shadow");
  });

  it("keeps the cyan actionable ring when no chooser is pending", () => {
    // Main phase, Yuriko castable from the command zone for {1}{U}{B}.
    seedYuriko([castAction()], { scene: "main" });

    render(<CommanderCardZone playerId={0} />);
    const face = commanderFace();

    expect(
      face.querySelector('[class*="ring-cyan-400/60"]'),
    ).not.toBeNull();
    expect(face.className).not.toContain("ring-cyan-300");
  });

  it("opens the chooser without dispatching lone commander ninjutsu when confirmation is on", () => {
    const action = ninjutsuAction(MERFOLK_ID);
    usePreferencesStore.setState({ confirmActivations: true });
    seedYuriko([action], { attackers: [merfolkOfThePearlTrident()] });

    render(<CommanderCardZone playerId={0} />);
    const tile = screen.getByRole("button");
    fireEvent.click(tile);

    expect(dispatchAction).not.toHaveBeenCalled();
    expect(useUiStore.getState().pendingAbilityChoice).toEqual({
      objectId: COMMANDER_ID,
      actions: [action],
    });
    expect(commanderFace().className).toContain("ring-cyan-300");
  });

  it("dispatches the same lone commander ninjutsu when confirmation is off", () => {
    const action = ninjutsuAction(MERFOLK_ID);
    seedYuriko([action], { attackers: [merfolkOfThePearlTrident()] });

    render(<CommanderCardZone playerId={0} />);
    fireEvent.click(screen.getByRole("button"));

    expect(dispatchAction).toHaveBeenCalledTimes(1);
    expect(dispatchAction).toHaveBeenCalledWith(action);
    expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
  });
});
