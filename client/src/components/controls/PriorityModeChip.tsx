// MOCK-UP ONLY (branch mock-mode-menu): three ways to put the four priority
// modes and the Manual mana switch into one control on the slim bar.
//   a: one chip, one menu (modes, then Manual)
//   b: a split chip: mode (menu) | Manual (direct switch)
//   c: everything inline: four mode icons, then Manual; narrow bars use `a`
// Pick with ?concept=a|b|c; the choice is remembered.
import { cloneElement, useCallback, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { useSpectatorMode } from "../../hooks/useSpectatorMode.ts";
import { PRIORITY_PASSING_MODES, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { PRIORITY_MODE_ICONS } from "./priorityModeIcons.tsx";

type Concept = "a" | "b" | "c";

function readConcept(): Concept {
  const asked = new URLSearchParams(window.location.search).get("concept");
  if (asked === "a" || asked === "b" || asked === "c") localStorage.setItem("mock-concept", asked);
  const saved = localStorage.getItem("mock-concept");
  return saved === "b" || saved === "c" ? saved : "a";
}
const initialConcept = readConcept();

function keepActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === " " || event.key === "Enter") event.stopPropagation();
}

/** Up and Down move between the menu's rows. */
function stepThroughRows(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopPropagation();
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
  const at = items.indexOf(document.activeElement as HTMLElement);
  items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
}

/** Manual mana: pay by hand, this game only. */
function Droplet({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" className={className}>
      <path d="M12 3c4 5 6.5 8 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 11 8 8 12 3Z" />
    </svg>
  );
}

const TAP = "relative touch-tablet:before:absolute touch-tablet:before:-inset-[9px] touch-tablet:before:content-['']";
const ROW = "flex min-h-11 w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-300";

function modeLook(mode: string, selected: boolean): string {
  if (!selected) return "border-transparent text-slate-400 hover:bg-white/10 hover:text-white";
  return mode === "FullControl"
    ? "border-amber-300/55 bg-amber-950/85 text-amber-100"
    : "border-indigo-300/45 bg-indigo-900/70 text-white";
}

