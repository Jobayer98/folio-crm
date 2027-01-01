import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// App shell: grouped, permission-aware navigation; a collapsed rail with no space left by group headings, tooltips
// on hover and keyboard focus, and the collapse preference remembered across reloads without replaying the motion;
// the workspace switcher with roles, the current workspace marked, a scrolling list that keeps "Create workspace"
// reachable, long names contained, the owner cap reflected, a load failure with retry, and keyboard use; breadcrumbs
// that follow the route; and a user menu with only implemented actions that fits a 320 px screen.
test("app shell navigation and workspace switcher in Chromium", async (t) => {
  const { user, workspace, cleanup } = await startStack(t, "folio_shell_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const sam = await user("Sam Lee");
  const long = `Harbor ${"and Pine Outfitters ".repeat(9)}Limited`.slice(0, 200);
  const home = await workspace("Northwind Studio", [{ user: sam, role: "OWNER" }]);
  await workspace(long, [{ user: sam, role: "REP" }]);
  await workspace("Acme Retail", [{ user: sam, role: "MANAGER" }]);
  const base = `${web.origin}/w/${home.id}`;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: sam.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };
  const nav = page.getByRole("navigation", { name: "Workspace" });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  /** Vertical distance between consecutive navigation links. */
  const steps = () =>
    nav.getByRole("link").evaluateAll((links) =>
      links.slice(1).map((link, i) => Math.round(link.getBoundingClientRect().top - links[i].getBoundingClientRect().top)),
    );

  await t.test("navigation is grouped under Workspace, Customers, Sales and Administration", async () => {
    await page.goto(`${base}/contacts`);
    await nav.getByRole("link", { name: "Settings" }).waitFor();
    for (const [group, links] of [
      ["Workspace", ["Home", "Inbox", "Calendar", "Dashboard", "My tasks"]],
      ["Customers", ["Companies", "Contacts", "Tickets"]],
      ["Sales", ["Leads", "Deals", "Products", "Targets", "Reports"]],
      ["Administration", ["Settings"]],
    ]) {
      const list = nav.getByRole("list", { name: group });
      assert.deepEqual(await list.getByRole("link").allTextContents(), links, group);
    }
    assert.equal(await nav.getByRole("link", { name: "Contacts" }).getAttribute("aria-current"), "page");
    await page.goto(`${base}/settings/members`);
    await nav.getByRole("link", { name: "Settings" }).waitFor();
    assert.equal(await nav.getByRole("link", { name: "Settings" }).getAttribute("aria-current"), "page", "nested route highlights its section");
    await snap("shell-groups-1440");
  });

  await t.test("collapsed, headings leave no space: every icon is the same distance apart", async () => {
    await page.goto(base);
    await nav.getByRole("link", { name: "Settings" }).waitFor();
    const expanded = await steps();
    assert.ok(Math.max(...expanded) > Math.min(...expanded), "expanded, headings separate the groups");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await page.waitForFunction(() => document.querySelector("aside")?.getBoundingClientRect().width === 64);
    const collapsed = await steps();
    assert.deepEqual(new Set(collapsed).size, 1, `even spacing, got ${collapsed}`);
    assert.equal(collapsed[0], 34, "32 px items with a 2 px gap");
    assert.equal(await nav.getByRole("list", { name: "Customers" }).getByRole("link", { name: "Companies" }).count(), 1, "groups keep their names");
    await snap("shell-collapsed-1440");
  });

  await t.test("collapsed items show a tooltip on keyboard focus and on hover", async () => {
    await nav.getByRole("link", { name: "Leads" }).focus();
    const tip = page.getByRole("tooltip", { name: "Leads" });
    await tip.waitFor();
    await page.keyboard.press("Escape");
    await tip.waitFor({ state: "detached" });
    await nav.getByRole("link", { name: "Deals" }).hover();
    await page.getByRole("tooltip", { name: "Deals" }).waitFor();
    await snap("shell-tooltip-1440");
    await page.mouse.move(700, 450);
  });

  await t.test("the collapsed state is remembered after a reload and not replayed as motion", async () => {
    await page.reload();
    await nav.getByRole("link", { name: "Home" }).waitFor();
    assert.equal(await page.locator("aside").evaluate((node) => node.getBoundingClientRect().width), 64);
    const property = await page.locator("aside").locator("..").evaluate((node) => getComputedStyle(node).transitionProperty);
    assert.notEqual(property, "grid-template-columns", "no width transition before the user toggles");
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await page.reload();
    await nav.getByRole("link", { name: "Home" }).waitFor();
    assert.equal(await page.locator("aside").evaluate((node) => node.getBoundingClientRect().width), 240);
    // Tooltips stay off while expanded: the label is already visible.
    await nav.getByRole("link", { name: "Leads" }).focus();
    await page.waitForTimeout(500);
    assert.equal(await page.getByRole("tooltip").count(), 0);
  });

  await t.test("a group with no permitted item is hidden", async () => {
    await page.route(`**/api/v1/workspaces/${home.id}/me`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      const denied = new Set(["companies.read", "contacts.read", "tickets.read", "workspace.settings.read"]);
      body.data.permissions = body.data.permissions.filter((p) => !denied.has(p));
      await route.fulfill({ response, json: body });
    });
    await page.goto(base);
    await nav.getByRole("link", { name: "Leads" }).waitFor();
    assert.equal(await nav.getByRole("list", { name: "Customers" }).count(), 0);
    assert.equal(await nav.getByRole("list", { name: "Administration" }).count(), 0);
    assert.deepEqual(await nav.getByRole("link").allTextContents(), ["Home", "Inbox", "Calendar", "Dashboard", "My tasks", "Leads", "Deals", "Targets", "Reports"]);
    await page.unroute(`**/api/v1/workspaces/${home.id}/me`);
  });

  const switcher = page.getByRole("button", { name: /Switch workspace/ });
  const account = page.getByRole("button", { name: /^Account:/ });
  const menu = page.getByRole("menu");

  await t.test("the switcher lists each workspace with its role and marks the current one", async () => {
    await page.goto(base);
    await switcher.click();
    await menu.waitFor();
    assert.ok(await menu.getByText("Your workspaces").isVisible());
    const current = menu.getByRole("menuitem", { name: /Northwind Studio/ });
    assert.match(await current.textContent(), /Owner/);
    assert.match(await current.textContent(), /\(current\)/);
    assert.match(await menu.getByRole("menuitem", { name: /Acme Retail/ }).textContent(), /Manager/);
    assert.match(await menu.getByRole("menuitem", { name: /Harbor/ }).textContent(), /Rep/);
    const box = await menu.boundingBox();
    assert.ok(box.x + box.width <= 1440, "the menu stays inside the viewport");
    await snap("switcher-1440");
  });

  await t.test("a long name stays inside the menu and the trigger", async () => {
    const item = menu.getByRole("menuitem", { name: /Harbor/ });
    const [itemBox, menuBox] = [await item.boundingBox(), await menu.boundingBox()];
    assert.ok(itemBox.x + itemBox.width <= menuBox.x + menuBox.width + 0.5);
    assert.ok(itemBox.height <= 72, "the name is clamped to two lines");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.equal(await switcher.evaluate((node) => node === document.activeElement), true, "focus returns to the switcher");
    assert.equal(await overflow(), 0);
  });

  await t.test("keyboard: opens on the current workspace, arrows move, Enter switches", async () => {
    // Waits for focus to arrive rather than reading it once: Radix moves it in response to each key.
    const focusOn = (text) =>
      page.waitForFunction((t) => document.activeElement?.getAttribute("role") === "menuitem" && document.activeElement.textContent.includes(t), text, {
        timeout: 2000,
      });
    await switcher.focus();
    await page.keyboard.press("Enter");
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-current") === "true");
    await page.keyboard.press("ArrowDown");
    await focusOn("Create workspace");
    await page.keyboard.press("ArrowUp");
    await focusOn("Northwind Studio");
    await page.keyboard.press("ArrowUp");
    await focusOn("Harbor");
    await page.keyboard.press("ArrowUp");
    await focusOn("Acme Retail");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Current workspace: Acme Retail. Switch workspace" }).waitFor();
    await page.goto(base);
    await switcher.waitFor();
  });

  await t.test("opened while the list is still loading, the menu moves to the current workspace when it arrives", async () => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/workspaces", async (route) => {
      if (route.request().method() === "GET") await held;
      await route.continue();
    });
    await page.goto(base);
    await page.getByRole("button", { name: "Loading workspaces. Switch workspace" }).click();
    await menu.getByRole("status").filter({ hasText: "Loading workspaces" }).waitFor({ state: "attached" });
    // Let the menu finish opening before the list arrives, as on a slow connection.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));
    release();
    await menu.getByRole("menuitem", { name: /Northwind Studio/ }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-current") === "true", null, { timeout: 2000 });
    await page.unroute("**/api/v1/workspaces");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  });

  await t.test("many workspaces scroll inside the menu; Create workspace stays reachable", async () => {
    for (let i = 1; i <= 12; i += 1) await workspace(`Branch ${String(i).padStart(2, "0")}`, [{ user: sam, role: "OWNER" }]);
    await page.setViewportSize({ width: 1440, height: 700 });
    await page.goto(base);
    await switcher.click();
    await menu.getByRole("menuitem", { name: /Branch 12/ }).waitFor({ state: "attached" });
    const region = menu.locator(".overflow-y-auto");
    assert.ok(await region.evaluate((node) => node.scrollHeight > node.clientHeight), "the list scrolls");
    const currentItem = menu.getByRole("menuitem", { name: /Northwind Studio/ });
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-current") === "true"); // opens on the current workspace
    assert.ok(await currentItem.isVisible(), "scrolled into view");
    const create = menu.getByRole("menuitem", { name: /Create workspace/ });
    assert.ok(await create.isVisible(), "Create workspace stays visible");
    // 13 owned workspaces: the cap of 10 is reached, so creating is offered with its reason, disabled.
    assert.equal(await create.getAttribute("aria-disabled"), "true");
    assert.match(await create.textContent(), /maximum of 10 workspaces/);
    await snap("switcher-many-1440x700");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await t.test("a failed workspace list shows the failure with a reference and recovers on retry", async () => {
    await page.route("**/api/v1/workspaces", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "test", requestId: "req-switcher" } }),
          })
        : route.continue(),
    );
    await page.goto(base);
    await switcher.click();
    const alert = menu.getByRole("alert");
    await alert.waitFor();
    assert.match(await alert.textContent(), /Could not load your workspaces\.[\s\S]*Reference: req-switcher/);
    await page.unroute("**/api/v1/workspaces");
    await menu.getByRole("menuitem", { name: "Try again" }).click();
    const northwind = menu.getByRole("menuitem", { name: /Northwind Studio/ });
    await northwind.waitFor();
    // The answer replaced the focused "Try again": focus moved into the list, so the keyboard keeps working.
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("role")), "menuitem");
    await page.keyboard.press("Escape");
  });

  const crumbs = () =>
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("listitem").evaluateAll((items) =>
      items.filter((li) => getComputedStyle(li).display !== "none").map((li) => li.textContent.trim()),
    );
  const currentCrumb = () => page.getByRole("navigation", { name: "Breadcrumb" }).locator('[aria-current="page"]').textContent();
  /** Waits for the route's last step to render, then compares the whole visible trail. */
  const expectCrumbs = async (expected) => {
    await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .locator('[aria-current="page"]', { hasText: new RegExp(`^${expected.at(-1)}$`) })
      .waitFor();
    assert.deepEqual(await crumbs(), expected);
  };

  await t.test("breadcrumbs follow the route: group, section, then the page or record kind", async () => {
    await page.goto(base);
    await nav.getByRole("link", { name: "Home" }).waitFor();
    await expectCrumbs(["Home"]);
    await page.goto(`${base}/contacts`);
    await nav.getByRole("link", { name: "Contacts" }).waitFor();
    await expectCrumbs(["Customers", "Contacts"]);
    assert.equal(await currentCrumb(), "Contacts");
    await page.goto(`${base}/settings`);
    await nav.getByRole("link", { name: "Settings" }).waitFor();
    await expectCrumbs(["Administration", "Settings", "General"]);
    await page.goto(`${base}/settings/teams`);
    await expectCrumbs(["Administration", "Settings", "Teams"]);
    await page.goto(`${base}/deals/00000000-0000-4000-8000-000000000000`);
    await nav.getByRole("link", { name: "Deals" }).waitFor();
    await expectCrumbs(["Sales", "Deals", "Deal"]);
    assert.equal(await currentCrumb(), "Deal");
    // The section steps back to its list.
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Deals" }).click();
    await page.waitForURL(`${base}/deals`);
    assert.equal(await currentCrumb(), "Deals");
    await snap("header-breadcrumb-1440");
  });

  await t.test("below 768 px the group step is left out and nothing scrolls sideways", async () => {
    await page.setViewportSize({ width: 375, height: 700 });
    await page.goto(`${base}/settings/members`);
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Settings" }).waitFor();
    await expectCrumbs(["Settings", "Members"]);
    assert.equal(await overflow(), 0);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await t.test("the user menu shows who is signed in and offers only implemented actions", async () => {
    await page.goto(base);
    await account.click();
    await menu.waitFor();
    assert.match(await menu.textContent(), /Sam Lee/);
    assert.match(await menu.textContent(), /@example\.test/);
    assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), ["My mailbox", "Security", "Sign out"]);
    await snap("header-user-menu-1440");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    assert.equal(await hasFocus(account), true, "focus returns to the avatar");
  });

  await t.test("keyboard: Enter opens the user menu on its first action", async () => {
    await account.focus();
    await page.keyboard.press("Enter");
    await menu.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "My mailbox");
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  });

  await t.test("320 px: a long name and email wrap inside the menu, which stays in the viewport", async () => {
    const longName = `Alexandria ${"Montgomery-".repeat(8)}Smythe`;
    const longUser = await user(longName, `a.very.long.address.${"x".repeat(40)}@example.test`);
    const narrow = await browser.newContext({ viewport: { width: 320, height: 700 }, reducedMotion: "reduce" });
    cleanup.push(() => narrow.close());
    const own = await workspace("Small Shop", [{ user: longUser, role: "OWNER" }]);
    await narrow.addCookies([{ name: "folio_access", value: longUser.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const small = await narrow.newPage();
    await small.goto(`${web.origin}/w/${own.id}`);
    await small.getByRole("button", { name: /^Account:/ }).click();
    const userMenu = small.getByRole("menu");
    await userMenu.waitFor();
    const box = await userMenu.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 320, `menu inside the viewport: ${JSON.stringify(box)}`);
    assert.equal(await userMenu.evaluate((node) => node.scrollWidth - node.clientWidth), 0, "no sideways scroll in the menu");
    assert.equal(await small.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    if (shots) await small.screenshot({ path: join(shots, "header-user-menu-320.png") });
  });

  await t.test("320 px: the drawer shows the groups and nothing scrolls sideways", async () => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(base);
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await drawer.getByRole("list", { name: "Sales" }).waitFor();
    assert.equal(await overflow(), 0);
    await snap("shell-drawer-320");
    await page.keyboard.press("Escape");
  });

  assert.deepEqual(errors, []);
});
