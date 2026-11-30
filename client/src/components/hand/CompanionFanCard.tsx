import { memo, useRef } from "react";
import { motion } from "framer-motion";
import { useTranslation } from "react-i18next";

import type { CompanionInfo } from "../../adapter/types.ts";
import { getCardImageSrcSetProps } from "../card/cardImageSrcSet.ts";
import { useCardImage } from "../../hooks/useCardImage.ts";
import { useCardGesture } from "../../hooks/useCardGesture.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { dispatchAction, dispatchActionWithOutcome } from "../../game/dispatch.ts";
import { decideCardRelease } from "../../game/cardGesture/release.ts";
import { useCardCarry } from "../../animation/cardCarry.ts";
import { UNPLAYABLE_ROSE_EDGE } from "../../animation/unplayableCard.ts";
import { useUnplayableNudge } from "../../hooks/useUnplayableNudge.ts";
import { GAME_Z } from "../../constants/ui.ts";
import type { ZoneTheme } from "../../viewmodel/zoneAffordance.ts";

interface CompanionFanCardProps {
  companion: CompanionInfo;
  /** Whether the global `CompanionToHand` special action is currently legal.
   *  A display affordance derived by the parent — never a mode flag. */
  canActivate: boolean;
  theme: ZoneTheme;
  rotation: number;
  arcOffset: number;
  restingY: number;
  hoverY: number;
  /** Desktop slim bar: lift clear of the bar on hover and paint above it. */
  slimBar?: boolean;
  /** The hand is deliberately lifted; resting companion joins the band. */
  expanded?: boolean;
  /** The layer a carried card uses, derived above every resting sibling. */
  dragZIndex?: number;
  marginLeft: string | number;
  zIndex: number;
}

