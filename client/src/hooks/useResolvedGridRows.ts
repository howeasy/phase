import {
  usePreferencesStore,
  type GridBands,
} from "../stores/preferencesStore.ts";

/** The battlefield takes the remainder; a split opponent header lives inside
 * each seat rather than in the global top track. */
export function resolveGridRows(bands: GridBands, split = false): string {
  const top = split ? "0px" : `minmax(min-content,${bands.top}%)`;
  return `${top} minmax(0,1fr) minmax(0,${bands.bottom}%)`;
}

/** Read the persisted shares, not a pixel height from the monitor on which
 * the user last dragged the splitter. */
export function useResolvedGridRows(): string {
  const bands = usePreferencesStore((s) => s.flexLayout.gridBands);
  return resolveGridRows(bands);
}

export function useResolvedSplitGridRows(): string {
  const bands = usePreferencesStore((s) => s.flexLayout.gridBands);
  return resolveGridRows(bands, true);
}
