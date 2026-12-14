import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveGameLayout } from "../components/flexlayout/gameLayout.ts";
import { countLayoutPerf } from "../components/flexlayout/layoutPerf.ts";
import { HAND_STAGGER_SECONDS, HAND_TWEEN_SECONDS, type HandDemand } from "../components/hand/handFanPresentation.ts";
import { usePreferencesStore, type Reservation } from "../stores/preferencesStore.ts";
import { observeViewportSize, screenScale } from "../utils/screenScale.ts";

const NO_RESERVATION: Reservation = { kind: "none" };

/** The frame is sized only by its parent. The three observed children have
 * intrinsic block sizes; never observe the tracks that consume those sizes. */
export function useGameLayout(split: boolean, mobile: boolean, compact: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const battlefield = useRef<HTMLDivElement>(null);
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const [piles, setPiles] = useState<HTMLDivElement | null>(null);
  const bands = usePreferencesStore((s) => s.flexLayout.gridBands);
  const railScale = usePreferencesStore((s) => s.flexLayout.overrides.actionRail?.scale ?? 1);
  const pileScale = usePreferencesStore((s) => s.flexLayout.overrides.playerPiles?.scale ?? 1);
  const stackSide = usePreferencesStore((s) => s.stackDockSide);
  const railFloats = usePreferencesStore((s) => s.flexLayout.overrides.actionRail?.placement?.kind === "floating");
  const stackFloats = usePreferencesStore((s) => s.flexLayout.overrides.stackPanel?.placement?.kind === "floating");
  const pilesFloat = usePreferencesStore((s) => s.flexLayout.overrides.playerPiles?.placement?.kind === "floating");
  const barFloats = usePreferencesStore((s) => s.flexLayout.overrides.playerHud?.placement?.kind === "floating");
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
    const bar = frame.querySelector<HTMLElement>("[data-player-bar-slot]");
    const measure = () => {
      const viewport = {
        width: frame.clientWidth || window.innerWidth, height: frame.clientHeight || window.innerHeight,
        portrait: window.innerWidth <= window.innerHeight, scale: screenScale(),
        barHeight: bar?.offsetHeight ?? 0,
      };
      const railHeight = rail?.offsetHeight;
      const pileWidth = piles?.offsetWidth;
      const pileHeight = piles?.offsetHeight;
      setSizes((prev) => {
        // During a detach preview, the dock still owns its last intrinsic
        // reservation. Rebind to the new dock node if the gesture is cancelled.
        const next = {
          ...viewport, railHeight: railHeight ?? prev.railHeight,
          pileWidth: pileWidth ?? prev.pileWidth, pileHeight: pileHeight ?? prev.pileHeight,
        };
        return (Object.keys(next) as (keyof typeof next)[]).every((key) => prev[key] === next[key]) ? prev : next;
      });
    };
    const stop = observeViewportSize(measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    for (const el of [frame, rail, piles, bar]) if (el) observer?.observe(el);
    return () => { stop(); observer?.disconnect(); };
  }, [mobile, compact, rail, piles, barFloats]);

  const [held, setHeld] = useState({ reach: 0, count: 0, width: 0, height: 0 });
  // A different column (rotation, log, edit toolbar) has a different origin
  // and card budget. Never carry a tall portrait reservation into landscape.
  const heldReach = sizes.width === held.width && sizes.height === held.height ? held.reach : 0;
  const [previousSideDock, setPreviousSideDock] = useState(false);
  const plan = useMemo(() => {
    if (import.meta.env.VITE_LAYOUT_PERF === "1") countLayoutPerf("resolver");
    return resolveGameLayout({
      ...sizes, bands, split, mobile, compact, railScale, stackSide, stackWidth, hand, heldReach, previousSideDock,
      piles: { width: sizes.pileWidth, height: sizes.pileHeight }, pileScale,
      railReservation: railFloats ? NO_RESERVATION : undefined,
      stackReservation: stackFloats ? NO_RESERVATION : undefined,
      pilesReservation: pilesFloat ? NO_RESERVATION : undefined,
      barReservation: barFloats ? NO_RESERVATION : undefined,
    });
  }, [
    sizes, bands, split, mobile, compact, railScale, stackSide, stackWidth, hand, heldReach, previousSideDock, pileScale,
    railFloats, stackFloats, pilesFloat, barFloats,
  ]);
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
  return { root, battlefield, plan, setHand, setStackWidth, setRail, setPiles };
}
