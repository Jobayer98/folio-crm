import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan } from "./plan-rows.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const REASON = "Agreed with the security team.";
const sections = [
  ["general", "General"], ["branding", "Branding"], ["subscriptions", "Subscription defaults"], ["notifications", "Notification preferences"],
  ["security", "Authentication & security"], ["registration", "Registration policy"], ["email", "Email configuration"],
];
const pathOf = (section) => (section === "general" ? "/settings" : `/settings/${section}`);

// TC-OPS-018 in Chromium: the pages of the platform settings. What the server does with them is tested in operator-settings.
test("TC-OPS-018 platform settings in the platform admin", async (t) => {
  const { admin, adminOrigin, operator, liftLimits, cleanup } = await startConsole(t, "folio_operator_settings_ui_test", {
    web: true,
    beforeApp: async (stack) => {
      await sellPlan(stack.admin, { code: "basic", name: "Basic", price: 1900, isDefault: true });
      await sellPlan(stack.admin, { code: "growth", name: "Growth", price: 4900 });
    },
  });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who, width = 1440) {
    const context = await chrome.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    if (who) await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const field = (page, name) => page.getByRole("textbox", { name });
  const dialogOf = (page) => page.getByRole("dialog");
  const panel = (page, title) => page.locator("form").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  const state = (page, text) => page.locator("form [role=status]").filter({ hasText: text }).waitFor();
  const go = async (page, section) => {
    await page.goto(adminOrigin + pathOf(section));
    await panel(page, sections.find(([name]) => name === section)[1]).waitFor();
  };
  const fits = async (page, what) => assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, `${what} fits`);
  const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  async function everyWidth(page, name) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      if (width === 390 || width === 1440) await shot(page, `${name}-${width}`);
      await fits(page, `${name} at ${width}`);
    }
  }
  /** Goes there with the Tab key alone. */
  async function tabTo(page, target, key = "Tab") {
    for (let presses = 0; presses < 80; presses += 1) {
      await page.keyboard.press(key);
      if (await target.evaluate((node) => node === document.activeElement)) return;
    }
    assert.fail(`The Tab key never reaches ${target}`);
  }
  const stored = async (section) => (await admin.query("select values, version from platform_settings where section = $1", [section])).rows[0];
  const unavailable = (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-set-1" } }) });
  const mina = await operator("Super Admin", "Mina Hart");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const helper = await operator("Support Admin", "Hana Help");

  await t.test("every section is one link away and fits at every width", async () => {
    const page = await open(mina);
    await page.goto(`${adminOrigin}/overview`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Platform Settings" }).click();
    await page.waitForURL(/\/settings$/);
    for (const [section, title] of sections) {
      const link = page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: title });
      await link.click();
      await page.waitForURL(adminOrigin + pathOf(section));
      await panel(page, title).waitFor();
      assert.equal(await link.getAttribute("aria-current"), "page");
      await state(page, "No unsaved changes");
      assert.equal(await page.getByText("Security-sensitive", { exact: true }).count() > 1, ["security", "registration", "email"].includes(section), `${section} says what it is`);
      await everyWidth(page, `settings-${section}`);
      await page.setViewportSize({ width: 390, height: 900 });
      await page.reload();
      await panel(page, title).waitFor();
      const [list, at] = [await page.getByRole("navigation", { name: "Settings sections" }).boundingBox(), await link.boundingBox()];
      assert.ok(at.x >= list.x - 1 && at.x + at.width <= list.x + list.width + 1, `${section} is in view on a phone`);
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await page.goto(`${adminOrigin}/settings/retention`);
    await page.getByRole("heading", { name: /not found|does not exist/i }).first().waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-097 who may only look changes nothing, and who may not look gets no settings", async () => {
    const page = await open(viewer);
    for (const [section] of sections) {
      await go(page, section);
      await page.getByText("Your role can view these settings but not change them.").waitFor();
      assert.equal(await page.locator("form fieldset:enabled input:enabled, form textarea:enabled, form select:enabled, form button").count(), 0, section);
    }
    await everyWidth(page, "settings-view-only");
    await page.context().close();
    const other = await open(helper);
    const asked = [];
    other.on("request", (request) => request.url().endsWith("/operator/settings") && asked.push(request.url()));
    await other.goto(`${adminOrigin}/settings/security`);
    await other.getByRole("heading", { name: "Access denied" }).waitFor();
    await other.getByText("settings.view").waitFor();
    assert.equal(await other.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Platform Settings" }).count(), 0);
    assert.deepEqual(asked, []);
    await everyWidth(other, "settings-denied");
    await other.context().close();
  });

  const page = await open(mina);

  await t.test("the general settings by keyboard alone: wrong, discarded and saved", async () => {
    await go(page, "general");
    const name = field(page, /^Platform name/);
    const help = field(page, /^Support email/);
    assert.ok(await button(page, "Save general").isDisabled());
    await tabTo(page, name);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    await state(page, "Unsaved changes");
    await page.keyboard.press("Tab");
    await page.keyboard.type("nobody");
    await page.keyboard.press("Enter");
    await page.getByText("Enter a platform name.").waitFor();
    assert.ok(await hasFocus(name), "the first wrong field gets the focus");
    assert.deepEqual([await name.getAttribute("aria-invalid"), await help.getAttribute("aria-invalid")], ["true", "true"]);
    await everyWidth(page, "settings-wrong");
    await tabTo(page, button(page, "Discard"));
    await page.keyboard.press("Enter");
    await state(page, "No unsaved changes");
    assert.deepEqual([await name.inputValue(), await help.inputValue(), await page.locator("[aria-invalid=true]").count()], ["Folio CRM", "", 0]);
    assert.ok(await focusWithin(panel(page, "General")), "the focus stays at the form");
    await tabTo(page, name);
    await page.keyboard.press("Control+a");
    await page.keyboard.type("Northwind CRM");
    await page.keyboard.press("Enter");
    await page.getByText("Settings saved").waitFor();
    await state(page, /^Saved .* by Mina Hart$/);
    assert.ok(await focusWithin(panel(page, "General")), "and after saving too");
    assert.equal((await stored("general")).values.platformName, "Northwind CRM");
    await shot(page, "settings-saved-1440");
  });

  await t.test("leaving with something unsaved asks first", async () => {
    await field(page, /^Platform name/).fill("Half typed");
    const link = page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Branding" });
    await link.focus();
    await page.keyboard.press("Enter");
    await dialogOf(page).getByText("Leave without saving?").waitFor();
    await page.keyboard.press("Escape");
    await dialogOf(page).waitFor({ state: "detached" });
    assert.ok(await hasFocus(link));
    assert.equal(await field(page, /^Platform name/).inputValue(), "Half typed");
    await link.click();
    await button(page, "Leave").click();
    await panel(page, "Branding").waitFor();
    await go(page, "general");
    assert.equal(await field(page, /^Platform name/).inputValue(), "Northwind CRM");
  });

  await t.test("branding shows the color as it will look, and refuses one that white text is not readable on", async () => {
    await go(page, "branding");
    const color = field(page, /^Accent color/);
    await color.fill("#ffff00");
    await button(page, "Save branding").click();
    await page.getByText("Choose a darker color. White text must be readable on it.").waitFor();
    assert.ok(await hasFocus(color));
    await color.fill("#1A7F37");
    await page.getByText("How it looks").waitFor();
    await field(page, /^Email footer/).fill("Northwind Ltd\n12 Harbor Street");
    await page.getByRole("switch", { name: "Folio logo on public pages" }).focus();
    await page.keyboard.press("Space");
    await everyWidth(page, "settings-branding-filled");
    await button(page, "Save branding").click();
    await page.getByText("Settings saved").first().waitFor();
    assert.deepEqual((await stored("branding")).values, { productName: "Folio CRM", accentColor: "#1a7f37", emailFooter: "Northwind Ltd\n12 Harbor Street", poweredBy: false });
  });

  await t.test("AC-OPS-096 what only the server refuses is marked at its field, which gets the focus", async () => {
    await go(page, "subscriptions");
    const plan = page.getByRole("combobox", { name: /^Default plan/ });
    await plan.selectOption("growth");
    await field(page, /^Trial length/).fill("7");
    await admin.query("update billing_plans set active = false where code = 'growth'");
    await button(page, "Save subscription defaults").click();
    await page.getByText("Choose a plan that is on sale.").waitFor();
    assert.ok(await hasFocus(plan));
    assert.equal(await field(page, /^Trial length/).inputValue(), "7");
    await everyWidth(page, "settings-refused");
    await admin.query("update billing_plans set active = true where code = 'growth'");
    await button(page, "Save subscription defaults").click();
    await state(page, /^Saved/);
    assert.equal((await admin.query("select code from billing_plans where is_default")).rows[0].code, "growth");
  });

  await t.test("AC-OPS-109 a kind of notice is switched off by keyboard", async () => {
    await go(page, "notifications");
    const incidents = page.getByRole("switch", { name: "Incidents" });
    await tabTo(page, incidents);
    await page.keyboard.press("Space");
    assert.equal(await incidents.isChecked(), false);
    await tabTo(page, button(page, "Save notification preferences"));
    await page.keyboard.press("Enter");
    await state(page, /^Saved/);
    await page.reload();
    await panel(page, "Notification preferences").waitFor();
    assert.equal(await incidents.isChecked(), false);
  });

  await t.test("AC-OPS-097, AC-OPS-100 the registration policy asks for a reason, by keyboard alone", async () => {
    await go(page, "registration");
    await tabTo(page, page.getByRole("radio", { name: /^Open/ }));
    await page.keyboard.press("ArrowDown");
    assert.ok(await page.getByRole("radio", { name: /^By invitation/ }).isChecked());
    await tabTo(page, field(page, /^Blocked domains/));
    await page.keyboard.type("@Blocked.Example");
    const save = button(page, "Save registration policy");
    await tabTo(page, save);
    await page.keyboard.press("Enter");
    const dialog = dialogOf(page);
    await dialog.getByText("Nobody can register or create another workspace. People who are invited can still join.").waitFor();
    assert.ok(await focusWithin(dialog));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(save), "the focus goes back to what opened the question");
    assert.equal(await stored("registration"), undefined);
    await page.keyboard.press("Enter");
    const reason = dialog.getByRole("textbox", { name: /^Reason/ });
    await tabTo(page, reason);
    await page.keyboard.type("Too short");
    await tabTo(page, dialog.getByRole("button", { name: "Save changes" }));
    await page.keyboard.press("Enter");
    await dialog.getByText("Write at least 10 characters.").waitFor();
    assert.ok(await hasFocus(reason));
    await settled(dialog);
    await everyWidth(page, "settings-reason");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.type(", so more words.");
    await tabTo(page, dialog.getByRole("button", { name: "Save changes" }));
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await state(page, /^Saved/);
    assert.ok(await focusWithin(page.locator("#page")), "the focus is on the page again");
    assert.deepEqual((await stored("registration")).values, { mode: "INVITATION", blockedDomains: ["blocked.example"], workspacesPerUser: 10 });
    assert.equal(await field(page, /^Blocked domains/).inputValue(), "blocked.example");
  });

  await t.test("AC-OPS-098, AC-OPS-110 the code cannot be turned off, and a list needs the own address", async () => {
    await liftLimits();
    await go(page, "security");
    const code = page.getByRole("switch", { name: "Code for administrators" });
    assert.deepEqual([await code.isChecked(), await code.isDisabled()], [true, true]);
    const networks = field(page, /^Allowed networks/);
    await page.getByText("You are at 127.0.0.1.").waitFor();
    await networks.fill("203.0.113.0/24");
    await button(page, "Save authentication & security").click();
    await page.getByText("Your own address, 127.0.0.1, is not in this list.").waitFor();
    assert.ok(await hasFocus(networks));
    assert.equal(await dialogOf(page).count(), 0);
    await everyWidth(page, "settings-own-address");
    await page.setViewportSize({ width: 1440, height: 900 });
    // The address changed after the page was loaded, so only the server can say it.
    await networks.fill("203.0.113.0/24\n127.0.0.0/8");
    await page.route("**/operator/settings/security", (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_INPUT", message: "x", requestId: "r", details: { allowedNetworks: "Your own address, 198.51.100.4, is not in this list." } } }) }), { times: 1 });
    await button(page, "Save authentication & security").click();
    await dialogOf(page).getByRole("textbox", { name: /^Reason/ }).fill(REASON);
    await button(page, "Save changes").click();
    await dialogOf(page).waitFor({ state: "detached" });
    await page.getByText("198.51.100.4, is not in this list.").waitFor();
    assert.ok(await hasFocus(networks), "the refused field gets the focus once the question is gone");
    await button(page, "Save authentication & security").click();
    await dialogOf(page).getByText("Administrators can use the platform admin only from the networks in the list, also to sign in.").waitFor();
    await dialogOf(page).getByRole("textbox", { name: /^Reason/ }).fill(REASON);
    await button(page, "Save changes").click();
    await state(page, /^Saved/);
    assert.deepEqual((await stored("security")).values.allowedNetworks, ["203.0.113.0/24", "127.0.0.0/8"]);
  });

  await t.test("AC-OPS-098 from outside the list neither the console nor the sign-in lets anybody in, and both say so", async () => {
    await admin.query("update platform_settings set values = values || '{\"allowedNetworks\": [\"203.0.113.0/24\"]}' where section = 'security'");
    const outside = await open(mina, 390);
    await outside.goto(`${adminOrigin}/settings`);
    await outside.getByRole("heading", { name: "Access denied" }).waitFor();
    await everyWidth(outside, "settings-outside");
    await outside.context().close();
    const stranger = await open(undefined, 390);
    await stranger.goto(`${adminOrigin}/login`);
    await stranger.getByLabel("Work email").fill(mina.email);
    await stranger.getByLabel(/^Password/).fill("Some password 42");
    await button(stranger, "Continue").click();
    await stranger.getByRole("alert").filter({ hasText: /network/i }).waitFor();
    await everyWidth(stranger, "settings-outside-login");
    await stranger.context().close();
    await admin.query("update platform_settings set values = values || '{\"allowedNetworks\": []}' where section = 'security'");
  });

  await t.test("AC-OPS-108 someone else was faster: what was typed stays until the latest is loaded", async () => {
    for (const section of ["general", "security"]) {
      await go(page, section);
      const typed = field(page, section === "general" ? /^Platform name/ : /^Session length/);
      const before = await typed.inputValue();
      await typed.fill(section === "general" ? "Mine" : "9");
      await admin.query("update platform_settings set version = version + 1 where section = $1", [section]);
      await button(page, section === "general" ? "Save general" : "Save authentication & security").click();
      if (section === "security") {
        await dialogOf(page).getByRole("textbox", { name: /^Reason/ }).fill(REASON);
        await button(page, "Save changes").click();
        await dialogOf(page).waitFor({ state: "detached" });
      }
      await page.getByText("Someone else changed these settings meanwhile.").waitFor();
      assert.equal(await typed.inputValue(), section === "general" ? "Mine" : "9");
      const latest = button(page, "Load the latest");
      if (section === "security") assert.ok(await hasFocus(latest), "after the question the focus is on the way out");
      else await everyWidth(page, "settings-conflict");
      await latest.focus();
      await page.keyboard.press("Enter");
      await page.getByText("Someone else changed these settings meanwhile.").waitFor({ state: "detached" });
      assert.equal(await typed.inputValue(), before);
      assert.ok(await focusWithin(page.locator("#page")), "the focus is not lost with the button");
    }
  });

  await t.test("AC-OPS-102 new email settings wait for the test, and the page says how it ended", async () => {
    await go(page, "email");
    const sender = field(page, /^Sender name/);
    const ask = async (name) => {
      await sender.fill(name);
      await button(page, "Test and save").click();
      await dialogOf(page).getByText("A test email goes to you first.").waitFor();
      await dialogOf(page).getByRole("textbox", { name: /^Reason/ }).fill(REASON);
      await button(page, "Send test email").click();
      await page.getByText("A test email is on its way.").waitFor();
    };
    await ask("Northwind Mail");
    assert.ok(await sender.isDisabled());
    assert.ok(await focusWithin(page.locator("#page")));
    await everyWidth(page, "settings-email-testing");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.getByText("A test email is on its way.").waitFor();
    assert.equal(await sender.inputValue(), "Northwind Mail", "the values under test are shown");
    await admin.query("update platform_settings set candidate_state = 'FAILED', candidate_code = 'MAIL_EENVELOPE' where section = 'email'");
    await page.getByText("The mail service refused the sender address.").waitFor();
    assert.ok(await sender.isEnabled());
    await everyWidth(page, "settings-email-failed");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await page.getByText("so the values before stay in use").waitFor();
    assert.equal(await sender.inputValue(), "");
    await ask("Northwind Post");
    await admin.query("update platform_settings set values = candidate, version = version + 1, updated_by = candidate_by, updated_at = now(), candidate = null, candidate_id = null, candidate_state = null, candidate_code = null, candidate_by = null, candidate_at = null where section = 'email'");
    await page.getByText("Email configuration saved").waitFor();
    await state(page, /^Saved/);
    assert.equal(await sender.inputValue(), "Northwind Post");
    assert.equal(await page.getByText("A test email is on its way.").count(), 0);
  });

  await t.test("slow and failed answers each have their state, and a failed save keeps what was typed", async () => {
    await liftLimits();
    const other = await open(mina);
    let release;
    await other.route("**/operator/settings", async (route) => {
      await new Promise((resolve) => { release = resolve; });
      await route.continue();
    }, { times: 1 });
    await other.goto(`${adminOrigin}/settings`);
    await other.locator("main [aria-busy=true]").first().waitFor();
    assert.equal(await other.locator("main form").count(), 0);
    await everyWidth(other, "settings-loading");
    release();
    await panel(other, "General").waitFor();
    await other.route("**/operator/settings", unavailable);
    await other.goto(`${adminOrigin}/settings/branding`);
    await other.getByRole("heading", { name: "This did not load" }).waitFor({ timeout: 20_000 });
    await other.getByText("req-set-1").waitFor();
    await everyWidth(other, "settings-failed");
    await other.unroute("**/operator/settings");
    await tabTo(other, button(other, "Try again"));
    await other.keyboard.press("Enter");
    await panel(other, "Branding").waitFor();
    assert.ok(await focusWithin(other.locator("#page")), "the focus is not lost with the button");
    await other.route("**/operator/settings/branding", unavailable, { times: 1 });
    await field(other, /^Product name/).fill("Kept");
    await button(other, "Save branding").click();
    await other.getByText("req-set-1").waitFor();
    assert.equal(await field(other, /^Product name/).inputValue(), "Kept");
    assert.ok(await hasFocus(button(other, "Save branding")));
    await everyWidth(other, "settings-save-failed");
    await button(other, "Save branding").click();
    await state(other, /^Saved/);
    await other.context().close();
  });

  await t.test("AC-OPS-109 the own email preferences by keyboard alone, also when saving fails", async () => {
    const own = await open(viewer);
    await own.goto(`${adminOrigin}/account/preferences`);
    const incidents = own.getByRole("switch", { name: "Incidents" });
    await incidents.waitFor();
    const before = await incidents.isChecked();
    await everyWidth(own, "preferences");
    await own.setViewportSize({ width: 1440, height: 900 });
    await own.route("**/operator/me/preferences", unavailable, { times: 1 });
    await tabTo(own, incidents);
    await own.keyboard.press("Space");
    const save = button(own, "Save preferences");
    await tabTo(own, save);
    await own.keyboard.press("Enter");
    await own.getByText("req-set-1").waitFor();
    assert.ok(await hasFocus(save));
    assert.equal(await incidents.isChecked(), !before, "the choice stays");
    await everyWidth(own, "preferences-failed");
    await own.keyboard.press("Enter");
    await own.getByText("Preferences saved").waitFor();
    assert.ok(await hasFocus(save));
    assert.equal(await own.getByText("req-set-1").count(), 0);
    await own.reload();
    await incidents.waitFor();
    assert.equal(await incidents.isChecked(), !before);
    await own.context().close();
  });

  assert.deepEqual(problems, []);
});
