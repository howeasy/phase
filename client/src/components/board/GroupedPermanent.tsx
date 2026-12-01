import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useReducedMotion } from "framer-motion";
import { tokenBadgeDelay } from "../../animation/tokenArrival.ts";
import type { AttackerInfo, GameObject, ObjectId, WaitingFor } from "../../adapter/types.ts";
import { dispatchAction } from "../../game/dispatch.ts";
import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { useIsPendingChoiceSource } from "../../hooks/useIsPendingChoiceSource.ts";
import { usePerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { useLiveElementRects } from "../../hooks/useLiveElementRects.ts";
import { submissionForPrompt } from "../../viewmodel/promptSubmission.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import type { GroupedPermanent as GroupedPermanentType } from "../../viewmodel/battlefieldProps";
import {
  boardChoiceMaxSelection,
  boardChoiceSelectedPower,
  buildBoardChoiceAction,
  canConfirmBoardChoice,
  getBoardChoiceView,
  getWaitingForObjectChoiceIds,
  isBoardChoiceImmediate,
  type BoardChoiceView,
} from "../../viewmodel/gameStateView.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import {
  ATTACK_MARK,
  ATTACK_RING,
  BLOCK_MARK,
  BLOCK_RING,
  TARGET_MARK,
} from "../../viewmodel/boardAffordance.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { blockEditTargets, canPickBlocker, replaceBlockGroup, useBlockDraft } from "../../game/choiceDraft";
import { blockTargetSelection, partitionBlockTargets } from "../../utils/combat.ts";
import { useBoardInteractionState } from "./BoardInteractionContext.tsx";
import { getFrameGradient } from "../card/cardFrame.ts";
import { MeldedCardFrame } from "./MeldedCardFrame.tsx";
import { PermanentCard } from "./PermanentCard.tsx";
import { type GroupRenderMode, groupStaggerPx, type BattlefieldRowType } from "./groupRenderMode.ts";

interface GroupedPermanentProps {
  group: GroupedPermanentType;
  rowType: BattlefieldRowType;
  renderMode: GroupRenderMode;
  onExpand: () => void;
}

type PickerContext =
  | { mode: "attackers" | "blockers" | "equip" | "target" | "tap"; eligibleIds: ObjectId[] }
  | { mode: "boardChoice"; eligibleIds: ObjectId[]; choice: BoardChoiceView }
  | { mode: "blockTargets"; eligibleIds: ObjectId[]; blockerId: ObjectId };

/** One card's width in the fan view: readable, and growing with the screen. */
const FAN_CARD_W = "clamp(72px, 11vw, calc(160px * var(--screen-scale, 1)))";
const COLLAPSED_PICKER_WIDTH_PX = 208;
const COLLAPSED_PICKER_GAP_PX = 8;
const COLLAPSED_PICKER_VIEWPORT_PADDING_PX = 8;

interface CollapsedPickerPosition {
  top: number | "auto";
  bottom: number | "auto";
  left: number;
  width: number;
  maxHeight: number;
}

