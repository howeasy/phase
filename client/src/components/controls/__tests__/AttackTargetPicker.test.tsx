import { cleanup, fireEvent, render as renderComponent, screen, within } from "@testing-library/react";
import i18n from "i18next";
import { act, type ComponentProps, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AttackTarget, ObjectId, UnblockedAttackPreview } from "../../../adapter/types.ts";
import polish from "../../../i18n/locales/pl/game.json";
import { AttackTargetPicker } from "../AttackTargetPicker.tsx";
import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { usePreferencesStore } from "../../../stores/preferencesStore.ts";
import {
  buildGameObjectWithCoreTypes,
  buildObjectMap,
  gameObjectFactory,
} from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers, gameStateFactory } from "../../../test/factories/gameStateFactory.ts";
import { seedAttackDraftScenario, setGameStoreForTest } from "../../../test/helpers/gameStoreHelpers.ts";
import { useUiStore } from "../../../stores/uiStore.ts";

const P1: AttackTarget = { type: "Player", data: 1 };
const P2: AttackTarget = { type: "Player", data: 2 };
const TARGETS: AttackTarget[] = [P1, P2];
const ATTACKERS: ObjectId[] = [101, 102, 103];


// Presentation fixtures contain unrestricted creatures. Script every complete
// subset/assignment in their finite offered domain; coupled-card tests below
// supply a smaller explicit declaration set instead.
function render(
  element: ReactElement<ComponentProps<typeof AttackTargetPicker>>,
  payable?: (declaration: readonly (readonly [number, AttackTarget])[]) => boolean,
) {
  const game = useGameStore.getState();
  if (game.waitingFor?.type === "DeclareAttackers") {
    const { selectedAttackers, validTargets, validTargetsByAttacker } = element.props;
    const prompt = gameStateFactory.declareAttackers({
      valid_attacker_ids: selectedAttackers, valid_attack_targets: validTargets,
      valid_attack_targets_by_attacker: validTargetsByAttacker
        ?? Object.fromEntries(selectedAttackers.map((id) => [id, validTargets])),
    }).build().waiting_for;
    if (game.gameState) game.gameState.waiting_for = prompt;
    useGameStore.setState({ waitingFor: prompt });
    let declarations: [ObjectId, AttackTarget][][] = [[]];
    for (const id of selectedAttackers) {
      const targets = validTargetsByAttacker ? validTargetsByAttacker[id] ?? [] : validTargets;
      declarations = declarations.flatMap((declaration) => [declaration,
        ...targets.map((target): [ObjectId, AttackTarget][] => [...declaration, [id, target]])]);
    }
    seedAttackDraftScenario(declarations, payable);
  }
  return renderComponent(element);
}
function makeCreature(id: ObjectId, name: string) {
  return buildGameObjectWithCoreTypes(["Creature"], {
    id,
    name,
    color: ["Red"],
    base_color: ["Red"],
    power: 1,
    toughness: 1,
    base_power: 1,
    base_toughness: 1,
  });
}

function makeState() {
  return buildGameState({
    players: buildPlayers([0, 1, 2]),
    seat_order: [0, 1, 2],
    objects: buildObjectMap(
      makeCreature(101, "Goblin"),
      makeCreature(102, "Goblin"),
      makeCreature(103, "Goblin"),
    ),
  });
}

function makeMixedState() {
  return buildGameState({
    players: buildPlayers([0, 1, 2]),
    seat_order: [0, 1, 2],
    objects: buildObjectMap(
      makeCreature(101, "Goblin"),
      makeCreature(102, "Elf"),
      makeCreature(103, "Dragon"),
    ),
  });
}

async function renderPicker() {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <AttackTargetPicker
      validTargets={TARGETS}
      selectedAttackers={ATTACKERS}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  await act(async () => {});
  return { onConfirm, onCancel };
}

function enterDistribute() {
  fireEvent.click(screen.getByRole("button", { name: "Distribute" }));
}

/** The engine's per-attacker unblocked projection, the same value for each of `ATTACKERS`. */
function previewsFor(preview: UnblockedAttackPreview): Record<string, UnblockedAttackPreview> {
  return Object.fromEntries(ATTACKERS.map((id) => [String(id), preview]));
}

function attackTotals() {
  return within(screen.getByRole("list", { name: "Attack totals" }));
}

