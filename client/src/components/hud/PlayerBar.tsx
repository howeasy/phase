import { turnPlateStyle } from "./turnPlate.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { motion, useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { keepActivationKeysLocal } from "../../hooks/useKeyboardShortcuts.ts";
import { usePlayerAvatarImage } from "../../hooks/usePlayerAvatarImage.ts";
import type { PlayerAvatarIdentity } from "../../services/playerAvatars.ts";
import { useGameStore } from "../../stores/gameStore.ts";
import { usePreferencesStore } from "../../stores/preferencesStore.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { LifeBar } from "../controls/LifeBar.tsx";
import { LifeTotal } from "../controls/LifeTotal.tsx";
import { PhaseBarTiles, PhaseCurrentTile, PHASE_TILE_ORDER } from "../controls/PhaseStopBar.tsx";
import { PriorityModeChip } from "../controls/PriorityModeChip.tsx";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { UnderAttackOverlay } from "./UnderAttackOverlay.tsx";
import {
  HUD_ACTIVE_TURN_CLASSES,
  HUD_TONE_CLASSES,
  HudAvatar,
  HudAvatarFallback,
  type HudTone,
} from "./HudPlate.tsx";
import type { TurnStepText } from "./turnStepText.ts";

/** The bar's width, unscaled, as Tailwind classes: sized to exactly what it
 *  holds, the turn owner and life, a divider, all eleven phase tiles with the
 *  named current step, a divider, and the stop and Manual buttons. It is one
 *  size in every game state: mana and badges live in the status strip above the
 *  bar and never widen it. Where the slot is narrower, the bar degrades inside
 *  it. */
const PLAYER_BAR_WIDTH_CLASS = "w-max";

/** How long the status strip waits, once empty, before it slides down. */
const STATUS_BAR_GRACE_MS = 450;
/** How long the strip's slide down takes before it leaves the accessibility tree. */
const STATUS_BAR_SLIDE_MS = 350;

/** How much of the bar its measured width can hold. `full` shows the eleven
 *  phase tiles; `snug` keeps all of them, drops the avatar and closes up the
 *  gaps; `compact` gives the tiles' room back and keeps only the
 *  current step; `collapsed` moves the phase stops into one popover,
 *  leaving only the turn owner, life and the current step in the row. Each
 *  step is entered only when the rendered row actually overflows its slot,
 *  never at a fixed width. */
export type PlayerBarLayout = "full" | "snug" | "compact" | "collapsed";

/** One degradation step per measurement pass: overflowing `full` tightens the
 *  row, then gives the tiles' room back, then moves the stops into the popover.
 *  `collapsed` is terminal — the popover is the last resort.
 *  `contentChanged` re-enters `full` after the content shrank (mana spent, a
 *  badge gone) so the ladder can find the widest arrangement that now fits;
 *  the ladder itself only ever degrades, so one pass cannot oscillate. */
export function nextBarLayout(
  layout: PlayerBarLayout,
  overflowing: boolean,
  contentChanged = false,
): PlayerBarLayout {
  if (contentChanged) return "full";
  if (!overflowing) return layout;
  if (layout === "full") return "snug";
  if (layout === "snug") return "compact";
  if (layout === "compact") return "collapsed";
  return layout;
}

/** Padding-box width of `node` minus its horizontal padding: the room the
 *  bar's content actually has. `clientWidth` alone would miss a reserve change
 *  (the docked log, a scaled action rail) that lands in padding. */
function slotContentWidth(node: HTMLElement): number {
  const styles = window.getComputedStyle(node);
  const px = (value: string) => Number.parseFloat(value) || 0;
  return node.clientWidth - px(styles.paddingLeft) - px(styles.paddingRight);
}

/** True when `node`'s content is wider than the box it was given. `scrollWidth`
 *  is the cheap answer; the child boxes back it up for flex containers, where
 *  some browsers report `scrollWidth === clientWidth` for overflowing items.
 *  2px of slack absorbs integer rounding of sub-pixel text. */
function rowOverflows(node: HTMLElement): boolean {
  if (node.scrollWidth > node.clientWidth + 2) return true;
  const row = node.getBoundingClientRect();
  if (row.width === 0) return false;
  for (const child of node.children) {
    const box = child.getBoundingClientRect();
    if (box.width > 0 && box.right > row.right + 2) return true;
  }
  return false;
}

