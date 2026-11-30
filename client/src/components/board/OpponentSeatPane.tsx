import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { useTurnStatus } from "../../hooks/useTurnStatus.ts";
import { priorityPauseThreshold, seatAttentionTone } from "../../viewmodel/stateDisplay.ts";
import { StateLight } from "../state/StateLight.tsx";
import type { PlayerBattlefieldView } from "../../viewmodel/gameStateView.ts";
import { OpponentHand } from "../hand/OpponentHand.tsx";
import { ExilePile } from "../zone/ExilePile.tsx";
import { GraveyardPile } from "../zone/GraveyardPile.tsx";
import { LibraryPile } from "../zone/LibraryPile.tsx";
import { OpponentSeatHeader } from "./OpponentSeatHeader.tsx";
import { PlayerArea } from "./PlayerArea.tsx";

type ZoneName = "graveyard" | "exile" | "library";

interface OpponentSeatPaneProps {
  playerId: PlayerId;
  battlefieldView: PlayerBattlefieldView;
  onKickPlayer?: (playerId: PlayerId) => void;
  onViewZone: (
    zone: ZoneName,
    playerId: PlayerId,
    launcher: HTMLButtonElement,
  ) => void;
}

const zoneRailStyle = {
  "--card-w": "clamp(26px, 2.2vw, 38px)",
  "--card-h": "clamp(36px, 3.1vw, 53px)",
} as CSSProperties;

/** Piles never ask for more than half the pane's inline size, so two always
 *  share a line and the third wraps instead of spilling outside the seat. On a
 *  wide pane `--card-w` is the smaller term and the normal three-across row is
 *  unchanged. */
const PILE_RAIL_SIZE = "min(var(--card-w), calc((100cqw - 0.25rem) / 2))";
const pileSize = { width: PILE_RAIL_SIZE, height: `calc(${PILE_RAIL_SIZE} * 1.39)` };

