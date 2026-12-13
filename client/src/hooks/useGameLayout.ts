import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveChromeLayout } from "../components/flexlayout/chromeLayout.ts";
import { HAND_STAGGER_SECONDS, HAND_TWEEN_SECONDS, type HandDemand } from "../components/hand/handFanPresentation.ts";
import { usePreferencesStore } from "../stores/preferencesStore.ts";
import { observeViewportSize, screenScale } from "../utils/screenScale.ts";

/** The frame is sized only by its parent. The observed children have
 * intrinsic block sizes; never observe the tracks that consume those sizes. */
export function useGameLayout(split: boolean, mobile: boolean, compact: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const battlefield = useRef<HTMLDivElement>(null);
  const bands = usePreferencesStore((s) => s.flexLayout.gridBands);
  const railScale = usePreferencesStore((s) => s.flexLayout.scales?.actionRail ?? 1);
  const pileScale = usePreferencesStore((s) => s.flexLayout.scales?.playerPiles ?? 1);
  const stackSide = usePreferencesStore((s) => s.stackDockSide);
  const [stackWidth, setStackWidth] = useState(0);
  const [hand, setHand] = useState<HandDemand>({ count: 0, cardHeight: 0, reach: 0, organizer: false });
  const [sizes, setSizes] = useState(() => ({
    width: window.innerWidth, height: window.innerHeight, scale: screenScale(),
    portrait: window.innerWidth <= window.innerHeight,
    groupsW: 0, groupsH: 0, combatW: 0, combatH: 0, chipW: 0, chipH: 0, railWithoutCombat: 0,
    railHeight: 0, pileWidth: 0, pileHeight: 0, barHeight: 0,
  }));
  const [held, setHeld] = useState({ reach: 0, count: 0, width: 0, height: 0 });
  // A different column (rotation, log, edit toolbar) has a different origin
  // and card budget. Never carry a tall portrait reservation into landscape.
  const heldReach = sizes.width === held.width && sizes.height === held.height ? held.reach : 0;
  const [previousSideDock, setPreviousSideDock] = useState(false);
  const plan = useMemo(() => resolveChromeLayout({
    ...sizes, bands, split, mobile, compact, railScale, stackSide, stackWidth, hand, heldReach, previousSideDock,
    piles: { width: sizes.pileWidth, height: sizes.pileHeight }, pileScale,
  }, {
    phaseGroups: { width: sizes.groupsW, height: sizes.groupsH },
    combatGroups: { width: sizes.combatW, height: sizes.combatH },
    phaseChip: { width: sizes.chipW, height: sizes.chipH },
    railWithoutCombat: sizes.railWithoutCombat,
  }), [sizes, bands, split, mobile, compact, railScale, stackSide, stackWidth, hand, heldReach, previousSideDock, pileScale]);
  const hasBar = plan.phasePresentation === "bar";
  useLayoutEffect(() => {
    const frame = root.current;
    if (!frame) return;
    const rail = frame.querySelector<HTMLElement>('[data-flex-zone="actionRail"]');
    const piles = frame.querySelector<HTMLElement>('[data-flex-zone="playerPiles"]');
    const bar = frame.querySelector<HTMLElement>("[data-player-bar-slot]");
    const groups = frame.querySelector<HTMLElement>('[data-phase-probe="groups"]');
    const combat = frame.querySelector<HTMLElement>('[data-phase-probe="combat"]');
    const chip = frame.querySelector<HTMLElement>('[data-phase-probe="chip"]');
    const body = rail?.querySelector<HTMLElement>("[data-mobile-action-right]");
    const measure = () => {
      const next = {
        width: frame.clientWidth || window.innerWidth, height: frame.clientHeight || window.innerHeight,
        portrait: window.innerWidth <= window.innerHeight, scale: screenScale(),
        groupsW: groups?.offsetWidth ?? 0, groupsH: groups?.offsetHeight ?? 0,
        combatW: combat?.offsetWidth ?? 0, combatH: combat?.offsetHeight ?? 0,
        chipW: chip?.offsetWidth ?? 0, chipH: chip?.offsetHeight ?? 0,
        railWithoutCombat: body?.offsetHeight ?? 0,
        railHeight: rail?.offsetHeight ?? 0, barHeight: bar?.offsetHeight ?? 0,
        pileWidth: piles?.offsetWidth ?? 0, pileHeight: piles?.offsetHeight ?? 0,
      };
      setSizes((prev) => (Object.keys(next) as (keyof typeof next)[]).every((key) => prev[key] === next[key]) ? prev : next);
    };
    const stop = observeViewportSize(measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const el of [frame, rail, piles, bar, groups, combat, chip, body]) if (el) observer?.observe(el);
    return () => { stop(); observer?.disconnect(); };
  }, [mobile, compact, hasBar]);

  // AnimatePresence keeps departing cards in the DOM. Grow immediately, but
  // release the old envelope only once the lift/layout/exit tween has settled.
  useLayoutEffect(() => {
    const next = { reach: plan.fanReach, count: hand.count, width: sizes.width, height: sizes.height };
    if (next.reach >= heldReach) {
      if (next.reach !== held.reach || next.count !== held.count || next.width !== held.width || next.height !== held.height) {
        setHeld(next);
      }
      return;
    }
    const lastIndex = Math.max(0, held.count - 1, hand.count - 1);
    const settleMs = 1000 * (HAND_TWEEN_SECONDS + lastIndex * HAND_STAGGER_SECONDS);
    const timer = window.setTimeout(() => setHeld(next), settleMs);
    return () => window.clearTimeout(timer);
  }, [plan.fanReach, heldReach, held, hand.count, sizes.width, sizes.height]);
  useLayoutEffect(() => setPreviousSideDock(plan.sideDock), [plan.sideDock]);
  return { root, battlefield, plan, setHand, setStackWidth };
}
