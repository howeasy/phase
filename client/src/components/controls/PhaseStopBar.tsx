import type { ParseKeys, TFunction } from "i18next";
import type { Phase, PhaseStop, PhaseStopScope } from "../../adapter/types";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useIsCompactHeight } from "../../hooks/useIsCompactHeight.ts";
import { useGameStore } from "../../stores/gameStore";
import { usePreferencesStore } from "../../stores/preferencesStore";
import { GameplayTooltip } from "../ui/GameplayTooltip.tsx";
import { PhaseIconFor } from "./phaseIcons.tsx";

// Turn-phase glyphs live in `./phaseIcons.tsx` — one hand-written SVG component
// per phase, in the same shape as `chrome/SparkleIcon.tsx` and
// `chrome/navIcons.tsx`. Two phases used to render visually identical inline
// SVGs here (both main phases were the same diamond; begin-combat and
// combat-damage were both crossed swords), which left the bar with no visual
// cue for which phase a click would set a stop on. `phaseIcons.tsx` documents
// the mapping and the shape language.
//
// Sizing note: each glyph is drawn on a 24-unit grid and defaults to 16px. The
// classes at the call sites carry the responsive sizes and are what actually
// decide the rendered box (`PhaseDot` below, plus the mobile chip/sheet's own
// `[&>svg]:h-*` containers). They are one step above the 10/14px the old 14-grid
// glyphs used, because a 2-unit stroke on a 24 grid is optically thinner at the
// same pixel size: at 10px it scales to ~0.83px and reads as a hairline.

const LEFT_PHASES: Phase[] = ["Upkeep", "Draw", "PreCombatMain"];
const RIGHT_PHASES: Phase[] = ["PostCombatMain", "End"];
const COMBAT_PHASES: Phase[] = [
  "BeginCombat",
  "DeclareAttackers",
  "DeclareBlockers",
  "CombatDamage",
  "EndCombat",
];

/** Display order of the ten tiles, in one row above the plate (layout B).
 *  Untap and Cleanup have no tile — `TurnStepLabel` names them — but they do
 *  bound the read: nothing is later than Untap, and everything is at Cleanup.
 *  Kept in step order so `tileIndex > currentIndex` says "later than now". */
export const PHASE_TILE_ORDER: readonly Phase[] = [
  "Upkeep",
  "Draw",
  "PreCombatMain",
  "BeginCombat",
  "DeclareAttackers",
  "DeclareBlockers",
  "CombatDamage",
  "EndCombat",
  "PostCombatMain",
  "End",
];

// i18n key suffix per phase, used to look up the localized label/description
// from the `phaseStop` group in game.json (e.g. `phaseStop.untapLabel`).
export const PHASE_KEY = {
  Untap: "untap",
  Upkeep: "upkeep",
  Draw: "draw",
  PreCombatMain: "preCombatMain",
  BeginCombat: "beginCombat",
  DeclareAttackers: "declareAttackers",
  DeclareBlockers: "declareBlockers",
  CombatDamage: "combatDamage",
  EndCombat: "endCombat",
  PostCombatMain: "postCombatMain",
  End: "end",
  Cleanup: "cleanup",
} as const satisfies Record<Phase, string>;

type PhaseTranslate = TFunction<"game">;

const SCOPE_TOOLTIP_KEY = {
  AllTurns: "phaseStop.scopeAllTurns",
  OwnTurn: "phaseStop.scopeOwnTurn",
  OpponentsTurns: "phaseStop.scopeOpponentsTurns",
} as const satisfies Record<PhaseStopScope, ParseKeys<"game">>;

// Scope hue, shared with the mobile sheet's scope pills (MobilePhaseChip.tsx —
// keep the two maps' hues in sync): amber = all turns (the established "stop
// armed" color), emerald = own turns (TurnStatusLine's "you act" tone), rose =
// opponents' turns. Deliberately NOT seat colors: a scope is a standing
// preference over many games and (in multiplayer) many opponents, so it must
// not borrow any one seat's identity color.
export const SCOPE_DOT_CLASS: Record<PhaseStopScope, string> = {
  AllTurns: "bg-amber-400",
  OwnTurn: "bg-emerald-400",
  OpponentsTurns: "bg-rose-400",
};

