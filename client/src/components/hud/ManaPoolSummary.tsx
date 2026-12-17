import { useTranslation } from "react-i18next";

import type { ManaType, ManaUnit } from "../../adapter/types.ts";
import { GameplayTooltip, type TooltipTouch } from "../ui/GameplayTooltip.tsx";
import { usePlayerDesignations } from "../../hooks/usePlayerDesignations.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { groupManaPoolUnits, manaGroupTooltip } from "../../viewmodel/manaPoolGroups.ts";

const EMPTY_MANA: ManaUnit[] = [];

const MANA_COLORS: Record<ManaType, string> = {
  White: "bg-amber-200 text-amber-950 ring-1 ring-amber-50/60 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
  Blue: "bg-blue-500/90 text-white ring-1 ring-blue-200/25 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
  Black: "bg-slate-700 text-slate-100 ring-1 ring-white/10 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
  Red: "bg-rose-500/90 text-white ring-1 ring-rose-200/25 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
  Green: "bg-emerald-600/90 text-white ring-1 ring-emerald-200/25 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
  Colorless: "bg-slate-300 text-slate-800 ring-1 ring-white/20 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
};

interface ManaPoolSummaryProps {
  playerId: number;
  size?: "default" | "sm";
  variant?: "chip" | "totals";
  touch?: TooltipTouch;
}

export function ManaPoolSummary({ playerId, size = "default", variant = "chip", touch }: ManaPoolSummaryProps) {
  const { t } = useTranslation("game");
  const manaUnits = useGameStore(
    (s) => s.gameState?.players[playerId]?.mana_pool.mana ?? EMPTY_MANA,
  );
  // CR 732.2a: when an unbounded loop pumps the mana family, surface a small `∞`
  // marker on the pool. Engine-decided — this READS the engine's per-seat family
  // channel instead of mapping axes to families itself.
  const { unboundedFamilies } = usePlayerDesignations(playerId);
  const hasUnboundedMana = unboundedFamilies.some((f) => f.family === "mana");

  // Group fungible units (color, restrictions, grants) so distinctly-restricted
  // mana of the same color renders as separate pills (shared with the payment UI).
  const entries = groupManaPoolUnits(manaUnits);

  if (entries.length === 0) return null;

  // The strip counts each color once. Keep the engine's spend groups intact
  // for the breakdown and for the detailed view used by other HUDs.
  const totals = variant === "totals";
  const groups = new Map<ManaType, typeof entries>();
  if (totals) {
    for (const entry of entries) {
      const sameColor = groups.get(entry.color);
      if (sameColor) sameColor.push(entry);
      else groups.set(entry.color, [entry]);
    }
  }
  const rows = totals ? Array.from(groups.values()) : entries.map(entry => [entry]);

  return (
    <div
      data-mana-pool-summary=""
      className={`flex items-center ${totals ? "gap-1.5" : size === "sm" ? "gap-0.5" : "gap-1"}`}
    >
      {hasUnboundedMana && (
        <span
          aria-label={t("badges.unboundedManaPoolMarker")}
          title={t("badges.unboundedManaPoolMarker")}
          className={`inline-flex items-center justify-center font-black leading-none text-fuchsia-200 ${size === "sm" ? "text-[11px]" : "text-[13px]"}`}
        >
          ∞
        </span>
      )}
      {rows.map((row, index) => {
        const color = row[0].color;
        const count = row.reduce((sum, group) => sum + group.pipIds.length, 0);
        const label = totals ? t("cardChoice.manaCombination.quantity", { color, count }) : undefined;
        const details = new Map<string, number>();
        for (const group of row) {
          const text = manaGroupTooltip((key, options) => t(key, options), group);
          if (text) details.set(text, (details.get(text) ?? 0) + group.pipIds.length);
        }
        return (
          <span
            key={totals ? color : index}
            data-mana-count={totals ? color : undefined}
            role={totals ? "img" : undefined}
            aria-label={label}
            title={totals ? undefined : details.keys().next().value}
            className={`relative inline-flex items-center justify-center rounded-full font-bold tabular-nums ${totals ? "group" : ""} ${size === "sm" ? "h-5 min-w-5 px-1 text-[10px]" : "h-6 min-w-6 px-1.5 text-[11px]"} ${MANA_COLORS[color]} ${details.size ? "ring-2 ring-dashed ring-white/70" : ""}`}
          >
            {count}
            {details.size > 0 && (
              <span
                aria-hidden
                className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-white/90 ring-1 ring-slate-900/40"
              />
            )}
            {totals && (
              <GameplayTooltip touch={touch}>
                {label}
                {Array.from(details, ([text, quantity]) => (
                  <span key={text} className="block">{quantity} × {text}</span>
                ))}
              </GameplayTooltip>
            )}
          </span>
        );
      })}
    </div>
  );
}
