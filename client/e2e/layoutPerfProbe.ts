/// <reference lib="dom" />
import type { Page } from "@playwright/test";

type Summary = { frames: number[]; paint: number[]; counters: Record<string, number> };
interface PerfWindow extends Window {
  layoutPerfCounters: Record<string, number>;
  layoutPerfProbe: { begin(): void; finish(): Promise<Summary> };
  __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown;
}

export async function installLayoutPerfProbe(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as PerfWindow;
    w.layoutPerfCounters = {};
    let sample: Summary | null = null;
    let previous: number | undefined;
    let paintPending = false;
    let totalCommits = 0;
    const increment = (key: string) => { w.layoutPerfCounters[key] = (w.layoutPerfCounters[key] ?? 0) + 1; };
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, inject: () => 1,
      onCommitFiberRoot: () => { totalCommits++; increment("commits"); },
    };
    const frame = (time: number) => {
      if (sample && previous !== undefined) sample.frames.push(time - previous);
      previous = sample ? time : undefined;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const input = (event: PointerEvent) => {
      if (!sample) return;
      increment(event.type === "pointermove" ? "move" : event.type);
      if (paintPending) return;
      const current = sample;
      paintPending = true;
      // Double rAF is a paint-opportunity proxy, not a compositor timestamp.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        current.paint.push(performance.now() - event.timeStamp);
        paintPending = false;
      }));
    };
    for (const type of ["pointermove", "pointerdown", "pointerup"] as const) {
      window.addEventListener(type, input, { capture: true, passive: true });
    }
    // Comparable observation on a stock baseline; optional build taps also
    // count exact fit/clone/schedule calls under VITE_LAYOUT_PERF=1.
    const held = new MutationObserver((records) => {
      if (!sample) return;
      for (const record of records) if (record.oldValue === null) increment("seat:held");
    });
    held.observe(document, { attributes: true, attributeOldValue: true, attributeFilter: ["data-seat-held"], subtree: true });
    w.layoutPerfProbe = {
      begin() {
        if (!totalCommits) throw new Error("React commit probe did not attach");
        w.layoutPerfCounters = {};
        sample = { frames: [], paint: [], counters: w.layoutPerfCounters };
        previous = undefined;
      },
      async finish() {
        const finished = sample;
        if (!finished) throw new Error("No active sample");
        for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
        sample = null;
        return finished;
      },
    };
  });
}

export async function sampleLayoutPerf(page: Page, variant: string, label: string, action: () => Promise<unknown>) {
  await page.evaluate(() => (window as unknown as PerfWindow).layoutPerfProbe.begin());
  await action();
  const { frames, paint, counters } = await page.evaluate(() => (window as unknown as PerfWindow).layoutPerfProbe.finish());
  const stats = (values: number[]) => {
    values.sort((a, b) => a - b);
    if (!values.length) return null;
    const quantile = (q: number) => values[Math.ceil(values.length * q) - 1];
    return [values.reduce((sum, ms) => sum + ms, 0) / values.length,
      quantile(0.5), quantile(0.95), quantile(0.99), values.at(-1)!].map((ms) => Number(ms.toFixed(2)));
  };
  console.log(`${variant} ${label} ${frames.length} frames, avg/p50/p95/p99/max ${JSON.stringify(stats(frames))} ${JSON.stringify(counters)} input-to-next-paint-proxy ${JSON.stringify(stats(paint))}`);
  return { frames, paint, counters };
}
