import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startBilling } from "./billing-stack.mjs";
import { reactivate, suspend } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-OPS-020: what members see of a workspace that Folio suspended. The server's side is in operator-businesses.
test("TC-OPS-020 a suspended workspace in the CRM", async (t) => {
  const blobs = mkdtempSync(join(tmpdir(), "folio-suspended-"));
  Object.assign(process.env, { BLOB_DIR: blobs, SUPPORT_EMAIL: "help@folio.test" });
  t.after(() => {
    delete process.env.BLOB_DIR;
    delete process.env.SUPPORT_EMAIL;
    rmSync(blobs, { recursive: true, force: true });
  });
  const { app, admin, user, workspace, subscriptions, inside, cleanup } = await startBilling(t, "folio_workspace_suspended_test");
  const amara = await user("Amara Okafor");
  const rae = await user("Rae Moreno");
  const lone = await user("Lone Rep");
  const bay = await workspace("Lantern Bay Supply", [{ user: amara, role: "OWNER" }, { user: rae, role: "REP" }, { user: lone, role: "ADMIN" }]);
  const harbor = await workspace("Harbor Lane Studio", [{ user: rae, role: "REP" }, { user: await user("Hal Owner"), role: "OWNER" }]);
  await inside(bay.id, (tx) => subscriptions.startTrial(tx, bay.id));
  await admin.query("insert into contacts (workspace_id, last_name, email, owner_membership_id, archived_at) values ($1, 'Lindqvist', 'ada@x.test', $2, null), ($1, 'Archived', 'old@x.test', $2, now())", [bay.id, bay.memberships[0]]);
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce", acceptDownloads: true });
    context.setDefaultTimeout(15_000);
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const at = (path = "") => `${web.origin}/w/${bay.id}${path}`;
  const heading = (page) => page.getByRole("heading", { name: "Lantern Bay Supply is suspended" });

  await t.test("AC-OPS-029 AC-OPS-031 someone at work sees the notice at their next click, and keeps their session", async () => {
    const page = await open(rae);
    await page.goto(at());
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Contacts" }).waitFor();
    await suspend(admin, bay.id);
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Contacts" }).click();
    await heading(page).waitFor();
    assert.ok(await hasFocus(heading(page)), "a screen reader reads what happened");
    await page.getByText("Nobody can open its records").waitFor();
    await page.getByText("The Owner, Amara Okafor, can sort this out with Folio.").waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Workspace" }).count(), 0);
    for (const name of ["Contact support", "Open billing", "Export your data"]) assert.equal(await page.getByRole("link", { name }).count(), 0, name);
    await snap(page, "suspended-member");
    await page.goto(at("/exports"));
    await heading(page).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Exports" }).count(), 0);
    await page.getByRole("link", { name: /Harbor Lane Studio/ }).click();
    await page.waitForURL(`${web.origin}/w/${harbor.id}`);
    // The switcher says it too, and leads to the notice.
    await page.getByRole("button", { name: /Current workspace: Harbor Lane Studio/ }).click();
    const item = page.getByRole("menuitem", { name: /Lantern Bay Supply/ });
    await item.getByText("Suspended").waitFor();
    await snap(page, "suspended-switcher");
    await item.click();
    await heading(page).waitFor();
    // Choosing goes to the workspace that opens.
    await page.goto(`${web.origin}/workspaces`);
    await page.waitForURL(`${web.origin}/w/${harbor.id}`);
    await page.context().close();
  });

  await t.test("a member of nothing else lands on the notice", async () => {
    const page = await open(lone);
    await page.goto(`${web.origin}/workspaces`);
    await heading(page).waitFor();
    assert.equal(new URL(page.url()).pathname, `/w/${bay.id}`);
    await page.context().close();
  });

  await t.test("AC-OPS-031 the Owner reaches support, billing, the data and the erasure, and nothing else", async () => {
    const page = await open(amara);
    await page.goto(at("/contacts"));
    await heading(page).waitFor();
    assert.match(await page.getByRole("link", { name: /Write an email/ }).getAttribute("href"), /^mailto:help@folio\.test\?subject=Suspended%20workspace/);
    await snap(page, "suspended-owner");
    await page.getByRole("link", { name: /Contact support/ }).click();
    await page.getByRole("heading", { name: "Support", level: 1 }).waitFor();
    await page.getByRole("button", { name: "New request" }).click();
    await page.getByLabel("What is it about?").click();
    await page.getByRole("option", { name: "Account and sign-in" }).click();
    await page.getByLabel("Subject").fill("Why is our workspace closed?");
    await page.getByLabel("Message").fill("Please tell me what we have to do.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByRole("link", { name: "Why is our workspace closed?" }).click();
    await page.getByRole("heading", { name: "Why is our workspace closed?" }).waitFor();
    await page.getByText("Please tell me what we have to do.").waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Workspace" }).count(), 0);
    await snap(page, "suspended-support");
    await page.getByRole("link", { name: "Lantern Bay Supply is suspended" }).click();
    await page.getByRole("link", { name: /Open billing/ }).click();
    await page.getByRole("heading", { name: "Billing", level: 2 }).waitFor();
    await page.getByRole("region", { name: "Plan" }).waitFor();
    await page.getByText("Loading billing").waitFor({ state: "detached" });
    assert.equal(await page.getByRole("navigation", { name: "Settings" }).count(), 0);
    await snap(page, "suspended-billing");
    await page.getByRole("link", { name: "Lantern Bay Supply is suspended" }).click();
    await page.getByRole("link", { name: /Export your data/ }).click();
    await page.getByRole("heading", { name: "Exports", exact: true }).waitFor();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export contacts" }).click()]);
    const text = readFileSync(await file.path(), "utf8");
    assert.match(text, /Lindqvist/);
    assert.match(text, /Archived/, "archived records belong to the data too");
    await page.getByRole("status").filter({ hasText: "downloaded" }).waitFor();
    for (const noun of ["companies", "leads", "deals"]) {
      const saved = page.waitForEvent("download").catch(async () => assert.fail(`no file with ${noun}: ${await page.getByRole("main").textContent()}`));
      await page.getByRole("button", { name: `Export ${noun}` }).click();
      await saved;
    }
    await snap(page, "suspended-exports");
    await page.route("**/exports", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) }) : route.fallback()), { times: 1 });
    await page.getByRole("button", { name: "Export leads" }).click();
    await page.getByRole("alert").getByRole("button", { name: "Try again" }).waitFor();
    await page.getByRole("link", { name: "Lantern Bay Supply is suspended" }).click();
    await page.getByRole("link", { name: "erase this workspace" }).click();
    await page.getByRole("heading", { name: "Erase Lantern Bay Supply" }).waitFor();
    await snap(page, "suspended-erase");
    await page.context().close();
  });

  await t.test("the notice fits a phone and a tablet, and says when it cannot load", async () => {
    for (const width of [390, 768, 1024]) {
      for (const [who, name] of [[rae, "member"], [amara, "owner"]]) {
        const page = await open(who, width);
        await page.goto(at());
        await heading(page).waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} at ${width}`);
        await snap(page, `suspended-${name}-${width}`);
        if (who === amara) {
          await page.goto(at("/exports"));
          await page.getByRole("table", { name: "Exports" }).waitFor();
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `exports at ${width}`);
          await snap(page, `suspended-exports-${width}`);
        }
        await page.context().close();
      }
    }
    const page = await open(rae);
    await page.route("**/suspension", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) }));
    await page.goto(at());
    await page.getByRole("heading", { name: "This workspace is suspended" }).waitFor();
    await page.unroute("**/suspension");
    await page.getByRole("button", { name: "Try again" }).click();
    await heading(page).waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-030 once reactivated the notice opens the workspace by itself", async () => {
    const page = await open(rae);
    await page.goto(at("/contacts"));
    await heading(page).waitFor();
    await reactivate(admin, bay.id);
    // Coming back to the window asks again.
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await page.getByRole("heading", { name: "Contacts", level: 1 }).waitFor();
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
