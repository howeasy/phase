// MOCK-UP ONLY (branch mock-mode-menu, v2): one chip on the slim bar holds the
// four priority modes and the per-game Manual mana switch, which replace the
// rail's four-way control and the separate Manual button.
//   a (default): a Manual switch row at the top of the menu, then the modes.
//   b: two sections, "Passing" (the modes) and "Mana" (Auto-pay | Manual).
// The chip shows the mode's icon (and name when the bar has room), with a cyan
// mana badge while Manual is on. Pick a layout with ?concept=a|b; the choice is
// remembered.
import { useCallback, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { PriorityPassingMode } from "../../adapter/types.ts";
import { useSpectatorMode } from "../../hooks/useSpectatorMode.ts";
import { PRIORITY_PASSING_MODES, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { PRIORITY_MODE_ICONS } from "./priorityModeIcons.tsx";

type Concept = "a" | "b";

function readConcept(): Concept {
  const asked = new URLSearchParams(window.location.search).get("concept");
  if (asked === "a" || asked === "b") localStorage.setItem("mock-concept", asked);
  return localStorage.getItem("mock-concept") === "b" ? "b" : "a";
}

// Mock copy: the client has no "Auto-pay" strings yet. Needs Howard's OK and
// locale keys before any PR.
const MOCK_COPY = {
  passing: "Passing",
  mana: "Mana",
  manualRow: "Manual mana",
  autoPay: "Auto-pay",
  autoPayDescription: "Pays for spells and abilities from your lands and mana for you.",
};

/** Space and Enter on the chip open the menu; they must not reach the table's pass shortcut. */
function keepActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === " " || event.key === "Enter") event.stopPropagation();
}

/** Up and Down move between the menu's rows, wrapping. */
function stepThroughRows(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopPropagation();
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
  const at = items.indexOf(document.activeElement as HTMLElement);
  items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
}

/** Mana: a drop, the same mark on the chip's badge and in the menu. */
function Droplet({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" className={className}>
      <path d="M12 3c4 5 6.5 8 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 11 8 8 12 3Z" />
    </svg>
  );
}

/** Auto-pay: a drop with a spark, "the client pays". */
function AutoDroplet({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M10 4c3.5 4.5 5.5 7.2 5.5 10.3a5.5 5.5 0 0 1-11 0C4.5 11.2 6.5 8.5 10 4Z" />
      <path d="M19 3v4M17 5h4" />
    </svg>
  );
}

// The chip's touch target: 28px drawn, 46px hit area on a touch tablet.
const TAP = "relative touch-tablet:before:absolute touch-tablet:before:-inset-[9px] touch-tablet:before:content-['']";
// Menu rows: compact under a mouse, 44px tall under a coarse pointer.
const ROW = "flex min-h-9 w-full items-start gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-300 pointer-coarse:min-h-11 pointer-coarse:py-2";

function modeLook(mode: PriorityPassingMode): string {
  return mode === "FullControl"
    ? "border-amber-300/55 bg-amber-950/85 text-amber-100"
    : "border-indigo-300/45 bg-indigo-900/70 text-white";
}

function SectionTitle({ children, divided }: { children: ReactNode; divided?: boolean }) {
  return (
    <span className={`px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400 ${divided ? "mt-1 border-t border-white/10 pt-2" : ""}`}>
      {children}
    </span>
  );
}

function RowText({ name, description, hint }: { name: string; description: string; hint?: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1.5 text-[12px] font-bold text-white">
        {name}
        {hint && (
          <kbd className="rounded border border-white/20 px-1 text-[10px] font-semibold text-slate-300 pointer-coarse:hidden">{hint}</kbd>
        )}
      </span>
      <span className="block text-[11px] leading-snug text-slate-300">{description}</span>
    </span>
  );
}

const Tick = ({ on }: { on: boolean }) => (
  <span aria-hidden className={`mt-0.5 text-xs font-bold text-cyan-200 ${on ? "" : "invisible"}`}>✓</span>
);