describe("AttackTargetPicker", () => {
  beforeEach(() => {
    // Opponents fall back to "Opp N" labels with an empty name map.
    useMultiplayerStore.setState({ activePlayerId: 0, playerNames: new Map() });
    useUiStore.setState(useUiStore.getInitialState());
    useGameStore.setState({ gameState: makeState(), gameMode: "local", pendingUndoId: null,
      waitingFor: gameStateFactory.declareAttackers().build().waiting_for });
    usePreferencesStore.setState({ showOwnerPrintings: true });
  });

  afterEach(() => {
    cleanup();
    useGameStore.getState().reset();
    useMultiplayerStore.setState({ isSpectator: false });
    usePreferencesStore.setState(usePreferencesStore.getInitialState());
  });

  it("keeps Attack All mode working (one click sends every attacker to a target)", async () => {
    const { onConfirm } = await renderPicker();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Attack Opp 2 \(Player — 20 life\) with 3 creatures/ })); });
    expect(onConfirm).toHaveBeenCalledWith([
      [101, P1],
      [102, P1],
      [103, P1],
    ]);
  });

  it("keeps board-drag defender choices when the player confirms in the picker", async () => {
    const onConfirm = vi.fn();
    render(<AttackTargetPicker validTargets={TARGETS} selectedAttackers={ATTACKERS}
      initialAssignments={new Map([[101, P2], [102, P1], [103, P2]])}
      onConfirm={onConfirm} onCancel={vi.fn()} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));
    expect(onConfirm).toHaveBeenCalledWith([[101, P2], [102, P1], [103, P2]]);
  });

  it.each(["click", "drag"] as const)("assigns a specific attacker by %s without changing its identical stack mates", async (interaction) => {
    const creatures = ATTACKERS.map((id) =>
      gameObjectFactory.creature(1, 1).withId(id).named("Goblin").onBattlefield().build(),
    );
    const gameState = gameStateFactory.withPlayers(0, 1, 2).withObjects(...creatures)
      .declareAttackers({ valid_attacker_ids: ATTACKERS, valid_attack_targets: TARGETS }).build();
    setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
    useMultiplayerStore.setState({ isSpectator: false });
    const onConfirm = vi.fn();
    render(
      <AttackTargetPicker validTargets={TARGETS} selectedAttackers={ATTACKERS}
        initialAssignments={new Map(ATTACKERS.map((id) => [id, P1] as const))}
        onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    await act(async () => {});

    const chip = screen.getByRole("button", { name: "Goblin #103" });
    const target = screen.getByRole("button", { name: "Opp 3 (Player — 20 life)" });
    if (interaction === "click") {
      fireEvent.click(chip);
      await act(async () => { fireEvent.click(target); });
    } else {
      const hitTest = vi.spyOn(document, "elementFromPoint").mockReturnValue(target);
      const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 200 };
      try {
        fireEvent.pointerDown(chip, pointer);
        fireEvent.pointerMove(window, { ...pointer, clientX: 200, clientY: 100 });
        await act(async () => { fireEvent.pointerUp(window, { ...pointer, clientX: 200, clientY: 100 }); });
        fireEvent.click(chip);
      } finally {
        hitTest.mockRestore();
      }
    }
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([[101, P1], [102, P1], [103, P2]]);
  });

  it("offers only the selected chip's engine-provided defenders on the click path", async () => {
    const creatures = [101, 103].map((id) =>
      gameObjectFactory.creature(1, 1).withId(id).named("Goblin").onBattlefield().build(),
    );
    const byAttacker = { "101": TARGETS, "103": [P2] };
    const gameState = gameStateFactory.withPlayers(0, 1, 2).withObjects(...creatures)
      .declareAttackers({ valid_attacker_ids: [101, 103], valid_attack_targets_by_attacker: byAttacker }).build();
    setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
    useMultiplayerStore.setState({ isSpectator: false });
    const onConfirm = vi.fn();
    render(
      <AttackTargetPicker validTargets={TARGETS} validTargetsByAttacker={byAttacker}
        selectedAttackers={[101, 103]} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    await act(async () => {});
    enterDistribute();

    fireEvent.click(screen.getByRole("button", { name: "Goblin #103" }));
    const otherDefender = screen.getByRole("button", { name: "Opp 2 (Player — 20 life)" });
    expect(otherDefender).toBeDisabled();
    fireEvent.click(otherDefender);
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Opp 3 (Player — 20 life)" })); });
    fireEvent.click(screen.getByRole("button", { name: "Goblin #101" }));
    expect(otherDefender).toBeEnabled();
    await act(async () => { fireEvent.click(otherDefender); });
    fireEvent.click(screen.getByRole("button", { name: /Declare 2 Attackers/ }));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([[101, P1], [103, P2]]);
  });

  it.each(["spectator", "prompt"] as const)("does not select an aim chip for a blocked %s", (blocked) => {
    const creature = gameObjectFactory.creature(1, 1).withId(103).named("Goblin").onBattlefield().build();
    const factory = gameStateFactory.withPlayers(0, 1, 2).withObjects(creature);
    const gameState = (blocked === "prompt"
      ? factory.priority()
      : factory.declareAttackers({ valid_attacker_ids: [103], valid_attack_targets: TARGETS })).build();
    setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
    useMultiplayerStore.setState({ isSpectator: blocked === "spectator" });
    const onConfirm = vi.fn();
    render(
      <AttackTargetPicker validTargets={TARGETS} selectedAttackers={[103]}
        initialAssignments={new Map([[103, P1]])} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    const chip = screen.getByRole("button", { name: "Goblin #103" });
    fireEvent.click(chip);

    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Opp 3 (Player — 20 life)" })).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("updates player names after mount while preserving the live life total", () => {
    const planeswalker = buildGameObjectWithCoreTypes(["Planeswalker"], {
      id: 201,
      name: "Jace",
      card_types: { supertypes: [], core_types: ["Planeswalker"], subtypes: [] },
    });
    const battle = buildGameObjectWithCoreTypes(["Battle"], {
      id: 202,
      name: "Jace",
      card_types: { supertypes: [], core_types: ["Battle"], subtypes: [] },
    });
    const state = makeState();
    state.objects = { ...state.objects, 201: planeswalker, 202: battle };
    state.players = state.players.map((player) =>
      player.id === 1 ? { ...player, life: 37 } : player,
    );
    useGameStore.setState({ gameState: state });
    render(
      <AttackTargetPicker
        validTargets={[P1, { type: "Planeswalker", data: 201 }, { type: "Battle", data: 202 }]}
        selectedAttackers={ATTACKERS}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: /Opp 2 \(Player — 37 life\)/ })).toBeInTheDocument();
    act(() => {
      useMultiplayerStore.setState({ activePlayerId: 0, playerNames: new Map([[1, "Jace"]]) });
    });
    expect(screen.getByRole("button", { name: /Jace \(Player — 37 life\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Jace \(Planeswalker\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Jace \(Battle\)/ })).toBeInTheDocument();

    act(() => {
      useGameStore.setState({
        gameState: { ...state, players: state.players.map((player) => player.id === 1 ? { ...player, life: 12 } : player) },
      });
    });
    expect(screen.getByRole("button", { name: /Jace \(Player — 12 life\)/ })).toBeInTheDocument();
  });

  it("disables Confirm until Unassigned is empty, then even-splits across targets", async () => {
    const { onConfirm } = await renderPicker();
    enterDistribute();

    // Everything starts Unassigned → Confirm is gated.
    const gated = screen.getByRole("button", { name: /Assign 3 more/ });
    expect(gated).toBeDisabled();

    // Even split of 3 across 2 targets → 2 to the first, 1 to the second.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Even Split All" })); });

    const confirm = screen.getByRole("button", { name: /Declare 3 Attackers/ });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith([
      [101, P1],
      [102, P1],
      [103, P2],
    ]);
  });

  it("even-splits all attackers globally instead of front-loading each singleton stack", async () => {
    useGameStore.setState({ gameState: makeMixedState() });
    const { onConfirm } = await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Even Split All" })); });
    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));

    expect(onConfirm).toHaveBeenCalledWith([
      [101, P1],
      [102, P1],
      [103, P2],
    ]);
  });

  it("renders ∞ for an unbounded-pile attacker stack while a non-pile stack keeps ×N (CR 732.2a)", () => {
    // Two same-size, distinct-name groups; only pile membership differs, so the
    // badge (∞ vs ×2) is decided solely by derived.unbounded_pile. Dropping the
    // combat.ts thread OR the StackLabel ternary regresses ∞ → ×2 and this fails.
    // Reachable: an ∞-pile member that untaps on a later turn can be declared an
    // attacker (the pile is a persistent object-id snapshot, not a live tapped filter).
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([0, 1, 2]),
        seat_order: [0, 1, 2],
        objects: buildObjectMap(
          makeCreature(101, "Goblin"),
          makeCreature(102, "Goblin"),
          makeCreature(201, "Elf"),
          makeCreature(202, "Elf"),
        ),
        derived: { unbounded_pile: [101, 102] },
      }),
    });
    render(
      <AttackTargetPicker
        validTargets={TARGETS}
        selectedAttackers={[101, 102, 201, 202]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    enterDistribute();

    // Pile stack (Goblin) reads ∞; non-pile stack (Elf) of the same count keeps ×2.
    expect(screen.getAllByText("∞").length).toBeGreaterThan(0);
    expect(screen.getAllByText("×2").length).toBeGreaterThan(0);
  });

  it("renders counter chips from the engine projection, never the raw counters map (CR 122.1)", () => {
    // The raw map and the projection DISAGREE on every axis: a differing count, a row the map
    // does not carry at all, and a map entry the projection dropped. Only a StackLabel reading
    // `derived.counter_display` can satisfy all three, so any reintroduced `obj.counters` read
    // (or a join back to it) fails here.
    const goblin = makeCreature(101, "Goblin");
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([0, 1, 2]),
        seat_order: [0, 1, 2],
        objects: buildObjectMap({ ...goblin, counters: { charge: 99, stun: 2 } }),
        derived: {
          counter_display: {
            "101": {
              // Row order is the engine's, not this file's: `counter_display_views` runs the
              // `Unbounded` pass first, then the `Finite` one through a `BTreeMap`, so
              // `Unbounded` rows lead and each class is ordered by `CounterType`'s DECLARATION
              // `Ord` — where `Lore` precedes `Generic(_)`. No assertion below depends on it
              // (order is pinned engine-side), but a fixture in a different order than the
              // engine can ever emit is a false picture of the frame this site receives.
              pills: [
                // CR 122.1: a zero-count UNBOUNDED row IS a shape the engine emits — the
                // unbounded pass publishes its live count with no zero filter, so this is the
                // `0 → 1` case. It must still render (as ∞), which is what fails if this site
                // ever reintroduces a `count > 0` filter over the projected rows.
                { counter: "quest", count: 0, magnitude: "Unbounded" },
                // CR 122.1: engine-supplied row with NO entry in the raw map, so it is
                // unreachable by any client-side derivation from `obj.counters`. Count is
                // nonzero on purpose: the FINITE pass of `counter_display_views` runs
                // `positive_counter_entries`, so a zero-count Finite row is a shape the engine
                // provably never emits.
                { counter: "lore", count: 3 },
                { counter: "charge", count: 4 },
              ],
            },
          },
        },
      }),
    });
    render(
      <AttackTargetPicker
        validTargets={TARGETS}
        selectedAttackers={[101]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    enterDistribute();

    // Projection count wins over the raw map's disagreeing count.
    expect(screen.getAllByText("charge x4").length).toBeGreaterThan(0);
    expect(screen.queryAllByText("charge x99")).toHaveLength(0);
    // Projection-only row renders even though the raw map has no such key.
    expect(screen.getAllByText("lore x3").length).toBeGreaterThan(0);
    // Zero-count unbounded row survives to the screen as ∞ — a `count > 0` filter deletes it.
    expect(screen.getAllByText("quest ∞").length).toBeGreaterThan(0);
    // Raw-map-only entry the projection dropped must NOT render.
    expect(screen.queryAllByText("stun x2")).toHaveLength(0);
  });

  it("visibly distinguishes two same-named stacks that differ only in counter magnitude (CR 732.2a)", () => {
    // The MED regression: `groupKey` splits these two attackers because their engine counter
    // rows differ, but with a raw-map-fed StackLabel both stacks render an IDENTICAL name and
    // an IDENTICAL `charge x1` chip — a split with no visible cause. The counters maps are
    // byte-identical, so the ONLY channel that can tell them apart is the projection's
    // `magnitude`.
    const a = makeCreature(101, "Goblin");
    const b = makeCreature(102, "Goblin");
    useGameStore.setState({
      gameState: buildGameState({
        players: buildPlayers([0, 1, 2]),
        seat_order: [0, 1, 2],
        objects: buildObjectMap(
          { ...a, counters: { charge: 1 } },
          { ...b, counters: { charge: 1 } },
        ),
        derived: {
          counter_display: {
            "101": { pills: [{ counter: "charge", count: 1, magnitude: "Unbounded" }] },
            "102": { pills: [{ counter: "charge", count: 1 }] },
          },
        },
      }),
    });
    render(
      <AttackTargetPicker
        validTargets={TARGETS}
        selectedAttackers={[101, 102]}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    enterDistribute();

    // Two separate stacks, each rendering its own chip, and the two chips DIFFER.
    expect(screen.getAllByText("charge ∞").length).toBeGreaterThan(0);
    expect(screen.getAllByText("charge x1").length).toBeGreaterThan(0);
  });

  it("steppers claim the lowest-id unassigned member deterministically", async () => {
    const { onConfirm } = await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 3/ })); });

    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));
    expect(onConfirm).toHaveBeenCalledWith([
      [101, P1],
      [102, P1],
      [103, P2],
    ]);
  });

  it("shows a compact life projection and lethal state for each assigned opponent", async () => {
    const state = makeState();
    state.players = state.players.map((player) =>
      player.id === 1 ? { ...player, life: 2 } : player,
    );
    useGameStore.setState({
      gameState: {
        ...state,
        derived: { unblocked_attack_previews: previewsFor({ damage: 1, life_loss: 1 }) },
      },
    });
    await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });
    expect(screen.getAllByText("Opp 2 (Player — 2 → 1)").length).toBeGreaterThan(0);

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });
    expect(screen.getAllByText("Opp 2 (Player — 2 → 0 · Lethal)").length).toBeGreaterThan(0);
  });

  it("shows the engine's unbounded life as ∞ with no projection or lethal state", async () => {
    const state = makeState();
    state.players = state.players.map((player) =>
      player.id === 1 ? { ...player, life: 2 } : player,
    );
    useGameStore.setState({
      gameState: {
        ...state,
        derived: {
          life_magnitude: { 1: "Unbounded" },
          unblocked_attack_previews: previewsFor({ damage: 1, life_loss: 1 }),
        },
      },
    });
    await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });

    expect(screen.getAllByText("Opp 2 (Player — ∞ life)").length).toBeGreaterThan(0);
    // The totals still show without a life projection.
    expect(attackTotals().getByText("2 attackers · 2 damage")).toBeInTheDocument();
    expect(screen.queryAllByText(/Lethal/)).toHaveLength(0);
    expect(screen.getAllByText("Opp 3 (Player — 20 life)").length).toBeGreaterThan(0);
  });

  it("totals each target's assigned attackers and engine-projected damage", async () => {
    const state = makeState();
    useGameStore.setState({
      gameState: {
        ...state,
        derived: { unblocked_attack_previews: previewsFor({ damage: 3, life_loss: 3 }) },
      },
    });
    await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });

    const totals = attackTotals().getAllByRole("listitem");
    expect(totals).toHaveLength(2);
    expect(within(totals[0]).getByText("Opp 2 (Player — 20 → 14)")).toBeInTheDocument();
    expect(within(totals[0]).getByText("2 attackers · 6 damage")).toBeInTheDocument();
    expect(within(totals[1]).getByText("Opp 3 (Player — 20 life)")).toBeInTheDocument();
    expect(within(totals[1]).getByText("0 attackers · 0 damage")).toBeInTheDocument();
  });

  it("projects life from the engine's life loss, not from damage or power (CR 120.3b)", async () => {
    // Infect-shaped preview: the attacker deals damage but causes no life loss.
    const state = makeState();
    state.players = state.players.map((player) =>
      player.id === 1 ? { ...player, life: 2 } : player,
    );
    useGameStore.setState({
      gameState: {
        ...state,
        derived: { unblocked_attack_previews: previewsFor({ damage: 1, life_loss: 0 }) },
      },
    });
    await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });

    // Reach guard: the attacker is counted toward Opp 2 with its damage.
    expect(attackTotals().getByText("1 attacker · 1 damage")).toBeInTheDocument();
    expect(attackTotals().getByText("Opp 2 (Player — 2 life)")).toBeInTheDocument();
    expect(screen.queryAllByText(/→/)).toHaveLength(0);
  });

  it("totals planeswalker targets without a life projection", async () => {
    const planeswalker = buildGameObjectWithCoreTypes(["Planeswalker"], {
      id: 201,
      name: "Jace Beleren",
      controller: 1,
      owner: 1,
      card_types: { supertypes: [], core_types: ["Planeswalker"], subtypes: [] },
    });
    const state = makeState();
    useGameStore.setState({
      gameState: {
        ...state,
        objects: { ...state.objects, 201: planeswalker },
        derived: { unblocked_attack_previews: previewsFor({ damage: 3, life_loss: 3 }) },
      },
    });
    render(
      <AttackTargetPicker
        validTargets={[P1, { type: "Planeswalker", data: 201 }]}
        selectedAttackers={ATTACKERS}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await act(async () => {});
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Jace Beleren/ })); });

    const jace = attackTotals().getByText("Jace Beleren (Planeswalker)").closest("li");
    expect(jace).not.toBeNull();
    expect(within(jace as HTMLElement).getByText("1 attacker · 3 damage")).toBeInTheDocument();
    // The player's projection is untouched by an attack on its planeswalker.
    expect(attackTotals().getByText("Opp 2 (Player — 20 life)")).toBeInTheDocument();
  });

  it("keeps the desktop column header unprojected and moves the projection to the totals", async () => {
    const state = makeState();
    state.players = state.players.map((player) =>
      player.id === 1 ? { ...player, life: 2 } : player,
    );
    useGameStore.setState({
      gameState: {
        ...state,
        derived: { unblocked_attack_previews: previewsFor({ damage: 1, life_loss: 1 }) },
      },
    });
    await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 2/ })); });

    const header = screen.getByRole("columnheader", { name: /Opp 2/ });
    expect(within(header).getByText("Opp 2 (Player — 2 life)")).toBeInTheDocument();
    expect(attackTotals().getByText("Opp 2 (Player — 2 → 1)")).toBeInTheDocument();
  });

  it("'-1' releases the highest-id member back to Unassigned", async () => {
    const { onConfirm } = await renderPicker();
    enterDistribute();

    // Send the whole stack to Opp 2, then pull one back and place it on Opp 3.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Send all to Opp 2/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Remove one from Opp 2/ })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 3/ })); });

    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));
    expect(onConfirm).toHaveBeenCalledWith([
      [101, P1],
      [102, P1],
      [103, P2],
    ]);
  });

  it("'send all to target' assigns the whole stack at once", async () => {
    const { onConfirm } = await renderPicker();
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Send all to Opp 2/ })); });
    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));

    expect(onConfirm).toHaveBeenCalledWith([
      [101, P1],
      [102, P1],
      [103, P1],
    ]);
  });

  it.each(["click", "count"] as const)("retains a taxed distributed batch as a paid %s proposal and confirms it", async (path) => {
    // Propaganda: "Creatures can't attack you unless their controller pays {2}
    // for each creature they control that's attacking you." Opp 2 controls it;
    // Opp 3 is untaxed. The exact mixed batch is legal but payable, so it must
    // stay a proposal the authority revalidates — never a silent free placement.
    const byAttacker = { "101": TARGETS, "102": TARGETS };
    const onConfirm = vi.fn();
    render(
      <AttackTargetPicker validTargets={TARGETS} validTargetsByAttacker={byAttacker}
        selectedAttackers={[101, 102]} onConfirm={onConfirm} onCancel={vi.fn()} />,
      (declaration) => declaration.some(([, target]) => target.type === "Player" && target.data === P1.data),
    );
    await act(async () => {});
    enterDistribute();

    if (path === "click") {
      fireEvent.click(screen.getByRole("button", { name: "Goblin #101" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Opp 2 (Player — 20 life)" })); });
      fireEvent.click(screen.getByRole("button", { name: "Goblin #102" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Opp 3 (Player — 20 life)" })); });
    } else {
      const toPropaganda = screen.getByRole("button", { name: /Assign one to Opp 2/ });
      expect(toPropaganda).toBeEnabled();
      await act(async () => { fireEvent.click(toPropaganda); });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Assign one to Opp 3/ })); });
    }

    const confirm = screen.getByRole("button", { name: "Declare 2 Attackers" });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([[101, P1], [102, P2]]);
  });

  it("regroups live printing rows without losing per-object assignments on unchanged state", async () => {
    const state = makeState();
    for (const id of ATTACKERS) {
      state.objects[id].printing = { set_code: "own", collector_number: id === 103 ? "2" : "1" };
      state.objects[id].printed_ref = { oracle_id: "oracle-a", face_name: state.objects[id].name };
    }
    useGameStore.setState({ gameState: state });
    const { onConfirm } = await renderPicker();
    enterDistribute();
    expect(document.querySelectorAll("tbody > tr")).toHaveLength(2);
    // First A member (101) goes to P1; B (103) goes to P2 before regrouping.
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /Assign one to Opp 2/ })[0]); });
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /Assign one to Opp 3/ })[1]); });
    act(() => usePreferencesStore.getState().setShowOwnerPrintings(false));
    expect(document.querySelectorAll("tbody > tr")).toHaveLength(1);
    expect(screen.getAllByText("×3")).toHaveLength(2);
    act(() => usePreferencesStore.getState().setShowOwnerPrintings(true));
    expect(document.querySelectorAll("tbody > tr")).toHaveLength(2);
    expect(screen.getAllByText("×2")).toHaveLength(2);
    // The remaining A member (102) goes to P2; all three original IDs must survive.
    await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: /Assign one to Opp 3/ })[0]); });
    fireEvent.click(screen.getByRole("button", { name: /Declare 3 Attackers/ }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([[101, P1], [102, P2], [103, P2]]);
    expect(useGameStore.getState().gameState).toBe(state);
  });
});

