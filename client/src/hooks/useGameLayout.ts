import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveGameLayout } from "../components/flexlayout/gameLayout.ts";
import { HAND_STAGGER_SECONDS, HAND_TWEEN_SECONDS, type HandDemand } from "../components/hand/handFanPresentation.ts";
import { usePreferencesStore, type FlexTableSize } from "../stores/preferencesStore.ts";
import { screenScale } from "../utils/screenScale.ts";
import { useGameDeviceProfile } from "./useGameDeviceProfile.ts";

/** The frame is sized only by its parent. The three observed children have
 * intrinsic block sizes; never observe the tracks that consume those sizes. */
export function useGameLayout(split: boolean, mobile: boolean, compact: boolean, tableSize: FlexTableSize) {
  const root = useRef<HTMLDivElement>(null);
  const measureFrame = useRef<(() => void) | null>(null);
  const device = useGameDeviceProfile(measureFrame);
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
    railHeight: 0, pileWidth: 0, pileHeight: 0, barHeight: 0,
  }));
  useLayoutEffect(() => {
    const frame = root.current;
    if (!frame) return;
    const rail = frame.querySelector<HTMLElement>('[data-flex-zone="actionRail"]');
    const piles = frame.querySelector<HTMLElement>('[data-flex-zone="playerPiles"]');
    const bar = frame.querySelector<HTMLElement>("[data-player-bar-slot]");
    const measure = () => {
      const next = {
        width: frame.clientWidth || window.innerWidth, height: frame.clientHeight || window.innerHeight,
        portrait: window.innerWidth <= window.innerHeight, scale: screenScale(),
        railHeight: rail?.offsetHeight ?? 0, barHeight: bar?.offsetHeight ?? 0,
        pileWidth: piles?.offsetWidth ?? 0, pileHeight: piles?.offsetHeight ?? 0,
      };
      setSizes((prev) => (Object.keys(next) as (keyof typeof next)[]).every((key) => prev[key] === next[key]) ? prev : next);
    };
    measureFrame.current = measure;
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const el of [frame, rail, piles, bar]) if (el) observer?.observe(el);
    return () => { measureFrame.current = null; observer?.disconnect(); };
  }, [mobile, compact]);

  const [held, setHeld] = useState({ reach: 0, count: 0, width: 0, height: 0 });
  // A different column (rotation, log, edit toolbar) has a different origin
  // and card budget. Never carry a tall portrait reservation into landscape.
  const heldReach = sizes.width === held.width && sizes.height === held.height ? held.reach : 0;
  const [previousSideDock, setPreviousSideDock] = useState(false);
  const plan = useMemo(() => resolveGameLayout({
    ...sizes, device, tableSize, bands, split, mobile, compact, railScale, stackSide, stackWidth, hand, heldReach, previousSideDock,
    piles: { width: sizes.pileWidth, height: sizes.pileHeight }, pileScale,
  }), [sizes, device, tableSize, bands, split, mobile, compact, railScale, stackSide, stackWidth, hand, heldReach, previousSideDock, pileScale]);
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
  return { root, battlefield, device, plan, setHand, setStackWidth };
}