/** The same scope hue as a tile border. A stop is an outline plus a bar in the
 *  scope colour (mock-up `stops`), not the old 4px dot. Keep the three maps'
 *  hues in sync; Tailwind needs the full literal class names. */
export const SCOPE_BORDER_CLASS: Record<PhaseStopScope, string> = {
  AllTurns: "border-amber-400",
  OwnTurn: "border-emerald-400",
  OpponentsTurns: "border-rose-400",
};

/** Index of a phase among the ten tiles. Untap maps before the row and Cleanup
 *  after it, so neither claims a current tile while both still set the bounds
 *  the progress read uses. */
function phaseTileIndex(phase: Phase | undefined): number {
  if (phase === undefined) return -1;
  if (phase === "Cleanup") return PHASE_TILE_ORDER.length;
  return PHASE_TILE_ORDER.indexOf(phase);
}

const PHASE_FLASH_MS = 600;

/**
 * True for `PHASE_FLASH_MS` after this tile became the current step, so the new
 * tile can flash (mock-up `.flash`). The first render at the current phase never
 * flashes, and speed 0 suppresses it; the CSS media query suppresses the
 * animation itself under reduced motion.
 */
function usePhaseFlash(isActive: boolean): boolean {
  const currentPhase = useGameStore((s) => s.gameState?.phase);
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const seenPhase = useRef<Phase | undefined>(undefined);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    const previous = seenPhase.current;
    seenPhase.current = currentPhase;
    if (!isActive || !(speed > 0) || previous === undefined || previous === currentPhase) {
      setFlash(false);
      return;
    }
    setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), PHASE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [currentPhase, isActive, speed]);

  return flash;
}

function getPhaseTooltip(
  t: PhaseTranslate,
  phase: Phase,
  scope: PhaseStopScope | undefined,
  isActive: boolean,
): string {
  const key = PHASE_KEY[phase];
  return t("phaseStop.tooltip", {
    label: t(`phaseStop.${key}Label`),
    description: t(`phaseStop.${key}Description`),
    stopText: scope ? t(SCOPE_TOOLTIP_KEY[scope]) : t("phaseStop.tooltipNoStop"),
    activeText: isActive ? ` ${t("phaseStop.tooltipCurrentPhase")}` : "",
  });
}

/**
 * Single authority for reading and cycling one phase's stop:
 * off → AllTurns → OwnTurn → OpponentsTurns → off. Shared by the desktop
 * PhaseDot buttons and the mobile phase-stop sheet rows.
 *
 * Updates in place so array order is preserved — `useGameplayPreferencesSync`
 * dedupes by positional comparison, so appending would reorder and force a
 * redundant engine dispatch even when the set of stops is unchanged.
 */
export function usePhaseStopCycle(phase: Phase): {
  stop: PhaseStop | undefined;
  cyclePhase: () => void;
} {
  const phaseStops = usePreferencesStore((s) => s.phaseStops);
  const setPhaseStops = usePreferencesStore((s) => s.setPhaseStops);
  const stop = phaseStops.find((s) => s.phase === phase);

  const cyclePhase = () => {
    if (stop === undefined) {
      setPhaseStops([...phaseStops, { phase, scope: "AllTurns" }]);
      return;
    }
    const next: PhaseStopScope | null =
      stop.scope === "AllTurns"
        ? "OwnTurn"
        : stop.scope === "OwnTurn"
          ? "OpponentsTurns"
          : null; // OpponentsTurns → off
    setPhaseStops(
      next === null
        ? phaseStops.filter((s) => s.phase !== phase)
        : phaseStops.map((s) => (s.phase === phase ? { phase, scope: next } : s)),
    );
  };

  return { stop, cyclePhase };
}

