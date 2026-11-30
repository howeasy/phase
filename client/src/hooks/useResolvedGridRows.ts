import { useIsCompactHeight } from "./useIsCompactHeight.ts";
import {
  usePreferencesStore,
  type CappedTrack,
  type GridBands,
} from "../stores/preferencesStore.ts";

/** The stock layout's rows, used for any saved track that cannot be read. */
const DEFAULT_BANDS: GridBands = { top: { pct: 12, pxCap: 100 }, bottom: { pct: 18, pxCap: 150 } };

/** Render one grid band as a CSS track. Desktop caps the band at
 *  `min(pct%, pxCap × screenScale())`: stored caps are reference-viewport
 *  pixels. CSS scaling follows live resize without rewriting saved layouts.
 *  Compact-height mode drops the px cap, matching the prior compact layout. */
function band(saved: CappedTrack, fallback: CappedTrack, isCompactHeight: boolean): string {
  // Invalid saved tracks must not invalidate the entire grid template.
  const track = Number.isFinite(saved?.pct) && saved.pct >= 0 && saved.pct <= 100
    && Number.isFinite(saved?.pxCap) && saved.pxCap >= 0 ? saved : fallback;
  return isCompactHeight
    ? `minmax(0,${track.pct}%)`
    : `minmax(0,min(${track.pct}%,calc(${track.pxCap}px * var(--screen-scale, 1))))`;
}

/** Pure resolver: {@link GridBands} → a CSS `grid-template-rows` value. The
 *  middle (battlefield) row is always `1fr` and absorbs the remainder, so only
 *  the top/bottom bands are configurable. Exported so the reference-viewport
 *  equivalence (screen-scale 1) can be asserted directly in tests. */
export function resolveGridRows(bands: GridBands, isCompactHeight: boolean): string {
  return `${band(bands?.top, DEFAULT_BANDS.top, isCompactHeight)} 1fr ${band(bands?.bottom, DEFAULT_BANDS.bottom, isCompactHeight)}`;
}

export function resolveSplitGridRows(bands: GridBands, isCompactHeight: boolean): string {
  return `0px 1fr ${band(bands?.bottom, DEFAULT_BANDS.bottom, isCompactHeight)}`;
}

/** Hook form: reads the persisted bands and the live compact-height media query,
 *  returning the `grid-template-rows` string for the board grid. Mirrors the
 *  `useResolvedCommandZoneDisplay` resolve-at-use-site precedent. The default
 *  layout resolves to the prior hardcoded caps at the reference viewport and
 *  grows them with `--screen-scale` above it. */
export function useResolvedGridRows(): string {
  const bands = usePreferencesStore((s) => s.flexLayout.gridBands);
  const isCompactHeight = useIsCompactHeight();
  return resolveGridRows(bands, isCompactHeight);
}

export function useResolvedSplitGridRows(): string {
  const bands = usePreferencesStore((s) => s.flexLayout.gridBands);
  const isCompactHeight = useIsCompactHeight();
  return resolveSplitGridRows(bands, isCompactHeight);
}
