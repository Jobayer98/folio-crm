import { choose, chosen } from "./combobox.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { createApp } from "../dist/app.js";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const fakeHash = "$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA";
// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [320, 375, 768, 1024, 1440];

// TC-TEN-009 Browser: onboarding, workspace switch data clearing, general settings, shell responsiveness.
// Covers AC-TEN-010 (switch clears and stops requesting the previous workspace), and the UI side of AC-TEN-001,
// AC-TEN-011, AC-TEN-013 and AC-TEN-052. Members, invitations, teams and acceptance are in tenancy-members-browser.test.mjs.
test("TC-TEN-009 onboarding, switcher, settings and app shell in Chromium", async (t) => {
  const credentials = {
    PGDATABASE: "folio_tenancy_ui_test",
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
    host: process.env.PGHOST, port: Number(process.env.PGPORT), database: credentials.PGDATABASE,
    user: "folio_migrator", password: credentials.MIGRATION_PASSWORD,
  });
  await admin.connect();
  cleanup.push(() => admin.end());
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  const sam = randomUUID();
  await admin.query(
    "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, 'sam.lee@example.test', 'Sam Lee', $2, now())",
    [sam, fakeHash],
  );
  const access = randomBytes(32).toString("base64url");
  const refresh = randomBytes(32).toString("base64url");
  await admin.query(
    `insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
     values ($1, $2, $3, $4, now() + interval '30 days')`,
    [sam, randomUUID(), digest(access), digest(refresh)],
  );
  const owner = randomUUID();
  await admin.query(
    "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, 'priya.nair@example.test', 'Priya Nair', $2, now())",
    [owner, fakeHash],
  );
  async function seed(name, role, status = "ACTIVE") {
    const { rows } = await admin.query(
      `insert into workspaces (name, currency, timezone, created_by_user_id, status, erasure_requested_at, erasure_due_at)
       values ($1, 'USD', 'America/New_York', $2, $3::text,
         case when $3::text = 'ERASURE_REQUESTED' then now() end,
         case when $3::text = 'ERASURE_REQUESTED' then now() + interval '30 days' end) returning id`,
      [name, owner, status],
    );
    if (role !== "OWNER") {
      await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER')", [rows[0].id, owner]);
    }
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, $3)", [rows[0].id, sam, role]);
    return rows[0].id;
  }

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "en-GB",
    timezoneId: "Europe/Berlin",
    reducedMotion: "reduce",
  });
  await context.addCookies([
    { name: "folio_access", value: access, url: web.origin, httpOnly: true, sameSite: "Lax" },
    { name: "folio_refresh", value: refresh, url: web.origin, httpOnly: true, sameSite: "Lax" },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  async function noOverflow(label) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      const { overflow, culprit } = await page.evaluate(() => {
        const wide = [...document.body.querySelectorAll("*")].find((el) => el.getBoundingClientRect().right > window.innerWidth + 1);
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          culprit: wide
            ? [wide, wide.parentElement, wide.parentElement?.parentElement, wide.parentElement?.parentElement?.parentElement, wide.parentElement?.parentElement?.parentElement?.parentElement]
                .filter(Boolean)
                .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}=${Math.round(el.getBoundingClientRect().width)}/${getComputedStyle(el).display}/w:${getComputedStyle(el).width}/minw:${getComputedStyle(el).minWidth}/ml:${getComputedStyle(el).marginLeft}/js:${getComputedStyle(el).justifySelf}/as:${getComputedStyle(el).alignSelf}`)
                .join(" < ")
            : "",
        };
      });
      assert.ok(overflow <= 0, `${label} overflows by ${overflow}px at ${width}px (first wide element: ${culprit})`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // WF-01: a user without memberships lands on onboarding.
  await page.goto(`${web.origin}/workspaces`);
  await page.waitForURL(/\/onboarding$/);
  const createButton = page.getByRole("button", { name: "Create workspace" });
  await createButton.waitFor();
  assert.match(await chosen(page, "Time zone"), /^Europe\/Berlin \(UTC/);
  // Locale suggestions (en-GB): the phone country with its calling code is applied; the currency is only offered,
  // because it locks with the first deal.
  assert.equal(await chosen(page, "Default phone country (optional)"), "United Kingdom +44");
  assert.equal(await chosen(page, "Currency"), "Choose a currency");
  const useSuggested = page.getByRole("button", { name: "Use GBP" });
  await page.getByText("Suggested from your browser settings: GBP · British Pound.").waitFor();
  // First workspace: the progress shows the verified account and the current step.
  await page.getByText("Step 1 of 4: workspace").waitFor();
  assert.equal(await page.getByLabel("Workspace name").getAttribute("placeholder"), "e.g. Northwind Studio");
  await snap("onboarding-1440");
  await createButton.click();
  await page.getByText("Enter a name.").waitFor();
  await page.getByText("Choose a supported currency.").waitFor();
  // Taking the suggestion fills the field and clears its error; it can still be changed below.
  await useSuggested.click();
  assert.equal(await chosen(page, "Currency"), "GBP · British Pound");
  assert.equal(await page.getByText("Choose a supported currency.").count(), 0);
  assert.equal(await useSuggested.count(), 0);
  await noOverflow("onboarding");
  await page.setViewportSize({ width: 375, height: 800 });
  await snap("onboarding-375");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel("Workspace name").fill("Northwind Studio");
  await choose(page, page, "Currency", "eur", /^EUR · Euro$/);
  await createButton.click();
  // A first workspace is followed by the optional setup steps (covered in setup-browser.test.mjs).
  await page.getByRole("button", { name: "Set up later" }).click();
  await page.getByRole("button", { name: "I’m working alone for now" }).click();
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("link", { name: "Open your workspace" }).click();
  await page.waitForURL(/\/w\/[0-9a-f-]{36}$/);
  const alpha = page.url().split("/").at(-1);
  // The home page names the workspace and the caller's role in it.
  await page.getByText("You are an Owner in Northwind Studio.").waitFor();
  assert.equal((await admin.query("select count(*) from workspaces where created_by_user_id = $1", [sam])).rows[0].count, "1");
  await snap("home-1440");

  // Other memberships: a Manager workspace, a 200-character name, and one awaiting erasure.
  const bravo = await seed("Harbor & Pine Outfitters", "MANAGER");
  const longName = `Atlantic Coast Regional Distribution and Wholesale Partners ${"International ".repeat(10)}`.slice(0, 200).trim();
  await seed(longName, "REP");
  await seed("Old Mill Bakery", "OWNER", "ERASURE_REQUESTED");
  await page.reload();
  const switcher = page.getByRole("button", { name: /Switch workspace/ });
  await switcher.click();
  const menu = page.getByRole("menu");
  await menu.getByRole("menuitem", { name: /Harbor & Pine Outfitters/ }).waitFor();
  // AC-TEN-056: a workspace awaiting erasure is flagged and opens only its cancel page (erasure-browser.test.mjs).
  const pending = menu.getByRole("menuitem", { name: /Old Mill Bakery/ });
  await pending.getByText("Erasure scheduled").waitFor();
  assert.equal(await pending.isDisabled(), false);
  await snap("switcher-1440");

  // AC-TEN-010: after switching, nothing is requested for the previous workspace and its data is gone.
  // Let the page's own link prefetches (issued before the switch) finish first: they were counted as "after
  // switching" when one started a few milliseconds after the listener below.
  await page.waitForLoadState("networkidle");
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await menu.getByRole("menuitem", { name: /Harbor & Pine Outfitters/ }).click();
  await page.waitForURL(new RegExp(`/w/${bravo}$`));
  await page.getByText("You are a Manager in Harbor & Pine Outfitters.").waitFor();
  assert.ok(!(await page.locator("main").textContent()).includes("Northwind Studio"));
  assert.ok(!(await page.getByRole("complementary", { name: "Sidebar" }).textContent()).includes("Northwind Studio"));
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByText("Only Owners and Admins can change these settings.").waitFor();
  assert.ok(await page.getByLabel("Workspace name").isDisabled());
  assert.equal(await page.getByRole("button", { name: "Save changes" }).count(), 0);
  await snap("settings-readonly-1440");
  assert.deepEqual(requests.filter((url) => url.includes(alpha)), [], "requests for the previous workspace");

  // AC-TEN-011 and AC-TEN-052 in the UI: save, then a conflicting change made elsewhere.
  await page.goto(`${web.origin}/w/${alpha}/settings`);
  const name = page.getByLabel("Workspace name");
  await name.waitFor();
  await name.fill("Northwind Studio GmbH");
  await choose(page, page, "Default phone country", "germ", "Germany");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Settings saved.").waitFor();
  await snap("settings-saved-1440");
  const saved = await admin.query("select name, default_phone_region, version from workspaces where id = $1", [alpha]);
  assert.deepEqual(saved.rows[0], { name: "Northwind Studio GmbH", default_phone_region: "DE", version: 2 });
  await admin.query("update workspaces set name = 'Renamed elsewhere', version = version + 1 where id = $1", [alpha]);
  await name.fill("My stale edit");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Someone changed these settings while you were editing.", { exact: false }).waitFor();
  await page.waitForFunction(() => document.querySelector("#settings-name")?.value === "Renamed elsewhere");
  await snap("settings-conflict-1440");
  await noOverflow("settings");

  // Mobile drawer: opens, traps focus, closes on Escape and returns focus.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${web.origin}/w/${alpha}`);
  const openNav = page.getByRole("button", { name: "Open navigation" });
  await openNav.click();
  const drawer = page.getByRole("dialog", { name: "Navigation" });
  await drawer.getByRole("link", { name: "Settings", exact: true }).waitFor();
  await snap("drawer-375");
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "detached" });
  assert.equal(await hasFocus(page.locator('[aria-label="Open navigation"]')), true);
  await snap("home-375");
  await noOverflow("home");

  // Selection page with several workspaces, and a workspace the user cannot open.
  await page.goto(`${web.origin}/workspaces`);
  await page.getByRole("heading", { name: "Choose a workspace" }).waitFor();
  await page.getByText(/Erasure scheduled for/).waitFor();
  await noOverflow("workspace selection");
  await snap("workspaces-1440");
  await page.goto(`${web.origin}/w/${randomUUID()}`);
  await page.getByRole("heading", { name: "This workspace is not available" }).waitFor();

  // The sign-in page offers the way in, and sign-out from the shell returns there.
  // Signed in with several workspaces: /login goes into the one last opened here, never to the choice.
  // The unavailable workspace visited just now is not remembered.
  await page.goto(`${web.origin}/login`);
  await page.waitForURL(new RegExp(`/w/${alpha}$`));
  await page.goto(`${web.origin}/w/${bravo}`);
  await page.getByText("You are a Manager in Harbor & Pine Outfitters.").waitFor();
  await page.goto(`${web.origin}/login`);
  await page.waitForURL(new RegExp(`/w/${bravo}$`));
  // A remembered workspace the user no longer belongs to, and a browser with nothing remembered, both
  // open a workspace the server lists.
  for (const forget of [
    (key) => localStorage.setItem(key, "00000000-0000-4000-8000-000000000000"),
    () => localStorage.clear(),
  ]) {
    await page.evaluate(forget, `folio:last-workspace:${sam}`);
    await page.goto(`${web.origin}/login`);
    await page.waitForURL(/\/w\/[0-9a-f-]{36}$/);
    assert.ok(!page.url().endsWith("00000000-0000-4000-8000-000000000000"));
    await page.getByText(/^You are (a|an) (Owner|Manager|Rep) in /).waitFor();
  }
  // A malformed workspace ID reads like any other unavailable workspace.
  await page.goto(`${web.origin}/w/not-a-workspace`);
  await page.getByRole("heading", { name: "This workspace is not available" }).waitFor();
  await page.goto(`${web.origin}/w/${alpha}`);
  await page.getByRole("button", { name: "Account: Sam Lee" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL(/\/login$/);
  assert.deepEqual(errors, []);
});
