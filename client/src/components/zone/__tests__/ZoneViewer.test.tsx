import { useRef, useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GameAction, GameObject } from "../../../adapter/types.ts";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import {
  buildGameObjectWithCoreTypes,
  buildObjectMap,
} from "../../../test/factories/gameObjectFactory.ts";
import {
  buildGameState,
  buildManaPaymentWaitingFor,
  buildPlayers,
  buildPriorityWaitingFor,
} from "../../../test/factories/gameStateFactory.ts";
import { ZoneViewer } from "../ZoneViewer.tsx";

vi.mock("../../card/CardImage.tsx", () => ({
  CardImage: ({
    cardName,
    oracleId,
    faceDown,
  }: {
    cardName: string;
    oracleId?: string;
    faceDown?: boolean;
  }) => (
    <div
      aria-label={faceDown ? "Face-down card" : cardName}
      data-testid="card-image"
      data-oracle-id={faceDown ? "" : oracleId ?? ""}
      data-face-down={String(!!faceDown)}
    />
  ),
}));

const targetDispatch = vi.fn();

vi.mock("../../../hooks/useGameDispatch.ts", () => ({
  useGameDispatch: () => targetDispatch,
}));

function makeObject(overrides: Partial<GameObject> = {}): GameObject {
  return buildGameObjectWithCoreTypes(["Sorcery"], {
    id: 7,
    card_id: 700,
    zone: "Graveyard",
    name: "Flame Jab",
    mana_cost: { type: "Cost", shards: ["Red"], generic: 0 },
    keywords: ["Retrace"],
    color: ["Red"],
    base_keywords: ["Retrace"],
    base_color: ["Red"],
    entered_battlefield_turn: null,
    ...overrides,
  });
}

function makeCastAction(objectId: number): GameAction {
  return {
    type: "CastSpell",
    data: { object_id: objectId, card_id: 700, targets: [] },
  };
}

/**
 * Sol Ring's real printed mana ability (CR 605.1a): "{T}: Add {C}{C}."
 * `is_mana_ability` is the engine-derived flag. CR 702.170f plot-from-library
 * is appended after the printed abilities, so on Sol Ring it is
 * `ability_index: 1`.
 */
const SOL_RING_ABILITIES: GameObject["abilities"] = [
  {
    kind: "Activated",
    is_mana_ability: true,
    cost: { type: "Tap" },
    description: "{T}: Add {C}{C}.",
    effect: {
      type: "Mana",
      produced: { type: "Colorless", count: { type: "Fixed", value: 2 } },
    },
  },
];

/** A revealed top-of-library Sol Ring with its printed ability intact. */
function makeSolRing(overrides: Partial<GameObject> = {}): GameObject {
  return buildGameObjectWithCoreTypes(["Artifact"], {
    id: 30,
    card_id: 300,
    zone: "Library",
    name: "Sol Ring",
    mana_cost: { type: "Cost", shards: [], generic: 1 },
    keywords: [],
    base_keywords: [],
    color: [],
    base_color: [],
    abilities: SOL_RING_ABILITIES,
    display_visible_to_viewer: true,
    entered_battlefield_turn: null,
    ...overrides,
  });
}

/**
 * Fblthp, Lost on the Range printed statics (jsonl): look at the top card, the
 * top card has plot (cost = its mana cost), and nonland cards may be plotted
 * from the top of the library (CR 702.170f).
 */
const FBLTHP_LOTR_STATICS: GameObject["static_definitions"] = [
  {
    mode: "MayLookAtTopOfLibrary",
    affected: {
      type: "Typed",
      type_filters: [],
      controller: "You",
      properties: []
    },
    modifications: [],
    condition: null,
    affected_zone: null,
    effect_zone: null,
    active_zones: [],
    characteristic_defining: false,
    description: "You may look at the top card of your library any time."
  },
  {
    mode: "TopOfLibraryHasPlot",
    affected: {
      type: "Any"
    },
    modifications: [],
    condition: null,
    affected_zone: null,
    effect_zone: null,
    active_zones: [],
    characteristic_defining: false,
    description: "The top card of your library has plot. The plot cost is equal to its mana cost."
  },
  {
    mode: "TopOfLibraryPlotPermission",
    affected: {
      type: "Typed",
      type_filters: [
        {
          Non: "Land"
        }
      ],
      controller: null,
      properties: []
    },
    modifications: [],
    condition: null,
    affected_zone: null,
    effect_zone: null,
    active_zones: [],
    characteristic_defining: false,
    description: "You may plot nonland cards from the top of your library."
  }
];

