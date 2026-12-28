// The UI steps that drive a staged board to its moment. Shared by the big-moments spec and the per-row moment spec.
import { expect, type Page } from "@playwright/test";

import type { MomentScene } from "./momentScenes";
import { waitForPassReady } from "./passReady";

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

/** Drive the known stack steps once so a delayed cue cannot trigger another Resolve press. */
export async function resolveMomentScene(page: Page, scene: MomentScene): Promise<void> {
  // The previous offer can remain visible with aria-disabled during a transition.
  // Wait for the live button and use the same pointer sequence as the player.
  const resolve = async (step: string) => {
    const button = page.getByTestId("action-column").getByRole("button", { name: "Resolve", exact: true });
    await expect(button, step).toBeEnabled({ timeout: 15_000 });
    await waitForPassReady([button]);
    await button.click();
  };
  await resolve("Resolve the scene's spell or ability");
  if (scene.followUp) {
    await expect(page.getByTestId("stack-panel").getByRole("group", { name: scene.followUp })).toBeVisible();
    await resolve("Resolve the trigger that creates the moment");
  }
}
