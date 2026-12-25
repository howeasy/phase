import type {
  GameLogEntry,
  LogBoundary,
  LogCategory,
  LogImportance,
  LogPresentation,
} from "../adapter/types";

export type LogView = "timeline" | "details" | "diagnostics";

export interface LogDivider {
  seq: number;
  turn: number;
  phase: GameLogEntry["phase"];
  boundary: Exclude<LogBoundary, "None">;
  /** Engine-authored TurnStarted segments, retained when a later phase boundary coalesces. */
  turnSegments: GameLogEntry["segments"] | null;
}

export type LogTimelineRow =
  | { type: "entry"; entry: GameLogEntry }
  | { type: "divider"; divider: LogDivider };

export function timelineRowSeq(row: LogTimelineRow): number {
  return row.type === "entry" ? row.entry.seq : row.divider.seq;
}

const LEGACY_PRESENTATION: LogPresentation = {
  importance: "Detail",
  tone: "Neutral",
  boundary: "None",
  visibility: "Public",
};

/** The only compatibility seam for persisted pre-presentation entries. */
export function logPresentation(entry: GameLogEntry): LogPresentation {
  return entry.presentation ?? LEGACY_PRESENTATION;
}

function matchesView(importance: LogImportance, view: LogView): boolean {
  switch (view) {
    case "timeline":
      return importance === "Essential" || importance === "Context";
    case "details":
      return importance !== "Diagnostic";
    case "diagnostics":
      return true;
  }
}

/** Filters engine-authored presentation metadata; no category/text heuristic is used. */
export function filterLogByView(
  entries: GameLogEntry[],
  view: LogView,
  categories: Set<LogCategory> | null = null,
  showHiddenInformation = false,
): GameLogEntry[] {
  return entries.filter((entry) => {
    if (
      logPresentation(entry).visibility === "HiddenInformation"
      && (view !== "diagnostics" || !showHiddenInformation)
    ) {
      return false;
    }
    const explicitCategory = categories?.has(entry.category) ?? false;
    const presentation = logPresentation(entry);
    // A category drill-down still needs engine-authored turn/phase context.
    // Keep boundaries structurally; timelineRows decides whether a retained
    // boundary has adjacent content worth rendering.
    if (categories && !explicitCategory && presentation.boundary !== "None") return true;
    if (categories && !explicitCategory) return false;
    if (entry.category === "Debug") return view === "diagnostics" || explicitCategory;
    if (explicitCategory) return true;
    if (!entry.presentation) return view !== "timeline";
    return matchesView(presentation.importance, view);
  });
}

/** A card dealing damage: copies of one card doing the same thing are one story. */
function sourceMayDiffer(entry: GameLogEntry): boolean {
  const [source, verb] = entry.segments;
  return source?.type === "CardName" && verb?.type === "Text" && verb.value.startsWith(" deals ");
}

function sameSentence(a: GameLogEntry, b: GameLogEntry): boolean {
  if (
    a.game_number !== b.game_number || a.turn !== b.turn || a.phase !== b.phase || a.category !== b.category
    || a.segments.length !== b.segments.length
    // Two tokens can share a name and not a picture.
    || a.token_image_ref?.preset_id !== b.token_image_ref?.preset_id
    || logPresentation(a).boundary !== "None" || logPresentation(b).boundary !== "None"
  ) {
    return false;
  }
  return a.segments.every((segment, index) => {
    const other = b.segments[index]!;
    if (index === 0 && segment.type === "CardName" && other.type === "CardName" && sourceMayDiffer(a)) {
      return segment.value.name === other.value.name;
    }
    return JSON.stringify(segment) === JSON.stringify(other);
  });
}

/**
 * Which run of identical rows each row belongs to, by the run's first `seq`.
 * Rows join only when every word, number, player and object matches, so give it
 * the whole Timeline: a search or filter must not bring strangers together.
 */
