import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const W = "/api/v1/workspaces/{workspaceId}";

// TC-CFG-007 (views part) AC-CFG-011 to AC-CFG-015, AC-CFG-019: the views bar on the lists. Saving, sharing, a default
// view, saving changes, a view that needs attention, a view no longer available, deleting, keyboard only, 390 and
// 1440 px.
test("TC-CFG-007 the views bar in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customization_views_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
  ]);
  const at = (path) => path.replace("{workspaceId}", ws.id);
  const newLead = async (lastName, as) => {
    const res = await call("POST", `${W}/leads`, { path: at(`${W}/leads`), as, body: { lastName, email: `${lastName.toLowerCase()}@example.com` }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  await newLead("Adams", rep);
  await newLead("Baker", owner);
  const contacted = await newLead("Clark", owner);
  await admin.query("update leads set status = 'CONTACTED' where id = $1", [contacted.id]);
  const field = await call("POST", `${W}/custom-fields`, {
    path: at(`${W}/custom-fields`),
    as: owner,
    body: { entity: "LEAD", key: "badge", label: "Trade fair badge", type: "TEXT", required: false },
    headers: { "Idempotency-Key": randomUUID() },
  });
  assert.equal(field.status, 201, JSON.stringify(field.body));
  const pipeline = await call("POST", `${W}/pipelines`, {
    path: at(`${W}/pipelines`),
    as: owner,
    body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] },
  });
  assert.equal(pipeline.status, 201, JSON.stringify(pipeline.body));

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
  const leadsUrl = `${web.origin}/w/${ws.id}/leads`;
  const bar = (page) => page.getByRole("navigation", { name: "Saved views" });
  const current = (page) => bar(page).locator("[aria-current=page]");
  /** The names in the leads table once it settles. */
  const shows = (page, ...names) =>
    page.waitForFunction(
      (wanted) => {
        const section = document.querySelector("section[aria-label=Leads]");
        if (!section || section.getAttribute("aria-busy")) return false;
        const got = [...section.querySelectorAll("tbody a")].map((a) => a.textContent?.trim()).sort();
        return JSON.stringify(got) === JSON.stringify(wanted);
      },
      [...names].sort(),
      { timeout: 10000 },
    );
  let viewId;

  await t.test("the Owner saves a filtered list as a shared default view", async () => {
    const page = await open(owner);
    await page.goto(leadsUrl);
    await shows(page, "Adams", "Baker", "Clark");
    assert.match(await current(page).textContent(), /All leads/);
    assert.equal(await page.getByRole("button", { name: "Save view" }).count(), 0, "nothing to save yet");
    await page.getByRole("button", { name: "New", exact: true }).click();
    await shows(page, "Adams", "Baker");
    await page.getByRole("button", { name: "Save view" }).click();
    const dialog = page.getByRole("dialog", { name: "Save view" });
    await dialog.getByRole("button", { name: "Save view" }).click();
    await dialog.getByText("Enter a name.").waitFor();
    await dialog.getByLabel("Name").fill("New this week");
    await dialog.getByRole("radio", { name: "Everyone in the workspace" }).click();
    await dialog.getByLabel("Open this view when I open leads").check();
    await snap(page, "views-save-1440");
    await dialog.getByRole("button", { name: "Save view" }).click();
    await page.getByText("View “New this week” saved. It opens when you open leads.").waitFor();
    // The message comes before the page has switched to the new view.
    await current(page).filter({ hasText: "New this week" }).waitFor();
    assert.match(await current(page).textContent(), /New this week.*your default.*Everyone/);
    viewId = new URL(page.url()).searchParams.get("savedView");
    assert.ok(viewId, "the address names the view");
    const { rows: [stored] } = await admin.query("select visibility, filter from saved_views where id = $1", [viewId]);
    assert.deepEqual(stored, { visibility: "WORKSPACE", filter: { op: "and", children: [{ field: "status", operator: "eq", value: "NEW" }] } });
    await shows(page, "Adams", "Baker");
    assert.equal(await page.getByRole("button", { name: /^Save/ }).count(), 0, "unchanged");

    // A plain address opens the default view; "All leads" still opens the built-in list.
    await page.goto(leadsUrl);
    await page.waitForURL(/savedView=/);
    await shows(page, "Adams", "Baker");
    const sent = page.waitForRequest((request) => request.url().endsWith("/leads/query") && JSON.parse(request.postData()).viewId === viewId);
    await page.reload();
    await sent;
    await bar(page).getByRole("button", { name: "All leads" }).click();
    await shows(page, "Adams", "Baker", "Clark");
    assert.equal(new URL(page.url()).searchParams.get("savedView"), "all");
    await snap(page, "views-bar-1440");
    await page.context().close();
  });

  await t.test("the Owner saves changes to the view: a column, by keyboard", async () => {
    const page = await open(owner);
    await page.goto(`${leadsUrl}?savedView=${viewId}`);
    await shows(page, "Adams", "Baker");
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Trade fair badge" }).click();
    await page.keyboard.press("Escape");
    const save = page.getByRole("button", { name: "Save changes" });
    await save.focus();
    const patched = page.waitForRequest((request) => request.method() === "PATCH" && request.url().includes("/saved-views/"));
    await page.keyboard.press("Enter");
    assert.deepEqual(JSON.parse((await patched).postData()).columns, ["custom.badge"]);
    await page.getByText("View “New this week” saved.").waitFor();
    await page.getByRole("columnheader", { name: "Trade fair badge" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save changes" }).count(), 0);
    await page.context().close();
  });

  await t.test("a Rep uses the shared view inside their own scope, without editing it", async () => {
    const page = await open(rep);
    await page.goto(leadsUrl);
    await shows(page, "Adams");
    assert.match(await current(page).textContent(), /All leads/, "the Owner's default is not the Rep's");
    // Keyboard: Tab into the bar and open the view.
    await bar(page).getByRole("button", { name: /New this week/ }).focus();
    await page.keyboard.press("Enter");
    await shows(page, "Adams");
    await page.getByRole("button", { name: "Options for the view New this week" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), ["Open when I open leads"], "no rename, share or delete");
    await page.getByRole("menuitem", { name: "Open when I open leads" }).click();
    await page.getByText("“New this week” will open when you open leads.").waitFor();
    assert.equal(
      (await admin.query("select count(*)::int n from member_view_defaults where saved_view_id = $1", [viewId])).rows[0].n,
      2,
      "the Owner's default and the Rep's",
    );
    await page.context().close();
  });

  await t.test("a view whose field was archived shows why, over the default list", async () => {
    // The API client's Origin no longer matches once the web server runs, so the field is archived directly.
    await admin.query("update custom_field_definitions set archived_at = now(), version = version + 1 where id = $1", [field.body.data.id]);
    const page = await open(owner);
    await page.goto(`${leadsUrl}?savedView=${viewId}`);
    await bar(page).getByText("Needs attention").waitFor();
    const banner = page.getByRole("status").filter({ hasText: "The view New this week needs attention" });
    await banner.getByText("The column Trade fair badge is no longer available.").waitFor();
    await shows(page, "Adams", "Baker", "Clark");
    await snap(page, "views-attention-1440");
    await page.context().close();
  });

  await t.test("a view no longer available, and deleting a view", async () => {
    const page = await open(owner);
    await page.goto(`${leadsUrl}?savedView=${randomUUID()}`);
    await page.getByText("This view is no longer available to you. Showing all leads.").waitFor();
    await page.goto(`${leadsUrl}?savedView=${viewId}`);
    await page.getByRole("button", { name: "Options for the view New this week" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete the view New this week?" });
    await confirm.getByText("Everyone it is shared with loses it.", { exact: false }).waitFor();
    await confirm.getByRole("button", { name: "Delete view" }).click();
    await page.getByText("View “New this week” deleted.").waitFor();
    assert.match(await current(page).textContent(), /All leads/);
    assert.equal(Number((await admin.query("select count(*) from member_view_defaults")).rows[0].count), 0, "defaults went with it");
    await page.context().close();
  });

  await t.test("contacts, companies and deals have the bar; 390 px fits", async () => {
    const page = await open(owner, 390);
    for (const [path, all] of [["contacts", "All contacts"], ["companies", "All companies"], ["deals", "All deals"]]) {
      await page.goto(`${web.origin}/w/${ws.id}/${path}`);
      await bar(page).getByRole("button", { name: all }).waitFor();
      assert.equal(await fits(page), true, `${path}: no sideways scroll`);
    }
    await page.goto(`${web.origin}/w/${ws.id}/contacts?sort=createdAt&direction=desc`);
    await page.getByRole("button", { name: "Save view" }).click();
    const dialog = page.getByRole("dialog", { name: "Save view" });
    await dialog.getByLabel("Name").fill("Newest contacts");
    await dialog.getByRole("button", { name: "Save view" }).click();
    await page.getByText("View “Newest contacts” saved.").waitFor();
    const { rows: [stored] } = await admin.query("select entity, sort from saved_views where name = 'Newest contacts'");
    assert.deepEqual(stored, { entity: "CONTACT", sort: { field: "createdAt", direction: "desc" } });
    await page.goto(leadsUrl);
    await bar(page).getByRole("button", { name: "All leads" }).waitFor();
    assert.equal(await fits(page), true, "leads: no sideways scroll");
    await snap(page, "views-bar-390");
    await page.context().close();
    assert.deepEqual(errors, []);
  });
});
