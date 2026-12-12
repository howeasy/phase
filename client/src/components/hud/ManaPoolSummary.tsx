import { useTranslation } from "react-i18next";

import type { ManaType, ManaUnit } from "../../adapter/types.ts";
import { ManaSymbol } from "../mana/ManaSymbol.tsx";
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

const MANA_SHARDS: Record<ManaType, string> = {
  White: "W",
  Blue: "U",
  Black: "B",
  Red: "R",
  Green: "G",
  Colorless: "C",
};

/** The soft halo behind each printed symbol in the icon variant. */
const MANA_GLOW: Record<ManaType, string> = {
  White: "#fde68a",
  Blue: "#60a5fa",
  Black: "#a78bfa",
  Red: "#fb7185",
  Green: "#4ade80",
  Colorless: "#cbd5e1",
};

interface ManaPoolSummaryProps {
  playerId: number;
  size?: "default" | "sm";
  /** `chip` is the coloured count pill the stacked plates use. `icon` is the
   *  slim bar's mana container: the printed mana symbol per group with its
   *  count, inside a container of its own. */
  variant?: "chip" | "icon";
}

export function ManaPoolSummary({ playerId, size = "default", variant = "chip" }: ManaPoolSummaryProps) {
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

  if (variant === "icon") {
    return (
      <div data-mana-pool-summary="" className="flex items-center gap-2">
        {hasUnboundedMana && (
          <span
            aria-label={t("badges.unboundedManaPoolMarker")}
            title={t("badges.unboundedManaPoolMarker")}
            className="inline-flex items-center justify-center text-[11px] font-black leading-none text-fuchsia-200"
          >
            ∞
          </span>
        )}
        {entries.map((group, index) => (
          <span
            key={index}
            data-mana-icon=""
            title={manaGroupTooltip((key, options) => t(key, options), group)}
            style={{ boxShadow: `0 0 6px 1px ${MANA_GLOW[group.color]}66, 0 0 0 1px ${MANA_GLOW[group.color]}55` }}
            className={`relative inline-flex size-4 shrink-0 items-center justify-center rounded-full ${
              group.special ? "outline-2 outline-dashed outline-offset-2 outline-white/70" : ""
            }`}
          >
            <ManaSymbol shard={MANA_SHARDS[group.color]} size="md" className="!h-full !w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]" />
            {group.pipIds.length > 1 && (
              <span className="absolute -bottom-1 -right-1.5 flex h-2.5 min-w-2.5 items-center justify-center rounded-full border border-white/25 bg-slate-950 px-px text-[7px] font-extrabold leading-none tabular-nums text-white">
                {group.pipIds.length}
              </span>
            )}
          </span>
        ))}
      </div>
    );
  }

  return (
    <div
      data-mana-pool-summary=""
      className={`flex items-center ${size === "sm" ? "gap-0.5" : "gap-1"}`}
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
      {entries.map((group, index) => {
        const title = manaGroupTooltip((key, options) => t(key, options), group);
        return (
          <span
            key={index}
            title={title}
            className={`relative inline-flex items-center justify-center rounded-full font-bold tabular-nums ${size === "sm" ? "h-5 min-w-5 px-1 text-[10px]" : "h-6 min-w-6 px-1.5 text-[11px]"} ${MANA_COLORS[group.color]} ${
              group.special ? "ring-2 ring-dashed ring-white/70" : ""
            }`}
          >
            {group.pipIds.length}
            {group.special && (
              <span
                aria-hidden
                className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-white/90 ring-1 ring-slate-900/40"
              />
            )}
          </span>
        );
      })}
    </div>
  );
}
