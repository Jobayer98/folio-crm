import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const animation = (locator) => locator.evaluate((node) => getComputedStyle(node).animationName);

/**
 * Runs `close` and returns the overlay's state read at the moment its `data-state` becomes "closed": whether it is
 * still mounted, its animation and pointer events, and the backdrop's pointer events. The exit animations last 150 to
 * 200 ms, so separate round trips after the close can miss them on a busy machine.
 */
async function closingState(locator, close) {
  await locator.evaluate((node) => {
    window.__closing = new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (node.getAttribute("data-state") !== "closed") return;
        observer.disconnect();
        const style = getComputedStyle(node);
        const backdrop = document.querySelector(".motion-backdrop");
        resolve({
          mounted: node.isConnected,
          animation: style.animationName,
          pointerEvents: style.pointerEvents,
          backdropPointerEvents: backdrop ? getComputedStyle(backdrop).pointerEvents : null,
        });
      });
      observer.observe(node, { attributes: true, attributeFilter: ["data-state"] });
    });
  });
  await close();
  return locator.page().evaluate(() => window.__closing);
}

// Overlay and sidebar motion with motion allowed: dialogs, the drawer and menus animate in, stay mounted in their
// closed state until the exit animation ends, take no clicks while leaving and return focus; rapid toggling settles in
// a consistent state; the sidebar width and labels transition and the collapsed links keep their names. With reduced
// motion nothing animates and overlays unmount at once.
test("overlay and sidebar motion in Chromium", async (t) => {
  const { user, workspace, cleanup } = await startStack(t, "folio_motion_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const owner = await user("Sam Lee");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }]);
  const base = `${web.origin}/w/${ws.id}`;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const open = async (options) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { page, errors };
  };

  const { page, errors } = await open({ reducedMotion: "no-preference" });
  const account = page.getByRole("button", { name: /^Account:/ });
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };

  await t.test("a menu animates in, stays mounted while it leaves, then unmounts and returns focus", async () => {
    await page.goto(base);
    await account.click();
    const menu = page.getByRole("menu");
    await menu.waitFor();
    assert.equal(await animation(menu), "motion-popover-in");
    await page.waitForTimeout(300); // settled frame for the screenshot only
    await snap("motion-user-menu-1440");
    const leaving = await closingState(menu, () => page.keyboard.press("Escape"));
    // The closing state is observable before the element leaves the DOM.
    assert.equal(leaving.mounted, true, "the closing menu is still mounted");
    assert.equal(leaving.animation, "motion-fade-out");
    assert.equal(leaving.pointerEvents, "none", "a leaving menu takes no clicks");
    await menu.waitFor({ state: "detached" });
    assert.equal(await hasFocus(account), true, "focus returns to the trigger");
  });

  await t.test("rapid open and close settles with the menu closed and no errors", async () => {
    // Raw pointer clicks, as a user makes them: an open modal menu makes the page inert, so the next click lands
    // outside the menu and dismisses it mid-animation.
    const box = await account.boundingBox();
    for (let i = 0; i < 7; i += 1) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    // Settled means fully open or fully gone, never left mounted in its closing state.
    await page.waitForFunction(() => {
      const menu = document.querySelector('[role="menu"]');
      return !menu || (menu.getAttribute("data-state") === "open" && menu.getAnimations().every((a) => a.playState !== "running"));
    });
    if (await page.getByRole("menu").count()) await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    // Keyboard toggling without waiting for either animation.
    for (let i = 0; i < 4; i += 1) {
      await account.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
    }
    await page.getByRole("menu").waitFor({ state: "detached" });
    await account.click();
    await page.getByRole("menu").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  });

  await t.test("a dialog and its backdrop animate in and out; focus returns to the opener", async () => {
    await page.goto(`${base}/companies`);
    const opener = page.getByRole("button", { name: "New company" }).first();
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "New company" });
    await dialog.waitFor();
    assert.equal(await animation(dialog), "motion-dialog-in");
    if (shots) {
      await page.waitForTimeout(300);
      await snap("motion-dialog-1440");
    }
    const backdrop = page.locator(".motion-backdrop");
    assert.equal(await animation(backdrop), "motion-fade-in");
    const leaving = await closingState(dialog, () => page.keyboard.press("Escape"));
    assert.equal(leaving.mounted, true, "the closing dialog is still mounted");
    assert.equal(leaving.backdropPointerEvents, "none", "a leaving backdrop takes no clicks");
    await dialog.waitFor({ state: "detached" });
    await backdrop.waitFor({ state: "detached" });
    assert.equal(await hasFocus(opener), true, "focus returns to the opener");
    // The backdrop still takes the click that dismisses the dialog while it is open (once open, as a person sees it).
    await opener.click();
    await dialog.waitFor();
    assert.equal(await settled(dialog), true, "the dialog finishes opening");
    await page.mouse.click(8, 450);
    await dialog.waitFor({ state: "detached" });
  });

  await t.test("the sidebar width and labels transition; collapsed links keep their accessible names", async () => {
    await page.goto(base);
    const grid = page.locator("aside").locator("..");
    // No width transition until the user toggles, so a remembered state is not replayed on load.
    assert.notEqual(await grid.evaluate((node) => getComputedStyle(node).transitionProperty), "grid-template-columns");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    const style = await grid.evaluate((node) => {
      const s = getComputedStyle(node);
      return { property: s.transitionProperty, duration: s.transitionDuration };
    });
    assert.deepEqual(style, { property: "grid-template-columns", duration: "0.25s" });
    await page.waitForFunction(() => document.querySelector("aside")?.getBoundingClientRect().width === 64);
    const companies = page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Companies" });
    await companies.hover();
    const tip = page.getByRole("tooltip", { name: "Companies" });
    await tip.waitFor();
    assert.equal(await animation(page.locator(".motion-tooltip")), "motion-fade-in", "the tooltip fades in");
    await page.mouse.move(700, 450);
    const label = companies.locator("span");
    await page.waitForFunction((node) => getComputedStyle(node).opacity === "0", await label.elementHandle());
    await snap("motion-sidebar-collapsed-1440");
    assert.ok((await companies.boundingBox()).width <= 48, "a hidden label never widens a collapsed item");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await page.waitForFunction(() => document.querySelector("aside")?.getBoundingClientRect().width === 240);
  });

  await t.test("the mobile drawer slides in and out and returns focus to the menu button", async () => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(base);
    const trigger = page.getByRole("button", { name: "Open navigation" });
    await trigger.click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await drawer.waitFor();
    assert.equal(await animation(drawer), "motion-drawer-in");
    if (shots) {
      await page.waitForTimeout(400);
      await snap("motion-drawer-375");
    }
    const leaving = await closingState(drawer, () => page.keyboard.press("Escape"));
    assert.equal(leaving.mounted, true, "the closing drawer is still mounted");
    await drawer.waitFor({ state: "detached" });
    assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await t.test("with reduced motion nothing animates and overlays unmount at once", async () => {
    const reduced = await open({ reducedMotion: "reduce" });
    await reduced.page.goto(base);
    await reduced.page.getByRole("button", { name: /^Account:/ }).click();
    const menu = reduced.page.getByRole("menu");
    await menu.waitFor();
    assert.equal(await animation(menu), "none");
    await reduced.page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached", timeout: 50 });
    await reduced.page.getByRole("button", { name: /(Collapse|Expand) sidebar/ }).click();
    const property = await reduced.page.locator("aside").locator("..").evaluate((node) => getComputedStyle(node).transitionProperty);
    assert.equal(property, "none", "the sidebar resizes without a transition");
    assert.deepEqual(reduced.errors, []);
  });

  assert.deepEqual(errors, []);
});
