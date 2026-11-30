import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { AttackTarget, ObjectId, WaitingFor } from "../../adapter/types.ts";
import { usePlayerId } from "../../hooks/usePlayerId.ts";
import { dispatchAction, dispatchResolveAll } from "../../game/dispatch.ts";
import { attackSupportIsLive, currentAttackSupport, draftCanRetain, draftCanSubmit, requestAttackDraftSupport, retryAttackDraftSupport, usePrepareAttackDraft, canPickBlocker, currentBlockEdit, retryBlockDraftSupport, toggleBlock, useBlockDraft, usePrepareBlockOffer } from "../../game/choiceDraft";
import { usePriorityAttentionClass } from "../../hooks/usePriorityAttention.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { manualPassOffered } from "../../viewmodel/passAdmission.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { blockerAssignmentPairs, useUiStore } from "../../stores/uiStore.ts";
import { buildAttacks, hasMultipleAttackTargets, getValidAttackTargets, getValidAttackTargetsByAttacker } from "../../utils/combat.ts";
import { gameButtonClass } from "../ui/buttonStyles.ts";
import { GameplayTooltip } from "../ui/GameplayTooltip.tsx";
import { AttackTargetPicker } from "../controls/AttackTargetPicker.tsx";
import { ManaCostSymbols } from "../mana/ManaCostSymbols.tsx";

type ActionButtonMode =
  | "combat-attackers"
  | "combat-blockers"
  | "priority-stack"
  | "priority-empty"
  | "hidden";

function getActionButtonMode(
  waitingFor: WaitingFor | null | undefined,
  stackLength: number,
  canAct: boolean,
): ActionButtonMode {
  if (!waitingFor || !canAct) return "hidden";

  if (waitingFor.type === "DeclareAttackers") {
    return "combat-attackers";
  }
  if (waitingFor.type === "DeclareBlockers") {
    return "combat-blockers";
  }
  if (waitingFor.type === "Priority") {
    return stackLength > 0 ? "priority-stack" : "priority-empty";
  }

  return "hidden";
}

