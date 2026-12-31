import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Merges } from "../dist/customers/merges.js";
import { chosen } from "./combobox.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-CUS-010 AC-CUS-039: the merge dialog, progress, the redirect from a merged record and the undo banner in Chromium,
// keyboard only, at 1440 and 390 px; "Merge…" on a duplicate hint while editing; no entry for a Rep.
test("TC-CUS-010 merge contacts and companies, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customers_merge_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const merges = app.get(Merges);
  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
  ]);
  const [ownerId] = ws.memberships;
  const insert = async (q, p) => (await admin.query(q, p)).rows[0];
  const kept = await insert("insert into contacts (workspace_id, first_name, last_name, email, job_title, owner_membership_id) values ($1, 'Kwame', 'Mensah', 'kwame@atlas.test', 'Head of Procurement', $2) returning id", [ws.id, ownerId]);
  const gone = await insert("insert into contacts (workspace_id, first_name, last_name, email, job_title, owner_membership_id) values ($1, 'Kwame', 'Duplicate', 'k.mensah@atlas.test', 'Procurement', $2) returning id", [ws.id, ownerId]);
  await admin.query("insert into activities (workspace_id, type, subject, occurred_at, contact_id, author_membership_id) values ($1, 'NOTE', 'Met at the fair', now(), $2, $3)", [ws.id, gone.id, ownerId]);
  await admin.query("insert into tasks (workspace_id, title, due_at, contact_id, assignee_membership_id) values ($1, 'Send samples', now() + interval '1 day', $2, $3)", [ws.id, gone.id, ownerId]);
  const keptCo = await insert("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Atlas Freight Partners', $2) returning id", [ws.id, ownerId]);
  await insert("insert into companies (workspace_id, name, domain, owner_membership_id) values ($1, 'Atlas Freight', 'atlas.test', $2) returning id", [ws.id, ownerId]);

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
  async function tabTo(page, locator, limit = 60) {
    for (let step = 0; step < limit; step += 1) {
      if (await locator.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    throw new Error("The control was never reached by Tab.");
  }
  const contactUrl = (id) => `${web.origin}/w/${ws.id}/contacts/${id}`;
  const jobOf = (page) => new URL(page.url()).searchParams.get("merge");

  await t.test("AC-CUS-039: merge two contacts by keyboard, see the progress, then undo, 1440 px", async () => {
    const page = await open(owner);
    await page.goto(contactUrl(kept.id));
    const more = page.getByRole("button", { name: "More actions for Kwame Mensah" });
    await more.waitFor();
    await tabTo(page, more);
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Merge…" }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Merge contacts" });
    await dialog.waitFor();
    const picker = dialog.getByRole("button", { name: "Merge with", exact: true });
    await tabTo(page, picker);
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(page.getByRole("combobox", { name: "Merge with: search" })), "the search box takes the focus");
    await page.keyboard.type("Duplicate");
    const option = page.getByRole("option", { name: /Kwame Duplicate/ });
    await option.waitFor();
    await page.keyboard.press("Enter");
    if (!(await chosen(dialog, "Merge with"))?.includes("Kwame Duplicate")) {
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    }
    assert.match(await chosen(dialog, "Merge with"), /Kwame Duplicate/);
    await dialog.getByText("Moves to Kwame Mensah: 1 activity and 1 task.").waitFor();
    // Email differs: keep the duplicate's address. A radio group moves with the arrow keys.
    const email = dialog.getByRole("radiogroup", { name: "Email" });
    await tabTo(page, email.getByRole("radio", { name: "kwame@atlas.test" }));
    await page.keyboard.press("ArrowRight", { delay: 80 });
    await email.getByRole("radio", { name: "k.mensah@atlas.test", checked: true }).waitFor();
    await snap(page, "merge-dialog-1440");
    const submit = dialog.getByRole("button", { name: "Merge contacts" });
    await tabTo(page, submit);
    await page.keyboard.press("Enter");

    await page.waitForURL(/[?&]merge=/);
    const jobId = jobOf(page);
    const banner = page.getByRole("status").filter({ hasText: /Merging|Merged into this record/ });
    await banner.waitFor();
    await merges.run({ workspaceId: ws.id, jobId });
    await page.getByText("Merged into this record").waitFor({ timeout: 10_000 });
    await page.getByText("2 references moved.").waitFor();
    await page.getByText("k.mensah@atlas.test").first().waitFor();
    await page.getByText("Met at the fair").waitFor({ timeout: 10_000 });
    assert.ok(await fits(page));
    await snap(page, "merge-done-1440");

    const undo = page.getByRole("button", { name: "Undo" });
    await tabTo(page, undo);
    await page.keyboard.press("Enter");
    await page.getByText("The merge was undone").waitFor();
    await page.getByText("Merge undone.").waitFor();
    assert.equal((await admin.query("select archived_at from contacts where id = $1", [gone.id])).rows[0].archived_at, null);
    await page.context().close();
  });

  await t.test("AC-CUS-039: a merged record leads to the kept one; the dialog and banner at 390 px", async () => {
    const page = await open(owner, 390);
    await page.goto(contactUrl(gone.id));
    await page.getByRole("heading", { name: "Kwame Duplicate", level: 1 }).waitFor();
    await page.getByRole("button", { name: "More actions for Kwame Duplicate" }).click();
    await page.getByRole("menuitem", { name: "Merge…" }).click();
    const dialog = page.getByRole("dialog", { name: "Merge contacts" });
    await dialog.getByRole("button", { name: "Merge with", exact: true }).click();
    await page.getByRole("combobox", { name: "Merge with: search" }).fill("Mensah");
    await page.getByRole("option", { name: /Kwame Mensah/ }).click();
    // Keep the other record this time.
    await dialog.getByRole("radiogroup", { name: "The contact to keep" }).getByRole("radio", { name: /Kwame Mensah/ }).click();
    await dialog.getByText(/Moves to Kwame Mensah/).waitFor();
    assert.ok(await fits(page), "the dialog fits at 390 px");
    await snap(page, "merge-dialog-390");
    await dialog.getByRole("button", { name: "Merge contacts" }).click();
    await page.waitForURL(new RegExp(`/contacts/${kept.id}\\?merge=`));
    await merges.run({ workspaceId: ws.id, jobId: jobOf(page) });
    await page.getByText("Merged into this record").waitFor({ timeout: 10_000 });
    assert.ok(await fits(page));
    await snap(page, "merge-done-390");

    await page.goto(contactUrl(gone.id));
    await page.waitForURL(new RegExp(`/contacts/${kept.id}\\?mergedFrom=1`));
    await page.getByText("The contact you opened was merged into this one.").waitFor();
    await page.context().close();
  });

  await t.test("companies merge the same way", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/companies/${keptCo.id}`);
    await page.getByRole("button", { name: "More actions for Atlas Freight Partners" }).click();
    await page.getByRole("menuitem", { name: "Merge…" }).click();
    const dialog = page.getByRole("dialog", { name: "Merge companies" });
    await dialog.getByRole("button", { name: "Merge with", exact: true }).click();
    await page.getByRole("combobox", { name: "Merge with: search" }).fill("Atlas Freight");
    await page.getByRole("option", { name: /^Atlas Freight(?! Partners)/ }).click();
    await dialog.getByRole("radiogroup", { name: "Domain" }).getByRole("radio", { name: "atlas.test" }).click();
    await dialog.getByText("Nothing else points at Atlas Freight.").waitFor();
    await dialog.getByRole("button", { name: "Merge companies" }).click();
    await page.waitForURL(/[?&]merge=/);
    await merges.run({ workspaceId: ws.id, jobId: jobOf(page) });
    await page.getByText("Merged into this record").waitFor({ timeout: 10_000 });
    await page.getByText("atlas.test").first().waitFor();
    await page.context().close();
  });

  await t.test("a duplicate hint in the edit form opens the merge with that record chosen", async () => {
    await insert("insert into companies (workspace_id, name, domain, owner_membership_id) values ($1, 'Harbor Supplies', 'harbor.test', $2) returning id", [ws.id, ownerId]);
    const editing = await insert("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Harbor Supply Co', $2) returning id", [ws.id, ownerId]);
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/companies/${editing.id}`);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit company" });
    await form.getByLabel("Domain").fill("harbor.test");
    const panel = form.locator("#company-duplicates");
    await panel.getByText("You can still save, or merge the two companies.").waitFor();
    await panel.getByRole("button", { name: "Merge with Harbor Supplies" }).click();
    await form.waitFor({ state: "detached" });
    const dialog = page.getByRole("dialog", { name: "Merge companies" });
    await dialog.getByRole("button", { name: "Merge with", exact: true }).getByText("Harbor Supplies").waitFor();
    await dialog.getByText("Nothing else points at Harbor Supplies.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    // The edit was dropped, not saved.
    assert.equal((await admin.query("select domain from companies where id = $1", [editing.id])).rows[0].domain, null);
    await page.context().close();
  });

  await t.test("a Rep is not offered Merge", async () => {
    const other = await insert("insert into contacts (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Rep', 'Own', 'rep@own.test', $2) returning id", [ws.id, ws.memberships[1]]);
    const page = await open(rep);
    await page.goto(contactUrl(other.id));
    await page.getByRole("heading", { name: "Rep Own", level: 1 }).waitFor();
    const more = page.getByRole("button", { name: "More actions for Rep Own" });
    if (await more.count()) {
      await more.click();
      assert.equal(await page.getByRole("menuitem", { name: "Merge…" }).count(), 0);
    }
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
