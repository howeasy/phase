import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { readMoments } from "../../animation/momentCues.ts";
import { MOMENT_KINDS, MOMENTS, type Moment } from "../../animation/momentTable.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { getPlayerDisplayName } from "../../stores/multiplayerStore.ts";

const ANNOUNCEMENT_CLEAR_MS = 5000;

interface Line {
  key: number;
  moment: Moment;
  slot: PlayerId;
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
      const { gameState: after, announcedEvents, advancedMoments } = next;
      if (!after || next.gameSessionGeneration !== previous.gameSessionGeneration
        || next.gameId !== previous.gameId || next.rewindCount !== previous.rewindCount) {
        clear();
        return;
      }
      if (!before || next.engineCommitEpoch === previous.engineCommitEpoch) return;

      // Only events published as news for this board can name its final holders.
      const events = advancedMoments?.announced ?? announcedEvents;
      let batch: Line[] | undefined;
      for (const moment of MOMENT_KINDS) {
        const spec = MOMENTS[moment];
        const slot = spec.holder(after);
        if (slot === null || slot === spec.holder(before)
          || !events?.some((event) => (event.type === "MonarchChanged" || event.type === "InitiativeTaken")
            && event.type === spec.event && event.data.player_id === slot)) continue;
        const name = getPlayerDisplayName(slot, undefined, "seat");
        const text = moment === "monarch" ? t("badges.monarchAnnouncement", { name }) : t("badges.initiativeAnnouncement", { name });
        (batch ??= []).push({ key: ++nextKey.current, moment, slot, text });
      }
      const published = batch;
      const history = advancedMoments?.events ?? (next.events === previous.events ? [] : next.events);
      setLines((current) => {
        if (current.length === 0) return published ?? current;
        // A replacement can invalidate present-tense news even if the holder is unchanged.
        if (!published && !readMoments(before, history, after).follows) return EMPTY_LINES;
        const stillCurrent = ({ moment, slot }: Line) =>
          MOMENTS[moment].holder(after) === slot && !published?.some((line) => line.moment === moment);
        if (!published && current.every(stillCurrent)) return current;
        const kept = current.filter(stillCurrent);
        return published ? [...kept, ...published] : kept;
      });
      if (published) {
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
