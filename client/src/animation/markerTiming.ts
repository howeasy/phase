import type { StepEffect } from "./types";

export const COUNTER_LEAD_MS = 200;
export const COUNTER_DROP_MS = 260;
export const COUNTER_LAND_MS = COUNTER_LEAD_MS + COUNTER_DROP_MS;
export const COUNTER_FLOAT_MS = 1000;
export const WIPE_BREAK_MS = 460;
export const wipeDelayMs = (index: number) => 300 + index * 90;

/** Redirected moves keep their own destination animation. */
export function boardWipeIds(effects: readonly StepEffect[]): number[] {
  const ids: number[] = [];
  const redirected = new Set<number>();
  for (const { event } of effects) {
    if (event.type === "CreatureDestroyed") ids.push(event.data.object_id);
    if (event.type === "ZoneChanged" && event.data.from === "Battlefield" && event.data.to !== "Graveyard") {
      redirected.add(event.data.object_id);
    }
  }
  return redirected.size ? ids.filter(id => !redirected.has(id)) : ids;
}

const HIT_TIERS = [
  { size: 24, nudge: 5, shakeMs: 260, burstMs: 0, ring: 0 },
  { size: 36, nudge: 10, shakeMs: 340, burstMs: 540, ring: 6 },
  { size: 54, nudge: 18, shakeMs: 420, burstMs: 660, ring: 9 },
] as const;
export const damageTier = (amount: number) => HIT_TIERS[amount >= 7 ? 2 : amount >= 3 ? 1 : 0];
