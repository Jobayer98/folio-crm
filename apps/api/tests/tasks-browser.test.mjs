import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];
const xss = "<img src=x onerror=alert(1)>";
const zone = "America/New_York";
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
/** A `datetime-local` value on the workspace's wall clock. */
const wall = (date) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

// TC-ENG-008 Browser, for the task part: the Tasks panel on deal, lead, contact and company pages with its empty state,
// the task dialog's required markers and field errors with nothing sent, a server assignee refusal shown on its field,
// a task added in the workspace time zone, completed and reopened by its checkbox; markup in titles shown as text
// (AC-ENG-036); My Tasks grouped Overdue, Today and Upcoming on the workspace's calendar at 23:45 New York time and
// across the daylight-saving change (AC-ENG-022); the High filter, inline cancel, completed tasks on request, the
// selected task's details and its edit; a task whose record the assignee can no longer open (AC-ENG-018); a new task
// on a chosen record; and no sideways page scroll from 320 to 1440 px.
test("TC-ENG-008 tasks, the Tasks panel and My Tasks in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_tasks_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;
  await admin.query("update workspaces set timezone = $2 where id = $1", [ws.id, zone]);
  const make = async (as, template, body) => {
    const res = await call("POST", `/api/v1/workspaces/{workspaceId}/${template}`, { path: `/api/v1/workspaces/${ws.id}/${template}`, as, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const person = await make(owner, "contacts", { firstName: "Priya", lastName: "Shah", email: `${randomUUID()}@example.test`, ownerMembershipId: repId });
  const lead = await make(owner, "leads", { firstName: "Grace", lastName: "Whitfield", email: `${randomUUID()}@example.test`, ownerMembershipId: repId });
  const company = await make(owner, "companies", { name: "Brightside Bakery", ownerMembershipId: repId });
  const pipeline = await make(owner, "pipelines", { name: "New business", stages: template });
  const deal = await make(owner, "deals", { title: "Bakery refit", amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: repId });
  const ownerDeal = await make(owner, "deals", { title: "Oro price list", amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: ownerId });
  // The Owner's tasks for AC-ENG-022, viewed at 23:45 New York time on Saturday 13 March 2027, the night before
  // clocks go forward. Created now: setup goes through the API with the test client's Origin.
  const at = (iso) => new Date(iso).toISOString();
  const planned = [
    { title: "Due 23:30 tonight", dueAt: at("2027-03-13T23:30:00-05:00") },
    { title: "Due 23:55 tonight", dueAt: at("2027-03-13T23:55:00-05:00"), priority: "HIGH" },
    { title: "Due 00:15 tomorrow", dueAt: at("2027-03-14T00:15:00-05:00"), priority: "LOW" },
    { title: "Due after the change", dueAt: at("2027-03-14T03:30:00-04:00") },
    { title: "Due yesterday", dueAt: at("2027-03-12T09:00:00-05:00"), description: "Both samples.\nBy Friday." },
  ];
  for (const body of planned) await make(owner, "tasks", { ...body, target: { type: "deal", id: ownerDeal.id } });
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  /** Tasks in the workspace, oldest first; by default those made in the browser (not the Owner's planned ones). */
  const tasks = async (where = "deal_id is distinct from $2", params = [ownerDeal.id]) =>
    (await admin.query(`select * from tasks where workspace_id = $1 and ${where} order by created_at`, [ws.id, ...params])).rows;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const dialogs = [];
  const errors = [];
  async function open(who, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    if (options.now) await context.clock.setFixedTime(options.now);
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("dialog", (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(page, label, shot) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px`);
      if (shot && (width === 375 || width === 1440)) await snap(page, `${shot}-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // The deal page's Tasks panel starts empty.
  const page = await open(rep);
  await page.goto(`${web.origin}/w/${ws.id}/deals/${deal.id}`);
  const panel = page.getByRole("region", { name: "Tasks" });
  await panel.getByText("No open tasks").waitFor();
  await snap(page, "tasks-panel-empty-1440");

  // The dialog: required markers; an empty title is refused in place and nothing is sent.
  await panel.getByRole("button", { name: "Add task" }).first().click();
  let dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByText("On Bakery refit").waitFor();
  for (const label of ["Title", "Due", "Assignee"]) {
    assert.equal(await dialog.locator("label.label-required", { hasText: label }).count(), 1, `${label} is marked required`);
  }
  // A Rep assigns only themselves: the choice is fixed.
  assert.match(await dialog.locator("#task-assignee").textContent(), /Rae Rep \(you\)/);
  assert.equal(await dialog.locator("#task-assignee").isDisabled(), true);
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByText("Enter a title.").waitFor();
  assert.equal(await hasFocus(page.locator("#task-title")), true, "focus on the title");
  await dialog.getByLabel(/^Due/).fill("");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByText("Enter a due date and time.").waitFor();
  assert.equal((await tasks()).length, 0);

  // The server's assignee refusal is shown on the Assignee field; the input is kept.
  await dialog.getByLabel(/^Title/).fill(xss);
  const due = new Date(Date.now() + 26 * 3_600_000);
  await dialog.getByLabel(/^Due/).fill(wall(due));
  await page.route(
    "**/api/v1/workspaces/*/tasks",
    (route) =>
      route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "ASSIGNEE_NOT_ALLOWED", message: "x", requestId: "req-task-0001", details: { assigneeMembershipId: "This member can't see this record. Choose someone who can." } } }),
      }),
    { times: 1 },
  );
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByText("This member can't see this record. Choose someone who can.").waitFor();
  assert.equal(await dialog.getByLabel(/^Title/).inputValue(), xss);

  // Added with High priority: shown as text, due on the workspace's wall clock.
  await dialog.locator("#task-priority").click();
  await page.getByRole("option", { name: "High" }).click();
  await dialog.getByRole("button", { name: "Add task" }).click();
  await page.getByRole("status").getByText("Task added.").waitFor();
  const rows = panel.getByRole("list", { name: "Tasks on this record" });
  const row = rows.getByRole("listitem").first();
  await row.getByText(xss, { exact: true }).waitFor();
  await row.getByText("High").waitFor();
  assert.equal(await row.locator("img").count(), 0, "no element from the title");
  const [stored] = await tasks();
  assert.deepEqual([stored.title, stored.priority, stored.status, stored.assignee_membership_id, stored.deal_id], [xss, "HIGH", "PENDING", repId, deal.id]);
  assert.equal(stored.due_at.toISOString().slice(0, 16), new Date(Math.floor(due.getTime() / 60_000) * 60_000).toISOString().slice(0, 16), "read in the workspace zone");
  await snap(page, "tasks-panel-1440");

  // The checkbox completes and reopens; completing logs no activity (BR-ENG-024).
  await row.getByRole("checkbox", { name: `Complete: ${xss}` }).click();
  await page.getByRole("status").getByText("Task completed.").waitFor();
  await row.getByText(/^Completed /).waitFor();
  assert.equal((await tasks())[0].status, "COMPLETED");
  await row.getByRole("checkbox", { name: `Reopen: ${xss}` }).click();
  await page.getByRole("status").getByText("Task reopened.").waitFor();
  assert.equal((await tasks())[0].status, "PENDING");
  assert.equal(Number((await admin.query("select count(*) from activities where workspace_id = $1", [ws.id])).rows[0].count), 0);
  await noOverflow(page, "deal tasks", "tasks-deal");

  // The lead, contact and company pages carry the same panel; one task each.
  for (const [path, label] of [[`leads/${lead.id}`, "lead"], [`contacts/${person.id}`, "contact"], [`companies/${company.id}`, "company"]]) {
    await page.goto(`${web.origin}/w/${ws.id}/${path}`);
    const region = page.getByRole("region", { name: "Tasks" });
    await region.getByText("No open tasks").waitFor();
    await region.getByRole("button", { name: "Add task" }).first().click();
    dialog = page.getByRole("dialog", { name: "New task" });
    await dialog.getByLabel(/^Title/).fill(`Follow up on the ${label}`);
    await dialog.getByRole("button", { name: "Add task" }).click();
    await region.getByRole("list", { name: "Tasks on this record" }).getByText(`Follow up on the ${label}`).waitFor();
    await noOverflow(page, `${label} tasks`);
  }
  assert.equal((await tasks()).length, 4);

  // AC-ENG-018: the lead moves to the Owner; Rae keeps her task there, without the record's name or a link.
  await admin.query("update leads set owner_membership_id = $1 where id = $2", [ownerId, lead.id]);
  await page.goto(`${web.origin}/w/${ws.id}/tasks`);
  const leadTask = page.getByRole("listitem").filter({ hasText: "Follow up on the lead" });
  await leadTask.getByText("A record you can't open").waitFor();
  assert.equal(await leadTask.getByRole("link").count(), 0);
  assert.equal(await page.getByText("Grace Whitfield").count(), 0, "the lead's name is not shown");

  // AC-ENG-022: at 23:45 New York time on Saturday 13 March 2027, the night before clocks go forward.
  const ownerPage = await open(owner, { now: new Date("2027-03-14T04:45:00Z") });
  await ownerPage.goto(`${web.origin}/w/${ws.id}/tasks`);
  await ownerPage.getByRole("heading", { name: "My tasks", level: 1 }).waitFor();
  await ownerPage.getByText(/^5 open tasks assigned to you\. Times in EST\.$/).waitFor();
  const group = (name) => ownerPage.getByRole("list", { name });
  const titles = async (name) => (await group(name).getByRole("listitem").getByRole("button", { name: /^Due / }).allTextContents());
  assert.deepEqual(await titles("Overdue"), ["Due yesterday", "Due 23:30 tonight"]);
  assert.deepEqual(await titles("Today"), ["Due 23:55 tonight"]);
  assert.deepEqual(await titles("Upcoming"), ["Due 00:15 tomorrow", "Due after the change"]);
  // Overdue carries its badge (colour and text); due times carry the zone. From 768 px they sit in their own column
  // (the copy under the title is for phones), which is the later one in each row.
  await group("Overdue").getByRole("listitem").first().getByText("Overdue", { exact: true }).last().waitFor();
  await group("Upcoming").getByText("Sun 14 Mar, 3:30 AM EDT").last().waitFor();
  await group("Today").getByText("11:55 PM EST").last().waitFor();
  // The selected task's details sit beside the list: the first task until another is chosen.
  const aside = ownerPage.getByRole("complementary", { name: "Selected task" });
  await aside.getByRole("heading", { name: "Due yesterday" }).waitFor();
  await aside.getByText("Both samples.").waitFor();
  await snap(ownerPage, "my-tasks-1440");

  // High only.
  await ownerPage.getByRole("button", { name: "High", exact: true }).click();
  await ownerPage.getByText(/^1 open task assigned to you\. Times in EST\.$/).waitFor();
  await group("Overdue").waitFor({ state: "detached" });
  assert.deepEqual(await titles("Today"), ["Due 23:55 tonight"]);
  await ownerPage.getByRole("button", { name: "Any priority" }).click();
  await ownerPage.getByText(/^5 open tasks assigned to you\. Times in EST\.$/).waitFor();

  // Cancel inline; complete inline; completed tasks on request.
  await ownerPage.getByRole("button", { name: "Cancel task: Due 00:15 tomorrow" }).click();
  await ownerPage.getByRole("status").getByText("Task cancelled.").waitFor();
  await ownerPage.getByText(/^4 open tasks assigned to you\. Times in EST\.$/).waitFor();
  await ownerPage.getByRole("checkbox", { name: "Complete: Due 23:30 tonight" }).click();
  await ownerPage.getByRole("status").getByText("Task completed.").waitFor();
  await ownerPage.getByText(/^3 open tasks assigned to you\. Times in EST\.$/).waitFor();
  await ownerPage.getByLabel("Show completed").click();
  await group("Completed").waitFor();
  assert.deepEqual(await titles("Completed"), ["Due 23:30 tonight"]);
  assert.deepEqual(
    (await tasks("title like 'Due %'", [])).map((task) => [task.title, task.status]).sort(),
    [["Due 00:15 tomorrow", "CANCELLED"], ["Due 23:30 tonight", "COMPLETED"], ["Due 23:55 tonight", "PENDING"], ["Due after the change", "PENDING"], ["Due yesterday", "PENDING"]],
  );

  // Choose a task and edit it from its details.
  await group("Today").getByRole("button", { name: "Due 23:55 tonight", exact: true }).click();
  await aside.getByRole("heading", { name: "Due 23:55 tonight" }).waitFor();
  await aside.getByRole("button", { name: "Edit" }).click();
  dialog = ownerPage.getByRole("dialog", { name: "Edit task" });
  assert.equal(await dialog.getByLabel(/^Due/).inputValue(), "2027-03-13 11:55 PM", "the due time on the workspace's 12-hour wall clock");
  // A 12-hour time is typed as shown (D83).
  await dialog.getByLabel(/^Due/).fill("2027-03-13 11:50 PM");
  await dialog.getByLabel(/^Title/).fill("Due 23:55 tonight, edited");
  await dialog.getByRole("button", { name: "Save task" }).click();
  await ownerPage.getByRole("status").getByText("Task saved.").waitFor();
  await aside.getByRole("heading", { name: "Due 23:55 tonight, edited" }).waitFor();
  const [edited] = await tasks("title = 'Due 23:55 tonight, edited'", []);
  assert.equal(edited.due_at.toISOString(), "2027-03-14T04:50:00.000Z", "11:50 PM in New York");
  await aside.getByText("Sat 13 Mar 2027, 11:50 PM EST").waitFor();

  // A new task on a record chosen in the dialog.
  await ownerPage.getByRole("button", { name: "New task" }).click();
  dialog = ownerPage.getByRole("dialog", { name: "New task" });
  await dialog.getByText("On a record you choose").waitFor();
  await dialog.getByLabel(/^Title/).fill("Send the pilot contract");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await dialog.getByText("Choose the record this task is about.").waitFor();
  await dialog.getByRole("radio", { name: "Company" }).click();
  await dialog.locator("#task-record").click();
  await ownerPage.getByRole("option", { name: /Brightside Bakery/ }).click();
  // The Owner may assign Rae, who can see her company.
  await dialog.locator("#task-assignee").click();
  await ownerPage.getByRole("option", { name: /Rae Rep/ }).click();
  await dialog.getByRole("button", { name: "Add task" }).click();
  await ownerPage.getByRole("status").getByText("Task added.").waitFor();
  const [contract] = await tasks("title = 'Send the pilot contract'", []);
  assert.deepEqual([contract.company_id, contract.assignee_membership_id, contract.created_by_membership_id], [company.id, repId, ownerId]);

  // Narrow screens: the details open over the list.
  // A task chosen on a wide screen does not pop open when the window narrows.
  await ownerPage.setViewportSize({ width: 375, height: 800 });
  await ownerPage.getByRole("heading", { name: "My tasks", level: 1 }).waitFor();
  assert.equal(await ownerPage.getByRole("dialog").count(), 0);
  await group("Overdue").getByRole("button", { name: "Due yesterday", exact: true }).click();
  dialog = ownerPage.getByRole("dialog", { name: "Due yesterday" });
  await dialog.getByText("Both samples.").waitFor();
  await snap(ownerPage, "my-tasks-detail-375");
  await dialog.getByRole("button", { name: "Close" }).click();
  await noOverflow(ownerPage, "My Tasks", "my-tasks");

  // Empty: nothing assigned.
  const emptyPage = await open(rep);
  await admin.query("update tasks set status = 'CANCELLED', cancelled_at = now() where assignee_membership_id = $1 and status = 'PENDING'", [repId]);
  await emptyPage.goto(`${web.origin}/w/${ws.id}/tasks`);
  await emptyPage.getByRole("heading", { name: "Nothing due. Nice." }).waitFor();
  await snap(emptyPage, "my-tasks-empty-1440");

  // My Tasks is in the navigation.
  await emptyPage.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "My tasks" }).waitFor();

  assert.deepEqual(dialogs, [], "no browser dialog opened");
  assert.deepEqual(errors, [], "no page errors");
});
