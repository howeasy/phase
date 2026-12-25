import { expect, test, type Page } from "@playwright/test";

import { bigMomentCards, bigMomentState } from "./bigMomentsState";
import { openSave } from "./phoneLayoutState";

const HAND_ID = 10;
const PAY_OR_AUTO = /^(?:Auto|Pay)$/;

async function dragFromHandToBoard(page: Page, objectId: number): Promise<void> {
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
async function payIfOffered(page: Page): Promise<void> {
  const pay = page.getByRole("button", { name: PAY_OR_AUTO }).first();
  if (await pay.waitFor({ state: "visible", timeout: 1_200 }).then(() => true, () => false)) await pay.click();
}

/** Resolve the stack until the cue's label is drawn. */
async function resolveUntilLabel(page: Page, moment: string) {
  const label = page.locator(`[data-moment-cue="${moment}"][data-form]`);
  const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
  await expect(async () => {
    if (await label.count() === 0) await resolve.click({ timeout: 500 }).catch(() => undefined);
    await expect(label).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return label;
}

/** Into the Night resolves into "Discard up to 2 cards"; zero is a legal answer ("any number"). */
function discardNoneButton(page: Page) {
  return page.getByRole("button", { name: "Discard (0/2)", exact: true });
}

/** Confirm the up-to discard with no cards chosen; the engine's preview enables it for an empty selection. */
async function confirmDiscardNone(page: Page): Promise<void> {
  const confirm = discardNoneButton(page);
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await expect(confirm).toBeEnabled({ timeout: 15_000 });
  await confirm.click();
  await expect(confirm).toHaveCount(0, { timeout: 15_000 });
}

test.describe("the big moments on a desktop board", () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });

  async function load(page: Page, scene: "initiative" | "blessing" | "night"): Promise<void> {
    await openSave(page, JSON.stringify(bigMomentState(scene)), "auto", { animationSpeedMultiplier: 2, spellPaymentMode: "auto" }, bigMomentCards);
    await expect(page.locator("[data-moment-cue]")).toHaveCount(0);
  }

  test("taking the initiative shows its label, then the label goes", async ({ page }) => {
    await load(page, "initiative");
    // Seat 0 resolves Seasoned Dungeoneer, then its enters trigger.
    const label = await resolveUntilLabel(page, "initiative");
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("gaining the city's blessing shows its label, then the label goes", async ({ page }) => {
    await load(page, "blessing");
    // Arch of Orazca is the tenth permanent; Ascend gives the city's blessing at once.
    await dragFromHandToBoard(page, HAND_ID);
    const label = page.locator('[data-moment-cue="cityBlessing"][data-form]');
    await expect(label).toBeVisible({ timeout: 15_000 });
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("nightfall shows its label and the night tint, then the label goes", async ({ page }) => {
    await load(page, "night");
    await expect(page.getByTestId("night-tint")).toHaveCount(0);
    await dragFromHandToBoard(page, HAND_ID);
    await payIfOffered(page);
    // Into the Night holds the night cue behind its "Discard up to 2 cards" prompt.
    const discardNone = discardNoneButton(page);
    const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
    await expect(async () => {
      if (await discardNone.count() === 0) await resolve.click({ timeout: 500 }).catch(() => undefined);
      await expect(discardNone).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await confirmDiscardNone(page);
    const label = page.locator('[data-moment-cue="night"][data-form]');
    await expect(label).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("night-tint")).toHaveCSS("opacity", "0.5");
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });

  test("nightfall under Preferences waits and plays once after they close", async ({ page }) => {
    await load(page, "night");
    await dragFromHandToBoard(page, HAND_ID);
    await payIfOffered(page);
    const resolve = page.getByRole("button", { name: "Resolve", exact: true }).filter({ visible: true }).first();
    await expect(resolve).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Game menu", exact: true }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).filter({ visible: true }).first().click();
    const panel = page.locator("[data-peek-yields]");
    await expect(panel).toBeVisible();
    // The panel covers the button, so the press is dispatched on it directly.
    await expect(async () => {
      if (await resolve.count() > 0) await resolve.dispatchEvent("click");
      await expect(resolve).toHaveCount(0, { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    const discardNone = discardNoneButton(page);
    await expect(discardNone).toBeVisible({ timeout: 15_000 });
    const label = page.locator('[data-moment-cue="night"][data-form]');
    await page.waitForTimeout(1_000);
    await expect(label).toHaveCount(0);

    // Answer the prompt with zero cards while Preferences are still open; the
    // panel covers it, so the press is dispatched directly. The cue stays held.
    await expect(discardNone).toBeEnabled({ timeout: 15_000 });
    await discardNone.dispatchEvent("click");
    await expect(discardNone).toHaveCount(0, { timeout: 15_000 });
    await expect(panel).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(label).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(label).toBeVisible({ timeout: 15_000 });
    await expect(label).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(1_500);
    await expect(label).toHaveCount(0);
  });
});
