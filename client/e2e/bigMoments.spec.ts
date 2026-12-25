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
    const label = await resolveUntilLabel(page, "night");
    await expect(page.getByTestId("night-tint")).toHaveCSS("opacity", "0.5");
    await expect(label).toHaveCount(0, { timeout: 15_000 });
  });
});
