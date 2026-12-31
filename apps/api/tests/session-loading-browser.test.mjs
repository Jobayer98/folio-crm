import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { createApp } from "../dist/app.js";
import { hashPassword } from "../dist/auth/password.js";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

/** A promise with its resolver, to hold a routed request until the test lets it go. */
function gate() {
  let open;
  const closed = new Promise((resolve) => {
    open = resolve;
  });
  return { closed, open };
}

// D68 review finding (session loading): /login renders its form at once and never shows a session skeleton; sign in
// and sign out keep one progress state until the next page; background checks never clear typed input; stale checks
// cannot restore an identity after sign out; network, server and 401 answers are told apart; session expiry, failed
// sign out, back navigation, cross-tab changes and identity-scoped data are covered.
test("session loading: sign in, sign out and background checks in Chromium", async (t) => {
  const credentials = {
    PGDATABASE: "folio_session_ui_test",
    POSTGRES_PASSWORD: randomUUID(),
    MIGRATION_PASSWORD: randomUUID(),
    APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(), ERASURE_DB_PASSWORD: randomUUID(),
    REDIS_PASSWORD: randomUUID(),
  };
  const stack = await new DockerComposeEnvironment(root, ["docker-compose.yml", "docker-compose.test.yml"])
    .withEnvironment({ ...credentials, PGPORT: "0", REDIS_PORT: "0" })
    .withDefaultWaitStrategy(Wait.forHealthCheck())
    .up();
  const cleanup = [() => stack.down({ removeVolumes: true })];
  t.after(async () => {
    for (const step of cleanup.reverse()) await step();
  });
  const postgres = stack.getContainer("postgres-1");
  const redis = stack.getContainer("redis-1");
  Object.assign(process.env, credentials, {
    NODE_ENV: "test",
    PGHOST: postgres.getHost(),
    PGPORT: String(postgres.getMappedPort(5432)),
    REDIS_HOST: redis.getHost(),
    REDIS_PORT: String(redis.getMappedPort(6379)),
  });
  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const admin = new pg.Client({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    database: credentials.PGDATABASE,
    user: "folio_migrator",
    password: credentials.MIGRATION_PASSWORD,
  });
  await admin.connect();
  cleanup.push(() => admin.end());
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const password = randomUUID();
  const hash = await hashPassword(password);
  async function user(email, name, workspace) {
    const id = randomUUID();
    await admin.query(
      "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, $2, $3, $4, now())",
      [id, email, name, hash],
    );
    const { rows } = await admin.query(
      `insert into workspaces (name, currency, timezone, created_by_user_id, status)
       values ($1, 'USD', 'UTC', $2, 'ACTIVE') returning id`,
      [workspace, id],
    );
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER')", [
      rows[0].id,
      id,
    ]);
    return { id, email, workspace: rows[0].id };
  }
  const sam = await user("sam.lee@example.test", "Sam Lee", "Northwind Studio");
  const priya = await user("priya.nair@example.test", "Priya Nair", "Harbor Goods");

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  // Records, for the whole life of each document (client navigations included), any session skeleton or
  // "Checking session" text shown on /login, and "Checking session" anywhere.
  await context.addInitScript(() => {
    window.__seen = new Set();
    const look = () => {
      if (!document.body) return;
      if (location.pathname === "/login" && document.querySelector(".auth-loading")) window.__seen.add("login-skeleton");
      if (document.body.textContent.includes("Checking session")) window.__seen.add("checking-session");
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const seen = (p = page) => p.evaluate(() => [...window.__seen]);
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const requests = [];
  context.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/v1/auth/")) requests.push(`${request.method()} ${path}`);
  });
  const count = (entry) => requests.filter((r) => r === entry).length;
  const form = (p = page) => p.getByRole("button", { name: "Sign in", exact: true });

  await t.test("a signed-out visit shows the form while the check is still running, and keeps what was typed", async () => {
    const me = gate();
    await page.route("**/api/v1/auth/me", async (route) => {
      await me.closed;
      await route.continue();
    });
    await page.goto(`${web.origin}/login`);
    await form().waitFor();
    await page.getByLabel("Email").fill("typed@example.test");
    assert.equal(await page.getByRole("status").filter({ hasText: /session/i }).count(), 0);
    await snap("login-check-pending");
    const refreshed = page.waitForResponse("**/api/v1/auth/refresh");
    me.open();
    await refreshed;
    await page.unroute("**/api/v1/auth/me");
    assert.equal(await page.getByLabel("Email").inputValue(), "typed@example.test");
    assert.deepEqual(await seen(), []);
  });

  await t.test("a server failure on the check shows ErrorState with its reference and a retry beside the form", async () => {
    await page.route("**/api/v1/auth/me", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAVAILABLE", requestId: "req-session-503" } }),
      }),
    );
    await page.goto(`${web.origin}/login`);
    // Next.js's route announcer is also an alert: narrow to the ErrorState.
    const alert = page.getByRole("alert").filter({ hasText: "temporarily unavailable" });
    await alert.getByText("The service is temporarily unavailable. Please try again.").waitFor();
    await alert.getByText("Reference: req-session-503").waitFor();
    await form().waitFor();
    await snap("login-check-failed");
    await page.unroute("**/api/v1/auth/me");
    await alert.getByRole("button", { name: "Try again" }).click();
    await alert.waitFor({ state: "detached" });
    await form().waitFor();
  });

  await t.test("a network failure on the check says to check the connection, without a reference", async () => {
    await page.route("**/api/v1/auth/me", (route) => route.abort("internetdisconnected"));
    await page.goto(`${web.origin}/login`);
    const alert = page.getByRole("alert").filter({ hasText: "Check your connection" });
    await alert.getByText("Check your connection and try again.").waitFor();
    assert.equal(await alert.getByText(/Reference:/).count(), 0);
    await page.unroute("**/api/v1/auth/me");
  });

  await t.test("sign in keeps one pending state, ignores a second submit and lands in the workspace", async () => {
    await page.goto(`${web.origin}/login`);
    await page.getByLabel("Email").fill(sam.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    const login = gate();
    await page.route("**/api/v1/auth/login", async (route) => {
      await login.closed;
      await route.continue();
    });
    const before = count("POST /api/v1/auth/login");
    await page.getByLabel("Password", { exact: true }).press("Enter");
    const pending = page.getByRole("button", { name: "Signing in…" });
    await pending.waitFor();
    assert.ok(await pending.isDisabled());
    await page.getByLabel("Password", { exact: true }).press("Enter");
    // The spinner does not spin when the user asks for reduced motion.
    assert.equal(await pending.locator(".button-spinner").evaluate((el) => getComputedStyle(el).animationName), "none");
    await snap("login-signing-in");
    login.open();
    await page.waitForURL(`${web.origin}/w/${sam.workspace}`);
    await page.unroute("**/api/v1/auth/login");
    assert.equal(count("POST /api/v1/auth/login") - before, 1);
    await page.getByRole("button", { name: "Account: Sam Lee" }).waitFor();
    assert.deepEqual(await seen(), []);
  });

  await t.test("a failed sign out says so with a retry and leaves the user signed in", async () => {
    await page.route("**/api/v1/auth/logout", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAVAILABLE", requestId: "req-logout-503" } }),
      }),
    );
    await page.getByRole("button", { name: "Account: Sam Lee" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Could not sign out." });
    await alert.getByText("Reference: req-logout-503").waitFor();
    await snap("shell-sign-out-failed");
    assert.equal(page.url(), `${web.origin}/w/${sam.workspace}`);
    assert.equal(await page.locator("[inert]").count(), 0);
    await page.unroute("**/api/v1/auth/logout");
    await alert.getByRole("button", { name: "Try again" }).click();
    await page.waitForURL(`${web.origin}/login`);
  });

  await t.test("sign out shows one progress state, then the form without a check or a skeleton", async () => {
    await page.goto(`${web.origin}/login`);
    await page.getByLabel("Email").fill(sam.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await form().click();
    await page.waitForURL(`${web.origin}/w/${sam.workspace}`);
    const logout = gate();
    await page.route("**/api/v1/auth/logout", async (route) => {
      await logout.closed;
      await route.continue();
    });
    await page.getByRole("button", { name: "Account: Sam Lee" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByRole("status").getByText("Signing out…").waitFor();
    // The page stays in place but cannot be used while signing out.
    assert.equal(await page.locator("[inert]").count(), 1);
    await snap("shell-signing-out");
    const checks = count("GET /api/v1/auth/me");
    logout.open();
    await page.waitForURL(`${web.origin}/login`);
    await page.unroute("**/api/v1/auth/logout");
    await form().waitFor();
    assert.equal(count("GET /api/v1/auth/me"), checks, "/login after sign out asks nothing");
    assert.deepEqual(await seen(), []);
  });

  await t.test("a check still running when the user signs out cannot restore the identity", async () => {
    await page.getByLabel("Email").fill(sam.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    // Hold the gate's background check, which the workspace page starts as soon as it renders after sign in.
    const me = gate();
    let held = false;
    await page.route("**/api/v1/auth/me", async (route) => {
      held = true;
      await me.closed;
      await route.continue();
    });
    await form().click();
    await page.waitForURL(`${web.origin}/w/${sam.workspace}`);
    await page.getByRole("button", { name: "Account: Sam Lee" }).click();
    assert.ok(held, "the background check is in flight");
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByRole("status").getByText("Signing out…").waitFor();
    // The held check answers "signed in" only now, before sign out runs (they share the session lock).
    me.open();
    await page.waitForURL(`${web.origin}/login`);
    await page.unroute("**/api/v1/auth/me");
    await form().waitFor();
    await page.waitForTimeout(500);
    assert.equal(page.url(), `${web.origin}/login`);
  });

  await t.test("back navigation after sign out returns to sign in, not to the workspace", async () => {
    await page.getByLabel("Email").fill(sam.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await form().click();
    await page.waitForURL(`${web.origin}/w/${sam.workspace}`);
    await page.goto(`${web.origin}/w/${sam.workspace}/settings`);
    await page.getByRole("button", { name: "Account: Sam Lee" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.waitForURL(`${web.origin}/login`);
    await page.goBack();
    await page.waitForURL(`${web.origin}/login`);
    await form().waitFor();
    assert.equal(await page.getByText("Northwind Studio").count(), 0);
  });

  await t.test("an expired session found by a data request sends the user to sign in", async () => {
    await page.getByLabel("Email").fill(sam.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await form().click();
    await page.waitForURL(`${web.origin}/w/${sam.workspace}`);
    await page.getByRole("button", { name: "Account: Sam Lee" }).waitFor();
    // The navigation links appear once the membership answers (the account button needs only the session): wait for
    // the link, or ending the sessions first would make the membership request, not the click, find the expiry.
    const companies = page.getByRole("link", { name: "Companies" });
    await companies.waitFor();
    // The server ends every session of this user (as a password reset elsewhere would).
    await admin.query("delete from auth_sessions where user_id = $1", [sam.id]);
    await companies.click();
    await page.waitForURL(`${web.origin}/login`);
    await form().waitFor();
  });

  await t.test("another user's sign in in the same tab never shows the previous user's workspace", async () => {
    await page.getByLabel("Email").fill(priya.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await form().click();
    await page.waitForURL(`${web.origin}/w/${priya.workspace}`);
    await page.getByRole("button", { name: "Account: Priya Nair" }).waitFor();
    assert.equal(await page.getByText("Northwind Studio").count(), 0);
    const response = await page.request.get(`${web.origin}/api/v1/workspaces/${sam.workspace}`);
    assert.notEqual(response.status(), 200);
  });

  await t.test("cross-tab: sign out elsewhere keeps typed input; sign in elsewhere sends this tab on", async () => {
    const other = await context.newPage();
    try {
      await other.goto(`${web.origin}/login`);
      // Signed in as Priya: /login sends this tab on.
      await other.waitForURL(`${web.origin}/w/${priya.workspace}`);
      await other.goto(`${web.origin}/login`);
      await other.waitForURL(`${web.origin}/w/${priya.workspace}`);
      await page.getByRole("button", { name: "Account: Priya Nair" }).click();
      await page.getByRole("menuitem", { name: "Sign out" }).click();
      await page.waitForURL(`${web.origin}/login`);
      await other.waitForURL(`${web.origin}/login`);
      await other.getByLabel("Email").fill("draft@example.test");
      // A sign out in the first tab and a return to this tab both re-check; neither clears the draft.
      await page.evaluate(() => new BroadcastChannel("folio-session").postMessage("identity-changed"));
      await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await other.waitForTimeout(500);
      assert.equal(await other.getByLabel("Email").inputValue(), "draft@example.test");
      await page.getByLabel("Email").fill(sam.email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await form().click();
      await page.waitForURL(`${web.origin}/w/${sam.workspace}`);
      await other.waitForURL(`${web.origin}/w/${sam.workspace}`);
      assert.deepEqual(await seen(other), []);
    } finally {
      await other.close();
    }
  });

  assert.deepEqual(errors, []);
});
