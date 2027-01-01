import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { PASSWORD, codeFor, startConsole } from "./operator-stack.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];

// TC-OPS-019: the platform admin in Chromium. What the server allows is tested in operator-access and operator-account.
test("TC-OPS-019 the platform admin's shell, table and account", async (t) => {
  const { admin, adminOrigin, superAdmin, operator, entries, forgetCodes, liftLimits, cleanup } = await startConsole(t, "folio_operator_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  /** A window of its own, signed in as someone when given. */
  async function open(who, viewport = { width: 1440, height: 900 }) {
    const context = await chrome.newContext({ viewport, reducedMotion: "reduce", acceptDownloads: true });
    context.setDefaultTimeout(10_000);
    if (who) await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  /** Nothing sticks out sideways: the page has no more width than the window. */
  const fits = async (page, what) => assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, `${what} fits`);
  const go = async (page, path) => page.goto(adminOrigin + path);
  const query = (page) => Object.fromEntries(new URL(page.url()).searchParams);

  await t.test("an invited person chooses a password, sets up the code and lands on their first page", async () => {
    const { token } = await superAdmin("invite-first", { OPERATOR_EMAIL: "amara@folio.test", OPERATOR_NAME: "Amara Okafor" });
    const page = await open();
    await go(page, `/accept-invitation#token=${token}`);
    await page.getByRole("heading", { name: "Welcome to Platform Admin" }).waitFor();
    await page.waitForURL((url) => url.hash === "");
    await shot(page, "accept-invitation");
    await page.getByLabel(/^New password/).fill(PASSWORD);
    await page.getByLabel(/^Repeat new/).fill("Something else 42");
    await page.getByRole("button", { name: "Save and continue" }).click();
    assert.ok(await hasFocus(page.getByLabel(/^Repeat new/)), "the wrong field gets the focus");
    await page.getByLabel(/^Repeat new/).fill(PASSWORD);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await page.getByText("Key to type instead").waitFor();
    await page.getByRole("img", { name: "Code for your authenticator app" }).waitFor();
    const secret = (await page.locator("code.chip").textContent()).replaceAll(" ", "");
    await shot(page, "enrol");
    await page.getByLabel("Verification code").fill("000000");
    await page.getByRole("button", { name: "Confirm and sign in" }).click();
    await page.getByText("2 attempts left").waitFor();
    await page.getByLabel("Verification code").fill(codeFor(secret));
    await page.getByRole("button", { name: "Confirm and sign in" }).click();
    await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/overview");
    // Signing out ends the session; coming back asks for the password and then for the code, and goes on to the page asked for.
    await page.getByRole("button", { name: "Account menu, Amara Okafor, Super Admin" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await page.getByText("You are signed out.").waitFor();
    await shot(page, "login");
    await go(page, "/account");
    await page.waitForURL(/\/(login|session-expired)\?next=/);
    if (page.url().includes("session-expired")) await page.getByRole("link", { name: "Sign in again" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Enter your work email.").waitFor();
    await page.getByLabel("Work email").fill("amara@folio.test");
    await page.getByLabel(/^Password/).fill("Wrong horse 42");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("alert").filter({ hasText: /./ }).waitFor();
    assert.equal(await page.getByLabel("Work email").inputValue(), "amara@folio.test", "a refusal keeps what was typed");
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("heading", { name: "Enter your verification code" }).waitFor();
    await shot(page, "code");
    await forgetCodes();
    await page.getByLabel("Verification code").fill(codeFor(secret));
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Amara Okafor" }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/account");
    await go(page, "/reset-password");
    await page.getByRole("heading", { name: "This link does not work" }).waitFor();
    await page.context().close();
  });

  await t.test("a form sent before the scripts are there puts nothing in the address", async () => {
    const context = await chrome.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await go(page, "/login");
    await page.getByLabel("Work email").fill("amara@folio.test");
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await page.getByRole("button", { name: "Continue" }).click();
    assert.equal(page.url(), `${adminOrigin}/login`);
    await context.close();
  });

  const sam = await operator("Security Admin", "Sam Rivera");
  await admin.query("insert into operator_roles (name, description, permissions) values ('Coupons only', 'For this test', '{coupons.view}')");
  const cas = await operator("Coupons only", "Cas Lind");
  // A log long enough for several pages, over a year, with names that need care.
  await admin.query(`insert into operator_audit_logs (occurred_at, operator_name, operator_role, action, result, resource_type, resource_label, ip)
    select now() - n * interval '1 day', case when n % 3 = 0 then 'Dana <b>Petrova</b>' else 'Lee Okonkwo-Vandenberghe of the evening shift' end, 'Read-only Admin',
      case when n % 2 = 0 then 'operator.update' else 'session.start' end, (array['SUCCESS', 'FAILURE', 'DENIED'])[n % 3 + 1], 'operator', 'Somebody ' || n, ('10.0.0.' || n)::inet from generate_series(1, 200) n`);

  await t.test("AC-OPS-013: navigation, search and pages show what the role may use", async () => {
    const page = await open(sam);
    await go(page, "/");
    await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Administrators & Roles" }).waitFor();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit Logs" }).waitFor();
    await page.context().close();

    const limited = await open(cas);
    const asked = [];
    limited.on("request", (request) => request.url().includes("/api/v1/operator/") && asked.push(new URL(request.url()).pathname));
    await go(limited, "/audit");
    await limited.getByRole("heading", { name: "Access denied" }).waitFor();
    await limited.getByText("audit.view").waitFor();
    await shot(limited, "denied");
    assert.ok(!asked.some((path) => path.includes("audit")), "a refused page asks the server for nothing");
    assert.equal(await limited.getByRole("link", { name: "Audit Logs" }).count(), 0);
    await limited.keyboard.press("Control+k");
    await limited.getByRole("combobox", { name: "Search" }).fill("audit");
    await limited.getByText("No results for").waitFor();
    await limited.keyboard.press("Escape");
    await limited.getByRole("link", { name: "Go to the overview" }).click();
    await limited.getByRole("heading", { name: "Nothing to show for your role" }).waitFor();
    await shot(limited, "overview-nothing");
    await go(limited, "/account");
    await limited.getByRole("heading", { name: "Cas Lind" }).waitFor();
    assert.equal(await limited.getByRole("region", { name: "My recent actions" }).count(), 0, "parts of a page follow the permission too");
    await limited.context().close();
  });

  await t.test("AC-OPS-014: every page fits at every width, and the drawer holds the navigation on a phone", async () => {
    const [entry] = await entries("resource_label = 'Somebody 1'");
    for (const width of widths) {
      const page = await open(sam, { width, height: 900 });
      for (const [path, heading, name] of [["/audit", "Audit Logs", "audit"], [`/audit/${entry.id}`, "Log entry", "entry"], ["/account", "Sam Rivera", "account"], ["/account/preferences", "Sam Rivera", "preferences"], ["/nowhere", /not found|does not exist/i, "not-found"]]) {
        await go(page, path);
        await page.getByRole("heading", { name: heading }).first().waitFor();
        await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
        await fits(page, `${name} at ${width}`);
        await shot(page, `${name}-${width}`);
      }
      await go(page, "/audit");
      const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit Logs" });
      if (width < 900) {
        assert.equal(await link.isVisible(), false);
        await page.getByRole("button", { name: "Open navigation" }).click();
        await settled(page.locator("#sidebar"));
        await shot(page, `drawer-${width}`);
        assert.ok(await focusWithin(page.locator("#sidebar")), "the navigation takes the focus");
        await page.keyboard.press("Escape");
        assert.ok(await hasFocus(page.getByRole("button", { name: "Open navigation" })), "Escape gives the focus back");
      } else await link.waitFor();
      await page.context().close();
      for (const path of ["/login", "/forgot-password", "/session-expired", "/accept-invitation#token=x"]) {
        const out = await open(undefined, { width, height: 700 });
        await go(out, path);
        await out.getByRole("heading").first().waitFor();
        await fits(out, `${path} at ${width}`);
        if (width === 390) await shot(out, `out${path.replace(/\W/g, "-")}-${width}`);
        await out.context().close();
      }
    }
  });

  await t.test("AC-OPS-014: everything works with the keyboard alone", async () => {
    const page = await open(sam);
    await go(page, "/account");
    await page.getByRole("heading", { name: "Sam Rivera" }).waitFor();
    await page.keyboard.press("Tab");
    assert.ok(await hasFocus(page.getByRole("link", { name: "Skip to content" })));
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(page.locator("#page")));
    await page.keyboard.press("/");
    assert.ok(await hasFocus(page.getByRole("combobox", { name: "Search" })));
    await shot(page, "search");
    await page.keyboard.type("audit");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/audit$/);
    await page.keyboard.press("?");
    await page.getByRole("dialog", { name: "Keyboard shortcuts" }).waitFor();
    await shot(page, "shortcuts");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    // The rail names its icons, and the choice is kept.
    await page.keyboard.press("[");
    await page.getByRole("button", { name: "Expand sidebar" }).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Expand sidebar" }).focus();
    await page.getByRole("tooltip").filter({ hasText: "Expand sidebar" }).waitFor();
    await shot(page, "rail");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Collapse sidebar" }).waitFor();
    // A row is opened by its link, and closing the entry returns to the list.
    const link = page.locator("tbody tr").first().getByRole("link");
    await link.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", { name: "Log entry" });
    await drawer.getByText("Read only").waitFor();
    assert.ok(await focusWithin(drawer));
    await page.keyboard.press("Escape");
    await page.waitForURL(/\/audit$/);
    // A filter and a menu.
    await page.getByRole("button", { name: "Result", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Result" }).waitFor();
    await page.keyboard.press("Space");
    await page.waitForURL(/result=SUCCESS/);
    await page.keyboard.press("Escape");
    assert.ok(await hasFocus(page.getByRole("button", { name: /^Result/ })));
    await page.context().close();
  });

  await t.test("AC-OPS-015: a table's view lives in the address, and a new filter starts at the first page", async () => {
    const page = await open(sam);
    await go(page, "/audit");
    const rows = page.locator("tbody tr");
    const status = page.locator(".pager [aria-live]");
    await page.getByRole("button", { name: "Page 2" }).click();
    await page.waitForURL(/page=2/);
    await status.filter({ hasText: /^26–50 of/ }).waitFor();
    await page.getByRole("button", { name: "Result", exact: true }).click();
    await page.getByRole("dialog", { name: "Result" }).getByLabel("Denied").click();
    await page.waitForURL(/result=DENIED/);
    assert.equal(query(page).page, undefined);
    await page.getByRole("dialog", { name: "Result" }).getByLabel("Failed").click();
    await page.waitForURL(/result=[A-Z]+,[A-Z]+/);
    await shot(page, "filter");
    await page.keyboard.press("Escape");
    await page.getByRole("searchbox").fill("somebody 1");
    await page.waitForURL(/search=somebody/);
    await page.getByRole("button", { name: "Time" }).click();
    await page.waitForURL(/sort=time/);
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("dialog", { name: "Show columns" }).getByLabel("IP address").click();
    await page.waitForURL(/columns=/);
    await page.keyboard.press("Escape");
    await page.getByLabel("Rows").selectOption("10");
    await page.getByRole("button", { name: "Next page" }).click();
    await page.waitForURL(/page=2/);
    await status.filter({ hasText: /^11–20 of/ }).waitFor();
    await page.locator('.table-wrap[aria-busy="false"]').waitFor();
    const before = [query(page), await rows.allInnerTexts(), await status.textContent()];
    await page.reload();
    await status.filter({ hasText: /^11–20 of/ }).waitFor();
    await page.locator('.table-wrap[aria-busy="false"]').waitFor();
    assert.deepEqual([query(page), await rows.allInnerTexts(), await status.textContent()], before);
    assert.equal(await page.getByRole("columnheader", { name: "Time" }).getAttribute("aria-sort"), "ascending");
    await page.getByRole("columnheader", { name: "IP address" }).waitFor();
    // An entry opened from the list keeps the view, also when closed.
    await rows.first().getByRole("cell").nth(1).click();
    await page.getByRole("dialog", { name: "Log entry" }).waitFor();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(query(page), before[0]);
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await page.waitForURL((url) => !url.searchParams.has("search") && !url.searchParams.has("result"));
    assert.equal(await page.getByRole("searchbox").inputValue(), "");
    // What the address cannot mean is ignored; a page past the end becomes the last one.
    await go(page, "/audit?sort=drop&size=7&columns=nothing&page=9999&date=someday");
    await page.waitForURL((url) => /^\d{1,2}$/.test(url.searchParams.get("page") ?? ""));
    await rows.first().getByRole("link").waitFor();
    assert.equal(await page.locator("tbody b").count(), 0, "a name is text, never markup");
    await page.context().close();
  });

  await t.test("AC-OPS-016: the export holds what is filtered", async () => {
    const page = await open(sam);
    await go(page, "/audit?search=petrova&result=SUCCESS");
    await page.locator("tbody tr").first().getByRole("link").waitFor();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    const lines = readFileSync(await download.path(), "utf8").trimEnd().split("\r\n");
    assert.match(download.suggestedFilename(), /^audit-log-.*\.csv$/);
    assert.equal(lines.length, 67);
    assert.ok(lines[0].startsWith("\uFEFFTime (UTC)") && !lines[0].startsWith("\uFEFF\uFEFF"));
    await page.getByText("66 rows.").waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-017: slow, empty, failed and missing answers each have their state", async () => {
    const page = await open(sam);
    const list = (url) => url.pathname === "/api/v1/operator/audit";
    let release;
    await page.route(list, async (route) => {
      await new Promise((resolve) => { release = resolve; });
      await route.continue();
    });
    await go(page, "/audit");
    await page.locator("tbody .skeleton").first().waitFor();
    assert.equal(await page.getByText("No entries").count(), 0, "waiting is not the empty state");
    await shot(page, "state-loading");
    release();
    await page.locator("tbody tr").first().getByRole("link").waitFor();
    await page.unroute(list);

    await go(page, "/audit?search=nobody%20at%20all");
    await page.getByRole("heading", { name: "No matches" }).waitFor();
    await shot(page, "state-empty");
    await page.getByRole("button", { name: "Clear search and filters" }).click();
    await page.locator("tbody tr").first().getByRole("link").waitFor();

    // What was there stays when its refresh fails; a first answer that fails has a way to try again.
    const fail = (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-1" } }) });
    await page.route(list, fail);
    // Coming back to the window after half a minute asks again.
    await page.evaluate(() => {
      const later = Date.now() + 31_000;
      Date.now = () => later;
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await page.getByText("could not be brought up to date").waitFor({ timeout: 20_000 });
    assert.ok((await page.locator("tbody tr").count()) > 0);
    await shot(page, "state-refresh-failed");
    await page.reload();
    await page.getByRole("heading", { name: "This did not load" }).waitFor({ timeout: 20_000 });
    await page.getByText("req-1").waitFor();
    await shot(page, "state-failed");
    await page.unroute(list);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.locator("tbody tr").first().getByRole("link").waitFor();
    await page.route(list, (route) => route.abort());
    await page.reload();
    await page.getByText("Folio could not be reached").waitFor({ timeout: 20_000 });
    await page.unroute(list);

    for (const id of ["00000000-0000-4000-8000-000000000000", "not-an-id"]) {
      await go(page, `/audit/${id}`);
      await page.getByRole("heading", { name: "Entry not found" }).waitFor();
    }
    await shot(page, "state-missing");

    // A failed dialog keeps its text and says what happened.
    await go(page, "/account");
    await page.route("**/me/password", fail);
    await page.getByRole("button", { name: "Change password" }).click();
    const dialog = page.getByRole("dialog", { name: "Change password" });
    await dialog.getByLabel(/^Current/).fill(PASSWORD);
    await dialog.getByLabel(/^New password/).fill("Another horse 43");
    await dialog.getByLabel(/^Repeat new/).fill("Another horse 43");
    await dialog.getByRole("button", { name: "Change password" }).click();
    await dialog.getByRole("alert").getByText("did not answer as expected").waitFor();
    assert.equal(await dialog.getByLabel(/^New password/).inputValue(), "Another horse 43");
    await shot(page, "state-dialog-failed");
    await page.unroute("**/me/password");
    await page.context().close();
  });

  await t.test("AC-OPS-018: an operator changes their own account", async () => {
    await liftLimits();
    const page = await open(sam);
    await go(page, "/account");
    assert.equal(await page.getByLabel("Work email").getAttribute("readonly"), "");
    await page.getByLabel("Full name").fill("");
    await page.getByRole("button", { name: "Save profile" }).click();
    await page.getByText("Enter your name.").waitFor();
    await page.getByLabel("Full name").fill("Sam Rivera-Bloom");
    await page.getByLabel("Job title").fill("Security lead");
    await page.getByRole("button", { name: "Save profile" }).click();
    await page.getByText("Profile saved").waitFor();
    await page.getByRole("heading", { name: "Sam Rivera-Bloom" }).waitFor();
    // Changed elsewhere meanwhile: nothing is overwritten.
    await admin.query("update operators set version = version + 1 where id = $1", [sam.id]);
    await page.getByLabel("Job title").fill("Overwritten");
    await page.getByRole("button", { name: "Save profile" }).click();
    await page.getByText("Your account was changed meanwhile").waitFor();
    assert.equal(await page.getByLabel("Job title").inputValue(), "Overwritten");

    await admin.query("insert into operator_sessions (operator_id, token_hash, expires_at, confirmed_at, last_seen_at, ip, device) values ($1, repeat('d', 64), now() + interval '1 hour', now(), now(), '10.9.8.7', 'Mozilla/5.0 (iPhone) Safari/604')", [sam.id]);
    await page.reload();
    await page.getByRole("button", { name: "End session on Safari on iOS" }).click();
    const dialog = page.getByRole("dialog", { name: "End this session?" });
    await shot(page, "confirm");
    await dialog.getByRole("button", { name: "End session" }).click();
    await page.getByText("Session ended").waitFor();
    await page.getByText("10.9.8.7").waitFor({ state: "detached" });

    await page.getByRole("link", { name: "Account settings" }).click();
    await page.waitForURL(/preferences$/);
    assert.equal(await page.getByRole("switch", { name: "Disputed payments" }).isChecked(), true);
    await page.getByRole("switch", { name: "Weekly summary" }).click({ force: true });
    await page.getByRole("button", { name: "Save preferences" }).click();
    await page.getByText("Preferences saved").waitFor();
    await page.reload();
    assert.equal(await page.getByRole("switch", { name: "Weekly summary" }).isChecked(), true);

    // A session ended elsewhere sends the person to sign in again, back to where they were. The open page
    // is left first: it asks by itself too, and would go to sign in while the next one opens.
    await page.goto("about:blank");
    await admin.query("update operator_sessions set revoked_at = now() where operator_id = $1", [sam.id]);
    await go(page, "/audit?result=DENIED");
    await page.waitForURL(/\/session-expired\?next=|\/login\?next=/);
    assert.equal(query(page).next, "/audit?result=DENIED");
    await page.context().close();
  });

  assert.deepEqual(problems, [], "no script error, no blocked script and no hydration mismatch");
});