export function PriorityModeChip({ showLabel }: { showLabel: boolean }) {
  const { t } = useTranslation("game");
  const spectating = useSpectatorMode();
  const mode = usePreferencesStore((s) => s.priorityPassingMode);
  const setMode = usePreferencesStore((s) => s.setPriorityPassingMode);
  const manual = useUiStore((s) => s.manualManaOverride);
  const setManual = useUiStore((s) => s.setManualManaOverride);
  const focusOnOpen = useCallback((node: HTMLButtonElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);
  // A spectator has no priority and no mana to pay: no chip.
  if (spectating) return null;

  const CurrentIcon = PRIORITY_MODE_ICONS[mode];
  const current = t(`priorityControl.${mode}`);
  const manualName = t("mana.manualMana");
  const label = `${t("priorityControl.label")}: ${current}, ${manual ? MOCK_COPY.manualRow : MOCK_COPY.autoPay}`;

  return (
    <PopoverMenu
      ariaLabel={label}
      menuWidthPx={300}
      ownsActivationKeys
      renderTrigger={({ ref, open, toggle }) => (
        <button
          ref={ref}
          type="button"
          data-testid="bar-mode-chip"
          data-manual-mana={manual ? "" : undefined}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          title={manual ? `${current} · ${manualName}` : current}
          onClick={toggle}
          onKeyDown={keepActivationKeys}
          className={`flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border text-[11px] font-bold ${TAP} ${showLabel ? "px-2" : "w-7"} ${modeLook(mode)}`}
        >
          <CurrentIcon className="h-4 w-4 shrink-0" />
          {showLabel && <span className="whitespace-nowrap">{current}</span>}
          {manual && (
            <span
              aria-hidden
              data-testid="bar-mode-chip-mana"
              className="absolute -right-[7px] -top-[7px] flex h-[15px] w-[15px] items-center justify-center rounded-full border border-cyan-100 bg-cyan-500 text-slate-950 shadow-[0_0_6px_rgba(34,211,238,0.7)]"
            >
              <Droplet className="h-[9px] w-[9px]" />
            </span>
          )}
        </button>
      )}
    >
      {(close, focusTrigger) => {
        // Read each time the menu draws, so the live server can switch layouts
        // between two openings.
        const concept = readConcept();
        const done = () => {
          close();
          focusTrigger();
        };
        const modeRows = PRIORITY_PASSING_MODES.map((option) => {
          const Icon = PRIORITY_MODE_ICONS[option];
          const selected = option === mode;
          return (
            <button
              key={option}
              ref={selected && concept === "b" ? focusOnOpen : undefined}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              onClick={() => {
                setMode(option);
                done();
              }}
              className={`${ROW} ${selected ? (option === "FullControl" ? "bg-amber-950/60" : "bg-indigo-900/45") : ""}`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-white" : "text-slate-400"}`} />
              <RowText
                name={t(`priorityControl.${option}`)}
                description={t(`priorityControl.description.${option}`)}
                // F already flips Full control and Normal; the menu teaches it.
                hint={option === "FullControl" ? "F" : undefined}
              />
              <Tick on={selected} />
            </button>
          );
        });

        if (concept === "a") {
          return (
            <div onKeyDown={stepThroughRows} className="flex flex-col py-0.5">
              {/* Manual is flipped mid-turn, just before a spell you want to pay by
                  hand: a switch at the top, first focus, one tap once open. */}
              <button
                ref={focusOnOpen}
                type="button"
                role="menuitemcheckbox"
                aria-checked={manual}
                data-testid="menu-manual-switch"
                onClick={() => {
                  setManual(!manual);
                  done();
                }}
                className={`${ROW} ${manual ? "bg-cyan-950/70" : ""}`}
              >
                <Droplet className={`mt-0.5 h-4 w-4 shrink-0 ${manual ? "text-cyan-200" : "text-slate-400"}`} />
                <RowText name={MOCK_COPY.manualRow} description={t("mana.manualManaTooltip")} />
                <span aria-hidden className={`relative mt-0.5 h-4 w-7 shrink-0 rounded-full transition-colors ${manual ? "bg-cyan-500" : "bg-slate-600"}`}>
                  <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-[left] ${manual ? "left-3.5" : "left-0.5"}`} />
                </span>
              </button>
              <SectionTitle divided>{MOCK_COPY.passing}</SectionTitle>
              {modeRows}
            </div>
          );
        }

        const manaRow = (on: boolean) => {
          const selected = manual === on;
          return (
            <button
              key={on ? "manual" : "auto"}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              onClick={() => {
                setManual(on);
                done();
              }}
              className={`${ROW} ${selected ? (on ? "bg-cyan-950/70" : "bg-white/5") : ""}`}
            >
              {on ? (
                <Droplet className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-cyan-200" : "text-slate-400"}`} />
              ) : (
                <AutoDroplet className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-white" : "text-slate-400"}`} />
              )}
              <RowText
                name={on ? manualName : MOCK_COPY.autoPay}
                description={on ? t("mana.manualManaTooltip") : MOCK_COPY.autoPayDescription}
              />
              <Tick on={selected} />
            </button>
          );
        };

        return (
          <div onKeyDown={stepThroughRows} className="flex flex-col py-0.5">
            <SectionTitle>{MOCK_COPY.passing}</SectionTitle>
            {modeRows}
            <SectionTitle divided>{MOCK_COPY.mana}</SectionTitle>
            {manaRow(false)}
            {manaRow(true)}
          </div>
        );
      }}
    </PopoverMenu>
  );
}
