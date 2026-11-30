/// <reference lib="dom" />

import { expect, test } from "@playwright/test";

test("the desktop hand yields the painted priority column width through a live resize", async ({ page }) => {
  // The board shell and priority control mount before a network match starts.
  // Keep the room local to the test; no engine action is needed to resize it.
  await page.routeWebSocket(/.*/, () => {});
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/game/chrome-scale?mode=join&code=CHROME");
  const hand = page.locator('[data-flex-zone="playerHandRow"]');
  const priority = page.getByTestId("action-rail-column").getByTestId("priority-control");
  for (const [width, height, expected] of [
    [1920, 1000, 300], [2560, 1400, 389], [3840, 2080, 578], [1920, 1000, 300],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Math.round(await priority.evaluate(el => el.getBoundingClientRect().width))).toBe(expected);
    await expect.poll(async () => Math.round(await hand.evaluate(el => parseFloat(getComputedStyle(el).paddingRight)))).toBe(expected + 16);
  }
  // Save through a real preference control, so this exercises the current
  // persisted layout schema without duplicating the game's default bands.
  await priority.getByRole("group").getByRole("button").first().dispatchEvent("click");
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("phase-preferences")!);
    saved.state.flexLayout.scales = { ...saved.state.flexLayout.scales, actionRail: 1.5 };
    localStorage.setItem("phase-preferences", JSON.stringify(saved));
  });
  await page.reload();
  await page.setViewportSize({ width: 3840, height: 2080 });
  await expect.poll(async () => Math.round(await priority.evaluate(el => el.getBoundingClientRect().width))).toBe(867);
  await expect.poll(async () => Math.round(await hand.evaluate(el => parseFloat(getComputedStyle(el).paddingRight)))).toBe(883);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(hand).toHaveCSS("padding-right", "0px");
  await expect(page.getByTestId("action-rail-column")).toHaveCount(0);
});