// Engine-authoritative per-attacker legal targets (CR 508.1a–d): the picker is
// pure presentation over the `valid_attack_targets_by_attacker` map — it offers
// only engine-provided legal targets and does NO client-side legality. `P1` =
// player id 1 (labeled "Opp 2"); `P2` = player id 2 (labeled "Opp 3").
describe("AttackTargetPicker — per-attacker legal targets", () => {
  async function renderWithMap(
    selected: ObjectId[],
    byAttacker: Record<string, AttackTarget[]>,
    aggregate: AttackTarget[] = TARGETS,
  ) {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <AttackTargetPicker
        validTargets={aggregate}
        validTargetsByAttacker={byAttacker}
        selectedAttackers={selected}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    await act(async () => {});
    return { onConfirm, onCancel };
  }

  beforeEach(() => {
    useMultiplayerStore.setState({ activePlayerId: 0, playerNames: new Map() });
    useUiStore.setState(useUiStore.getInitialState());
    useGameStore.setState({ gameState: makeState(), gameMode: "local", pendingUndoId: null,
      waitingFor: gameStateFactory.declareAttackers().build().waiting_for });
  });

  afterEach(() => cleanup());

  it("Attack All offers only targets EVERY selected attacker can legally attack (intersection)", async () => {
    // 101 may attack both players; 102 only Opp 2 (player 1). The intersection
    // is {Opp 2}, so Opp 3 must NOT be offered as an attack-all target.
    const { onConfirm } = await renderWithMap([101, 102], { "101": [P1, P2], "102": [P1] });

    const common = screen.getByRole("button", { name: /Attack Opp 2 \(Player — 20 life\) with 2 creatures/ });
    expect(common).toBeInTheDocument();
    // Discriminating: aggregate exposes Opp 3, but it is illegal for 102, so the
    // intersection hides it. Reverting to aggregate would render this button.
    expect(screen.queryByRole("button", { name: /Attack Opp 3 \(Player — 20 life\) with 2 creatures/ })).toBeNull();

    await act(async () => { fireEvent.click(common); });
    expect(onConfirm).toHaveBeenCalledWith([[101, P1], [102, P1]]);
  });

  it("Attack All shows the no-common-target hint when the selected attackers share no target", async () => {
    // Disjoint legal sets → empty intersection.
    await renderWithMap([101, 102], { "101": [P1], "102": [P2] });
    expect(screen.getByText("No shared target — switch to Distribute to aim each attacker.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Attack Opp 2 .* with 2 creatures/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Attack Opp 3 .* with 2 creatures/ })).toBeNull();
  });

  it("distribute: an attacker's illegal target column exposes no stepper (splits incompatible same-name stacks)", async () => {
    // Three Goblins. 101/102 may attack both; 103 only Opp 2 (player 1). 103's
    // differing legal set must split it into its own stack, and Opp 3's stepper
    // must appear only for the {101,102} stack — never for 103.
    await renderWithMap([101, 102, 103], { "101": [P1, P2], "102": [P1, P2], "103": [P1] });
    enterDistribute();

    // Opp 2 (P1) is legal for both stacks → two steppers (desktop matrix only;
    // the mobile accordion is collapsed). Opp 3 (P2) is legal only for the
    // {101,102} stack → exactly one stepper. Reverting the split / per-bucket
    // enforcement would render two Opp 3 steppers over the aggregate.
    expect(screen.getAllByRole("button", { name: /Assign one to Opp 2/ }).length).toBe(2);
    expect(screen.getAllByRole("button", { name: /Assign one to Opp 3/ }).length).toBe(1);
  });

  it("distribute: even-split respects each attacker's own bucket, never assigning an illegal target", async () => {
    // 101 may attack both; 102 only Opp 3 (player 2). A global even split would
    // put 101→Opp 2 and 102→Opp 2, but Opp 2 is illegal for 102 — per-bucket
    // splitting must instead land 102 on its only legal target (Opp 3).
    const { onConfirm } = await renderWithMap([101, 102], { "101": [P1, P2], "102": [P2] });
    enterDistribute();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Even Split All" })); });
    const confirm = screen.getByRole("button", { name: /Declare 2 Attackers/ });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);

    expect(onConfirm).toHaveBeenCalledWith([[101, P1], [102, P2]]);
  });

  it("legacy payload (no per-attacker map) falls back to the aggregate for every attacker", () => {
    // With no map the picker treats the aggregate list as each attacker's legal
    // set — both targets remain offered in Attack All.
    const onConfirm = vi.fn();
    render(
      <AttackTargetPicker
        validTargets={TARGETS}
        selectedAttackers={[101, 102]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Attack Opp 2 \(Player — 20 life\) with 2 creatures/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Attack Opp 3 \(Player — 20 life\) with 2 creatures/ })).toBeInTheDocument();
  });
});