/** Plains printed mana ability (jsonl). */
const PLAINS_ABILITIES: GameObject["abilities"] = [
  {
    kind: "Activated",
    effect: {
      type: "Mana",
      produced: {
        type: "Fixed",
        colors: [
          "White"
        ]
      }
    },
    cost: {
      type: "Tap"
    },
    sub_ability: null,
    duration: null,
    target_prompt: null,
    condition: null,
    optional_targeting: false,
    optional: false,
    forward_result: false,
    is_mana_ability: true
  }
];

/** The local player's Fblthp, Lost on the Range with its printed type, cost, Ward and statics. */
function makeFblthpLotr(id: number): GameObject {
  return buildGameObjectWithCoreTypes(["Creature"], {
    id,
    card_id: id,
    zone: "Battlefield",
    name: "Fblthp, Lost on the Range",
    mana_cost: { type: "Cost", shards: ["Blue", "Blue"], generic: 1 },
    card_types: { supertypes: ["Legendary"], core_types: ["Creature"], subtypes: ["Homunculus"] },
    power: 1,
    toughness: 1,
    base_power: 1,
    base_toughness: 1,
    color: ["Blue"],
    base_color: ["Blue"],
    keywords: [{ Ward: { type: "Mana", data: { type: "Cost", shards: [], generic: 2 } } }],
    base_keywords: [{ Ward: { type: "Mana", data: { type: "Cost", shards: [], generic: 2 } } }],
    static_definitions: FBLTHP_LOTR_STATICS,
    entered_battlefield_turn: 0,
  });
}

/** An untapped Plains with its printed mana ability: pays the {1} plot cost. */
function makePlains(id: number): GameObject {
  return buildGameObjectWithCoreTypes(["Land"], {
    id,
    card_id: id,
    zone: "Battlefield",
    name: "Plains",
    mana_cost: { type: "NoCost" },
    card_types: { supertypes: ["Basic"], core_types: ["Land"], subtypes: ["Plains"] },
    color: [],
    base_color: [],
    abilities: PLAINS_ABILITIES,
    entered_battlefield_turn: 0,
  });
}

/** Legal CR 702.170f plot scene for Sol Ring: Fblthp, Lost on the Range plus an untapped Plains for {1}. */
const plotEnablers = () => [makeFblthpLotr(80), makePlains(81)];

function makeState(object: GameObject, battlefieldObjects: GameObject[] = []) {
  return buildGameState({
    active_player: 0,
    priority_player: 0,
    players: buildPlayers([
      { id: 0, graveyard: [object.id] },
      { id: 1 },
    ]),
    objects: buildObjectMap(object, ...battlefieldObjects),
    battlefield: battlefieldObjects.map((o) => o.id),
    exile: [],
    stack: [],
    waiting_for: buildPriorityWaitingFor(),
  });
}

