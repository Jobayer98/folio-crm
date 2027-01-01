import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { drawLate, focusWithin, hasFocus, settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set SCREENSHOT_DIR to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

// TC-OPS-020 Browser, support access: asking in the platform admin, the Owner's decision in the CRM, opening a part and
// ending it, as both people see it. The rules behind it are tested in support-access-data.
test("TC-OPS-020 support access in the platform admin and in the CRM", async (t) => {
  const { app, admin, adminOrigin, operator, user, workspace, cleanup } = await startConsole(t, "folio_support_access_ui_test", { web: true });
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  const open = async (cookies) => {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies(cookies);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  };
  const devon = await operator("Support Admin", "Devon Blake");
  const [ann, adam] = [await user("Ann Owner"), await user("Adam Admin")];
  const north = await workspace("Northwind Studio", [{ user: ann, role: "OWNER" }, { user: adam, role: "ADMIN" }]);
  const crm = (who) => open([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const desk = await open([...devon.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
  const owner = await crm(ann);
  const settings = `${web.origin}/w/${north.id}/settings/support-access`;
  const dialog = (page) => page.getByRole("dialog");
  const everyWidth = async (page, name) => {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (shots) await page.screenshot({ path: join(shots, `access-${name}-${width}.png`), fullPage: true });
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const reason = "The import stopped half way. I need the job list to see why.";
  const ask = async () => {
    await desk.goto(`${adminOrigin}/businesses/${north.id}`);
    await desk.getByRole("button", { name: "Request support access" }).click();
    return dialog(desk);
  };

  await t.test("AC-OPS-095 the Owner's page before anybody asked, and no such page for an Admin", async () => {
    await owner.goto(settings);
    await owner.getByRole("heading", { name: "Nobody at Folio has access" }).waitFor();
    await everyWidth(owner, "nobody");
    const other = await crm(adam);
    await other.goto(settings);
    await other.getByRole("heading", { level: 1 }).first().waitFor();
    await other.getByRole("link", { name: "Support access" }).waitFor({ state: "detached" });
    assert.equal(await other.getByText("Nobody at Folio has access").count(), 0);
    await other.context().close();
  });

  await t.test("a request needs a part and a reason, and then waits", async () => {
    const form = await ask();
    await form.getByRole("button", { name: "Send request" }).click();
    await form.getByText("Choose at least one.").waitFor();
    await form.getByText("Write at least 15 characters.").waitFor();
    if (shots) await desk.screenshot({ path: join(shots, "access-ask-errors.png") });
    await form.getByRole("checkbox", { name: /Job/ }).check();
    await form.getByRole("textbox", { name: /Why do you need it/ }).fill(reason);
    await form.getByRole("button", { name: "Send request" }).click();
    await desk.waitForURL(/\/support\/access\/[0-9a-f-]{36}$/);
    await desk.getByText(/Waiting for an Owner of Northwind Studio/).waitFor();
    await desk.getByText("Opens once an Owner approves.").waitFor();
    assert.equal(await desk.getByRole("button", { name: /^Open / }).count(), 0);
    await everyWidth(desk, "console-waiting");
  });

  await t.test("a part that the server refuses gets the focus, once it can be chosen again", async () => {
    const late = await open([...devon.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    await drawLate(late);
    await late.goto(`${adminOrigin}/businesses/${north.id}`);
    await late.getByRole("button", { name: "Request support access" }).click();
    const form = dialog(late);
    await form.getByRole("checkbox", { name: /Job/ }).check();
    await form.getByRole("textbox", { name: /Why do you need it/ }).fill(reason);
    const refusal = { code: "INVALID_INPUT", message: "x", requestId: "req-access-1", details: { scopes: "Choose another part." } };
    await late.route("**/access-requests", (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: refusal }) }), { times: 1 });
    await form.getByRole("button", { name: "Send request" }).click();
    await form.getByText("Choose another part.").waitFor();
    assert.ok(await hasFocus(form.getByRole("checkbox").first()), "the first part stands for the group");
    assert.equal(await form.getByRole("textbox", { name: /Why do you need it/ }).inputValue(), reason);
    await late.context().close();
  });

  await t.test("AC-OPS-095 the Owner reads who, why, what and how long, and approves", async () => {
    await owner.goto(settings);
    await owner.getByRole("heading", { name: "Folio asks for access" }).waitFor();
    for (const text of ["Devon Blake, Folio support", "4 hours, from the moment you approve", "See leads, contacts, companies or deals"]) await owner.getByText(text).waitFor();
    await owner.getByText(reason).waitFor();
    await everyWidth(owner, "waiting");
    await owner.getByRole("button", { name: "Approve for 4 hours" }).focus();
    await owner.keyboard.press("Enter");
    const confirm = owner.getByRole("alertdialog").or(dialog(owner));
    await confirm.waitFor();
    assert.ok(await focusWithin(confirm));
    assert.equal((await admin.query("select state from support_access_requests")).rows[0].state, "PENDING_APPROVAL", "asked once more first");
    await confirm.getByRole("button", { name: "Approve", exact: true }).click();
    await owner.getByRole("heading", { name: "Devon Blake has access" }).waitFor();
    await owner.getByText("Nothing yet.").waitFor();
  });

  await t.test("AC-OPS-094 what the operator opens is on the Owner's page", async () => {
    await desk.reload();
    await desk.getByRole("button", { name: /^Open .*[Jj]ob/ }).click();
    await desk.getByText(/^As it was on /).waitFor();
    await everyWidth(desk, "console-open");
    await owner.reload();
    await owner.getByText("Nothing yet.").waitFor({ state: "detached" });
    await owner.getByRole("heading", { name: "Devon Blake has access" }).waitFor();
    await everyWidth(owner, "active");
  });

  await t.test("AC-OPS-091 the Owner ends it, and the operator's next step is refused", async () => {
    await owner.getByRole("button", { name: "End access now" }).click();
    await owner.getByRole("button", { name: "End access", exact: true }).click();
    await owner.getByRole("heading", { name: "Nobody at Folio has access" }).waitFor();
    await owner.getByRole("heading", { name: "Earlier requests" }).waitFor();
    await owner.getByText("1 view").waitFor();
    await everyWidth(owner, "earlier");
    await desk.getByRole("button", { name: /^Open .*[Jj]ob/ }).click();
    await desk.getByText("This access is not open. It was not approved, or it has ended.").waitFor();
  });

  await t.test("a denial with a note reaches the one who asked", async () => {
    const form = await ask();
    await form.getByRole("checkbox", { name: /Job/ }).check();
    await form.getByRole("textbox", { name: /Why do you need it/ }).fill(reason);
    await form.getByRole("button", { name: "Send request" }).click();
    await desk.getByText(/Waiting for an Owner of Northwind Studio/).waitFor();
    await owner.reload();
    await owner.getByRole("button", { name: "Deny", exact: true }).click();
    await dialog(owner).getByRole("textbox").fill("Please call me first");
    await dialog(owner).getByRole("button", { name: "Deny", exact: true }).click();
    await owner.getByText("Request denied", { exact: true }).waitFor();
    await desk.reload();
    await desk.getByText("“Please call me first”").waitFor();
  });

  assert.deepEqual(problems, []);
});
