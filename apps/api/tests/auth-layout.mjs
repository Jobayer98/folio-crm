import assert from "node:assert/strict";
import { join } from "node:path";

// Capture public screens only, before entry of credentials or after the verification fragment is cleared.
export async function checkAuthLayout(page, route) {
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    const main = page.getByRole("main");
    await main.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (route === "login" || route === "register") {
      const email = page.getByLabel("Email", { exact: true });
      await email.waitFor();
      assert.equal((await email.boundingBox()).height, 44);
      assert.equal((await page.locator("button[type=submit]").boundingBox()).height, 44);
    }
    if (process.env.FOLIO_UI_CAPTURE_DIR) {
      await page.screenshot({ path: join(process.env.FOLIO_UI_CAPTURE_DIR, `${route}-${width}.png`), fullPage: true });
    }
  }
}
