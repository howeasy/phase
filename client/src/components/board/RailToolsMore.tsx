import { useTranslation } from "react-i18next";

import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import {
  MayTriggerAutoChoicePanel,
  useMayTriggerAutoChoiceCount,
} from "./MayTriggerAutoChoiceList.tsx";

/**
 * Layout B's one-row tool bar: the single control that opens the standing
 * choices that do not fit beside hand, Control, day/night and the yields
 * summary. Today that is the CR 603.5 auto-choice list; the panel is the same
 * body `MayTriggerAutoChoiceList` shows, so every action (clear all, remove,
 * replacement-choice removal) stays available.
 *
 * It self-hides when there is nothing behind it, rather than offering a dead
 * control. `PopoverMenu` owns the popover (portaled, Escape/outside-click
 * dismissal), so the trigger is a native button and keyboard reachable.
 */
export function RailToolsMore() {
  const { t } = useTranslation("game");
  const count = useMayTriggerAutoChoiceCount();
  if (count === 0) return null;

  return (
    <PopoverMenu
      ariaLabel={t("mayTriggerAutoChoice.listHeader")}
      variant="dialog"
      menuWidthPx={480}
      renderTrigger={({ ref, open, toggle }) => (
        <button
          ref={ref}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          // Name the hidden list and its size, as the chip did (the ellipsis
          // alone says nothing).
          aria-label={`${t("mayTriggerAutoChoice.listHeader")} ${count}`}
          onClick={toggle}
          className={`pointer-events-auto flex items-center gap-1 rounded-full py-1 pl-2 pr-1.5 text-[11px] font-semibold shadow-sm ring-1 transition-colors ${
            open
              ? "bg-white/20 text-white ring-white/30"
              : "bg-slate-950/82 text-slate-300 ring-white/15 hover:bg-slate-900 hover:text-white"
          }`}
        >
          <svg
            viewBox="0 0 16 16"
            fill="currentColor"
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0"
          >
            <path d="M2.75 8a1.25 1.25 0 1 1 2.5 0 1.25 1.25 0 0 1-2.5 0Zm4 0a1.25 1.25 0 1 1 2.5 0 1.25 1.25 0 0 1-2.5 0Zm4 0a1.25 1.25 0 1 1 2.5 0 1.25 1.25 0 0 1-2.5 0Z" />
          </svg>
          <span className="rounded-full bg-black/25 px-1.5 leading-tight">{count}</span>
        </button>
      )}
    >
      {(close) => <MayTriggerAutoChoicePanel onClose={close} />}
    </PopoverMenu>
  );
}
