import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { usePlayerAvatarImage } from "../../hooks/usePlayerAvatarImage.ts";
import type { PlayerAvatarIdentity } from "../../services/playerAvatars.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { LifeBar } from "../controls/LifeBar.tsx";
import { LifeTotal } from "../controls/LifeTotal.tsx";
import { PhaseBarTiles, PhaseCurrentTile, PHASE_TILE_ORDER } from "../controls/PhaseStopBar.tsx";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { UnderAttackOverlay } from "./UnderAttackOverlay.tsx";
import {
  HUD_ACTIVE_TURN_CLASSES,
  HUD_TONE_CLASSES,
  HudAvatar,
  HudAvatarFallback,
  type HudTone,
} from "./HudPlate.tsx";
import type { TurnStepText } from "./TurnStepLabel.tsx";

/** The hand area must be at least 720px wide before the bar shows all ten
 *  tiles. Below it the bar keeps only the current step (mock-up narrow state);
 *  the steps' stops stay reachable through the kebab popover. The query is
 *  spelled as literal Tailwind classes below so the scanner emits them. */

interface PlayerBarProps {
  playerId: PlayerId;
  /** Display name, used by the avatar's hover preview and accessible name. */
  label: string;
  /** Seat tone: emerald on your turn, lime while targetable, neutral otherwise. */
  tone: HudTone;
  /** Your own turn — adds the active-turn chrome (emerald glow). */
  active: boolean;
  /** The "this seat must act" pulse. */
  attentionTone?: "emerald" | "rose" | "amber";
  seatColor?: string;
  underAttack: boolean;
  avatarIdentity?: PlayerAvatarIdentity | null;
  /** The turn-owner line, or a phase-stop tooltip while the seat is a target. */
  step: TurnStepText;
  /** Present only while this seat is a legal player target: clicking the
   *  avatar/life cluster answers the prompt with this seat. */
  onClick?: () => void;
  mana: ReactNode;
  trailing: ReactNode;
  nextUp: ReactNode;
}

/**
 * The desktop local bar (mock-up `look: 'slim'`): one 50px row docked under
 * the hand — avatar, turn owner over the life total and life bar, the ten
 * phase tiles, then everything the old plate showed. The bar is content-sized
 * and never wider or taller than its content.
 *
 * The tiles are the `PhaseDot` authority, so the amber `PhaseTick`, click-to-
 * cycle stops, the done underline and the dimmed-later read all stay identical
 * to the old stacked row. On a narrow hand area only the current step's tile
 * remains; the kebab opens the same ten tiles in a portaled popover so every
 * stop is still one click away.
 */
