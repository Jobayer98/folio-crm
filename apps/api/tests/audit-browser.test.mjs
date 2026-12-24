import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// Every action and kind of record that the API writes has words on the page, so a new one cannot show up as a code.
test("TC-AUD-004 every audited action has a sentence", () => {
  const labels = readFileSync(new URL("../../web/features/audit/labels.ts", import.meta.url), "utf8");
  const source = fileURLToPath(new URL("../src", import.meta.url));
  const written = new Set();
  for (const file of readdirSync(source, { recursive: true }).filter((name) => name.endsWith(".ts"))) {
    const text = readFileSync(join(source, file), "utf8");
    if (!/import \{[^}]*\bappend\b[^}]*\} from "\.\.\/audit\/public\.js"/.test(text)) continue;
    for (const [, line] of text.matchAll(/action:([^\n]*)/g)) for (const [, action] of line.matchAll(/"([a-z-]+\.[a-z-]+)"/g)) written.add(action);
    for (const [, type] of text.matchAll(/entityType: "([a-z-]+)"/g)) written.add(type);
  }
  assert.ok(written.size > 60, `found only ${written.size}`);
  const known = new Set([...labels.matchAll(/^ {2}"?([a-z-]+(?:\.[a-z-]+)?)"?: "/gm)].map(([, name]) => name));
  assert.deepEqual([...written].filter((name) => !known.has(name)), []);
});

// TC-AUD-004 Browser: the audit log page. Who may open it, entries with their details, old and new values in words,
// text that looks like markup, filters in the address, paging, nothing found (AC-AUD-012), failure, and 320 to 1440 px.
test("TC-AUD-004 the audit log in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_audit_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const manager = await user("Max Manager");
  const gone = await user("Gil Gone");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: manager, role: "MANAGER" }, { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const [ownerId, repId, , goneId] = ws.memberships;
  await admin.query("update workspaces set currency = 'GBP', timezone = 'America/New_York' where id = $1", [ws.id]);
  const send = async (method, path, template, body, as = owner) => {
    const res = await call(method, `/api/v1/workspaces/{workspaceId}${template}`, { path: `/api/v1/workspaces/${ws.id}${path}`, as, body, headers: { Origin: web.origin } });
    assert.ok(res.status < 300, JSON.stringify(res.body));
    return res.body.data;
  };
  const write = (at, action, entityType, changes, actor = ownerId, entityId = randomUUID()) =>
    admin.query(
      `insert into audit_logs (workspace_id, occurred_at, actor_type, actor_membership_id, action, entity_type, entity_id, changes) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [ws.id, at, actor ? "MEMBER" : "SYSTEM", actor, action, entityType, entityId, changes],
    );

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const base = `${web.origin}/w/${ws.id}/settings/audit`;
  const param = (page, name) => new URL(page.url()).searchParams.get(name);
  const page = await open(owner);
  const entries = page.getByRole("region", { name: "Audit log entries" });
  const details = async (action) => {
    await entries.getByRole("button", { name: `Details: ${action}` }).first().click();
    const list = entries.locator("dl");
    await list.waitFor();
    return Object.fromEntries(await list.locator(":scope > div").evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent.trim()))));
  };

  await t.test("AC-AUD-012: an empty log says so", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings`);
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Audit log" }).click();
    await page.getByRole("heading", { name: "No activity recorded yet." }).waitFor();
    assert.equal(await page.title(), "Audit log · Folio CRM");
  });

  // Made through the product, so that the page meets what the API really records.
  const line = await send("POST", "/pipelines", "/pipelines", {
    name: "New business",
    stages: [{ name: "New", category: "OPEN", probability: 10 }, { name: "Proposal", category: "OPEN", probability: 50 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }],
  });
  const stage = Object.fromEntries(line.stages.map((one) => [one.name, one.id]));
  const company = await send("POST", "/companies", "/companies", { name: "<img src=x onerror=alert(1)>", address: "1 Private Road" });
  let deal = await send("POST", "/deals", "/deals", { title: "Cold-chain pilot", amount: "38000.00", pipelineId: line.id, stageId: stage.New, companyId: company.id, expectedCloseDate: "2027-01-31" });
  deal = await send("PATCH", `/deals/${deal.id}`, "/deals/{dealId}", { expectedVersion: deal.version, amount: "42750.00" });
  deal = await send("POST", `/deals/${deal.id}/move`, "/deals/{dealId}/move", { expectedVersion: deal.version, targetStageId: stage.Proposal });
  await send("POST", `/deals/${deal.id}/move`, "/deals/{dealId}/move", { expectedVersion: deal.version, targetStageId: stage.Lost, lostReason: "They chose somebody cheaper" });
  await send("POST", "/leads", "/leads", { lastName: "Pritchard", email: "pritchard@example.test", source: "WALK_IN" }, rep);

  await t.test("entries in words, with old and new values", async () => {
    await page.goto(base);
    await entries.getByRole("row", { name: /Created a lead/ }).waitFor();
    const lead = entries.getByRole("row", { name: /Created a lead/ });
    await lead.getByText("Rae Rep", { exact: true }).waitFor();
    await lead.getByRole("link", { name: "Pritchard" }).waitFor();
    assert.deepEqual(await details("Changed a deal"), { Amount: "From £38,000.00 to £42,750.00" });
    await page.goto(base);
    assert.deepEqual(await details("Moved a deal to another stage"), { Stage: "From New to Proposal" });
    await page.goto(base);
    assert.deepEqual(await details("Marked a deal as lost"), {
      Stage: "From Proposal to Lost", "Closing amount": "From Empty to £42,750.00", "Reason for losing": "Changed. The text itself is not kept here.",
    });
    assert.equal(await page.getByText("somebody cheaper").count(), 0);
    await entries.getByText(/^Reference: /).waitFor();
    await snap(page, "audit-1440");
    await page.goto(base);
    assert.deepEqual(await details("Created a deal"), {
      Title: "Cold-chain pilot", Amount: "£38,000.00", Pipeline: "New business", Stage: "New", Owner: "Sam Lee", Company: "Open company", "Expected close date": "31 Jan 2027",
    });
    await page.goto(base);
    assert.equal((await details("Created a lead")).Source, "Walk in");
  });

  await t.test("recorded text is shown as text", async () => {
    await page.goto(`${base}?type=company`);
    const created = await details("Created a company");
    assert.equal(created.Name, "<img src=x onerror=alert(1)>");
    assert.equal(created.Address, "Changed. The text itself is not kept here.");
    assert.equal(await page.locator('img[src="x"]').count(), 0);
  });

  await t.test("one record's history, and back", async () => {
    await page.goto(base);
    await details("Changed a deal");
    await entries.getByRole("button", { name: "Only this deal" }).click();
    await page.getByText("Showing one deal only.").waitFor();
    await entries.getByRole("row", { name: /Created a lead/ }).waitFor({ state: "detached" });
    assert.deepEqual([param(page, "type"), param(page, "record")], ["deal", deal.id]);
    assert.equal(await entries.getByRole("button", { name: /^Details: / }).count(), 4);
    await page.reload();
    await page.getByRole("button", { name: "Show all" }).click();
    assert.deepEqual([param(page, "type"), param(page, "record")], ["deal", null]);
    await entries.getByRole("link", { name: "Cold-chain pilot" }).first().click();
    await page.waitForURL(new RegExp(`/deals/${deal.id}`));
  });

  await t.test("filters by kind, member and day", async () => {
    // 8 March 2026 in New York runs from 05:00 UTC to 04:00 UTC the next day.
    await write("2026-03-08T04:59:59Z", "team.created", "team", { name: "Too early" });
    await write("2026-03-08T05:00:00Z", "team.created", "team", { name: "First moment" }, goneId);
    await write("2026-03-09T03:59:59Z", "task.created", "task", { title: "Onboard: Harbor", dueAt: "2026-03-10T13:30:00Z" }, null);
    await write("2026-03-09T04:00:00Z", "team.created", "team", { name: "Too late" });
    await page.goto(base);
    await page.getByLabel("From", { exact: true }).fill("2026-03-08");
    await page.getByLabel("To", { exact: true }).fill("2026-03-08");
    await entries.getByText("System", { exact: true }).waitFor();
    await entries.getByText("(deactivated)").waitFor();
    await entries.getByText("Too late").waitFor({ state: "detached" });
    assert.equal(await entries.getByRole("button", { name: /^Details: / }).count(), 2);
    assert.deepEqual(await details("Created a task"), { Title: "Onboard: Harbor", Due: "10 Mar 2026, 9:30 AM EDT" });
    await choose(page, page.getByRole("search", { name: "Filter the audit log" }), "Member", "Gil", /Gil Gone \(deactivated\)/);
    await entries.getByText("System", { exact: true }).waitFor({ state: "detached" });
    await entries.getByText("First moment").waitFor();
    await pick(page, page.getByLabel("Kind of record", { exact: true }), "Deal");
    await page.getByRole("heading", { name: "Nothing matches these filters" }).waitFor();
    assert.deepEqual(["type", "member", "from", "to"].map((name) => param(page, name)), ["deal", goneId, "2026-03-08", "2026-03-08"]);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await entries.getByRole("row", { name: /Created a lead/ }).waitFor();

    await page.getByLabel("From", { exact: true }).fill("2026-03-09");
    await page.getByLabel("To", { exact: true }).fill("2026-03-08");
    await page.getByText("Choose an end date on or after the start date.").waitFor();
    assert.equal(param(page, "to"), null, "an impossible period is not asked for");
    for (const bad of ["?type=nonsense", "?record=1&member=2", "?from=2026-02-30&to=yesterday"]) {
      await page.goto(`${base}${bad}`);
      await entries.getByRole("row", { name: /Created a lead/ }).waitFor();
    }
  });

  await t.test("older entries on demand", async () => {
    await admin.query(
      `insert into audit_logs (workspace_id, occurred_at, actor_type, actor_membership_id, action, entity_type, entity_id, changes)
       select $1, '2025-01-01T12:00:00Z'::timestamptz + n * interval '1 minute', 'MEMBER', $2, 'reminder.scheduled', 'reminder', gen_random_uuid(), '{}' from generate_series(1, 30) n`,
      [ws.id, repId],
    );
    await page.goto(`${base}?type=reminder`);
    const shown = entries.getByRole("button", { name: /^Details: / });
    await shown.nth(24).waitFor();
    assert.equal(await shown.count(), 25);
    await page.getByRole("button", { name: "Load older entries" }).click();
    await shown.nth(29).waitFor();
    assert.equal(await shown.count(), 30);
    assert.equal(await page.getByRole("button", { name: "Load older entries" }).count(), 0);
  });

  await t.test("AC-AUD-009: a Manager and a Rep have no tab, and the address shows them nothing", async () => {
    for (const who of [manager, rep]) {
      const other = await open(who);
      const asked = [];
      other.on("request", (request) => request.url().includes("/audit?") && request.url().includes("/api/") && asked.push(request.url()));
      await other.goto(base);
      await other.getByText("Only owners and admins of this workspace can see the audit log.").waitFor();
      assert.equal(await other.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Audit log" }).count(), 0);
      assert.deepEqual(asked, []);
      await other.context().close();
    }
  });

  await t.test("loading, and failure with retry", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/api/v1/workspaces/*/audit?*", async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-audit" } }) });
    });
    await page.goto(base);
    await page.getByRole("status").getByText("Loading the audit log").waitFor();
    release();
    await page.getByText("Reference: req-audit").waitFor();
    await page.unroute("**/api/v1/workspaces/*/audit?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await entries.getByRole("row", { name: /Created a lead/ }).waitFor();
  });

  await t.test("every width, with long values", async () => {
    await write(new Date(Date.now() + 1000).toISOString(), "company.updated", "company", { name: { old: "x".repeat(200), new: "Harbor ".repeat(28).trim() } });
    for (const width of [320, 375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(base);
      await details("Changed a company");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `overflows by ${overflow}px at ${width}px`);
      const tab = await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Audit log" }).boundingBox();
      assert.ok(tab.x >= 0 && tab.x + tab.width <= width, `the open tab is on screen at ${width}px`);
      await snap(page, `audit-long-${width}`);
    }
  });

  assert.deepEqual(errors, []);
});
