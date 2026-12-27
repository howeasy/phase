// The UI steps that drive a staged board to its moment. Shared by the big-moments spec and the per-row moment spec.
import { expect, type Page } from "@playwright/test";

import type { MomentScene } from "./momentScenes";

/** Resolve the stack until the cue's label is drawn. */
export async function resolveUntilLabel(page: Page, moment: string) {
  const label = page.locator(`[data-moment-cue="${moment}"][data-form]`);
  const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
  await expect(async () => {
    if (await label.count() === 0) await resolve.click({ timeout: 500 }).catch(() => undefined);
    await expect(label).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return label;
}

/** Clicks the visible Resolve button in the action column; false when there is none. */
async function clickResolve(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-testid=action-column] button"))
      .find((node) => node.getBoundingClientRect().width > 0 && /^Resolve$/.test((node.textContent ?? "").trim()));
    if (!button || button.disabled) return false;
    button.click();
    return true;
  });
}

/** Drive the known stack steps once so a delayed cue cannot trigger another Resolve press. */
export async function resolveMomentScene(page: Page, scene: MomentScene): Promise<void> {
  const resolve = (step: string) => expect.poll(() => clickResolve(page), { message: step, timeout: 15_000 }).toBe(true);
  await resolve("Resolve the scene's spell or ability");
  if (scene.followUp) {
    await expect(page.getByTestId("stack-panel").getByRole("group", { name: scene.followUp })).toBeVisible();
    await resolve("Resolve the trigger that creates the moment");
  }
}
