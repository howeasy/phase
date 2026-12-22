import { useTranslation } from "react-i18next";

import { usePerspectivePlayerId } from "../../hooks/usePlayerId.ts";
import { getSeatColor } from "../../hooks/useSeatColor.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { turnPlayer, type LogDivider } from "../../viewmodel/logFormatting.ts";

/** A turn's heading (whose turn, which turn), or a phase as small text. */
export function LogDividerRow({ divider }: { divider: LogDivider }) {
  const { t } = useTranslation("game");
  const seatOrder = useGameStore((s) => s.gameState?.seat_order);
  const viewer = usePerspectivePlayerId();

  if (!divider.turnSegments) {
    return (
      <div role="listitem" data-boundary={divider.boundary} className="px-1.5 pt-1.5 pb-0.5 text-[11px] font-medium text-gray-500">
        {divider.turn > 0 && `${t("log.turnNumber", { turn: divider.turn })} · `}
        {t(`phaseName.${divider.phase}`)}
      </div>
    );
  }

  const player = turnPlayer(divider.turnSegments);
  const color = getSeatColor(player?.player_id, seatOrder);
  return (
    <div role="listitem" data-boundary="Turn" className="px-1.5 pt-3 pb-1">
      <h4 className="flex items-center gap-2 text-xs font-bold">
        {player && (
          <span className="min-w-0 truncate" style={{ color }}>
            {player.player_id === viewer ? t("log.yourTurn") : player.name}
          </span>
        )}
        <span className="shrink-0 text-gray-400">{t("log.turnNumber", { turn: divider.turn })}</span>
        <span aria-hidden="true" className="h-px flex-1 opacity-40" style={{ backgroundColor: color }} />
      </h4>
    </div>
  );
}