/**
 * One phase tile. Three densities share the same read:
 * - `row`: the desktop row above the plate; the current tile widens to name
 *   its step, and the single global `PhaseTick` draws the amber mark.
 * - `strip`: the opponent's small copy on their board; the strip draws its own
 *   travelling tick.
 * - `compact`: a narrow board's single tile, named by a sibling label.
 *
 * Progress (mock-up `progress`): a tile is filled with a thin underline only
 * when the engine's own `steps_started_this_turn` tally reports that step
 * began at least once this turn and the step is not the current one. The
 * engine counts only steps that actually began — a skipped step is not
 * counted (CR 500.11), while CR 510.4's second combat damage step and CR
 * 514.3a's repeated cleanup step are — so a skipped combat stays unfilled, a
 * board attached mid-turn fills the steps the turn already passed, and a step
 * that already happened stays filled when an added combat moves the turn back
 * over it. Tiles later than the current step are dimmed — unless they started
 * or carry a stop.
 */
function PhaseDot({
  phase,
  density = "row",
}: {
  phase: Phase;
  density?: "row" | "strip" | "compact";
}) {
  const { t } = useTranslation("game");
  const tooltipId = useId();
  const currentPhase = useGameStore((s) => s.gameState?.phase);
  // The one progress authority: the engine's own count of this step begun
  // this turn. The opponent strip reads the same tally, so both renders agree.
  const startedThisTurn = useGameStore(
    (s) => s.gameState?.steps_started_this_turn?.[phase] ?? 0,
  );
  const { stop, cyclePhase } = usePhaseStopCycle(phase);

  const isActive = phase === currentPhase;
  const hasStop = stop !== undefined;
  const tileIndex = PHASE_TILE_ORDER.indexOf(phase);
  const currentIndex = phaseTileIndex(currentPhase);
  const isDone = !isActive && startedThisTurn > 0;
  const isLater =
    !isActive
    && !isDone
    && tileIndex >= 0
    && currentPhase !== undefined
    && tileIndex > currentIndex;
  const flash = usePhaseFlash(isActive);
  const tooltip = getPhaseTooltip(t, phase, stop?.scope, isActive);

  // The full opponent strip keeps every tile at 20px: ten tiles plus a named
  // current tile cannot fit the mock-up's 250px switch. Its compact form and
  // the local row carry the step name instead, and the strip's amber tick and
  // flash mark the current tile.
  const sizing =
    density === "strip" || density === "compact"
      ? "h-5 w-5 rounded-[6px] p-0"
      : `h-6 w-6 gap-1.5 rounded-[7px] lg:h-8 lg:p-1 ${
          isActive ? "lg:w-auto lg:min-w-8 lg:px-2" : "lg:w-8"
        }`;
  const fill = isActive
    ? "bg-cyan-950/82 text-white"
    : isDone
      ? "bg-cyan-400/10 text-cyan-200"
      : hasStop
        ? "bg-white/8 text-slate-200 hover:border-white/20 hover:text-white"
        : "bg-transparent text-slate-500 hover:border-white/10 hover:bg-white/5 hover:text-slate-200";
  const border = stop
    ? SCOPE_BORDER_CLASS[stop.scope]
    : isActive ? "border-cyan-300/45" : "border-transparent";
  const dimmed = isLater && !hasStop ? "opacity-55" : "";
  const iconClass =
    density === "row" ? "h-3 w-3 shrink-0 lg:h-4 lg:w-4" : "h-3 w-3 shrink-0";

  return (
    <button
      type="button"
      onClick={cyclePhase}
      aria-label={tooltip}
      aria-describedby={tooltipId}
      aria-pressed={hasStop}
      data-phase-current={density === "row" && isActive ? "true" : undefined}
      data-phase-strip-current={
        density !== "row" && isActive ? "true" : undefined
      }
      data-phase-done={isDone ? "true" : undefined}
      data-phase-dimmed={isLater && !hasStop ? "true" : undefined}
      data-phase-stop={stop?.scope}
      className={`group relative flex items-center justify-center border transition-colors duration-150 ${sizing} ${border} ${fill} ${dimmed} ${flash ? "phase-tile-flash" : ""}`}
    >
      <PhaseIconFor phase={phase} className={iconClass} />
      {isActive && density === "row" && (
        <span
          aria-hidden
          className="hidden whitespace-nowrap text-[11px] font-bold lg:inline"
        >
          {t(`phaseShortName.${phase}`)}
        </span>
      )}
      {density === "compact" && isActive && (
        // The compact strip is the only tile on screen; the amber mark is the
        // same one the full strip's travelling tick carries.
        <span
          aria-hidden
          data-phase-static-tick
          className="pointer-events-none absolute -bottom-1 left-1/2 h-0.5 w-3 -translate-x-1/2 rounded-sm bg-amber-500 shadow-[0_0_8px_#f59e0b]"
        />
      )}
      {isDone && !isActive && (
        <span
          aria-hidden
          data-phase-done-underline
          className="pointer-events-none absolute inset-x-0.5 bottom-0.5 h-0.5 rounded-sm bg-cyan-400/55"
        />
      )}
      {stop && (
        <span
          aria-hidden
          data-phase-stop-bar
          className={`pointer-events-none absolute inset-x-0.5 -bottom-1 h-1 rounded-sm ${SCOPE_DOT_CLASS[stop.scope]}`}
        />
      )}
      <GameplayTooltip id={tooltipId}>
        {tooltip}
      </GameplayTooltip>
    </button>
  );
}

