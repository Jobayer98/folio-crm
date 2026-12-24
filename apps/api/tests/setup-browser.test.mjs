import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const digest = (value) => createHash("sha256").update(value).digest("hex");
const fakeHash = "$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA";

// WF-01 steps after a first workspace: stages, invitations and a lead, each validated, retryable and skippable.
test("workspace setup steps in Chromium", async (t) => {
  const { admin, cleanup } = await startStack(t, "folio_setup_browser");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];

  async function signedIn(email) {
    const user = randomUUID();
    await admin.query(
      "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, $2, 'Sam Lee', $3, now())",
      [user, email, fakeHash],
    );
    const access = randomBytes(32).toString("base64url");
    const refresh = randomBytes(32).toString("base64url");
    await admin.query(
      `insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '30 days')`,
      [user, randomUUID(), digest(access), digest(refresh)],
    );
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await context.addCookies(
      [["folio_access", access], ["folio_refresh", refresh]].map(([name, value]) => ({ name, value, url: web.origin, httpOnly: true, sameSite: "Lax" })),
    );
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return { page, user };
  }
  const snap = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const count = async (sql, id) => Number((await admin.query(sql, [id])).rows[0].count);
  const heading = (page, name) => page.getByRole("heading", { level: 1, name });
  const focused = (locator) => locator.evaluate((el) => document.activeElement === el);
  async function createWorkspace(page, name) {
    await page.goto(`${web.origin}/onboarding`);
    await page.getByLabel("Workspace name").fill(name);
    await choose(page, page, "Currency", "eur", /^EUR · Euro$/);
    await page.getByRole("button", { name: "Create workspace" }).click();
  }
  const fits = async (page, label) => {
    await page.setViewportSize({ width: 320, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label} at 320`);
    await snap(page, `${label}-320`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await snap(page, `${label}-1440`);
  };

  await t.test("every step creates its records, rejects bad input and never invites twice", async () => {
    const { page, user } = await signedIn("sam.setup@example.test");
    await createWorkspace(page, "Northwind Studio");
    await heading(page, "How do you sell?").waitFor();
    assert.ok(await focused(heading(page, "How do you sell?")), "focus follows the step");
    const workspace = (await admin.query("select id from workspaces where created_by_user_id = $1", [user])).rows[0].id;
    await fits(page, "setup-pipeline");

    // Two stages with one name are refused before anything is sent.
    await page.getByLabel("Stage 2 name").fill("New");
    await page.getByRole("button", { name: "Use these stages" }).click();
    await page.getByText("Give each stage a different name.").waitFor();
    assert.equal(await count("select count(*) from pipelines where workspace_id = $1", workspace), 0);
    await page.getByLabel("Stage 2 name").fill("Qualified");
    await page.getByRole("button", { name: "Remove stage Negotiation" }).click();
    await page.getByRole("button", { name: "Use these stages" }).click();

    await heading(page, "Who sells with you?").waitFor();
    assert.equal(await count("select count(*) from pipeline_stages where workspace_id = $1", workspace), 5);
    await fits(page, "setup-invite");
    await page.getByRole("button", { name: "Send invitations" }).click();
    await page.getByText("Enter an email address, or continue without inviting.").waitFor();
    // The second address is the caller's own, which the server refuses: the first stays sent and leaves the form.
    await page.getByLabel("Email 1").fill("dana@example.test");
    await page.getByLabel("Email 2").fill("sam.setup@example.test");
    await page.getByRole("button", { name: "Send invitations" }).click();
    await page.getByText("This person is already a member of the workspace.").waitFor();
    await page.getByText("Invited: dana@example.test").waitFor();
    await page.getByLabel("Email 1").fill("");
    await page.getByRole("button", { name: "Continue" }).click();

    await heading(page, "Who might buy from you next?").waitFor();
    assert.equal(await count("select count(*) from invitations where workspace_id = $1", workspace), 1);
    await fits(page, "setup-lead");
    await page.getByRole("button", { name: "Add lead" }).click();
    await page.getByText("Enter a last name.").waitFor();
    await page.getByLabel(/^Last name/).fill("Kessler");
    await page.getByRole("button", { name: "Add lead" }).click();
    await page.getByRole("alert").getByText("Enter an email address or a phone number.").waitFor();
    assert.equal(await count("select count(*) from leads where workspace_id = $1", workspace), 0);
    await page.getByLabel("Email", { exact: true }).fill("dana@kessler.test");
    // A double submit while the request is held sends one lead.
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let calls = 0;
    await page.route("**/leads", async (route) => {
      calls++;
      await gate;
      await route.continue();
    });
    await page.getByRole("button", { name: "Add lead" }).click();
    await page.getByRole("button", { name: "Adding lead…" }).waitFor();
    await page.evaluate(() => document.querySelector("form").requestSubmit());
    release();

    await heading(page, "Northwind Studio is ready").waitFor();
    assert.equal(calls, 1);
    assert.equal(await count("select count(*) from leads where workspace_id = $1", workspace), 1);
    await page.getByText("5 stages").waitFor();
    await page.getByText("1 sent").waitFor();
    await page.getByText("Kessler", { exact: true }).waitFor();
    await fits(page, "setup-ready");
    await page.getByRole("link", { name: "Open your workspace" }).click();
    await page.waitForURL(`${web.origin}/w/${workspace}`);

    // Another workspace opens straight away: the steps are for a first one.
    await createWorkspace(page, "Second Studio");
    await page.waitForURL(/\/w\/[0-9a-f-]{36}$/);
    await page.context().close();
  });

  await t.test("every step can be skipped, and a failed request keeps the step", async () => {
    const { page, user } = await signedIn("kit.setup@example.test");
    await createWorkspace(page, "Quiet Co");
    await page.route("**/pipelines", (route) => route.abort("connectionreset"), { times: 1 });
    await page.getByRole("button", { name: "Use these stages" }).click();
    await page.getByText("Check your connection and try again.").waitFor();
    await page.getByRole("button", { name: "Set up later" }).click();
    await page.getByRole("button", { name: "I’m working alone for now" }).click();
    await page.getByRole("button", { name: "Skip" }).click();
    await page.getByText("Not set up yet").waitFor();
    await page.getByText("None sent").waitFor();
    await page.getByText("Not added").waitFor();
    const workspace = (await admin.query("select id from workspaces where created_by_user_id = $1", [user])).rows[0].id;
    assert.equal(await count("select count(*) from pipelines where workspace_id = $1", workspace), 0);
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
