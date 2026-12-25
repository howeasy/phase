import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type GameLogEntry, type LogCategory, type ObjectId } from "../../adapter/types.ts";
import { GAME_Z } from "../../constants/ui.ts";
import { useIsMobile } from "../../hooks/useIsMobile.ts";
import { useIsLogSheet } from "./useIsLogSheet.ts";
import { useCanActForWaitingState } from "../../hooks/usePlayerId.ts";
import { useMultiplayerStore } from "../../stores/multiplayerStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { isOpenlyNamed } from "../../viewmodel/cardProps.ts";
import {
  filterLogByView,
  joinRows,
  logPresentation,
  logRuns,
  timelineRowSeq,
  timelineRows,
  type LogView,
} from "../../viewmodel/logFormatting.ts";
import {
  exportLogEntriesJson,
  filterLogEntries,
  segmentsToPlainText,
  uniqueTurns,
} from "../../viewmodel/logSearch.ts";
import { LogEntry } from "./LogEntry.tsx";
import { LogDividerRow } from "./LogDividerRow.tsx";
import { LogSheet } from "./LogSheet.tsx";
import { CATEGORY_LABEL_KEYS, LOG_HEADER_BUTTON, LogFilterDot, LogMenu } from "./LogMenu.tsx";
import { copyText } from "../../services/copyText";
import { PEEK_LOG_TITLE_SLOT } from "../modal/peekTabGeometry.ts";

const EMPTY_LOG: GameLogEntry[] = [];
// Rows off screen have estimated heights until laid out, so the end can move
// once more after the first scroll.
function scrollToEnd(element: HTMLDivElement) {
  element.scrollTop = element.scrollHeight;
  const reached = element.scrollTop;
  requestAnimationFrame(() => {
    // Not if the reader has scrolled back up in the meantime.
    if (element.scrollTop >= reached) element.scrollTop = element.scrollHeight;
  });
}

function isNearBottom(element: HTMLDivElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 32;
}

/** A reader's place as a row and where it sat. Pixels alone don't survive a
 *  remount: rows off screen only have estimated heights until laid out. */
interface Place {
  index: number;
  offset: number;
}

function readPlace(element: HTMLElement): Place | null {
  const rows = element.querySelector('[role="list"]')?.children;
  if (!rows?.length) return null;
  const top = element.getBoundingClientRect().top;
  // The first row still showing.
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  return { index: low, offset: rows[low].getBoundingClientRect().top - top };
}

function returnToPlace(element: HTMLElement, place: Place) {
  const row = element.querySelector('[role="list"]')?.children[place.index];
  if (row) element.scrollTop += row.getBoundingClientRect().top - element.getBoundingClientRect().top - place.offset;
}

/** About half a second: long enough for the sheet to slide in and its rows to be measured. */
const SETTLE_FRAMES = 30;

// On short screens the header rows can push even a bottom-scrolled list out of
// view. Keep the list's follow tolerance separate from the outer viewport's rounding.
function listEndVisible(body: HTMLDivElement | null, panel: HTMLElement | null): boolean {
  return !!body && !!panel && [body, panel].every(
    (port) => port.scrollHeight - port.scrollTop - port.clientHeight <= 1,
  );
}

