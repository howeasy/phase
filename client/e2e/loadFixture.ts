import { expect, type Page } from "@playwright/test";

/**
 * Load a game-state fixture through the shipped Load Game State UI and real WASM, on the page as
 * it is. From inside a game, `leaveGame` first returns to the Main Menu through the Game menu.
 * Readiness beyond the first seat's board is the caller's to check.
 */
export async function loadFixture(page: Page, state: unknown, { leaveGame = false }: { leaveGame?: boolean } = {}) {
  if (leaveGame) {
    await page.getByRole("button", { name: "Game menu", exact: true }).click();
    await page.getByRole("button", { name: "Main Menu", exact: true }).click();
  }
  await page.getByRole("button", { name: "Load Game State", exact: true }).click();
  await page.getByRole("textbox").fill(JSON.stringify(state));
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByTestId("player-area-0")).toBeVisible();
}
