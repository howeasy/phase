import type { ParseKeys, TFunction } from "i18next";
import type { Phase, PhaseStop, PhaseStopScope } from "../../adapter/types";
import { createContext, Fragment, memo, type ReactNode, type RefObject, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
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
const RIGHT_PHASES: Phase[] = ["PostCombatMain", "End", "Cleanup"];
const COMBAT_PHASES: Phase[] = [
  "BeginCombat",
  "DeclareAttackers",
  "DeclareBlockers",
  "CombatDamage",
  "EndCombat",
];

/** Every step that can grant priority, in turn order. */
export const PHASE_TILE_ORDER: readonly Phase[] = [...LEFT_PHASES, ...COMBAT_PHASES, ...RIGHT_PHASES];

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

function phaseTileIndex(phase: Phase | undefined): number {
  if (phase === undefined) return -1;
  return PHASE_TILE_ORDER.indexOf(phase);
}

const PHASE_FLASH_MS = 600;

/**
 * True for `PHASE_FLASH_MS` after this tile became the current step, so the new
 * tile can flash (mock-up `.flash`). The first render at the current phase never
 * flashes, and speed 0 suppresses it; the CSS media query suppresses the
 * animation itself under reduced motion.
 */
function usePhaseFlash(isActive: boolean, speed: number): boolean {
  const currentPhase = useGameStore((s) => s.gameState?.phase);
  const seenPhase = useRef<Phase | undefined>(undefined);
  const [flash, setFlash] = useState(false);

  useLayoutEffect(() => {
    const previous = seenPhase.current;
    seenPhase.current = currentPhase;
    if (!isActive || !(speed > 0) || previous === undefined || previous === currentPhase) {
      setFlash(false);
      return;
    }
    setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), PHASE_FLASH_MS * speed);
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
 * One phase tile. Two densities share the same read:
 * - `row`: reserved groups or landscape combat controls.
 * - `bar`: the desktop slim bar's eleven tiles (28px); the current one widens to
 *   name its step, and the inline `PhaseTick` draws the amber mark.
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
  density?: "row" | "bar";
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
  const speed = usePreferencesStore(s => s.animationSpeedMultiplier);
  const flash = usePhaseFlash(isActive, speed);
  const tooltip = getPhaseTooltip(t, phase, stop?.scope, isActive);

  const sizing = density === "bar"
    // On a touch tablet the tap area is 44px both ways: the tiles spread to give
    // each its own half of the gap beside it, and the drawn tile stays 28px.
    // The lit tile is one width for every step name, so the bar does not move
    // as the turn goes on.
    ? `h-7 rounded-[7px] p-0 before:absolute before:-inset-[3px] before:content-[''] touch-tablet:before:-inset-[9px] ${isActive ? "w-[6.5rem] min-w-0 gap-1.5 px-2 touch-tablet:min-w-7" : "w-7"}`
    : rowTile(isActive);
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
    density === "bar"
      ? "h-3.5 w-3.5 shrink-0"
      : "h-3 w-3 shrink-0 lg:h-4 lg:w-4";

  return (
    <button
      type="button"
      onClick={cyclePhase}
      onKeyDown={event => {
        if (event.key === " " || event.key === "Enter") event.stopPropagation();
      }}
      aria-label={tooltip}
      aria-describedby={tooltipId}
      aria-pressed={hasStop}
      data-phase-current={isActive ? "true" : undefined}
      data-phase-done={isDone ? "true" : undefined}
      data-phase-dimmed={isLater && !hasStop ? "true" : undefined}
      data-phase-stop={stop?.scope}
      className={`group relative flex items-center justify-center border transition-colors duration-150 ${sizing} ${border} ${fill} ${dimmed} ${flash ? "phase-tile-flash" : ""}`}
      style={flash ? { animationDuration: `${PHASE_FLASH_MS * speed}ms` } : undefined}
    >
      {isActive && <TileMark key={phase} phase={phase} speed={speed} />}
      <PhaseIconFor phase={phase} className={iconClass} />
      {isActive && (
        <span
          aria-hidden
          className={
            density === "bar"
              ? "min-w-0 truncate text-[11px] font-bold"
              : "hidden whitespace-nowrap text-[11px] font-bold lg:inline"
          }
        >
          {t(`phaseShortName.${phase}`)}
        </span>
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

const GROUP = "flex w-max items-center gap-0.5 rounded-[10px] border border-white/10 bg-slate-950/88 px-1 py-1 lg:px-1.5";
const GROUPS = "flex w-max items-center gap-1.5 py-1";

function rowTile(active: boolean) {
  return `h-6 w-6 gap-1.5 rounded-[7px] lg:h-8 lg:p-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${
    active ? "lg:w-auto lg:min-w-8 lg:px-2 lg:pointer-coarse:min-w-11" : "lg:w-8"
  }`;
}

/** One active label can occur anywhere in the strip. Stack translations in
 * one grid cell so the probe reserves the widest without subscribing to play. */
export const PhaseStripProbe = memo(function PhaseStripProbe({ combat }: { combat: boolean }) {
  const { t } = useTranslation("game");
  const group = (phases: readonly Phase[], labels?: readonly Phase[]) => (
    <div className={GROUP}>
      {phases.map((phase, index) => {
        const active = index === 0 ? labels : undefined;
        return (
          <span key={phase} className={`flex items-center border ${rowTile(!!active)}`}>
            <span className="h-3 w-3 shrink-0 lg:h-4 lg:w-4" />
            {active && (
              <span className="hidden whitespace-nowrap text-[11px] font-bold lg:grid">
                {active.map((name) => <span key={name} className="[grid-area:1/1]">{t(`phaseShortName.${name}`)}</span>)}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
  return combat ? (
    <div data-phase-probe="combat" className="w-max pb-1.5">{group(COMBAT_PHASES, COMBAT_PHASES)}</div>
  ) : (
    <div data-phase-probe="groups" className={GROUPS}>
      {group(LEFT_PHASES, PHASE_TILE_ORDER)}{group(COMBAT_PHASES)}{group(RIGHT_PHASES)}
    </div>
  );
});

export function PhaseGroups() {
  return (
    <div data-testid="hud-phase-groups" className={GROUPS}>
      <PhaseIndicatorLeft />
      <CombatPhaseIndicator />
      <PhaseIndicatorRight />
    </div>
  );
}

export function PhaseIndicatorLeft() {
  return (
    <div className={GROUP}>
      {LEFT_PHASES.map((phase) => (
        <PhaseDot key={phase} phase={phase} />
      ))}
    </div>
  );
}

/** Main2, End, Cleanup — the right group of the compact-height desktop's stacked row. */
export function PhaseIndicatorRight() {
  return (
    <div className={GROUP}>
      {RIGHT_PHASES.map((phase) => (
        <PhaseDot key={phase} phase={phase} />
      ))}
    </div>
  );
}

/** The eleven tiles, in step order, on the desktop slim bar. The three groups the
 *  old stacked row split into stay visually grouped: 3px between tiles and a
 *  5px spacer before Begin Combat and before the second main (mock-up
 *  `tiles`). */
const PHASE_GROUP_BREAK_BEFORE: Partial<Record<Phase, true>> = {
  BeginCombat: true,
  PostCombatMain: true,
};

export function PhaseBarTiles({ className = "" }: { className?: string } = {}) {
  return (
    <div
      data-testid="bar-phase-tiles"
      className={`flex items-center gap-1 touch-tablet:gap-[18px] ${className}`}
    >
      {PHASE_TILE_ORDER.map((phase) => (
        <Fragment key={phase}>
          {PHASE_GROUP_BREAK_BEFORE[phase] && (
            <span aria-hidden className="w-[5px]" />
          )}
          <PhaseDot phase={phase} density="bar" />
        </Fragment>
      ))}
    </div>
  );
}

/**
 * The one phase tile the slim bar keeps when the hand area is too narrow for
 * all ten. It still carries its own stop control; the bar's overflow popover
 * exposes the other ten steps' stops.
 */
export function PhaseCurrentTile({ phase }: { phase: Phase }) {
  return <PhaseDot phase={phase} density="bar" />;
}

/** BeginCombat through EndCombat — landscape phones keep this copy in the
 *  action rail; the desktop bar renders every phase itself. */
export function CombatPhaseIndicator() {
  return (
    <div data-combat-phase-indicator className={GROUP}>
      {COMBAT_PHASES.map((phase) => (
        <PhaseDot key={phase} phase={phase} />
      ))}
    </div>
  );
}

/** Only an inline track provides a tick. Overflow panels render plain tiles. */
type Anchor = { phase: Phase; x: number; y: number };
const TickContext = createContext<RefObject<Anchor | null> | null>(null);

export function PhaseTick({ children, enabled = true, combatOnly = false }: {
  children: ReactNode;
  enabled?: boolean;
  combatOnly?: boolean;
}) {
  const prior = useRef<Anchor | null>(null);
  const phase = useGameStore((s) => s.gameState?.phase);
  useLayoutEffect(() => {
    const tiles = combatOnly ? COMBAT_PHASES : PHASE_TILE_ORDER;
    if (!enabled || !phase || !tiles.includes(phase)) prior.current = null;
  }, [enabled, phase, combatOnly]);
  return <TickContext.Provider value={enabled ? prior : null}>{children}</TickContext.Provider>;
}

function TileMark({ phase, speed }: { phase: Phase; speed: number }) {
  const prior = useContext(TickContext);
  const marker = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = marker.current;
    if (!node || !prior) return;
    const tile = node.parentElement!;
    const track = tile.closest("[data-phase-track], [data-flex-zone]");
    // Save the active tile before a later commit can expand an earlier sibling.
    // Coordinates relative to the track travel with a dragged or scrolled HUD.
    const remember = () => {
      const rect = tile.getBoundingClientRect();
      const origin = track?.getBoundingClientRect();
      const scale = rect.width / tile.offsetWidth;
      prior.current = rect.height > 0 && scale > 0 && Number.isFinite(scale)
        ? { phase, x: (rect.left + rect.width / 2 - (origin?.left ?? 0)) / scale, y: (rect.top - (origin?.top ?? 0)) / scale }
        : null;
      return prior.current;
    };
    const previous: Anchor | null = prior.current;
    const next = remember();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(remember);
    observer?.observe(tile);
    if (track) observer?.observe(track);
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let flight: Animation | undefined;
    if (previous && next && previous.phase !== phase && speed > 0 && !reduced?.matches) {
      const x = previous.x - next.x;
      const y = previous.y - next.y;
      flight = node.animate?.([
        { transform: `translate(${x}px, ${y}px)` },
        { transform: `translate(${x / 2}px, ${Math.min(y, 0) - 26}px)`, offset: 0.5 },
        { transform: "translate(0, 0)" },
      ], { duration: 420 * speed, easing: "cubic-bezier(.3,.7,.3,1)" });
    }
    const cancel = () => flight?.cancel();
    reduced?.addEventListener?.("change", cancel);
    return () => {
      cancel();
      reduced?.removeEventListener?.("change", cancel);
      observer?.disconnect();
    };
  }, [phase, prior, speed]);
  return prior ? <span ref={marker} aria-hidden className="phase-tick" /> : null;
}