export function GameLogPanel() {
  const { t } = useTranslation("game");
  const logHistory = useGameStore((s) => s.logHistory ?? EMPTY_LOG);
  const logPanelLastChoice = usePreferencesStore((s) => s.logPanelLastChoice);
  const isGameOver = useGameStore((s) => s.gameState?.waiting_for?.type === "GameOver");
  const isOpen = useUiStore((s) => s.logPanelOpen);
  const setLogPanelOpen = useUiStore((s) => s.setLogPanelOpen);
  const setLogPanelOpenByUser = useUiStore((s) => s.setLogPanelOpenByUser);
  const inspectObjectSticky = useUiStore((s) => s.inspectObjectSticky);
  const gameSessionGeneration = useGameStore((s) => s.gameSessionGeneration);
  const hasGame = useGameStore((s) => s.gameState !== null);
  const isMobile = useIsMobile();
  const isPhone = useIsLogSheet();
  // On a phone the sheet covers where prompts and targets are, so it gives way
  // when this player gets one to answer. Ordinary priority is not one. The prompt
  // is compared by content, so a resent copy of it doesn't count as a new one.
  const canAct = useCanActForWaitingState();
  const prompt = useGameStore((s) => s.waitingFor != null && s.waitingFor.type !== "Priority" && s.waitingFor.type !== "GameOver"
    ? JSON.stringify(s.waitingFor)
    : null);
  const choosingAbility = useUiStore((s) => s.pendingAbilityChoice != null);
  const sheetPrompt = !isPhone ? null : choosingAbility ? "ability choice" : canAct ? prompt : null;

  const [view, setView] = useState<LogView>("timeline");
  const [searchQuery, setSearchQuery] = useState("");
  const [turnFilter, setTurnFilter] = useState<number | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<Set<LogCategory>>(new Set());
  const [showHiddenInformation, setShowHiddenInformation] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [copyStatus, setCopyStatus] = useState<"success" | "failure" | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  // Set by the search button, so only opening search takes focus: the field
  // also mounts when a log closed with search open is opened again.
  const focusSearchRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastGameSessionRef = useRef(gameSessionGeneration);
  const copyResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nearBottomRef = useRef(true);
  const placeRef = useRef<Place | null>(null);
  // While the sheet settles, its own scrolling is not the reader's.
  const restoringRef = useRef(false);

  const presentationFiltered = useMemo(
    () => filterLogByView(logHistory, view, categoryFilter.size > 0 ? categoryFilter : null, showHiddenInformation),
    [logHistory, view, categoryFilter, showHiddenInformation],
  );
  const boardNames = useMultiplayerStore((s) => s.playerNames);
  const filteredEntries = useMemo(
    () =>
      filterLogEntries(presentationFiltered, {
        query: searchQuery,
        categories: null,
        turn: turnFilter,
        boardNames,
      }),
    [presentationFiltered, searchQuery, turnFilter, boardNames],
  );
  // The last thing that happened in this view, whatever a search leaves showing.
  const newestSeq = useMemo(
    () => presentationFiltered.findLast((e) => logPresentation(e).boundary === "None")?.seq,
    [presentationFiltered],
  );
  const rows = useMemo(
    () => timelineRows(filteredEntries, categoryFilter.has("Turn")),
    [categoryFilter, filteredEntries],
  );
  const headedTurns = useMemo(
    () => new Set(rows.flatMap((row) => row.type === "divider" && row.divider.turnSegments ? [row.divider.turn] : [])),
    [rows],
  );
  // Only the Timeline joins: Details and Diagnostics keep every row, as do Copy and Export.
  const runs = useMemo(
    () => (view === "timeline" ? logRuns(filterLogByView(logHistory, "timeline")) : null),
    [logHistory, view],
  );
  const shownRows = useMemo(() => joinRows(rows, runs), [rows, runs]);
  const availableTurns = useMemo(() => uniqueTurns(logHistory), [logHistory]);
  const filterSignature = useMemo(
    () => JSON.stringify({
      categories: Array.from(categoryFilter).sort(),
      searchQuery,
      showHiddenInformation,
      turnFilter,
      view,
    }),
    [categoryFilter, searchQuery, showHiddenInformation, turnFilter, view],
  );
  const lastVisibleLogSeqRef = useRef(rows[rows.length - 1] && timelineRowSeq(rows[rows.length - 1]));
  const lastFilterSignatureRef = useRef(filterSignature);

  // Restore the user's remembered choice at the start of EVERY game session,
  // not merely on mount. Rematch navigates /game/:id -> /game/:newId and the
  // route carries no `key` (App.tsx:136), so this component RE-RENDERS in
  // place rather than remounting — a mount-scoped ref would leave a game-over
  // reveal's open panel standing through every subsequent rematch.
  // Authoritative (it can close, not only open) because `logPanelOpen` lives
  // in the non-persisted uiStore, which is a module singleton that outlives
  // the game and is not reset by sessionCleanup.
  // The mobile gate stays HERE rather than moving into the store's default
  // because `logPanelLastChoice` is persisted and travels between a user's
  // devices: services/backup.ts snapshots the raw blob and restore rehydrates
  // it, so a platform-derived persisted default would let a desktop's "open"
  // ride a backup onto a phone. Only a check at the point of consumption is
  // device-correct — and that matters MORE now the value is written
  // automatically on every user toggle.
  // The page takes clicks while a game is still loading, and the arriving game
  // installs under a new generation. The panel was already seeded for that load
  // (`null`), so the arrival must not overwrite a log the user opened meanwhile.
  const seededSessionRef = useRef<number | null | undefined>(undefined);
  // Seed before the first paint. A passive effect let a menu click briefly open
  // the panel and then overwrite that user action with the prior session's
  // remembered choice.
  useLayoutEffect(() => {
    const session = hasGame ? gameSessionGeneration : null;
    const seededSession = seededSessionRef.current;
    seededSessionRef.current = session;
    if (seededSession === session || seededSession === null) return;
    setLogPanelOpen(!isMobile && logPanelLastChoice === "open");
  }, [gameSessionGeneration, hasGame, isMobile, logPanelLastChoice, setLogPanelOpen]);

  useEffect(() => {
    if (isGameOver) setLogPanelOpen(true);
  }, [isGameOver, setLogPanelOpen]);

  // Once for each new prompt, before it takes focus and without touching the
  // remembered choice: a player who opens the sheet again keeps it.
  useLayoutEffect(() => {
    if (sheetPrompt != null) setLogPanelOpen(false);
  }, [sheetPrompt, setLogPanelOpen]);

  // The sheet comes back where the reader left it, or at the newest row.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!isPhone || !isOpen || !element) return;
    const place = nearBottomRef.current ? null : placeRef.current;
    let frame = 0;
    let left = SETTLE_FRAMES;
    const stop = () => {
      restoringRef.current = false;
      cancelAnimationFrame(frame);
    };
    const hold = () => {
      if (place) returnToPlace(element, place);
      else {
        element.scrollTop = element.scrollHeight;
        // Rows that arrived while it was closed are in view now.
        setUnreadCount(0);
      }
      if (--left > 0) frame = requestAnimationFrame(hold);
      else restoringRef.current = false;
    };
    restoringRef.current = true;
    hold();
    // The reader takes over at once.
    element.addEventListener("pointerdown", stop);
    element.addEventListener("wheel", stop);
    return () => {
      stop();
      element.removeEventListener("pointerdown", stop);
      element.removeEventListener("wheel", stop);
    };
  }, [isOpen, isPhone]);

  useEffect(() => {
    const nextLogSeq = rows[rows.length - 1] && timelineRowSeq(rows[rows.length - 1]);
    const previousLogSeq = lastVisibleLogSeqRef.current;
    lastVisibleLogSeqRef.current = nextLogSeq;
    const filtersChanged = lastFilterSignatureRef.current !== filterSignature;
    lastFilterSignatureRef.current = filterSignature;
    const sessionChanged = lastGameSessionRef.current !== gameSessionGeneration;
    lastGameSessionRef.current = gameSessionGeneration;
    if (filtersChanged || sessionChanged) {
      setUnreadCount(0);
      return;
    }
    if (nextLogSeq == null || (previousLogSeq != null && nextLogSeq < previousLogSeq)) {
      setUnreadCount(0);
      return;
    }
    if (nextLogSeq === previousLogSeq) return;
    const newEntries = rows.filter(
      (row) => row.type === "entry" && (previousLogSeq == null || timelineRowSeq(row) > previousLogSeq),
    ).length;
    if (newEntries === 0) return;
    const element = scrollRef.current;
    if (element && nearBottomRef.current && listEndVisible(bodyRef.current, panelRef.current)) {
      requestAnimationFrame(() => scrollToEnd(element));
      return;
    }
    setUnreadCount((count) => count + newEntries);
  }, [filterSignature, gameSessionGeneration, rows]);

  useEffect(() => () => {
    if (copyResetRef.current) clearTimeout(copyResetRef.current);
  }, []);

  const jumpToLatest = useCallback(() => {
    const element = scrollRef.current;
    if (element) {
      scrollToEnd(element);
      // Reveal the list as well as its last event on a short screen.
      const body = bodyRef.current;
      if (body) {
        body.scrollTop = body.scrollHeight;
        // When even the header fills the panel, let it scroll away to leave a
        // complete event above the safe edge.
        const panel = panelRef.current;
        if (panel) panel.scrollTop = panel.scrollHeight;
      }
      // The pill leaves with the click; the keyboard stays in the log.
      element.focus({ preventScroll: true });
    }
    nearBottomRef.current = true;
    setUnreadCount(0);
  }, []);

  const handleScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element || restoringRef.current) return;
    if (isPhone) placeRef.current = readPlace(element);
    nearBottomRef.current = isNearBottom(element);
    if (nearBottomRef.current && listEndVisible(bodyRef.current, panelRef.current)) setUnreadCount(0);
  }, [isPhone]);

  const toggleCategory = (category: LogCategory) => {
    setCategoryFilter((previous) => {
      const next = new Set(previous);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  const clearFilters = () => {
    setSearchQuery("");
    setTurnFilter(null);
    setCategoryFilter(new Set());
    setShowHiddenInformation(false);
  };

  // The line and the empty list's button leave with the filters they clear,
  // so focus moves to the list instead of dropping to the page.
  const clearAndStay = () => {
    clearFilters();
    scrollRef.current?.focus({ preventScroll: true });
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery("");
  };

  const escapeSearch = () => {
    closeSearch();
    searchButtonRef.current?.focus();
  };

  const focusSearchField = useCallback((input: HTMLInputElement | null) => {
    if (!input || !focusSearchRef.current) return;
    focusSearchRef.current = false;
    input.focus();
  }, []);

  // A new game, a rematch or the next game of a match starts unfiltered. An
  // engine recovery reinstalls the same game and keeps the reader's choices.
  // Between games the engine already counts the next one while the board and log
  // still hold the last, so the key waits until that game is under way.
  const gameKey = useGameStore((s) => (s.gameState && s.gameState.match_phase !== "BetweenGames"
    ? `${s.gameId}:${s.gameState.game_number ?? 1}`
    : null));
  const lastGameKeyRef = useRef(gameKey);
  useEffect(() => {
    if (gameKey === null) return;
    const previous = lastGameKeyRef.current;
    lastGameKeyRef.current = gameKey;
    if (previous === null || previous === gameKey) return;
    setSearchOpen(false);
    setSearchQuery("");
    setTurnFilter(null);
    setCategoryFilter(new Set());
    setShowHiddenInformation(false);
    nearBottomRef.current = true;
    placeRef.current = null;
  }, [gameKey]);

  const reportCopyStatus = useCallback((status: "success" | "failure") => {
    setCopyStatus(status);
    if (copyResetRef.current) clearTimeout(copyResetRef.current);
    copyResetRef.current = setTimeout(() => setCopyStatus(null), 3000);
  }, []);

  const inspectLogCardSticky = useCallback(
    (objectId: ObjectId, cardName: string, pointerType?: string) => {
      // The entry names a card at one moment. If its object is hidden or another card by now, the name opens the card it names.
      const object = useGameStore.getState().gameState?.objects[objectId];
      // An entry about a face-down card names nothing, so it opens the object itself.
      const target = !object || !cardName || isOpenlyNamed(object, cardName) ? objectId : cardName;
      inspectObjectSticky(target, cardName || undefined, "cursor", cardName || undefined, undefined, undefined, pointerType);
    },
    [inspectObjectSticky],
  );

  const handleExport = () => {
    const blob = new Blob([exportLogEntriesJson(filteredEntries)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `phase-log-${Date.now()}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    const text = filteredEntries
      .map((entry) => {
        const category = t(CATEGORY_LABEL_KEYS[entry.category]);
        const phase = t(`phaseName.${entry.phase}`);
        const context = entry.turn > 0 ? t("log.copyContext", { turn: entry.turn, phase, category }) : category;
        return `${context}: ${segmentsToPlainText(entry.segments)}`;
      })
      .join("\n");
    reportCopyStatus((await copyText(text)) ? "success" : "failure");
  };

  const narrowed = searchQuery !== "" || turnFilter != null || categoryFilter.size > 0;
  const filterSummary = t("log.filterSummary", { count: filteredEntries.length });

  if (!isPhone && !isOpen) return null;

  const panel = (present: boolean) => (
        <aside
          ref={panelRef}
          data-game-log-panel={present ? "" : undefined}
          onScroll={handleScroll}
          role="region"
          aria-label={t("log.panelLabel")}
          // One Escape per step: the menu takes its own first, then search, then the game.
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // A held Escape that closed the menu or the search goes no further.
            if (event.repeat) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            if (!searchOpen) return;
            event.preventDefault();
            event.stopPropagation();
            escapeSearch();
          }}
          // Above the board at all times: a carried card passes behind the log, and nothing that
          // overhangs the board can take its pointer.
          style={{ zIndex: GAME_Z.gameLog }}
          // In the half-height log, keep the header targets at 44px and the
          // event text within its 20px line even at a large root font. A banner
          // plus the top safe inset can push the fallback into the log. Reserve
          // its lane through scrolling. Keep header padding unchanged because it
          // measures the space available without the tab.
          className={`[body:has([data-connection-banner]):has([data-restore-beside-menu])_&]:[--restore-end:calc(max(64px,3rem_+_2px)_+_48px_+_env(safe-area-inset-left,0px))] relative flex ${isPhone ? "h-full" : "h-[min(50dvh,28rem)] min-[640px]:max-lg:portrait:h-[min(30dvh,28rem)] lg:h-full lg:w-80 lg:border-l lg:border-t-0"} w-full shrink-0 flex-col border-t border-gray-700 ${isPhone ? "bg-gray-900" : "bg-gray-900/95"} pb-[env(safe-area-inset-bottom)] shadow-2xl max-lg:overflow-y-auto max-lg:[container:game-log/size] max-lg:[--spacing:4px] max-lg:[--text-sm:min(0.875rem,18px)]`}
        >
          {isPhone && (
            <div data-log-sheet-grip="" aria-hidden="true" className="flex shrink-0 touch-none justify-center pt-2 [@container_game-log_(height<260px)]:pt-1">
              <span className="h-1 w-10 rounded-full bg-gray-600" />
            </div>
          )}
          <div data-log-header="" className={`${isPhone ? "touch-none " : ""}flex shrink-0 items-center gap-1 border-b border-gray-700 px-3 py-2 max-lg:[@media(max-height:380px)]:py-1 [@container_game-log_(height<260px)]:py-0! max-lg:pr-[max(12px,env(safe-area-inset-right,0px))] max-lg:[body:has([data-un-launcher])_&]:pl-[calc(64px_+_env(safe-area-inset-left,0px))]`}>
            <h3 className={`ml-[max(0px,var(--restore-end,0px)_-_12px)] max-lg:[body:has([data-un-launcher])_&]:ml-[max(0px,var(--restore-end,0px)_-_64px_-_env(safe-area-inset-left,0px))] min-w-0 flex-1 truncate text-sm font-semibold text-gray-100 max-lg:text-[min(0.875rem,18px)] ${PEEK_LOG_TITLE_SLOT}`}>{t("log.title")}</h3>
            <div data-log-actions="" className="flex shrink-0 items-center gap-1 [@container_game-log_(height<105px)]:gap-0">
              <button
                ref={searchButtonRef}
                type="button"
                onClick={() => {
                  if (searchOpen) {
                    closeSearch();
                    return;
                  }
                  focusSearchRef.current = true;
                  setSearchOpen(true);
                }}
                aria-expanded={searchOpen}
                aria-label={t("log.searchLabel")}
                className={LOG_HEADER_BUTTON}
              >
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" className="h-5 w-5">
                  <circle cx="9" cy="9" r="5.5" />
                  <path d="m13.2 13.2 3.3 3.3" />
                </svg>
                {searchQuery && <LogFilterDot />}
              </button>
              <LogMenu
                view={view}
                onView={setView}
                showHiddenInformation={showHiddenInformation}
                onShowHiddenInformation={setShowHiddenInformation}
                turnFilter={turnFilter}
                onTurnFilter={setTurnFilter}
                availableTurns={availableTurns}
                categoryFilter={categoryFilter}
                onToggleCategory={toggleCategory}
                onClear={clearFilters}
                onCopy={() => void handleCopy()}
                onExport={handleExport}
                entryCount={filteredEntries.length}
              />
              <button type="button" onClick={() => setLogPanelOpenByUser(false)} className={LOG_HEADER_BUTTON} aria-label={t("log.closeLog")}>
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" className="h-5 w-5">
                  <path d="m5 5 10 10M15 5 5 15" />
                </svg>
              </button>
            </div>
          </div>

          {/* Keeps the jump pill at the foot of the panel while the body scrolls. */}
          <div className="[body:has([data-connection-banner]):has([data-restore-beside-menu])_&]:pl-[var(--restore-end)]! relative flex min-h-0 flex-1 flex-col max-lg:min-h-[min(100%,53px)]">
            {/* Position both scrollports so absolutely positioned screen-reader
                labels can't extend the panel past the list when jumping.
                Reserve one 37px event plus 8px on each side. */}
            <div ref={bodyRef} onScroll={handleScroll} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto [@container_game-log_(height<105px)]:[body:has([data-un-launcher])_&]:pl-[calc(64px_+_env(safe-area-inset-left,0px))] max-lg:pr-[env(safe-area-inset-right,0px)]">
              {searchOpen && (
                <div className="flex shrink-0 items-center gap-2 border-b border-gray-800 px-3 py-1.5 [@container_game-log_(height<260px)]:py-0">
                  <label className="sr-only" htmlFor="game-log-search">{t("log.searchLabel")}</label>
                  <input ref={focusSearchField} id="game-log-search" type="search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder={t("log.searchPlaceholder")} className="block min-h-[44px] w-full min-w-0 rounded-md border border-gray-700 bg-gray-950 px-2 py-1 text-xs text-gray-200 placeholder:text-gray-600 focus:border-cyan-500 focus:outline-none" />
                  <span className="shrink-0 text-[10px] tabular-nums text-gray-500">{filterSummary}</span>
                </div>
              )}
              {narrowed && !(isPhone && searchOpen && turnFilter == null && categoryFilter.size === 0) && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800 px-3 text-[11px] text-gray-300">
                  <span className="min-w-0 truncate">{t("log.filtered")}</span>
                  <button type="button" onClick={clearAndStay} className="min-h-[44px] shrink-0 rounded px-2 text-cyan-300 hover:bg-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">{t("log.clearFilters")}</button>
                </div>
              )}

              <div ref={scrollRef} role="region" tabIndex={0} aria-label={t("log.title")} onScroll={handleScroll} className={`${isPhone ? "[mask-image:linear-gradient(to_bottom,transparent,black_1.25rem)] " : ""}relative select-text [@container_game-log_(height<53px)]:py-0 flex-1 min-h-[min(100%,112px)] overflow-y-auto px-2 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400`}>
                {rows.length === 0 ? (
                  <div className="py-4 text-center text-xs text-gray-500">
                    <p>{t("log.noMatchingEvents")}</p>
                    <button type="button" onClick={clearAndStay} className="mt-2 min-h-11 rounded px-2 text-cyan-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
                      {t("log.clearFilters")}
                    </button>
                  </div>
                ) : (
                  <div role="list">
                    {shownRows.map((row) => row.type === "entry" ? (
                      <LogEntry
                        key={row.key}
                        count={row.count}
                        entry={row.entry}
                        newest={row.entry.seq === newestSeq}
                        categoryLabel={t(CATEGORY_LABEL_KEYS[row.entry.category])}
                        showCategoryLabel={view !== "timeline"}
                        onInspectObjectSticky={inspectLogCardSticky}
                      />
                    ) : (
                      <LogDividerRow key={`divider-${row.divider.seq}`} divider={row.divider} headed={headedTurns.has(row.divider.turn)} />
                    ))}
                  </div>
                )}
              </div>
            </div>
            {unreadCount > 0 && (
              // A panel too short to hold it beside the header buttons stands it
              // just above, at the safe edge.
              <button
                type="button"
                data-log-jump=""
                onClick={jumpToLatest}
                aria-label={t("log.jumpToLatest", { count: unreadCount })}
                title={t("log.jumpToLatest", { count: unreadCount })}
                className={`absolute bottom-2 ${isPhone ? "right-2" : "left-1/2 -translate-x-1/2"} [@container_game-log_(height<105px)]:fixed [@container_game-log_(height<105px)]:z-10 [@container_game-log_(height<105px)]:left-auto [@container_game-log_(height<105px)]:translate-x-0 [@container_game-log_(height<105px)]:right-[env(safe-area-inset-right,0px)] [@container_game-log_(height<105px)]:bottom-[min(50dvh,28rem)] min-h-[44px] min-w-[44px] rounded-full bg-cyan-700 px-3 text-[11px] font-medium tabular-nums text-white shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200`}
              >
                ↓ {unreadCount > 99 ? "99+" : unreadCount}
              </button>
            )}
          </div>
          <p className="sr-only top-0" aria-live="polite">{copyStatus === "success" ? t("log.copySuccess") : copyStatus === "failure" ? t("log.copyFailure") : filterSummary}</p>
        </aside>
  );

  if (!isPhone) return panel(true);
  return (
    <LogSheet
      open={isOpen}
      onClose={() => setLogPanelOpenByUser(false)}
      onEscape={() => (searchOpen ? escapeSearch() : setLogPanelOpenByUser(false))}
    >
      {panel}
    </LogSheet>
  );
}
