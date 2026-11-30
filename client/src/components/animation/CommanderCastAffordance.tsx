import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import {
  CARD_CARRY_LIFT,
  CARD_CARRY_SCALE_GAIN,
} from "../../animation/cardCarry.ts";
import type { ManaCost } from "../../adapter/types.ts";
import { COMMANDER_ARM_PX } from "../../game/cardGesture/release.ts";
import { ManaCostPips } from "../mana/ManaCostPips.tsx";
import { useReducedMotion } from "framer-motion";
import { useCommanderCastStore, type CommanderCastLook, type CommanderCastBurstState } from "../../stores/commanderCastStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";

/**
 * The command-zone cast identity, ported from
 * `docs/proposals/animation-system/commander-drag-mockup.html` (gold) and
 * `signature-drag-mockup.html` look B (violet).
 *
 * The furniture is static in the table while the card is dragged over it, so
 * this component sits beside the card's motion element, not inside it. The
 * line is placed where the held card's top edge arrives when it arms: the
 * 80 px pull plus the visual growth of the carried card
 * (`(scale - 1) * height / 2`, set on the wrapper as `--commander-grow`).
 *
 * Display only: the release decision and the engine's legality own the cast.
 */

/** The carried card grows by this fraction of its height in each direction at
 *  full lift; the line clears that growth so it sits exactly on the top edge. */
export const COMMANDER_CAST_GROW_RATIO =
  (CARD_CARRY_SCALE_GAIN * CARD_CARRY_LIFT) / 2;

/** The mock-up puts the chevrons this far below the line at rest. */
const CHEVRON_TOP_PX = COMMANDER_ARM_PX / 2 + 34;
/** The hint's gap from the line and from the card's side edge. */
const HINT_LINE_GAP_PX = 22;
const HINT_SIDE_GAP_PX = 30;

const GOLD = {
  rgb: "251,191,36",
  solid: "#fbbf24",
  pale: "#fef3c7",
  box: "120,53,15",
  ink: "#1c1002",
} as const;

const VIOLET = {
  rgb: "192,132,252",
  solid: "#c084fc",
  pale: "#f3e8ff",
  box: "76,29,149",
  ink: "#17072b",
} as const;

/** The mock-up's two thin rings, scaled from its 150 px circle. */
const SIGIL_MASK =
  "radial-gradient(circle, transparent 44%, #000 44.7%, #000 46.7%, transparent 47.3%, transparent 48%, #000 48.7%, transparent 49.3%)";


export interface CommanderCastAffordanceProps {
  /** The pointer is holding the card (Lifting or Armed). */
  readonly active: boolean;
  /** The derived arm rule held on the last sample. */
  readonly armed: boolean;
  readonly look: CommanderCastLook;
  /** Engine-authored effective cost (includes commander tax). */
  readonly cost: ManaCost | undefined;
  readonly tax: number;
  /** Reduced motion or animation speed 0: keep the line, stop the motion. */
  readonly calm: boolean;
  /** Open the label away from the screen edge the dock sits on. */
  readonly hintSide: "left" | "right";
}

