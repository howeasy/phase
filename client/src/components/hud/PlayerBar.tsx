import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

import type { PlayerId } from "../../adapter/types.ts";
import { usePlayerAvatarImage } from "../../hooks/usePlayerAvatarImage.ts";
import type { PlayerAvatarIdentity } from "../../services/playerAvatars.ts";
import { useUiStore } from "../../stores/uiStore.ts";
import { LifeBar } from "../controls/LifeBar.tsx";
import { LifeTotal } from "../controls/LifeTotal.tsx";
import { PhaseBarTiles, PhaseCurrentTile, PHASE_TILE_ORDER } from "../controls/PhaseStopBar.tsx";
import { PopoverMenu } from "../menu/PopoverMenu.tsx";
import { UnderAttackOverlay } from "./UnderAttackOverlay.tsx";
import {
  HUD_ACTIVE_TURN_CLASSES,
  HUD_TONE_CLASSES,
  HudAvatar,
  HudAvatarFallback,
  type HudTone,
} from "./HudPlate.tsx";
import type { TurnStepText } from "./TurnStepLabel.tsx";

/** How much of the bar its measured width can hold. `full` shows the ten
 *  phase tiles and the trailing plate content inline; `compact` gives the
 *  tiles' room back to the trailing content and keeps only the current step;
 *  `collapsed` moves the trailing content (mana, badges, next-up) and the
 *  phase stops into one popover, leaving only the turn owner, life and the
 *  current step in the row. Each step is entered only when the rendered row
 *  actually overflows its slot, never at a fixed width. */
export type PlayerBarLayout = "full" | "compact" | "collapsed";

/** One degradation step per measurement pass: overflowing `full` gives the
 *  tiles' room back first (the brief's ordering), then the trailing content
 *  leaves the row. `collapsed` is terminal — the popover is the last resort. */
