import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useGameStore } from "../../../stores/gameStore.ts";
import { useMultiplayerStore } from "../../../stores/multiplayerStore.ts";
import { useUiStore } from "../../../stores/uiStore.ts";
import { buildGameObject, buildObjectMap } from "../../../test/factories/gameObjectFactory.ts";
import { buildGameState, buildPlayers, buildTargetSelectionProgress, buildTargetSelectionWaitingFor } from "../../../test/factories/gameStateFactory.ts";
import { GraveyardPile } from "../GraveyardPile.tsx";
import { ExilePile } from "../ExilePile.tsx";
import { ZoneViewer } from "../ZoneViewer.tsx";

vi.mock("../../../hooks/useCardImage.ts", () => ({ useCardImage: () => ({ src: null, isLoading: false }) }));
vi.mock("../../card/CardImage.tsx", () => ({ CardImage: ({ cardName }: { cardName: string }) => <span>{cardName}</span> }));
const dispatch = vi.fn();
vi.mock("../../../hooks/useGameDispatch.ts", () => ({ useGameDispatch: () => dispatch }));
const game = useGameStore.getState();
const multiplayer = useMultiplayerStore.getState();
const ui = useUiStore.getState();
beforeEach(() => {
  dispatch.mockClear();
  useUiStore.setState({ debugInteractionMode: false });
});
afterEach(() => {
  cleanup();
  useGameStore.setState(game, true);
  useMultiplayerStore.setState(multiplayer, true);
  useUiStore.setState(ui, true);
});

// A vanilla card with no printed rules text. The prompt is engine-authored;
// these tests assert display and click routing, never target legality.
it.each(["graveyard", "exile"] as const)("marks legal %s targets lime in the pile and viewer without changing click routing", zone => {
  const object = buildGameObject({
    id: 7, name: "Grizzly Bears", zone: zone === "graveyard" ? "Graveyard" : "Exile",
    power: 2, toughness: 2, base_power: 2, base_toughness: 2,
    card_types: { supertypes: [], core_types: ["Creature"], subtypes: ["Bear"] },
    mana_cost: { type: "Cost", generic: 1, shards: ["Green"] }, color: ["Green"], base_color: ["Green"],
  });
  const waitingFor = buildTargetSelectionWaitingFor({ data: {
    ...buildTargetSelectionWaitingFor().data,
    selection: buildTargetSelectionProgress({ current_legal_targets: [{ Object: 7 }] }),
  } });
  const state = buildGameState({
    objects: buildObjectMap(object), battlefield: [], exile: zone === "exile" ? [7] : [],
    players: buildPlayers([{ id: 0, graveyard: zone === "graveyard" ? [7] : [] }, 1]), waiting_for: waitingFor,
  });
  useGameStore.setState({ gameState: state, waitingFor, gameMode: "ai", legalActionsByObject: {} });
  useMultiplayerStore.setState({ activePlayerId: null });
  const open = vi.fn();
  const Pile = zone === "graveyard" ? GraveyardPile : ExilePile;
  const { container } = render(<Pile playerId={0} onClick={open} />);
  const pile = container.querySelector("button")!;
  expect(pile).toHaveClass("outline-dashed", "outline-lime-300");
  expect(pile).not.toHaveClass("ring-amber-400/60");
  fireEvent.click(pile);
  expect(open).toHaveBeenCalledOnce();

  render(<ZoneViewer zone={zone} playerId={0} onClose={vi.fn()} />);
  const target = document.querySelector<HTMLButtonElement>('button[data-object-id="7"]')!;
  expect(target).toHaveClass("outline-dashed", "outline-lime-300");
  expect(target).not.toHaveClass("ring-amber-400/60");
  fireEvent.click(target);
  expect(dispatch).toHaveBeenCalledWith({ type: "ChooseTarget", data: { target: { Object: 7 } } });
});
