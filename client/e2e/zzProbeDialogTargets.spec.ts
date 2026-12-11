/// <reference lib="dom" />
// ONE-OFF PROBE, never committed to a PR: records the painted size and the VISIBLE size
// (by hit-testing) of the shared dialog's close button, peek tab and restore tab on a
// coarse tablet and on a mouse desktop, the controls those boxes overlap, and saves
// frames. It fails on purpose so the lane keeps its output and prints the numbers.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const checkpoint = readFileSync(new URL("./auraCopyChoiceControl.state.json", import.meta.url), "utf8");
const database: unknown = JSON.parse(readFileSync(new URL("./auraCopyChoiceControl.cards.json", import.meta.url), "utf8"));

const CASES = [
  { width: 744, height: 1133, touch: true },
  { width: 760, height: 1133, touch: true },
  { width: 820, height: 1180, touch: true },
  { width: 1366, height: 1024, touch: true },
  { width: 1920, height: 1080, touch: false },
];

for (const { width, height, touch } of CASES) {
  test.describe(`probe ${width}x${height} touch=${touch}`, () => {
    test.use({ hasTouch: touch });
    test(`dialog control sizes ${width}x${height} touch=${touch}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.route("**/card-data.json", (route) => route.fulfill({ json: database }));
      await page.route("**/scryfall-data.json", (route) => route.fulfill({ json: {} }));
      await page.route("**/scryfall-sets.json", (route) => route.fulfill({ json: {} }));
      await page.addInitScript(() => {
        localStorage.setItem("phase-preferences", JSON.stringify({
          version: 41,
          state: {
            language: "en", nativeEngineEnabled: false, animationSpeedMultiplier: 0,
            masterVolume: 0, sfxVolume: 0, musicVolume: 0,
            priorityPassingMode: "Standard", cardPreviewMode: "side", boardBackground: "none",
          },
        }));
      });
      await page.goto("/");
      await page.getByRole("button", { name: "Load Game State", exact: true }).click();
      await page.getByRole("textbox").fill(checkpoint);
      await page.getByRole("button", { name: "Load", exact: true }).click();
      await expect(page.getByText("Choose a permanent to copy", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(touch);

      const measure = (label: string) => page.evaluate((name) => {
        const box = (r: DOMRect) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 });
        const target = document.querySelector(`[aria-label="${name}"]`);
        if (!target) return { name, found: false };
        const t = target.getBoundingClientRect();
        // Visible extent: hit-test a grid over the box; a point counts when the target
        // (or something inside it) is what the pointer would reach there.
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (let x = Math.floor(t.left); x < Math.ceil(t.right); x += 1) {
          for (let y = Math.floor(t.top); y < Math.ceil(t.bottom); y += 4) {
            const hit = document.elementFromPoint(x + 0.5, y + 0.5);
            if (hit && (hit === target || target.contains(hit))) {
              minX = Math.min(minX, x); maxX = Math.max(maxX, x + 1);
              minY = Math.min(minY, y); maxY = Math.max(maxY, y + 1);
            }
          }
        }
        const visible = Number.isFinite(minX) ? { vx: minX, vw: maxX - minX, vy: minY, vh: maxY - minY } : { vw: 0, vh: 0 };
        const overlaps = Array.from(document.querySelectorAll("button, [role=button], a, input, [role=slider]"))
          .filter((el) => el !== target && !target.contains(el) && !el.contains(target))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
          })
          .map((el) => ({ label: el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? el.tagName, ...box(el.getBoundingClientRect()) }));
        return { name, found: true, ...box(t), ...visible, overlaps };
      }, label);

      const shot = async (name: string) => {
        await page.screenshot({ path: testInfo.outputPath(`${width}x${height}-${name}.png`) });
      };

      // Hit map + crop around a control: what a pointer reaches on a grid around its box
      // (the closest interactive element, or "-"), and a pixel crop with animations frozen.
      const PAD = 24;
      const snap = async (name: string, key: string) => {
        const info = await page.evaluate(({ name: n, pad }) => {
          const target = document.querySelector(`[aria-label="${n}"]`);
          if (!target) return null;
          const t = target.getBoundingClientRect();
          const x0 = Math.floor(t.left) - pad, y0 = Math.floor(t.top) - pad;
          const w = Math.ceil(t.width) + 2 * pad, h = Math.ceil(t.height) + 2 * pad;
          const labels: string[] = ["-"];
          const rows: number[][] = [];
          for (let y = 0; y < h; y += 1) {
            const row: number[] = [];
            for (let x = 0; x < w; x += 1) {
              const hit = document.elementFromPoint(x0 + x + 0.5, y0 + y + 0.5);
              const ctl = hit?.closest("button, [role=button], a, input, select, textarea, [role=slider], [role=dialog], [data-peek-restore]");
              let label = "-";
              if (ctl) label = (ctl === target || target.contains(ctl)) ? "TARGET" : `${ctl.tagName.toLowerCase()}:${ctl.getAttribute("aria-label") ?? ctl.getAttribute("role") ?? ctl.textContent?.trim().slice(0, 24) ?? ""}`;
              let i = labels.indexOf(label);
              if (i < 0) { labels.push(label); i = labels.length - 1; }
              row.push(i);
            }
            rows.push(row);
          }
          return { x0, y0, w, h, labels, rows };
        }, { name, pad: PAD });
        if (!info) return;
        writeFileSync(testInfo.outputPath(`${width}x${height}-${key}-hitmap.json`), JSON.stringify(info));
        const clip = { x: Math.max(info.x0, 0), y: Math.max(info.y0, 0), width: Math.min(info.w, width - Math.max(info.x0, 0)), height: Math.min(info.h, height - Math.max(info.y0, 0)) };
        await page.screenshot({ path: testInfo.outputPath(`${width}x${height}-${key}-crop.png`), clip, animations: "disabled" });
      };

      const out: unknown[] = [];
      await page.getByRole("button", { name: "1 enchantment on this player", exact: true }).click();
      await expect(page.getByRole("dialog", { name: "You", exact: true })).toBeVisible();
      await page.waitForTimeout(400);
      out.push(await measure("Close"));
      out.push(await measure("Move dialog out of the way"));
      await snap("Close", "close");
      await snap("Move dialog out of the way", "peek");
      await shot("1-dialog-open");
      const peek = page.getByLabel("Move dialog out of the way");
      if (await peek.count()) {
        await peek.click();
        await page.waitForTimeout(500);
        out.push(await measure("Restore dialog"));
        await snap("Restore dialog", "restore");
        await shot("2-dialog-peeked");
      }
      const line = `PROBE ${JSON.stringify({ viewport: `${width}x${height}`, touch, out })}`;
      console.log(line);
      test.info().annotations.push({ type: "probe", description: line });
      expect(line, "probe result").toBe("PROBE-ALWAYS-FAILS-TO-SHOW-VALUE");
    });
  });
}
