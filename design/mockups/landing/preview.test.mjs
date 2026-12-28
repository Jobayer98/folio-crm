// Run from the repository root with node --test design/mockups/landing/preview.test.mjs.
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { chromium } = createRequire(new URL("../../../apps/api/package.json", import.meta.url))("playwright");
const url = new URL("index.html", import.meta.url);
const sizes = [[320, 680], [375, 812], [390, 844], [768, 1024], [1024, 768], [1440, 900]];
const concepts = ["paper", "network", "stack"];

test("Combined landing page", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => errors.push(request.url()));
  await page.goto(new URL("combined.html", url).href);
  await page.evaluate(() => document.fonts.ready);
  await t.test("Replay the flight and trigger both illustrations on scroll", async () => {
    await page.locator(".again").click();
    for (const name of concepts) {
      const scene = page.locator(".scene." + name);
      await scene.scrollIntoViewIfNeeded();
      await page.waitForFunction((selector) => document.querySelector(selector).getAnimations({ subtree: true }).length > 0,
        ".scene." + name, { timeout: 4000 });
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator(".again").waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.getAnimations().length);
  });
  await t.test("No overflow, responsive menu and keyboard access", async () => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => scrollTo(0, 0));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.equal(await page.locator(".scene:visible").count(), 3);
      const menu = page.locator(".menu");
      assert.equal(await menu.isVisible(), width < 768);
      if (await menu.isVisible()) {
        await menu.press("Enter");
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.hash), "#workflow");
        await page.keyboard.press("Escape");
        assert.ok(await menu.evaluate((element) => element === document.activeElement));
        await menu.click();
      }
      await page.locator("nav a").first().click();
      assert.equal(new URL(page.url()).hash, "#workflow");
      assert.equal(await menu.getAttribute("aria-expanded"), "false");
    }
  });
  await t.test("Each step changes the folder and each question opens by keyboard", async () => {
    const faces = new Set();
    for (const id of ["deal", "task", "won", "lead"]) {
      await page.locator('[aria-controls="' + id + '"]').press("Enter");
      assert.ok(await page.locator("#" + id).isVisible());
      assert.equal(await page.locator(".steps p:visible").count(), 1);
      faces.add(await page.locator("#seal").getAttribute("d"));
    }
    assert.equal(faces.size, 4);
    for (const summary of await page.locator("summary").all()) {
      await summary.press("Space");
      assert.ok(await summary.evaluate((element) => element.parentElement.open));
    }
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    assert.equal(await page.locator('a[href="../register.html"]').count(), 2);
    assert.equal(await page.locator('a[href="../sign-in.html"]').count(), 1);
    assert.deepEqual(errors, []);
  });
});

test("Folio landing studies", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => errors.push(request.url()));
  await page.goto(url.href);
  await page.evaluate(() => document.fonts.ready);
  const replay = page.locator("#replay");
  const choose = async (concept) => {
    const button = page.locator("[data-choice=" + concept + "]");
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((key) => document.documentElement.dataset.concept === key, concept);
    assert.equal(await button.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator(".scene:visible").count(), 1);
    assert.ok(await page.locator("." + concept).isVisible());
  };
  for (const [width, height] of sizes) {
    await t.test("Switch scenes at " + width + "px", async () => {
      await page.setViewportSize({ width, height });
      for (const concept of concepts) {
        await choose(concept);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        const heading = await page.locator("h1").boundingBox();
        const action = await page.locator("main .cta").boundingBox();
        assert.ok(heading.y + heading.height < action.y);
        assert.ok(action.y + action.height < height);
        assert.ok(await page.evaluate(() => document.getAnimations().length > 0));
      }
    });
  }
  await t.test("Replay, settle, then respect changes to reduced motion", async () => {
    for (const concept of concepts) {
      await choose(concept);
      await replay.click();
      const times = await page.evaluate(() => document.getAnimations().map((a) => a.effect.getComputedTiming().endTime));
      assert.ok(times.length && Math.max(...times) < 5000);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    }
    await replay.click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await replay.waitFor({ state: "hidden" });
    for (const concept of concepts) {
      await choose(concept);
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    }
  });
  await t.test("Keyboard dialogs and mockup destinations", async () => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const id of ["tour", "questions"]) {
      const opener = page.locator("[data-open=" + id + "]");
      await opener.focus();
      await page.keyboard.press("Enter");
      assert.ok(await page.locator("#" + id).isVisible());
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
      await page.keyboard.press("Escape");
      assert.ok(await opener.evaluate((element) => element === document.activeElement));
    }
    for (const selector of ["nav a:visible", "main .cta"]) {
      const destination = new URL(await page.locator(selector).getAttribute("href"), url);
      assert.equal(destination.pathname.split("/").pop(), selector === "main .cta" ? "register.html" : "sign-in.html");
      assert.ok(existsSync(destination));
    }
    assert.deepEqual(errors, []);
  });
});