/** Upkeep, Draw, Main1 — the left group of the phase row above the local plate.
 *  Hidden on mobile (<lg) where the dots are too small to tap and crowd the HUD. */
export function PhaseIndicatorLeft() {
  return (
    <div className="hidden items-center gap-0.5 rounded-[10px] border border-white/10 bg-slate-950/88 px-1 py-1 lg:flex lg:px-1.5">
      {LEFT_PHASES.map((phase) => (
        <PhaseDot key={phase} phase={phase} />
      ))}
    </div>
  );
}

/** Main2, End — the right group of the phase row above the local plate.
 *  Hidden on mobile (<lg) where the dots are too small to tap and crowd the HUD. */
export function PhaseIndicatorRight() {
  return (
    <div className="hidden items-center gap-0.5 rounded-[10px] border border-white/10 bg-slate-950/88 px-1 py-1 lg:flex lg:px-1.5">
      {RIGHT_PHASES.map((phase) => (
        <PhaseDot key={phase} phase={phase} />
      ))}
    </div>
  );
}

/** BeginCombat through EndCombat — beside the other two groups above the local
 *  play plate on desktop; landscape phones keep a copy in the action rail. */
export function CombatPhaseIndicator() {
  const isCompactHeight = useIsCompactHeight();
  // Hide on landscape phones — non-essential and eats horizontal real estate
  // next to the ActionButton. MobilePhaseChip conveys the current phase there.
  if (isCompactHeight) return null;
  return (
    <div
      data-combat-phase-indicator
      className="flex items-center gap-0.5 rounded-[10px] border border-white/10 bg-slate-950/88 px-1 py-1 lg:px-1.5"
    >
      {COMBAT_PHASES.map((phase) => (
        <PhaseDot key={phase} phase={phase} />
      ))}
    </div>
  );
}

/**
 * One amber tick that glides between the three phase groups. The groups live
 * in different widgets (left of the plate, beside the action dock, right of
 * the plate), so the mark is measured from whichever tile carries
 * `data-phase-current`. Polling is deliberately coarse: the tick's CSS
 * transition carries the slide, and this only picks up layout moves the HUD's
 * drag/resize observers cannot see.
 */
export function PhaseTick() {
  const phase = useGameStore((s) => s.gameState?.phase);
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!phase) {
      setPosition(null);
      return;
    }
    const measure = () => {
      const tile = document.querySelector<HTMLElement>('[data-phase-current="true"]');
      if (!tile) {
        setPosition(null);
        return;
      }
      const rect = tile.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        setPosition(null);
        return;
      }
      const next = { left: rect.left + rect.width / 2, top: rect.top - 5 };
      setPosition((previous) =>
        previous
        && Math.abs(previous.left - next.left) < 0.5
        && Math.abs(previous.top - next.top) < 0.5
          ? previous
          : next,
      );
    };

    measure();
    const frame = requestAnimationFrame(measure);
    const interval = window.setInterval(measure, 500);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(interval);
      window.removeEventListener("resize", measure);
    };
  }, [phase]);

  if (!position) return null;
  return (
    <div
      aria-hidden
      className="phase-tick"
      // The slide is 420ms by default; speed 0 removes the travel entirely,
      // and the reduced-motion media query removes it in CSS.
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        transition: speed > 0 ? undefined : "none",
      }}
    />
  );
}