export function nextBarLayout(
  layout: PlayerBarLayout,
  overflowing: boolean,
): PlayerBarLayout {
  if (!overflowing) return layout;
  if (layout === "full") return "compact";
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

/** The bar's slot is its nearest positioned ancestor (`inset-x-0`), whose
 *  width is independent of the bar's own content. */
function findBarSlot(frame: HTMLElement): HTMLElement | null {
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
  /** The "this seat must act" pulse. */
  attentionTone?: "emerald" | "rose" | "amber";
  seatColor?: string;
  underAttack: boolean;
  avatarIdentity?: PlayerAvatarIdentity | null;
  /** The turn-owner line, or a phase-stop tooltip while the seat is a target. */
  step: TurnStepText;
  /** Present only while this seat is a legal player target: clicking the
   *  avatar/life cluster answers the prompt with this seat. */
  onClick?: () => void;
  mana: ReactNode;
  trailing: ReactNode;
  nextUp: ReactNode;
}

/**
 * The desktop local bar (mock-up `look: 'slim'`): one 50px row docked under
 * the hand — avatar, turn owner over the life total and life bar, the ten
 * phase tiles, then everything the old plate showed. The bar is content-sized
 * and never wider or taller than its content.
 *
 * The tiles are the `PhaseDot` authority, so the amber `PhaseTick`, click-to-
 * cycle stops, the done underline and the dimmed-later read all stay identical
 * to the old stacked row.
 *
 * Fit is measured, not assumed: the bar renders in its widest arrangement,
 * compares the rendered row against the room its slot gives it, and gives the
 * tiles' room back first (only the current step stays, named). If the trailing
 * content still does not fit, it moves into one popover — with the phase stops
 * — so no badge, mana pip or "next up" can be clipped away. A slot resize
 * resets the ladder, so growing the window (or closing the log) restores the
 * wider arrangements.
 */
export function PlayerBar({
  playerId,
  label,
  tone,
  active,
  attentionTone,
  seatColor,
  underAttack,
  avatarIdentity,
  step,
  onClick,
  mana,
  trailing,
  nextUp,
}: PlayerBarProps) {
  const { t } = useTranslation("game");
  const avatar = usePlayerAvatarImage(avatarIdentity ?? null);
  const hasAvatarIdentity = avatarIdentity != null;
  const isDebugHighlighted = useUiStore(
    (s) => s.debugHighlightedPlayerId === playerId,
  );
  const frameRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const trailingRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<PlayerBarLayout>("full");
  // A render counter, not a value the layout reads: the slot-resize handler
  // bumps it to force the measurement pass below to run even when the ladder
  // is already at `full`.
  const [, bumpMeasureRevision] = useState(0);
  const TargetCluster = onClick ? "button" : "div";
  const hasTile = step.phase != null && PHASE_TILE_ORDER.includes(step.phase);
  const activeChrome = active ? ` ${HUD_ACTIVE_TURN_CLASSES[tone]}` : "";
  const tight = layout === "collapsed";
  const stepChip = hasTile ? null : (
    <span
      data-testid="bar-step-name"
      className="flex h-7 shrink-0 items-center whitespace-nowrap rounded-[7px] border border-cyan-300/45 bg-cyan-950/82 px-2 text-[11px] font-bold text-white"
    >
      {step.step}
    </span>
  );

  // Measured fit. Runs after every render and degrades at most one step per
  // pass; the pass that follows a `setLayout` re-measures the new row, so the
  // whole ladder settles before paint. Badges that change without a parent
  // render are caught by the mutation observer below.
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const trailingNode = trailingRef.current;
    const overflowing =
      rowOverflows(content) || (trailingNode !== null && rowOverflows(trailingNode));
    setLayout((current) => nextBarLayout(current, overflowing));
  });

  // Giving room back only happens on a slot resize: that is the one input the
  // bar cannot see in its own box. `ResizeObserver` reports the slot's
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
    // A badge, mana pip or counter can appear without this component
    // re-rendering (each one owns its own store subscription), and its width
    // can grow inside a clipped row. Any content mutation re-measures.
    const content = contentRef.current;
    const mutations =
      content === null || typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => bumpMeasureRevision((revision) => revision + 1));
    if (mutations !== null && content !== null) {
      mutations.observe(content, { childList: true, subtree: true, characterData: true });
    }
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
    };
  }, []);

  return (
    <div
      ref={frameRef}
      className="relative inline-flex min-w-0 max-w-full justify-center"
    >
      <div
        data-hud-plate=""
        data-player-bar-layout={layout}
        className={`relative flex h-[50px] min-w-0 max-w-full items-center rounded-[10px] border py-0 pl-[6px] pr-[8px] transition-[border-color,background-color,box-shadow] duration-150 ${HUD_TONE_CLASSES[tone]}${activeChrome} ${
          attentionTone ? ` state-plate-pulse state-plate-pulse-${attentionTone}` : ""
        }`}
      >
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
            under-attack ring and the attention glow are never cut. Nothing is
            ever allowed to sit only under its edge: the measurement above
            degrades the row until it fits, and the last arrangement carries
            no content that is not also reachable from the popover. */}
        <div
          ref={contentRef}
          data-hud-bar-content=""
          className={`flex h-full min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap ${tight ? "gap-[6px]" : "gap-[10px]"}`}
        >
        {/* Avatar + turn owner over the life total. While the seat is a legal
            target this whole cluster is the target button the plate used to
            be, so clicking the seat answers the prompt exactly as before. */}
        <TargetCluster
          type={onClick ? "button" : undefined}
          onClick={onClick}
          data-hud-target=""
          className={`flex min-w-0 shrink-0 items-center gap-[10px] rounded-md text-left ${
            onClick ? "cursor-pointer" : ""
          }`}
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
          {/* Sized to the turn owner between the mock-up's 76px floor and a
              cap that long opponent names and team labels cannot exceed. The
              full line stays the accessible name and the tooltip, so nothing
              is lost when the visible text truncates. `collapsed` pins the
              floor: that arrangement only exists because there is no room. */}
          <div
            className={
              tight
                ? "flex w-[76px] min-w-[76px] flex-col items-start"
                : "flex min-w-[76px] max-w-[120px] flex-col items-start"
            }
          >
            <span
              data-testid="bar-turn-owner"
              title={step.turn}
              className={`block max-w-full truncate text-[9px] font-bold uppercase tracking-[0.12em] ${step.tone}`}
            >
              {step.turn}
            </span>
            <LifeTotal playerId={playerId} size="lg" hideLabel />
            <div className="mt-[3px] w-full">
              <LifeBar playerId={playerId} />
            </div>
          </div>
        </TargetCluster>
        {!tight && <span aria-hidden className="h-[30px] w-px shrink-0 bg-white/14" />}
        {/* Wide: every step tile, in three groups. */}
        <div
          className={`${layout === "full" ? "flex" : "hidden"} shrink-0 items-center gap-[10px]`}
        >
          {stepChip}
          <PhaseBarTiles />
        </div>
        {/* Narrow: the current step alone, named. */}
        <div
          className={`${layout === "full" ? "hidden" : "flex"} shrink-0 items-center gap-[6px]`}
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
            triggerClassName="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-white/10 bg-slate-950/90 text-sm font-bold text-slate-300 hover:border-white/20 hover:text-white"
          >
            {(close) => (
              <div
                className="flex flex-col gap-2 p-2"
                onClick={() => close()}
              >
                <span className="text-[11px] font-semibold text-slate-300">
                  {t("phaseStop.sheetTitle")}
                </span>
                <div data-testid="bar-phase-stops" className="flex flex-wrap gap-[3px]">
                  <PhaseBarTiles className="flex-wrap" />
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
            triggerClassName="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-white/10 bg-slate-950/90 text-sm font-bold text-slate-300 hover:border-white/20 hover:text-white"
          >
            {() => (
              <div className="flex flex-col gap-2 p-2">
                <span className="text-[11px] font-semibold text-slate-300">
                  {t("playerBar.detailsTitle")}
                </span>
                {/* Same target affordance the plate's trailing row had: while
                    this seat is a legal target, a tap on a badge answers the
                    prompt. The stop row below keeps its own click meaning. */}
                <div
                  onClick={onClick}
                  className={`flex flex-wrap items-center gap-1.5 ${onClick ? "cursor-pointer" : ""}`}
                >
                  {mana}
                  {trailing}
                  {nextUp}
                </div>
                <div data-testid="bar-phase-stops" className="flex flex-wrap gap-[3px]">
                  <PhaseBarTiles className="flex-wrap" />
                </div>
              </div>
            )}
          </PopoverMenu>
        ) : (
          <div
            ref={trailingRef}
            data-hud-bar-trailing=""
            onClick={onClick}
            className={`flex min-w-0 max-h-[38px] items-center gap-1.5 overflow-hidden ${onClick ? "cursor-pointer" : ""}`}
          >
            {mana}
            {trailing}
            {nextUp}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