export function logRuns(entries: GameLogEntry[]): Map<number, number> {
  const runs = new Map<number, number>();
  let head: GameLogEntry | undefined;
  for (const entry of entries) {
    if (!head || !sameSentence(head, entry)) head = entry;
    runs.set(entry.seq, head.seq);
  }
  return runs;
}

export type LogShownRow =
  | { type: "divider"; divider: LogDivider }
  /** `entry` is the newest of the joined rows; `key` is the first shown seq of this run. */
  | { type: "entry"; key: number; entry: GameLogEntry; count: number };

export function joinRows(rows: LogTimelineRow[], runs: ReadonlyMap<number, number> | null): LogShownRow[] {
  const shown: LogShownRow[] = [];
  let openRun: number | null = null;
  for (const row of rows) {
    if (row.type === "divider") {
      shown.push(row);
      openRun = null;
      continue;
    }
    const run = runs?.get(row.entry.seq) ?? row.entry.seq;
    const last = shown[shown.length - 1];
    if (last?.type === "entry" && openRun === run) {
      last.entry = row.entry;
      last.count += 1;
    } else {
      // A category filter can bring a Detail row between two members of one
      // run, so the run's head seq would collide for both shown halves.
      shown.push({ type: "entry", key: row.entry.seq, entry: row.entry, count: 1 });
      openRun = run;
    }
  }
  return shown;
}

/**
 * Replaces retained boundary entries with a divider before the next retained
 * content row. A pending turn and phase coalesce into one divider. Explicit
 * category drill-downs may retain a standalone nonzero-turn boundary.
 */
export function timelineRows(
  entries: GameLogEntry[],
  retainStandaloneBoundary = false,
): LogTimelineRow[] {
  const rows: LogTimelineRow[] = [];
  let pending: LogDivider | null = null;

  for (const entry of entries) {
    const presentation = logPresentation(entry);
    if (presentation.boundary !== "None") {
      if (retainStandaloneBoundary && pending !== null && pending.turn !== 0) {
        rows.push({ type: "divider", divider: pending });
      }
      // TypeScript loses the carried loop value's union type at this assignment
      // site, although a prior boundary can leave a divider pending.
      const previousPending = pending as LogDivider | null;
      pending = {
        seq: entry.seq,
        turn: entry.turn,
        phase: entry.phase,
        boundary: presentation.boundary,
        turnSegments: presentation.boundary === "Turn"
          ? entry.segments
          : previousPending?.turn === entry.turn
            ? previousPending.turnSegments
            : null,
      };
      continue;
    }
    if (pending?.turn === 0) {
      pending = null;
    } else if (pending) {
      rows.push({ type: "divider", divider: pending });
      pending = null;
    }
    rows.push({ type: "entry", entry });
  }
  if (retainStandaloneBoundary && pending !== null && pending.turn !== 0) {
    rows.push({ type: "divider", divider: pending });
  }
  return rows;
}

/**
 * The name the board shows for a player the log names, else the engine's. The
 * board calls the viewer's own seat "You" in solo games, which does not read
 * inside the engine's third-person sentences, so that seat keeps the engine's.
 */
export function shownPlayerName(
  boardNames: ReadonlyMap<number, string>,
  player: { player_id: number; name: string },
): string {
  const name = boardNames.get(player.player_id);
  return name && name !== "You" ? name : player.name;
}

/** The player an engine-authored turn entry names, for the turn's heading. */
export function turnPlayer(segments: GameLogEntry["segments"]) {
  const player = segments.find((segment) => segment.type === "PlayerName");
  return player?.type === "PlayerName" ? player.value : null;
}

export function importanceClass(importance: LogImportance): string {
  switch (importance) {
    case "Essential":
      return "text-gray-100";
    case "Context":
      return "text-gray-200";
    case "Detail":
      return "text-gray-300";
    case "Diagnostic":
      return "text-gray-400";
  }
}
