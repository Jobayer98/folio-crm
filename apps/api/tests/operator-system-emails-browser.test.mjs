import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];

// TC-OPS-019, the email pages in Chromium. What the server does is tested in operator-system-emails.
test("TC-OPS-019 system emails in the platform admin", async (t) => {
  const { admin, adminOrigin, operator, liftLimits, cleanup } = await startConsole(t, "folio_operator_emails_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const go = (page, path) => page.goto(adminOrigin + path);
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const dialogOf = (page) => page.getByRole("dialog");
  const subject = (page) => page.getByRole("textbox", { name: /^Subject/ });
  const text = (page) => page.getByRole("textbox", { name: /^Text/ });
  const mail = (page) => page.getByRole("article", { name: "Email preview" });
  async function everyWidth(page, name) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (shots) await page.screenshot({ path: join(shots, `${name}-${width}.png`), fullPage: true });
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const lena = await operator("Operations Admin", "Lena Hartmann");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const biller = await operator("Billing Admin", "Bea Billing");
  const page = await open(lena);

  await t.test("a viewer reads the list and an email, and changes nothing", async () => {
    const reader = await open(viewer);
    await go(reader, "/overview");
    await reader.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "System Email Templates" }).click();
    await reader.waitForURL(/\/emails$/);
    await row(reader, "Workspace invitation").waitFor();
    assert.equal(await reader.locator("tbody tr").count(), 17);
    assert.match(await row(reader, "Workspace invitation").textContent(), /You are invited.*Invitations.*In use.*Standard text/s);
    await everyWidth(reader, "emails");
    await row(reader, "Workspace invitation").getByRole("link").click();
    await reader.waitForURL(/\/emails\/workspace-invitation$/);
    await mail(reader).getByText('Liam Rossi invited you to join the workspace "Northwind Studio" on Folio CRM as a Manager.').waitFor();
    assert.equal(await subject(reader).getAttribute("readonly"), "");
    for (const name of ["Save draft", "Publish", "Send test to me", "Insert workspace.name"]) assert.equal(await button(reader, name).count(), 0, name);
    await button(reader, "View standard text").click();
    await dialogOf(reader).getByText("Accept the invitation").waitFor();
    assert.equal(await button(reader, "Restore as draft").count(), 0);
    await go(reader, "/emails/no-such-email");
    await reader.getByRole("heading", { name: "Email not found" }).waitFor();
  });

  await t.test("a role without the permission has no way in", async () => {
    const other = await open(biller);
    await go(other, "/emails");
    await other.getByRole("heading", { name: "Access denied" }).waitFor();
    assert.equal(await other.getByRole("link", { name: "System Email Templates" }).count(), 0);
  });

  await t.test("writing: variables go in at the cursor, the preview follows, mistakes are named", async () => {
    await go(page, "/emails/workspace-invitation");
    await subject(page).waitFor();
    assert.equal(await button(page, "Publish").isDisabled(), true);
    await subject(page).fill("Join ");
    await button(page, "Insert workspace.name").click();
    assert.equal(await subject(page).inputValue(), "Join {{workspace.name}}");
    await hasFocus(subject(page));
    await mail(page).getByText("Join Northwind Studio").waitFor();
    await text(page).fill("Hello <b>you</b>, {{nobody}}.");
    await page.getByText("{{nobody}} is not available in this email.").waitFor();
    await mail(page).getByText("Hello <b>you</b>, {{nobody}}.").waitFor();
    assert.equal(await text(page).getAttribute("aria-invalid"), "true");
    await everyWidth(page, "email-issues");
    await button(page, "Publish").click();
    await hasFocus(text(page));
    assert.equal(await dialogOf(page).count(), 0, "a text with issues does not get to the dialog");
    await text(page).fill('Come to "{{workspace.name}}".\n\n');
    await text(page).press("Control+End");
    await button(page, "Insert action.url").click();
    assert.match(await text(page).inputValue(), /\n\n\[Link text\]\(\{\{action\.url\}\}\)$/);
    await mail(page).getByText("Link text", { exact: true }).waitFor();
    await page.getByText("{{nobody}} is not available in this email.").waitFor({ state: "detached" });
  });

  await t.test("leaving with something unsaved asks first; a saved draft stays", async () => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Businesses" }).click();
    await dialogOf(page).getByText("Leave without saving?").waitFor();
    await button(page, "Cancel").click();
    await button(page, "Save draft").click();
    await page.getByText("Customers still get the text in use.").waitFor();
    await page.getByText("This is a draft").waitFor();
    await page.reload();
    await subject(page).waitFor();
    assert.equal(await subject(page).inputValue(), "Join {{workspace.name}}");
    await everyWidth(page, "email-draft");
  });

  await t.test("phone and desktop width of the preview", async () => {
    const width = async () => (await mail(page).boundingBox()).width;
    const wide = await width();
    await button(page, "Phone").click();
    assert.ok((await width()) <= 352 && (await width()) < wide);
    await button(page, "Desktop").click();
  });

  await t.test("a test goes to the operator, and says where", async () => {
    await button(page, "Send test to me").click();
    await page.getByText(`To ${lena.email}, with sample values.`).waitFor();
  });

  await t.test("publishing asks what changed; then the version is in the history", async () => {
    await button(page, "Publish").click();
    const dialog = dialogOf(page);
    await dialog.getByText("Every email of this kind uses the new text from now on").waitFor();
    await dialog.getByRole("button", { name: "Publish" }).click();
    await dialog.getByText("Say what changed.").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "email-publish.png") });
    await dialog.getByRole("textbox").fill("Shorter");
    await dialog.getByRole("button", { name: "Publish" }).click();
    await page.getByText("Version 1 published").waitFor();
    await page.getByText("In use: Version 1").waitFor();
    assert.equal(await button(page, "Publish").isDisabled(), true);
    await page.getByRole("listitem").filter({ hasText: "Version 1" }).getByText("Shorter").waitFor();
  });

  await t.test("restoring an earlier text makes a draft, and discarding takes it away", async () => {
    await button(page, "View standard text").click();
    await dialogOf(page).getByText("Accept the invitation").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "email-version.png") });
    await button(page, "Restore as draft").click();
    await page.getByText("Standard text restored as a draft").waitFor();
    assert.equal(await subject(page).inputValue(), "You are invited to a Folio CRM workspace");
    await page.getByText("In use: Version 1").waitFor();
    // Over a draft it asks first.
    await button(page, "View version 1").click();
    await button(page, "Restore as draft").click();
    await dialogOf(page).getByText("Replace the draft?").waitFor();
    await button(page, "Cancel").click();
    await button(page, "Discard draft").click();
    await dialogOf(page).getByRole("button", { name: "Discard draft" }).click();
    await dialogOf(page).waitFor({ state: "detached" });
    assert.equal(await subject(page).inputValue(), "Join {{workspace.name}}");
  });

  await t.test("someone else was faster: what was typed stays until the latest is loaded", async () => {
    await liftLimits();
    await subject(page).fill("Mine");
    await admin.query("update system_email_templates set version = version + 1 where key = 'workspace-invitation'");
    await button(page, "Save draft").click();
    await page.getByText("Someone else changed this email meanwhile.").waitFor();
    assert.equal(await subject(page).inputValue(), "Mine");
    await button(page, "Load the latest").click();
    await page.getByText("Someone else changed this email meanwhile.").waitFor({ state: "detached" });
    assert.equal(await subject(page).inputValue(), "Join {{workspace.name}}");
  });

  await t.test("AC-OPS-080: a published text that no longer fits is shown as not usable", async () => {
    await admin.query("insert into system_email_versions (key, number, subject, body, note, published_by) values ('workspace-invitation', 2, 'Hi {{user.old}}', 'Nothing', 'From before', $1)", [lena.id]);
    await go(page, "/emails");
    assert.match(await row(page, "Workspace invitation").textContent(), /Not usable.*Standard text/s);
    await row(page, "Workspace invitation").getByRole("link").click();
    await page.getByText("Version 2 cannot be sent, so customers get the standard text.").waitFor();
    await everyWidth(page, "email-unusable");
  });

  await t.test("errors: a save that fails keeps the text, and a page that does not load can be tried again", async () => {
    await page.route("**/system-emails/*/draft", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-mail-1" } }) }), { times: 1 });
    await subject(page).fill("Kept");
    await button(page, "Save draft").click();
    await page.getByText("req-mail-1").waitFor();
    assert.equal(await subject(page).inputValue(), "Kept");
    const other = await open(lena);
    await other.route("**/operator/system-emails", (route) => route.abort());
    await go(other, "/emails");
    await other.getByRole("heading", { name: "This did not load" }).waitFor();
    await other.unroute("**/operator/system-emails");
    await button(other, "Try again").click();
    await row(other, "Password reset").waitFor();
  });

  assert.deepEqual(problems, []);
});