export const GroupedPermanentDisplay = memo(function GroupedPermanentDisplay({
  group,
  rowType,
  renderMode,
  onExpand,
}: GroupedPermanentProps) {
  const { t } = useTranslation("game");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [fanOpen, setFanOpen] = useState(false);
  const dismissPreview = useUiStore((s) => s.dismissPreview);
  const collapsedAnchorRef = useRef<HTMLDivElement | null>(null);
  const fanTriggerRef = useRef<HTMLButtonElement | null>(null);
  const fanCloseRef = useRef<HTMLButtonElement | null>(null);
  const { offer, assignments: blockerAssignments, canAct: canActForWaitingState } = useBlockDraft();
  const { assignments: blockEditAssignments } = useBlockDraft(true);
  const battlefieldCardDisplay = usePreferencesStore((s) => s.battlefieldCardDisplay);
  const tapRotation = usePreferencesStore((s) => s.tapRotation);
  const pace = usePreferencesStore(s => s.animationSpeedMultiplier * s.pacingMultipliers.effects);
  const combatPace = usePreferencesStore(s => s.animationSpeedMultiplier * s.pacingMultipliers.combat);
  const reduceMotion = useReducedMotion();
  const sheen = group.tokenFamily === undefined ? undefined : { "--token-group-sheen": `${2600 * pace}ms` } as CSSProperties;
  const seq = useGameStore(s => s.lastCommittedSeq);
  const [pendingTokens, setPendingTokens] = useState(0);
  useLayoutEffect(() => {
    const now = performance.now();
    const delays = pace > 0 && !reduceMotion
      ? group.ids.map(id => tokenBadgeDelay(id, seq, now, renderMode === "collapsed")).filter(delay => delay > 0)
      : [];
    setPendingTokens(delays.length);
    const timers = delays.map(delay => setTimeout(() => setPendingTokens(pending => pending - 1), delay));
    return () => timers.forEach(clearTimeout);
  }, [group.ids, pace, reduceMotion, seq, renderMode]);
  const combatMode = useUiStore((s) => s.combatMode);
  const selectedAttackers = useUiStore((s) => s.selectedAttackers);
  const setGroupSelectedAttackers = useUiStore((s) => s.setGroupSelectedAttackers);
  const pendingBlocker = useUiStore((s) => offer ? s.pendingBlocker : null);
  const combatClickHandler = useUiStore((s) => s.combatClickHandler);
  const selectedCardIds = useUiStore((s) => s.selectedCardIds);
  const setGroupSelectedCards = useUiStore((s) => s.setGroupSelectedCards);
  const waitingFor = useGameStore((s) => s.waitingFor);
  const gameObjects = useGameStore((s) => s.gameState?.objects);
  const perspectivePlayerId = usePerspectivePlayerId();
  const isCompactHeight = useIsCompactHeight();
  const combatAttackers = useGameStore((s) => s.gameState?.combat?.attackers);
  const manaPaymentPreviewSourceIds = useGameStore((s) => s.manaPaymentPreviewSourceIds);
  const {
    boardChoiceObjectIds,
    committedAttackerIds,
    committedBlockerIds,
    validAttackerIds,
    validTargetObjectIds,
  } = useBoardInteractionState();

  const pickerContext = useMemo<PickerContext | null>(() => {
    if (renderMode !== "collapsed") return null;

    const boardChoice = getBoardChoiceView(waitingFor, gameObjects);
    if (boardChoice && canActForWaitingState) {
      const eligibleIds = group.ids.filter((id) => boardChoiceObjectIds.has(id));
      return eligibleIds.length > 0
        ? { mode: "boardChoice", eligibleIds, choice: boardChoice }
        : null;
    }

    // The engine's prompt is already viewer-scoped, so `canActForWaitingState`
    // (which resolves the REAL seat, including the CR 723 turn-control
    // controller) is the whole gate. Comparing `data.player` to the real seat
    // would refuse a prompt the engine addressed to the piloted player.
    if (!canActForWaitingState) return null;

    if (combatMode === "attackers" && waitingFor?.type === "DeclareAttackers") {
      const eligibleIds = group.ids.filter((id) => validAttackerIds.has(id));
      return eligibleIds.length > 0 ? { mode: "attackers", eligibleIds } : null;
    }

    if (combatMode === "blockers" && waitingFor?.type === "DeclareBlockers" && pendingBlocker !== null) {
      // A pile of ATTACKERS with a blocker pending: assign that blocker onto
      // one or more members (CollapsedGroupPicker's blockTargets mode). Never
      // matches the same group as the own-blockers branch below — a group is
      // per controller, and attackers and this defender's blockers belong to
      // different controllers.
      const validTargetsForPending = new Set(blockEditTargets(offer, blockEditAssignments, pendingBlocker));
      const held = blockEditAssignments.get(pendingBlocker);
      const eligibleIds = group.ids.filter((id) => validTargetsForPending.has(id) || held?.has(id));
      // CR 509.1d-f: an editable candidate is one the engine offers this
      // blocker; a paid block is still a proposal, and the exact preview decides
      // it. Requiring a proved free addition hid this picker under every block
      // tax and while the frontier was still pending.
      if (eligibleIds.length > 0) {
        return { mode: "blockTargets", eligibleIds, blockerId: pendingBlocker };
      }
    }

    if (combatMode === "blockers" && waitingFor?.type === "DeclareBlockers" && combatClickHandler) {
      const eligibleIds = group.ids.filter((id) => canPickBlocker(offer, blockEditAssignments, id));
      return eligibleIds.length > 0 ? { mode: "blockers", eligibleIds } : null;
    }

    if (waitingFor?.type === "EquipTarget") {
      const validEquipTargetIds = new Set(waitingFor.data.valid_targets);
      const eligibleIds = group.ids.filter((id) =>
        validEquipTargetIds.has(id) && validTargetObjectIds.has(id),
      );
      return eligibleIds.length > 0 ? { mode: "equip", eligibleIds } : null;
    }

    const objectChoiceIds = new Set(getWaitingForObjectChoiceIds(waitingFor));
    const targetEligibleIds = group.ids.filter((id) =>
      objectChoiceIds.has(id) && validTargetObjectIds.has(id),
    );
    if (targetEligibleIds.length > 0) {
      return { mode: "target", eligibleIds: targetEligibleIds };
    }

    if (waitingFor?.type === "PayCost" && waitingFor.data.kind.type === "TapCreatures") {
      const tappableIds = new Set(waitingFor.data.choices);
      const eligibleIds = group.ids.filter((id) => tappableIds.has(id));
      return eligibleIds.length > 0 ? { mode: "tap", eligibleIds } : null;
    }

    return null;
  }, [
    blockEditAssignments,
    offer,
    boardChoiceObjectIds,
    canActForWaitingState,
    combatClickHandler,
    combatMode,
    gameObjects,
    group.ids,
    pendingBlocker,
    renderMode,
    validAttackerIds,
    validTargetObjectIds,
    waitingFor,
  ]);

  useEffect(() => {
    if (renderMode !== "collapsed" || !pickerContext || pickerContext.eligibleIds.length === 0) {
      setPickerOpen(false);
    }
  }, [group.ids, pickerContext, renderMode, waitingFor]);

  const selectedAttackerCount = group.ids.filter((id) => selectedAttackers.includes(id)).length;
  const selectedTapCount = group.ids.filter((id) => selectedCardIds.includes(id)).length;
  const assignedBlockerCount = group.ids.filter((id) => blockerAssignments.has(id)).length;
  // A blocker picked from this pile but not yet assigned to an attacker is
  // already "picked", not a candidate: the pile keeps the solid sky ring.
  const hasPendingBlocker =
    combatMode === "blockers"
    && pendingBlocker !== null
    && group.ids.includes(pendingBlocker);
  const committedAttackerCount = group.ids.filter((id) => committedAttackerIds.has(id)).length;
  // CR 509.1a: the engine's committed blocks survive the UI's own
  // `blockerAssignments` reset, so a pile of committed blockers keeps its mark.
  const committedBlockerCount = group.ids.filter((id) => committedBlockerIds.has(id)).length;
  const canOpenPicker = pickerContext != null;

  const isPendingChoiceSource = useIsPendingChoiceSource(group.ids[0], group.ids);
  const hasPendingAbilityChoice = useUiStore((s) => s.pendingAbilityChoice != null);
  // The full-screen fan covers confirmations, even for another pile. Close
  // before paint and refuse reopening until the chooser is dismissed; for
  // this pile's chooser that also leaves exactly one source-ring surface.
  useLayoutEffect(() => {
    if (fanOpen && hasPendingAbilityChoice) setFanOpen(false);
  }, [fanOpen, hasPendingAbilityChoice]);
  // One colour per meaning for the pile too. Solid orange/sky are picked or
  // committed attackers/blockers; dashed orange/sky are the same declaration
  // step offering a member; dashed lime is every other pick the pile can answer.
  const aggregateRingClass =
    isPendingChoiceSource ? "" : selectedAttackerCount > 0 || committedAttackerCount > 0
      ? ATTACK_RING
      : assignedBlockerCount > 0 || committedBlockerCount > 0 || hasPendingBlocker
        ? BLOCK_RING
        : selectedTapCount > 0
          ? "ring-2 ring-emerald-400 shadow-[0_0_14px_4px_rgba(52,211,153,0.55)]"
          : pickerContext?.mode === "attackers"
            ? ATTACK_MARK
            : pickerContext?.mode === "blockers"
              ? BLOCK_MARK
                : canOpenPicker
                  ? TARGET_MARK
                  : "";

  const attacking = selectedAttackerCount > 0 || committedAttackerCount > 0;
  const representativeObject = gameObjects?.[group.ids[0]];
  const isStackTapped = representativeObject?.tapped ?? false;
  const stackTapAngle = isCompactHeight ? 12 : tapRotation === "mtga" ? 17 : 90;
  const stackFrame = getFrameGradient(representativeObject?.color ?? []);

  // Inline (− n / max + All) controls: every mode the pile can answer by
  // quantity. Modes whose answer is a specific member (target, equip, blockers,
  // block-target stacks, an immediate board action) keep the detailed picker
  // button, because "first N" cannot express them.
  const inlinePicker: { count: number; max: number; onChange: (count: number) => void } | null = (() => {
    if (!pickerContext || renderMode !== "collapsed") return null;
    const eligible = pickerContext.eligibleIds;
    if (pickerContext.mode === "attackers") {
      return {
        count: eligible.filter((id) => selectedAttackers.includes(id)).length,
        max: eligible.length,
        onChange: (count) => setGroupSelectedAttackers(group.ids, eligible.slice(0, count)),
      };
    }
    if (pickerContext.mode === "tap"
      && waitingFor?.type === "PayCost"
      && waitingFor.data.kind.type === "TapCreatures") {
      const groupIdSet = new Set(group.ids);
      const selectedOutsideGroup = selectedCardIds.filter((id) => !groupIdSet.has(id)).length;
      const max = Math.min(
        eligible.length,
        Math.max(0, waitingFor.data.count - selectedOutsideGroup),
      );
      return {
        count: Math.min(
          eligible.filter((id) => selectedCardIds.includes(id)).length,
          max,
        ),
        max,
        onChange: (count) => setGroupSelectedCards(group.ids, eligible.slice(0, count)),
      };
    }
    if (pickerContext.mode === "boardChoice" && !isBoardChoiceImmediate(pickerContext.choice)) {
      const choice = pickerContext.choice;
      const selectedForChoice = selectedCardIds.filter((id) => choice.objectIds.includes(id));
      const selectedInGroup = eligible.filter((id) => selectedCardIds.includes(id));
      const selectedOutsideGroup = Math.max(0, selectedForChoice.length - selectedInGroup.length);
      const maxSelection = boardChoiceMaxSelection(choice);
      const max = Math.min(
        eligible.length,
        maxSelection == null ? eligible.length : Math.max(0, maxSelection - selectedOutsideGroup),
      );
      return {
        count: Math.min(selectedInGroup.length, max),
        max,
        onChange: (count) => setGroupSelectedCards(group.ids, eligible.slice(0, count)),
      };
    }
    return null;
  })();
  const showStackControls = renderMode === "collapsed" && pickerContext != null && !fanOpen && !pickerOpen;

  useEffect(() => {
    if (!canOpenPicker || renderMode !== "collapsed") setFanOpen(false);
  }, [canOpenPicker, renderMode]);

  useEffect(() => {
    if (fanOpen) fanCloseRef.current?.focus();
  }, [fanOpen]);

  useEffect(() => {
    if (!fanOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setFanOpen(false);
      fanTriggerRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [fanOpen]);

  if (renderMode === "single") {
    // SHOULD-FIX #1 (singleton trap): getGroupRenderMode returns "single" for
    // count <= 1, which normally renders no count badge. The ∞ semantics are
    // COUNT-INDEPENDENT (an accepted object-growth pile is ∞ regardless of how many
    // members are currently visible), so a single-member pile must still show ∞.
    if (group.isUnboundedPile) {
      return (
        <div className="relative">
          <PermanentCard objectId={group.ids[0]} />
          <span className="absolute left-1 top-1 z-[60] flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white ring-1 ring-gray-500">
            ∞
          </span>
        </div>
      );
    }
    if (group.representative?.isMelded) {
      return (
        <MeldedCardFrame>
          <PermanentCard objectId={group.ids[0]} />
        </MeldedCardFrame>
      );
    }
    return <PermanentCard objectId={group.ids[0]} />;
  }

  if (renderMode === "expanded" || renderMode === "forcedExpanded") {
    return (
      <div className="relative flex flex-wrap items-end gap-1" data-token-sheen-ms={sheen && 2600 * pace} style={sheen}>
        {group.ids.map((id) => (
          <PermanentCard key={id} objectId={id} />
        ))}
        {/* Collapse affordance anchored to the same screen position the
            expand badge occupied before expansion, so users return to a
            stacked group via the spot they clicked to expand it. */}
        {renderMode === "expanded" && (
          <button
            type="button"
            onClick={onExpand}
            className="game-scaled-chrome absolute left-1 top-1 z-[60] flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white ring-1 ring-gray-500 transition-colors hover:bg-black"
            aria-label={t("permanent.collapseGroup", { name: group.name })}
            title={t("permanent.collapseGroup", { name: group.name })}
          >
            {group.isUnboundedPile ? "∞" : group.count - pendingTokens}
          </button>
        )}
      </div>
    );
  }

  if (renderMode === "collapsed") {
    const stepPx = isCompactHeight ? 12 : 30;
    const upward = representativeObject?.controller === perspectivePlayerId;
    const stackTransform = [
      attacking ? `translateY(${upward ? -stepPx : stepPx}px)` : "",
      isStackTapped ? `rotate(${stackTapAngle}deg)` : "",
    ].filter(Boolean).join(" ");
    const countLabel = group.isUnboundedPile ? "∞" : `×${group.count - pendingTokens}`;
    const closeFan = () => {
      setFanOpen(false);
      fanTriggerRef.current?.focus();
    };
    return (
      <div
        data-group-stack="true"
        data-group-root={group.ids[0]}
        data-token-sheen-ms={sheen && 2600 * pace}
        style={sheen}
        data-group-tapped={isStackTapped ? "true" : undefined}
        data-group-attacking={attacking ? "true" : undefined}
        className={`group/stack relative inline-flex flex-col items-center ${canOpenPicker || attacking ? "z-40" : ""}`}
      >
        {/* Only the pile turns/steps; the fan trigger and the picking controls
            stay upright and readable beside it. */}
        <div
          ref={collapsedAnchorRef}
          data-group-visual="true"
          data-group-anchor={group.ids[0]}
          className="relative inline-flex flex-col items-center transition-[transform,filter] motion-reduce:transition-none"
          style={{
            transitionDuration: `${reduceMotion ? 0 : 220 * combatPace}ms`,
            transitionTimingFunction: "cubic-bezier(.3,.8,.3,1)",
            transform: stackTransform || undefined,
            filter: isStackTapped ? "saturate(0.55) brightness(0.72)" : undefined,
          }}
        >
          <div className="relative inline-flex">
          {group.count > 2 && (
            <div
              aria-hidden
              data-group-under-card="2"
              className="absolute inset-0 rounded-lg border border-black/80 shadow-sm transition-transform motion-reduce:transition-none translate-x-[8px] -translate-y-[8px] group-hover/stack:translate-x-[14px] group-hover/stack:-translate-y-[14px]"
              style={{ background: stackFrame, filter: "brightness(0.4)", transitionDuration: `${180 * pace}ms`, transitionTimingFunction: "ease" }}
            />
          )}
          {group.count > 1 && (
            <div
              aria-hidden
              data-group-under-card="1"
              className="absolute inset-0 rounded-lg border border-black/80 shadow-sm transition-transform motion-reduce:transition-none translate-x-[4px] -translate-y-[4px] group-hover/stack:translate-x-[7px] group-hover/stack:-translate-y-[7px]"
              style={{ background: stackFrame, filter: "brightness(0.55)", transitionDuration: `${180 * pace}ms`, transitionTimingFunction: "ease" }}
            />
          )}
          {/* `flex`: a block here adds a text line's descent under the card, so
              the pile sat high and its ring hung below the face. */}
          <div className={`relative z-10 flex rounded-lg ${aggregateRingClass}`}>
            <PermanentCard
              objectId={group.ids[0]}
              coveredIds={group.ids}
              movesWithPile
              tapRotationHandledByParent
              onPrimaryClickOverride={canOpenPicker ? () => setPickerOpen(true) : undefined}
            />
            {aggregateRingClass && (
              <div
                aria-hidden
                className={`pointer-events-none absolute inset-[-3px] z-30 rounded-xl ${aggregateRingClass}`}
              />
            )}
            {attacking && !isPendingChoiceSource && (
              <div
                aria-hidden
                data-group-attack-rim="true"
                className="pointer-events-none absolute inset-0 z-20 rounded-lg"
                style={{ boxShadow: "0 0 0 3px #ff8a3d, 0 0 22px 4px rgba(255,138,61,0.55)" }}
              />
            )}
          </div>
          {/* Gold ×N, twinning the P/T box. Clicking it expands, exactly where
              the black corner badge used to be the expand control. */}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onExpand();
            }}
            className={`absolute bottom-0 z-30 flex min-w-[calc(var(--card-w, 64px)*0.27)] items-center justify-center rounded-md border border-black bg-gradient-to-b from-[#26304f] to-[#0a0f20] px-1 font-bold leading-none text-amber-300 shadow-[0_0_0_1px_#f6c453,0_3px_6px_rgba(0,0,0,0.55)] transition-transform hover:scale-105 motion-reduce:transition-none ${
              representativeObject?.loyalty != null ? "right-0" : "left-0"
            }`}
            style={{
              transitionDuration: `${180 * pace}ms`,
              fontSize: "clamp(8px, calc(var(--card-h, 88px) * 0.095), calc(12px * var(--screen-scale)))",
              paddingBlock: "clamp(1px, calc(var(--card-h, 88px) * 0.012), calc(2px * var(--screen-scale)))",
            }}
            aria-label={t("permanent.expandGroup", { name: group.name })}
          >
            {countLabel}
          </button>
          {attacking && (
            <span
              aria-hidden
              data-group-attack-flag="true"
              data-row-overlay=""
              style={{ zoom: "var(--screen-scale)" }}
              className="absolute left-1/2 top-[-11px] z-30 grid h-[22px] w-[26px] -translate-x-1/2 place-items-center rounded-md bg-[#ff8a3d] shadow-[0_2px_6px_rgba(0,0,0,0.6)]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2a1000" strokeWidth="2.6">
                <path d="M20 4 8 16M20 4h-6M20 4v6M5 13l6 6M4 20l3-3" />
              </svg>
            </span>
          )}
          </div>
        </div>

        {(canOpenPicker || group.tokenFamily !== undefined) && (
          <button
            ref={fanTriggerRef}
            type="button"
            disabled={hasPendingAbilityChoice}
            // The pile's card preview opens beside the pointer, over this
            // button; reaching for the button puts it away.
            onPointerEnter={dismissPreview}
            onClick={(event) => {
              event.stopPropagation();
              if (hasPendingAbilityChoice) return;
              dismissPreview();
              setPickerOpen(false);
              setFanOpen(true);
            }}
            className="absolute -right-3 -top-3 z-40 flex h-7 w-7 items-center justify-center rounded-lg border border-slate-500 bg-slate-950 text-slate-200 opacity-0 shadow-[0_2px_8px_rgba(0,0,0,0.65)] transition-opacity duration-150 group-hover/stack:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none"
            style={{ zoom: "var(--screen-scale)", transitionDuration: `${150 * pace}ms` }}
            aria-label={t("permanent.fanOpen", { name: group.name })}
            title={t("permanent.fanOpen", { name: group.name })}
            aria-haspopup="dialog"
            aria-expanded={fanOpen}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <rect x="9" y="4" width="8" height="14" rx="2" />
              <path d="M6 6 3 8l4 12 3-1M20 6l1 2-3 11" />
            </svg>
          </button>
        )}

        {showStackControls && (
          <PileControls objectId={group.ids[0]}>
            {inlinePicker && (
              <div
                role="group"
                aria-label={t("permanent.chooseToken", { name: group.name })}
                className="flex items-center overflow-hidden whitespace-nowrap rounded-lg border border-amber-300 bg-slate-950/95 text-white shadow-[0_6px_14px_rgba(0,0,0,0.55)]"
              >
                <button
                  type="button"
                  aria-label="-1"
                  disabled={inlinePicker.count <= 0}
                  onClick={(event) => {
                    event.stopPropagation();
                    inlinePicker?.onChange(inlinePicker.count - 1);
                  }}
                  className="h-7 min-w-7 px-1 text-sm font-bold hover:bg-slate-800 disabled:opacity-40"
                >
                  −
                </button>
                <b className="min-w-11 px-1 text-center text-[11px] tabular-nums text-amber-100">
                  {inlinePicker.count} / {inlinePicker.max}
                </b>
                <button
                  type="button"
                  aria-label="+1"
                  disabled={inlinePicker.count >= inlinePicker.max}
                  onClick={(event) => {
                    event.stopPropagation();
                    inlinePicker?.onChange(inlinePicker.count + 1);
                  }}
                  className="h-7 min-w-7 px-1 text-sm font-bold hover:bg-slate-800 disabled:opacity-40"
                >
                  +
                </button>
                <button
                  type="button"
                  disabled={inlinePicker.count >= inlinePicker.max}
                  onClick={(event) => {
                    event.stopPropagation();
                    inlinePicker?.onChange(inlinePicker.max);
                  }}
                  className="h-7 border-l border-slate-600 px-2 text-[10px] font-bold hover:bg-slate-800 disabled:opacity-40"
                >
                  {t("permanent.pickAll")}
                </button>
              </div>
            )}
            {(!inlinePicker || pickerContext?.mode === "boardChoice") && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setPickerOpen(true);
                }}
                className="rounded-full border border-amber-300 bg-slate-950/95 px-2 py-1 text-[10px] font-extrabold uppercase leading-none text-amber-200 shadow-[0_4px_10px_rgba(0,0,0,0.55)] hover:bg-slate-800"
                aria-label={t("permanent.chooseToken", { name: group.name })}
                aria-expanded={pickerOpen}
              >
                {t("permanent.pick")}
              </button>
            )}
          </PileControls>
        )}

        {pickerOpen && pickerContext && !fanOpen && (
          <CollapsedGroupPicker
            anchorEl={collapsedAnchorRef.current}
            anchorTransform={stackTransform}
            context={pickerContext}
            group={group}
            selectedAttackers={selectedAttackers}
            selectedCardIds={selectedCardIds}
            setGroupSelectedAttackers={setGroupSelectedAttackers}
            setGroupSelectedCards={setGroupSelectedCards}
            waitingFor={waitingFor}
            combatAttackers={combatAttackers}
            combatClickHandler={combatClickHandler}
            onClose={() => setPickerOpen(false)}
          />
        )}

        {fanOpen && !hasPendingAbilityChoice && createPortal(
          <div
            className="fixed inset-0 z-[95] flex flex-col items-center justify-center gap-3 bg-[rgba(4,7,18,0.82)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            role="dialog"
            aria-modal="true"
            aria-label={t("permanent.fanTitle", { total: group.count, name: group.name })}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex max-h-[85vh] w-full max-w-[min(100%,calc(1280px*var(--screen-scale,1)))] flex-col gap-2 rounded-xl border border-slate-600 bg-slate-950/96 p-3 shadow-2xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate font-bold text-white">
                  {group.isUnboundedPile ? "∞" : group.ids.length} × {group.name}
                </h3>
                <button
                  ref={fanCloseRef}
                  type="button"
                  onClick={closeFan}
                  className="shrink-0 rounded-lg border border-slate-500 bg-slate-800 px-3 py-1 text-xs font-bold uppercase text-white hover:bg-slate-700"
                >
                  {t("permanent.close")}
                </button>
              </div>
              <div
                data-testid="group-fan-grid"
                // Wrapped at the cards' own width: a fixed column track would
                // lay one card over the next once a card outgrew it.
                className="flex max-h-[70vh] min-h-0 flex-wrap content-start justify-center gap-4 overflow-y-auto overscroll-contain p-3"
                style={{
                  "--card-w": FAN_CARD_W,
                  "--card-h": `calc(${FAN_CARD_W} * 1.4)`,
                  "--art-crop-w": FAN_CARD_W,
                  "--art-crop-h": `calc(${FAN_CARD_W} * 0.75)`,
                } as CSSProperties}
              >
                {group.ids.map((id, index) => (
                  <div
                    key={id}
                    role="button"
                    tabIndex={0}
                    data-fan-member={id}
                    aria-label={t("permanent.fanMember", { name: group.name, index: index + 1 })}
                    className="relative rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
                    onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      event.currentTarget
                        .querySelector<HTMLElement>("[data-card-hover]")
                        ?.click();
                    }}
                  >
                    <PermanentCard objectId={id} fanPreview />
                  </div>
                ))}
              </div>
              {inlinePicker && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={inlinePicker.count >= inlinePicker.max}
                    onClick={() => inlinePicker?.onChange(inlinePicker.max)}
                    className="rounded-lg border border-amber-300 bg-slate-900 px-3 py-1 text-xs font-bold text-amber-100 hover:bg-slate-800 disabled:opacity-40"
                  >
                    {t("permanent.pickAll")}
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}
      </div>
    );
  }

  const staggerPx = groupStaggerPx(rowType);

  return (
    <div
      className="relative"
      data-staggered-group=""
      data-token-sheen-ms={sheen && 2600 * pace}
      style={{
        ...sheen,
        // Reserve width for staggered cards beyond the first
        paddingRight: `${(group.count - 1) * staggerPx}px`,
      }}
    >
      {/* Each card staggered to the right, last card on top */}
      {group.ids.map((id, i) => (
        <div
          key={id}
          className="absolute top-0 flex"
          style={{
            left: `${i * staggerPx}px`,
            // A preview source must rise above unselected cards in this local
            // stacking context; its own outline cannot escape this wrapper.
            zIndex: manaPaymentPreviewSourceIds.includes(id) ? group.count + i : i,
          }}
        >
          <PermanentCard objectId={id} />
        </div>
      ))}

      {/* Invisible spacer sized to first card for layout */}
      <div
        aria-hidden="true"
        className="pointer-events-none"
        style={
          battlefieldCardDisplay === "art_crop"
            ? { width: "var(--art-crop-w)", height: "var(--art-crop-h)" }
            : { width: "var(--card-w)", height: "var(--card-h)" }
        }
      />

      {/* Count badge — sky glow during blocker mode to hint at expansion */}
      <button
        type="button"
        onClick={onExpand}
        className={`absolute left-1 top-1 z-[60] flex h-5 w-5 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white transition-colors hover:bg-black ${
          combatMode === "blockers"
            ? "ring-2 ring-sky-400 shadow-[0_0_8px_2px_rgba(56,189,248,0.6)]"
            : "ring-1 ring-gray-500"
        }`}
        aria-label={`Expand ${group.name} group`}
      >
        {group.isUnboundedPile ? "∞" : group.count - pendingTokens}
      </button>
    </div>
  );
});