function ActionCloseFocusHarness() {
  const [open, setOpen] = useState(false);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const fallbackRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | SVGElement | null>(null);
  const launcherExists = useGameStore(
    (state) => (state.gameState?.players[0]?.graveyard.length ?? 0) > 0,
  );

  return (
    <>
      {launcherExists && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => {
            returnFocusRef.current = launcherRef.current;
            setOpen(true);
          }}
        >
          Graveyard pile
        </button>
      )}
      <button ref={fallbackRef} type="button">
        Game menu
      </button>
      {open && (
        <ZoneViewer
          zone="graveyard"
          playerId={0}
          returnFocusRef={returnFocusRef}
          onPrepareActionClose={() => {
            returnFocusRef.current = fallbackRef.current;
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

describe("ZoneViewer", () => {
  const dispatch = vi.fn(async () => []);

  beforeEach(() => {
    const object = makeObject();
    const action = makeCastAction(object.id);
    const gameState = makeState(object);
    targetDispatch.mockClear();
    dispatch.mockClear();
    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [String(object.id)]: [action] },
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });
    useUiStore.setState({
      inspectedObjectId: null,
      previewSticky: false,
      pendingAbilityChoice: null,
      debugInteractionMode: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("dispatches an engine-provided graveyard CastSpell action", () => {
    const prepareActionClose = vi.fn();
    render(
      <ZoneViewer
        zone="graveyard"
        playerId={0}
        onClose={vi.fn()}
        onPrepareActionClose={prepareActionClose}
      />,
    );

    // The castable card carries the cyan "playable" affordance instead of a
    // labeled button; clicking the card itself routes through handleCast and
    // auto-dispatches the lone CastSpell action.
    fireEvent.click(screen.getByTestId("card-image"));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: "CastSpell" }),
    );
    expect(prepareActionClose).toHaveBeenCalledTimes(1);
    expect(prepareActionClose.mock.invocationCallOrder[0]).toBeLessThan(
      dispatch.mock.invocationCallOrder[0],
    );
  });

  it("marks a castable card with the cyan actionability ring, not a zone tint", () => {
    render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);

    const card = screen.getByTestId("card-image").closest("button");
    expect(card).not.toBeNull();
    expect(card!.querySelector('[class*="ring-cyan-400"]')).not.toBeNull();
    expect(card!.querySelector('[class*="bg-cyan-600/30"]')).not.toBeNull();
    expect(card!.querySelector('[class*="ring-purple-400"]')).toBeNull();
    expect(card!.querySelector('[class*="bg-purple-600/30"]')).toBeNull();
  });

  it("hands action-close focus to a durable target before an async final-card snapshot", async () => {
    let resolveDispatch!: (events: never[]) => void;
    dispatch.mockImplementationOnce(
      () =>
        new Promise<never[]>((resolve) => {
          resolveDispatch = resolve;
        }),
    );
    render(<ActionCloseFocusHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Graveyard pile" }));
    const dialog = screen.getByRole("dialog", { name: /Graveyard/ });
    await waitFor(() => expect(dialog).toHaveFocus());

    fireEvent.click(screen.getByTestId("card-image"));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const gameMenu = screen.getByRole("button", { name: "Game menu" });
    expect(gameMenu).toHaveFocus();

    const current = useGameStore.getState().gameState!;
    act(() => {
      useGameStore.setState({
        gameState: {
          ...current,
          objects: {},
          players: current.players.map((player) =>
            player.id === 0 ? { ...player, graveyard: [] } : player,
          ),
        },
      });
      resolveDispatch([]);
    });

    expect(
      screen.queryByRole("button", { name: "Graveyard pile" }),
    ).not.toBeInTheDocument();
    expect(gameMenu).toHaveFocus();
    expect(document.body).not.toHaveFocus();
  });

  it("identifies visible zone cards for contextual errors", () => {
    render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);

    expect(screen.getByTestId("card-image").parentElement).toHaveAttribute("data-object-id", "7");
  });

  it("keeps debug card actions inside the zone viewer focus authority", async () => {
    const onClose = vi.fn();
    useUiStore.setState({ debugInteractionMode: true });
    render(<ZoneViewer zone="graveyard" playerId={0} onClose={onClose} />);

    const dialog = screen.getByRole("dialog", { name: /Graveyard/ });
    await waitFor(() => expect(dialog).toHaveFocus());
    const card = within(dialog).getByRole("button", { name: "Flame Jab" });
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      bottom: 340,
      height: 140,
      left: 120,
      right: 220,
      top: 200,
      width: 100,
      x: 120,
      y: 200,
      toJSON: () => ({}),
    });
    fireEvent.click(card);

    const menu = screen.getByRole("menu");
    expect(dialog).not.toContainElement(menu);
    expect(menu).toHaveStyle({ left: "170px", top: "270px" });
    const firstMenuItem = within(menu).getAllByRole("menuitem")[0];
    expect(firstMenuItem).toHaveFocus();

    fireEvent.keyDown(firstMenuItem, { key: "Escape" });

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(card).toHaveFocus());
  });

  it("does not expose an inert visible card as a button", () => {
    useGameStore.setState({ legalActions: [], legalActionsByObject: {} });
    render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Flame Jab" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Flame Jab")).toBeInTheDocument();
  });

  it("resolves graveyard card art via printed_ref oracle_id, not name", () => {
    // Regression: a transformed / DFC / back-face card (e.g. a transformed
    // planeswalker) has a back-face name that isn't a scryfall-data key, so the
    // legacy name-only lookup failed and rendered the oversized broken-image
    // fallback ("huge, no art"). The viewer must use the engine's printed_ref
    // (oracle_id) like every other object-rendering surface.
    const pw = makeObject({
      id: 42,
      name: "Ral, Leyline Prodigy",
      card_types: { supertypes: [], core_types: ["Planeswalker"], subtypes: ["Ral"] },
      transformed: true,
      printed_ref: { oracle_id: "ral-oracle-id", face_name: "Ral, Leyline Prodigy" },
    });
    useGameStore.setState({ gameState: makeState(pw) });

    render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);

    expect(screen.getByTestId("card-image").getAttribute("data-oracle-id")).toBe(
      "ral-oracle-id",
    );
  });

  it("shows only the engine-revealed library cards, omitting unrevealed ones", () => {
    // Rust projects identity visibility per object. Real names alone never make
    // a library card render in the viewer.
    const revealed = makeObject({
      id: 20,
      zone: "Library",
      name: "Llanowar Elves",
      display_visible_to_viewer: true,
      keywords: [],
      base_keywords: [],
    });
    // Real names, but no engine display projection → must be filtered out.
    const unrevealedA = makeObject({ id: 21, zone: "Library", name: "Black Lotus" });
    const unrevealedB = makeObject({ id: 22, zone: "Library", name: "Mox Sapphire" });
    const base = makeState(revealed);
    const gameState = {
      ...base,
      objects: buildObjectMap(revealed, unrevealedA, unrevealedB),
      players: [
        { ...base.players[0], graveyard: [], library: [revealed.id, unrevealedA.id, unrevealedB.id] },
        base.players[1],
      ],
    };

    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [],
      legalActionsByObject: {},
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="library" playerId={0} onClose={vi.fn()} />);

    // Only the one revealed card renders; the unrevealed real-named cards are
    // omitted (no card-backs) — the leak-safe "just the revealed" behavior.
    expect(screen.getAllByTestId("card-image")).toHaveLength(1);
    expect(screen.getByLabelText("Llanowar Elves")).toBeInTheDocument();
    expect(screen.queryByLabelText("Black Lotus")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Mox Sapphire")).not.toBeInTheDocument();
  });

  it.each([0, 1])("dispatches the engine-surfaced play-from-top action for seat %i", (libraryOwner) => {
    // CR 401.5 + CR 118.9: with a TopOfLibraryCastPermission active (Future
    // Sight, Bolas's Citadel, Mystic Forge, …) the engine surfaces a play/cast
    // action on the revealed top. The viewer dispatches it just like a
    // graveyard/exile cast — no library-specific permission inspection.
    const revealed = makeObject({
      id: 30,
      zone: "Library",
      owner: libraryOwner,
      controller: libraryOwner,
      name: "Mystic Sanctuary",
      display_visible_to_viewer: true,
      keywords: [],
      base_keywords: [],
    });
    const unrevealed = makeObject({ id: 31, zone: "Library", name: "Sol Ring" });
    const action = makeCastAction(revealed.id);
    const base = makeState(revealed);
    const gameState = {
      ...base,
      objects: buildObjectMap(revealed, unrevealed),
      players: base.players.map((player) =>
        player.id === libraryOwner
          ? { ...player, graveyard: [], library: [revealed.id, unrevealed.id] }
          : player,
      ),
    };

    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [String(revealed.id)]: [action] },
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="library" playerId={libraryOwner} onClose={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Mystic Sanctuary"));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: "CastSpell" }),
    );
  });

  it("dispatches the engine-surfaced plot activation for a revealed library top (Fblthp, Lost on the Range)", () => {
    // CR 702.170f: Fblthp, Lost on the Range lets its controller plot the top
    // card. The engine surfaces it as an ActivateAbility appended after the
    // card's printed abilities — Sol Ring keeps "{T}: Add {C}{C}" at index 0, so
    // plot is index 1.
    const top = makeSolRing();
    const plot: GameAction = {
      type: "ActivateAbility",
      data: { source_id: top.id, ability_index: 1 },
    };
    const base = makeState(top, plotEnablers());
    const gameState = {
      ...base,
      players: [{ ...base.players[0], graveyard: [], library: [top.id] }, base.players[1]],
    };

    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [plot],
      legalActionsByObject: { [String(top.id)]: [plot] },
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="library" playerId={0} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTitle("Activate from Library: Sol Ring"));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(plot);
  });

  /**
   * 441 — graveyard/exile viewer: the confirm setting routes a lone non-mana
   * `ActivateAbility` with a published `abilities` entry (Unearth / Encore and
   * printed abilities) to the chooser instead of dispatching it. The entry may
   * carry no description. A runtime-granted action with no entry at its index
   * (plot from the library top) keeps auto-dispatching.
   */
  describe("activation confirm setting (441)", () => {
    afterEach(() => {
      usePreferencesStore.setState({ confirmActivations: false });
      useUiStore.setState({ pendingAbilityChoice: null });
    });

    function seedLibraryPlot(confirm: boolean, abilityIndex = 1) {
      // Real Sol Ring: its printed "{T}: Add {C}{C}" stays at index 0; plot is
      // the runtime-granted ability appended at index 1, with no entry in
      // `abilities`.
      const top = makeSolRing();
      const plot: GameAction = {
        type: "ActivateAbility",
        data: { source_id: top.id, ability_index: abilityIndex },
      };
      const base = makeState(top, plotEnablers());
      const gameState = {
        ...base,
        players: [{ ...base.players[0], graveyard: [], library: [top.id] }, base.players[1]],
      };
      useGameStore.setState({
        gameState,
        waitingFor: gameState.waiting_for,
        legalActions: [plot],
        legalActionsByObject: { [String(top.id)]: [plot] },
        spellCosts: {},
        dispatch,
        gameMode: "ai",
      });
      usePreferencesStore.setState({ confirmActivations: confirm });
      return plot;
    }

    it("on: an entry-less runtime-granted plot activation dispatches directly", () => {
      const plot = seedLibraryPlot(true);

      render(<ZoneViewer zone="library" playerId={0} onClose={vi.fn()} />);
      fireEvent.click(screen.getByTitle("Activate from Library: Sol Ring"));

      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledWith(plot);
      expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
    });

    it("off: the same plot activation dispatches", () => {
      const plot = seedLibraryPlot(false);

      render(<ZoneViewer zone="library" playerId={0} onClose={vi.fn()} />);
      fireEvent.click(screen.getByTitle("Activate from Library: Sol Ring"));

      expect(dispatch).toHaveBeenCalledWith(plot);
      expect(useUiStore.getState().pendingAbilityChoice).toBeNull();
    });
  });

  it("offers a graveyard activated ability (Unearth) alongside casts", () => {
    const object = makeObject({ abilities: [] });
    const unearth: GameAction = {
      type: "ActivateAbility",
      data: { source_id: object.id, ability_index: 0 },
    };
    useGameStore.setState({
      legalActions: [unearth],
      legalActionsByObject: { [String(object.id)]: [unearth] },
    });

    render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTitle("Activate from Graveyard: Flame Jab"));

    expect(dispatch).toHaveBeenCalledWith(unearth);
  });

  it("shows the owner's own top under a continuous look (Future Sight) and keeps it castable", () => {
    // Future Sight / Bolas's Citadel / Oracle of Mul Daya grant
    // `can_look_at_top_of_library` — a continuous static that exposes the OWNER's
    // top WITHOUT adding it to revealed_cards/private_look. The modal must still
    // show that top (and the engine-surfaced play action), mirroring the pile.
    const top = makeObject({
      id: 50,
      zone: "Library",
      name: "Future Sight Top",
      display_visible_to_viewer: true,
      keywords: [],
      base_keywords: [],
    });
    const buried = makeObject({ id: 51, zone: "Library", name: "Buried Secret" });
    const action = makeCastAction(top.id);
    const base = makeState(top);
    const gameState = {
      ...base,
      objects: buildObjectMap(top, buried),
      players: [
        {
          ...base.players[0],
          graveyard: [],
          library: [top.id, buried.id],
          can_look_at_top_of_library: true,
        },
        base.players[1],
      ],
    };

    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [String(top.id)]: [action] },
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="library" playerId={0} onClose={vi.fn()} />);

    // Only the looked-at top renders; the buried card (real name, not visible to
    // the viewer) is omitted.
    expect(screen.getAllByTestId("card-image")).toHaveLength(1);
    expect(screen.getByLabelText("Future Sight Top")).toBeInTheDocument();
    expect(screen.queryByLabelText("Buried Secret")).not.toBeInTheDocument();

    // The engine-surfaced play-from-top action stays reachable through the modal.
    fireEvent.click(screen.getByLabelText("Future Sight Top"));
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: "CastSpell" }),
    );
  });

  it("shows an opponent's publicly-revealed library top with no castable affordance, hiding the rest", () => {
    // CR 701.20b: an opponent's library top revealed to all players (their own
    // Oracle of Mul Daya / a public RevealTop) is visible to this viewer via
    // `revealed_cards`, but the viewer has NO play permission — legalActionsByObject
    // is empty and clicking is inert. The rest of the opponent's library is NOT
    // in revealed_cards, so it must not leak even though raw state carries names.
    const revealed = makeObject({
      id: 40,
      owner: 1,
      controller: 1,
      zone: "Library",
      name: "Courser of Kruphix",
      display_visible_to_viewer: true,
      keywords: [],
      base_keywords: [],
    });
    const unrevealed = makeObject({
      id: 41,
      owner: 1,
      controller: 1,
      zone: "Library",
      name: "Lightning Bolt",
    });
    const base = makeState(revealed);
    const gameState = {
      ...base,
      objects: buildObjectMap(revealed, unrevealed),
      players: [
        { ...base.players[0], graveyard: [] },
        { ...base.players[1], graveyard: [], library: [revealed.id, unrevealed.id] },
      ],
    };

    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [],
      legalActionsByObject: {},
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="library" playerId={1} onClose={vi.fn()} />);

    // Only the publicly-revealed card shows; the unrevealed opponent card (real
    // name in raw state) is filtered out — no leak.
    expect(screen.getAllByTestId("card-image")).toHaveLength(1);
    expect(screen.getByLabelText("Courser of Kruphix")).toBeInTheDocument();
    expect(screen.queryByLabelText("Lightning Bolt")).not.toBeInTheDocument();

    // No play permission → clicking the revealed opponent card is inert.
    fireEvent.click(screen.getByLabelText("Courser of Kruphix"));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("dispatches a CastSpell for an opponent-owned exiled card the viewer may play", () => {
    // Hostage Taker / Gonti / Thief of Sanity: the card is owned by the
    // opponent (player 1) and sits in their exile pile, but the engine granted
    // the viewer (player 0) permission to play it — surfaced as a CastSpell in
    // legalActionsByObject. The viewer must honor the engine's authority even
    // though the pile is not the viewer's own. Regression guard for the removed
    // client-side `isMyZone` ownership gate.
    const object = makeObject({
      id: 9,
      owner: 1,
      controller: 1,
      zone: "Exile",
      name: "Gonti, Lord of Luxury",
      keywords: [],
      base_keywords: [],
    });
    const action = makeCastAction(object.id);
    const base = makeState(object);
    const gameState = {
      ...base,
      objects: buildObjectMap(object),
      exile: [object.id],
      players: [
        { ...base.players[0], graveyard: [] },
        { ...base.players[1], graveyard: [] },
      ],
    };

    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [action],
      legalActionsByObject: { [String(object.id)]: [action] },
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="exile" playerId={1} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId("card-image"));

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: "CastSpell" }),
    );
  });

  it("shows an engine-provided time-counter count on a visible exiled card", () => {
    const exiled = makeObject({ zone: "Exile", name: "Rift Bolt" });
    const base = makeState(exiled);
    const gameState = {
      ...base,
      objects: buildObjectMap(exiled),
      players: base.players.map((player) => ({ ...player, graveyard: [] })),
      exile: [exiled.id],
      derived: {
        counter_display: {
          [String(exiled.id)]: { pills: [{ counter: "time", count: 3 }] },
        },
      },
    };
    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [],
      legalActionsByObject: {},
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="exile" playerId={0} onClose={vi.fn()} />);

    expect(screen.getByLabelText("3")).toBeInTheDocument();
  });

  it("does not expose a time-counter badge for a face-down exiled card", () => {
    const hidden = makeObject({
      zone: "Exile",
      name: "Secret Suspend Card",
      face_down: true,
    });
    const base = makeState(hidden);
    const gameState = {
      ...base,
      objects: buildObjectMap(hidden),
      players: base.players.map((player) => ({ ...player, graveyard: [] })),
      exile: [hidden.id],
      derived: {
        counter_display: {
          [String(hidden.id)]: { pills: [{ counter: "time", count: 3 }] },
        },
      },
    };
    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [],
      legalActionsByObject: {},
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="exile" playerId={0} onClose={vi.fn()} />);

    expect(screen.getByLabelText("Face-down card")).toBeInTheDocument();
    expect(screen.queryByLabelText("Secret Suspend Card")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("3")).not.toBeInTheDocument();
  });

  it("renders a time counter without labeling a non-Suspend card as suspended", () => {
    const exiled = makeObject({
      zone: "Exile",
      name: "Timebug",
      keywords: [],
      base_keywords: [],
    });
    const base = makeState(exiled);
    const gameState = {
      ...base,
      objects: buildObjectMap(exiled),
      players: base.players.map((player) => ({ ...player, graveyard: [] })),
      exile: [exiled.id],
      derived: {
        counter_display: {
          [String(exiled.id)]: { pills: [{ counter: "time", count: 2 }] },
        },
      },
    };
    useGameStore.setState({
      gameState,
      waitingFor: gameState.waiting_for,
      legalActions: [],
      legalActionsByObject: {},
      spellCosts: {},
      dispatch,
      gameMode: "ai",
    });

    render(<ZoneViewer zone="exile" playerId={0} onClose={vi.fn()} />);

    expect(screen.getByLabelText("2")).toBeInTheDocument();
    expect(screen.queryByText(/suspend/i)).not.toBeInTheDocument();
  });

  describe("delve from a shared graveyard", () => {
    const delveTap: GameAction = {
      type: "TapForConvoke",
      data: { object_id: 7, mana_type: "Colorless" },
    };

    function seatOneDelving({ withAction }: { withAction: boolean }) {
      const object = makeObject();
      const gameState = buildGameState({
        active_player: 1,
        priority_player: 1,
        players: buildPlayers([{ id: 0, graveyard: [object.id] }, { id: 1 }]),
        objects: buildObjectMap(object),
        battlefield: [],
        exile: [],
        stack: [],
        waiting_for: buildManaPaymentWaitingFor({
          data: { player: 1, convoke_mode: "Delve" },
        }),
        derived: { shared_piles: { library: 0, graveyard: 0 } },
      });
      useGameStore.setState({
        gameState,
        waitingFor: gameState.waiting_for,
        legalActions: withAction ? [delveTap] : [],
        legalActionsByObject: withAction ? { "7": [delveTap] } : {},
        gameMode: "online",
      });
      useMultiplayerStore.setState({ activePlayerId: 1 });
    }

    afterEach(() => {
      useMultiplayerStore.setState({ activePlayerId: null });
    });

    it("offers the engine's delve action to the seat that is not the holder", () => {
      seatOneDelving({ withAction: true });
      render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);

      fireEvent.click(screen.getByTestId("card-image"));

      expect(targetDispatch).toHaveBeenCalledWith(delveTap);
    });

    it("offers nothing for a card the engine reports no delve action for", () => {
      seatOneDelving({ withAction: false });
      render(<ZoneViewer zone="graveyard" playerId={0} onClose={vi.fn()} />);

      expect(screen.getByTestId("card-image")).toBeInTheDocument();
      fireEvent.click(screen.getByTestId("card-image"));

      expect(targetDispatch).not.toHaveBeenCalled();
    });
  });
});