export function OpponentSeatPane({
  playerId,
  battlefieldView,
  onKickPlayer,
  onViewZone,
}: OpponentSeatPaneProps) {
  const { t } = useTranslation("game");
  const seatColor = useSeatColor(playerId);
  const stateDisplay = useStateDisplay();
  const lightTone = seatAttentionTone(stateDisplay, playerId);
  const { waitingSeatId, reason } = useTurnStatus();
  // Engine-published turn seats, not raw `active_player`: a shared team turn
  // lights every teammate pane (CR 805.4a).
  const isActiveTurn = stateDisplay.turn !== "beforeGame"
    && stateDisplay.turnSeats.includes(playerId);
  const isWaitingOnThisPlayer = waitingSeatId === playerId
    && (priorityPauseThreshold(stateDisplay) === null || lightTone !== null);
  const waitingReasonText = isWaitingOnThisPlayer
    ? t(`status.seat.${reason?.id ?? "thinking"}`, reason?.params)
    : null;
  const seatStyle = {
    "--card-size-scale": "0.62",
    "--card-w": "clamp(30px, 2.7vw, 58px)",
    "--card-h": "clamp(42px, 3.8vw, 81px)",
    "--game-seat-hand-peek": "calc(var(--card-h) * 0.56)",
    // Turn mark style 1: the active seat's pane carries its own seat colour as
    // a 4px inset frame plus an inner glow. The separate priority pulse
    // (`state-plate-pulse`) and the priority light are untouched.
    borderColor: isActiveTurn ? `${seatColor}cc` : `${seatColor}55`,
    boxShadow: isActiveTurn
      ? `inset 0 0 34px 6px ${seatColor}40, inset 0 -18px 28px rgba(0,0,0,0.35)`
      : `inset 0 0 0 1px ${seatColor}22, inset 0 -18px 28px rgba(0,0,0,0.35), 0 0 18px ${seatColor}12`,
  } as CSSProperties;
  const laneTintStyle = {
    background: `linear-gradient(180deg, ${seatColor}24 0%, ${seatColor}0f 38%, transparent 100%)`,
  } as CSSProperties;
  const laneAccentStyle = { backgroundColor: seatColor } as CSSProperties;

  return (
    <section
      className={`group/opponent-seat relative flex min-h-0 min-w-0 flex-1 flex-col overflow-visible border-x border-t bg-slate-950/42 transition-[background-color,border-color,box-shadow] duration-200 hover:bg-slate-900/58 focus-within:bg-slate-900/58 ${
        isWaitingOnThisPlayer ? "ring-1 ring-amber-300/40" : ""
      }`}
      data-testid={`opponent-seat-pane-${playerId}`}
      data-turn-active={isActiveTurn ? "true" : undefined}
      data-turn-seat-color={isActiveTurn ? seatColor : undefined}
      style={seatStyle}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-65 transition-opacity duration-200 group-hover/opponent-seat:opacity-100 group-focus-within/opponent-seat:opacity-100"
        style={laneTintStyle}
      />
      {/* Always mounted: clearing the light fades the wash out rather
          than removing it. `tone` alone decides whether it is lit. */}
      <StateLight tone={lightTone} side="bottom" className="!bottom-0 !left-0 !right-0 !top-auto !h-1/2" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-0.5 opacity-80 transition-opacity duration-200 group-hover/opponent-seat:opacity-100 group-focus-within/opponent-seat:opacity-100"
        style={laneAccentStyle}
      />
      <div className="game-scaled-chrome absolute inset-x-1 top-1 z-40" style={{ "--game-seat-header-height": "var(--seat-header-base, 3.5rem)" } as CSSProperties}>
        {/* The header's zoom scales its own 3.5rem; the hand and piles
            outside the zoomed subtree reserve that visual height once. */}
        <OpponentSeatHeader
          playerId={playerId}
          compact={false}
          onKickPlayer={onKickPlayer}
        />
      </div>
      <div
        data-opponent-draw-host={playerId}
        aria-hidden
        className="pointer-events-none absolute inset-0 z-[35]"
        style={{ clipPath: "inset(calc(0.25rem + var(--game-seat-header-height, 2.25rem)) 0 0)" }}
      />
      {/* 1fr/auto/1fr grid keeps the hand fan dead-center regardless of the
          waiting chip: the chip anchors top-left in the left track (below the
          header, clear of the global menu cluster that overlays the first
          pane's header corner) and the track ends at the fan's left edge, so
          a long label truncates instead of colliding with the hand. */}
      {/* z-40 (matching the header's wrapper, but later in DOM order) lifts the
          peeking hand fan above the z-30 zone-pile rail and the header so its
          cards are the topmost hit-test target where they're visible — without
          it, `elementFromPoint` returns the header/piles and both the card
          `onMouseEnter` and usePreviewDismiss's poll see no `[data-card-hover]`,
          so the preview never opens. The container stays pointer-events-none and
          only revealed card faces re-enable pointer events, so gaps between cards
          still fall through to the header (click-to-target, life, kick). */}
      <div className="pointer-events-none absolute inset-x-0 top-[calc(0.25rem+var(--game-seat-header-height,2.25rem))] z-40 grid h-[var(--game-seat-hand-peek,2rem)] grid-cols-[1fr_auto_1fr] overflow-hidden">
        <div className="flex min-w-0 items-center justify-start pl-1.5">
          {waitingReasonText && (
            <span
              className="game-scaled-chrome pointer-events-auto inline-flex min-w-0 items-center gap-1 rounded-full bg-amber-400/16 px-2 py-0.5 text-[10px] font-semibold text-amber-100 ring-1 ring-amber-300/30"
              data-testid={`seat-waiting-reason-${playerId}`}
              title={waitingReasonText}
            >
              <span aria-hidden className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-300" />
              <span className="truncate">{waitingReasonText}</span>
            </span>
          )}
        </div>
        <div className="pointer-events-none">
          <OpponentHand playerId={playerId} layout="split" />
        </div>
      </div>
      <div className="relative z-30 flex min-h-0 min-w-0 flex-col px-1 pb-1 pt-[calc(var(--game-seat-header-height,2.25rem)+0.45rem)]">
        <div className="flex min-w-0 items-start justify-end gap-1">
          {/* The rail is its own inline-size container: each pile reads the
              pane's real budget through `cqw`, so a narrow split seat wraps to
              two rows instead of forcing a three-card minimum past its edge. */}
          <div
            data-seat-pile-rail=""
            className="flex w-full min-w-0 flex-wrap items-start justify-end gap-1 overflow-visible [container-type:inline-size]"
            style={zoneRailStyle}
          >
            <ExilePile
              playerId={playerId}
              size={pileSize}
              onClick={(launcher) => onViewZone("exile", playerId, launcher)}
            />
            <LibraryPile
              playerId={playerId}
              size={pileSize}
              onView={(launcher) => onViewZone("library", playerId, launcher)}
            />
            <GraveyardPile
              playerId={playerId}
              size={pileSize}
              onClick={(launcher) =>
                onViewZone("graveyard", playerId, launcher)
              }
            />
          </div>
        </div>
        {/* No phase tiles on an opponent's board: their turn and step are on
            the local slim bar, where every stop is also reachable. The rose
            pane outline still marks the acting seat. */}
      </div>
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-visible pb-3 pt-0.5">
        <PlayerArea
          playerId={playerId}
          mode="focused"
          battlefieldView={battlefieldView}
          splitOverview
        />
      </div>
    </section>
  );
}