export function ActionButton() {
  const { t } = useTranslation("game");
  const priorityTooltipId = useId();
  const resolveAllTooltipId = useId();
  const passToEndTooltipId = useId();
  const playerId = usePlayerId();
  const { offer, assignments: blockerAssignments, support: blockSupport, canAct: canActForWaitingState } = useBlockDraft(true);
  const gameState = useGameStore((s) => s.gameState);
  const waitingFor = useGameStore((s) => s.waitingFor);
  const stackLength = useGameStore((s) => s.gameState?.stack.length ?? 0);

  const acceptedAttackers = useUiStore((s) => s.selectedAttackers);
  const selectAllAttackers = useUiStore((s) => s.selectAllAttackers);
  const clearCombatSelection = useUiStore((s) => s.clearCombatSelection);
  const setCombatMode = useUiStore((s) => s.setCombatMode);
  const setCombatClickHandler = useUiStore((s) => s.setCombatClickHandler);
  const pendingBlocker = useUiStore((s) => offer ? s.pendingBlocker : null);
  const setPendingBlocker = useUiStore((s) => s.setPendingBlocker);
  const blockPreviewState = useUiStore((s) => s.blockDraftPreviewState);
  // Explicit authoritative validation, not a client claim of legality.
  const validateBlocksOnSubmit = blockSupport?.verdict === "payableUnproved"
    || blockSupport?.verdict === "unavailable" || (!blockSupport && blockPreviewState === "unavailable");
  const acceptedAttackTargets = useUiStore((s) => s.attackTargetAssignments);
  const attackSupport = useUiStore((s) => s.attackDraftSupport);
  const attackPreviewState = useUiStore((s) => s.attackDraftPreviewState);
  const acceptedBands = useUiStore((s) => s.attackerBands);
  const attackProposal = useUiStore((s) => s.attackDraftProposal);
  const liveAttackProposal = attackSupportIsLive(attackProposal) ? attackProposal : null;
  const selectedAttackers = liveAttackProposal?.selected ?? acceptedAttackers;
  const attackTargetAssignments = liveAttackProposal?.assignments ?? acceptedAttackTargets;
  const attackerBands = liveAttackProposal?.bands ?? acceptedBands;
  const validateAttacksOnSubmit = attackSupport?.verdict === "unavailable"
    || attackSupport?.verdict === "payableUnproved" || attackPreviewState === "unavailable";

  const blockerPairs = useMemo(
    () => blockerAssignmentPairs(blockerAssignments),
    [blockerAssignments],
  );

  const canCompanionToHand = useGameStore((s) =>
    s.legalActions.some((a) => a.type === "CompanionToHand"),
  );

  // CR 116.2c: this ordered offer list is projected by the engine. Each action
  // already carries its engine-authored display name and cost, so the frontend
  // renders and dispatches it unchanged.
  const endContinuousEffectOffers = useGameStore(
    (s) => s.endContinuousEffectOffers,
  );

  const stateDisplay = useStateDisplay();
  const dock = stateDisplay.dock;

  const mode = getActionButtonMode(waitingFor, stackLength, canActForWaitingState);
  usePrepareAttackDraft(mode === "combat-attackers");
  const destination = gameState?.derived?.pass_destination;
  const canPass = useGameStore(manualPassOffered);
  const resolves = destination?.type === "Resolve";
  const attentionClass = usePriorityAttentionClass(canActForWaitingState);

  // Skip-confirm state for No Attacks / No Blocks
  const [skipArmed, setSkipArmed] = useState<"attackers" | "blockers" | null>(null);
  const skipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Attack target picker visibility (multiplayer)
  const [showTargetPicker, setShowTargetPicker] = useState(false);
  const isMultiTarget = hasMultipleAttackTargets(gameState);
  const validAttackTargets = getValidAttackTargets(gameState);
  const validAttackTargetsByAttacker = getValidAttackTargetsByAttacker(gameState);

  // Reset skip-confirm when mode changes
  useEffect(() => {
    setSkipArmed(null);
    if (skipTimerRef.current) {
      clearTimeout(skipTimerRef.current);
      skipTimerRef.current = null;
    }
  }, [mode]);

  // Set combat mode and register click handlers
  useEffect(() => {
    if (mode === "combat-attackers") {
      setCombatMode("attackers");
    } else if (mode === "combat-blockers") {
      setCombatMode("blockers");
    }
    return () => {
      if (mode === "combat-attackers" || mode === "combat-blockers") {
        clearCombatSelection();
      }
    };
  }, [mode, setCombatMode, clearCombatSelection]);

  // A new declaration prompt invalidates a partially selected blocker from the
  // prior prompt, even though both prompts share the same combat mode.
  const blockerPrompt = waitingFor?.type === "DeclareBlockers" ? waitingFor : null;
  usePrepareBlockOffer(canActForWaitingState ? blockerPrompt : null);
  useEffect(() => {
    setPendingBlocker(null);
  }, [blockerPrompt, setPendingBlocker]);

  // Blocker click handler
  const handleBlockerClick = useCallback(
    (objectId: ObjectId) => {
      if (!currentBlockEdit(offer, blockerAssignments)) return;
      const pending = useUiStore.getState().pendingBlocker;
      if (canPickBlocker(offer, blockerAssignments, objectId)) {
        setPendingBlocker(pending === objectId ? null : objectId);
        return;
      }

      if (pending !== null) {
        toggleBlock(offer, blockerAssignments, pending, objectId);
      }
    },
    [setPendingBlocker, offer, blockerAssignments],
  );


  // Reset pending blocker on mode change
  useEffect(() => {
    setPendingBlocker(null);
  }, [mode, setPendingBlocker]);

  // Valid attacker IDs from engine
  const validAttackerIds =
    waitingFor?.type === "DeclareAttackers"
      ? (waitingFor.data.valid_attacker_ids ?? [])
      : [];

  // -- Handlers --

  async function handleSkipConfirm(skipType: "attackers" | "blockers") {
    if (skipType === "blockers" && (!currentBlockEdit(offer, blockerAssignments)
      || (!validateBlocksOnSubmit && (!draftCanSubmit(blockSupport?.verdict) || blockSupport?.pending)))) return;
    if (skipType === "attackers") {
      const answer = await requestAttackDraftSupport([], new Map(), []);
      if (!attackSupportIsLive(answer) || (!draftCanSubmit(answer.verdict) && answer.verdict !== "unavailable")) return;
    }
    if (skipArmed === skipType) {
      // Second tap: dispatch
      if (skipTimerRef.current) {
        clearTimeout(skipTimerRef.current);
        skipTimerRef.current = null;
      }
      setSkipArmed(null);
      if (skipType === "attackers") {
        dispatchAction({ type: "DeclareAttackers", data: { attacks: [] } });
      } else {
        dispatchAction({ type: "DeclareBlockers", data: { assignments: [] } });
      }
    } else {
      // First tap: arm
      setSkipArmed(skipType);
      skipTimerRef.current = setTimeout(() => {
        setSkipArmed(null);
        skipTimerRef.current = null;
      }, 1200);
    }
  }

  // A refreshed declaration/session invalidates the unsubmitted draft.
  const declarationPrompt = waitingFor?.type === "DeclareAttackers" || waitingFor?.type === "DeclareBlockers"
    ? waitingFor : null;
  const sessionGeneration = useGameStore((s) => s.gameSessionGeneration);
  const seenDeclaration = useRef({ prompt: declarationPrompt, generation: sessionGeneration });
  useEffect(() => {
    if (seenDeclaration.current.prompt === declarationPrompt && seenDeclaration.current.generation === sessionGeneration) return;
    seenDeclaration.current = { prompt: declarationPrompt, generation: sessionGeneration };
    setShowTargetPicker(false);
    clearCombatSelection();
    if (declarationPrompt && canActForWaitingState) {
      setCombatMode(declarationPrompt.type === "DeclareAttackers" ? "attackers" : "blockers");
    }
  }, [declarationPrompt, sessionGeneration, canActForWaitingState, clearCombatSelection, setCombatMode]);
  useEffect(() => {
    if (mode === "combat-blockers") {
      setCombatClickHandler(handleBlockerClick);
    }
    return () => {
      if (mode === "combat-blockers") {
        setCombatClickHandler(null);
      }
    };
  }, [mode, handleBlockerClick, setCombatClickHandler, blockerAssignments, declarationPrompt, sessionGeneration]);
  async function handleConfirmAttackers() {
    if (!canActForWaitingState) return;
    const allAimed = selectedAttackers.every((id) => attackTargetAssignments.has(id));
    if (isMultiTarget && !allAimed) {
      setShowTargetPicker(true);
      return;
    }
    const attacks = buildAttacks(
      selectedAttackers,
      validAttackTargetsByAttacker,
      validAttackTargets,
      attackTargetAssignments,
    );
    if (attacks == null) {
      // A present support map can authoritatively give a selected candidate no
      // selectable targets. Keep the complete selection in the picker rather
      // than silently sending a shortened declaration; only the engine decides
      // whether an eventual full declaration is accepted.
      setShowTargetPicker(true);
      return;
    }
    const answer = await requestAttackDraftSupport(selectedAttackers, new Map(attacks), attackerBands);
    const ui = useUiStore.getState();
    if ((ui.attackDraftProposal?.selected ?? ui.selectedAttackers) !== selectedAttackers
      || !attackSupportIsLive(answer) || (!draftCanSubmit(answer.verdict) && answer.verdict !== "unavailable")) return;
    dispatchAction({ type: "DeclareAttackers", data: { attacks, bands: attackerBands } });
  }

  async function handleTargetPickerConfirm(attacks: [ObjectId, AttackTarget][]) {
    const answer = await requestAttackDraftSupport(selectedAttackers, new Map(attacks), attackerBands);
    const ui = useUiStore.getState();
    if ((ui.attackDraftProposal?.selected ?? ui.selectedAttackers) !== selectedAttackers
      || !attackSupportIsLive(answer) || (!draftCanSubmit(answer.verdict) && answer.verdict !== "unavailable")) return;
    setShowTargetPicker(false);
    dispatchAction({ type: "DeclareAttackers", data: { attacks, bands: attackerBands } });
  }

  function handleConfirmBlockers() {
    if (!currentBlockEdit(offer, blockerAssignments)
      || (!validateBlocksOnSubmit && (!draftCanSubmit(blockSupport?.verdict) || blockSupport?.pending))) return;
    dispatchAction({
      type: "DeclareBlockers",
      data: { assignments: blockerPairs },
    });
  }

  function handleClearAttackers() {
    clearCombatSelection();
    setCombatMode("attackers");
  }

  function handleClearBlockers() {
    clearCombatSelection();
    setCombatMode("blockers");
  }

  const actionPending = useMultiplayerStore((s) => s.actionPending);
  const actionBlocked = actionPending;
  const blocksBlocked = actionBlocked || !offer
    || (!validateBlocksOnSubmit && (!draftCanSubmit(blockSupport?.verdict) || blockSupport?.pending));
  const attacksBlocked = actionBlocked || (!validateAttacksOnSubmit
    && (currentAttackSupport() !== attackSupport || !draftCanRetain(attackSupport?.verdict)));
  const hasAutoPass = stateDisplay.autoPass !== "none";
  const panelClassName =
    "flex max-w-[min(32rem,calc(100vw-1.25rem))] flex-row flex-wrap items-center justify-end gap-1.5 rounded-[10px] border border-white/10 bg-slate-950/92 p-2 shadow-[0_12px_32px_rgba(15,23,42,0.45)] max-lg:portrait:w-full max-lg:portrait:max-w-none max-lg:portrait:flex-col max-lg:portrait:flex-nowrap max-lg:portrait:gap-1 max-lg:portrait:p-1.5 lg:w-full lg:max-w-none lg:gap-2 [@media(max-height:500px)]:gap-1 [@media(max-height:500px)]:p-1 [@media(max-height:500px)]:rounded-[8px] [@media(max-height:500px)]:border-transparent [@media(max-height:500px)]:bg-transparent [@media(max-height:500px)]:shadow-none";
  // Layout B: the primary button is the column's last row (56px, full width);
  // every other button shares one equal-width row (32px, wrapping only when
  // there are more than the two the mock-up shows). `order-last` keeps the
  // visual order without reordering the DOM, so portrait's flex column keeps
  // today's button order.
  const primaryButtonClass = "min-w-[10.5rem] max-lg:portrait:w-full max-lg:portrait:!min-w-0 lg:order-last lg:basis-full lg:!min-h-14 lg:!text-base lg:!py-0 [@media(max-height:500px)]:!min-w-[5.5rem] [@media(max-height:500px)]:!min-h-7 [@media(max-height:500px)]:!px-2 [@media(max-height:500px)]:!py-0.5 [@media(max-height:500px)]:!text-[10px]";
  const secondaryButtonClass = "min-w-[8rem] max-lg:portrait:w-full max-lg:portrait:!min-w-0 lg:flex-1 lg:basis-0 lg:min-w-[7rem] lg:!min-h-8 lg:!py-0 lg:!text-[12px] [@media(max-height:500px)]:!min-w-[4.5rem] [@media(max-height:500px)]:!min-h-7 [@media(max-height:500px)]:!px-2 [@media(max-height:500px)]:!py-0.5 [@media(max-height:500px)]:!text-[10px]";

  const stopPassingButton = (
    <button
      disabled={actionBlocked}
      onClick={() => dispatchAction({ type: "CancelAutoPass" })}
      className={gameButtonClass({
        tone: "amber",
        size: "md",
        solid: true, disabled: actionBlocked,
        className: secondaryButtonClass,
      })}
    >
      {t("actionButton.stopPassing")}
    </button>
  );

  if (dock.kind === "none") {
    return showTargetPicker ? (
      <AttackTargetPicker
        validTargets={validAttackTargets}
        validTargetsByAttacker={validAttackTargetsByAttacker}
        selectedAttackers={selectedAttackers}
        initialAssignments={attackTargetAssignments}
        onConfirm={handleTargetPickerConfirm}
        onCancel={() => setShowTargetPicker(false)}
      />
    ) : null;
  }

  return (
    <>
      <div className={panelClassName} data-action-button-panel>
        {dock.kind === "attackers" && dock.mine && (
          <>
            {(!attackSupport || attackSupport.verdict === "unavailable") && (
              <div role="status" className="basis-full text-xs text-slate-200">
                {attackPreviewState === "unavailable"
                  ? t("actionButton.attackPreviewUnavailable")
                  : t("actionButton.attackPreviewPending")}
                <button onClick={retryAttackDraftSupport} className="ml-2 underline">
                  {t("actionButton.retryAttackPreview")}
                </button>
              </div>
            )}
            {selectedAttackers.length > 0 && (
              <button
                disabled={actionBlocked}
                onClick={handleClearAttackers}
                className={gameButtonClass({ tone: "neutral", size: "md", solid: true, disabled: actionBlocked, className: secondaryButtonClass })}
              >
                {t("actionButton.clearAttackers")}
              </button>
            )}
            {selectedAttackers.length === 0 && !hasAutoPass && (
              <button
                disabled={attacksBlocked || (!validateAttacksOnSubmit && !draftCanSubmit(attackSupport?.verdict))}
                onClick={() => handleSkipConfirm("attackers")}
                className={gameButtonClass({ tone: "slate", size: "md", solid: true, disabled: actionBlocked, className: secondaryButtonClass })}
              >
                {skipArmed === "attackers"
                  ? t("actionButton.attackWithNoneConfirm")
                  : t("actionButton.attackWithNone")}
              </button>
            )}
            {/* An armed auto-pass keeps its Stop passing control while
                attackers are being chosen: picking attackers is not a reason
                to lose the only way out of the session. */}
            {hasAutoPass && stopPassingButton}
            {selectedAttackers.length > 0 ? (
              <button
                disabled={attacksBlocked}
                onClick={handleConfirmAttackers}
                className={gameButtonClass({ tone: "emerald", size: "lg", solid: true, disabled: attacksBlocked, className: primaryButtonClass })}
              >
                {validateAttacksOnSubmit ? t("actionButton.validateAttackers")
                  : t("actionButton.confirmAttackers", { count: selectedAttackers.length })}
              </button>
            ) : (
              <button
                disabled={actionBlocked}
                onClick={() => selectAllAttackers(validAttackerIds)}
                className={gameButtonClass({ tone: "emerald", size: "lg", solid: true, disabled: actionBlocked, className: primaryButtonClass })}
              >
                {t("actionButton.attackWithAll")}
              </button>
            )}
          </>
        )}

        {dock.kind === "attackers" && !dock.mine && (
          <>
            <button
              disabled
              className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: true, className: primaryButtonClass })}
            >
              {t("actionButton.waiting")}
            </button>
            {/* The opponent's attack step pauses an armed auto-pass but does
                not end it: an armed session keeps its only way out. */}
            {hasAutoPass && stopPassingButton}
          </>
        )}

        {dock.kind === "blockers" && dock.mine && (
          <>
            {(!blockSupport || blockSupport.verdict === "unavailable") && (
              <div role="status" className="basis-full text-xs text-slate-200">
                {blockPreviewState === "unavailable"
                  ? t("actionButton.blockPreviewUnavailable", { defaultValue: "Block preview unavailable. Submit for engine validation, or retry." })
                  : t("actionButton.blockPreviewPending", { defaultValue: "Checking block draft. You can keep editing." })}
                {blockPreviewState === "unavailable" && (
                  <button onClick={retryBlockDraftSupport} className="ml-2 underline">
                    {t("actionButton.retryBlockPreview", { defaultValue: "Retry block preview" })}
                  </button>
                )}
              </div>
            )}
            {blockerPairs.length > 0 && (
              <button
                disabled={actionBlocked}
                onClick={handleClearBlockers}
                className={gameButtonClass({ tone: "neutral", size: "md", solid: true, disabled: actionBlocked, className: secondaryButtonClass })}
              >
                {t("actionButton.resetBlocks")}
              </button>
            )}
            {hasAutoPass && stopPassingButton}
            {blockerPairs.length > 0 ? (
              <button
                disabled={blocksBlocked}
                onClick={handleConfirmBlockers}
                className={gameButtonClass({ tone: "emerald", size: "lg", solid: true, disabled: blocksBlocked, className: primaryButtonClass })}
              >
                {validateBlocksOnSubmit
                  ? t("actionButton.validateBlockers", { defaultValue: "Submit Blockers for Validation" })
                  : t("actionButton.confirmBlockers", { count: blockerPairs.length })}
              </button>
            ) : (
              <button
                disabled={blocksBlocked}
                onClick={() => handleSkipConfirm("blockers")}
                className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: blocksBlocked, className: primaryButtonClass })}
              >
                {skipArmed === "blockers"
                  ? t("actionButton.blockWithNoneConfirm")
                  : t("actionButton.blockWithNone")}
              </button>
            )}
            {pendingBlocker !== null && (
              <div className="absolute bottom-full right-0 mb-3 whitespace-nowrap rounded-[8px] border border-cyan-300/25 bg-cyan-950/95 px-4 py-2 text-sm font-medium text-cyan-100 shadow-lg">
                {t("actionButton.selectAttackerForBlocker")}
              </div>
            )}
          </>
        )}

        {dock.kind === "blockers" && !dock.mine && (
          <>
            <button
              disabled
              className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: true, className: primaryButtonClass })}
            >
              {t("actionButton.waiting")}
            </button>
            {/* Same rule on the opponent's block step: the session stays
                armed and must remain stoppable. */}
            {hasAutoPass && stopPassingButton}
          </>
        )}

        {dock.kind === "priority" && dock.mine && (
          <>
            {canCompanionToHand && (
              <button
                disabled={actionBlocked}
                onClick={() => dispatchAction({ type: "CompanionToHand" })}
                className={gameButtonClass({ tone: "amber", size: "md", solid: true, disabled: actionBlocked, className: secondaryButtonClass })}
              >
                {t("actionButton.companionToHand")}
              </button>
            )}
            {/* CR 116.2c: pay a continuous effect's printed termination cost.
                No timing gate — the engine offers this at any priority window
                for as long as the effect lives and the cost is payable. */}
            {endContinuousEffectOffers.map((offer) => (
              <button
                key={offer.data.group}
                disabled={actionBlocked}
                onClick={() => dispatchAction(offer)}
                className={gameButtonClass({
                  tone: "amber",
                  size: "md",
                  solid: true, disabled: actionBlocked,
                  className: secondaryButtonClass,
                })}
              >
                <span className="inline-flex items-center gap-1">
                  {t("actionButton.endContinuousEffect", { source: offer.data.source_name })}
                  <ManaCostSymbols cost={offer.data.cost} size="xs" />
                </span>
              </button>
            ))}
            {hasAutoPass ? stopPassingButton : (
              <button
                disabled={actionBlocked}
                onClick={() =>
                  dispatchAction({
                    type: "SetAutoPass",
                    data: { mode: { type: "ArmTurnBoundary", until: "EndOfCurrentTurn" } },
                  })
                }
                aria-describedby={passToEndTooltipId}
                className={`group relative ${gameButtonClass({ tone: "slate", size: "md", solid: true, disabled: actionBlocked, className: secondaryButtonClass })}`}
              >
                <span className="flex items-center gap-1">
                  {t("actionButton.passTurn")}
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4">
                    <path fillRule="evenodd" d="M2 10a.75.75 0 0 1 .75-.75h12.59l-2.1-1.95a.75.75 0 1 1 1.02-1.1l3.5 3.25a.75.75 0 0 1 0 1.1l-3.5 3.25a.75.75 0 1 1-1.02-1.1l2.1-1.95H2.75A.75.75 0 0 1 2 10Z" clipRule="evenodd" />
                  </svg>
                </span>
                <GameplayTooltip id={passToEndTooltipId} className="w-56">
                  {t("actionButton.passToEndTooltip")}
                </GameplayTooltip>
              </button>
            )}
            {dock.stack && (
              <button
                disabled={actionBlocked}
                onClick={() => {
                  void dispatchResolveAll(playerId);
                }}
                aria-describedby={resolveAllTooltipId}
                className={gameButtonClass({ tone: "slate", size: "md", solid: true, disabled: actionBlocked, className: `${secondaryButtonClass} group relative` })}
              >
                {t("actionButton.resolveAll")}
                <GameplayTooltip id={resolveAllTooltipId}>
                  {t("actionButton.resolveAllTooltip")}
                </GameplayTooltip>
              </button>
            )}
            {/* Enter and Space activate natively; F belongs to the board. */}
            <button
              disabled={actionBlocked || !canPass}
              onClick={() => void dispatchAction({ type: "PassPriority" }).catch(() => undefined)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") event.stopPropagation();
              }}
              aria-describedby={priorityTooltipId}
              aria-keyshortcuts="Space Enter"
              className={gameButtonClass({
                tone: !destination || destination.type === "Unknown" || resolves ? "emerald" : destination.type === "NextTurn" ? "amber" : "blue",
                size: "lg", solid: true, disabled: actionBlocked || !canPass,
                className: `${primaryButtonClass} group relative ${attentionClass}`,
              })}
            >
              <span className="flex flex-col items-center">
                <span>{!destination || destination.type === "Unknown"
                  ? t("actionButton.pass")
                  : destination.type === "Resolve"
                    ? t("actionButton.resolve")
                    : t(`passDestination.${destination.type === "Step" ? destination.data : "NextTurn"}`)}</span>
                <span aria-hidden className="text-[10px] font-medium opacity-80">
                  {t("actionButton.passHint")}
                </span>
              </span>
              <GameplayTooltip id={priorityTooltipId}>
                {resolves ? t("actionButton.resolveTooltip") : t("actionButton.priorityTooltip")}
              </GameplayTooltip>
            </button>
          </>
        )}

        {dock.kind === "priority" && !dock.mine && (
          <button
            disabled
            className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: true, className: primaryButtonClass })}
          >
            {t("actionButton.waiting")}
          </button>
        )}

        {dock.kind === "assignDamage" && (
          <>
            <button
              disabled
              className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: true, className: primaryButtonClass })}
            >
              {dock.mine ? (
                <span className="flex flex-col items-center">
                  <span>{t("stateDisplay.decision.assignDamage.you")}</span>
                  <span aria-hidden className="text-[10px] font-medium opacity-70">
                    {t("stateDisplay.status.inDialog")}
                  </span>
                </span>
              ) : t("actionButton.waiting")}
            </button>
            {/* The damage dialog is forced, but the armed session outlives it:
                never strand the player inside a pass they cannot stop. */}
            {hasAutoPass && stopPassingButton}
          </>
        )}

        {dock.kind === "autoPass" && (
          <button
            disabled={actionBlocked}
            onClick={() => dispatchAction({ type: "CancelAutoPass" })}
            className={gameButtonClass({ tone: "amber", size: "lg", solid: true, disabled: actionBlocked, className: primaryButtonClass })}
          >
            {t("actionButton.stopPassing")}
          </button>
        )}

        {dock.kind === "resolveAllConsent" && (
          <>
            <button
              disabled
              className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: true, className: primaryButtonClass })}
            >
              <span className="flex flex-col items-center">
                <span>{t("actionButton.resolveAll")}</span>
                <span aria-hidden className="text-[10px] font-medium opacity-70">
                  {t("stateDisplay.status.inDialog")}
                </span>
              </span>
            </button>
            {/* Consent is pending, not the auto-pass: an armed session keeps
                its stop control while the other seats answer. */}
            {hasAutoPass && stopPassingButton}
          </>
        )}

        {dock.kind === "decision" && (
          <>
            <button
              disabled
              className={gameButtonClass({ tone: "slate", size: "lg", solid: true, disabled: true, className: primaryButtonClass })}
            >
              {dock.mine ? (
                <span className="flex flex-col items-center">
                  <span>{t(`stateDisplay.decision.${dock.decision}.you`)}</span>
                  <span aria-hidden className="text-[10px] font-medium opacity-70">
                    {t("stateDisplay.status.inDialog")}
                  </span>
                </span>
              ) : t("actionButton.waiting")}
            </button>
            {/* A forced decision pauses the auto-pass, but never strands it:
                the session stays armed until the player stops it. */}
            {hasAutoPass && stopPassingButton}
          </>
        )}
      </div>

      {showTargetPicker && (
        <AttackTargetPicker
          validTargets={validAttackTargets}
          validTargetsByAttacker={validAttackTargetsByAttacker}
          selectedAttackers={selectedAttackers}
          initialAssignments={attackTargetAssignments}
          onConfirm={handleTargetPickerConfirm}
          onCancel={() => setShowTargetPicker(false)}
        />
      )}
    </>
  );
}