/** The bar's slot: the dock layer, whose content box is the room the bar has
 *  and does not follow the bar's own content. Every box between the two is
 *  content-sized. The docked log narrows the layer and the action rail's
 *  reserve pads it, so observing it covers both. Outside the dock, the nearest
 *  positioned box stands in. */
function findBarSlot(frame: HTMLElement): HTMLElement | null {
  const slot = frame.closest<HTMLElement>("[data-player-bar-slot]");
  if (slot !== null) return slot;
  let node = frame.parentElement;
  while (node) {
    if (window.getComputedStyle(node).position !== "static") return node;
    node = node.parentElement;
  }
  return null;
}

interface PlayerBarProps {
  playerId: PlayerId;
  /** Display name, used by the avatar's hover preview and accessible name. */
  label: string;
  /** Seat tone: emerald on your turn, lime while targetable, neutral otherwise. */
  tone: HudTone;
  /** Your own turn — adds the active-turn chrome (emerald glow). */
  active: boolean;
  seatColor?: string;
  underAttack: boolean;
  avatarIdentity?: PlayerAvatarIdentity | null;
  /** The turn-owner line, or a phase-stop tooltip while the seat is a target. */
  step: TurnStepText;
  /** Present only while this seat is a legal player target: clicking the
   *  avatar/life cluster answers the prompt with this seat. */
  onClick?: () => void;
  mana: ReactNode;
  /** The pool as count chips, for the collapsed details popover, where the
   *  strip's small icons would be too small to read. Falls back to `mana`. */
  popoverMana?: ReactNode;
  trailing: ReactNode;
  nextUp: ReactNode;
  /** Turn mark style 1: fill the identity block with the seat colour. */
  turnActive?: boolean;
  /** The seat's connection readout. It rides above the bar's top-left corner, and
   *  inside the strip while the strip is up. It never keeps the strip on screen. */
  latency?: ReactNode;
}

/**
 * The desktop local bar (mock-up `look: 'slim'`): one 54px row docked under
 * the hand — avatar, turn owner over the life total and life bar, the eleven
 * phase tiles, then the stop and Manual buttons. Mana and badges ride in a status
 * strip above the bar (see below), never in the row. The frame has a fixed
 * base width and shrinks to fit its slot.
 *
 * The tiles are the `PhaseDot` authority, so the amber `PhaseTick`, click-to-
 * cycle stops, the done underline and the dimmed-later read all stay identical
 * to the old stacked row.
 *
 * Fit is measured, not assumed: the bar renders in its widest arrangement,
 * compares the rendered row against the room its slot gives it, and steps down
 * the ladder (see `PlayerBarLayout`) until it fits. In the last step the phase
 * stops, mana and badges are all in one popover. A slot resize or a new game
 * state tries the widest arrangement again.
 */
