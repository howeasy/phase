import {
  ARROW_BLOCKED_DASH,
  ARROW_BLOCKED_OPACITY,
  ARROW_CONCERNING_WIDTH,
  ARROW_DIMMED_OPACITY,
  ARROW_FLOW_DASH,
  ARROW_FLOW_OPACITY,
  ARROW_FLOW_WIDTH,
  ARROW_GLOW_FILTER,
  ARROW_HEAD_MARKER_HEIGHT,
  ARROW_HEAD_MARKER_WIDTH,
  ARROW_HEAD_PATH,
  ARROW_HEAD_REF_X,
  ARROW_HEAD_REF_Y,
  ARROW_QUIET_WIDTH,
  ARROW_TONE_COLORS,
  ARROW_UNDER_STROKE_EXTRA,
  ARROW_UNDER_STROKE_OPACITY,
  type ArrowTone,
} from "./arrowVisuals.ts";

export interface CombatArrowProps {
  /** Identity used by `useArrowGrowth` to tell a new arrow from a re-measured one. */
  arrowKey: string;
  d: string;
  tone: ArrowTone;
  markerId: string;
  /** Attacking you, blocking your creature, or the active stack entry. */
  concerning: boolean;
  blocked?: boolean;
  dimmed?: boolean;
  growing?: boolean;
  /** `vfxQuality === "minimal"`: no glow and no flow. */
  minimal: boolean;
  /** `prefers-reduced-motion`: no growth and no flow (the parent hides growth). */
  reducedMotion: boolean;
  /** Overrides the line opacity for arrows that are deliberately quiet. */
  lineOpacity?: number;
}

/** One curved arrow: dark under-stroke, coloured line, notched head, optional
 *  flowing dash. Draws the whole approved mock-up treatment so every layer
 *  shares one definition of weight, palette and dimming. */
export function CombatArrow({
  arrowKey,
  d,
  tone,
  markerId,
  concerning,
  blocked = false,
  dimmed = false,
  growing = false,
  minimal,
  reducedMotion,
  lineOpacity,
}: CombatArrowProps) {
  const color = ARROW_TONE_COLORS[tone];
  const width = concerning ? ARROW_CONCERNING_WIDTH : ARROW_QUIET_WIDTH;
  // Growth draws a full-length dash from the source; the arrow's own dash
  // (blocked attacks) returns once it has arrived.
  const dashArray = growing ? "1" : blocked ? ARROW_BLOCKED_DASH : undefined;
  const markerEnd = growing ? undefined : `url(#${markerId})`;
  const effectiveLineOpacity = lineOpacity ?? (blocked ? ARROW_BLOCKED_OPACITY : undefined);
  const showFlow = concerning && !minimal && !reducedMotion && !growing;

  return (
    <g data-arrow-key={arrowKey} opacity={dimmed ? ARROW_DIMMED_OPACITY : undefined}>
      {/* Growth is emphasis; the assignment must be readable before it starts. */}
      {growing && (
        <path
          data-arrow-assignment
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={width}
          strokeDasharray={blocked ? ARROW_BLOCKED_DASH : undefined}
          opacity={effectiveLineOpacity ?? .65}
          markerEnd={`url(#${markerId})`}
        />
      )}
      <path
        data-arrow-under
        data-arrow-grow={growing ? arrowKey : undefined}
        d={d}
        fill="none"
        stroke="#000"
        strokeWidth={width + ARROW_UNDER_STROKE_EXTRA}
        strokeLinecap="round"
        strokeDasharray={dashArray}
        pathLength={growing ? 1 : undefined}
        opacity={ARROW_UNDER_STROKE_OPACITY}
      />
      <path
        data-arrow-line
        data-arrow-grow={growing ? arrowKey : undefined}
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
        strokeDasharray={dashArray}
        pathLength={growing ? 1 : undefined}
        opacity={effectiveLineOpacity}
        style={concerning && !minimal ? { filter: ARROW_GLOW_FILTER(color) } : undefined}
        markerEnd={markerEnd}
      />
      {showFlow && (
        <path
          className="combat-arrow-flow"
          data-arrow-flow
          d={d}
          fill="none"
          stroke="#fff"
          strokeWidth={ARROW_FLOW_WIDTH}
          strokeLinecap="round"
          strokeDasharray={ARROW_FLOW_DASH}
          opacity={ARROW_FLOW_OPACITY}
        />
      )}
    </g>
  );
}

/** The notched arrow head, one marker per colour (and per quiet/full head). */
export function ArrowHeadMarker({
  id,
  color,
  opacity,
}: {
  id: string;
  color: string;
  opacity?: number;
}) {
  return (
    <marker
      id={id}
      markerWidth={ARROW_HEAD_MARKER_WIDTH}
      markerHeight={ARROW_HEAD_MARKER_HEIGHT}
      refX={ARROW_HEAD_REF_X}
      refY={ARROW_HEAD_REF_Y}
      orient="auto"
    >
      <path d={ARROW_HEAD_PATH} fill={color} opacity={opacity} />
    </marker>
  );
}