export function CommanderCastAffordance({
  active,
  armed,
  look,
  cost,
  tax,
  calm,
  hintSide,
}: CommanderCastAffordanceProps) {
  const pace = usePreferencesStore(s => s.animationSpeedMultiplier * s.pacingMultipliers.effects);
  const { t } = useTranslation("game");
  const hintRef = useRef<HTMLDivElement>(null);
  // A side choice alone cannot bound a translated label at phone widths.
  useLayoutEffect(() => {
    const hint = hintRef.current;
    const frame = hint?.parentElement;
    if (!active || !hint || !frame) return;
    const place = () => {
      const rect = frame.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      hint.style.maxWidth = `${Math.max(0, width - 16)}px`;
      const preferred = hintSide === "right" ? rect.right + HINT_SIDE_GAP_PX
        : rect.left - HINT_SIDE_GAP_PX - hint.offsetWidth;
      hint.style.left = `${Math.max(left, Math.min(preferred, left + width - 16 - hint.offsetWidth)) - rect.left}px`;
      hint.style.right = "auto";
      const grow = Number.parseFloat(getComputedStyle(frame).getPropertyValue("--commander-grow")) || 0;
      hint.style.top = `${Math.max(top, Math.min(
        rect.top - COMMANDER_ARM_PX - grow - HINT_LINE_GAP_PX,
        top + height - 16 - hint.offsetHeight,
      )) - rect.top}px`;
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(frame);
    observer?.observe(hint);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [active, armed, hintSide, cost, tax, t]);
  // Nothing is on the table before the lift; mounting only while held also
  // keeps the hidden label out of the accessibility tree and out of the DOM
  // when the card is at rest.
  if (!active) return null;
  const palette = look === "signature" ? VIOLET : GOLD;
  const lineOffset = `calc(-${COMMANDER_ARM_PX}px - var(--commander-grow, 12px))`;
  const hintColor = armed ? palette.ink : palette.pale;
  const hintBackground = armed ? palette.solid : `rgba(${palette.box},.86)`;
  const subline = t(look === "signature" ? "zone.signatureSpell" : "zone.commander");

  return (
    <div
      aria-hidden
      data-commander-cast-affordance={look}
      data-armed={armed || undefined}
      className="pointer-events-none absolute inset-0 z-0"
    >
      {look === "commander" ? (
        <div
          data-testid="commander-cast-column"
          className="absolute bottom-0 left-1/2 w-[178%] -translate-x-1/2"
          style={{
            height: `calc(100% + ${COMMANDER_ARM_PX}px + var(--commander-grow, 12px))`,
            background: `linear-gradient(0deg, rgba(${palette.rgb},.22), rgba(${palette.rgb},.06) 60%, transparent)`,
          }}
        />
      ) : (
        <div
          data-testid="commander-cast-sigil"
          className="absolute left-1/2 aspect-square w-[178%] -translate-x-1/2 rounded-full"
          style={{
            bottom: "-15%",
            background: `conic-gradient(rgba(${palette.rgb},.95) calc(var(--commander-cast-progress, 0) * 360deg), rgba(${palette.rgb},.16) 0)`,
            maskImage: SIGIL_MASK,
            WebkitMaskImage: SIGIL_MASK,
            filter: armed ? `drop-shadow(0 0 8px ${palette.solid})` : undefined,
          }}
        />
      )}

      <div
        data-testid="commander-cast-line"
        className="absolute left-1/2 w-[250%] -translate-x-1/2 border-t-2 border-dashed transition-opacity duration-150"
        style={{
          transitionDuration: `${150 * pace}ms`,
          top: lineOffset,
          opacity: armed && !calm ? 0 : 1,
          borderColor: `rgba(${palette.rgb},.75)`,
        }}
      />

      {look === "commander" ? (
        <div
          data-testid="commander-cast-chevrons"
          className="absolute left-1/2 w-8 -translate-x-1/2 transition-opacity duration-150"
          style={{
            transitionDuration: `${150 * pace}ms`,
            top: -CHEVRON_TOP_PX,
            opacity: armed ? 0 : 1,
          }}
        >
          {[0, 1, 2].map((index) => (
            <i
              key={index}
              className={`my-[-3px] block h-4 w-4 rotate-45 border-l-[3px] border-t-[3px] ${
                calm ? "" : "commander-cast-rise"
              }`}
              style={{
                borderColor: palette.solid,
                animationDuration: `${pace}s`,
                animationDelay: `${index * 0.12 * pace}s`,
              }}
            />
          ))}
        </div>
      ) : (
        <div className="absolute inset-0">
          {Array.from({ length: 9 }, (_, index) => (
            <i
              key={index}
              data-testid="commander-cast-mote"
              className={`absolute h-[5px] w-[5px] rounded-full ${
                calm ? "" : "commander-cast-mote"
              }`}
              style={{
                left: `${20 + index * 7}%`,
                bottom: `${15 + ((index * 29) % 45)}%`,
                "--dx": `${((index % 3) - 1) * 14}px`,
                background: palette.pale,
                boxShadow: `0 0 9px 2px ${palette.solid}`,
                opacity: 0,
                animationDuration: `${(armed ? 600 : 1100) * pace}ms`,
                animationDelay: `${index * 130 * pace}ms`,
              } as CSSProperties}
            />
          ))}
        </div>
      )}

      <div
        ref={hintRef}
        data-testid="commander-cast-hint"
        className="absolute z-20 w-max max-w-[calc(100vw-16px)] whitespace-normal break-words rounded-[9px] border px-3 py-1.5 text-[13px] font-semibold"
        style={{
          top: `calc(${lineOffset} - ${HINT_LINE_GAP_PX}px)`,
          ...(hintSide === "right"
            ? { left: `calc(100% + ${HINT_SIDE_GAP_PX}px)` }
            : { right: `calc(100% + ${HINT_SIDE_GAP_PX}px)` }),
          borderColor: `rgba(${palette.rgb},.35)`,
          background: hintBackground,
          color: hintColor,
        }}
      >
        {armed ? t("zone.releaseToCast") : t("zone.dragUpToCast")}
        <small className="block font-medium opacity-75">
          {armed ? (
            <>
              {cost && (
                <ManaCostPips
                  cost={cost}
                  isReduced={false}
                  size="2xs"
                  className="inline-flex align-middle"
                />
              )}
              {tax > 0 && (
                <>
                  {cost ? " " : null}
                  {t(
                    look === "signature"
                      ? "zone.withCommandTax"
                      : "zone.withCommanderTax",
                  )}
                </>
              )}
            </>
          ) : (
            subline
          )}
        </small>
      </div>
    </div>
  );
}


/**
 * The mock-up's release spark: a card-shaped gold ring, or the signature
 * spell's violet round ripple. It lives in a portal because the card itself is
 * hidden as soon as the cast is pending; the flight to the stack is the
 * engine-event VFX, which starts from the recorded release point.
 */
export function CommanderCastBurst({
  burst,
  onDone,
}: {
  burst: CommanderCastBurstState | null;
  onDone: (key: number) => void;
}) {
  const pace = usePreferencesStore(s => s.animationSpeedMultiplier * s.pacingMultipliers.effects);
  const durationMs = (burst?.look === "signature" ? 560 : 420) * pace;
  useEffect(() => {
    if (burst === null) return;
    // `animationend` does not fire in every test/embedded renderer; the
    // watchdog follows the visual clock, including slower settings.
    const timer = window.setTimeout(() => onDone(burst.key), durationMs + 60);
    return () => window.clearTimeout(timer);
  }, [burst, onDone, durationMs]);

  if (burst === null || typeof document === "undefined") return null;
  const palette = burst.look === "signature" ? VIOLET : GOLD;
  const round = burst.look === "signature";

  return createPortal(
    <span
      key={burst.key}
      aria-hidden
      data-testid="commander-cast-burst"
      data-look={burst.look}
      className={round ? "commander-cast-ripple" : "commander-cast-spark"}
      onAnimationEnd={() => onDone(burst.key)}
      style={{
        animationDuration: `${durationMs}ms`,
        position: "fixed",
        left: round ? burst.left + burst.width / 2 - 50 : burst.left,
        top: round ? burst.top + burst.height / 2 - 50 : burst.top,
        width: round ? 100 : burst.width,
        height: round ? 100 : burst.height,
        borderRadius: round ? "50%" : 8,
        border: `2px solid ${palette.solid}`,
        boxShadow: round ? `0 0 18px ${palette.solid}` : undefined,
        pointerEvents: "none",
        zIndex: 60,
      }}
    />,
    document.body,
  );
}

/** Mounted with the board overlay, so a cast may remove its command-zone card
 * before settlement without removing the release burst's owner. */
export function CommanderCastBurstLayer() {
  const bursts = useCommanderCastStore((s) => s.bursts);
  const remove = useCommanderCastStore((s) => s.remove);
  const clear = useCommanderCastStore((s) => s.clear);
  const generation = useGameStore((s) => s.gameSessionGeneration);
  const undo = useGameStore((s) => s.pendingUndoId);
  const reduced = useReducedMotion();
  const speed = usePreferencesStore((s) => s.animationSpeedMultiplier);
  useEffect(() => {
    clear();
    return clear;
  }, [generation, undo, clear]);
  useEffect(() => {
    if (bursts.length > 0 && (reduced || !(speed > 0))) clear();
  }, [bursts, reduced, speed, clear]);
  if (reduced || !(speed > 0)) return null;
  return bursts.map((burst) => (
    <CommanderCastBurst key={burst.key} burst={burst} onDone={remove} />
  ));
}
