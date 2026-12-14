import { memo, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { type MultiplayerBoardLayout, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { useCanActForWaitingState, usePerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { keepActivationKeysLocal } from "../../hooks/useKeyboardShortcuts.ts";
import { getOpponentDisplayName } from "../../stores/multiplayerStore.ts";
import { sortCreaturesForBlockers } from "../../viewmodel/blockerSorting.ts";
import { deriveActivationAffordances } from "../../viewmodel/cardActionChoice.ts";
import {
  buildPlayerBattlefieldView,
  getBoardChoiceView,
  getBoardOpponentIds,
  getBattlefieldSacrificeChoice,
  getSeatSummaryCounts,
  getWaitingForObjectChoiceIds,
  getSeatCount,
  isSplitBoardActive,
  isOneOnOne,
  resolveFocusedOpponent,
  type PlayerBattlefieldView,
} from "../../viewmodel/gameStateView.ts";
import { planSeatLayout, type SeatPlan } from "./seatLayout.ts";
import { SeatSummaryTile } from "./SeatSummaryTile.tsx";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { StateLight } from "../state/StateLight.tsx";
import { BoardInteractionContext } from "./BoardInteractionContext.tsx";
import { ArchenemyPanel } from "./ArchenemyPanel.tsx";
import { CombatLine } from "./CombatLine.tsx";
import { OpponentSeatPane } from "./OpponentSeatPane.tsx";
import { PlayerArea } from "./PlayerArea.tsx";
import { PlanechasePanel } from "./PlanechasePanel.tsx";
import { DraggableWidget } from "../flexlayout/DraggableWidget.tsx";
import type { LayoutRect } from "../flexlayout/gameLayout.ts";

interface GameBoardProps {
  bounds?: LayoutRect;
  effectiveMultiplayerBoardLayout: MultiplayerBoardLayout;
  oppHud?: React.ReactNode;
  playerHud?: React.ReactNode;
  onKickPlayer?: (playerId: PlayerId) => void;
  onViewZone?: (
    zone: "graveyard" | "exile" | "library",
    playerId: PlayerId,
    launcher: HTMLButtonElement,
  ) => void;
  /** Opens a collapsed (summary/icon-tier) seat's full board. Its own
   *  affordance — never the target-submission click (seatLayout.ts /
   *  SeatSummaryTile.tsx). */
  onViewSeat?: (playerId: PlayerId) => void;
  /** The page's background layer that the table wash is painted into, so the
   *  wash sits behind the hand, the slim bar and every control (the board row
   *  itself stacks above the hand row). Absent — a bare board in a test or a
   *  replay — keeps the wash inline in the board. */
  tableWashHost?: HTMLElement | null;
}

export const GameBoard = memo(function GameBoard({
  bounds,
  effectiveMultiplayerBoardLayout,
  oppHud,
  playerHud,
  onKickPlayer,
  onViewZone = () => {},
  onViewSeat,
  tableWashHost = null,
}: GameBoardProps) {
  const { t } = useTranslation("game");
  const gameState = useGameStore((s) => s.gameState);
  const waitingFor = useGameStore((s) => s.waitingFor);
  const stateDisplay = useStateDisplay();
  const legalActionsByObject = useGameStore((s) => s.legalActionsByObject);
  const showOwnerPrintings = usePreferencesStore((s) => s.showOwnerPrintings);
  const blockerAssignments = useUiStore((s) => s.blockerAssignments);
  const myId = usePerspectivePlayerId();
  const canActForWaitingState = useCanActForWaitingState();

  // Track which opponent is focused (expanded) in multiplayer
  const focusedOpponent = useUiStore((s) => s.focusedOpponent) as PlayerId | null;

  const opponents = useMemo(() => {
    return getBoardOpponentIds(gameState, myId);
  }, [gameState, myId]);

  const focusedId = resolveFocusedOpponent(focusedOpponent, opponents);
  const splitBoardActive = isSplitBoardActive(effectiveMultiplayerBoardLayout, getSeatCount(gameState));
  const playerBattlefieldView = useMemo(
    () => buildPlayerBattlefieldView(gameState, myId, showOwnerPrintings),
    [gameState, myId, showOwnerPrintings],
  );
  // Unused in split mode (only the 1v1/focused branches render it) — skip
  // the same render-prep cost Milestone 4's seat-overflow fix skips for
  // navigator-tier seats below, for the same reason (COORDINATION item 94
  // part 4): don't build a view nothing reads.
  const focusedBattlefieldView = useMemo(
    () => (splitBoardActive || focusedId == null ? null : buildPlayerBattlefieldView(gameState, focusedId, showOwnerPrintings)),
    [splitBoardActive, gameState, focusedId, showOwnerPrintings],
  );

  // Milestone 4 seat-overflow planner (seatLayout.ts). Only meaningful in
  // split-board mode, where every opposing seat competes for the same
  // bounded row — focused mode shows one opponent at a time and has nothing
  // for this planner to decide. `previouslyExpandedRef` carries last plan's
  // detail-tier seats forward so a seat already shown in full doesn't get
  // reshuffled by a one-seat change elsewhere (addendum Part 3).
  // CR-adjacent interaction safety, not just layout (Sol review
  // magi-ff6a0732 finding 3): a multiplayer untap choice can require
  // clicking a specific permanent on ANY opposing seat's board, and a
  // compact/summary/icon tile never renders permanents at all. Rather than
  // trying to single out which seat the live choice needs (a future choice
  // type could need any of them), skip Milestone 4's tiering entirely for
  // the whole duration of a forced-untap split and fall back to the
  // pre-Milestone-4 full-detail grid (still bounded by the existing
  // `crowdedSplit` scrollable fallback below) — the addendum's own
  // recommendation not to retire that override until the seat navigator is
  // complete.
  const untapForcedSplit =
    canActForWaitingState
    && getBoardChoiceView(waitingFor, gameState?.objects, gameState?.allows_cancel_cast)?.intent === "untap";
  const previouslyExpandedRef = useRef<PlayerId[]>([]);
  const seatPlan: SeatPlan | null = useMemo(() => {
    if (!splitBoardActive || !bounds || untapForcedSplit) return null;
    return planSeatLayout({
      seats: opponents,
      bounds,
      focused: null,
      pinned: [],
      previouslyExpanded: previouslyExpandedRef.current,
      compact: bounds.width < 700,
    });
  }, [splitBoardActive, bounds, opponents, untapForcedSplit]);
  useEffect(() => {
    if (seatPlan) previouslyExpandedRef.current = seatPlan.detail.map((slot) => slot.seatId);
  }, [seatPlan]);
  const detailSeatIds = useMemo(
    () => (seatPlan ? new Set(seatPlan.detail.map((slot) => slot.seatId)) : null),
    [seatPlan],
  );
  const detailSeats = useMemo(
    () => (seatPlan ? seatPlan.detail.map((slot) => slot.seatId) : opponents),
    [seatPlan, opponents],
  );

  // Perf fix (Codex finding, COORDINATION item 94 part 4 / ROADMAP Phase C):
  // a collapsed (summary/icon-tier) seat never pays this full render-prep
  // cost — it reads `getSeatSummaryCounts` instead (life + creature count
  // only, no grouping/display formatting). Also unused entirely outside
  // split mode, where only `focusedBattlefieldView` is ever rendered.
  const opponentBattlefieldViews = useMemo(() => {
    if (!splitBoardActive) return new Map<PlayerId, PlayerBattlefieldView>();
    const needsDetail = detailSeatIds ?? new Set(opponents);
    return new Map(
      opponents
        .filter((opponentId) => needsDetail.has(opponentId))
        .map((opponentId) => [
          opponentId,
          buildPlayerBattlefieldView(gameState, opponentId, showOwnerPrintings),
        ]),
    );
  }, [splitBoardActive, detailSeatIds, gameState, opponents, showOwnerPrintings]);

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

    // CR 605.3b: the engine publishes exactly the taps the live prompt lets
    // this viewer undo (`derived.undoable_mana_taps`), using the reducer's own
    // check — the prompt accepts `UntapLandForMana` and the tap's mana is still
    // in the pool — so the board never offers an undo the engine refuses.
    for (const objectId of gameState?.derived?.undoable_mana_taps ?? []) {
      undoableTapObjectIds.add(objectId);
    }

    if (waitingFor?.type === "DeclareAttackers") {
      for (const objectId of waitingFor.data.valid_attacker_ids ?? []) {
        validAttackerIds.add(objectId);
      }
    }

    // CR 509.1a: combat.rs::get_valid_block_targets_for_player keeps only
    // attackers this defender's blockers may legally block, so the union of
    // every value here is already seat-scoped — an attacker aimed at another
    // opponent never appears in this player's own DeclareBlockers prompt.
    if (waitingFor?.type === "DeclareBlockers") {
      for (const attackerIds of Object.values(waitingFor.data.valid_block_targets)) {
        for (const objectId of attackerIds) {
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
        incomingAttackerCounts,
        selectableSacrificeObjectIds,
        selectableManaCostCreatureIds,
        showActivationRings: stateDisplay.priorityPauseLit,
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
      incomingAttackerCounts,
      selectableSacrificeObjectIds,
      selectableManaCostCreatureIds,
      showActivationRings: stateDisplay.priorityPauseLit,
      undoableTapObjectIds,
      validAttackerIds,
      validTargetObjectIds,
    };
  }, [canActForWaitingState, gameState, legalActionsByObject, stateDisplay.priorityPauseLit, waitingFor]);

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
  // A split seat needs its three piles and header even with no permanents.
  // Keep those lanes reachable rather than painting one over the next.
  const crowdedSplit = bounds && (bounds.width < 144 * opponents.length + 4 || bounds.height < 400);
  // The table wash shows who the game is waiting on. It is decoration only, and
  // an ordinary priority window waits for the shared pause. When the page hands
  // over its backdrop it is painted there, behind the hand row and the docked
  // bar; a bare board (tests, replay) keeps it inline.
  const tableWash = (
    // Clipped to the board at the top and sides only: the wash carries on below
    // the board's bottom edge, under the hand and the bar, to the screen's
    // bottom (the page publishes that room as `--wash-below`).
    <div aria-hidden className="pointer-events-none absolute inset-0 z-0 [clip-path:inset(0_0_calc(-1*var(--wash-below,120px))_0)]">
      <StateLight
        act={stateDisplay.act}
        side={stateDisplay.light.side}
        tone={stateDisplay.priorityPauseLit && stateDisplay.act !== "none" ? stateDisplay.light.tone : null}
      />
    </div>
  );

  return (
    <BoardInteractionContext.Provider value={boardInteractionState}>
      <div data-tap-through className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${bounds ? "overflow-clip" : ""}`}>
        {tableWashHost === null ? tableWash : createPortal(tableWash, tableWashHost)}
        <PlanechasePanel />
        <ArchenemyPanel />
        {/* Opponent area */}
        {is1v1 ? (
          opponents[0] != null ? (
            <PlayerArea
              battlefieldView={focusedBattlefieldView ?? undefined}
              playerId={opponents[0]}
              mode="focused"
              hud={oppHud}
            />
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
            // The header and band follow the screen scale as on main. Only the pile
            // and hand faces stay at main's size in dense lanes, whose tracks are too
            // narrow for scaled fans.
            style={{ "--split-face-scale": opponents.length > 3 ? 1 : "var(--screen-scale)" } as React.CSSProperties}
          >
            {opponents.length > 0 ? (
              <>
                {seatPlan && (seatPlan.navigator.length > 0 || seatPlan.overflow.length > 0) ? (
                  <div
                    data-seat-navigator
                    className="flex min-h-0 shrink-0 flex-wrap items-center gap-1 px-1 pb-1"
                  >
                    {seatPlan.navigator.map((slot) => {
                      const counts = getSeatSummaryCounts(gameState, slot.seatId);
                      return (
                        <SeatSummaryTile
                          key={slot.seatId}
                          playerId={slot.seatId}
                          presentation={slot.presentation === "icon" ? "icon" : "summary"}
                          life={counts.life}
                          creatureCount={counts.creatureCount}
                          onViewSeat={(playerId) => onViewSeat?.(playerId)}
                        />
                      );
                    })}
                    {seatPlan.overflow.length > 0 ? (
                      <div
                        data-seat-overflow
                        role="group"
                        aria-label={t("board.seatSummary.overflowLabel")}
                        title={t("board.seatSummary.overflowTooltip")}
                        className="flex flex-wrap items-center gap-1 rounded-md border border-white/10 bg-slate-950/60 px-1.5 py-1"
                      >
                        <span className="text-[9px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                          {t("board.seatSummary.overflowLabel")}
                        </span>
                        {seatPlan.overflow.map((seatId) => (
                          <button
                            key={seatId}
                            type="button"
                            onClick={() => onViewSeat?.(seatId)}
                            onKeyDown={keepActivationKeysLocal}
                            className="rounded-sm px-1 text-[10px] font-semibold text-slate-200 underline decoration-dotted hover:text-white"
                          >
                            {t("board.seatSummary.viewSeat", { name: getOpponentDisplayName(seatId) })}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <div
                  className={`grid min-h-0 min-w-0 flex-1 items-stretch gap-1 px-1 ${crowdedSplit ? "overflow-auto overscroll-contain thin-scrollbar" : "overflow-visible"}`}
                  data-split-seats
                  data-dense-split={opponents.length > 3 ? "" : undefined}
                  style={{
                    gridTemplateColumns: `repeat(${detailSeats.length || 1}, minmax(${crowdedSplit ? "140px" : "0"}, 1fr))`,
                    // One explicit full-height row: an implicit auto row relies on
                    // `align-content` stretching to fill the band, which leaves empty
                    // bands above and below the panes at large viewports.
                    gridTemplateRows: crowdedSplit ? "minmax(176px, 1fr)" : "minmax(0, 1fr)",
                  }}
                >
                  {detailSeats.map((opponentId) => (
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
                  ))}
                </div>
              </>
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
            // A basis of twice the tabs' extra height buys the opponent exactly the
            // height after the split that a larger nameplate would have taken.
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
            {focusedId != null ? (
              <PlayerArea
                battlefieldView={focusedBattlefieldView ?? undefined}
                playerId={focusedId}
                mode="focused"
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
          fitSeat={!!bounds || splitBoardActive}
          creatureOverride={sortedPlayerCreatures}
          hud={playerHud}
        />
      </div>
    </BoardInteractionContext.Provider>
  );
});
