import { useTranslation } from "react-i18next";

import { useGameStore } from "../../stores/gameStore.ts";
import { getOpponentDisplayName } from "../../stores/multiplayerStore.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";
import { joinSeatNames } from "../../viewmodel/seatList.ts";

/**
 * "Main 1 · Your turn" above the local plate. The mock-up's `.step` line: the
 * only desktop surface that names Untap and Cleanup, because those steps have
 * no phase-stop tile.
 *
 * CR 805.4a: whose turn it is comes from the engine's `derived.turn`, so a
 * teammate's shared turn reads as the team's (emerald), and at 3+ seats the
 * label names the player or the team instead of a faceless "Their turn".
 * CR 800.4j: when that view says the turn has no owner (its active player
 * left), the label reads neutral wording instead of naming a departed seat.
 */
export function TurnStepLabel({
  className = "",
  placement = "floating",
}: {
  className?: string;
  /** `floating` is the line pinned above the plate. `inline` keeps the same
   *  type but lets its parent place it — the desktop phase row stacks it above
   *  the phase tiles. */
  placement?: "floating" | "inline";
} = {}) {
  const { t, i18n } = useTranslation("game");
  const gameState = useGameStore((s) => s.gameState);
  const display = useStateDisplay();
  if (!gameState) return null;
  const step = display.turn === "beforeGame"
    ? t("stateDisplay.status.openingHands")
    : t(`phaseShortName.${display.phase}`);

  const seatCount = gameState.players.length;
  const teamTurn = display.turnOwner?.type === "Team"
    && display.turnSeats.length > 1;
  const namedSeats = display.turnSeats.length > 0
    ? display.turnSeats
    : display.turnPlayer != null ? [display.turnPlayer] : [];
  const teamName = joinSeatNames(namedSeats.map(getOpponentDisplayName), i18n.language);

  const turn = display.turn === "beforeGame"
    ? t("stateDisplay.turn.beforeGame")
    : display.turn === "none"
      ? t("stateDisplay.turn.noOwner")
      : display.turn === "mine"
        ? display.turnIsTeammate
          ? t("stateDisplay.turn.yourTeam")
          : t("stateDisplay.turn.yours")
        : display.spectating || seatCount >= 3
          ? teamTurn
            ? t("stateDisplay.turn.teamNamed", { team: teamName })
            : t("stateDisplay.turn.named", {
                player: getOpponentDisplayName(display.turnPlayer ?? display.perspective),
              })
          : t("stateDisplay.turn.theirs");
  const tone = display.turnTone === "neutral"
    ? "text-slate-300"
    : display.turnTone === "emerald" ? "text-emerald-300" : "text-rose-300";

  return (
    <div
      data-testid="turn-step-label"
      className={`${placement === "inline"
        ? "inline-block max-w-full"
        : "pointer-events-none absolute bottom-full left-1/2 z-30 mb-1 max-w-[min(22rem,calc(100vw-1rem))] -translate-x-1/2"
      } truncate whitespace-nowrap rounded-md border border-white/15 bg-slate-950/90 px-1.5 py-0.5 text-center text-[11px] font-semibold tracking-[0.04em] [@media(max-height:500px)]:hidden ${tone} ${className}`}
    >
      {t("stateDisplay.stepAndTurn", { step, turn })}
    </div>
  );
}
