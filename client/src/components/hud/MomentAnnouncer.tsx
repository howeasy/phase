import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { MOMENT_KINDS, MOMENTS } from "../../animation/momentTable.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { getPlayerDisplayName } from "../../stores/multiplayerStore.ts";

const ANNOUNCEMENT_CLEAR_MS = 5000;

interface Line {
  key: number;
  text: string;
}

const EMPTY_LINES: Line[] = [];

/** Announce the committed holder, regardless of what the visual queue can play. */
export function MomentAnnouncer() {
  const { t } = useTranslation("game");
  const [lines, setLines] = useState(EMPTY_LINES);
  const nextKey = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useLayoutEffect(() => {
    const clear = () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      setLines(EMPTY_LINES);
    };
    return useGameStore.subscribe((next, previous) => {
      const { gameState: before } = previous;
      const { gameState: after, announcedEvents: events } = next;
      if (!after || next.gameSessionGeneration !== previous.gameSessionGeneration
        || next.gameId !== previous.gameId || next.rewindCount !== previous.rewindCount) {
        clear();
        return;
      }
      if (!before || !events?.length || next.engineCommitEpoch === previous.engineCommitEpoch) return;

      // Only events published as news for this board can name its final holders.
      let batch: Line[] | undefined;
      for (const moment of MOMENT_KINDS) {
        const spec = MOMENTS[moment];
        const slot = spec.holder(after);
        if (slot === null || slot === spec.holder(before)
          || !events.some((event) => (event.type === "MonarchChanged" || event.type === "InitiativeTaken")
            && event.type === spec.event && event.data.player_id === slot)) continue;
        const name = getPlayerDisplayName(slot, undefined, "seat");
        const text = moment === "monarch" ? t("badges.monarchAnnouncement", { name }) : t("badges.initiativeAnnouncement", { name });
        (batch ??= []).push({ key: ++nextKey.current, text });
      }
      if (batch) {
        const published = batch;
        setLines((current) => [...current, ...published]);
        clearTimeout(timer.current);
        timer.current = setTimeout(clear, ANNOUNCEMENT_CLEAR_MS);
      }
    });
  }, [t]);

  useLayoutEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">
      {lines.map(({ key, text }) => <span key={key} className="block">{text}</span>)}
    </div>
  );
}
