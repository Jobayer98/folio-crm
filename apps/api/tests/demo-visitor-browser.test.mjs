import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const command = fileURLToPath(new URL("../dist/tenancy/demo-visitor-command.js", import.meta.url));
const visitor = "visitor@demo.example.test";

test("TC-IDN-015 trying the demo in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_demo_ui_test");
  const sam = await user("Sam Lee");
  const ws = await workspace("Fernhill & Wren", [{ user: sam, role: "OWNER" }]);
  const own = await workspace("Northwind Studio", [{ user: sam, role: "OWNER" }]);
  await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Harbor Supply', $2)", [ws.id, ws.memberships[0]]);
  const { rows: [contact] } = await admin.query("insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Rita', 'Moss', 'rita@harbor.example', $2) returning id", [ws.id, ws.memberships[0]]);
  const { rows: [meeting] } = await admin.query(
    "insert into meetings (workspace_id, title, starts_at, ends_at, time_zone, organizer_membership_id, contact_id) values ($1, 'Site visit', now(), now() + interval '30 minutes', 'UTC', $2, $3) returning id",
    [ws.id, ws.memberships[0], contact.id],
  );
  await admin.query("insert into meeting_attendees (workspace_id, meeting_id, membership_id) values ($1, $2, $3)", [ws.id, meeting.id, ws.memberships[0]]);
  await admin.query("insert into tickets (workspace_id, number, subject, requester_contact_id, assignee_membership_id) values ($1, 1, 'Wrong invoice', $2, $3)", [ws.id, contact.id, ws.memberships[0]]);
  // The command takes the one workspace of the Owner; the second one joins them afterwards.
  await admin.query("update workspace_memberships set role = 'ADMIN' where id = $1", [own.memberships[0]]);
  process.env.DEMO_VISITOR_EMAIL = visitor;
  await promisify(execFile)(process.execPath, [command], { env: { ...process.env, DEMO_EMAIL: sam.email } });

  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const port = new URL(await app.getUrl()).port;
  const web = await startWeb(port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const open = async ({ width = 1440, as } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: width < 768 ? 812 : 900 }, reducedMotion: "reduce", locale: "en-GB" });
    cleanup.push(() => context.close());
    if (as) await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("response", (response) => {
      if (response.status() === 403 || response.status() >= 500) problems.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
    });
    return { page, problems };
  };
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing scrolls sideways");
  /** Everything the page shows has arrived. */
  const loaded = (page) => page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
  const banner = (page) => page.getByRole("region", { name: "Demo", exact: true });

  for (const width of [1440, 390]) {
    await t.test(`AC-IDN-026 the home page leads into the demo at ${width} px`, async () => {
      const { page, problems } = await open({ width });
      await page.goto(web.origin);
      const link = page.getByRole("link", { name: "Try the demo" });
      await link.waitFor();
      await fits(page);
      assert.ok((await link.boundingBox()).height >= 44);
      await snap(page, `demo-home-${width}`);
      await link.click();
      await page.waitForURL(`${web.origin}/w/${ws.id}`);
      await banner(page).waitFor();
      await fits(page);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await loaded(page);
      await snap(page, `demo-inside-${width}`);
      assert.deepEqual(problems, []);
    });
  }

  await t.test("AC-IDN-026 the sign-in page offers it by keyboard, and says when it fails", async () => {
    const { page } = await open();
    const checked = page.waitForResponse("**/api/v1/auth/refresh");
    await page.goto(`${web.origin}/login`);
    const button = page.getByRole("button", { name: "Try the demo" });
    await button.waitFor();
    assert.equal((await checked).status(), 401);
    assert.equal(new URL(page.url()).pathname, "/login", "looking at the page starts nothing");
    await snap(page, "demo-login-1440");
    await page.route("**/api/v1/auth/demo", (route) => route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: { code: "NOT_FOUND", message: "x", requestId: "r" } }) }), { times: 1 });
    await button.focus();
    await page.keyboard.press("Enter");
    await page.getByText("The demo isn't available right now.").waitFor();
    assert.equal(await button.isEnabled(), true);
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(`${web.origin}/w/${ws.id}`);
    await banner(page).waitFor();
  });

  await t.test("AC-IDN-026 inside: records open, and there is no way to add or edit", async () => {
    const { page, problems } = await open();
    await page.goto(`${web.origin}/login#demo`);
    await page.waitForURL(`${web.origin}/w/${ws.id}`);
    for (const [path, heading] of [["companies", "Companies"], ["contacts", "Contacts"], ["leads", "Leads"], ["deals", "Deals"], ["tasks", /tasks/i], ["reports", "Reports"]]) {
      await page.goto(`${web.origin}/w/${ws.id}/${path}`);
      await page.getByRole("heading", { level: 1, name: heading }).waitFor();
      await banner(page).waitFor();
      await loaded(page);
      for (const role of ["button", "link"]) assert.equal(await page.getByRole(role, { name: /^(New|Add|Create|Import) (company|companies|contact|lead|deal|task)/ }).count(), 0, path);
    }
    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("link", { name: "Harbor Supply" }).first().click();
    await page.getByRole("heading", { level: 1, name: "Harbor Supply" }).waitFor();
    await loaded(page);
    assert.equal(await page.getByRole("button", { name: /^Edit/ }).count(), 0);
    await snap(page, "demo-company-1440");
    assert.deepEqual(problems, []);
  });

  await t.test("AC-IDN-026 the calendar and the tickets start with what others do, and the visitor's own views can be chosen", async () => {
    const { page, problems } = await open();
    await page.goto(`${web.origin}/login#demo`);
    await page.waitForURL(`${web.origin}/w/${ws.id}`);
    await page.getByText("You have a custom role in Fernhill & Wren.").waitFor();
    await page.goto(`${web.origin}/w/${ws.id}/calendar`);
    await page.getByRole("button", { name: /Site visit/ }).first().waitFor();
    const whose = page.getByRole("combobox", { name: "Whose calendar" });
    assert.match(await whose.textContent(), /Sam Lee/);
    await snap(page, "demo-calendar-1440");
    await pick(page, whose, "My calendar");
    await page.getByText("No meetings this week").waitFor();
    await page.reload();
    await page.getByText("No meetings this week").waitFor();
    await pick(page, whose, "Sam Lee");
    await page.getByRole("button", { name: /Site visit/ }).first().waitFor();
    assert.equal(new URL(page.url()).search, "");

    await page.goto(`${web.origin}/w/${ws.id}/tickets`);
    await page.getByRole("link", { name: "Wrong invoice" }).first().waitFor();
    assert.equal(await page.getByRole("button", { name: "All open" }).getAttribute("aria-pressed"), "true");
    await snap(page, "demo-tickets-1440");
    await page.getByRole("button", { name: "Mine and unassigned" }).click();
    await page.getByRole("link", { name: "Wrong invoice" }).first().waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).search, "?view=mine");
    assert.deepEqual(problems, []);
  });

  await t.test("AC-IDN-026 BR-MKT-010 the demo shows its segments with their size, and no button to change them", async () => {
    await admin.query("insert into segments (workspace_id, name, entity, filter, created_by_membership_id) values ($1, 'Everyone with an email', 'CONTACT', $2, $3)", [
      ws.id,
      { op: "and", children: [{ field: "email", operator: "isNull", value: false }] },
      ws.memberships[0],
    ]);
    const expected = await admin.query("select 1 from contacts where workspace_id = $1 and email is not null and archived_at is null", [ws.id]);
    for (const width of [1440, 390]) {
      const { page, problems } = await open({ width });
      await page.goto(`${web.origin}/login#demo`);
      await page.waitForURL(`${web.origin}/w/${ws.id}`);
      await page.goto(`${web.origin}/w/${ws.id}/segments`);
      const size = page.getByRole("table", { name: "Segments" }).locator("tbody tr").filter({ hasText: "Everyone with an email" }).locator("td").nth(3);
      // The cell names the number on a phone.
      await size.filter({ hasText: new RegExp(`^(People now:)?${expected.rowCount}$`) }).waitFor();
      assert.equal(await page.getByRole("main").getByRole("button", { name: /segment|Edit|Delete/i }).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await snap(page, `demo-segments-${width}`);
      assert.deepEqual(problems, []);
      await page.context().close();
    }
  });

  await t.test("AC-IDN-026 from the demo to an account of one's own", async () => {
    const { page } = await open({ width: 390 });
    await page.goto(`${web.origin}/login#demo`);
    await page.waitForURL(`${web.origin}/w/${ws.id}`);
    await banner(page).getByRole("button", { name: "Create your own account" }).click();
    await page.waitForURL(`${web.origin}/register`);
    await page.goto(`${web.origin}/w/${ws.id}`);
    await page.waitForURL(`${web.origin}/login`);
  });

  await t.test("AC-IDN-026 somebody signed in keeps their own session and sees no demo banner", async () => {
    const { page } = await open({ as: sam });
    let started = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/auth/demo")) started += 1;
    });
    await page.goto(`${web.origin}/login#demo`);
    await page.waitForURL(/\/w\//);
    await page.getByRole("heading", { level: 1 }).waitFor();
    assert.equal(await banner(page).count(), 0);
    assert.equal(started, 0);
  });

  await t.test("AC-IDN-019 without the setting neither page mentions a demo, and the address does nothing", async () => {
    process.env.DEMO_VISITOR_EMAIL = "";
    const plain = await startWeb(port);
    cleanup.push(() => plain.close());
    const { page } = await open();
    for (const path of ["/", "/login#demo"]) {
      await page.goto(`${plain.origin}${path}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      assert.equal(await page.getByText("Try the demo").count(), 0, path);
    }
    await page.getByRole("button", { name: "Sign in" }).waitFor();
  });
});