// The perspective player's companion, rendered as the trailing (far-right) card
// of the hand fan. It mirrors ZoneFanCard's resting animation (arc + tilt +
// hover lift + flick-up gesture) for visual continuity with the castable
// graveyard/exile wings, but is standalone because a companion is not a battle-
// field/zone object: it is a name-only `CompanionInfo` with no `ObjectId` and no
// printed mana cost, so it images by name unless the engine sends the owner's
// printing (CR 702.139a), renders no mana pips, and carries no
// `data-object-id`/`data-card-hover` (keeping it out of the reorder DOM sweep).
// Both its click and flick-up dispatch the GLOBAL `CompanionToHand` special
// action — its {3} activation cost is not the card's printed cost — and only
// when that action is legal (`canActivate`); otherwise the gesture is a no-op.
const CompanionFanCard = memo(function CompanionFanCard({
  companion,
  canActivate,
  theme,
  rotation,
  arcOffset,
  restingY,
  hoverY,
  slimBar = false,
  expanded = false,
  dragZIndex = GAME_Z.handDrag,
  marginLeft,
  zIndex,
}: CompanionFanCardProps) {
  const { t } = useTranslation("game");
  const cardName = companion.card.card.name;
  const { src, rungs, advanceFailedSource } = useCardImage(cardName, {
    size: "normal",
    // The hook admits an owner printing only with the face's Oracle id, so the
    // name-only companion relies on the id the engine mirrored on the face.
    oracleId: companion.card.card.scryfall_oracle_id ?? undefined,
    ownerPrinting: companion.printing,
  });
  // Both the click and the flick dispatch the GLOBAL `CompanionToHand`; one
  // gesture now covers both, so a successful drag cannot activate twice (the
  // synthetic click is swallowed) and a short/sideways drag sends nothing.
  const activate = () => {
    void dispatchAction({ type: "CompanionToHand" });
  };
  const interactionDisabled = useUiStore((s) => s.boardChoiceLayerActive);
  const { rose: refusalRose, nudge } = useUnplayableNudge();
  const nudgeRef = useRef<HTMLDivElement>(null);
  // The wing/hand carry, identically: the companion is another card in the fan.
  const carry = useCardCarry(rotation);
  const gesture = useCardGesture<HTMLDivElement>({
    source: "companion",
    // An unactivatable companion still lifts: the refusal is a carry plus the
    // shake home, so the drag must be available whenever the board is.
    draggable: !interactionDisabled,
    disabled: interactionDisabled,
    playable: canActivate,
    restY: () => restingY + arcOffset,
    decide: ({ offset }) => decideCardRelease({
      source: "companion",
      offset,
      insideHand: false,
      reorderAllowed: false,
      eligible: canActivate,
      disabled: interactionDisabled,
      livePrompt: false,
    }),
    commitPlay: () => dispatchActionWithOutcome({ type: "CompanionToHand" }),
    onLift: (_event, element) => {
      carry.begin(element);
    },
    onSample: (info) => carry.sample(info.offset, info.point),
    onRelease: (aboveLine) => {
      if (canActivate || !aboveLine) carry.release();
    },
    onRefuseGlide: () => carry.release(),
    onCancel: () => carry.release(),
  });
  // While the lift owns the pose its spring is the card's only size.
  const carrying = carry.enabled && gesture.phase !== "Idle";
  const roseEdge = !canActivate && (gesture.armed || gesture.refusing || refusalRose);
  // Resting under the slim bar; an expanded hand joins the lifted band above
  // the battlefield row, exactly like the hand's own cards.
  const restingZ = slimBar
    ? (expanded
        ? Math.min(GAME_Z.handLifted + zIndex, GAME_Z.slimBar - 1)
        : Math.min(zIndex, GAME_Z.slimBar - 1))
    : zIndex;

  return (
    <motion.div
      ref={gesture.scope}
      layout
      initial={{ opacity: 0, y: restingY + 10 }}
      animate={{
        opacity: 1,
        y: restingY + arcOffset,
        ...(carry.enabled ? {} : { rotate: rotation }),
      }}
      exit={{ opacity: 0, scale: 0.8 }}
      whileHover={{
        y: slimBar ? -arcOffset - 36 : hoverY + arcOffset,
        zIndex: slimBar ? GAME_Z.handActive : 30,
        ...(carrying ? {} : { scale: 1.08 }),
      }}
      whileDrag={
        carry.enabled
          ? { scale: 1, zIndex: dragZIndex, transition: { duration: 0, delay: 0 } }
          : { scale: 1.05, zIndex: dragZIndex }
      }
      transition={carrying
        ? { duration: 0, layout: { duration: 0.15, delay: 0 } }
        : { duration: 0.25, layout: { duration: 0.15, delay: 0 } }}
      {...gesture.surface}
      onClick={(e) => {
        e.stopPropagation();
        if (gesture.consumeClick()) return;
        if (canActivate) activate();
        else nudge(nudgeRef.current);
      }}
      className={`relative cursor-pointer leading-[0] select-none ${
        canActivate ? "" : "cursor-default"
      }`}
      style={{
        width: "var(--hand-card-w)",
        flexShrink: 0,
        marginLeft,
        // Resting under the slim bar; a hover or carry raises its own layer.
        zIndex: restingZ,
      }}
      title={
        canActivate
          ? t("zone.companionActivate", { name: cardName })
          : t("zone.companionTitle", { name: cardName })
      }
    >
      {carry.enabled && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-lg bg-black"
          style={{
            x: carry.shadowX,
            y: carry.shadowY,
            scale: carry.shadowScale,
            opacity: carry.shadowOpacity,
            filter: carry.shadowFilter,
          }}
        />
      )}
      <motion.div
        ref={nudgeRef}
        data-card-carry
        className={`relative rounded-lg transition-shadow duration-150 ${roseEdge ? UNPLAYABLE_ROSE_EDGE : ""}`}
        style={carry.enabled
          ? {
              transform: carry.transform,
              willChange: "transform",
            }
          : undefined}
      >
      <div
        className={`relative overflow-hidden rounded-lg border ${theme.cardBorder}`}
      >
        {src ? (
          <img
            src={src}
            {...getCardImageSrcSetProps(src, rungs)}
            alt={cardName}
            draggable={false}
            className="!h-[var(--hand-card-h)] !w-[var(--hand-card-w)] object-cover"
            onError={() => advanceFailedSource?.(src)}
          />
        ) : (
          <div className="h-[var(--hand-card-h)] w-[var(--hand-card-w)] bg-gray-700" />
        )}
        {/* Translucent wash marking the companion affordance. */}
        <div className={`pointer-events-none absolute inset-0 transition-colors ${theme.overlayCard}`} />
      </div>
      {/* Identity badge — required so the purple companion card never reads as
          just another purple exile wing. */}
      <div className="absolute -top-1 left-1/2 z-10 -translate-x-1/2 rounded-sm bg-purple-700 px-1.5 py-px text-[8px] font-bold text-purple-100 shadow">
        {t("zone.companion")}
      </div>
      {/* Activatable glow ring (sibling of the clipped image so it isn't cropped). */}
      {canActivate && (
        <div className={`pointer-events-none absolute inset-0 rounded-lg ${theme.ring}`} />
      )}
      {carry.enabled && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-lg"
          style={{
            opacity: carry.sheenOpacity,
            backgroundImage:
              "linear-gradient(115deg, transparent 35%, rgba(255,255,255,0.5) 50%, transparent 65%)",
            backgroundSize: "260% 100%",
            backgroundPosition: carry.sheenPosition,
          }}
        />
      )}
      </motion.div>
    </motion.div>
  );
});

export { CompanionFanCard };
