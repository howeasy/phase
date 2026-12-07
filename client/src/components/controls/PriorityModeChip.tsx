// MOCK-UP ONLY (branch mock-mode-menu, v3): the pass mode is one chip on the
// slim bar, with Manual as a one-tap chip beside it. The rail loses its four
// buttons.
//   cycle: a tap moves to the next mode and names it; right-click or a long
//          press opens the list.
//   menu:  a tap opens the four modes with their descriptions.
// Pick with ?concept=cycle|menu; the choice is remembered.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { useSpectatorMode } from "../../hooks/useSpectatorMode.ts";
import { PRIORITY_PASSING_MODES, usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { PRIORITY_MODE_ICONS } from "./priorityModeIcons.tsx";

type Concept = "cycle" | "menu";

function readConcept(): Concept {
  const asked = new URLSearchParams(window.location.search).get("concept");
  if (asked === "cycle" || asked === "menu") localStorage.setItem("mock-concept", asked);
  return localStorage.getItem("mock-concept") === "menu" ? "menu" : "cycle";
}
const concept = readConcept();

const LONG_PRESS_MS = 500;
const TOAST_MS = 1600;

/** Space and Enter belong to the chip, never to the table's pass shortcut. A
 *  held key acts once. */
function keepActivationKeys(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== " " && event.key !== "Enter") return;
  event.stopPropagation();
  if (event.repeat) event.preventDefault();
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

// 28px drawn, 46px hit area on a touch tablet.
const CHIP = "relative flex h-7 min-w-7 shrink-0 select-none items-center justify-center gap-1 rounded-[7px] border text-[11px] font-bold [-webkit-touch-callout:none] touch-tablet:before:absolute touch-tablet:before:-inset-[9px] touch-tablet:before:content-['']";
const ROW = "flex min-h-9 w-full items-start gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cyan-300 touch-tablet:min-h-11 touch-tablet:py-2";

function modeLook(mode: string): string {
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
  const [toast, setToast] = useState<{ x: number; y: number } | null>(null);
  const pressRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  const focusOnOpen = useCallback((node: HTMLButtonElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);
  if (spectating) return null;

  const CurrentIcon = PRIORITY_MODE_ICONS[mode];
  const current = t(`priorityControl.${mode}`);
  const manualName = t("mana.manualMana");
  const label = `${t("priorityControl.label")}: ${current}`;

  const endPress = () => {
    if (pressRef.current !== null) window.clearTimeout(pressRef.current);
    pressRef.current = null;
  };

  return (
    <div className="flex items-center gap-[6px] touch-tablet:gap-[18px]">
      <PopoverMenu
        ariaLabel={label}
        menuWidthPx={300}
        ownsActivationKeys
        onOpenChange={(open) => {
          if (open) setToast(null);
        }}
        renderTrigger={({ ref, open, toggle }) => {
          const openList = (event: Pick<MouseEvent, "stopPropagation">) => {
            if (!open) toggle(event as MouseEvent);
          };
          const cycle = (chip: HTMLElement) => {
            const next = PRIORITY_PASSING_MODES[(PRIORITY_PASSING_MODES.indexOf(mode) + 1) % PRIORITY_PASSING_MODES.length];
            setMode(next);
            const box = chip.getBoundingClientRect();
            setToast({ x: Math.min(Math.max(box.left + box.width / 2, 80), window.innerWidth - 80), y: box.top });
          };
          return (
            <button
              ref={ref}
              type="button"
              data-testid="bar-mode-chip"
              aria-haspopup={concept === "menu" ? "menu" : undefined}
              aria-expanded={open}
              aria-label={label}
              title={concept === "cycle" ? `${current}. Tap for the next mode; right-click or hold for the list.` : current}
              onClick={(event) => {
                if (longPressedRef.current) {
                  longPressedRef.current = false;
                  return;
                }
                if (concept === "menu" || open) toggle(event);
                else cycle(event.currentTarget);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                endPress();
                openList(event);
              }}
              onPointerDown={(event: PointerEvent) => {
                longPressedRef.current = false;
                if (concept !== "cycle" || event.pointerType === "mouse") return;
                pressRef.current = window.setTimeout(() => {
                  longPressedRef.current = true;
                  openList({ stopPropagation: () => {} });
                }, LONG_PRESS_MS);
              }}
              onPointerUp={endPress}
              onPointerLeave={endPress}
              onPointerCancel={endPress}
              onKeyDown={keepActivationKeys}
              // One width for all four names, so a change of mode moves nothing.
              className={`${CHIP} ${showLabel ? "w-[6.5rem] px-1.5" : "w-7"} ${modeLook(mode)}`}
            >
              <CurrentIcon className="h-4 w-4 shrink-0" />
              {showLabel && <span className="truncate">{current}</span>}
            </button>
          );
        }}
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
          </div>
        )}
      </PopoverMenu>
      <button
        type="button"
        data-testid="bar-manual"
        aria-pressed={manual}
        aria-label={manualName}
        title={t("mana.manualManaTooltip")}
        onClick={toggleManual}
        onKeyDown={keepActivationKeys}
        className={`${CHIP} ${showLabel ? "px-2" : "w-7"} ${
          manual ? "border-cyan-300/55 bg-cyan-500/25 text-cyan-100" : "border-white/10 bg-slate-950/90 text-slate-400 hover:text-white"
        }`}
      >
        <Droplet className="h-4 w-4 shrink-0" />
        {showLabel && <span className="whitespace-nowrap">{manualName}</span>}
      </button>
      {toast &&
        createPortal(
          <div
            role="status"
            data-testid="bar-mode-toast"
            style={{ left: toast.x, top: toast.y - 8 }}
            className="pointer-events-none fixed z-[120] flex -translate-x-1/2 -translate-y-full items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/15 bg-[#0a0f1b]/98 px-3 py-1.5 text-[12px] font-bold text-white shadow-xl"
          >
            <CurrentIcon className="h-4 w-4 shrink-0" />
            {current}
          </div>,
          document.body,
        )}
    </div>
  );
}