/** Follow the pile's painted bounds without rotating controls or reserving row space. */
function PileControls({ objectId, children }: { objectId: ObjectId; children: ReactNode }) {
  const anchors = useMemo(() => new Map([
    ["pile", [`[data-group-anchor="${objectId}"]`]],
    ["root", [`[data-group-root="${objectId}"]`]],
  ]), [objectId]);
  const rects = useLiveElementRects(anchors);
  const pile = rects.get("pile");
  const root = rects.get("root");
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize((previous) => previous.width === width && previous.height === height ? previous : { width, height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const center = pile ? pile.left + pile.width / 2 : 0;
  const left = Math.max(8 + size.width / 2, Math.min(center, window.innerWidth - 8 - size.width / 2));
  const below = pile ? pile.top + pile.height + 4 : 0;
  const top = pile && below + size.height > window.innerHeight - 8
    ? Math.max(8, pile.top - size.height - 4) : below;
  return (
    <div ref={ref} data-row-overlay="" data-arrow-overlay=""
      className="absolute z-[75] flex max-h-[calc(100dvh-16px)] max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1 overflow-y-auto"
      style={{ top: pile && root ? top - root.top : "calc(100% + 4px)",
        left: pile && root ? left - root.left : "50%", width: "max-content" }}>
      {children}
    </div>
  );
}

interface CollapsedGroupPickerProps {
  anchorEl: HTMLElement | null;
  anchorTransform: string;
  context: PickerContext;
  group: GroupedPermanentType;
  selectedAttackers: ObjectId[];
  selectedCardIds: ObjectId[];
  setGroupSelectedAttackers: (groupIds: ObjectId[], selectedIds: ObjectId[]) => void;
  setGroupSelectedCards: (groupIds: ObjectId[], selectedIds: ObjectId[]) => void;
  waitingFor: WaitingFor | null | undefined;
  combatAttackers: AttackerInfo[] | undefined;
  combatClickHandler: ((id: ObjectId) => void) | null;
  onClose: () => void;
}

function CollapsedGroupPicker({
  anchorEl,
  anchorTransform,
  context,
  group,
  selectedAttackers,
  selectedCardIds,
  setGroupSelectedAttackers,
  setGroupSelectedCards,
  waitingFor,
  combatAttackers,
  combatClickHandler,
  onClose,
}: CollapsedGroupPickerProps) {
  const { t } = useTranslation("game");
  const objects = useGameStore((s) => s.gameState?.objects);
  const [position, setPosition] = useState<CollapsedPickerPosition | null>(null);
  const selectedAttackerCount = context.eligibleIds.filter((id) => selectedAttackers.includes(id)).length;
  const selectedTapCount = context.eligibleIds.filter((id) => selectedCardIds.includes(id)).length;

  const updatePosition = useCallback(() => {
    if (!anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const viewportPadding = COLLAPSED_PICKER_VIEWPORT_PADDING_PX;
    const width = Math.max(
      0,
      Math.min(COLLAPSED_PICKER_WIDTH_PX, window.innerWidth - viewportPadding * 2),
    );
    const left = Math.max(
      viewportPadding,
      Math.min(
        rect.left + rect.width / 2 - width / 2,
        window.innerWidth - width - viewportPadding,
      ),
    );
    const spaceBelow = window.innerHeight - rect.bottom - COLLAPSED_PICKER_GAP_PX - viewportPadding;
    const spaceAbove = rect.top - COLLAPSED_PICKER_GAP_PX - viewportPadding;
    const openUp = spaceAbove > spaceBelow;
    const maxHeight = Math.max(0, openUp ? spaceAbove : spaceBelow);

    setPosition({
      top: openUp ? "auto" : rect.bottom + COLLAPSED_PICKER_GAP_PX,
      bottom: openUp ? window.innerHeight - rect.top + COLLAPSED_PICKER_GAP_PX : "auto",
      left,
      width,
      maxHeight,
    });
  }, [anchorEl]);

  useLayoutEffect(() => {
    if (!anchorEl) return;
    let frame = 0;
    const follow = () => {
      updatePosition();
      // Measuring flushes the new transform style. Reduced motion has no
      // transition; otherwise follow the visual until its last painted pose.
      if (anchorEl.getAnimations?.().some((animation) => animation.playState === "running")) {
        frame = requestAnimationFrame(follow);
      }
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [anchorEl, anchorTransform, updatePosition]);

  useEffect(() => {
    if (!anchorEl) return undefined;
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [anchorEl, updatePosition]);

  const selectAttackerCount = (count: number) => {
    setGroupSelectedAttackers(group.ids, context.eligibleIds.slice(0, count));
  };

  const selectTapCount = (count: number) => {
    setGroupSelectedCards(group.ids, context.eligibleIds.slice(0, count));
  };

  const tapLimit = useMemo(() => {
    if (waitingFor?.type !== "PayCost" || waitingFor.data.kind.type !== "TapCreatures") {
      return 0;
    }
    const groupIdSet = new Set(group.ids);
    const selectedOutsideGroup = selectedCardIds.filter((id) => !groupIdSet.has(id)).length;
    return Math.min(context.eligibleIds.length, Math.max(0, waitingFor.data.count - selectedOutsideGroup));
  }, [context.eligibleIds.length, group.ids, selectedCardIds, waitingFor]);

  if (!anchorEl || !position) return null;

  return createPortal(
    <div
      className="fixed z-[160] overflow-y-auto overscroll-contain rounded border border-slate-500 bg-slate-950/95 p-2 text-xs text-white shadow-2xl"
      style={{
        top: position.top,
        bottom: position.bottom,
        left: position.left,
        width: position.width,
        maxHeight: position.maxHeight,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="truncate font-semibold">{group.name}</span>
        <button
          type="button"
          className="rounded px-1 text-slate-300 hover:bg-slate-800 hover:text-white"
          onClick={onClose}
        >
          {t("permanent.close")}
        </button>
      </div>
      {context.mode === "attackers" && (
        <CountPickerControls
          count={selectedAttackerCount}
          max={context.eligibleIds.length}
          onChange={selectAttackerCount}
        />
      )}
      {context.mode === "tap" && (
        <CountPickerControls
          count={Math.min(selectedTapCount, tapLimit)}
          max={tapLimit}
          onChange={selectTapCount}
        />
      )}
      {context.mode === "boardChoice" && (
        <BoardChoiceGroupControls
          choice={context.choice}
          eligibleIds={context.eligibleIds}
          groupIds={group.ids}
          objects={objects}
          selectedCardIds={selectedCardIds}
          setGroupSelectedCards={setGroupSelectedCards}
          onClose={onClose}
        />
      )}
      {context.mode === "blockTargets" && waitingFor?.type === "DeclareBlockers" && (
        <BlockTargetGroupControls
          eligibleIds={context.eligibleIds}
          blockerId={context.blockerId}
          waitingFor={waitingFor}
          combatAttackers={combatAttackers}
          objects={objects}
        />
      )}
      {context.mode === "blockers" && (
        <ObjectChoiceList
          eligibleIds={context.eligibleIds}
          onChoose={(id) => {
            combatClickHandler?.(id);
            onClose();
          }}
        />
      )}
      {context.mode === "equip" && waitingFor?.type === "EquipTarget" && (
        <ObjectChoiceList
          eligibleIds={context.eligibleIds}
          onChoose={(id) => {
            const action = submissionForPrompt(waitingFor, { Object: id });
            if (action) dispatchAction(action);
            onClose();
          }}
        />
      )}
      {context.mode === "target" && (
        <ObjectChoiceList
          eligibleIds={context.eligibleIds}
          onChoose={(id) => {
            const action = submissionForPrompt(waitingFor, { Object: id });
            if (action) dispatchAction(action);
            onClose();
          }}
        />
      )}
    </div>,
    document.body,
  );
}

interface BoardChoiceGroupControlsProps {
  choice: BoardChoiceView;
  eligibleIds: ObjectId[];
  groupIds: ObjectId[];
  objects: Record<ObjectId, GameObject> | undefined;
  selectedCardIds: ObjectId[];
  setGroupSelectedCards: (groupIds: ObjectId[], selectedIds: ObjectId[]) => void;
  onClose: () => void;
}

function BoardChoiceGroupControls({
  choice,
  eligibleIds,
  groupIds,
  objects,
  selectedCardIds,
  setGroupSelectedCards,
  onClose,
}: BoardChoiceGroupControlsProps) {
  const { t } = useTranslation("game");
  const selectedForChoice = selectedCardIds.filter((id) => choice.objectIds.includes(id));
  const selectedInGroup = eligibleIds.filter((id) => selectedCardIds.includes(id));
  const maxSelection = boardChoiceMaxSelection(choice);

  // Every eligible id in a collapsed group is visually identical to the others
  // (same name, P/T, counters, keywords, tap/flip state — that's why they're
  // stacked). Distinguishing them with a #1..#N list (the old UI) forced the
  // player to pick among indistinguishable tokens, e.g. choosing which of five
  // Food tokens to sacrifice. Resolve by quantity instead.

  // Immediate single pick: nothing to distinguish — resolve with one click on a
  // labelled action button using the first eligible id.
  if (isBoardChoiceImmediate(choice)) {
    // Guard against an empty eligible list: the picker only opens when there is
    // at least one eligible id, but defending here avoids ever dispatching an
    // action with an undefined id payload.
    const firstId = eligibleIds[0];
    if (firstId === undefined) return null;
    return (
      <button
        type="button"
        className="w-full rounded bg-sky-700 px-2 py-1.5 font-bold text-white hover:bg-sky-600"
        onClick={() => {
          dispatchAction(buildBoardChoiceAction(choice, [firstId]));
          onClose();
        }}
      >
        {t(`boardChoice.actions.${choice.intent}`)}
      </button>
    );
  }

  // Multi-select: a quantity stepper that maps to the first N eligible ids.
  // The cap accounts for selections already made in other groups so the
  // choice-wide count limit can't be exceeded.
  const selectedOutsideGroup = Math.max(
    0,
    selectedForChoice.length - selectedInGroup.length,
  );
  const groupCeiling =
    maxSelection == null ? eligibleIds.length : Math.max(0, maxSelection - selectedOutsideGroup);
  const effectiveMax = Math.min(eligibleIds.length, groupCeiling);

  const setCount = (n: number) => {
    const clamped = Math.max(0, Math.min(n, effectiveMax));
    setGroupSelectedCards(groupIds, eligibleIds.slice(0, clamped));
  };

  const canConfirm = canConfirmBoardChoice(choice, selectedForChoice, objects);
  const requiredPower =
    choice.selection.type === "totalPowerAtLeast" ||
    choice.selection.type === "totalPowerAtMost"
      ? choice.selection.power
      : null;
  const power =
    requiredPower != null
      ? boardChoiceSelectedPower(choice, selectedForChoice, objects)
      : null;

  return (
    <div className="space-y-2">
      <CountPickerControls
        count={selectedInGroup.length}
        max={effectiveMax}
        onChange={setCount}
      />
      <div className="text-center text-[11px] text-slate-300">
        {power == null
          ? t("boardChoice.groupCount", {
              selected: selectedForChoice.length,
              count: maxSelection ?? eligibleIds.length,
            })
          : t("boardChoice.groupPower", {
              selected: power,
              required: requiredPower,
            })}
      </div>
      <button
        type="button"
        className="w-full rounded bg-sky-700 px-2 py-1 font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-white/50"
        disabled={!canConfirm}
        onClick={() => {
          dispatchAction(buildBoardChoiceAction(choice, selectedForChoice));
          onClose();
        }}
      >
        {t("boardChoice.confirm")}
      </button>
    </div>
  );
}

interface BlockTargetGroupControlsProps {
  eligibleIds: ObjectId[];
  blockerId: ObjectId;
  waitingFor: Extract<WaitingFor, { type: "DeclareBlockers" }>;
  combatAttackers: AttackerInfo[] | undefined;
  objects: Record<ObjectId, GameObject> | undefined;
}

/**
 * One `role="group"` per {@link BlockTargetStack} (see the axis citations on
 * `utils/combat.ts::partitionBlockTargets`), each with a count stepper that
 * assigns the pending blocker to that many of the stack's members. Not
 * `ObjectChoiceList`: every member of a stack is interchangeable by
 * construction, so a #1..#N list would force a choice among indistinguishable
 * tokens the way `BoardChoiceGroupControls` already avoids for board choices.
 */
function BlockTargetGroupControls({
  eligibleIds,
  blockerId,
  waitingFor,
  combatAttackers,
  objects,
}: BlockTargetGroupControlsProps) {
  const { t } = useTranslation("game");
  const { offer, assignments: blockerAssignments } = useBlockDraft(true);
  const perspective = usePerspectivePlayerId();

  const stacks = useMemo(
    () =>
      partitionBlockTargets(eligibleIds, blockerId, {
        attackers: combatAttackers,
        blockerAssignments,
        blockRequirements: waitingFor.data.block_requirements,
        blockerConstraints: waitingFor.data.blocker_constraints,
        mustBeBlockedTargets: waitingFor.data.must_be_blocked_targets,
        blockRooms: offer?.rooms,
      }),
    [eligibleIds, blockerId, combatAttackers, blockerAssignments, waitingFor, offer],
  );

  // CR 702.22c: label bands by a stable 1-based ordinal over the distinct
  // band ids across every attacker in the current combat (ascending) — not
  // just this picker's own stacks — so a band keeps the same number across
  // different pending blockers and different piles instead of renumbering
  // per picker.
  const bandOrdinals = useMemo(() => {
    const distinctBandIds = Array.from(
      new Set(
        (combatAttackers ?? [])
          .map((attacker) => attacker.band_id ?? null)
          .filter((id): id is number => id !== null),
      ),
    ).sort((a, b) => a - b);
    return new Map(distinctBandIds.map((id, index) => [id, index + 1]));
  }, [combatAttackers]);

  const blockerName = objects?.[blockerId]?.name ?? t("attackTargetPicker.objectFallback", { id: blockerId });

  return (
    <div className="space-y-2">
      <div className="truncate text-center text-[11px] font-semibold text-slate-200">
        {t("permanent.blockingWith", { name: blockerName })}
      </div>
      {stacks.map((candidate) => {
        // CR 509.1d-f: every stack member came from this blocker's engine offer
        // (`blockEditTargets`). A count change is a proposal; the exact preview
        // and submission revalidate it, so a paid block must not be filtered out
        // here as though only free placements were editable.
        const stack = candidate;
        const targetName =
          objects?.[stack.attackTarget.data]?.name
          ?? t("attackTargetPicker.objectFallback", { id: stack.attackTarget.data });
        // A shared-team declaration may defend a teammate's pane.
        const targetLabel =
          stack.attackTarget.type === "Player"
            ? stack.attackTarget.data === perspective ? t("attackTargetPicker.you") : String(stack.attackTarget.data)
            : stack.attackTarget.type === "Planeswalker"
              ? t("attackTargetPicker.planeswalkerTarget", { name: targetName })
              : t("attackTargetPicker.battleTarget", { name: targetName });

        const labelParts = [targetLabel];
        if (stack.bandId !== null) {
          labelParts.push(t("combat.bandBadge", { n: bandOrdinals.get(stack.bandId) }));
        }
        if (stack.mustBlock) labelParts.push(t("combat.mustBlockBadge"));
        if (stack.mustBeBlocked) labelParts.push(t("combat.mustBeBlockedBadge"));
        if (stack.minBlockers > 0) {
          labelParts.push(t("combat.blockNeedsBadge", { required: stack.minBlockers }));
        }
        if (stack.otherBlockerIds.length > 0) {
          labelParts.push(
            t("permanent.blockedBy", {
              names: stack.otherBlockerIds
                .map((id) => objects?.[id]?.name ?? t("attackTargetPicker.objectFallback", { id }))
                .join(", "),
            }),
          );
        }
        // Without a band, no direct selection means this attacker is
        // unblocked. A banded attacker may be blocked through a band-mate,
        // which this direct-selection picker deliberately does not derive.
        if (
          stack.bandId === null &&
          stack.assignedIds.length === 0 &&
          stack.otherBlockerIds.length === 0
        ) {
          labelParts.push(t("permanent.unblocked"));
        }
        const label = labelParts.join(" · ");

        return (
          <div key={stack.key} role="group" aria-label={label} className="space-y-1">
            <div className="truncate text-[10px] text-slate-300">{label}</div>
            <CountPickerControls
              count={stack.assignedIds.length}
              max={stack.maxAssignable}
              onChange={(n) =>
                replaceBlockGroup(offer, blockerAssignments, blockerId, stack.ids, blockTargetSelection(stack, n))
              }
            />
          </div>
        );
      })}
    </div>
  );
}

interface CountPickerControlsProps {
  count: number;
  max: number;
  onChange: (count: number) => void;
}

function CountPickerControls({ count, max, onChange }: CountPickerControlsProps) {
  const { t } = useTranslation("game");
  return (
    <div className="grid grid-cols-4 gap-1">
      <button
        type="button"
        className="rounded bg-slate-800 px-2 py-1 font-bold disabled:opacity-40"
        disabled={count <= 0}
        onClick={() => onChange(count - 1)}
      >
        -1
      </button>
      <button
        type="button"
        className="rounded bg-slate-800 px-2 py-1 font-bold disabled:opacity-40"
        disabled={count >= max}
        onClick={() => onChange(count + 1)}
      >
        +1
      </button>
      <button
        type="button"
        className="rounded bg-slate-800 px-2 py-1 font-bold disabled:opacity-40"
        disabled={count >= max}
        onClick={() => onChange(max)}
      >
        {t("permanent.pickAll")}
      </button>
      <button
        type="button"
        className="rounded bg-slate-800 px-2 py-1 font-bold disabled:opacity-40"
        disabled={count <= 0}
        onClick={() => onChange(0)}
      >
        {t("permanent.pickNone")}
      </button>
      <div className="col-span-4 text-center text-[11px] text-slate-300">
        {count} / {max}
      </div>
    </div>
  );
}

interface ObjectChoiceListProps {
  eligibleIds: ObjectId[];
  onChoose: (id: ObjectId) => void;
}

function ObjectChoiceList({ eligibleIds, onChoose }: ObjectChoiceListProps) {
  return (
    <div className="grid max-h-48 grid-cols-2 gap-1 overflow-auto">
      {eligibleIds.map((id, index) => (
        <button
          key={id}
          type="button"
          className="rounded bg-slate-800 px-2 py-1 font-semibold hover:bg-slate-700"
          onClick={() => onChoose(id)}
        >
          #{index + 1}
        </button>
      ))}
    </div>
  );
}
