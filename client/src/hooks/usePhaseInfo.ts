import { useTranslation } from "react-i18next";

import type { Phase } from "../adapter/types.ts";
import { useGameStore } from "../stores/gameStore.ts";

export type PhaseDisplayKey = "draw" | "main1" | "combat" | "main2" | "end";

export interface PhaseStripEntry {
  key: PhaseDisplayKey;
  label: string;
  order: number;
}

export interface PhaseInfo {
  displayKey: PhaseDisplayKey;
  currentOrder: number;
  phaseLabel: string;
  phases: readonly PhaseStripEntry[];
  isCombatPhase: boolean;
}

const PHASE_STRIP: readonly PhaseStripEntry[] = [
  { key: "draw", label: "Draw", order: 0 },
  { key: "main1", label: "Main 1", order: 1 },
  { key: "combat", label: "Combat", order: 2 },
  { key: "main2", label: "Main 2", order: 3 },
  { key: "end", label: "End", order: 4 },
] as const;

const PHASE_TO_DISPLAY: Record<Phase, PhaseDisplayKey> = {
  Untap: "draw",
  Upkeep: "draw",
  Draw: "draw",
  PreCombatMain: "main1",
  BeginCombat: "combat",
  DeclareAttackers: "combat",
  DeclareBlockers: "combat",
  CombatDamage: "combat",
  EndCombat: "combat",
  PostCombatMain: "main2",
  End: "end",
  Cleanup: "end",
};

const DISPLAY_ORDER: Record<PhaseDisplayKey, number> = {
  draw: 0,
  main1: 1,
  combat: 2,
  main2: 3,
  end: 4,
};

const COMBAT_PHASES: Partial<Record<Phase, true>> = {
  BeginCombat: true,
  DeclareAttackers: true,
  DeclareBlockers: true,
  CombatDamage: true,
  EndCombat: true,
};

/**
 * Phase label/order for the existing phase chrome. Deliberately no client-side
 * "next phase" inference: the engine's pass/priority rules decide where a pass
 * lands, and the old `advanceLabel` was a hardcoded guess.
 */
export function usePhaseInfo(): PhaseInfo {
  const { t } = useTranslation("game");
  const phase = useGameStore((s) => s.gameState?.phase ?? "Untap");
  const displayKey = PHASE_TO_DISPLAY[phase];

  return {
    displayKey,
    currentOrder: DISPLAY_ORDER[displayKey],
    phaseLabel: t(`phaseName.${phase}`),
    phases: PHASE_STRIP,
    isCombatPhase: COMBAT_PHASES[phase] === true,
  };
}
