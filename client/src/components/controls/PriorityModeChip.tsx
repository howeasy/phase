// MOCK-UP ONLY (branch mock-mode-menu): the four-way priority control as a chip
// on the slim bar with the modes in a menu.
import { useCallback, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { useSpectatorMode } from "../../hooks/useSpectatorMode.ts";
import { PRIORITY_PASSING_MODES, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { PRIORITY_MODE_ICONS } from "./priorityModeIcons.tsx";

function keepActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === " " || event.key === "Enter") event.stopPropagation();
}

/** Up and Down move between the modes. */
function stepThroughModes(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopPropagation();
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
  const at = items.indexOf(document.activeElement as HTMLElement);
  items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
}

export function PriorityModeChip({ showLabel }: { showLabel: boolean }) {
  const { t } = useTranslation("game");
  const spectating = useSpectatorMode();
  const mode = usePreferencesStore((s) => s.priorityPassingMode);
  const setMode = usePreferencesStore((s) => s.setPriorityPassingMode);
  const focusOnOpen = useCallback((node: HTMLButtonElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);
  if (spectating) return null;

  const CurrentIcon = PRIORITY_MODE_ICONS[mode];
  const current = t(`priorityControl.${mode}`);
  const look = mode === "FullControl"
    ? "border-amber-300/55 bg-amber-950/85 text-amber-100"
    : "border-indigo-300/45 bg-indigo-900/70 text-white";

  return (
    <PopoverMenu
      ariaLabel={`${t("priorityControl.label")}: ${current}`}
      menuWidthPx={300}
      ownsActivationKeys
      renderTrigger={({ ref, open, toggle }) => (
        <button
          ref={ref}
          type="button"
          data-testid="bar-mode-chip"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${t("priorityControl.label")}: ${current}`}
          title={current}
          onClick={toggle}
          onKeyDown={keepActivationKeys}
          className={`relative flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border text-[11px] font-bold touch-tablet:before:absolute touch-tablet:before:-inset-[9px] touch-tablet:before:content-[''] ${showLabel ? "px-2" : "w-7"} ${look}`}
        >
          <CurrentIcon className="h-4 w-4 shrink-0" />
          {showLabel && <span className="whitespace-nowrap">{current}</span>}
        </button>
      )}
    >
      {(close, focusTrigger) => (
        <div onKeyDown={stepThroughModes} className="flex flex-col">
          <span className="px-3 pb-1 pt-1.5 text-[11px] font-semibold text-slate-400">
            {t("priorityControl.label")}
          </span>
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
                className={`flex min-h-11 w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-300 ${
                  selected ? (option === "FullControl" ? "bg-amber-950/60" : "bg-indigo-900/45") : ""
                }`}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? "text-white" : "text-slate-400"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] font-bold text-white">{t(`priorityControl.${option}`)}</span>
                  <span className="block text-[11px] leading-snug text-slate-300">
                    {t(`priorityControl.description.${option}`)}
                  </span>
                </span>
                <span aria-hidden className={`mt-0.5 text-xs font-bold text-cyan-200 ${selected ? "" : "invisible"}`}>✓</span>
              </button>
            );
          })}
        </div>
      )}
    </PopoverMenu>
  );
}
