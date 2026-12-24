import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// Workspace home: the getting-started steps follow the workspace's real data (contacts, an active pipeline, other
// active members, pending invitations) and update as it changes; once all are done they give way to shortcuts, without
// showing again while the page loads; links appear only for roles that may take the step,
// others are told who can; a step whose check fails says so with a reference and recovers on retry; loading is
// shown as busy, never as "not done"; nothing scrolls sideways at 320 px.
test("workspace home getting-started steps in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_home_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const sam = await user("Sam Lee");
  const riya = await user("Riya Patel");
  const ws = await workspace("Northwind Studio", [{ user: sam, role: "OWNER" }]);
  const shared = await workspace("Harbor Supply", [
    { user: sam, role: "OWNER" },
    { user: riya, role: "REP" },
  ]);

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const open = async (person, viewport = { width: 1440, height: 900 }) => {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce", locale: "en-GB" });
    cleanup.push(() => context.close());
    await context.addCookies([{ name: "folio_access", value: person.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    return { page, errors };
  };
  const { page, errors } = await open(sam);
  const snap = async (name, target = page) => {
    if (shots) await target.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const section = (target = page) => target.getByRole("region", { name: "Get started with Folio" });
  const shortcuts = (target = page) => target.getByRole("region", { name: "Jump to" });
  const step = (title, target = page) => section(target).getByRole("listitem").filter({ hasText: title });
  const progress = (target = page) => section(target).getByRole("progressbar");
  const settledProgress = async (target = page) => {
    await section(target).getByText(/^\d+ of \d+ steps done$/).waitFor();
    return Number(await progress(target).getAttribute("aria-valuenow"));
  };

  await t.test("a new workspace: only the workspace step is done; each other step links to where it is taken", async () => {
    await page.goto(`${web.origin}/w/${ws.id}`);
    await page.getByRole("heading", { name: "Welcome, Sam Lee" }).waitFor();
    await page.getByText("You are an Owner in Northwind Studio.").waitFor();
    assert.equal(await settledProgress(), 1);
    assert.equal(await progress().getAttribute("aria-valuemax"), "4");
    assert.match(await step("Create your workspace").textContent(), /Completed/);
    for (const [title, path] of [
      ["Add your first contact", "/contacts"],
      ["Set up your sales pipeline", "/settings/pipelines"],
      ["Invite your team", "/settings/members"],
    ]) {
      const link = step(title).getByRole("link");
      assert.equal(await link.getAttribute("href"), `/w/${ws.id}${path}`, title);
      assert.doesNotMatch(await step(title).textContent(), /Completed/);
    }
    assert.match(await page.locator("main").textContent(), /Amounts use EUR and dates follow UTC\./);
    await snap("home-new-1440");
  });

  await t.test("steps complete from real data and give way to shortcuts when all are done", async () => {
    // A contact the caller can see.
    await admin.query("insert into contacts (workspace_id, first_name, owner_membership_id) values ($1, 'Jordan', $2)", [
      ws.id,
      ws.memberships[0],
    ]);
    // A pipeline, created the way an Owner does it.
    await step("Set up your sales pipeline").getByRole("link").click();
    await page.goto(`${web.origin}/w/${ws.id}/deals`);
    await page.getByRole("button", { name: "Create your pipeline" }).click();
    const dialog = page.getByRole("dialog", { name: "Create pipeline" });
    await dialog.getByLabel("Pipeline name").fill("New business");
    await dialog.getByRole("button", { name: "Create pipeline" }).click();
    await dialog.waitFor({ state: "detached" });
    // A pending invitation is progress, not completion.
    await page.goto(`${web.origin}/w/${ws.id}/settings/members`);
    await page.getByRole("button", { name: "Invite member" }).click();
    const invite = page.getByRole("dialog", { name: "Invite a member" });
    await invite.getByLabel("Email").fill("new.colleague@example.test");
    await invite.getByRole("button", { name: "Send invitation" }).click();
    await page.getByText("Invitation sent to new.colleague@example.test.").waitFor();

    await page.goto(`${web.origin}/w/${ws.id}`);
    assert.equal(await settledProgress(), 3);
    assert.match(await step("Add your first contact").textContent(), /Completed/);
    assert.match(await step("Set up your sales pipeline").textContent(), /Completed/);
    assert.match(await step("Invite your team").textContent(), /1 invitation is waiting to be accepted\./);

    // A second active member completes the last step.
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role, status) values ($1, $2, 'REP', 'ACTIVE')", [
      ws.id,
      riya.id,
    ]);
    await page.reload();
    await shortcuts().waitFor();
    assert.equal(await section().count(), 0, "a finished checklist is not shown");
    assert.deepEqual(
      await shortcuts().getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
      ["/leads", "/deals", "/contacts", "/companies"].map((path) => `/w/${ws.id}${path}`),
    );
    await snap("home-complete-1440");
  });

  await t.test("a finished workspace never shows the getting-started steps while it loads", async () => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/workspaces/*/pipelines*", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`${web.origin}/w/${ws.id}`);
    await page.getByRole("heading", { name: "Welcome, Sam Lee" }).waitFor();
    await page.getByRole("status").filter({ hasText: "Loading workspace" }).waitFor({ state: "attached" });
    // The other checks have answered by now; the steps must still not appear.
    await page.waitForTimeout(500);
    assert.equal(await section().count(), 0);
    assert.equal(await shortcuts().count(), 0);
    release();
    await shortcuts().waitFor();
    assert.equal(await section().count(), 0);
    await page.unroute("**/api/v1/workspaces/*/pipelines*");
  });

  await t.test("a Rep sees the steps without the actions they cannot take, and who can", async () => {
    const rep = await open(riya);
    await rep.page.goto(`${web.origin}/w/${shared.id}`);
    await rep.page.getByText("You are a Rep in Harbor Supply.").waitFor();
    await settledProgress(rep.page);
    assert.equal(await step("Add your first contact", rep.page).getByRole("link").count(), 1, "every role may add contacts");
    const pipeline = step("Set up your sales pipeline", rep.page);
    assert.equal(await pipeline.getByRole("link").count(), 0);
    assert.match(await pipeline.textContent(), /An Owner or Admin sets up pipelines\./);
    // Two active members: the team step is done for everyone.
    assert.match(await step("Invite your team", rep.page).textContent(), /Completed/);
    assert.deepEqual(rep.errors, []);
    await snap("home-rep-1440", rep.page);
  });

  await t.test("a step whose check fails says so with a reference and recovers on retry", async () => {
    await page.route("**/api/v1/workspaces/*/contacts?*", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "test", requestId: "req-home-contacts" } }),
      }),
    );
    await page.goto(`${web.origin}/w/${shared.id}`);
    const contact = step("Add your first contact");
    await contact.getByRole("alert").filter({ hasText: "Could not check this step." }).waitFor();
    assert.match(await contact.textContent(), /Reference: req-home-contacts/);
    assert.doesNotMatch(await contact.textContent(), /Completed|Build your customer database/, "a failure is not shown as not done");
    await page.unroute("**/api/v1/workspaces/*/contacts?*");
    await contact.getByRole("button", { name: "Try again" }).click();
    await contact.getByText("Build your customer database.").waitFor();
  });

  await t.test("while a check loads the step is busy, never shown as not done", async () => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/api/v1/workspaces/*/pipelines*", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`${web.origin}/w/${shared.id}`);
    const pipeline = step("Set up your sales pipeline");
    await pipeline.and(page.locator('[aria-busy="true"]')).waitFor();
    assert.equal(await section().getByText(/steps done/).count(), 0, "no count before every check has answered");
    assert.doesNotMatch(await pipeline.textContent(), /Choose the stages/);
    release();
    await pipeline.getByText("Choose the stages your deals move through.").waitFor();
    await page.unroute("**/api/v1/workspaces/*/pipelines*");
  });

  await t.test("320 px: a long name wraps and nothing scrolls sideways", async () => {
    const longName = `Bartholomew${"-Featherstonehaugh".repeat(6)}`;
    const person = await user(longName);
    const own = await workspace("Small Shop", [{ user: person, role: "OWNER" }]);
    const narrow = await open(person, { width: 320, height: 700 });
    await narrow.page.goto(`${web.origin}/w/${own.id}`);
    await narrow.page.getByRole("heading", { name: `Welcome, ${longName}` }).waitFor();
    await settledProgress(narrow.page);
    assert.equal(await narrow.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    await snap("home-320", narrow.page);
  });

  assert.deepEqual(errors, []);
});