export function PriorityModeChip({ showLabel }: { showLabel: boolean }) {
  const { t } = useTranslation("game");
  const spectating = useSpectatorMode();
  const mode = usePreferencesStore((s) => s.priorityPassingMode);
  const setMode = usePreferencesStore((s) => s.setPriorityPassingMode);
  const manual = useUiStore((s) => s.manualManaOverride);
  const toggleManual = useUiStore((s) => s.toggleManualManaOverride);
  const focusOnOpen = useCallback((node: HTMLButtonElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);
  if (spectating) return null;

  const CurrentIcon = PRIORITY_MODE_ICONS[mode];
  const current = t(`priorityControl.${mode}`);
  const manualName = t("mana.manualMana");
  const inline = initialConcept === "c" && showLabel;
  const split = initialConcept === "b";

  const manualClass = (labelled: boolean) => `flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-[7px] border text-[11px] font-bold ${TAP} ${labelled ? "px-2" : "w-7"} ${
    manual ? "border-cyan-300/55 bg-cyan-500/25 text-cyan-100" : "border-white/10 bg-slate-950/90 text-slate-400 hover:text-white"
  }`;

  const manualButton = (
    <button
      type="button"
      data-testid="bar-manual"
      aria-pressed={manual}
      aria-label={manualName}
      title={t("mana.manualManaTooltip")}
      onClick={toggleManual}
      onKeyDown={keepActivationKeys}
      className={manualClass(showLabel)}
    >
      <Droplet className="h-4 w-4 shrink-0" />
      {showLabel && <span className="whitespace-nowrap">{manualName}</span>}
    </button>
  );

  if (inline) {
    return (
      <div role="group" aria-label={t("priorityControl.label")} data-testid="bar-mode-chip" onKeyDown={keepActivationKeys} className="flex items-center gap-1.5">
        <div className="flex items-center gap-[3px] rounded-[9px] border border-white/10 bg-black/30 p-[2px] touch-tablet:gap-[18px]">
          {PRIORITY_PASSING_MODES.map((option) => {
            const Icon = PRIORITY_MODE_ICONS[option];
            const selected = option === mode;
            const name = t(`priorityControl.${option}`);
            return (
              <button
                key={option}
                type="button"
                aria-pressed={selected}
                aria-label={name}
                title={`${name}: ${t(`priorityControl.description.${option}`)}`}
                onClick={() => setMode(option)}
                className={`flex h-7 min-w-7 items-center justify-center gap-1 rounded-[7px] border text-[11px] font-bold ${TAP} ${modeLook(option, selected)}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
              </button>
            );
          })}
        </div>
        <span aria-hidden className="h-5 w-px bg-white/14" />
        {cloneElement(manualButton, { className: manualClass(false), children: <Droplet className="h-4 w-4 shrink-0" /> })}
      </div>
    );
  }

  const label = `${t("priorityControl.label")}: ${current}${!split && manual ? `, ${manualName}` : ""}`;
  const menu = (
    <PopoverMenu
      ariaLabel={label}
      menuWidthPx={300}
      ownsActivationKeys
      renderTrigger={({ ref, open, toggle }) => (
        <button
          ref={ref}
          type="button"
          data-testid="bar-mode-chip"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          title={current}
          onClick={toggle}
          onKeyDown={keepActivationKeys}
          className={`flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border text-[11px] font-bold ${TAP} ${showLabel ? "px-2" : "w-7"} ${modeLook(mode, true)}`}
        >
          <CurrentIcon className="h-4 w-4 shrink-0" />
          {showLabel && <span className="whitespace-nowrap">{current}</span>}
          {/* In `a` the chip also says that Manual is on. */}
          {!split && manual && (
            <span aria-hidden className="absolute right-0 top-0 flex h-3 w-3 items-center justify-center rounded-full border border-cyan-200 bg-cyan-600 text-white">
              <Droplet className="h-2 w-2" />
            </span>
          )}
        </button>
      )}
    >
      {(close, focusTrigger) => (
        <div onKeyDown={stepThroughRows} className="flex flex-col">
          <span className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-slate-400">{t("priorityControl.label")}</span>
          {PRIORITY_PASSING_MODES.map((option) => {
            const Icon = PRIORITY_MODE_ICONS[option];
            const selected = option === mode;
            return (
              <button
                key={option}
                ref={selected ? focusOnOpen : undefined}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  setMode(option);
                  close();
                  focusTrigger();
                }}
                className={`${ROW} ${selected ? (option === "FullControl" ? "bg-amber-950/60" : "bg-indigo-900/45") : ""}`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-white" : "text-slate-400"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-bold text-white">{t(`priorityControl.${option}`)}</span>
                  <span className="block text-[11px] leading-snug text-slate-300">{t(`priorityControl.description.${option}`)}</span>
                </span>
                <span aria-hidden className={`mt-0.5 text-xs font-bold text-cyan-200 ${selected ? "" : "invisible"}`}>✓</span>
              </button>
            );
          })}
          {!split && (
            <button type="button" role="menuitemcheckbox" aria-checked={manual} onClick={toggleManual} className={`${ROW} mt-1 border-t border-white/10`}>
              <Droplet className={`mt-0.5 h-4 w-4 shrink-0 ${manual ? "text-cyan-200" : "text-slate-400"}`} />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-bold text-white">{manualName}</span>
                <span className="block text-[11px] leading-snug text-slate-300">{t("mana.manualManaTooltip")}</span>
              </span>
              <span aria-hidden className={`relative mt-0.5 h-4 w-7 shrink-0 rounded-full ${manual ? "bg-cyan-500" : "bg-slate-600"}`}>
                <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white ${manual ? "left-3.5" : "left-0.5"}`} />
              </span>
            </button>
          )}
        </div>
      )}
    </PopoverMenu>
  );

  if (!split) return menu;
  return (
    <div className="flex items-center gap-[2px] rounded-[9px] border border-white/10 bg-black/30 p-[2px] touch-tablet:gap-[18px]">
      {menu}
      {manualButton}
    </div>
  );
}