/**
 * A small copy of the phase row on an opponent's board (mock-up `stepStrip`,
 * version "Phase moves to the seat"): all ten tiles when the board is at least
 * 250px wide, otherwise the current icon and its name. The phase reading
 * improvements apply unchanged — the strip uses the same `PhaseDot`.
 *
 * The strip draws its own amber tick because the global `PhaseTick` follows the
 * local row's `data-phase-current`; giving an opponent pane that attribute
 * would steal the local tick. `layout="full"` is used where the board is always
 * wide enough (the shown board in the focused/tabbed and two-player layouts);
 * the split panes use the container-width switch on their own pane, and
 * `layout="compact"` is the step's icon and name alone.
 */
export function OpponentPhaseStrip({
  className = "",
  layout = "auto",
}: {
  className?: string;
  layout?: "auto" | "full" | "compact";
} = {}) {
  const phase = useGameStore((s) => s.gameState?.phase);

  if (phase === undefined) return null;

  return (
    <div className={`flex justify-center ${className}`}>
      {layout !== "compact" && (
        <PhaseStripTiles
          className={layout === "full" ? "flex" : "hidden @min-[250px]:flex"}
        />
      )}
      {layout !== "full" && <PhaseStripCompact phase={phase} />}
    </div>
  );
}

/** The ten-tile strip with its own travelling amber tick. `className` is the
 *  caller's responsive display class (the container-width switch); the tick
 *  follows the tile marked `data-phase-strip-current`. */
function PhaseStripTiles({ className }: { className: string }) {
  const phase = useGameStore((s) => s.gameState?.phase);
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const stripRef = useRef<HTMLDivElement>(null);
  const [tick, setTick] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip || phase === undefined) {
      setTick(null);
      return;
    }
    const measure = () => {
      const tile = strip.querySelector<HTMLElement>(
        '[data-phase-strip-current="true"]',
      );
      if (!tile) {
        setTick(null);
        return;
      }
      const stripBox = strip.getBoundingClientRect();
      const tileBox = tile.getBoundingClientRect();
      const next = {
        left: tileBox.left - stripBox.left + tileBox.width / 2,
        // The mock-up's strip mark sits under the tile (the table's sits above).
        top: tileBox.bottom - stripBox.top + 1,
      };
      setTick((previous) =>
        previous
        && Math.abs(previous.left - next.left) < 0.5
        && Math.abs(previous.top - next.top) < 0.5
          ? previous
          : next,
      );
    };

    measure();
    const frame = requestAnimationFrame(measure);
    // A board resizing (split panes reflowing, the focused board replacing the
    // tabs) moves the tick without a window resize; the observer also fires
    // when the full strip becomes displayed after the compact form.
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(measure);
    observer?.observe(strip);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [phase]);

  return (
    <div
      ref={stripRef}
      data-testid="opponent-phase-strip-full"
      className={`relative items-center gap-0.5 rounded-[8px] border border-white/10 bg-slate-950/90 px-1 py-1 ${className}`}
    >
      {PHASE_TILE_ORDER.map((tile) => (
        <PhaseDot key={tile} phase={tile} density="strip" />
      ))}
      {tick && (
        <span
          aria-hidden
          data-testid="opponent-phase-strip-tick"
          className="phase-strip-tick"
          style={{
            left: `${tick.left}px`,
            top: `${tick.top}px`,
            transition: speed > 0 ? undefined : "none",
          }}
        />
      )}
    </div>
  );
}

/** Below 250px: the current icon and its name, matching the mock-up's
 *  `.strip.compact`. The tile keeps its stop control. */
function PhaseStripCompact({ phase }: { phase: Phase }) {
  const { t } = useTranslation("game");
  return (
    <div
      data-testid="opponent-phase-strip-compact"
      className="flex items-center gap-1.5 rounded-[8px] border border-white/10 bg-slate-950/90 px-1.5 py-1 @min-[250px]:hidden"
    >
      <PhaseDot phase={phase} density="compact" />
      <span className="whitespace-nowrap text-[10px] font-semibold text-slate-200">
        {t(`phaseShortName.${phase}`)}
      </span>
    </div>
  );
}
