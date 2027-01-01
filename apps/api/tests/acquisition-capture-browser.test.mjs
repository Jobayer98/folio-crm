import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { EventConsumer } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const sign = (secret, timestamp, body) => `v1=${createHmac("sha256", Buffer.from(secret, "utf8")).update(`${timestamp}.${body}`).digest("hex")}`;
const unavailable = () => ({
  status: 503,
  contentType: "application/json",
  body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }),
});

// TC-ACQ-006 (submissions and lead panel part) AC-ACQ-011, AC-ACQ-015: what deliveries became, on the connection page
// and on the lead page, with the viewer's visibility, the states, 390 px and the keyboard.
test("TC-ACQ-006 submissions and How this lead arrived in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_acquisition_capture_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const other = await user("Oscar Other");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: other, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;

  const call = await client(base);
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const at = (template, values = {}) => template.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...values })[key]);

  // A webhook with an active source whose leads go to the rep.
  const hook = await call("POST", "/api/v1/workspaces/{workspaceId}/integrations/connections/webhook", {
    path: at("/api/v1/workspaces/{workspaceId}/integrations/connections/webhook"),
    as: owner,
    body: { displayName: "Website form" },
    headers: { "Idempotency-Key": randomUUID() },
  });
  const connectionId = hook.body.data.connection.id;
  const source = await call("POST", "/api/v1/workspaces/{workspaceId}/capture-sources", {
    path: at("/api/v1/workspaces/{workspaceId}/capture-sources"),
    as: owner,
    body: { connectionId, displayName: "Website enquiries", leadSource: "WEBSITE", defaultOwnerMembershipId: repId },
    headers: { "Idempotency-Key": randomUUID() },
  });
  const sourceId = source.body.data.id;
  await call("POST", "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/mappings", {
    path: at("/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/mappings", { sourceId }),
    as: owner,
    body: { expectedVersion: 1, rules: [{ from: "name", to: "fullName" }, { from: "email", to: "email" }, { from: "campaign", to: "attribution.utmCampaign" }] },
  });
  await call("POST", "/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/activate", {
    path: at("/api/v1/workspaces/{workspaceId}/capture-sources/{sourceId}/activate", { sourceId }),
    as: owner,
    body: { expectedVersion: 2 },
  });
  const deliver = async (payload) => {
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await fetch(`${base}${hook.body.data.connection.intakePath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Folio-Timestamp": timestamp, "Folio-Signature": sign(hook.body.data.signingSecret, timestamp, body) },
      body,
    });
    assert.equal(res.status, 200);
  };
  const consumer = app.get(EventConsumer);
  const drain = async () => {
    for (const [type, handler] of [["platform.inbound-received", "platform.inbound-process"], ["integrations.delivery-received", "acquisition.lead-capture"]]) {
      const { rows } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)`,
        [type, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  // Someone already known: a lead the Owner holds and a contact the rep holds, both with the same email.
  const { rows: [known] } = await admin.query(
    "insert into leads (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Mei', 'Tanaka', 'mei@example.com', $2) returning id",
    [ws.id, ownerId],
  );
  const { rows: [contact] } = await admin.query(
    "insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Mei', 'Tanaka-Contact', 'mei@example.com', $2) returning id",
    [ws.id, repId],
  );
  await deliver({ name: "Jordan Ellis", email: "jordan@example.com", campaign: "winter-catalog" });
  await deliver({ name: "Mei Tanaka", email: "mei@example.com" });
  await deliver({ name: "", email: "nobody@example.com" });
  await drain();
  const { rows: [jordan] } = await admin.query("select id from leads where email = 'jordan@example.com'");
  const { rows: [mei] } = await admin.query("select id from leads where email = 'mei@example.com' and id <> $1", [known.id]);
  // The API calls above carry the default test origin; the browser's origin applies from here on.
  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const connectionPage = `${web.origin}/w/${ws.id}/settings/integrations/${connectionId}`;
  const leadPage = (id) => `${web.origin}/w/${ws.id}/leads/${id}`;
  const panel = (page) => page.getByRole("region", { name: "How this lead arrived" });

  await t.test("the connection page lists what each submission became, without its content", async () => {
    const page = await open(owner);
    await page.goto(connectionPage);
    const table = page.getByRole("table", { name: "Recent submissions" });
    await table.waitFor();
    await table.getByRole("row", { name: /Lead created Jordan Ellis/ }).waitFor();
    await table.getByRole("row", { name: /Lead created Mei Tanaka possible duplicate/ }).waitFor();
    await table.getByRole("row", { name: /Rejected No last name in the enquiry, so no lead was created\./ }).waitFor();
    assert.ok(!(await table.textContent()).includes("nobody@example.com"), "no submitted value");
    await snap(page, "capture-submissions");
    await table.getByRole("link", { name: "Jordan Ellis" }).click();
    await page.waitForURL(leadPage(jordan.id));
    await panel(page).waitFor();
    await page.context().close();
  });

  await t.test("AC-ACQ-011 the lead page shows the source, times and campaign to those who can see the lead", async () => {
    const page = await open(rep);
    await page.goto(leadPage(jordan.id));
    const area = panel(page);
    await area.getByText("Website enquiries").waitFor();
    await area.getByText("Custom webhook").waitFor();
    await area.getByText("UTM campaign").waitFor();
    await area.getByText("winter-catalog").waitFor();
    await area.getByText("Received").waitFor();
    await snap(page, "lead-arrival");
    await page.context().close();

    const outsider = await open(other);
    await outsider.goto(leadPage(jordan.id));
    await outsider.getByRole("heading", { name: "Page not found" }).or(outsider.getByText(/no longer available|not found/i).first()).waitFor();
    assert.equal(await panel(outsider).count(), 0);
    await outsider.context().close();
  });

  await t.test("duplicates are listed only where the viewer can see them", async () => {
    const page = await open(owner);
    await page.goto(leadPage(mei.id));
    const area = panel(page);
    await area.getByRole("heading", { name: "Possible duplicates" }).waitFor();
    await area.getByRole("link", { name: "Mei Tanaka", exact: true }).waitFor();
    await area.getByRole("link", { name: "Mei Tanaka-Contact" }).waitFor();
    await page.context().close();

    const repPage = await open(rep);
    await repPage.goto(leadPage(mei.id));
    const repArea = panel(repPage);
    await repArea.getByRole("link", { name: "Mei Tanaka-Contact" }).waitFor();
    assert.equal(await repArea.getByRole("link", { name: "Mei Tanaka", exact: true }).count(), 0, "the Owner's lead is hidden");
    await repPage.context().close();
  });

  await t.test("a lead typed by hand shows no panel", async () => {
    const page = await open(owner);
    await page.goto(leadPage(known.id));
    await page.getByRole("heading", { name: "Details" }).waitFor();
    await page.waitForLoadState("networkidle");
    assert.equal(await panel(page).count(), 0);
    await page.context().close();
  });

  await t.test("the panel's loading and failed states; the rest of the lead page still shows", async () => {
    const page = await open(owner);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/leads/*/submissions", async (route) => {
      await held;
      return route.continue();
    });
    await page.goto(leadPage(jordan.id));
    await panel(page).getByText("Loading how this lead arrived").waitFor({ state: "attached" });
    assert.equal(await panel(page).getAttribute("aria-busy"), "true");
    await page.getByRole("heading", { name: "Details" }).waitFor();
    release();
    await panel(page).getByText("winter-catalog").waitFor();
    await page.context().close();

    const failing = await open(owner);
    await failing.route("**/leads/*/submissions", (route) => route.fulfill(unavailable()));
    await failing.goto(leadPage(jordan.id));
    const retry = panel(failing).getByRole("button", { name: /Try again/ });
    await retry.waitFor({ timeout: 20000 });
    await failing.unroute("**/leads/*/submissions");
    await retry.click();
    await panel(failing).getByText("winter-catalog").waitFor();
    await failing.context().close();
  });

  await t.test("keyboard: a duplicate's link is reached with Tab and opens with Enter", async () => {
    const page = await open(owner);
    await page.goto(leadPage(mei.id));
    const link = panel(page).getByRole("link", { name: "Mei Tanaka-Contact" });
    await link.waitFor();
    for (let step = 0; step < 80 && !(await link.evaluate((node) => node === document.activeElement)); step += 1) await page.keyboard.press("Tab");
    assert.ok(await hasFocus(link), "reached by Tab");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${web.origin}/w/${ws.id}/contacts/${contact.id}`);
    await page.context().close();
  });

  await t.test("390 px: the lead panel and the submissions fit", async () => {
    const page = await open(owner, 390);
    await page.goto(leadPage(mei.id));
    await panel(page).getByRole("heading", { name: "Possible duplicates" }).waitFor();
    assert.ok(await fits(page), "lead page fits");
    await snap(page, "lead-arrival-390");
    await page.goto(connectionPage);
    await page.getByRole("table", { name: "Recent submissions" }).waitFor();
    assert.ok(await fits(page), "connection page fits");
    await snap(page, "capture-submissions-390");
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
