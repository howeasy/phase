import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { formatLifeReadout, type LifeReadout } from "../../hooks/useDisplayedLife.ts";
import { useHordeClock } from "../../hooks/useHordeClock.ts";
import { keepActivationKeysLocal } from "../../hooks/useKeyboardShortcuts.ts";
import { useSeatColor } from "../../hooks/useSeatColor.ts";
import { useTurnStatus } from "../../hooks/useTurnStatus.ts";
import { getOpponentDisplayName } from "../../stores/multiplayerStore.ts";
import { seatTurnTone } from "../../viewmodel/stateDisplay.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { HordeClockReadout } from "../controls/HordeClockReadout.tsx";

interface SeatSummaryTileProps {
  playerId: PlayerId;
  presentation: "summary" | "icon";
  life: LifeReadout;
  creatureCount: number;
  /**
   * Opens the seat's full board. Deliberately its OWN affordance, never the
   * OpponentHud tab's dual-purpose focus/target click — a compact tile
   * cannot inherit that click as its "expand" action, or a player meaning to
   * inspect a collapsed opponent could accidentally commit a target
   * (LAYOUT-CONTRACT-FREE-PLACEMENT-ADDENDUM.md Part 3's interaction-safety
   * finding). This button only ever calls `onViewSeat`; it never submits a
   * target, a pass, or any other engine action.
   */
  onViewSeat: (playerId: PlayerId) => void;
}

/**
 * The seat-overflow navigator's collapsed tile (seatLayout.ts's "summary" and
 * "icon" tiers). Shows only the essentials Howard approved (COORDINATION
 * item 89: life + creature count for "summary"; identity + abbreviated life
 * + a decision marker for "icon") — never a richer viewer-filtered
 * projection of board state, and never hand size, mana, or threats.
 */
export function SeatSummaryTile({ playerId, presentation, life, creatureCount, onViewSeat }: SeatSummaryTileProps) {
  const { t } = useTranslation("game");
  const seatColor = useSeatColor(playerId);
  const { waitingSeatId } = useTurnStatus();
  const display = useStateDisplay();
  const turnTone = seatTurnTone(display, playerId);
  const isWaitingOnThisPlayer = waitingSeatId === playerId;
  const label = getOpponentDisplayName(playerId);
  const viewSeatLabel = t("board.seatSummary.viewSeat", { name: label });
  // CR 104.3c-adjacent display concern, not a rule itself: a seat with no
  // life total (the Horde) must show its real library/creature clock, never
  // the frozen `life` field a heart icon would otherwise read as a true
  // total (Sol review magi-ff6a0732 finding 6) — the same authority every
  // other seat surface already uses (`HordeClockReadout`, OpponentHud.tsx).
  const { hasNoLifeTotal } = useHordeClock(playerId);

  return (
    <button
      type="button"
      data-testid={`seat-summary-tile-${playerId}`}
      data-seat-presentation={presentation}
      onClick={() => onViewSeat(playerId)}
      onKeyDown={keepActivationKeysLocal}
      aria-label={viewSeatLabel}
      title={t("board.seatSummary.viewSeatTooltip", { name: label })}
      className={`relative flex min-w-0 shrink-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md border px-1.5 py-1 text-center transition hover:brightness-110 ${
        presentation === "icon" ? "h-11 w-11" : "h-14 w-20"
      } ${isWaitingOnThisPlayer ? "ring-1 ring-amber-300/50" : ""}`}
      style={{
        borderColor: `${seatColor}55`,
        backgroundColor: turnTone === "rose" ? "rgba(244,63,94,0.12)" : turnTone === "emerald" ? "rgba(52,211,153,0.12)" : "rgba(15,23,42,0.7)",
      }}
    >
      {presentation === "summary" ? (
        <span
          className="truncate text-[9px] font-semibold uppercase tracking-[0.08em]"
          style={{ color: seatColor }}
        >
          {label}
        </span>
      ) : null}
      {hasNoLifeTotal ? (
        <HordeClockReadout playerId={playerId} size="sm" />
      ) : (
        <span className="flex items-center gap-1 text-xs font-bold tabular-nums text-rose-100">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="h-2.5 w-2.5 text-rose-400/90">
            <path d="M11.645 20.91l-.007-.003-.022-.012a15.247 15.247 0 01-.383-.218 25.18 25.18 0 01-4.244-3.17C4.688 15.36 2.25 12.174 2.25 8.25 2.25 5.322 4.714 3 7.688 3A5.5 5.5 0 0112 5.052 5.5 5.5 0 0116.313 3c2.973 0 5.437 2.322 5.437 5.25 0 3.925-2.438 7.111-4.739 9.256a25.175 25.175 0 01-4.244 3.17 15.247 15.247 0 01-.383.219l-.022.012-.007.004-.003.001a.752.752 0 01-.704 0l-.003-.001z" />
          </svg>
          {formatLifeReadout(life)}
        </span>
      )}
      {presentation === "summary" ? (
        <span className="text-[9px] font-medium text-slate-300">
          {t("board.seatSummary.creatureCount", { count: creatureCount })}
        </span>
      ) : null}
      {isWaitingOnThisPlayer ? (
        <span aria-hidden className="absolute right-0.5 top-0.5 h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" />
      ) : null}
    </button>
  );
}
