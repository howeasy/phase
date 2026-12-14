import type { FlexTableSize, GridBands } from "../../stores/preferencesStore.ts";
import type { GameDeviceProfile } from "../../utils/deviceLayout.ts";
import { handFanVerticalMetrics, type HandDemand } from "../hand/handFanPresentation.ts";
import { MINI_CARD_H } from "../board/boardSizing.ts";
import { COLLAPSED_PEEK_PX, STACK_MIN_DOCK_PX, STACK_MIN_PANEL_WIDTH_PX } from "../stack/stackLayout.ts";
import { bandPixels, type BandLimits } from "./gridBandMath.ts";

export interface Size { width: number; height: number }
export interface LayoutRect extends Size { x: number; y: number }
export interface GameLayoutInputs extends Size {
  device: GameDeviceProfile;
  tableSize: FlexTableSize;
  bands: GridBands;
  split: boolean;
  compact: boolean;
  mobile: boolean;
  portrait: boolean;
  scale: number;
  railScale: number;
  railHeight: number;
  /** Transform-free CSS dimensions. The requested box scale may yield to the fan. */
  piles: Size;
  pileScale: number;
  barHeight: number;
  hand: HandDemand;
  heldReach: number;
  stackWidth: number;
  stackSide: "left" | "right";
  previousSideDock?: boolean;
}

export interface LayoutPlan {
  battlefield: LayoutRect;
  hand: LayoutRect;
  rail: LayoutRect;
  stack: LayoutRect;
  seatNavigator?: LayoutRect;
  /** Mutually exclusive destinations for the live stack dock. */
  sheetDock?: LayoutRect;
  stackIndicator?: LayoutRect;
  /** Modal expansion bounds, not a second in-flow hand. */
  handDrawer?: LayoutRect;
  sideDock: boolean;
  railScale: number;
  railInline: number;
  railRunway: number;
  railScroll: boolean;
  fanAnchor: number;
  fanReach: number;
  fanWidth: number;
  pileWidth: number;
  pileScale: number;
  bandHeight: number;
  frameHeight: number;
  frameScroll: boolean;
  bandLimits: Record<keyof GridBands, BandLimits>;
  gridTemplateColumns: string;
  gridTemplateRows: string;
}

const MIN_FAN_WIDTH = 128;
const FAN_GUTTER = 16;

/** Everything is relative to the safe, in-flow game column (after the log,
 * banners and edit toolbar). Width decisions never depend on measured heights:
 * moving the rail to a side track cannot change its wrapping or the fan width. */
