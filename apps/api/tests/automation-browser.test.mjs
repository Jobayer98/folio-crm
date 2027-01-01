import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { RunExecutor } from "../dist/automation/executor.js";
import { EventConsumer, EventHandlers } from "../dist/platform/public.js";
import { chosenIn, pick } from "./controls.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { client, origin, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const W = "/api/v1/workspaces/{workspaceId}";

// TC-AUT-008 Browser, AC-AUT-010 and AC-AUT-016: Settings → Automation (rules, run history), the rule builder and its
// try on one record; states, keyboard, roles and widths.
test("TC-AUT-008 automation in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_automation_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [consumer, executor] = [app.get(EventConsumer), app.get(RunExecutor)];
  const [owner, ada, manager, rep] = [await user("Amara Okafor"), await user("Ada Lindqvist"), await user("Marcus Bell"), await user("Hana Kobayashi")];
  const ws = await workspace("Lantern Bay Supply", [
    { user: owner, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
  ]);
  const [, adaId, , repId] = ws.memberships;
  const send = async (method, template, { ids = {}, status = 200, ...rest } = {}) => {
    await redisCommand("FLUSHALL");
    const path = template.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
    // The test client sends its own Origin; the browser's is put back afterwards.
    const configured = process.env.WEB_ORIGIN;
    process.env.WEB_ORIGIN = origin;
    const res = await call(method, template, { path, as: owner, ...rest }).finally(() => (process.env.WEB_ORIGIN = configured));
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const tag = await send("POST", `${W}/tags`, { body: { name: "Web lead", color: "GREEN" }, status: 201 });
  await send("POST", `${W}/custom-fields`, { body: { entity: "LEAD", key: "callback_on", label: "Call back on", type: "DATE", required: false }, headers: { "Idempotency-Key": randomUUID() }, status: 201 });
  const pipeline = await send("POST", `${W}/pipelines`, { body: { name: "New business", stages: [{ name: "Proposal", category: "OPEN", probability: 40 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] }, headers: { "Idempotency-Key": randomUUID() }, status: 201 });
  const [stage] = pipeline.stages;
  const lead = (firstName, lastName, change = {}) =>
    send("POST", `${W}/leads`, { body: { firstName, lastName, companyName: "Harborline Freight", email: `${lastName.toLowerCase()}@example.com`, source: "WEBSITE", ownerMembershipId: repId, ...change }, status: 201 });
  const jordan = await lead("Jordan", "Ellis");
  await lead("Ruth", "Abernathy", { ownerMembershipId: null, source: "REFERRAL" });

  const handlers = app.get(EventHandlers).all().filter((handler) => handler.name.startsWith("automation."));
  /** Hands every new event to automation and does the runs, as the worker would. */
  const settle = async () => {
    for (const handler of handlers) {
      const { rows } = await admin.query(
        "select o.id, o.workspace_id from outbox_events o where o.type = $1 and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by o.occurred_at, o.id",
        [handler.type, handler.name],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler: handler.name, workspaceId: row.workspace_id });
    }
    const { rows } = await admin.query("select id, workspace_id from automation_runs where status in ('QUEUED', 'RUNNING')");
    for (const row of rows) await executor.execute(row.workspace_id, row.id);
  };
  await settle();

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (as) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const page = await open(owner);
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `automation-${name}.png`), fullPage: true });
  };
  const settings = `${web.origin}/w/${ws.id}/settings/automation`;
  const rulesApi = "**/api/v1/workspaces/*/automation-rules";
  const dialog = page.getByRole("dialog");
  const rules = page.getByRole("table", { name: "Rules" });
  const steps = page.getByRole("list", { name: "Steps" });
  const saveAndActivate = page.getByRole("button", { name: "Save and activate" });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const unavailable = (requestId) => ({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId } }) });
  const addStep = async (name) => {
    await page.getByRole("button", { name: "Add step" }).click();
    await page.getByRole("menuitem", { name }).click();
  };
  const focusedId = () => page.evaluate(() => document.activeElement?.id);

  await t.test("AC-AUT-016 the rules: loading, a failure with a retry, and none yet", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(rulesApi, async (route) => {
      await held;
      await route.fulfill(unavailable("req-rules"));
    });
    await page.goto(settings);
    await page.getByRole("status").getByText("Loading rules").waitFor();
    assert.equal(await page.getByText("No rules yet").count(), 0);
    await snap("loading-1440");
    release();
    await page.getByText("Reference: req-rules").waitFor();
    await snap("error-1440");
    await page.unroute(rulesApi);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("heading", { name: "No rules yet" }).waitFor();
    await snap("empty-1440");
    await page.getByRole("tab", { name: "Run history" }).click();
    await page.getByRole("heading", { name: "No runs yet" }).waitFor();
    assert.match(page.url(), /tab=runs/);
    await page.getByRole("tab", { name: "Rules" }).click();
  });

  await t.test("a new rule says what is missing, at the setting it is missing from", async () => {
    await page.getByRole("link", { name: "New rule" }).click();
    await page.getByRole("heading", { name: "New rule" }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Add step" }).isDisabled());
    assert.ok(await page.getByRole("button", { name: "Add condition" }).isDisabled());
    await snap("new-1440");
    await saveAndActivate.click();
    await page.getByText("Give the rule a name.").waitFor();
    await page.getByText("Choose what starts the rule.").waitFor();
    await page.getByText("Add at least one step.").waitFor();
    assert.equal(await focusedId(), "rule-name");
    await page.getByLabel("Rule name").fill("New web lead follow-up");
    await pick(page, page.getByLabel("Trigger"), "A lead is created");
    await addStep("Create a task");
    await saveAndActivate.click();
    await page.getByText("Title is required.").waitFor();
    await page.locator('[id$="-title"]:focus').waitFor();
    await snap("errors-1440");
    assert.equal((await admin.query("select count(*)::int from automation_rules")).rows[0].count, 0);
  });

  await t.test("steps bring the permissions they need, and give them back", async () => {
    await steps.getByLabel("Title").fill("Call back about the quote request");
    await steps.getByLabel("Due in days").fill("abc");
    await saveAndActivate.click();
    await page.getByText("Enter a whole number from 0 to 365.").waitFor();
    await steps.getByLabel("Due in days").fill("1");
    const may = (name) => page.getByRole("checkbox", { name });
    assert.ok(await may("See leads").isDisabled());
    assert.ok(await may("Create tasks").isChecked());
    assert.equal(await may("Edit leads").count(), 0);
    await addStep("Add a tag");
    // Opened at once: moving focus to the new step must not close its list.
    await steps.getByLabel("Tag", { exact: true }).click();
    await page.getByRole("option", { name: "Web lead" }).click();
    assert.ok(await may("Edit leads").isChecked());
    await addStep("Remove a tag");
    assert.ok(await hasFocus(steps.getByRole("listitem", { name: "Step 3: Remove a tag" })));
    await page.getByRole("button", { name: "Remove step 3" }).click();
    assert.ok(await may("Edit leads").isChecked());
    await may("Edit leads").click();
    await page.getByText("A step needs this and will fail without it.").waitFor();
    await may("Edit leads").click();
    await addStep("Notify someone");
    await steps.getByLabel("Message").fill("New website lead: call within a day");
    await page.getByRole("button", { name: "Move step 3 up" }).click();
    assert.deepEqual(await steps.getByRole("heading").allTextContents(), ["Create a task", "Notify someone", "Add a tag"]);
    await page.getByRole("button", { name: "Move step 2 down" }).click();
  });

  await t.test("a condition is made in the same builder as list filters", async () => {
    await page.getByRole("button", { name: "Add condition" }).click();
    await pick(page, dialog.getByLabel("Field 1"), "Source");
    await pick(page, dialog.getByLabel("Value 1"), "Website");
    await snap("condition-1440");
    await dialog.getByRole("button", { name: "Use this condition" }).click();
    await page.getByText("Source is Website", { exact: true }).waitFor();
  });

  await t.test("AC-AUT-010 trying the unsaved rule on a lead changes nothing", async () => {
    const counts = async () => (await admin.query("select (select count(*) from tasks) || ',' || (select count(*) from automation_rules) || ',' || (select count(*) from outbox_events) || ',' || (select count(*) from audit_logs) as n")).rows[0].n;
    const before = await counts();
    const tryOn = async (name) => {
      await page.getByRole("combobox", { name: "Lead", exact: true }).or(page.getByLabel("Lead", { exact: true })).first().click();
      await page.getByPlaceholder("Search", { exact: true }).fill(name.split(" ")[0]);
      await page.getByRole("option", { name: new RegExp(name) }).click();
      await page.getByRole("button", { name: "Try it" }).click();
    };
    const result = page.getByRole("list", { name: "What each step would do" });
    await tryOn("Jordan Ellis");
    await page.getByText("Jordan Ellis meets the condition.").waitFor();
    assert.equal(await result.getByRole("listitem").count(), 3);
    await result.getByText("Create a task: Call back about the quote request").waitFor();
    await result.getByText(/For Hana Kobayashi · Due/).waitFor();
    await result.getByText("Add a tag: Web lead").waitFor();
    assert.equal(await result.getByText("Would do").count(), 3);
    await snap("try-1440");
    // Ruth has no owner to give the task to, and came by referral.
    await tryOn("Ruth Abernathy");
    await page.getByText("Ruth Abernathy doesn't meet the condition").waitFor();
    await result.getByText("The record has no owner.").waitFor();
    assert.equal(await result.getByText("Not reached").count(), 2);
    await snap("try-fails-1440");
    await steps.getByLabel("Title").fill("Call back about the quote");
    await page.getByText("The rule changed since.").waitFor();
    assert.equal(await counts(), before);
  });

  await t.test("a try that fails says so and can be repeated", async () => {
    await page.route("**/automation-rules/dry-run", (route) => route.fulfill(unavailable("req-try")));
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Reference: req-try").waitFor();
    await page.unroute("**/automation-rules/dry-run");
    await page.getByRole("button", { name: "Try it" }).click();
    await page.getByText("Ruth Abernathy doesn't meet the condition").waitFor();
  });

  await t.test("saved but not activated: the stored rule's page says so and offers it", async () => {
    await page.route("**/automation-rules/*/activate", (route) => route.fulfill(unavailable("req-activate")));
    await saveAndActivate.click();
    await page.waitForURL(/settings\/automation\/[0-9a-f-]{36}$/);
    await page.getByText("Reference: req-activate").waitFor();
    await page.getByText("Draft", { exact: true }).waitFor();
    assert.ok(await save.isDisabled());
    await page.unroute("**/automation-rules/*/activate");
    await page.getByRole("button", { name: "Activate", exact: true }).click();
    await page.getByText("The rule is active").waitFor();
    await page.getByText("Active", { exact: true }).waitFor();
    assert.equal(await page.getByText("Reference: req-activate").count(), 0);
    await snap("rule-1440");
  });

  const ruleId = async (name) => (await admin.query("select id from automation_rules where name = $1", [name])).rows[0].id;

  await t.test("AC-AUT-016 what the rule did: outcomes, reasons, steps and filters", async () => {
    const sam = await lead("Samuel", "Adeyemi", { ownerMembershipId: null });
    await lead("Priya", "Nair");
    await lead("Tomas", "Berg", { source: "REFERRAL" });
    await settle();
    await page.goto(`${settings}?tab=runs`);
    const runs = page.getByRole("table", { name: "Runs" });
    await runs.waitFor();
    assert.deepEqual((await runs.locator("tbody tr").allTextContents()).map((text) => /(Succeeded|Failed|Skipped)/.exec(text)[1]).sort(), ["Failed", "Skipped", "Succeeded"]);
    await runs.getByText("The record didn't meet the condition.").waitFor();
    await snap("runs-1440");
    await pick(page, page.getByLabel("Outcome"), "Failed");
    await page.waitForURL(/status=FAILED/);
    await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Runs"] tbody tr').length === 1);
    await runs.getByRole("link", { name: "Samuel Adeyemi" }).waitFor();
    const details = runs.getByRole("button", { name: /Details of New web lead follow-up/ });
    await details.focus();
    await page.keyboard.press("Enter");
    await dialog.getByText("The record has no owner.").waitFor();
    assert.equal(await dialog.getByText("Not run").count(), 2);
    await snap("run-1440");

    // The cause is put right and the run goes on from the step that failed.
    await admin.query("update leads set owner_membership_id = $1, version = version + 1 where id = $2", [repId, sam.id]);
    await dialog.getByRole("button", { name: "Try the failed step again" }).click();
    await dialog.getByText("Waiting", { exact: true }).waitFor();
    await settle();
    await dialog.getByText("Succeeded", { exact: true }).waitFor();
    assert.equal(await dialog.getByText("Done", { exact: true }).count(), 3);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("heading", { name: "No runs match" }).waitFor();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await runs.waitFor();
    assert.equal(await runs.locator("tbody tr").count(), 3);
  });

  await t.test("the run history when it can't be loaded, and a run that is gone", async () => {
    await page.route("**/automation-runs?*", (route) => route.fulfill(unavailable("req-runs")));
    await page.goto(`${settings}?tab=runs`);
    await page.getByText("Reference: req-runs").waitFor();
    await page.unroute("**/automation-runs?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("table", { name: "Runs" }).waitFor();
  });

  await t.test("schedule and stage triggers read back in words", async () => {
    const create = (name, trigger, ceiling) => send("POST", `${W}/automation-rules`, { body: { name, trigger, condition: null, steps: [{ action: "notify", recipients: { type: "author" }, message: "Look at this" }], ceiling }, status: 201 });
    await create("Deal moved", { kind: "deal.stage-changed", pipelineId: pipeline.id, toStageId: stage.id }, ["deals.read"]);
    await create("Call back day", { kind: "relative-date", record: "LEAD", field: "custom.callback_on", days: 3, when: "BEFORE", time: "09:00" }, ["leads.read"]);
    await create("Morning look", { kind: "daily", record: "DEAL", time: "08:30" }, ["deals.read"]);
    await page.goto(settings);
    await rules.getByText("3 days before “Call back on” of a lead, at 9:00 AM").waitFor();
    await rules.getByText("Every day at 8:30 AM, for each deal").waitFor();
    await rules.getByText(new RegExp(`When a deal moves to ${stage.name} in `)).waitFor();
    await rules.getByText("When a lead is created").waitFor();
    await page.getByText("4 of 200 rules").waitFor();

    await page.goto(`${settings}/${await ruleId("Call back day")}`);
    assert.equal(await chosenIn(page.getByLabel("Date", { exact: true })), "Call back on");
    assert.equal(await page.getByLabel("Time", { exact: true }).inputValue(), "9:00 AM");
    await page.getByText("Whether today is the day isn't checked here").waitFor();
    await page.getByLabel("Time", { exact: true }).fill("25:00");
    await save.click();
    await page.getByText("Enter a time, such as 9:00 AM.").waitFor();
    await page.getByLabel("Time", { exact: true }).fill("16:05");
    await page.getByLabel("Days", { exact: true }).fill("0");
    await save.click();
    await page.getByText("Version 2 saved").waitFor();
    assert.equal(await page.getByLabel("Time", { exact: true }).inputValue(), "4:05 PM");
    assert.deepEqual((await admin.query("select trigger from automation_rule_versions where version = 2")).rows[0].trigger, { kind: "relative-date", record: "LEAD", field: "custom.callback_on", days: 0, when: "BEFORE", time: "16:05" });
    // Another kind of record: its own dates, and nothing of the old one left.
    await pick(page, page.getByLabel("Record", { exact: true }), "Deal");
    await page.getByRole("checkbox", { name: "See deals" }).waitFor();
    assert.equal(await page.getByRole("checkbox", { name: "See leads" }).count(), 0);
  });

  await t.test("switching rules on and off in the list, and a rule that can't be activated", async () => {
    await page.goto(settings);
    const toggle = page.getByRole("switch", { name: "New web lead follow-up active" });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "true");
    await toggle.focus();
    await page.keyboard.press("Space");
    await page.getByText("“New web lead follow-up” is paused").waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await admin.query("update tags set archived_at = now() where id = $1", [tag.id]);
    await toggle.click();
    await page.getByText(/“New web lead follow-up” can't be activated yet\./).waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await snap("refused-1440");
    await page.getByRole("link", { name: "New web lead follow-up" }).click();
    await page.getByText("A member paused this rule.").waitFor();
    await page.getByRole("button", { name: "Activate", exact: true }).click();
    await steps.locator('[aria-invalid="true"]').waitFor();
    await admin.query("update tags set archived_at = null where id = $1", [tag.id]);
  });

  await t.test("AC-AUT-016 a rule that paused itself says why and how to go on", async () => {
    const id = await ruleId("New web lead follow-up");
    await admin.query("update automation_rules set status = 'PAUSED', pause_reason = 'AUTHOR_INACTIVE', author_membership_id = $2, version = version + 1 where id = $1", [id, adaId]);
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [adaId]);
    await page.goto(settings);
    await rules.getByText("Its author is no longer an Owner or Admin").waitFor();
    await snap("paused-list-1440");
    await page.goto(`${settings}/${id}`);
    await page.getByText("The rule paused itself: Ada Lindqvist, its author, is no longer an Owner or Admin.").waitFor();
    await snap("paused-1440");
    await page.getByRole("button", { name: "Take over and activate" }).click();
    await page.getByText("Version 2 is active").waitFor();
    await page.getByText("Author: Amara Okafor.").waitFor();
    for (const [reason, text] of [["CONDITION_INVALID", "its condition uses something that is gone"], ["RATE_EXCEEDED", "it ran too often in an hour"]]) {
      await admin.query("update automation_rules set status = 'PAUSED', pause_reason = $2 where id = $1", [id, reason]);
      await page.reload();
      await page.getByText(`The rule paused itself: ${text}`).waitFor();
    }
  });

  await t.test("someone else saved meanwhile", async () => {
    const id = await ruleId("New web lead follow-up");
    await page.goto(`${settings}/${id}`);
    await page.getByLabel("Rule name").fill("My own name");
    await page.getByText("You have unsaved changes.").waitFor();
    await admin.query("insert into automation_rule_versions select workspace_id, rule_id, 3, trigger, condition, steps, ceiling, visibility_all, created_by_membership_id from automation_rule_versions where rule_id = $1 and version = 2", [id]);
    await admin.query("update automation_rules set current_version = 3, version = version + 1 where id = $1", [id]);
    await save.click();
    await page.getByText("Someone saved version 3 while you were editing.").waitFor();
    assert.ok(await save.isDisabled());
    await snap("overtaken-1440");
    await page.getByRole("button", { name: "Load the latest version" }).click();
    assert.equal(await page.getByLabel("Rule name").inputValue(), "New web lead follow-up");
  });

  await t.test("choices that can't be loaded are said to be missing, and can be asked for again", async () => {
    const { rows: [{ id }] } = await admin.query("select id from automation_rules where name = 'New web lead follow-up'");
    await page.route("**/api/v1/workspaces/*/tags?*", (route) => route.fulfill(unavailable("req-tags")));
    await page.goto(`${settings}/${id}`);
    await page.getByText("Some of the choices could not be loaded").waitFor();
    await page.unroute("**/api/v1/workspaces/*/tags?*");
    await page.getByRole("button", { name: "Load them again" }).click();
    await steps.getByText("Web lead").waitFor();
    assert.equal(await page.getByText("Some of the choices could not be loaded").count(), 0);
  });

  await t.test("disabling and copying", async () => {
    await page.goto(`${settings}/${await ruleId("Morning look")}`);
    await page.getByRole("button", { name: "More for this rule" }).click();
    await page.getByRole("menuitem", { name: "Disable" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Disable rule" }).click();
    await page.getByText("This rule is disabled for good.").waitFor();
    assert.ok(await page.getByLabel("Rule name").isDisabled());
    assert.equal(await save.count(), 0);
    await page.goto(settings);
    await rules.waitFor();
    assert.equal(await rules.getByText("Morning look").count(), 0);
    await page.getByRole("button", { name: "Disabled" }).click();
    await rules.getByRole("link", { name: "Morning look" }).click();
    await page.getByRole("button", { name: "More for this rule" }).click();
    await page.getByRole("menuitem", { name: "Copy" }).click();
    await page.getByRole("heading", { name: "New rule" }).waitFor();
    assert.equal(await page.getByLabel("Rule name").inputValue(), "Copy of Morning look");
    await save.click();
    await page.getByRole("heading", { name: /Copy of Morning look/ }).waitFor();
    await page.getByText("Version 1 saved").waitFor();
  });

  await t.test("a whole rule with the keyboard", async () => {
    await page.goto(`${settings}/new`);
    await page.getByLabel("Rule name").focus();
    await page.keyboard.type("Keyboard rule");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: "A contact is created" }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
    await page.keyboard.type("A contact");
    await page.waitForFunction(() => document.activeElement?.textContent === "A contact is created");
    await page.keyboard.press("Enter");
    await page.getByRole("option").first().waitFor({ state: "detached" });
    assert.ok(await hasFocus(page.getByRole("combobox", { name: "Trigger" })), "a closed list gives the focus back");
    await page.getByRole("button", { name: "Add step" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Add a note" }).waitFor();
    await page.keyboard.type("Add a note");
    await page.waitForFunction(() => document.activeElement?.textContent === "Add a note");
    await page.keyboard.press("Enter");
    // The new step takes focus, so its first setting is the next stop but the card's own buttons.
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Step 1: Add a note");
    await steps.getByLabel("Subject").focus();
    await page.keyboard.type("Welcome {{record.name}}");
    await save.focus();
    await page.keyboard.press("Enter");
    await page.getByText("Version 1 saved").waitFor();
    await page.getByRole("heading", { name: /Keyboard rule/ }).waitFor();
  });

  await t.test("a Manager reads rules and runs; a Rep has no such page", async () => {
    const theirs = await open(manager);
    await theirs.goto(settings);
    await theirs.getByRole("link", { name: "New web lead follow-up" }).waitFor();
    assert.equal(await theirs.getByRole("switch").count(), 0);
    assert.equal(await theirs.getByRole("link", { name: "New rule" }).count(), 0);
    await theirs.getByRole("link", { name: "New web lead follow-up" }).click();
    await theirs.getByRole("heading", { name: /New web lead follow-up/ }).waitFor();
    assert.ok(await theirs.getByLabel("Rule name").isDisabled());
    for (const name of ["Save", "Try it", "Add step", "More for this rule"]) assert.equal(await theirs.getByRole("button", { name, exact: true }).count(), 0, name);
    await snap("manager-1440", theirs);
    await theirs.goto(`${settings}/new`);
    await theirs.getByRole("heading", { name: "Page not found" }).waitFor();
    await theirs.context().close();
    const none = await open(rep);
    for (const url of [settings, `${settings}/${await ruleId("Call back day")}`]) {
      await none.goto(url);
      await none.getByRole("heading", { name: "Page not found" }).waitFor();
      assert.equal(await none.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link", { name: "Automation" }).count(), 0);
    }
    await none.context().close();
    await page.goto(`${settings}/${randomUUID()}`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
  });

  await t.test("AC-AUT-016 every width without a page wider than the screen", async () => {
    const rule = `${settings}/${await ruleId("New web lead follow-up")}`;
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [name, url, ready] of [
        ["list", settings, () => rules.waitFor()],
        ["history", `${settings}?tab=runs`, () => page.getByRole("table", { name: "Runs" }).waitFor()],
        ["builder", rule, () => page.getByText("Source is Website", { exact: true }).waitFor()],
      ]) {
        await page.goto(url);
        await ready();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 0, `${name} overflows by ${overflow}px at ${width}px`);
        await snap(`${name}-${width}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${settings}?tab=runs`);
    await page.getByRole("button", { name: /^Details of/ }).first().click();
    await dialog.getByRole("list", { name: "Steps" }).waitFor();
    assert.ok((await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)) <= 0);
    await snap("run-390");
  });

  assert.ok(jordan.id);
  assert.deepEqual(errors, []);
});
