import { useTranslation } from "react-i18next";

import { useGameStore } from "../../stores/gameStore.ts";
import { getOpponentDisplayName } from "../../stores/multiplayerStore.ts";
import { useStateDisplay } from "../../hooks/useStateDisplay.ts";

/**
 * "Main 1 · Your turn" above the local plate. The mock-up's `.step` line: the
 * only desktop surface that names Untap and Cleanup, because those steps have
 * no phase-stop tile.
 */
export function TurnStepLabel({ className = "" }: { className?: string }) {
  const { t } = useTranslation("game");
  const gameState = useGameStore((s) => s.gameState);
  const display = useStateDisplay();
  if (!gameState) return null;
  const step = display.turn === "beforeGame"
    ? t("stateDisplay.status.openingHands")
    : t(`phaseShortName.${display.phase}`);
  const turn = display.turn === "beforeGame"
    ? t("stateDisplay.turn.beforeGame")
    : display.turn === "mine"
      ? t("stateDisplay.turn.yours")
      : display.spectating && display.turnPlayer != null
        ? t("stateDisplay.turn.named", { player: getOpponentDisplayName(display.turnPlayer) })
        : t("stateDisplay.turn.theirs");
  const tone = display.turnTone === "neutral"
    ? "text-slate-300"
    : display.turnTone === "emerald" ? "text-emerald-300" : "text-rose-300";

  return (
    <div
      data-testid="turn-step-label"
      className={`pointer-events-none absolute bottom-full left-1/2 z-30 mb-1 max-w-[min(22rem,calc(100vw-1rem))] -translate-x-1/2 truncate whitespace-nowrap text-center text-[11px] font-semibold tracking-[0.04em] [@media(max-height:500px)]:hidden ${tone} ${className}`}
    >
      {t("stateDisplay.stepAndTurn", { step, turn })}
    </div>
  );
}
