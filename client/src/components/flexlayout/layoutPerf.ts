type Counter = `seat:${"fit" | "clone" | "schedule"}` | "resolver" | `widget:${string}`;

/** Identical counter taps can be built into the pinned baseline without enabling resize. */
export function countLayoutPerf(counter: Counter) {
  if (import.meta.env.VITE_LAYOUT_PERF !== "1") return;
  const counters = (window as Window & { layoutPerfCounters?: Record<string, number> }).layoutPerfCounters;
  if (counters) counters[counter] = (counters[counter] ?? 0) + 1;
}