export function PlayerBar({
  playerId,
  label,
  tone,
  active,
  attentionTone,
  seatColor,
  underAttack,
  avatarIdentity,
  step,
  onClick,
  mana,
  trailing,
  nextUp,
}: PlayerBarProps) {
  const { t } = useTranslation("game");
  const avatar = usePlayerAvatarImage(avatarIdentity ?? null);
  const hasAvatarIdentity = avatarIdentity != null;
  const isDebugHighlighted = useUiStore(
    (s) => s.debugHighlightedPlayerId === playerId,
  );
  const TargetCluster = onClick ? "button" : "div";
  const hasTile = step.phase != null && PHASE_TILE_ORDER.includes(step.phase);
  const activeChrome = active ? ` ${HUD_ACTIVE_TURN_CLASSES[tone]}` : "";
  const stepChip = hasTile ? null : (
    <span
      data-testid="bar-step-name"
      className="flex h-7 items-center whitespace-nowrap rounded-[7px] border border-cyan-300/45 bg-cyan-950/82 px-2 text-[11px] font-bold text-white"
    >
      {step.step}
    </span>
  );

  return (
    <div className="relative inline-flex min-w-0 max-w-full justify-center">
      <div
        data-hud-plate=""
        className={`relative flex h-[50px] min-w-0 max-w-full items-center rounded-[10px] border py-0 pl-[6px] pr-[8px] transition-[border-color,background-color,box-shadow] duration-150 ${HUD_TONE_CLASSES[tone]}${activeChrome} ${
          attentionTone ? ` state-plate-pulse state-plate-pulse-${attentionTone}` : ""
        }`}
      >
        {underAttack && (
          <>
            <UnderAttackOverlay />
            <span className="sr-only">{t("avatar.underAttack", { name: label })}</span>
          </>
        )}
        {isDebugHighlighted && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-30 rounded-[10px] outline-2 outline-fuchsia-300"
          />
        )}
        {/* The clipping layer sits inside the bar's own chrome so the
            under-attack ring and the attention glow are never cut. */}
        <div className="flex h-full min-w-0 flex-1 items-center gap-[10px] overflow-hidden whitespace-nowrap">
        {/* Avatar + turn owner over the life total. While the seat is a legal
            target this whole cluster is the target button the plate used to
            be, so clicking the seat answers the prompt exactly as before. */}
        <TargetCluster
          type={onClick ? "button" : undefined}
          onClick={onClick}
          data-hud-target=""
          className={`flex min-w-0 items-center gap-[10px] rounded-md text-left ${
            onClick ? "cursor-pointer" : ""
          }`}
        >
          {/* Ultra-narrow (a 1024px board with the 20rem log docked leaves
              ~210px): drop the avatar so the life block, the named current step
              and the stop popover still fit between the pile and corner
              reserves. The mock-up's 440px narrow bar keeps it. */}
          <span className="hidden items-center gap-[10px] @min-[420px]:flex">
            {avatar.src ? (
              <HudAvatar
                label={label}
                avatarUrl={avatar.src}
                seatColor={seatColor}
                size="bar"
                onAvatarError={avatar.advanceFailedSource}
              />
            ) : hasAvatarIdentity ? (
              <HudAvatarFallback
                label={label}
                seatColor={seatColor}
                size="bar"
                isLoading={avatar.isLoading}
              />
            ) : null}
            {!hasAvatarIdentity && seatColor ? (
              <span
                aria-hidden
                className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/30"
                style={{ backgroundColor: seatColor }}
              />
            ) : null}
          </span>
          <div className="flex w-[64px] min-w-[64px] flex-col items-start @min-[420px]:w-[76px] @min-[420px]:min-w-[76px]">
            <span
              className={`block whitespace-nowrap text-[9px] font-bold uppercase tracking-[0.12em] ${step.tone}`}
            >
              {step.turn}
            </span>
            <LifeTotal playerId={playerId} size="lg" hideLabel />
            <div className="mt-[3px] w-full">
              <LifeBar playerId={playerId} />
            </div>
          </div>
        </TargetCluster>
        <span aria-hidden className="h-[30px] w-px shrink-0 bg-white/14" />
        {/* Wide: every step tile, in three groups. Narrow: the current step
            alone plus the stop popover. */}
        <div className="hidden items-center gap-[10px] @min-[720px]:flex">
          {stepChip}
          <PhaseBarTiles />
        </div>
        <div className="flex items-center gap-[6px] @min-[720px]:hidden">
          {stepChip}
          {step.phase != null && hasTile ? <PhaseCurrentTile phase={step.phase} /> : null}
          <PopoverMenu
            ariaLabel={t("phaseStop.chipAria", { phase: step.step })}
            menuWidthPx={248}
            triggerClassName="flex h-7 w-7 items-center justify-center rounded-[7px] border border-white/10 bg-slate-950/90 text-sm font-bold text-slate-300 hover:border-white/20 hover:text-white"
          >
            {(close) => (
              <div
                className="flex flex-col gap-2 p-2"
                onClick={() => close()}
              >
                <span className="text-[11px] font-semibold text-slate-300">
                  {t("phaseStop.sheetTitle")}
                </span>
                <div data-testid="bar-phase-stops" className="flex flex-wrap gap-[3px]">
                  <PhaseBarTiles className="flex-wrap" />
                </div>
              </div>
            )}
          </PopoverMenu>
        </div>
        {/* Mana, badges, storm, score, next-up — the plate's content, in one
            clipped row so the bar stays 50px tall. While this seat is a legal
            target the cluster keeps the plate's old behaviour: a tap anywhere
            on it (including a badge) answers the prompt with this seat. */}
        <div
          data-hud-bar-trailing=""
          onClick={onClick}
          className={`flex min-w-0 max-h-[38px] items-center gap-1.5 overflow-hidden ${onClick ? "cursor-pointer" : ""}`}
        >
          {mana}
          {trailing}
          {nextUp}
        </div>
        </div>
      </div>
    </div>
  );
}
