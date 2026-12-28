import assert from "node:assert/strict";
import { join } from "node:path";

export async function checkHomeLayout(page) {
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 812 : 900 });
    await page.getByRole("heading", { level: 1, name: "Sales, beautifully organized." }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    assert.equal(await page.locator("header .auth-logo").isVisible(), true);
    assert.equal(await page.locator("nav > details > summary").isVisible(), width < 768);
    const heading = await page.locator("h1").boundingBox();
    const action = page.getByRole("link", { name: "Get started" });
    const box = await action.boundingBox();
    assert.ok(box.y > heading.y + heading.height && box.height >= 44 && box.y + box.height <= page.viewportSize().height);
    assert.equal(await action.getAttribute("href"), "/register");
    assert.equal(await page.getByRole("link", { name: "Sign in" }).getAttribute("href"), "/login");
    assert.equal(await page.locator("main div > svg[aria-hidden=true]:visible").count(), 3);
    if (process.env.FOLIO_UI_CAPTURE_DIR) {
      await page.screenshot({ path: join(process.env.FOLIO_UI_CAPTURE_DIR, `entry-${width}.png`), fullPage: true });
    }
  }
}

// Capture public screens only, before entry of credentials or after the verification fragment is cleared.
export async function checkAuthLayout(page, route) {
  for (const width of [375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    const main = page.getByRole("main");
    await main.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // Sign in and registration show their illustrated panel from 900 px, with the logo above the form below that.
    // Every other screen is one centred card under the logo at every width.
    const card = route === "login" || route === "register";
    const panel = card && width >= 900;
    if (card) assert.equal(await page.locator(".auth-card-panel").isVisible(), panel, `${route} panel at ${width}`);
    assert.equal(await page.locator(".auth-logo").isVisible(), !panel, `${route} logo at ${width}`);
    // Form column at most 26rem (416 px); page heading 28 to 32 px.
    assert.ok((await page.locator(".auth-content").boundingBox()).width <= 416.5, `${route} form width at ${width}`);
    const heading = await page.locator("h1").evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    assert.ok(heading >= 28 && heading <= 32, `${route} heading ${heading}px at ${width}`);
    if (route === "login" || route === "register") {
      const email = page.getByLabel("Work email", { exact: true });
      await email.waitFor();
      assert.equal((await email.boundingBox()).height, 46);
      assert.equal((await page.locator("button[type=submit]").boundingBox()).height, 48);
    }
    if (process.env.FOLIO_UI_CAPTURE_DIR) {
      await page.screenshot({ path: join(process.env.FOLIO_UI_CAPTURE_DIR, `${route}-${width}.png`), fullPage: true });
    }
  }
}