export function resolveDesktopLayout(input: GameLayoutInputs): LayoutPlan {
  const { width, height, scale, mobile, compact, hand, piles, stackWidth, stackSide } = input;
  const portrait = mobile && input.portrait;
  const gap = compact ? 6 : 12;
  const bar = input.barHeight ? input.barHeight + 6 : 0;
  const cornerZoom = 1 + (scale - 1) * 0.6;
  const railInline = portrait ? Math.max(0, width - 2 * gap)
    : (mobile ? 270 : width < 1120 ? 200 : 344) * cornerZoom;
  // Leave the narrowest complete bar (265 HUD px) and the actual pile cluster.
  const requestedPileWidth = Math.ceil(piles.width * input.pileScale);
  const spare = width - requestedPileWidth - (bar ? 265 * scale : 160) - 2 * gap - 8;
  // Preserve a usable ribbon and the piles at their minimum preference
  // before granting the rail any space. Portrait has a separate rail row.
  const railRoom = width - MIN_FAN_WIDTH - FAN_GUTTER - Math.ceil(piles.width / 2) - 2 * gap;
  const railScale = Math.min(input.railScale, portrait ? 1
    : Math.min(Math.max(1, spare / railInline), Math.max(0.5, railRoom / railInline)));
  const railWidth = portrait ? width : Math.ceil(railInline * railScale) + 2 * gap;
  const handWidth = width - (portrait ? 0 : railWidth);
  const pileWidth = Math.min(requestedPileWidth, Math.max(0, handWidth - FAN_GUTTER - MIN_FAN_WIDTH));
  const pileScale = pileWidth < requestedPileWidth ? pileWidth / piles.width : input.pileScale;
  const pileHeight = Math.ceil(piles.height * pileScale);
  const fanWidth = handWidth - pileWidth - FAN_GUTTER;
  const naturalHeight = Math.ceil(input.railHeight * railScale) + 2 * gap;
  const stackOnRight = stackSide === "right";
  // Two seats need a creature and a support track each, plus the combat
  // divider. The split band leaves 40% for the local seat. A short log-open
  // column scrolls this minimum instead of clipping both rows into the HUD.
  const seatMinimum = 2 * MINI_CARD_H;
  const fieldMinimum = (input.split ? Math.ceil(seatMinimum / 0.4) : 2 * seatMinimum) + 10;
  // When the frame has to scroll anyway, keep the opponent piles (53px)
  // above the first seat. Otherwise preserve the compact band's saved size.
  const topMin = !input.split && mobile && compact && height < fieldMinimum + pileHeight + 53 ? 53 : 0;
  const columnFloor = fieldMinimum + topMin + pileHeight;
  const maxHeight = Math.max(44 + 2 * gap, portrait ? Math.floor(height * 0.4)
    : Math.max(height, columnFloor) - (stackWidth && stackOnRight ? STACK_MIN_DOCK_PX : 0));
  const railHeight = Math.min(naturalHeight, maxHeight);
  const railBelow = portrait ? railHeight : 0;

  // The anchor is independent of the live band: growing it opens space *above*
  // the hand. The reach additionally includes tilt, lift and departing cards.
  const ribbon = mobile && compact ? Math.max(68, Math.min(height * 0.26, 150 * scale))
    : Math.min(height * 0.18, 150 * scale);
  const fanAnchor = Math.ceil(bar + (portrait ? hand.cardHeight + 52
    : bar ? Math.min(ribbon + hand.cardHeight / 4, hand.cardHeight + 48) : ribbon));
  const fanReach = Math.max(hand.organizer ? fanAnchor + 10 : 0,
    hand.cardHeight ? fanAnchor + hand.reach + 4 : 0);
  const handFloor = Math.max(bar, pileHeight, fanReach, input.heldReach);
  // A short rail shares the bottom band. A tall one costs less board space
  // beside it. Keep a small dead band so rounding cannot flip the choice.
  const shared = Math.max(handFloor, bandPixels(input.bands.bottom, height, scale, compact));
  const sideDock = !portrait && (mobile || compact || railHeight > shared + (input.previousSideDock ? 8 : 24));
  const rightDock = sideDock ? railWidth : 0;
  const stackSharesRail = stackOnRight && sideDock;
  // A short landscape phone can put the stack directly above the rail
  // without losing another column, even when the field is narrower than 320.
  const stackBelow = stackWidth > 0 && !stackSharesRail
    && (width - rightDock < 320 + Math.min(200, stackWidth) || (!stackOnRight && height - handFloor < STACK_MIN_DOCK_PX + 60));
  const stackRow = stackBelow
    ? Math.min(160, Math.max(STACK_MIN_DOCK_PX, Math.floor((height - railBelow - handFloor) / 3))) : 0;
  const stackRoom = stackSharesRail ? Math.max(rightDock, width - 320) : width - rightDock - 320;
  const stackInline = stackBelow ? 0 : Math.max(0, Math.min(stackWidth, stackRoom, Math.max(200, Math.floor(width * 0.3))));
  const left = stackOnRight ? 0 : stackInline;
  const right = Math.max(rightDock, stackOnRight ? stackInline : 0);

  // Neither saved bands nor intrinsic chrome may eat the field. When the log
  // or toolbar leaves less than the functional minima, scroll the independent
  // outer viewport, not a zero-height field or a header-only stack.
  const bottomMin = Math.max(handFloor, sideDock || portrait ? 0 : railHeight);
  const frameHeight = Math.max(height, railBelow + stackRow + bottomMin + fieldMinimum + topMin,
    railHeight + (stackSharesRail && stackWidth ? STACK_MIN_DOCK_PX : 0));
  const bandHeight = frameHeight - railBelow - stackRow;
  const bottomMax = bandHeight - fieldMinimum - topMin;
  const bottom = Math.min(bottomMax, Math.max(bottomMin, bandPixels(input.bands.bottom, bandHeight, scale, compact)));
  const topMax = Math.max(topMin, bandHeight - fieldMinimum - bottom);
  const top = input.split ? 0 : Math.max(topMin, Math.min(bandPixels(input.bands.top, bandHeight, scale, compact), topMax));
  const boardHeight = bandHeight - bottom - top;
  const battlefield = { x: left, y: top, width: width - left - right, height: boardHeight };
  const rail = { x: width - railWidth, y: frameHeight - railHeight, width: railWidth, height: railHeight };
  const stack = stackBelow
    ? { x: 0, y: top + boardHeight, width: width - rightDock, height: stackRow }
    : { x: stackOnRight ? width - stackInline : 0, y: 0, width: stackInline,
        height: Math.min(top + boardHeight, stackSharesRail ? rail.y : frameHeight) };
  const railRunway = sideDock && (!stackSharesRail || !stackWidth) ? rail.y
    : portrait ? 0 : Math.max(0, rail.y - (frameHeight - bottom));
  return {
    battlefield, stack, rail, sideDock, railScale, railInline, railRunway, frameHeight,
    frameScroll: frameHeight > height,
    bandLimits: { top: { min: topMin, max: topMax, compact }, bottom: { min: bottomMin, max: bottomMax, compact } },
    railScroll: naturalHeight > maxHeight,
    hand: { x: 0, y: frameHeight - bottom - railBelow, width: handWidth, height: bottom },
    fanAnchor, fanReach, fanWidth, pileWidth, pileScale, bandHeight,
    gridTemplateColumns: `${left}px minmax(0,1fr) ${right}px`,
    gridTemplateRows: `${top}px minmax(0,1fr) ${stackRow}px ${bottom}px ${railBelow}px`,
  };
}

