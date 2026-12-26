// The UI steps that drive a staged board to its moment. Shared by the big-moments spec and the per-row moment spec.
import { expect, type Page } from "@playwright/test";

import { CELESTUS_ID, HAND_ID, type BoardScene } from "./bigMomentsState";
import type { MomentScene } from "./momentScenes";

const PAY_OR_AUTO = /^(?:Auto|Pay)$/;

export async function dragFromHandToBoard(page: Page, objectId: number): Promise<void> {
  const card = page.locator(`[data-hand-card][data-object-id="${objectId}"]`);
  await expect(card).toBeVisible({ timeout: 15_000 });
  const box = (await card.boundingBox())!;
  const viewport = page.viewportSize()!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(viewport.width / 2, viewport.height * 0.42, { steps: 12 });
  await page.mouse.up();
}

/** A manual-payment prompt, if one opens; an automatic payment has already put the spell on the stack. */
export async function payIfOffered(page: Page): Promise<void> {
  const pay = page.getByRole("button", { name: PAY_OR_AUTO }).first();
  if (await pay.waitFor({ state: "visible", timeout: 1_200 }).then(() => true, () => false)) await pay.click();
}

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

/** Into the Night resolves into "Discard up to 2 cards"; zero is a legal answer ("any number"). */
export function discardNoneButton(page: Page) {
  return page.getByRole("button", { name: "Discard (0/2)", exact: true });
}

/** Confirm the up-to discard with no cards chosen; the engine's preview enables it for an empty selection. */
export async function confirmDiscardNone(page: Page): Promise<void> {
  const confirm = discardNoneButton(page);
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await expect(confirm).toBeEnabled({ timeout: 15_000 });
  await confirm.click();
  await expect(confirm).toHaveCount(0, { timeout: 15_000 });
}

/** Seat 0 does what the board asks for, up to the press that makes the moment happen. */
export async function prepareScene(page: Page, scene: BoardScene, touch: boolean): Promise<void> {
  if (scene.play) {
    const drawer = page.getByRole("button", { name: /^View full hand/ }).filter({ visible: true }).first();
    if (touch && await drawer.isVisible()) {
      await drawer.tap();
      await page.locator(`[data-drawer-card="${HAND_ID}"]`).tap();
    } else {
      await dragFromHandToBoard(page, HAND_ID);
    }
    if (scene.target !== undefined) {
      // The plate can open or retarget the board preview. Commit the choice
      // through the targeting overlay's explicit confirmation.
      await page.locator("[data-board-choice-actions]").getByRole("button", { name: `Choose: ${scene.target}`, exact: true }).click();
    }
  }
  if (scene.celestus) {
    await page.locator(`[data-permanent-card="${CELESTUS_ID}"]`).first().click();
    await page.waitForTimeout(600);
    await page.locator("button:visible").filter({ hasText: /Otherwise, it becomes night/ }).first().click({ timeout: 10_000 });
  }
  await payIfOffered(page);
  await page.mouse.move(1, 1);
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
  if (scene.board.play === "into the night") await confirmDiscardNone(page);
}
