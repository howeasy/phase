import type { Page } from "@playwright/test";

/** Every designation picture is the same 1x1 bitmap: the client needs it decoded, not its art. */
const DESIGNATION_ART_BITMAP = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Fulfil every designation CDN picture with a tiny decodable bitmap. */
export async function routeDesignationArt(page: Page): Promise<void> {
  await page.route("https://cards.scryfall.io/**", (route) => route.fulfill({ contentType: "image/png", body: DESIGNATION_ART_BITMAP }));
}