describe("AttackTargetPicker — Polish target totals", () => {
  it("resolves every Polish plural form without falling back to English", () => {
    // i18next resolves Polish counts to `_one` (1), `_few` (2–4) and `_many` (0, 5+); a missing
    // form falls back to `fallbackLng: "en"`, not to `_other`.
    i18n.addResourceBundle("pl", "game", polish, true, true);
    const t = i18n.getFixedT("pl", "game");
    const total = (count: number) => t("attackTargetPicker.targetTotal", { count, damage: 3 });

    expect([0, 1, 2, 5].map(total)).toEqual([
      "0 atakujących · obrażenia: 3",
      "1 atakujący · obrażenia: 3",
      "2 atakujących · obrażenia: 3",
      "5 atakujących · obrażenia: 3",
    ]);
  });
});

describe("AttackTargetPicker — joint engine draft admission", () => {
  afterEach(cleanup);
  it.each(["all", "all-here"] as const)("does not place or submit the Wanderer's illegal %s batch", async (path) => {
    useUiStore.setState(useUiStore.getInitialState());
    useMultiplayerStore.setState({ isSpectator: false, activePlayerId: 0, playerNames: new Map() });
    const target: AttackTarget = { type: "Planeswalker", data: 201 };
    const creatures = [101, 102].map((id) => gameObjectFactory.creature(2, 2)
      .withId(id).named("Grizzly Bears").onBattlefield().build());
    const wanderer = buildGameObjectWithCoreTypes(["Planeswalker"], {
      id: 201, name: "The Eternal Wanderer", controller: 1, owner: 1,
    });
    const gameState = gameStateFactory.withPlayers(0, 1, 2).withObjects(...creatures, wanderer)
      .declareAttackers({ valid_attacker_ids: [101, 102], valid_attack_targets: [P1, target],
        valid_attack_targets_by_attacker: { 101: [P1, target], 102: [P1, target] } }).build();
    setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
    // The Eternal Wanderer: "No more than one creature can attack The
    // Eternal Wanderer each combat." CR 508.1c: individual pairs don't compose.
    seedAttackDraftScenario([
      [], [[101, P1]], [[102, P1]], [[101, target]], [[102, target]],
      [[101, P1], [102, P1]], [[101, target], [102, P1]], [[101, P1], [102, target]],
    ]);
    const onConfirm = vi.fn();
    await act(async () => { renderComponent(<AttackTargetPicker
      validTargets={[P1, target]} validTargetsByAttacker={{ 101: [P1, target], 102: [P1, target] }}
      selectedAttackers={[101, 102]} initialAssignments={new Map([[101, P1], [102, P1]])}
      onConfirm={onConfirm} onCancel={vi.fn()} />); });
    if (path === "all") {
      fireEvent.click(screen.getByRole("button", { name: "Attack All" }));
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Attack The Eternal Wanderer/ })); });
      fireEvent.click(screen.getByRole("button", { name: "Distribute" }));
    } else {
      const header = screen.getByRole("columnheader", { name: /The Eternal Wanderer/ });
      await act(async () => { fireEvent.click(within(header).getByRole("button", { name: "All Here" })); });
    }
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Declare 2 Attackers/ }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([[101, P1], [102, P1]]);
  });

  it.each(["bucket", "board"] as const)("does not advertise an occupied Eternal Wanderer as a legal chip drag onto its %s", async (surface) => {
    useUiStore.setState(useUiStore.getInitialState());
    useMultiplayerStore.setState({ isSpectator: false, activePlayerId: 0, playerNames: new Map() });
    const target: AttackTarget = { type: "Planeswalker", data: 201 };
    const creatures = [101, 102].map((id) => gameObjectFactory.creature(2, 2)
      .withId(id).named("Grizzly Bears").onBattlefield().build());
    const wanderer = gameObjectFactory.planeswalker(5).legendary().withId(201)
      .named("The Eternal Wanderer").ownedBy(1).onBattlefield().build();
    const gameState = gameStateFactory.withPlayers(0, 1).withObjects(...creatures, wanderer)
      .declareAttackers({ valid_attacker_ids: [101, 102], valid_attack_targets: [P1, target],
        valid_attack_targets_by_attacker: { 101: [P1, target], 102: [P1, target] } }).build();
    setGameStoreForTest({ gameState, gameMode: "local", pendingUndoId: null });
    // The Eternal Wanderer: "No more than one creature can attack The Eternal
    // Wanderer each combat." CR 508.1c: retaining Bear 101's pin excludes this
    // destination for Bear 102, even though both individual offers include it.
    const { previewInteraction } = seedAttackDraftScenario([
      [], [[101, P1]], [[102, P1]], [[101, target]], [[102, target]],
      [[101, P1], [102, P1]], [[101, target], [102, P1]], [[101, P1], [102, target]],
    ]);
    const onConfirm = vi.fn();
    await act(async () => { renderComponent(<AttackTargetPicker
      validTargets={[P1, target]} validTargetsByAttacker={{ 101: [P1, target], 102: [P1, target] }}
      selectedAttackers={[101, 102]} initialAssignments={new Map([[101, target]])}
      onConfirm={onConfirm} onCancel={vi.fn()} />); });
    const board = renderComponent(<div data-object-id={201}>The Eternal Wanderer</div>);
    const occupied = surface === "bucket"
      ? screen.getByRole("button", { name: "The Eternal Wanderer (Planeswalker)" })
      : board.container.firstElementChild!;
    const player = screen.getByRole("button", { name: "Opp 2 (Player — 20 life)" });
    const chip = screen.getByRole("button", { name: "Grizzly Bears #102" });
    const hitTest = vi.spyOn(document, "elementFromPoint").mockReturnValue(player);
    const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 200 };
    previewInteraction.mockClear();
    try {
      fireEvent.pointerDown(chip, pointer);
      fireEvent.pointerMove(window, { ...pointer, clientX: 200, clientY: 100 });
      // Positive reach guard: this same chip has a proved free destination.
      expect(document.querySelector("[data-aim-drag-arrow] line")).toHaveAttribute("stroke", "#a3e635");
      hitTest.mockReturnValue(occupied);
      fireEvent.pointerMove(window, { ...pointer, clientX: 250, clientY: 100 });
      expect(document.querySelector("[data-aim-drag-arrow] line")).toHaveAttribute("stroke", "#94a3b8");
      expect(document.querySelector("[data-aim-drag-arrow] line")).toHaveAttribute("stroke-dasharray", "6 5");
      await act(async () => {
        fireEvent.pointerUp(window, { ...pointer, clientX: 250, clientY: 100 });
      });
      expect(previewInteraction).not.toHaveBeenCalled();
      expect(onConfirm).not.toHaveBeenCalled();

      hitTest.mockReturnValue(player);
      fireEvent.pointerDown(chip, pointer);
      fireEvent.pointerMove(window, { ...pointer, clientX: 200, clientY: 100 });
      await act(async () => {
        fireEvent.pointerUp(window, { ...pointer, clientX: 200, clientY: 100 });
      });
      fireEvent.click(screen.getByRole("button", { name: "Declare 2 Attackers" }));
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith([[101, target], [102, P1]]);
    } finally {
      hitTest.mockRestore();
    }
  });
});
