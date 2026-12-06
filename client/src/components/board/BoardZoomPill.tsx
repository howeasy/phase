import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { resetBoardZoom, useBoardZoom } from "../../hooks/useBoardZoom.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { BOARD_ZOOM_DEFAULT, boardZoomPercent } from "../../utils/boardZoom.ts";

/** How long the pill stays up after the zoom last changed back to 100%. */
const LINGER_MS = 1400;

/**
 * Small badge showing the live board card zoom. It stays up while the zoom is
 * not 100% (so the way back is always visible) and flashes briefly after any
 * change. Click or tap resets to 100%. No animation under reduced motion.
 */
export function BoardZoomPill() {
  const { t } = useTranslation("game");
  const zoom = useBoardZoom();
  const enabled = usePreferencesStore((s) => s.boardZoomGestures);
  const [lingering, setLingering] = useState(false);
  const previous = useRef(zoom);

  useEffect(() => {
    if (previous.current === zoom) return undefined;
    previous.current = zoom;
    setLingering(true);
    const id = window.setTimeout(() => setLingering(false), LINGER_MS);
    return () => window.clearTimeout(id);
  }, [zoom]);

  if (!enabled || (zoom === BOARD_ZOOM_DEFAULT && !lingering)) return null;

  const percent = boardZoomPercent(zoom);
  return (
    <button
      type="button"
      data-testid="board-zoom-pill"
      aria-label={t("board.zoomPillReset")}
      title={t("board.zoomPillReset")}
      onClick={resetBoardZoom}
      className="absolute left-2 top-1/2 z-40 -translate-y-1/2 flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/15 bg-black/70 px-3 text-xs font-medium text-slate-100 shadow-lg backdrop-blur motion-safe:transition-opacity"
    >
      {t("board.zoomPill", { percent })}
    </button>
  );
}
