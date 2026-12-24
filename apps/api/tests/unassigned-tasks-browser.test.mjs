import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const stages = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-ENG-006 in the browser (AC-ENG-034): the Unassigned tab for an Owner, its empty, failed and loading states,
// assigning with a missing choice, a refusal and a conflict, the deal's Tasks panel, and no tab for a Rep.
test("TC-ENG-006 unassigned onboarding tasks in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_unassigned_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  const make = async (template, body) => {
    const res = await call("POST", `/api/v1/workspaces/{workspaceId}/${template}`, { path: `/api/v1/workspaces/${ws.id}/${template}`, as: owner, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const pipeline = await make("pipelines", { name: "Sales", stages });
  const waiting = async (title, due) => {
    const deal = await make("deals", { title, amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: ownerId });
    const { rows: [task] } = await admin.query(
      "insert into tasks (workspace_id, title, due_at, deal_id, source, source_deal_id) values ($1, $2, now() + $3::interval, $4, 'ONBOARDING', $4) returning id",
      [ws.id, `Onboard: ${title}`, due, deal.id],
    );
    return { deal, id: task.id };
  };
  const late = await waiting("Tote bag <b>reorder</b>", "-2 days");
  await waiting("Warehouse signage kit", "5 days");
  const open = await make("deals", { title: "Spring catalogue", amount: "900", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: ownerId });
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const signIn = async (as) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const page = await signIn(owner);
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };

  await page.goto(`${web.origin}/w/${ws.id}/tasks`);
  const mine = page.getByRole("tab", { name: /^Mine/ });
  const tab = page.getByRole("tab", { name: /^Unassigned/ });
  await page.getByRole("tab", { name: "Unassigned 2" }).waitFor();
  assert.equal(await mine.getAttribute("aria-selected"), "true");
  await page.getByText("Nothing due. Nice.").waitFor();
  // Arrow keys move between the tabs.
  await mine.focus();
  await page.keyboard.press("ArrowRight");
  assert.ok(await tab.evaluate((el) => document.activeElement === el && el.getAttribute("aria-selected") === "true"));
  const panel = page.getByRole("tabpanel", { name: /^Unassigned/ });
  const rows = panel.getByRole("list", { name: "Unassigned tasks" }).getByRole("listitem");
  assert.equal(await rows.count(), 2);
  await rows.first().getByText("Onboard: Tote bag <b>reorder</b>", { exact: true }).waitFor();
  await rows.first().getByText("Overdue").filter({ visible: true }).waitFor();
  assert.equal(await panel.getByRole("checkbox").count(), 0);
  await snap("unassigned-1440");

  // Nothing is sent without a choice; a refusal and a conflict say what happened.
  const sent = [];
  page.on("request", (request) => { if (request.method() === "PATCH") sent.push(request.postDataJSON()); });
  await panel.getByRole("button", { name: "Assign: Onboard: Tote bag <b>reorder</b>" }).click();
  const dialog = page.getByRole("dialog", { name: "Assign task" });
  await dialog.getByRole("button", { name: "Assign task" }).click();
  await dialog.getByRole("alert").getByText("Choose an assignee.").waitFor();
  assert.deepEqual(sent, []);
  await snap("assign-dialog-1440");
  const choose = async (name) => {
    await dialog.getByLabel(/^Assignee/).click();
    await page.getByRole("option", { name }).click();
  };
  await choose(/Rae Rep/);
  await dialog.getByRole("button", { name: "Assign task" }).click();
  await dialog.getByText("This member can't see this record. Choose someone who can.").waitFor();
  await choose(/Sam Lee/);
  assert.equal(await dialog.getByRole("alert").count(), 0, "a new choice clears the refusal");
  await admin.query("update tasks set version = version + 1 where id = $1", [late.id]);
  await dialog.getByRole("button", { name: "Assign task" }).click();
  await dialog.getByText("Someone changed this task while you were editing. The latest version is shown.").waitFor();
  await dialog.getByRole("button", { name: "Assign task" }).click();
  await page.getByRole("status").getByText("Task assigned to Sam Lee.").waitFor();
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("tab", { name: "Unassigned 1" }).waitFor();
  await page.getByRole("tab", { name: "Mine 1" }).click();
  await page.getByRole("button", { name: "Onboard: Tote bag <b>reorder</b>", exact: true }).waitFor();

  // On the deal, an Owner sees the waiting task marked; editing it does not force an assignee.
  const { rows: [other] } = await admin.query("select deal_id, id from tasks where assignee_membership_id is null");
  await page.goto(`${web.origin}/w/${ws.id}/deals/${other.deal_id}`);
  const tasks = page.getByRole("region", { name: "Tasks" });
  await tasks.getByText("Unassigned", { exact: true }).waitFor();
  await tasks.getByRole("button", { name: "Onboard: Warehouse signage kit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit task" });
  assert.equal(await edit.getByRole("group", { name: "Reminders" }).count(), 0, "reminders need an assignee");
  await edit.getByLabel(/^Title/).fill("Welcome call");
  await edit.getByRole("button", { name: "Save task" }).click();
  await edit.waitFor({ state: "detached" });
  assert.deepEqual((await admin.query("select title, assignee_membership_id from tasks where id = $1", [other.id])).rows, [{ title: "Welcome call", assignee_membership_id: null }]);

  // A deal won while its page is open: the worker adds the onboarding task a moment later, and the panel shows it.
  await page.goto(`${web.origin}/w/${ws.id}/deals/${open.id}`);
  await tasks.getByText("No open tasks").waitFor();
  assert.equal(await page.getByText("SY", { exact: true }).count(), 0, "\"(you)\" gives no initial");
  assert.ok((await page.getByText("SL", { exact: true }).count()) >= 2, "the account menu and the deal's owner");
  await page.getByRole("button", { name: "Close…" }).click();
  const closing = page.getByRole("dialog", { name: "Close deal" });
  await closing.getByRole("radio", { name: /Won/ }).click();
  await closing.getByRole("button", { name: "Close deal" }).click();
  await closing.waitFor({ state: "detached" });
  const { rows: [added] } = await admin.query(
    "insert into tasks (workspace_id, title, due_at, deal_id, source, source_deal_id, assignee_membership_id) values ($1, 'Onboard: Spring catalogue', now() + interval '7 days', $2, 'ONBOARDING', $2, $3) returning id",
    [ws.id, open.id, ownerId],
  );
  await tasks.getByText("Onboard: Spring catalogue", { exact: true }).waitFor({ timeout: 10_000 });
  await admin.query("delete from tasks where id = $1", [added.id]);

  // Phone width, then a failed first load, then nothing left to assign.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto(`${web.origin}/w/${ws.id}/tasks`);
  await tab.click();
  await panel.getByRole("button", { name: "Assign: Welcome call" }).waitFor();
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
  await snap("unassigned-320");
  await page.setViewportSize({ width: 1440, height: 900 });
  let failing = true;
  await page.route("**/tasks?*unassigned=true*", (route) => failing
    ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: "req-un-0001" } }) })
    : route.continue());
  await page.reload();
  await tab.click();
  await panel.getByText("Reference: req-un-0001").waitFor({ timeout: 30_000 });
  failing = false;
  await admin.query("update tasks set assignee_membership_id = $1 where id = $2", [ownerId, other.id]);
  await panel.getByRole("button", { name: "Try again" }).click();
  await panel.getByRole("heading", { name: "Every task has an assignee" }).waitFor();
  await snap("unassigned-empty-1440");

  // A Rep has no such tab, and nothing asks for the list.
  const repPage = await signIn(rep);
  const asked = [];
  repPage.on("request", (request) => { if (request.url().includes("unassigned")) asked.push(request.url()); });
  await repPage.goto(`${web.origin}/w/${ws.id}/tasks`);
  await repPage.getByText("Nothing due. Nice.").waitFor();
  assert.equal(await repPage.getByRole("tab").count(), 0);
  assert.deepEqual(asked, []);
  assert.deepEqual(errors, [], "no page errors");
});
