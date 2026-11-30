import { memo, useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { type MultiplayerBoardLayout, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { blockEditTargets, canPickAttacker, useBlockDraft } from "../../game/choiceDraft";
import { usePerspectivePlayerId, usePlayerId } from "../../hooks/usePlayerId.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { seatAttentionTone } from "../../viewmodel/stateDisplay.ts";
import type { LightSide, LightTone } from "../../viewmodel/stateDisplay.ts";
import { sortCreaturesForBlockers } from "../../viewmodel/blockerSorting.ts";
import { blockingCreatures } from "../../viewmodel/combatView.ts";
import { deriveActivationAffordances } from "../../viewmodel/cardActionChoice.ts";
import {
  buildPlayerBattlefieldView,
  getBoardChoiceView,
  getBattlefieldSacrificeChoice,
  getWaitingForObjectChoiceIds,
  getAllOpponentIds,
  getOpponentIds,
  getSeatCount,
  isSplitBoardActive,
  isOneOnOne,
  resolveFocusedOpponent,
} from "../../viewmodel/gameStateView.ts";
import { BoardInteractionContext } from "./BoardInteractionContext.tsx";
import { ArchenemyPanel } from "./ArchenemyPanel.tsx";
import { CombatLine } from "./CombatLine.tsx";
import { OpponentSeatPane } from "./OpponentSeatPane.tsx";
import { SEAT_OUT_MARKER_WIDTH } from "../../animation/gapsMotion.ts";
import { StateLight } from "../state/StateLight.tsx";
import { PlayerArea } from "./PlayerArea.tsx";
import { PlanechasePanel } from "./PlanechasePanel.tsx";
import { DraggableWidget } from "../flexlayout/DraggableWidget.tsx";

interface GameBoardProps {
  effectiveMultiplayerBoardLayout: MultiplayerBoardLayout;
  oppHud?: React.ReactNode;
  playerHud?: React.ReactNode;
  onKickPlayer?: (playerId: PlayerId) => void;
  onViewZone?: (
    zone: "graveyard" | "exile" | "library",
    playerId: PlayerId,
    launcher: HTMLButtonElement,
  ) => void;
  /** Layout B: the local command dock renders in the desktop corner column
   *  instead of this board's middle row. */
  commandZoneInCorner?: boolean;
  /** The page draws the focused opponent's command dock under their piles. */
  commandUnderPiles?: boolean;
  /** The page's background layer that the table wash is painted into, so the
   *  wash sits behind the hand, the slim bar and every control (the board row
   *  itself stacks above the hand row). Absent — a bare board in a test or a
   *  replay — keeps the wash inline in the board. */
  tableWashHost?: HTMLElement | null;
}

export const GameBoard = memo(function GameBoard({
  effectiveMultiplayerBoardLayout,
  oppHud,
  playerHud,
  onKickPlayer,
  onViewZone = () => {},
  commandZoneInCorner = false,
  commandUnderPiles = false,
  tableWashHost = null,
}: GameBoardProps) {
  const { t } = useTranslation("game");
  const gameState = useGameStore((s) => s.gameState);
  const waitingFor = useGameStore((s) => s.waitingFor);
  const legalActionsByObject = useGameStore((s) => s.legalActionsByObject);
  const attackDraftSupport = useUiStore((s) => s.attackDraftSupport);
  const showOwnerPrintings = usePreferencesStore((s) => s.showOwnerPrintings);
  const { offer, assignments: blockerAssignments, canAct: canActForWaitingState } = useBlockDraft();
  const pendingBlocker = useUiStore((s) => s.pendingBlocker);
  const localPlayerId = usePlayerId();
  const myId = usePerspectivePlayerId();
  const stateDisplay = useStateDisplay();

  // Track which opponent is focused (expanded) in multiplayer
  const focusedOpponent = useUiStore((s) => s.focusedOpponent) as PlayerId | null;

  const opponents = useMemo(() => {
    return getOpponentIds(gameState, myId);
  }, [gameState, myId]);

  const focusedId = resolveFocusedOpponent(focusedOpponent, opponents);
  const splitSeats = useMemo(
    () => getAllOpponentIds(gameState, myId),
    [gameState, myId],
  );
  const playerBattlefieldView = useMemo(
    () => buildPlayerBattlefieldView(gameState, myId, showOwnerPrintings),
    [gameState, myId, showOwnerPrintings],
  );
  const focusedBattlefieldView = useMemo(
    () => (focusedId == null ? null : buildPlayerBattlefieldView(gameState, focusedId, showOwnerPrintings)),
    [gameState, focusedId, showOwnerPrintings],
  );
  const opponentBattlefieldViews = useMemo(() => {
    return new Map(
      opponents.map((opponentId) => [
        opponentId,
        buildPlayerBattlefieldView(gameState, opponentId, showOwnerPrintings),
      ]),
    );
  }, [gameState, opponents, showOwnerPrintings]);
  const splitBoardActive = isSplitBoardActive(effectiveMultiplayerBoardLayout, getSeatCount(gameState));

  const sortedPlayerCreatures = useMemo(() => {
    if (splitBoardActive || !focusedBattlefieldView) return undefined;
    return sortCreaturesForBlockers(
      playerBattlefieldView.creatures,
      focusedBattlefieldView.creatures,
      blockerAssignments,
    );
  }, [splitBoardActive, playerBattlefieldView, focusedBattlefieldView, blockerAssignments]);

  const boardInteractionState = useMemo(() => {
    // THE single authority (viewmodel/cardActionChoice.ts). Computed BEFORE the
    // `!gameState?.objects` early return so both returns spread the same value and
    // no local shadow can exist: deleting the locals makes a stale shorthand key a
    // compile error (TS18004) instead of a silent board-wide regression.
    const affordances = deriveActivationAffordances(
      waitingFor,
      canActForWaitingState,
      legalActionsByObject,
      gameState?.objects,
    );
    const validTargetObjectIds = new Set<number>();
    const validAttackerIds = new Set<number>();
    const blockableAttackerIds = new Set<number>();
    const boardChoiceObjectIds = new Set<number>();
    const selectableSacrificeObjectIds = new Set<number>();
    const selectableManaCostCreatureIds = new Set<number>();
    const undoableTapObjectIds = new Set<number>();
    const committedAttackerIds = new Set<number>();
    const committedBlockerIds = new Set<number>();
    const incomingAttackerCounts = new Map<number, number>();

    if (gameState?.combat?.attackers) {
      for (const attacker of gameState.combat.attackers) {
        committedAttackerIds.add(attacker.object_id);
        // Accumulate incoming-attack counts for permanent targets (Planeswalker,
        // Battle). Player targets are handled via HUD `underAttack` treatment.
        const t = attacker.attack_target;
        if (t.type === "Planeswalker" || t.type === "Battle") {
          incomingAttackerCounts.set(t.data, (incomingAttackerCounts.get(t.data) ?? 0) + 1);
        }
      }
    }

    // CR 509.1g: the engine's blocking-creature authority is key presence in
    // `blocker_to_attacker`, whose list empties (but stays a key) when every
    // attacker the creature blocked leaves combat. Reading the attacker-keyed
    // assignments would drop a creature that is still blocking.
    for (const blockerId of blockingCreatures(gameState?.combat)) {
      committedBlockerIds.add(blockerId);
    }

    // The undo (UntapLandForMana) is legal only in the three WaitingFor states
    // whose `apply` match arms accept it: Priority (engine.rs:1345), ManaPayment
    // (engine.rs:2705 — un-tap a land mid-cost-payment to change the mana mix),
    // and UnlessPayment (engine.rs:2359 — same, during a "pay unless" choice).
    // Note UnlessPaymentChooseCost is NOT accepted, so it stays excluded. When a
    // mana ability instead pauses mid-resolution for a mandatory choice (e.g.
    // ChooseManaColor for an AnyOneColor land), the source is already in
    // `lands_tapped_for_mana` but the engine is in none of those states —
    // surfacing the undo affordance there produces a rejected dispatch when the
    // tapped land is clicked. Gate the affordance on these states so it matches
    // engine legality exactly.
    const undoLegal =
      waitingFor?.type === "Priority"
      || waitingFor?.type === "ManaPayment"
      || waitingFor?.type === "UnlessPayment";
    if (undoLegal && gameState?.lands_tapped_for_mana?.[localPlayerId]) {
      for (const objectId of gameState.lands_tapped_for_mana[localPlayerId]) {
        undoableTapObjectIds.add(objectId);
      }
    }

    if (waitingFor?.type === "DeclareAttackers") {
      for (const objectId of waitingFor.data.valid_attacker_ids ?? []) {
        if (canPickAttacker(objectId)) validAttackerIds.add(objectId);
      }
    }

    if (offer) {
      const sources = pendingBlocker === null ? offer.prompt.data.valid_blocker_ids : [pendingBlocker];
      for (const blocker of sources) {
        for (const objectId of blockEditTargets(offer, blockerAssignments, blocker)) {
          blockableAttackerIds.add(objectId);
        }
      }
    }

    for (const objectId of getWaitingForObjectChoiceIds(waitingFor)) {
      validTargetObjectIds.add(objectId);
    }

    const sacrificeChoice = getBattlefieldSacrificeChoice(waitingFor);
    if (sacrificeChoice && canActForWaitingState) {
      for (const objectId of sacrificeChoice.objectIds) {
        selectableSacrificeObjectIds.add(objectId);
      }
    }

    const boardChoice = getBoardChoiceView(waitingFor, gameState?.objects, gameState?.allows_cancel_cast);
    if (boardChoice && canActForWaitingState) {
      for (const objectId of boardChoice.objectIds) {
        boardChoiceObjectIds.add(objectId);
      }
    }

    if (waitingFor?.type === "EquipTarget") {
      for (const objectId of waitingFor.data.valid_targets) {
        validTargetObjectIds.add(objectId);
      }
    }

    if (waitingFor?.type === "PayCost" && waitingFor.data.kind.type === "TapCreatures") {
      for (const objectId of waitingFor.data.choices) {
        selectableManaCostCreatureIds.add(objectId);
      }
    }

    if (!gameState?.objects) {
      return {
        ...affordances,
        blockableAttackerIds,
        boardChoiceObjectIds,
        committedAttackerIds,
        committedBlockerIds,
        incomingAttackerCounts,
        selectableSacrificeObjectIds,
        selectableManaCostCreatureIds,
        undoableTapObjectIds,
        validAttackerIds,
        validTargetObjectIds,
      };
    }

    return {
      ...affordances,
      blockableAttackerIds,
      boardChoiceObjectIds,
      committedAttackerIds,
      committedBlockerIds,
      incomingAttackerCounts,
      selectableSacrificeObjectIds,
      selectableManaCostCreatureIds,
      undoableTapObjectIds,
      validAttackerIds,
      validTargetObjectIds,
    };
  }, [canActForWaitingState, gameState, legalActionsByObject, localPlayerId, waitingFor, offer, pendingBlocker, blockerAssignments, attackDraftSupport]);

  if (!gameState) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <span className="text-gray-500">{t("board.waitingForGame")}</span>
      </div>
    );
  }

  // 1v1 layout is a property of the game's seat count, not of how many
  // opponents are currently alive — eliminations would otherwise flip a
  // 3+ player game into the 1v1 inline-pill layout and cram the multi-tab
  // OpponentHud rail into PlayerArea's small `hud` slot.
  const is1v1 = isOneOnOne(gameState);
  // The table wash comes straight from the model, resolved per rendered area.
  // The bottom seat is the perspective; the top seat is whichever opponent the
  // board is actually showing (the focused tab, or the sole rival in 1v1).
  // Split panes draw their own light in OpponentSeatPane, so only the bottom
  // area is drawn here. A Physical Contest has no submitting seat, so `actors`
  // is empty; its shared amber light still comes from `act`.
  const bottomLightTone = seatAttentionTone(stateDisplay, myId);
  const shownOpponentId = splitBoardActive
    ? null
    : is1v1
      ? opponents[0] ?? null
      : focusedId;
  const opponentLightTone = shownOpponentId == null
    ? null
    : seatAttentionTone(stateDisplay, shownOpponentId);
  const tableLight: { side: LightSide; tone: LightTone } | null =
    opponentLightTone != null && bottomLightTone != null
      ? {
          side: "both",
          tone: bottomLightTone === opponentLightTone ? bottomLightTone : "amber",
        }
      : bottomLightTone != null
        ? { side: "bottom", tone: bottomLightTone }
        : opponentLightTone != null
          ? { side: "top", tone: opponentLightTone }
          : null;

  // The wash is a background layer: when the page hands over its backdrop it
  // is painted there, behind the hand row and the docked bar. A bare board
  // (tests, replay) keeps it inline.
  const tableWash = (
    <StateLight
      act={
        tableLight?.side === "both"
          ? "both"
          : tableLight?.side === "top"
            ? "them"
            : tableLight
              ? "me"
              : undefined
      }
      side={tableLight?.side}
      tone={tableLight?.tone ?? null}
      className="z-0"
    />
  );

  return (
    <BoardInteractionContext.Provider
      value={{ ...boardInteractionState, showActivationRings: stateDisplay.priorityPauseLit }}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {tableWashHost === null ? tableWash : createPortal(tableWash, tableWashHost)}
        <PlanechasePanel />
        <ArchenemyPanel />
        {/* Opponent area */}
        {is1v1 ? (
          opponents[0] != null ? (
            <>
              <PlayerArea
                battlefieldView={focusedBattlefieldView ?? undefined}
                playerId={opponents[0]}
                mode="focused"
                // The opponent plate only. The opponent's phase reading lives
                // on the local slim bar now; the shown board keeps the rose
                // outline while they are the active player.
                hud={oppHud}
                commandUnderPiles={commandUnderPiles}
              />
            </>
          ) : (
            // 1v1 game where the sole opponent has been eliminated. The
            // GameOver modal mounts on the same state, but renders one
            // tick later; guard so we don't index `gameState.players`
            // with `undefined` in the interim.
            <div className="flex flex-1 items-center justify-center" />
          )
        ) : splitBoardActive ? (
          <div
            className="split-seat-band flex min-h-0 flex-col overflow-visible pt-[var(--game-split-safe-top,0px)]"
          >
            {opponents.length > 0 ? (
              <div
                className="grid min-h-0 min-w-0 flex-1 items-stretch gap-1 overflow-visible px-1"
                data-split-seats
                style={{
                  gridTemplateColumns: splitSeats
                    .map((id) => (opponents.includes(id) ? "minmax(0, 1fr)" : SEAT_OUT_MARKER_WIDTH))
                    .join(" "),
                  // One explicit full-height row. An implicit auto row relies on
                  // `align-content` stretching to fill the band; stating it keeps
                  // every seat pane flush to the band at large viewports, where
                  // the pane content is short enough that a centred auto row
                  // otherwise shows empty bands above and below the panes.
                  gridTemplateRows: "minmax(0, 1fr)",
                }}
              >
                {splitSeats.map((opponentId) => (!opponents.includes(opponentId) ? (
                  <div
                    key={opponentId}
                    data-seat-out={opponentId}
                    className="flex min-w-0 items-start justify-center rounded-lg border border-white/10 bg-slate-950/60 pt-2"
                  >
                    <span className="rounded-full bg-red-900/60 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-red-300">
                      {t("opponentHud.out")}
                    </span>
                  </div>
                ) : (
                  <OpponentSeatPane
                    key={opponentId}
                    playerId={opponentId}
                    battlefieldView={
                      opponentBattlefieldViews.get(opponentId)
                      ?? buildPlayerBattlefieldView(gameState, opponentId, showOwnerPrintings)
                    }
                    onKickPlayer={onKickPlayer}
                    onViewZone={onViewZone}
                  />
                )))}
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <span className="text-xs text-gray-600">{t("board.clickOpponent")}</span>
              </div>
            )}
          </div>
        ) : (
          <div
            data-focused-opponent=""
            className="relative flex min-h-0 flex-1 flex-col"
            style={{ flexBasis: "calc(2 * var(--opponent-tabs-height, 0px) * (var(--screen-scale) - 1))" }}
          >
            {/* Keep opponent controls above overflowing command-zone cards.
                The multiplayer opponent HUD is the table-size-keyed widget —
                repositioning it stores under the "multiplayer" slot, distinct
                from the 1v1 opponent HUD (wired in PlayerArea). */}
            <DraggableWidget
              target={{ kind: "opponentHud", tableSize: "multiplayer" }}
              flexZone="opponentHud"
              className="relative z-40 shrink-0"
            >
              {oppHud}
            </DraggableWidget>
            {/* The shown opponent's board no longer carries phase tiles: the
                opponent's step lives on the local slim bar (turn owner + the
                named current tile), and every stop remains on that bar. */}
            {focusedId != null ? (
              <PlayerArea
                battlefieldView={focusedBattlefieldView ?? undefined}
                playerId={focusedId}
                mode="focused"
                commandUnderPiles={commandUnderPiles}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <span className="text-xs text-gray-600">{t("board.clickOpponent")}</span>
              </div>
            )}
          </div>
        )}

        <CombatLine />

        <PlayerArea
          battlefieldView={playerBattlefieldView}
          playerId={myId}
          mode="full"
          creatureOverride={sortedPlayerCreatures}
          hud={playerHud}
          commandZoneInCorner={commandZoneInCorner}
        />
      </div>
    </BoardInteractionContext.Provider>
  );
});
