import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const REASON = "Their company asked us to, ticket 4711.";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// TC-OPS-007, the Users pages in Chromium. What the server does is tested in operator-users.
test("TC-OPS-007 users in the platform admin", async (t) => {
  const { admin, adminOrigin, operator, entries, count, user, workspace, cleanup } = await startConsole(t, "folio_operator_users_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who, viewport = { width: 1440, height: 900 }) {
    const context = await chrome.newContext({ viewport, reducedMotion: "reduce", acceptDownloads: true });
    context.setDefaultTimeout(10_000);
    await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const go = (page, path) => page.goto(adminOrigin + path);
  const ready = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const metric = (page, name) => page.getByRole("region", { name: "Users in numbers" }).locator(".metric").filter({ has: page.getByText(name, { exact: true }) });
  const heading = (page, name) => page.getByRole("heading", { name, level: 1 });
  const button = (page, name) => page.getByRole("button", { name, exact: true });

  const sam = await operator("Support Admin", "Sam Rivera");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  await admin.query("insert into operator_roles (name, description, permissions) values ('Users only', 'For this test', '{users.view}'), ('Businesses only', 'For this test', '{businesses.view}')");
  const uma = await operator("Users only", "Uma Voss");
  const bo = await operator("Businesses only", "Bo Lind");

  const ada = await user("Ada Lindqvist", "ada@northwind.test");
  const lee = await user("Lee Locked", "lee@northwind.test");
  const pia = await user("Pia Pending", "pia@pending.test");
  const dan = await user("Dan Disabled", "dan@fabrikam.test");
  const north = await workspace("Northwind Studio", [{ user: ada, role: "OWNER" }, { user: lee, role: "REP" }]);
  await workspace("Fabrikam", [{ user: dan, role: "OWNER" }, { user: ada, role: "MANAGER", status: "DEACTIVATED" }]);
  await admin.query("update auth_sessions set ip = '203.0.113.24', user_agent = $2, created_at = now() - interval '3 hours' where user_id = $1", [ada.id, CHROME]);
  await admin.query("insert into auth_sessions (user_id, family_id, refresh_hash, expires_at, ip, user_agent) values ($1, $2, encode(sha256('phone'), 'hex'), now() + interval '9 days', '2001:db8::7', $3)", [ada.id, randomUUID(), IPHONE]);
  await admin.query("update users set last_active_at = now() where id = $1", [ada.id]);
  await admin.query("update users set locked_at = now() - interval '2 hours', failed_count = 8, last_active_at = now() - interval '2 days' where id = $1", [lee.id]);
  await admin.query("update users set verified_at = null where id = $1", [pia.id]);
  await admin.query("update users set disabled_at = now() - interval '1 day', disabled_reason = 'Left the company on bad terms; the Owner asked.' where id = $1", [dan.id]);
  await admin.query("delete from auth_sessions where user_id = any($1)", [[pia.id, dan.id]]);
  for (const [kind, hours, ip, device] of [["SIGNED_IN", 30, "203.0.113.24", CHROME], ["SIGN_IN_FAILED", 5, "198.51.100.9", null], ["PASSWORD_RESET_REQUESTED", 4, "203.0.113.24", CHROME], ["PASSWORD_RESET", 4, "203.0.113.24", CHROME], ["SESSION_REPLAYED", 2, "2001:db8:85a3:8d3:1319:8a2e:370:7348", IPHONE], ["SIGN_IN_REFUSED", 1, "198.51.100.9", CHROME], ["SESSIONS_ENDED", 0, null, null]])
    await admin.query("insert into user_security_events (user_id, kind, ip, device, occurred_at) values ($1, $2, $3, $4, now() - make_interval(hours => $5))", [ada.id, kind, ip, device, hours]);
  for (let n = 0; n < 30; n += 1) {
    const made = await user(`${["Mara", "Jonas", "Ines", "Tomas", "Lucia"][n % 5]} ${["Holt", "Berg", "Costa", "Novak", "Reyes", "Falk"][n % 6]}`);
    await admin.query("update users set last_active_at = now() - make_interval(hours => $2), created_at = now() - make_interval(days => $3) where id = $1", [made.id, n * 31 + 5, n * 9 + 1]);
  }

  await t.test("AC-OPS-032 the list shows, searches, filters, sorts and exports, and keeps its state in the address", async () => {
    const page = await open(viewer);
    await go(page, "/users");
    await row(page, "Ada Lindqvist").waitFor();
    assert.equal(await metric(page, "All users").locator(".v").textContent(), "34");
    assert.match(await page.locator("tbody tr").first().textContent(), /Ada Lindqvist.*ada@northwind\.test.*Active.*Verified.*1.*just now/s, "the last active one comes first");
    await shot(page, "users");
    await metric(page, "Locked").click();
    await page.waitForURL(/status=LOCKED/);
    await page.getByText("1–1 of 1").waitFor();
    await row(page, "Lee Locked").getByText("Locked", { exact: true }).waitFor();
    await metric(page, "Not verified").click();
    await page.waitForURL(/verified=no/);
    await row(page, "Pia Pending").getByText("Pending", { exact: true }).waitFor();
    await go(page, "/users?businesses=one&sort=name");
    await page.getByText("1–3 of 3").waitFor();
    assert.match(await page.locator("tbody tr").first().textContent(), /Ada/);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    assert.match(file.suggestedFilename(), /^users-\d{4}-\d\d-\d\d\.csv$/);
    assert.equal(readFileSync(await file.path(), "utf8").trim().split(/\r?\n/).length, 4);
    await page.getByRole("searchbox", { name: "Search name, email or ID" }).fill("nobody like this");
    await page.getByRole("heading", { name: "No matches" }).waitFor();
    // A viewer looks and changes nothing.
    await go(page, "/users?search=ada%40");
    await page.getByRole("button", { name: "Actions for Ada Lindqvist" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), ["View profile"]);
    await page.context().close();
  });

  await t.test("AC-OPS-032 every tab of a user has its own address, and links lead to and from the business", async () => {
    const page = await open(viewer);
    await go(page, `/businesses/${north.id}/members`);
    await row(page, "Lee Locked").getByText("Locked", { exact: true }).waitFor();
    await shot(page, "business-members");
    await row(page, "Ada Lindqvist").click();
    await page.waitForURL(`${adminOrigin}/users/${ada.id}`);
    await heading(page, "Ada Lindqvist").waitFor();
    await ready(page);
    await shot(page, "user-profile");
    for (const name of ["Disable user", "End all sessions"]) assert.equal(await button(page, name).count(), 0);
    const tab = async (name, path) => {
      await page.getByRole("navigation", { name: "User sections" }).getByRole("link", { name }).click();
      await page.waitForURL(`${adminOrigin}/users/${ada.id}/${path}`);
      await ready(page);
      await shot(page, `user-${path}`);
    };
    await tab("Business Memberships", "memberships");
    assert.match(await row(page, "Fabrikam").textContent(), /Manager.*Deactivated/s);
    await tab("Active Sessions", "sessions");
    assert.match(await page.locator("tbody tr").first().textContent(), /iOS.*2001:db8::7/s);
    assert.match(await row(page, "Windows").textContent(), /Chrome on Windows.*203\.0\.113\.24.*3 h ago/s);
    assert.equal(await page.getByRole("button", { name: /^Actions for/ }).count(), 0, "a viewer ends no session");
    await tab("Security Events", "security");
    await row(page, "An old session was used again").waitFor();
    assert.equal(await page.locator("tbody tr").count(), 7);
    await tab("Audit History", "audit");
    await page.getByRole("heading", { name: "Nothing yet" }).waitFor();
    await tab("Business Memberships", "memberships");
    await row(page, "Northwind Studio").click();
    await page.waitForURL(`${adminOrigin}/businesses/${north.id}`);
    await go(page, `/users/${ada.id}/nonsense`);
    await page.getByText("Page not found").first().waitFor();
    for (const id of [randomUUID(), "nonsense"]) {
      await go(page, `/users/${id}`);
      await page.getByRole("link", { name: "Back to users" }).waitFor();
    }
    await page.context().close();
  });

  await t.test("BR-OPS-005 a role without the area sees no way in, and no dead links", async () => {
    const page = await open(bo);
    await go(page, "/users");
    await page.getByRole("heading", { name: "Access denied" }).waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Users" }).count(), 0);
    await go(page, `/businesses/${north.id}/members`);
    await row(page, "Ada Lindqvist").waitFor();
    assert.equal(await page.locator('main a[href^="/users/"]').count(), 0);
    await page.context().close();
    const only = await open(uma);
    await go(only, `/users/${ada.id}/memberships`);
    await row(only, "Northwind Studio").waitFor();
    assert.equal(await only.locator('main a[href^="/businesses/"]').count(), 0);
    await only.context().close();
  });

  await t.test("AC-OPS-035 an administrator ends one session, and then all", async () => {
    const page = await open(sam);
    await go(page, `/users/${ada.id}/sessions`);
    await page.getByRole("button", { name: "Actions for Chrome on Windows" }).click();
    await page.getByRole("menuitem", { name: "End session" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Other sessions and the password stay as they are.").waitFor();
    await dialog.getByRole("button", { name: "End session" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText("1–1 of 1").waitFor();
    assert.equal(await row(page, "Windows").count(), 0);
    await button(page, "End all sessions").click();
    await dialog.getByText("1 open session is signed out within a minute.").waitFor();
    await dialog.getByRole("textbox", { name: "Reason" }).or(dialog.locator('[name="reason"]')).first().fill(REASON);
    await dialog.getByRole("button", { name: "End all sessions" }).click();
    await page.getByRole("heading", { name: "No active sessions" }).waitFor();
    await button(page, "End all sessions").waitFor({ state: "detached" });
    assert.equal(await count("select count(*) from auth_sessions where user_id = $1 and revoked_at is null", [ada.id]), 0);
    await page.context().close();
  });

  await t.test("AC-OPS-033 AC-OPS-034 disabling, enabling and unlocking say what happens, need a reason and survive a failure", async () => {
    const page = await open(sam);
    await go(page, `/users/${ada.id}`);
    await button(page, "Disable user").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Sign-in is closed for every business they work in (1).").waitFor();
    await settled(dialog);
    await shot(page, "user-disable");
    await dialog.getByRole("button", { name: "Disable user" }).click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    await dialog.locator('[name="reason"]').fill(REASON);
    await page.route("**/operator/users/*/disable", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable. Please try again.", requestId: randomUUID() } }) }), { times: 1 });
    await dialog.getByRole("button", { name: "Disable user" }).click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(await dialog.locator('[name="reason"]').inputValue(), REASON, "what was typed is kept");
    await dialog.getByRole("button", { name: "Disable user" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText(/^Disabled \d/).waitFor();
    await page.getByText(REASON).waitFor();
    assert.equal(await button(page, "Disable user").count(), 0);
    await shot(page, "user-disabled");
    await page.getByRole("navigation", { name: "User sections" }).getByRole("link", { name: "Audit History" }).click();
    await row(page, "User: disable").getByText(REASON).waitFor();
    assert.equal((await entries("action = 'user.disable' and result = 'SUCCESS' and operator_name = 'Sam Rivera'")).length, 1);
    await button(page, "Enable").click();
    await dialog.locator('[name="reason"]').fill("The Owner cleared it up with us.");
    await dialog.getByRole("button", { name: "Enable user" }).click();
    await button(page, "Disable user").waitFor();

    // Someone else was faster: the refusal shows, and behind it the user as they are now.
    await go(page, `/users/${lee.id}`);
    await page.getByText(/after too many failed sign-ins/).waitFor();
    await shot(page, "user-locked");
    await button(page, "Unlock").click();
    await admin.query("update users set locked_at = null, failed_count = 0 where id = $1", [lee.id]);
    await dialog.locator('[name="reason"]').fill(REASON);
    await dialog.getByRole("button", { name: "Unlock" }).click();
    await dialog.getByText("This user is not locked.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByText(/after too many failed sign-ins/).waitFor({ state: "detached" });

    await go(page, "/users?status=PENDING");
    await page.getByRole("button", { name: "Actions for Pia Pending" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), ["View profile", "Resend verification", "Disable user"]);
    await page.keyboard.press("Escape");
    await page.context().close();
  });

  await t.test("a failed load says so and can be tried again", async () => {
    const page = await open(viewer);
    const down = (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable. Please try again.", requestId: randomUUID() } }) });
    await page.route(`**/operator/users/${ada.id}/sessions**`, down);
    await go(page, `/users/${ada.id}/sessions`);
    await heading(page, "Ada Lindqvist").waitFor();
    await button(page, "Try again").waitFor();
    assert.equal(await page.getByRole("heading", { name: "No active sessions" }).count(), 0, "a failure is not an empty list");
    await page.unroute(`**/operator/users/${ada.id}/sessions**`);
    await button(page, "Try again").click();
    await page.getByRole("heading", { name: "No active sessions" }).waitFor();
    await page.context().close();
  });

  await t.test("every page fits at every width", async () => {
    await admin.query("insert into auth_sessions (user_id, family_id, refresh_hash, expires_at, ip, user_agent) values ($1, $2, encode(sha256('again'), 'hex'), now() + interval '9 days', '2001:db8:85a3:8d3:1319:8a2e:370:7348', $3)", [ada.id, randomUUID(), CHROME]);
    await Promise.all([390, 768, 1024, 1440].map(async (width) => {
      const page = await open(sam, { width, height: 900 });
      for (const [name, path] of [["users", "/users"], ["user", `/users/${ada.id}`], ["user-memberships", `/users/${ada.id}/memberships`], ["user-sessions", `/users/${ada.id}/sessions`], ["user-security", `/users/${ada.id}/security`], ["user-audit", `/users/${ada.id}/audit`], ["user-disabled", `/users/${dan.id}`]]) {
        await go(page, path);
        await page.locator("h1").waitFor();
        await ready(page);
        await shot(page, `${name}-${width}`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} at ${width}`);
      }
      await page.context().close();
    }));
  });
  assert.deepEqual(problems, []);
});
