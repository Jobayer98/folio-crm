import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { JobQueues } from "../dist/platform/public.js";
import { startConsole } from "./operator-stack.mjs";
import { focusWithin, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const HOUR = 3_600_000;
const REASON = "Queued twice by mistake";

// TC-OPS-008, the pages of system health, background jobs and webhook logs in Chromium. What the server does is tested
// in operator-health and operator-operations.
test("TC-OPS-008 system health, jobs and webhook logs in the platform admin", async (t) => {
  const { app, admin, adminOrigin, operator, entries, user, workspace, cleanup } = await startConsole(t, "folio_operator_operations_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who, viewport = { width: 1440, height: 900 }) {
    const context = await chrome.newContext({ viewport, reducedMotion: "reduce", acceptDownloads: true });
    context.setDefaultTimeout(10_000);
    await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const go = (page, path) => page.goto(adminOrigin + path);
  const at = (page) => new URL(page.url());
  const ready = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const metric = (page, region, name) => page.getByRole("region", { name: region }).locator(".metric").filter({ has: page.getByText(name, { exact: true }) }).locator(".v");
  const has = (locator, text) => locator.filter({ hasText: text }).waitFor();
  const gone = (locator) => locator.waitFor({ state: "detached" });

  const mina = await operator("Operations Admin", "Mina Hart");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const billing = await operator("Billing Admin", "Bea Lind");
  const owner = await user("Olga Owner");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }]);
  const queues = app.get(JobQueues);

  await t.test("without measurements the page says so and shows no invented figure", async () => {
    const page = await open(viewer);
    await go(page, "/health");
    await page.getByText("Nothing is measured right now.").waitFor();
    await page.getByText("Nothing has been checked yet.").waitFor();
    assert.equal(await metric(page, "Key figures", "API availability").textContent(), "—");
    assert.equal(await page.getByText("No requests measured").count(), 2);
    await page.getByText("No incidents", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Run checks" }).count(), 0, "a viewer changes nothing");
    await shot(page, "health-empty");
    await page.context().close();
  });

  // Ninety days of checks with one bad day, an open incident and a closed one, and traffic over the last day.
  await admin.query(
    `insert into health_samples (component, state, duration_ms, error_code, checked_at, slot)
     select c, case when c = 'redis' and d = 12 then 'DOWN' when c = 'webhooks' and d = 0 then 'DEGRADED' when c = 'workers' and d in (3, 40) then 'DEGRADED' else 'OPERATIONAL' end,
       case when c in ('postgres', 'redis', 'web') then 12 end, case when c = 'redis' and d = 12 then 'ECONNREFUSED' when c = 'webhooks' and d = 0 then 'DELIVERIES_LATE' end, now() - make_interval(days => d, mins => 1), now() - make_interval(days => d, mins => 1)
     from unnest(array['api', 'web', 'postgres', 'redis', 'workers', 'webhooks']) c, generate_series(0, 80) d`,
  );
  await admin.query(
    `insert into health_traffic (measured_at, requests, errors, durations)
     select now() - make_interval(mins => n * 10), 100, case when n between 60 and 66 then 9 else 0 end, array[20, 30, 20, 15, 5 + (n % 7), 5, 5 - (n % 5), 0, 0, 0, 0]
     from generate_series(1, 143) n where n not between 90 and 100`,
  );
  const incident = async (component, title, status, hours, resolved) => {
    const { rows: [{ id }] } = await admin.query("insert into incidents (component, title, status, started_at, resolved_at) values ($1, $2, $3, now() - make_interval(hours => $4), $5) returning id", [component, title, status, hours, resolved ? new Date(Date.now() - (hours - 2) * HOUR) : null]);
    await admin.query("insert into incident_updates (incident_id, status, message, created_at) values ($1, 'INVESTIGATING', 'Two checks in a row failed.', now() - make_interval(hours => $2))", [id, hours]);
    return id;
  };
  const openId = await incident("webhooks", "Webhook processing is failing", "INVESTIGATING", 1, false);
  await incident("redis", "Redis is not answering", "RESOLVED", 12 * 24, true);

  await t.test("AC-OPS-037: the page shows state, figures, charts with their table, and the 90-day strips", async () => {
    const page = await open(mina);
    await go(page, "/health");
    await page.getByText("Webhook processing works only in part.").waitFor();
    await page.getByText("1 open incident: Webhook processing is failing.").waitFor();
    await ready(page);
    assert.match(await metric(page, "Key figures", "Latency p95").textContent(), /^[\d,.]+ ms$/);
    assert.equal(await page.locator('.uptime[aria-label^="Redis"]').getAttribute("aria-label"), "Redis: 81 days measured in the last 90, 1 with problems");
    assert.equal(await page.locator('.uptime i[data-state="NONE"]').count(), 9 * 6 + 90, "what was not measured is grey");
    const chart = page.getByRole("region", { name: "API latency" });
    await chart.getByRole("img", { name: "API latency, last 24 hours" }).waitFor();
    assert.ok((await chart.locator(".chart-line").first().getAttribute("d")).split("M").length > 2, "a gap where nothing was measured");
    await chart.locator(".chart").hover({ position: { x: 300, y: 100 } });
    await has(chart.locator(".chart-tip"), /p50.*p95/s);
    await shot(page, "health");
    await chart.getByRole("button", { name: "Show table" }).click();
    await chart.getByRole("columnheader", { name: "p95" }).waitFor();
    await chart.getByRole("button", { name: "Show chart" }).click();
    await page.getByRole("button", { name: "7 days" }).click();
    await page.waitForURL(/range=7d/);
    await page.getByRole("img", { name: "API latency, last 7 days" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "7 days" }).getAttribute("aria-pressed"), "true");
    await page.reload();
    await page.getByRole("img", { name: "Error rate, last 7 days" }).waitFor();
    await page.context().close();
  });

  await t.test("an incident opens beside the page, at an address of its own", async () => {
    const page = await open(viewer);
    await go(page, "/health");
    await page.getByRole("button", { name: "View incident" }).click();
    const drawer = page.getByRole("dialog", { name: "Incident" });
    await drawer.getByText("Two checks in a row failed.").waitFor();
    assert.equal(at(page).searchParams.get("incident"), openId);
    await settled(drawer);
    await shot(page, "health-incident");
    await page.keyboard.press("Escape");
    await gone(drawer);
    assert.equal(at(page).search, "");
    await page.goBack();
    await drawer.waitFor();
    await go(page, `/health?incident=${randomUUID()}`);
    await page.getByText("Incident not found").waitFor();
    await page.context().close();
  });

  await t.test("run checks says what it did, and a failure stays on the page", async () => {
    const page = await open(mina);
    await go(page, "/health");
    await ready(page);
    await page.route("**/operator/health/checks", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) }), { times: 1 });
    await page.getByRole("button", { name: "Run checks" }).click();
    await page.getByText("The checks did not run").waitFor();
    await page.getByRole("button", { name: "Run checks" }).click();
    await page.getByText("Checks finished").waitFor();
    assert.equal((await entries("action = 'health.check'")).length, 1);
    await page.context().close();
  });

  // Nothing works these queues off: the jobs stay as they are put.
  const add = (name, id, { delay = 0, ...data } = {}) => queues.schedule({ name, jobId: id, runAt: new Date(Date.now() + delay), data: { workspaceId: ws.id, ...data } });
  const { rows: [{ id: exportId }] } = await admin.query("insert into export_jobs (workspace_id, entity, query, columns, status, row_count, file_name, created_by_membership_id) values ($1, 'LEAD', '{}', '[\"email\"]', 'RUNNING', 3, 'leads.csv', $2) returning id", [ws.id, ws.memberships[0]]);
  await add("engagement.reminder-delivery", "reminder-now", { delay: 5 * HOUR, reminderId: randomUUID(), generation: 1 });
  for (let n = 0; n < 9; n += 1) await add("engagement.reminder-delivery", `reminder-${n}`, { delay: (n + 6) * HOUR, reminderId: randomUUID(), generation: 1 });

  await queues.repeat("test.nightly", "0 3 * * *");
  await add("customers.merge", "merge-1", { mergeId: randomUUID() });
  await add("data-transfer.export", `export.${exportId}`, { exportId });

  await t.test("AC-OPS-039: a job is cancelled with a reason from the list, and its page keeps what is known", async () => {
    const page = await open(mina);
    await go(page, "/jobs");
    await has(metric(page, "Jobs by status", "Pending"), "2");
    await has(metric(page, "Jobs by status", "Delayed"), "11");
    await row(page, `export.${exportId}`).waitFor();
    await ready(page);
    await shot(page, "jobs");
    await page.getByRole("button", { name: "Actions for customers.merge merge-1" }).click();
    await settled(page.getByRole("menu"));
    assert.deepEqual(await page.getByRole("menuitem").allInnerTexts(), ["View job"], "a merge cannot be cancelled, and pending work not retried");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Actions for data-transfer\.export/ }).click();
    await settled(page.getByRole("menu"));
    await page.getByRole("menuitem", { name: "Cancel job" }).click();
    const dialog = page.getByRole("dialog", { name: "Cancel this job?" });
    await focusWithin(dialog);
    await dialog.getByRole("button", { name: "Cancel job" }).click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    await dialog.getByLabel("Reason").fill(REASON);
    await shot(page, "jobs-cancel");
    await dialog.getByRole("button", { name: "Cancel job" }).click();
    await page.getByText("Job cancelled").waitFor();
    await has(row(page, `export.${exportId}`), "Cancelled");
    await has(metric(page, "Jobs by status", "Pending"), "1");
    assert.equal((await admin.query("select status from export_jobs where id = $1", [exportId])).rows[0].status, "FAILED");
    await row(page, `export.${exportId}`).getByRole("link").click();
    await page.waitForURL(/\/jobs\/jobs\/export\.|\/jobs\/long-jobs\/export\./);
    await page.getByText("Cancelled by Mina Hart").waitFor();
    await page.getByText(new RegExp(REASON)).waitFor();
    await page.getByText("A cancelled job keeps no data.").waitFor();
    await page.context().close();
  });

  await t.test("a delayed job runs now; someone faster is told about, and the page follows", async () => {
    const page = await open(mina);
    await go(page, "/jobs/jobs/reminder-now");
    await page.getByRole("heading", { name: /engagement\.reminder-delivery/ }).waitFor();
    await page.getByRole("rowheader", { name: "generation" }).waitFor();
    await has(page.getByRole("region", { name: "Data" }).locator("tr").filter({ hasText: "workspaceId" }), ws.id);
    await ready(page);
    await shot(page, "job");
    await page.getByRole("button", { name: "Run now" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Run now" }).click();
    await page.getByText("Job queued again").waitFor();
    await has(page.getByRole("heading", { level: 1 }), "Pending");
    await page.getByText("Retried by Mina Hart").waitFor();
    assert.equal(await page.getByRole("button", { name: "Run now" }).count(), 0);

    await page.getByRole("button", { name: "Cancel job" }).click();
    await (await queues.queue("jobs").getJob("reminder-now")).remove();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Cancel job" }).click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(await dialog.getByLabel("Reason").inputValue(), REASON, "what was typed stays");
    await page.context().close();
  });

  await t.test("a viewer reads jobs only; a job that is gone and a list that fails say so", async () => {
    const page = await open(viewer);
    await go(page, "/jobs/jobs/reminder-1");
    await page.getByRole("heading", { name: /engagement/ }).waitFor();
    for (const name of ["Run now", "Retry", "Cancel job"]) assert.equal(await page.getByRole("button", { name }).count(), 0, name);
    // The ID of a schedule holds colons.
    await go(page, "/jobs?search=nightly");
    await row(page, "test.nightly").getByRole("link").click();
    await page.getByRole("heading", { name: /test\.nightly/ }).waitFor();
    await page.getByText("Platform", { exact: true }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: /test\.nightly/ }).waitFor();
    await go(page, "/jobs/jobs/never-was");
    await page.getByText("Job not found").waitFor();
    await go(page, "/jobs/nowhere/x");
    await page.getByText("Job not found").waitFor();
    await go(page, "/jobs?status=dead");
    await page.getByText("No matches").waitFor();
    const down = (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) });
    await page.route("**/operator/jobs*", down);
    await go(page, "/jobs");
    await page.getByText("The counts did not load.").waitFor();
    await page.getByText("This did not load").waitFor();
    await shot(page, "jobs-error");
    await page.unroute("**/operator/jobs*", down);
    await page.getByRole("button", { name: "Try again" }).first().click();
    await has(metric(page, "Jobs by status", "Delayed"), "10");
    await page.context().close();
  });

  const deliver = async (status, { payload = JSON.stringify({ name: "Jane Doe", email: "jane@example.com", answers: [1, 2] }), error = null, minutes = 5 } = {}) =>
    (await admin.query(
      `insert into inbound_deliveries (workspace_id, source, external_id, payload, payload_expires_at, status, error_code, attempts, received_at, processed_at)
       values ($1, 'hook.custom-webhook', $2, $3, now() + interval '6 days', $4, $5, 1, now() - make_interval(mins => $6), case when $4 <> 'RECEIVED' then now() - make_interval(mins => $6) + interval '340 milliseconds' end) returning id`,
      [ws.id, randomUUID(), payload && Buffer.from(payload), status, error, minutes],
    )).rows[0].id;
  const failed = await deliver("FAILED", { error: "PROCESSING_FAILED", minutes: 1 });
  const expired = await deliver("PROCESSED", { payload: null, minutes: 40 });
  await deliver("REJECTED", { error: "CONNECTION_INACTIVE", minutes: 90 });
  for (let n = 0; n < 8; n += 1) await deliver("PROCESSED", { minutes: 100 + n * 37 });

  await t.test("AC-OPS-040, AC-OPS-041: a delivery opens beside the log without its content, and is replayed", async () => {
    const page = await open(mina);
    await go(page, "/webhooks");
    await has(metric(page, "Deliveries by status", "Deliveries"), "11");
    await has(metric(page, "Deliveries by status", "Processed"), "81.81%");
    await ready(page);
    await shot(page, "webhooks");
    await page.getByRole("link", { name: /Deliveries by status|Failed/ }).first().click();
    await page.waitForURL(/status=FAILED/);
    await row(page, failed).getByRole("link").click();
    const drawer = page.getByRole("dialog", { name: "Webhook delivery" });
    await drawer.getByRole("rowheader", { name: "email" }).waitFor();
    assert.equal(at(page).pathname, `/webhooks/${failed}`);
    assert.ok(!(await drawer.textContent()).toLowerCase().includes("jane"));
    await settled(drawer);
    await shot(page, "webhook");
    await drawer.getByRole("button", { name: "Replay delivery" }).click();
    const dialog = page.getByRole("dialog", { name: "Replay this delivery?" });
    await dialog.getByText("processed again for Northwind Studio").waitFor();
    await dialog.getByRole("button", { name: "Replay", exact: true }).click();
    await page.getByText("Delivery replayed").waitFor();
    await page.waitForURL((url) => url.pathname !== `/webhooks/${failed}`);
    await drawer.getByRole("link", { name: failed }).waitFor();
    await drawer.getByText("It can be replayed once it is processed.").waitFor();
    assert.equal(at(page).searchParams.get("status"), "FAILED", "the list keeps its filter");
    await page.keyboard.press("Escape");
    await gone(drawer);
    assert.equal(at(page).pathname, "/webhooks");
    await page.context().close();
  });

  await t.test("what cannot be replayed says why, and the log downloads as CSV", async () => {
    const page = await open(mina);
    await go(page, `/webhooks/${expired}`);
    const drawer = page.getByRole("dialog", { name: "Webhook delivery" });
    await drawer.getByText("Its content was deleted, so it cannot be processed again.").waitFor();
    assert.equal(await drawer.getByRole("button", { name: /Replay/ }).count(), 0);
    await page.keyboard.press("Escape");
    await gone(drawer);
    // From the menu the content is not known yet: the server's refusal shows in the dialog.
    await page.getByRole("button", { name: `Actions for Custom webhook ${expired}` }).click();
    await settled(page.getByRole("menu"));
    await page.getByRole("menuitem", { name: "Replay" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Replay", exact: true }).click();
    await page.getByRole("dialog").getByText(/content of this delivery has been deleted/).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Source" }).click();
    await page.getByRole("checkbox", { name: "Custom webhook" }).click();
    await page.waitForURL(/source=hook\.custom-webhook/);
    await page.keyboard.press("Escape");
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    assert.match(file.suggestedFilename(), /^webhooks-\d{4}-\d\d-\d\d\.csv$/);
    assert.equal(readFileSync(await file.path(), "utf8").trim().split("\n").length, 13);
    await go(page, `/webhooks/${randomUUID()}`);
    await page.getByText("Delivery not found").waitFor();
    await page.context().close();
  });

  await t.test("without operations.view the pages are refused and not in the navigation", async () => {
    const page = await open(billing);
    for (const path of ["/health", "/jobs", "/jobs/jobs/x", "/webhooks"]) {
      await go(page, path);
      await page.getByText("Access denied").waitFor();
      await page.getByText("operations.view").waitFor();
    }
    assert.equal(await page.getByRole("link", { name: "System Health" }).count(), 0);
    await page.context().close();
  });

  await t.test("every page fits from 390 to 1440 px and names its controls", async () => {
    const pages = [["/health", "health"], ["/jobs", "jobs"], ["/jobs/jobs/reminder-1", "job"], ["/webhooks", "webhooks"], [`/webhooks/${failed}`, "webhook"]];
    for (const width of [390, 768, 1024, 1440]) {
      const page = await open(mina, { width, height: 900 });
      for (const [path, name] of pages) {
        await go(page, path);
        await page.getByRole("heading", { level: 1 }).or(page.getByRole("dialog")).first().waitFor();
        await ready(page);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} at ${width}`);
        const nameless = await page.evaluate(() => [...document.querySelectorAll("button, a, input, select")].filter((node) => node.checkVisibility() && !(node.getAttribute("aria-label") || node.textContent.trim() || node.labels?.length)).map((node) => node.outerHTML.slice(0, 120)));
        assert.deepEqual(nameless, [], path);
        await shot(page, `${name}-${width}`);
      }
      await page.context().close();
    }
  });

  assert.deepEqual(problems, []);
});