export function PlayerBar({
  playerId,
  label,
  tone,
  active,
  seatColor,
  underAttack,
  avatarIdentity,
  step,
  onClick,
  mana,
  popoverMana,
  trailing,
  nextUp,
  latency,
  turnActive = false,
}: PlayerBarProps) {
  const { t } = useTranslation("game");
  const avatar = usePlayerAvatarImage(avatarIdentity ?? null);
  const hasAvatarIdentity = avatarIdentity != null;
  const isDebugHighlighted = useUiStore(
    (s) => s.debugHighlightedPlayerId === playerId,
  );
  const frameRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // The all-tiles group. It can shrink, so its overflow would slide under the
  // controls after it without widening the row.
  const tilesRef = useRef<HTMLDivElement>(null);
  // The mana and badges wherever they are mounted (the plate beside the full bar
  // or the compact row); kept mounted while hidden so its emptiness is known.
  const plateContentRef = useRef<HTMLDivElement>(null);
  // True while there is neither mana nor a badge to show: the plate is not drawn.
  const [plateEmpty, setPlateEmpty] = useState(true);
  const [scrollStrip, setScrollStrip] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const animationSpeedMultiplier = usePreferencesStore((s) => s.animationSpeedMultiplier);
  const reduceMotion = prefersReducedMotion === true || !(animationSpeedMultiplier > 0);
  const [layout, setLayout] = useState<PlayerBarLayout>("full");
  // A render counter, not a value the layout reads: the slot-resize handler
  // bumps it to force the measurement pass below to run even when the ladder
  // is already at `full`.
  const [, bumpMeasureRevision] = useState(0);
  // Set when a layout change swaps the collapsed popover in or out, so the
  // mutation observer does not mistake our own DOM change for new content.
  const selfSwapRef = useRef(false);
  // The previous commit's arrangement.
  const prevLayoutRef = useRef(layout);
  // Re-enter the widest arrangement after the content shrank. The measurement
  // pass above runs before paint and degrades the row again to the widest
  // arrangement that fits, so this cannot oscillate.
  const restoreWidestLayout = useCallback(() => {
    setLayout((current) => nextBarLayout(current, false, true));
    bumpMeasureRevision((revision) => revision + 1);
  }, []);
  const gameState = useGameStore((s) => s.gameState);
  const moreOpenRef = useRef(false);
  // Set when the details popover closes with focus inside it: the re-measure
  // that follows replaces its trigger, and the keyboard must not lose its place.
  const refocusMoreRef = useRef(false);
  // The control matching `focused` on the bar, else the current step's.
  const shownPhaseControl = (focused?: Element) => {
    const shown = Array.from(contentRef.current?.querySelectorAll<HTMLElement>('button[aria-pressed]:not([data-testid="bar-manual"])') ?? [])
      .filter((tile) => tile.getClientRects().length > 0);
    const name = focused?.getAttribute("aria-label");
    return shown.find((tile) => tile.getAttribute("aria-label") === name)
      ?? shown.find((tile) => tile.dataset.phaseCurrent === "true")
      ?? shown[0]
      ?? null;
  };
  const TargetCluster = onClick ? "button" : "div";
  const hasTile = step.phase != null && PHASE_TILE_ORDER.includes(step.phase);
  const activeChrome = active ? ` ${HUD_ACTIVE_TURN_CLASSES[tone]}` : "";
  // The seat-colour identity fill never replaces a legal-target lime mark.
  const turnFill = turnActive && tone !== "lime";
  // Both drop the avatar and narrow the life block; `snug` keeps every phase tile.
  const tight = layout === "snug" || layout === "collapsed";
  const allTiles = layout === "full" || layout === "snug";
  const stepChip = hasTile ? null : layout === "snug" ? (
    // Every tile and no spare room: the name of a step without a tile (Untap)
    // takes what is left. Where it does not fit it wraps below this one-line
    // box, out of sight, and is never cut off. A 70px width plus the 6px
    // gap replaces the active tile's extra width (104px instead of 28px).
    // A flex basis alone leaves the bar's intrinsic width tied to the text.
    <span
      data-testid="bar-step-name"
      title={step.step}
      className="flex h-3.5 w-[4.375rem] min-w-0 shrink-[9999] flex-wrap justify-center overflow-hidden text-[11px] font-bold leading-[14px] text-white"
    >
      <span aria-hidden className="h-3.5 w-0" />
      <span className="whitespace-nowrap">{step.step}</span>
    </span>
  ) : (
    <span
      data-testid="bar-step-name"
      title={step.step}
      className={`flex h-7 items-center rounded-[7px] border border-cyan-300/45 bg-cyan-950/82 px-0.5 text-[11px] font-bold text-white ${
        tight ? "min-w-0 max-w-full" : "shrink-0"
      } ${layout === "full" ? "w-[4.125rem]" : "w-[6.5rem]"}`}
    >
      {/* The chip's width never follows the name. The name is never cut off
          either: it takes up to two lines, and one that needs more wraps into
          a second column, out of sight. */}
      <span className="flex h-6 w-full flex-col flex-wrap content-start justify-center overflow-hidden">
        <span aria-hidden className="h-0 w-full" />
        <span className="w-full whitespace-normal break-words text-center leading-3">{step.step}</span>
      </span>
    </span>
  );

  // Measured fit. Runs after every render and degrades at most one step per
  // pass; the pass that follows a `setLayout` re-measures the new row, so the
  // whole ladder settles before paint. Badges that change without a parent
  // render are caught by the mutation observer below.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    prevLayoutRef.current = layout;
    // The mana and badges live in the strip above the bar, so only the row itself can overflow.
    const overflowing =
      rowOverflows(content) || (tilesRef.current !== null && rowOverflows(tilesRef.current));
    const next = nextBarLayout(layout, overflowing);
    if (next === layout) {
      if (refocusMoreRef.current) {
        refocusMoreRef.current = false;
        if (document.activeElement === document.body) {
          const more = Array.from(content.querySelectorAll<HTMLElement>("button"))
            .find((button) => button.getAttribute("aria-label") === t("playerBar.moreAria"));
          (more ?? shownPhaseControl())?.focus();
        }
      }
      return;
    }
    // Entering or leaving `collapsed` swaps the trailing row for the popover.
    // That DOM change reaches the mutation observer, which must not read it as
    // new content and reset the ladder — otherwise the two would oscillate.
    if (layout === "collapsed" || next === "collapsed") selfSwapRef.current = true;
    setLayout(next);
  });

  // Leaving `collapsed` unmounts the open popover with no close to report.
  useLayoutEffect(() => {
    if (layout !== "collapsed") moreOpenRef.current = false;
  }, [layout]);

  // Each new board gives the widest arrangement a fresh try, and the pass above
  // steps it down again before paint where it still does not fit. Without it a
  // step taken for a passing state (no step name yet) would stick until the slot
  // resized. Not while the "more" popover is open: that would close it under the
  // player.
  useLayoutEffect(() => {
    if (prevLayoutRef.current === "full" || moreOpenRef.current) return;
    // That try rebuilds the details trigger: keep the keyboard's place on it.
    const focused = document.activeElement;
    if (contentRef.current?.contains(focused) && focused?.getAttribute("aria-label") === t("playerBar.moreAria")) {
      refocusMoreRef.current = true;
    }
    restoreWidestLayout();
  }, [gameState, restoreWidestLayout, t]);

  // Whether the plate has anything to show. Read from the DOM, since mana and
  // each badge decide for themselves whether to render.
  useLayoutEffect(() => {
    const node = plateContentRef.current;
    if (node === null) return;
    // `[aria-label]` is a badge with no text or icon of its own, such as the
    // match score's two dots.
    const empty = !node.querySelector("svg, img, [data-mana-pool-summary], [aria-label]") && !(node.textContent ?? "").trim();
    if (empty !== plateEmpty) setPlateEmpty(empty);
  });

  // A slot resize gives room back (so does each new game state, above): it is
  // the one input the bar cannot see in its own box. `ResizeObserver` reports the slot's
  // content box, so a log toggle or a reserve change counts.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    // The slot is the positioned layer (`inset-x-0`); its width is the room the
    // bar has. Without one there is nothing independent to observe — the bar
    // itself is content-sized — so only the window listener can re-measure.
    const slot = findBarSlot(frame);
    const widthSource = slot ?? frame;
    let lastWidth = slotContentWidth(widthSource);
    let disposed = false;
    // `force` is for the window listener: it fires for height-only changes and
    // for a viewport the slot follows indirectly, so it must not rely on the
    // width guard. The observer keeps the guard: re-rendering the bar must not
    // feed its own width back in as a resize.
    const remeasure = (force = false) => {
      const width = slotContentWidth(widthSource);
      if (!force && width === lastWidth) return;
      lastWidth = width;
      setLayout("full");
      bumpMeasureRevision((revision) => revision + 1);
    };
    const onWindowResize = () => remeasure(true);
    window.addEventListener("resize", onWindowResize);
    const observer =
      typeof ResizeObserver === "undefined" || slot === null
        ? null
        : new ResizeObserver(() => remeasure());
    if (observer !== null && slot !== null) observer.observe(slot);
    // A badge, mana pip or counter can appear or disappear without this
    // component re-rendering (each one owns its own store subscription). Any
    // mutation in the bar's own row gets a fresh measurement pass.
    const content = contentRef.current;
    const mutations =
      content === null || typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            if (selfSwapRef.current) {
              selfSwapRef.current = false;
              return;
            }
            // Any content mutation gets a fresh measurement pass; the layout
            // effect above turns a width decrease into a wider arrangement.
            bumpMeasureRevision((revision) => revision + 1);
          });
    if (mutations !== null && content !== null) {
      mutations.observe(content, { childList: true, subtree: true, characterData: true });
    }
    // Mana and badges mount and unmount on their own store subscriptions, so
    // the plate learns about them from the DOM.
    const plateMutations =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver((records) => {
            const node = plateContentRef.current;
            if (node !== null && records.some((record) => node.contains(record.target))) {
              bumpMeasureRevision((revision) => revision + 1);
            }
          });
    plateMutations?.observe(frame, { childList: true, subtree: true, characterData: true });
    // The first pass runs against fallback font metrics; a later-loading web
    // font can widen every label. Re-measure once the fonts settle.
    void document.fonts?.ready?.then(() => {
      if (!disposed) bumpMeasureRevision((revision) => revision + 1);
    });
    return () => {
      disposed = true;
      window.removeEventListener("resize", onWindowResize);
      observer?.disconnect();
      mutations?.disconnect();
      plateMutations?.disconnect();
    };
  }, []);

  // Up while there is mana or an icon to show. It comes up at once. When the
  // plate empties it fades out in place and holds there for a short grace before
  // sliding down: the pool empties and refills between steps, and a strip that
  // slid down and up with it would not read as smooth.
  const [shown, setShown] = useState(false);
  // Drawn from the moment it comes up until its slide down has finished. Held in
  // React, not in the animation, so the strip is in the accessibility tree and
  // takes taps the moment it is shown.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!plateEmpty) {
      setShown(true);
      setDrawn(true);
      return;
    }
    const timer = window.setTimeout(() => setShown(false), STATUS_BAR_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [plateEmpty]);
  useEffect(() => {
    if (shown || !drawn) return;
    // The slide down takes about this long; reduced motion has none.
    const timer = window.setTimeout(() => setDrawn(false), reduceMotion ? 0 : STATUS_BAR_SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [shown, drawn, reduceMotion]);
  // The strip is not mounted while the bar is collapsed (its content is in the
  // popover then), so nothing can tell it whether it is empty: it starts over
  // down, and comes back up from the DOM once the bar is wider again.
  useLayoutEffect(() => {
    if (layout !== "collapsed") return;
    setShown(false);
    setDrawn(false);
    setPlateEmpty(true);
  }, [layout]);
  // Up means there is something in it to show; shown-but-empty is the grace.
  const up = shown && !plateEmpty;
  // A long pool may extend past the bar until it reaches the reserved piles
  // or rail. Measure the unanimated frame for the centre
  // and scale, so the entrance spring cannot toggle scrolling.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const contents = plateContentRef.current;
    const strip = contents?.parentElement;
    if (!up || !frame || !contents || !strip) return;
    const slot = frame.closest<HTMLElement>("[data-player-bar-slot]");
    const measure = () => {
      const box = frame.getBoundingClientRect();
      if (!box.width || !frame.offsetWidth) return;
      const center = box.left + box.width / 2;
      let room = Math.min(center, document.documentElement.clientWidth - center);
      if (slot) {
        const bounds = slot.getBoundingClientRect();
        const style = getComputedStyle(slot);
        const slotScale = bounds.width / (slot.offsetWidth || 1);
        const left = bounds.left + parseFloat(style.paddingLeft) * slotScale;
        const right = bounds.right - parseFloat(style.paddingRight) * slotScale;
        room = Math.min(room, center - left, right - center);
      }
      const scale = box.width / frame.offsetWidth;
      // Once scrolling is needed, use the bar's span. Extending the scroll
      // endpoints to the screen edges would put them under the action rail.
      const naturalWidth = strip.scrollWidth + strip.offsetWidth - strip.clientWidth;
      setScrollStrip(naturalWidth * scale > 2 * room);
    };
    measure();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resize?.observe(frame);
    resize?.observe(contents);
    resize?.observe(strip);
    if (slot) resize?.observe(slot);
    const widget = frame.closest('[data-flex-zone="playerHud"]');
    const move = widget && new MutationObserver(measure);
    if (widget) move?.observe(widget, { attributeFilter: ["style"] });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      resize?.disconnect();
      move?.disconnect();
    };
  }, [up, layout]);
  const plateInner = (
    <>
      {mana}
      <div
        data-plate-badges=""
        className="flex items-center gap-1 empty:hidden [--strip-zoom:0.6] [zoom:var(--strip-zoom)] [[data-mana-pool-summary]+&:not(:empty)]:border-l [[data-mana-pool-summary]+&:not(:empty)]:border-white/15 [[data-mana-pool-summary]+&:not(:empty)]:pl-3"
      >
        {trailing}
      </div>
    </>
  );

  return (
    <div
      ref={frameRef}
      className={`relative inline-flex min-w-0 max-w-full justify-center ${PLAYER_BAR_WIDTH_CLASS}`}
    >
      <div
        data-hud-plate=""
        data-player-bar-layout={layout}
        // The tone colours the border and text; the fill stays near-solid dark
        // on every turn, because hand cards run behind the bar and bright card
        // art shows through the mock-up's 90% glass, let alone a tinted 72%.
        className={`relative flex h-[54px] w-full min-w-0 max-w-full items-center rounded-[10px] border py-0 pl-[6px] ${tight ? "pr-[2px] touch-tablet:pr-[8px]" : "pr-[8px]"} transition-[border-color,background-color,box-shadow] duration-150 ${HUD_TONE_CLASSES[tone]}${activeChrome} !bg-slate-950/97`}
      >
        <span className="pointer-events-none absolute -top-2 right-2 z-20 flex">{nextUp}</span>
        {underAttack && (
          <>
            <UnderAttackOverlay />
            <span className="sr-only">{t("avatar.underAttack", { name: label })}</span>
          </>
        )}
        {isDebugHighlighted && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-30 rounded-[10px] outline-2 outline-fuchsia-300"
          />
        )}
        {/* The clipping layer sits inside the bar's own chrome so the
            under-attack ring and the attention glow are never cut. It clips
            sideways only, so a life change amount can rise out of the bar.
            Nothing is
            ever allowed to sit only under its edge: the measurement above
            degrades the row until it fits, and the last arrangement carries
            no content that is not also reachable from the popover. */}
        <div
          ref={contentRef}
          data-hud-bar-content=""
          className={`flex h-full min-w-0 flex-1 items-center overflow-x-clip whitespace-nowrap ${tight ? `gap-1 -mr-[4px] pr-[4px] touch-tablet:-mr-[11px] touch-tablet:pr-[11px] ${layout === "collapsed" ? "touch-tablet:gap-[6px]" : ""}` : "gap-[10px] -mr-[2px] pr-[2px]"}`}
        >
        {/* Avatar + turn owner over the life total. While the seat is a legal
            target this whole cluster is the target button the plate used to
            be, so clicking the seat answers the prompt exactly as before. */}
        <TargetCluster
          type={onClick ? "button" : undefined}
          onClick={onClick}
          onKeyDown={onClick ? keepActivationKeysLocal : undefined}
          data-hud-target=""
          data-turn-active={turnActive ? "true" : undefined}
          className={`flex min-w-0 shrink-0 items-center gap-[10px] rounded-md px-1 py-0.5 text-left ${
            onClick ? "cursor-pointer" : ""
          }`}
          style={turnFill && seatColor ? turnPlateStyle(seatColor) : undefined}
        >
          {/* Ultra-narrow: drop the avatar so the life block, the named current
              step and the reach control still fit. The mock-up's 440px narrow
              bar keeps it. */}
          <span
            className={`${tight ? "hidden" : "hidden @min-[420px]:flex"} items-center gap-[10px]`}
          >
            {avatar.src ? (
              <HudAvatar
                label={label}
                avatarUrl={avatar.src}
                seatColor={seatColor}
                size="bar"
                onAvatarError={avatar.advanceFailedSource}
              />
            ) : hasAvatarIdentity ? (
              <HudAvatarFallback
                label={label}
                seatColor={seatColor}
                size="bar"
                isLoading={avatar.isLoading}
              />
            ) : null}
            {!hasAvatarIdentity && seatColor ? (
              <span
                aria-hidden
                className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/30"
                style={{ backgroundColor: seatColor }}
              />
            ) : null}
          </span>
          {/* One life-block width at every name length. The tightened layouts
              (`snug`, `collapsed`) shorten it; the turn owner's full name
              remains its tooltip. */}
          <div className={`flex flex-col items-start ${tight ? "w-[76px] min-w-[76px]" : "w-[104px] min-w-[104px]"}`}>
            <span className="flex max-w-full items-center gap-1">
              <span
                data-testid="bar-turn-owner"
                title={step.turn}
                className={`block max-w-full truncate font-bold uppercase leading-[11px] tracking-[0.12em] ${turnFill ? "text-[10px] text-white" : "text-[9px]"} ${turnFill ? "" : step.tone}`}
              >
                {step.turn}
              </span>
            </span>
            {/* The mock-up's stack inside the bar: 11px turn line, 25px
                life, 3px gap, 4-5px bar. The shared life total carries its own
                padding and line height, which would push past the bar. */}
            <div data-testid="bar-life" className="flex leading-none [&_span]:!py-0 [&_span]:!leading-[25px]">
              <LifeTotal playerId={playerId} size="lg" hideLabel pop />
            </div>
            <div className="mt-[3px] w-full leading-none">
              <LifeBar playerId={playerId} />
            </div>
          </div>
        </TargetCluster>
        {!tight && <span aria-hidden className="h-[30px] w-px shrink-0 bg-white/14" />}
        {/* Wide: every step tile, in three groups. */}
        <div
          ref={tilesRef}
          // In `snug` the group may shrink, and the lit tile then gives up its name.
          className={`${allTiles ? "flex" : "hidden"} ${layout === "snug" ? "min-w-0 gap-[6px]" : "shrink-0 gap-[10px]"} items-center`}
        >
          {stepChip}
          {/* `snug` draws the tiles 1px apart with no space between their groups,
              and trims each tap area to meet its neighbour's in that gap. */}
          <PhaseBarTiles className={layout === "snug" ? "min-w-0 !gap-x-px [&>span]:hidden [&>button]:before:!-inset-x-[1.5px]" : ""} />
        </div>
        {/* Narrow: the current step alone, named while there is room. Its
            group never shrinks below the 28px tile face. */}
        <div
          className={`${allTiles ? "hidden" : "flex"} ${
            tight ? `${hasTile ? "min-w-7" : "min-w-0"} shrink` : "shrink-0"
          } items-center gap-[6px] touch-tablet:mr-[10px]`}
        >
          {stepChip}
          {step.phase != null && hasTile ? <PhaseCurrentTile phase={step.phase} /> : null}
        </div>
        {/* Compact only: the stop popover beside the current tile. Mounted in
            every arrangement and hidden by class, so an arrangement change
            never remounts the popover; the collapsed arrangement carries the
            stops inside the "more" popover instead. */}
        <div className={`${layout === "compact" ? "flex" : "hidden"} shrink-0 items-center`}>
          <PopoverMenu
            ariaLabel={t("phaseStop.chipAria", { phase: step.step })}
            menuWidthPx={248}
            ownsActivationKeys
            focusWhenTriggerHidden={shownPhaseControl}
            triggerClassName="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-white/10 bg-slate-950/90 text-sm font-bold text-slate-300 hover:border-white/20 hover:text-white before:absolute before:-inset-[3px] before:content-[''] touch-tablet:before:-inset-[9px]"
          >
            {(close) => (
              <div
                className="flex flex-col gap-2 p-2"
                onClick={() => close()}
              >
                <span className="text-[11px] font-semibold text-slate-300">
                  {t("phaseStop.sheetTitle")}
                </span>
                <div data-testid="bar-phase-stops" className="flex flex-wrap gap-1">
                  <PhaseBarTiles wrap />
                </div>
              </div>
            )}
          </PopoverMenu>
        </div>
        {/* Mana, badges, storm, score, next-up — the plate's content. Inline
            while it fits; otherwise behind one popover that also carries the
            phase stops, so every item stays clickable. */}
        {layout === "collapsed" ? (
          <PopoverMenu
            ariaLabel={t("playerBar.moreAria")}
            menuWidthPx={248}
            ownsActivationKeys
            // The trailing content is unmounted while collapsed, so a mana
            // spend or badge loss inside the popover is invisible to the
            // content observer. Re-measure when the popover closes: the widest
            // arrangement that now fits comes back.
            onOpenChange={(open) => {
              moreOpenRef.current = open;
              if (!open) {
                refocusMoreRef.current = document.activeElement !== document.body;
                restoreWidestLayout();
              }
            }}
            triggerClassName="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-white/10 bg-slate-950/90 text-sm font-bold text-slate-300 hover:border-white/20 hover:text-white before:absolute before:-inset-[3px] before:content-[''] touch-tablet:before:-inset-[9px]"
          >
            {() => (
              <div className="flex flex-col gap-2 p-2">
                <span className="text-[11px] font-semibold text-slate-300">
                  {t("playerBar.detailsTitle")}
                </span>
                {/* Same target affordance the status strip has: while
                    this seat is a legal target, a tap on a badge answers the
                    prompt. The stop row below keeps its own click meaning. */}
                <div
                  onClick={onClick}
                  className={`flex flex-wrap items-center gap-1.5 ${onClick ? "cursor-pointer" : ""}`}
                >
                  {popoverMana ?? mana}
                  {trailing}
                </div>
                <div data-testid="bar-phase-stops" className="flex flex-wrap gap-1">
                  <PhaseBarTiles wrap />
                </div>
              </div>
            )}
          </PopoverMenu>
        ) : null}
        <div className={`ml-auto flex shrink-0 items-center gap-[10px] ${tight ? "touch-tablet:pl-0.5" : ""}`}>
          {!tight && <span aria-hidden className="h-[30px] w-px shrink-0 bg-white/14" />}
          <PriorityModeChip />
        </div>
        </div>
      </div>
      {/* The status strip: a second bar directly above the slim bar, as wide as
          what it holds, that pops up only while there is floating mana or an
          icon to show (monarch, initiative, energy, poison and the rest). It
          takes no room from the bar, so the bar keeps one length, and it accepts
          covering some of the hand while it is up. It is fixed in place. */}
      {layout !== "collapsed" && (
        <div className="pointer-events-none absolute inset-x-0 bottom-full z-20 mb-1 flex justify-center">
          <motion.div
            layout
            data-hud-bar-trailing=""
            data-open={up ? "true" : "false"}
            data-held={shown && plateEmpty ? "true" : "false"}
            data-drawn={drawn ? "true" : "false"}
            aria-hidden={!up}
            tabIndex={up && scrollStrip ? 0 : undefined}
            role={scrollStrip ? "region" : undefined}
            aria-label={scrollStrip ? t("playerBar.detailsTitle") : undefined}
            onKeyDown={(event) => {
              if (!scrollStrip || event.target !== event.currentTarget) return;
              if (event.key !== "Home" && event.key !== "End") return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.scrollLeft = event.key === "Home" ? 0 : event.currentTarget.scrollWidth;
            }}
            onClick={onClick}
            initial={false}
            animate={
              up
                ? { opacity: 1, y: 0, scale: 1 }
                // Empty but inside the grace: nothing to draw, so no empty pill,
                // and it comes straight back if the pool refills.
                : shown
                  ? { opacity: 0, y: 0, scale: 1 }
                  : { opacity: 0, y: 10, scale: 0.96 }
            }
            transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34, mass: 0.7 }}
            style={{ pointerEvents: up ? "auto" : "none", originY: 1 }}
            className={`data-[drawn=false]:invisible flex min-h-6 w-max shrink-0 items-center gap-x-2 rounded-lg border px-2 ${scrollStrip ? "max-w-full touch-pan-x overflow-x-auto overscroll-x-contain py-1" : "justify-center"} ${HUD_TONE_CLASSES[tone]} !bg-slate-950/97 ${onClick ? "cursor-pointer" : ""}`}
          >
            <motion.div layout="position" ref={plateContentRef} className="flex shrink-0 items-center gap-2">
              {plateInner}
            </motion.div>
            {up && latency ? <span className="flex empty:hidden">{latency}</span> : null}
          </motion.div>
        </div>
      )}
      {latency && (!up || layout === "collapsed") ? (
        <span className="pointer-events-none absolute -top-4 left-2 z-20 flex">{latency}</span>
      ) : null}
    </div>
  );
}
