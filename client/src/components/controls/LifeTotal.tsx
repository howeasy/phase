import { useReducedMotion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { lifeChangeImpactDelayMs } from "../../animation/types.ts";
import {
  formatLifeReadout,
  lifeReadoutTitle,
  lifeTierClass,
} from "../../hooks/useDisplayedLife.ts";
import { useLifeBarModel } from "../../hooks/useLifeBar.ts";
import { usePresentationPace } from "../../hooks/usePresentationPace.ts";
import { useAnimationStore } from "../../stores/animationStore.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { damageCauseState } from "../animation/cardVfx/cardVfxSpecs.ts";

interface LifeTotalProps {
  playerId: number;
  size?: "sm" | "default" | "lg";
  hideLabel?: boolean;
}

export function LifeTotal({ playerId, size = "default", hideLabel = false }: LifeTotalProps) {
  const { t } = useTranslation("game");
  const { readout, model } = useLifeBarModel(playerId);
  const life = formatLifeReadout(readout);
  // Engine-derived: this seat has no life total (the Horde). Never inferred from
  // format/archenemy on the client — the engine publishes the fact.
  const hasNoLifeTotal = useGameStore(
    (s) => s.gameState?.players[playerId]?.has_no_life_total ?? false,
  );
  const libraryCount = useGameStore(
    (s) => s.gameState?.players[playerId]?.library?.length ?? 0,
  );
  const activeStep = useAnimationStore((s) => s.activeStep);
  const [flashColor, setFlashColor] = useState<"red" | "green" | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pace = usePresentationPace();
  const effectMultiplier = usePreferencesStore(s => s.pacingMultipliers.effects);
  const effectPace = pace * effectMultiplier;
  const reduced = useReducedMotion();
  const number = useRef<HTMLSpanElement>(null);
  const value = hasNoLifeTotal ? libraryCount : life;
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    if (!effectPace || reduced) return;
    const pop = number.current?.animate?.([{ transform: "scale(1.3)" }, { transform: "none" }],
      { duration: 200 * effectPace, easing: "linear" });
    return () => pop?.cancel();
  }, [effectPace, reduced, value]);
  useEffect(() => () => { if (flashTimerRef.current) clearTimeout(flashTimerRef.current); }, []);
  const impactTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Engine-supplied totals are the sole authority for the displayed number —
  // the committed snapshot, or, while its animation is still playing, the
  // `LifeChanged.new_total` of a hit that has already landed (`useDisplayedLife`).
  // Events only provide presentation feedback here (flash timing/color); an
  // amount must never be accumulated into a second client-side life total.
  // Flash timer is managed via ref — returning it from this effect would cancel
  // the flash when activeStep advances to the next step.
  useEffect(() => {
    if (!activeStep) return;
    for (const effect of activeStep.effects) {
      if (effect.event.type !== "LifeChanged") continue;
      const lifeEvent = effect.event;
      if (lifeEvent.data.player_id !== playerId) continue;

      const flashLifeChange = () => {
        setFlashColor(lifeEvent.data.amount < 0 ? "red" : "green");
        if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
        flashTimerRef.current = setTimeout(() => setFlashColor(null), 400 * effectPace);
      };

      // Same delay the overlay records the new total on, so the flash and the
      // number it is flashing about land together.
      const impactDelay = lifeChangeImpactDelayMs(activeStep.effects, playerId, damageCauseState());
      if (impactDelay > 0) {
        impactTimerRef.current = setTimeout(flashLifeChange, impactDelay * pace);
      } else {
        flashLifeChange();
      }
      break;
    }

    return () => {
      if (impactTimerRef.current) {
        clearTimeout(impactTimerRef.current);
        impactTimerRef.current = null;
      }
    };
  }, [activeStep, playerId, pace, effectPace]);

  const colorClass = model?.numberColorHex ? "" : lifeTierClass(readout);
  const numberColor = model?.numberColorHex ?? null;
  const title = lifeReadoutTitle(t, readout);
  // Above the starting total the accessible name states the surplus; the bar is
  // decorative and the number never grows a "+N" label.
  const surplusLabel =
    model && model.surplus > 0
      ? t("lifeTotal.surplus", { life, surplus: model.surplus })
      : undefined;

  const flashBg =
    flashColor === "red"
      ? "bg-red-500/30"
      : flashColor === "green"
        ? "bg-green-500/30"
        : "bg-transparent";
  const sizeClass = size === "lg"
    ? "text-lg lg:text-2xl"
    : size === "sm"
      ? "text-sm lg:text-base"
      : "text-base lg:text-lg";

  // A seat with no life total (the Horde) has no life worth showing: damage and
  // life loss are redirected into milling, and it is defeated when its library
  // runs out. Render that library count — its real clock — so the player gets
  // feedback that their attacks are landing, instead of a life total frozen at
  // its starting value. Placed after every hook so the rules of hooks hold.
  if (hasNoLifeTotal) {
    // Shrinking library = closer to defeat, so the scale runs the same direction
    // as life: healthy while deep, alarming when nearly decked.
    const libraryColor =
      libraryCount >= 60
        ? "text-green-400"
        : libraryCount >= 25
          ? "text-yellow-400"
          : "text-red-400";
    return (
      <div
        className={`flex items-baseline ${size === "sm" ? "gap-1" : "gap-2"}`}
        title={t("lifeTotal.libraryTooltip")}
      >
        {!hideLabel && (
          <span className="text-xs text-slate-400">{t("lifeTotal.libraryLabel")}</span>
        )}
        <span
          ref={number}
          style={{ transition: `color ${300 * effectPace}ms ease` }}
          className={`rounded-md px-1 py-0.5 font-bold tabular-nums ${size === "sm" ? "" : "lg:px-1.5"} ${sizeClass} ${libraryColor}`}
        >
          {libraryCount}
        </span>
      </div>
    );
  }

  return (
    <div className={`flex items-baseline ${size === "sm" ? "gap-1" : "gap-2"}`}>
      {!hideLabel && <span className="text-xs text-slate-400">{t("lifeTotal.playerLabel", { seat: playerId + 1 })}</span>}
      <span ref={number}
        title={surplusLabel ?? title}
        aria-label={surplusLabel ?? title}
        style={{ color: numberColor ?? undefined,
          transition: `color ${300 * effectPace}ms ease, background-color ${400 * effectPace}ms ease` }}
        className={`rounded-md px-1 py-0.5 font-bold tabular-nums ${size === "sm" ? "" : "lg:px-1.5"} ${sizeClass} ${colorClass} ${flashBg}`}
      >
        {life}
      </span>
    </div>
  );
}
