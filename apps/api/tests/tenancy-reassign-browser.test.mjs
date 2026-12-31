import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Reassignments } from "../dist/tenancy/reassignments.js";
import { onOption } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-TEN-015 AC-TEN-071: the reassignment flow in Chromium: from the member menu, preview, progress and result, keyboard
// only, at 1440 and 390 px; resume of a stopped job; no entry for a Rep.
test("TC-TEN-015 reassign records, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_tenancy_reassign_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const reassignments = app.get(Reassignments);
  const owner = await user("Olga Owner");
  const leaver = await user("Lea Leaver");
  const target = await user("Tia Target");
  const rep = await user("Rae Rep");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: leaver, role: "REP" },
    { user: target, role: "REP" },
    { user: rep, role: "REP" },
  ]);
  const [, leaverId, targetId, repId] = ws.memberships;
  const { rows: leads } = await admin.query(
    "insert into leads (workspace_id, first_name, last_name, owner_membership_id) select $1, 'Lead', n::text, $2 from generate_series(1, 3) n returning id",
    [ws.id, leaverId],
  );
  await admin.query("insert into contacts (workspace_id, first_name, last_name, owner_membership_id) values ($1, 'Cara', 'Contact', $2)", [ws.id, leaverId]);
  await admin.query("insert into tasks (workspace_id, title, due_at, lead_id, assignee_membership_id) values ($1, 'Call back', now() + interval '1 day', $2, $3)", [
    ws.id,
    leads[0].id,
    leaverId,
  ]);
  await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leaverId]);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(as, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const members = `${web.origin}/w/${ws.id}/settings/members`;
  /** Tabs until `locator` has focus; fails rather than looping forever. */
  async function tabTo(page, locator, limit = 40) {
    for (let step = 0; step < limit; step += 1) {
      if (await locator.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("The control was never reached by Tab.");
  }

  let jobId;
  await t.test("AC-TEN-071: preview, progress and result by keyboard only, 1440 px", async () => {
    const page = await open(owner);
    await page.goto(members);
    const actions = page.getByRole("button", { name: "Actions for Lea Leaver" });
    await actions.waitFor();
    await tabTo(page, actions);
    await page.keyboard.press("Enter");
    const item = page.getByRole("menuitem", { name: "Reassign records…" });
    await item.waitFor();
    // The menu opened from the keyboard focuses its first item.
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/settings\/members\/reassign\?from=/);
    await page.getByRole("heading", { name: "Reassign records", level: 2 }).waitFor();
    await page.getByText("Lea Leaver is deactivated. Their records stay with them until you move them.").waitFor();
    // The preview: three open leads, one contact, one open task; nothing moved yet.
    const leadsBox = page.getByRole("checkbox", { name: /^Leads/ });
    await leadsBox.waitFor();
    assert.equal(await page.getByRole("button", { name: "Move 5 records" }).count(), 1);

    const to = page.getByRole("combobox", { name: "To" });
    await tabTo(page, to);
    await page.keyboard.press("Enter");
    const option = page.getByRole("option", { name: "Tia Target" });
    await onOption(page);
    const at = () => page.evaluate(() => document.activeElement?.textContent);
    for (let step = 0; step < 10 && (await option.getAttribute("data-highlighted")) === null; step += 1) {
      const before = await at();
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction((text) => document.activeElement?.textContent !== text, before);
    }
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(to), "a closed list gives the focus back");
    assert.match(await to.textContent(), /Tia Target/);
    const contacts = page.getByRole("checkbox", { name: /^Contacts/ });
    await tabTo(page, contacts);
    await page.keyboard.press("Space");
    assert.equal(await contacts.getAttribute("aria-checked"), "false");
    const submit = page.getByRole("button", { name: "Move 4 records" });
    await tabTo(page, submit);
    await snap(page, "reassign-form-1440");
    await page.keyboard.press("Enter");

    await page.waitForURL(/[?&]job=/);
    jobId = new URL(page.url()).searchParams.get("job");
    const progress = page.getByRole("region", { name: /Lea Leaver/ });
    await progress.getByText("Queued").waitFor();
    assert.equal(await progress.getByRole("progressbar").count(), 2, "leads and tasks have records to move");
    assert.equal(await progress.getByText("Nothing to move").count(), 2, "companies and deals were chosen but are empty; contacts were not chosen");
    assert.equal(await progress.getByText("Contacts").count(), 0);
    await snap(page, "reassign-queued-1440");

    await reassignments.run({ workspaceId: ws.id, jobId });
    await progress.getByText("Completed").waitFor({ timeout: 10_000 });
    await progress.getByText("4 records moved to Tia Target.").waitFor();
    assert.equal(await progress.getByRole("progressbar", { name: "Leads moved" }).getAttribute("aria-valuenow"), "100");
    const recent = page.getByRole("region", { name: "Recent reassignments" });
    await recent.getByText("4 of 4 moved").waitFor();
    assert.ok(await fits(page));
    await snap(page, "reassign-done-1440");
    assert.equal(Number((await admin.query("select count(*) from leads where owner_membership_id = $1", [targetId])).rows[0].count), 3);
    assert.equal(Number((await admin.query("select count(*) from contacts where owner_membership_id = $1", [leaverId])).rows[0].count), 1, "contacts stayed");
    await page.context().close();
  });

  await t.test("AC-TEN-071: the result and the recent list at 390 px", async () => {
    const page = await open(owner, 390);
    await page.goto(`${members}/reassign?job=${jobId}`);
    await page.getByText("4 records moved to Tia Target.").waitFor();
    assert.ok(await fits(page), "no sideways scroll at 390 px");
    await snap(page, "reassign-done-390");
    const more = page.getByRole("button", { name: "Reassign more records" });
    await tabTo(page, more);
    await page.keyboard.press("Enter");
    await page.getByRole("combobox", { name: "From" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("job"), null);
    assert.ok(await fits(page));
    await snap(page, "reassign-form-390");
    await page.context().close();
  });

  await t.test("a stopped job shows why and resumes", async () => {
    await admin.query("insert into leads (workspace_id, first_name, owner_membership_id) values ($1, 'Late', $2)", [ws.id, repId]);
    const {
      rows: [job],
    } = await admin.query(
      `insert into reassignment_jobs (workspace_id, source_membership_id, target_membership_id, entities, open_only, status, failure_code, preview_counts, created_by_membership_id, finished_at, version)
       values ($1, $2, $3, '{LEAD}', true, 'FAILED', 'INTERRUPTED', '{"LEAD": 1}', $4, now(), 2) returning id`,
      [ws.id, repId, targetId, ws.memberships[0]],
    );
    const page = await open(owner);
    await page.goto(`${members}/reassign?job=${job.id}`);
    await page.getByText("It was interrupted. Resume it to continue where it stopped; nothing moves twice.").waitFor();
    const resume = page.getByRole("button", { name: "Resume" });
    await tabTo(page, resume);
    await page.keyboard.press("Enter");
    await page.getByText("Queued").first().waitFor();
    await reassignments.run({ workspaceId: ws.id, jobId: job.id });
    await page.getByText("1 record moved to Tia Target.").waitFor({ timeout: 10_000 });
    await page.context().close();
  });

  await t.test("a Rep has no entry and the page explains why", async () => {
    const page = await open(rep);
    await page.goto(members);
    await page.getByRole("heading", { name: "Members", level: 2 }).waitFor();
    await page.getByRole("table").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Actions for/ }).count(), 0);
    await page.goto(`${members}/reassign`);
    await page.getByText("Only Owners, Admins and Managers can reassign records.").waitFor();
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