const TOUCH_TARGET = 44;
const NAVIGATOR_HEIGHT = TOUCH_TARGET + 2 * 4;
const NO_INLINE_FAN: HandDemand = { count: 0, cardHeight: 0, reach: 0, organizer: false };
const CONTENT_ONLY = { pct: 0, pxCap: 0 };

/** Spend row 3 on touch chrome, never an extra side column. Allocate the
 * remaining frame once, then insert the row between field and hand. */
function resolveTouchLayout(input: GameLayoutInputs, navigatorHeight: number): LayoutPlan {
  const portrait = input.device === "tablet-portrait" || input.device === "phone-portrait";
  const indicator = input.stackWidth === COLLAPSED_PEEK_PX;
  // A header and one touchable slice at minimum; on taller screens allow
  // two more slices, but don't take more than a quarter for the sheet.
  const dockHeight = !input.stackWidth ? 0 : indicator ? STACK_MIN_DOCK_PX
    : Math.max(STACK_MIN_DOCK_PX, Math.min(Math.floor(input.height / 4), STACK_MIN_DOCK_PX + 2 * TOUCH_TARGET));
  // Ask the shared allocator for the header's own minimum in the right
  // track. A scaled-down rail can be narrower. If this would squeeze the
  // field below its 320px budget, use the sheet row instead.
  const dockMinimum = indicator ? COLLAPSED_PEEK_PX : STACK_MIN_PANEL_WIDTH_PX;
  const aboveRail = !portrait && input.compact && dockHeight > 0 && input.width >= 320 + dockMinimum;
  const rowHeight = navigatorHeight + (aboveRail ? 0 : dockHeight);
  const plan = resolveDesktopLayout({
    ...input, mobile: true, portrait, stackSide: "right", stackWidth: aboveRail ? dockMinimum : 0,
    height: Math.max(0, input.height - rowHeight),
  });
  const { battlefield, rail, hand } = plan;
  const rowY = hand.y;
  if (rowHeight) {
    hand.y += rowHeight;
    rail.y += rowHeight;
    plan.frameHeight += rowHeight;
    plan.frameScroll = plan.frameHeight > input.height;
    if (plan.sideDock) plan.railRunway += rowHeight;
    const railBelow = portrait ? rail.height : 0;
    plan.gridTemplateRows = `${battlefield.y}px minmax(0,1fr) ${rowHeight}px ${hand.height}px ${railBelow}px`;
  }
  if (navigatorHeight) {
    plan.seatNavigator = { x: 0, y: rowY, width: battlefield.width, height: navigatorHeight };
  }
  if (dockHeight) {
    // Short landscape: reuse the action runway instead of taking a row
    // from the field. A tall action list scrolls inside the remaining dock.
    if (aboveRail) {
      if (rail.y < dockHeight) {
        rail.y = dockHeight;
        rail.height = plan.frameHeight - dockHeight;
        plan.railScroll = true;
      }
      plan.railRunway = rail.y - dockHeight;
    }
    const width = aboveRail ? Math.max(rail.width, plan.stack.width) : battlefield.width;
    const x = aboveRail ? input.width - width : 0;
    const dock = {
      x: indicator && input.stackSide === "right" ? x + width - COLLAPSED_PEEK_PX : x,
      y: aboveRail ? 0 : rowY + navigatorHeight,
      width: indicator ? COLLAPSED_PEEK_PX : width,
      height: dockHeight,
    };
    plan.stack = dock;
    if (indicator) plan.stackIndicator = dock;
    else plan.sheetDock = dock;
  }
  return plan;
}

