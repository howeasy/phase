import { useId, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import type { PriorityPassingMode } from "../../adapter/types.ts";
import {
  PRIORITY_PASSING_MODES,
  usePreferencesStore,
} from "../../stores/preferencesStore.ts";

/** Selected-segment look per mode. Full Control keeps the amber "you are holding
 *  every window" cue the old Control button carried; the rest share one accent. */
function segmentClass(mode: PriorityPassingMode, selected: boolean): string {
  if (!selected) {
    return "text-slate-300 hover:bg-white/10 hover:text-white";
  }
  return mode === "FullControl"
    ? "bg-amber-950/80 text-amber-100 ring-1 ring-inset ring-amber-300/45"
    : "bg-indigo-900/70 text-white ring-1 ring-inset ring-indigo-300/45";
}

/** Enter and Space belong to the focused segment: without this they would also
 *  reach the global shortcuts and pass priority or arm an auto-pass session. */
function keepActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key === " " || event.key === "Enter") event.stopPropagation();
}

/**
 * The four-way Priority control: Full Control, Standard, Skip low-use windows
 * and Auto-pass, with the selected mode's explanation underneath.
 *
 * The selection is the persisted `priorityPassingMode` preference — the same
 * value the engine is told through `SetPriorityPassingMode` and the Settings
 * checkbox edits — so there is no separate local flag to drift from it. All four
 * modes sit inline (no popover): the explanation is visible text, not a hover
 * tooltip, because touch screens have no hover. Auto-pass here is a standing
 * mode, distinct from the `SetAutoPass` sessions the Enter shortcut arms.
 */
export function PriorityControl({ className }: { className?: string } = {}) {
  const { t } = useTranslation("game");
  const descriptionId = useId();
  const mode = usePreferencesStore((s) => s.priorityPassingMode);
  const setMode = usePreferencesStore((s) => s.setPriorityPassingMode);

  return (
    <div
      data-testid="priority-control"
      className={`pointer-events-auto flex w-[19rem] max-w-full flex-col gap-1 rounded-[14px] border border-white/10 bg-slate-950/82 p-1.5 max-lg:portrait:w-full ${className ?? ""}`}
    >
      <div
        role="group"
        aria-label={t("priorityControl.label")}
        aria-describedby={descriptionId}
        onKeyDown={keepActivationKeys}
        className="grid grid-cols-4 gap-0.5 rounded-[10px] border border-white/10 bg-black/30 p-[3px]"
      >
        {PRIORITY_PASSING_MODES.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === mode}
            onClick={() => setMode(option)}
            className={`min-h-8 min-w-0 rounded-[7px] px-0.5 py-1 text-[10px] font-semibold leading-tight [overflow-wrap:anywhere] transition-colors duration-150 lg:text-[11px] ${segmentClass(option, option === mode)}`}
          >
            {t(`priorityControl.${option}`)}
          </button>
        ))}
      </div>
      <p
        id={descriptionId}
        aria-live="polite"
        className="m-0 min-h-[3em] px-1 text-[10px] leading-snug text-slate-300 max-lg:landscape:min-h-0 lg:text-[11px]"
      >
        {t(`priorityControl.description.${mode}`)}
      </p>
    </div>
  );
}
