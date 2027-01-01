import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startBilling } from "./billing-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const DAY = 86_400_000;

// AC-OPS-067, 068 in the CRM's pages: what a workspace doesn't have is not offered, and its addresses say so.
test("TC-OPS-014 the CRM shows only the modules of the plan", async (t) => {
  const { app, admin, user, workspace, cleanup } = await startBilling(t, "folio_feature_access_ui_test");
  await sellPlan(admin, { code: "small", name: "Small", price: 900, entitlements: { seats: 5 }, modules: ["contacts", "leads", "deals", "activities"] });
  const olga = await user("Olga Owner");
  const rae = await user("Rae Rep");
  const { id, memberships } = await workspace("Smallville", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
  await subscribeTo(admin, id, "small", "ACTIVE", { seats: 5, period: new Date(Date.now() + 9 * DAY) });
  const { rows: [contact] } = await admin.query("insert into contacts (workspace_id, first_name, last_name, owner_membership_id) values ($1, 'Lena', 'Lind', $2) returning id", [id, memberships[0]]);
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  /** Requests that were refused: pages must not ask for what the workspace doesn't have. */
  const refused = [];
  async function open(who) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("response", (response) => response.url().includes("/api/") && [402, 404].includes(response.status()) && refused.push(`${response.status()} ${new URL(response.url()).pathname}`));
    return page;
  }
  const at = (path) => `${web.origin}/w/${id}${path}`;
  const links = (page, name) => page.getByRole("navigation", { name, exact: true }).first().getByRole("link").allTextContents();
  const closed = (page) => page.getByRole("heading", { name: "This isn't part of your plan" });

  await t.test("AC-OPS-067 the navigation and the settings leave out what the plan doesn't have", async () => {
    const page = await open(olga);
    await page.goto(at("/contacts"));
    await page.getByText("Lena Lind").first().waitFor();
    assert.deepEqual(await links(page, "Workspace"), ["Home", "My tasks", "Companies", "Contacts", "Leads", "Deals", "Settings"]);
    assert.equal(await page.getByRole("navigation", { name: "Saved views" }).count(), 0);
    await page.goto(at("/settings/integrations"));
    await page.getByRole("heading", { name: "Connections", exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Web forms" }).count(), 0);
    // The tabs that depend on the plan come with the membership.
    await page.getByRole("navigation", { name: "Settings", exact: true }).getByRole("link", { name: "Pipelines" }).waitFor();
    const tabs = await links(page, "Settings");
    for (const gone of ["Quotes", "Customization", "Lead scoring", "Automation", "API keys", "Inboxes"]) assert.equal(tabs.includes(gone), false, gone);
    for (const kept of ["General", "Members", "Pipelines", "Integrations", "Audit log", "Billing"]) assert.equal(tabs.includes(kept), true, kept);
    await page.goto(at("/settings"));
    await page.getByRole("heading", { name: "Settings" }).waitFor();
    await page.getByRole("button", { name: /Save/ }).first().waitFor();
    assert.equal(await page.getByRole("heading", { name: "Storage" }).count(), 0);
    await page.goto(at(`/contacts/${contact.id}`));
    await page.getByRole("heading", { name: "Lena Lind" }).waitFor();
    assert.equal(await page.getByRole("tab").count(), 0, "neither files nor emails");
    await page.waitForLoadState("networkidle");
    assert.deepEqual(refused, []);
    await page.context().close();
  });

  await t.test("AC-OPS-067 an address of a missing module says so and asks nothing of the API", async () => {
    const page = await open(olga);
    for (const path of ["/reports", "/dashboard", "/inbox", "/products", "/targets", "/imports", "/mailbox", "/settings/quotes", "/settings/automation", "/settings/api-keys", `/quotes/${id}`, `/settings/forms/${id}`]) {
      await page.goto(at(path));
      await closed(page).waitFor();
      await page.getByRole("link", { name: "See your plan" }).waitFor();
    }
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      if (shots) await page.screenshot({ path: join(shots, `crm-closed-${width}.png`) });
      assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, `at ${width}`);
    }
    assert.deepEqual(refused, []);
    await page.getByRole("link", { name: "See your plan" }).click();
    await page.waitForURL(/\/settings\/billing$/);
    await page.context().close();
    const rep = await open(rae);
    await rep.goto(at("/reports"));
    await closed(rep).waitFor();
    await rep.getByText("An Owner or Admin of your workspace can tell you more.").waitFor();
    await rep.getByRole("link", { name: "Go to Home" }).waitFor();
    await rep.context().close();
  });

  await t.test("AC-OPS-068 a page that was open finds out when its module goes", async () => {
    const page = await open(olga);
    await page.goto(at("/leads"));
    await page.getByRole("heading", { name: "Leads", exact: true }).waitFor();
    await sellPlan(admin, { code: "tiny", name: "Tiny", price: 500, entitlements: { seats: 5 }, modules: ["contacts"] });
    await admin.query("update subscriptions set plan_code = 'tiny', plan_version_id = (select id from billing_plan_versions where plan_code = 'tiny' and state = 'PUBLISHED') where workspace_id = $1", [id]);
    // The page may find out by itself first, and then there is no search box any more.
    await Promise.any([page.getByRole("searchbox").first().fill("lena"), closed(page).waitFor()]);
    await closed(page).waitFor();
    assert.equal((await links(page, "Workspace")).includes("Leads"), false);
    await page.getByRole("link", { name: "Contacts" }).first().click();
    await page.getByText("Lena Lind").first().waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-067 the import page offers only what the plan has, and says why another import is refused or waits", async () => {
    await sellPlan(admin, { code: "both", name: "Both", price: 800, entitlements: { seats: 5 }, modules: ["contacts", "leads", "imports"] });
    await sellPlan(admin, { code: "lists", name: "Lists", price: 700, entitlements: { seats: 5 }, modules: ["contacts", "imports"] });
    const plan = (code) => admin.query("update subscriptions set plan_code = $2, plan_version_id = (select id from billing_plan_versions where plan_code = $2 and state = 'PUBLISHED') where workspace_id = $1", [id, code]);
    const file = { name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from("Last name,Email\nLovelace,ada@example.com\n") };
    const shoot = async (page, name) => {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await settled(page.locator("main"));
        assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, `${name} at ${width}`);
        if (shots) await page.screenshot({ path: join(shots, `crm-import-${name}-${width}.png`) });
      }
    };
    const choices = async (page) => {
      const buttons = page.getByRole("group", { name: "What to import" }).getByRole("button");
      await buttons.first().waitFor();
      return buttons.allTextContents();
    };
    await plan("both");
    const page = await open(olga);
    await page.goto(at("/imports/new?entity=LEAD"));
    await page.locator("#import-file").setInputFiles(file);
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await page.waitForURL(/\?job=/);
    const jobId = new URL(page.url()).searchParams.get("job");

    // The plan changes while the page is open.
    await page.goto(at("/imports/new?entity=LEAD"));
    assert.deepEqual(await choices(page), ["Leads", "Contacts", "Companies"]);
    await page.locator("#import-file").setInputFiles(file);
    await plan("lists");
    await page.getByRole("button", { name: "Upload and continue" }).click();
    await page.getByRole("alert").filter({ hasText: "Your plan does not include this. An Owner can change the plan under Settings → Billing." }).waitFor();
    await shoot(page, "closed");

    for (const address of ["/imports/new?entity=LEAD", "/imports/new"]) {
      await page.goto(at(address));
      await page.getByRole("heading", { name: "Import contacts", level: 1 }).waitFor();
      assert.deepEqual(await choices(page), ["Contacts", "Companies"], address);
    }
    await shoot(page, "offered");
    await page.goto(at("/imports/new?entity=COMPANY"));
    await page.getByRole("heading", { name: "Import companies", level: 1 }).waitFor();

    for (const [status, done] of [["VALIDATING", "Checking 1 rows"], ["COMMITTING", "Importing 1 leads"]]) {
      await admin.query("update import_jobs set status = $2, ready_count = 1 where id = $1", [jobId, status]);
      await page.goto(at(`/imports/new?job=${jobId}`));
      await page.getByRole("heading", { name: done }).waitFor();
      await page.getByText("Your plan doesn’t include leads now, so this import waits. It continues by itself when a plan includes them again.").waitFor();
    }
    await shoot(page, "waits");
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