export function resolveTabletLayout(input: GameLayoutInputs): LayoutPlan {
  return resolveTouchLayout(input, input.tableSize === "multiplayer" ? NAVIGATOR_HEIGHT : 0);
}

export function resolvePhoneLayout(input: GameLayoutInputs): LayoutPlan {
  // Only one touch target of the resting cards peeks above the clip edge.
  // The drawer, not a full-height inline fan, owns expansion. Budget this
  // painted envelope (including departing cards) before allocating bands.
  const bar = input.barHeight ? input.barHeight + 6 : 0;
  const fanAnchor = bar + TOUCH_TARGET + handFanVerticalMetrics(input.compact).restingY;
  const fanReach = input.hand.cardHeight ? Math.max(0, fanAnchor + input.hand.reach + 4) : 0;
  const plan = resolveTouchLayout({
    ...input, hand: NO_INLINE_FAN, heldReach: Math.max(input.heldReach, fanReach, bar + TOUCH_TARGET + 8),
    bands: { top: input.bands.top, bottom: CONTENT_ONLY },
  }, 0);
  // The fixed ribbon expands in its drawer, not through the shared band
  // preference. Give ZoneSplitter no drag range in either orientation.
  plan.bandLimits.bottom.min = plan.bandLimits.bottom.max = plan.hand.height;
  plan.fanAnchor = fanAnchor;
  plan.fanReach = fanReach;
  plan.handDrawer = { x: 0, y: 0, width: input.width, height: input.height };
  return plan;
}

export function resolveGameLayout(input: GameLayoutInputs): LayoutPlan {
  switch (input.device) {
    case "desktop": return resolveDesktopLayout(input);
    case "tablet-portrait":
    case "tablet-landscape": return resolveTabletLayout(input);
    case "phone-portrait":
    case "phone-landscape": return resolvePhoneLayout(input);
  }
}
